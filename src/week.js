import { Refused } from './refused.js';

const MEALS = ['lunch', 'dinner'];

function validDay(value) {
  const date = typeof value === 'string' && /^\d{4}-\d\d-\d\d$/.test(value) ? new Date(value) : null;
  // Catches dates like 2027-02-31
  if (!date || Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value) throw new Refused(400, 'bad_request');
  return value;
}

export function weekRoutes(db) {
  const week = db.prepare(`SELECT day, meal, recipe_id AS recipe, coalesce(title, text) AS name, portions, makes, ingredients
    FROM meals LEFT JOIN recipes ON recipes.id = recipe_id
    WHERE day >= :from AND day < date(:from, '+7 days') ORDER BY day, meal DESC`);
  const recipe = db.prepare('SELECT id FROM recipes WHERE id = ?');
  const set = db.prepare('INSERT OR REPLACE INTO meals (day, meal, recipe_id, text) VALUES (?, ?, ?, ?)');
  const clear = db.prepare('DELETE FROM meals WHERE day = ? AND meal = ?');

  return {
    'GET /api/week': { run: (ctx) => ({ meals: week.all({ from: validDay(ctx.query.get('from')) }) }) },
    // Neither recipe nor text clears the meal
    'POST /api/week': {
      run(ctx) {
        const { meal, recipe: id = null, text = '' } = ctx.body;
        const day = validDay(ctx.body.day);
        if (!MEALS.includes(meal) || typeof text !== 'string' || (id !== null && !Number.isInteger(id))) {
          throw new Refused(400, 'bad_request');
        }
        const own = text.replace(/\s+/g, ' ').trim();
        if (own.length > 120) throw new Refused(400, 'bad_dish');
        if (id !== null) {
          if (!recipe.get(id)) throw new Refused(404, 'recipe_gone');
          set.run(day, meal, id, '');
        } else if (own) set.run(day, meal, null, own);
        else clear.run(day, meal);
        return {};
      },
    },
  };
}
