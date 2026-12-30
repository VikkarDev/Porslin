// Shared by all pages

export let language = 'en';
// Texts for the current language, English where something is missing
export let t;
let english;

async function loadTexts(code) {
  const response = await fetch(`/languages/${code}.json`).catch(() => null);
  if (!response?.ok) throw new Error('network');
  return response.json();
}

export async function setLanguage(next) {
  const [first, own] = await Promise.all([english ?? loadTexts('en'), next === 'en' ? {} : loadTexts(next)]);
  english = first;
  t = { ...english, ...own };
  for (const group of ['errors', 'sections']) t[group] = { ...english[group], ...own[group] };
  language = next;
  localStorage.setItem('language', next);
}

export const fill = (text, values) => text.replace(/\{(\w+)\}/g, (all, key) => values[key] ?? all);

export const count = (forms, n) => fill(forms[new Intl.PluralRules(language).select(n)] ?? forms.other, { n });

let currency;
// The admin can turn off everything about prices
export let showPrices = true;
export function setPrices(code, show) {
  currency = code;
  showPrices = show;
}

const moneyFormat = (digits, code = currency) =>
  new Intl.NumberFormat(language, {
    style: 'currency',
    currency: code,
    currencyDisplay: 'narrowSymbol',
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });
export const currencySign = (code) => moneyFormat(0, code).formatToParts(0).find(({ type }) => type === 'currency').value;

// Rounded from 10 and up, unless `exact`
export function money(value, exact) {
  const cents = Math.round(value * 100);
  const parts = moneyFormat((exact || cents < 1000) && cents % 100 ? 2 : 0).formatToParts(cents / 100);
  const sign = currencySign();
  // "98 kr" in every language, English would say "kr 98"
  const last = /^\p{L}+$/u.test(sign);
  const text = parts.filter(({ type }) => !last || type !== 'currency').map((part) => part.value).join('').trim();
  return last ? `${text}\u00a0${sign}` : text;
}

// Children are always added as text, never HTML
export function h(tag, props = {}, ...children) {
  const element = document.createElement(tag);
  for (const [name, value] of Object.entries(props)) {
    if (name.startsWith('on')) element.addEventListener(name.slice(2), value);
    else if (value === true) element.setAttribute(name, '');
    else if (value !== false && value !== undefined) element.setAttribute(name, value);
  }
  element.append(...children.flat().filter((child) => child !== null && child !== undefined));
  return element;
}

export const errorText = (error) => t.errors[error.message] ?? t.errors.other;

export async function api(method, path, body = {}) {
  const photo = body instanceof Blob;
  let answer;
  // Only for requests that are safe to repeat. AbortSignal.timeout needs iOS 16.
  const stop = new AbortController();
  const timer = (method === 'GET' || path === 'week' || path.endsWith('/changes')) && setTimeout(() => stop.abort(), 10_000);
  try {
    const response = await fetch(`/api/${path}`, {
      method,
      headers: method === 'POST' ? { 'content-type': photo ? body.type : 'application/json' } : {},
      body: method === 'POST' ? (photo ? body : JSON.stringify(body)) : undefined,
      signal: stop.signal,
    });
    // Not JSON: a proxy error or a wifi login page
    answer = await response.json();
  } catch {
    throw new Error('network');
  } finally {
    clearTimeout(timer);
  }
  if (answer.error === 'login_needed') {
    window.dispatchEvent(new Event('loggedout'));
    say(t.errors.login_needed);
  }
  if (answer.error) throw new Error(answer.error);
  return answer;
}

export function icon(path) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  const line = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  line.setAttribute('d', path);
  svg.append(line);
  return svg;
}

// Until the page is left. The phone turns it off by itself when the app is hidden.
// Returns a function to call when `wanted` may have changed.
export function keepScreenOn(wanted, failed) {
  let lock;
  let left = false;
  const on = () => !left && wanted() && !document.hidden;
  async function update() {
    if (on() && (!lock || lock.released)) {
      lock = await navigator.wakeLock.request('screen').catch(() => null);
      if (!lock && on()) failed();
    }
    if (!on()) lock?.release();
  }
  const leave = () => {
    left = true;
    update();
    document.removeEventListener('visibilitychange', update);
  };
  document.addEventListener('visibilitychange', update);
  window.addEventListener('hashchange', leave, { once: true });
  return update;
}

export const notice = h('p', { class: 'notice', role: 'status' });
let noticeTimer;
export function say(text, undo) {
  notice.replaceChildren(...(text ? [h('span', {}, text)] : []));
  if (undo) {
    const onclick = () => {
      say('');
      undo();
    };
    notice.append(h('button', { onclick }, t.undo));
  }
  clearTimeout(noticeTimer);
  noticeTimer = setTimeout(() => notice.replaceChildren(), undo || text === t.saving ? 10_000 : 6000);
}

const EYE = 'M2 12c2.500-4.500 6-6.500 10-6.500s7.500 2 10 6.500c-2.500 4.500-6 6.500-10 6.500S4.500 16.500 2 12zM12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6z';

