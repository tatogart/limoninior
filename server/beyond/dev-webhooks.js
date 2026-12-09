import crypto from 'node:crypto';
import {devError} from './dev-store.js';
import {secretBox,resolveWebhook,postWebhook} from './webhook-security.js';
export function createWebhookService(db,{key,store,enabledFor,clock=Date.now,active=()=>true,deliver=postWebhook,validate=resolveWebhook}={}){
 const box=secretBox(key),q=sql=>db.prepare(sql);let timer,busy=false;
 function owned(uid,pid){return store.project(uid,pid);}
 function prune(){q("DELETE FROM beyond_dev_deliveries WHERE status IN ('delivered','failed','cancelled') AND created_at<?").run(clock()-7*86400000);}
 const service={available:!!box,
  async configure(uid,pid,input){const p=owned(uid,pid);if(!box)throw devError('dev_encryption_required',503);if(!Array.isArray(input.events)||input.events.some(e=>!['message.received','test'].includes(e))||!input.events.length)throw devError('dev_bad_events');if(input.events.includes('message.received')&&(!p.botId||!p.scopes.includes('bot:updates')))throw devError('dev_bad_scopes',403);await validate(input.url);
   const secret=crypto.randomBytes(32).toString('base64url'),old=q('SELECT id FROM beyond_dev_webhooks WHERE project_id=?').get(pid),id=old?.id||crypto.randomUUID();
   q(`INSERT INTO beyond_dev_webhooks VALUES(?,?,?,?,?,1,?) ON CONFLICT(project_id) DO UPDATE SET url=excluded.url,secret=excluded.secret,events=excluded.events,enabled=1`).run(id,pid,input.url,box.encrypt(secret),JSON.stringify(input.events),clock());
   if(old)q("UPDATE beyond_dev_deliveries SET status='cancelled',payload='' WHERE webhook_id=? AND status='pending'").run(id);
   return {id,secret};
  },
  config(uid,pid){owned(uid,pid);const w=q('SELECT id,url,events,enabled,created_at createdAt FROM beyond_dev_webhooks WHERE project_id=?').get(pid);return w?{...w,events:JSON.parse(w.events)}:null;},
  remove(uid,pid){owned(uid,pid);q('DELETE FROM beyond_dev_webhooks WHERE project_id=?').run(pid);},
  history(uid,pid){owned(uid,pid);return q('SELECT d.id,d.status,d.attempts,d.next_at nextAt,d.response_status responseStatus,d.error,d.created_at createdAt FROM beyond_dev_deliveries d JOIN beyond_dev_webhooks w ON w.id=d.webhook_id WHERE w.project_id=? ORDER BY d.created_at DESC LIMIT 100').all(pid);},
  enqueue(pid,event,{botId=null,chatId=null}={}){if(!box)return;const w=q('SELECT * FROM beyond_dev_webhooks WHERE project_id=? AND enabled=1').get(pid);if(!w||!JSON.parse(w.events).includes(event.type))return;if(q("SELECT count(*) n FROM beyond_dev_deliveries WHERE webhook_id=? AND status='pending'").get(w.id).n>=1000)return;const id=crypto.randomUUID();q('INSERT INTO beyond_dev_deliveries(id,webhook_id,bot_id,chat_id,payload,next_at,created_at) VALUES(?,?,?,?,?,?,?)').run(id,w.id,botId,chatId,box.encrypt(JSON.stringify({...event,id})),clock(),clock());return id;},
  message(botId,chatId,message){if(!box)return;for(const p of q("SELECT id,owner_id FROM beyond_dev_projects WHERE bot_id=? AND status IN ('testing','published')").all(botId))if(enabledFor(p.owner_id))service.enqueue(p.id,{type:'message.received',message},{botId,chatId});},
  test(uid,pid){const p=owned(uid,pid);if(!['testing','published'].includes(p.status))throw devError('dev_testing_required',409);if(!box)throw devError('dev_encryption_required',503);return service.enqueue(pid,{type:'test',message:'Limochat webhook configuration test'});},
  async tick(){if(!box||busy||!active())return;busy=true;try{
   prune();const jobs=q(`SELECT d.*,w.url,w.secret,w.enabled,w.events,p.id project_id,p.owner_id,p.status project_status,p.scopes FROM beyond_dev_deliveries d JOIN beyond_dev_webhooks w ON w.id=d.webhook_id JOIN beyond_dev_projects p ON p.id=w.project_id WHERE d.status='pending' AND d.next_at<=? ORDER BY d.created_at LIMIT 10`).all(clock());
   for(const job of jobs){
    if(!job.enabled||!enabledFor(job.owner_id)||!['testing','published'].includes(job.project_status)||job.bot_id&&(!JSON.parse(job.scopes).includes('bot:updates')||!q('SELECT 1 FROM chat_members WHERE chat_id=? AND user_id=?').get(job.chat_id,job.bot_id))){q("UPDATE beyond_dev_deliveries SET status='cancelled',payload='' WHERE id=?").run(job.id);continue;}
    let status=0,error='';try{const payload=box.decrypt(job.payload),event=JSON.parse(payload);if(event.type==='message.received'&&!q('SELECT 1 FROM messages WHERE id=? AND chat_id=?').get(event.message.message_id,job.chat_id)){q("UPDATE beyond_dev_deliveries SET status='cancelled',payload='' WHERE id=?").run(job.id);continue;}status=await deliver(job.url,{payload,secret:box.decrypt(job.secret),eventId:job.id,time:clock()});}catch{error='delivery_failed';}
    const attempts=job.attempts+1,success=status>=200&&status<300,state=success?'delivered':attempts>=6?'failed':'pending';
    q('UPDATE beyond_dev_deliveries SET status=?,attempts=?,next_at=?,response_status=?,error=?,payload=CASE WHEN ?=\'pending\' THEN payload ELSE \'\' END WHERE id=?').run(state,attempts,clock()+Math.min(3600000,1000*2**attempts),status||null,error||(!success?'http_error':''),state,job.id);
   }
  }finally{busy=false;}},
  start(){if(box&&!timer){timer=setInterval(()=>service.tick().catch(()=>{}),5000);timer.unref();}},stop(){clearInterval(timer);timer=null;},
 };
 return service;
}
