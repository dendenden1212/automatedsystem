// AUTOMATED — service worker
// Provides offline support: the app shell is cached on install, and
// runtime requests (including Google Fonts) are cached as they're seen,
// so the app keeps working with no connection.

const CACHE_VERSION = 'automated-v1';
const APP_SHELL = [
  './index.html',
  './manifest.json',
  './icon-144.png',
  './icon-192.png',
  './icon-512.png',
  './sounds/notify.mp3',
  './sounds/alarm.mp3'
];

// Install: pre-cache the app shell
self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_VERSION).then((cache) => cache.addAll(APP_SHELL))
  );
  self.skipWaiting();
});

// Activate: remove old cache versions
self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys
          .filter((key) => key !== CACHE_VERSION)
          .map((key) => caches.delete(key))
      )
    )
  );
  self.clients.claim();
});

// Fetch: cache-first, falling back to network, then caching what we fetch.
// Navigation requests fall back to the cached index.html when offline.
self.addEventListener('fetch', (event) => {
  const req = event.request;

  // Never cache API calls — these need to always hit the live server so
  // teacher/student data stays in sync. Let non-GET requests (POST/DELETE)
  // pass through untouched too.
  if (req.url.includes('/api/') || req.method !== 'GET') {
    event.respondWith(fetch(req));
    return;
  }

  event.respondWith(
    caches.match(req).then((cached) => {
      if (cached) return cached;

      return fetch(req)
        .then((res) => {
          // Only cache successful, cacheable responses
          if (res && res.status === 200) {
            const copy = res.clone();
            caches.open(CACHE_VERSION).then((cache) => cache.put(req, copy));
          }
          return res;
        })
        .catch(() => {
          // Offline and not cached — for page navigations, serve the app shell
          if (req.mode === 'navigate') {
            return caches.match('./index.html');
          }
          return undefined;
        });
    })
  );
});

// Periodic background sync hook (registered from index.html if supported)
self.addEventListener('periodicsync', (event) => {
  if (event.tag === 'reminder-check') {
    // The app itself checks reminders on open; this just wakes it up.
    event.waitUntil(Promise.resolve());
  }
});
