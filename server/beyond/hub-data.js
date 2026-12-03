import { hubError } from './layouts.js';

export function createHubData({ db, familyPolicy = () => null, activeRoomForChat = () => null, updates = [], activePlan = () => null }) {
  const q = sql => db.prepare(sql);
  function scope(uid) {
    const p = familyPolicy(uid) || {};
    return { channels: Number(!!p.channels), bots: Number(!!p.bots) };
  }
  const permitted = `cm.user_id=:uid AND cm.hidden_at=0
    AND (:channels=0 OR c.type<>'channel')
    AND (:bots=0 OR NOT EXISTS(SELECT 1 FROM chat_members bm JOIN users bu ON bu.id=bm.user_id WHERE bm.chat_id=c.id AND bu.google_sub LIKE 'bot:%'))`;
  function params(uid) { return { uid, ...scope(uid) }; }
  function chat(uid, id) {
    if (!Number.isSafeInteger(id) || id < 1) throw hubError('hub_chat_unavailable', 404);
    const row = q(`SELECT c.id FROM chats c JOIN chat_members cm ON cm.chat_id=c.id WHERE ${permitted} AND c.id=:id`).get({ ...params(uid), id });
    if (!row) throw hubError('hub_chat_unavailable', 404);
    return row;
  }
  return {
    capabilities: { messages: true, pulse: true, account: true, notes: true, updates: true, rooms: true, cloud: false, spaces: false, miniapps: false },
    load(type, user, options = {}) {
      const uid = user.id;
      if (type === 'account') return { id: uid, name: user.name, username: user.username, avatar: user.avatar, coins: user.coins, subscription: activePlan(user)?.id || null };
      if (type === 'messages') {
        const limit = Number(options.limit || 5), mode = options.mode || 'recent';
        if (!Number.isInteger(limit) || limit < 1 || limit > 8 || !['recent', 'pinned', 'unread'].includes(mode)) throw hubError('hub_bad_setting');
        return { items: q(`SELECT c.id,c.type,CASE WHEN c.type='private' THEN peer.name ELSE c.title END title,
          c.avatar,peer.avatar peerAvatar,cm.pinned_at pinnedAt,m.id messageId,m.kind,m.text,m.created_at createdAt,
          (SELECT count(*) FROM messages um WHERE um.chat_id=c.id AND um.id>cm.last_read_id AND um.sender_id<>:uid) unread
          FROM chats c JOIN chat_members cm ON cm.chat_id=c.id
          LEFT JOIN chat_members pm ON pm.chat_id=c.id AND pm.user_id<>:uid AND c.type='private'
          LEFT JOIN users peer ON peer.id=pm.user_id LEFT JOIN messages m ON m.id=c.last_msg_id AND m.chat_id=c.id
          WHERE ${permitted} ${mode === 'pinned' ? 'AND cm.pinned_at>0' : ''}
          ${mode === 'unread' ? 'AND EXISTS(SELECT 1 FROM messages um WHERE um.chat_id=c.id AND um.id>cm.last_read_id AND um.sender_id<>:uid)' : ''}
          ORDER BY cm.pinned_at DESC,c.last_msg_id DESC,c.id DESC LIMIT :limit`).all({ ...params(uid), limit }) };
      }
      if (type === 'notes') {
        const id = options.chatId ? Number(options.chatId) : q("SELECT id FROM chats WHERE pair_key=?").get(`saved:${uid}`)?.id;
        if (!id) return { chatId: null, text: '' };
        chat(uid, id);
        return { chatId: id, text: q('SELECT note FROM workspace_chats WHERE user_id=? AND chat_id=?').get(uid, id)?.note || '' };
      }
      if (type === 'updates') return { items: updates.slice(-4).reverse().map(u => ({ id: u.key, text: u.text })) };
      if (type === 'rooms') {
        const candidates = q(`SELECT c.id,c.title FROM chats c JOIN chat_members cm ON cm.chat_id=c.id WHERE ${permitted} ORDER BY c.last_msg_id DESC LIMIT 100`).all(params(uid));
        return { items: candidates.map(c => ({ chatId: c.id, title: c.title, call: activeRoomForChat(c.id) })).filter(c => c.call).slice(0, 6) };
      }
      if (type === 'pulse') {
        const username = String(user.username || '').toLowerCase();
        const candidates = q(`SELECT m.id,m.chat_id chatId,m.text,m.created_at createdAt,EXISTS(SELECT 1 FROM messages original WHERE original.id=m.reply_to AND original.chat_id=m.chat_id AND original.sender_id=:uid) isReply FROM messages m
          JOIN chats c ON c.id=m.chat_id JOIN chat_members cm ON cm.chat_id=c.id
          WHERE ${permitted} AND m.sender_id<>:uid AND m.id>cm.last_read_id AND m.created_at>:since
          AND (instr(lower(m.text),:mention)>0 OR EXISTS(SELECT 1 FROM messages original WHERE original.id=m.reply_to AND original.chat_id=m.chat_id AND original.sender_id=:uid))
          ORDER BY m.id DESC LIMIT 32`).all({ ...params(uid), since: Date.now() - 7 * 86400000, mention: '@' + username });
        const mention=new RegExp('(^|[^a-z0-9_])@'+username+'(?![a-z0-9_])','i');
        return { items: candidates.filter(m=>m.isReply||mention.test(m.text)).slice(0,8), tasks: q('SELECT count(*) n FROM workspace_tasks WHERE user_id=? AND done=0').get(uid).n };
      }
      throw hubError('hub_widget_unavailable', 503);
    },
  };
}
