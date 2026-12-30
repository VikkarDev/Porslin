// Costs and price forms for lists, recipes and weeks
import { mondayOf, today } from './dates.js';
import { amountText, parseIngredient } from './ingredients.js';
import { drawNew, foodNow, loadPrices, onNews, pricesNow, showKept, showOffline, syncLists } from './offline.js';
import { api, count, currencySign, errorText, field, fill, form, h, language, leaveTo, money, picker, say, searchField, t, wordsIn } from './page.js';
import { costOf, costsIn, priceOf, sizeOf, unitChoices, usualSize } from './prices.js';

export const priceInput = {
  inputmode: 'decimal',
  pattern: String.raw`\d{1,6}([.,]\d{1,2})?`,
  autocomplete: 'off',
};
export const toPrice = (typed) => (typed ? Number(typed.replace(',', '.')) : null);
export const number = (value) => new Intl.NumberFormat(language, { maximumFractionDigits: 2, useGrouping: false }).format(value);

// null when no prices are known
export function addCosts(costs) {
  const known = costs.filter((cost) => cost !== null);
  return known.length ? known.reduce((sum, cost) => sum + cost, 0) : null;
}

// Two rows with butter need only one price
export function oneOfEach(items) {
  const keyOf = ({ text }) => Object.values(sizeOf(text)).slice(0, 2).join('|');
  return [...new Map(items.map((item) => [keyOf(item), item])).values()];
}

// "About 126 kr" and a link to the prices
export function costLine(cost, missing, href, help) {
  const text = cost === null ? t.addPrices : missing ? count(t.pricesMissing, missing) : t.prices;
  return [
    cost === null ? null : h('span', {}, h('strong', {}, fill(t.about, { price: money(cost) })), help ? h('span', { class: 'help' }, help) : null),
    href ? h('a', { href }, text) : null,
  ].filter(Boolean);
}

export const pricesHelp = (shop, shops) =>
  shops.length > 1 ? fill(t.pricesHelpAt, { shop: shops.find(({ id }) => id === shop)?.name }) : t.pricesHelp;

function sizeText({ unit, amount }, word) {
  if (unit === 'g') return amount < 1000 ? `${number(amount)} g` : `${number(amount / 1000)} kg`;
  if (unit === 'ml') return amount < 1000 ? `${number(amount / 100)} dl` : `${number(amount / 1000)} l`;
  return `${number(amount)} ${unit && word}`.trim();
}

const sizeInput = { maxlength: 10, inputmode: 'decimal', autocomplete: 'off' };

// Fills in the number and makes a menu for the unit. `typed` gives "500 g" back, or nothing without a number.
function withUnit(input, size, food) {
  const { amount, to, unit } = parseIngredient(`${size} x`);
  const { words, chosen } = unitChoices(unit, t.units.split(/,\s*/));
  input.value = amount === null ? '' : number(to ?? amount);
  const menu = h('select', { 'aria-label': `${t.unit}, ${food}` }, words.map((word) => h('option', { selected: word === chosen }, word)));
  const typed = () => {
    const typedNumber = input.value.trim();
    // "12 eggs", not "12 pieces eggs"
    const counted = !sizeOf(`1 ${menu.value} x`).unit;
    return counted || !typedNumber ? typedNumber : `${typedNumber} ${menu.value}`;
  };
  return { menu, typed };
}

