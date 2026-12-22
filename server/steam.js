import { randomBytes } from 'node:crypto';
import rateLimit from 'express-rate-limit';
import { config } from './config.js';
import { steamKey } from './steam-key.js';
import { db, q, tx, now, blockedBetween } from './db.js';

const endpoint = 'https://steamcommunity.com/openid/login';
const namespace = 'http://specs.openid.net/auth/2.0';
const steamIdPattern = /^https:\/\/steamcommunity\.com\/openid\/id\/(\d{17})$/;
export const steamAvatarHosts = ['avatars.cloudflare.steamstatic.com', 'avatars.akamai.steamstatic.com',
  'avatars.steamstatic.com', 'steamcdn-a.akamaihd.net'];

function avatarUrl(value) {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.port && !url.username && !url.password &&
      steamAvatarHosts.includes(url.hostname) ? String(url) : null;
  } catch { return null; }
}

const callback = state => config.appOrigin + '/api/steam/callback?state=' + state;

db.exec(`
  CREATE TABLE IF NOT EXISTS steam_links (
    user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    steam_id TEXT NOT NULL UNIQUE,
    visible INTEGER NOT NULL DEFAULT 1
  );
  CREATE TABLE IF NOT EXISTS steam_link_requests (
    session_id INTEGER PRIMARY KEY REFERENCES sessions(id) ON DELETE CASCADE,
    state TEXT NOT NULL,
    expires_at INTEGER NOT NULL
  );
`);

function eligible(uid) {
  return q('SELECT steam_id,visible FROM steam_links WHERE user_id=?').get(uid);
}

async function verifiedSteamId(query, expectedReturn, fetcher = fetch) {
  const claimed = steamIdPattern.exec(query['openid.claimed_id']);
  if (!claimed || query['openid.identity'] !== claimed[0] || query['openid.op_endpoint'] !== endpoint ||
      query['openid.ns'] !== namespace || query['openid.mode'] !== 'id_res' ||
      query['openid.return_to'] !== expectedReturn) return null;
  const signed = new Set(String(query['openid.signed'] || '').split(','));
  if (!['op_endpoint', 'claimed_id', 'identity', 'return_to', 'response_nonce', 'assoc_handle'].every(field => signed.has(field))) return null;
  const nonce = String(query['openid.response_nonce'] || '');
  const timestamp = Date.parse(nonce.slice(0, 20));
  if (!Number.isFinite(timestamp) || Math.abs(Date.now() - timestamp) > 10 * 60_000) return null;
  const body = new URLSearchParams(Object.entries(query).filter(([name, value]) => name.startsWith('openid.') && typeof value === 'string'));
  body.set('openid.mode', 'check_authentication');
  const response = await fetcher(endpoint, { method: 'POST', body, redirect: 'error', signal: AbortSignal.timeout(6000) });
  return response.ok && (await response.text()).split(/\r?\n/).includes('is_valid:true') ? claimed[1] : null;
}

async function steamApi(path, params) {
  const url = new URL(path, 'https://api.steampowered.com/');
  url.search = new URLSearchParams({ key: steamKey(), ...params });
  const result = await fetch(url, { signal: AbortSignal.timeout(6000), redirect: 'error' });
  if (!result.ok) throw new Error('steam_unavailable');
  return result.json();
}

const library = steamid => steamApi('/IPlayerService/GetOwnedGames/v1/', {
  steamid, include_appinfo: '1', include_played_free_games: '1',
}).then(data => {
  const response = data.response;
  if (Array.isArray(response?.games)) return response.games;
  return response?.game_count === 0 ? [] : null;
});

function commonSteamGames(own, other) {
  const ids = new Map(own.map(game => [game.appid, game]));
  const common = new Map();
  for (const game of other) {
    if (Number.isSafeInteger(game.appid) && game.appid > 0 && ids.has(game.appid)) {
      common.set(game.appid, { id: game.appid, name: String(game.name || `Steam #${game.appid}`).slice(0, 120),
        bothPlayed: Number(ids.get(game.appid).playtime_forever) > 0 && Number(game.playtime_forever) > 0 });
    }
  }
  return [...common.values()].sort((a, b) => a.name.localeCompare(b.name));
}

