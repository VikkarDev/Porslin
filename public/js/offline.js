// Copies of recipes, lists and weeks, plus changes that haven't been sent, in localStorage
import { api, h, showPrices, t } from './page.js';
import { sizeOf } from './prices.js';

// Per user, phones can be shared
let owner = null;
export const setOwner = (user) => (owner = user && `user ${user.id} `);
export const keyFor = (name) => owner + name;
export const draftKeyFor = (id) => keyFor(`draft ${id ?? 'new'}`);

const read = (key) => JSON.parse(localStorage.getItem(owner + key) ?? 'null');
const write = (key, value) => localStorage.setItem(owner + key, JSON.stringify(value));

export function forget(matches) {
  if (!owner) return;
  for (const key of Object.keys(localStorage)) {
    if (key.startsWith(owner) && matches(key.slice(owner.length))) localStorage.removeItem(key);
  }
}

// Worth retrying later
export const canWait = (problem) => ['network', 'server', 'login_needed'].includes(problem.message);

// Draws the saved copy first, then again if the server has something newer.
// Returns null when offline.
export async function showKept(key, path, draw) {
  const who = owner;
  const old = read(key);
  if (old) draw(old);
  try {
    const answer = await api('GET', path);
    if (owner !== who) return null;
    write(key, answer);
    if (JSON.stringify(answer) !== JSON.stringify(old)) draw(answer);
    return answer;
  } catch (problem) {
    if (!old || !canWait(problem)) throw problem;
    return null;
  }
}

let news;
let asking = false;
export async function askNews() {
  if (asking) return;
  asking = true;
  const before = news;
  news = (await api('GET', 'news').catch(() => null))?.v ?? null;
  asking = false;
  // The first time the page has just been fetched
  if (news && before !== undefined && news !== before) window.dispatchEvent(new Event('news'));
}

// Runs `update` when someone in the family has changed something, until the page is left
export function onNews(main, update) {
  window.addEventListener('news', function again() {
    if (main.isConnected) update().catch(() => {});
    else window.removeEventListener('news', again);
  });
}

// Drawing again what's already there would lose a tap
export function drawNew(draw) {
  let last;
  return (now, ...more) => {
    const text = JSON.stringify(now);
    if (text === last) return;
    last = text;
    draw(now, ...more);
  };
}

export function showOffline(main, isOffline, add) {
  const shown = main.querySelector('.offline');
  if (!isOffline) shown?.remove();
  else if (!shown) add(h('p', { class: 'help offline', role: 'status' }, t.offline));
}

export const pricesNow = () => (showPrices && read('prices')) || { shops: [], prices: [] };

// True if they changed. Old prices are better than none, so this never fails.
export async function loadPrices() {
  if (!showPrices) return false;
  const who = owner;
  const old = JSON.stringify(read('prices'));
  const answer = await api('GET', 'prices').catch(() => null);
  if (!answer || owner !== who) return false;
  write('prices', answer);
  return JSON.stringify(answer) !== old;
}

// Several hundred recipes. Phones have room for a bit more, but unsent changes must always fit.
const ROOM = 1_500_000;

// `v` is the server's name for exactly these recipes, so it only sends them when something is new
function keepRecipes(recipes, v = null) {
  forget((key) => key === 'recipes v');
  if (JSON.stringify(recipes).length >= ROOM) return forget((key) => key === 'recipes');
  write('recipes', recipes);
  if (v) write('recipes v', v);
}

// After saving something, so the next page waits for the server and doesn't show the old text
export const recipesChanged = () => forget((key) => key === 'recipes v');

export async function allRecipes() {
  const who = owner;
  const kept = read('recipes');
  const v = kept && read('recipes v');
  const answer = await api('GET', v ? `recipes?v=${v}` : 'recipes');
  if (answer.same) return kept;
  if (owner === who) keepRecipes(answer.recipes, answer.v);
  return answer.recipes;
}

async function oneRecipe(id) {
  const who = owner;
  const { recipe } = await api('GET', `recipes/${id}`);
  // Read here, all of them may have been kept meanwhile
  const kept = read('recipes') ?? [];
  const old = kept.find((other) => other.id === id);
  if (owner === who && JSON.stringify(old) !== JSON.stringify(recipe)) {
    keepRecipes(old ? kept.map((other) => (other === old ? recipe : other)) : [...kept, recipe]);
  }
  return recipe;
}

