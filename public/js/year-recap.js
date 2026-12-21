import { api } from './api.js';
import { avatar, h, icon, openModal } from './ui.js';

const format = new Intl.NumberFormat('ru');
const styles = {
  voice: 'Любитель голосовых',
  visual: 'Визуальный рассказчик',
  detailed: 'Подробный рассказчик',
  concise: 'Мастер коротких сообщений',
};

function stat(value, label) {
  return h('div', { class: 'recap-stat' },
    h('strong', {}, format.format(value)), h('span', {}, label));
}

function slidesFor(data, me) {
  return [
    { theme: 'year', title: 'Твой год в Limochat', value: format.format(data.messages),
      caption: 'Сообщений отправлено',
      art: () => h('div', { class: 'recap-avatar' }, avatar({ id: me.id, name: me.name, src: me.avatar }, 88)),
      detail: () => h('p', { class: 'recap-handle' }, '@' + me.username) },
    { theme: 'pair', title: 'Главная переписка',
      value: data.top ? format.format(data.top.messages) : null,
      caption: data.top ? 'Твоих сообщений в самой активной личной переписке' : 'Пока нет личной переписки для этого слайда.',
      art: () => h('div', { class: 'recap-symbol' }, icon('chat')),
      detail: () => data.top ? h('p', { class: 'recap-handle' }, icon('lock'), 'Имя собеседника скрыто') : null },
    { theme: 'days', title: 'На связи', value: format.format(data.days),
      caption: 'Дней, когда ты отправлял сообщения',
      art: () => h('div', { class: 'recap-symbol' }, icon('clock')),
      detail: () => stat(data.chats, 'Чатов с твоими сообщениями') },
    { theme: 'media', title: 'За кадром', caption: 'Что ты отправлял в чатах',
      art: () => h('div', { class: 'recap-symbol' }, icon('mic')),
      detail: () => h('div', { class: 'recap-stats' }, stat(data.photos, 'Фото'), stat(data.voice, 'Голосовых')) },
    { theme: 'style', title: 'Твой стиль общения', value: styles[data.style] || 'Ещё формируется',
      caption: data.style ? 'По формату и длине твоих сообщений' : 'Чтобы определить стиль, нужно больше сообщений.',
      art: () => h('div', { class: 'recap-symbol' }, icon('sparkles')), textValue: true },
  ];
}

