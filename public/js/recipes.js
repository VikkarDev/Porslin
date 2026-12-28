// #recipes, #recipes/new, #recipes/7, #recipes/7/edit, #recipes/7/list/6 (6 portions), #recipes/7/plan (or plan/lunch)
import { amountText, parseIngredient } from './ingredients.js';
import { addToListPage } from './lists.js';
import { draftKeyFor, keyFor, showRecipesKept } from './offline.js';
import { api, confirmSection, count, errorText, field, fill, form, h, icon, language, leaveTo, portionsRow, printButton, say, t, tick } from './page.js';
import { planPage } from './week.js';

export async function showRecipes(main, id, action, detail) {
  try {
    if (id === 'new') formPage(main, null, await knownTags());
    else if (!id || !['edit', 'list', 'plan'].includes(action)) {
      const online = await showRecipesKept(Number(id), (found) => {
        // Not while someone is searching or pressing buttons
        if (!main.isConnected || main.contains(document.activeElement)) return;
        main.replaceChildren();
        if (id) recipePage(main, found);
        else listPage(main, found);
      });
      if (!online) main.querySelector(id ? '.portions' : '[type=search]')?.before(h('p', { class: 'help offline', role: 'status' }, t.offline));
    } else {
      const { recipe } = await api('GET', `recipes/${Number(id)}`);
      if (action === 'edit') formPage(main, recipe, await knownTags());
      else if (action === 'list') {
        const wanted = Number(detail) || recipe.portions;
        const about = `${recipe.title}, ${count(t.portions, wanted)}`;
        await addToListPage(main, about, () => [{ ingredients: recipe.ingredients, times: wanted / recipe.portions }], `recipes/${recipe.id}`);
      } else await planPage(main, recipe, detail === 'lunch' ? 'lunch' : 'dinner');
    }
  } catch (problem) {
    main.replaceChildren(h('p', { class: 'error', role: 'alert' }, errorText(problem)));
  }
}

const lines = (text) => text.split('\n').map((line) => line.trim()).filter(Boolean);

function photoOf({ id, photo }, props) {
  const image = h('img', { src: `/api/recipes/${id}/photo?${photo}`, alt: '', onerror: () => image.remove(), ...props });
  return image;
}

// All of the photo. The style needs its shape to keep a tall one on the screen.
const wholePhoto = (recipe) =>
  photoOf(recipe, { class: 'whole', onload: ({ target }) => target.style.setProperty('--shape', target.naturalWidth / target.naturalHeight) });

function plate(recipe, props = {}) {
  const { photo, crop } = recipe;
  const image = photo && photoOf(recipe, { loading: 'lazy' });
  if (image) showCrop(image, crop);
  return h('div', { class: 'plate', ...props }, image && h('div', { class: 'food' }, image));
}

function showCrop({ style }, crop) {
  const [zoom, x, y] = crop.split(' ');
  style.objectPosition = style.transformOrigin = `${x}% ${y}%`;
  style.transform = `scale(${zoom})`;
}

const tagList = (text) => text.split(',').map((tag) => tag.trim()).filter(Boolean);
const same = (tag) => tag.toLowerCase();

function tagsIn(recipes) {
  const tags = new Map(recipes.flatMap((recipe) => tagList(recipe.tags)).map((tag) => [same(tag), tag]));
  return [...tags.values()].sort((a, b) => a.localeCompare(b, language));
}

// Only suggestions, so don't wait long for them
function knownTags() {
  const load = api('GET', 'recipes').then(({ recipes }) => tagsIn(recipes)).catch(() => []);
  return Promise.race([load, new Promise((done) => setTimeout(done, 400, []))]);
}

// `label` is the text on the closed menu, `done` on the button that closes it
function tagMenu(tags, { isOn, toggle, label, done, onopen = () => {} }) {
  const boxes = tags.map((tag) => tick({ onchange: () => toggle(tag) }));
  const rows = tags.map((tag, i) => h('li', {}, h('label', {}, h('span', {}, tag), boxes[i])));
  const list = h('ul', { class: 'rows' });
  const close = h('button', { type: 'button', class: 'main', onclick: () => open(false) });
  const panel = h('div', { hidden: true }, list, close);
  const menu = h('button', { type: 'button', class: 'menu', 'aria-expanded': 'false', onclick: () => open(panel.hidden) });
  const update = () => {
    boxes.forEach((box, i) => (box.checked = isOn(tags[i])));
    menu.textContent = label();
    close.textContent = done();
  };
  function open(now) {
    // The chosen ones first, so they are easy to untick
    if (now) list.replaceChildren(...rows.filter((_, i) => boxes[i].checked), ...rows.filter((_, i) => !boxes[i].checked));
    panel.hidden = !now;
    menu.setAttribute('aria-expanded', now);
    onopen(now);
    menu.focus();
  }
  update();
  return [tags.length ? h('div', { class: 'tags', role: 'group', 'aria-label': t.tags }, menu, panel) : null, update];
}

