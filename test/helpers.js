import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../src/server.js';

export const ADMIN = { username: 'Admin', password: 'a test password' };

export async function open(dataDir, options) {
  const app = createApp({ dataDir, ...options });
  await new Promise((done) => app.server.listen(0, '127.0.0.1', done));
  const base = `http://127.0.0.1:${app.server.address().port}`;
  const browser = () => {
    let cookie = '';
    const call = async (method, path, body, headers = {}) => {
      const response = await fetch(`${base}/api/${path}`, {
        method,
        headers: { cookie, ...(body ? { 'content-type': Buffer.isBuffer(body) ? 'image/jpeg' : 'application/json' } : {}), ...headers },
        body: Buffer.isBuffer(body) ? body : body && JSON.stringify(body),
      });
      const set = response.headers.get('set-cookie');
      if (set) cookie = set.split(';')[0];
      if (response.headers.get('content-type') !== 'application/json') return Buffer.from(await response.arrayBuffer());
      return { status: response.status, set, ...(await response.json()) };
    };
    call.login = (username, password) => call('POST', 'login', { username, password });
    return call;
  };
  return { app, base, browser };
}

export async function fresh(t, { admin = true, ...options } = {}) {
  const dataDir = mkdtempSync(join(tmpdir(), 'porslin-'));
  const site = await open(dataDir, options);
  t.after(() => {
    site.app.close();
    rmSync(dataDir, { recursive: true, force: true });
  });
  const call = site.browser();
  if (admin) await call('POST', 'setup', { ...ADMIN, code: site.app.setupCode, language: 'sv' });
  return { ...site, dataDir, admin: call };
}

export async function family(site, ...names) {
  const people = {};
  for (const name of names) {
    await site.admin('POST', 'users', { username: name, password: 'first password' });
    people[name] = site.browser();
    await people[name].login(name, 'first password');
    people[name].id = (await people[name]('GET', 'me')).user.id;
  }
  return people;
}
