import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

test('Steam verification pins the provider and callback; common games use unique app IDs', async () => {
  const temp = mkdtempSync(path.join(tmpdir(), 'limo-steam-'));
  process.env.DATA_DIR = temp;
  process.env.STEAM_WEB_API_KEY = '';
  const { db } = await import('../server/db.js');
  const { commonSteamGames, verifiedSteamId } = await import('../server/steam.js');
  try {
    const { saveSteamKey, steamKey, steamKeyStatus } = await import('../server/steam-key.js');
    assert.deepEqual(steamKeyStatus(), { configured: false });
    assert.equal(saveSteamKey('invalid'), false);
    const fixtureKey = randomBytes(16).toString('hex');
    assert.equal(saveSteamKey(fixtureKey), true);
    assert.ok(steamKey() === fixtureKey);
    assert.deepEqual(steamKeyStatus(), { configured: true });
    assert.equal(statSync(path.join(temp, '.steam-web-api-key')).mode & 0o777, 0o600);
    const reloaded = await import('../server/steam-key.js?reload');
    assert.ok(reloaded.steamKey() === fixtureKey);
    const steamId = '76561198000000000';
    const endpoint = 'https://steamcommunity.com/openid/login';
    const destination = 'https://limo.example.test/api/steam/callback?state=fixture';
    const query = {
      'openid.ns': 'http://specs.openid.net/auth/2.0',
      'openid.mode': 'id_res',
      'openid.op_endpoint': endpoint,
      'openid.return_to': destination,
      'openid.claimed_id': 'https://steamcommunity.com/openid/id/' + steamId,
      'openid.identity': 'https://steamcommunity.com/openid/id/' + steamId,
      'openid.response_nonce': new Date().toISOString().replace(/\.\d+Z$/, 'Z') + 'fixture',
      'openid.signed': 'op_endpoint,claimed_id,identity,return_to,response_nonce,assoc_handle',
    };
    let calls = 0;
    const provider = async (url, options) => {
      calls++;
      assert.equal(url, endpoint);
      assert.equal(options.body.get('openid.mode'), 'check_authentication');
      assert.equal(options.redirect, 'error');
      return new Response('is_valid:true\n');
    };
    assert.equal(await verifiedSteamId(query, destination, provider), steamId);
    assert.equal(await verifiedSteamId(query, destination + 'other', provider), null);
    assert.equal(await verifiedSteamId({ ...query, 'openid.op_endpoint': 'https://example.test' }, destination, provider), null);
    assert.equal(await verifiedSteamId({ ...query, 'openid.signed': 'identity' }, destination, provider), null);
    assert.equal(calls, 1);
    assert.deepEqual(commonSteamGames([{ appid: 730 }, { appid: 570 }], [
      { appid: 730, name: 'Counter-Strike 2' }, { appid: 730, name: 'Counter-Strike 2' },
      { appid: 440, name: 'Team Fortress 2' },
    ]), [{ id: 730, name: 'Counter-Strike 2', bothPlayed: false }]);
  } finally {
    db.close();
    rmSync(temp, { recursive: true, force: true });
  }
});
