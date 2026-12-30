import { createHash, randomUUID } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { promisify } from 'node:util';
import { gzip, gzipSync } from 'node:zlib';
import about from '../package.json' with { type: 'json' };
import { LOOKS } from '../public/js/looks.js';
import { CURRENCIES } from '../public/js/prices.js';
import { checkPassword, guessLimit, hashPassword, makeSetupCode, network, sessions } from './auth.js';
import { dailyBackup } from './backup.js';
import { openDb, transaction } from './db.js';
import { listRoutes } from './lists.js';
import { recipeRoutes } from './recipes.js';
import { Refused } from './refused.js';
import { sectionGuesser } from './sections.js';
import * as settings from './settings.js';
import { weekRoutes } from './week.js';

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.webmanifest': 'application/manifest+json',
  '.woff2': 'font/woff2',
  '.json': 'application/json',
};
const HEADERS = {
  'content-security-policy':
    "default-src 'self'; img-src 'self' blob:; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'same-origin',
};
const MAX_BODY = 10 * 1024;
const zipped = promisify(gzip);
const takesGzip = (req) => /\bgzip\b/.test(req.headers['accept-encoding']);

async function readBody(req, type, max) {
  if (!req.headers['content-type']?.startsWith(type)) throw new Refused(415, 'bad_request');
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    // Keep reading when it's too big, otherwise the browser never sees the error
    if ((size += chunk.length) <= max) chunks.push(chunk);
  }
  if (size > max) throw new Refused(413, 'too_big');
  return Buffer.concat(chunks);
}

async function readJson(req, max) {
  const text = await readBody(req, 'application/json', max);
  let body;
  try {
    body = JSON.parse(text.toString('utf8'));
  } catch {
    throw new Refused(400, 'bad_request');
  }
  if (typeof body !== 'object' || body === null || Array.isArray(body)) throw new Refused(400, 'bad_request');
  return body;
}

// Several proxies in a row give a list, the visitor's own connection comes first
const isHttps = (req) => req.headers['x-forwarded-proto']?.split(',')[0].trim() === 'https';

const usernameKey = (name) => name.normalize('NFC').toLowerCase();

function validUsername(value) {
  const name = typeof value === 'string' ? value.trim().normalize('NFC') : '';
  if (!/^[\p{L}\p{N}._-]{2,30}$/u.test(name)) throw new Refused(400, 'bad_username');
  return name;
}

function loadPages() {
  const dir = join(import.meta.dirname, '../public');
  const pages = new Map();
  for (const file of readdirSync(dir, { recursive: true })) {
    const type = TYPES[extname(file)];
    if (type) pages.set(`/${file.replaceAll('\\', '/')}`, { type, body: readFileSync(join(dir, file)) });
  }
  // All code at once, otherwise the browser finds the files one import at a time
  const code = [...pages.keys()].filter((path) => path.startsWith('/js/') && path !== '/js/theme.js');
  const links = code.map((path) => `<link rel="modulepreload" href="${path}" />`).join('');
  const index = pages.get('/index.html');
  index.body = Buffer.from(index.body.toString().replace('</head>', `${links}</head>`));
  pages.set('/', index);
  // The service worker only updates when its own source changes, so put a hash of everything in it
  const worker = pages.get('/sw.js');
  const files = [...pages.keys()].filter((path) => path !== '/sw.js' && path !== '/index.html').sort();
  const hash = createHash('sha256').update(worker.body);
  for (const path of files) hash.update(path).update(pages.get(path).body);
  const start = `const VERSION = ${JSON.stringify(hash.digest('hex').slice(0, 16))};\nconst FILES = ${JSON.stringify(files)};\n`;
  pages.set('/sw.js', { type: worker.type, body: Buffer.concat([Buffer.from(start), worker.body]) });
  for (const page of pages.values()) {
    page.etag = `W/"${createHash('sha256').update(page.body).digest('hex').slice(0, 16)}"`;
    // Pictures and fonts are packed already
    if (!/png|woff2/.test(page.type)) page.gzip = gzipSync(page.body);
  }
  return pages;
}

function findLanguages(pages) {
  const languages = [];
  for (const [path, { body }] of pages) {
    const code = path.match(/^\/languages\/([\w-]+)\.json$/)?.[1];
    if (code) languages.push({ code, texts: JSON.parse(body) });
  }
  return languages.sort((a, b) => a.texts.languageName.localeCompare(b.texts.languageName));
}

