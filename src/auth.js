import { createHash, randomBytes, randomInt, scrypt, timingSafeEqual } from 'node:crypto';
import { isIPv6 } from 'node:net';
import { promisify } from 'node:util';
import { Refused } from './refused.js';

const scryptAsync = promisify(scrypt);
// ~32 MB per hash
const COST = { N: 2 ** 15, r: 8, p: 3, maxmem: 64 * 1024 * 1024 };

// Hashing is slow and shares its threads with reading files, so a flood of logins must not take them all
const MAX_RUNNING = 2;
const MAX_WAITING = 8;
const waiting = [];
let running = 0;

async function slowHash(password, salt) {
  if (running < MAX_RUNNING) running += 1;
  else if (waiting.length < MAX_WAITING) await new Promise((start) => waiting.push(start));
  else throw new Refused(503, 'busy');
  try {
    return await scryptAsync(password.normalize('NFC'), salt, 32, COST);
  } finally {
    // The next one takes over this place
    if (waiting.length) waiting.shift()();
    else running -= 1;
  }
}

export async function hashPassword(password) {
  const salt = randomBytes(16);
  const hash = await slowHash(password, salt);
  return `${salt.toString('base64')}:${hash.toString('base64')}`;
}

// Compared against when the user doesn't exist, so both cases take the same time
const nobody = hashPassword(randomBytes(16).toString('hex'));

export async function checkPassword(password, stored) {
  const [salt, hash] = (stored ?? (await nobody)).split(':').map((s) => Buffer.from(s, 'base64'));
  const same = timingSafeEqual(await slowHash(password, salt), hash);
  return same && stored !== undefined;
}

export function makeSetupCode() {
  const letters = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  return Array.from({ length: 10 }, () => letters[randomInt(letters.length)]).join('');
}

const DAY = 24 * 60 * 60 * 1000;
const SESSION = 180 * DAY;
const hashToken = (token) => createHash('sha256').update(token).digest('hex');

export function sessions(db) {
  const insert = db.prepare('INSERT INTO sessions (token_hash, user_id, expires) VALUES (?, ?, ?)');
  const find = db.prepare(`SELECT users.id, username, admin, language, look, password, expires
    FROM sessions JOIN users ON users.id = user_id WHERE token_hash = ? AND expires > ?`);
  const extend = db.prepare('UPDATE sessions SET expires = ? WHERE token_hash = ?');
  const removeOne = db.prepare('DELETE FROM sessions WHERE token_hash = ?');
  const removeUser = db.prepare('DELETE FROM sessions WHERE user_id = ?');
  const removeOld = db.prepare('DELETE FROM sessions WHERE expires <= ?');

  return {
    maxAge: SESSION / 1000,
    create(userId) {
      removeOld.run(Date.now());
      const token = randomBytes(32).toString('base64url');
      insert.run(hashToken(token), userId, Date.now() + SESSION);
      return token;
    },
    find(token) {
      const now = Date.now();
      const user = find.get(hashToken(token), now);
      if (!user) return {};
      const renewed = user.expires < now + SESSION - DAY;
      if (renewed) extend.run(now + SESSION, hashToken(token));
      return { user, renewed };
    },
    end: (token) => removeOne.run(hashToken(token)),
    endAll: (userId) => removeUser.run(userId),
  };
}

// A single IPv6 connection usually has a whole /64 of addresses
export function network(address) {
  if (!isIPv6(address) || address.includes('.')) return address;
  const [start, end] = address.split('::').map((part) => part.split(':').filter(Boolean));
  const groups = end ? [...start, ...Array(8 - start.length - end.length).fill('0'), ...end] : start;
  return groups.slice(0, 4).map((group) => parseInt(group, 16).toString(16)).join(':');
}

// In memory only, a restart resets it
export function guessLimit(windowMs = 15 * 60 * 1000) {
  const seen = new Map();
  return {
    allow(key, max) {
      const now = Date.now();
      if (seen.size > 10_000) for (const [k, v] of seen) if (v.until <= now) seen.delete(k);
      let entry = seen.get(key);
      if (!entry || entry.until <= now) seen.set(key, (entry = { count: 0, until: now + windowMs }));
      return ++entry.count <= max;
    },
    clear: (key) => seen.delete(key),
  };
}
