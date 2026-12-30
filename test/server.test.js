import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { crc32 } from 'node:zlib';
import { network } from '../src/auth.js';
import { dailyBackup } from '../src/backup.js';
import { openDb } from '../src/db.js';
import { ADMIN, family, fresh, open } from './helpers.js';

test('the admin account needs the code, and can be made only once', async (t) => {
  const { app, browser } = await fresh(t, { admin: false });
  const call = browser();
  const send = (code) => call('POST', 'setup', { ...ADMIN, code, language: 'sv' });
  assert.equal((await call('GET', 'me')).setup, true);
  assert.equal((await send('WRONG')).error, 'bad_code');
  const both = await Promise.all([send(app.setupCode), browser()('POST', 'setup', { username: 'Other', password: 'another password', code: app.setupCode, language: 'en' })]);
  assert.deepEqual(both.map((answer) => answer.status).sort(), [200, 403]);
  assert.equal((await call('GET', 'me')).setup, false);
  assert.equal((await send(app.setupCode)).error, 'setup_done');
});

test('login works, ignores upper and lower case, and never shows the password', async (t) => {
  const { browser, admin } = await fresh(t);
  await admin('POST', 'users', { username: 'Émile', password: 'first password' });
  const call = browser();
  assert.equal((await call.login('Émile', 'wrong password')).error, 'bad_login');
  assert.equal((await call.login('nobody', 'wrong password')).error, 'bad_login');
  const answer = await call.login(' émile ', 'first password');
  assert.equal(answer.status, 200);
  assert.match(answer.set, /HttpOnly; SameSite=Lax/);
  assert.deepEqual(Object.keys((await call('GET', 'me')).user), ['id', 'username', 'admin', 'language', 'look']);
  assert.ok(!JSON.stringify(await admin('GET', 'users')).includes('password'));
  assert.match((await admin('POST', 'me/password', { current: ADMIN.password, next: 'newer password' }, { 'x-forwarded-proto': 'https,http' })).set, /; Secure/);
});

test('repeated wrong guesses are stopped, even with the right password after', async (t) => {
  const { browser } = await fresh(t);
  const call = browser();
  const answers = await Promise.all(Array.from({ length: 12 }, () => call.login('Admin', 'wrong password')));
  assert.equal(answers.filter((answer) => answer.error === 'too_many').length, 2);
  assert.equal((await call.login('Admin', ADMIN.password)).error, 'too_many');
});

test('guesses are counted per visitor, also behind a proxy', async (t) => {
  const { browser } = await fresh(t, { ipHeader: 'x-forwarded-for' });
  const call = browser();
  const guess = (ip, username) => call('POST', 'login', { username, password: 'x' }, { 'x-forwarded-for': ip });
  // The visitor can write anything first, the proxy adds the real address last
  for (let i = 0; i < 10; i++) assert.equal((await guess(`10.0.0.${i}, 2001:db8:1:2:${i}::1`, `a${i}`)).error, 'bad_login');
  assert.equal((await guess('10.0.0.99, 2001:db8:1:2:ffff::1', 'b')).error, 'too_many');
  assert.equal((await guess('2001:db8:1:3::1', 'b')).error, 'bad_login');
  assert.equal((await guess('10.0.0.1', 'b')).error, 'bad_login');
  assert.equal((await guess('10.0.0.1', 'x'.repeat(101))).error, 'bad_login');
});

test('a header nobody asked for is not trusted', async (t) => {
  const { browser } = await fresh(t);
  const call = browser();
  const answers = [];
  for (let i = 0; i < 11; i++) answers.push(await call('POST', 'login', { username: `a${i}`, password: 'x' }, { 'cf-connecting-ip': `10.0.0.${i}` }));
  assert.equal(answers.at(-1).error, 'too_many');
});

test('networks', () => {
  for (const [address, expected] of [['10.0.0.1', '10.0.0.1'], ['::ffff:10.0.0.1', '::ffff:10.0.0.1'], ['2001:db8:1:2:3:4:5:6', '2001:db8:1:2'],
    ['2001:0DB8:1:2::', '2001:db8:1:2'], ['2001:db8::1', '2001:db8:0:0'], ['::1', '0:0:0:0'], ['unknown', 'unknown'], [undefined, undefined]]) {
    assert.equal(network(address), expected);
  }
});

