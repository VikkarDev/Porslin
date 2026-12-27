import { createWriteStream, existsSync } from 'node:fs';
import { mkdir, readdir, readFile, rename, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { pipeline } from 'node:stream/promises';
import { zip } from './export.js';

const KEEP = 14;

// Does nothing if today's backup exists, so it can be called often
export async function dailyBackup(dataDir, now = new Date()) {
  const dir = join(dataDir, 'backups');
  const file = join(dir, `porslin-${now.toISOString().slice(0, 10)}.zip`);
  if (existsSync(file)) return;
  await mkdir(dir, { recursive: true });

  // The database file can't be copied as it is while it's in use
  const copy = join(dir, 'unfinished.db');
  await rm(copy, { force: true });
  const db = new DatabaseSync(join(dataDir, 'porslin.db'), { timeout: 5000 });
  try {
    db.prepare('VACUUM INTO ?').run(copy);
  } finally {
    db.close();
  }

  async function* files() {
    yield { name: 'porslin.db', data: await readFile(copy) };
    for (const name of await readdir(join(dataDir, 'photos'))) {
      const data = await readFile(join(dataDir, 'photos', name)).catch(() => null);
      if (data) yield { name: `photos/${name}`, data };
    }
  }
  const unfinished = join(dir, 'unfinished.zip');
  await pipeline(zip(files()), createWriteStream(unfinished));
  await rename(unfinished, file);
  await rm(copy);

  const old = (await readdir(dir)).filter((name) => /^porslin-\d{4}-\d\d-\d\d\.zip$/.test(name)).sort().slice(0, -KEEP);
  for (const name of old) await rm(join(dir, name));
}
