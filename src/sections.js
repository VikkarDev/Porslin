import { parseIngredient } from '../public/js/ingredients.js';

export const itemKey = (text) => parseIngredient(text).name.normalize('NFC').toLowerCase();

// Uses the "foods" words from all languages at once
export function sectionGuesser(texts) {
  const sections = new Map();
  for (const { foods = {} } of texts) {
    for (const [section, words] of Object.entries(foods)) {
      for (const word of words.toLowerCase().split(/\s*,\s*/)) if (word && !sections.has(word)) sections.set(word, section);
    }
  }
  return (text) => {
    const name = ` ${itemKey(text).replace(/[^\p{L}\p{N}]+/gu, ' ').trim()} `;
    let best = '';
    for (const word of sections.keys()) {
      // Match word endings (vispgrädde -> grädde), but not for short words (frost -> ost)
      const start = word.length > 3 ? '' : ' ';
      const found = name.includes(`${start}${word} `) || name.includes(`${start}${word}s `);
      if (found && word.length > best.length) best = word;
    }
    return sections.get(best) ?? 'other';
  };
}