test('a flood of logins is turned away, and the rest still works', async (t) => {
  const { admin, browser } = await fresh(t, { ipHeader: 'ip' });
  const answers = Promise.all(Array.from({ length: 30 }, (_, i) => browser()('POST', 'login', { username: `a${i}`, password: 'x' }, { ip: `10.0.0.${i}` })));
  assert.equal((await admin('GET', 'recipes')).status, 200);
  const errors = (await answers).map(({ error }) => error);
  assert.deepEqual([errors.filter((error) => error === 'bad_login').length, errors.filter((error) => error === 'busy').length], [10, 20]);
  assert.equal((await browser().login('Admin', ADMIN.password)).status, 200);
});

test('short passwords and easy ones are refused', async (t) => {
  const { admin } = await fresh(t);
  const add = async (password, username = 'Kim-Berg') => (await admin('POST', 'users', { username, password })).error;
  assert.equal(await add('elva tecken'), 'bad_password');
  assert.equal(await add('kim-berg1234'), 'easy_password');
  assert.equal(await add('KIM-BERGkim-berg'), 'easy_password');
  assert.equal(await add('Kim123456789', 'Kim'), 'easy_password');
  assert.equal(await add('123456789012'), 'easy_password');
  assert.equal(await add('tolv tecken!', 'Bo'), undefined);
  assert.equal((await admin('POST', 'me/password', { current: ADMIN.password, next: 'Admin1234567' })).error, 'easy_password');
  assert.equal((await admin('POST', 'users/2/password', { password: 'kort' })).error, 'bad_password');
  assert.equal((await admin('POST', 'users/99/password', { password: 'long enough here' })).error, 'not_found');
});

test('only people who are logged in see the version', async (t) => {
  const { browser, admin } = await fresh(t);
  assert.match((await admin('GET', 'me')).version, /^\d+\.\d+\.\d+$/);
  assert.equal((await browser()('GET', 'me')).version, undefined);
});

test('the shortest password can be chosen', async (t) => {
  const { admin } = await fresh(t, { passwordMin: 8 });
  const add = async (password) => (await admin('POST', 'users', { username: 'Kim', password })).error;
  assert.equal((await admin('GET', 'me')).passwordMin, 8);
  assert.equal(await add('sju tkn'), 'bad_password');
  assert.equal(await add('kim12345'), 'easy_password');
  assert.equal(await add('naïve pw'), undefined);
});

const run = (file, env) =>
  new Promise((done) => {
    execFile(process.execPath, [join(import.meta.dirname, '../src', file)], { env: { ...process.env, ...env } }, (error, out, problem) =>
      done({ failed: Boolean(error), text: out + problem }),
    );
  });

test('a forgotten admin password can be reset on the server', async (t) => {
  const { admin, browser, dataDir } = await fresh(t);
  const { text } = await run('reset-admin.js', { DATA_DIR: dataDir });
  const [, username, password] = text.match(/Username: (.+)\r?\nNew password: (.+)/);
  assert.equal((await admin('GET', 'me')).user, null);
  assert.equal((await browser().login('Admin', ADMIN.password)).error, 'bad_login');
  assert.equal((await browser().login(username, password)).status, 200);

  const nowhere = join(dataDir, 'nowhere');
  assert.ok((await run('reset-admin.js', { DATA_DIR: nowhere })).failed);
  assert.ok(!existsSync(nowhere));
});

test('a password length that is too low stops the start', async () => {
  const { failed, text } = await run('server.js', { PASSWORD_MIN: '4' });
  assert.ok(failed && text.includes('from 8 to 64'));
});

test("the admin's new password wins over a change at the same moment", async (t) => {
  const site = await fresh(t);
  const { Kim } = await family(site, 'Kim');
  const own = Kim('POST', 'me/password', { current: 'first password', next: 'thief password' });
  assert.equal((await site.admin('POST', `users/${Kim.id}/password`, { password: 'rescue password' })).status, 200);
  await own;
  assert.equal((await site.browser().login('Kim', 'thief password')).error, 'bad_login');
  assert.equal((await site.browser().login('Kim', 'rescue password')).status, 200);
});

