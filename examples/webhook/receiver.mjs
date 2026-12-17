import http from 'node:http';import crypto from 'node:crypto';import {DatabaseSync} from 'node:sqlite';
const secret=process.env.LIMO_WEBHOOK_SECRET;if(!secret)throw Error('Set LIMO_WEBHOOK_SECRET');
const db=new DatabaseSync(process.env.WEBHOOK_DB||'webhook-example.db');db.exec('CREATE TABLE IF NOT EXISTS seen(id TEXT PRIMARY KEY,at INTEGER NOT NULL)');
http.createServer(async(req,res)=>{let body='';for await(const chunk of req){body+=chunk;if(Buffer.byteLength(body)>65536){res.writeHead(413).end();return;}}
 const timestamp=String(req.headers['x-limo-timestamp']||''),signature=String(req.headers['x-limo-signature']||''),id=String(req.headers['x-limo-event-id']||'');
 const expected=crypto.createHmac('sha256',secret).update(timestamp+'.'+body).digest('hex');
 if(!/^\d+$/.test(timestamp)||Math.abs(Date.now()/1000-Number(timestamp))>300||!id||!/^[a-f0-9]{64}$/.test(signature)||!crypto.timingSafeEqual(Buffer.from(expected),Buffer.from(signature))){res.writeHead(401).end();return;}
 try{JSON.parse(body);db.prepare('INSERT OR IGNORE INTO seen VALUES(?,?)').run(id,Date.now());res.writeHead(200).end('ok');}catch{res.writeHead(400).end();}
}).listen(Number(process.env.PORT||8788),'127.0.0.1');
// Put behind your HTTPS reverse proxy; the Limo webhook sender rejects private destinations.
// Do not log request bodies or secrets. Deduplicate business-side effects by event ID.
