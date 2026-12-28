// #lists, #lists/new, #lists/7, #lists/7/edit
import { addUp, amountText, ingredientKey, parseIngredient, toBuy } from './ingredients.js';
import { addChanges, canWait, forget, isWaiting, listNow, showKept, sync } from './offline.js';
import { api, confirmSection, count, errorText, field, fill, form, h, language, leaveTo, picker, portionsRow, printButton, say, t, tick } from './page.js';

export async function showLists(main, id, action) {
  try {
    if (id === 'new') formPage(main, (await api('GET', 'family')).people);
    else if (!id) await overview(main);
    else if (action === 'edit') {
      const [{ people }, { members }, list] = await Promise.all(
        ['family', `lists/${Number(id)}/members`, `lists/${Number(id)}`].map((path) => api('GET', path)),
      );
      formPage(main, people, { ...list, members });
    } else {
      if (!listNow(Number(id))) await sync(Number(id));
      listPage(main, Number(id));
    }
  } catch (problem) {
    main.replaceChildren(h('p', { class: 'error', role: 'alert' }, errorText(problem)));
  }
}

function nameAndAmount(ingredient) {
  const amount = amountText(ingredient, 1, language);
  return amount ? `${ingredient.name}, ${amount}` : ingredient.name;
}

async function overview(main) {
  const answer = await showKept('lists', 'lists', ({ lists }) => {
    main.replaceChildren();
    overviewPage(main, lists);
  });
  if (!answer) {
    main.firstChild.after(h('p', { class: 'help', role: 'status' }, t.offline));
    return;
  }
  // Fetch them all now so they're there offline
  const keys = answer.lists.map(({ id }) => `list ${id}`);
  forget((key) => key.startsWith('list ') && !keys.includes(key));
  for (const { id } of answer.lists) sync(id).catch(() => {});
}

const leftOn = (items) => items.filter(({ done }) => !done).length;

function overviewPage(main, lists) {
  const add = h('a', { class: 'button main', href: '#lists/new' }, t.newList);
  if (!lists.length) {
    main.append(h('h1', {}, t.lists), h('div', { class: 'empty' }, h('div', { class: 'plate small' }), h('p', {}, t.noLists), add));
    return;
  }
  const whose = ({ mine, owner, members }) => {
    if (!mine) return fill(t.listOf, { name: owner });
    if (!members.length) return t.privateList;
    return fill(t.sharedWith, { names: new Intl.ListFormat(language).format(members) });
  };
  lists.sort((a, b) => a.name.localeCompare(b.name, language));
  main.append(
    h('div', { class: 'top' }, h('h1', {}, t.lists), add),
    h(
      'ul',
      { class: 'lists' },
      lists.map((list) =>
        h(
          'li',
          {},
          h(
            'a',
            { href: `#lists/${list.id}` },
            h('span', {}, h('strong', {}, list.name), h('span', { class: 'help' }, whose(list))),
            h('span', { class: 'help' }, count(t.left, isWaiting(list.id) ? leftOn(listNow(list.id)?.items ?? []) : list.left)),
          ),
        ),
      ),
    ),
  );
}

function formPage(main, people, list) {
  const boxes = people.map((person) => ({
    id: person.id,
    name: person.username,
    box: tick({ checked: list?.members.includes(person.id) }),
  }));
  main.append(
    h('h1', {}, list ? t.changeList : t.newList),
    form(
      [
        field(t.listName, 'name', { value: list?.name ?? '', maxlength: 60, autocapitalize: 'sentences', autocomplete: 'off' }),
        h(
          'fieldset',
          {},
          h('legend', {}, t.shareWith),
          h('p', { class: 'help' }, people.length ? t.shareHelp : t.nobodyToShare),
          h('ul', { class: 'rows' }, boxes.map(({ name, box }) => h('li', {}, h('label', {}, h('span', {}, name), box)))),
        ),
      ],
      list ? t.saveList : t.createList,
      async ({ name }) => {
        const members = boxes.filter(({ box }) => box.checked).map(({ id }) => id);
        const { id } = await api('POST', list ? `lists/${list.id}` : 'lists', { name, members });
        leaveTo(`lists/${id}`);
      },
      h('button', { type: 'button', class: 'quiet', onclick: () => leaveTo(list ? `lists/${list.id}` : 'lists') }, t.cancel),
    ),
  );
  if (list) {
    main.append(
      confirmSection(t.deleteList, fill(t.deleteListQuestion, { name: list.name }), async () => {
        await api('DELETE', `lists/${list.id}`);
        leaveTo('lists', fill(t.listDeleted, { name: list.name }));
      }),
    );
  }
}

