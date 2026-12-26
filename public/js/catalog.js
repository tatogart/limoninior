// Shared catalog of stickers and gifts — imported by both the server and the client.

export const STICKER_PACKS = [
  { id: 'new-year-2027', title: 'Новогодний Limo', type: 'emoji', stickers: [
    ['tree', '🎄', 'bob'], ['gift', '🎁', 'pop'], ['snow', '❄️', 'float'],
    ['bell', '🔔', 'wave'], ['sparkles', '🎆', 'party'], ['snowman', '⛄', 'tilt'],
  ] },
  {
    id: 'lemon',
    title: 'Лимончик',
    type: 'svg',
    stickers: ['hi', 'love', 'lol', 'cool', 'ok', 'thanks', 'wow', 'cry', 'angry', 'sleep', 'kiss', 'think', 'party', 'fire', 'bye', 'yes'],
  },
  {
    id: 'anim',
    title: 'Живые эмодзи',
    type: 'emoji',
    stickers: [
      ['love', '❤️', 'beat'], ['lol', '😂', 'shake'], ['fire', '🔥', 'flicker'], ['wow', '😮', 'pop'],
      ['party', '🎉', 'party'], ['cool', '😎', 'bob'], ['cry', '😭', 'shake'], ['clap', '👏', 'beat'],
      ['rocket', '🚀', 'fly'], ['ghost', '👻', 'float'], ['star', '🌟', 'spin'], ['angry', '😡', 'shake'],
      ['think', '🤔', 'tilt'], ['wave', '👋', 'wave'], ['hundred', '💯', 'pop'], ['lemon', '🍋', 'spin'],
    ],
  },
  {"id": "cats", "title": "Рыжий котик", "type": "svg", "emoji": "🐈", "labels": {"hi": "Привет!", "love": "Люблю", "lol": "Ахаха!", "cool": "Круто!", "ok": "Окей", "thanks": "Спасибо!", "wow": "Ого!", "cry": "Ну вот…", "angry": "Ну всё!", "sleep": "Я спать", "kiss": "Чмок", "think": "Думаю…", "party": "Ура!", "fire": "Огонь!", "bye": "Пока!", "yes": "Да!"}, "stickers": ["hi", "love", "lol", "cool", "ok", "thanks", "wow", "cry", "angry", "sleep", "kiss", "think", "party", "fire", "bye", "yes"]},
  {"id": "capy", "title": "Капибара", "type": "svg", "emoji": "🦫", "labels": {"hi": "Привет!", "love": "Люблю", "lol": "Ахаха!", "cool": "Круто!", "ok": "Окей", "thanks": "Спасибо!", "wow": "Ого!", "cry": "Ну вот…", "angry": "Ну всё!", "sleep": "Я спать", "kiss": "Чмок", "think": "Думаю…", "party": "Ура!", "fire": "Огонь!", "bye": "Пока!", "yes": "Да!"}, "stickers": ["hi", "love", "lol", "cool", "ok", "thanks", "wow", "cry", "angry", "sleep", "kiss", "think", "party", "fire", "bye", "yes"]},
  {"id": "robots", "title": "Роболайм", "type": "svg", "emoji": "🤖", "labels": {"hi": "Привет!", "love": "Люблю", "lol": "Ахаха!", "cool": "Круто!", "ok": "Окей", "thanks": "Спасибо!", "wow": "Ого!", "cry": "Ну вот…", "angry": "Ну всё!", "sleep": "Я спать", "kiss": "Чмок", "think": "Думаю…", "party": "Ура!", "fire": "Огонь!", "bye": "Пока!", "yes": "Да!"}, "stickers": ["hi", "love", "lol", "cool", "ok", "thanks", "wow", "cry", "angry", "sleep", "kiss", "think", "party", "fire", "bye", "yes"]},

];

const VALID_STICKERS = new Set(STICKER_PACKS.flatMap((p) => p.stickers.map((s) => `${p.id}/${Array.isArray(s) ? s[0] : s}`)));
export const isValidSticker = (id) => VALID_STICKERS.has(id);