let search = '';
let chosenTags = new Set();

function listPage(main, recipes) {
  const add = h('a', { class: 'button main', href: '#recipes/new' }, t.newRecipe);
  if (!recipes.length) {
    main.append(h('h1', {}, t.recipes), h('div', { class: 'empty' }, plate({}, { class: 'plate small' }), h('p', {}, t.noRecipes), add));
    return;
  }
  recipes.sort((a, b) => a.title.localeCompare(b.title, language));
  const cards = recipes.map((recipe) => ({
    text: `${recipe.title}\n${recipe.ingredients}\n${recipe.tags}`.toLowerCase(),
    tags: new Set(tagList(recipe.tags).map(same)),
    card: h('li', {}, h('a', { href: `#recipes/${recipe.id}` }, plate(recipe), recipe.title)),
  }));
  const tags = tagsIn(recipes);
  // A chosen tag may be gone since last time
  chosenTags = new Set(tags.map(same).filter((tag) => chosenTags.has(tag)));
  const found = h('ul', { class: 'recipes' });
  const none = h('p', { class: 'help', role: 'status' });
  const isOn = (tag) => chosenTags.has(same(tag));
  const [tagRow, updateTags] = tagMenu(tags, {
    isOn,
    toggle(tag) {
      if (!chosenTags.delete(same(tag))) chosenTags.add(same(tag));
      show();
      showTools();
    },
    label: () => tags.filter(isOn).join(', ') || t.allTags,
    done: () => count(t.showFound, found.childElementCount),
    onopen: (open) => (tools.hidden = open),
  });
  const show = () => {
    const words = search.toLowerCase().split(/\s+/);
    const matches = cards.filter(
      (card) => words.every((word) => card.text.includes(word)) && [...chosenTags].every((tag) => card.tags.has(tag)),
    );
    found.replaceChildren(...matches.map(({ card }) => card));
    none.textContent = matches.length ? '' : t.noMatches;
    updateTags();
  };
  show();
  const tools = h('div');
  const showTools = () => tools.replaceChildren(...(chosenTags.size === 1 ? tags.filter(isOn).map(tagTools) : []));
  showTools();
  main.append(
    h('div', { class: 'top' }, h('h1', {}, t.recipes), add),
    h('input', {
      type: 'search',
      value: search,
      placeholder: t.searchRecipes,
      'aria-label': t.searchRecipes,
      autocomplete: 'off',
      oninput(event) {
        search = event.target.value;
        show();
      },
    }),
    ...(tagRow ? [tagRow, tools] : []),
    none,
    found,
  );
}

// Changing or deleting a tag does it in every recipe
function tagTools(tag) {
  const box = h('div');
  const button = (label, open) => h('button', { type: 'button', class: 'link', onclick: open }, label);
  const close = () => {
    box.replaceChildren(h('div', { class: 'buttons tools' }, button(t.changeTag, change), button(t.deleteTag, ask)));
  };
  const open = (fields, label, message) => {
    // Without a name the tag is deleted
    const send = async ({ name = null }) => {
      await api('POST', 'tags', { tag, name });
      chosenTags = new Set(tagList(name ?? '').map(same));
      window.dispatchEvent(new Event('hashchange'));
      say(message);
    };
    say('');
    box.replaceChildren(form(fields, label, send, h('button', { type: 'button', onclick: cancel }, t.cancel)));
  };
  const cancel = () => {
    close();
    box.querySelector('button').focus();
  };
  const change = () => {
    open([field(t.tagName, 'name', { value: tag, maxlength: 300, pattern: '.*[^\\s,].*', autocomplete: 'off' })], t.save, t.tagSaved);
    box.querySelector('input').select();
  };
  const ask = () => {
    open([h('p', {}, fill(t.deleteTagQuestion, { name: tag }))], t.deleteTag, fill(t.tagDeleted, { name: tag }));
    box.querySelector('[type=button]').focus();
  };
  close();
  return box;
}

