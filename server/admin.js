import { cleanTemporaryUploads } from './housekeeping.js';
import { saveSteamKey, steamKeyStatus } from './steam-key.js';
import { deleteUserAccount } from './account-lifecycle.js';
import { CHECKMARK_LEVELS } from '../public/js/checkmark.js';
import { registerDevAdmin } from './beyond/dev-admin.js';
import { platform } from './moderation.js';
import {serializeCommunity} from './communities.js';
import {registerCloudInviteAdmin} from './beyond/cloud-invites.js';
import {registerBetaAdmin} from './beta.js';
import {registerTeamAdmin} from './team-recruitment.js';
import {registerScamAdmin} from './scam.js';
import {registerCollectiblesAdmin} from './collectibles.js';
import crypto from 'node:crypto';
import {registerModeratorAdmin} from './moderator.js';
import fs from 'node:fs';
import os from 'node:os';
import express from 'express';
import rateLimit from 'express-rate-limit';
import { config } from './config.js';
import { db, q, now, tx, audit, kvGet, kvSet } from './db.js';
import { requireAuth, isAdminUser, hashPassword } from './auth.js';
import { verifyTotp } from './totp.js';
import { isOnline, disconnectUser, disconnectSession, sessionOnline, disconnectIp, emitToUser } from './realtime.js';
import { banIp, unbanIp, listIpBans, userIps, normIp, validIp } from './ipban.js';
import { ensurePrivateChat, postMessage, broadcastNewMessage, broadcastProfile, pushMe, pushChat, deleteChat, OFFICIAL_SUB, sellerUser, activePlan, officialUser, removeMessage, revokePasswordResetAccess, sendSecurityNotice, publicUser } from './api.js';
import { registerAdminPro } from './admin-pro.js';
import { registerRewardsAdmin } from './rewards.js';
import { planById } from '../public/js/catalog.js';

/**
 * Admin panel API. Layers of protection:
 *  1. Signed in via Google with an email listed in ADMIN_EMAILS (Google-verified).
 *  2. Optional IP allow-list (ADMIN_IPS).
 *  3. A TOTP code (ADMIN_TOTP_SECRET) elevates only the current session for
 *     ADMIN_SESSION_MINUTES; codes can't be replayed; attempts are rate-limited.
 *  4. Everyone else gets a plain 404 — the panel doesn't reveal it exists.
 *  5. Every admin action is written to the audit log.
 * If ADMIN_TOTP_SECRET or ADMIN_EMAILS is missing the panel is fully disabled.
 */
export const admin = express.Router();
const entryTokens=new Map();
export function consumeAdminEntry(token,sessionId){const v=entryTokens.get(token);entryTokens.delete(token);return !!v&&v.sessionId===sessionId&&v.until>Date.now();}


const enabled = () => config.adminEmails.length > 0 && config.adminTotpSecret.length >= 16;
const notFound = (res) => res.status(404).json({ error: 'not_found' });

function gate(req, res, next) {
  if (!enabled()) return notFound(res);
  if (config.adminIps.length && !config.adminIps.map(normIp).includes(normIp(req.ip))) return notFound(res);
  if (!isAdminUser(req.user)) {
    audit(req.user.id, req.ip, 'admin_denied', req.path);
    return notFound(res);
  }
  res.set('Cache-Control', 'no-store');
  next();
}

function elevated(req, res, next) {
  if (req.session.admin_until < now()) return res.status(403).json({ error: 'totp_required' });
  next();
}

const totpLimiter = rateLimit({
  windowMs: 15 * 60_000, limit: 5, standardHeaders: 'draft-7', legacyHeaders: false,
  keyGenerator: () => 'admin-totp', // global: brute force is capped no matter how many IPs
  handler: (req, res) => {
    audit(req.user?.id, req.ip, 'admin_totp_ratelimited');
    res.status(429).json({ error: 'too_many_attempts' });
  },
});

admin.use(requireAuth, gate);

admin.get('/entry',(req,res)=>{for(const [key,value] of entryTokens)if(value.until<Date.now())entryTokens.delete(key);const token=crypto.randomBytes(24).toString('hex');entryTokens.set(token,{sessionId:req.session.id,until:Date.now()+60000});res.json({url:'/control/'+token});});
admin.get('/status', (req, res) => {
  res.json({ elevated: req.session.admin_until > now(), until: req.session.admin_until });
});