export function stickerInfo(id) {
  const [packId, key] = String(id).split('/');
  const pack = STICKER_PACKS.find((p) => p.id === packId);
  if (!pack) return null;
  if (pack.type === 'svg') return pack.stickers.includes(key) ? { type: 'svg', src: `/stickers/${packId}/${key}.svg`, emoji: pack.emoji || '🍋', label: pack.labels?.[key] || pack.title } : null;
  const s = pack.stickers.find((x) => x[0] === key);
  return s ? { type: 'emoji', emoji: s[1], anim: s[2] } : null;
}

export const GIFTS = [
  {id:'hamam',name:'Хаммам',emoji:'🧖',price:300,colors:['#a4e7e1','#247f88'],image:'/gifts/hamam.svg',limited:10,description:'По просьбе @VeryOldPepper'},
  {id:'mell-chick',name:'Мёд по телу',emoji:'🐥',price:300,colors:['#ffdb84','#ce8728'],image:'/gifts/mell-chick.svg',animated:true,limited:5},
  {id:'winter-snowglobe',name:'Снежный шар',emoji:'🔮',price:25,colors:['#e4faff','#5191ba'],season:'Зима 2026'},
  {id:'winter-star',name:'Звезда на ёлку',emoji:'🌟',price:35,colors:['#fff1c0','#bd8249'],season:'Зима 2026'},
  {id:'winter-mitten',name:'Тёплые варежки',emoji:'🧤',price:15,colors:['#edffed','#488f79'],season:'Зима 2026'},
{"id":"coffee","emoji":"☕","name":"Кофе","price":8,"colors":["#dcefff","#87a9dc"]},
{"id":"cookie","emoji":"🍪","name":"Печенье","price":8,"colors":["#dcefff","#87a9dc"]},
{"id":"tea","emoji":"🍵","name":"Тёплый чай","price":8,"colors":["#dcefff","#87a9dc"]},
{"id":"pizza","emoji":"🍕","name":"Пицца","price":20,"colors":["#dcefff","#87a9dc"]},
{"id":"donut","emoji":"🍩","name":"Пончик","price":12,"colors":["#dcefff","#87a9dc"]},
{"id":"chocolate","emoji":"🍫","name":"Шоколад","price":15,"colors":["#dcefff","#87a9dc"]},
{"id":"balloon","emoji":"🎈","name":"Воздушный шар","price":12,"colors":["#dcefff","#87a9dc"]},
{"id":"party","emoji":"🎉","name":"Праздник","price":35,"colors":["#dcefff","#87a9dc"]},
{"id":"sunflower","emoji":"🌻","name":"Подсолнух","price":20,"colors":["#dcefff","#87a9dc"]},
{"id":"tulip","emoji":"🌷","name":"Тюльпан","price":18,"colors":["#dcefff","#87a9dc"]},
{"id":"cat","emoji":"🐈","name":"Котик","price":45,"colors":["#dcefff","#87a9dc"]},
{"id":"fox","emoji":"🦊","name":"Лисёнок","price":60,"colors":["#dcefff","#87a9dc"]},
{"id":"penguin","emoji":"🐧","name":"Пингвин","price":60,"colors":["#dcefff","#87a9dc"]},
{"id":"star","emoji":"🌟","name":"Звезда","price":80,"colors":["#dcefff","#87a9dc"]},
{"id":"moon","emoji":"🌙","name":"Луна","price":120,"colors":["#dcefff","#87a9dc"]},
{"id":"planet","emoji":"🪐","name":"Планета","price":180,"colors":["#dcefff","#87a9dc"]},
{"id":"gamepad","emoji":"🎮","name":"Геймпад","price":90,"colors":["#dcefff","#87a9dc"]},
{"id":"headphones","emoji":"🎧","name":"Наушники","price":85,"colors":["#dcefff","#87a9dc"]},
{"id":"snowglobe","emoji":"🔮","name":"Волшебный шар","price":150,"colors":["#dcefff","#87a9dc"]},
{"id":"clover","emoji":"🍀","name":"Удача","price":25,"colors":["#dcefff","#87a9dc"]},
  { id: 'lemon', emoji: '🍋', name: 'Лимончик', price: 5, colors: ['#fff59a', '#f7cf2c'] },
  { id: 'heart', emoji: '❤️', name: 'Сердечко', price: 10, colors: ['#ffb3c1', '#ff4d6d'] },
  { id: 'bear', emoji: '🧸', name: 'Мишка', price: 15, colors: ['#f6d5b0', '#c98b55'] },
  { id: 'rose', emoji: '🌹', name: 'Роза', price: 25, colors: ['#ff9aa8', '#d7263d'] },
  { id: 'gift', emoji: '🎁', name: 'Сюрприз', price: 30, colors: ['#b8e0ff', '#3a8dde'] },
  { id: 'cake', emoji: '🎂', name: 'Торт', price: 50, colors: ['#ffd6e8', '#f472b6'] },
  { id: 'flowers', emoji: '💐', name: 'Букет', price: 75, colors: ['#e9d5ff', '#a855f7'] },
  { id: 'cup', emoji: '🏆', name: 'Кубок', price: 100, colors: ['#fff1a8', '#e0a800'] },
  { id: 'rocket', emoji: '🚀', name: 'Ракета', price: 250, colors: ['#c7d2fe', '#4f46e5'] },
  { id: 'unicorn', emoji: '🦄', name: 'Единорог', price: 300, colors: ['#fbcfe8', '#8b5cf6'] },
  { id: 'diamond', emoji: '💎', name: 'Бриллиант', price: 500, colors: ['#a5f3fc', '#0891b2'] },
  { id: 'crown', emoji: '👑', name: 'Корона', price: 1000, colors: ['#fde68a', '#d97706'] },
];
export const giftById = (id) => GIFTS.find((g) => g.id === id) || null;

