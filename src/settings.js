import { existsSync } from 'node:fs';
import { join } from 'node:path';

const root = join(import.meta.dirname, '..');
const file = join(root, '.env');
if (existsSync(file)) process.loadEnvFile(file);

const { PORT, HOST, DATA_DIR, IP_HEADER, PASSWORD_MIN } = process.env;

export const port = Number(PORT || 3210);
export const host = HOST || '127.0.0.1';
export const dataDir = DATA_DIR || join(root, 'data');
export const ipHeader = IP_HEADER?.toLowerCase();
export const passwordMin = Number(PASSWORD_MIN || 12);

if (!Number.isInteger(passwordMin) || passwordMin < 8 || passwordMin > 64) {
  throw new Error('PASSWORD_MIN must be a whole number from 8 to 64');
}
