// #week, #week/2027-01-04, #week/2027-01-04/dinner (or lunch, list)
import { addDays, mondayOf, today, weekNumber } from './dates.js';
import { addToListPage } from './lists.js';
import { forget, showKept } from './offline.js';
import { api, errorText, field, fill, form, h, language, leaveTo, picker, printButton, say, t } from './page.js';

export async function showWeek(main, day, action) {
  try {
    if (action === 'lunch' || action === 'dinner') await mealPage(main, day, action);
    else if (action === 'list') await listPage(main, mondayOf(day));
    else await weekPage(main, day);
  } catch (problem) {
    main.replaceChildren(h('p', { class: 'error', role: 'alert' }, errorText(problem)));
  }
}

const show = (options) => new Intl.DateTimeFormat(language, { ...options, timeZone: 'UTC' });
// Short names for two months, so it stays on one line
function dates(monday) {
  const [first, last] = [monday, addDays(monday, 6)];
  if (first.slice(0, 7) === last.slice(0, 7)) return show({ day: 'numeric', month: 'long' }).formatRange(Date.parse(first), Date.parse(last));
  return [first, last].map((day) => show({ day: 'numeric', month: 'short' }).format(Date.parse(day))).join(' – ');
}
const weekName = (monday) => fill(t.weekNumber, { n: weekNumber(monday) });
const load = async (monday) => (await api('GET', `week?from=${monday}`)).meals;

// The biggest text that keeps the week on one printed page.
// At 22 pt a line has room for 35 letters and the page for 14 lines.
export function printSize(dishes) {
  const fits = (size) => dishes.reduce((lines, dish) => lines + Math.ceil((dish.length * size) / (35 * 22)), 0) * size <= 14 * 22;
  let size = 22;
  while (size > 8 && !fits(size)) size -= 1;
  return size;
}

async function weekPage(main, day) {
  async function draw() {
    const monday = mondayOf(day || today());
    const answer = await showKept(`week ${monday}`, `week?from=${monday}`, ({ meals }) => paint(monday, meals));
    if (!answer && !main.querySelector('.offline')) main.firstChild.after(h('p', { class: 'help offline', role: 'status' }, t.offline));
    const lastWeek = addDays(mondayOf(today()), -7);
    forget((key) => key.startsWith('week ') && key < `week ${lastWeek}`);
  }

  function paint(monday, meals) {
    if (main.isConnected) document.title = `${weekName(monday)} – Porslin`;
    const arrow = (days, name, label) => h('a', { class: `button round ${name}`, href: `#week/${addDays(monday, days)}`, 'aria-label': label });
    const days = h('ul', { class: 'days' }, [0, 1, 2, 3, 4, 5, 6].map((n) => dayRow(addDays(monday, n), meals)));
    days.style.setProperty('--print-size', `${printSize(meals.map(({ name }) => name))}pt`);
    main.replaceChildren(
      h(
        'div',
        { class: 'week' },
        arrow(-7, 'back', t.previousWeek),
        h('div', {}, h('h1', {}, weekName(monday)), h('p', { class: 'help' }, dates(monday))),
        arrow(7, 'next', t.nextWeek),
      ),
      days,
      ...(meals.some(({ recipe }) => recipe) ? [h('a', { class: 'button main wide', href: `#week/${monday}/list` }, t.weekToList)] : []),
      printButton(),
    );
  }
  await draw();

  // Home screen apps can stay open for days
  document.addEventListener('visibilitychange', function again() {
    if (!main.isConnected) document.removeEventListener('visibilitychange', again);
    else if (!document.hidden) draw().catch(() => {});
  });
}

function dayRow(day, meals) {
  const name = show({ weekday: 'long' }).format(Date.parse(day));
  const planned = meals.filter((meal) => meal.day === day);
  const hasLunch = planned.some(({ meal }) => meal === 'lunch');
  const change = `#week/${day}/dinner`;
  const isToday = day === today();
  return h(
    'li',
    { class: isToday ? 'today' : undefined, 'aria-current': isToday ? 'date' : undefined },
    h('strong', {}, name, isToday ? h('span', {}, t.today) : null),
    h(
      'div',
      {},
      planned.map(({ meal, recipe, name: dish }) =>
        h('p', {}, recipe ? h('a', { href: `#recipes/${recipe}` }, dish) : dish, hasLunch ? h('span', { class: 'help' }, t[meal]) : null),
      ),
      planned.length ? null : h('a', { class: 'choose', href: change, 'aria-label': `${t.chooseDish}, ${name}` }, t.chooseDish),
    ),
    planned.length ? h('a', { class: 'choose', href: change, 'aria-label': fill(t.changeItem, { name }) }, t.change) : null,
  );
}