admin.post('/unlock', totpLimiter, (req, res) => {
  const step = verifyTotp(config.adminTotpSecret, String(req.body?.code || ''));
  const lastStep = Number(kvGet('admin_totp_last_step') || 0);
  if (step < 0 || step <= lastStep) {
    audit(req.user.id, req.ip, 'admin_unlock_failed');
    return res.status(401).json({ error: 'bad_code' });
  }
  kvSet('admin_totp_last_step', step);
  // "Remember this device": stay unlocked on this session for 30 days instead of minutes.
  const remember = !!req.body?.remember;
  const until = now() + (remember ? 30 * 864e5 : config.adminSessionMinutes * 60_000);
  q('UPDATE sessions SET admin_until = ? WHERE id = ?').run(until, req.session.id);
  audit(req.user.id, req.ip, 'admin_unlock', remember ? 'remember 30d' : '');
  res.json({ elevated: true, until });
});

admin.post('/lock', (req, res) => {
  q('UPDATE sessions SET admin_until = 0 WHERE id = ?').run(req.session.id);
  res.json({ elevated: false });
});

admin.use(elevated);
admin.get('/maintenance/uploads', (_req,res) => {
 const result=cleanTemporaryUploads({dryRun:true});
 res.json({ files:result.removed, bytes:result.bytes });
});
admin.post('/maintenance/uploads', (req,res) => {
 const result=cleanTemporaryUploads();
 audit(req.user.id, req.ip, 'admin_cleanup_temporary_uploads', result);
 res.json(result);
});


admin.get('/integrations/steam', (_req, res) => res.json(steamKeyStatus()));
admin.post('/integrations/steam', (req, res) => {
  try {
    if (!saveSteamKey(req.body?.key)) return res.status(400).json({ error: 'bad_steam_key' });
  } catch {
    return res.status(500).json({ error: 'steam_key_not_saved' });
  }
  audit(req.user.id, req.ip, 'admin_steam_key_updated');
  res.json(steamKeyStatus());
});

registerDevAdmin(admin,{db,config,platform,audit});
admin.get('/maintenance/cleanup',(req,res)=>res.json({last:Number(kvGet('housekeeping:last')||0),result:JSON.parse(kvGet('housekeeping:result')||'null')}));
registerModeratorAdmin(admin,{pushMe});
registerCollectiblesAdmin(admin,{broadcastProfile,pushMe,notifyReceipt:m=>broadcastNewMessage(m.chat_id,m)});
registerScamAdmin(admin,{broadcastProfile,pushMe,pushChat});

admin.get('/stats', (req, res) => {
  const day = now() - 864e5;
  const one = (sql, ...a) => q(sql).get(...a).n;
  res.json({
    users: one('SELECT COUNT(*) AS n FROM users'),
    usersToday: one('SELECT COUNT(*) AS n FROM users WHERE created_at > ?', day),
    activeToday: one('SELECT COUNT(*) AS n FROM users WHERE last_seen > ?', day),
    banned: one('SELECT COUNT(*) AS n FROM users WHERE banned = 1'),
    chats: one('SELECT COUNT(*) AS n FROM chats'),
    groups: one("SELECT COUNT(*) AS n FROM chats WHERE type = 'group'"),
    channels: one("SELECT COUNT(*) AS n FROM chats WHERE type = 'channel'"),
    subscribers: one('SELECT COUNT(*) AS n FROM users WHERE sub_tier IS NOT NULL AND sub_until > ?', now()),
    verifyRequests: one("SELECT COUNT(*) AS n FROM chats WHERE type = 'channel' AND verify_requested > 0 AND verified = 0"),
    messages: one('SELECT COUNT(*) AS n FROM messages'),
    messagesToday: one('SELECT COUNT(*) AS n FROM messages WHERE created_at > ?', day),
    mediaBytes: q('SELECT COALESCE(SUM(size), 0) AS n FROM media').get().n,
    sessions: one('SELECT COUNT(*) AS n FROM sessions'),
    perDay: q(`SELECT strftime('%Y-%m-%d', created_at / 1000, 'unixepoch') AS d, COUNT(*) AS n
               FROM messages WHERE created_at > ? GROUP BY d ORDER BY d`).all(now() - 14 * 864e5),
  });
});

