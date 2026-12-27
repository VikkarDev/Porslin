import { transaction } from './db.js';
import { Refused } from './refused.js';
import { itemKey } from './sections.js';

const MAX_ITEMS = 500;
const MAX_CHANGES = 200;

function validName(value) {
  const name = typeof value === 'string' ? value.trim() : '';
  if (!name || name.length > 60) throw new Refused(400, 'bad_list_name');
  return name;
}

function validText(value) {
  const text = typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '';
  if (!text || text.length > 200) throw new Refused(400, 'bad_item');
  return text;
}

function validPeople(value) {
  if (!Array.isArray(value) || value.length > 100 || !value.every(Number.isInteger)) throw new Refused(400, 'bad_request');
  return value;
}

export function listRoutes(db, sections, guess) {
  // Access check, used by every query below
  const MAY_SEE = `(lists.owner_id = :me OR EXISTS
    (SELECT 1 FROM list_members WHERE list_id = lists.id AND user_id = :me))`;
  const mine = db.prepare(`SELECT lists.id, name, owner_id = :me AS mine, username AS owner,
      (SELECT count(*) FROM items WHERE list_id = lists.id AND done = 0) AS "left",
      (SELECT json_group_array(username) FROM list_members JOIN users ON users.id = user_id WHERE list_id = lists.id) AS members
    FROM lists JOIN users ON users.id = owner_id WHERE ${MAY_SEE}`);
  const one = db.prepare(`SELECT * FROM lists WHERE id = :id AND ${MAY_SEE}`);
  const insert = db.prepare('INSERT INTO lists (name, owner_id) VALUES (?, ?)');
  const rename = db.prepare('UPDATE lists SET name = ?, version = version + 1 WHERE id = ?');
  const touch = db.prepare('UPDATE lists SET version = version + 1 WHERE id = ?');
  const remove = db.prepare('DELETE FROM lists WHERE id = ?');

  const members = db.prepare('SELECT user_id AS id FROM list_members WHERE list_id = ?');
  const clearMembers = db.prepare('DELETE FROM list_members WHERE list_id = ?');
  const addMember = db.prepare(`INSERT OR IGNORE INTO list_members (list_id, user_id)
    SELECT lists.id, users.id FROM lists, users WHERE lists.id = ? AND users.id = ? AND users.id <> owner_id`);

  const items = db.prepare('SELECT id, text, section, done FROM items WHERE list_id = ? ORDER BY position');
  const countItems = db.prepare('SELECT count(*) AS n FROM items WHERE list_id = ?');
  const addItem = db.prepare('INSERT OR IGNORE INTO items (id, list_id, text, section, done) VALUES (?, ?, ?, ?, ?)');
  const setDone = db.prepare('UPDATE items SET done = ? WHERE id = ? AND list_id = ?');
  const setText = db.prepare('UPDATE items SET text = ? WHERE id = ? AND list_id = ?');
  const setSection = db.prepare('UPDATE items SET section = ? WHERE id = ? AND list_id = ? RETURNING text');
  const removeItem = db.prepare('DELETE FROM items WHERE id = ? AND list_id = ?');

  // Remembers where people move things
  const remember = db.prepare('INSERT OR REPLACE INTO known_sections (name, section) VALUES (?, ?)');
  const known = db.prepare('SELECT section FROM known_sections WHERE name = ?');
  const sectionFor = (text) => known.get(itemKey(text))?.section ?? guess(text);

  const find = (ctx) => {
    const list = one.get({ id: ctx.id, me: ctx.user.id });
    if (!list) throw new Refused(404, 'list_gone');
    return list;
  };
  const findOwn = (ctx) => {
    const list = find(ctx);
    if (list.owner_id !== ctx.user.id) throw new Refused(403, 'not_owner');
    return list;
  };
  const share = (id, people) => {
    clearMembers.run(id);
    for (const person of people) addMember.run(id, person);
  };
  const shown = (ctx) => {
    const { id, name, owner_id, version } = find(ctx);
    return { id, name, version, mine: owner_id === ctx.user.id, items: items.all(id).map((item) => ({ ...item, done: item.done === 1 })) };
  };

  // These must be safe to run twice, phones resend when the connection drops
  const change = {
    // Section and done come along when a removed item is put back
    add(list, { id, text, section, done }) {
      const valid = validText(text);
      addItem.run(id, list, valid, sections.includes(section) ? section : sectionFor(valid), done === true ? 1 : 0);
      if (countItems.get(list).n > MAX_ITEMS) throw new Refused(400, 'list_full');
    },
    done: (list, { id, done }) => setDone.run(done === true ? 1 : 0, id, list),
    text: (list, { id, text }) => setText.run(validText(text), id, list),
    section(list, { id, section }) {
      if (!sections.includes(section)) throw new Refused(400, 'bad_request');
      const item = setSection.get(section, id, list);
      if (item) remember.run(itemKey(item.text), section);
    },
    remove: (list, { id }) => removeItem.run(id, list),
  };

  return {
    'GET /api/family': {
      run: (ctx) => ({ people: db.prepare('SELECT id, username FROM users WHERE id <> ? ORDER BY username_key').all(ctx.user.id) }),
    },
    'GET /api/lists': {
      run: (ctx) => ({
        lists: mine.all({ me: ctx.user.id }).map((list) => ({ ...list, mine: list.mine === 1, members: JSON.parse(list.members) })),
      }),
    },
    'POST /api/lists': {
      run(ctx) {
        const name = validName(ctx.body.name);
        const people = validPeople(ctx.body.members);
        return transaction(db, () => {
          const id = Number(insert.run(name, ctx.user.id).lastInsertRowid);
          share(id, people);
          return { id };
        });
      },
    },
    // ?v= is the version the client already has
    'GET /api/lists/:id': {
      run(ctx) {
        const { version } = find(ctx);
        return ctx.query.get('v') === String(version) ? { same: true } : shown(ctx);
      },
    },
    'GET /api/lists/:id/members': { run: (ctx) => ({ members: members.all(findOwn(ctx).id).map(({ id }) => id) }) },
    'POST /api/lists/:id': {
      run(ctx) {
        const { id } = findOwn(ctx);
        const name = validName(ctx.body.name);
        const people = validPeople(ctx.body.members);
        transaction(db, () => {
          rename.run(name, id);
          share(id, people);
        });
        return { id };
      },
    },
    'DELETE /api/lists/:id': {
      run(ctx) {
        remove.run(findOwn(ctx).id);
        return {};
      },
    },
    'POST /api/lists/:id/changes': {
      maxBody: 200 * 1024,
      run(ctx) {
        const { id } = find(ctx);
        const { changes } = ctx.body;
        if (!Array.isArray(changes) || changes.length > MAX_CHANGES) throw new Refused(400, 'bad_request');
        transaction(db, () => {
          for (const one of changes) {
            if (!Object.hasOwn(change, one?.do) || typeof one.id !== 'string' || !/^[\w-]{10,40}$/.test(one.id)) {
              throw new Refused(400, 'bad_request');
            }
            change[one.do](id, one);
          }
          touch.run(id);
        });
        return shown(ctx);
      },
    },
  };
}
