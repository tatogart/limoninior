import test,{after} from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import os from 'node:os';import path from 'node:path';import http from 'node:http';
const directory=fs.mkdtempSync(path.join(os.tmpdir(),'limo-translate-'));process.env.DATA_DIR=directory;
const {db,q}=await import('../server/db.js');const {applyBeyondMigrations}=await import('../server/beyond/migrations.js');
const {TranslationProvider,readTranslationConfig,translatePreserving}=await import('../server/beyond/translate-provider.js');const {createTranslationService}=await import('../server/beyond/translate-service.js');
after(()=>{db.close();fs.rmSync(directory,{recursive:true,force:true});});applyBeyondMigrations(db);
for(let id=1;id<=3;id++)q('INSERT INTO users(id,google_sub,email,name,created_at,last_seen) VALUES(?,?,?,?,0,0)').run(id,'test:'+id,'','User'+id);
q("INSERT INTO chats(id,type,created_at) VALUES(1,'private',0)").run();for(const uid of [1,2])q('INSERT INTO chat_members(chat_id,user_id,joined_at) VALUES(1,?,0)').run(uid);
const createMessage=text=>Number(q("INSERT INTO messages(chat_id,sender_id,text,created_at) VALUES(1,2,?,0)").run(text).lastInsertRowid);
const engineConfig={configured:true,external:true,id:'test-fixture-v1',name:'Test fixture',version:'1',timeout:100,maxText:4096,cacheSeconds:300};
let translatedCalls=0;const provider={config:engineConfig,languages:async()=>[{code:'en',name:'English'},{code:'ru',name:'Russian'},{code:'ar',name:'Arabic'}],detect:async()=> 'en',translate:async text=>{translatedCalls++;return '[fixture]'+text;}};
const service=createTranslationService(db,{provider});
test('external consent precedes private text, output preserves original, per-user cache rechecks membership and edits',async()=>{
 const mid=createMessage('Hello @user2 https://example.org\n```const foo = 1``` 👋');
 await assert.rejects(service.message(1,mid,{target:'ru'}),/translation_consent_required/);assert.equal(translatedCalls,0);
 service.consent(1,true);const result=await service.message(1,mid,{target:'ru'});assert.match(result.text,/\[fixture\]Hello/);assert.match(result.text,/@user2 https:\/\/example.org\n```const foo = 1``` 👋/);
 const calls=translatedCalls;assert.equal((await service.message(1,mid,{target:'ru'})).cached,true);assert.equal(translatedCalls,calls);
 assert.equal(q('SELECT text FROM messages WHERE id=?').get(mid).text,'Hello @user2 https://example.org\n```const foo = 1``` 👋');
 q('UPDATE messages SET text=?,edited_at=1 WHERE id=?').run('Edited source',mid);assert.equal((await service.message(1,mid,{target:'ru'})).cached,undefined);assert.ok(translatedCalls>calls);
 q('DELETE FROM chat_members WHERE user_id=1').run();await assert.rejects(service.message(1,mid,{target:'ru'}),/translation_not_found/);
 q('INSERT INTO chat_members(chat_id,user_id,joined_at) VALUES(1,1,0)').run();
 await assert.rejects(service.message(3,mid,{target:'ru'}),/translation_not_found/);
 q('DELETE FROM messages WHERE id=?').run(mid);assert.equal(q('SELECT count(*) n FROM beyond_translate_cache WHERE message_id=?').get(mid).n,0);
});
test('automatic translation is opt-in and excludes selected source languages even when a manual cache exists',async()=>{
 const mid=createMessage('Natural message');await service.message(1,mid,{target:'ru'});
 await assert.rejects(service.message(1,mid,{target:'ru',auto:true}),/translation_auto_off/);
 const settings=service.settings(1);await service.saveSettings(1,{...settings,target:'ru',excluded:['en'],autoDirect:true,autoGroups:false,autoChannels:false});
 const calls=translatedCalls;const skipped=await service.message(1,mid,{auto:true});assert.equal(skipped.skipped,true);assert.equal(skipped.reason,'excluded_language');assert.equal(translatedCalls,calls);
 const prior=service.chatPrefs(1,1);await service.saveChatPrefs(1,1,{revision:prior.revision,auto:false,target:null});await assert.rejects(service.message(1,mid,{auto:true}),/translation_auto_off/);
 await assert.rejects(service.saveSettings(1,{...settings,target:'ru',excluded:[],autoDirect:true,autoGroups:false,autoChannels:false}),/translation_conflict/);
 service.consent(1,false);await assert.rejects(service.message(1,mid,{target:'ru'}),/translation_consent_required/);
});
test('revoking source access during provider work prevents returning or caching translated private text',async()=>{
 service.consent(1,true);const mid=createMessage('Delayed text');let release;
 const delayed={...provider,translate:async()=>new Promise(resolve=>release=resolve)};const slow=createTranslationService(db,{provider:delayed});
 const promise=slow.message(1,mid,{target:'ru'});while(!release)await new Promise(r=>setImmediate(r));q('DELETE FROM chat_members WHERE user_id=1').run();release('fixture output');await assert.rejects(promise,/translation_not_found/);
 assert.equal(q('SELECT count(*) n FROM beyond_translate_cache WHERE message_id=?').get(mid).n,0);q('INSERT INTO chat_members(chat_id,user_id,joined_at) VALUES(1,1,0)').run();
});
test('formatting protects code, identifiers, links, commands and emoji while translating natural spans',async()=>{
 const seen=[],fake={translate:async text=>{seen.push(text);return text.toUpperCase();}};
 const original='Hello **world** __friend__\n/help @user https://example.org\n`code_value` camelCase 👨‍👩‍👦 #tag';
 const result=await translatePreserving(original,fake,{target:'ru'});
 assert.equal(result,'HELLO **WORLD** __FRIEND__\n/help @user https://example.org\n`code_value` camelCase 👨‍👩‍👦 #tag');
 assert.ok(seen.every(text=>!text.includes('code_value')&&!text.includes('https:')&&!text.includes('/help')&&!text.includes('@user')));
});
test('real HTTP adapter uses provider languages/detect/translate, hides API key, and surfaces outages without fake output',async()=>{
 const calls=[];const server=http.createServer(async(req,res)=>{let raw='';for await(const part of req)raw+=part;calls.push({path:req.url,body:raw?JSON.parse(raw):null});res.setHeader('Content-Type','application/json');res.end(JSON.stringify(req.url==='/languages'?[{code:'en',name:'English'},{code:'ru',name:'Russian'}]:req.url==='/detect'?[{language:'en',confidence:99}]:{translatedText:'test-fixture output'}));});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));try{
 const config=readTranslationConfig({BEYOND_TRANSLATE_URL:`http://127.0.0.1:${server.address().port}`,BEYOND_TRANSLATE_LOCAL:'1',BEYOND_TRANSLATE_API_KEY:'test-only-secret'}),actual=new TranslationProvider(config);
 assert.equal((await actual.languages())[0].code,'en');assert.equal(await actual.detect('Hello'),'en');assert.equal(await actual.translate('Hello',{target:'ru'}),'test-fixture output');
 assert.equal(calls[2].body.api_key,'test-only-secret');assert.ok(calls.every(c=>!c.path.includes('secret')));
 }finally{await new Promise(r=>server.close(r));}
 const missing=new TranslationProvider(readTranslationConfig({}));assert.deepEqual((await createTranslationService(db,{provider:missing}).capabilities()).languages,[]);await assert.rejects(missing.translate('Hello',{target:'ru'}),/translation_unavailable/);
 assert.equal(readTranslationConfig({BEYOND_TRANSLATE_URL:'https://external.example.org',BEYOND_TRANSLATE_LOCAL:'1'}).configured,false);
});