// The phone turns this off by itself when the app is hidden
function screenSwitch() {
  let lock;
  const box = tick({ role: 'switch', onchange: update });
  async function update() {
    const wanted = () => box.checked && !document.hidden;
    if (wanted() && (!lock || lock.released)) {
      lock = await navigator.wakeLock.request('screen').catch(() => null);
      if (!lock && wanted()) {
        box.checked = false;
        say(t.screenFailed);
      }
    }
    if (!wanted()) lock?.release();
  }
  const leave = () => {
    box.checked = false;
    update();
    document.removeEventListener('visibilitychange', update);
  };
  document.addEventListener('visibilitychange', update);
  window.addEventListener('hashchange', leave, { once: true });
  return h('label', { class: 'switch' }, t.screenOn, box);
}

// Makes rows that are crossed off with a tap. Kept so a phone that reloads the app
// doesn't lose the place, but not until the next time someone cooks.
const COOKING = 6 * 60 * 60 * 1000;

function crossingOff({ id, version }) {
  const key = keyFor('cooking');
  const kept = JSON.parse(localStorage.getItem(key) ?? '{}');
  const crossed = new Set(Date.now() - kept.at < COOKING ? kept.crossed : []);
  return (name, ...content) => {
    const line = `${id} ${version} ${name}`;
    const onchange = (event) => {
      if (event.target.checked) crossed.add(line);
      else crossed.delete(line);
      localStorage.setItem(key, JSON.stringify({ at: Date.now(), crossed: [...crossed] }));
    };
    return h('li', {}, h('label', {}, tick({ class: 'unseen', checked: crossed.has(line), onchange }), content));
  };
}

const PENCIL = 'M4 20l1-4.500L16 4.500l3.500 3.500L8.500 19zM13.500 7l3.500 3.500';

function recipePage(main, recipe) {
  document.title = `${recipe.title} – Porslin`;
  const row = crossingOff(recipe);
  const ingredients = h('ul', { class: 'rows' });
  const parsed = lines(recipe.ingredients).map(parseIngredient);

  const toList = h('a', { class: 'button main' }, t.toList);

  const show = (portions) => {
    toList.href = `#recipes/${recipe.id}/list/${portions}`;
    ingredients.replaceChildren(
      ...parsed.map((ingredient, n) =>
        row(`ingredient ${n}`, h('span', {}, ingredient.name), h('span', {}, amountText(ingredient, portions / recipe.portions, language))),
      ),
    );
  };
  show(recipe.portions);

  // Pasted steps often have their own numbers
  const steps = lines(recipe.steps).map((line) => line.replace(/^(?:\d+[.)]|[-•*])\s+/, ''));
  main.append(
    ...[
      h(
        'a',
        { class: 'button round edit', href: `#recipes/${recipe.id}/edit`, 'aria-label': t.changeRecipe, title: t.changeRecipe },
        icon(PENCIL),
      ),
      recipe.photo && wholePhoto(recipe),
      h('h1', {}, recipe.title),
      recipe.tags && h('p', { class: 'help' }, recipe.tags),
      portionsRow(t.portions, recipe.portions, show),
      // Phones and tablets, a computer's screen stays on anyway
      navigator.wakeLock && matchMedia('(pointer: coarse)').matches && screenSwitch(),
      h('div', { class: 'buttons both' }, parsed.length ? toList : null, h('a', { class: 'button', href: `#recipes/${recipe.id}/plan` }, t.plan)),
      parsed.length && h('section', {}, h('h2', {}, t.ingredients), ingredients),
      steps.length && h('section', {}, h('h2', {}, t.steps), h('ol', { class: 'steps' }, steps.map((step, n) => row(`step ${n}`, step)))),
      recipe.source &&
        h(
          'a',
          { class: 'original', href: recipe.source, target: '_blank', rel: 'noreferrer' },
          fill(t.original, { site: new URL(recipe.source).hostname.replace(/^www\./, '') }),
        ),
      printButton(),
    ].filter(Boolean),
  );
}