const ASK_EVERY = 3000;

// crypto.randomUUID only works on https
const newId = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) => byte.toString(16).padStart(2, '0')).join('');

function listPage(main, id) {
  let shownText = '';
  // Rows with an open form keep what's typed when the list is drawn again
  const open = new Map();

  const title = h('h1');
  const left = h('p', { class: 'help', role: 'status' });
  const offline = h('p', { class: 'help', role: 'status' });
  const shown = h('div');

  // Without the version. A list that's drawn again under a finger loses the tap.
  const visible = ({ name, items }) => JSON.stringify([name, items]);

  function show() {
    const list = listNow(id);
    if (!list) return;
    shownText = visible(list);
    const { items } = list;
    document.title = `${list.name} – Porslin`;
    title.textContent = list.name;
    left.textContent = count(t.left, leftOn(items));
    const focused = shown.contains(document.activeElement) ? document.activeElement.id : null;
    const removeDone = () => {
      const ticked = listNow(id).items.filter(({ done }) => done);
      remove(ticked, count(t.itemsRemoved, ticked.length));
    };
    shown.replaceChildren(
      ...Object.entries(t.sections).flatMap(([section, name]) => {
        const here = items.filter((item) => item.section === section);
        return here.length ? [h('h2', {}, name), h('ul', { class: 'items' }, here.map(itemRow))] : [];
      }),
      ...(items.length ? [] : [h('p', { class: 'help' }, t.emptyList)]),
      ...(items.some(({ done }) => done) ? [h('button', { class: 'wide', onclick: removeDone }, t.clearDone)] : []),
    );
    if (focused) document.getElementById(focused)?.focus();
  }

  function change(...changes) {
    addChanges(id, changes);
    show();
    refresh();
  }

  function remove(items, message) {
    change(...items.map((item) => ({ do: 'remove', id: item.id })));
    say(message, () => change(...items.map((item) => ({ do: 'add', ...item }))));
  }

  async function refresh() {
    let problem;
    try {
      await sync(id);
    } catch (caught) {
      problem = caught;
    }
    if (!main.isConnected) return;
    if (problem?.message === 'list_gone') {
      main.replaceChildren(h('p', { class: 'error', role: 'alert' }, errorText(problem)));
      return;
    }
    const text = problem && canWait(problem) ? (isWaiting(id) ? t.notSaved : t.offline) : '';
    // Avoids screen readers repeating it
    if (offline.textContent !== text) offline.textContent = text;
    if (problem && !text) say(errorText(problem));
    const typing = [...open.values()].some((row) => row.contains(document.activeElement));
    const now = listNow(id);
    if (now && !typing && visible(now) !== shownText) show();
  }

  function itemRow(item) {
    const { id, done } = item;
    if (open.has(id)) return open.get(id);
    const parsed = parseIngredient(item.text);
    const edit = () => {
      open.set(id, row);
      row.replaceChildren(changeForm(item));
      row.querySelector('input').focus();
    };
    const row = h(
      'li',
      { class: done ? 'done' : undefined },
      h(
        'label',
        { class: 'check' },
        tick({ id: `tick ${id}`, checked: done, onchange: (event) => change({ do: 'done', id, done: event.target.checked }) }),
        h('span', {}, nameAndAmount(parsed)),
      ),
      h('button', { id: `change ${id}`, class: 'dots', 'aria-label': fill(t.changeItem, { name: parsed.name }), onclick: edit }, '•••'),
    );
    return row;
  }

  function changeForm(item) {
    const { id, text, section } = item;
    const close = () => {
      open.delete(id);
      show();
      document.getElementById(`change ${id}`)?.focus();
    };
    return form(
      [
        field(t.item, 'text', { value: text, maxlength: 200, autocomplete: 'off' }),
        picker(t.section, { name: 'section' }, Object.entries(t.sections).map(([value, name]) => ({ value, name })), section),
      ],
      t.save,
      (typed) => {
        const changes = [];
        if (typed.text.trim() && typed.text.trim() !== text) changes.push({ do: 'text', id, text: typed.text.trim() });
        if (typed.section !== section) changes.push({ do: 'section', id, section: typed.section });
        close();
        if (changes.length) change(...changes);
      },
      [
        h(
          'button',
          {
            type: 'button',
            onclick() {
              close();
              remove([item], fill(t.removed, { name: parseIngredient(text).name }));
            },
          },
          t.remove,
        ),
        h('button', { type: 'button', class: 'quiet', onclick: close }, t.cancel),
      ],
    );
  }

  const input = h('input', {
    'aria-label': t.addItem,
    placeholder: t.addItemHelp,
    maxlength: 200,
    autocomplete: 'off',
    enterkeyhint: 'done',
  });
  main.append(
    title,
    left,
    h(
      'form',
      {
        class: 'add',
        onsubmit(event) {
          event.preventDefault();
          const text = input.value.trim();
          input.value = '';
          input.focus();
          if (text) change({ do: 'add', id: newId(), text });
        },
      },
      input,
      h('button', { class: 'main' }, t.add),
    ),
    offline,
    shown,
    printButton(),
  );
  if (listNow(id).mine) main.append(h('a', { class: 'button wide', href: `#lists/${id}/edit` }, t.changeList));
  show();
  refresh();

  const timer = setInterval(() => {
    if (!main.isConnected) clearInterval(timer);
    else if (!document.hidden) refresh();
  }, ASK_EVERY);
}

