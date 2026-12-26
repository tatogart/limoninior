import test from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {spawn} from 'node:child_process';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import net from 'node:net';
import {DatabaseSync} from 'node:sqlite';

test('admin password reset enforces permissions, revokes sessions and supports both modes',async()=>{
 const totpFixture = [...randomBytes(24)].map(byte => 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'[byte & 31]).join('');
 const fixturePassword = () => randomBytes(24).toString('base64url');
 const dataDir=mkdtempSync(path.join(tmpdir(),'limo-account-'));
 const probe=net.createServer();await new Promise(resolve=>probe.listen(0,'127.0.0.1',resolve));const port=probe.address().port;await new Promise(resolve=>probe.close(resolve));
 const server=spawn(process.execPath,['server/index.js'],{env:{...process.env,PORT:String(port),APP_ORIGIN:'http://localhost:3000',NODE_ENV:'development',DEV_LOGIN:'0',DATA_DIR:dataDir,ADMIN_USERNAMES:'resetadminqa',ADMIN_EMAILS:'admin@example.test',ADMIN_IPS:'',ADMIN_TOTP_SECRET:totpFixture},stdio:['ignore','pipe','pipe']});
 let logs='',address,db;
 try{
  address=await new Promise((resolve,reject)=>{
   const timeout=setTimeout(()=>reject(Error('server startup timeout '+logs)),15000);
   server.stdout.on('data',chunk=>{logs+=chunk;const m=logs.match(/listening on http:\/\/[^:]+:(\d+)/);if(m){clearTimeout(timeout);resolve('http://127.0.0.1:'+m[1]);}});
   server.stderr.on('data',chunk=>{logs+=chunk;});server.on('exit',code=>{clearTimeout(timeout);reject(Error('server exited '+code+' '+logs));});
  });
  const request=async(method,url,body,cookie='')=>{const r=await fetch(address+'/api'+url,{method,headers:{origin:'http://localhost:3000','content-type':'application/json',cookie},...(body===undefined?{}:{body:JSON.stringify(body)})});return {status:r.status,body:await r.json(),cookie:r.headers.get('set-cookie')?.split(';')[0]};};
  const post=(url,body,cookie)=>request('POST',url,body,cookie);
  db=new DatabaseSync(path.join(dataDir,'limoninior.db'));
  const originalPassword = fixturePassword();
  const admin = await post('/auth/register', { username: 'adminfixtureqa', name: 'Reset Admin', password: fixturePassword() });
  assert.equal(admin.status, 200);
  db.prepare("UPDATE users SET username='resetadminqa' WHERE id=?").run(admin.body.user.id);
  const target = await post('/auth/register', { username: 'resetrecipientqa', name: 'Reset Recipient', password: originalPassword });
  assert.equal(target.status, 200);
  const resetPath = '/admin/users/' + target.body.user.id + '/reset-password';
  assert.equal((await post(resetPath, { requireChange: true }, target.cookie)).status, 404);
  assert.equal((await post(resetPath, { requireChange: true }, admin.cookie)).body.error, 'totp_required');
  db.prepare('UPDATE sessions SET admin_until=? WHERE user_id=?').run(Date.now()+60_000, admin.body.user.id);
  const forced = await post(resetPath, { requireChange: true }, admin.cookie);
  assert.equal(forced.status, 200);
  assert.match(forced.body.password, /^[a-zA-Z]{24}$/);
  assert.equal((await request('GET', '/me', undefined, target.cookie)).status, 401);
  assert.equal((await post('/auth/password/reset', { username: 'resetrecipientqa', code: target.body.recoveryCode, password: fixturePassword() })).status, 401);
  const asRecipient = password => post('/auth/login', { username: 'resetrecipientqa', password });
  assert.equal((await asRecipient(originalPassword)).status, 401);
  const temporary = await asRecipient(forced.body.password);
  assert.equal(temporary.body.user.needsPasswordChange, true);
  assert.equal((await request('GET', '/me', undefined, temporary.cookie)).body.user.needsPasswordChange, true);
  assert.equal((await request('GET', '/chats', undefined, temporary.cookie)).body.error, 'password_change_required');
  assert.equal((await request('GET', '/me/year-recap', undefined, temporary.cookie)).status, 403);
  assert.equal((await post('/me/password', { password: forced.body.password }, temporary.cookie)).body.error, 'temporary_password_reused');
  const anotherTemporary = await asRecipient(forced.body.password);
  const changed = await post('/me/password', { password: fixturePassword() }, temporary.cookie);
  assert.equal(changed.status, 200);
  assert.ok(changed.body.recoveryCode);
  assert.equal((await asRecipient(forced.body.password)).status, 401);
  assert.equal((await request('GET', '/me', undefined, anotherTemporary.cookie)).status, 401);
  assert.equal((await request('GET', '/chats', undefined, temporary.cookie)).status, 200);
  const optional = await post(resetPath, { requireChange: false }, admin.cookie);
  assert.equal(optional.status, 200);
  const ordinary = await asRecipient(optional.body.password);
  assert.equal(ordinary.status, 200);
  assert.ok(!ordinary.body.user.needsPasswordChange);
  assert.equal((await request('GET', '/chats', undefined, ordinary.cookie)).status, 200);

  const google = await post('/auth/register', { username: 'googlefixtureqa', name: 'Google Fixture', password: fixturePassword() });
  assert.equal(google.status, 200);
  const gid = google.body.user.id;
  const googleSession = db.prepare('SELECT * FROM sessions WHERE user_id=?').get(gid);
  db.prepare("UPDATE users SET google_sub=?, email=?, password_hash=NULL, recovery_hash=NULL WHERE id=?")
    .run('google-fixture-subject', 'fixture@example.test', gid);
  const googlePath = '/admin/users/' + gid;
  assert.equal((await post(googlePath + '/request-password', {}, ordinary.cookie)).status, 404);
  assert.equal((await post(googlePath + '/request-password', {}, admin.cookie)).status, 200);
  assert.equal((await request('GET', '/me', undefined, google.cookie)).status, 401);
  // Model the session issued after a verified Google login without contacting Google.
  db.prepare(`INSERT INTO sessions(token_hash,user_id,created_at,last_used,expires_at,auth_method)
    VALUES(?,?,?,?,?,'google')`).run(googleSession.token_hash, gid, Date.now(), Date.now(), googleSession.expires_at);
  assert.equal((await request('GET', '/me', undefined, google.cookie)).body.user.passwordSetup, true);
  assert.equal((await request('GET', '/chats', undefined, google.cookie)).status, 403);
  const personal = fixturePassword();
  assert.equal((await post('/me/password', { password: personal }, google.cookie)).status, 200);
  const googlePasswordLogin = await post('/auth/login', { username: 'googlefixtureqa', password: personal });
  assert.equal(googlePasswordLogin.status, 200);
  const chat = await post('/chats/private', { userId: target.body.user.id }, googlePasswordLogin.cookie);
  const message = await post('/chats/' + chat.body.chat.id + '/messages', { text: 'History stays readable' }, googlePasswordLogin.cookie);
  assert.equal(message.status, 200);
  assert.equal((await post(googlePath + '/delete-account', {}, admin.cookie)).status, 400);
  assert.equal((await post(googlePath + '/delete-account', { confirmation: 'УДАЛИТЬ' }, ordinary.cookie)).status, 404);
  assert.equal((await post(googlePath + '/delete-account', { confirmation: 'УДАЛИТЬ' }, admin.cookie)).status, 200);
  assert.equal((await request('GET', '/me', undefined, googlePasswordLogin.cookie)).status, 401);
  assert.equal(db.prepare('SELECT name FROM users WHERE id=?').get(gid).name, 'Удалённый аккаунт');
  assert.equal(db.prepare('SELECT text FROM messages WHERE id=? AND sender_id=?').get(message.body.message.id, gid).text, 'History stays readable');
 }finally{
  db?.close();server.kill();await new Promise(resolve=>{if(server.exitCode!==null)resolve();else server.once('exit',resolve);});rmSync(dataDir,{recursive:true,force:true});
 }
});
