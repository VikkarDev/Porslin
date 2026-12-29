import { api, confirmSection, currencySign, errorText, field, fill, form, h, icon, language, notice, picker, say, setLanguage, setPrices, t, tick } from './page.js';
import { alarm, stopTimers } from './cooking.js';
import { showLists } from './lists.js';
import { forget, keyFor, loadPrices, setOwner, showRecipesKept, syncAll } from './offline.js';
import { CURRENCIES } from './prices.js';
import { showRecipes } from './recipes.js';
import { showWeek } from './week.js';

/* global setTheme */
const PAGES = ['recipes', 'lists', 'week', 'account'];

let user = null;
let setup = false;

let languages = [];
let passwordMin;
let currency;
let prices;
let version;
// Picked on the login page, saved to the account after login
let pickedAtLogin;

function languageMenu(onpick) {
  return picker(
    t.language,
    {
      id: 'language',
      async onchange(event) {
        try {
          await onpick(event.target.value);
          await draw();
          document.getElementById('language').focus();
        } catch (problem) {
          event.target.value = language;
          say(errorText(problem));
        }
      },
    },
    languages.map(({ code, name }) => ({ value: code, name, lang: code })),
    language,
  );
}

const keepAnswer = () => localStorage.setItem('me', JSON.stringify({ user, setup, languages, passwordMin, currency, prices, version }));

// Only for the admin, the whole family shares the prices
function pricesSection() {
  const names = new Intl.DisplayNames(language, { type: 'currency' });
  const nameOf = (code) => {
    const name = names.of(code);
    return `${name[0].toLocaleUpperCase(language)}${name.slice(1)} (${currencySign(code)})`;
  };
  async function save() {
    const wanted = { currency: menu.querySelector('select').value, prices: box.checked };
    try {
      await api('POST', 'settings', wanted);
      ({ currency, prices } = wanted);
      setPrices(currency, prices);
      keepAnswer();
      if (prices) loadPrices();
    } catch (problem) {
      menu.querySelector('select').value = currency;
      box.checked = prices;
      say(errorText(problem));
    }
    menu.hidden = !box.checked;
  }
  const box = tick({ role: 'switch', checked: prices, 'aria-describedby': 'priceshelp', onchange: save });
  const menu = picker(
    t.currency,
    { onchange: save, 'aria-describedby': 'currencyhelp' },
    CURRENCIES.map((value) => ({ value, name: nameOf(value) })),
    currency,
  );
  menu.append(h('p', { class: 'help', id: 'currencyhelp' }, t.currencyHelp));
  menu.hidden = !prices;
  return h(
    'section',
    {},
    h('h2', {}, t.prices),
    h('label', { class: 'switch' }, t.showPrices, box),
    h('p', { class: 'help', id: 'priceshelp' }, t.showPricesHelp),
    menu,
  );
}

// Start from the saved user so the app opens offline, then ask the server
async function start() {
  const kept = localStorage.getItem('me');
  if (kept) await use(JSON.parse(kept));
  try {
    const answer = await api('GET', 'me');
    if (JSON.stringify(answer) !== kept) await use(answer);
  } catch (problem) {
    if (!kept) throw problem;
  }
  if (user) loadPrices();
  // The recipe page does this itself
  if (user && location.hash.length > 1 && location.hash !== '#recipes') showRecipesKept(null, () => {}).catch(() => {});
}

async function use(answer) {
  ({ user, setup, languages, passwordMin, version } = answer);
  // Phones may have kept an answer from before there were prices
  ({ currency = 'SEK', prices = true } = answer);
  setPrices(currency, prices);
  if (user) {
    setOwner(user);
    localStorage.setItem('me', JSON.stringify(answer));
    const last = localStorage.getItem(keyFor('page'));
    if (!location.hash && last) history.replaceState(null, '', `#${last}`);
  } else loggedOut();
  const wanted = user ? user.language : localStorage.getItem('language');
  await setLanguage(languages.some(({ code }) => code === wanted) ? wanted : 'en');
  draw();
  sendWaiting();
}

const passwordField = (label, name, props, help) =>
  field(label, name, { ...props, minlength: passwordMin }, fill(help, { count: passwordMin }));

// Unsent changes and unsaved recipes are kept until the same user logs in again
function loggedOut() {
  stopTimers();
  forget((key) => key !== 'waiting' && !key.startsWith('draft '));
  localStorage.removeItem('me');
  setOwner(null);
  user = null;
}

async function sendWaiting() {
  if (!user || document.hidden) return;
  const refused = await syncAll().catch(() => null);
  if (refused) say(errorText(refused));
}
setInterval(sendWaiting, 30_000);
window.addEventListener('online', sendWaiting);
document.addEventListener('visibilitychange', sendWaiting);

