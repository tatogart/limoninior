import test,{after} from 'node:test';import assert from 'node:assert/strict';
import fs from 'node:fs';import os from 'node:os';import path from 'node:path';
const directory=fs.mkdtempSync(path.join(os.tmpdir(),'limo-cloud-'));process.env.DATA_DIR=directory;
const {db,q}=await import('../server/db.js');
const {applyBeyondMigrations,rollbackBeyondMigrations}=await import('../server/beyond/migrations.js');
const {createCloudStore}=await import('../server/beyond/cloud-store.js');
const {createCloudStorage,sniffCloudMime,readCloudConfig}=await import('../server/beyond/cloud-storage.js');
const {deleteMediaFile}=await import('../server/media.js');
after(()=>{db.close();fs.rmSync(directory,{recursive:true,force:true});});
applyBeyondMigrations(db);
for(let uid=1;uid<=3;uid++)q('INSERT INTO users(id,google_sub,email,name,created_at,last_seen) VALUES(?,?,?,?,0,0)').run(uid,'test:'+uid,'','User '+uid);
q("INSERT INTO chats(id,type,created_at) VALUES(1,'group',0)").run();for(const uid of [1,2])q('INSERT INTO chat_members(chat_id,user_id,joined_at) VALUES(1,?,0)').run(uid);
let time=1000;const store=createCloudStore(db,{quotaFor:()=>1000,clock:()=>time,maxVersions:3});
let seq=0;const blob=(size=10,backend='cloud')=>({backend,filename:String(++seq).padStart(32,'a')+'.bin',mime:'text/plain',size});
const add=(uid=1,name='document',parentId=null,size=10)=>store.addObject(uid,{name,parentId},blob(size));
test('quota checks and folder/file changes persist atomically; names and cycles are rejected',()=>{
 const folder=store.folder(1,{name:'Folder'}),file=add(1,'File',folder.id);
 assert.equal(store.list(1,{folder:folder.id}).items[0].id,file.id);
 assert.equal(store.list(2).items.length,0);assert.throws(()=>store.download(2,file.id),/cloud_not_found/);
 assert.throws(()=>store.update(1,folder.id,{parentId:folder.id,revision:1}),/cloud_bad_tree/);
 assert.throws(()=>store.folder(1,{name:'../path'}),/cloud_bad_name/);assert.throws(()=>store.folder(1,{name:'\ud800'}),/cloud_bad_name/);
 assert.throws(()=>store.update(1,file.id,{name:'lost',revision:0}),/cloud_conflict/);
 assert.throws(()=>add(1,'overquota',null,1001),/cloud_quota_exceeded/);
 assert.equal(store.list(1,{search:'overquota'}).items.length,0);
 const unset=createCloudStore(db);assert.throws(()=>unset.addObject(1,{name:'No quota'},blob()),/cloud_quota_unconfigured/);
 assert.throws(()=>rollbackBeyondMigrations(db),/beyond_rollback_has_data/);
});
test('specific grants, inherited folders, expiration and revoked chat membership are enforced on every download',()=>{
 const folder=store.folder(1,{name:'Shared'}),file=add(1,'Private child',folder.id);
 const grant=store.grant(1,folder.id,{userId:2,role:'read',expiresAt:1500});
 assert.equal(store.download(2,file.id).size,10);assert.equal(store.list(2,{folder:folder.id}).items.length,1);
 assert.throws(()=>store.update(2,file.id,{name:'bad',revision:1}),/cloud_not_found/);
 store.revoke(1,folder.id,grant.id);assert.throws(()=>store.download(2,file.id),/cloud_not_found/);
 const expiring=store.grant(1,folder.id,{userId:2,role:'read',expiresAt:1500});time=1500;assert.throws(()=>store.download(2,file.id),/cloud_not_found/);store.revoke(1,folder.id,expiring.id);time=1000;
 store.grant(1,file.id,{chatId:1,role:'read',expiresAt:null});assert.equal(store.download(2,file.id).size,10);
 q('DELETE FROM chat_members WHERE user_id=2').run();assert.throws(()=>store.download(2,file.id),/cloud_not_found/);
 assert.throws(()=>store.grant(2,file.id,{userId:3,role:'write',expiresAt:null}),/cloud_not_found/);
});
test('trash, versions and logical copies preserve content references and retained quota',()=>{
 const file=add(),copy=store.copy(1,file.id);const original=store.download(1,file.id).id;
 assert.equal(store.download(1,copy.id).id,original);
 const used=store.usage(1);store.trash(1,file.id);assert.equal(store.usage(1),used);assert.throws(()=>store.download(1,file.id),/cloud_not_found/);
 store.trash(1,file.id,true);const next=store.addVersion(1,file.id,blob(20),3);
 assert.equal(store.versions(1,file.id).length,2);assert.notEqual(store.download(1,file.id).id,original);
 store.restoreVersion(1,file.id,1);assert.equal(store.download(1,file.id).id,original);
 assert.equal(store.download(1,copy.id).id,original);
 store.trash(1,file.id);store.purge(1,file.id);assert.equal(store.download(1,copy.id).id,original);
 assert.throws(()=>store.purge(1,copy.id),/cloud_not_trashed/);assert.ok(next.revision>1);
});
test('imported media survives deleting its original chat attachment',()=>{
 const name='b'.repeat(32)+'.bin';fs.writeFileSync(path.join(directory,'media',name),'retained');
 q("INSERT INTO media(name,owner_id,kind,chat_id,mime,size,created_at) VALUES(?,1,'message',1,'text/plain',8,0)").run(name);
 const file=store.addObject(1,{name:'imported'},{backend:'media',filename:name,size:8,mime:'text/plain'});
 deleteMediaFile(name);assert.equal(fs.readFileSync(path.join(directory,'media',name),'utf8'),'retained');
 assert.equal(store.download(1,file.id).filename,name);
});
test('local storage ignores MIME claims and prevents path traversal; unconfigured services stay disabled',()=>{
 const storage=createCloudStorage(directory),temp=path.join(directory,'upload.tmp');fs.writeFileSync(temp,'<script>alert(1)</script>');
 const blob=storage.adopt({path:temp,size:25},100);assert.equal(blob.mime,'text/plain');storage.discard(blob);
 assert.throws(()=>storage.resolve('cloud','../../secret'),/cloud_bad_object/);
 assert.equal(sniffCloudMime(Buffer.from('%PDF-1.7')),'application/pdf');
 assert.deepEqual(readCloudConfig({BEYOND_CLOUD_QUOTAS:'null'}).quotas,{});
 assert.equal(readCloudConfig().publicLinks,false);assert.equal(readCloudConfig().antivirus,false);
});

test('garbage collection is bounded, repeatable and retains shared physical objects and legacy media',async()=>{
 const {collectCloudGarbage}=await import('../server/beyond/cloud-gc.js');const storage=createCloudStorage(directory);
 const file=add(3,'gc-test'),object=store.download(3,file.id);fs.mkdirSync(path.join(directory,'cloud'),{recursive:true});fs.writeFileSync(storage.resolve(object.backend,object.filename),'test');
 const copy=store.copy(3,file.id);store.trash(3,file.id);const future=1000+40*86400000;
 assert.equal(collectCloudGarbage(db,storage,{time:future,dryRun:true}).expiredFiles>=1,true);
 collectCloudGarbage(db,storage,{time:future,dryRun:false});assert.ok(fs.existsSync(storage.resolve(object.backend,object.filename)));assert.equal(store.download(3,copy.id).id,object.id);
 store.trash(3,copy.id);collectCloudGarbage(db,storage,{time:future,dryRun:false});assert.equal(fs.existsSync(storage.resolve(object.backend,object.filename)),false);
 assert.equal(collectCloudGarbage(db,storage,{time:future,dryRun:false}).objects,0);
 assert.equal(fs.existsSync(path.join(directory,'media','b'.repeat(32)+'.bin')),true);
});
