import { api } from './api.js';
import { avatar, h, icon, openModal } from './ui.js';

const format = new Intl.NumberFormat('ru');
const styles = {
  voice: 'Любитель голосовых',
  visual: 'Визуальный рассказчик',
  detailed: 'Подробный рассказчик',
  concise: 'Мастер коротких сообщений',
};

function count(tag, value, className = '') {
  const label = format.format(value);
  return h(tag, { class: className }, h('span', { class: 'recap-sr-only' }, label),
    h('span', { 'aria-hidden': 'true', dataset: { recapCount: value } }, label));
}

function stat(value, label) {
  return h('div', { class: 'recap-stat' },
    count('strong', value), h('span', {}, label));
}

function slidesFor(data, me) {
  return [
    { theme: 'year', title: 'Твой год в Limochat', value: data.messages,
      caption: 'Сообщений отправлено',
      art: () => h('div', { class: 'recap-avatar' }, avatar({ id: me.id, name: me.name, src: me.avatar }, 88)),
      detail: () => h('p', { class: 'recap-handle' }, '@' + me.username) },
    { theme: 'pair', title: 'Главная переписка',
      value: data.top?.messages ?? null,
      caption: data.top ? 'Твоих сообщений в самой активной личной переписке' : 'Пока нет личной переписки для этого слайда.',
      art: () => h('div', { class: 'recap-symbol' }, icon('chat')) },
    { theme: 'days', title: 'На связи', value: data.days,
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
  let slides = [], step = 0, touchStart, peer, countFrame;
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
  const modal = openModal({ className: 'recap-dialog', body, onClose: () => {
    controller.abort();
    cancelAnimationFrame(countFrame);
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

  function peerCard() {
    return h('div', { class: 'recap-peer-card' },
      avatar({ name: peer.name, src: peer.avatar }, 52), h('strong', {}, peer.name));
  }

  function revealControl() {
    if (peer) return peerCard();
    const status = h('div', { class: 'recap-reveal', 'aria-live': 'polite' });
    const button = h('button', { type: 'button', class: 'recap-button recap-reveal-button', onclick: async () => {
      button.disabled = true;
      hint.textContent = '';
      try {
        const { top } = await api.get('/me/year-recap?reveal=1', { signal: controller.signal });
        if (controller.signal.aborted) return;
        if (!top?.peer) {
          hint.textContent = 'Собеседник больше недоступен.';
          return;
        }
        peer = top.peer;
        slides[1].value = top.messages;
        if (status.isConnected) {
          cancelAnimationFrame(countFrame);
          const number = content.querySelector('.recap-value');
          number?.replaceWith(count('p', top.messages, 'recap-value'));
          status.replaceChildren(peerCard());
          next.focus({ preventScroll: true });
        }
      } catch {
        if (!controller.signal.aborted) hint.textContent = 'Не удалось раскрыть. Попробуй ещё раз.';
      } finally { button.disabled = false; }
    } }, icon('eye'), 'Раскрыть собеседника');
    const hint = h('small', { class: 'recap-reveal-hint' });
    status.append(button, hint);
    return status;
  }

  function startCount() {
    cancelAnimationFrame(countFrame);
    const numbers = [...content.querySelectorAll('[data-recap-count]')];
    if (!numbers.length || reducedMotion.matches || document.documentElement.dataset.motion === 'reduced') return;
    const start = performance.now();
    const tick = time => {
      const progress = Math.min(1, (time - start) / 800);
      const eased = 1 - (1 - progress) ** 3;
      for (const number of numbers) number.textContent = format.format(Math.round(Number(number.dataset.recapCount) * eased));
      if (progress < 1) countFrame = requestAnimationFrame(tick);
    };
    countFrame = requestAnimationFrame(tick);
  }

  function show(index) {
    if (index < 0 || index >= slides.length) return;
    scene.dataset.direction = index < step ? 'back' : 'forward';
    step = index;
    const slide = slides[step];
    scene.dataset.theme = slide.theme;
    content.replaceChildren(h('div', { class: 'recap-copy' },
      slide.art(), h('h2', {}, slide.title),
      typeof slide.value === 'number' ? count('p', slide.value, 'recap-value') :
        slide.textValue ? h('p', { class: 'recap-value recap-value-text' }, slide.value) : null,
      h('p', { class: 'recap-caption' }, slide.caption),
      slide.theme === 'pair' && slide.value !== null ? revealControl() : slide.detail?.()));
    content.scrollTop = 0;
    startCount();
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
