import { registerHoliday } from './holiday.js';
import { registerSteam } from './steam.js';
import { cloudGrant, cloudRedeemLimiter, redeemCloudInvite } from './beyond/cloud-invites.js';
import { beyondSchemaReady } from './beyond/migrations.js';
import { registerBeyond } from './beyond/routes.js';
import {registerBigUpdate,pollView,communityLabels} from './big-update.js';
import {betaGrant} from './beta.js';
import {registerTeamApi} from './team-recruitment.js';
import {registerMultiAccounts} from './multi-accounts.js';
import {assertAccountCapacity} from './auth.js';
import {RELEASE_NEWS} from './release-news.js';
import {ensureNewsChannel} from './news-channel.js';
import {registerAccountLifecycle,newRecoveryCode,recoveryDigest} from './account-lifecycle.js';
import {loginRequests} from './desktop-login.js';
import {planLimits} from '../public/js/subscription-limits.js';
import {registerPaidReactions,paidSummary} from './paid-reactions.js';
import {limitedStock,nextMemeEdition,recordMemeEdition,giftEdition} from './limited-gifts.js';
import './scam.js';
import {registerPostcards} from './postcards.js';
import {registerCollectibles,selectedCollectible,profileGiftInventory,visibleGiftCount} from './collectibles.js';
import {registerStudio,subscribed,animatedAllowed} from './studio.js';
import {registerModerator,isModerator} from './moderator.js';
import {registerFamily,familyPolicy} from './family.js';
import express from 'express';
import rateLimit from 'express-rate-limit';
import { config } from './config.js';
import { db, q, tx, now, audit, blockedBetween, kvGet, kvSet } from './db.js';
import {
  verifyGoogleCredential, upsertUser, createSession, destroySession,
  requireAuth, requireAccountSession, requireProfile, isAdminUser, hashPassword, verifyPassword, createLocalUser, sessionFromCookie,
} from './auth.js';
import {
  isValidSticker, giftById, stickerInfo, SUPPORTER_OFFER, PLANS, planById, FREE_FILE_MB, isDangerousFile, fileExt,
} from '../public/js/catalog.js';
import { upload, uploadFile, saveImage, saveFile, saveVoice, saveVideo, copyMedia, deleteMediaFile, safeFileName } from './media.js';
import { sendPush, saveSubscription, removeSubscription, vapidPublicKey } from './push.js';
import crypto from 'node:crypto';
import fs from 'node:fs';
import { getPrefs, cleanPrefs, PROFILE_COLORS } from './prefs.js';
import { isOnline, emitToUser, emitToUsers, emitToChat, memberIds, disconnectUser, disconnectSession, setCallHooks } from './realtime.js';
import { setGroupCallHooks, activeRoomForChat, kickFromChatCall } from './groupcalls.js';
import { registerStickers, customSticker, stickerExtra } from './stickers.js';
import { registerBots, setDevBotBridge, onNewMessage, isBotUser } from './bots.js';
import { registerCommunities, communityRole } from './communities.js';
import { registerFeatures } from './features.js';
import { registerWorkspace } from './workspace.js';
import { registerSurprises } from './surprises.js';
import { registerGames } from './games.js';
import { registerSocial } from './social.js';
import { registerProfiles, profileView } from './profiles.js';
import { registerDuels, refundDuel } from './duels.js';
import { registerAnon } from './anon.js';
import { registerRewards, hasSupporter, selectedProfileBadge } from './rewards.js';
import { trackStreak, streakFor, restoreStreak, offerStreak, setOfferMessage, answerStreak, stopStreak } from './streaks.js';
import { publicPlatform, platform, featureGate, filterText, moderationError, registerReports } from './moderation.js';

export const api = express.Router();

const USERNAME_RE = /^[a-zA-Z][a-zA-Z0-9_]{4,31}$/;
const RESERVED = new Set(['admin', 'administrator', 'support', 'limoninior', 'limochat', 'system', 'root', 'moderator', 'official', 'settings']);
const MAX_TEXT = 4096;
const PAGE = 50;
export const OFFICIAL_SUB = 'system:limoninior';

/** Users and channels share one @username namespace (like Telegram). */
function usernameOwner(name) {
  const u = q('SELECT id FROM users WHERE username = ?').get(name);
  if (u) return { kind: 'user', id: u.id };
  const c = q('SELECT id FROM chats WHERE username = ?').get(name);
  return c ? { kind: 'chat', id: c.id } : null;
}

const clean = (s, max) => String(s ?? '').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '').trim().slice(0, max);
const int = (v) => {
  const n = Number(v);
  return Number.isSafeInteger(n) && n > 0 ? n : null;
};
const bad = (res, error, status = 400) => res.status(status).json({ error });
/** Login refused: tell the person why and for how long. */
const banned = (res, u) => res.status(403).json({ error: 'banned', reason: u.ban_reason || null, until: u.banned_until || 0 });
const mediaUrl = (name) => (name ? `/media/${name}` : null);

// ---------- serializers ----------

export function publicUser(u) {
  if (!u) return null;
  const bot = isBotUser(u);
  const hidden = bot || getPrefs(u).lastSeen === 'nobody';
  return {
    id: u.id,
    username: u.username,
    name: u.name,
    bio: u.bio,
    avatar: mediaUrl(u.avatar),
    online: hidden ? false : isOnline(u.id),
    lastSeen: hidden ? null : u.last_seen,
    lastSeenHidden: hidden,
    profileColor: u.profile_color || null,
    createdAt: u.created_at,
    verified: !!u.verified,
    checkmarkLevel: u.tap_check_level || 0,
    scam:!!u.scam,scamReason:u.scam_reason||null,
    role: u.shown_role || null,
    profileBadge:selectedProfileBadge(u.id),
    supporter: hasSupporter(u.id),
    collectible: selectedCollectible(u.id),
    px: profileView(u),
    official: u.google_sub === OFFICIAL_SUB,
    bot,
    sub: activePlan(u)?.id || null,
    giftsCount: visibleGiftCount(u.id),
  };
}

/** The user's active subscription plan, or null. */
export function activePlan(u) {
  return u?.sub_tier && u.sub_until > now() ? planById(u.sub_tier) : null;
}
const fileLimitMB = (u) => activePlan(u)?.fileMB || FREE_FILE_MB;

export function meUser(u) {
  if (u.password_change_required) return { id: u.id, username: u.username, name: u.name, needsPasswordChange: true, passwordSetup: !u.password_hash };
  return {
    ...publicUser(u),
    online: true,
    lastSeen: u.last_seen,
    prefs: getPrefs(u),
    email: u.email,
    isAdmin: isAdminUser(u),
    isModerator: isModerator(u.id),
    betaAccess: !!betaGrant(null,u.id),
    needsProfile: !u.username,
    coins: u.coins,
    hasPassword: !!u.password_hash,
    hasGoogle: !String(u.google_sub).startsWith('local:'),
    subUntil: activePlan(u) ? u.sub_until : 0,
    fileLimitMB: fileLimitMB(u),
  };
}

export function reactionSummary(messageId) {
  const rows = q('SELECT emoji, COUNT(*) AS n FROM reactions WHERE message_id = ? GROUP BY emoji ORDER BY n DESC, MIN(created_at)').all(messageId);
  return rows.map((r) => ({ emoji: r.emoji, count: r.n }));
}

function serializeMessage(m, viewerId = null) {
  if (!m) return null;
  let reply = null;
  if (m.reply_to) {
    const r = q('SELECT id, sender_id, kind, text FROM messages WHERE id = ? AND chat_id = ?').get(m.reply_to, m.chat_id);
    reply = r ? { id: r.id, senderId: r.sender_id, kind: r.kind, text: r.text.slice(0, 200) } : { id: m.reply_to, deleted: true };
  }
  return {
    id: m.id,
    chatId: m.chat_id,
    senderId: m.sender_id,
    senderAdmin: m.kind === 'file' && !!m.sender_id ? isAdminUser(q('SELECT * FROM users WHERE id=?').get(m.sender_id)) : undefined,
    kind: m.kind,
    text: m.text,
    file: mediaUrl(m.file),
    width: m.width,
    height: m.height,
    replyTo: reply,
    ...(m.kind==='poll'?{poll:pollView(m.id,viewerId)}:{}),
    createdAt: m.created_at,
    editedAt: m.edited_at,
    extra: m.extra ? JSON.parse(m.extra) : null,
    views: m.views,
    reactions: reactionSummary(m.id),
    paidLemons: paidSummary(m.id),
    myReaction: viewerId ? q('SELECT emoji FROM reactions WHERE message_id = ? AND user_id = ?').get(m.id, viewerId)?.emoji || null : null,
    comments: q('SELECT COUNT(*) AS n FROM post_comments WHERE post_id = ?').get(m.id).n,
  };
}

/** Public card of a channel (also shown to non-subscribers). */
export function channelPublic(c) {
  return {
    id: c.id,
    type: 'channel',
    title: c.title,
    avatar: mediaUrl(c.avatar),
    username: c.username,
    description: c.description,
    verified: !!c.verified,
    checkmarkLevel: c.checkmark_level || 0,
    scam:!!c.scam,scamReason:c.scam_reason||null,
    isPrivate: !c.username,
    membersCount: q('SELECT COUNT(*) AS n FROM chat_members WHERE chat_id = ?').get(c.id).n,
  };
}

const newInviteToken = () => crypto.randomBytes(12).toString('base64url');

function chatForUser(chatId, userId) {
  const c = q(`SELECT c.*, cm.last_read_id, cm.role, cm.muted, cm.pinned_at FROM chats c
               JOIN chat_members cm ON cm.chat_id = c.id AND cm.user_id = ?
               WHERE c.id = ?`).get(userId, chatId);
  if (!c) return null;
  const last = c.last_msg_id ? q('SELECT * FROM messages WHERE id = ?').get(c.last_msg_id) : null;
  const pinnedMsg = c.pinned_msg_id ? serializeMessage(q('SELECT * FROM messages WHERE id = ? AND chat_id = ?').get(c.pinned_msg_id, chatId)) : null;
  const common = { pinnedAt: c.pinned_at || 0, pinnedMessage: pinnedMsg, communityId: c.community_id || null, ckind: c.community_id ? c.ckind || 'text' : undefined };
  const unread = q('SELECT COUNT(*) AS n FROM messages WHERE chat_id = ? AND id > ? AND (sender_id IS NULL OR sender_id != ?)')
    .get(chatId, c.last_read_id, userId).n;
  if (c.type === 'channel') {
    return {
      ...channelPublic(c),
      ...common,
      role: c.role,
      ownerId: c.owner_id,
      canPost: c.role === 'owner' || c.role === 'admin',
      verifyRequested: c.role === 'owner' ? !!c.verify_requested : undefined,
      groupCall: activeRoomForChat(c.id),
      inviteToken: c.role === 'owner' || c.role === 'admin' ? c.invite_token || null : undefined,
      muted: !!c.muted,
      lastMessage: serializeMessage(last),
      unread,
      lastReadId: c.last_read_id,
      peerReadId: 0,
      createdAt: c.created_at,
    };
  }
  const others = q(`SELECT u.*, cm.last_read_id AS read_id FROM chat_members cm JOIN users u ON u.id = cm.user_id
                    WHERE cm.chat_id = ? AND cm.user_id != ?`).all(chatId, userId);
  const peer = c.type === 'private' ? others[0] : null;
  return {
    id: c.id,
    type: c.type,
    title: c.type === 'group' ? c.title : c.type === 'saved' ? 'Избранное' : peer?.name || 'Удалённый аккаунт',
    avatar: c.type === 'group' ? mediaUrl(c.avatar) : peer ? mediaUrl(peer.avatar) : null,
    peer: peer ? publicUser(peer) : null,
    blocked: peer ? blockedBetween(userId, peer.id) : null,
    streak: peer && isHuman(peer) ? streakFor(c.id, userId, peer.id) : null,
    groupCall: c.type === 'group' ? activeRoomForChat(c.id) : null,
    ...common,
    membersCount: others.length + 1,
    role: c.role,
    ownerId: c.owner_id,
    canPost: true,
    muted: !!c.muted,
    lastMessage: serializeMessage(last),
    unread,
    lastReadId: c.last_read_id,
    peerReadId: c.type === 'saved' ? c.last_msg_id : others.reduce((mx, o) => Math.max(mx, o.read_id), 0),
    createdAt: c.created_at,
  };
}

function isMember(chatId, userId) {
  return !!q('SELECT 1 FROM chat_members WHERE chat_id = ? AND user_id = ?').get(chatId, userId);
}

/** Push fresh chat state to every member (each gets their own view). */
export function pushChat(chatId) {
  for (const uid of memberIds(chatId)) if(!q('SELECT hidden_at FROM chat_members WHERE chat_id=? AND user_id=?').get(chatId,uid)?.hidden_at)emitToUser(uid, 'chat', chatForUser(chatId, uid));
}