export function registerSteam(api) {
  const limiter = rateLimit({
    windowMs: 60_000, limit: 18, keyGenerator: req => String(req.user.id),
    standardHeaders: 'draft-7', legacyHeaders: false, message: { error: 'too_many_attempts' },
  });
  api.get('/steam/me', (req, res) => {
    const link = eligible(req.user.id);
    res.json({ enabled: !!steamKey(), linked: !!link, visible: !!link?.visible });
  });
  api.post('/steam/link', limiter, (req, res) => {
    if (!steamKey()) return res.status(503).json({ error: 'steam_unavailable' });
    if (eligible(req.user.id)) return res.status(409).json({ error: 'steam_already_linked' });
    const state = randomBytes(24).toString('base64url');
    q(`INSERT INTO steam_link_requests(session_id,state,expires_at) VALUES(?,?,?)
      ON CONFLICT(session_id) DO UPDATE SET state=excluded.state, expires_at=excluded.expires_at`)
      .run(req.session.id, state, now() + 10 * 60_000);
    const url = new URL(endpoint);
    url.search = new URLSearchParams({
      'openid.ns': namespace, 'openid.mode': 'checkid_setup', 'openid.realm': config.appOrigin + '/',
      'openid.return_to': callback(state), 'openid.claimed_id': namespace + '/identifier_select',
      'openid.identity': namespace + '/identifier_select',
    });
    res.json({ url: String(url) });
  });
  api.get('/steam/callback', limiter, async (req, res) => {
    const fail = () => res.redirect(303, '/?server=main&steam=failed');
    const { state } = req.query;
    if (!steamKey() || typeof state !== 'string' || !/^[\w-]{32}$/.test(state)) return fail();
    const pending = q('SELECT 1 FROM steam_link_requests WHERE session_id=? AND state=? AND expires_at>?')
      .get(req.session.id, state, now());
    if (!pending) return fail();
    try {
      const steamId = await verifiedSteamId(req.query, callback(state));
      if (!steamId) return fail();
      const saved = tx(() => {
        if (!q('DELETE FROM steam_link_requests WHERE session_id=? AND state=? AND expires_at>?')
          .run(req.session.id, state, now()).changes) return false;
        if (!q(`SELECT 1 FROM sessions s JOIN users u ON u.id=s.user_id
             WHERE s.id=? AND s.user_id=? AND s.expires_at>? AND u.banned=0
               AND u.deleted_at IS NULL AND u.password_change_required=0`).get(req.session.id, req.user.id, now())) return false;
        return !!q('INSERT OR IGNORE INTO steam_links(user_id,steam_id) VALUES(?,?)').run(req.user.id, steamId).changes;
      });
      return saved ? res.redirect(303, '/?server=main&steam=linked') : fail();
    } catch { return fail(); }
  });
  api.patch('/steam/me', (req, res) => {
    if (typeof req.body?.visible !== 'boolean') return res.status(400).json({ error: 'bad_settings' });
    q('UPDATE steam_links SET visible=? WHERE user_id=?').run(Number(req.body.visible), req.user.id);
    res.json({ ok: true });
  });
  api.delete('/steam/me', (req, res) => {
    tx(() => {
      q('DELETE FROM steam_link_requests WHERE session_id IN (SELECT id FROM sessions WHERE user_id=?)').run(req.user.id);
      q('DELETE FROM steam_links WHERE user_id=?').run(req.user.id);
    });
    res.json({ ok: true });
  });

  function visibleLink(viewer, uid) {
    if (!Number.isSafeInteger(uid) || uid < 1 || blockedBetween(viewer, uid)) return null;
    return q(`SELECT s.steam_id FROM steam_links s JOIN users u ON u.id=s.user_id
      WHERE s.user_id=? AND u.banned=0 AND u.deleted_at IS NULL AND (s.visible=1 OR s.user_id=?)`).get(uid, viewer);
  }

  api.get('/users/:id/steam', limiter, async (req, res) => {
    const uid = Number(req.params.id), viewer = req.user.id;
    const link = steamKey() && visibleLink(viewer, uid);
    if (!link) return res.json({ profile: null });
    let displayName = 'Steam', avatar = null;
    try {
      const data = await steamApi('/ISteamUser/GetPlayerSummaries/v2/', { steamids: link.steam_id });
      const player = data.response?.players?.find(item => item.steamid === link.steam_id);
      if (typeof player?.personaname === 'string') displayName = player.personaname.slice(0, 100);
      avatar = avatarUrl(player?.avatarmedium);
    } catch { /* The verified profile link is still available. */ }
    if (visibleLink(viewer, uid)?.steam_id !== link.steam_id) return res.json({ profile: null });
    res.json({ profile: { displayName, avatar, url: 'https://steamcommunity.com/profiles/' + link.steam_id },
      canCompare: uid !== viewer && !!eligible(viewer) });
  });
  api.get('/users/:id/steam/common', limiter, async (req, res) => {
    const uid = Number(req.params.id), viewer = req.user.id;
    const link = steamKey() && visibleLink(viewer, uid);
    const own = eligible(viewer);
    if (!link || !own || uid === viewer) return res.status(404).json({ error: 'not_found' });
    try {
      const [mine, theirs] = await Promise.all([library(own.steam_id), library(link.steam_id)]);
      if (visibleLink(viewer, uid)?.steam_id !== link.steam_id || eligible(viewer)?.steam_id !== own.steam_id)
        return res.status(404).json({ error: 'not_found' });
      if (!mine || !theirs) return res.json({ unavailable: !mine ? 'own' : 'peer' });
      const games = commonSteamGames(mine, theirs);
      res.json({ total: games.length, games: games.slice(0, 500) });
    } catch { res.status(503).json({ error: 'steam_unavailable' }); }
  });
}

export { commonSteamGames, verifiedSteamId };