admin.get('/users', (req, res) => {
  const search = String(req.query.q || '').trim().slice(0, 64);
  const like = `%${search.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
  const rows = q(`SELECT u.*, (SELECT COUNT(*) FROM messages m WHERE m.sender_id = u.id) AS msg_count
                  FROM users u
                  WHERE ? = '' OR u.username LIKE ? ESCAPE '\\' OR u.name LIKE ? ESCAPE '\\' OR u.email LIKE ? ESCAPE '\\'
                  ORDER BY u.id DESC LIMIT 100`).all(search, like, like, like);
  res.json({
    users: rows.map((u) => ({
      id: u.id, username: u.username, name: u.name, email: u.email, banned: !!u.banned,
      createdAt: u.created_at, lastSeen: u.last_seen, online: isOnline(u.id), messages: u.msg_count,
      avatar: u.avatar ? `/media/${u.avatar}` : null, isAdmin: isAdminUser(u),
      verified: !!u.verified,scam:!!u.scam,scamReason:u.scam_reason||null, coins: u.coins, hasGoogle: !String(u.google_sub).startsWith('local:'),
      sub: activePlan(u)?.id || null, subUntil: activePlan(u) ? u.sub_until : 0,
      official: u.google_sub === OFFICIAL_SUB,
    })),
  });
});

function targetUser(req, res) {
  const id = Number(req.params.id);
  const u = Number.isSafeInteger(id) && q('SELECT * FROM users WHERE id = ?').get(id);
  if (!u) { res.status(404).json({ error: 'not_found' }); return null; }
  if (isAdminUser(u)) { res.status(400).json({ error: 'cannot_target_admin' }); return null; }
  return u;
}

admin.post('/users/:id/ban', (req, res) => {
  const u = targetUser(req, res);
  if (!u) return;
  // hours: 0 / missing = forever; otherwise a temporary ban that lifts itself.
  const hours = Math.min(Math.max(Number(req.body?.hours) || 0, 0), 24 * 3650);
  const reason = String(req.body?.reason || '').trim().slice(0, 300) || null;
  q('UPDATE users SET banned = 1, banned_until = ?, ban_reason = ? WHERE id = ?').run(hours ? now() + hours * 3600_000 : 0, reason, u.id);
  q('DELETE FROM sessions WHERE user_id = ?').run(u.id);
  disconnectUser(u.id);
  audit(req.user.id, req.ip, 'admin_ban', { userId: u.id, username: u.username });
  res.json({ ok: true });
});

// ---------- IP bans ----------

/** Addresses the admin uses right now or recently: never ban those (no self-lockout). */
function protectedIps(req) {
  const set = new Set([normIp(req.ip)]);
  for (const u of q('SELECT * FROM users').all().filter(isAdminUser)) {
    for (const e of userIps(u.id)) set.add(e.ip);
  }
  return set;
}

admin.get('/ip-bans', (req, res) => res.json({ bans: listIpBans(), myIp: normIp(req.ip) }));

admin.post('/ip-bans', (req, res) => {
  const ip = normIp(req.body?.ip);
  if (!validIp(ip)) return res.status(400).json({ error: 'bad_ip' });
  if (protectedIps(req).has(ip)) return res.status(400).json({ error: 'own_ip' });
  banIp(ip, { reason: req.body?.reason, byId: req.user.id });
  disconnectIp(ip);
  audit(req.user.id, req.ip, 'admin_ip_ban', { ip });
  res.json({ bans: listIpBans() });
});

admin.delete('/ip-bans/:ip', (req, res) => {
  const ip = normIp(req.params.ip);
  unbanIp(ip);
  audit(req.user.id, req.ip, 'admin_ip_unban', { ip });
  res.json({ bans: listIpBans() });
});

admin.get('/users/:id/ips', (req, res) => {
  const id = Number(req.params.id);
  const u = Number.isSafeInteger(id) && q('SELECT * FROM users WHERE id = ?').get(id);
  if (!u) return res.status(404).json({ error: 'not_found' });
  const prot = protectedIps(req);
  res.json({ ips: userIps(u.id).map((e) => ({ ...e, protected: prot.has(e.ip) })) });
});

// Ban the account and every address it was seen from.
admin.post('/users/:id/ban-ip', (req, res) => {
  const u = targetUser(req, res);
  if (!u) return;
  const prot = protectedIps(req);
  const ips = userIps(u.id).map((e) => e.ip).filter((ip) => !prot.has(ip));
  for (const ip of ips) { banIp(ip, { reason: req.body?.reason || `аккаунт @${u.username || u.id}`, userId: u.id, byId: req.user.id }); disconnectIp(ip); }
  q('UPDATE users SET banned = 1 WHERE id = ?').run(u.id);
  q('DELETE FROM sessions WHERE user_id = ?').run(u.id);
  disconnectUser(u.id);
  audit(req.user.id, req.ip, 'admin_ban_ip', { userId: u.id, username: u.username, ips });
  res.json({ ok: true, ips });
});

admin.post('/users/:id/unban', (req, res) => {
  const u = targetUser(req, res);
  if (!u) return;
  q('UPDATE users SET banned = 0, banned_until = 0, ban_reason = NULL WHERE id = ?').run(u.id);
  for (const b of q('SELECT ip FROM ip_bans WHERE user_id = ?').all(u.id)) unbanIp(b.ip);
  audit(req.user.id, req.ip, 'admin_unban', { userId: u.id, username: u.username });
  res.json({ ok: true });
});

admin.post('/users/:id/logout', (req, res) => {
  const u = targetUser(req, res);
  if (!u) return;
  q('DELETE FROM sessions WHERE user_id = ?').run(u.id);
  disconnectUser(u.id);
  audit(req.user.id, req.ip, 'admin_logout_user', { userId: u.id, username: u.username });
  res.json({ ok: true });
});

const passwordResetLimiter = rateLimit({
  windowMs: 60_000, limit: 6, keyGenerator: req => String(req.user.id),
  standardHeaders: 'draft-7', legacyHeaders: false, message: { error: 'too_many_attempts' },
});
const resettablePasswordUser = user => !!user?.username && !user.deleted_at &&
  user.google_sub !== OFFICIAL_SUB && !String(user.google_sub).startsWith('bot:') && !isAdminUser(user);

const manageableAccount = user => !!user && !user.deleted_at &&
  user.google_sub !== OFFICIAL_SUB && !String(user.google_sub).startsWith('bot:') && !isAdminUser(user);

admin.post('/users/:id/request-password', passwordResetLimiter, (req, res) => {
  const user = targetUser(req, res);
  if (!user) return;
  if (!manageableAccount(user) || !user.email || String(user.google_sub).startsWith('local:') || user.password_hash) {
    return res.status(400).json({ error: 'password_setup_unavailable' });
  }
  tx(() => {
    q('UPDATE users SET password_change_required=1 WHERE id=?').run(user.id);
    q('DELETE FROM sessions WHERE user_id=?').run(user.id);
    audit(req.user.id, req.ip, 'admin_password_setup_requested', { userId: user.id });
  });
  revokePasswordResetAccess(user.id, user.username);
  res.json({ ok: true });
});

admin.post('/users/:id/delete-account', (req, res) => {
  const user = targetUser(req, res);
  if (!user) return;
  if (!manageableAccount(user)) return res.status(400).json({ error: 'cannot_delete_account' });
  if (req.body?.confirmation !== 'УДАЛИТЬ') return res.status(400).json({ error: 'delete_confirmation' });
  const failure = deleteUserAccount(user, {
    actorId: req.user.id, ip: req.ip, publicUser, preserveMessages: true,
    authorize: () => manageableAccount(q('SELECT * FROM users WHERE id=?').get(user.id)),
  });
  if (failure) return res.status(409).json({ error: failure });
  revokePasswordResetAccess(user.id, user.username);
  res.json({ ok: true });
});

admin.post('/users/:id/reset-password', passwordResetLimiter, async (req, res) => {
  const { requireChange } = req.body ?? {};
  if (typeof requireChange !== 'boolean') return res.status(400).json({ error: 'bad_password_reset_mode' });
  const user = targetUser(req, res);
  if (!user) return;
  if (!resettablePasswordUser(user)) return res.status(400).json({ error: 'cannot_reset_password' });

  const letters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';
  const password = Array.from({ length: 24 }, () => letters[crypto.randomInt(letters.length)]).join('');
  const hash = await hashPassword(password);
  const updated = tx(() => {
    const actor = q('SELECT * FROM users WHERE id=? AND banned=0 AND deleted_at IS NULL').get(req.user.id);
    const session = q('SELECT 1 FROM sessions WHERE id=? AND user_id=? AND expires_at>? AND admin_until>?')
      .get(req.session.id, req.user.id, now(), now());
    if (!session || !isAdminUser(actor)) return 'totp_required';
    const fresh = q('SELECT * FROM users WHERE id=?').get(user.id);
    if (!resettablePasswordUser(fresh) || fresh.password_hash !== user.password_hash || fresh.username !== user.username) return 'password_reset_conflict';
    q('UPDATE users SET password_hash=?, recovery_hash=NULL, password_change_required=? WHERE id=?')
      .run(hash, Number(requireChange), user.id);
    q('DELETE FROM sessions WHERE user_id=?').run(user.id);
    audit(req.user.id, req.ip, 'admin_password_reset', { userId: user.id, requireChange });
    return null;
  });
  if (updated) return res.status(updated === 'totp_required' ? 403 : 409).json({ error: updated });
  revokePasswordResetAccess(user.id, user.username);
  sendSecurityNotice(user.id, '🔐 Пароль Limochat сброшен администратором. Прежние сеансы завершены. Если вы не запрашивали сброс, свяжитесь с поддержкой: limochat@hotmail.com.');
  res.set('Cache-Control', 'no-store').json({ password, requireChange });
});

admin.post('/users/:id/reset-username', (req, res) => {
  const u = targetUser(req, res);
  if (!u) return;
  // Password accounts sign in by username, so they get a placeholder instead of none.
  let fresh = null;
  if (String(u.google_sub).startsWith('local:')) {
    for (let i = 0; i < 20 && (!fresh || q('SELECT 1 FROM users WHERE username = ? UNION SELECT 1 FROM chats WHERE username = ?').get(fresh, fresh)); i++) {
      fresh = `user${u.id}${i ? `_${i}` : ''}`;
    }
  }
  q('UPDATE users SET username = ? WHERE id = ?').run(fresh, u.id);
  disconnectUser(u.id);
  audit(req.user.id, req.ip, 'admin_reset_username', { userId: u.id, username: u.username });
  res.json({ ok: true });
});

function anyUser(req, res) {
  const id = Number(req.params.id);
  const u = Number.isSafeInteger(id) && q('SELECT * FROM users WHERE id = ?').get(id);
  if (!u) res.status(404).json({ error: 'not_found' });
  return u || null;
}

admin.post('/users/:id/verify', (req, res) => {
  const u = anyUser(req, res);
  if (!u) return;
  const v = req.body?.verified ? 1 : 0;
  const currentLevel = Number(u.tap_check_level) || 0;
  const level = req.body?.level;
  if (level !== undefined && (!v || level !== currentLevel + 1 || level > CHECKMARK_LEVELS.length)) {
    return res.status(409).json({ error: 'checkmark_unavailable' });
  }
  const nextLevel = v ? (level ?? currentLevel) : 0;
  const updated = q('UPDATE users SET verified = ?, tap_check_level = ? WHERE id = ? AND tap_check_level = ?')
    .run(v, nextLevel, u.id, currentLevel);
  if (!updated.changes) return res.status(409).json({ error: 'checkmark_unavailable' });
  audit(req.user.id, req.ip, v ? 'admin_verify' : 'admin_unverify', { userId: u.id, username: u.username, level: nextLevel });
  broadcastProfile({...u, verified:v, tap_check_level:nextLevel});
  pushMe(u.id);
  res.json({ ok: true });
});

admin.post('/users/:id/coins', (req, res) => {
  const u = anyUser(req, res);
  if (!u) return;
  const amount = Math.trunc(Number(req.body?.amount));
  if (!Number.isFinite(amount) || amount === 0 || Math.abs(amount) > 1_000_000) return res.status(400).json({ error: 'bad_amount' });
  q('UPDATE users SET coins = MAX(0, coins + ?) WHERE id = ?').run(amount, u.id);
  audit(req.user.id, req.ip, 'admin_coins', { userId: u.id, username: u.username, amount });
  pushMe(u.id);
  res.json({ ok: true });
});

admin.post('/broadcast', (req, res) => {
  const text = String(req.body?.text || '').trim().slice(0, 4096);
  if (!text) return res.status(400).json({ error: 'empty' });
  const off = officialUser();
  const users = q("SELECT id FROM users WHERE banned = 0 AND username IS NOT NULL AND id != ?").all(off.id);
  for (const u of users) postMessage(ensurePrivateChat(off.id, u.id), off.id, { kind: 'text', text });
  audit(req.user.id, req.ip, 'admin_broadcast', { recipients: users.length, text: text.slice(0, 120) });
  res.json({ ok: true, recipients: users.length });
});

function readJson(file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; }
}

admin.get('/server', (req, res) => {
  let disk = null;
  try {
    const st = fs.statfsSync(config.dataDir);
    disk = { total: st.blocks * st.bsize, free: st.bavail * st.bsize };
  } catch { /* unsupported */ }
  res.json({
    version: config.version,
    node: process.version,
    uptime: Math.round(process.uptime()),
    load: os.loadavg()[0],
    memory: { total: os.totalmem(), free: os.freemem(), rss: process.memoryUsage().rss },
    disk,
    update: readJson(`${config.dataDir}/update-status.json`),
    updateRequested: fs.existsSync(config.updateFlag),
  });
});

admin.post('/update', (req, res) => {
  fs.writeFileSync(config.updateFlag, String(now()));
  audit(req.user.id, req.ip, 'admin_update_request');
  res.json({ ok: true });
});

admin.get('/channels', (req, res) => {
  const search = String(req.query.q || '').trim().slice(0, 64);
  const like = `%${search.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
  const rows = q(`SELECT c.*, u.username AS owner_username, u.name AS owner_name,
                    (SELECT title FROM communities WHERE id=c.community_id) AS community_title,
                    (SELECT COUNT(*) FROM chat_members WHERE chat_id = c.id) AS subs,
                    (SELECT COUNT(*) FROM messages WHERE chat_id = c.id AND kind != 'system') AS posts
                  FROM chats c LEFT JOIN users u ON u.id = c.owner_id
                  WHERE c.type = 'channel' AND (? = '' OR c.username LIKE ? ESCAPE '\\' OR c.title LIKE ? ESCAPE '\\')
                  ORDER BY (c.verify_requested > 0 AND c.verified = 0) DESC, c.verify_requested DESC, subs DESC LIMIT 100`).all(search, like, like);
  res.json({
    channels: rows.map((c) => ({
      id: c.id, title: c.title, username: c.username, description: c.description, verified: !!c.verified,checkmarkLevel:c.checkmark_level||0,scam:!!c.scam,scamReason:c.scam_reason||null,
      verifyRequested: c.verify_requested && !c.verified ? c.verify_requested : 0, subscribers: c.subs, posts: c.posts,
      owner: c.owner_username ? `@${c.owner_username}` : c.owner_name || '—', createdAt: c.created_at,communityId:c.community_id||null,communityTitle:c.community_title||null,
      avatar: c.avatar ? `/media/${c.avatar}` : null,
    })),
  });
});

function anyChannel(req, res) {
  const id = Number(req.params.id);
  const c = Number.isSafeInteger(id) && q("SELECT * FROM chats WHERE id = ? AND type = 'channel'").get(id);
  if (!c) res.status(404).json({ error: 'not_found' });
  return c || null;
}

// Administrative entry adds only an ordinary subscription; existing roles are preserved.
admin.post('/channels/:id/join', (req, res) => {
  const c = anyChannel(req, res);
  if (!c) return;
  if (c.community_id) {
    const community=q('SELECT * FROM communities WHERE id=?').get(c.community_id);
    if(!community)return res.status(404).json({error:'not_found'});
    const joined=tx(()=>{
      const result=q("INSERT OR IGNORE INTO community_members(community_id,user_id,role,joined_at) VALUES(?,?,'member',?)").run(community.id,req.user.id,now());
      const role=q('SELECT role FROM community_members WHERE community_id=? AND user_id=?').get(community.id,req.user.id).role;
      for(const channel of q('SELECT id,last_msg_id FROM chats WHERE community_id=?').all(community.id))q('INSERT OR IGNORE INTO chat_members(chat_id,user_id,role,joined_at,last_read_id) VALUES(?,?,?,?,?)').run(channel.id,req.user.id,role,now(),channel.last_msg_id);
      return !!result.changes;
    });
    audit(req.user.id,req.ip,'admin_channel_join',{chatId:c.id,communityId:community.id,private:!c.username,joined});
    emitToUser(req.user.id,'community',serializeCommunity(community,req.user.id));
    for(const channel of q('SELECT id FROM chats WHERE community_id=?').all(community.id))pushChat(channel.id);
    return res.json({ok:true,url:'/?chat='+c.id,communityId:community.id});
  }
  const result = q("INSERT OR IGNORE INTO chat_members (chat_id,user_id,role,joined_at,last_read_id) VALUES (?,?,'member',?,?)").run(c.id,req.user.id,now(),c.last_msg_id);
  audit(req.user.id,req.ip,'admin_channel_join',{chatId:c.id,private:!c.username,joined:!!result.changes});
  pushChat(c.id);
  res.json({ok:true,url:'/?chat='+c.id});
});

admin.post('/channels/:id/verify', (req, res) => {
  const c = anyChannel(req, res);
  if (!c) return;
  const v = req.body?.verified ? 1 : 0;
  const current = c.checkmark_level;
  const level = req.body?.level;
  if (level !== undefined && (!v || level !== current + 1 || level > CHECKMARK_LEVELS.length)) {
    return res.status(409).json({ error: 'checkmark_unavailable' });
  }
  const nextLevel = v ? (level ?? current) : 0;
  const updated = q('UPDATE chats SET verified = ?, checkmark_level = ?, verify_requested = 0 WHERE id = ? AND checkmark_level = ?')
    .run(v, nextLevel, c.id, current);
  if (!updated.changes) return res.status(409).json({ error: 'checkmark_unavailable' });
  audit(req.user.id, req.ip, v ? 'admin_channel_verify' : 'admin_channel_unverify', { chatId: c.id, username: c.username, level: nextLevel });
  pushChat(c.id);
  if (v && !c.verified && c.owner_id) notifyOwner(c.owner_id, `✅ Ваш канал «${c.title}» прошёл верификацию и получил галочку!`);
  res.json({ ok: true });
});

admin.post('/channels/:id/reject', (req, res) => {
  const c = anyChannel(req, res);
  if (!c) return;
  q('UPDATE chats SET verify_requested = 0 WHERE id = ?').run(c.id);
  audit(req.user.id, req.ip, 'admin_channel_reject', { chatId: c.id, username: c.username });
  pushChat(c.id);
  if (c.owner_id) notifyOwner(c.owner_id, `Заявка на верификацию канала «${c.title}» отклонена. Вы можете подать её позже.`);
  res.json({ ok: true });
});

admin.delete('/channels/:id', (req, res) => {
  const c = anyChannel(req, res);
  if (!c) return;
  deleteChat(c.id);
  audit(req.user.id, req.ip, 'admin_channel_delete', { chatId: c.id, username: c.username });
  res.json({ ok: true });
});

/** Personal note from the official account. */
function notifyOwner(userId, text) {
  const off = officialUser();
  postMessage(ensurePrivateChat(off.id, userId), off.id, { kind: 'text', text });
}

/** Rough device info from a User-Agent string. */
function deviceInfo(ua = '') {
  const tablet = /iPad|Tablet|SM-T|Tab\b/i.test(ua) || (/Android/.test(ua) && !/Mobile/.test(ua));
  const mobile = !tablet && /Mobi|iPhone|Android/i.test(ua);
  const os = /Android ([\d.]+)/.test(ua) ? `Android ${RegExp.$1}` : /iPhone|iPad/.test(ua) ? 'iOS' : /Windows NT 10/.test(ua) ? 'Windows 10/11'
    : /Windows/.test(ua) ? 'Windows' : /Mac OS X/.test(ua) ? 'macOS' : /CrOS/.test(ua) ? 'ChromeOS' : /Linux/.test(ua) ? 'Linux' : 'Неизвестно';
  const browser = /YaBrowser/.test(ua) ? 'Яндекс Браузер' : /Edg\//.test(ua) ? 'Edge' : /OPR\//.test(ua) ? 'Opera' : /SamsungBrowser/.test(ua) ? 'Samsung Internet'
    : /Firefox\//.test(ua) ? 'Firefox' : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : 'Браузер';
  return { kind: tablet ? 'tablet' : mobile ? 'mobile' : 'desktop', os, browser };
}

admin.get('/sessions', (req, res) => {
  const rows = q(`SELECT s.id, s.user_id, s.created_at, s.last_used, s.user_agent, s.ip, u.username, u.name
                  FROM sessions s JOIN users u ON u.id = s.user_id ORDER BY s.last_used DESC LIMIT 500`).all();
  const sessions = rows.map((s) => ({
    id: s.id, userId: s.user_id, username: s.username, name: s.name, ip: s.ip, createdAt: s.created_at, lastUsed: s.last_used,
    online: sessionOnline(s.id), ...deviceInfo(s.user_agent),
  }));
  const summary = { desktop: 0, mobile: 0, tablet: 0 };
  for (const s of sessions) if (s.online) summary[s.kind] += 1;
  res.json({ sessions, summary });
});

admin.delete('/sessions/:id', (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isSafeInteger(id) || id === req.session.id) return res.status(400).json({ error: 'bad_session' });
  const s = q('SELECT * FROM sessions WHERE id = ?').get(id);
  if (!s) return res.status(404).json({ error: 'not_found' });
  q('DELETE FROM sessions WHERE id = ?').run(id);
  disconnectSession(id);
  audit(req.user.id, req.ip, 'admin_kill_session', { sessionId: id, userId: s.user_id });
  res.json({ ok: true });
});

