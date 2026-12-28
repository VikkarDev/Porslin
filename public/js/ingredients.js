// Parses lines like "2 ½ dl milk" or "2-3 cloves garlic"

// Swedish first, then English and Norwegian. Unknown units end up in the name.
const MEASURES = 'g gram hg kg kilo ml cl dl l liter krm tsk msk tsp tbsp cup cups oz lb lbs ts ss'.split(' ');
const UNITS = new Set([
  ...MEASURES,
  ...`st nypa nypor burk burkar förp paket pkt påse påsar klyfta klyftor skiva skivor bit bitar knippe kruka krukor
   pinch clove cloves can cans pack packs slice slices piece pieces bunch
   stk boks bokser pk pakke pakker pose poser beger klype klyper fedd skive skiver bunt bunter potte potter`.split(/\s+/),
]);
const FRACTIONS = { '½': 1 / 2, '¼': 1 / 4, '¾': 3 / 4, '⅓': 1 / 3, '⅔': 2 / 3 };

const NUMBER = String.raw`\d{1,3}\s000|\d+\s+\d+/[1-9]\d*|\d+/[1-9]\d*|\d*\s?[½¼¾⅓⅔]|\d+(?:[.,]\d+)?`;
// "3 % milk" and "5-spice powder" don't start with an amount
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

// Swedish, Norwegian and English endings, so "onions" is the ingredient "onion"
const ENDING = /(?:arna|erna|orna|ena|ene|en|et|ar|er|or|na|es|n|t|s)$/;
const JOINS = /[,(/&]|\s(?:och|og|eller|and|or)\s/;
const AFTER_NAME = /\s(?:i|på|av|till|med|utan|uten|in|of|for|to|with)\s.*/;
const words = (text) => text.normalize('NFC').toLowerCase().match(/\p{L}{3,}/gu) ?? [];

function cut(word, ending) {
  const short = word.replace(ending, '');
  return short.length > 2 ? short : word;
}

function stems(word, isIngredient) {
  const stem = cut(word, ENDING);
  // Swedish "grädda" (to bake) isn't about "grädde" (cream)
  return [word, stem, isIngredient || stem !== word ? cut(stem, /[ae]$/) : stem];
}

function isAbout(said, word, isLast) {
  const forms = stems(said);
  // "crushed tomatoes": the last word is what it is, the others only count if they are long, like "chicken"
  if (!isLast) return word.length > 5 && forms.includes(word);
  const names = stems(word, true);
  return forms.some(
    (form) =>
      names.includes(form) ||
      // The end of a longer word, Swedish and Norwegian write words together
      (said.length > 3 && names.some((name) => name.endsWith(form))) ||
      // Or the start of one
      (form.length > 4 && word.startsWith(`${form}s`)) ||
      // Swedish "saltat" (salted): salt
      said.replace(/a[dt]?e?$/, '') === word,
  );
}

// A guess, the page can always show all of them
export function ingredientsIn(step, ingredients) {
  const said = words(step);
  return ingredients.filter(({ name }) => {
    if (name.endsWith(':')) return false;
    return name.toLowerCase().split(JOINS).some((part) => {
      const own = words(part.replace(AFTER_NAME, ''));
      return own.some((word, n) => said.some((one) => isAbout(one, word, n === own.length - 1)));
    });
  });
}

const TIME = new RegExp(
  String.raw`(?:^|[^\p{L}\d])(${NUMBER}|(?:en|én|ett|an|one)(?!\s+timer))(?:\s*(?:[-–]|till|to)\s*(?:${NUMBER}))?\s*(min|minut\p{L}*|h|tim|timm\p{L}*|timen?|timer|hours?)(?!\p{L})`,
  'giu',
);

const HALF_HOUR = /(\b(?:och|og|and)\s+(?:en\s+|a\s+)?)?(?:half an hour|half hour|halv ?timm?e)/giu;
const AND_A_HALF = /(hours?|timm\p{L}*|timen?|timer)\s+(?:och en halv|og en halv|and a half)(?!\p{L})/giu;

// The first time in a step. The shortest one in "20-25 minutes", so nothing burns.
export function minutesIn(text) {
  // "One and a half hours" gives no timer, better than a wrong one
  const step = text.replace(HALF_HOUR, (all, and) => (and ? ' ' : '30 min')).replace(AND_A_HALF, '$1 30 min');
  const [first, second] = step.matchAll(TIME);
  if (!first) return null;
  const isHours = ([, , unit]) => !/^m/i.test(unit);
  const minutes = (time) => (/^\p{L}/u.test(time[1]) ? 1 : toNumber(time[1])) * (isHours(time) ? 60 : 1);
  let total = minutes(first);
  if (second && isHours(first) && !isHours(second)) {
    const between = step.slice(first.index + first[0].length, second.index);
    if (/^\s*(?:och|og|and|,)?\s*$/i.test(between)) total += minutes(second);
  }
  // Nobody keeps the page open longer than that
  return total > 0 && total <= 180 ? Math.max(1, Math.round(total)) : null;
}
