import QRCode from 'qrcode';
import { config } from './config.js';
import { db, now, q, tx } from './db.js';

db.exec(`
  CREATE TABLE IF NOT EXISTS holiday_group_state (
    chat_id INTEGER PRIMARY KEY REFERENCES chats(id) ON DELETE CASCADE,
    state TEXT NOT NULL
  );
`);

const colors = new Set(['#ffffff', '#5addb7', '#ff8bbc', '#ffd166', '#83aaff']);
const ornaments = new Set(['⭐', '🎀', '🔔', '❄️', '🍋']);
const empty = () => ({ strokes: [], decorations: {} });

function groupState(chatId) {
  const row = q('SELECT state FROM holiday_group_state WHERE chat_id=?').get(chatId);
  return row ? JSON.parse(row.state) : empty();
}

export function registerHoliday(api, { postError, sendLimiter, roll }) {
  api.get('/me/limo-id.svg', (req, res, next) => {
    const link = config.appOrigin + '/@' + encodeURIComponent(req.user.username);
    QRCode.toString(link, { type: 'svg', margin: 4, errorCorrectionLevel: 'M' })
      .then(svg => res.set('Cache-Control', 'private, no-store').type('image/svg+xml').send(svg), next);
  });

  function group(req, res, next) {
    const id = Number(req.params.id);
    if (!Number.isSafeInteger(id) || !q(`SELECT 1 FROM chats c JOIN chat_members m ON m.chat_id=c.id
         WHERE c.id=? AND c.type='group' AND m.user_id=?`).get(id, req.user.id)) {
      return res.status(404).json({ error: 'not_found' });
    }
    res.locals.holidayChat = id;
    next();
  }

  api.get('/chats/:id/holiday', group, (req, res) => {
    const state = groupState(res.locals.holidayChat);
    res.json({
      strokes: state.strokes,
      ornaments: Object.values(state.decorations).map(({ icon }) => icon),
      myOrnament: state.decorations[req.user.id]?.icon || null,
    });
  });

  api.post('/chats/:id/holiday/roll', sendLimiter, group, (req, res) => {
    const chatId = res.locals.holidayChat;
    const denied = postError(chatId, req.user.id);
    if (denied) return res.status(403).json({ error: denied });
    roll(chatId, req.user);
    res.json({ ok: true });
  });

  api.post('/chats/:id/holiday', sendLimiter, group, (req, res) => {
    const chatId = res.locals.holidayChat;
    const userId = req.user.id;
    const denied = postError(chatId, userId);
    if (denied) return res.status(403).json({ error: denied });
    const { color, points, ornament } = req.body || {};
    const isDecoration = ornaments.has(ornament);
    const validStroke = colors.has(color) && Array.isArray(points) && points.length >= 2 && points.length <= 96
      && points.every(point => Array.isArray(point) && point.length === 2
        && point.every(value => Number.isInteger(value) && value >= 0 && value <= 1000));
    if (!isDecoration && !validStroke) return res.status(400).json({ error: 'bad_input' });
    tx(() => {
      const state = groupState(chatId);
      if (isDecoration) {
        state.decorations[userId] = { icon: ornament, at: now() };
        const sorted = Object.entries(state.decorations).sort((a, b) => b[1].at - a[1].at);
        state.decorations = Object.fromEntries(sorted.slice(0, 100));
      } else {
        state.strokes.push({ color, points });
        state.strokes = state.strokes.slice(-160);
      }
      q(`INSERT INTO holiday_group_state(chat_id,state) VALUES (?,?)
        ON CONFLICT(chat_id) DO UPDATE SET state=excluded.state`).run(chatId, JSON.stringify(state));
    });
    res.json({ ok: true });
  });
}