function insertMessage(chatId, senderId, fields) {
  if(/\[e:\d+\]/.test(fields.text||'')){const sender=q('SELECT * FROM users WHERE id=?').get(senderId);if(sender?.google_sub!=='bot:sticker-studio'&&!subscribed(sender))throw Object.assign(new Error('subscription_required'),{status:403});for(const token of fields.text.matchAll(/\[e:(\d+)\]/g)){const emoji=q('SELECT animated FROM custom_emojis WHERE id=?').get(Number(token[1]));if(sender?.google_sub!=='bot:sticker-studio'&&(!emoji||emoji.animated&&!animatedAllowed(sender)))throw Object.assign(new Error('subscription_required'),{status:403});}}
  const t = now();
  const r = q(`INSERT INTO messages (chat_id, sender_id, kind, text, file, width, height, reply_to, created_at, extra)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(chatId, senderId, fields.kind || 'text', senderId && fields.kind !== 'system' ? filterText(fields.text || '') : fields.text || '', fields.file || null,
      fields.width || null, fields.height || null, fields.replyTo || null, t, fields.extra ? JSON.stringify(fields.extra) : null);
  const id = Number(r.lastInsertRowid);
  q('UPDATE chats SET last_msg_id = ? WHERE id = ?').run(id, chatId);
  q('UPDATE chat_members SET hidden_at=0 WHERE chat_id=?').run(chatId);
  if (senderId) q('UPDATE chat_members SET last_read_id = ? WHERE chat_id = ? AND user_id = ?').run(id, chatId, senderId);
  return q('SELECT * FROM messages WHERE id = ?').get(id);
}

function pushText(m) {
  if (m.kind === 'image') return m.text ? `🖼 ${m.text}` : '🖼 Фото';
  if (m.kind === 'sticker') return `${stickerInfo(m.text)?.emoji || JSON.parse(m.extra || '{}').emoji || '🍋'} Стикер`;
  if (m.kind === 'gift') return '🎁 Подарок';
  if (m.kind === 'file') return `📎 ${JSON.parse(m.extra || '{}').name || 'Файл'}`;
  if (m.kind === 'call') return '📞 Звонок';
  if (m.kind === 'voice') return '🎤 Голосовое сообщение';
  if (m.kind === 'circle') return '⭕ Видеосообщение';
  if (m.kind === 'duel') return `⚔️ Вызов: ${m.text}`;
  if (m.kind === 'surprise') return JSON.parse(m.extra || '{}').mode === 'catch' ? '🍋 Поймай лимон — интерактивное послание' : '🍋 Лимонный сюрприз — сотри обложку';
  if (m.kind === 'capsule') return '🔒 Капсула времени';
  if (m.kind === 'streak_offer') return '🔥 Предлагает растить огонёк';
  if (m.kind === 'dice') return `${JSON.parse(m.extra || '{}').emoji || '🎲'} Мини-игра`;
  if (m.kind === 'wheel') return `🎡 ${m.text}`;
  if (m.kind === 'theme') return `🎨 Тема «${JSON.parse(m.extra || '{}').theme?.name || ''}»`;
  if (m.kind === 'gcall') return JSON.parse(m.extra || '{}').live ? '🔴 Прямой эфир' : '📞 Групповой звонок';
  return m.text.slice(0, 200);
}

const plural = (n, one, few, many) => {
  const a = Math.abs(n) % 100, b = a % 10;
  return a > 10 && a < 20 ? many : b === 1 ? one : b >= 2 && b <= 4 ? few : many;
};
const isHuman = (u) => !!u && !/^(bot|system):/.test(String(u.google_sub));

/** Private chat between two people: count the daily streak; returns a milestone (or 0). */
function streakStep(chatId, msg) {
  if (!msg.sender_id || ['system', 'call'].includes(msg.kind)) return 0;
  const c = q('SELECT type FROM chats WHERE id = ?').get(chatId);
  if (c?.type !== 'private') return 0;
  const people = q('SELECT u.* FROM chat_members cm JOIN users u ON u.id = cm.user_id WHERE cm.chat_id = ?').all(chatId);
  if (people.length !== 2 || !people.every(isHuman)) return 0;
  return trackStreak(chatId, msg.sender_id);
}

export function broadcastNewMessage(chatId, msg) {
  let milestone = 0;
  try { milestone = streakStep(chatId, msg); } catch (e) { console.error('streak', e); }
  if (milestone) setTimeout(() => postMessage(chatId, null, { kind: 'system', text: `🔥 ${milestone} ${plural(milestone, 'день', 'дня', 'дней')} подряд! Огонёк горит — не дайте ему погаснуть`, extra: { streak: milestone } }), 0);
  const payload = serializeMessage(msg);
  try { onNewMessage(chatId, msg); } catch (e) { console.error('bot update', e); }
  const members = memberIds(chatId);
  for (const uid of members) {
    emitToUser(uid, 'message', { message: payload, chat: chatForUser(chatId, uid) });
  }
  // Web push for people who are offline right now (and haven't muted the chat).
  const transferNotice=msg.kind==='system'&&msg.extra?JSON.parse(msg.extra).collectibleTransfer:null;
  if (msg.kind !== 'system'||transferNotice) {
    const chat = q('SELECT * FROM chats WHERE id = ?').get(chatId);
    const prefKey = chat.type === 'group' ? 'notifyGroups' : chat.type === 'channel' ? 'notifyChannels' : 'notifyPrivate';
    const rows = q(`SELECT cm.user_id, u.prefs FROM chat_members cm JOIN users u ON u.id = cm.user_id
                    WHERE cm.chat_id = ? AND cm.muted = 0`).all(chatId)
      .filter((r) => r.user_id !== msg.sender_id && r.user_id !== transferNotice?.actorId && getPrefs(r)[prefKey]);
    if (rows.length) {
      const sender = msg.sender_id ? q('SELECT name FROM users WHERE id = ?').get(msg.sender_id) : null;
      const title = chat.type === 'private' || chat.type === 'saved' ? sender?.name || 'Limochat' : chat.title;
      const body = chat.type === 'group' && sender ? `${sender.name}: ${pushText(msg)}` : pushText(msg);
      const withPreview = rows.filter((r) => getPrefs(r).pushPreview).map((r) => r.user_id);
      const noPreview = rows.filter((r) => !getPrefs(r).pushPreview).map((r) => r.user_id);
      sendPush(withPreview, { type: 'message', chatId, title, body, tag: `chat${chatId}` });
      sendPush(noPreview, { type: 'message', chatId, title: 'Limochat', body: 'Новое сообщение', tag: `chat${chatId}` });
    }
  }
  return payload;
}

const systemMessage = (chatId, text) => broadcastNewMessage(chatId, insertMessage(chatId, null, { kind: 'system', text }));

/** Get or create the private chat between two users (or "saved" when a === b). */
export function ensurePrivateChat(a, b) {
  const saved = a === b;
  const key = saved ? `saved:${a}` : `${Math.min(a, b)}:${Math.max(a, b)}`;
  const c = q('SELECT id FROM chats WHERE pair_key = ?').get(key);
  if (c) { q('UPDATE chat_members SET hidden_at=0 WHERE chat_id=? AND user_id=?').run(c.id,a);return c.id; }
  return tx(() => {
    const r = q('INSERT INTO chats (type, pair_key, created_at) VALUES (?, ?, ?)').run(saved ? 'saved' : 'private', key, now());
    const id = Number(r.lastInsertRowid);
    q("INSERT INTO chat_members (chat_id, user_id, role, joined_at) VALUES (?, ?, 'owner', ?)").run(id, a, now());
    if (!saved) q('INSERT INTO chat_members (chat_id, user_id, joined_at) VALUES (?, ?, ?)').run(id, b, now());
    return id;
  });
}

/** Insert a message from `senderId` into `chatId` and push it to every member. */
export function postMessage(chatId, senderId, fields) {
  return broadcastNewMessage(chatId, insertMessage(chatId, senderId, fields));
}

export function pushMe(userId) {
  const u = q('SELECT * FROM users WHERE id = ?').get(userId);
  if (u) emitToUser(userId, 'me', meUser(u));
}

// ---------- rate limits ----------

registerAccountLifecycle(api,{publicUser,onRevoke:uid=>desktopLogins.revoke(uid)});

const authLimiter = rateLimit({ windowMs: 15 * 60_000, limit: 30, standardHeaders: 'draft-7', legacyHeaders: false });
const sendLimiter = rateLimit({
  windowMs: 10_000, limit: 30, standardHeaders: 'draft-7', legacyHeaders: false,
  keyGenerator: (req) => `u${req.user?.id}`,
});
const uploadLimiter = rateLimit({
  windowMs: 60_000, limit: 20, standardHeaders: 'draft-7', legacyHeaders: false,
  keyGenerator: (req) => `u${req.user?.id}`,
});
const searchLimiter = rateLimit({
  windowMs: 60_000, limit: 60, standardHeaders: 'draft-7', legacyHeaders: false,
  keyGenerator: (req) => `u${req.user?.id}`,
});

// ---------- auth ----------

registerTeamApi(api,{publicUser,ensurePrivateChat,postMessage});
api.get('/partners/contact', (req, res) => res.json({ username: sellerUser()?.username || null }));

api.get('/config', (_req, res) => {
  const platform = publicPlatform();
  const beyond = config.beyond;
  const novaPublic = !beyond.disabled && beyond.schemaEnabled && !beyond.betaOnly &&
    beyond.percent === 100 && platform.features.limo_hub_enabled === true && beyondSchemaReady(db);
  res.json({ googleClientId: config.googleClientId, devLogin: config.devLogin, passwordLogin: true,
    version: config.version, clientBuild: config.clientBuild, platform, novaPublic, novaPaused: config.novaPaused });
});

// ---------- username + password accounts ----------

const registerLimiter = rateLimit({ windowMs: 60 * 60_000, limit: 10, standardHeaders: 'draft-7', legacyHeaders: false });
const failedLogins = new Map(); // username -> { n, until }

function checkUsername(username) {
  if (!USERNAME_RE.test(username)) return 'bad_username';
  if (RESERVED.has(username.toLowerCase())) return 'username_taken';
  // Admin rights come from ADMIN_USERNAMES: nobody else may take those names.
  if (config.adminUsernames.includes(username.toLowerCase())) return 'username_taken';
  if (usernameOwner(username)) return 'username_taken';
  return null;
}
const passwordError = (pw) => (typeof pw !== 'string' || pw.length < 8 ? 'weak_password' : pw.length > 128 ? 'bad_password' : null);

api.post('/auth/register', registerLimiter, async (req, res) => {
  assertAccountCapacity(req);
  const username = String(req.body?.username || '').replace(/^@/, '');
  const name = clean(req.body?.name, 64);
  const password = req.body?.password;
  if (!platform().registration) return bad(res, 'registration_closed', 403);
  const err = checkUsername(username) || (!name && 'bad_name') || passwordError(password);
  if (err) return bad(res, err);
  const passwordHash = await hashPassword(password);
  let user;
  try {
    user = createLocalUser({ username, name, passwordHash });
  } catch {
    return bad(res, 'username_taken');
  }
  createSession(res, req, user.id);
  audit(user.id, req.ip, 'register');
  const recoveryCode=newRecoveryCode();
  q('UPDATE users SET recovery_hash=? WHERE id=?').run(recoveryDigest(recoveryCode),user.id);
  res.set('Cache-Control','no-store').json({ user: meUser(user), recoveryCode });
});

api.post('/auth/login', authLimiter, async (req, res) => {
  const username = String(req.body?.username || '').replace(/^@/, '').slice(0, 32);
  const password = String(req.body?.password || '').slice(0, 128);
  const key = username.toLowerCase();
  const f = failedLogins.get(key);
  if (f && f.until > now()) return bad(res, 'too_many_attempts', 429);
  const user = username ? q('SELECT * FROM users WHERE username = ?').get(username) : null;
  const ok = await verifyPassword(password, user?.password_hash);
  if (!ok || !user) {
    // Count failures within a 15-minute window; an expired lock starts from zero.
    const fresh = !f || (f.until && f.until <= now()) || now() - (f.at || 0) > 15 * 60_000;
    const n = (fresh ? 0 : f.n) + 1;
    failedLogins.set(key, { n, at: now(), until: n >= 8 ? now() + 15 * 60_000 : 0 });
    if (failedLogins.size > 10_000) for (const [k, v] of failedLogins) if (!v.until || v.until < now()) failedLogins.delete(k);
    audit(user?.id, req.ip, 'login_failed', `password @${username}`);
    return bad(res, 'bad_login', 401);
  }
  const freshUser = q('SELECT * FROM users WHERE id = ?').get(user.id);
  if (!freshUser || freshUser.deleted_at || freshUser.password_hash !== user.password_hash) return bad(res, 'bad_login', 401);
  failedLogins.delete(key);
  if (freshUser.banned) return banned(res, freshUser);
  createSession(res, req, freshUser.id);
  announceSignIn(freshUser.id, 'Вход по паролю');
  audit(freshUser.id, req.ip, 'login', 'password');
  res.json({ user: meUser(freshUser) });
});

const desktopLogins=loginRequests();
export function revokePasswordResetAccess(userId, username) {
  desktopLogins.revoke(userId);
  if (username) failedLogins.delete(username.toLowerCase());
  disconnectUser(userId);
}
api.post('/auth/desktop/start',authLimiter,(req,res)=>{
  if(!config.googleClientId)return bad(res,'unavailable',503);
  try{res.set('Cache-Control','no-store').json(desktopLogins.create());}catch{return bad(res,'busy',503);}
});
api.post('/auth/desktop/approve',requireAuth,authLimiter,(req,res)=>{
  if(req.session.auth_method!=='google'||req.session.created_at<=now()-300000)return bad(res,'recent_login_required',403);
  if(!desktopLogins.approve(req.body?.id,req.body?.approve,req.user.id))return bad(res,'expired',410);
  res.set('Cache-Control','no-store').json({ok:true});
});
const desktopPollLimiter=rateLimit({windowMs:60000,limit:100,standardHeaders:'draft-7',legacyHeaders:false});
api.post('/auth/desktop/poll',desktopPollLimiter,(req,res)=>{
  res.set('Cache-Control','no-store');
  const result=desktopLogins.consume(req.body?.id,req.body?.poll);
  if(result.invalid)return bad(res,'expired',410);
  if(result.pending)return res.json({pending:true});
  const user=q('SELECT * FROM users WHERE id = ?').get(result.userId);
  if(!user||user.banned)return bad(res,'unavailable',403);
  createSession(res,req,user.id,'google');audit(user.id,req.ip,'login','desktop browser confirmation');
  announceSignIn(user.id, 'Вход в Desktop через Google');
  res.json({user:meUser(user)});
});

api.post('/auth/google', authLimiter, async (req, res) => {
  const credential = req.body?.credential;
  if (typeof credential !== 'string' || credential.length > 4096) return bad(res, 'bad_credential');
  let identity;
  try {
    identity = await verifyGoogleCredential(credential);
  } catch {
    audit(null, req.ip, 'login_failed', 'google token rejected');
    return bad(res, 'bad_credential', 401);
  }
  if (!platform().registration && !q('SELECT 1 FROM users WHERE google_sub = ?').get(identity.sub)) return bad(res, 'registration_closed', 403);
  const user = upsertUser(identity);
  if (user.banned) {
    audit(user.id, req.ip, 'login_banned');
    return banned(res, user);
  }
  createSession(res, req, user.id, 'google');
  announceSignIn(user.id, 'Вход через Google');
  audit(user.id, req.ip, 'login');
  res.json({ user: meUser(user) });
});

if (config.devLogin) {
  // Local development only: sign in with any name. Disabled when NODE_ENV=production.
  api.post('/auth/dev', authLimiter, (req, res) => {
    const name = clean(req.body?.name, 32).toLowerCase().replace(/[^a-z0-9_]/g, '');
    if (!name) return bad(res, 'bad_name');
    if (!platform().registration && !q('SELECT 1 FROM users WHERE google_sub = ?').get(`dev:${name}`)) return bad(res, 'registration_closed', 403);
    const user = upsertUser({ sub: `dev:${name}`, email: `${name}@dev.local`, name, picture: null });
    if (user.banned) return banned(res, user);
    createSession(res, req, user.id);
    res.json({ user: meUser(user) });
  });
}

api.post('/auth/logout', requireAccountSession, (req, res) => {
  disconnectSession(req.session.id);
  destroySession(res, req.session.id);
  res.json({ ok: true });
});

registerMultiAccounts(api,{meUser,disconnectSession});

// ---------- profile ----------

api.get('/me', requireAccountSession, (req, res) => res.json({ user: meUser(req.user) }));


const checkLimiter = rateLimit({ windowMs: 60_000, limit: 60, standardHeaders: 'draft-7', legacyHeaders: false });
// Works signed-out too (registration form).
api.get('/username-check', checkLimiter, (req, res) => {
  const me = sessionFromCookie(req.headers.cookie)?.user;
  const u = String(req.query.u || '');
  if (!USERNAME_RE.test(u)) return res.json({ ok: false, reason: 'format' });
  if (RESERVED.has(u.toLowerCase())) return res.json({ ok: false, reason: 'taken' });
  const owner = usernameOwner(u);
  const exceptChat = Number(req.query.chat) || 0;
  const taken = owner && !(owner.kind === 'user' && owner.id === me?.id) && !(owner.kind === 'chat' && owner.id === exceptChat);
  res.json({ ok: !taken, reason: taken ? 'taken' : null });
});

api.get('/me/year-recap', requireAuth, (req, res) => {
  const offset = 3 * 3600_000;
  const time = now();
  const year = new Date(time + offset).getUTCFullYear();
  const start = Date.UTC(year, 0, 1) - offset;
  const end = Math.min(time + 1, Date.UTC(year + 1, 0, 1) - offset);
  const stats = q(`SELECT COUNT(*) AS messages, COUNT(DISTINCT chat_id) AS chats,
    COUNT(DISTINCT date((created_at + ?) / 1000, 'unixepoch')) AS days,
    COUNT(CASE WHEN kind = 'image' THEN 1 END) AS photos,
    COUNT(CASE WHEN kind = 'voice' THEN 1 END) AS voice,
    AVG(CASE WHEN kind = 'text' THEN length(text) END) AS averageLength
    FROM messages WHERE sender_id = ? AND created_at >= ? AND created_at < ?
    AND kind NOT IN ('system', 'gcall')`).get(offset, req.user.id, start, end);
  res.set('Cache-Control', 'private, no-store');
  const top = q(`SELECT COUNT(*) AS messages, u.name, u.avatar
    FROM messages m
    JOIN chats c ON c.id = m.chat_id AND c.type = 'private'
    JOIN chat_members own ON own.chat_id = c.id AND own.user_id = m.sender_id AND own.hidden_at = 0
    JOIN chat_members peer ON peer.chat_id = c.id AND peer.user_id <> m.sender_id
    JOIN users u ON u.id = peer.user_id AND u.banned = 0 AND u.google_sub NOT LIKE 'bot:%' AND u.google_sub <> ?
    WHERE m.sender_id = ? AND m.created_at >= ? AND m.created_at < ?
      AND m.kind NOT IN ('system', 'gcall')
      AND NOT EXISTS (SELECT 1 FROM blocks b WHERE
        (b.user_id = m.sender_id AND b.blocked_id = u.id) OR (b.user_id = u.id AND b.blocked_id = m.sender_id))
    GROUP BY u.id ORDER BY messages DESC, u.id LIMIT 1`).get(OFFICIAL_SUB, req.user.id, start, end);
  const { averageLength, ...totals } = stats;
  const style = stats.messages < 5 ? null
    : stats.voice * 3 >= stats.messages ? 'voice'
    : stats.photos * 3 >= stats.messages ? 'visual'
    : averageLength === null ? null : averageLength >= 100 ? 'detailed' : 'concise';
  const summary = top ? { messages: top.messages } : null;
  if (summary && req.query.reveal === '1') summary.peer = { name: top.name, avatar: top.avatar };
  res.json({ year, ...totals, style, top: summary });
});

api.patch('/me', requireAuth, (req, res) => {
  const b = req.body || {};
  const name = b.name !== undefined ? clean(b.name, 64) : req.user.name;
  const bio = b.bio !== undefined ? clean(b.bio, 160) : req.user.bio;
  if (b.profileColor !== undefined) {
    if (b.profileColor !== null && !PROFILE_COLORS.includes(b.profileColor)) return bad(res, 'bad_color');
    q('UPDATE users SET profile_color = ? WHERE id = ?').run(b.profileColor, req.user.id);
  }
  let username = req.user.username;
  if (b.username !== undefined) {
    username = String(b.username).replace(/^@/, '');
    if (!USERNAME_RE.test(username)) return bad(res, 'bad_username');
    if (RESERVED.has(username.toLowerCase())) return bad(res, 'username_taken');
    if (config.adminUsernames.includes(username.toLowerCase()) && username.toLowerCase() !== String(req.user.username || '').toLowerCase()) return bad(res, 'username_taken');
    const owner = usernameOwner(username);
    if (owner && !(owner.kind === 'user' && owner.id === req.user.id)) return bad(res, 'username_taken');
  }
  if (!name) return bad(res, 'bad_name');
  if (!username) return bad(res, 'bad_username');
  try {
    q('UPDATE users SET name = ?, bio = ?, username = ? WHERE id = ?').run(name, bio, username, req.user.id);
  } catch {
    return bad(res, 'username_taken');
  }
  const user = q('SELECT * FROM users WHERE id = ?').get(req.user.id);
  broadcastProfile(user);
  res.json({ user: meUser(user) });
});

api.post('/me/password', requireAccountSession, authLimiter, async (req, res) => {
  const { current, password } = req.body || {};
  const required = !!req.user.password_change_required;
  const recentGoogle = req.session.auth_method === 'google' && req.session.created_at > now() - 300000;
  if (!required && !recentGoogle) {
    if (!req.user.password_hash) return bad(res, 'recent_login_required', 403);
    if (!await verifyPassword(String(current || '').slice(0, 128), req.user.password_hash)) return bad(res, 'bad_current_password');
  }
  const err = passwordError(password);
  if (err) return bad(res, err);
  if (required && await verifyPassword(password, req.user.password_hash)) return bad(res, 'temporary_password_reused');
  const recoveryCode=newRecoveryCode();
  const passwordHash=await hashPassword(password);
  const others=tx(()=>{
    const fresh=q('SELECT password_hash,deleted_at FROM users WHERE id=?').get(req.user.id);
    if(!fresh||fresh.deleted_at||fresh.password_hash!==req.user.password_hash||!q('SELECT 1 FROM sessions WHERE id=? AND user_id=? AND expires_at>?').get(req.session.id,req.user.id,now()))return null;
    q('UPDATE users SET password_hash = ?, recovery_hash = ?, password_change_required = 0 WHERE id = ?').run(passwordHash, recoveryDigest(recoveryCode), req.user.id);
    const sessions=q('SELECT id FROM sessions WHERE user_id = ? AND id != ?').all(req.user.id,req.session.id);
    q('DELETE FROM sessions WHERE user_id = ? AND id != ?').run(req.user.id,req.session.id);
    return sessions;
  });
  if(!others)return bad(res,'recent_login_required',403);
  others.forEach((s) => disconnectSession(s.id));
  desktopLogins.revoke(req.user.id);
  audit(req.user.id, req.ip, 'password_set');
  res.set('Cache-Control','no-store').json({ user: meUser(q('SELECT * FROM users WHERE id = ?').get(req.user.id)), recoveryCode });
});

api.patch('/me/prefs', requireAuth, (req, res) => {
  const prefs = { ...getPrefs(req.user), ...cleanPrefs(req.body) };
  q('UPDATE users SET prefs = ? WHERE id = ?').run(JSON.stringify(prefs), req.user.id);
  const user = q('SELECT * FROM users WHERE id = ?').get(req.user.id);
  broadcastProfile(user);
  res.json({ user: meUser(user) });
});

// The daily bonus is gone: lemons are earned in mini-games now (server/games.js).

// ---------- web push ----------

api.get('/push/key', requireAuth, (req, res) => res.json({ key: vapidPublicKey }));
api.post('/push/subscribe', requireAuth, (req, res) => {
  saveSubscription(req.user.id, req.body?.subscription);
  res.json({ ok: true });
});
api.post('/push/unsubscribe', requireAuth, (req, res) => {
  removeSubscription(req.user.id, req.body?.endpoint);
  res.json({ ok: true });
});

export function broadcastProfile(user) {
  // Channels excluded: subscribers must not learn about each other.
  const ids = q(`SELECT DISTINCT m2.user_id AS id FROM chat_members m1
                 JOIN chats c ON c.id = m1.chat_id AND c.type != 'channel'
                 JOIN chat_members m2 ON m2.chat_id = m1.chat_id
                 WHERE m1.user_id = ?`).all(user.id).map((r) => r.id);
  emitToUsers(ids, 'user', publicUser(user));
}

api.post('/me/avatar', requireAuth, uploadLimiter, upload.single('file'), (req, res) => {
  const img = saveImage(req.file, { ownerId: req.user.id, kind: 'avatar', maxBytes: 5 * 1024 * 1024 });
  const old = req.user.avatar;
  q('UPDATE users SET avatar = ? WHERE id = ?').run(img.name, req.user.id);
  deleteMediaFile(old);
  const user = q('SELECT * FROM users WHERE id = ?').get(req.user.id);
  broadcastProfile(user);
  res.json({ user: meUser(user) });
});

api.delete('/me/avatar', requireAuth, (req, res) => {
  deleteMediaFile(req.user.avatar);
  q('UPDATE users SET avatar = NULL WHERE id = ?').run(req.user.id);
  const user = q('SELECT * FROM users WHERE id = ?').get(req.user.id);
  broadcastProfile(user);
  res.json({ user: meUser(user) });
});

api.get('/sessions', requireAuth, (req, res) => {
  const rows = q('SELECT id, created_at, last_used, user_agent, ip FROM sessions WHERE user_id = ? ORDER BY last_used DESC').all(req.user.id);
  res.json({
    sessions: rows.map((s) => ({
      id: s.id, createdAt: s.created_at, lastUsed: s.last_used, userAgent: s.user_agent, ip: s.ip, current: s.id === req.session.id,
    })),
  });
});

api.delete('/sessions/:id', requireAuth, (req, res) => {
  const id = int(req.params.id);
  if (!id || id === req.session.id) return bad(res, 'bad_session');
  q('DELETE FROM sessions WHERE id = ? AND user_id = ?').run(id, req.user.id);
  disconnectSession(id);
  res.json({ ok: true });
});

api.delete('/sessions', requireAuth, (req, res) => {
  const others = q('SELECT id FROM sessions WHERE user_id = ? AND id != ?').all(req.user.id, req.session.id);
  q('DELETE FROM sessions WHERE user_id = ? AND id != ?').run(req.user.id, req.session.id);
  others.forEach((s) => disconnectSession(s.id));
  res.json({ ok: true });
});

// ---------- referral program ----------
// Invite link: https://domain/?ref=<username>. A new account that comes through it gets
// Plus for a week; the inviter gets a week added to their current subscription (or Plus).

const REF_DAYS = 7;
const REF_WINDOW = 7 * 864e5; // the new account must claim within a week of registering
const REF_MAX_REWARDS = 100; // per inviter

/** The official "Limochat" account used for announcements. */
export function officialNewsChannel(user=null) {
  return ensureNewsChannel(officialUser(),user?[user]:[]);
}

export function officialUser() {
  let u = q('SELECT * FROM users WHERE google_sub = ?').get(OFFICIAL_SUB);
  if (!u) {
    const t = now();
    const taken = q("SELECT 1 FROM users WHERE username = 'limochat'").get();
    q(`INSERT INTO users (google_sub, email, username, name, bio, verified, created_at, last_seen)
       VALUES (?, '', ?, 'Limochat', 'Официальный аккаунт мессенджера', 1, ?, ?)`)
      .run(OFFICIAL_SUB, taken ? null : 'limochat', t, t);
    u = q('SELECT * FROM users WHERE google_sub = ?').get(OFFICIAL_SUB);
  } else if (u.name === 'Limoninior') {
    // Rebranded: rename the existing official account once (and take the new @handle if it's free).
    const free = !q("SELECT 1 FROM users WHERE username = 'limochat' AND id != ?").get(u.id) && !q("SELECT 1 FROM chats WHERE username = 'limochat'").get();
    q('UPDATE users SET name = ?, username = ? WHERE id = ?').run('Limochat', free ? 'limochat' : u.username, u.id);
    u = q('SELECT * FROM users WHERE id = ?').get(u.id);
  }
  return u;
}

/** Add `days` to the user's subscription: extends the active plan, otherwise starts Plus. */
function addSubscriptionDays(userId, days) {
  const u = q('SELECT * FROM users WHERE id = ?').get(userId);
  const active = activePlan(u);
  const tier = active ? u.sub_tier : 'plus';
  const until = (active ? u.sub_until : now()) + days * 864e5;
  q('UPDATE users SET sub_tier = ?, sub_until = ? WHERE id = ?').run(tier, until, userId);
  return { plan: planById(tier), until };
}

export function sendSecurityNotice(userId, text) {
  try {
    officialNote(userId, text);
  } catch (error) {
    console.error('Limochat security notice failed', error.message);
  }
}

function announceSignIn(userId, method) {
  const time = new Intl.DateTimeFormat('ru-RU', {
    dateStyle: 'medium', timeStyle: 'short', timeZone: 'Europe/Moscow',
  }).format(new Date());
  sendSecurityNotice(userId, `🔐 Новый вход в Limochat\n\n${method} · ${time} (МСК)\n\nЕсли это были не вы, откройте «Настройки → Устройства» и завершите незнакомый сеанс. Если вы входите по паролю, смените его в настройках безопасности.`);
}

function officialNote(userId, text) {
  const off = officialUser();
  postMessage(ensurePrivateChat(off.id, userId), off.id, { kind: 'text', text });
  pushMe(userId);
}

// Public: who invited you (for the banner on the sign-in screen).
api.get('/ref/:username', checkLimiter, (req, res) => {
  const u = q('SELECT * FROM users WHERE username = ? AND banned = 0').get(String(req.params.username || '').replace(/^@/, ''));
  if (!u || u.google_sub === OFFICIAL_SUB) return bad(res, 'not_found', 404);
  res.json({ user: { name: u.name, username: u.username, avatar: mediaUrl(u.avatar), id: u.id } });
});

api.post('/me/referral', requireAuth, requireProfile, (req, res) => {
  const me = q('SELECT * FROM users WHERE id = ?').get(req.user.id);
  if (me.referred_by) return bad(res, 'ref_used');
  if (now() - me.created_at > REF_WINDOW) return bad(res, 'ref_too_late');
  const inviter = q('SELECT * FROM users WHERE username = ? AND banned = 0').get(String(req.body?.ref || '').replace(/^@/, ''));
  if (!inviter || inviter.id === me.id || inviter.google_sub === OFFICIAL_SUB) return bad(res, 'ref_invalid');
  if (inviter.created_at > me.created_at) return bad(res, 'ref_invalid');
  q('UPDATE users SET referred_by = ? WHERE id = ?').run(inviter.id, me.id);
  q('UPDATE users SET ref_rewarded = 1, ref_reward_days = ? WHERE id = ?').run(REF_DAYS, me.id);
  const mine = addSubscriptionDays(me.id, REF_DAYS);
  officialNote(me.id, `🎁 Вы пришли по приглашению @${inviter.username} — дарим ${mine.plan.emoji} ${mine.plan.name} на неделю (до ${new Date(mine.until).toLocaleDateString('ru-RU')}). Приглашайте друзей — и получайте ещё!`);
  const rewarded = q('SELECT COUNT(*) AS n FROM users WHERE referred_by = ? AND ref_rewarded = 1').get(inviter.id).n;
  if (rewarded <= REF_MAX_REWARDS) {
    const theirs = addSubscriptionDays(inviter.id, REF_DAYS);
    officialNote(inviter.id, `🎉 По вашей ссылке зарегистрировался ${me.name} (@${me.username})! ${theirs.plan.emoji} ${theirs.plan.name} продлена на неделю — до ${new Date(theirs.until).toLocaleDateString('ru-RU')}.`);
  }
  audit(me.id, req.ip, 'referral', { inviter: inviter.id });
  res.json({ user: meUser(q('SELECT * FROM users WHERE id = ?').get(me.id)), inviter: inviter.username });
});

// Everything below needs a completed profile (username chosen).
api.use(requireAuth, requireProfile);
registerSteam(api);


api.get('/news/channel',(req,res)=>{
  const channel=officialNewsChannel(req.user);
  announceReleasedUpdates();
  res.json({channel:channelPublic(channel),chat:chatForUser(channel.id,req.user.id)});
});

registerFamily(api,{bad,int,publicUser,emitToUser});
registerBeyond(api,{cloudInvites:{grant:cloudGrant,limiter:cloudRedeemLimiter,redeem:redeemCloudInvite},db,policy:config.beyond,platform,betaGrant,emitToUser,hubSources:{familyPolicy,activeRoomForChat,updates:RELEASE_NEWS,activePlan},cloudSources:{config,uploadFile,fileLimitMB,activePlan,familyPolicy,blockedBetween,safeFileName,shareSources:{postError,insertMessage,broadcastNewMessage,fileExt,isDangerousFile}},devSources:{config,setDevBotBridge,familyPolicy,blockedBetween,themeFor:uid=>({theme:getPrefs(q('SELECT * FROM users WHERE id=?').get(uid)).theme||'dark'})},translateSources:{config,familyPolicy}});
api.post('/chats/:id/polls',featureGate('extras'));
registerBigUpdate(api,{chatForUser,postError,insertMessage,broadcastNewMessage,serializeMessage});
registerPostcards(api,{isMember,postError,postMessage});
registerCollectibles(api,{pushMe,broadcastProfile,notifyReceipt:m=>broadcastNewMessage(m.chat_id,m)});
registerStudio(api,{publicUser});
registerModerator(api,{publicUser,pushChat,disconnectUser,notify:(id,text)=>{const off=officialUser();postMessage(ensurePrivateChat(off.id,id),off.id,{kind:'text',text});}});
registerWorkspace(api, { bad, int, clean, isMember, serializeMessage, emitToUser, emitToChat, chatForUser, searchLimiter,activePlan });
registerStickers(api, { bad, int, clean });
api.post('/bots', featureGate('bots'));
registerBots(api, {
  bad, int, clean, checkUsername, postError, publicUser, deleteChat, pushChat,
  postMessage: (...a) => postMessage(...a), serializeMessage: (m) => serializeMessage(m), removeMessage: (m) => removeMessage(m),
});
api.post('/communities', featureGate('communities'));
api.post('/chats/:id/capsule', featureGate('extras'));
api.post('/chats/:id/wheel', featureGate('extras'));
registerCommunities(api, { bad, int, clean, chatForUser, pushChat, systemMessage, deleteChat, publicUser });
registerReports(api, { bad, int, clean, isMember });
registerRewards(api, { bad, pushMe,broadcastUser:broadcastProfile });
registerGames(api, { bad, int, isMember, postError, validReply, activePlan, pushMe, postMessage: (...a) => postMessage(...a) });
registerSocial(api, { bad, int, isMember, postError, postMessage: (...a) => postMessage(...a) });
registerProfiles(api, { bad, int, pushMe, broadcastProfile: (u) => broadcastProfile(u) });
registerAnon(api, { bad, int, clean, publicUser, pushMe, isBlocked: (owner, other) => !!q('SELECT 1 FROM blocks WHERE user_id = ? AND blocked_id = ?').get(owner, other) });
registerDuels(api, { bad, int, isMember, postError, pushMe, postMessage: (...a) => postMessage(...a), serializeMessage: (m) => serializeMessage(m) });
registerSurprises(api, {
  db, q, tx, clean, int, bad, isMember, postError, filterText, insertMessage,
  broadcastNewMessage, validReply, sendLimiter, featureGate,
});
registerFeatures(api, {
  bad, int, clean, isMember, postError, validReply, ensurePrivateChat,
  postMessage: (...a) => postMessage(...a), serializeMessage: (m) => serializeMessage(m),
  chatTitleFor: (chatId, userId) => chatForUser(chatId, userId)?.title || 'Чат',
});

api.get('/referrals', (req, res) => {
  const rows = q('SELECT * FROM users WHERE referred_by = ? ORDER BY created_at DESC LIMIT 200').all(req.user.id);
  res.json({
    code: req.user.username,
    invited: rows.map((u) => ({ ...publicUser(u), rewarded: !!u.ref_rewarded, rewardDays: u.ref_rewarded ? u.ref_reward_days : 0, joinedAt: u.created_at })),
    rewarded: rows.filter((u) => u.ref_rewarded).length,
    days: REF_DAYS,
  });
});

// ---------- users ----------

api.get('/users/search', searchLimiter, (req, res) => {
  const raw = clean(req.query.q, 64).replace(/^@/, '');
  if (raw.length < 2) return res.json({ users: [] });
  const like = raw.replace(/[\\%_]/g, (c) => `\\${c}`);
  const rows = q(`SELECT * FROM users
                  WHERE banned = 0 AND username IS NOT NULL AND id != ?
                    AND (username LIKE ? ESCAPE '\\' OR name LIKE ? ESCAPE '\\')
                  ORDER BY (username = ?) DESC, (username LIKE ? ESCAPE '\\') DESC, username
                  LIMIT 20`).all(req.user.id, `${like}%`, `%${like}%`, raw, `${like}%`);
  res.json({ users: rows.map(publicUser) });
});

api.get('/users/:id', (req, res) => {
  const id = int(req.params.id);
  const u = id && q('SELECT * FROM users WHERE id = ? AND username IS NOT NULL').get(id);
  if (!u || u.banned) return bad(res, 'not_found', 404);
  res.json({ user: publicUser(u) });
});

// ---------- chats ----------

api.get('/chats', (req, res) => {
  const ids = q(`SELECT c.id FROM chats c JOIN chat_members cm ON cm.chat_id = c.id AND cm.user_id = ? AND cm.hidden_at=0
                 ORDER BY cm.pinned_at DESC, c.last_msg_id DESC, c.id DESC`).all(req.user.id);
  res.json({ chats: ids.map((r) => chatForUser(r.id, req.user.id)) });
});

api.delete('/chats/:id', (req,res)=>{
 const id=int(req.params.id),chat=id&&chatForUser(id,req.user.id);
 if(!chat)return bad(res,'not_found',404);
 if(chat.type!=='private')return bad(res,'bad_type');
 q('UPDATE chat_members SET hidden_at=? WHERE chat_id=? AND user_id=?').run(now(),id,req.user.id);
 emitToUser(req.user.id,'chat:removed',{chatId:id});res.json({ok:true});
});

api.get('/chats/:id', (req, res) => {
  const c = int(req.params.id) && chatForUser(int(req.params.id), req.user.id);
  if (!c) return bad(res, 'not_found', 404);
  const members = c.type === 'group'
    ? q(`SELECT u.*, cm.role FROM chat_members cm JOIN users u ON u.id = cm.user_id WHERE cm.chat_id = ?
         ORDER BY cm.role = 'owner' DESC, u.name`).all(c.id).map((u) => ({ ...publicUser(u), role: u.role,...(c.communityId?{communityRoles:{[c.communityId]:communityLabels(c.communityId,u.id)}}:{}) }))
    : undefined;
  res.json({ chat: c, members });
});

api.post('/chats/private', (req, res) => {
  const peerId = int(req.body?.userId);
  const me = req.user.id;
  if (!peerId) return bad(res, 'bad_user');
  if (peerId === me) {
    // "Saved messages" — chat with yourself.
    const key = `saved:${me}`;
    let c = q('SELECT id FROM chats WHERE pair_key = ?').get(key);
    if (!c) {
      c = tx(() => {
        const r = q("INSERT INTO chats (type, pair_key, created_at) VALUES ('saved', ?, ?)").run(key, now());
        q("INSERT INTO chat_members (chat_id, user_id, role, joined_at) VALUES (?, ?, 'owner', ?)").run(r.lastInsertRowid, me, now());
        return { id: Number(r.lastInsertRowid) };
      });
    }
    return res.json({ chat: chatForUser(c.id, me) });
  }
  const peer = q('SELECT * FROM users WHERE id = ? AND banned = 0 AND username IS NOT NULL').get(peerId);
  if (!peer) return bad(res, 'not_found', 404);
  const key = `${Math.min(me, peerId)}:${Math.max(me, peerId)}`;
  let c = q('SELECT id FROM chats WHERE pair_key = ?').get(key);
  if (!c) {
    c = tx(() => {
      const r = q("INSERT INTO chats (type, pair_key, created_at) VALUES ('private', ?, ?)").run(key, now());
      const id = Number(r.lastInsertRowid);
      q('INSERT INTO chat_members (chat_id, user_id, joined_at) VALUES (?, ?, ?), (?, ?, ?)').run(id, me, now(), id, peerId, now());
      return { id };
    });
  }
  q('UPDATE chat_members SET hidden_at=0 WHERE chat_id=? AND user_id=?').run(c.id,me);
  res.json({ chat: chatForUser(c.id, me) });
});

api.post('/chats/group', (req, res) => {
  const title = clean(req.body?.title, 64);
  if (!title) return bad(res, 'bad_title');
  const ids = [...new Set((Array.isArray(req.body?.userIds) ? req.body.userIds : []).map(int).filter(Boolean))]
    .filter((id) => id !== req.user.id).slice(0, 199);
  const valid = ids.filter((id) => q('SELECT 1 FROM users WHERE id = ? AND banned = 0 AND username IS NOT NULL').get(id));
  const chatId = tx(() => {
    const r = q("INSERT INTO chats (type, title, owner_id, created_at) VALUES ('group', ?, ?, ?)").run(title, req.user.id, now());
    const id = Number(r.lastInsertRowid);
    q("INSERT INTO chat_members (chat_id, user_id, role, joined_at) VALUES (?, ?, 'owner', ?)").run(id, req.user.id, now());
    for (const uid of valid) q('INSERT INTO chat_members (chat_id, user_id, joined_at) VALUES (?, ?, ?)').run(id, uid, now());
    return id;
  });
  systemMessage(chatId, `${req.user.name} создаёт группу «${title}»`);
  res.json({ chat: chatForUser(chatId, req.user.id) });
});

/** Why `userId` can't post in `chatId` (null = allowed). */
function postError(chatId, userId) {
  const mod = moderationError(userId);
  if (mod) return mod;
  const r = q('SELECT c.type, cm.role FROM chats c JOIN chat_members cm ON cm.chat_id = c.id AND cm.user_id = ? WHERE c.id = ?').get(userId, chatId);
  if (!r) return 'forbidden';
  if (r.type === 'channel' && r.role !== 'owner' && r.role !== 'admin') return 'forbidden';
  if (r.type === 'private') {
    const peer = q('SELECT user_id FROM chat_members WHERE chat_id = ? AND user_id != ?').get(chatId, userId);
    const b = peer && blockedBetween(userId, peer.user_id);
    if (b === 'me') return 'you_blocked';
    if (b === 'them') return 'blocked';
  }
  return null;
}

registerHoliday(api, { postError, sendLimiter, roll: (chatId, user) => {
  const bot = officialUser();
  postMessage(chatId, bot.id, { text: '🎲 Лимобот: ' + user.name + ' выбрасывает ' + crypto.randomInt(1, 7) + '/6' });
} });

function groupAsAdmin(req, res, types = ['group']) {
  const id = int(req.params.id);
  const c = id && q("SELECT c.*, cm.role FROM chats c JOIN chat_members cm ON cm.chat_id = c.id AND cm.user_id = ? WHERE c.id = ?")
    .get(req.user.id, id);
  if (c && !types.includes(c.type)) { bad(res, 'not_found', 404); return null; }
  if (!c) { bad(res, 'not_found', 404); return null; }
  // Channels of a community are managed from the community settings.
  if (c.community_id) { bad(res, 'community_chat', 403); return null; }
  if (c.role !== 'owner') { bad(res, 'forbidden', 403); return null; }
  return c;
}

api.patch('/chats/:id', (req, res) => {
  const c = groupAsAdmin(req, res);
  if (!c) return;
  const title = clean(req.body?.title, 64);
  if (!title) return bad(res, 'bad_title');
  q('UPDATE chats SET title = ? WHERE id = ?').run(title, c.id);
  systemMessage(c.id, `${req.user.name} меняет название на «${title}»`);
  res.json({ chat: chatForUser(c.id, req.user.id) });
});

api.post('/chats/:id/avatar', uploadLimiter, upload.single('file'), (req, res) => {
  const c = groupAsAdmin(req, res, ['group', 'channel']);
  if (!c) return;
  const img = saveImage(req.file, { ownerId: req.user.id, kind: 'avatar', maxBytes: 5 * 1024 * 1024 });
  q('UPDATE chats SET avatar = ? WHERE id = ?').run(img.name, c.id);
  deleteMediaFile(c.avatar);
  pushChat(c.id);
  res.json({ chat: chatForUser(c.id, req.user.id) });
});

api.post('/chats/:id/members', (req, res) => {
  const c = groupAsAdmin(req, res);
  if (!c) return;
  const count = q('SELECT COUNT(*) AS n FROM chat_members WHERE chat_id = ?').get(c.id).n;
  const ids = [...new Set((Array.isArray(req.body?.userIds) ? req.body.userIds : []).map(int).filter(Boolean))].slice(0, 200 - count);
  const added = [];
  for (const uid of ids) {
    const u = q('SELECT * FROM users WHERE id = ? AND banned = 0 AND username IS NOT NULL').get(uid);
    if (!u || isMember(c.id, uid)) continue;
    q('INSERT INTO chat_members (chat_id, user_id, joined_at, last_read_id) VALUES (?, ?, ?, ?)').run(c.id, uid, now(), c.last_msg_id);
    added.push(u);
  }
  if (added.length) systemMessage(c.id, `${req.user.name} добавляет: ${added.map((u) => u.name).join(', ')}`);
  res.json({ chat: chatForUser(c.id, req.user.id) });
});

api.delete('/chats/:id/members/:userId', (req, res) => {
  const c = groupAsAdmin(req, res);
  if (!c) return;
  const uid = int(req.params.userId);
  const u = uid && uid !== req.user.id && q('SELECT * FROM users WHERE id = ?').get(uid);
  if (!u || !isMember(c.id, uid)) return bad(res, 'not_found', 404);
  q('DELETE FROM chat_members WHERE chat_id = ? AND user_id = ?').run(c.id, uid);
  kickFromChatCall(c.id, uid);
  emitToUser(uid, 'chat:removed', { chatId: c.id });
  systemMessage(c.id, `${req.user.name} удаляет ${u.name}`);
  res.json({ ok: true });
});

api.post('/chats/:id/leave', (req, res) => {
  const id = int(req.params.id);
  const c = id && q("SELECT c.*, cm.role FROM chats c JOIN chat_members cm ON cm.chat_id = c.id AND cm.user_id = ? WHERE c.id = ? AND c.type = 'group' AND c.community_id IS NULL")
    .get(req.user.id, id);
  if (!c) return bad(res, 'not_found', 404);
  q('DELETE FROM chat_members WHERE chat_id = ? AND user_id = ?').run(id, req.user.id);
  kickFromChatCall(id, req.user.id);
  emitToUser(req.user.id, 'chat:removed', { chatId: id });
  const rest = q('SELECT user_id FROM chat_members WHERE chat_id = ? ORDER BY joined_at LIMIT 1').get(id);
  if (!rest) {
    deleteMediaFile(c.avatar);
    for (const m of q('SELECT name FROM media WHERE chat_id = ?').all(id)) deleteMediaFile(m.name);
    q('DELETE FROM chats WHERE id = ?').run(id);
  } else {
    if (c.role === 'owner') {
      q("UPDATE chat_members SET role = 'owner' WHERE chat_id = ? AND user_id = ?").run(id, rest.user_id);
      q('UPDATE chats SET owner_id = ? WHERE id = ?').run(rest.user_id, id);
    }
    systemMessage(id, `${req.user.name} покидает группу`);
  }
  res.json({ ok: true });
});

// ---------- messages ----------

api.get('/chats/:id/messages', (req, res) => {
  const id = int(req.params.id);
  if (!id || !isMember(id, req.user.id)) return bad(res, 'not_found', 404);
  if(id===Number(kvGet('official_news_channel')))announceReleasedUpdates();
  const before = int(req.query.before);
  const after = int(req.query.after);
  let rows;
  if (after) {
    rows = q('SELECT * FROM messages WHERE chat_id = ? AND id > ? ORDER BY id ASC LIMIT 200').all(id, after);
  } else if (before) {
    rows = q('SELECT * FROM messages WHERE chat_id = ? AND id < ? ORDER BY id DESC LIMIT ?').all(id, before, PAGE).reverse();
  } else {
    rows = q('SELECT * FROM messages WHERE chat_id = ? ORDER BY id DESC LIMIT ?').all(id, PAGE).reverse();
  }
  res.json({ messages: rows.map((m) => serializeMessage(m, req.user.id)), hasMore: !after && rows.length === PAGE });
});

function validReply(chatId, replyTo) {
  const id = int(replyTo);
  return id && q('SELECT 1 FROM messages WHERE id = ? AND chat_id = ?').get(id, chatId) ? id : null;
}

api.post('/chats/:id/messages', sendLimiter, (req, res) => {
  const id = int(req.params.id);
  if (!id || !isMember(id, req.user.id)) return bad(res, 'not_found', 404);
  { const e = postError(id, req.user.id); if (e) return bad(res, e, 403); }
  const text = clean(req.body?.text, MAX_TEXT + 1);
  if (!text) return bad(res, 'empty');
  if (text.length > MAX_TEXT) return bad(res, 'too_long');
  const msg = insertMessage(id, req.user.id, { text, replyTo: validReply(id, req.body?.replyTo) });
  res.json({ message: broadcastNewMessage(id, msg) });
});

api.post('/chats/:id/images', uploadLimiter, upload.single('file'), (req, res) => {
  const id = int(req.params.id);
  if (!id || !isMember(id, req.user.id)) return bad(res, 'not_found', 404);
  { const e = postError(id, req.user.id); if (e) return bad(res, e, 403); }
  const img = saveImage(req.file, { ownerId: req.user.id, kind: 'message', chatId: id });
  const msg = insertMessage(id, req.user.id, {
    kind: 'image', text: clean(req.body?.text, MAX_TEXT), file: img.name, width: img.w, height: img.h,
    replyTo: validReply(id, req.body?.replyTo),
  });
  res.json({ message: broadcastNewMessage(id, msg) });
});

api.post('/chats/:id/stickers', sendLimiter, (req, res) => {
  const id = int(req.params.id);
  if (!id || !isMember(id, req.user.id)) return bad(res, 'not_found', 404);
  { const e = postError(id, req.user.id); if (e) return bad(res, e, 403); }
  const sticker = String(req.body?.sticker || '');
  const custom = customSticker(sticker);
  if (!isValidSticker(sticker) && !custom) return bad(res, 'bad_sticker');
  res.json({ message: postMessage(id, req.user.id, {
    kind: 'sticker', text: sticker, extra: custom ? stickerExtra(custom) : null, replyTo: validReply(id, req.body?.replyTo),
  }) });
});

// ---------- gifts ----------

api.get('/gifts/limited',(req,res)=>res.json({stock:limitedStock()}));
api.post('/chats/:id/gift', sendLimiter, (req, res) => {
  const id = int(req.params.id);
  const chat = id && q("SELECT * FROM chats WHERE id = ? AND type IN ('private','saved')").get(id);
  if (!chat || !isMember(id, req.user.id)) return bad(res, 'not_found', 404);
  const gift = giftById(req.body?.giftId);
  if (!gift) return bad(res, 'bad_gift');
  const toId = chat.type === 'saved' ? req.user.id : q('SELECT user_id FROM chat_members WHERE chat_id = ? AND user_id != ?').get(id, req.user.id)?.user_id;
  if (!toId) return bad(res, 'not_found', 404);
  if (isBotUser(q('SELECT google_sub FROM users WHERE id = ?').get(toId))) return bad(res, 'forbidden', 403);
  { const e = postError(id, req.user.id); if (e) return bad(res, e, 403); }
  const note = clean(req.body?.note, 140);
  let edition=null;
  const ok = tx(() => {
    if(gift.limited){edition=nextMemeEdition(gift.id);if(!edition)return 'sold_out';}
    const r = q('UPDATE users SET coins = coins - ? WHERE id = ? AND coins >= ?').run(gift.price, req.user.id, gift.price);
    if (!r.changes) return false;
    const issued=q('INSERT INTO user_gifts (id,gift_id, from_id, to_id, note, price, created_at) VALUES ((SELECT MAX(v)+1 FROM (SELECT COALESCE(MAX(id),0) AS v FROM user_gifts UNION ALL SELECT COALESCE(MAX(gift_id),0) AS v FROM limited_gift_issues)),?, ?, ?, ?, ?, ?)')
      .run(gift.id, req.user.id, toId, note, gift.price, now());
    if(edition)recordMemeEdition(edition,Number(issued.lastInsertRowid),null,gift.id);
    return true;
  });
  if(ok==='sold_out')return bad(res,'limited_sold_out',409);
  if (!ok) return bad(res, 'not_enough_coins');
  const message = postMessage(id, req.user.id, { kind: 'gift', text: note, extra: { giftId: gift.id, toId, price: gift.price,edition } });
  pushMe(req.user.id);
  audit(req.user.id, req.ip, 'gift', { giftId: gift.id, toId });
  res.json({ message, user: meUser(q('SELECT * FROM users WHERE id = ?').get(req.user.id)) });
});

api.get('/users/:id/gifts', (req, res) => {
  const id = int(req.params.id);
  if (!id) return bad(res, 'not_found', 404);
  if(!q('SELECT 1 FROM users WHERE id=? AND deleted_at IS NULL').get(id))return bad(res,'not_found',404);
  res.json(profileGiftInventory(id,req.user.id));
});

api.patch('/messages/:id', sendLimiter, (req, res) => {
  const id = int(req.params.id);
  const m = id && q('SELECT * FROM messages WHERE id = ?').get(id);
  if (!m || m.sender_id !== req.user.id || !['text', 'image', 'file'].includes(m.kind)) return bad(res, 'not_found', 404);
  // Only current members can edit, and forwarded copies stay as they were.
  if (!isMember(m.chat_id, req.user.id)) return bad(res, 'not_found', 404);
  { const e = postError(m.chat_id, req.user.id); if (e) return bad(res, e, 403); }
  if (m.extra && JSON.parse(m.extra).fwd) return bad(res, 'forbidden', 403);
  const text = clean(req.body?.text, MAX_TEXT + 1);
  if (text.length > MAX_TEXT) return bad(res, 'too_long');
  if (!text && m.kind === 'text') return bad(res, 'empty');
  q('UPDATE messages SET text = ?, edited_at = ? WHERE id = ?').run(text, now(), id);
  const payload = serializeMessage(q('SELECT * FROM messages WHERE id = ?').get(id));
  emitToChat(m.chat_id, 'message:edit', payload);
  res.json({ message: payload });
});

api.delete('/messages/:id', (req, res) => {
  const id = int(req.params.id);
  const m = id && q('SELECT * FROM messages WHERE id = ?').get(id);
  if (!m || !isMember(m.chat_id, req.user.id)) return bad(res, 'not_found', 404);
  const chat = q('SELECT * FROM chats WHERE id = ?').get(m.chat_id);
  const canDelete = m.sender_id === req.user.id || ((chat.type === 'group' || chat.type === 'channel') && chat.owner_id === req.user.id)
    || (chat.community_id && ['owner', 'admin'].includes(communityRole(chat.community_id, req.user.id)));
  if (!canDelete) return bad(res, 'forbidden', 403);
  removeMessage(m);
  res.json({ ok: true });
});

/** Delete a message for everyone (media, pin, last message, live update). */
export function removeMessage(m) {
  if (m.kind === 'duel') refundDuel(m.id);
  const chat = q('SELECT * FROM chats WHERE id = ?').get(m.chat_id);
  q('DELETE FROM messages WHERE id = ?').run(m.id);
  if (m.file) deleteMediaFile(m.file);
  if (chat.pinned_msg_id === m.id) { q('UPDATE chats SET pinned_msg_id = NULL WHERE id = ?').run(m.chat_id); setTimeout(() => pushChat(m.chat_id), 0); }
  if (chat.last_msg_id === m.id) {
    const prev = q('SELECT MAX(id) AS id FROM messages WHERE chat_id = ?').get(m.chat_id);
    q('UPDATE chats SET last_msg_id = ? WHERE id = ?').run(prev.id || 0, m.chat_id);
  }
  for (const uid of memberIds(m.chat_id)) {
    emitToUser(uid, 'message:delete', { chatId: m.chat_id, messageId: m.id, chat: chatForUser(m.chat_id, uid) });
  }
}

api.post('/chats/:id/read', (req, res) => {
  const id = int(req.params.id);
  const upTo = int(req.body?.messageId);
  if (!id || !upTo || !isMember(id, req.user.id)) return bad(res, 'not_found', 404);
  const max = q('SELECT MAX(id) AS id FROM messages WHERE chat_id = ?').get(id).id || 0;
  const target = Math.min(upTo, max);
  const r = q('UPDATE chat_members SET last_read_id = ? WHERE chat_id = ? AND user_id = ? AND last_read_id < ?')
    .run(target, id, req.user.id, target);
  if (r.changes) {
    const type = q('SELECT type FROM chats WHERE id = ?').get(id).type;
    emitToUser(req.user.id, 'chat', chatForUser(id, req.user.id));
    if (type !== 'channel') {
      emitToChat(id, 'read', { chatId: id, userId: req.user.id, messageId: target }, req.user.id);
    }
  }
  res.json({ ok: true });
});

// Shared photos of a chat (for the profile "media" section).
api.get('/chats/:id/media', (req, res) => {
  const id = int(req.params.id);
  if (!id || !isMember(id, req.user.id)) return bad(res, 'not_found', 404);
  const rows = q("SELECT * FROM messages WHERE chat_id = ? AND kind = 'image' ORDER BY id DESC LIMIT 60").all(id);
  const files = q("SELECT COUNT(*) AS n FROM messages WHERE chat_id = ? AND kind = 'file'").get(id).n;
  res.json({ media: rows.map((m) => serializeMessage(m)), files });
});

// ---------- files ----------

api.post('/chats/:id/files', uploadLimiter, uploadFile.single('file'), (req, res) => {
  const id = int(req.params.id);
  const drop = () => req.file?.path && fs.rmSync(req.file.path, { force: true });
  if (!id || !isMember(id, req.user.id)) { drop(); return bad(res, 'not_found', 404); }
  { const e = postError(id, req.user.id); if (e) { drop(); return bad(res, e, 403); } }
  const f = saveFile(req.file, { ownerId: req.user.id, chatId: id, maxBytes: fileLimitMB(req.user) * 1024 * 1024 });
  const msg = insertMessage(id, req.user.id, {
    kind: 'file', text: clean(req.body?.text, MAX_TEXT), file: f.name, replyTo: validReply(id, req.body?.replyTo),
    extra: { name: f.origName, size: f.size, ext: fileExt(f.origName), danger: isDangerousFile(f.origName) },
  });
  res.json({ message: broadcastNewMessage(id, msg) });
});

// ---------- voice messages ----------

api.post('/chats/:id/voice', uploadLimiter, upload.single('file'), (req, res) => {
  const id = int(req.params.id);
  if (!id || !isMember(id, req.user.id)) return bad(res, 'not_found', 404);
  { const e = postError(id, req.user.id); if (e) return bad(res, e, 403); }
  const duration = Math.min(Math.max(Number(req.body?.duration) || 0, 0), 3600);
  let wave = [];
  try { wave = JSON.parse(req.body?.wave || '[]'); } catch { /* ignore */ }
  wave = (Array.isArray(wave) ? wave : []).slice(0, 64).map((v) => Math.min(31, Math.max(0, Math.round(Number(v) || 0))));
  const v = saveVoice(req.file, { ownerId: req.user.id, chatId: id });
  const msg = insertMessage(id, req.user.id, {
    kind: 'voice', file: v.name, replyTo: validReply(id, req.body?.replyTo),
    extra: { duration: Math.round(duration * 10) / 10, wave },
  });
  res.json({ message: broadcastNewMessage(id, msg) });
});

// ---------- video circles ----------

api.post('/chats/:id/circle', uploadLimiter, upload.single('file'), (req, res) => {
  const id = int(req.params.id);
  if (!id || !isMember(id, req.user.id)) return bad(res, 'not_found', 404);
  { const e = postError(id, req.user.id); if (e) return bad(res, e, 403); }
  const duration = Math.min(Math.max(Number(req.body?.duration) || 0, 0), 61);
  const v = saveVideo(req.file, { ownerId: req.user.id, chatId: id });
  const msg = insertMessage(id, req.user.id, {
    kind: 'circle', file: v.name, replyTo: validReply(id, req.body?.replyTo),
    extra: { duration: Math.round(duration * 10) / 10 },
  });
  res.json({ message: broadcastNewMessage(id, msg) });
});

// ---------- forwarding ----------

const FORWARDABLE = new Set(['text', 'image', 'sticker', 'file', 'voice', 'theme', 'circle']);

api.post('/messages/:id/forward', sendLimiter, (req, res) => {
  const id = int(req.params.id);
  const m = id && q('SELECT * FROM messages WHERE id = ?').get(id);
  if (!m || !isMember(m.chat_id, req.user.id) || !FORWARDABLE.has(m.kind)) return bad(res, 'not_found', 404);
  const targets = [...new Set((Array.isArray(req.body?.chatIds) ? req.body.chatIds : []).map(int).filter(Boolean))].slice(0, 10);
  if (!targets.length) return bad(res, 'bad_chat');
  const src = q('SELECT * FROM chats WHERE id = ?').get(m.chat_id);
  const extra = m.extra ? JSON.parse(m.extra) : {};
  delete extra.story; // a story preview must not travel outside the author's contacts
  if (!extra.fwd) {
    const sender = m.sender_id ? q('SELECT id, name FROM users WHERE id = ?').get(m.sender_id) : null;
    extra.fwd = src.type === 'channel'
      ? { chatId: src.id, title: src.title, channel: true }
      : { userId: sender?.id || null, name: sender?.name || 'Удалённый аккаунт' };
  }
  const sent = [];
  for (const chatId of targets) {
    if (postError(chatId, req.user.id)) continue;
    const file = m.file ? copyMedia(m.file, { ownerId: req.user.id, chatId }) : null;
    if (m.file && !file) continue;
    const msg = insertMessage(chatId, req.user.id, { kind: m.kind, text: m.text, file, width: m.width, height: m.height, extra });
    sent.push(broadcastNewMessage(chatId, msg));
  }
  if (!sent.length) return bad(res, 'forbidden', 403);
  res.json({ messages: sent });
});

// ---------- pins ----------

api.post('/chats/:id/pin-chat', (req, res) => {
  const id = int(req.params.id);
  if (!id || !isMember(id, req.user.id)) return bad(res, 'not_found', 404);
  const pin = !!req.body?.pinned;
  if (pin && !q('SELECT 1 FROM chat_members WHERE chat_id=? AND user_id=? AND pinned_at>0').get(id,req.user.id) && q('SELECT COUNT(*) AS n FROM chat_members WHERE user_id = ? AND pinned_at > 0').get(req.user.id).n >= planLimits(activePlan(req.user)?.id).pins) return bad(res, 'too_many_pins');
  q('UPDATE chat_members SET pinned_at = ? WHERE chat_id = ? AND user_id = ?').run(pin ? now() : 0, id, req.user.id);
  const chat = chatForUser(id, req.user.id);
  emitToUser(req.user.id, 'chat', chat);
  res.json({ chat });
});

api.post('/chats/:id/pin-message', (req, res) => {
  const id = int(req.params.id);
  const c = id && q('SELECT c.*, cm.role FROM chats c JOIN chat_members cm ON cm.chat_id = c.id AND cm.user_id = ? WHERE c.id = ?').get(req.user.id, id);
  if (!c) return bad(res, 'not_found', 404);
  if ((c.type === 'group' || c.type === 'channel') && c.role !== 'owner' && c.role !== 'admin') return bad(res, 'forbidden', 403);
  const mid = int(req.body?.messageId);
  const m = mid && q("SELECT * FROM messages WHERE id = ? AND chat_id = ? AND kind NOT IN ('system', 'call', 'gcall')").get(mid, id);
  if (mid && !m) return bad(res, 'not_found', 404);
  q('UPDATE chats SET pinned_msg_id = ? WHERE id = ?').run(m ? m.id : null, id);
  if (m && c.type !== 'channel') systemMessage(id, `${req.user.name} закрепляет сообщение`);
  pushChat(id);
  res.json({ chat: chatForUser(id, req.user.id) });
});

// ---------- search inside a chat ----------

api.get('/chats/:id/search', searchLimiter, (req, res) => {
  const id = int(req.params.id);
  if (!id || !isMember(id, req.user.id)) return bad(res, 'not_found', 404);
  const raw = clean(req.query.q, 100);
  if (raw.length < 2) return res.json({ messages: [] });
  const like = `%${raw.replace(/[\\%_]/g, (ch) => `\\${ch}`)}%`;
  const rows = q(`SELECT * FROM messages WHERE chat_id = ? AND kind IN ('text', 'image', 'file')
                  AND (text LIKE ? ESCAPE '\\' OR (kind = 'file' AND json_extract(extra, '$.name') LIKE ? ESCAPE '\\'))
                  ORDER BY id DESC LIMIT 50`).all(id, like, like);
  res.json({ messages: rows.map((m) => serializeMessage(m)) });
});

// Messages around one id (to jump to an old search result / pinned message).
api.get('/chats/:id/messages/around/:mid', (req, res) => {
  const id = int(req.params.id);
  const mid = int(req.params.mid);
  if (!id || !mid || !isMember(id, req.user.id)) return bad(res, 'not_found', 404);
  if (q('SELECT COUNT(*) AS n FROM messages WHERE chat_id = ? AND id >= ?').get(id, mid).n > 2000) return bad(res, 'too_far');
  const newer = q('SELECT * FROM messages WHERE chat_id = ? AND id >= ? ORDER BY id ASC').all(id, mid);
  const older = q('SELECT * FROM messages WHERE chat_id = ? AND id < ? ORDER BY id DESC LIMIT ?').all(id, mid, PAGE).reverse();
  res.json({ messages: [...older, ...newer].map((m) => serializeMessage(m, req.user.id)), hasMore: older.length === PAGE });
});

// ---------- blocking ----------

api.get('/me/blocks', (req, res) => {
  const rows = q('SELECT u.* FROM blocks b JOIN users u ON u.id = b.blocked_id WHERE b.user_id = ? ORDER BY b.created_at DESC').all(req.user.id);
  res.json({ users: rows.map(publicUser) });
});

function setBlock(req, res, block) {
  const id = int(req.params.id);
  const u = id && q('SELECT * FROM users WHERE id = ?').get(id);
  if (!u || u.id === req.user.id || u.google_sub === OFFICIAL_SUB) return bad(res, 'not_found', 404);
  if (block) q('INSERT OR IGNORE INTO blocks (user_id, blocked_id, created_at) VALUES (?, ?, ?)').run(req.user.id, u.id, now());
  else q('DELETE FROM blocks WHERE user_id = ? AND blocked_id = ?').run(req.user.id, u.id);
  const pc = q('SELECT id FROM chats WHERE pair_key = ?').get(`${Math.min(req.user.id, u.id)}:${Math.max(req.user.id, u.id)}`);
  if (pc) pushChat(pc.id);
  res.json({ ok: true, chat: pc ? chatForUser(pc.id, req.user.id) : null });
}
api.post('/users/:id/block', (req, res) => setBlock(req, res, true));
api.delete('/users/:id/block', (req, res) => setBlock(req, res, false));

// ---------- channel post comments ----------

function postForComments(req, res) {
  const id = int(req.params.id);
  const m = id && q("SELECT m.*, c.type, c.username, c.owner_id FROM messages m JOIN chats c ON c.id = m.chat_id WHERE m.id = ? AND c.type = 'channel' AND m.kind NOT IN ('system', 'gcall')").get(id);
  if (!m || (!m.username && !isMember(m.chat_id, req.user.id))) { bad(res, 'not_found', 404); return null; }
  return m;
}

function serializeComment(c) {
  const u = c.user_id ? q('SELECT * FROM users WHERE id = ?').get(c.user_id) : null;
  return { id: c.id, postId: c.post_id, user: publicUser(u), text: c.text, createdAt: c.created_at };
}

api.get('/posts/:id/comments', (req, res) => {
  const m = postForComments(req, res);
  if (!m) return;
  const rows = q('SELECT * FROM post_comments WHERE post_id = ? ORDER BY id DESC LIMIT 300').all(m.id).reverse();
  res.json({ comments: rows.map(serializeComment), canComment: isMember(m.chat_id, req.user.id), isOwner: m.owner_id === req.user.id });
});

api.post('/posts/:id/comments', sendLimiter, (req, res) => {
  const m = postForComments(req, res);
  if (!m) return;
  if (!isMember(m.chat_id, req.user.id)) return bad(res, 'subscribe_first', 403);
  const text = clean(req.body?.text, 2001);
  if (!text) return bad(res, 'empty');
  if (text.length > 2000) return bad(res, 'too_long');
  const r = q('INSERT INTO post_comments (post_id, chat_id, user_id, text, created_at) VALUES (?, ?, ?, ?, ?)').run(m.id, m.chat_id, req.user.id, text, now());
  const comment = serializeComment(q('SELECT * FROM post_comments WHERE id = ?').get(r.lastInsertRowid));
  const count = q('SELECT COUNT(*) AS n FROM post_comments WHERE post_id = ?').get(m.id).n;
  emitToChat(m.chat_id, 'comment', { chatId: m.chat_id, postId: m.id, comment, count });
  // Let the post author know (if not commenting on their own post).
  if (m.sender_id && m.sender_id !== req.user.id && !isOnline(m.sender_id)) {
    sendPush([m.sender_id], { type: 'comment', chatId: m.chat_id, title: `💬 ${req.user.name}`, body: text.slice(0, 200), tag: `post${m.id}` });
  }
  res.json({ comment, count });
});

api.delete('/comments/:id', (req, res) => {
  const id = int(req.params.id);
  const c = id && q('SELECT pc.*, ch.owner_id FROM post_comments pc JOIN chats ch ON ch.id = pc.chat_id WHERE pc.id = ?').get(id);
  if (!c) return bad(res, 'not_found', 404);
  if (c.user_id !== req.user.id && c.owner_id !== req.user.id) return bad(res, 'forbidden', 403);
  q('DELETE FROM post_comments WHERE id = ?').run(id);
  const count = q('SELECT COUNT(*) AS n FROM post_comments WHERE post_id = ?').get(c.post_id).n;
  emitToChat(c.chat_id, 'comment:delete', { chatId: c.chat_id, postId: c.post_id, commentId: id, count });
  res.json({ ok: true, count });
});

// ---------- subscriptions (paid manually: "buy" opens a DM with the seller) ----------

export function sellerUser() {
  const name = q("SELECT value FROM kv WHERE key = 'seller_username'").get()?.value;
  let u = name ? q('SELECT * FROM users WHERE username = ? AND banned = 0').get(name) : null;
  if (!u) {
    u = q('SELECT * FROM users WHERE banned = 0 AND username IS NOT NULL ORDER BY id').all().find((x) => isAdminUser(x)) || null;
  }
  return u;
}

api.get('/subscriptions', (req, res) => {
  res.json({ supporter: hasSupporter(req.user.id), supporterOffer: SUPPORTER_OFFER, plans: PLANS, seller: publicUser(sellerUser()), current: activePlan(req.user)?.id || null, until: activePlan(req.user) ? req.user.sub_until : 0 });
});

// ---------- calls ----------

api.get('/calls/ice', (req, res) => {
  const servers = [{ urls: ['stun:stun.l.google.com:19302', 'stun:stun.cloudflare.com:3478'] }];
  const secret = process.env.TURN_SECRET;
  if (secret) {
    const host = new URL(config.appOrigin).hostname;
    const username = `${Math.floor(Date.now() / 1000) + 12 * 3600}:${req.user.id}`;
    const credential = crypto.createHmac('sha1', secret).update(username).digest('base64');
    servers.push({ urls: [`turn:${host}:3478?transport=udp`, `turn:${host}:3478?transport=tcp`], username, credential });
  }
  res.json({ iceServers: servers });
});

setCallHooks({
  onInvite(call) {
    const callee = q('SELECT prefs FROM users WHERE id = ?').get(call.to);
    if (!getPrefs(callee).notifyCalls) return;
    const from = q('SELECT name FROM users WHERE id = ?').get(call.from);
    sendPush([call.to], {
      type: 'call', chatId: call.chatId, callId: call.id, title: `${call.video ? '📹 Видеозвонок' : '📞 Звонок'} от ${from?.name || 'пользователя'}`,
      body: 'Нажмите, чтобы ответить', tag: `call${call.id}`,
    }, { ttl: 40, urgency: 'high' });
  },
  onEnd(call) {
    postMessage(call.chatId, call.from, {
      kind: 'call', text: '', extra: { video: call.video, status: call.status, duration: call.duration, to: call.to },
    });
  },
});

// ---------- reactions & mute ----------

export const REACTIONS = ['👍', '❤️', '🔥', '😂', '😮', '😢', '🎉', '🍋', '🤯', '👎'];

registerPaidReactions(api,{isMember,postError:(_id,uid)=>moderationError(uid),pushMe,emitToChat,limiter:sendLimiter});

api.post('/messages/:id/react', sendLimiter, (req, res) => {
  const id = int(req.params.id);
  const m = id && q('SELECT * FROM messages WHERE id = ?').get(id);
  if (!m || m.kind === 'system' || !isMember(m.chat_id, req.user.id)) return bad(res, 'not_found', 404);
  const emoji = req.body?.emoji ?? null;
  if (emoji !== null && !REACTIONS.includes(emoji)) return bad(res, 'bad_reaction');
  if (emoji) {
    q(`INSERT INTO reactions (message_id, user_id, emoji, created_at) VALUES (?, ?, ?, ?)
       ON CONFLICT(message_id, user_id) DO UPDATE SET emoji = excluded.emoji, created_at = excluded.created_at`).run(id, req.user.id, emoji, now());
  } else {
    q('DELETE FROM reactions WHERE message_id = ? AND user_id = ?').run(id, req.user.id);
  }
  const payload = { chatId: m.chat_id, messageId: id, reactions: reactionSummary(id), userId: req.user.id, emoji };
  const inChannel = q('SELECT type FROM chats WHERE id = ?').get(m.chat_id)?.type === 'channel';
  emitToChat(m.chat_id, 'message:reactions', inChannel ? { ...payload, userId: null, emoji: null } : payload, req.user.id);
  emitToUser(req.user.id, 'message:reactions', payload);
  res.json(payload);
});

/** Private chat between two people (no bots / official account) the caller is in. */
function streakChat(req, res) {
  const id = int(req.params.id);
  const c = id && q("SELECT * FROM chats WHERE id = ? AND type = 'private'").get(id);
  if (!c || !isMember(id, req.user.id)) { bad(res, 'not_found', 404); return null; }
  const people = q('SELECT u.* FROM chat_members cm JOIN users u ON u.id = cm.user_id WHERE cm.chat_id = ?').all(id);
  if (people.length !== 2 || !people.every(isHuman)) { bad(res, 'not_available'); return null; }
  return c;
}
const setOfferStatus = (msgId, status, byId) => {
  const m = msgId && q("SELECT * FROM messages WHERE id = ? AND kind = 'streak_offer'").get(msgId);
  if (!m) return;
  q('UPDATE messages SET extra = ? WHERE id = ?').run(JSON.stringify({ status, by: byId }), m.id);
  emitToChat(m.chat_id, 'message:edit', serializeMessage(q('SELECT * FROM messages WHERE id = ?').get(m.id)));
};

api.post('/chats/:id/streak/offer', sendLimiter, (req, res) => {
  const c = streakChat(req, res);
  if (!c) return;
  { const e = postError(c.id, req.user.id); if (e) return bad(res, e, 403); }
  const err = offerStreak(c.id, req.user.id);
  if (err) return bad(res, err);
  const msg = postMessage(c.id, req.user.id, { kind: 'streak_offer', text: '', extra: { status: 'pending' } });
  setOfferMessage(c.id, msg.id);
  pushChat(c.id);
  res.json({ message: msg, chat: chatForUser(c.id, req.user.id) });
});

for (const [path, accept] of [['accept', true], ['decline', false]]) {
  api.post(`/chats/:id/streak/${path}`, (req, res) => {
    const c = streakChat(req, res);
    if (!c) return;
    const r = answerStreak(c.id, req.user.id, accept);
    if (r.error) return bad(res, r.error);
    setOfferStatus(r.offerMsg, accept ? 'accepted' : 'declined', req.user.id);
    if (accept) systemMessage(c.id, '🔥 Огонёк зажжён! Пишите друг другу каждый день, чтобы он рос');
    pushChat(c.id);
    res.json({ chat: chatForUser(c.id, req.user.id) });
  });
}

api.post('/chats/:id/streak/stop', (req, res) => {
  const c = streakChat(req, res);
  if (!c) return;
  const err = stopStreak(c.id);
  if (err) return bad(res, err);
  systemMessage(c.id, `${req.user.name} гасит огонёк`);
  pushChat(c.id);
  res.json({ chat: chatForUser(c.id, req.user.id) });
});

api.post('/chats/:id/streak/restore', (req, res) => {
  const id = int(req.params.id);
  const c = id && q("SELECT * FROM chats WHERE id = ? AND type = 'private'").get(id);
  if (!c || !isMember(id, req.user.id)) return bad(res, 'not_found', 404);
  const err = restoreStreak(id, req.user.id);
  if (err) return bad(res, err);
  pushMe(req.user.id);
  pushChat(id);
  systemMessage(id, `🔥 ${req.user.name} снова зажигает огонёк!`);
  res.json({ chat: chatForUser(id, req.user.id) });
});

api.post('/chats/:id/mute', (req, res) => {
  const id = int(req.params.id);
  if (!id || !isMember(id, req.user.id)) return bad(res, 'not_found', 404);
  q('UPDATE chat_members SET muted = ? WHERE chat_id = ? AND user_id = ?').run(req.body?.muted ? 1 : 0, id, req.user.id);
  const chat = chatForUser(id, req.user.id);
  emitToUser(req.user.id, 'chat', chat);
  res.json({ chat });
});

// ---------- search & resolve ----------

api.get('/search', searchLimiter, (req, res) => {
  const raw = clean(req.query.q, 64).replace(/^@/, '');
  if (raw.length < 2) return res.json({ users: [], channels: [] });
  const like = raw.replace(/[\\%_]/g, (c) => `\\${c}`);
  const users = q(`SELECT * FROM users
                   WHERE banned = 0 AND username IS NOT NULL AND id != ?
                     AND (username LIKE ? ESCAPE '\\' OR name LIKE ? ESCAPE '\\')
                   ORDER BY (username = ?) DESC, verified DESC, (username LIKE ? ESCAPE '\\') DESC, username
                   LIMIT 15`).all(req.user.id, `${like}%`, `%${like}%`, raw, `${like}%`);
  const channels = q(`SELECT c.*, (SELECT COUNT(*) FROM chat_members WHERE chat_id = c.id) AS subs FROM chats c
                      WHERE c.type = 'channel' AND c.username IS NOT NULL
                        AND (c.username LIKE ? ESCAPE '\\' OR c.title LIKE ? ESCAPE '\\')
                      ORDER BY (c.username = ?) DESC, c.verified DESC, subs DESC LIMIT 15`).all(`${like}%`, `%${like}%`, raw);
  res.json({ users: users.map(publicUser), channels: channels.map(channelPublic) });
});

api.get('/resolve/:username', (req, res) => {
  const name = String(req.params.username).replace(/^@/, '');
  if (!USERNAME_RE.test(name)) return bad(res, 'not_found', 404);
  const u = q('SELECT * FROM users WHERE username = ? AND banned = 0').get(name);
  if (u) return res.json({ type: 'user', user: publicUser(u) });
  const c = q("SELECT * FROM chats WHERE username = ? AND type = 'channel'").get(name);
  if (c) return res.json({ type: 'channel', channel: channelPublic(c), chat: chatForUser(c.id, req.user.id) });
  bad(res, 'not_found', 404);
});

// ---------- channels ----------

const channelLimiter = rateLimit({
  windowMs: 60 * 60_000, limit: 10, standardHeaders: 'draft-7', legacyHeaders: false,
  keyGenerator: (req) => `u${req.user?.id}`,
});

function publicChannel(id) {
  return id ? q("SELECT * FROM chats WHERE id = ? AND type = 'channel' AND username IS NOT NULL").get(id) : null;
}

api.get('/channels/popular', (req, res) => {
  const rows = q(`SELECT c.*, (SELECT COUNT(*) FROM chat_members WHERE chat_id = c.id) AS subs FROM chats c
                  WHERE c.type = 'channel' AND c.username IS NOT NULL
                  ORDER BY c.verified DESC, subs DESC, c.last_msg_id DESC LIMIT 20`).all();
  res.json({ channels: rows.map(channelPublic) });
});

api.post('/channels', channelLimiter, (req, res) => {
  const title = clean(req.body?.title, 64);
  const description = clean(req.body?.description, 255);
  const isPrivate = !!req.body?.isPrivate;
  const username = isPrivate ? null : String(req.body?.username || '').replace(/^@/, '');
  if (!title) return bad(res, 'bad_title');
  if (!isPrivate) {
    const err = checkUsername(username);
    if (err) return bad(res, err);
  }
  const id = tx(() => {
    const r = q("INSERT INTO chats (type, title, description, username, invite_token, owner_id, created_at) VALUES ('channel', ?, ?, ?, ?, ?, ?)")
      .run(title, description, username, newInviteToken(), req.user.id, now());
    const cid = Number(r.lastInsertRowid);
    q("INSERT INTO chat_members (chat_id, user_id, role, joined_at) VALUES (?, ?, 'owner', ?)").run(cid, req.user.id, now());
    return cid;
  });
  systemMessage(id, `Канал «${title}» создан`);
  audit(req.user.id, req.ip, 'channel_create', { chatId: id, username });
  res.json({ chat: chatForUser(id, req.user.id) });
});

// Invite links work for both private and public channels: /join/<token>.
function channelByInvite(token) {
  const t = String(token || '');
  return /^[A-Za-z0-9_-]{8,32}$/.test(t) ? q("SELECT * FROM chats WHERE invite_token = ? AND type = 'channel'").get(t) : null;
}

api.get('/channels/invite/:token', (req, res) => {
  const c = channelByInvite(req.params.token);
  if (!c) return bad(res, 'invite_invalid', 404);
  res.json({ channel: channelPublic(c), chat: chatForUser(c.id, req.user.id) });
});

api.post('/channels/invite/:token/join', channelLimiter, (req, res) => {
  const c = channelByInvite(req.params.token);
  if (!c) return bad(res, 'invite_invalid', 404);
  q('INSERT OR IGNORE INTO chat_members (chat_id, user_id, joined_at, last_read_id) VALUES (?, ?, ?, ?)').run(c.id, req.user.id, now(), c.last_msg_id);
  res.json({ chat: chatForUser(c.id, req.user.id) });
});

api.post('/channels/:id/invite-reset', (req, res) => {
  const c = groupAsAdmin(req, res, ['channel']);
  if (!c) return;
  q('UPDATE chats SET invite_token = ? WHERE id = ?').run(newInviteToken(), c.id);
  audit(req.user.id, req.ip, 'channel_invite_reset', { chatId: c.id });
  res.json({ chat: chatForUser(c.id, req.user.id) });
});

api.get('/channels/:id', (req, res) => {
  const id = int(req.params.id);
  const c = publicChannel(id) || (isMember(id, req.user.id) && q("SELECT * FROM chats WHERE id = ? AND type = 'channel'").get(id));
  if (!c) return bad(res, 'not_found', 404);
  res.json({ channel: channelPublic(c), chat: chatForUser(c.id, req.user.id) });
});

// Read-only preview for people who haven't subscribed yet.
api.get('/channels/:id/messages', (req, res) => {
  const c = publicChannel(int(req.params.id));
  if (!c) return bad(res, 'not_found', 404);
  if(c.id===Number(kvGet('official_news_channel')))announceReleasedUpdates();
  const before = int(req.query.before);
  const rows = (before
    ? q('SELECT * FROM messages WHERE chat_id = ? AND id < ? ORDER BY id DESC LIMIT ?').all(c.id, before, PAGE)
    : q('SELECT * FROM messages WHERE chat_id = ? ORDER BY id DESC LIMIT ?').all(c.id, PAGE)).reverse();
  res.json({ messages: rows.map((m) => serializeMessage(m, req.user.id)), hasMore: rows.length === PAGE });
});

// Unique views: every person who actually saw a post counts once (subscribers and preview readers).
api.post('/channels/:id/views', (req, res) => {
  const c = publicChannel(int(req.params.id)) || (isMember(int(req.params.id), req.user.id) && q("SELECT * FROM chats WHERE id = ? AND type = 'channel'").get(int(req.params.id)));
  if (!c) return bad(res, 'not_found', 404);
  const ids = (Array.isArray(req.body?.ids) ? req.body.ids : []).map(int).filter(Boolean).slice(0, 100);
  const ins = q('INSERT OR IGNORE INTO post_views (message_id, user_id) SELECT id, ? FROM messages WHERE id = ? AND chat_id = ? AND kind != \'system\'');
  const inc = q('UPDATE messages SET views = views + 1 WHERE id = ?');
  tx(() => { for (const mid of ids) if (ins.run(req.user.id, mid, c.id).changes) inc.run(mid); });
  res.json({ ok: true });
});

api.post('/channels/:id/join', channelLimiter, (req, res) => {
  const c = publicChannel(int(req.params.id));
  if (!c) return bad(res, 'not_found', 404);
  q('INSERT OR IGNORE INTO chat_members (chat_id, user_id, joined_at, last_read_id) VALUES (?, ?, ?, ?)').run(c.id, req.user.id, now(), c.last_msg_id);
  res.json({ chat: chatForUser(c.id, req.user.id) });
});

api.post('/channels/:id/leave', (req, res) => {
  const id = int(req.params.id);
  const m = id && q("SELECT cm.role FROM chat_members cm JOIN chats c ON c.id = cm.chat_id WHERE cm.chat_id = ? AND cm.user_id = ? AND c.type = 'channel' AND c.community_id IS NULL").get(id, req.user.id);
  if (!m) return bad(res, 'not_found', 404);
  if (m.role === 'owner') return bad(res, 'owner_cannot_leave');
  q('DELETE FROM chat_members WHERE chat_id = ? AND user_id = ?').run(id, req.user.id);
  kickFromChatCall(id, req.user.id);
  emitToUser(req.user.id, 'chat:removed', { chatId: id });
  res.json({ ok: true });
});

api.patch('/channels/:id', (req, res) => {
  const c = groupAsAdmin(req, res, ['channel']);
  if (!c) return;
  const title = req.body?.title !== undefined ? clean(req.body.title, 64) : c.title;
  const description = req.body?.description !== undefined ? clean(req.body.description, 255) : c.description;
  let username = c.username;
  if (req.body?.isPrivate === true) username = null;
  else if (req.body?.username !== undefined) {
    username = String(req.body.username).replace(/^@/, '');
    if (username.toLowerCase() !== String(c.username || '').toLowerCase()) {
      const err = checkUsername(username);
      if (err) return bad(res, err);
    }
  }
  if (!title) return bad(res, 'bad_title');
  q('UPDATE chats SET title = ?, description = ?, username = ?, invite_token = COALESCE(invite_token, ?) WHERE id = ?')
    .run(title, description, username, newInviteToken(), c.id);
  pushChat(c.id);
  res.json({ chat: chatForUser(c.id, req.user.id) });
});

// Subscriber list: only the channel's owner and admins may see who is subscribed.
function channelStaff(req, res) {
  const id = int(req.params.id);
  const c = id && q("SELECT c.*, cm.role FROM chats c JOIN chat_members cm ON cm.chat_id = c.id AND cm.user_id = ? WHERE c.id = ? AND c.type = 'channel' AND c.community_id IS NULL")
    .get(req.user.id, id);
  if (!c) { bad(res, 'not_found', 404); return null; }
  if (c.role !== 'owner' && c.role !== 'admin') { bad(res, 'forbidden', 403); return null; }
  return c;
}

api.get('/channels/:id/subscribers', searchLimiter, (req, res) => {
  const c = channelStaff(req, res);
  if (!c) return;
  const raw = clean(req.query.q, 64).replace(/^@/, '');
  const like = `%${raw.replace(/[\\%_]/g, (ch) => `\\${ch}`)}%`;
  const rows = q(`SELECT u.*, cm.role, cm.joined_at FROM chat_members cm JOIN users u ON u.id = cm.user_id
                  WHERE cm.chat_id = ? AND (? = '' OR u.username LIKE ? ESCAPE '\\' OR u.name LIKE ? ESCAPE '\\')
                  ORDER BY cm.role = 'owner' DESC, cm.role = 'admin' DESC, cm.joined_at DESC LIMIT 500`).all(c.id, raw, like, like);
  res.json({
    total: q('SELECT COUNT(*) AS n FROM chat_members WHERE chat_id = ?').get(c.id).n,
    subscribers: rows.map((u) => ({ ...publicUser(u), role: u.role, joinedAt: u.joined_at })),
  });
});

api.delete('/channels/:id/subscribers/:userId', (req, res) => {
  const c = channelStaff(req, res);
  if (!c) return;
  const uid = int(req.params.userId);
  const m = uid && q('SELECT role FROM chat_members WHERE chat_id = ? AND user_id = ?').get(c.id, uid);
  if (!m) return bad(res, 'not_found', 404);
  if (m.role === 'owner' || (m.role === 'admin' && c.role !== 'owner')) return bad(res, 'forbidden', 403);
  q('DELETE FROM chat_members WHERE chat_id = ? AND user_id = ?').run(c.id, uid);
  kickFromChatCall(c.id, uid);
  emitToUser(uid, 'chat:removed', { chatId: c.id });
  pushChat(c.id);
  res.json({ ok: true });
});

api.post('/channels/:id/verify-request', (req, res) => {
  const c = groupAsAdmin(req, res, ['channel']);
  if (!c) return;
  if (c.verified) return bad(res, 'already_verified');
  q('UPDATE chats SET verify_requested = ? WHERE id = ?').run(now(), c.id);
  audit(req.user.id, req.ip, 'channel_verify_request', { chatId: c.id, username: c.username });
  res.json({ chat: chatForUser(c.id, req.user.id) });
});

export function deleteChat(chatId) {
  const c = q('SELECT * FROM chats WHERE id = ?').get(chatId);
  if (!c) return;
  const members = memberIds(chatId);
  kickFromChatCall(chatId, null);
  deleteMediaFile(c.avatar);
  for (const m of q('SELECT name FROM media WHERE chat_id = ?').all(chatId)) deleteMediaFile(m.name);
  q('DELETE FROM chats WHERE id = ?').run(chatId);
  emitToUsers(members, 'chat:removed', { chatId });
}

api.delete('/channels/:id', (req, res) => {
  const c = groupAsAdmin(req, res, ['channel']);
  if (!c) return;
  deleteChat(c.id);
  audit(req.user.id, req.ip, 'channel_delete', { chatId: c.id, username: c.username });
  res.json({ ok: true });
});

// ---------- group calls: chat message that shows the call and its result ----------

setGroupCallHooks({
  onStart(room, starterId) {
    // Voice rooms of a community are always "open": no chat message per session.
    if (q('SELECT ckind FROM chats WHERE id = ?').get(room.chatId)?.ckind === 'voice') return null;
    const msg = insertMessage(room.chatId, starterId, { kind: 'gcall', extra: { roomId: room.id, status: 'active', video: room.video, live: !!room.live } });
    broadcastNewMessage(room.chatId, msg);
    return msg.id;
  },
  onEnd(room, duration) {
    if (!room.msgId) return;
    const m = q('SELECT * FROM messages WHERE id = ?').get(room.msgId);
    if (!m) return;
    const extra = { ...(m.extra ? JSON.parse(m.extra) : {}), status: 'ended', duration, peak: room.peak };
    q('UPDATE messages SET extra = ? WHERE id = ?').run(JSON.stringify(extra), m.id);
    emitToChat(m.chat_id, 'message:edit', serializeMessage(q('SELECT * FROM messages WHERE id = ?').get(m.id)));
  },
});

// Rooms live in memory: after a restart, calls that were running are over.
for (const m of q(`SELECT id, extra FROM messages WHERE kind = 'gcall' AND extra LIKE '%"status":"active"%'`).all()) {
  q('UPDATE messages SET extra = ? WHERE id = ?').run(JSON.stringify({ ...JSON.parse(m.extra), status: 'ended' }), m.id);
}

// ---------- stories (24 h, visible to people you have a private chat with) ----------

const STORY_TTL = 24 * 3600_000;
const STORY_BGS = 8;
const storyLimiter = rateLimit({
  windowMs: 60 * 60_000, limit: 30, standardHeaders: 'draft-7', legacyHeaders: false,
  keyGenerator: (req) => `u${req.user?.id}`,
});

/** People who share a private chat with `userId` (and aren't blocked either way). */
function contactIds(userId) {
  return q(`SELECT DISTINCT cm2.user_id AS id FROM chat_members cm1
            JOIN chats c ON c.id = cm1.chat_id AND c.type = 'private'
            JOIN chat_members cm2 ON cm2.chat_id = c.id AND cm2.user_id != cm1.user_id
            JOIN users u ON u.id = cm2.user_id AND u.banned = 0
            WHERE cm1.user_id = ?
              AND NOT EXISTS (SELECT 1 FROM blocks b WHERE (b.user_id = cm1.user_id AND b.blocked_id = cm2.user_id)
                                                     OR (b.user_id = cm2.user_id AND b.blocked_id = cm1.user_id))`).all(userId).map((r) => r.id);
}

function canSeeStory(st, viewerId) {
  return st && st.expires_at > now() && (st.user_id === viewerId || contactIds(st.user_id).includes(viewerId));
}

function serializeStory(st, viewerId) {
  const mine = st.user_id === viewerId;
  const v = q('SELECT reaction FROM story_views WHERE story_id = ? AND user_id = ?').get(st.id, viewerId);
  return {
    id: st.id, userId: st.user_id, kind: st.kind, file: mediaUrl(st.file), width: st.width, height: st.height,
    text: st.text, bg: st.bg, createdAt: st.created_at, expiresAt: st.expires_at,
    seen: mine || !!v, myReaction: v?.reaction || null,
    views: mine ? q('SELECT COUNT(*) AS n FROM story_views WHERE story_id = ?').get(st.id).n : undefined,
  };
}

const notifyStories = (userId) => emitToUsers([userId, ...contactIds(userId)], 'stories', { userId });

api.get('/stories', (req, res) => {
  const me = req.user.id;
  const ids = [me, ...contactIds(me)];
  const feed = [];
  for (const uid of ids) {
    const rows = q('SELECT * FROM stories WHERE user_id = ? AND expires_at > ? ORDER BY id').all(uid, now());
    if (!rows.length) continue;
    const u = q('SELECT * FROM users WHERE id = ?').get(uid);
    const stories = rows.map((st) => serializeStory(st, me));
    feed.push({ user: publicUser(u), stories, allSeen: stories.every((x) => x.seen), last: rows.at(-1).id });
  }
  feed.sort((a, b) => (b.user.id === me) - (a.user.id === me) || a.allSeen - b.allSeen || b.last - a.last);
  res.json({ feed });
});

api.post('/stories', featureGate('stories'), storyLimiter, upload.single('file'), (req, res) => {
  const me = req.user.id;
  if (q('SELECT COUNT(*) AS n FROM stories WHERE user_id = ? AND expires_at > ?').get(me, now()).n >= 30) return bad(res, 'too_many_stories');
  const text = clean(req.body?.text, 700);
  const bg = Math.min(STORY_BGS - 1, Math.max(0, Number(req.body?.bg) | 0));
  let kind = 'text', file = null, w = null, hgt = null;
  if (req.file) {
    // Story photos are public-by-link like avatars (random 128-bit names) and are deleted on expiry.
    const img = saveImage(req.file, { ownerId: me, kind: 'avatar' });
    kind = 'image'; file = img.name; w = img.w; hgt = img.h;
  } else if (!text) return bad(res, 'empty');
  const t = now();
  const r = q('INSERT INTO stories (user_id, kind, file, width, height, text, bg, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run(me, kind, file, w, hgt, text, bg, t, t + STORY_TTL);
  notifyStories(me);
  res.json({ story: serializeStory(q('SELECT * FROM stories WHERE id = ?').get(Number(r.lastInsertRowid)), me) });
});

api.delete('/stories/:id', (req, res) => {
  const st = int(req.params.id) && q('SELECT * FROM stories WHERE id = ?').get(int(req.params.id));
  if (!st || st.user_id !== req.user.id) return bad(res, 'not_found', 404);
  q('DELETE FROM stories WHERE id = ?').run(st.id);
  deleteMediaFile(st.file);
  notifyStories(req.user.id);
  res.json({ ok: true });
});

api.post('/stories/:id/view', (req, res) => {
  const st = int(req.params.id) && q('SELECT * FROM stories WHERE id = ?').get(int(req.params.id));
  if (!canSeeStory(st, req.user.id)) return bad(res, 'not_found', 404);
  if (st.user_id !== req.user.id) {
    const r = q('INSERT OR IGNORE INTO story_views (story_id, user_id, at) VALUES (?, ?, ?)').run(st.id, req.user.id, now());
    if (r.changes) emitToUser(st.user_id, 'story:view', { storyId: st.id, views: q('SELECT COUNT(*) AS n FROM story_views WHERE story_id = ?').get(st.id).n });
  }
  res.json({ ok: true });
});

api.get('/stories/:id/views', (req, res) => {
  const st = int(req.params.id) && q('SELECT * FROM stories WHERE id = ?').get(int(req.params.id));
  if (!st || st.user_id !== req.user.id) return bad(res, 'not_found', 404);
  const rows = q(`SELECT v.at, v.reaction, u.* FROM story_views v JOIN users u ON u.id = v.user_id
                  WHERE v.story_id = ? ORDER BY (v.reaction IS NOT NULL) DESC, v.at DESC LIMIT 500`).all(st.id);
  res.json({ views: rows.map((r) => ({ user: publicUser(r), at: r.at, reaction: r.reaction })) });
});

/** Replies and reactions to a story arrive in the private chat with its author (like Telegram). */
function storyMessage(req, st, text) {
  const chatId = ensurePrivateChat(req.user.id, st.user_id);
  const e = postError(chatId, req.user.id);
  if (e) return { error: e };
  const extra = { story: { id: st.id, userId: st.user_id, kind: st.kind, file: mediaUrl(st.file), text: st.text.slice(0, 120), bg: st.bg, expiresAt: st.expires_at } };
  return { message: postMessage(chatId, req.user.id, { text, extra }), chatId };
}

api.post('/stories/:id/reply', sendLimiter, (req, res) => {
  const st = int(req.params.id) && q('SELECT * FROM stories WHERE id = ?').get(int(req.params.id));
  if (!canSeeStory(st, req.user.id) || st.user_id === req.user.id) return bad(res, 'not_found', 404);
  const text = clean(req.body?.text, MAX_TEXT);
  if (!text) return bad(res, 'empty');
  const r = storyMessage(req, st, text);
  if (r.error) return bad(res, r.error, 403);
  res.json(r);
});

api.post('/stories/:id/react', sendLimiter, (req, res) => {
  const st = int(req.params.id) && q('SELECT * FROM stories WHERE id = ?').get(int(req.params.id));
  if (!canSeeStory(st, req.user.id) || st.user_id === req.user.id) return bad(res, 'not_found', 404);
  const emoji = String(req.body?.emoji || '');
  if (!REACTIONS.includes(emoji)) return bad(res, 'bad_reaction');
  q(`INSERT INTO story_views (story_id, user_id, at, reaction) VALUES (?, ?, ?, ?)
     ON CONFLICT(story_id, user_id) DO UPDATE SET reaction = excluded.reaction`).run(st.id, req.user.id, now(), emoji);
  const r = storyMessage(req, st, emoji);
  if (r.error) return bad(res, r.error, 403);
  res.json(r);
});

// Expired stories: delete rows and photos.
function purgeStories() {
  for (const st of q('SELECT id, file FROM stories WHERE expires_at <= ?').all(now())) {
    q('DELETE FROM stories WHERE id = ?').run(st.id);
    deleteMediaFile(st.file);
  }
}
purgeStories();
setInterval(purgeStories, 10 * 60_000).unref();

api.use((err, req, res, next) => {
  if (err?.code === 'LIMIT_FILE_SIZE') return bad(res, 'file_too_large', 413);
  if (err?.name === 'MulterError') return bad(res, 'bad_upload');
  if (err?.status === 400) return bad(res, err.message);
  next(err);
});

// Provision the official news channel once; only project admins become publishers.
const newsOwner=officialUser();
ensureNewsChannel(newsOwner,q('SELECT * FROM users WHERE banned=0').all().filter(isAdminUser));

const newsMentionCleanupKey = 'official-news:retired-reference-cleanup-v1';

function cleanOfficialNews(channelId) {
  if (kvGet(newsMentionCleanupKey)) return;
  const mention = /изра[ие]л|ізра[ії]л|isra[eë]l|ישראל|🇮🇱/iu;
  const removed = new Set(['news:israel-flag-gift-2026-12-17', 'news:israel-flag-retirement-2026-12-21']
    .map(key => Number(kvGet(key))).filter(Boolean));
  const affected = q('SELECT * FROM messages WHERE chat_id=?').all(channelId)
    .filter(message => removed.has(message.id) || mention.test(message.text) || mention.test(message.extra || ''));
  for (const message of affected) {
    // Keep an admin-only recovery copy before editing the published channel.
    const key = newsMentionCleanupKey + ':post:' + message.id;
    if (!kvGet(key)) kvSet(key, JSON.stringify(message));
    const text = message.text.split(/\n\s*\n/u).filter(paragraph => !mention.test(paragraph)).join('\n\n').trim();
    if (removed.has(message.id) || !text || mention.test(message.extra || '')) {
      removeMessage(message);
    } else {
      q('UPDATE messages SET text=?, edited_at=? WHERE id=? AND chat_id=?').run(text, now(), message.id, channelId);
      emitToChat(channelId, 'message:edit', serializeMessage(q('SELECT * FROM messages WHERE id=?').get(message.id)));
    }
  }
  kvSet(newsMentionCleanupKey, affected.length);
}

// Released product news is published only once, after the HTTP server starts successfully.
export function announceReleasedUpdates() {
  const channel = officialNewsChannel();
  cleanOfficialNews(channel.id);
  const updates=[
    {key:'news:referral-week-2026-11-18',text:'🎁 Обновление приглашений\n\nЗа новое приглашение теперь начисляется 7 дней подписки вместо 30: другу — Plus, пригласившему — продление действующей подписки или Plus, если её нет.\n\nУже выданные сроки подписок не сокращаются.'},
    {key:'news:anon-self-profile-fix-2026-11-18',text:'🛠 Исправление профиля\n\nУбрали кнопку анонимного сообщения самому себе: в собственном профиле она больше не показывается и не вызывает ошибку. В чужих профилях анонимные сообщения доступны, если получатель их разрешил.'},
    {key:'news:interface-music-gifts-2026-11-20',text:'🍋 Большое обновление Limochat\n\nНовая нижняя навигация, настройки с поиском и вкладки профиля. Боковое меню заменили разделом «Возможности». В настройках интерфейса можно вернуть старое оформление.\n\n🎵 В профиле появились плейлисты и регулировка громкости с сохранением уровня.\n\n🎁 Коллекционные подарки теперь видны в чужих профилях. Любой свой подарок можно скрыть из профиля и затем вернуть — нажмите на него. Скрытие не удаляет старые сообщения о подарке и объявления на площадке.\n\n🛠 Исправлены прокрутка экранов, отсутствующие иконки и расположение версии приложения.'},
  ];
  for(const update of [...updates,...RELEASE_NEWS]){
    const message=tx(()=>{
      const channel=q('SELECT * FROM chats WHERE id=?').get(Number(kvGet('official_news_channel'))||0);
      if(!channel)return null;
      const previous=Number(kvGet(update.key));
      if(previous&&q('SELECT 1 FROM messages WHERE id=? AND chat_id=?').get(previous,channel.id))return null;
      const message=insertMessage(channel.id,officialUser().id,{kind:'text',text:update.text});
      kvSet(update.key,message.id);
      return message;
    });
    if(message)broadcastNewMessage(message.chat_id,message);
  }
}
