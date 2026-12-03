import crypto from 'node:crypto';import express from 'express';import rateLimit from 'express-rate-limit';
import {devError,digest,publicAppUrl} from './dev-store.js';
const SDK_SCOPES=['user:read','theme:read','settings:write','notifications'];
export function readMiniAppConfig(env=process.env){const origins=(env.BEYOND_MINIAPP_ORIGINS||'').split(',').map(x=>x.trim()).filter(Boolean).filter(x=>{try{return new URL(publicAppUrl(x)).origin===x;}catch{return false;}});return Object.freeze({origins:Object.freeze([...new Set(origins)])});}
export function createMiniAppService(db,{config,enabledFor,allowedUser=()=>true,parentOrigin='',themeFor=()=>({theme:'dark'}),clock=Date.now}={}){
 const q=sql=>db.prepare(sql);
 function app(uid,pid){const p=q('SELECT * FROM beyond_dev_projects WHERE id=? AND kind=\'miniapp\'').get(pid);if(!p||!enabledFor(uid)||!enabledFor(p.owner_id)||!allowedUser(uid,p.owner_id)||!(p.status==='published'||p.owner_id===uid&&p.status==='testing'))throw devError('dev_not_found',404);if(!p.url)throw devError('dev_bad_url');const origin=new URL(publicAppUrl(p.url)).origin;if(origin===parentOrigin)throw devError('dev_bad_url');if(!config.origins.includes(origin))throw devError('dev_origin_unconfigured',503);return p;}
 function authorized(token,scope){if(!/^lapp_[A-Za-z0-9_-]{43}$/.test(token||''))throw devError('dev_unauthorized',401);const s=q('SELECT s.* FROM beyond_dev_sessions s JOIN sessions parent ON parent.id=s.parent_session_id AND parent.user_id=s.user_id WHERE s.hash=? AND s.expires_at>? AND parent.expires_at>?').get(digest(token),clock(),clock());if(!s)throw devError('dev_unauthorized',401);const p=app(s.user_id,s.project_id),consent=q('SELECT * FROM beyond_dev_consents WHERE user_id=? AND project_id=?').get(s.user_id,s.project_id);
  if(s.revision!==p.revision||consent?.revision!==p.revision||!JSON.parse(s.scopes).includes(scope)||!JSON.parse(consent.scopes).includes(scope)||!JSON.parse(p.scopes).includes(scope))throw devError('dev_scope_denied',403);return s;
 }
 return {
  available:config.origins.length>0,
  catalog(uid){return q("SELECT id,owner_id ownerId,name,description,url,scopes,revision FROM beyond_dev_projects WHERE kind='miniapp' AND (status='published' OR owner_id=? AND status='testing') ORDER BY updated_at DESC LIMIT 100").all(uid).filter(p=>{try{app(uid,p.id);return true;}catch{return false;}}).map(p=>({...p,scopes:JSON.parse(p.scopes).filter(s=>SDK_SCOPES.includes(s))}));},
  launch(uid,pid,input,sessionId){const p=app(uid,pid);if(!Number.isSafeInteger(sessionId)||!q('SELECT 1 FROM sessions WHERE id=? AND user_id=? AND expires_at>?').get(sessionId,uid,clock()))throw devError('dev_unauthorized',401);if(input.confirm!==true||!Array.isArray(input.scopes)||input.scopes.some(s=>!SDK_SCOPES.includes(s)||!JSON.parse(p.scopes).includes(s)))throw devError('dev_consent_required',403);const scopes=[...new Set(input.scopes)];const token='lapp_'+crypto.randomBytes(32).toString('base64url'),expiry=clock()+15*60000;
   db.exec('BEGIN IMMEDIATE');try{q('INSERT INTO beyond_dev_consents VALUES(?,?,?,?,?) ON CONFLICT(user_id,project_id) DO UPDATE SET scopes=excluded.scopes,revision=excluded.revision,created_at=excluded.created_at').run(uid,pid,JSON.stringify(scopes),p.revision,clock());q('DELETE FROM beyond_dev_sessions WHERE hash IN(SELECT hash FROM beyond_dev_sessions WHERE user_id=? AND project_id=? ORDER BY expires_at DESC LIMIT -1 OFFSET 19)').run(uid,pid);q('DELETE FROM beyond_dev_sessions WHERE expires_at<=?').run(clock());q('INSERT INTO beyond_dev_sessions VALUES(?,?,?,?,?,?,?)').run(digest(token),uid,pid,JSON.stringify(scopes),p.revision,expiry,sessionId);db.exec('COMMIT');}catch(e){db.exec('ROLLBACK');throw e;}
   return {token,expiresAt:expiry,url:p.url,origin:new URL(p.url).origin,scopes,version:'1'};
  },
  revoke(uid,pid){db.exec('BEGIN IMMEDIATE');try{q('DELETE FROM beyond_dev_sessions WHERE user_id=? AND project_id=?').run(uid,pid);q('DELETE FROM beyond_dev_consents WHERE user_id=? AND project_id=?').run(uid,pid);db.exec('COMMIT');}catch(e){db.exec('ROLLBACK');throw e;}},
  execute(token,method,input={}){
   if(method==='user'){const s=authorized(token,'user:read'),u=q('SELECT id,name,username FROM users WHERE id=?').get(s.user_id);return {user:u};}
   if(method==='theme'){const s=authorized(token,'theme:read');return themeFor(s.user_id);}
   if(method==='notify'){authorized(token,'notifications');if(typeof input.text!=='string'||input.text.length>160)throw devError('dev_bad_notification');return {allowed:true,text:input.text};}
   if(['settings.get','settings.set'].includes(method)){
    const s=authorized(token,'settings:write');if(typeof input.key!=='string'||!/^[A-Za-z0-9._-]{1,64}$/.test(input.key))throw devError('dev_bad_setting');const current=q('SELECT value,version FROM beyond_dev_settings WHERE user_id=? AND project_id=? AND key=?').get(s.user_id,s.project_id,input.key);
    if(method==='settings.get')return {value:current?JSON.parse(current.value):null,version:current?.version||0};
    const value=JSON.stringify(input.value);if(typeof value!=='string'||Buffer.byteLength(value)>4096||!Number.isInteger(input.version)||input.version!==(current?.version||0))throw devError('dev_setting_conflict',409);
    if(!current&&q('SELECT count(*) n FROM beyond_dev_settings WHERE user_id=? AND project_id=?').get(s.user_id,s.project_id).n>=64)throw devError('dev_settings_limit',409);
    const saved=q('INSERT INTO beyond_dev_settings VALUES(?,?,?,?,1) ON CONFLICT(user_id,project_id,key) DO UPDATE SET value=excluded.value,version=version+1 WHERE version=? RETURNING version').get(s.user_id,s.project_id,input.key,value,input.version);if(!saved)throw devError('dev_setting_conflict',409);return {version:saved.version};
   }
   throw devError('dev_unknown_method',404);
  },
 };
}
let service=null;export function setMiniAppService(value){service=value;}
export const miniAppApi=express.Router();
miniAppApi.use(express.json({limit:'8kb'}),rateLimit({windowMs:60000,limit:120,standardHeaders:'draft-7',legacyHeaders:false}));
miniAppApi.post('/sdk/:method',(req,res,next)=>{res.set('Cache-Control','no-store');try{if(!service)throw devError('dev_unavailable',503);res.json(service.execute(String(req.headers.authorization||'').replace(/^Bearer /,''),req.params.method,req.body));}catch(e){if(!e.code?.startsWith('dev_'))return next(e);res.status(e.status||400).json({error:e.code});}});