export function createApp({ dataDir, ipHeader, passwordMin = 12 }) {
  const db = openDb(dataDir);
  const pages = loadPages();
  const found = findLanguages(pages);
  const languages = found.map(({ code, texts }) => ({ code, name: texts.languageName }));
  const sections = Object.keys(found.find(({ code }) => code === 'en').texts.sections);
  const validLanguage = (value) => {
    if (!languages.some(({ code }) => code === value)) throw new Refused(400, 'bad_request');
    return value;
  };
  const validPassword = (value, username) => {
    if (typeof value !== 'string' || value.length < passwordMin || value.length > 200) throw new Refused(400, 'bad_password');
    // The username and digits are the first things anyone tries
    if (usernameKey(value).replaceAll(usernameKey(username), '').replace(/\d/g, '').length < 6) throw new Refused(400, 'easy_password');
    return value;
  };
  const session = sessions(db);
  const guesses = guessLimit();

  const countUsers = db.prepare('SELECT count(*) AS n FROM users');
  const userByName = db.prepare('SELECT * FROM users WHERE username_key = ?');
  const insertUser = db.prepare(
    'INSERT INTO users (username, username_key, password, admin, language) VALUES (?, ?, ?, ?, ?) ON CONFLICT DO NOTHING',
  );
  const setPassword = db.prepare('UPDATE users SET password = ? WHERE id = ?');
  const changePassword = db.prepare('UPDATE users SET password = ? WHERE id = ? AND password = ?');
  const nameOf = db.prepare('SELECT username FROM users WHERE id = ?');
  const setting = db.prepare('SELECT value FROM settings WHERE name = ?');
  const changes = db.prepare('SELECT total_changes() AS n');
  // The count starts over when the server does
  const started = randomUUID();
  const setSetting = db.prepare('INSERT OR REPLACE INTO settings (name, value) VALUES (?, ?)');

  let setupCode = countUsers.get().n === 0 ? makeSetupCode() : null;

  const shown = (user) => ({
    id: user.id,
    username: user.username,
    admin: user.admin === 1,
    language: user.language,
  });

  // Limited per username too, addresses are easy to change
  const allowGuess = (req, name) => {
    // The nearest proxy adds its value last
    const seen = ipHeader && req.headers[ipHeader]?.split(',').at(-1).trim();
    const ip = network(seen || req.socket.remoteAddress);
    if (!guesses.allow(`ip ${ip}`, 10) || !guesses.allow(`name ${name}`, 30)) throw new Refused(429, 'too_many');
    return () => {
      guesses.clear(`ip ${ip}`);
      guesses.clear(`name ${name}`);
    };
  };

  const startSession = (ctx, userId) => {
    ctx.cookie = session.create(userId);
  };

  const otherUser = (ctx) => {
    const id = Number(ctx.id);
    if (id === ctx.user.id) throw new Refused(400, 'not_yourself');
    return id;
  };

  const routes = {
    ...recipeRoutes(db, dataDir),
    ...weekRoutes(db),
    ...listRoutes(db, sections, sectionGuesser(found.map(({ texts }) => texts))),
    'GET /api/me': {
      open: true,
      run: (ctx) => ({
        user: ctx.user ? { ...shown(ctx.user), look: JSON.parse(ctx.user.look) } : null,
        setup: setupCode !== null,
        languages,
        passwordMin,
        currency: setting.get('currency')?.value ?? CURRENCIES[0],
        prices: setting.get('prices')?.value !== 'off',
        // Strangers don't need to know it
        version: ctx.user ? about.version : undefined,
      }),
    },
    // Another answer than last time: someone has changed something
    'GET /api/news': { run: () => ({ v: `${started} ${changes.get().n}` }) },
    'POST /api/setup': {
      open: true,
      async run(ctx) {
        if (!setupCode) throw new Refused(403, 'setup_done');
        const ok = allowGuess(ctx.req, 'setup');
        if (String(ctx.body.code).trim().toUpperCase() !== setupCode) throw new Refused(403, 'bad_code');
        const name = validUsername(ctx.body.username);
        const language = validLanguage(ctx.body.language);
        const password = await hashPassword(validPassword(ctx.body.password, name));
        // Check again, hashing takes a while
        if (!setupCode) throw new Refused(403, 'setup_done');
        const { lastInsertRowid } = insertUser.run(name, usernameKey(name), password, 1, language);
        setupCode = null;
        ok();
        startSession(ctx, lastInsertRowid);
        return {};
      },
    },
    'POST /api/login': {
      open: true,
      async run(ctx) {
        const { username, password } = ctx.body;
        if (typeof username !== 'string' || typeof password !== 'string' || password.length > 200 || username.length > 100) {
          throw new Refused(401, 'bad_login');
        }
        const key = usernameKey(username.trim());
        const ok = allowGuess(ctx.req, key);
        const user = userByName.get(key);
        if (!(await checkPassword(password, user?.password))) throw new Refused(401, 'bad_login');
        // Changed or removed while we were hashing
        if (userByName.get(key)?.password !== user.password) throw new Refused(401, 'bad_login');
        ok();
        startSession(ctx, user.id);
        return {};
      },
    },
    'POST /api/logout': {
      run(ctx) {
        session.end(ctx.token);
        ctx.cookie = '';
        return {};
      },
    },
    'POST /api/me/language': {
      run(ctx) {
        db.prepare('UPDATE users SET language = ? WHERE id = ?').run(validLanguage(ctx.body.language), ctx.user.id);
        return {};
      },
    },
    'POST /api/me/look': {
      run(ctx) {
        const look = Object.entries(LOOKS).map(([name, choices]) => {
          if (!choices.includes(ctx.body[name])) throw new Refused(400, 'bad_request');
          return [name, ctx.body[name]];
        });
        db.prepare('UPDATE users SET look = ? WHERE id = ?').run(JSON.stringify(Object.fromEntries(look)), ctx.user.id);
        return {};
      },
    },
    'POST /api/me/password': {
      async run(ctx) {
        const next = validPassword(ctx.body.next, ctx.user.username);
        if (typeof ctx.body.current !== 'string' || ctx.body.current.length > 200) {
          throw new Refused(403, 'bad_current');
        }
        const ok = allowGuess(ctx.req, usernameKey(ctx.user.username));
        if (!(await checkPassword(ctx.body.current, ctx.user.password))) throw new Refused(403, 'bad_current');
        ok();
        // The admin may have reset it while we were hashing
        const { changes } = changePassword.run(await hashPassword(next), ctx.user.id, ctx.user.password);
        if (!changes) throw new Refused(403, 'bad_current');
        session.endAll(ctx.user.id);
        startSession(ctx, ctx.user.id);
        return {};
      },
    },
    'POST /api/settings': {
      admin: true,
      run(ctx) {
        const { currency, prices } = ctx.body;
        if (!CURRENCIES.includes(currency) || typeof prices !== 'boolean') throw new Refused(400, 'bad_request');
        setSetting.run('currency', currency);
        setSetting.run('prices', prices ? 'on' : 'off');
        return {};
      },
    },
    'GET /api/users': {
      admin: true,
      run: () => ({ users: db.prepare('SELECT * FROM users ORDER BY username_key').all().map(shown) }),
    },
    'POST /api/users': {
      admin: true,
      async run(ctx) {
        const name = validUsername(ctx.body.username);
        const password = await hashPassword(validPassword(ctx.body.password, name));
        const { changes } = insertUser.run(name, usernameKey(name), password, 0, 'en');
        if (!changes) throw new Refused(409, 'name_taken');
        return {};
      },
    },
    'POST /api/users/:id/password': {
      admin: true,
      async run(ctx) {
        const id = otherUser(ctx);
        const person = nameOf.get(id);
        if (!person) throw new Refused(404, 'not_found');
        const { changes } = setPassword.run(await hashPassword(validPassword(ctx.body.password, person.username)), id);
        if (!changes) throw new Refused(404, 'not_found');
        session.endAll(id);
        return {};
      },
    },
    'DELETE /api/users/:id': {
      admin: true,
      run(ctx) {
        const id = otherUser(ctx);
        return transaction(db, () => {
          // Hand over shared lists, private ones go with the account
          db.prepare(`UPDATE lists SET owner_id = (SELECT min(user_id) FROM list_members WHERE list_id = lists.id)
            WHERE owner_id = ? AND id IN (SELECT list_id FROM list_members)`).run(id);
          db.exec('DELETE FROM list_members WHERE user_id = (SELECT owner_id FROM lists WHERE id = list_id)');
          if (!db.prepare('DELETE FROM users WHERE id = ?').run(id).changes) throw new Refused(404, 'not_found');
          return {};
        });
      },
    },
  };

  async function api(req, res, path) {
    const id = path.match(/\/(\d+)(?=\/|$)/)?.[1];
    const key = `${req.method} ${id ? path.replace(`/${id}`, '/:id') : path}`;
    const route = Object.hasOwn(routes, key) ? routes[key] : undefined;

    // CSRF
    const { origin, host } = req.headers;
    if (req.method !== 'GET' && origin && (!URL.canParse(origin) || new URL(origin).host !== host)) {
      throw new Refused(403, 'bad_request');
    }

    const token = req.headers.cookie?.match(/(?:^|;\s*)porslin=([\w-]+)/)?.[1];
    const { user, renewed } = token ? session.find(token) : {};
    if (!user && !route?.open) throw new Refused(401, 'login_needed');
    if (!route) throw new Refused(404, 'not_found');
    if (route.admin && !user.admin) throw new Refused(403, 'admin_only');

    const query = new URLSearchParams(req.url.split('?')[1]);
    const ctx = { req, id, query, user, token, cookie: renewed ? token : undefined };
    if (req.method === 'POST') {
      const max = route.maxBody ?? MAX_BODY;
      ctx.body = route.jpeg ? await readBody(req, 'image/jpeg', max) : await readJson(req, max);
    }
    const answer = await route.run(ctx);

    if (ctx.cookie !== undefined) {
      const secure = isHttps(req) ? '; Secure' : '';
      const age = ctx.cookie ? session.maxAge : 0;
      res.setHeader('set-cookie', `porslin=${ctx.cookie}; Path=/; Max-Age=${age}; HttpOnly; SameSite=Lax${secure}`);
    }
    return answer;
  }

  const server = createServer(async (req, res) => {
    for (const [name, value] of Object.entries(HEADERS)) res.setHeader(name, value);
    if (isHttps(req)) res.setHeader('strict-transport-security', 'max-age=31536000');
    const path = req.url.split('?')[0];
    if (!path.startsWith('/api/')) {
      const page = pages.get(path);
      if (!page || (req.method !== 'GET' && req.method !== 'HEAD')) return res.writeHead(404).end();
      const headers = { 'content-type': page.type, 'cache-control': 'private, no-cache', etag: page.etag, vary: 'accept-encoding' };
      if (req.headers['if-none-match'] === page.etag) return res.writeHead(304, headers).end();
      if (!page.gzip || !takesGzip(req)) return res.writeHead(200, headers).end(page.body);
      return res.writeHead(200, { ...headers, 'content-encoding': 'gzip' }).end(page.gzip);
    }
    let status = 200;
    let answer;
    try {
      answer = await api(req, res, path);
    } catch (error) {
      if (!(error instanceof Refused)) console.error(error);
      status = error instanceof Refused ? error.status : 500;
      answer = { error: error instanceof Refused ? error.message : 'server' };
      if (!req.complete) res.setHeader('connection', 'close');
    }
    if (answer.body) {
      res.writeHead(200, answer.headers);
      if (Buffer.isBuffer(answer.body)) return res.end(answer.body);
      return pipeline(answer.body, res).catch(console.error);
    }
    let body = JSON.stringify(answer);
    if (body.length > 1000 && takesGzip(req)) {
      body = await zipped(body);
      res.setHeader('content-encoding', 'gzip');
    }
    res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store', vary: 'accept-encoding' });
    res.end(body);
  });

  return {
    server,
    setupCode,
    close() {
      server.close();
      server.closeAllConnections();
      db.close();
    },
  };
}

if (import.meta.main) {
  const app = createApp(settings);
  app.server.listen(settings.port, settings.host, () => {
    console.log(`Porslin is running: http://localhost:${settings.port}`);
    if (app.setupCode) console.log(`First start. Code for creating the admin account: ${app.setupCode}`);
  });
  const backUp = () => dailyBackup(settings.dataDir).catch((error) => console.error('Could not make a backup:', error));
  backUp();
  setInterval(backUp, 60 * 60 * 1000);
  for (const signal of ['SIGINT', 'SIGTERM']) {
    process.on(signal, () => {
      app.close();
      process.exit(0);
    });
  }
}
