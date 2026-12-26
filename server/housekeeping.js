import fs from 'node:fs';import path from 'node:path';import {config} from './config.js';import {db,q,now,kvGet,kvSet} from './db.js';
const INTERVAL=3*86400000;
export function sweepTemporary(dir, cutoff, { namePattern, dryRun = false } = {}) {
 const result = { removed: 0, bytes: 0 };
 if (!fs.existsSync(dir) || fs.realpathSync(dir) !== dir) return result;
 for (const name of fs.readdirSync(dir)) {
  if (namePattern && !namePattern.test(name)) continue;
  const file = path.join(dir,name);
  try {
   const info = fs.lstatSync(file);
   if (!info.isFile() || info.nlink !== 1 || info.mtimeMs >= cutoff) continue;
   if (!dryRun) fs.unlinkSync(file);
   result.removed++;
   result.bytes += info.size;
  } catch { /* Concurrent upload completion may move the file. */ }
 }
 return result;
}
export function cleanTemporaryUploads({dryRun=false}={}) {
 return sweepTemporary(path.join(config.dataDir,'tmp'), now()-86400000, {
  namePattern: /^[a-f0-9]{32}$/, dryRun,
 });
}
export function housekeeping(){const t=now();if(t-Number(kvGet('housekeeping:last')||0)<INTERVAL)return null;const result=cleanTemporaryUploads();q('DELETE FROM sessions WHERE expires_at<?').run(t);q('DELETE FROM bot_updates WHERE created_at<?').run(t-3*86400000);db.exec('PRAGMA wal_checkpoint(PASSIVE)');db.exec('PRAGMA optimize');kvSet('housekeeping:last',String(t));kvSet('housekeeping:result',JSON.stringify({...result,at:t}));return result;}
export function startHousekeeping(){const run=()=>{try{housekeeping();}catch(e){console.error('housekeeping failed',e.message);}};setTimeout(run,30000).unref();setInterval(run,INTERVAL).unref();}
