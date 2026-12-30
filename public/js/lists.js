// #lists, #lists/new, #lists/prices, #lists/prices/shop/new, #lists/prices/shop/2, #lists/7, #lists/7/edit, #lists/7/prices, #lists/7/shop, #lists/7/shop/new, #lists/7/shop/2
import { addCosts, allPricesPage, costLine, number, oneOfEach, priceInput, pricesHelp, toPrice } from './costs.js';
import { foodCalled, suggest } from './foods.js';
import { addUp, amountText, ingredientKey, parseIngredient, toBuy } from './ingredients.js';
import { addChanges, canWait, drawNew, foodNow, forget, isWaiting, keyFor, listNow, loadPrices, onNews, pricesNow, rememberTyped, showKept, showOffline, sync, typedBefore } from './offline.js';
import { api, confirmSection, count, currencySign, errorText, field, fill, form, h, language, leaveTo, money, picker, portionsRow, printButton, say, screenSwitch, showPrices, t, tick } from './page.js';
import { costOf } from './prices.js';
import { swipe } from './swipe.js';

export async function showLists(main, id, action, shop) {
  try {
    if (id === 'new') formPage(main, (await api('GET', 'family')).people);
    else if (!id) await overview(main);
    else if (!showPrices && id === 'prices') leaveTo('lists');
    else if (!showPrices && ['prices', 'shop'].includes(action)) leaveTo(`lists/${id}`);
    else if (id === 'prices' && action) {
      await loadPrices();
      shopPage(main, pricesNow().shops, shop, 'lists/prices', 'lists/prices', loadPrices);
    } else if (id === 'prices') {
      swipe(main, { right: () => (location.hash = 'lists') });
      await allPricesPage(main, topOf(h('a', { class: 'button main', href: '#lists/prices/shop/new' }, t.addShop), 'prices'));
    }
    else if (action === 'edit') {
      const [{ people }, { members }, list] = await Promise.all(
        ['family', `lists/${Number(id)}/members`, `lists/${Number(id)}`].map((path) => api('GET', path)),
      );
      formPage(main, people, { ...list, members });
    } else {
      if (!listNow(Number(id)) || shop) await sync(Number(id));
      if (action === 'shop' && shop) {
        // If this fails the list page asks again
        const update = () => sync(Number(id)).catch(() => {});
        shopPage(main, listNow(Number(id)).shops, shop, `lists/${id}`, `lists/${id}/shop`, update);
      } else ({ prices: pricesPage, shop: shopsPage }[action] ?? listPage)(main, Number(id));
    }
  } catch (problem) {
    main.replaceChildren(h('p', { class: 'error', role: 'alert' }, errorText(problem)));
  }
}

function nameAndAmount(ingredient) {
  const amount = amountText(ingredient, 1, language);
  return amount ? `${ingredient.name}, ${amount}` : ingredient.name;
}

const nameIn = (text) => parseIngredient(text).name;

// Everything this phone knows that people buy
const knownNames = () => [
  ...typedBefore(),
  ...[...foodNow().items, ...pricesNow().prices.map(({ text }) => text ?? '')].map(nameIn).filter(Boolean),
  // The most common food first, so milk comes before mint
  ...Object.values(t.foods).flatMap((words) => words.split(/\s*,\s*/)).sort((a, b) => Boolean(foodCalled(b)) - Boolean(foodCalled(a))),
];

// The heading with a button, and the tabs
const topOf = (button, chosen) => [
  h('div', { class: 'top' }, h('h1', {}, t.lists), button),
  showPrices
    ? h(
        'div',
        { class: 'tabs' },
        h('a', { href: '#lists', 'aria-current': chosen === 'lists' ? 'page' : undefined }, t.lists),
        h('a', { href: '#lists/prices', 'aria-current': chosen === 'prices' ? 'page' : undefined }, t.prices),
      )
    : '',
];

async function overview(main) {
  if (showPrices) swipe(main, { left: () => (location.hash = 'lists/prices') });
  const draw = drawNew(({ lists }) => {
    main.replaceChildren();
    overviewPage(main, lists);
  });
  const load = async () => {
    const answer = await showKept('lists', 'lists', draw);
    showOffline(main, !answer, (note) => (main.querySelector('.tabs') ?? main.querySelector('.top')).after(note));
    if (!answer) return;
    // Fetch them all now so they're there offline
    const keys = answer.lists.map(({ id }) => `list ${id}`);
    forget((key) => key.startsWith('list ') && !keys.includes(key));
    for (const { id } of answer.lists) sync(id).catch(() => {});
  };
  await load();
  onNews(main, load);
}