// Going through a canvas also removes EXIF
async function shrink(file) {
  const image = await createImageBitmap(file).catch(() => null);
  if (!image) throw new Error('bad_photo');
  const scale = Math.min(1, 1600 / Math.max(image.width, image.height));
  const canvas = h('canvas', { width: Math.round(image.width * scale), height: Math.round(image.height * scale) });
  const paper = canvas.getContext('2d');
  paper.fillStyle = '#fff';
  paper.fillRect(0, 0, canvas.width, canvas.height);
  paper.drawImage(image, 0, 0, canvas.width, canvas.height);
  const small = await new Promise((done) => canvas.toBlob(done, 'image/jpeg', 0.85));
  if (!small) throw new Error('bad_photo');
  return small;
}

function formPage(main, recipe, tags) {
  let { id, version } = recipe ?? {};
  let photo = null;
  const draftKey = draftKeyFor(id);
  const draft = JSON.parse(localStorage.getItem(draftKey) ?? 'null');
  const values = { title: '', portions: 4, ingredients: '', steps: '', tags: '', ...(draft ?? recipe) };
  if (draft) version = draft.version;
  const leave = (to, message) => {
    localStorage.removeItem(draftKey);
    leaveTo(to ? `recipes/${to}` : 'recipes', message);
  };

  const text = { autocapitalize: 'sentences', autocorrect: 'on', spellcheck: 'true' };
  const area = (label, name, help) => {
    const element = field(label, name, { ...text, rows: 7, required: false, maxlength: name === 'steps' ? 20_000 : 5000 }, help);
    element.querySelector('textarea').value = values[name];
    return element;
  };

  const preview = plate(recipe ?? {}, { class: 'plate small', role: 'group', 'aria-label': t.zoomHelp });
  const whole = { zoom: 1, x: 50, y: 50 };
  const view = { ...whole };
  if (recipe) [view.zoom, view.x, view.y] = recipe.crop.split(' ').map(Number);
  const crop = () => [view.zoom, view.x, view.y].map((number) => Number(number.toFixed(2))).join(' ');
  const zoomField = field(
    t.zoom,
    false,
    { type: 'range', min: 1, max: 3, step: 0.05, value: view.zoom, oninput: (event) => showView({ zoom: Number(event.target.value) }) },
    t.zoomHelp,
  );

  function showView(change) {
    Object.assign(view, change);
    const image = preview.querySelector('img');
    zoomField.hidden = !image;
    zoomField.querySelector('input').value = view.zoom;
    if (image) showCrop(image, crop());
    preview.tabIndex = image ? 0 : -1;
  }
  showView();

  function move(right, down) {
    const image = preview.querySelector('img');
    if (!image?.naturalWidth) return;
    const { naturalWidth, naturalHeight, clientWidth: size } = image;
    const scale = (size / Math.min(naturalWidth, naturalHeight)) * view.zoom;
    const shift = (percent, by, length) => {
      const outside = length * scale - size;
      return outside < 1 ? percent : Math.min(100, Math.max(0, percent - (by / outside) * 100));
    };
    showView({ x: shift(view.x, right, naturalWidth), y: shift(view.y, down, naturalHeight) });
  }

  let grip;
  preview.addEventListener('pointerdown', (event) => {
    if (!event.target.closest('.food')) return;
    preview.setPointerCapture(event.pointerId);
    grip = event;
  });
  preview.addEventListener('pointermove', (event) => {
    if (!preview.hasPointerCapture(event.pointerId) || event.pointerId !== grip.pointerId) return;
    move(event.clientX - grip.clientX, event.clientY - grip.clientY);
    grip = event;
  });
  preview.addEventListener('keydown', (event) => {
    const way = { ArrowLeft: [-5, 0], ArrowRight: [5, 0], ArrowUp: [0, -5], ArrowDown: [0, 5] }[event.key];
    if (!way) return;
    event.preventDefault();
    move(...way);
  });

  const photoError = h('p', { class: 'error', role: 'alert' });
  const picker = h('input', {
    type: 'file',
    accept: 'image/*',
    id: 'photo',
    class: 'unseen',
    async onchange() {
      if (!picker.files[0]) return;
      await usePhoto(picker.files[0]);
      picker.value = '';
    },
  });
  // For a new photo only, before it's saved
  const removePhoto = h('button', { type: 'button', class: 'link', hidden: true, onclick: clearPhoto }, t.removePhoto);

  function clearPhoto() {
    photo = null;
    photoError.textContent = '';
    removePhoto.hidden = true;
    preview.replaceChildren();
    showView(whole);
  }

  async function usePhoto(file) {
    photoError.textContent = '';
    const before = photo;
    const chosen = (photo = shrink(file));
    try {
      const address = URL.createObjectURL(await chosen);
      if (photo !== chosen) return;
      const image = h('img', { src: address, alt: '', onload: () => URL.revokeObjectURL(address) });
      preview.replaceChildren(h('div', { class: 'food' }, image));
      showView(whole);
      removePhoto.hidden = Boolean(recipe?.photo);
    } catch (problem) {
      if (photo !== chosen) return;
      photo = before;
      photoError.textContent = errorText(problem);
    }
  }

  const tagField = field(t.tags, 'tags', { ...text, value: values.tags, required: false, maxlength: 300, autocomplete: 'off' }, t.tagsHelp);
  const tagInput = tagField.querySelector('input');
  const [tagRow, updateTags] = tagMenu(tags, {
    isOn: (tag) => tagList(tagInput.value).some((one) => same(one) === same(tag)),
    toggle(tag) {
      const typed = tagList(tagInput.value);
      const others = typed.filter((one) => same(one) !== same(tag));
      tagInput.value = (others.length < typed.length ? others : [...typed, tag]).join(', ');
      tagInput.dispatchEvent(new Event('input', { bubbles: true }));
    },
    label: () => t.chooseTags,
    done: () => t.done,
  });
  if (tagRow) tagField.append(tagRow);

  const source = field(t.originalLink, 'source', { type: 'url', value: values.source ?? '', required: false, maxlength: 2000, autocomplete: 'off' });
  source.hidden = !values.source;

  const element = form(
    [
      field(t.recipeName, 'title', { ...text, value: values.title, maxlength: 120, autocomplete: 'off' }),
      field(t.portionsField, 'portions', { type: 'number', inputmode: 'numeric', min: 1, max: 100, value: values.portions }),
      area(t.ingredients, 'ingredients', t.ingredientsHelp),
      area(t.steps, 'steps', t.stepsHelp),
      tagField,
      source,
      h('div', { class: 'photo' }, preview, h('div', {}, picker, h('label', { class: 'button', for: 'photo' }, t.choosePhoto), removePhoto, photoError), zoomField),
    ],
    t.saveRecipe,
    async (typed) => {
      // Keep the id, so a retry after a failed photo doesn't create a second recipe
      const saved = await api('POST', id ? `recipes/${id}` : 'recipes', { ...typed, portions: Number(typed.portions), crop: crop(), version });
      ({ id, version } = saved);
      if (photo) await api('POST', `recipes/${id}/photo`, await photo);
      leave(id, t.recipeSaved);
    },
    h('button', { type: 'button', class: 'quiet', onclick: () => leave(id) }, t.cancel),
  );
  element.addEventListener('input', () => {
    updateTags();
    const typed = Object.fromEntries(new FormData(element));
    localStorage.setItem(draftKey, JSON.stringify({ ...typed, version }));
  });

  const fromLink = form(
    [field(t.recipeLink, 'link', { inputmode: 'url', autocomplete: 'off', maxlength: 2000 })],
    t.fetchRecipe,
    async ({ link }) => {
      const { recipe: found, photo: image } = await api('POST', 'recipes/read', { link });
      for (const [name, value] of Object.entries(found)) element.elements[name].value = value;
      source.hidden = !found.source;
      element.dispatchEvent(new Event('input'));
      clearPhoto();
      if (image) await usePhoto(new Blob([Uint8Array.from(atob(image), (char) => char.charCodeAt(0))]));
      say(t.checkRecipe);
    },
  );
  fromLink.classList.add('link-form');

  main.append(h('h1', {}, recipe ? t.changeRecipe : t.newRecipe), ...(recipe ? [] : [fromLink]), element);
  if (recipe) {
    main.append(
      confirmSection(t.deleteRecipe, fill(t.deleteRecipeQuestion, { name: recipe.title }), async () => {
        await api('DELETE', `recipes/${recipe.id}`);
        leave(null, fill(t.recipeDeleted, { name: recipe.title }));
      }),
    );
  }
}
