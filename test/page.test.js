import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { addUp, amountText, parseIngredient, toBuy } from '../public/js/ingredients.js';
import { sectionGuesser } from '../src/sections.js';

const PUBLIC = new URL('../public/', import.meta.url);
const read = (path) => readFileSync(new URL(path, PUBLIC), 'utf8');
const files = readdirSync(new URL('languages/', PUBLIC)).filter((file) => file.endsWith('.json'));
const english = JSON.parse(read('languages/en.json'));

const braces = (text) => (text.match(/\{\w+\}/g) ?? []).sort();
const COUNTED = ['portions', 'portionsEach', 'left', 'showFound', 'itemsAdded', 'itemsRemoved'];
const PLURAL = ['zero', 'one', 'two', 'few', 'many', 'other'];

for (const file of files) {
  test(`${file} fits the page`, () => {
    const own = JSON.parse(read(`languages/${file}`));
    assert.doesNotThrow(() => new Intl.PluralRules(file.replace('.json', '')), 'the file name must be a language code');
    assert.ok(own.languageName, 'languageName is missing');
    const compare = (mine, original, where) => {
      for (const [key, text] of Object.entries(mine)) {
        if (COUNTED.includes(where)) {
          assert.ok(PLURAL.includes(key), `unknown plural form: ${key}`);
          continue;
        }
        assert.ok(key in original, `unknown entry: ${where} ${key}`);
        if (typeof original[key] === 'object') compare(text, original[key], key);
        else assert.deepEqual(braces(text), braces(original[key]), `words in braces differ: ${where} ${key}`);
      }
    };
    compare(own, english, '');
    for (const key of COUNTED) if (own[key]) assert.ok(own[key].other, `${key} needs "other"`);
  });
}

test('compose.yaml uses this version', () => {
  const { version } = JSON.parse(read('../package.json'));
  assert.ok(read('../compose.yaml').includes(`image: ghcr.io/vikkardev/porslin:${version}`));
});

test('Swedish has every text', () => {
  const swedish = JSON.parse(read('languages/sv.json'));
  assert.deepEqual(Object.keys(swedish), Object.keys(english));
  for (const group of ['errors', 'sections', 'foods']) assert.deepEqual(Object.keys(swedish[group]), Object.keys(english[group]));
});

test('every text and error the code uses exists', () => {
  for (const file of readdirSync(new URL('js/', PUBLIC))) {
    for (const [, key] of read(`js/${file}`).matchAll(/\bt\.(\w+)/g)) assert.ok(key in english, `${file}: ${key}`);
  }
  for (const file of ['server', 'recipes', 'lists', 'week', 'fetch-page'].map((name) => `../src/${name}.js`)) {
    for (const [, key] of read(file).matchAll(/new Refused\(\d+, '(\w+)'\)/g)) {
      // Can't be triggered from the page
      if (!['bad_request', 'admin_only', 'not_yourself'].includes(key)) assert.ok(key in english.errors, key);
    }
  }
});

test('ingredients are read the way people write them', () => {
  const read = (line) => {
    const { amount, to, unit, name } = parseIngredient(line);
    return [amount, to, unit, name];
  };
  assert.deepEqual(read('500 g nötfärs'), [500, null, 'g', 'nötfärs']);
  assert.deepEqual(read('500g nötfärs'), [500, null, 'g', 'nötfärs']);
  assert.deepEqual(read('1,5 dl mjölk'), [1.5, null, 'dl', 'mjölk']);
  assert.deepEqual(read('- 2 ½ dl mjölk'), [2.5, null, 'dl', 'mjölk']);
  assert.deepEqual(read('½ tsk salt'), [0.5, null, 'tsk', 'salt']);
  assert.deepEqual(read('1 1/2 cups flour'), [1.5, null, 'cups', 'flour']);
  assert.deepEqual(read('1/2 citron'), [0.5, null, '', 'citron']);
  assert.deepEqual(read('2-3 klyftor vitlök'), [2, 3, 'klyftor', 'vitlök']);
  assert.deepEqual(read('1 000 g mjöl'), [1000, null, 'g', 'mjöl']);
  assert.deepEqual(read('2 morötter'), [2, null, '', 'morötter']);
  assert.deepEqual(read('3 bitar'), [3, null, '', 'bitar']);
  for (const plain of ['salt', '3 % grädde', '1,5 % mjölk', '5-kryddapulver', '1/0 dl fel', '12']) {
    assert.deepEqual(read(plain), [null, null, '', plain]);
  }
});

