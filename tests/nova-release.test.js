import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {DatabaseSync} from 'node:sqlite';
import {backupInstallation,activateInstallation,rollbackInstallation,readEnvironment,healthInstallation,withdrawInstallation,activateReleasedNova} from '../scripts/nova-release.mjs';
import { compactBackups } from '../scripts/release-backups.mjs';
import http from 'node:http';

function fixture(){
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'nova-release-')),app=path.join(root,'app');
 fs.mkdirSync(path.join(app,'data/media'),{recursive:true});
 fs.mkdirSync(path.join(app,'server'));
 fs.mkdirSync(path.join(app,'deploy'));
 fs.writeFileSync(path.join(app,'deploy/update.sh'),'old updater');
 fs.writeFileSync(path.join(app,'server/index.js'),'old code');
 fs.writeFileSync(path.join(app,'server/media.js'),'old media code');
 fs.writeFileSync(path.join(app,'.env'),'DATA_DIR=data\nADMIN_TOTP_SECRET=unchanged\n',{mode:0o640});
 fs.writeFileSync(path.join(app,'data/media/original'),'original media');
 const db=new DatabaseSync(path.join(app,'data/limoninior.db'));
 db.exec(`PRAGMA journal_mode=WAL;
 CREATE TABLE users(id INTEGER PRIMARY KEY,coins INTEGER NOT NULL);
 CREATE TABLE chats(id INTEGER PRIMARY KEY);
 CREATE TABLE messages(id INTEGER PRIMARY KEY,text TEXT);
 CREATE TABLE media(name TEXT PRIMARY KEY);
 CREATE TABLE bots(user_id INTEGER PRIMARY KEY);
 CREATE TABLE sessions(id INTEGER PRIMARY KEY);
 CREATE TABLE kv(key TEXT PRIMARY KEY,value TEXT NOT NULL);
 INSERT INTO users VALUES(1,980950);INSERT INTO messages VALUES(1,'original');
 INSERT INTO kv VALUES('platform','{"registration":false,"features":{"limo_cloud_enabled":false,"calls":true}}');`);
 db.close();
 return {app,root,clean:()=>fs.rmSync(root,{recursive:true,force:true})};
}
test('Nova backup rehearses migrations and activation preserves existing settings and balances',()=>{
 const f=fixture();
 try{
  const backup=backupInstallation(f.app,'candidate');
  assert.equal(fs.statSync(backup).mode&0o777,0o700);
  assert.equal(fs.readFileSync(path.join(backup,'installation/data/media/original'),'utf8'),'original media');
  let db=new DatabaseSync(path.join(backup,'installation/data/limoninior.db'));
  assert.equal(db.prepare("SELECT count(*) n FROM sqlite_master WHERE name='beyond_migrations'").get().n,0);db.close();
  assert.equal(fs.existsSync(path.join(backup,'migration-test.db')),false);
  activateInstallation(f.app);
  db=new DatabaseSync(path.join(f.app,'data/limoninior.db'));
  const platform=JSON.parse(db.prepare("SELECT value FROM kv WHERE key='platform'").get().value);
  assert.equal(platform.registration,false);assert.equal(platform.features.calls,true);
  assert.equal(platform.features.limo_cloud_enabled,false);assert.equal(platform.features.limo_hub_enabled,true);
  assert.equal(db.prepare('SELECT coins FROM users').get().coins,980950);
  assert.equal(db.prepare('SELECT text FROM messages').get().text,'original');
  db.close();
  const env=readEnvironment(f.app);
  assert.equal(env.ADMIN_TOTP_SECRET,'unchanged');assert.equal(env.BEYOND_SCHEMA_ENABLED,'1');
  assert.equal(env.BEYOND_BETA_ONLY,'0');assert.equal(env.BEYOND_ROLLOUT_PERCENT,'100');
 }finally{f.clean();}
});
test('Nova rollback retains new live messages, media and Cloud retention guard',()=>{
 const f=fixture();
 try{
  const backup=backupInstallation(f.app,'failed-candidate');activateInstallation(f.app);
  const db=new DatabaseSync(path.join(f.app,'data/limoninior.db'));
  db.exec("INSERT INTO messages VALUES(2,'accepted after restart')");db.close();
  fs.writeFileSync(path.join(f.app,'data/media/new'),'new file');
  fs.writeFileSync(path.join(f.app,'server/index.js'),'new code');
  fs.writeFileSync(path.join(f.app,'deploy/update.sh'),'nova-failed-release.json guard');
  fs.writeFileSync(path.join(f.app,'server/media.js'),'beyond_cloud_objects retention guard');
  const result=rollbackInstallation(f.app,backup);
  assert.equal(result.dataRestored,false);
  assert.match(fs.readFileSync(path.join(f.app,'deploy/update.sh'),'utf8'),/nova-failed-release.json/);
  assert.equal(fs.readFileSync(path.join(f.app,'server/index.js'),'utf8'),'old code');
  assert.match(fs.readFileSync(path.join(f.app,'server/media.js'),'utf8'),/beyond_cloud_objects/);
  assert.equal(fs.readFileSync(path.join(f.app,'data/media/new'),'utf8'),'new file');
  const after=new DatabaseSync(path.join(f.app,'data/limoninior.db'));
  assert.equal(after.prepare('SELECT count(*) n FROM messages').get().n,2);after.close();
  assert.equal(readEnvironment(f.app).BEYOND_DISABLED,'1');
  assert.equal(JSON.parse(fs.readFileSync(path.join(f.app,'data/nova-failed-release.json'))).revision,'failed-candidate');
  assert.equal(fs.statSync(path.join(f.app,'.env')).mode&0o777,0o640);
 }finally{f.clean();}
});
test('Nova refuses emergency stop and custom storage before changing data',()=>{
 const f=fixture();
 try{
  fs.appendFileSync(path.join(f.app,'.env'),'BEYOND_DISABLED=1\nBEYOND_DISABLED=0\n');
  assert.ok(backupInstallation(f.app),'Backup must remain available during emergency stop');
  assert.throws(()=>activateInstallation(f.app),/emergency_stop/);
  fs.writeFileSync(path.join(f.app,'.env'),'DATA_DIR=elsewhere\n');
  assert.throws(()=>backupInstallation(f.app),/custom_data_dir/);
 }finally{f.clean();}
});
test('Nova health checks the actual release version over loopback',async()=>{
 const f=fixture(),server=http.createServer((req,res)=>{res.setHeader('Content-Type','application/json');res.end(JSON.stringify({version:'nova-test'}));});
 try{
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  fs.writeFileSync(path.join(f.app,'VERSION'),'nova-test\n');
  fs.appendFileSync(path.join(f.app,'.env'),'PORT='+server.address().port+'\n');
  assert.deepEqual(await healthInstallation(f.app),{healthy:true});
 }finally{await new Promise(resolve=>server.close(resolve));f.clean();}
});

