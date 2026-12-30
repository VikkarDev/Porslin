import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { suggest } from '../public/js/foods.js';
import { costOf, costsIn, sizeOf, unitChoices } from '../public/js/prices.js';
import { family, fresh } from './helpers.js';

const cost = (text, paidFor, price) => costOf({ text, prices: [{ shop: 1, ...sizeOf(paidFor), price }] }, 1);

test('one price works for other amounts', () => {
  assert.equal(cost('250 g butter', '500 g butter', 62), 31);
  assert.equal(cost('1 kg Butter', '5 hg butter', 62), 124);
  assert.equal(cost('2 dl milk', '1 l milk', 15), 3);
  assert.equal(cost('2 cans tomatoes', '1 can tomatoes', 12), 24);
  assert.equal(cost('2 paket jäst', '1 pkt jäst', 5), 10);
  assert.equal(cost('3 st ägg', '6 ägg', 24), 12);
  assert.equal(cost('2-3 onions', '1 onion', 4), 12);
});

test('without an amount it costs what was paid last time', () => {
  assert.equal(cost('eggs', '12 eggs', 40), 40);
  assert.equal(cost('milk', '1 l milk', 15), 15);
  assert.equal(cost('12 eggs', 'eggs', 40), null);
});

test('a price that does not fit is missing, not guessed', () => {
  assert.equal(cost('2 dl figs', '1 kg figs', 20), null);
  assert.equal(cost('1 bread', '1 butter', 20), null);
  assert.equal(costOf({ text: 'bread', prices: [] }, 1), null);
  assert.equal(Number.isFinite(cost('1 egg', '0 eggs', 20)), true);
});

test('common food can be bought by the kilo, whatever the recipe says', () => {
  assert.equal(cost('5 dl plain flour', '1 kg flour', 20), 6);
  assert.equal(cost('2 msk smör, rumsvarmt', '500 g smör', 100), 5.7);
  assert.equal(cost('2 gula lökar', '1 kg lök', 30), 6);
  assert.equal(cost('1 onion', '1 kg onions', 30), 3);
  assert.equal(cost('3 eggs', '12 eggs', 48), 12);
  assert.equal(cost('400 g crushed tomatoes', '1 kg tomatoes', 40), null);
});

test('a recipe counts what has an amount, and takes the first shop that has a price', () => {
  const price = (shop, text, paid) => ({ shop, ...sizeOf(text), price: paid });
  const known = { shops: [{ id: 1 }, { id: 2 }], prices: [price(1, '1 kg onions', 20), price(2, '1 kg onions', 10), price(2, '1 l milk', 15)] };
  const costs = costsIn('For the sauce:\n1 onion\n2 dl milk\n5 dl water\nsalt and pepper\n\n1 dl quorn', known);
  assert.deepEqual(costs, [
    { text: '1 onion', shop: 1, cost: 2 },
    { text: '2 dl milk', shop: 2, cost: 3 },
    { text: '1 dl quorn', shop: undefined, cost: null },
  ]);
});

test('the menu for units knows the one in the recipe', () => {
  const words = ['g', 'l', 'pieces', 'can'];
  const choice = (unit) => unitChoices(unit, words).chosen;
  assert.deepEqual(['gram', 'liter', '', 'st', 'cans'].map(choice), ['g', 'l', 'pieces', 'pieces', 'can']);
  assert.deepEqual(unitChoices('kg', words), { words: [...words, 'kg'], chosen: 'kg' });
  assert.deepEqual(unitChoices('burk', words), { words: [...words, 'burk'], chosen: 'burk' });
});

test('only the admin picks the currency and turns prices off', async (t) => {
  const site = await fresh(t);
  const { Kim } = await family(site, 'Kim');
  const now = async () => {
    const { currency, prices } = await Kim('GET', 'me');
    return [currency, prices];
  };
  assert.deepEqual(await now(), ['SEK', true]);
  assert.equal((await Kim('POST', 'settings', { currency: 'EUR', prices: false })).status, 403);
  for (const wrong of [{ currency: 'XXX', prices: true }, { currency: 'EUR' }, { prices: false }]) {
    assert.equal((await site.admin('POST', 'settings', wrong)).status, 400);
  }
  assert.deepEqual(await now(), ['SEK', true]);
  assert.equal((await site.admin('POST', 'settings', { currency: 'EUR', prices: false })).status, 200);
  assert.deepEqual(await now(), ['EUR', false]);
});

test('no food has the same name as another', () => {
  const lines = readFileSync(new URL('../public/js/foods.js', import.meta.url), 'utf8').match(/^\d+ \d+ .+$/gm);
  const names = lines.flatMap((line) => line.replace(/^\d+ \d+ /, '').split(', '));
  assert.deepEqual(names.filter((name, n) => names.indexOf(name) !== n), []);
});

test('suggestions while typing', () => {
  const names = ['Yellow onions', 'oat milk', 'milk', 'Milk', 'minced beef', 'mince', 'onion', 'onions', 'mineral water', 'mint'];
  assert.deepEqual(suggest('m', names, []), [], 'one letter says too little');
  assert.deepEqual(suggest('MI', names, []), ['milk', 'minced beef', 'mince', 'mineral water']);
  assert.deepEqual(suggest('milk', names, []), ['milk', 'oat milk'], 'what starts with it comes first');
  assert.deepEqual(suggest('onio', names, []), ['onion', 'Yellow onions'], 'one and many are the same');
  assert.deepEqual(suggest('milk', names, ['Milk']), ['oat milk'], 'not what is on the list already');
  assert.deepEqual(suggest('ilk', names, []), [], 'only whole words');
});

