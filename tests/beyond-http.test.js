import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { DatabaseSync } from 'node:sqlite';
import { applyBeyondMigrations } from '../server/beyond/migrations.js';

test('real API preserves auth, Origin, account binding, family checks and admin emergency disable', async () => {
  const directory = mkdtempSync(path.join(tmpdir(), 'limo-beyond-http-'));
  const probe = net.createServer(); await new Promise(r => probe.listen(0, '127.0.0.1', r));
  const port = probe.address().port; await new Promise(r => probe.close(r));
  const origin = `http://127.0.0.1:${port}`;
  const child = spawn(process.execPath, ['server/index.js'], {
    env: { ...process.env, DATA_DIR: directory, PORT: String(port), HOST: '127.0.0.1', APP_ORIGIN: origin, NODE_ENV: 'development',
      ADMIN_USERNAMES: 'beyondadmin', ADMIN_EMAILS: 'admin@example.test', ADMIN_IPS: '', ADMIN_TOTP_SECRET: 'JBSWY3DPEHPK3PXP',
      BEYOND_MINIAPP_ORIGINS:'https://apps.example.org',BEYOND_CLOUD_QUOTAS:'{"free":1048576}', BEYOND_SCHEMA_ENABLED: '1', BEYOND_BETA_ONLY: '0', BEYOND_ROLLOUT_PERCENT: '100', BEYOND_DISABLED: '0' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let logs = '', db;
  try {
    await new Promise((resolve, reject) => {
      const timeout = setTimeout(() => reject(Error(`Startup failed: ${logs}`)), 15000);
      child.stdout.on('data', data => { logs += data; if (logs.includes('listening on')) { clearTimeout(timeout); resolve(); } });
      child.stderr.on('data', data => { logs += data; });
      child.once('exit', code => { clearTimeout(timeout); reject(Error(`Server exited ${code}: ${logs}`)); });
    });
    const request = async (method, url, body, cookie = '', extraHeaders = {}) => {
      const response = await fetch(origin + url, { method, headers: { origin, cookie, 'content-type': 'application/json', ...extraHeaders }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
      return { status: response.status, body: await response.json(), cookie: response.headers.get('set-cookie')?.split(';')[0] };
    };
    assert.equal((await request('GET', '/api/beyond/status')).status, 401);
    assert.equal((await request('GET', '/api/admin/nova/status')).status, 401);
    const admin = await request('POST', '/api/auth/register', { username: 'beyondreviewer', name: 'Reviewer', password: 'Test-beyond-password-123' });
    const tester = await request('POST', '/api/auth/register', { username: 'beyondtester', name: 'Tester', password: 'Test-beyond-password-456' });
    assert.equal(admin.status, 200); assert.equal(tester.status, 200);
    db = new DatabaseSync(path.join(directory, 'limoninior.db')); db.exec('PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;');
    db.prepare("UPDATE users SET username='beyondadmin' WHERE id=?").run(admin.body.user.id);
    db.prepare('UPDATE sessions SET admin_until=? WHERE user_id=?').run(Date.now() + 600000, admin.body.user.id);
    assert.equal((await request('GET', '/api/admin/nova/status', undefined, tester.cookie)).status, 404);
    db.prepare('UPDATE sessions SET admin_until=0 WHERE user_id=?').run(admin.body.user.id);
    assert.equal((await request('GET', '/api/admin/nova/status', undefined, admin.cookie)).body.error, 'totp_required');
    db.prepare('UPDATE sessions SET admin_until=? WHERE user_id=?').run(Date.now() + 600000, admin.body.user.id);
    const novaBefore = await request('GET', '/api/admin/nova/status', undefined, admin.cookie);
    assert.equal(novaBefore.status, 200);
    assert.equal(novaBefore.body.schemaReady, false);
    assert.deepEqual(novaBefore.body.policy, { disabled: false, schemaEnabled: true, betaOnly: false, percent: 100 });
    assert.equal(novaBefore.body.modules.length, 4);
    assert.ok(novaBefore.body.modules.every(module => !module.enabled));
    assert.equal((await request('GET', '/api/beyond/status', undefined, tester.cookie)).body.features.limo_hub_enabled, false);
    assert.equal((await request('GET', '/api/beyond/hub/layouts', undefined, tester.cookie)).status, 403);
    assert.equal(db.prepare("SELECT count(*) n FROM sqlite_master WHERE name='beyond_migrations'").get().n, 0);
    assert.equal((await request('POST', '/api/admin/platform', { features: { limo_hub_enabled: true } }, tester.cookie)).status, 404);
    assert.equal((await request('POST', '/api/admin/platform', { features: { limo_hub_enabled: true } }, admin.cookie)).status, 200);
    assert.equal((await request('GET', '/api/beyond/hub/layouts', undefined, tester.cookie)).status, 503);
    applyBeyondMigrations(db);
    const novaReady = await request('GET', '/api/admin/nova/status', undefined, admin.cookie);
    assert.equal(novaReady.body.schemaReady, true);
    assert.equal(novaReady.body.schemaError, false);
    assert.equal(novaReady.body.modules.find(module => module.key === 'limo_hub_enabled').enabled, true);
    await request('POST','/api/admin/platform',{features:{limo_cloud_enabled:true}},admin.cookie);
    const redeem = '/api/beyond/cloud-invites/redeem';
    const cloudStatus = '/api/beyond/cloud/status';
    const codesPath = '/api/admin/cloud/codes';
    const locked = await request('GET', '/api/beyond/status', undefined, tester.cookie);
    assert.equal(locked.body.modules.cloud.inviteRequired, true);
    assert.equal(locked.body.modules.cloud.available, false);
    assert.equal((await request('GET', cloudStatus, undefined, tester.cookie)).status, 403);
    assert.equal((await request('POST', redeem, { code: 'LIMO-invalid' })).status, 401);
    assert.equal((await request('POST', codesPath, {}, tester.cookie)).status, 404);
    const invite = await request('POST', codesPath, { label: 'Cloud test', maxUses: 1, days: 7 }, admin.cookie);
    assert.equal(invite.status, 200);
    const { code, id } = invite.body;
    assert.equal((await request('POST', redeem, { code: 'LIMO-invalid' }, tester.cookie)).status, 400);
    assert.equal((await request('POST', redeem, { code }, tester.cookie)).status, 200);
    assert.equal((await request('POST', redeem, { code }, tester.cookie)).status, 200);
    assert.equal((await request('POST', redeem, { code }, admin.cookie)).status, 400);
    assert.equal((await request('GET', cloudStatus, undefined, tester.cookie)).status, 200);
    const extra = await request('POST', codesPath, { label: 'Admin test', maxUses: 1, days: 7 }, admin.cookie);
    assert.equal((await request('POST', redeem, { code: extra.body.code }, admin.cookie)).status, 200);
    const codes = await request('GET', codesPath, undefined, admin.cookie);
    assert.equal(codes.body.codes.find(item => item.id === id).uses, 1);
    assert.equal(JSON.stringify(codes.body).includes(code), false);
    const form=new FormData();form.append('file',new Blob(['real uploaded content'],{type:'text/html'}),'note.txt');
    const uploadResponse=await fetch(origin+'/api/beyond/cloud/upload',{method:'POST',headers:{origin,cookie:tester.cookie,'x-limochat-account':String(tester.body.user.id)},body:form});
    assert.equal(uploadResponse.status,200);const uploaded=await uploadResponse.json();assert.equal(uploaded.mime,'text/plain');
    const content=await fetch(origin+'/api/beyond/cloud/files/'+uploaded.id+'/content',{headers:{cookie:tester.cookie}});
    assert.equal(await content.text(),'real uploaded content');assert.equal(content.headers.get('cache-control'),'no-store');
    assert.equal((await request('GET','/api/beyond/cloud/files/'+uploaded.id+'/content',undefined,admin.cookie)).status,404);
    const grant=await request('POST','/api/beyond/cloud/files/'+uploaded.id+'/grants',{userId:admin.body.user.id,role:'read',expiresAt:null},tester.cookie);assert.equal(grant.status,200);
    const shared=await fetch(origin+'/api/beyond/cloud/files/'+uploaded.id+'/content',{headers:{cookie:admin.cookie}});assert.equal(await shared.text(),'real uploaded content');
    await request('DELETE','/api/beyond/cloud/files/'+uploaded.id+'/grants/'+grant.body.id,undefined,tester.cookie);
    assert.equal((await request('GET','/api/beyond/cloud/files/'+uploaded.id+'/content',undefined,admin.cookie)).status,404);
    await request('POST','/api/beyond/cloud/files/'+uploaded.id+'/trash',{},tester.cookie);
    assert.equal((await request('GET','/api/beyond/cloud/files/'+uploaded.id+'/content',undefined,tester.cookie)).status,404);
    await request('POST','/api/beyond/cloud/files/'+uploaded.id+'/restore',{},tester.cookie);

    const savedChat = await request('POST', '/api/chats/private', { userId: tester.body.user.id }, tester.cookie);
    assert.equal(savedChat.status, 200);
    const chatId = savedChat.body.chat.id;
    const chatAttachment = new FormData();
    chatAttachment.append('file', new Blob(['source attachment'], { type: 'text/plain' }), 'source.txt');
    const sentAttachment = await fetch(origin + '/api/chats/' + chatId + '/files', {
      method: 'POST', headers: { origin, cookie: tester.cookie, 'x-limochat-account': String(tester.body.user.id) },
      body: chatAttachment,
    });
    assert.equal(sentAttachment.status, 200);
    const messageId = (await sentAttachment.json()).message.id;
    const imported = await request('POST', '/api/beyond/cloud/import', { messageId }, tester.cookie);
    assert.equal(imported.status, 200);
    const filePath = '/api/beyond/cloud/files/' + imported.body.id;
    const source = await request('GET', filePath + '/source', undefined, tester.cookie);
    assert.equal(source.status, 200);
    assert.deepEqual(source.body, { chatId, messageId });
    const importGrant = await request('POST', filePath + '/grants', {
      userId: admin.body.user.id, role: 'read', expiresAt: null,
    }, tester.cookie);
    assert.equal(importGrant.status, 200);
    const sharedImport = await fetch(origin + filePath + '/content', { headers: { cookie: admin.cookie } });
    assert.equal(sharedImport.status, 200);
    assert.equal(await sharedImport.text(), 'source attachment');
    assert.equal((await request('GET', filePath + '/source', undefined, admin.cookie)).status, 404);
    assert.equal((await request('POST', codesPath+'/'+id+'/revoke', {}, admin.cookie)).body.ok, true);
    assert.equal((await request('GET', cloudStatus, undefined, tester.cookie)).status, 403);
    assert.equal((await request('GET', cloudStatus, undefined, admin.cookie)).status, 200);
    assert.equal((await request('POST', redeem, { code }, tester.cookie)).status, 400);
    db.prepare('UPDATE cloud_invites SET expires_at=? WHERE id=?').run(Date.now()-1000, extra.body.id);
    assert.equal((await request('GET', cloudStatus, undefined, admin.cookie)).status, 403);
    await request('POST','/api/admin/platform',{features:{limo_dev_enabled:true}},admin.cookie);
    const botCreated=await request('POST','/api/bots',{name:'Dev HTTP bot',username:'beyondhttpbot'},tester.cookie);assert.equal(botCreated.status,200);
    const project=await request('POST','/api/beyond/dev/projects',{kind:'bot',botId:botCreated.body.bot.user.id,name:'HTTP Dev',scopes:['bot:read']},tester.cookie);assert.equal(project.status,200);
    const testing=await request('PUT','/api/beyond/dev/projects/'+project.body.id,{...project.body,status:'testing'},tester.cookie);assert.equal(testing.status,200);
    const key=await request('POST','/api/beyond/dev/projects/'+project.body.id+'/keys',{scopes:['bot:read'],expiresAt:Date.now()+3600000},tester.cookie);assert.equal(key.status,200);
    const callBot=method=>fetch(origin+'/bot/'+method,{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+key.body.key},body:'{}'});
    assert.equal((await callBot('getMe')).status,200);assert.equal((await callBot('sendMessage')).status,401);
    await request('DELETE','/api/beyond/dev/projects/'+project.body.id+'/keys/'+key.body.id,undefined,tester.cookie);
    assert.equal((await callBot('getMe')).status,401);
    const legacy=await fetch(origin+'/bot'+botCreated.body.token+'/getMe');assert.equal(legacy.status,200);

    const appCreated=await request('POST','/api/beyond/dev/projects',{kind:'miniapp',name:'HTTP Mini App',url:'https://apps.example.org/notes.html',origins:['https://apps.example.org'],scopes:['user:read','settings:write']},tester.cookie);assert.equal(appCreated.status,200);
    await request('PUT','/api/beyond/dev/projects/'+appCreated.body.id,{...appCreated.body,status:'testing'},tester.cookie);
    const device=await request('POST','/api/auth/login',{username:'beyondtester',password:'Test-beyond-password-456'});assert.equal(device.status,200);
    const launched=await request('POST','/api/beyond/dev/apps/'+appCreated.body.id+'/launch',{confirm:true,scopes:['user:read']},device.cookie);assert.equal(launched.status,200);
    const callSDK=()=>fetch(origin+'/miniapps/sdk/user',{method:'POST',headers:{Authorization:'Bearer '+launched.body.token,'Content-Type':'application/json'},body:'{}'});
    const profile=await callSDK();assert.equal(profile.status,200);const userData=await profile.json();assert.equal(userData.user.id,tester.body.user.id);assert.equal(userData.user.email,undefined);
    await request('POST','/api/auth/logout',{},device.cookie);assert.equal((await callSDK()).status,401);

    await request('POST','/api/admin/platform',{features:{limo_translate_enabled:true}},admin.cookie);
    const translatorStatus=await request('GET','/api/beyond/translate/capabilities',undefined,tester.cookie);assert.equal(translatorStatus.status,200);assert.equal(translatorStatus.body.available,false);assert.deepEqual(translatorStatus.body.languages,[]);
    const noProvider=await request('POST','/api/beyond/translate/text',{text:'Hello',target:'ru'},tester.cookie);assert.equal(noProvider.status,503);assert.equal(noProvider.body.error,'translation_unavailable');

    const body = { name: 'Home', version: 0, layout: { widgets: [] } };
    assert.equal((await request('PUT', '/api/beyond/hub/layouts/home', body, tester.cookie, { origin: 'https://untrusted.invalid' })).status, 403);
    assert.equal((await request('PUT', '/api/beyond/hub/layouts/home', body, tester.cookie, { 'x-limochat-account': String(admin.body.user.id) })).status, 409);
    assert.equal((await request('PUT', '/api/beyond/hub/layouts/home', body, tester.cookie)).status, 200);
    assert.equal((await request('GET', '/api/beyond/hub/layouts', undefined, admin.cookie)).body.layouts.length, 0);
    db.prepare('INSERT INTO family_links(child,parent,controls) VALUES(?,?,?)').run(tester.body.user.id, admin.body.user.id, JSON.stringify({ paused: true }));
    assert.equal((await request('GET', '/api/beyond/hub/layouts', undefined, tester.cookie)).body.error, 'family_paused');
    db.prepare('DELETE FROM family_links WHERE child=?').run(tester.body.user.id);
    await request('POST', '/api/admin/platform', { features: { limo_hub_enabled: false } }, admin.cookie);
    assert.equal((await request('GET', '/api/beyond/hub/layouts', undefined, tester.cookie)).status, 403);
    assert.equal(db.prepare('SELECT count(*) n FROM beyond_hub_layouts').get().n, 1);
    assert.equal((await request('GET', '/api/chats', undefined, tester.cookie)).status, 200);
    db.prepare("UPDATE beyond_migrations SET checksum='invalid' WHERE version=1").run();
    const novaDrift = await request('GET', '/api/admin/nova/status', undefined, admin.cookie);
    assert.equal(novaDrift.status, 200);
    assert.equal(novaDrift.body.schemaReady, false);
    assert.equal(novaDrift.body.schemaError, true);
  } finally {
    db?.close(); child.kill();
    await new Promise(resolve => child.exitCode !== null ? resolve() : child.once('exit', resolve));
    rmSync(directory, { recursive: true, force: true });
  }
});
