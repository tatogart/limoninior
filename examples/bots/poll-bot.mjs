import {DatabaseSync} from 'node:sqlite';import crypto from 'node:crypto';import {call,poll} from './client.mjs';
const db=new DatabaseSync(process.env.POLL_DB||'poll-example.db');db.exec('CREATE TABLE IF NOT EXISTS polls(id TEXT PRIMARY KEY,chat INTEGER,message INTEGER,question TEXT,choices TEXT);CREATE TABLE IF NOT EXISTS votes(poll_id TEXT,user INTEGER,choice INTEGER,PRIMARY KEY(poll_id,user));');
const keyboard=(id,choices)=>({inline_keyboard:choices.map((text,index)=>[{text,callback_data:`poll:${id}:${index}`}])});
await poll(async update=>{
 const msg=update.message,cb=update.callback_query;
 if(msg?.text?.startsWith('/poll ')){const [question,...choices]=msg.text.slice(6).split('|').map(s=>s.trim());if(!question||choices.length<2||choices.length>6||choices.some(s=>!s||s.length>80))return call('sendMessage',{chat_id:msg.chat.id,text:'Use /poll Question | Choice A | Choice B (2–6 choices)'});
 const id=crypto.randomBytes(8).toString('hex'),sent=await call('sendMessage',{chat_id:msg.chat.id,text:question,reply_markup:keyboard(id,choices)});db.prepare('INSERT INTO polls VALUES(?,?,?,?,?)').run(id,msg.chat.id,sent.message_id,question,JSON.stringify(choices));
 }else if(cb?.data?.startsWith('poll:')){const [,id,index]=cb.data.split(':'),p=db.prepare('SELECT * FROM polls WHERE id=? AND chat=? AND message=?').get(id,cb.message.chat.id,cb.message.message_id);if(!p)return;const choices=JSON.parse(p.choices),choice=Number(index);if(!Number.isInteger(choice)||choice<0||choice>=choices.length)return;
 db.prepare('INSERT INTO votes VALUES(?,?,?) ON CONFLICT(poll_id,user) DO UPDATE SET choice=excluded.choice').run(id,cb.from.id,choice);const counts=db.prepare('SELECT choice,count(*) n FROM votes WHERE poll_id=? GROUP BY choice').all(id);
 await call('editMessageText',{chat_id:p.chat,message_id:p.message,text:p.question+'\n\n'+choices.map((s,i)=>s+': '+(counts.find(c=>c.choice===i)?.n||0)).join('\n'),reply_markup:keyboard(id,choices)});await call('answerCallbackQuery',{callback_query_id:cb.id,text:'Vote saved'});
 }
});