export const START_COINS = 0;

export const REACTIONS = ['👍', '❤️', '🔥', '😂', '😮', '😢', '🎉', '🍋', '🤯', '👎'];

// ---------- subscriptions ----------
export const SUPPORTER_OFFER = { id: 'supporter', name: 'Поддержал проект', emoji: '💛', price: 549 };
export const FREE_FILE_MB = 25;
export const PLANS = [
  {
    id: 'plus', name: 'Limochat Plus', short: 'Plus', emoji: '⭐', price: 99, colors: ['#ffe27a', '#f5a524'],
    bonusMult: 2, fileMB: 50,
    perks: ['10 папок, 20 шаблонов и 10 закреплённых чатов', 'Создание стикеров и статичных эмодзи через бота', 'Значок ⭐ рядом с именем', 'Награды в мини-играх ×2', 'Файлы до 50 МБ', 'Поддержка развития Limochat'],
  },
  {
    id: 'premium', name: 'Limochat Premium', short: 'Premium', emoji: '💎', price: 249, colors: ['#a5f3fc', '#6366f1'],
    bonusMult: 3, fileMB: 100, popular: true,
    perks: ['20 папок, 50 шаблонов и 20 закреплённых чатов', 'Анимированные эмодзи и стикеры через бота', 'Значок 💎 рядом с именем', 'Награды в мини-играх ×3', 'Файлы до 100 МБ', 'Всё из Plus'],
  },
  {
    id: 'max', name: 'Limochat Max', short: 'Max', emoji: '👑', price: 499, colors: ['#fde68a', '#d946ef'],
    bonusMult: 5, fileMB: 200,
    perks: ['30 папок, 100 шаблонов и 30 закреплённых чатов', 'Значок 👑 рядом с именем', 'Награды в мини-играх ×5', 'Файлы до 200 МБ', 'Приоритетная верификация канала', 'Всё из Premium'],
  },
];
export const planById = (id) => PLANS.find((p) => p.id === id) || null;

// ---------- files ----------
/** Extensions that can run code or install software — shown with a warning like in Discord. */
export const DANGEROUS_EXT = new Set([
  'exe', 'msi', 'bat', 'cmd', 'com', 'scr', 'pif', 'vbs', 'vbe', 'js', 'jse', 'wsf', 'wsh', 'ps1', 'psm1', 'hta', 'cpl',
  'jar', 'apk', 'xapk', 'apks', 'aab', 'ipa', 'dmg', 'pkg', 'app', 'deb', 'rpm', 'sh', 'run', 'bin', 'dll', 'sys', 'drv',
  'lnk', 'reg', 'inf', 'iso', 'img', 'vhd', 'vhdx', 'msc', 'gadget', 'docm', 'xlsm', 'pptm', 'xlam', 'chm', 'appx', 'msix',
]);
export const fileExt = (name) => (String(name).match(/\.([a-z0-9]{1,8})$/i)?.[1] || '').toLowerCase();
export const isDangerousFile = (name) => DANGEROUS_EXT.has(fileExt(name));
