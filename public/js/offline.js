// Copies of recipes, lists and weeks, plus changes that haven't been sent, in localStorage
import { api } from './page.js';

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

// Several hundred recipes. Phones have room for a bit more, but unsent changes must always fit.
const ROOM = 1_500_000;

function keepRecipes(recipes) {
  if (JSON.stringify(recipes).length < ROOM) write('recipes', recipes);
  else forget((key) => key === 'recipes');
}

// All recipes, or the one with this id. Returns false when offline.
// Gives the server a moment first, so a recipe that was just changed doesn't show the old text.
export async function showRecipesKept(id, draw) {
  const who = owner;
  const kept = read('recipes') ?? [];
  const old = id ? kept.find((recipe) => recipe.id === id) : kept.length ? kept : undefined;
  let shown;
  const drawOld = () => {
    shown = JSON.stringify(old);
    draw(old);
  };
  const timer = old && setTimeout(drawOld, 400);
  try {
    const { recipe, recipes } = await api('GET', id ? `recipes/${id}` : 'recipes');
    clearTimeout(timer);
    if (owner !== who) return true;
    // Read again, all of them may have been kept meanwhile
    keepRecipes(recipes ?? [...(read('recipes') ?? []).filter((other) => other.id !== id), recipe]);
    if (JSON.stringify(recipe ?? recipes) !== shown) draw(recipe ?? recipes);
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
  const { id, text, section = 'other', done = false } = change;
  if (change.do === 'add') return items.some((item) => item.id === id) ? items : [...items, { id, text, section, done }];
  if (change.do === 'remove') return items.filter((item) => item.id !== id);
  return items.map((item) => (item.id === id ? { ...item, [change.do]: change[change.do] } : item));
}

// Last known list with unsent changes applied
export function listNow(list) {
  const saved = read(`list ${list}`);
  return saved && { ...saved, items: waitingFor(list).reduce(apply, saved.items) };
}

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