// ---------- subscriptions ----------

admin.post('/users/:id/subscription', (req, res) => {
  const u = anyUser(req, res);
  if (!u) return;
  const plan = req.body?.plan ? planById(req.body.plan) : null;
  if (req.body?.plan && !plan) return res.status(400).json({ error: 'bad_plan' });
  if (!plan) {
    q('UPDATE users SET sub_tier = NULL, sub_until = 0 WHERE id = ?').run(u.id);
    audit(req.user.id, req.ip, 'admin_sub_remove', { userId: u.id, username: u.username });
  } else {
    const months = Math.min(Math.max(Math.trunc(Number(req.body?.months) || 1), 1), 36);
    // Extend if the same plan is still active, otherwise start from now.
    const base = u.sub_tier === plan.id && u.sub_until > now() ? u.sub_until : now();
    const until = base + months * 30 * 864e5;
    q('UPDATE users SET sub_tier = ?, sub_until = ? WHERE id = ?').run(plan.id, until, u.id);
    audit(req.user.id, req.ip, 'admin_sub_grant', { userId: u.id, username: u.username, plan: plan.id, months });
    const date = new Date(until).toLocaleDateString('ru-RU');
    const off = officialUser();
    postMessage(ensurePrivateChat(off.id, u.id), off.id, { kind: 'text', text: `${plan.emoji} Подписка ${plan.name} активирована до ${date}. Спасибо за поддержку!` });
  }
  pushMe(u.id);
  res.json({ ok: true });
});

