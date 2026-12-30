import { mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

// Append only, never edit old entries
const migrations = [
  `CREATE TABLE users (
     id INTEGER PRIMARY KEY AUTOINCREMENT,
     username TEXT NOT NULL,
     username_key TEXT NOT NULL UNIQUE,
     password TEXT NOT NULL,
     admin INTEGER NOT NULL DEFAULT 0,
     language TEXT NOT NULL
   ) STRICT;
   CREATE TABLE sessions (
     token_hash TEXT PRIMARY KEY,
     user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
     expires INTEGER NOT NULL
   ) STRICT;
   CREATE INDEX sessions_user ON sessions(user_id);`,
  `CREATE TABLE recipes (
     id INTEGER PRIMARY KEY AUTOINCREMENT,
     title TEXT NOT NULL,
     portions INTEGER NOT NULL,
     ingredients TEXT NOT NULL,
     steps TEXT NOT NULL,
     photo TEXT,
     version INTEGER NOT NULL DEFAULT 1
   ) STRICT;`,
  // items.id comes from the client so a retried request can't add duplicates
  `CREATE TABLE lists (
     id INTEGER PRIMARY KEY AUTOINCREMENT,
     name TEXT NOT NULL,
     owner_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
     version INTEGER NOT NULL DEFAULT 1
   ) STRICT;
   CREATE INDEX lists_owner ON lists(owner_id);
   CREATE TABLE list_members (
     list_id INTEGER NOT NULL REFERENCES lists(id) ON DELETE CASCADE,
     user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
     PRIMARY KEY (list_id, user_id)
   ) STRICT;
   CREATE INDEX list_members_user ON list_members(user_id);
   CREATE TABLE items (
     position INTEGER PRIMARY KEY AUTOINCREMENT,
     id TEXT NOT NULL UNIQUE,
     list_id INTEGER NOT NULL REFERENCES lists(id) ON DELETE CASCADE,
     text TEXT NOT NULL,
     section TEXT NOT NULL,
     done INTEGER NOT NULL DEFAULT 0
   ) STRICT;
   CREATE INDEX items_list ON items(list_id);
   CREATE TABLE known_sections (
     name TEXT PRIMARY KEY,
     section TEXT NOT NULL
   ) STRICT;`,
  `CREATE TABLE meals (
     day TEXT NOT NULL,
     meal TEXT NOT NULL,
     recipe_id INTEGER REFERENCES recipes(id),
     text TEXT NOT NULL,
     PRIMARY KEY (day, meal)
   ) STRICT;
   CREATE INDEX meals_recipe ON meals(recipe_id);`,
  `ALTER TABLE recipes ADD COLUMN source TEXT;
   ALTER TABLE recipes ADD COLUMN tags TEXT NOT NULL DEFAULT '';`,
  `ALTER TABLE recipes ADD COLUMN crop TEXT NOT NULL DEFAULT '1 50 50';`,
  // What the number in `portions` counts: portions or pieces
  `ALTER TABLE recipes ADD COLUMN makes TEXT NOT NULL DEFAULT 'portions';`,
  `CREATE TABLE prices (
     shop INTEGER NOT NULL DEFAULT 1,
     name TEXT NOT NULL,
     unit TEXT NOT NULL,
     amount REAL NOT NULL,
     price REAL NOT NULL,
     PRIMARY KEY (shop, name, unit)
   ) STRICT;`,
  // The first shop has no name until there are two. Lists are bumped so phones fetch them again.
  `CREATE TABLE shops (
     id INTEGER PRIMARY KEY AUTOINCREMENT,
     name TEXT NOT NULL
   ) STRICT;
   INSERT INTO shops (id, name) VALUES (1, '');
   CREATE INDEX prices_name ON prices(name);
   ALTER TABLE lists ADD COLUMN shop INTEGER NOT NULL DEFAULT 1;
   UPDATE lists SET version = version + 1;`,
  // As typed, "1 burk krossade tomater"
  `ALTER TABLE prices ADD COLUMN text TEXT NOT NULL DEFAULT '';`,
  // For the whole family
  `CREATE TABLE settings (
     name TEXT PRIMARY KEY,
     value TEXT NOT NULL
   ) STRICT;`,
  `ALTER TABLE items ADD COLUMN added_by INTEGER REFERENCES users(id) ON DELETE SET NULL;`,
  // JSON, null until something is chosen
  `ALTER TABLE users ADD COLUMN look TEXT;`,
];

export function openDb(dataDir) {
  mkdirSync(dataDir, { recursive: true });
  const db = new DatabaseSync(join(dataDir, 'porslin.db'));
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');
  const done = db.prepare('PRAGMA user_version').get().user_version;
  if (done > migrations.length) {
    db.close();
    throw new Error('The database is from a newer version of Porslin. Use that version, or restore an older backup.');
  }
  if (done > 0 && done < migrations.length) {
    const copy = join(dataDir, 'backups', `before-update-${done}.db`);
    mkdirSync(join(dataDir, 'backups'), { recursive: true });
    rmSync(copy, { force: true });
    db.prepare('VACUUM INTO ?').run(copy);
  }
  for (let i = done; i < migrations.length; i++) {
    db.exec(`BEGIN; ${migrations[i]} PRAGMA user_version = ${i + 1}; COMMIT;`);
  }
  return db;
}

// `run` has to be synchronous
export function transaction(db, run) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = run();
    db.exec('COMMIT');
    return result;
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}
