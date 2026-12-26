import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import express from 'express';

test('holiday board, ornaments and bot are group-scoped and the QR is private', async () => {
  const temp = mkdtempSync(path.join(tmpdir(), 'limo-holiday-'));
  process.env.DATA_DIR = temp;
  const { db, q } = await import('../server/db.js');
  const { registerHoliday } = await import('../server/holiday.js');
  const app = express();
  app.use(express.json(), (req,res,next) => {
    const id = Number(req.get('x-fixture-user'));
    if (!id) return res.sendStatus(401);
    req.user = { id, username: 'testuser' };
    next();
  });
  const rolled = [];
  registerHoliday(app, {
    postError: (_id, uid) => uid === 2 ? 'muted' : null,
    sendLimiter: (_req,_res,next) => next(),
    roll: (id, user) => rolled.push([id, user.id]),
  });
  const user = q('INSERT INTO users(google_sub,email,name,created_at,last_seen) VALUES (?,?,?,?,?)');
  for (const id of [1,2,3]) user.run('test:'+id,'','Player',1,1);
  const chat = q('INSERT INTO chats(type,created_at) VALUES (?,?)');
  chat.run('group',1); chat.run('saved',1);
  const member = q('INSERT INTO chat_members(chat_id,user_id,joined_at) VALUES (?,?,?)');
  member.run(1,1,1); member.run(1,2,1); member.run(2,1,1);
  const server = await new Promise(resolve => {
    const listener = app.listen(0,'127.0.0.1',() => resolve(listener));
  });
  const call = (url,id,payload) => fetch('http://127.0.0.1:'+server.address().port+url,{
    headers:{'x-fixture-user':String(id),'content-type':'application/json'},
    ...(payload ? {method:'POST',body:JSON.stringify(payload)} : {}),
  });
  try {
    assert.equal((await call('/me/limo-id.svg',0)).status,401);
    const qr = await call('/me/limo-id.svg',1);
    assert.match(qr.headers.get('content-type'),/image\/svg\+xml/);
    assert.match(await qr.text(),/<svg/);
    assert.equal((await call('/chats/1/holiday',3)).status,404);
    assert.equal((await call('/chats/2/holiday/roll',1,{})).status,404);
    assert.equal((await call('/chats/1/holiday',2,{ornament:'⭐'})).status,403);
    assert.equal((await call('/chats/1/holiday',1,{color:'#ffffff',points:[[0,0],[1001,22]]})).status,400);
    assert.equal((await call('/chats/1/holiday',1,{color:'#ffffff',points:[[0,0],[1000,22]]})).status,200);
    assert.equal((await call('/chats/1/holiday',1,{ornament:'⭐'})).status,200);
    assert.equal((await call('/chats/1/holiday',1,{ornament:'🔔'})).status,200);
    const state = await (await call('/chats/1/holiday',2)).json();
    assert.equal(state.strokes.length,1);
    assert.deepEqual(state.ornaments,['🔔']);
    assert.equal(state.myOrnament,null);
    assert.equal((await call('/chats/1/holiday/roll',1,{})).status,200);
    assert.deepEqual(rolled,[[1,1]]);
  } finally {
    await new Promise(resolve => server.close(resolve));
    db.close();
    rmSync(temp,{recursive:true,force:true});
  }
});
