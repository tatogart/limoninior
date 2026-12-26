import { api, errorText } from './api.js';
import { avatar, confirmDialog, h, icon, openModal, toast } from './ui.js';

const button = (text, action) => h('button', { type: 'button', class: 'btn btn-ghost', onclick: action }, text);
export function steamSettingsButton(action = () => manageSteam()) {
  return h('button', { type: 'button', class: 'steam-launch', onclick: action },
    h('span', { class: 'steam-mark' }, icon('gamepad')),
    h('span', { class: 'steam-copy' }, h('strong', {}, 'Steam'),
      h('small', {}, 'Привязка аккаунта и общие игры')),
    icon('right', 'steam-chevron'));
}

export function manageSteam(refresh = () => {}) {
  const body = h('div', { class: 'stack' }, h('p', { role: 'status' }, 'Загрузка…'));
  const dialog = openModal({ title: 'Настройки Steam', body, className: 'steam-modal' });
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
  openModal({ title: 'Общие игры Steam', className: 'steam-modal', body });
  try {
    const result = await api.get('/users/' + uid + '/steam/common');
    if (!body.isConnected) return;
    if (result.unavailable) {
      body.replaceChildren(h('p', {}, result.unavailable === 'own'
        ? 'Steam не показывает твою библиотеку. Проверь видимость раздела «Информация об играх».'
        : 'Steam не показывает библиотеку этого пользователя.'));
      return;
    }
    if (!result.games.length) {
      body.replaceChildren(h('p', {}, 'Общих игр пока нет.'));
      return;
    }
    const query = h('input', { class: 'input', type: 'search', placeholder: 'Найти игру', 'aria-label': 'Поиск среди общих игр' });
    const played = h('input', { type: 'checkbox' });
    const picked = h('div', { class: 'steam-pick', 'aria-live': 'polite' });
    const list = h('div', { class: 'steam-games' });
    const storeUrl = game => 'https://store.steampowered.com/app/' + game.id + '/';
    const gameLink = game => h('a', { class: 'steam-game',
      href: storeUrl(game), target: '_blank', rel: 'noopener noreferrer' },
    h('span', { class: 'steam-mark' }, icon('gamepad')), h('span', { class: 'steam-copy' },
      h('strong', {}, game.name), game.bothPlayed ? h('small', {}, 'Оба запускали') : null), icon('right', 'steam-chevron'));
    const matches = () => result.games.filter(game => (!played.checked || game.bothPlayed) &&
      game.name.toLocaleLowerCase().includes(query.value.trim().toLocaleLowerCase()));
    let previousPick;
    const showPicks = (title, games) => {
      const copy = button('Скопировать подборку', async () => {
        try {
          await navigator.clipboard.writeText(games.map(game => game.name + ' — ' + storeUrl(game)).join('\n'));
          toast('Подборка скопирована');
        } catch { toast('Не удалось скопировать', 'error'); }
      });
      picked.replaceChildren(h('strong', {}, title), ...games.map(gameLink), copy);
    };
    const random = button('🎲 Во что сыграть?', () => {
      const games = matches();
      if (!games.length) return;
      const candidates = games.length > 1 ? games.filter(game => game.id !== previousPick) : games;
      const game = candidates[Math.floor(Math.random() * candidates.length)];
      previousPick = game.id;
      showPicks('Случайная игра', [game]);
    });
    const shortlist = button('🎮 Три игры на вечер', () => {
      const pool = matches(), games = [];
      while (pool.length && games.length < 3) {
        games.push(pool.splice(Math.floor(Math.random() * pool.length), 1)[0]);
      }
      if (games.length) showPicks('Игры на вечер', games);
    });
    let limit = 24;
    const more = button('Показать ещё', () => { limit += 24; draw(); });
    function draw() {
      const games = matches();
      list.replaceChildren(...games.slice(0, limit).map(gameLink));
      if (!games.length) list.append(h('p', { class: 'muted' }, 'По этим фильтрам игр нет.'));
      more.hidden = limit >= games.length;
      random.disabled = shortlist.disabled = !games.length;
    }
    const filter = () => { limit = 24; picked.replaceChildren(); draw(); };
    played.addEventListener('change', filter);
    query.addEventListener('input', filter);
    body.replaceChildren(h('div', { class: 'steam-summary' }, h('strong', {}, result.total + ' общих игр'), h('div', { class: 'steam-actions' }, random, shortlist)),
      h('div', { class: 'steam-filters' }, query, h('label', {}, played, ' Оба запускали')),
      result.total > result.games.length ? h('small', { class: 'muted' }, 'В списке первые ' + result.games.length) : null,
      picked, list, more);
    draw();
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
      if (!profile) {
        card.replaceChildren(steamSettingsButton(() => manageSteam(render)));
        return;
      }
      card.replaceChildren(h('section', { class: 'steam-profile-card', 'aria-label': 'Steam' },
        h('div', { class: 'steam-identity' }, avatar({ name: profile.displayName, src: profile.avatar }, 48),
          h('div', { class: 'steam-copy' }, h('strong', {}, profile.displayName), h('small', {}, 'Steam'))),
        h('div', { class: 'steam-actions' },
          h('a', { class: 'btn btn-ghost', href: profile.url, target: '_blank', rel: 'noopener noreferrer' }, 'Открыть Steam'),
          canCompare ? button('Общие игры', () => compareSteam(userId)) : null,
          ownState?.enabled ? button('Настроить', () => manageSteam(render)) : null)));

    } catch { /* An unavailable integration must not block opening profiles. */ }
  }
  render();
  return card;
}
