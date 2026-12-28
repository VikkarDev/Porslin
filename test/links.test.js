import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { test } from 'node:test';
import { gzipSync } from 'node:zlib';
import { fetchPage, isPublic } from '../src/fetch-page.js';
import { readRecipe } from '../src/read-recipe.js';
import { recipeFromLink } from '../src/recipes.js';
import { fresh } from './helpers.js';

const page = (...blocks) =>
  `<!doctype html><html><head>${blocks.map((block) => `<script type="application/ld+json">${typeof block === 'string' ? block : JSON.stringify(block)}</script>`).join('')}</head></html>`;
const SOUP = { '@type': 'Recipe', name: 'Soup', recipeYield: '6 servings', recipeIngredient: ['3 dl lentils', '1 jalapeño'], recipeInstructions: 'Boil.' };
const local = (address) => address === '127.0.0.1';

test('only addresses on the open internet are allowed', () => {
  for (const address of ['127.0.0.1', '10.1.2.3', '172.16.0.1', '172.31.255.255', '192.168.1.1', '169.254.169.254', '100.64.0.1', '0.0.0.0', '224.0.0.1', '255.255.255.255', '::1', '::ffff:127.0.0.1', 'fd00::1', '2001:db8::1', 'localhost', '']) {
    assert.equal(isPublic(address, 443), false, address);
  }
  assert.equal(isPublic('172.32.0.1', 443), true);
  assert.equal(isPublic('8.8.8.8', 80), true);
  assert.equal(isPublic('8.8.8.8', 22), false);
});

test('links to the home network are refused, however they are written', async (t) => {
  t.mock.method(console, 'error', () => {});
  let visits = 0;
  const server = createServer((req, res) => {
    visits += 1;
    res.end(page(SOUP));
  });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  t.after(() => server.close());
  const { port } = server.address();
  for (const host of ['127.0.0.1', 'localhost', '2130706433', '0x7f.1', '0177.0.0.1', '127.1', '127.0.0.1.', '[::1]', '[::ffff:127.0.0.1]']) {
    await assert.rejects(fetchPage(`http://${host}:${port}/`), { message: 'link_failed' }, host);
    // Same port rule out of the way
    await assert.rejects(fetchPage(`http://${host}:${port}/`, (address) => isPublic(address, 80)), { message: 'link_failed' }, host);
  }
  assert.equal(visits, 0);
  for (const link of ['file:///etc/passwd', 'ftp://example.com', 'http://user:secret@example.com', 'https://', 'nonsense']) {
    await assert.rejects(fetchPage(link), { message: 'bad_link' }, link);
  }
});

test('a page is read through redirects and compression, but never without limits', async (t) => {
  t.mock.method(console, 'error', () => {});
  const html = { 'content-type': 'text/html; charset=utf-8' };
  const answers = {
    '/recipe': (res) => res.writeHead(200, html).end(page(SOUP)),
    '/gzip': (res) => res.writeHead(200, { ...html, 'content-encoding': 'gzip' }).end(gzipSync(page(SOUP))),
    '/latin': (res) => res.writeHead(200, { 'content-type': 'text/html; charset=iso-8859-1' }).end(Buffer.from(page(SOUP), 'latin1')),
    '/moved': (res) => res.writeHead(302, { location: '/recipe' }).end(),
    '/loop': (res) => res.writeHead(302, { location: '/loop' }).end(),
    '/inside': (res) => res.writeHead(302, { location: 'http://192.168.1.1/' }).end(),
    '/file': (res) => res.writeHead(302, { location: 'file:///etc/passwd' }).end(),
    '/big': (res) => res.writeHead(200, html).end(Buffer.alloc(6 * 1024 * 1024, 'a')),
    '/bomb': (res) => res.writeHead(200, { ...html, 'content-encoding': 'gzip' }).end(gzipSync(Buffer.alloc(50 * 1024 * 1024))),
    '/broken': (res) => res.writeHead(200, { ...html, 'content-encoding': 'gzip' }).end('not gzip'),
    '/cut': (res) => {
      res.writeHead(200, { ...html, 'content-length': 1000 });
      res.write('half');
      setTimeout(() => res.destroy(), 50);
    },
    '/image': (res) => res.writeHead(200, { 'content-type': 'image/png' }).end('x'),
    '/gone': (res) => res.writeHead(404, html).end(page(SOUP)),
  };
  const server = createServer((req, res) => answers[req.url](res));
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  t.after(() => server.close());
  const get = (path) => fetchPage(`http://127.0.0.1:${server.address().port}${path}`, local);
  for (const path of ['/recipe', '/gzip', '/latin', '/moved']) assert.equal(readRecipe((await get(path)).html).ingredients, '3 dl lentils\n1 jalapeño', path);
  for (const path of ['/loop', '/inside', '/file', '/big', '/bomb', '/broken', '/cut', '/image', '/gone']) {
    await assert.rejects(get(path), { message: 'link_failed' }, path);
  }
});

