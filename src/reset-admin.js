import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { hashPassword, makeSetupCode } from './auth.js';
import { openDb, transaction } from './db.js';
import { dataDir } from './settings.js';

function stop(message) {
  console.error(message);
  process.exit(1);
}

if (!existsSync(join(dataDir, 'porslin.db'))) stop(`There is no database in ${dataDir}`);
const db = openDb(dataDir);
const admin = db.prepare('SELECT id, username FROM users WHERE admin = 1').get();
if (!admin) stop('There is no admin account yet. Start Porslin and use the code it shows.');

const password = makeSetupCode();
const hash = await hashPassword(password);
transaction(db, () => {
  db.prepare('UPDATE users SET password = ? WHERE id = ?').run(hash, admin.id);
  db.prepare('DELETE FROM sessions WHERE user_id = ?').run(admin.id);
});
db.close();

console.log(`Username: ${admin.username}`);
console.log(`New password: ${password}`);
console.log('Log in with it, then choose your own under Account.');
