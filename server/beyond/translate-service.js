import crypto from 'node:crypto';
import {translationError,translationParts,translatePreserving} from './translate-provider.js';
const hash=value=>crypto.createHash('sha256').update(value).digest('hex');
export function createTranslationService(db,{provider,familyPolicy=()=>null,clock=Date.now}={}){
 const config=provider.config,q=sql=>db.prepare(sql),pending=new Map();
 function settings(uid){const s=q('SELECT * FROM beyond_translate_settings WHERE user_id=?').get(uid);return s?{target:s.target,excluded:JSON.parse(s.excluded),autoDirect:!!s.auto_direct,autoGroups:!!s.auto_groups,autoChannels:!!s.auto_channels,consent:!config.external||s.provider_id===config.id&&!!s.consent_at,revision:s.revision}:{target:'en',excluded:[],autoDirect:false,autoGroups:false,autoChannels:false,consent:!config.external,revision:0};}
 function chat(uid,cid){const c=q('SELECT c.* FROM chats c JOIN chat_members cm ON cm.chat_id=c.id WHERE cm.user_id=? AND cm.chat_id=? AND cm.hidden_at=0').get(uid,cid);if(!c)throw translationError('translation_not_found',404);const p=familyPolicy(uid)||{};if(p.paused||p.channels&&c.type==='channel'||p.bots&&q("SELECT 1 FROM chat_members cm JOIN users u ON u.id=cm.user_id WHERE cm.chat_id=? AND u.google_sub LIKE 'bot:%'").get(cid))throw translationError('translation_forbidden',403);return c;}
 function chatPrefs(uid,cid){const c=chat(uid,cid),s=settings(uid),p=q('SELECT * FROM beyond_translate_chats WHERE user_id=? AND chat_id=?').get(uid,cid);return {chatId:cid,auto:p?.auto==null?(c.type==='channel'?s.autoChannels:c.type==='group'?s.autoGroups:s.autoDirect):!!p.auto,target:p?.target||s.target,excluded:s.excluded,consent:s.consent,revision:p?.revision||0};}
 const ensureConsent=uid=>{if(!config.configured)throw translationError('translation_unavailable',503);if(config.external&&!settings(uid).consent)throw translationError('translation_consent_required',403);};
 async function validateTarget(target,signal){if(typeof target!=='string'||!(await provider.languages(signal)).some(l=>l.code===target))throw translationError('translation_bad_language');return target;}
 async function perform(uid,text,target,{excluded=[],auto=false,signal}={}){
  ensureConsent(uid);if(typeof text!=='string'||!text.trim())throw translationError('translation_empty');if(text.length>config.maxText)throw translationError('translation_too_long');await validateTarget(target,signal);
  const probe=translationParts(text).filter(p=>!p.protected&&/\p{L}/u.test(p.text)).map(p=>p.text.trim()).join(' ');
  if(!probe)return {text,skipped:true,reason:'protected_content',target,dir:/^(ar|fa|he)(-|$)/.test(target)?'rtl':'auto'};
  const source=await provider.detect(probe,signal);
  if(source===target||auto&&excluded.includes(source))return {text,source,target,skipped:true,reason:source===target?'same_language':'excluded_language',dir:'auto'};
  const translated=await translatePreserving(text,provider,{target,source,signal});ensureConsent(uid);
  return {text:translated,source,target,automatic:auto,dir:/^(ar|fa|he)(-|$)/.test(target)?'rtl':'auto',provider:config.name};
 }
 return {
  configured:!!config.configured,providerName:config.name,external:config.external,
  async capabilities(signal){try{return {available:!!config.configured,name:config.name,external:config.external,languages:config.configured?await provider.languages(signal):[],maxText:config.maxText||4096};}catch(e){return {available:false,name:config.name,external:config.external,languages:[],error:e.code||'translation_provider_error'};}},
  settings,chatPrefs,
  consent(uid,allow){if(typeof allow!=='boolean')throw translationError('translation_bad_settings');q(`INSERT INTO beyond_translate_settings(user_id,provider_id,consent_at) VALUES(?,?,?) ON CONFLICT(user_id) DO UPDATE SET provider_id=excluded.provider_id,consent_at=excluded.consent_at,revision=revision+1,auto_direct=CASE WHEN excluded.consent_at IS NULL THEN 0 ELSE auto_direct END,auto_groups=CASE WHEN excluded.consent_at IS NULL THEN 0 ELSE auto_groups END,auto_channels=CASE WHEN excluded.consent_at IS NULL THEN 0 ELSE auto_channels END`).run(uid,allow?config.id||'':'',allow?clock():null);if(!allow){q('UPDATE beyond_translate_chats SET auto=0,revision=revision+1 WHERE user_id=?').run(uid);q('DELETE FROM beyond_translate_cache WHERE user_id=?').run(uid);}return settings(uid);},
  async saveSettings(uid,input){if(!Number.isSafeInteger(input.revision)||input.revision!==settings(uid).revision)throw translationError('translation_conflict',409);if(!['autoDirect','autoGroups','autoChannels'].every(k=>typeof input[k]==='boolean')||!Array.isArray(input.excluded)||input.excluded.length>30||input.excluded.some(l=>typeof l!=='string'))throw translationError('translation_bad_settings');if(input.autoDirect||input.autoGroups||input.autoChannels)ensureConsent(uid);await validateTarget(input.target);const languages=await provider.languages();if(input.excluded.some(code=>!languages.some(l=>l.code===code)))throw translationError('translation_bad_language');
   const current=settings(uid);if(current.revision!==input.revision)throw translationError('translation_conflict',409);
   const saved=q(`INSERT INTO beyond_translate_settings(user_id,target,excluded,auto_direct,auto_groups,auto_channels) VALUES(?,?,?,?,?,?) ON CONFLICT(user_id) DO UPDATE SET target=excluded.target,excluded=excluded.excluded,auto_direct=excluded.auto_direct,auto_groups=excluded.auto_groups,auto_channels=excluded.auto_channels,revision=revision+1 WHERE beyond_translate_settings.revision=? RETURNING revision`).get(uid,input.target,JSON.stringify([...new Set(input.excluded)]),Number(input.autoDirect),Number(input.autoGroups),Number(input.autoChannels),input.revision);if(!saved)throw translationError('translation_conflict',409);return settings(uid);
  },
  async saveChatPrefs(uid,cid,input){chat(uid,cid);const current=chatPrefs(uid,cid);if(!Number.isInteger(input.revision)||input.revision!==current.revision)throw translationError('translation_conflict',409);if(input.auto!==null&&typeof input.auto!=='boolean')throw translationError('translation_bad_settings');if(input.auto)ensureConsent(uid);if(input.target!==null)await validateTarget(input.target);if(chatPrefs(uid,cid).revision!==input.revision)throw translationError('translation_conflict',409);
   const saved=q('INSERT INTO beyond_translate_chats(user_id,chat_id,auto,target) VALUES(?,?,?,?) ON CONFLICT(user_id,chat_id) DO UPDATE SET auto=excluded.auto,target=excluded.target,revision=revision+1 WHERE beyond_translate_chats.revision=? RETURNING revision').get(uid,cid,input.auto===null?null:Number(input.auto),input.target,input.revision);if(!saved)throw translationError('translation_conflict',409);return chatPrefs(uid,cid);
  },
  text(uid,text,target,signal){return perform(uid,text,target,{signal});},
  async message(uid,mid,{target,auto=false,signal}={}){
   if(!Number.isSafeInteger(mid)||mid<1||typeof auto!=='boolean')throw translationError('translation_not_found',404);
   const read=()=>{const m=q('SELECT * FROM messages WHERE id=?').get(mid);if(!m)throw translationError('translation_not_found',404);chat(uid,m.chat_id);if(!['text','image','file'].includes(m.kind))throw translationError('translation_unsupported');return m;};
   const original=read(),prefs=chatPrefs(uid,original.chat_id);ensureConsent(uid);if(auto&&(!prefs.auto||original.sender_id===uid))throw translationError('translation_auto_off',403);target=target||prefs.target;await validateTarget(target,signal);
   const version=hash(original.text+'\0'+original.edited_at+'\0'+original.kind),key=[uid,mid,target,version,config.id,auto?'auto':'manual'].join(':');
   const cached=q('SELECT translated,source_lang FROM beyond_translate_cache WHERE user_id=? AND message_id=? AND target=? AND source_hash=? AND provider_id=? AND expires_at>?').get(uid,mid,target,version,config.id,clock());
   if(cached){const current=read();ensureConsent(uid);if(hash(current.text+'\0'+current.edited_at+'\0'+current.kind)!==version)throw translationError('translation_source_changed',409);const latest=chatPrefs(uid,current.chat_id);if(auto&&!latest.auto)throw translationError('translation_auto_off',403);if(auto&&latest.excluded.includes(cached.source_lang))return {text:current.text,skipped:true,reason:'excluded_language',target};return {original:current.text,text:cached.translated,source:cached.source_lang,target,cached:true,automatic:auto,dir:/^(ar|fa|he)(-|$)/.test(target)?'rtl':'auto',provider:config.name};}
   if(pending.has(key))return pending.get(key);
   const request=(async()=>{
    const result=await perform(uid,original.text,target,{excluded:prefs.excluded,auto,signal});const current=read();if(hash(current.text+'\0'+current.edited_at+'\0'+current.kind)!==version)throw translationError('translation_source_changed',409);if(auto&&!chatPrefs(uid,current.chat_id).auto)throw translationError('translation_auto_off',403);
    if(!result.skipped){q('DELETE FROM beyond_translate_cache WHERE user_id=? AND (expires_at<=? OR (message_id=? AND source_hash<>?))').run(uid,clock(),mid,version);q('DELETE FROM beyond_translate_cache WHERE rowid IN(SELECT rowid FROM beyond_translate_cache WHERE user_id=? ORDER BY created_at DESC LIMIT -1 OFFSET 999)').run(uid);
     q('INSERT OR REPLACE INTO beyond_translate_cache VALUES(?,?,?,?,?,?,?,?,?)').run(uid,mid,target,version,config.id,result.text,result.source,clock()+config.cacheSeconds*1000,clock());}
    return {...result,original:current.text};
   })();pending.set(key,request);try{return await request;}finally{pending.delete(key);}
  },
 };
}
