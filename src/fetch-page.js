import { lookup } from 'node:dns';
import { request as http } from 'node:http';
import { request as https } from 'node:https';
import { BlockList, isIPv4 } from 'node:net';
import { createBrotliDecompress, createGunzip, createInflate } from 'node:zlib';
import { Refused } from './refused.js';

const MAX_SIZE = 5 * 1024 * 1024;
const MAX_REDIRECTS = 5;
const TIMEOUT = 10_000;
const PAGE = { accept: 'text/html,application/xhtml+xml', type: /html/i };
const IMAGE = { accept: 'image/webp,image/jpeg,image/png', type: /^image\/(?!svg)/i };
const UNPACK = { gzip: createGunzip, br: createBrotliDecompress, deflate: createInflate };

// Everything that isn't on the open internet
const blocked = new BlockList();
for (const range of [
  '0.0.0.0/8',
  '10.0.0.0/8',
  '100.64.0.0/10',
  '127.0.0.0/8',
  '169.254.0.0/16',
  '172.16.0.0/12',
  '192.0.0.0/24',
  '192.0.2.0/24',
  '192.88.99.0/24',
  '192.168.0.0/16',
  '198.18.0.0/15',
  '198.51.100.0/24',
  '203.0.113.0/24',
  '224.0.0.0/4',
  '240.0.0.0/4',
]) {
  const [address, bits] = range.split('/');
  blocked.addSubnet(address, Number(bits), 'ipv4');
}

// IPv4 only, since devices at home can have public IPv6 addresses
export const isPublic = (address, port) => isIPv4(address) && !blocked.check(address, 'ipv4') && (port === 80 || port === 443);

function parseUrl(text, base) {
  const url = URL.canParse(text, base) ? new URL(text, base) : null;
  if (!url || !/^https?:$/.test(url.protocol) || url.username || url.password) throw new Refused(400, 'bad_link');
  return url;
}

function open(url, accept, allowed, signal) {
  const secure = url.protocol === 'https:';
  const port = Number(url.port) || (secure ? 443 : 80);
  const notAllowed = () => new Error(`${url.host} is not allowed`);

  // Checked as part of connecting, so the name can't resolve to something else in between
  const safeLookup = (name, options, done) => {
    lookup(name, { family: 4, all: true }, (error, found) => {
      if (error) return done(error);
      if (!found.length || !found.every(({ address }) => allowed(address, port))) return done(notAllowed());
      return options.all ? done(null, found) : done(null, found[0].address, 4);
    });
  };

  return new Promise((resolve, reject) => {
    // IP addresses skip the lookup
    if (/^\[|^[\d.]+$/.test(url.hostname) && !allowed(url.hostname, port)) return reject(notAllowed());
    const request = (secure ? https : http)(url, {
      agent: false,
      family: 4,
      lookup: safeLookup,
      signal,
      headers: {
        'user-agent': 'Mozilla/5.0 (compatible; recipe import)',
        accept,
        'accept-language': 'sv,en;q=0.8',
        'accept-encoding': 'gzip, br',
      },
    });
    request.on('response', resolve);
    request.on('error', reject);
    return request.end();
  });
}

async function readBody(response) {
  const unpack = UNPACK[response.headers['content-encoding']]?.();
  if (unpack) response.on('error', (error) => unpack.destroy(error)).pipe(unpack);

  const chunks = [];
  let size = 0;
  for await (const chunk of unpack ?? response) {
    if ((size += chunk.length) > MAX_SIZE) throw new Error('too big');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

function toText(body, type) {
  const charset = /charset=["']?([\w-]+)/i;
  const [, name = 'utf-8'] = type.match(charset) ?? body.toString('latin1', 0, 2048).match(charset) ?? [];
  try {
    return new TextDecoder(name).decode(body);
  } catch {
    return body.toString('utf8');
  }
}

async function load(link, wanted, allowed) {
  let url = parseUrl(link);
  const signal = AbortSignal.timeout(TIMEOUT);
  try {
    for (let i = 0; i <= MAX_REDIRECTS; i++) {
      const response = await open(url, wanted.accept, allowed, signal);
      const { statusCode, headers } = response;
      try {
        if (statusCode === 200) {
          const type = headers['content-type'] ?? '';
          if (!wanted.type.test(type)) throw new Error(`wrong type (${type})`);
          return { body: await readBody(response), type, url: url.href };
        }
      } finally {
        response.destroy();
      }
      if (statusCode < 300 || statusCode > 399 || !headers.location) throw new Error(`answered ${statusCode}`);
      url = parseUrl(headers.location, url);
    }
    throw new Error('too many redirects');
  } catch (error) {
    // Always the same answer, so links can't be used to probe the network
    console.error(`Could not read a recipe link: ${error.message}`);
    throw new Refused(422, 'link_failed');
  }
}

export async function fetchPage(link, allowed = isPublic) {
  const { body, type, url } = await load(link, PAGE, allowed);
  return { html: toText(body, type), url };
}

export const fetchImage = async (link, allowed = isPublic) => (await load(link, IMAGE, allowed)).body;
