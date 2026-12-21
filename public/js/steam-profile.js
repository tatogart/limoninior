import { api, errorText } from './api.js';
import { avatar, confirmDialog, h, icon, openModal, toast } from './ui.js';

const button = (text, action) => h('button', { type: 'button', class: 'btn btn-ghost', onclick: action }, text);
const row = (title, subtitle, glyph = 'gamepad') => h('div', { class: 'pf-row' }, icon(glyph),
  h('div', {}, h('div', { class: 'row-main' }, title), h('div', { class: 'row-sub' }, subtitle)));

export function manageSteam(refresh = () => {}) {
  const body = h('div', { class: 'stack' }, h('p', { role: 'status' }, 'Загрузка…'));
  const dialog = openModal({ title: 'Steam', body, className: 'modal-small' });
  const render = async () => {
    try {
      const state = await api.get('/steam/me');
      if (!body.isConnected) return;
      if (!state.enabled) {
        body.replaceChildren(h('p', {}, 'На сервере пока не подключён Steam.'));
        return;
      }
      if (!state.linked) {
        const connect = button('Подключить Steam', async () => {
          connect.disabled = true;
          try {
            const { url } = await api.post('/steam/link');
            location.assign(url);
          } catch (error) {
            toast(errorText(error), 'error');
            connect.disabled = false;
          }
        });
        body.replaceChildren(h('p', {}, 'После подтверждения карточка Steam появится в профиле. Её можно скрыть в любой момент.'), connect);
        return;
      }
      const show = h('input', { type: 'checkbox', checked: state.visible, onchange: async () => {
        show.disabled = true;
        try {
          await api.patch('/steam/me', { visible: show.checked });
          state.visible = show.checked;
          refresh();
        } catch (error) {
          show.checked = state.visible;
          toast(errorText(error), 'error');
        } finally { show.disabled = false; }
      } });
      const unlink = button('Отвязать Steam', async () => {
        if (!await confirmDialog('Убрать Steam из профиля?', { ok: 'Отвязать' })) return;
        unlink.disabled = true;
        try { await api.del('/steam/me'); dialog.close(); refresh(); }
        catch (error) { unlink.disabled = false; toast(errorText(error), 'error'); }
      });
      body.replaceChildren(h('label', {}, show, ' Показывать Steam в профиле'), unlink);
    } catch (error) { body.replaceChildren(h('p', { role: 'status' }, errorText(error))); }
  };
  render();
}

async function compareSteam(uid) {
  const body = h('div', { class: 'stack' }, h('p', { role: 'status' }, 'Сравниваем библиотеки…'));
  openModal({ title: 'Общие игры Steam', body });
  try {
    const result = await api.get('/users/' + uid + '/steam/common');
    if (!body.isConnected) return;
    if (result.unavailable) {
      body.replaceChildren(h('p', {}, result.unavailable === 'own'
        ? 'Steam не показывает твою библиотеку. Проверь видимость раздела «Информация об играх».'
        : 'Steam не показывает библиотеку этого пользователя.'));
      return;
    }
    const games = result.games.map(game => h('a', { class: 'pf-row',
      href: 'https://store.steampowered.com/app/' + game.id + '/', target: '_blank', rel: 'noopener noreferrer' },
    icon('gamepad'), h('span', { class: 'row-main' }, game.name)));
    body.replaceChildren(h('p', {}, result.total ? 'Совпадений: ' + result.total : 'Общих игр пока нет.'),
      result.total > games.length ? h('small', { class: 'muted' }, 'Первые ' + games.length) : null, games);
  } catch (error) { body.replaceChildren(h('p', { role: 'status' }, errorText(error))); }
}

export function steamProfileCard(userId, own) {
  const card = h('div');
  let renderId = 0;
  async function render() {
    const requestId = ++renderId;
    try {
      const [result, ownState] = await Promise.all([
        api.get('/users/' + userId + '/steam'),
        own ? api.get('/steam/me') : null,
      ]);
      if (!card.isConnected || requestId !== renderId) return;
      const { profile, canCompare } = result;
      if (!profile && !ownState?.enabled) { card.replaceChildren(); return; }
      card.replaceChildren(h('section', { class: 'pf-card' },
        profile ? h('a', { class: 'pf-row', href: profile.url, target: '_blank', rel: 'noopener noreferrer' },
          avatar({ name: profile.displayName, src: profile.avatar }, 38),
          h('div', {}, h('div', { class: 'row-main' }, profile.displayName),
            h('div', { class: 'row-sub' }, 'Профиль Steam'))) : row('Steam', 'Привяжи аккаунт, чтобы видеть общие игры'),
        canCompare ? button('Общие игры', () => compareSteam(userId)) : null,
        ownState?.enabled ? button(ownState.linked ? 'Настроить Steam' : 'Подключить Steam', () => manageSteam(render)) : null));
    } catch { /* An unavailable integration must not block opening profiles. */ }
  }
  render();
  return card;
}