test('nothing works without login, and family accounts only for the admin', async (t) => {
  const { browser, admin } = await fresh(t);
  const call = browser();
  for (const [method, path] of [['GET', 'users'], ['POST', 'users'], ['DELETE', 'users/1'], ['POST', 'me/password'], ['POST', 'me/look'], ['GET', 'nothing'],
    ['GET', 'news'], ['GET', 'recipes'], ['POST', 'recipes'], ['GET', 'recipes/1'], ['DELETE', 'recipes/1'], ['GET', 'recipes/1/photo'], ['POST', 'recipes/1/photo'], ['POST', 'recipes/1/photo/small'], ['POST', 'recipes/read'], ['GET', 'recipes/download'],
    ['GET', 'family'], ['GET', 'lists'], ['GET', 'lists/1'], ['POST', 'lists/1/changes'], ['DELETE', 'lists/1']]) {
    assert.equal((await call(method, path, method === 'POST' ? {} : undefined)).error, 'login_needed', path);
  }
  await admin('POST', 'users', { username: 'Kim', password: 'first password' });
  await call.login('Kim', 'first password');
  assert.equal((await call('GET', 'users')).error, 'admin_only');
  assert.equal((await call('POST', 'users', { username: 'More', password: 'first password' })).error, 'admin_only');
  assert.equal((await call('POST', 'users/1/password', { password: 'taking over' })).error, 'admin_only');
  assert.equal((await call('DELETE', 'users/1')).error, 'admin_only');
});

test('names and passwords are checked', async (t) => {
  const { admin } = await fresh(t);
  const add = async (username, password) => (await admin('POST', 'users', { username, password })).error;
  assert.equal(await add('<b>x</b>', 'first password'), 'bad_username');
  assert.equal(await add('', 'first password'), 'bad_username');
  assert.equal(await add({ a: 1 }, 'first password'), 'bad_username');
  assert.equal(await add('Kim', 'short'), 'bad_password');
  assert.equal(await add('Kim', 12345678), 'bad_password');
  assert.equal(await add('Kim', 'first password'), undefined);
  assert.equal(await add('KIM', 'first password'), 'name_taken');
  assert.equal((await admin('POST', 'me/language', { language: 'fr' })).error, 'bad_request');
  assert.equal((await admin('POST', 'users', { username: 'x'.repeat(20_000) })).error, 'too_big');
});

test('a new password or a removed account logs that person out', async (t) => {
  const { browser, admin } = await fresh(t);
  await admin('POST', 'users', { username: 'Kim', password: 'first password' });
  const id = (await admin('GET', 'users')).users.find((user) => user.username === 'Kim').id;
  const phone = browser();
  const tablet = browser();
  await phone.login('Kim', 'first password');
  await tablet.login('Kim', 'first password');

  assert.equal((await phone('POST', 'me/password', { current: 'wrong one', next: 'second password' })).error, 'bad_current');
  assert.equal((await phone('POST', 'me/password', { current: 'first password', next: 'second password' })).status, 200);
  assert.equal((await phone('GET', 'me')).user.username, 'Kim');
  assert.equal((await tablet('GET', 'me')).user, null);

  await admin('POST', `users/${id}/password`, { password: 'third password' });
  assert.equal((await phone('GET', 'me')).user, null);
  assert.equal((await phone.login('Kim', 'third password')).status, 200);

  assert.equal((await admin('DELETE', `users/${id}`)).status, 200);
  assert.equal((await phone('GET', 'me')).user, null);
  assert.equal((await phone.login('Kim', 'third password')).error, 'bad_login');
  assert.equal((await admin('DELETE', 'users/1')).error, 'not_yourself');
});

const SOUP = { title: ' Soup ', portions: 4, ingredients: '1 l water\r\n2 carrots', steps: 'Boil.' };
const JPEG = Buffer.from('ffd8ffe000104a464946', 'hex');

