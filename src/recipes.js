import { createHash, randomBytes } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { transaction } from './db.js';
import { recipeFiles, zip } from './export.js';
import { fetchImage, fetchPage } from './fetch-page.js';
import { readRecipe } from './read-recipe.js';
import { Refused } from './refused.js';

const MAX_LINK = 2000;

function validSource(value) {
  if (!value) return null;
  // Becomes a link on the page, so no javascript: and such
  if (typeof value !== 'string' || value.length > MAX_LINK || !/^https?:\/\//i.test(value) || !URL.canParse(value)) {
    throw new Refused(400, 'bad_link');
  }
  return value;
}

function validTags(value) {
  if (typeof value !== 'string') throw new Refused(400, 'bad_request');
  const tags = new Map();
  for (const text of value.split(',')) {
    const tag = text.replace(/\s+/g, ' ').trim();
    if (tag && !tags.has(tag.toLowerCase())) tags.set(tag.toLowerCase(), tag);
  }
  const joined = [...tags.values()].join(', ');
  if (joined.length > 300) throw new Refused(400, 'too_long');
  return joined;
}

// Zoom, then which part of the photo to show, in percent from the left and the top
function validCrop(value) {
  const numbers = typeof value === 'string' ? value.split(' ').map(Number) : [];
  const [zoom, ...place] = numbers;
  if (numbers.length !== 3 || !(zoom >= 1 && zoom <= 3) || !place.every((percent) => percent >= 0 && percent <= 100)) {
    throw new Refused(400, 'bad_request');
  }
  return numbers.join(' ');
}

function validRecipe({ title, portions, ingredients, steps, source, tags = '', crop = '1 50 50', makes = 'portions' }) {
  const name = typeof title === 'string' ? title.trim() : '';
  if (!name || name.length > 120) throw new Refused(400, 'bad_title');
  if (!Number.isInteger(portions) || portions < 1 || portions > 100) throw new Refused(400, 'bad_portions');
  if (!['portions', 'pieces'].includes(makes)) throw new Refused(400, 'bad_request');
  const text = (value, max) => {
    if (typeof value !== 'string') throw new Refused(400, 'bad_request');
    if (value.length > max) throw new Refused(400, 'too_long');
    return value.replaceAll('\r', '').trim();
  };
  return [name, portions, text(ingredients, 5000), text(steps, 20_000), validSource(source), validTags(tags), validCrop(crop), makes];
}

export async function recipeFromLink(link, allowed) {
  const { html, url } = await fetchPage(link, allowed);
  const found = readRecipe(html);
  if (!found) throw new Refused(422, 'no_recipe');
  const { image, ...recipe } = found;
  const photo = image && URL.canParse(image, url) ? await fetchImage(new URL(image, url).href, allowed).catch(() => null) : null;
  return { recipe: { ...recipe, source: url.length > MAX_LINK ? '' : url }, photo: photo?.toString('base64') };
}