// For recipes the amount is asked for too, nobody knows what 2 dl of flour cost
export function ingredientPricesPage(main, ingredients, back, onlyMissing) {
  const known = pricesNow();
  const costs = oneOfEach(costsIn(ingredients, known));
  const missing = costs.filter(({ cost }) => cost === null);
  const rows = (onlyMissing ? missing : [...missing, ...costs.filter(({ cost }) => cost !== null)]).map(({ text, shop }) => {
    const parsed = parseIngredient(text);
    const old = shop === undefined ? null : priceOf({ text, prices: known.prices }, shop);
    const price = h('input', { ...priceInput, value: old ? number(old.price) : '', 'aria-label': `${t.price}, ${parsed.name}` });
    const amount = h('input', { ...sizeInput, 'aria-label': `${t.amount}, ${parsed.name}` });
    const size = withUnit(amount, old ? sizeText(old, parsed.unit) : (usualSize(text) ?? amountText(parsed, 1, language)), parsed.name);
    // Only named if it isn't the shop the page asks about
    const elsewhere = old && old.shop !== known.shops[0].id && known.shops.find(({ id }) => id === old.shop).name;
    const before = [price.value, size.typed()].join();
    // null if nothing was typed
    const typed = () => {
      if ([price.value, size.typed()].join() === before || (!price.value && !old)) return null;
      if (!price.value) return { text, price: null, shop: old.shop };
      const paid = { text: `${size.typed()} ${parsed.name}`.trim().slice(0, 200), price: toPrice(price.value), shop: old?.shop ?? known.shops[0].id };
      if (costOf({ text, prices: [{ ...paid, ...sizeOf(paid.text) }] }, paid.shop) !== null) return paid;
      amount.focus();
      throw new Error('bad_amount');
    };
    const row = h(
      'li',
      {},
      h('span', {}, parsed.name, ' ', h('span', { class: 'help' }, [amountText(parsed, 1, language), elsewhere].filter(Boolean).join(', '))),
      h('span', { class: 'paid' }, price, `${currencySign()} ${t.for}`, amount, size.menu),
    );
    return { row, typed };
  });
  const leave = () => leaveTo(back);
  if (!rows.length || !known.shops.length) return leave();
  main.append(
    h('h1', {}, t.prices),
    h('p', { class: 'help' }, `${pricesHelp(known.shops[0].id, known.shops)} ${t.amountHelp}`),
    form(
      h('ul', { class: 'rows prices' }, rows.map(({ row }) => row)),
      t.save,
      async () => {
        const prices = rows.map(({ typed }) => typed()).filter(Boolean);
        if (prices.length) await api('POST', 'prices', { prices });
        await loadPrices();
        leave();
      },
      h('button', { type: 'button', class: 'quiet', onclick: leave }, t.cancel),
    ),
  );
}

