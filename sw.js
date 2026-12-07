const SHELL_CACHE = 'jp-write-shell-v10';
const DATA_CACHE = 'jp-write-data-v10';

const SHELL_ASSETS = [
  './',
  './index.html',
  './styles.css',
  './manifest.json',
  './icons/icon.svg',
  './js/app.js',
  './js/stroke-engine.js',
  './js/srs.js',
  './js/github-sync.js',
  './js/audio.js',
];

const DATA_ASSETS = [
  './data/deck.json',
  './data/strokes.json',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      const shellCache = await caches.open(SHELL_CACHE);
      await Promise.allSettled(
        SHELL_ASSETS.map((url) => shellCache.add(url))
      );

      const dataCache = await caches.open(DATA_CACHE);
      await Promise.allSettled(
        DATA_ASSETS.map((url) => dataCache.add(url))
      );

      await self.skipWaiting();
    })()
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys();
      await Promise.all(
        keys
          .filter((key) => key !== SHELL_CACHE && key !== DATA_CACHE)
          .map((key) => caches.delete(key))
      );
      await self.clients.claim();
    })()
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  // Never intercept cross-origin requests (e.g., GitHub API)
  if (url.origin !== self.location.origin) return;

  const isDataRequest = url.pathname.includes('/data/');

  if (isDataRequest) {
    // Network-first for deck, strokes, stats, and audio
    event.respondWith(
      (async () => {
        const cache = await caches.open(DATA_CACHE);
        try {
          const networkResponse = await fetch(request);
          if (networkResponse && networkResponse.ok) {
            cache.put(request, networkResponse.clone());
          }
          return networkResponse;
        } catch {
          const cached = await cache.match(request);
          if (cached) return cached;
          return new Response(JSON.stringify({ error: 'offline' }), {
            status: 503,
            headers: { 'Content-Type': 'application/json' },
          });
        }
      })()
    );
    return;
  }

  // Network-first with cache fallback for static app shell assets so updates arrive immediately
  event.respondWith(
    (async () => {
      const cache = await caches.open(SHELL_CACHE);
      try {
        const networkResponse = await fetch(request);
        if (networkResponse && networkResponse.ok) {
          cache.put(request, networkResponse.clone());
        }
        return networkResponse;
      } catch {
        const cached = await cache.match(request);
        if (cached) return cached;
        // Fallback to index.html for navigation requests
        if (request.mode === 'navigate') {
          const fallback = await cache.match('./index.html');
          if (fallback) return fallback;
        }
        return new Response('Offline', { status: 503 });
      }
    })()
  );
});