const leftOn = (items) => items.filter(({ done }) => !done).length;

function overviewPage(main, lists) {
  const add = h('a', { class: 'button main', href: '#lists/new' }, t.newList);
  if (!lists.length) {
    main.append(...topOf(add, 'lists'), h('div', { class: 'empty' }, h('div', { class: 'plate small' }), h('p', {}, t.noLists)));
    return;
  }
  const whose = ({ mine, owner, members }) => {
    if (!mine) return fill(t.listOf, { name: owner });
    if (!members.length) return t.privateList;
    return fill(t.sharedWith, { names: new Intl.ListFormat(language).format(members) });
  };
  lists.sort((a, b) => a.name.localeCompare(b.name, language));
  main.append(
    ...topOf(add, 'lists'),
    h(
      'ul',
      { class: 'lists' },
      lists.map((list) =>
        h(
          'li',
          {},
          h(
            'a',
            { href: `#lists/${list.id}` },
            h('span', {}, h('strong', {}, list.name), h('span', { class: 'help' }, whose(list))),
            h('span', { class: 'help' }, count(t.left, isWaiting(list.id) ? leftOn(listNow(list.id)?.items ?? []) : list.left)),
          ),
        ),
      ),
    ),
  );
}

function formPage(main, people, list) {
  const boxes = people.map((person) => ({
    id: person.id,
    name: person.username,
    box: tick({ checked: list?.members.includes(person.id) }),
  }));
  main.append(
    h('h1', {}, list ? t.changeList : t.newList),
    form(
      [
        field(t.listName, 'name', { value: list?.name ?? '', maxlength: 60, autocapitalize: 'sentences', autocomplete: 'off' }),
        h(
          'fieldset',
          {},
          h('legend', {}, t.shareWith),
          h('p', { class: 'help' }, people.length ? t.shareHelp : t.nobodyToShare),
          h('ul', { class: 'rows' }, boxes.map(({ name, box }) => h('li', {}, h('label', {}, h('span', {}, name), box)))),
        ),
      ],
      list ? t.saveList : t.createList,
      async ({ name }) => {
        const members = boxes.filter(({ box }) => box.checked).map(({ id }) => id);
        const { id } = await api('POST', list ? `lists/${list.id}` : 'lists', { name, members });
        leaveTo(`lists/${id}`);
      },
      h('button', { type: 'button', class: 'quiet', onclick: () => leaveTo(list ? `lists/${list.id}` : 'lists') }, t.cancel),
    ),
  );
  if (list) {
    main.append(
      confirmSection(t.deleteList, fill(t.deleteListQuestion, { name: list.name }), async () => {
        await api('DELETE', `lists/${list.id}`);
        leaveTo('lists', fill(t.listDeleted, { name: list.name }));
      }),
    );
  }
}

const missingPrices = (items, shop) => oneOfEach(items.filter((item) => costOf(item, shop) === null));
const costOfAll = (items, shop) => addCosts(items.map((item) => costOf(item, shop)));

function pricesPage(main, id) {
  const { items, shop, shops } = listNow(id);
  const missing = missingPrices(items, shop);
  const back = () => leaveTo(`lists/${id}`);
  if (!missing.length) return back();
  const sign = currencySign();
  main.append(
    h('h1', {}, t.prices),
    h('p', { class: 'help' }, pricesHelp(shop, shops)),
    form(
      h(
        'ul',
        { class: 'rows prices' },
        missing.map((item) => {
          const parsed = parseIngredient(item.text);
          return h(
            'li',
            {},
            h(
              'label',
              {},
              h('span', {}, parsed.name, h('span', { class: 'help' }, amountText(parsed, 1, language))),
              h('input', { name: item.id, ...priceInput }),
              h('span', {}, sign),
            ),
          );
        }),
      ),
      t.save,
      (typed) => {
        const known = missing.filter((item) => typed[item.id]);
        addChanges(id, known.map((item) => ({ do: 'price', id: item.id, text: item.text, price: toPrice(typed[item.id]), shop })));
        back();
      },
      h('button', { type: 'button', class: 'quiet', onclick: back }, t.cancel),
    ),
  );
}

