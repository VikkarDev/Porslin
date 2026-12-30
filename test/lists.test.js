import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { family, fresh } from './helpers.js';

const add = (text, id = randomUUID()) => ({ do: 'add', id, text });
const names = ({ items }) => items.map(({ text }) => text);

test('a private list is only for its owner, a shared one also for the people chosen', async (t) => {
  const site = await fresh(t);
  const { Kim, Alex, Robin } = await family(site, 'Kim', 'Alex', 'Robin');
  const { id } = await Kim('POST', 'lists', { name: ' Weekend ', members: [] });

  for (const other of [Alex, site.admin]) {
    assert.deepEqual((await other('GET', 'lists')).lists, []);
    assert.equal((await other('GET', `lists/${id}`)).error, 'list_gone');
    assert.equal((await other('POST', `lists/${id}/changes`, { changes: [add('x')] })).error, 'list_gone');
    assert.equal((await other('POST', `lists/${id}`, { name: 'Mine', members: [] })).error, 'list_gone');
    assert.equal((await other('GET', `lists/${id}/members`)).error, 'list_gone');
    assert.equal((await other('DELETE', `lists/${id}`)).error, 'list_gone');
  }

  await Kim('POST', `lists/${id}`, { name: 'Weekend', members: [Alex.id, Kim.id, 9999] });
  assert.deepEqual((await Kim('GET', `lists/${id}/members`)).members, [Alex.id]);
  assert.deepEqual((await Alex('POST', `lists/${id}/changes`, { changes: [add('2 l milk')] })).items[0].section, 'dairy');
  const { lists } = await Alex('GET', 'lists');
  assert.deepEqual(lists, [{ id, name: 'Weekend', mine: false, owner: 'Kim', left: 1, members: ['Alex'] }]);
  assert.equal((await Robin('GET', `lists/${id}`)).error, 'list_gone');

  assert.equal((await Alex('POST', `lists/${id}`, { name: 'Mine', members: [Robin.id] })).error, 'not_owner');
  assert.equal((await Alex('DELETE', `lists/${id}`)).error, 'not_owner');

  await Kim('POST', `lists/${id}`, { name: 'Weekend', members: [] });
  assert.equal((await Alex('GET', `lists/${id}`)).error, 'list_gone');
  assert.equal((await Kim('DELETE', `lists/${id}`)).status, 200);
  assert.equal((await Kim('GET', `lists/${id}`)).error, 'list_gone');
});

test('changes from two people are all kept, and sending one twice is harmless', async (t) => {
  const site = await fresh(t);
  const { Kim } = await family(site, 'Kim');
  const { id } = await site.admin('POST', 'lists', { name: 'Week', members: [Kim.id] });
  const send = (who, ...changes) => who('POST', `lists/${id}/changes`, { changes });
  const milk = add('milk');
  await Promise.all([send(site.admin, milk, add('eggs')), send(Kim, add('bread'))]);
  await send(site.admin, milk);
  let list = await Kim('GET', `lists/${id}`);
  assert.deepEqual(names(list).sort(), ['bread', 'eggs', 'milk']);

  assert.deepEqual(Object.keys(await Kim('GET', `lists/${id}?v=${list.version}`)).includes('same'), true);
  await send(Kim, { do: 'done', id: milk.id, done: true });
  list = await site.admin('GET', `lists/${id}?v=${list.version}`);
  assert.equal(list.items.find((item) => item.id === milk.id).done, true);

  await send(site.admin, { do: 'remove', id: milk.id });
  assert.equal((await send(Kim, { do: 'done', id: milk.id, done: false }, { do: 'text', id: milk.id, text: 'x' })).status, 200);
  assert.deepEqual(names(await Kim('GET', `lists/${id}`)).sort(), ['bread', 'eggs']);
});

test('an item says who added it, but not for your own', async (t) => {
  const site = await fresh(t);
  const { Kim } = await family(site, 'Kim');
  const { id } = await site.admin('POST', 'lists', { name: 'Week', members: [Kim.id] });
  const milk = add('milk');
  assert.equal((await Kim('POST', `lists/${id}/changes`, { changes: [milk] })).items[0].by, null);
  const by = async () => (await site.admin('GET', `lists/${id}`)).items[0].by;
  assert.equal(await by(), 'Kim');
  await site.admin('POST', `lists/${id}/changes`, { changes: [{ do: 'text', id: milk.id, text: '2 l milk' }] });
  assert.equal(await by(), 'Kim', 'changing it is not adding it');
  await site.admin('DELETE', `users/${Kim.id}`);
  assert.equal(await by(), null);
});