function welcomePage() {
  const name = field(t.username, 'username', { autocomplete: 'username', maxlength: 30 });
  const content = setup
    ? [
        h('h2', {}, t.setupTitle),
        h('p', {}, t.setupHelp),
        form(
          [
            field(t.code, 'code', { autocomplete: 'off', maxlength: 20 }),
            name,
            passwordField(t.password, 'password', { type: 'password', autocomplete: 'new-password' }, t.passwordHelp),
          ],
          t.createAccount,
          async (values) => {
            await api('POST', 'setup', { ...values, language });
            await start();
          },
        ),
      ]
    : [
        form(
          [name, field(t.password, 'password', { type: 'password', autocomplete: 'current-password' })],
          t.logIn,
          async (values) => {
            await api('POST', 'login', values);
            if (pickedAtLogin) await api('POST', 'me/language', { language: pickedAtLogin });
            pickedAtLogin = undefined;
            await start();
          },
        ),
      ];
  return h(
    'main',
    { class: 'welcome' },
    h('div', { class: 'plate' }, h('h1', {}, 'Porslin')),
    content,
    languageMenu(async (code) => {
      await setLanguage(code);
      pickedAtLogin = code;
    }),
  );
}

async function showAccount(main) {
  const family = user.admin ? await familySection() : null;
  main.append(
    ...[
      h('h1', {}, user.username),
      h(
        'section',
        {},
        languageMenu(async (code) => {
          await api('POST', 'me/language', { language: code });
          await setLanguage(code);
          user.language = code;
          keepAnswer();
        }),
        picker(
          t.theme,
          { onchange: (event) => setTheme(event.target.value) },
          ['', 'light', 'dark'].map((value) => ({ value, name: t.themes[value || 'device'] })),
          localStorage.getItem('theme') ?? '',
        ),
      ),
      user.admin ? pricesSection() : null,
      family,
      h(
        'section',
        {},
        h('h2', {}, t.changePassword),
        form(
          [
            // For password managers
            h('input', { name: 'username', autocomplete: 'username', value: user.username, hidden: true }),
            field(t.currentPassword, 'current', { type: 'password', autocomplete: 'current-password' }),
            passwordField(t.newPassword, 'next', { type: 'password', autocomplete: 'new-password' }, t.passwordHelp),
          ],
          t.changePassword,
          async ({ current, next }, element) => {
            await api('POST', 'me/password', { current, next });
            element.reset();
            say(t.passwordChanged);
          },
        ),
      ),
      h('a', { class: 'button wide', href: '/api/recipes/download', download: '' }, t.downloadAll),
      h('p', { class: 'help' }, t.downloadHelp),
      confirmSection(t.logOut, t.logOutQuestion, async () => {
        await syncAll();
        await api('POST', 'logout');
        forget(() => true);
        loggedOut();
        draw();
      }),
      version && h('p', { class: 'help' }, fill(t.version, { version })),
    ].filter(Boolean),
  );
}

async function familySection() {
  const people = h('ul', { class: 'people' });

  async function load() {
    try {
      const { users } = await api('GET', 'users');
      people.replaceChildren(...users.map(personRow));
    } catch (problem) {
      people.replaceChildren(h('li', { class: 'error' }, errorText(problem)));
    }
  }

  function personRow(person) {
    const row = h('li', {});
    const closed = () => {
      row.replaceChildren(
        h('span', { class: 'name' }, person.username),
        person.id === user.id
          ? h('span', { class: 'help' }, t.you)
          : h(
              'span',
              { class: 'buttons' },
              h('button', { class: 'link', 'aria-label': `${t.newPassword}: ${person.username}`, onclick: password }, t.newPassword),
              h('button', { class: 'link', 'aria-label': fill(t.removePerson, { name: person.username }), onclick: remove }, t.remove),
            ),
      );
    };
    const cancel = () =>
      h(
        'button',
        {
          type: 'button',
          class: 'quiet',
          onclick() {
            closed();
            row.querySelector('button').focus();
          },
        },
        t.cancel,
      );
    const password = () => {
      row.replaceChildren(
        h('span', { class: 'name' }, person.username),
        form(
          [passwordField(t.newPassword, 'password', { type: 'password', autocomplete: 'new-password' }, t.firstPasswordHelp)],
          t.savePassword,
          async (values) => {
            await api('POST', `users/${person.id}/password`, values);
            closed();
            say(fill(t.newPasswordSaved, { name: person.username }));
          },
          cancel(),
        ),
      );
      row.querySelector('input').focus();
    };
    const remove = () => {
      row.replaceChildren(
        form(
          [h('p', {}, fill(t.removeQuestion, { name: person.username }))],
          fill(t.removePerson, { name: person.username }),
          async () => {
            await api('DELETE', `users/${person.id}`);
            await load();
            say(fill(t.removed, { name: person.username }));
          },
          cancel(),
        ),
      );
      row.querySelector('.quiet').focus();
    };
    closed();
    return row;
  }

  // With a bad connection the rest of the page shouldn't have to wait
  await Promise.race([load(), new Promise((done) => setTimeout(done, 400))]);
  return h(
    'section',
    {},
    h('h2', {}, t.family),
    people,
    h('h3', {}, t.addPerson),
    form(
      [
        field(t.username, 'username', { autocomplete: 'off', maxlength: 30 }),
        passwordField(t.password, 'password', { type: 'password', autocomplete: 'new-password' }, t.firstPasswordHelp),
      ],
      t.addPerson,
      async (values, element) => {
        await api('POST', 'users', values);
        element.reset();
        await load();
        say(fill(t.personAdded, { name: values.username.trim() }));
      },
    ),
  );
}