test('the whole family can add, read, change and delete recipes', async (t) => {
  const { browser, admin } = await fresh(t);
  await admin('POST', 'users', { username: 'Kim', password: 'first password' });
  const kim = browser();
  await kim.login('Kim', 'first password');

  const { id, version } = await admin('POST', 'recipes', SOUP);
  const { recipe } = await kim('GET', `recipes/${id}`);
  assert.deepEqual([recipe.title, recipe.portions, recipe.ingredients], ['Soup', 4, '1 l water\n2 carrots']);

  assert.equal((await kim('POST', `recipes/${id}`, { ...SOUP, title: 'Another soup', version })).version, version + 1);
  assert.equal((await admin('POST', `recipes/${id}`, { ...SOUP, title: 'Too late', version })).error, 'recipe_changed');
  assert.equal((await admin('GET', 'recipes')).recipes[0].title, 'Another soup');

  assert.equal((await kim('DELETE', `recipes/${id}`)).status, 200);
  assert.equal((await admin('GET', `recipes/${id}`)).error, 'recipe_gone');
  assert.equal((await admin('POST', `recipes/${id}`, { ...SOUP, version: 2 })).error, 'recipe_gone');
});

test('recipes are checked', async (t) => {
  const { admin } = await fresh(t);
  const add = async (change) => (await admin('POST', 'recipes', { ...SOUP, ...change })).error;
  assert.equal(await add({ title: '  ' }), 'bad_title');
  assert.equal(await add({ title: 'x'.repeat(121) }), 'bad_title');
  assert.equal(await add({ title: null }), 'bad_title');
  for (const portions of [0, 101, 2.5, '4', null]) assert.equal(await add({ portions }), 'bad_portions');
  for (const makes of ['', 'litres', null, 1]) assert.equal(await add({ makes }), 'bad_request');
  assert.equal(await add({ ingredients: ['a'] }), 'bad_request');
  assert.equal(await add({ steps: 'x'.repeat(20_001) }), 'too_long');
  assert.equal(await add({ steps: 'x'.repeat(200_000) }), 'too_big');
  assert.equal(await add({ steps: 'é'.repeat(20_000) }), undefined);
});

test('recipes keep their link and tags', async (t) => {
  const { admin } = await fresh(t);
  const add = async (change) => {
    const { id, error } = await admin('POST', 'recipes', { ...SOUP, ...change });
    return error ?? (await admin('GET', `recipes/${id}`)).recipe;
  };
  assert.equal((await add({ source: 'https://example.com/soup' })).source, 'https://example.com/soup');
  assert.equal((await add({ source: '' })).source, null);
  for (const source of ['javascript:alert(1)', 'example.com', 'https://', 5, `https://example.com/${'x'.repeat(2000)}`]) {
    assert.equal(await add({ source }), 'bad_link');
  }
  assert.equal((await add({})).tags, '');
  assert.equal((await add({ tags: ' Weekday,, weekday ,  fast   food,' })).tags, 'Weekday, fast food');
  assert.equal(await add({ tags: 'x'.repeat(301) }), 'too_long');
  assert.equal(await add({ tags: ['a'] }), 'bad_request');

  // An older page doesn't know about these
  const { id, version } = await add({ source: 'https://example.com/', tags: 'weekday' });
  await admin('POST', `recipes/${id}`, { ...SOUP, version });
  const { recipe } = await admin('GET', `recipes/${id}`);
  assert.deepEqual([recipe.source, recipe.tags], ['https://example.com/', 'weekday']);
  await admin('POST', `recipes/${id}`, { ...SOUP, source: '', tags: '', version: recipe.version });
  assert.deepEqual((await admin('GET', `recipes/${id}`)).recipe.source, null);
});