admin.get('/settings', (req, res) => {
  const seller = sellerUser();
  res.json({ seller: seller ? { id: seller.id, username: seller.username, name: seller.name } : null, sellerUsername: kvGet('seller_username') || '' });
});

admin.post('/settings', (req, res) => {
  const name = String(req.body?.sellerUsername || '').replace(/^@/, '').trim();
  if (name && !q('SELECT 1 FROM users WHERE username = ?').get(name)) return res.status(400).json({ error: 'user_not_found' });
  kvSet('seller_username', name);
  audit(req.user.id, req.ip, 'admin_settings', { sellerUsername: name });
  res.json({ ok: true });
});

admin.get('/audit', (req, res) => {
  const rows = q(`SELECT a.*, u.username FROM audit_log a LEFT JOIN users u ON u.id = a.user_id
                  ORDER BY a.id DESC LIMIT 200`).all();
  res.json({ entries: rows.map((r) => ({ id: r.id, at: r.at, username: r.username, ip: r.ip, action: r.action, details: r.details })) });
});

admin.post('/vacuum', (req, res) => {
  q('DELETE FROM sessions WHERE expires_at < ?').run(now());
  q('DELETE FROM audit_log WHERE at < ?').run(now() - 180 * 864e5);
  db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
  audit(req.user.id, req.ip, 'admin_vacuum');
  res.json({ ok: true });
});

registerTeamAdmin(admin);
registerBetaAdmin(admin);
registerCloudInviteAdmin(admin);
registerRewardsAdmin(admin, { pushMe, broadcastUser: broadcastProfile, notify: (...a) => notifyOwner(...a) });
registerAdminPro(admin, { targetUser, anyUser, deviceInfo, notifyOwner, protectedIps });
