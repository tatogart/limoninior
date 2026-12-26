import { WIDGETS, defaultLayout } from '../../public/js/beyond/widget-registry.js';

export const HUB_LIMITS = Object.freeze({ layouts: 12, widgets: 24, name: 80 });
const own = (o, k) => Object.hasOwn(o, k);
const object = o => o !== null && typeof o === 'object' && !Array.isArray(o);
export const hubError = (code, status = 400, extra = {}) => Object.assign(new Error(code), { code, status, ...extra });
const validId = id => typeof id === 'string' && /^[a-zA-Z0-9_-]{1,64}$/.test(id);

export function validateLayout(input) {
  if (!object(input) || Object.keys(input).some(k => k !== 'widgets') || !Array.isArray(input.widgets) || input.widgets.length > HUB_LIMITS.widgets) throw hubError('hub_bad_layout');
  const seen = new Set();
  return { widgets: input.widgets.map(w => {
    if (!object(w) || Object.keys(w).some(k => !['id', 'type', 'width', 'height', 'settings'].includes(k)) || !validId(w.id) || seen.has(w.id) || typeof w.type !== 'string' || !own(WIDGETS, w.type)) throw hubError('hub_bad_widget');
    seen.add(w.id);
    if (![w.width, w.height].every(n => Number.isInteger(n) && n >= 1 && n <= 3) || !object(w.settings)) throw hubError('hub_bad_widget');
    const settings = {};
    for (const [key, value] of Object.entries(w.settings)) {
      if (!WIDGETS[w.type].settings.includes(key)) throw hubError('hub_bad_setting');
      if (key === 'mode' && !['recent', 'unread', 'pinned'].includes(value)) throw hubError('hub_bad_setting');
      if (key === 'limit' && (!Number.isInteger(value) || value < 1 || value > 8)) throw hubError('hub_bad_setting');
      if (key === 'chatId' && (!Number.isSafeInteger(value) || value < 1)) throw hubError('hub_bad_setting');
      settings[key] = value;
    }
    return { id: w.id, type: w.type, width: w.width, height: w.height, settings };
  }) };
}

function version(v) { if (!Number.isSafeInteger(v) || v < 0 || v >= Number.MAX_SAFE_INTEGER) throw hubError('hub_bad_version'); return v; }
function name(v) { if (typeof v !== 'string' || !v.trim() || v.trim().length > HUB_LIMITS.name || /[\x00-\x1f]/.test(v)) throw hubError('hub_bad_name'); return v.trim(); }
function atomic(db, fn) {
  db.exec('BEGIN IMMEDIATE');
  try { const result = fn(); db.exec('COMMIT'); return result; }
  catch (error) { db.exec('ROLLBACK'); throw error; }
}

export function createHubStore(db, clock = Date.now) {
  const q = sql => db.prepare(sql);
  const decode = r => r ? { id: r.id, name: r.name, layout: JSON.parse(r.layout), version: r.version, updatedAt: r.updated_at } : null;
  const get = (uid, id) => decode(q('SELECT * FROM beyond_hub_layouts WHERE user_id=? AND id=?').get(uid, id));
  const member = (uid, id) => !!q('SELECT 1 FROM chat_members WHERE user_id=? AND chat_id=?').get(uid, id);
  function checkChats(uid, layout) {
    for (const w of layout.widgets) if (w.settings.chatId && !member(uid, w.settings.chatId)) throw hubError('hub_chat_unavailable', 403);
  }
  return {
    list(uid) { return q('SELECT * FROM beyond_hub_layouts WHERE user_id=? ORDER BY updated_at DESC,id LIMIT ?').all(uid, HUB_LIMITS.layouts).map(decode); },
    get,
    save(uid, id, input) {
      if (!validId(id) || !object(input) || Object.keys(input).some(k => !['name', 'layout', 'version'].includes(k))) throw hubError('hub_bad_layout');
      const expected = version(input.version), title = name(input.name), layout = validateLayout(input.layout);
      return atomic(db, () => {
        checkChats(uid, layout);
        const current = get(uid, id);
        if ((current?.version ?? 0) !== expected) throw hubError('hub_conflict', 409, { current });
        if (!current && q('SELECT count(*) AS n FROM beyond_hub_layouts WHERE user_id=?').get(uid).n >= HUB_LIMITS.layouts) throw hubError('hub_layout_limit', 409);
        q(`INSERT INTO beyond_hub_layouts(user_id,id,name,layout,version,updated_at) VALUES(?,?,?,?,?,?)
          ON CONFLICT(user_id,id) DO UPDATE SET name=excluded.name,layout=excluded.layout,version=excluded.version,updated_at=excluded.updated_at`)
          .run(uid, id, title, JSON.stringify(layout), expected + 1, clock());
        return get(uid, id);
      });
    },
    remove(uid, id, expected) {
      if (!validId(id)) throw hubError('hub_bad_layout');
      version(expected);
      return atomic(db, () => {
        const current = get(uid, id);
        if (!current) throw hubError('hub_not_found', 404);
        if (current.version !== expected) throw hubError('hub_conflict', 409, { current });
        if (q('SELECT 1 FROM beyond_hub_preferences WHERE user_id=? AND active_layout=?').get(uid, id)) throw hubError('hub_layout_active', 409);
        q('DELETE FROM beyond_hub_layouts WHERE user_id=? AND id=?').run(uid, id);
      });
    },
    preferences(uid) {
      const r = q('SELECT * FROM beyond_hub_preferences WHERE user_id=?').get(uid);
      return r ? { startScreen: r.start_screen, activeLayout: r.active_layout, lastChatId: r.last_chat_id && member(uid, r.last_chat_id) ? r.last_chat_id : null, version: r.version } : { startScreen: 'chats', activeLayout: null, lastChatId: null, version: 0 };
    },
    savePreferences(uid, input) {
      if (!object(input) || Object.keys(input).some(k => !['startScreen', 'activeLayout', 'lastChatId', 'version'].includes(k))) throw hubError('hub_bad_preferences');
      const expected = version(input.version);
      // Spaces cannot be selected until a real Spaces implementation exists.
      if (!['chats', 'hub', 'last_chat'].includes(input.startScreen) || !(input.activeLayout === null || validId(input.activeLayout)) || !(input.lastChatId === null || Number.isSafeInteger(input.lastChatId) && input.lastChatId > 0)) throw hubError('hub_bad_preferences');
      return atomic(db, () => {
        if (input.activeLayout && !get(uid, input.activeLayout)) throw hubError('hub_not_found', 404);
        if (input.lastChatId && !member(uid, input.lastChatId)) throw hubError('hub_chat_unavailable', 403);
        const current = this.preferences(uid);
        if (current.version !== expected) throw hubError('hub_conflict', 409, { current });
        q(`INSERT INTO beyond_hub_preferences(user_id,start_screen,active_layout,last_chat_id,version,updated_at) VALUES(?,?,?,?,?,?)
          ON CONFLICT(user_id) DO UPDATE SET start_screen=excluded.start_screen,active_layout=excluded.active_layout,last_chat_id=excluded.last_chat_id,version=excluded.version,updated_at=excluded.updated_at`)
          .run(uid, input.startScreen, input.activeLayout, input.lastChatId, expected + 1, clock());
        return this.preferences(uid);
      });
    },
    defaults: defaultLayout,
  };
}
