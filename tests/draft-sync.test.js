import test from 'node:test';import assert from 'node:assert/strict';import {createDraftSync} from '../public/js/draft-sync.js';
const memory=()=>{const map=new Map();return {getItem:k=>map.get(k)||null,setItem:(k,v)=>map.set(k,v)};};
function server(){const rows=new Map();let offline=false,echo;return {rows,setOffline:v=>offline=v,setEcho:fn=>echo=fn,api:{async get(){if(offline)throw Error('offline');return {drafts:[...rows.values()]};},async put(path,b){if(offline)throw Error('offline');const chatId=Number(path.split('/').at(-1)),old=rows.get(chatId)||{chatId,text:'',version:0};if(old.version!==b.baseVersion)throw {code:'draft_conflict',data:{draft:{...old}},status:409};const draft={chatId,text:b.text,version:old.version+1};rows.set(chatId,draft);echo?.(draft);return {draft};}}};}
test('drafts migrate from local cache, sync to a second device and propagate deletion',async()=>{
 const s=server(),seen=new Map(),a=createDraftSync({userId:1,api:s.api,initial:new Map([[10,'one\n two']]),storage:memory()}),b=createDraftSync({userId:1,api:s.api,storage:memory(),onApply:(id,text)=>seen.set(id,text)});
 try{await a.start();assert.equal(s.rows.get(10).text,'one\n two');await b.start();assert.equal(seen.get(10),'one\n two');a.observe(new Map());await a.flush();assert.equal(s.rows.get(10).text,'');b.receive(s.rows.get(10));assert.equal(seen.get(10),'');}finally{a.stop();b.stop();}
});
test('simultaneous device edits require a choice and retain the latest local text',async()=>{
 const s=server(),seen=[],a=createDraftSync({userId:1,api:s.api,storage:memory()}),b=createDraftSync({userId:1,api:s.api,storage:memory(),onApply:(_id,text)=>seen.push(text)});
 try{await a.start();await b.start();a.observe(new Map([[10,'device A']]));b.observe(new Map([[10,'device B']]));await a.flush();await b.flush();assert.equal(b.conflicts.get(10).local,'device B');assert.equal(s.rows.get(10).text,'device A');b.observe(new Map([[10,'newer device B']]));b.resolve(10,'local');await b.flush();assert.equal(s.rows.get(10).text,'newer device B');a.observe(new Map([[10,'another A']]));a.receive(s.rows.get(10));assert.equal(a.conflicts.size,1);a.resolve(10,'remote');assert.equal(a.hasPending(),false);}finally{a.stop();b.stop();}
});
test('offline outbox survives reload and is isolated by account',async()=>{
 const s=server(),storage=memory(),a=createDraftSync({userId:1,api:s.api,storage});await a.start();s.setOffline(true);a.observe(new Map([[10,'offline draft']]));await a.flush();assert.equal(a.hasPending(),true);a.stop();s.setOffline(false);const other=createDraftSync({userId:2,api:s.api,storage}),restored=createDraftSync({userId:1,api:s.api,storage,initial:new Map([[10,'offline draft']])});try{assert.equal(other.hasPending(),false);await restored.start();assert.equal(s.rows.get(10).text,'offline draft');assert.equal(restored.hasPending(),false);}finally{other.stop();restored.stop();}
});
test('typing during a save and its socket echo does not create a false conflict',async()=>{
 const s=server();let resolve;const api={get:s.api.get,put:async(path,b)=>{const result=await s.api.put(path,b);await new Promise(r=>resolve=r);return result;}};const a=createDraftSync({userId:1,api,storage:memory()});try{await a.start();a.observe(new Map([[10,'first']]));const saving=a.flush();await new Promise(r=>setImmediate(r));a.observe(new Map([[10,'second']]));a.receive(s.rows.get(10));assert.equal(a.conflicts.size,0);resolve();await saving;assert.equal(a.hasPending(),true);}finally{a.stop();}
});
test('stopping an account worker prevents late responses from changing another account UI',async()=>{
 let resolve;const applied=[],a=createDraftSync({userId:1,storage:memory(),api:{get:()=>new Promise(r=>resolve=r)},onApply:(...args)=>applied.push(args)});const loading=a.start();a.stop();resolve({drafts:[{chatId:1,text:'private',version:1}]});await loading;assert.deepEqual(applied,[]);
});
test('blocked browser storage does not prevent the synchronization worker from starting',async()=>{
 const original=Object.getOwnPropertyDescriptor(globalThis,'localStorage');Object.defineProperty(globalThis,'localStorage',{configurable:true,get(){throw Error('blocked');}});let sync;
 try{sync=createDraftSync({userId:1,api:server().api});await sync.start();sync.observe(new Map([[10,'still works']]));await sync.flush();assert.equal(sync.hasPending(),false);}finally{sync?.stop();if(original)Object.defineProperty(globalThis,'localStorage',original);else delete globalThis.localStorage;}
});