test('recipes are read from the different ways sites write them', () => {
  assert.deepEqual(readRecipe(page(SOUP)), { title: 'Soup', portions: 6, makes: 'portions', ingredients: '3 dl lentils\n1 jalapeño', steps: 'Boil.', image: '' });
  const steps = (recipeInstructions) => readRecipe(page({ ...SOUP, recipeInstructions })).steps;
  assert.equal(steps(['Chop.', 'Boil.']), 'Chop.\nBoil.');
  assert.equal(steps([{ '@type': 'HowToStep', text: 'Chop.' }, { '@type': 'HowToStep', name: 'Boil.' }]), 'Chop.\nBoil.');
  assert.equal(steps([{ '@type': 'HowToSection', name: 'Sauce', itemListElement: [{ text: 'Whisk.' }, { text: 'Boil.' }] }]), 'Sauce:\nWhisk.\nBoil.');
  assert.equal(steps('<ol><li>Chop the jalape&ntilde;o.</li><li>Saut&#233; <b>slowly</b>.</li></ol>'), 'Chop the jalapeño.\nSauté slowly.');
  assert.equal(steps('&lt;p&gt;Bake at 200&amp;deg;C&lt;/p&gt;'), 'Bake at 200°C');
  assert.equal(steps(undefined), '');

  const image = (value) => readRecipe(page({ ...SOUP, image: value })).image;
  assert.equal(image('https://example.com/a.jpg?a=1&amp;b=2'), 'https://example.com/a.jpg?a=1&b=2');
  assert.equal(image(['/a.jpg', '/b.jpg']), '/a.jpg');
  assert.equal(image({ '@type': 'ImageObject', url: '/a.jpg' }), '/a.jpg');
  assert.equal(image([{ contentUrl: ['/a.jpg'] }]), '/a.jpg');
  for (const odd of [null, 5, [], {}, { '@id': '#image' }, [[]]]) assert.equal(image(odd), '');

  const portions = (recipeYield) => readRecipe(page({ ...SOUP, recipeYield })).portions;
  assert.deepEqual([portions(4), portions('4-6 servings'), portions(['8', '8 portioner']), portions('en form'), portions(null), portions('500 g')], [4, 4, 8, 4, 4, 4]);

  const makes = (recipeYield) => {
    const { portions: n, makes: what } = readRecipe(page({ ...SOUP, recipeYield }));
    return `${n} ${what}`;
  };
  for (const text of ['15 st', 'ca 15 st', '15-20 chokladbollar', '15 cookies', ['15', '15 stycken'], '15 pieces']) assert.equal(makes(text), '15 pieces', text);
  for (const text of [15, '15', '15 portioner', '15 stora portioner', '15 servings', ['15 portioner', '40 st']]) assert.equal(makes(text), '15 portions', text);

  assert.equal(readRecipe(page('{ broken', { '@graph': [{ '@type': 'WebPage' }, { mainEntity: { ...SOUP, '@type': ['Thing', 'Recipe'] } }] })).title, 'Soup');
  assert.equal(readRecipe(page([SOUP])).title, 'Soup');
  assert.equal(readRecipe(page('{"@type":"Recipe","name":"Line\nbreak","recipeIngredient":["eggs"]}')).title, 'Line break');
  assert.equal(readRecipe(page(SOUP).replace('ld+json', 'ld&#x2B;json')).title, 'Soup');
  assert.equal(readRecipe(`<SCRIPT id=x type='application/ld+json' >${JSON.stringify(SOUP)}</SCRIPT>`).title, 'Soup');
});