// What the list costs in each shop
function shopsPage(main, id) {
  const { items, shop: chosen, shops } = listNow(id);
  const back = () => leaveTo(`lists/${id}`);
  const choose = (shop) => {
    if (shop !== chosen) addChanges(id, [{ do: 'shop', id: newId(), shop }]);
    back();
  };
  main.append(
    h('h1', {}, t.shop),
    h('p', { class: 'help' }, t.shopHelp),
    h(
      'ul',
      { class: 'items shops' },
      shops.map((shop) => {
        const cost = costOfAll(items, shop.id);
        const missing = missingPrices(items, shop.id).length;
        return h(
          'li',
          {},
          h(
            'button',
            { class: 'item', 'aria-pressed': String(shop.id === chosen), onclick: () => choose(shop.id) },
            h('span', {}, shop.name, missing ? h('span', { class: 'help' }, count(t.pricesMissing, missing)) : null),
            cost === null ? null : h('span', { class: 'price' }, money(cost)),
          ),
          h(
            'button',
            { class: 'dots', 'aria-label': fill(t.changeItem, { name: shop.name }), onclick: () => (location.hash = `lists/${id}/shop/${shop.id}`) },
            '•••',
          ),
        );
      }),
    ),
    h('a', { class: 'button wide', href: `#lists/${id}/shop/new` }, t.addShop),
    h('button', { class: 'wide', onclick: back }, t.cancel),
  );
}

// `which` is "new" or a number. `back` compares shops, `home` is for when there is nothing to compare.
function shopPage(main, shops, which, home, back, update) {
  const shop = shops.find((one) => one.id === Number(which));
  const unnamed = shops.some(({ name }) => !name);
  const leave = () => leaveTo(shops.length > 1 ? back : home);
  if (!shop && which !== 'new') return leave();
  const name = { maxlength: 60, autocapitalize: 'sentences', autocomplete: 'off' };
  main.append(
    h('h1', {}, shop ? t.changeShop : t.addShop),
    form(
      [
        unnamed ? field(t.shopNow, 'first', name, t.shopNowHelp) : null,
        field(shop ? t.shopName : t.newShop, 'name', { ...name, value: shop?.name ?? '' }),
      ],
      t.save,
      async (typed) => {
        await api('POST', shop ? `shops/${shop.id}` : 'shops', typed);
        await update();
        leaveTo(back);
      },
      h('button', { type: 'button', class: 'quiet', onclick: leave }, t.cancel),
    ),
  );
  if (shop && shops.length > 1) {
    main.append(
      confirmSection(t.removeShop, fill(t.removeShopQuestion, { name: shop.name }), async () => {
        await api('DELETE', `shops/${shop.id}`);
        await update();
        leaveTo(shops.length > 2 ? back : home, fill(t.removed, { name: shop.name }));
      }),
    );
  }
}

const ASK_EVERY = 3000;

// crypto.randomUUID only works on https
const newId = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) => byte.toString(16).padStart(2, '0')).join('');

