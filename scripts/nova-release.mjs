import { compactBackups, completeBackups, copyInstallation } from './release-backups.mjs';
import fs from 'node:fs';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {DatabaseSync} from 'node:sqlite';
import {applyBeyondMigrations} from '../server/beyond/migrations.js';

function check(ok,code){if(!ok)throw new Error(code);}
export function readEnvironment(app){
 const values={};
 for(const line of fs.readFileSync(path.join(app,'.env'),'utf8').split(/\r?\n/)){
  const m=line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
  if(m&&!Object.hasOwn(values,m[1]))values[m[1]]=m[2].replace(/^(['"])(.*)\1$/,'$2');
 }
 return values;
}
function installation(app){
 check(path.isAbsolute(app)&&app!==path.parse(app).root,'invalid_installation');
 check(fs.realpathSync(app)===app,'symlink_installation_unsupported');
 const env=readEnvironment(app),data=path.resolve(app,env.DATA_DIR||'data');
 // Fail closed for custom storage: never copy, delete or traverse an unknown mount.
 check(data===path.join(app,'data')&&fs.realpathSync(data)===data,'custom_data_dir_requires_manual_deployment');
 check(fs.statSync(path.join(data,'limoninior.db')).isFile(),'missing_database');
 return {env,data,filename:path.join(data,'limoninior.db')};
}
function open(filename,fn){
 const db=new DatabaseSync(filename);
 try{db.exec('PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;');return fn(db);}
 finally{db.close();}
}
function integrity(db){check(db.prepare('PRAGMA integrity_check').all().every(r=>r.integrity_check==='ok'),'database_integrity_failed');}
function snapshot(db){
 return JSON.stringify({
  users:db.prepare('SELECT count(*) n FROM users').get().n,
  messages:db.prepare('SELECT count(*) n FROM messages').get().n,
  coins:db.prepare('SELECT CAST(coalesce(sum(coins),0) AS TEXT) n FROM users').get().n
 });
}
function migrate(db){
 const before=snapshot(db),violations=new Set(db.prepare('PRAGMA foreign_key_check').all().map(r=>JSON.stringify(r)));
 applyBeyondMigrations(db);integrity(db);
 check(snapshot(db)===before,'existing_data_changed');
 check(db.prepare('PRAGMA foreign_key_check').all().every(r=>violations.has(JSON.stringify(r))),'new_foreign_key_violation');
}
function patchEnvironment(app,patch){
 const name=path.join(app,'.env'),stat=fs.statSync(name);
 let text=fs.readFileSync(name,'utf8');
 for(const [key,value]of Object.entries(patch)){
  const pattern=new RegExp('^[ \\t]*'+key+'[ \\t]*=.*$','gm');
  if(pattern.test(text))text=text.replace(pattern,key+'='+value);
  else text+=(text.endsWith('\n')?'':'\n')+key+'='+value+'\n';
 }
 const temporary=name+'.nova-'+randomUUID();
 try{
  fs.writeFileSync(temporary,text,{mode:stat.mode&0o777,flag:'wx'});
  if(process.getuid?.()===0)fs.chownSync(temporary,stat.uid,stat.gid);
  fs.renameSync(temporary,name);
 }finally{fs.rmSync(temporary,{force:true});}
}
export function backupInstallation(app,revision='unknown'){
 const {filename,env}=installation(app);
 const root=path.join(path.dirname(app),'limoninior-backups');
 fs.mkdirSync(root,{recursive:true,mode:0o700});
 check(fs.realpathSync(root)===root,'symlink_backup_root');
 fs.chmodSync(root,0o700);
 try { compactBackups(root,app); }
 catch { console.warn('Could not compact older backups; existing copies were retained.'); }
 const previous=completeBackups(root,app).at(-1);
 const backup=fs.mkdtempSync(path.join(root,'nova-'));
 try{
  fs.chmodSync(backup,0o700);
  open(filename,db=>{db.exec('PRAGMA wal_checkpoint(TRUNCATE)');integrity(db);});
  copyInstallation(app,path.join(backup,'installation'),previous);
  const rehearsal=path.join(backup,'migration-test.db');
  fs.copyFileSync(path.join(backup,'installation/data/limoninior.db'),rehearsal,fs.constants.COPYFILE_FICLONE);
  open(rehearsal,migrate);
  fs.rmSync(rehearsal);
  const envStat=fs.statSync(path.join(app,'.env'));
  fs.writeFileSync(path.join(backup,'manifest.json'),JSON.stringify({app,revision,envUid:envStat.uid,envGid:envStat.gid,envMode:envStat.mode&0o777,complete:true}),{mode:0o600});
  return backup;
 }catch(error){
  fs.rmSync(backup,{recursive:true,force:true});
  throw error;
 }
}
export function activateInstallation(app){
 const {filename,env}=installation(app);
 check(env.BEYOND_DISABLED!=='1'&&process.env.BEYOND_DISABLED!=='1','emergency_stop_enabled');
 open(filename,db=>{
  migrate(db);db.exec('BEGIN IMMEDIATE');
  try{
   const row=db.prepare("SELECT value FROM kv WHERE key='platform'").get();
   const platform=row?JSON.parse(row.value):{};
   check(platform&&typeof platform==='object'&&!Array.isArray(platform),'invalid_platform_settings');
   const features=platform.features||{};
   check(typeof features==='object'&&!Array.isArray(features),'invalid_platform_features');
   for(const key of ['limo_hub_enabled','limo_cloud_enabled','limo_dev_enabled','limo_translate_enabled'])
    if(!Object.hasOwn(features,key))features[key]=true;
   platform.features=features;
   db.prepare("INSERT INTO kv(key,value) VALUES('platform',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(JSON.stringify(platform));
   db.exec('COMMIT');
  }catch(e){db.exec('ROLLBACK');throw e;}
 });
 patchEnvironment(app,{BEYOND_SCHEMA_ENABLED:'1',BEYOND_BETA_ONLY:'0',BEYOND_ROLLOUT_PERCENT:'100'});
 return {activated:true};
}
// The previous production installer set this exact withdrawn state. Only the
// upgrade from that installer may clear it. Later updates honor emergency stops.
export function activateReleasedNova(app, previousInstallerWithdrew = false) {
 const {env}=installation(app);
 if(env.BEYOND_DISABLED!=='1')return activateInstallation(app);
 if(!previousInstallerWithdrew||env.BEYOND_SCHEMA_ENABLED!=='0'||env.BEYOND_ROLLOUT_PERCENT!=='0'||process.env.BEYOND_DISABLED==='1')return {activated:false};
 const keys=['limo_hub_enabled','limo_cloud_enabled','limo_dev_enabled','limo_translate_enabled'];
 const {filename}=installation(app);
 const withdrawn=open(filename,db=>{
  const row=db.prepare("SELECT value FROM kv WHERE key='platform'").get();
  const features=row?JSON.parse(row.value).features:null;
  if(!features||!keys.every(key=>features[key]===false))return false;
  migrate(db);
  for(const key of keys)features[key]=true;
  const settings=JSON.parse(row.value);
  db.prepare("UPDATE kv SET value=? WHERE key='platform'").run(JSON.stringify({...settings,features}));
  return true;
 });
 if(!withdrawn)return {activated:false};
 patchEnvironment(app,{BEYOND_DISABLED:'0',BEYOND_SCHEMA_ENABLED:'1',BEYOND_BETA_ONLY:'0',BEYOND_ROLLOUT_PERCENT:'100'});
 return {activated:true};
}

export function withdrawInstallation(app){
 const {filename}=installation(app);
 open(filename,db=>{
  db.exec('BEGIN IMMEDIATE');
  try{
   const row=db.prepare("SELECT value FROM kv WHERE key='platform'").get();
   const platform=row?JSON.parse(row.value):{};
   const features=platform.features||{};
   for(const key of ['limo_hub_enabled','limo_cloud_enabled','limo_dev_enabled','limo_translate_enabled'])features[key]=false;
   platform.features=features;
   db.prepare("INSERT INTO kv(key,value) VALUES('platform',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(JSON.stringify(platform));
   db.exec('COMMIT');
  }catch(error){db.exec('ROLLBACK');throw error;}
 });
 patchEnvironment(app,{BEYOND_DISABLED:'1',BEYOND_SCHEMA_ENABLED:'0',BEYOND_ROLLOUT_PERCENT:'0'});
 return {withdrawn:true,dataDeleted:false};
}
export function rollbackInstallation(app,backup){
 installation(app);
 const manifest=JSON.parse(fs.readFileSync(path.join(backup,'manifest.json'),'utf8'));
 check(manifest.complete&&manifest.app===app,'invalid_backup');
 const old=path.join(backup,'installation');
 check(fs.statSync(path.join(old,'server/index.js')).isFile(),'incomplete_backup');
 // Preserve live data, including messages/files accepted after the restart.
 const media=path.join(app,'server/media.js');
 const updater=path.join(app,'deploy/update.sh');
 const retainedUpdater=fs.existsSync(updater)&&fs.readFileSync(updater,'utf8').includes('nova-failed-release.json')?fs.readFileSync(updater):null;
 const retained=fs.existsSync(media)&&fs.readFileSync(media,'utf8').includes('beyond_cloud_objects')?fs.readFileSync(media):null;
 for(const name of fs.readdirSync(app)){
  if(['data','.git','.env'].includes(name))continue;
  fs.rmSync(path.join(app,name),{recursive:true,force:true});
 }
 for(const name of fs.readdirSync(old)){
  if(['data','.git'].includes(name))continue;
  fs.cpSync(path.join(old,name),path.join(app,name),{recursive:true,preserveTimestamps:true,verbatimSymlinks:true});
 }
 if(retained)fs.writeFileSync(media,retained);
 if(retainedUpdater)fs.writeFileSync(updater,retainedUpdater,{mode:0o755});
 fs.chmodSync(path.join(app,'.env'),manifest.envMode);
 if(process.getuid?.()===0)fs.chownSync(path.join(app,'.env'),manifest.envUid,manifest.envGid);
 patchEnvironment(app,{BEYOND_SCHEMA_ENABLED:'0',BEYOND_DISABLED:'1'});
 fs.writeFileSync(path.join(app,'data/nova-failed-release.json'),JSON.stringify({revision:manifest.revision,at:Date.now()}),{mode:0o600});
 return {rolledBack:true,dataRestored:false};
}
export async function healthInstallation(app){
 const env=readEnvironment(app),expected=fs.readFileSync(path.join(app,'VERSION'),'utf8').trim();
 const port=Number(env.PORT||3000);check(Number.isInteger(port)&&port>0&&port<=65535,'invalid_port');
 for(let attempt=0;attempt<15;attempt++){
  try{
   const response=await fetch('http://127.0.0.1:'+port+'/api/config',{signal:AbortSignal.timeout(1200)});
   if(response.ok&&(await response.json()).version===expected)return {healthy:true};
  }catch{/* Fixed timeout; no response bodies or credentials logged. */}
  await new Promise(resolve=>setTimeout(resolve,800));
 }
 throw new Error('release_health_failed');
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 try{
  const [action,app,extra]=process.argv.slice(2);
  check(['backup','activate','release','withdraw','rollback','health'].includes(action)&&app,'invalid_arguments');
  const result=action==='backup'?backupInstallation(app,extra):action==='activate'?activateInstallation(app):action==='release'?activateReleasedNova(app,extra==='withdrawn'):action==='withdraw'?withdrawInstallation(app):action==='rollback'?rollbackInstallation(app,extra):await healthInstallation(app);
  console.log(typeof result==='string'?result:JSON.stringify(result));
 }catch(error){console.error(error.code||error.message);process.exitCode=1;}
}
