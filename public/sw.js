// Keeps the lobby screen working through internet drops and reboots.
// Everything is network-first: fresh when online, last good copy when not.

const CACHE = 'lobby-v1';
const SHELL = [
  './', 'index.html', 'styles.css', 'app.js', 'data.json',
  'fonts/public-sans-latin-400-normal.woff2',
  'fonts/public-sans-latin-600-normal.woff2',
  'fonts/public-sans-latin-700-normal.woff2',
];

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    await cache.addAll(SHELL);
    await Promise.all(['logo.png', 'pay-qr.svg', 'careers-qr.svg'].map((f) => cache.add(f).catch(() => {})));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  if (event.request.method !== 'GET' || url.origin !== self.location.origin) return;

  // Cache under the bare path so "data.json?t=123" and "data.json" share one entry.
  const key = new Request(url.origin + url.pathname);

  event.respondWith((async () => {
    const cache = await caches.open(CACHE);
    try {
      const response = await fetch(event.request, { signal: AbortSignal.timeout(10_000) });
      if (response.ok) cache.put(key, response.clone());
      return response;
    } catch {
      const cached = await cache.match(key);
      if (cached) return cached;
      throw new Error('Offline and not cached');
    }
  })());
});