// partsFor gets the number of portions, asked for here if `ask` is true
export async function addToListPage(main, about, partsFor, back, ask) {
  const { lists } = await api('GET', 'lists');
  main.append(h('h1', {}, t.addToList), h('p', { class: 'help' }, about));
  if (!lists.length) {
    main.append(h('div', { class: 'empty' }, h('p', {}, t.noLists), h('a', { class: 'button main', href: '#lists/new' }, t.newList)));
    return;
  }
  lists.sort((a, b) => a.name.localeCompare(b.name, language));
  let rows = [];
  const shown = h('ul', { class: 'rows' });
  const show = (portions) => {
    const unticked = new Set(rows.filter(({ box }) => !box.checked).map(({ ingredient }) => ingredientKey(ingredient)));
    rows = addUp(partsFor(portions)).map(toBuy).map((ingredient) => ({
      ingredient,
      box: tick({ checked: !unticked.has(ingredientKey(ingredient)) }),
    }));
    shown.replaceChildren(...rows.map(({ ingredient, box }) => h('li', {}, h('label', {}, h('span', {}, nameAndAmount(ingredient)), box))));
  };
  const usual = Number(localStorage.getItem('portions')) || 4;
  show(usual);
  const textOf = (ingredient) => `${amountText(ingredient, 1, language)} ${ingredient.name}`.trim().slice(0, 200);

  // Adds to the amount if it's already on the list and not ticked
  function changesFor(list, chosen) {
    const there = new Map(listNow(list).items.filter(({ done }) => !done).map((item) => [ingredientKey(parseIngredient(item.text)), item]));
    return chosen.flatMap(({ ingredient }) => {
      const text = textOf(ingredient);
      const old = there.get(ingredientKey(ingredient));
      if (!old) return { do: 'add', id: newId(), text };
      if (ingredient.amount === null) return [];
      const [sum] = addUp([old.text, text].map((ingredients) => ({ ingredients, times: 1 })));
      return { do: 'text', id: old.id, text: textOf(sum) };
    });
  }

  main.append(
    form(
      [
        picker(t.list, { name: 'list' }, lists.map(({ id, name }) => ({ value: id, name })), Number(localStorage.getItem('list'))),
        ask
          ? portionsRow(t.portionsEach, usual, (portions) => {
              localStorage.setItem('portions', portions);
              show(portions);
            })
          : null,
        h('p', { class: 'help' }, t.untickHome),
        shown,
      ],
      t.addToList,
      async ({ list }) => {
        const chosen = rows.filter(({ box }) => box.checked);
        if (!chosen.length) throw new Error('nothing_chosen');
        const id = Number(list);
        await sync(id);
        addChanges(id, changesFor(id, chosen));
        localStorage.setItem('list', list);
        leaveTo(`lists/${list}`, count(t.itemsAdded, chosen.length));
      },
      h('button', { type: 'button', class: 'quiet', onclick: () => leaveTo(back) }, t.cancel),
    ),
  );
}
