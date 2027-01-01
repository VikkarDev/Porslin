import { api, confirmSection, currencySign, errorText, field, fill, form, h, icon, language, leaveTo, leftForm, notice, picker, say, setLanguage, setPrices, t, tick } from './page.js';
import { alarm, stopTimers } from './cooking.js';
import { showLists } from './lists.js';
import { mondayOf, today } from './dates.js';
import { LOOKS } from './looks.js';
import { askNews, forget, keyFor, loadPrices, setOwner, showRecipesKept, syncAll } from './offline.js';
import { CURRENCIES } from './prices.js';
import { showRecipes } from './recipes.js';
import { showWeek } from './week.js';

/* global lookNow, setLook */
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

// Not in the family list, its rows close when the page is drawn again
const typedIn = () => [...document.querySelectorAll('form input')].filter((input) => !input.closest('.people'));

function languageMenu(onpick) {
  return picker(
    t.language,
    {
      id: 'language',
      async onchange(event) {
        try {
          await onpick(event.target.value);
          // Changing the language must not empty the forms
          const typed = typedIn().map(({ value }) => value);
          await draw();
          typedIn().forEach((input, n) => (input.value = typed[n] ?? input.value));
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
    setLook(user.look);
    localStorage.setItem('me', JSON.stringify(answer));
    const last = localStorage.getItem(keyFor('page'));
    if (!location.hash && last) history.replaceState(null, '', `#${last}`);
  } else loggedOut();
  const wanted = user ? user.language : localStorage.getItem('language');
  await setLanguage(languages.some(({ code }) => code === wanted) ? wanted : 'en');
  draw();
  sendWaiting();
  if (user) askNews();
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
  if (!t || !user || document.hidden) return;
  const refused = await syncAll().catch(() => null);
  if (refused) say(errorText(refused));
}
setInterval(sendWaiting, 30_000);

function lookForNews() {
  // An open list asks for itself. Without texts the page can't be drawn yet.
  if (t && user && !document.hidden && !/^#lists\/\d+$/.test(location.hash)) askNews();
}
setInterval(lookForNews, 3000);
document.addEventListener('visibilitychange', lookForNews);

// The admin may have changed something for everyone
window.addEventListener('news', async () => {
  const answer = await api('GET', 'me').catch(() => null);
  const isNew = answer?.user && user && JSON.stringify(answer) !== localStorage.getItem('me');
  if (isNew && !document.querySelector('form, .cooking')) use(answer);
});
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

const WHEEL =
  'M10.3 5.2L10.5 2.6L13.5 2.6L13.7 5.2L15.6 6L17.6 4.3L19.7 6.4L18 8.4L18.8 10.3L21.4 10.5L21.4 13.5L18.8 13.7L18 15.6L19.7 17.6L17.6 19.7L15.6 18L13.7 18.8L13.5 21.4L10.5 21.4L10.3 18.8L8.4 18L6.4 19.7L4.3 17.6L6 15.6L5.2 13.7L2.6 13.5L2.6 10.5L5.2 10.3L6 8.4L4.3 6.4L6.4 4.3L8.4 6zM12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6z';

function showSettings(main) {
  const chosen = (name) => {
    const own = lookNow()[name];
    return LOOKS[name].includes(own) ? own : LOOKS[name][0];
  };
  async function choose(name, value) {
    const before = lookNow();
    const look = Object.fromEntries(Object.keys(LOOKS).map((one) => [one, one === name ? value : chosen(one)]));
    setLook(look);
    try {
      await api('POST', 'me/look', look);
      user.look = look;
      keepAnswer();
    } catch (problem) {
      setLook(before);
      await draw();
      say(errorText(problem));
    }
  }
  const menu = (name, label, texts) =>
    picker(
      label,
      { onchange: (event) => choose(name, event.target.value) },
      LOOKS[name].map((value) => ({ value, name: texts[value] })),
      chosen(name),
    );
  main.append(
    ...[
      h('h1', {}, t.settings),
      h(
        'section',
        {},
        languageMenu(async (code) => {
          await api('POST', 'me/language', { language: code });
          await setLanguage(code);
          user.language = code;
          keepAnswer();
        }),
        menu('theme', t.theme, t.themes),
        h(
          'fieldset',
          { class: 'field colours' },
          h('legend', {}, t.colour),
          LOOKS.colour.map((value) =>
            h(
              'label',
              {},
              h('input', {
                type: 'radio',
                name: 'colour',
                'data-colour': value,
                checked: value === chosen('colour'),
                onchange: () => choose('colour', value),
              }),
              t.colours[value],
            ),
          ),
        ),
        menu('size', t.textSize, t.textSizes),
        menu('recipes', t.recipes, t.recipeViews),
      ),
      user.admin ? pricesSection() : null,
      h('button', { class: 'wide', onclick: () => leaveTo('account') }, t.done),
    ].filter(Boolean),
  );
}

async function showAccount(main, page) {
  if (page === 'settings') return showSettings(main);
  const family = user.admin ? await familySection() : null;
  main.append(
    ...[
      h(
        'div',
        { class: 'top' },
        h('h1', {}, user.username),
        h('a', { class: 'button round settings', href: '#account/settings', 'aria-label': t.settings, title: t.settings }, icon(WHEEL)),
      ),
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
    document.body.replaceChildren(welcomePage(), notice);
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
const pageIn = (url) => new URL(url).hash.replace(/^#week$/, `#week/${mondayOf(today())}`);
// The page a form was opened from, and how far down it was
let from = {};
window.addEventListener('hashchange', ({ oldURL, newURL }) => {
  clearTimeout(saving);
  if (leftForm()) return draw(pageIn(newURL) === from.page ? from.y : 0);
  from = { page: pageIn(oldURL), y: window.scrollY };
  // Changing week stays in the same place
  draw(WEEK.test(oldURL) && WEEK.test(newURL) ? window.scrollY : 0);
});

if (navigator.serviceWorker) {
  const hadOne = navigator.serviceWorker.controller !== null;
  let outdated = false;
  let opened = 0;
  // New version: reload if the app was just opened, otherwise wait so nothing typed is lost
  const reload = () => {
    const busy = document.querySelector('form:not(.add), .cooking') || document.querySelector('.add input')?.value;
    if (outdated && !busy && performance.now() - opened < 10_000) location.reload();
  };
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    outdated = hadOne;
    reload();
  });
  navigator.serviceWorker
    .register('/sw.js')
    .then((worker) => {
      // Home screen apps can stay open for days
      document.addEventListener('visibilitychange', () => {
        if (document.hidden) return;
        opened = performance.now();
        reload();
        worker.update().catch(() => {});
      });
    })
    .catch(console.error);
}

start().catch(() => {
  // The language file may be what failed to load
  document.body.replaceChildren(h('main', {}, 'Can’t reach the server. Check your connection and reload the page.'));
});