test('amounts follow the portions', () => {
  const show = (line, times, language = 'sv') => amountText(parseIngredient(line), times, language);
  assert.equal(show('500 g nötfärs', 1), '500 g');
  assert.equal(show('500 g nötfärs', 1.5), '750 g');
  assert.equal(show('1 dl mjölk', 0.5), '½ dl');
  assert.equal(show('1 dl mjölk', 4 / 3), '1⅓ dl');
  assert.equal(show('1,2 dl mjölk', 1), '1,2 dl');
  assert.equal(show('1,2 dl mjölk', 1, 'en'), '1.2 dl');
  assert.equal(show('2-3 klyftor vitlök', 2), '4–6 klyftor');
  assert.equal(show('salt', 2), '');
});

test('an amount from a recipe is read the same way again in a list', () => {
  for (const language of files.map((file) => file.replace('.json', ''))) {
    for (const [line, times, amount] of [['500 g mjöl', 2.5, 1250], ['500 g mjöl', 25, 12500], ['1 dl mjölk', 1.5, 1.5], ['1,2 dl mjölk', 1, 1.2]]) {
      const parsed = parseIngredient(line);
      const again = parseIngredient(`${amountText(parsed, times, language)} ${parsed.name}`);
      assert.deepEqual([again.amount, again.unit, again.name], [amount, parsed.unit, parsed.name], `${language}: ${line} x ${times}`);
    }
  }
});

test('the same ingredient is added together when the units match', () => {
  const sum = (...parts) => addUp(parts.map(([ingredients, times = 1]) => ({ ingredients, times }))).map((one) => `${amountText(one, 1, 'sv')} ${one.name}`.trim());
  assert.deepEqual(sum(['1 gul lök'], ['2 Gul lök']), ['3 gul lök']);
  assert.deepEqual(sum(['1 onion\n5 dl water'], ['2 onions']), ['3 onions', '5 dl water']);
  assert.deepEqual(sum(['2 dl mjölk\n1 l mjölk'], ['1,5 dl mjölk', 2]), ['5 dl mjölk', '1 l mjölk']);
  assert.deepEqual(sum(['2-3 klyftor vitlök'], ['1 klyftor vitlök']), ['3–4 klyftor vitlök']);
  assert.deepEqual(sum(['salt'], ['Salt\n\n1 tsk salt']), ['salt', '1 tsk salt']);
  assert.deepEqual(sum(['½ citron', 3]), ['1½ citron']);
  assert.deepEqual(sum(['']), []);
});

test('things that are sold whole are rounded up', () => {
  const buy = (...parts) => addUp(parts.map(([ingredients, times]) => ({ ingredients, times }))).map(toBuy).map((one) => `${amountText(one, 1, 'sv')} ${one.name}`.trim());
  assert.deepEqual(buy(['3 ägg\n6 dl mjölk\nsalt', 5 / 4]), ['4 ägg', '7½ dl mjölk', 'salt']);
  assert.deepEqual(buy(['½ citron', 1], ['½ citron', 1]), ['1 citron']);
  assert.deepEqual(buy(['1 burk tomater', 1 / 3], ['1 burk tomater', 1 / 3], ['1 burk tomater', 1 / 3]), ['1 burk tomater']);
  assert.deepEqual(buy(['2-3 klyftor vitlök', 1 / 2]), ['1–2 klyftor vitlök']);
  assert.deepEqual(buy(['2-3 morötter', 1 / 4]), ['1 morötter']);
});

test('items land in the right shop section', () => {
  const guess = sectionGuesser(files.map((file) => JSON.parse(read(`languages/${file}`))));
  const right = {
    produce: ['2 gul lök', '2 gula lökar', 'Vitlök', '3 onions'],
    dairy: ['2 l mjölk', 'vispgrädde', '12 eggs', 'riven ost 17%'],
    meat: ['500 g nötfärs', 'köttbullar', '600 g laxfilé', 'kycklinglårfilé', '2 salmon fillets'],
    pantry: ['3 dl kokosmjölk', 'krossade tomater', 'ströbröd', 'tonfisk i olja', 'olive oil'],
    bread: ['tortillabröd'],
    frozen: ['frysta ärtor'],
    household: ['toalettpapper'],
    other: ['frost', 'glödlampa', '<b>', '12'],
  };
  for (const [section, items] of Object.entries(right)) for (const item of items) assert.equal(guess(item), section, item);
});
