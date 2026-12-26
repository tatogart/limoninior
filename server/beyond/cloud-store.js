import crypto from 'node:crypto';
export const cloudError=(code,status=400)=>Object.assign(new Error(code),{code,status});
const id=()=>crypto.randomUUID();
function validName(value){if(typeof value!=='string')throw cloudError('cloud_bad_name');const name=value.normalize('NFC').trim();if(!name.isWellFormed()||!name||name.length>180||/[\x00-\x1f\x7f/\\]/.test(name)||/^\.+$/.test(name))throw cloudError('cloud_bad_name');return name;}
function atomic(db,fn){db.exec('BEGIN IMMEDIATE');try{const r=fn();db.exec('COMMIT');return r;}catch(e){db.exec('ROLLBACK');throw e;}}
export function createCloudStore(db,{quotaFor=()=>null,clock=Date.now,allowUser=()=>true,maxVersions=20}={}){
 const q=sql=>db.prepare(sql);
 const row=fid=>q('SELECT * FROM beyond_cloud_files WHERE id=?').get(fid);
 function ancestors(file){const list=[];let current=file;const seen=new Set();while(current){if(seen.has(current.id)||list.length>=32)throw cloudError('cloud_bad_tree');seen.add(current.id);list.push(current);current=current.parent_id?row(current.parent_id):null;}return list;}
 function access(uid,fid,write=false,{trash=false}={}){
  const file=row(fid);if(!file)throw cloudError('cloud_not_found',404);
  const chain=ancestors(file);
  if(!trash&&chain.some(f=>f.deleted_at!==null))throw cloudError('cloud_not_found',404);
  if(file.owner_id===uid)return file;
  if(trash||!allowUser(uid,file.owner_id))throw cloudError('cloud_not_found',404);
  const grants=q(`SELECT g.* FROM beyond_cloud_grants g WHERE g.file_id IN (${chain.map(()=>'?').join(',')})
    AND (g.expires_at IS NULL OR g.expires_at>?) AND (g.user_id=? OR EXISTS(SELECT 1 FROM chat_members cm WHERE cm.chat_id=g.chat_id AND cm.user_id=?))`).all(...chain.map(f=>f.id),clock(),uid,uid);
  if(!grants.some(g=>(!write||g.role==='write')&&allowUser(uid,file.owner_id,g.chat_id)&&(!g.chat_id||q('SELECT 1 FROM chat_members WHERE chat_id=? AND user_id=?').get(g.chat_id,file.owner_id))))throw cloudError('cloud_not_found',404);
  return file;
 }
 const own=(uid,fid,trash=false)=>{const f=access(uid,fid,false,{trash});if(f.owner_id!==uid)throw cloudError('cloud_forbidden',403);return f;};
 function audit(owner,actor,fid,action){q('INSERT INTO beyond_cloud_audit(owner_id,actor_id,file_id,action,created_at) VALUES(?,?,?,?,?)').run(owner,actor,fid,action,clock());}
 function usage(uid){return q(`SELECT COALESCE(sum(o.size),0) bytes FROM beyond_cloud_versions v JOIN beyond_cloud_files f ON f.id=v.file_id JOIN beyond_cloud_objects o ON o.id=v.object_id WHERE f.owner_id=?`).get(uid).bytes;}
 function checkQuota(uid,bytes){const quota=quotaFor(uid);if(!Number.isSafeInteger(quota)||quota<1)throw cloudError('cloud_quota_unconfigured',503);if(bytes>quota-usage(uid))throw cloudError('cloud_quota_exceeded',413);}
 function parent(uid,pid){if(pid===null)return null;if(typeof pid!=='string'||pid.length>64)throw cloudError('cloud_bad_folder');const f=access(uid,pid,true);if(f.kind!=='folder')throw cloudError('cloud_bad_folder');return f;}
 function clean(file){const object=file.object_id?q('SELECT mime,size FROM beyond_cloud_objects WHERE id=?').get(file.object_id):null;return {id:file.id,ownerId:file.owner_id,parentId:file.parent_id,name:file.name,kind:file.kind,favorite:!!file.favorite,deletedAt:file.deleted_at,createdAt:file.created_at,updatedAt:file.updated_at,revision:file.revision,sourceMessageId:file.source_message_id,...object};}
 function create(uid,{name,parentId=null,kind='file',objectId=null,sourceMessageId=null}){
  const folder=parent(uid,parentId),owner=folder?.owner_id||uid;
  if(kind==='file'){const object=q('SELECT size FROM beyond_cloud_objects WHERE id=?').get(objectId);if(!object)throw cloudError('cloud_not_found',404);checkQuota(owner,object.size);}
  const fileId=id(),time=clock();
  q('INSERT INTO beyond_cloud_files(id,owner_id,parent_id,name,kind,object_id,source_message_id,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?)').run(fileId,owner,parentId,validName(name),kind,objectId,sourceMessageId,time,time);
  if(kind==='file')q('INSERT INTO beyond_cloud_versions VALUES(?,1,?,?)').run(fileId,objectId,time);
  audit(owner,uid,fileId,'create');return clean(row(fileId));
 }
 return {
  access,usage,
  quota(uid){return {used:usage(uid),limit:quotaFor(uid),configured:Number.isSafeInteger(quotaFor(uid))&&quotaFor(uid)>0};},
  list(uid,{folder=null,section='files',search='',type='',sort='updated',cursor=0}={}){
   if(!['files','recent','favorite','shared','received','trash'].includes(section)||!['updated','name','size'].includes(sort)||!Number.isSafeInteger(Number(cursor))||Number(cursor)<0||String(search).length>180||String(type).length>80)throw cloudError('cloud_bad_query');
   if(folder)access(uid,folder);
   const limit=50,offset=Number(cursor),owner=folder?row(folder).owner_id:uid;
   let candidates;
   if(section==='shared'){
    candidates=q(`SELECT DISTINCT f.* FROM beyond_cloud_files f JOIN beyond_cloud_grants g ON g.file_id=f.id
     WHERE f.owner_id<>? AND f.deleted_at IS NULL AND (g.user_id=? OR EXISTS(SELECT 1 FROM chat_members cm WHERE cm.chat_id=g.chat_id AND cm.user_id=?)) ORDER BY f.updated_at DESC LIMIT ? OFFSET ?`).all(uid,uid,uid,limit+1,offset);
   }else{
    candidates=q(`SELECT f.* FROM beyond_cloud_files f LEFT JOIN beyond_cloud_objects o ON o.id=f.object_id WHERE f.owner_id=?
     AND ${section==='trash'?'f.deleted_at IS NOT NULL':'f.deleted_at IS NULL'}
     ${section==='files'?'AND f.parent_id IS ?':''} ${section==='favorite'?'AND f.favorite=1':''} ${section==='received'?'AND f.source_message_id IS NOT NULL':''}
     AND instr(lower(f.name),lower(?))>0 ${type?'AND o.mime LIKE ?':''}
     ORDER BY ${sort==='name'?'f.name COLLATE NOCASE':sort==='size'?'o.size DESC':'f.updated_at DESC'},f.id LIMIT ? OFFSET ?`).all(owner,...(section==='files'?[folder]:[]),String(search),...(type?[String(type)+'%']:[]),limit+1,offset);
   }
   const more=candidates.length>limit;const items=[];
   for(const f of candidates.slice(0,limit)){try{access(uid,f.id,false,{trash:section==='trash'});items.push(clean(f));}catch(e){if(e.code!=='cloud_not_found')throw e;}}
   const breadcrumbs=folder?ancestors(access(uid,folder)).reverse().map(f=>({id:f.id,name:f.name})):[];
   // Shared ancestor labels are hidden unless independently accessible.
   const safe=breadcrumbs.filter(f=>{try{access(uid,f.id);return true;}catch{return false;}});
   return {items,breadcrumbs:safe,next:more?offset+limit:null};
  },
  folder(uid,input){return atomic(db,()=>create(uid,{...input,kind:'folder'}));},
  addObject(uid,input,blob){return atomic(db,()=>{
   if(!['cloud','media'].includes(blob.backend)||!/^[a-f0-9]{32}\.[a-z0-9]{1,8}$/.test(blob.filename)||!Number.isSafeInteger(blob.size)||blob.size<0)throw cloudError('cloud_bad_object');
   let object=q('SELECT id FROM beyond_cloud_objects WHERE backend=? AND filename=?').get(blob.backend,blob.filename);
   if(!object){object={id:id()};q('INSERT INTO beyond_cloud_objects VALUES(?,?,?,?,?,?)').run(object.id,blob.backend,blob.filename,blob.mime,blob.size,clock());}
   return create(uid,{...input,objectId:object.id});
  });},
  update(uid,fid,input){return atomic(db,()=>{
   const f=access(uid,fid,true);
   if(!Number.isSafeInteger(input.revision)||input.revision!==f.revision)throw cloudError('cloud_conflict',409);
   if(Object.keys(input).some(k=>!['revision','name','parentId','favorite'].includes(k)))throw cloudError('cloud_bad_query');
   const title=input.name===undefined?f.name:validName(input.name),pid=input.parentId===undefined?f.parent_id:input.parentId;
   if(input.favorite!==undefined&&f.owner_id!==uid)throw cloudError('cloud_forbidden',403);
   if(input.favorite!==undefined&&typeof input.favorite!=='boolean')throw cloudError('cloud_bad_query');
   if(pid!==f.parent_id){if(f.owner_id!==uid)throw cloudError('cloud_forbidden',403);const folder=parent(uid,pid);if(folder&&folder.owner_id!==f.owner_id||folder&&ancestors(folder).some(a=>a.id===fid))throw cloudError('cloud_bad_tree');}
   q('UPDATE beyond_cloud_files SET name=?,parent_id=?,favorite=?,revision=revision+1,updated_at=? WHERE id=?').run(title,pid,Number(input.favorite??!!f.favorite),clock(),fid);audit(f.owner_id,uid,fid,'update');return clean(row(fid));
  });},
  copy(uid,fid,parentId=null){return atomic(db,()=>{const f=access(uid,fid);if(f.kind!=='file')throw cloudError('cloud_bad_query');return create(uid,{name:f.name,parentId,objectId:f.object_id});});},
  trash(uid,fid,restore=false){return atomic(db,()=>{const f=own(uid,fid,true);if(restore&&f.parent_id&&ancestors(row(f.parent_id)).some(a=>a.deleted_at!==null))throw cloudError('cloud_parent_deleted',409);q('UPDATE beyond_cloud_files SET deleted_at=?,revision=revision+1,updated_at=? WHERE id=?').run(restore?null:clock(),clock(),fid);audit(uid,uid,fid,restore?'restore':'trash');});},
  purge(uid,fid){return atomic(db,()=>{const f=own(uid,fid,true);if(f.deleted_at===null)throw cloudError('cloud_not_trashed',409);if(q('SELECT 1 FROM beyond_cloud_files WHERE parent_id=?').get(fid))throw cloudError('cloud_folder_not_empty',409);q('DELETE FROM beyond_cloud_files WHERE id=?').run(fid);audit(uid,uid,fid,'purge');});},
  grant(uid,fid,input){return atomic(db,()=>{
   own(uid,fid);if(!['read','write'].includes(input.role)||!!input.userId===!!input.chatId||input.expiresAt!==null&&(!Number.isSafeInteger(input.expiresAt)||input.expiresAt<=clock()))throw cloudError('cloud_bad_grant');
   if(input.userId&&(!Number.isSafeInteger(input.userId)||!q('SELECT 1 FROM users WHERE id=?').get(input.userId)||!allowUser(input.userId,uid)))throw cloudError('cloud_forbidden',403);
   if(input.chatId&&(!Number.isSafeInteger(input.chatId)||!q('SELECT 1 FROM chat_members WHERE user_id=? AND chat_id=?').get(uid,input.chatId)))throw cloudError('cloud_forbidden',403);
   if(q('SELECT count(*) n FROM beyond_cloud_grants WHERE file_id=?').get(fid).n>=100)throw cloudError('cloud_grant_limit',409);
   const gid=id();q('INSERT INTO beyond_cloud_grants VALUES(?,?,?,?,?,?)').run(gid,fid,input.userId||null,input.chatId||null,input.role,input.expiresAt);audit(uid,uid,fid,'grant');return {id:gid};
  });},
  grants(uid,fid){own(uid,fid);return q('SELECT id,user_id userId,chat_id chatId,role,expires_at expiresAt FROM beyond_cloud_grants WHERE file_id=? LIMIT 100').all(fid);},
  revoke(uid,fid,gid){own(uid,fid);q('DELETE FROM beyond_cloud_grants WHERE id=? AND file_id=?').run(gid,fid);audit(uid,uid,fid,'revoke');},
  download(uid,fid,version=null){const file=access(uid,fid);if(file.kind!=='file')throw cloudError('cloud_bad_query');const objectId=version===null?file.object_id:q('SELECT object_id FROM beyond_cloud_versions WHERE file_id=? AND version=?').get(fid,version)?.object_id;if(!objectId)throw cloudError('cloud_not_found',404);return {...q('SELECT * FROM beyond_cloud_objects WHERE id=?').get(objectId),name:file.name};},
  versions(uid,fid){access(uid,fid);return q('SELECT v.version,v.created_at createdAt,o.size FROM beyond_cloud_versions v JOIN beyond_cloud_objects o ON o.id=v.object_id WHERE v.file_id=? ORDER BY v.version DESC LIMIT 50').all(fid);},
  addVersion(uid,fid,blob,revision){return atomic(db,()=>{
   const file=access(uid,fid,true);if(file.kind!=='file'||file.revision!==revision)throw cloudError('cloud_conflict',409);
   const total=q('SELECT count(*) n,MAX(version) latest FROM beyond_cloud_versions WHERE file_id=?').get(fid);
   if(total.n>=maxVersions)throw cloudError('cloud_version_limit',409);
   if(blob.backend!=='cloud'||!/^[a-f0-9]{32}\.bin$/.test(blob.filename)||!Number.isSafeInteger(blob.size)||blob.size<0)throw cloudError('cloud_bad_object');
   checkQuota(file.owner_id,blob.size);const oid=id();q('INSERT INTO beyond_cloud_objects VALUES(?,?,?,?,?,?)').run(oid,blob.backend,blob.filename,blob.mime,blob.size,clock());
   q('INSERT INTO beyond_cloud_versions VALUES(?,?,?,?)').run(fid,total.latest+1,oid,clock());
   q('UPDATE beyond_cloud_files SET object_id=?,revision=revision+1,updated_at=? WHERE id=?').run(oid,clock(),fid);audit(file.owner_id,uid,fid,'version');return clean(row(fid));
  });},
  restoreVersion(uid,fid,version){return atomic(db,()=>{const file=own(uid,fid),v=q('SELECT object_id FROM beyond_cloud_versions WHERE file_id=? AND version=?').get(fid,version);if(!v)throw cloudError('cloud_not_found',404);q('UPDATE beyond_cloud_files SET object_id=?,revision=revision+1,updated_at=? WHERE id=?').run(v.object_id,clock(),fid);audit(uid,uid,fid,'restore_version');return clean(row(fid));});},
  audit(uid){return q('SELECT file_id fileId,actor_id actorId,action,created_at createdAt FROM beyond_cloud_audit WHERE owner_id=? ORDER BY id DESC LIMIT 100').all(uid);},
 };
}
