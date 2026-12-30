// Recipes say dl and "1 onion", shops sell by the kilo. This is about what common food weighs.
// First grams per dl, then grams for one, with 0 for unknown or never sold by weight.
// After that all its names, in any language, so one price works for "onion", "yellow onions" and "lök".
// Prices are saved under the first name, so keep that one and add new names after it.
const FOODS = `
60 0 vetemjöl, mjöl, hvetemel, mel, flour, plain flour, all-purpose flour, wheat flour
60 0 rågmjöl, rugmel, rye flour
80 0 potatismjöl, potetmel, potato starch, potato flour
50 0 majsstärkelse, maizena, maisstivelse, cornflour, cornstarch
85 0 socker, strösocker, sukker, sugar, caster sugar, granulated sugar
60 0 florsocker, melis, icing sugar, powdered sugar
80 0 farinsocker, brunt sukker, brown sugar
120 0 salt, fint salt, fine salt, table salt
90 0 bakpulver, bakepulver, baking powder
40 0 kakao, kakaopulver, cocoa, cocoa powder
40 0 havregryn, oats, rolled oats, porridge oats
55 0 ströbröd, strøbrød, breadcrumbs
85 0 ris, rice
85 0 basmatiris, basmati rice
85 0 jasminris, jasmine rice
85 0 risottoris, avorioris, arborioris, risotto rice, arborio rice
80 0 couscous
80 0 bulgur
75 0 quinoa
40 0 makaroner, makaroni, macaroni
85 0 röda linser, røde linser, red lentils
85 0 linser, lentils
95 0 smör, osaltat smör, smør, usaltet smør, butter, unsalted butter
95 0 margarin, margarine
45 0 riven ost, revet ost, grated cheese
40 0 parmesan, riven parmesan, parmesanost, revet parmesan, grated parmesan, parmesan cheese
95 0 majonnäs, majones, mayonnaise
105 0 senap, sennep, mustard
110 0 ketchup
110 0 tomatpuré, tomato paste, tomato purée
125 0 sylt, syltetøy, jam
140 0 honung, honning, honey
140 0 sirap, ljus sirap, sirup, lys sirup, syrup, golden syrup
60 0 russin, rosiner, raisins
60 0 mandel, mandlar, mandler, almonds
50 0 valnötter, valnøtter, walnuts
60 0 sesamfrön, sesamfrø, sesame seeds
35 0 kokosflingor, riven kokos, kokosmasse, desiccated coconut
60 0 ärtor, frysta ärtor, gröna ärtor, erter, frosne erter, peas, frozen peas
65 0 majs, mais, sweetcorn
100 0 mjölk, melk, milk
100 0 yoghurt, naturell yoghurt, naturyoghurt, yogurt, plain yoghurt, plain yogurt
100 0 grädde, fløte, cream
100 0 vispgrädde, kremfløte, whipping cream, heavy cream, double cream
100 0 matlagningsgrädde, matfløte, cooking cream
100 0 crème fraiche, creme fraiche
100 0 gräddfil, rømme, sour cream
100 0 krossade tomater, hakkede tomater, crushed tomatoes, chopped tomatoes
65 100 lök, lökar, gul lök, gula lökar, løk, gul løk, onion, onions, yellow onion, yellow onions
65 100 rödlök, rödlökar, röd lök, röda lökar, rødløk, red onion, red onions
0 90 potatis, potatisar, potet, poteter, potato, potatoes
0 250 sötpotatis, sötpotatisar, søtpotet, søtpoteter, sweet potato, sweet potatoes
50 80 morot, morötter, gulrot, gulrøtter, carrot, carrots
0 80 tomat, tomater, tomato, tomatoes
0 170 paprika, paprikor, röd paprika, rød paprika, paprikaer, bell pepper, bell peppers, red bell pepper
0 250 zucchini, squash, courgette, courgettes
0 150 äpple, äpplen, eple, epler, apple, apples
0 180 banan, bananer, banana, bananas
0 150 kycklingfilé, kycklingfiléer, kyllingfilet, kyllingfileter, chicken breast, chicken breasts
0 0 ägg, egg, eggs
0 0 vitlök, vitlökar, hvitløk, garlic
0 0 vitlöksklyfta, vitlöksklyftor, hvitløksfedd, garlic clove, garlic cloves
0 0 gurka, gurkor, agurk, agurker, cucumber, cucumbers
0 0 purjolök, purjolökar, purre, purreløk, leek, leeks
0 0 citron, citroner, sitron, sitroner, lemon, lemons
`;

const foods = new Map(
  FOODS.trim().split('\n').flatMap((line) => {
    const [, perDl, each, names] = line.match(/^(\d+) (\d+) (.+)$/);
    const [name, ...others] = names.split(', ');
    return [name, ...others].map((one) => [one, { name, perDl: Number(perDl), each: Number(each) }]);
  }),
);

export const foodCalled = (name) => foods.get(name);

// Names that go on with what's typed, those that start with it first. The first names matter most.
export function suggest(typed, names, onList, most = 4) {
  const small = (name) => name.normalize('NFC').toLowerCase();
  // "onion" and "onions" are the same, but not "yellow onion"
  const key = (name) => `${foods.get(small(name))?.name ?? small(name)} ${name.split(' ').length}`;
  const start = small(typed);
  if (start.length < 2) return [];
  const taken = new Set(onList.map(key));
  const starts = (name) => small(name).startsWith(start);
  const inside = names.filter((name) => ` ${small(name)}`.includes(` ${start}`));
  return [...inside.filter(starts), ...inside.filter((name) => !starts(name))]
    .filter((name) => !taken.has(key(name)) && taken.add(key(name)))
    .slice(0, most);
}

// From the tap
const WATER = new Set(
  'vatten, kallt vatten, varmt vatten, ljummet vatten, fingervarmt vatten, kokande vatten, vann, kaldt vann, varmt vann, lunkent vann, kokende vann, water, cold water, warm water, hot water, lukewarm water, boiling water'.split(', '),
);
export const isWater = (name) => WATER.has(name);
