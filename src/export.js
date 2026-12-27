import { crc32 } from 'node:zlib';

const lines = (text) => text.split('\n').map((line) => line.trim()).filter(Boolean);

// Same layout as an export from Nextcloud Cookbook, which other recipe apps can import
export async function* recipeFiles(recipes, readPhoto) {
  for (const { id, title, portions, ingredients, steps, tags, source, photo } of recipes) {
    const folder = `Recipes/${id} ${title.replace(/[\s\\/:*?"<>|\p{Cc}]+/gu, ' ').replace(/[\s.]+$/, '')}`;
    const recipe = {
      '@context': 'https://schema.org',
      '@type': 'Recipe',
      name: title,
      description: '',
      url: source ?? '',
      keywords: tags.replaceAll(', ', ','),
      recipeYield: portions,
      recipeIngredient: lines(ingredients),
      recipeInstructions: lines(steps),
    };
    yield { name: `${folder}/recipe.json`, data: Buffer.from(JSON.stringify(recipe, null, 2)) };
    const image = photo && (await readPhoto(photo).catch(() => null));
    if (image) yield { name: `${folder}/full.jpg`, data: image };
  }
}

function header(signature, size, fields) {
  const buffer = Buffer.alloc(size);
  buffer.writeUInt32LE(signature, 0);
  for (const [offset, value, bytes] of fields) buffer.writeUIntLE(value, offset, bytes);
  return buffer;
}

// Not compressed, photos already are
export async function* zip(files, now = new Date()) {
  const time = (now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1);
  const date = ((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate();
  const index = [];
  let position = 0;
  for await (const { name, data } of files) {
    const path = Buffer.from(name);
    // Version 2.0, UTF-8 names, method 0, then time, date, checksum, sizes and name length
    const about = (start) => [
      [start, 20, 2],
      [start + 2, 0x0800, 2],
      [start + 6, time, 2],
      [start + 8, date, 2],
      [start + 10, crc32(data), 4],
      [start + 14, data.length, 4],
      [start + 18, data.length, 4],
      [start + 22, path.length, 2],
    ];
    index.push(header(0x02014b50, 46, [[4, 20, 2], ...about(6), [42, position, 4]]), path);
    yield Buffer.concat([header(0x04034b50, 30, about(4)), path, data]);
    position += 30 + path.length + data.length;
  }
  const directory = Buffer.concat(index);
  const count = index.length / 2;
  const end = header(0x06054b50, 22, [
    [8, count, 2],
    [10, count, 2],
    [12, directory.length, 4],
    [16, position, 4],
  ]);
  yield Buffer.concat([directory, end]);
}
