import { api, errorText } from './api.js?v=8bb7f2cbfe25071c';
import { h, openModal, toast } from './ui.js?v=8bb7f2cbfe25071c';

export function showLimoId(user, copyText) {
  if (!user.username) return toast('Сначала сохрани имя пользователя.');
  const url = new URL('/@' + encodeURIComponent(user.username), location.origin).href;
  openModal({
    title: 'Limo ID · Limo Connect',
    className: 'modal-small',
    body: h('div', { class: 'limo-id-card' },
      h('strong', {}, user.name), h('span', {}, '@' + user.username),
      h('img', { src: '/api/me/limo-id.svg', width: 220, height: 220, alt: 'QR-код профиля Limochat' }),
      h('p', { class: 'muted' }, 'Отсканируй камерой, чтобы открыть профиль и начать переписку.'),
      h('button', { type: 'button', class: 'btn btn-primary', onclick: () => copyText(url) }, 'Скопировать ссылку')),
  });
}

export function showGroupHoliday(chatId, board) {
  const path = '/chats/' + chatId + '/holiday';
  const notice = h('p', { class: 'muted', role: 'status' }, 'Загрузка…');
  const body = h('div', { class: 'stack' }, notice);
  let disposed = false, drawing = null, pending = false, refreshing = false, color = '#5addb7';
  let strokes = [];
  let repaint = () => {};
  const timer = setInterval(refresh, 4500);
  openModal({ title: board ? 'Limo Board' : 'Ёлка группы', body, onClose: () => { disposed = true; clearInterval(timer); } });

  async function refresh() {
    if (disposed || refreshing || drawing || pending) return;
    refreshing = true;
    try {
      const data = await api.get(path);
      if (disposed) return;
      strokes = data.strokes;
      if (!board) {
        tree.textContent = data.ornaments.join(' ') || 'Пока без украшений';
        notice.textContent = data.myOrnament ? 'Твоё украшение ' + data.myOrnament : 'Выбери одно украшение для общей ёлки.';
      } else if (!drawing) {
        repaint();
        notice.textContent = 'Рисунок виден участникам группы. Хранятся последние 160 штрихов.';
      }
    } catch (error) {
      if (!disposed) notice.textContent = errorText(error);
      if ([401,403,404].includes(error.status)) clearInterval(timer);
    } finally { refreshing = false; }
  }

  async function send(payload) {
    if (disposed || pending) return;
    pending = true;
    try {
      await api.post(path, payload);
    } catch (error) {
      if (!disposed) toast(errorText(error), 'error');
    } finally { pending = false; }
    await refresh();
  }

  const tree = h('div', { class: 'holiday-tree', 'aria-label': 'Украшения группы' });
  if (!board) {
    body.append(h('div', { class: 'holiday-tree-icon', 'aria-hidden': 'true' }, '🎄'), tree,
      h('div', { class: 'holiday-tools' }, ['⭐', '🎀', '🔔', '❄️', '🍋'].map(icon =>
        h('button', { type: 'button', class: 'btn', onclick: () => send({ ornament: icon }) }, icon))));
  } else {
    const canvas = h('canvas', { width: 600, height: 360, class: 'holiday-board', 'aria-label': 'Общая доска рисования' });
    const context = canvas.getContext('2d');
    repaint = () => {
      context.clearRect(0, 0, canvas.width, canvas.height);
      for (const stroke of drawing ? [...strokes, drawing] : strokes) {
        context.beginPath();
        context.strokeStyle = stroke.color;
        context.lineWidth = 4;
        context.lineCap = context.lineJoin = 'round';
        stroke.points.forEach(([x, y], i) => {
          const method = i ? 'lineTo' : 'moveTo';
          context[method](x / 1000 * canvas.width, y / 1000 * canvas.height);
        });
        context.stroke();
      }
    };
    const position = event => {
      const rect = canvas.getBoundingClientRect();
      return [[event.clientX - rect.left, rect.width], [event.clientY - rect.top, rect.height]]
        .map(([value, side]) => Math.max(0, Math.min(1000, Math.round(1000 * value / side))));
    };
    canvas.addEventListener('pointerdown', event => {
      if (!event.isPrimary || event.button !== 0 || pending) return;
      canvas.setPointerCapture(event.pointerId);
      drawing = { color, points: [position(event)] };
    });
    canvas.addEventListener('pointermove', event => {
      if (!event.isPrimary || !drawing || drawing.points.length >= 96) return;
      drawing.points.push(position(event));
      repaint();
    });
    canvas.addEventListener('pointerup', event => {
      if (!event.isPrimary || !drawing) return;
      const stroke = drawing;
      if (stroke.points.length === 1) stroke.points.push(position(event));
      drawing = null;
      send(stroke);
    });
    canvas.addEventListener('pointercancel', () => { drawing = null; repaint(); });
    const colors = [['Мятный', '#5addb7'], ['Белый', '#ffffff'], ['Розовый', '#ff8bbc'], ['Золотой', '#ffd166'], ['Синий', '#83aaff']];
    const palette = h('div', { class: 'holiday-tools' });
    for (const [label, value] of colors) palette.append(h('button', {
      type: 'button', class: 'btn', 'aria-pressed': String(value === color),
      onclick: event => {
        color = value;
        for (const button of palette.children) button.setAttribute('aria-pressed', String(button === event.currentTarget));
      },
    }, label));
    body.append(canvas, palette);
  }
  refresh();
}

export function watchNewYear(userId) {
  const start = Date.parse('2027-01-01T00:00:00+03:00');
  const finish = start + 5 * 60_000;
  const key = 'limo.new-year.2027.' + userId;
  let timer;
  function check() {
    clearTimeout(timer);
    const left = start - Date.now();
    if (Date.now() >= finish) return document.removeEventListener('visibilitychange', check);
    if (left > 0) { timer = setTimeout(check, Math.min(left, 86400000)); return; }
    if (document.hidden) return;
    document.removeEventListener('visibilitychange', check);
    try {
      if (localStorage.getItem(key)) return;
      localStorage.setItem(key, '1');
    } catch { /* The in-memory listener is already removed. */ }
    const salute = h('div', { class: 'holiday-salute', 'aria-hidden': 'true' },
      Array.from({ length: 9 }, (_, i) => h('span', { style: { '--burst': i } }, ['✦', '✶', '✷'][i % 3])));
    document.body.append(salute);
    toast('🎉 С Новым годом!');
    setTimeout(() => salute.remove(), 5000);
  }
  document.addEventListener('visibilitychange', check);
  check();
}