function withEye(input) {
  const show = (visible) => {
    input.type = visible ? 'text' : 'password';
    eye.setAttribute('aria-pressed', visible);
    eye.replaceChildren(icon(visible ? `${EYE}M4 4l16 16` : EYE));
  };
  const eye = h('button', {
    type: 'button',
    class: 'eye',
    'aria-label': t.showPassword,
    // Keeps the phone's keyboard open
    onmousedown: (event) => event.preventDefault(),
    onclick() {
      show(input.type === 'password');
      // Password managers look for a hidden field
      input.form.addEventListener('submit', () => show(false), { once: true });
    },
  });
  show(false);
  return h('div', { class: 'secret' }, input, eye);
}

let fieldNumber = 0;
export function field(label, name, props = {}, help) {
  const id = `field${++fieldNumber}`;
  const input = h(props.rows ? 'textarea' : 'input', {
    id,
    name,
    required: true,
    autocapitalize: 'none',
    autocorrect: 'off',
    spellcheck: 'false',
    'aria-describedby': help && `${id}help`,
    ...props,
  });
  return h(
    'div',
    { class: 'field' },
    h('label', { for: id }, label),
    props.type === 'password' ? withEye(input) : input,
    help ? h('p', { class: 'help', id: `${id}help` }, help) : null,
  );
}

export function form(fields, button, send, extra) {
  const error = h('p', { class: 'error', role: 'alert' });
  const submit = h('button', { class: 'main' }, button);
  return h(
    'form',
    {
      async onsubmit(event) {
        event.preventDefault();
        if (submit.disabled) return;
        submit.disabled = true;
        error.textContent = '';
        try {
          await send(Object.fromEntries(new FormData(event.target)), event.target);
        } catch (problem) {
          error.textContent = errorText(problem);
        }
        submit.disabled = false;
      },
    },
    fields,
    error,
    h('div', { class: 'buttons' }, submit, extra),
  );
}

export const searchText = ({ title, ingredients, tags }) => `${title}\n${ingredients}\n${tags}`.toLowerCase();
export const wordsIn = (search) => search.toLowerCase().split(/\s+/);
export const searchField = (value, onsearch, label = t.searchRecipes) =>
  h('input', {
    type: 'search',
    value,
    placeholder: label,
    'aria-label': label,
    autocomplete: 'off',
    oninput: (event) => onsearch(event.target.value),
  });

export const tick = (props) => h('input', { type: 'checkbox', ...props });

// For phones and tablets, a computer's screen stays on anyway. With a `key` the choice is remembered on the device.
export function screenSwitch(key) {
  if (!navigator.wakeLock || !matchMedia('(pointer: coarse)').matches) return null;
  let chosen = false;
  let waiting = false;
  const onchange = () => {
    chosen = true;
    if (key && box.checked) localStorage.setItem(key, 'on');
    else if (key) localStorage.removeItem(key);
    update();
  };
  const box = tick({ role: 'switch', checked: Boolean(key && localStorage.getItem(key)), onchange });
  const update = keepScreenOn(
    () => box.checked,
    () => {
      // iPhones want a tap first
      if (!chosen && !waiting) {
        waiting = true;
        document.addEventListener('click', update, { once: true });
        return;
      }
      box.checked = false;
      if (chosen) say(t.screenFailed);
    },
  );
  update();
  return h('label', { class: 'switch' }, t.screenOn, box);
}

// "4 portions" with buttons for fewer and more
export function portionsRow(texts, portions, onchange) {
  const shown = h('span', { 'aria-live': 'polite' }, count(texts, portions));
  const step = (label, sign, change) =>
    h(
      'button',
      {
        type: 'button',
        class: 'round',
        'aria-label': label,
        onclick() {
          portions = Math.min(100, Math.max(1, portions + change));
          shown.textContent = count(texts, portions);
          onchange(portions);
        },
      },
      sign,
    );
  return h('div', { class: 'portions' }, shown, h('span', { class: 'buttons' }, step(t.fewer, '−', -1), step(t.more, '+', 1)));
}

export const printButton = () => h('button', { class: 'wide', onclick: () => window.print() }, t.print);

export function picker(label, props, options, chosen) {
  const id = props.id ?? `field${++fieldNumber}`;
  return h(
    'div',
    { class: 'field' },
    h('label', { for: id }, label),
    h('select', { ...props, id }, options.map(({ value, name, lang }) => h('option', { value, lang, selected: value === chosen }, name))),
  );
}

let leaving = false;
// replace() so "back" doesn't return to the form
export function leaveTo(page, message) {
  if (message) window.addEventListener('hashchange', () => say(message), { once: true });
  leaving = location.hash !== `#${page}`;
  location.replace(`#${page}`);
}
// If the page changed because a form was left. Only true once.
export function leftForm() {
  const left = leaving;
  leaving = false;
  return left;
}

export function confirmSection(label, question, action) {
  const section = h('section');
  const closed = () => section.replaceChildren(h('button', { class: 'wide', onclick: ask }, label));
  const cancel = () => {
    closed();
    section.querySelector('button').focus();
  };
  const ask = () => {
    section.replaceChildren(
      form([h('p', {}, question)], label, action, h('button', { type: 'button', class: 'quiet', onclick: cancel }, t.cancel)),
    );
    section.querySelector('.quiet').focus();
  };
  closed();
  return section;
}