test('Nova withdrawal closes flags and rollout without deleting layouts, messages or coins',()=>{
 const f=fixture();
 try{
  activateInstallation(f.app);
  const before=new DatabaseSync(path.join(f.app,'data/limoninior.db'));
  before.exec("INSERT INTO beyond_hub_layouts VALUES(1,'keep','Saved','{}',1,1)");before.close();
  assert.deepEqual(withdrawInstallation(f.app),{withdrawn:true,dataDeleted:false});
  const db=new DatabaseSync(path.join(f.app,'data/limoninior.db'));
  assert.equal(db.prepare('SELECT count(*) n FROM beyond_hub_layouts').get().n,1);
  assert.equal(db.prepare('SELECT count(*) n FROM messages').get().n,1);
  assert.equal(db.prepare('SELECT coins FROM users').get().coins,980950);
  const platform=JSON.parse(db.prepare("SELECT value FROM kv WHERE key='platform'").get().value);
  for(const key of ['limo_hub_enabled','limo_cloud_enabled','limo_dev_enabled','limo_translate_enabled'])assert.equal(platform.features[key],false);
  assert.equal(platform.registration,false);db.close();
  assert.equal(readEnvironment(f.app).BEYOND_DISABLED,'1');
  assert.equal(readEnvironment(f.app).BEYOND_SCHEMA_ENABLED,'0');
 }finally{f.clean();}
});


test('main NOVA resumes the withdrawn release once and honors later emergency stops', () => {
 const f=fixture();
 try{
  withdrawInstallation(f.app);
  assert.deepEqual(activateReleasedNova(f.app),{activated:false});
  assert.deepEqual(activateReleasedNova(f.app,true),{activated:true});
  assert.equal(readEnvironment(f.app).BEYOND_DISABLED,'0');
  assert.equal(readEnvironment(f.app).BEYOND_BETA_ONLY,'0');
  assert.deepEqual(activateReleasedNova(f.app),{activated:true});
 }finally{f.clean();}
});

test('backup deduplication reuses identical bytes without linking live files or databases', () => {
 const f=fixture();
 try{
  const source=path.join(f.app,'data/media/original');
  fs.utimesSync(source, 100, 100);
  const first=backupInstallation(f.app,'first');
  const second=backupInstallation(f.app,'second');
  const archived=directory=>path.join(directory,'installation/data/media/original');
  const inode=file=>fs.statSync(file).ino;
  assert.equal(inode(archived(first)),inode(archived(second)));
  assert.notEqual(inode(source),inode(archived(first)));
  const archivedDb=directory=>path.join(directory,'installation/data/limoninior.db');
  assert.notEqual(inode(archivedDb(first)),inode(archivedDb(second)));

  const independent=archived(second)+'.copy';
  fs.copyFileSync(archived(second),independent);
  fs.utimesSync(independent,fs.statSync(archived(first)).atime,fs.statSync(archived(first)).mtime);
  fs.renameSync(independent,archived(second));
  assert.notEqual(inode(archived(first)),inode(archived(second)));
  const rehearsal=path.join(first,'migration-test.db');
  fs.copyFileSync(archivedDb(first),rehearsal);
  const compacted=compactBackups(path.join(f.root,'limoninior-backups'),f.app);
  assert.ok(compacted.linked>=1);
  assert.equal(compacted.temporaryCopies,1);
  assert.ok(!fs.existsSync(rehearsal) && fs.existsSync(archivedDb(first)));
  assert.equal(inode(archived(first)),inode(archived(second)));

  const originalTime=fs.statSync(source).mtime;
  fs.writeFileSync(source,'edited media!!');
  fs.utimesSync(source,originalTime,originalTime);
  const third=backupInstallation(f.app,'third');
  assert.notEqual(inode(archived(second)),inode(archived(third)));
  assert.equal(fs.readFileSync(archived(first),'utf8'),'original media');
  assert.equal(fs.readFileSync(archived(third),'utf8'),'edited media!!');
 }finally{f.clean();}
});