export function showYearRecap(me, returnFocus) {
  const priorFocus = document.activeElement;
  const controller = new AbortController();
  const heading = h('span', { class: 'recap-brand' },
    h('img', { src: '/icons/icon.svg', width: 28, height: 28, alt: '' }), 'Мой год в Limochat');
  const year = h('span', { class: 'recap-year' });
  const progress = h('nav', { class: 'recap-progress', 'aria-label': 'Истории' });
  const content = h('div', { class: 'recap-scroll', 'aria-live': 'polite' });
  const scene = h('article', { class: 'recap-scene', dataset: { theme: 'year' } }, content);
  const closeButton = h('button', { type: 'button', class: 'recap-icon',
    'aria-label': 'Закрыть итоги года', onclick: () => modal.close() }, icon('close'));
  const fullscreen = h('button', { type: 'button', class: 'recap-icon', hidden: !document.fullscreenEnabled,
    'aria-label': 'На весь экран', title: 'На весь экран', onclick: toggleFullscreen },
  h('span', { class: 'recap-expand', 'aria-hidden': 'true' }));
  const back = h('button', { type: 'button', class: 'recap-button recap-back', onclick: () => show(step - 1) },
    icon('right'), 'Назад');
  const next = h('button', { type: 'button', class: 'recap-button recap-next', onclick: () => show((step + 1) % slides.length) });
  const footer = h('footer', { class: 'recap-footer', hidden: true }, back, next);
  const body = h('div', { class: 'recap-root' },
    h('header', { class: 'recap-header' }, heading, year, fullscreen, closeButton), progress, scene, footer);
  let slides = [], step = 0, touchStart;
  const modal = openModal({ className: 'recap-dialog', body, onClose: () => {
    controller.abort();
    document.removeEventListener('fullscreenchange', updateFullscreenLabel);
    if (document.fullscreenElement === modal.dialog) document.exitFullscreen().catch(() => {});
    const target = priorFocus?.isConnected && priorFocus !== document.body ? priorFocus : returnFocus;
    if (target?.isConnected) target.focus({ preventScroll: true });
  } });
  modal.dialog.setAttribute('aria-label', 'Мой год в Limochat');
  closeButton.focus({ preventScroll: true });
  document.addEventListener('fullscreenchange', updateFullscreenLabel);

  async function toggleFullscreen() {
    try {
      if (document.fullscreenElement === modal.dialog) await document.exitFullscreen();
      else await modal.dialog.requestFullscreen();
    } catch { fullscreen.hidden = true; }
  }

  function updateFullscreenLabel() {
    const label = document.fullscreenElement === modal.dialog ? 'Выйти из полноэкранного режима' : 'На весь экран';
    fullscreen.setAttribute('aria-label', label);
    fullscreen.title = label;
  }

  function show(index) {
    if (index < 0 || index >= slides.length) return;
    step = index;
    const slide = slides[step];
    scene.dataset.theme = slide.theme;
    content.replaceChildren(h('div', { class: 'recap-copy' },
      slide.art(), h('h2', {}, slide.title),
      slide.value === undefined || slide.value === null ? null :
        h('p', { class: slide.textValue ? 'recap-value recap-value-text' : 'recap-value' }, slide.value),
      h('p', { class: 'recap-caption' }, slide.caption), slide.detail?.()));
    content.scrollTop = 0;
    for (const [i, button] of Array.from(progress.children).entries()) {
      button.classList.toggle('seen', i <= step);
      if (i === step) button.setAttribute('aria-current', 'step');
      else button.removeAttribute('aria-current');
    }
    if (!step && document.activeElement === back) next.focus({ preventScroll: true });
    back.disabled = step === 0;
    next.replaceChildren(step === slides.length - 1 ? 'Сначала' : 'Дальше', icon('right'));
  }

  async function load() {
    content.replaceChildren(h('p', { role: 'status' }, 'Собираем итоги…'));
    try {
      const data = await api.get('/me/year-recap', { signal: controller.signal });
      if (controller.signal.aborted) return;
      year.textContent = String(data.year);
      slides = slidesFor(data, me);
      progress.replaceChildren(...slides.map((slide, i) => h('button', {
        type: 'button', 'aria-label': slide.title, onclick: () => show(i),
      })));
      footer.hidden = false;
      show(0);
    } catch {
      if (controller.signal.aborted) return;
      const retry = h('button', { type: 'button', class: 'recap-button', onclick: () => { closeButton.focus(); load(); } }, 'Повторить');
      content.replaceChildren(h('div', { class: 'recap-copy' },
        h('p', { role: 'status' }, 'Не удалось загрузить итоги.'), retry));
    }
  }

  modal.dialog.addEventListener('keydown', event => {
    if (event.key === 'Escape') {
      event.stopPropagation();
      modal.close();
    } else if (['ArrowLeft', 'ArrowRight'].includes(event.key)) {
      event.preventDefault();
      show(step + (event.key === 'ArrowRight' ? 1 : -1));
    } else if (event.key === 'Tab') {
      const controls = Array.from(body.querySelectorAll('button:not(:disabled)')).filter(button => button.getClientRects().length);
      const boundary = event.shiftKey ? controls[0] : controls.at(-1);
      if (document.activeElement === boundary) {
        event.preventDefault();
        (event.shiftKey ? controls.at(-1) : controls[0]).focus();
      }
    }
  });

  content.addEventListener('touchstart', event => {
    const touch = event.touches[0];
    touchStart = event.touches.length === 1 ? { x: touch.clientX, y: touch.clientY } : null;
  }, { passive: true });
  content.addEventListener('touchcancel', () => { touchStart = null; });
  content.addEventListener('touchend', event => {
    if (!touchStart || event.touches.length) return;
    const touch = event.changedTouches[0];
    const dx = touch.clientX - touchStart.x;
    const dy = touch.clientY - touchStart.y;
    touchStart = null;
    if (Math.abs(dx) >= 55 && Math.abs(dx) > Math.abs(dy) * 1.5) show(step + (dx < 0 ? 1 : -1));
  }, { passive: true });
  load();
}
