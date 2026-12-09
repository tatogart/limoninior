import crypto from 'node:crypto';import dns from 'node:dns/promises';import https from 'node:https';import net from 'node:net';
import {devError} from './dev-store.js';
export function isPublicIPv4(address){if(net.isIP(address)!==4)return false;const [a,b]=address.split('.').map(Number);return !(a===0||a===10||a===127||a>=224||a===169&&b===254||a===172&&b>=16&&b<=31||a===192&&(b===168||b===0)||a===100&&b>=64&&b<=127||a===198&&(b===18||b===19||b===51)||a===203&&b===0);}
export async function resolveWebhook(value,lookup=dns.lookup){let url;try{url=new URL(value);}catch{throw devError('dev_bad_webhook');}if(url.protocol!=='https:'||url.username||url.password||url.hash||url.port&&url.port!=='443'||url.hostname.startsWith('[')||/^(localhost)$|\.(local|internal|localhost)$/i.test(url.hostname))throw devError('dev_bad_webhook');
 let timeout;let addresses;try{addresses=await Promise.race([lookup(url.hostname,{all:true,verbatim:true,family:4}),new Promise((_,reject)=>{timeout=setTimeout(()=>reject(devError('dev_webhook_dns_timeout',503)),2500);timeout.unref?.();})]);}finally{clearTimeout(timeout);}if(!addresses.length||addresses.some(a=>!isPublicIPv4(a.address)))throw devError('dev_webhook_private_address');return {url,address:addresses[0].address};
}
export function secretBox(base64Key){let key;try{key=Buffer.from(base64Key||'','base64');}catch{}if(key?.length!==32)return null;
 return {encrypt(value){const iv=crypto.randomBytes(12),cipher=crypto.createCipheriv('aes-256-gcm',key,iv);const content=Buffer.concat([cipher.update(value,'utf8'),cipher.final()]);return Buffer.concat([iv,cipher.getAuthTag(),content]).toString('base64');},decrypt(value){const raw=Buffer.from(value,'base64'),decipher=crypto.createDecipheriv('aes-256-gcm',key,raw.subarray(0,12));decipher.setAuthTag(raw.subarray(12,28));return Buffer.concat([decipher.update(raw.subarray(28)),decipher.final()]).toString('utf8');}};
}
export function signature(secret,timestamp,payload){return crypto.createHmac('sha256',secret).update(timestamp+'.'+payload).digest('hex');}
export async function postWebhook(target,{payload,secret,eventId,time=Date.now()},lookup){
 const {url,address}=await resolveWebhook(target,lookup),timestamp=String(Math.floor(time/1000));
 return new Promise((resolve,reject)=>{
  const request=https.request(url,{method:'POST',servername:url.hostname,lookup:(_host,opts,callback)=>opts.all?callback(null,[{address,family:4}]):callback(null,address,4),headers:{'Content-Type':'application/json','Content-Length':Buffer.byteLength(payload),'X-Limo-Event-Id':eventId,'X-Limo-Timestamp':timestamp,'X-Limo-Signature':signature(secret,timestamp,payload)}},response=>{response.resume();resolve(response.statusCode);});
  request.setTimeout(5000,()=>request.destroy(Error('timeout')));request.once('error',reject);request.end(payload);
 });
}