const ICONS = {
  recipes: 'M12 6c-2-1.500-5-2-8-1.500v14c3-.5 6 0 8 1.500 2-1.500 5-2 8-1.500v-14c-3-.5-6 0-8 1.500zm0 0v14',
  lists: 'M10 6h10M10 12h10M10 18h10M4 6l1 1 2-2M4 12l1 1 2-2M4 18l1 1 2-2',
  week: 'M4 6h16v14H4zM4 10h16M8 3v4M16 3v4',
  account: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4 20c1-4 4-5 8-5s7 1 8 5',
};

const SHOW = { recipes: showRecipes, lists: showLists, week: showWeek, account: showAccount };

// `y` is how far down the new page starts
function draw(y = 0) {
  say('');
  document.documentElement.lang = language;
  if (!user) {
    document.title = 'Porslin';
    const old = document.querySelector('.welcome');
    const page = welcomePage();
    // Changing the language must not empty the form
    for (const input of page.querySelectorAll('input')) input.value = old?.querySelector(`[name=${input.name}]`)?.value ?? '';
    document.body.replaceChildren(page, notice);
    return;
  }
  const [first, ...rest] = location.hash.slice(1).split('/');
  const page = PAGES.includes(first) ? first : 'recipes';
  document.title = `${t[page]} – Porslin`;
  // Where the app opens next time. A week without a date is the current one.
  if (page !== 'account') localStorage.setItem(keyFor('page'), page === 'week' ? page : location.hash.slice(1));
  const main = h('main', { hidden: true, 'data-loading': t.loading });
  const old = document.querySelector('main:not([hidden], .welcome)');
  document.body.replaceChildren(
    h(
      'nav',
      { 'aria-label': t.menu },
      PAGES.map((name) =>
        h('a', { href: `#${name}`, 'aria-current': name === page ? 'page' : undefined }, icon(ICONS[name]), t[name]),
      ),
    ),
    ...(old ? [old] : []),
    main,
    notice,
    alarm,
  );
  SHOW[page](main, ...rest);

  // The old page stays until the new one has something to show, but not for long
  return new Promise((done) => {
    const swap = () => {
      observer.disconnect();
      clearTimeout(timer);
      if (main.isConnected) {
        old?.remove();
        main.hidden = false;
        const top = history.state?.y ?? y;
        // A shorter week can't scroll as far
        if (y) main.style.minHeight = `${top + window.innerHeight - main.offsetTop}px`;
        window.scrollTo(0, top);
      }
      done();
    };
    const observer = new MutationObserver(swap);
    observer.observe(main, { childList: true });
    const timer = setTimeout(swap, 600);
    if (main.hasChildNodes()) swap();
  });
}

window.addEventListener('loggedout', () => {
  loggedOut();
  draw();
});

// Going back returns to the same place on the page. The browser's own way scrolls before the page is there.
history.scrollRestoration = 'manual';
let saving;
window.addEventListener('scroll', () => {
  clearTimeout(saving);
  saving = setTimeout(() => history.replaceState({ y: window.scrollY }, ''), 150);
});
const WEEK = /#week(\/[\d-]+)?$/;
window.addEventListener('hashchange', ({ oldURL, newURL }) => {
  clearTimeout(saving);
  // Changing week stays in the same place
  draw(WEEK.test(oldURL) && WEEK.test(newURL) ? window.scrollY : 0);
});

if (navigator.serviceWorker) {
  const hadOne = navigator.serviceWorker.controller !== null;
  navigator.serviceWorker.register('/sw.js').catch(console.error);
  // New version: reload if the app was just opened, otherwise wait so nothing typed is lost
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (hadOne && performance.now() < 10_000) location.reload();
  });
}

start().catch(() => {
  // The language file may be what failed to load
  document.body.replaceChildren(h('main', {}, 'Can’t reach the server. Check your connection and reload the page.'));
});