test('a tag can be changed and deleted in every recipe at once', async (t) => {
  const { admin, browser } = await fresh(t);
  const add = async (tags) => (await admin('POST', 'recipes', { ...SOUP, tags })).id;
  const ids = [await add('Weekday, baking'), await add('WEEKDAY'), await add('weekday soup'), await add('')];
  const tags = async () => {
    const { recipes } = await admin('GET', 'recipes');
    return ids.map((id) => recipes.find((recipe) => recipe.id === id).tags);
  };
  assert.equal((await admin('POST', 'tags', { tag: 'weekday', name: ' Quick ' })).error, undefined);
  assert.deepEqual(await tags(), ['Quick, baking', 'Quick', 'weekday soup', '']);
  // Another tag's name makes them one
  await admin('POST', 'tags', { tag: 'baking', name: 'quick' });
  assert.deepEqual(await tags(), ['Quick', 'Quick', 'weekday soup', '']);
  for (const name of ['', ' , ', undefined, 5]) assert.equal((await admin('POST', 'tags', { tag: 'quick', name })).error, 'bad_request');
  assert.equal((await admin('POST', 'tags', { name: 'x' })).error, 'bad_request');
  assert.equal((await browser()('POST', 'tags', { tag: 'quick', name: null })).error, 'login_needed');
  await admin('POST', 'tags', { tag: 'QUICK', name: null });
  assert.deepEqual(await tags(), ['', '', 'weekday soup', '']);
});

test('only what is new is sent', async (t) => {
  const { admin, base } = await fresh(t);
  const { id } = await admin('POST', 'recipes', SOUP);
  const { v, recipes } = await admin('GET', 'recipes');
  assert.equal(recipes.length, 1);
  assert.deepEqual(await admin('GET', `recipes?v=${v}`), { status: 200, set: null, same: true });
  await admin('POST', `recipes/${id}`, { ...SOUP, title: 'Stew', version: 1 });
  assert.equal((await admin('GET', `recipes?v=${v}`)).recipes[0].title, 'Stew');

  const page = await fetch(base);
  assert.equal(page.headers.get('content-encoding'), 'gzip');
  assert.match(await page.text(), /modulepreload" href="\/js\/app\.js/);
  assert.equal((await fetch(base, { headers: { 'accept-encoding': 'identity' } })).headers.get('content-encoding'), null);
  assert.equal((await fetch(base, { headers: { 'if-none-match': page.headers.get('etag') } })).status, 304);
});

test('everyone has their own look', async (t) => {
  const site = await fresh(t);
  const { Kim } = await family(site, 'Kim');
  const lookOf = async (who) => (await who('GET', 'me')).user.look;
  const look = { theme: 'dark', colour: 'green', size: 'large', recipes: 'list' };
  assert.equal(await lookOf(Kim), null);
  assert.equal((await Kim('POST', 'me/look', { ...look, extra: 'x' })).status, 200);
  assert.deepEqual(await lookOf(Kim), look);
  assert.equal(await lookOf(site.admin), null);
  for (const wrong of [{}, { ...look, colour: 'pink' }, { ...look, size: 3 }, { ...look, theme: ['dark'] }]) {
    assert.equal((await Kim('POST', 'me/look', wrong)).error, 'bad_request');
  }
  assert.deepEqual(await lookOf(Kim), look);
});

test('everyone is told when something has changed', async (t) => {
  const site = await fresh(t);
  const { Kim } = await family(site, 'Kim');
  const news = async () => (await Kim('GET', 'news')).v;
  const before = await news();
  await site.admin('GET', 'recipes');
  assert.equal(await news(), before, 'reading is not news');
  const seen = new Set([before]);
  const { id } = await site.admin('POST', 'recipes', SOUP);
  seen.add(await news());
  await site.admin('POST', 'week', { day: '2027-01-04', meal: 'dinner', recipe: id });
  seen.add(await news());
  await site.admin('POST', 'settings', { currency: 'EUR', prices: true });
  seen.add(await news());
  await site.admin('DELETE', `recipes/${id}`);
  seen.add(await news());
  assert.equal(seen.size, 5);
});

