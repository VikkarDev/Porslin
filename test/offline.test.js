import assert from 'node:assert/strict';
import { test } from 'node:test';
import { family, fresh } from './helpers.js';

// Just enough browser for page.js and offline.js
globalThis.document = { createElement: () => ({ setAttribute() {}, append() {}, replaceChildren() {} }) };
globalThis.window = new EventTarget();
const phoneStorage = () => {
  const values = {};
  const methods = {
    getItem: (key) => values[key] ?? null,
    setItem: (key, value) => (values[key] = String(value)),
    removeItem: (key) => delete values[key],
  };
  for (const [name, value] of Object.entries(methods)) Object.defineProperty(values, name, { value });
  return values;
};

const { setOwner, addChanges, listNow, sync, syncAll, isWaiting, showKept, showRecipesKept, recipesChanged, forget, foodNow, loadPrices, pricesNow } = await import('../public/js/offline.js');
const { setLanguage, setPrices } = await import('../public/js/page.js');
const { costOf } = await import('../public/js/prices.js');
const realFetch = globalThis.fetch;

// 'one way': the server gets the request but the answer is lost
async function phone(site, person) {
  const state = { signal: 'good', asked: 0 };
  let cookie = '';
  globalThis.localStorage = phoneStorage();
  globalThis.fetch = async (path, options = {}) => {
    if (!String(path).startsWith('/')) return realFetch(path, options);
    state.asked += 1;
    if (state.signal === 'none') throw new TypeError('no signal');
    const response = await realFetch(site.base + path, { ...options, headers: { ...options.headers, cookie } });
    cookie = response.headers.get('set-cookie')?.split(';')[0] ?? cookie;
    if (state.signal === 'one way') throw new TypeError('lost');
    return state.signal === 'tunnel error' ? new Response('<h1>502</h1>', { status: 502 }) : response;
  };
  const login = await fetch('/api/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: person, password: 'first password' }) });
  assert.equal(login.status, 200);
  await setLanguage('en');
  setOwner({ id: (await (await fetch('/api/me')).json()).user.id });
  return state;
}

const ID = (n) => `item-number-${n}`;
const texts = (list) => list.items.map(({ text, done }) => (done ? `(${text})` : text)).sort();

async function shared(t) {
  const site = await fresh(t);
  t.after(() => (globalThis.fetch = realFetch));
  const people = await family(site, 'Kim', 'Alex');
  const { id } = await people.Alex('POST', 'lists', { name: 'Week', members: [people.Kim.id] });
  const send = (...changes) => people.Alex('POST', `lists/${id}/changes`, { changes });
  await send({ do: 'add', id: ID(1), text: 'milk' }, { do: 'add', id: ID(2), text: 'eggs' });
  return { site, id, send, ...people, state: await phone(site, 'Kim') };
}

test('changes made without signal are kept, and both people’s changes survive', async (t) => {
  const { id, send, Alex, state } = await shared(t);
  await sync(id);
  for (const signal of ['none', 'tunnel error']) {
    state.signal = signal;
    await assert.rejects(sync(id), { message: 'network' });
  }
  state.signal = 'none';
  addChanges(id, [{ do: 'done', id: ID(1), done: true }, { do: 'add', id: ID(3), text: 'bread' }]);
  addChanges(id, [{ do: 'remove', id: ID(2) }]);
  assert.deepEqual(texts(listNow(id)), ['(milk)', 'bread']);
  await assert.rejects(sync(id), { message: 'network' });
  assert.equal(isWaiting(id), true);

  await send({ do: 'add', id: ID(4), text: 'cheese' });
  state.signal = 'good';
  assert.equal(await syncAll(), null);
  assert.equal(isWaiting(id), false);
  assert.deepEqual(texts(listNow(id)), ['(milk)', 'bread', 'cheese']);
  assert.deepEqual(texts(await Alex('GET', `lists/${id}`)), ['(milk)', 'bread', 'cheese']);
});

test('a removed item can be put back the way it was', async (t) => {
  const { id, Alex, state } = await shared(t);
  await sync(id);
  addChanges(id, [{ do: 'section', id: ID(1), section: 'frozen' }, { do: 'done', id: ID(1), done: true }]);
  await sync(id);
  const milk = listNow(id).items.find((item) => item.id === ID(1));
  state.signal = 'none';
  addChanges(id, [{ do: 'remove', id: ID(1) }]);
  addChanges(id, [{ do: 'add', ...milk }]);
  assert.deepEqual(listNow(id).items.find((item) => item.id === ID(1)), milk);
  state.signal = 'one way';
  await assert.rejects(sync(id), { message: 'network' });
  state.signal = 'good';
  await sync(id);
  const { items } = await Alex('GET', `lists/${id}`);
  assert.equal(items.length, 2);
  assert.deepEqual(items.find((item) => item.id === ID(1)), { id: ID(1), text: 'milk', section: 'frozen', done: true, by: null, prices: [] });
});

test('an answer that gets lost doesn’t add things twice', async (t) => {
  const { id, Alex, state } = await shared(t);
  await sync(id);
  addChanges(id, [{ do: 'add', id: ID(3), text: 'bread' }]);
  state.signal = 'one way';
  await assert.rejects(sync(id), { message: 'network' });
  state.signal = 'good';
  await sync(id);
  assert.deepEqual(texts(await Alex('GET', `lists/${id}`)), ['bread', 'eggs', 'milk']);
});

test('changes made while others are being sent are sent too', async (t) => {
  const { id, Alex, state } = await shared(t);
  await sync(id);
  addChanges(id, [{ do: 'done', id: ID(1), done: true }]);
  const sending = sync(id);
  addChanges(id, [{ do: 'done', id: ID(1), done: false }, { do: 'done', id: ID(2), done: true }]);
  assert.equal(sync(id), sending);
  await sending;
  assert.deepEqual(texts(await Alex('GET', `lists/${id}`)), ['(eggs)', 'milk']);
  const before = state.asked;
  await sync(id);
  assert.equal(state.asked, before + 1);
});

test('the answer to a tick changes nothing on the screen', async (t) => {
  const { id } = await shared(t);
  await sync(id);
  addChanges(id, [{ do: 'done', id: ID(1), done: true }]);
  const { items, version } = listNow(id);
  await sync(id);
  assert.notEqual(listNow(id).version, version);
  assert.equal(JSON.stringify(listNow(id).items), JSON.stringify(items));
});

test('one change the server refuses doesn’t take the others with it', async (t) => {
  const { id, Alex } = await shared(t);
  await sync(id);
  addChanges(id, [{ do: 'done', id: ID(1), done: true }, { do: 'text', id: ID(2), text: 'x'.repeat(201) }, { do: 'add', id: ID(3), text: 'bread' }]);
  await assert.rejects(sync(id), { message: 'bad_item' });
  assert.equal(isWaiting(id), false);
  assert.deepEqual(texts(await Alex('GET', `lists/${id}`)), ['(milk)', 'bread', 'eggs']);
});

test('more changes than fit in one message are all sent', async (t) => {
  const { id, Alex } = await shared(t);
  addChanges(id, Array.from({ length: 250 }, (_, n) => ({ do: 'add', id: ID(100 + n), text: `sak ${n}` })));
  await sync(id);
  assert.equal((await Alex('GET', `lists/${id}`)).items.length, 252);
});

test('a list that isn’t shared any more disappears from the phone', async (t) => {
  const { id, Alex, state } = await shared(t);
  await sync(id);
  state.signal = 'none';
  addChanges(id, [{ do: 'add', id: ID(3), text: 'bread' }]);
  await Alex('POST', `lists/${id}`, { name: 'Week', members: [] });
  state.signal = 'good';
  assert.equal((await syncAll()).message, 'list_gone');
  assert.equal(listNow(id), null);
  assert.equal(isWaiting(id), false);
});

test('an expired login keeps the changes for that person, and nobody else sees them', async (t) => {
  const { site, id, Kim, Alex } = await shared(t);
  await sync(id);
  addChanges(id, [{ do: 'add', id: ID(3), text: 'bread' }]);
  await site.admin('POST', `users/${Kim.id}/password`, { password: 'first password' });
  await assert.rejects(sync(id), { message: 'login_needed' });
  // Same as loggedOut() in app.js
  forget((key) => key !== 'waiting');
  setOwner({ id: Alex.id });
  assert.equal(listNow(id), null);
  assert.equal(isWaiting(id), false);

  const storage = globalThis.localStorage;
  await phone(site, 'Kim');
  globalThis.localStorage = storage;
  await sync(id);
  assert.deepEqual(texts(await Alex('GET', `lists/${id}`)), ['bread', 'eggs', 'milk']);
});

test('the week shows the kept copy first, then the new one', async (t) => {
  const { Alex, state } = await shared(t);
  const shown = [];
  const show = () => showKept('week', 'week?from=2027-01-04', ({ meals }) => shown.push(meals.map(({ name }) => name).join()));
  state.signal = 'none';
  await assert.rejects(show(), { message: 'network' });
  state.signal = 'good';
  await show();
  await Alex('POST', 'week', { day: '2027-01-04', meal: 'dinner', text: 'Tacos' });
  await show();
  state.signal = 'none';
  assert.equal(await show(), null);
  assert.deepEqual(shown, ['', '', 'Tacos', 'Tacos']);
});

test('recipes open without signal, also ones that were never opened', async (t) => {
  const { Alex, id: list, state } = await shared(t);
  const save = (title, steps = '') => Alex('POST', 'recipes', { title, portions: 4, ingredients: '', steps });
  const { id: soup } = await save('Soup');
  const { id: pie } = await save('Pie');
  let shown = [];
  const show = async (id) => {
    shown = [];
    const online = await showRecipesKept(id, (found) => shown.push([found].flat().map(({ title }) => title).join()));
    return [online, ...shown];
  };
  state.signal = 'none';
  await assert.rejects(show(), { message: 'network' });
  state.signal = 'good';
  assert.deepEqual(await show(), [true, 'Soup,Pie']);
  state.signal = 'tunnel error';
  assert.deepEqual(await show(), [false, 'Soup,Pie']);
  assert.deepEqual(await show(pie), [false, 'Pie']);

  // The old text doesn't flash by after a change of your own
  await Alex('POST', `recipes/${pie}`, { title: 'Cake', version: 1 });
  recipesChanged();
  state.signal = 'good';
  assert.deepEqual(await show(pie), [true, 'Cake']);
  assert.deepEqual(await show(), [true, 'Soup,Cake']);
  // Someone else's comes a moment after the kept one
  await Alex('POST', `recipes/${pie}`, { title: 'Crumble', version: 2 });
  assert.deepEqual(await show(pie), [true, 'Cake', 'Crumble']);
  state.signal = 'none';
  assert.deepEqual(await show(pie), [false, 'Crumble']);
  assert.deepEqual(await show(soup), [false, 'Soup']);

  // One recipe and all of them at the same time
  forget((key) => key === 'recipes');
  state.signal = 'good';
  await Promise.all([show(pie), show()]);
  state.signal = 'none';
  assert.deepEqual(await show(soup), [false, 'Soup']);

  // More than fits: they aren't kept, and changes to lists still are
  state.signal = 'good';
  await Promise.all(Array.from({ length: 80 }, (_, n) => save(`Stor ${n}`, 'x'.repeat(19_000))));
  assert.equal((await show())[0], true);
  state.signal = 'none';
  await assert.rejects(show(soup), { message: 'network' });
  addChanges(list, [{ do: 'add', id: ID(9), text: 'butter' }]);
  assert.ok(isWaiting(list));
});

test('a slow server shows the kept recipe first', async (t) => {
  const { Alex } = await shared(t);
  const { id } = await Alex('POST', 'recipes', { title: 'Soup', portions: 4, ingredients: '', steps: '' });
  const shown = [];
  const show = () => showRecipesKept(id, ({ title }) => shown.push(title));
  await show();
  await Alex('POST', `recipes/${id}`, { title: 'New soup', version: 1 });
  const quick = globalThis.fetch;
  globalThis.fetch = async (...request) => {
    await new Promise((done) => setTimeout(done, 700));
    return quick(...request);
  };
  await show();
  await show();
  assert.deepEqual(shown, ['Soup', 'Soup', 'New soup', 'New soup']);
});

test('a price typed without signal counts at once, and is sent later', async (t) => {
  const { id, send, Alex, state } = await shared(t);
  await send({ do: 'add', id: ID(3), text: '2 l milk' }, { do: 'add', id: ID(4), text: '1 l milk' });
  await sync(id);
  const costs = (list) => list.items.map((item) => costOf(item, list.shop));
  state.signal = 'none';
  addChanges(id, [{ do: 'price', id: ID(4), text: '1 l milk', price: 15, shop: 1 }]);
  assert.deepEqual(costs(listNow(id)), [15, null, 30, 15]);
  await assert.rejects(sync(id), { message: 'network' });
  state.signal = 'good';
  await sync(id);
  assert.deepEqual(costs(await Alex('GET', `lists/${id}`)), [15, null, 30, 15]);
});

test('prices that are turned off are kept, but not shown', async (t) => {
  const { Alex } = await shared(t);
  await Alex('POST', 'prices', { prices: [{ text: '1 l milk', price: 15, shop: 1 }] });
  await loadPrices();
  assert.equal(pricesNow().prices.length, 1);
  setPrices('SEK', false);
  t.after(() => setPrices('SEK', true));
  assert.equal(await loadPrices(), false);
  assert.deepEqual(pricesNow(), { shops: [], prices: [] });
  setPrices('SEK', true);
  assert.equal(pricesNow().prices.length, 1);
});

test('another shop can be chosen without signal, and prices stay in the shop they were typed for', async (t) => {
  const { id, Alex, state } = await shared(t);
  await Alex('POST', 'shops', { first: 'Big', name: 'Corner' });
  await sync(id);
  const { shop, shops, items } = listNow(id);
  const other = shops.find((one) => one.id !== shop).id;
  const price = (value, where) => ({ do: 'price', id: ID(1), text: 'milk', price: value, shop: where });
  state.signal = 'none';
  addChanges(id, [price(15, shop), { do: 'shop', id: ID(9), shop: other }, price(20, other)]);
  const costs = (list) => [list.shop, costOf(list.items[0], shop), costOf(list.items[0], other)];
  assert.deepEqual(costs(listNow(id)), [other, 15, 20]);
  assert.equal(listNow(id).items.length, items.length);
  state.signal = 'good';
  await sync(id);
  assert.deepEqual(costs(listNow(id)), [other, 15, 20]);
  assert.deepEqual(costs(await Alex('GET', `lists/${id}`)), [other, 15, 20]);
});

test('the prices page finds food on the lists and in the weeks to come', async (t) => {
  const { id, send, state, Kim } = await shared(t);
  const { id: recipe } = await Kim('POST', 'recipes', { title: 'Soup', portions: 4, ingredients: '1 onion\n2 dl cream', steps: '', tags: '' });
  for (const day of ['2027-01-05', '2027-01-12']) await Kim('POST', 'week', { day, meal: 'dinner', recipe });
  await Kim('POST', 'week', { day: '2027-01-13', meal: 'dinner', text: 'Leftovers' });
  await sync(id);
  for (const monday of ['2027-01-04', '2027-01-11']) await showKept(`week ${monday}`, `week?from=${monday}`, () => {});
  await send({ do: 'remove', id: ID(1) });
  state.signal = 'none';
  addChanges(id, [{ do: 'add', id: ID(3), text: '1 kg salmon' }]);
  const { items, ingredients } = foodNow('2027-01-11');
  assert.deepEqual(items.sort(), ['1 kg salmon', 'milk', 'eggs'].sort());
  assert.deepEqual(ingredients.split('\n').filter(Boolean), ['1 onion', '2 dl cream']);
});