export function recipeRoutes(db, dataDir) {
  const photos = join(dataDir, 'photos');
  mkdirSync(photos, { recursive: true });
  // Small copies for the list, made by the pages. Not in the backups: they are made again when missing.
  const small = join(dataDir, 'small');
  mkdirSync(small, { recursive: true });

  const one = db.prepare('SELECT * FROM recipes WHERE id = ?');
  const all = db.prepare('SELECT * FROM recipes ORDER BY id');
  const insert = db.prepare('INSERT INTO recipes (title, portions, ingredients, steps, source, tags, crop, makes) VALUES (?, ?, ?, ?, ?, ?, ?, ?)');
  const update = db.prepare(`UPDATE recipes SET title = ?, portions = ?, ingredients = ?, steps = ?, source = ?, tags = ?, crop = ?, makes = ?,
    version = version + 1
    WHERE id = ? AND version = ?`);
  const setPhoto = db.prepare('UPDATE recipes SET photo = ? WHERE id = ?');
  const setTags = db.prepare('UPDATE recipes SET tags = ? WHERE id = ?');
  const remove = db.prepare('DELETE FROM recipes WHERE id = ?');
  const keepName = db.prepare('UPDATE meals SET recipe_id = NULL, text = ? WHERE recipe_id = ?');

  const find = (id) => {
    const recipe = one.get(id);
    if (!recipe) throw new Refused(404, 'recipe_gone');
    return recipe;
  };
  const dropSmall = (name) => name && rm(join(small, name), { force: true }).catch(console.error);
  const dropPhoto = async (name) => {
    await dropSmall(name);
    if (name) await rm(join(photos, name), { force: true }).catch(console.error);
  };
  const zoomOf = ({ crop }) => crop.split(' ')[0];
  const jpeg = (body) => {
    if (body.subarray(0, 3).toString('hex') !== 'ffd8ff') throw new Refused(400, 'bad_photo');
    return body;
  };

  return {
    // Whole recipes, the phone keeps them for when there is no signal
    'GET /api/recipes': {
      run(ctx) {
        const recipes = all.all();
        const v = createHash('sha256').update(JSON.stringify(recipes)).digest('hex').slice(0, 16);
        return ctx.query.get('v') === v ? { same: true } : { v, recipes };
      },
    },
    'GET /api/recipes/:id': { run: (ctx) => ({ recipe: find(ctx.id) }) },
    'POST /api/recipes': {
      maxBody: 100 * 1024,
      run: (ctx) => ({ id: Number(insert.run(...validRecipe(ctx.body)).lastInsertRowid), version: 1 }),
    },
    'GET /api/recipes/download': {
      run: () => ({
        body: zip(recipeFiles(all.all(), (name) => readFile(join(photos, name)))),
        headers: {
          'content-type': 'application/zip',
          'content-disposition': `attachment; filename="porslin-${new Date().toISOString().slice(0, 10)}.zip"`,
          'cache-control': 'no-store',
        },
      }),
    },
    // Only reads the page, saving is a separate request
    'POST /api/recipes/read': {
      run(ctx) {
        const text = typeof ctx.body.link === 'string' ? ctx.body.link.trim() : '';
        return recipeFromLink(text.match(/https?:\/\/\S+/i)?.[0] ?? `https://${text}`);
      },
    },
    'POST /api/recipes/:id': {
      maxBody: 100 * 1024,
      async run(ctx) {
        const { version } = ctx.body;
        if (!Number.isInteger(version)) throw new Refused(400, 'bad_request');
        const old = find(ctx.id);
        const { id } = old;
        // Someone else saved in the meantime
        if (!update.run(...validRecipe({ ...old, ...ctx.body }), id, version).changes) throw new Refused(409, 'recipe_changed');
        // More zoom needs a bigger one
        if (zoomOf(find(id)) !== zoomOf(old)) await dropSmall(old.photo);
        return { id, version: version + 1 };
      },
    },
    'DELETE /api/recipes/:id': {
      async run(ctx) {
        const { id, title, photo } = find(ctx.id);
        transaction(db, () => {
          keepName.run(title, id);
          remove.run(id);
        });
        await dropPhoto(photo);
        return {};
      },
    },
    // In every recipe that has it. The name of another tag makes them one, null removes the tag.
    'POST /api/tags': {
      run(ctx) {
        const { tag, name } = ctx.body;
        if (typeof tag !== 'string' || (name !== null && !validTags(name))) throw new Refused(400, 'bad_request');
        const isIt = (other) => other.toLowerCase() === tag.toLowerCase();
        transaction(db, () => {
          for (const { id, tags } of all.all()) {
            const old = tags.split(', ');
            if (old.some(isIt)) setTags.run(validTags(old.map((one) => (isIt(one) ? (name ?? '') : one)).join()), id);
          }
        });
        return {};
      },
    },
    'GET /api/recipes/:id/photo': {
      async run(ctx) {
        const { photo } = find(ctx.id);
        if (!photo) throw new Refused(404, 'not_found');
        const wanted = ctx.query.has('small');
        const body = wanted && (await readFile(join(small, photo)).catch(() => null));
        return {
          body: body || (await readFile(join(photos, photo))),
          headers: {
            'content-type': 'image/jpeg',
            // Ask again until there is a small one
            'cache-control': wanted && !body ? 'no-store' : 'private, max-age=31536000, immutable',
          },
        };
      },
    },
    // Resized and converted in the browser (also strips EXIF)
    'POST /api/recipes/:id/photo': {
      jpeg: true,
      maxBody: 2 * 1024 * 1024,
      async run(ctx) {
        const body = jpeg(ctx.body);
        find(ctx.id);
        const name = `${randomBytes(16).toString('hex')}.jpg`;
        await writeFile(join(photos, name), body);
        // May have changed while the file was being written
        const old = one.get(ctx.id);
        if (!old) {
          await dropPhoto(name);
          throw new Refused(404, 'recipe_gone');
        }
        setPhoto.run(name, old.id);
        await dropPhoto(old.photo);
        return {};
      },
    },
    'POST /api/recipes/:id/photo/small': {
      jpeg: true,
      maxBody: 1024 * 1024,
      async run(ctx) {
        const body = jpeg(ctx.body);
        const unfinished = join(small, `${randomBytes(16).toString('hex')}.unfinished`);
        await writeFile(unfinished, body);
        const recipe = one.get(ctx.id);
        // The photo or the zoom may have changed since it was made
        if (!recipe?.photo || ctx.query.get('photo') !== recipe.photo || ctx.query.get('zoom') !== zoomOf(recipe)) {
          await rm(unfinished, { force: true });
          throw new Refused(409, 'recipe_changed');
        }
        await rename(unfinished, join(small, recipe.photo));
        return {};
      },
    },
  };
}
