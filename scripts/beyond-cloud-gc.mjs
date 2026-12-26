import fs from 'node:fs';import path from 'node:path';import {DatabaseSync} from 'node:sqlite';
import {collectCloudGarbage} from '../server/beyond/cloud-gc.js';
import {createCloudStorage,readCloudConfig} from '../server/beyond/cloud-storage.js';
const [directory,mode]=process.argv.slice(2);
if(!directory||!path.isAbsolute(directory)||!fs.existsSync(path.join(directory,'limoninior.db'))||!['--dry-run','--apply'].includes(mode)){
 console.error('Usage: node scripts/beyond-cloud-gc.mjs /absolute/test-data-dir --dry-run|--apply');process.exitCode=1;
}else{const db=new DatabaseSync(path.join(directory,'limoninior.db'));try{db.exec('PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;');console.log(JSON.stringify(collectCloudGarbage(db,createCloudStorage(directory),{trashDays:readCloudConfig().trashDays,dryRun:mode!=='--apply'})));}catch(error){console.error(error.message);process.exitCode=1;}finally{db.close();}}