test('the photo and link come along, but a bad photo never stops the recipe', async (t) => {
  t.mock.method(console, 'error', () => {});
  let image;
  const answers = {
    '/short': (res) => res.writeHead(302, { location: '/recipes/soup' }).end(),
    '/recipes/soup': (res) => res.writeHead(200, { 'content-type': 'text/html' }).end(page({ ...SOUP, image })),
    '/recipes/soup.jpg': (res) => res.writeHead(200, { 'content-type': 'image/jpeg' }).end('photo'),
    '/drawing.svg': (res) => res.writeHead(200, { 'content-type': 'image/svg+xml' }).end('<svg/>'),
    '/page.jpg': (res) => res.writeHead(200, { 'content-type': 'text/html' }).end('login'),
    '/inside.jpg': (res) => res.writeHead(302, { location: 'http://192.168.1.1/camera.jpg' }).end(),
  };
  const server = createServer((req, res) => (answers[req.url] ?? ((other) => other.writeHead(404).end()))(res));
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}`;
  const get = (value) => {
    image = value;
    return recipeFromLink(`${base}/short`, local);
  };
  for (const good of ['soup.jpg', '/recipes/soup.jpg', `${base}/recipes/soup.jpg`]) {
    const { recipe, photo } = await get(good);
    assert.equal(Buffer.from(photo, 'base64').toString(), 'photo', good);
    assert.equal(recipe.source, `${base}/recipes/soup`);
    assert.ok(!('image' in recipe));
  }
  for (const bad of [undefined, '/gone.jpg', '/drawing.svg', '/page.jpg', '/inside.jpg', 'http://192.168.1.1/camera.jpg', 'file:///etc/passwd', 'http://', 'data:image/png;base64,AAAA']) {
    const { recipe, photo } = await get(bad);
    assert.deepEqual([recipe.title, photo], ['Soup', undefined], bad);
  }
});

test('pages without a recipe, or made to cause trouble', () => {
  for (const html of ['', '<p>Recipe</p>', page({ '@type': 'Recipe', name: 'Only a name' }), page(null), page(5), page({ '@type': 'RecipeCollection', recipeIngredient: [] })]) {
    assert.equal(readRecipe(html), null);
  }
  const long = readRecipe(page({ ...SOUP, name: 'x'.repeat(500), recipeIngredient: Array(2000).fill('2 dl milk'), recipeInstructions: Array(2000).fill('Stir the pot well.') }));
  assert.equal(long.title.length, 120);
  assert.ok(long.ingredients.length <= 5000 && long.ingredients.endsWith('2 dl milk'));
  assert.ok(long.steps.length <= 20_000);
  assert.doesNotThrow(() => readRecipe(page({ ...SOUP, name: {}, recipeIngredient: [null, {}, 5], recipeInstructions: [null, { itemListElement: [[], null] }] })));

  const started = performance.now();
  readRecipe('<script>'.repeat(500_000));
  readRecipe(page({ ...SOUP, recipeInstructions: '<br'.repeat(1_000_000) }));
  readRecipe(page({ ...SOUP, recipeInstructions: ' '.repeat(3_000_000) }));
  assert.ok(performance.now() - started < 3000);
});

test('the link page answers with an explanation, and saves nothing', async (t) => {
  t.mock.method(console, 'error', () => {});
  const { admin } = await fresh(t);
  const read = async (link) => (await admin('POST', 'recipes/read', { link })).error;
  assert.equal(await read('http://localhost:3210/'), 'link_failed');
  assert.equal(await read('Look! http://192.168.1.1/recipes'), 'link_failed');
  assert.equal(await read(''), 'bad_link');
  assert.equal(await read(7), 'bad_link');
  assert.deepEqual((await admin('GET', 'recipes')).recipes, []);
});