test('the list gets small photos', async (t) => {
  const { admin, dataDir } = await fresh(t);
  const jpeg = (text) => Buffer.concat([Buffer.from('ffd8ff', 'hex'), Buffer.from(text)]);
  const { id } = await admin('POST', 'recipes', SOUP);
  const photo = async () => (await admin('GET', `recipes/${id}`)).recipe.photo;
  const get = async (query) => String((await admin('GET', `recipes/${id}/photo?${query}`)).subarray(3));
  await admin('POST', `recipes/${id}/photo`, jpeg('whole'));
  const name = await photo();
  assert.equal(await get('small=1'), 'whole');
  const add = async (query, body = jpeg('small')) => (await admin('POST', `recipes/${id}/photo/small?${query}`, body)).error;
  assert.equal(await add(`photo=${name}&zoom=1`, Buffer.from('<svg>')), 'bad_photo');
  assert.equal(await add('photo=../porslin.db&zoom=1'), 'recipe_changed');
  assert.equal(await add(`photo=${name}&zoom=2`), 'recipe_changed');
  assert.equal(await add(`photo=${name}&zoom=1`), undefined);
  assert.deepEqual([await get('small=1'), await get('')], ['small', 'whole']);
  // Moving it is fine, more zoom needs a new one
  await admin('POST', `recipes/${id}`, { ...SOUP, crop: '1 20 50', version: 1 });
  assert.equal(await get('small=1'), 'small');
  await admin('POST', `recipes/${id}`, { ...SOUP, crop: '2 20 50', version: 2 });
  assert.equal(await get('small=2'), 'whole');
  await add(`photo=${name}&zoom=2`);
  await admin('DELETE', `recipes/${id}`);
  assert.deepEqual([readdirSync(join(dataDir, 'small')), readdirSync(join(dataDir, 'photos'))], [[], []]);
});

test('a photo can be zoomed and moved without changing the file', async (t) => {
  const { admin } = await fresh(t);
  const { id, version } = await admin('POST', 'recipes', SOUP);
  await admin('POST', `recipes/${id}/photo`, JPEG);
  const crop = async () => (await admin('GET', `recipes/${id}`)).recipe.crop;
  assert.equal(await crop(), '1 50 50');
  await admin('POST', `recipes/${id}`, { ...SOUP, crop: '2.5 0 100', version });
  assert.equal(await crop(), '2.5 0 100');
  assert.equal((await admin('GET', 'recipes')).recipes[0].crop, '2.5 0 100');
  assert.deepEqual(await admin('GET', `recipes/${id}/photo`), JPEG);
  for (const bad of ['', '1 50', '0.5 50 50', '4 50 50', '1 -1 50', '1 50 101', '1 50 50 50', '1 50 x', 'NaN 50 50', 'Infinity 50 50', 5, null, ['1']]) {
    assert.equal((await admin('POST', `recipes/${id}`, { ...SOUP, crop: bad, version: version + 1 })).error, 'bad_request', String(bad));
  }
  await admin('POST', `recipes/${id}`, { ...SOUP, version: version + 1 });
  assert.equal(await crop(), '2.5 0 100');
});

function unzip(file) {
  const found = {};
  let at = 0;
  while (file.readUInt32LE(at) === 0x04034b50) {
    const size = file.readUInt32LE(at + 18);
    const start = at + 30 + file.readUInt16LE(at + 26);
    const data = file.subarray(start, start + size);
    assert.equal(file.readUInt32LE(at + 14), crc32(data));
    found[file.toString('utf8', at + 30, start)] = data;
    at = start + size;
  }
  assert.equal(file.readUInt32LE(file.length - 6), at);
  assert.equal(file.readUInt16LE(file.length - 12), Object.keys(found).length);
  return found;
}

test('a recipe makes portions or pieces', async (t) => {
  const { admin } = await fresh(t);
  const makes = async (id) => (await admin('GET', `recipes/${id}`)).recipe.makes;
  const { id } = await admin('POST', 'recipes', SOUP);
  assert.equal(await makes(id), 'portions');
  await admin('POST', `recipes/${id}`, { ...SOUP, makes: 'pieces', version: 1 });
  // A page from before this existed doesn't send it
  await admin('POST', `recipes/${id}`, { ...SOUP, version: 2 });
  assert.equal(await makes(id), 'pieces');
  await admin('POST', 'week', { day: '2027-01-04', meal: 'dinner', recipe: id });
  assert.equal((await admin('GET', 'week?from=2027-01-04')).meals[0].makes, 'pieces');
});

