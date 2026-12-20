import path from 'node:path';
import crypto from 'node:crypto';
import fs from 'node:fs';
import { createCloudStore,cloudError } from './cloud-store.js';
import { createCloudStorage } from './cloud-storage.js';
import { beyondSchemaReady } from './migrations.js';
export function registerCloud(api,{db,config,gate,uploadFile,fileLimitMB,activePlan,familyPolicy,blockedBetween,emitToUser,safeFileName,shareSources}){
 const q=sql=>db.prepare(sql),storage=createCloudStorage(config.dataDir);
 const quotaFor=uid=>{const user=q('SELECT * FROM users WHERE id=?').get(uid);return config.cloud.quotas[activePlan(user)?.id||'free']??null;};
 const allowUser=(uid,owner)=>{if(blockedBetween(uid,owner))return false;const policy=familyPolicy(uid)||{};return !policy.newChats&&!policy.channels&&!policy.bots;};
 const store=createCloudStore(db,{quotaFor,allowUser,maxVersions:config.cloud.maxVersions});
 api.use('/beyond/cloud',gate('limo_cloud_enabled'),(req,res,next)=>{res.set('Cache-Control','no-store');if(!beyondSchemaReady(db,2))return res.status(503).json({error:'beyond_schema_required'});next();});
 const wrap=fn=>(req,res,next)=>{try{fn(req,res,next);}catch(e){if(!e.code||(!e.code.startsWith('cloud_')&&!['file_too_large','no_file'].includes(e.code)))return next(e);res.status(e.status).json({error:e.code});}};
 const changed=uid=>emitToUser(uid,'cloud:changed',{});
 api.get('/beyond/cloud/status',wrap((req,res)=>res.json({...store.quota(req.user.id),...config.cloud,maxFileBytes:fileLimitMB(req.user)*1024*1024,quotas:undefined})));
 api.get('/beyond/cloud/files',wrap((req,res)=>res.json(store.list(req.user.id,req.query))));
 api.post('/beyond/cloud/folders',wrap((req,res)=>{const f=store.folder(req.user.id,req.body);changed(f.ownerId);res.json(f);}));
 api.patch('/beyond/cloud/files/:id',wrap((req,res)=>{const f=store.update(req.user.id,req.params.id,req.body);changed(f.ownerId);res.json(f);}));
 api.post('/beyond/cloud/files/:id/copy',wrap((req,res)=>{const f=store.copy(req.user.id,req.params.id,req.body?.parentId||null);changed(f.ownerId);res.json(f);}));
 for(const action of ['trash','restore','purge'])api.post('/beyond/cloud/files/:id/'+action,wrap((req,res)=>{
  if(action==='purge'){if(req.body?.confirm!==true)throw cloudError('cloud_confirmation_required');store.purge(req.user.id,req.params.id);}else store.trash(req.user.id,req.params.id,action==='restore');changed(req.user.id);res.json({ok:true});
 }));
 api.get('/beyond/cloud/files/:id/grants',wrap((req,res)=>res.json({grants:store.grants(req.user.id,req.params.id)})));
 api.post('/beyond/cloud/files/:id/grants',wrap((req,res)=>{const grant=store.grant(req.user.id,req.params.id,{...req.body,expiresAt:req.body?.expiresAt??null});changed(req.user.id);res.json(grant);}));
 api.delete('/beyond/cloud/files/:id/grants/:grant',wrap((req,res)=>{store.revoke(req.user.id,req.params.id,req.params.grant);changed(req.user.id);res.json({ok:true});}));
 api.get('/beyond/cloud/files/:id/versions',wrap((req,res)=>res.json({versions:store.versions(req.user.id,req.params.id)})));
 api.post('/beyond/cloud/files/:id/versions/:version/restore',wrap((req,res)=>{res.json(store.restoreVersion(req.user.id,req.params.id,Number(req.params.version)));changed(req.user.id);}));
 api.get('/beyond/cloud/audit',wrap((req,res)=>res.json({items:store.audit(req.user.id)})));
 api.get('/beyond/cloud/files/:id/content',wrap((req,res)=>{
  const blob=store.download(req.user.id,req.params.id,req.query.version?Number(req.query.version):null);
  const preview=req.query.preview==='1'&&/^(image\/(png|jpeg|gif|webp)|audio\/(ogg|mpeg)|video\/mp4|application\/pdf|text\/plain)$/.test(blob.mime);
  res.set({'Content-Type':preview?blob.mime:'application/octet-stream','X-Content-Type-Options':'nosniff','Content-Security-Policy':"sandbox; default-src 'none'; frame-ancestors 'self'",'Content-Disposition':`${preview?'inline':'attachment'}; filename="download"; filename*=UTF-8''${encodeURIComponent(blob.name).replace(/[!'()*]/g,c=>'%'+c.charCodeAt(0).toString(16).toUpperCase())}`});
  res.sendFile(storage.resolve(blob.backend,blob.filename),{cacheControl:false},error=>{if(error&&!res.headersSent)res.status(404).json({error:'cloud_not_found'});});
 }));
 if(shareSources)api.post('/chats/:id/cloud-files',gate('limo_cloud_enabled'),wrap((req,res)=>{
  if(!beyondSchemaReady(db,2))throw cloudError('beyond_schema_required',503);
  const cid=Number(req.params.id);if(!Number.isSafeInteger(cid)||!q('SELECT 1 FROM chat_members WHERE user_id=? AND chat_id=?').get(req.user.id,cid))throw cloudError('cloud_not_found',404);
  const denied=shareSources.postError(cid,req.user.id);if(denied)return res.status(403).json({error:denied});
  const blob=store.download(req.user.id,req.body?.fileId);if(blob.size>fileLimitMB(req.user)*1024*1024)throw cloudError('file_too_large',413);
  const alias=crypto.randomBytes(16).toString('hex')+'.bin',target=path.join(config.dataDir,'media',alias);let message;
  try{
   fs.linkSync(storage.resolve(blob.backend,blob.filename),target);
   db.exec('BEGIN IMMEDIATE');
   try{
    q("INSERT INTO media(name,owner_id,kind,chat_id,mime,size,created_at,orig_name) VALUES(?,?,'message',?,'application/octet-stream',?,?,?)").run(alias,req.user.id,cid,blob.size,Date.now(),blob.name);
    message=shareSources.insertMessage(cid,req.user.id,{kind:'file',file:alias,extra:{name:blob.name,size:blob.size,ext:shareSources.fileExt(blob.name),danger:shareSources.isDangerousFile(blob.name)}});
    db.exec('COMMIT');
   }catch(e){db.exec('ROLLBACK');throw e;}
  }catch(e){fs.rmSync(target,{force:true});throw e;}
  res.json({message:shareSources.broadcastNewMessage(cid,message)});
 }));
 function sourceAttachment(uid,messageId){
  const message=q('SELECT m.* FROM messages m JOIN chat_members cm ON cm.chat_id=m.chat_id AND cm.user_id=? WHERE m.id=?').get(uid,messageId);
  if(!message?.file)throw cloudError('cloud_not_found',404);
  const policy=familyPolicy(uid)||{},chat=q('SELECT type FROM chats WHERE id=?').get(message.chat_id);
  if(policy.channels&&chat.type==='channel'||policy.bots&&q("SELECT 1 FROM chat_members cm JOIN users u ON u.id=cm.user_id WHERE cm.chat_id=? AND u.google_sub LIKE 'bot:%'").get(message.chat_id))throw cloudError('cloud_forbidden',403);
  return message;
 }
 api.get('/beyond/cloud/files/:id/source',wrap((req,res)=>{
  const file=store.access(req.user.id,req.params.id);
  if(!file.source_message_id)throw cloudError('cloud_not_found',404);
  const message=sourceAttachment(req.user.id,file.source_message_id);
  res.json({chatId:message.chat_id,messageId:message.id});
 }));
 api.post('/beyond/cloud/import',wrap((req,res)=>{
  const message=sourceAttachment(req.user.id,req.body?.messageId);
  const media=q('SELECT * FROM media WHERE name=? AND chat_id=?').get(message.file,message.chat_id);if(!media)throw cloudError('cloud_not_found',404);
  const file=store.addObject(req.user.id,{name:media.orig_name||message.text||'attachment',parentId:req.body?.parentId||null,sourceMessageId:message.id},{backend:'media',filename:media.name,mime:media.mime,size:media.size});changed(file.ownerId);res.json(file);
 }));
 api.post('/beyond/cloud/files/:id/versions',wrap((req,res,next)=>{store.access(req.user.id,req.params.id,true);next();}),uploadFile.single('file'),wrap((req,res)=>{
  let blob;try{blob=storage.adopt(req.file,fileLimitMB(req.user)*1024*1024);const file=store.addVersion(req.user.id,req.params.id,blob,Number(req.query.revision));changed(file.ownerId);res.json(file);}catch(e){if(blob)storage.discard(blob);throw e;}finally{if(req.file?.path)fs.rmSync(req.file.path,{force:true});}
 }));
 api.post('/beyond/cloud/upload',wrap((req,res,next)=>{if(!store.quota(req.user.id).configured)throw cloudError('cloud_quota_unconfigured',503);if(req.query.folder)store.access(req.user.id,req.query.folder,true);next();}),uploadFile.single('file'),wrap((req,res)=>{
  let blob;
  try{blob=storage.adopt(req.file,fileLimitMB(req.user)*1024*1024);const file=store.addObject(req.user.id,{name:safeFileName(req.file.originalname),parentId:req.query.folder||null},blob);changed(file.ownerId);res.json(file);}
  catch(e){if(blob)storage.discard(blob);throw e;}
  finally{if(req.file?.path)fs.rmSync(req.file.path,{force:true});}
 }));
 return store;
}
