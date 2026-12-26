import { randomBytes } from 'node:crypto';
import { readFileSync, writeFileSync, renameSync, rmSync } from 'node:fs';
import path from 'node:path';
import { config } from './config.js';

const keyFile = path.join(config.dataDir, '.steam-web-api-key');
const validKey = /^[a-f0-9]{32}$/i;
let savedKey;
try {
  const value = readFileSync(keyFile, 'utf8').trim();
  if (validKey.test(value)) savedKey = value;
} catch (error) {
  if (error.code !== 'ENOENT') console.warn('Could not read the saved Steam configuration.');
}

export const steamKey = () => savedKey || config.steamApiKey;
export const steamKeyStatus = () => ({ configured: !!steamKey() });

export function saveSteamKey(value) {
  const key = typeof value === 'string' ? value.trim() : '';
  if (!validKey.test(key)) return false;
  const temporary = keyFile + '.' + randomBytes(12).toString('hex');
  try {
    writeFileSync(temporary, key + '\n', { mode: 0o600, flag: 'wx' });
    renameSync(temporary, keyFile);
    savedKey = key;
    return true;
  } finally {
    rmSync(temporary, { force: true });
  }
}
