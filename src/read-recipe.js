// Reads the schema.org/Recipe JSON that recipe sites include for search engines

const ENTITIES = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', deg: '°', times: '×',
  frac12: '½', frac14: '¼', frac34: '¾', ndash: '–', mdash: '—', hellip: '…',
  lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”',
  aring: 'å', auml: 'ä', ouml: 'ö', Aring: 'Å', Auml: 'Ä', Ouml: 'Ö', uuml: 'ü', Uuml: 'Ü', aelig: 'æ', oslash: 'ø',
  eacute: 'é', egrave: 'è', ecirc: 'ê', agrave: 'à', aacute: 'á', ccedil: 'ç', ntilde: 'ñ',
};

const decode = (text) =>
  text.replace(/&(?:#(\d{1,7})|#x([\da-f]{1,6})|(\w{1,10}));/gi, (all, number, hex, name) => {
    if (name) return ENTITIES[name] ?? all;
    const code = number ? Number(number) : parseInt(hex, 16);
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : ' ';
  });

// Texts can contain HTML, and some sites escape it twice
const lines = (value) =>
  (typeof value === 'string' || typeof value === 'number' ? decode(decode(String(value))) : '')
    .replace(/<\/?(?:br|p|li|div|h\d)\b[^<>]*>/gi, '\n')
    .replace(/<\/?[a-z][^<>]*>/gi, '')
    .split('\n')
    .map((line) => line.replace(/\s+/g, ' ').trim())
    .filter(Boolean);

const list = (value) => (Array.isArray(value) ? value : [value ?? []].flat());
const isObject = (value) => typeof value === 'object' && value !== null;

// Steps are strings, HowToStep or HowToSection objects, often mixed
function stepLines(value, depth = 0) {
  if (depth > 5) return [];
  return list(value).flatMap((step) => {
    if (!isObject(step)) return lines(step);
    if (step.itemListElement) {
      const inner = stepLines(step.itemListElement, depth + 1);
      const [name] = lines(step.name);
      return name && inner.length > 1 ? [`${name.replace(/:$/, '')}:`, ...inner] : inner;
    }
    return lines(step.text ?? step.name ?? step.item?.text ?? step.item?.name);
  });
}

// An address, an ImageObject, or a list of either
function imageOf(value) {
  const [first] = list(value);
  const address = isObject(first) ? list(first.url ?? first.contentUrl)[0] : first;
  return typeof address === 'string' ? address : '';
}

function fit(rows, max) {
  let text = '';
  for (const row of rows) {
    if (text.length + row.length + 1 > max) break;
    text += (text && '\n') + row;
  }
  return text;
}

function parseJson(text) {
  // The second try is for sites with raw line breaks inside strings
  for (const json of [text, text.replace(/[\u0000-\u001f]+/g, ' ')]) {
    try {
      return JSON.parse(json);
    } catch {}
  }
  return null;
}

function findRecipe(html) {
  for (const script of html.split(/<script\b/i).slice(1)) {
    const start = script.indexOf('>');
    if (!/application\/ld\+json/i.test(decode(script.slice(0, start)))) continue;
    const json = script.slice(start + 1).split(/<\/script/i)[0];
    const queue = [parseJson(json.trim().replace(/^(?:<!--|\/\/<!\[CDATA\[|<!\[CDATA\[)|(?:-->|\/\/\]\]>|\]\]>)$/g, ''))];
    // The recipe can be nested anywhere, e.g. in @graph or mainEntity
    for (const value of queue) {
      if (!isObject(value)) continue;
      const isRecipe = list(value['@type']).some((type) => /^(?:https?:\/\/schema\.org\/)?Recipe$/.test(type));
      if (isRecipe && (value.recipeIngredient ?? value.ingredients ?? value.recipeInstructions)) return value;
      for (const inner of Object.values(value)) queue.push(inner);
    }
  }
  return null;
}

// "15 st", "ca 20 kanelbullar", "12-15 cookies"
const PIECES =
  /^\D*\d+(?:\s*[-–]\s*\d+)?\s*(?:st|styck|stycken|stk|stykker|bitar|biter|pieces?|pcs|cookies|muffins|\p{L}*(?:bollar|boller|bullar|kakor|kaker|buns|balls|rolls))(?!\p{L})/iu;

export function readRecipe(html) {
  const recipe = findRecipe(html);
  if (!recipe) return null;
  const yields = list(recipe.recipeYield).map((text) => ({ text: String(text), n: Number(String(text).match(/\d+/)?.[0]) }));
  const portions = yields.find(({ n }) => n >= 1 && n <= 100)?.n;
  return {
    title: (lines(recipe.name)[0] ?? '').slice(0, 120),
    portions: portions ?? 4,
    makes: yields.some(({ text, n }) => n === portions && PIECES.test(text)) ? 'pieces' : 'portions',
    ingredients: fit(list(recipe.recipeIngredient ?? recipe.ingredients).flatMap(lines), 5000),
    steps: fit(stepLines(recipe.recipeInstructions), 20_000),
    image: decode(imageOf(recipe.image)),
  };
}