test('all recipes can be downloaded', async (t) => {
  const { admin, dataDir } = await fresh(t);
  const files = async () => unzip(await admin('GET', 'recipes/download'));
  assert.deepEqual(await files(), {});

  const { id } = await admin('POST', 'recipes', { ...SOUP, title: '../Sauté: "quick" ...', tags: 'weekday, quick', source: 'https://example.com/' });
  await admin('POST', `recipes/${id}/photo`, JPEG);
  const lost = await admin('POST', 'recipes', SOUP);
  await admin('POST', `recipes/${lost.id}/photo`, JPEG);
  const { photo } = (await admin('GET', `recipes/${lost.id}`)).recipe;
  rmSync(join(dataDir, 'photos', photo));

  const all = await files();
  const [first] = Object.keys(all);
  assert.deepEqual(Object.keys(all), ['Recipes/1 .. Sauté quick/recipe.json', 'Recipes/1 .. Sauté quick/full.jpg', 'Recipes/2 Soup/recipe.json']);
  assert.deepEqual(all['Recipes/1 .. Sauté quick/full.jpg'], JPEG);
  const recipe = JSON.parse(all[first]);
  assert.deepEqual(
    [recipe.name, recipe.recipeYield, recipe.recipeIngredient, recipe.keywords, recipe.url],
    ['../Sauté: "quick" ...', 4, ['1 l water', '2 carrots'], 'weekday,quick', 'https://example.com/'],
  );
});

test('a backup a day, and it can be restored', async (t) => {
  const { admin, dataDir } = await fresh(t);
  const { id } = await admin('POST', 'recipes', SOUP);
  await admin('POST', `recipes/${id}/photo`, JPEG);
  const backups = join(dataDir, 'backups');
  await dailyBackup(dataDir, new Date('2027-01-31T10:00Z'));
  await admin('DELETE', `recipes/${id}`);
  await dailyBackup(dataDir, new Date('2027-01-31T20:00Z'));
  assert.deepEqual(readdirSync(backups), ['porslin-2027-01-31.zip']);

  const restored = mkdtempSync(join(tmpdir(), 'porslin-'));
  mkdirSync(join(restored, 'photos'));
  for (const [name, data] of Object.entries(unzip(readFileSync(join(backups, 'porslin-2027-01-31.zip'))))) writeFileSync(join(restored, name), data);
  const site = await open(restored);
  t.after(() => {
    site.app.close();
    rmSync(restored, { recursive: true, force: true });
  });
  const call = site.browser();
  assert.equal((await call.login('Admin', ADMIN.password)).status, 200);
  assert.equal((await call('GET', `recipes/${id}`)).recipe.title, 'Soup');
  assert.deepEqual(await call('GET', `recipes/${id}/photo`), JPEG);

  for (let day = 1; day <= 15; day++) await dailyBackup(dataDir, new Date(Date.UTC(2027, 1, day)));
  const kept = readdirSync(backups);
  assert.deepEqual([kept.length, kept[0], kept.at(-1)], [14, 'porslin-2027-02-02.zip', 'porslin-2027-02-15.zip']);
});

test('an older version refuses a database from a newer one', (t) => {
  const dataDir = mkdtempSync(join(tmpdir(), 'porslin-'));
  t.after(() => rmSync(dataDir, { recursive: true, force: true }));
  const db = openDb(dataDir);
  db.exec('PRAGMA user_version = 999');
  db.close();
  assert.throws(() => openDb(dataDir), /newer version/);
});

test('photos are JPEG only, and old ones are deleted', async (t) => {
  const { admin, dataDir } = await fresh(t);
  const files = () => readdirSync(join(dataDir, 'photos')).length;
  const { id } = await admin('POST', 'recipes', SOUP);
  const path = `recipes/${id}/photo`;
  assert.equal((await admin('GET', path)).status, 404);
  assert.equal((await admin('POST', path, Buffer.from('<svg onload=alert(1)>'))).error, 'bad_photo');
  assert.equal((await admin('POST', path, Buffer.alloc(3 * 1024 * 1024))).error, 'too_big');
  assert.equal((await admin('POST', 'recipes/999/photo', JPEG)).error, 'recipe_gone');
  assert.equal(files(), 0);

  assert.equal((await admin('POST', path, JPEG)).status, 200);
  assert.deepEqual(await admin('GET', path), JPEG);
  const newer = Buffer.concat([JPEG, JPEG]);
  await admin('POST', path, newer);
  assert.deepEqual(await admin('GET', path), newer);
  assert.equal(files(), 1);
  await admin('DELETE', `recipes/${id}`);
  assert.equal(files(), 0);
});

