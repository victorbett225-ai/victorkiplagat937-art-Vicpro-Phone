const CACHE_NAME = 'vicpro-phone-shell-v042';
const APP_SHELL = ['./', './index.html', './manifest.webmanifest', './vicpro-icon.svg', './vicpro-icon-192.png', './vicpro-icon-512.png'];
self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE_NAME);
    await cache.addAll(APP_SHELL.map((path) => new URL(path, self.registration.scope).toString()));
    await self.skipWaiting();
  })());
});
self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter((key) => key.startsWith('vicpro-phone-shell-') && key !== CACHE_NAME).map((key) => caches.delete(key)));
    await self.clients.claim();
  })());
});
self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;
  const requestUrl = new URL(event.request.url);
  if (requestUrl.origin !== self.location.origin) return;
  event.respondWith((async () => {
    try {
      const response = await fetch(event.request);
      const isAppAsset = event.request.mode === 'navigate' || ['script','style','image','font'].includes(event.request.destination) || requestUrl.pathname.endsWith('.webmanifest');
      if (response.ok && isAppAsset) {
        const cache = await caches.open(CACHE_NAME);
        await cache.put(event.request, response.clone());
      }
      return response;
    } catch {
      const cache = await caches.open(CACHE_NAME);
      return (await cache.match(event.request)) || (await cache.match(new URL('./index.html', self.registration.scope).toString()));
    }
  })());
});
// The worker can display a Web Push notification only after a push sender is configured.
self.addEventListener('push', (event) => {
  let payload = {};
  try { payload = event.data ? event.data.json() : {}; } catch { payload = { body: event.data?.text() || '' }; }
  const title = payload.title || 'VicPro Phone';
  const body = payload.body || 'You have a new VicPro Phone notification.';
  const destination = payload.url || self.registration.scope;
  event.waitUntil(self.registration.showNotification(title, {
    body,
    icon: new URL('./vicpro-icon.svg', self.registration.scope).toString(),
    badge: new URL('./vicpro-icon.svg', self.registration.scope).toString(),
    tag: payload.tag || 'vicpro-phone-notification',
    data: { url: destination }
  }));
});
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const destination = event.notification.data?.url || self.registration.scope;
  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const client of windows) {
      if ('focus' in client) {
        await client.focus();
        if ('navigate' in client) await client.navigate(destination);
        return;
      }
    }
    await self.clients.openWindow(destination);
  })());
});