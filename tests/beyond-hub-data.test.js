import test,{after} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';import os from 'node:os';import path from 'node:path';
const directory=fs.mkdtempSync(path.join(os.tmpdir(),'limo-hub-data-'));
process.env.DATA_DIR=directory;
const {db,q}=await import('../server/db.js');
await import('../server/workspace.js');
const {createHubData}=await import('../server/beyond/hub-data.js');
after(()=>{db.close();fs.rmSync(directory,{recursive:true,force:true});});
for(let id=1;id<=3;id++)q('INSERT INTO users(id,google_sub,email,name,username,created_at,last_seen) VALUES(?,?,?,?,?,0,0)').run(id,id===3?'bot:3':'test:'+id,'','User '+id,'user'+id);
for(const [id,type,title] of [[1,'group','My group'],[2,'channel','Restricted channel'],[3,'private','Bot chat'],[4,'group','Other user chat']])q('INSERT INTO chats(id,type,title,created_at) VALUES(?,?,?,0)').run(id,type,title);
for(const [cid,uid] of [[1,1],[1,2],[2,1],[3,1],[3,3],[4,2]])q('INSERT INTO chat_members(chat_id,user_id,joined_at) VALUES(?,?,0)').run(cid,uid);
for(const cid of [1,2,3,4]){const id=Number(q("INSERT INTO messages(chat_id,sender_id,text,created_at) VALUES(?,2,'hello @user1',?)").run(cid,Date.now()).lastInsertRowid);q('UPDATE chats SET last_msg_id=? WHERE id=?').run(id,cid);}
q("INSERT INTO workspace_chats(user_id,chat_id,note) VALUES(1,1,'private note')").run();
let restrictions={};
const source=createHubData({db,familyPolicy:()=>restrictions,activeRoomForChat:id=>id===1?{roomId:'room1',users:[2]}:null,updates:[{key:'published',text:'Real release'}],activePlan:()=>({id:'existing-plan'})});
const user={id:1,username:'user1',name:'User 1',coins:980950};
test('bounded message and activity sources enforce membership, hidden chats and family restrictions',()=>{
 assert.deepEqual(source.load('messages',user).items.map(c=>c.id),[3,2,1]);
 assert.equal(source.load('messages',user,{limit:1}).items.length,1);
 assert.throws(()=>source.load('messages',user,{limit:'500 OR 1=1'}),/hub_bad_setting/);
 assert.deepEqual(source.load('pulse',user).items.map(m=>m.chatId),[3,2,1]);
 restrictions={channels:true,bots:true};
 assert.deepEqual(source.load('messages',user).items.map(c=>c.id),[1]);
 assert.deepEqual(source.load('pulse',user).items.map(m=>m.chatId),[1]);
 q('UPDATE chat_members SET hidden_at=1 WHERE user_id=1 AND chat_id=1').run();
 assert.equal(source.load('messages',user).items.length,0);
 q('UPDATE chat_members SET hidden_at=0 WHERE user_id=1 AND chat_id=1').run();restrictions={};
});
test('notes remain in workspace and cannot be read from a foreign or restricted chat',()=>{
 assert.equal(source.load('notes',user,{chatId:1}).text,'private note');
 assert.throws(()=>source.load('notes',user,{chatId:4}),/hub_chat_unavailable/);
 assert.deepEqual(source.load('notes',user),{chatId:null,text:''});
 restrictions={channels:true};assert.throws(()=>source.load('notes',user,{chatId:2}),/hub_chat_unavailable/);restrictions={};
 q('DELETE FROM chat_members WHERE user_id=1 AND chat_id=1').run();
 assert.throws(()=>source.load('notes',user,{chatId:1}),/hub_chat_unavailable/);
 q('INSERT INTO chat_members(chat_id,user_id,joined_at) VALUES(1,1,0)').run();
});
test('account is read-only, updates are published data, rooms reuse the existing summary and missing modules stay unavailable',()=>{
 assert.equal(source.load('account',user).coins,980950);
 assert.equal(source.load('account',user).subscription,'existing-plan');
 assert.deepEqual(source.load('updates',user).items,[{id:'published',text:'Real release'}]);
 assert.equal(source.load('rooms',user).items[0].call.roomId,'room1');
 q('DELETE FROM chat_members WHERE user_id=1 AND chat_id=1').run();
 assert.equal(source.load('rooms',user).items.length,0);
 for(const type of ['cloud','spaces','miniapps','__proto__'])assert.throws(()=>source.load(type,user),/hub_widget_unavailable/);
});
