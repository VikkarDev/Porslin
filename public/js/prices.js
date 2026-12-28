// What things cost. Used by the server too.
import { foodCalled, isWater } from './foods.js';
import { parseIngredient } from './ingredients.js';

// The first one is used until the admin picks another
export const CURRENCIES = ['SEK', 'USD', 'EUR', 'GBP', 'NOK', 'DKK'];

const SIZES = {
  g: { g: 1, gram: 1, hg: 100, kg: 1000, kilo: 1000, oz: 28, lb: 454, lbs: 454 },
  ml: { ml: 1, cl: 10, dl: 100, l: 1000, liter: 1000, krm: 1, tsk: 5, tsp: 5, ts: 5, msk: 15, tbsp: 15, ss: 15, cup: 240, cups: 240 },
};
const SAME = { st: '', stk: '', pie: '', pac: 'pak', pkt: 'pak', pk: 'pak', för: 'pak' };

// "butter, softened" and "butter (unsalted)" are butter
function plainName(text) {
  const name = text.normalize('NFC').toLowerCase();
  const short = name.split(/[,(]/)[0].trim() || name;
  return foodCalled(short)?.name ?? short.replace(/s$/, '');
}

// "1 kg butter" and "500 g butter" get the same name and unit, so one price works for both.
// The amount is 0 if there is none.
export function sizeOf(text) {
  const parsed = parseIngredient(text);
  const word = parsed.unit.toLowerCase();
  const name = plainName(parsed.name);
  const number = parsed.to ?? parsed.amount;
  const amount = number === null ? 0 : number || 1;
  for (const [unit, sizes] of Object.entries(SIZES)) {
    if (Object.hasOwn(sizes, word)) return { name, unit, amount: amount * sizes[word] };
  }
  // The first letters are the same in "burk" and "burkar"
  const short = word.slice(0, 3);
  return { name, unit: SAME[short] ?? short, amount };
}

// 0 if unknown
function gramsOf({ name, unit, amount }) {
  if (unit === 'g') return amount;
  const { perDl = 0, each = 0 } = foodCalled(name) ?? {};
  if (unit === 'ml') return (amount * perDl) / 100;
  return unit === '' ? amount * each : 0;
}

// `prices` are the known ones, newest first: { shop, name, unit, amount, price }.
// A price without an amount only fits an item without one: "eggs" may have been a whole box.
export function priceOf({ text, prices = [] }, shop) {
  const size = sizeOf(text);
  const known = prices.filter((one) => one.shop === shop && one.name === size.name);
  if (!size.amount) return known.find(({ unit }) => unit === size.unit) ?? known[0];
  const usable = known.filter(({ amount }) => amount);
  return usable.find(({ unit }) => unit === size.unit) ?? (gramsOf(size) ? usable.find(gramsOf) : undefined);
}

// null if there is no price that fits
export function costOf(item, shop) {
  const known = priceOf(item, shop);
  if (!known) return null;
  const size = sizeOf(item.text);
  if (!size.amount) return known.price;
  const share = size.unit === known.unit ? size.amount / known.amount : gramsOf(size) / gramsOf(known);
  return known.price * share;
}

// Every ingredient that costs something, with the shop its price is from.
// "Salt and pepper" and other lines without an amount don't count.
export function costsIn(ingredients, { shops, prices }) {
  return ingredients.split('\n').flatMap((line) => {
    const text = line.trim();
    if (!sizeOf(text).amount || isWater(sizeOf(text).name)) return [];
    const item = { text, prices };
    const shop = shops.find(({ id }) => costOf(item, id) !== null)?.id;
    return [{ text, shop, cost: shop === undefined ? null : costOf(item, shop) }];
  });
}

// For a menu. "liter" is the same choice as "l", and no unit the same as "pieces". Other units are added last.
export function unitChoices(unit, words) {
  const meaning = (word) => {
    const size = sizeOf(`1 ${word} x`);
    return `${size.amount} ${size.unit}`;
  };
  const chosen = words.find((word) => meaning(word) === meaning(unit));
  return chosen ? { words, chosen } : { words: [...words, unit], chosen: unit };
}

// What to buy when the recipe says "2 dl flour". Not known for cans and such.
export function usualSize(text) {
  const { name, unit } = sizeOf(text);
  const { perDl, each } = foodCalled(name) ?? {};
  // What weighs 100 g per dl is mostly sold by the litre, like milk
  if (unit === 'g' || (unit === 'ml' && perDl && perDl !== 100) || (unit === '' && each)) return '1 kg';
  return { ml: '1 l', '': '1' }[unit];
}