test('nobody can change an item through another list', async (t) => {
  const site = await fresh(t);
  const { Kim } = await family(site, 'Kim');
  const secret = add('present till Kim');
  const { id } = await site.admin('POST', 'lists', { name: 'Secret', members: [] });
  await site.admin('POST', `lists/${id}/changes`, { changes: [secret] });
  const own = await Kim('POST', 'lists', { name: 'Kims', members: [] });
  for (const one of [{ do: 'remove' }, { do: 'done', done: true }, { do: 'text', text: 'x' }, { do: 'section', section: 'meat' }, { do: 'add', text: 'x' }]) {
    const answer = await Kim('POST', `lists/${own.id}/changes`, { changes: [{ ...one, id: secret.id }] });
    assert.deepEqual(answer.items, []);
  }
  const [item] = (await site.admin('GET', `lists/${id}`)).items;
  assert.deepEqual(item, { id: secret.id, text: 'present till Kim', section: 'other', done: false, by: null, prices: [] });
});

test('a moved item lands in the same section next time', async (t) => {
  const { admin } = await fresh(t);
  const { id } = await admin('POST', 'lists', { name: 'Week', members: [] });
  const send = (...changes) => admin('POST', `lists/${id}/changes`, { changes });
  const tofu = add('1 paket tofu');
  assert.equal((await send(tofu)).items[0].section, 'other');
  assert.equal((await send({ do: 'section', id: tofu.id, section: 'produce' })).items[0].section, 'produce');
  assert.equal((await send(add('2 Tofu'))).items[1].section, 'produce');
});

test('lists and items are checked, and a refused message changes nothing', async (t) => {
  const { admin } = await fresh(t);
  const make = async (name, members = []) => (await admin('POST', 'lists', { name, members })).error;
  assert.equal(await make('  '), 'bad_name');
  assert.equal(await make('x'.repeat(61)), 'bad_name');
  assert.equal(await make('Ok', 'all'), 'bad_request');
  assert.equal(await make('Ok', ['1']), 'bad_request');
  const { id } = await admin('POST', 'lists', { name: 'Week', members: [] });
  const send = async (...changes) => (await admin('POST', `lists/${id}/changes`, { changes })).error;
  assert.equal(await send(add('milk'), add('  ')), 'bad_item');
  assert.equal(await send(add('milk'), add('x'.repeat(201))), 'bad_item');
  assert.equal(await send(add('milk'), { do: 'explode', id: randomUUID() }), 'bad_request');
  assert.equal(await send(add('milk'), { do: 'toString', id: randomUUID() }), 'bad_request');
  assert.equal(await send(add('milk'), null), 'bad_request');
  assert.equal(await send({ do: 'done', id: { toString: 1 } }), 'bad_request');
  assert.equal(await send(add('milk', 7)), 'bad_request');
  assert.equal(await send(add('milk'), { do: 'section', id: randomUUID(), section: 'nowhere' }), 'bad_request');
  assert.equal(await send(...Array.from({ length: 201 }, () => add('x'))), 'bad_request');
  assert.deepEqual((await admin('GET', `lists/${id}`)).items, []);
  for (let i = 0; i < 5; i++) assert.equal(await send(...Array.from({ length: 100 }, () => add('x'))), undefined);
  assert.equal(await send(add('one too many')), 'list_full');
});

test('removing a person keeps the lists others use, and deletes the private ones', async (t) => {
  const site = await fresh(t);
  const { Kim, Alex, Robin } = await family(site, 'Kim', 'Alex', 'Robin');
  const shared = await Kim('POST', 'lists', { name: 'Shared', members: [Alex.id, Robin.id] });
  await Kim('POST', 'lists', { name: 'Private', members: [] });
  await Kim('POST', `lists/${shared.id}/changes`, { changes: [add('milk')] });
  assert.equal((await site.admin('DELETE', `users/${Kim.id}`)).status, 200);

  const { lists } = await Alex('GET', 'lists');
  assert.deepEqual(lists, [{ id: shared.id, name: 'Shared', mine: true, owner: 'Alex', left: 1, members: ['Robin'] }]);
  assert.equal((await Robin('GET', `lists/${shared.id}`)).items.length, 1);
  assert.deepEqual((await site.admin('GET', 'lists')).lists, []);
  assert.equal((await site.admin('DELETE', 'users/9999')).error, 'not_found');
});