function listPage(main, id) {
  let shownText = '';
  let shop;
  // Rows with an open form keep what's typed when the list is drawn again
  const open = new Map();

  const title = h('h1');
  const left = h('p', { class: 'help', role: 'status' });
  const offline = h('p', { class: 'help', role: 'status' });
  const where = h('div', { class: 'field where', hidden: true });
  const cost = h('p', { class: 'cost' });
  const shown = h('div');

  function showCost({ items, shop, shops }) {
    if (!showPrices) return;
    const name = shops.find(({ id }) => id === shop)?.name;
    where.hidden = shops.length < 2;
    where.replaceChildren(
      h('span', { 'aria-hidden': 'true' }, t.shop),
      h('a', { class: 'menu', href: `#lists/${id}/shop`, 'aria-label': `${t.shop}: ${name}` }, name),
    );
    const missing = missingPrices(items, shop).length;
    cost.replaceChildren(...costLine(costOfAll(items, shop), missing, missing && `#lists/${id}/prices`));
  }

  // Without the version. A list that's drawn again under a finger loses the tap.
  const visible = ({ name, items, shop, shops }) => JSON.stringify([name, items, shop, shops]);

  function show() {
    const list = listNow(id);
    if (!list) return;
    shownText = visible(list);
    const { items } = list;
    shop = list.shop;
    document.title = `${list.name} – Porslin`;
    title.textContent = list.name;
    left.textContent = count(t.left, leftOn(items));
    showCost(list);
    const focused = shown.contains(document.activeElement) ? document.activeElement.id : null;
    const removeDone = () => {
      const ticked = listNow(id).items.filter(({ done }) => done);
      remove(ticked, count(t.itemsRemoved, ticked.length));
    };
    shown.replaceChildren(
      ...Object.entries(t.sections).flatMap(([section, name]) => {
        const here = items.filter((item) => item.section === section);
        return here.length ? [h('h2', {}, name), h('ul', { class: 'items' }, here.map(itemRow))] : [];
      }),
      ...(items.length ? [] : [h('p', { class: 'help' }, t.emptyList)]),
      ...(items.some(({ done }) => done) ? [h('button', { class: 'wide', onclick: removeDone }, t.clearDone)] : []),
    );
    if (focused) document.getElementById(focused)?.focus();
  }

  function change(...changes) {
    addChanges(id, changes);
    show();
    refresh();
  }

  function remove(items, message) {
    change(...items.map((item) => ({ do: 'remove', id: item.id })));
    say(message, () => change(...items.map((item) => ({ do: 'add', ...item }))));
  }

  async function refresh() {
    let problem;
    try {
      await sync(id);
    } catch (caught) {
      problem = caught;
    }
    if (!main.isConnected) return;
    if (problem?.message === 'list_gone') {
      main.replaceChildren(h('p', { class: 'error', role: 'alert' }, errorText(problem)));
      return;
    }
    const text = problem && canWait(problem) ? (isWaiting(id) ? t.notSaved : t.offline) : '';
    // Avoids screen readers repeating it
    if (offline.textContent !== text) offline.textContent = text;
    if (problem && !text) say(errorText(problem));
    const typing = [...open.values()].some((row) => row.contains(document.activeElement));
    const now = listNow(id);
    if (now && !typing && visible(now) !== shownText) show();
  }

  function itemRow(item) {
    const { id, done } = item;
    if (open.has(id)) return open.get(id);
    const parsed = parseIngredient(item.text);
    const price = showPrices ? costOf(item, shop) : null;
    const removeIt = () => remove([item], fill(t.removed, { name: parsed.name }));
    const edit = () => {
      open.set(id, row);
      row.replaceChildren(changeForm(item));
      row.querySelector('input').focus();
    };
    const row = h(
      'li',
      { class: done ? 'done' : undefined, 'data-swipe': t.remove },
      h(
        'label',
        { class: 'check' },
        tick({ id: `tick ${id}`, checked: done, onchange: (event) => change({ do: 'done', id, done: event.target.checked }) }),
        h('span', {}, nameAndAmount(parsed), ' ', item.by ? h('span', { class: 'by' }, item.by) : null),
      ),
      price === null ? null : h('span', { class: 'help price' }, money(price)),
      h('button', { id: `change ${id}`, class: 'dots', 'aria-label': fill(t.changeItem, { name: parsed.name }), onclick: edit }, '•••'),
    );
    swipe(row, { left: removeIt });
    return row;
  }

  function changeForm(item) {
    const { id, text, section } = item;
    // Someone else may choose another shop while this is open
    const here = shop;
    const cost = costOf(item, here);
    const price = cost === null ? '' : number(cost);
    const close = () => {
      open.delete(id);
      show();
      document.getElementById(`change ${id}`)?.focus();
    };
    return form(
      [
        field(t.item, 'text', { value: text, maxlength: 200, autocomplete: 'off' }),
        picker(t.section, { name: 'section' }, Object.entries(t.sections).map(([value, name]) => ({ value, name })), section),
        showPrices ? field(`${t.price} (${currencySign()})`, 'price', { ...priceInput, value: price, required: false }, t.priceHelp) : '',
      ],
      t.save,
      (typed) => {
        const changes = [];
        if (typed.text.trim() && typed.text.trim() !== text) changes.push({ do: 'text', id, text: typed.text.trim() });
        if (typed.section !== section) changes.push({ do: 'section', id, section: typed.section });
        if (showPrices && typed.price !== price) changes.push({ do: 'price', id, text: typed.text.trim() || text, price: toPrice(typed.price), shop: here });
        close();
        if (changes.length) change(...changes);
      },
      [
        h(
          'button',
          {
            type: 'button',
            onclick() {
              close();
              remove([item], fill(t.removed, { name: parseIngredient(text).name }));
            },
          },
          t.remove,
        ),
        h('button', { type: 'button', class: 'quiet', onclick: close }, t.cancel),
      ],
    );
  }

  const input = h('input', {
    'aria-label': t.addItem,
    placeholder: t.addItemHelp,
    maxlength: 200,
    autocomplete: 'off',
    enterkeyhint: 'done',
    oninput: showSuggestions,
    onfocus: showSuggestions,
  });
  // Preventing mousedown keeps the phone's keyboard open
  const suggestions = h('ul', {
    class: 'items suggestions',
    'aria-label': t.suggestions,
    hidden: true,
    onmousedown: (event) => event.preventDefault(),
  });

  function add(text) {
    input.value = '';
    suggestions.hidden = true;
    input.focus();
    if (!text) return;
    const { name, amount } = parseIngredient(text);
    const isIt = (item) => !item.done && nameIn(item.text).toLowerCase() === name.toLowerCase();
    if (amount === null && listNow(id).items.some(isIt)) return say(fill(t.alreadyThere, { name }));
    change({ do: 'add', id: newId(), text });
    rememberTyped(name);
  }

  function showSuggestions() {
    const text = input.value.trim();
    const typed = nameIn(text);
    const amount = text.slice(0, text.length - typed.length);
    const onList = listNow(id).items.filter(({ done }) => !done).map((item) => nameIn(item.text));
    const found = suggest(typed, knownNames(), onList).map((name) => amount + name);
    suggestions.hidden = !found.length;
    suggestions.replaceChildren(
      ...found.map((item) =>
        h('li', {}, h('button', { type: 'button', class: 'item', onclick: () => add(item) }, h('span', {}, nameAndAmount(parseIngredient(item))))),
      ),
    );
  }

  main.append(
    title,
    left,
    h(
      'form',
      {
        class: 'add',
        onsubmit(event) {
          event.preventDefault();
          add(input.value.trim());
        },
        onkeydown: ({ key }) => key === 'Escape' && (suggestions.hidden = true),
        onfocusout: ({ currentTarget, relatedTarget }) => currentTarget.contains(relatedTarget) || (suggestions.hidden = true),
      },
      input,
      suggestions,
      h('button', { class: 'main' }, t.add),
    ),
    offline,
    where,
    cost,
    screenSwitch(keyFor('screen')) ?? '',
    shown,
    printButton(),
  );
  if (listNow(id).mine) main.append(h('a', { class: 'button wide', href: `#lists/${id}/edit` }, t.changeList));
  show();
  refresh();

  const timer = setInterval(() => {
    if (!main.isConnected) clearInterval(timer);
    else if (!document.hidden) refresh();
  }, ASK_EVERY);
}

