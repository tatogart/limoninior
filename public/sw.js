// Limochat service worker: app-shell caching + notification clicks.
const VERSION = 'v43-connection';
const SHELL = `shell-${VERSION}`;
const ASSETS = [
  '/', '/css/app.css', '/js/app.js', '/js/gift-art.js', '/js/postcards.js', '/js/collectibles.js', '/js/moderator.js', '/js/family.js', '/js/workspace.js', '/js/workspace-model.js', '/js/drafts.js', '/js/surprises.js', '/js/surprise-shared.js', '/js/catch.js', '/js/admin-entry.js', '/js/client-build.js', '/js/client-update.js', '/js/ui.js', '/js/api.js', '/js/theme.js', '/js/calls.js', '/js/catalog.js', '/js/emoji.js', '/js/sounds.js', '/js/stories.js', '/js/groupcall.js', '/js/stickerpacks.js', '/js/botsui.js', '/js/communities.js', '/js/extras.js', '/js/games.js', '/js/rewards.js', '/js/themes.js', '/js/theme-effects.js', '/js/profilex.js', '/js/circles.js', '/js/botbuilder.js', '/js/duels.js', '/js/anon.js', '/js/custom.js',
  '/vendor/socket.io.esm.min.js', '/icons/icon.svg', '/icons/icon-192.png', '/icons/icon-512.png', '/icons/maskable-512.png', '/icons/apple-touch-icon.png', '/manifest.webmanifest',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(SHELL).then((c) => c.addAll(ASSETS.map((url) => new Request(url, { cache: 'reload' })))).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('shell-') && k !== SHELL).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  const url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== location.origin) return;
  // Never cache API, realtime, media (private) or the admin page.
  if (/^\/(api|beta|socket\.io|media|admin)/.test(url.pathname)) return;

  // Network-first (server sends ETags, so this is cheap): always fresh online, cached shell offline.
  e.respondWith(
    fetch(req, { cache: 'no-cache' })
      .then((res) => {
        if (res.ok && req.mode !== 'navigate') {
          const copy = res.clone();
          caches.open(SHELL).then((c) => c.put(req, copy));
        }
        return res;
      })
      .catch(async () => {
        const cached = req.mode === 'navigate' ? await caches.match('/') : await caches.match(req);
        if (cached) return cached;
        if (req.mode !== 'navigate') return Response.error();
        return new Response(`<!doctype html><html lang="ru"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Limochat недоступен</title><h1>Не удалось подключиться к Limochat</h1><p>Проверьте интернет или попробуйте другую сеть, затем обновите страницу.</p></html>`, {
          status: 503,
          headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' },
        });
      }),
  );
});

self.addEventListener('push', (e) => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch { d = { title: 'Limochat', body: e.data?.text() }; }
  e.waitUntil((async () => {
    const wins = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    // Don't duplicate a message notification while the app is open on screen.
    // A visible but idle tab must not suppress delivery to this device.
    await self.registration.showNotification(d.title || 'Limochat', {
      body: d.body || '',
      tag: d.tag || undefined,
      renotify: true,
      icon: '/icons/icon-192.png',
      badge: '/icons/badge.png',
      data: { chatId: d.chatId, type: d.type },
      requireInteraction: d.type === 'call',
      vibrate: d.type === 'call' ? [500, 250, 500, 250, 500] : [120],
    });
  })());
});

self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const chatId = e.notification.data?.chatId;
  e.waitUntil((async () => {
    const all = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const client = all.find((c) => new URL(c.url).origin === location.origin);
    if (client) {
      await client.focus();
      client.postMessage({ type: 'open-chat', chatId });
    } else {
      await self.clients.openWindow(Number.isSafeInteger(Number(chatId))&&Number(chatId)>0?'/?chat='+Number(chatId):'/');
    }
  })());
});