// All recipes, or the one with this id. Returns false when offline.
export async function showRecipesKept(id, draw) {
  const who = owner;
  const kept = read('recipes') ?? [];
  const old = id ? kept.find((recipe) => recipe.id === id) : kept.length ? kept : undefined;
  let shown;
  let timer;
  const drawOld = () => {
    shown = JSON.stringify(old);
    draw(old);
  };
  if (old && read('recipes v')) drawOld();
  else if (old) timer = setTimeout(drawOld, 400);
  try {
    const found = await (id ? oneRecipe(id) : allRecipes());
    clearTimeout(timer);
    if (owner === who && JSON.stringify(found) !== shown) draw(found);
    return true;
  } catch (problem) {
    clearTimeout(timer);
    if (!old || !canWait(problem)) throw problem;
    if (!shown) drawOld();
    return false;
  }
}

const waiting = () => read('waiting') ?? [];
const waitingFor = (list) => waiting().filter((change) => change.list === list);
export const isWaiting = (list) => waitingFor(list).length > 0;

// Same as `change` in src/lists.js
function apply(items, change) {
  const { id, text, section = 'other', done = false, by = null, prices = [] } = change;
  if (change.do === 'add') return items.some((item) => item.id === id) ? items : [...items, { id, text, section, done, by, prices }];
  if (change.do === 'remove') return items.filter((item) => item.id !== id);
  if (change.do === 'price') {
    const { price, shop } = change;
    const known = { shop, ...sizeOf(text), price };
    return items.map((item) => {
      if (sizeOf(item.text).name !== known.name) return item;
      const others = (item.prices ?? []).filter((one) => one.shop !== shop || (price !== null && one.unit !== known.unit));
      return { ...item, prices: price === null ? others : [known, ...others] };
    });
  }
  return items.map((item) => (item.id === id ? { ...item, [change.do]: change[change.do] } : item));
}

// Last known list with unsent changes applied
export function listNow(list) {
  const saved = read(`list ${list}`);
  if (!saved) return null;
  const changes = waitingFor(list);
  const chosen = changes.findLast((change) => change.do === 'shop') ?? saved;
  // Copies from before there were shops don't have `shops`
  return { shops: [], ...saved, shop: chosen.shop, items: changes.reduce(apply, saved.items) };
}

const kept = (start) => Object.keys(localStorage).filter((key) => key.startsWith(owner + start)).map((key) => key.slice((owner + start).length));

// Everything on the lists, and the ingredients planned from `monday` on
export function foodNow(monday) {
  const weeks = kept('week ').filter((day) => day >= monday);
  return {
    items: kept('list ').flatMap((id) => listNow(Number(id)).items.map(({ text }) => text)),
    ingredients: weeks.flatMap((day) => read(`week ${day}`).meals.map(({ ingredients }) => ingredients ?? '')).join('\n'),
  };
}

// What this person has typed on lists, the newest first
export const typedBefore = () => read('typed') ?? [];
export const rememberTyped = (name) =>
  write('typed', [name, ...typedBefore().filter((old) => old.toLowerCase() !== name.toLowerCase())].slice(0, 200));

export function addChanges(list, changes) {
  let n = waiting().at(-1)?.n ?? 0;
  write('waiting', [...waiting(), ...changes.map((change) => ({ ...change, list, n: ++n }))]);
}

function drop(sent) {
  const numbers = new Set(sent.map(({ n }) => n));
  write('waiting', waiting().filter(({ n }) => !numbers.has(n)));
}

const running = new Map();

// One at a time per list
export function sync(list) {
  if (!running.has(list)) running.set(list, run(list).finally(() => running.delete(list)));
  return running.get(list);
}

async function run(list) {
  const who = owner;
  let size = 100;
  let refused = null;
  do {
    const batch = waitingFor(list).slice(0, size);
    const saved = read(`list ${list}`);
    try {
      const answer = batch.length
        ? await api('POST', `lists/${list}/changes`, { changes: batch })
        : await api('GET', `lists/${list}${saved ? `?v=${saved.version}` : ''}`);
      // Another user logged in meanwhile
      if (owner !== who) return;
      if (batch.length) drop(batch);
      if (!answer.same) write(`list ${list}`, answer);
    } catch (problem) {
      if (canWait(problem) || owner !== who) throw problem;
      if (problem.message === 'list_gone') {
        drop(waitingFor(list));
        forget((key) => key === `list ${list}`);
        throw problem;
      }
      if (!batch.length) throw problem;
      // One bad change rejects the whole batch, so retry them one by one
      if (batch.length > 1) size = 1;
      else {
        drop(batch);
        refused = problem;
      }
    }
  } while (isWaiting(list));
  if (refused) throw refused;
}

export const syncLists = () => Promise.all(kept('list ').map((id) => sync(Number(id)).catch(() => {})));

export async function syncAll() {
  let refused = null;
  for (const list of new Set(waiting().map((change) => change.list))) {
    try {
      await sync(list);
    } catch (problem) {
      if (canWait(problem)) throw problem;
      refused = problem;
    }
  }
  return refused;
}