const shortName = (text) => {
  const { name } = parseIngredient(text);
  return name.split(/[,(]/)[0].trim() || name;
};

let search = '';
let shop;

// All prices, and the food on the lists and in the week that has none
export async function allPricesPage(main, top) {
  // Only one row at a time has an open form
  let editing = null;
  let rows = [];
  const where = h('div', { class: 'where' });
  const find = searchField(
    search,
    (typed) => {
      search = typed;
      show();
    },
    t.searchPrices,
  );
  const shown = h('div');

  function draw() {
    const { shops, prices } = pricesNow();
    if (!shops.some(({ id }) => id === shop)) shop = shops[0]?.id;
    const choose = (event) => {
      shop = Number(event.target.value);
      editing = null;
      draw();
      where.querySelector('select').focus();
    };
    where.hidden = shops.length < 2;
    where.replaceChildren(
      picker(t.shop, { onchange: choose }, shops.map(({ id, name }) => ({ value: id, name })), shop),
      h('button', { class: 'dots', 'aria-label': t.changeShop, onclick: () => (location.hash = `lists/prices/shop/${shop}`) }, '•••'),
    );

    const { items, ingredients } = foodNow(mondayOf(today()));
    const missing = [
      ...items.filter((text) => costOf({ text, prices }, shop) === null),
      ...costsIn(ingredients, { shops: [{ id: shop }], prices }).filter(({ cost }) => cost === null).map(({ text }) => text),
    ];
    const byName = (a, b) => a.name.localeCompare(b.name, language);
    const oneEach = new Map([...missing].reverse().map((text) => [sizeOf(text).name, text]));
    rows = [
      ...[...oneEach]
        .map(([key, text]) => ({ key, text, name: shortName(text), size: amountText(parseIngredient(text), 1, language) }))
        .sort(byName),
      ...prices
        .filter((one) => one.shop === shop)
        .map((known) => {
          // Prices from before the text was saved don't have one
          const text = known.text || `${known.amount ? sizeText(known, known.unit) : ''} ${known.name}`.trim();
          return { key: `${known.name}|${known.unit}`, known, text, name: shortName(text), size: amountText(parseIngredient(text), 1, language) };
        })
        .sort(byName),
    ];
    show();
  }

  function show() {
    const words = wordsIn(search);
    const matches = rows.filter(({ name }) => words.every((word) => name.toLowerCase().includes(word)));
    const part = (title, some) => (some.length ? [h('h2', {}, title), h('ul', { class: 'items' }, some.map(priceRow))] : []);
    find.hidden = !rows.length;
    shown.replaceChildren(
      ...part(t.noPriceYet, matches.filter(({ known }) => !known)),
      ...part(t.yourPrices, matches.filter(({ known }) => known)),
      ...(matches.length ? [] : [h('p', { class: 'help', role: 'status' }, rows.length ? t.nothingFound : t.noPrices)]),
    );
  }

  const edit = (key) => {
    const before = editing;
    editing = key;
    show();
    (shown.querySelector('form input') ?? document.getElementById(`price ${before}`))?.focus();
  };

  async function save(prices) {
    await api('POST', 'prices', { prices });
    await loadPrices();
    if (main.isConnected) draw();
  }

  function priceRow(row) {
    const { key, known, name, size } = row;
    if (key === editing) return h('li', {}, priceForm(row));
    const open = { id: `price ${key}`, onclick: () => edit(key) };
    return h(
      'li',
      {},
      h('span', { class: 'named' }, name, h('span', { class: 'help' }, size)),
      known ? h('span', { class: 'help price' }, money(known.price, true)) : null,
      known
        ? h('button', { ...open, class: 'dots', 'aria-label': fill(t.changeItem, { name }) }, '•••')
        : h('button', { ...open, class: 'link', 'aria-label': `${t.addPrice}, ${name}` }, t.addPrice),
    );
  }

  function priceForm({ known, text, name, size }) {
    const here = shop;
    const forget = known && { text, price: null, shop: here, forget: known.unit };
    // A price for just "eggs" has no amount
    const amount = field(t.amount, 'size', { ...sizeInput, required: known ? Boolean(known.amount) : true });
    amount.classList.add('makes');
    const input = amount.querySelector('input');
    const bought = withUnit(input, known ? size : (usualSize(text) ?? size), name);
    input.after(bought.menu);
    const send = async (typed) => {
      const paid = { text: `${bought.typed()} ${name}`.trim(), price: toPrice(typed.price), shop: here };
      const now = sizeOf(paid.text);
      const understood = !bought.typed() || (now.amount && now.name === sizeOf(`1 ${name}`).name);
      const fits = known || costOf({ text, prices: [{ ...paid, ...now }] }, here) !== null;
      if (!understood || !fits) throw new Error('bad_amount');
      editing = null;
      await save(known && now.unit !== known.unit ? [forget, paid] : [paid]);
    };
    const remove = async () => {
      try {
        editing = null;
        await save([forget]);
        say(fill(t.removed, { name }), () => save([{ text, price: known.price, shop: here }]).catch((problem) => say(errorText(problem))));
      } catch (problem) {
        say(errorText(problem));
      }
    };
    return form(
      [
        h('p', { class: 'named' }, name),
        h(
          'div',
          { class: 'pair' },
          field(`${t.price} (${currencySign()})`, 'price', { ...priceInput, value: known ? number(known.price) : '' }),
          amount,
        ),
      ],
      t.save,
      send,
      [
        known ? h('button', { type: 'button', onclick: remove }, t.remove) : null,
        h('button', { type: 'button', class: 'quiet', onclick: () => edit(null) }, t.cancel),
      ].filter(Boolean),
    );
  }

  const drawPrices = drawNew(() => {
    if (!main.hasChildNodes()) main.append(...top, where, find, shown);
    draw();
  });
  const load = async () => {
    const update = () => editing || drawPrices([pricesNow(), foodNow(mondayOf(today()))]);
    const answer = await showKept('prices', 'prices', update);
    showOffline(main, !answer, (note) => where.before(note));
    if (!answer) return;
    await syncLists();
    if (main.isConnected) update();
  };
  await load();
  onNews(main, load);
}
