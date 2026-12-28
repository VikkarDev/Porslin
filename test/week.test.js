import assert from 'node:assert/strict';
import { test } from 'node:test';
import { addDays, mondayOf, today, weekNumber } from '../public/js/dates.js';
import { family, fresh } from './helpers.js';

// Just enough browser to load the page's code
globalThis.document = { createElement: () => ({ setAttribute() {}, append() {} }) };
const { printSize } = await import('../public/js/week.js');

const MONDAY = '2027-01-04';
const plan = async (who, from = MONDAY) => (await who('GET', `week?from=${from}`)).meals.map(({ day, meal, name }) => [day, meal, name]);

test('the whole family shares one plan', async (t) => {
  const site = await fresh(t);
  const { Kim } = await family(site, 'Kim');
  const { id } = await site.admin('POST', 'recipes', { title: 'Lentil soup', portions: 4, ingredients: '3 dl lentils', steps: '' });
  await site.admin('POST', 'week', { day: MONDAY, meal: 'dinner', recipe: id });
  await Kim('POST', 'week', { day: MONDAY, meal: 'lunch', text: '  Leftovers ' });
  await Kim('POST', 'week', { day: '2027-01-10', meal: 'dinner', text: 'Tacos' });
  await Kim('POST', 'week', { day: '2027-01-11', meal: 'dinner', text: 'Next week' });
  await Kim('POST', 'week', { day: '2027-01-03', meal: 'dinner', text: 'Last week' });
  assert.deepEqual(await plan(site.admin), [[MONDAY, 'lunch', 'Leftovers'], [MONDAY, 'dinner', 'Lentil soup'], ['2027-01-10', 'dinner', 'Tacos']]);
  const [, soup] = (await Kim('GET', `week?from=${MONDAY}`)).meals;
  assert.deepEqual([soup.recipe, soup.ingredients], [id, '3 dl lentils']);

  await Kim('POST', 'week', { day: MONDAY, meal: 'dinner', text: 'Pizza' });
  await Kim('POST', 'week', { day: MONDAY, meal: 'lunch' });
  assert.deepEqual(await plan(site.admin), [[MONDAY, 'dinner', 'Pizza'], ['2027-01-10', 'dinner', 'Tacos']]);
});

test('a renamed recipe is renamed in the plan, and a deleted one leaves its name', async (t) => {
  const { admin } = await fresh(t);
  const soup = { title: 'Soup', portions: 4, ingredients: '', steps: '' };
  const { id } = await admin('POST', 'recipes', soup);
  await admin('POST', 'week', { day: MONDAY, meal: 'dinner', recipe: id });
  await admin('POST', `recipes/${id}`, { ...soup, title: 'Lentil soup', version: 1 });
  assert.deepEqual(await plan(admin), [[MONDAY, 'dinner', 'Lentil soup']]);
  assert.equal((await admin('DELETE', `recipes/${id}`)).status, 200);
  assert.deepEqual(await plan(admin), [[MONDAY, 'dinner', 'Lentil soup']]);
  assert.equal((await admin('GET', `week?from=${MONDAY}`)).meals[0].recipe, null);
});

test('the plan is checked', async (t) => {
  const { admin, browser } = await fresh(t);
  const send = async (change) => (await admin('POST', 'week', { day: MONDAY, meal: 'dinner', text: 'x', ...change })).error;
  for (const day of ['2027-02-31', '2027-1-4', 'today', '', null, 20270104]) assert.equal(await send({ day }), 'bad_request');
  assert.equal(await send({ meal: 'breakfast' }), 'bad_request');
  assert.equal(await send({ text: 5 }), 'bad_request');
  assert.equal(await send({ recipe: '1' }), 'bad_request');
  assert.equal(await send({ recipe: 999 }), 'recipe_gone');
  assert.equal(await send({ text: 'x'.repeat(121) }), 'bad_dish');
  assert.equal((await admin('GET', 'week')).error, 'bad_request');
  assert.equal((await admin('GET', "week?from=2027-01-04'")).error, 'bad_request');
  assert.deepEqual(await plan(admin), []);
  assert.equal((await browser()('GET', `week?from=${MONDAY}`)).error, 'login_needed');
});

test('the printed week gets smaller text when it is full', () => {
  const dishes = (count, length) => Array(count).fill('x'.repeat(length));
  assert.equal(printSize([]), 22);
  assert.equal(printSize(dishes(7, 40)), 22);
  assert.equal(printSize(dishes(14, 20)), 22);
  assert.equal(printSize(dishes(14, 56)), 13);
  assert.ok(printSize(dishes(14, 120)) >= 8);
});

test('weeks start on Monday and have the right number', () => {
  const right = { '2026-12-27': ['2026-12-21', 52], '2026-12-31': ['2026-12-28', 53], '2027-01-03': ['2026-12-28', 53], '2027-01-04': [MONDAY, 1], '2027-12-31': ['2027-12-27', 52], '2025-12-29': ['2025-12-29', 1], '2027-03-28': ['2027-03-22', 12] };
  for (const [day, [monday, number]] of Object.entries(right)) {
    assert.equal(mondayOf(day), monday, day);
    assert.equal(weekNumber(monday), number, day);
  }
  assert.equal(addDays('2027-02-28', 1), '2027-03-01');
  assert.equal(today(new Date(2027, 0, 4, 0, 5)), MONDAY);
  assert.equal(today(new Date(2027, 0, 4, 23, 55)), MONDAY);
});