test('every language file can be picked, and new accounts start in English', async (t) => {
  const { base, browser, admin } = await fresh(t);
  const { languages } = await admin('GET', 'me');
  assert.ok(languages.some(({ code, name }) => code === 'en' && name === 'English'));
  assert.ok(languages.some(({ code, name }) => code === 'sv' && name === 'Svenska'));
  for (const { code } of languages) assert.equal((await fetch(`${base}/languages/${code}.json`)).status, 200);
  await admin('POST', 'users', { username: 'Kim', password: 'first password' });
  const kim = browser();
  await kim.login('Kim', 'first password');
  assert.equal((await kim('GET', 'me')).user.language, 'en');
  await kim('POST', 'me/language', { language: 'sv' });
  assert.equal((await kim('GET', 'me')).user.language, 'sv');
});

test('logging out ends the session on the server too', async (t) => {
  const { base, browser } = await fresh(t);
  const call = browser();
  const { set } = await call.login('Admin', ADMIN.password);
  await call('POST', 'logout', {});
  const old = await fetch(`${base}/api/me`, { headers: { cookie: set.split(';')[0] } });
  assert.equal((await old.json()).user, null);
});

test('other websites and odd requests are refused', async (t) => {
  const { app, base, admin } = await fresh(t);
  for (const origin of ['https://evil.example', 'null']) {
    assert.equal((await admin('POST', 'me/language', { language: 'en' }, { origin })).status, 403);
  }
  assert.equal((await admin('POST', 'me/language', { language: 'en' }, { origin: base })).status, 200);
  const text = await fetch(`${base}/api/login`, { method: 'POST', body: '{}' });
  assert.equal(text.status, 415);
  const broken = await fetch(`${base}/api/login`, { method: 'POST', body: '{', headers: { 'content-type': 'application/json' } });
  assert.equal(broken.status, 400);

  // fetch would normalize the path
  const get = (path) =>
    new Promise((done, fail) => {
      request({ port: app.server.address().port, host: '127.0.0.1', path }, (res) => {
        res.resume();
        done(res.statusCode);
      }).on('error', fail).end();
    });
  assert.equal(await get('/'), 200);
  for (const path of ['/../src/server.js', '/..%2fsrc/server.js', '/data/porslin.db', '/fonts/outfit-license.txt']) {
    assert.equal(await get(path), 404, path);
  }
});

test('accounts and logins are still there after a restart', async (t) => {
  const dataDir = mkdtempSync(join(tmpdir(), 'porslin-'));
  const first = await open(dataDir);
  const { set } = await first.browser()('POST', 'setup', { ...ADMIN, code: first.app.setupCode, language: 'en' });
  first.app.close();
  assert.ok(!readFileSync(join(dataDir, 'porslin.db')).includes(ADMIN.password));

  const second = await open(dataDir);
  t.after(() => {
    second.app.close();
    rmSync(dataDir, { recursive: true, force: true });
  });
  assert.equal(second.app.setupCode, null);
  const me = await fetch(`${second.base}/api/me`, { headers: { cookie: set.split(';')[0] } });
  assert.equal((await me.json()).user.username, 'Admin');
});

test('the phone is told about every file the app needs, and gets a new version when one changes', async (t) => {
  const { base } = await fresh(t);
  const worker = await (await fetch(`${base}/sw.js`)).text();
  const files = JSON.parse(worker.match(/const FILES = (.*);/)[1]);
  assert.match(worker, /const VERSION = "[0-9a-f]{16}";/);
  for (const file of ['/', '/js/app.js', '/js/offline.js', '/style.css', '/languages/sv.json', '/fonts/outfit.woff2']) assert.ok(files.includes(file), file);
  assert.ok(!files.some((file) => file.startsWith('/api') || file === '/sw.js'));
  for (const file of files) assert.equal((await fetch(base + file)).status, 200, file);
  const manifest = await (await fetch(`${base}/porslin.webmanifest`)).json();
  for (const { src } of manifest.icons) assert.equal((await fetch(base + src)).headers.get('content-type'), 'image/png');
});