test('prices can be saved without a list', async (t) => {
  const site = await fresh(t);
  const { Kim } = await family(site, 'Kim');
  const save = (...prices) => Kim('POST', 'prices', { prices });
  assert.equal((await save({ text: '1 kg tofu', price: 20, shop: 1 }, { text: '1 l milk', price: 15, shop: 9 })).status, 200);
  const { shops, prices } = await site.admin('GET', 'prices');
  assert.deepEqual([shops, prices], [[{ id: 1, name: '' }], [{ shop: 1, name: 'tofu', unit: 'g', amount: 1000, price: 20, text: '1 kg tofu' }]]);
  for (const bad of [null, {}, { text: 'x', price: '1', shop: 1 }]) assert.equal((await save({ text: 'x', price: 1, shop: 1 }, bad)).status, 400);
  assert.equal((await Kim('POST', 'prices', { prices: 'x' })).status, 400);
  assert.equal((await Kim('GET', 'prices')).prices.length, 1);
  assert.equal((await site.browser()('GET', 'prices')).error, 'login_needed');
});

test('one of several prices for the same food can be forgotten', async (t) => {
  const site = await fresh(t);
  const save = (...prices) => site.admin('POST', 'prices', { prices: prices.map((one) => ({ shop: 1, ...one })) });
  const texts = async () => (await site.admin('GET', 'prices')).prices.map(({ text }) => text).sort();
  await save({ text: '1 kg Tomater', price: 30 }, { text: '1 burk tomater', price: 12 });
  assert.deepEqual(await texts(), ['1 burk tomater', '1 kg Tomater']);
  await save({ text: '1 kg tomater', price: null, forget: 'g' });
  assert.deepEqual(await texts(), ['1 burk tomater']);
  assert.equal((await save({ text: 'tomater', price: null, forget: 1 })).status, 400);
  await save({ text: '1 kg tomater', price: 30 }, { text: 'tomater', price: null });
  assert.deepEqual(await texts(), []);
});

test('prices are shared by the family, and lists stay private', async (t) => {
  const site = await fresh(t);
  const { Kim, Alex } = await family(site, 'Kim', 'Alex');
  const ID = 'item-number-1';
  const list = async (who, text) => {
    const { id } = await who('POST', 'lists', { name: 'x', members: [] });
    const send = (...changes) => who('POST', `lists/${id}/changes`, { changes });
    await send({ do: 'add', id: `${ID}-${id}`, text });
    return { id, send, cost: async () => costOf((await who('GET', `lists/${id}`)).items[0], 1) };
  };
  const kims = await list(Kim, '500 g butter');
  const alexs = await list(Alex, '1 kg butter');
  const { version } = await Alex('GET', `lists/${alexs.id}`);
  const price = (value) => ({ do: 'price', id: ID, text: '500 g butter', price: value });

  await kims.send(price(62), price(62));
  assert.equal(await kims.cost(), 62);
  assert.equal((await Alex('GET', `lists/${alexs.id}?v=${version}`)).same, undefined);
  assert.equal(await alexs.cost(), 124);
  assert.equal((await Alex('POST', `lists/${kims.id}/changes`, { changes: [price(1)] })).error, 'list_gone');

  for (const bad of [-1, '62', 1e9, undefined]) assert.equal((await kims.send(price(bad))).status, 400);
  assert.equal(await kims.cost(), 62);
  await kims.send(price(null));
  assert.equal(await alexs.cost(), null);
});

test('each shop has its own prices, and removing one moves its lists', async (t) => {
  const site = await fresh(t);
  const { Kim, Alex } = await family(site, 'Kim', 'Alex');
  const { id } = await Kim('POST', 'lists', { name: 'x', members: [] });
  const send = (...changes) => Kim('POST', `lists/${id}/changes`, { changes: changes.map((one) => ({ id: 'item-number-1', ...one })) });
  const price = (value, shop) => ({ do: 'price', text: 'butter', price: value, shop });
  const now = async () => {
    const { shop, shops, items } = await Kim('GET', `lists/${id}`);
    return { shop, names: shops.map(({ name }) => name), costs: shops.map((one) => costOf(items[0], one.id)) };
  };

  await send({ do: 'add', text: 'butter' }, price(60));
  assert.deepEqual(await now(), { shop: 1, names: [''], costs: [60] });
  assert.equal((await Alex('POST', 'shops', { name: 'Corner' })).error, 'bad_name');
  assert.equal((await Alex('DELETE', 'shops/1')).error, 'bad_request');
  assert.deepEqual(await now(), { shop: 1, names: [''], costs: [60] });

  await Alex('POST', 'shops', { first: 'Big', name: 'Corner' });
  await Alex('POST', 'shops', { first: 'Ignored', name: 'Market' });
  await send(price(70, 2), price(1, 99), { do: 'shop', shop: 99 }, { do: 'shop', shop: 2 });
  assert.deepEqual(await now(), { shop: 2, names: ['Big', 'Corner', 'Market'], costs: [60, 70, null] });
  await send(price(null, 2));
  assert.deepEqual((await now()).costs, [60, null, null]);
  assert.equal((await send({ do: 'shop', shop: 'x' })).error, 'bad_request');

  await Alex('POST', 'shops/3', { name: 'Square' });
  await Alex('DELETE', 'shops/1');
  await Alex('DELETE', 'shops/2');
  assert.deepEqual(await now(), { shop: 3, names: ['Square'], costs: [null] });
  await Kim('POST', 'lists', { name: 'y', members: [] });
  const newest = (await Kim('GET', 'lists')).lists.at(-1).id;
  assert.equal((await Kim('GET', `lists/${newest}`)).shop, 3);
});