const mealPicker = (meal, onpick) =>
  picker(
    t.meal,
    { onchange: (event) => onpick(event.target.value) },
    ['dinner', 'lunch'].map((value) => ({ value, name: t[value] })),
    meal,
  );

async function mealPage(main, day, meal) {
  const monday = mondayOf(day);
  const [{ recipes }, meals] = await Promise.all([api('GET', 'recipes'), load(monday)]);
  const now = meals.find((one) => one.day === day && one.meal === meal);
  recipes.sort((a, b) => a.title.localeCompare(b.title, language));

  const save = async (dish) => {
    await api('POST', 'week', { day, meal, ...dish });
    leaveTo(`week/${monday}`);
  };
  const buttons = recipes.map(({ id, title }) => ({
    text: title.toLowerCase(),
    row: h(
      'li',
      {},
      h('button', { class: 'item', onclick: () => save({ recipe: id }).catch((problem) => say(errorText(problem))) }, h('span', {}, title)),
    ),
  }));
  const found = h('ul', { class: 'items' }, buttons.map(({ row }) => row));

  main.append(
    h('h1', { class: 'date' }, show({ weekday: 'long', day: 'numeric', month: 'long' }).format(Date.parse(day))),
    form(
      [
        mealPicker(meal, (value) => leaveTo(`week/${day}/${value}`)),
        field(
          t.dish,
          'text',
          {
            value: now?.name ?? '',
            maxlength: 120,
            required: false,
            autocomplete: 'off',
            autocapitalize: 'sentences',
            oninput(event) {
              const words = event.target.value.toLowerCase().split(/\s+/);
              found.replaceChildren(...buttons.filter(({ text }) => words.every((word) => text.includes(word))).map(({ row }) => row));
            },
          },
          t.dishHelp,
        ),
      ],
      t.save,
      ({ text }) => {
        const typed = text.trim().toLowerCase();
        const same = now?.recipe && now.name.toLowerCase() === typed ? now.recipe : recipes.find(({ title }) => title.toLowerCase() === typed)?.id;
        return save(same ? { recipe: same } : { text });
      },
      [
        now ? h('button', { type: 'button', onclick: () => save({}).catch((problem) => say(errorText(problem))) }, t.remove) : null,
        h('button', { type: 'button', class: 'quiet', onclick: () => leaveTo(`week/${monday}`) }, t.cancel),
      ],
    ),
    ...(recipes.length ? [h('h2', {}, t.recipes), found] : []),
  );
}

async function listPage(main, monday) {
  const planned = (await load(monday)).filter(({ recipe }) => recipe);
  await addToListPage(
    main,
    weekName(monday),
    (eaten) => planned.map(({ ingredients, portions }) => ({ ingredients, times: eaten / portions })),
    `week/${monday}`,
    true,
  );
}

// Pick a day for a recipe, from today to the end of next week
export async function planPage(main, recipe, meal = 'dinner') {
  const now = today();
  const mondays = [mondayOf(now), addDays(mondayOf(now), 7)];
  const meals = (await Promise.all(mondays.map(load))).flat();
  const save = async (day) => {
    await api('POST', 'week', { day, meal, recipe: recipe.id });
    leaveTo(`week/${mondayOf(day)}`);
  };
  const dayButton = (day) => {
    const name = show({ weekday: 'long', day: 'numeric', month: 'long' }).format(Date.parse(day));
    const taken = meals.find((one) => one.day === day && one.meal === meal);
    return h(
      'li',
      {},
      h(
        'button',
        { class: 'item', onclick: () => save(day).catch((problem) => say(errorText(problem))) },
        h('span', {}, day === now ? `${t.today}, ${name}` : name),
        taken ? h('span', { class: 'help' }, fill(t.replaces, { name: taken.name })) : null,
      ),
    );
  };
  main.append(
    h('h1', {}, t.plan),
    h('p', { class: 'help' }, recipe.title),
    h('div', { class: 'meal' }, mealPicker(meal, (value) => leaveTo(`recipes/${recipe.id}/plan/${value}`))),
    ...mondays.flatMap((monday) => [
      h('h2', {}, weekName(monday)),
      h('ul', { class: 'items' }, [0, 1, 2, 3, 4, 5, 6].map((n) => addDays(monday, n)).filter((day) => day >= now).map(dayButton)),
    ]),
    h('button', { class: 'wide', onclick: () => leaveTo(`recipes/${recipe.id}`) }, t.cancel),
  );
}