// partsFor gets the number of portions, asked for here if `ask` is true
export async function addToListPage(main, about, partsFor, back, ask) {
  const { lists } = await api('GET', 'lists');
  main.append(h('h1', {}, t.addToList), h('p', { class: 'help' }, about));
  if (!lists.length) {
    main.append(h('div', { class: 'empty' }, h('p', {}, t.noLists), h('a', { class: 'button main', href: '#lists/new' }, t.newList)));
    return;
  }
  lists.sort((a, b) => a.name.localeCompare(b.name, language));
  let rows = [];
  const shown = h('ul', { class: 'rows' });
  const show = (portions) => {
    const unticked = new Set(rows.filter(({ box }) => !box.checked).map(({ ingredient }) => ingredientKey(ingredient)));
    rows = addUp(partsFor(portions)).map(toBuy).map((ingredient) => ({
      ingredient,
      box: tick({ checked: !unticked.has(ingredientKey(ingredient)) }),
    }));
    shown.replaceChildren(...rows.map(({ ingredient, box }) => h('li', {}, h('label', {}, h('span', {}, nameAndAmount(ingredient)), box))));
  };
  const usual = Number(localStorage.getItem('portions')) || 4;
  show(usual);
  const textOf = (ingredient) => `${amountText(ingredient, 1, language)} ${ingredient.name}`.trim().slice(0, 200);

  // Adds to the amount if it's already on the list and not ticked
  function changesFor(list, chosen) {
    const there = new Map(listNow(list).items.filter(({ done }) => !done).map((item) => [ingredientKey(parseIngredient(item.text)), item]));
    return chosen.flatMap(({ ingredient }) => {
      const text = textOf(ingredient);
      const old = there.get(ingredientKey(ingredient));
      if (!old) return { do: 'add', id: newId(), text };
      if (ingredient.amount === null) return [];
      const [sum] = addUp([old.text, text].map((ingredients) => ({ ingredients, times: 1 })));
      return { do: 'text', id: old.id, text: textOf(sum) };
    });
  }

  main.append(
    form(
      [
        picker(t.list, { name: 'list' }, lists.map(({ id, name }) => ({ value: id, name })), Number(localStorage.getItem('list'))),
        ask
          ? portionsRow(t.portionsEach, usual, (portions) => {
              localStorage.setItem('portions', portions);
              show(portions);
            })
          : null,
        h('p', { class: 'help' }, t.untickHome),
        shown,
      ],
      t.addToList,
      async ({ list }) => {
        const chosen = rows.filter(({ box }) => box.checked);
        if (!chosen.length) throw new Error('nothing_chosen');
        const id = Number(list);
        await sync(id);
        addChanges(id, changesFor(id, chosen));
        localStorage.setItem('list', list);
        leaveTo(`lists/${list}`, count(t.itemsAdded, chosen.length));
      },
      h('button', { type: 'button', class: 'quiet', onclick: () => leaveTo(back) }, t.cancel),
    ),
  );
}
