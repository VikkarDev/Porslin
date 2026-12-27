// Parses lines like "2 ½ dl mjölk" or "2-3 klyftor vitlök"

// Swedish first, then English. Unknown units end up in the name.
const MEASURES = 'g gram hg kg kilo ml cl dl l liter krm tsk msk tsp tbsp cup cups oz lb lbs'.split(' ');
const UNITS = new Set([
  ...MEASURES,
  ...`st nypa nypor burk burkar förp paket pkt påse påsar klyfta klyftor skiva skivor bit bitar knippe kruka krukor
   pinch clove cloves can cans pack packs slice slices piece pieces bunch`.split(/\s+/),
]);
const FRACTIONS = { '½': 1 / 2, '¼': 1 / 4, '¾': 3 / 4, '⅓': 1 / 3, '⅔': 2 / 3 };

const NUMBER = String.raw`\d{1,3}\s000|\d+\s+\d+/[1-9]\d*|\d+/[1-9]\d*|\d*\s?[½¼¾⅓⅔]|\d+(?:[.,]\d+)?`;
// "3 % grädde" and "5-kryddapulver" don't start with an amount
const LINE = new RegExp(String.raw`^(${NUMBER})(?:\s*[-–]\s*(${NUMBER}))?(?!\s*%|[\d.,/–-])\s*(.*)$`, 'u');

function toNumber(text) {
  if (/^\d+\s000$/.test(text)) return Number(text.replace(/\s/, ''));
  const [, whole, top, bottom] = text.match(/^(?:(\d+)\s+)?(\d+)\/(\d+)$/) ?? [];
  if (bottom) return Number(whole ?? 0) + top / bottom;
  const sign = FRACTIONS[text.at(-1)];
  if (sign) return Number(text.slice(0, -1)) + sign;
  return Number(text.replace(',', '.'));
}

// `to` is the 3 in "2-3"
export function parseIngredient(line) {
  const text = line.replace(/^\s*[-•*]\s+/, '').trim();
  const [, from, to, rest] = text.match(LINE) ?? [];
  if (!from || !rest) return { amount: null, to: null, unit: '', name: text };
  const [, word, after] = rest.match(/^(\p{L}+)\.?\s+(.+)$/u) ?? [];
  const hasUnit = word && UNITS.has(word.toLowerCase());
  return {
    amount: toNumber(from),
    to: to ? toNumber(to) : null,
    unit: hasUnit ? word : '',
    name: hasUnit ? after : rest,
  };
}

function formatNumber(value, language) {
  const whole = Math.floor(value);
  const sign = Object.keys(FRACTIONS).find((key) => Math.abs(value - whole - FRACTIONS[key]) < 0.01);
  if (sign && value < 10) return `${whole || ''}${sign}`;
  // No thousands separator, the result gets parsed again (1,250 would be 1.25)
  const digits = value < 10 ? 2 : value < 100 ? 1 : 0;
  return new Intl.NumberFormat(language, { maximumFractionDigits: digits, useGrouping: false }).format(value);
}

export function amountText({ amount, to, unit }, times, language) {
  if (amount === null) return '';
  const numbers = [amount, to].filter((value) => value !== null).map((value) => formatNumber(value * times, language));
  return `${numbers.join('–')} ${unit}`.trim();
}

// Same key = can be added together
export const ingredientKey = ({ amount, unit, name }) =>
  [amount === null, unit.toLowerCase(), name.normalize('NFC').toLowerCase().replace(/s$/, '')].join('|');

// Nobody can buy 3¾ eggs
export function toBuy(ingredient) {
  const { amount, to, unit } = ingredient;
  if (amount === null || MEASURES.includes(unit.toLowerCase())) return ingredient;
  // Not quite up, 3 × ⅓ can end up just above 1
  const [least, most] = [amount, to ?? amount].map((value) => Math.ceil(value - 0.01));
  return { ...ingredient, amount: least, to: most === least ? null : most };
}

// parts: [{ ingredients, times }]
export function addUp(parts) {
  const sums = new Map();
  for (const { ingredients, times } of parts) {
    for (const line of ingredients.split('\n').filter((text) => text.trim())) {
      const one = parseIngredient(line);
      const key = ingredientKey(one);
      const sum = sums.get(key) ?? { ...one, amount: one.amount && 0, to: one.amount && 0 };
      if (one.amount !== null) {
        sum.amount += one.amount * times;
        sum.to += (one.to ?? one.amount) * times;
      }
      if (one.name.length > sum.name.length) sum.name = one.name;
      sums.set(key, sum);
    }
  }
  return [...sums.values()].map((sum) => ({ ...sum, to: sum.to === sum.amount ? null : sum.to }));
}
