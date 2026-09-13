/* Strength Log — service worker.
   Goal: the app opens instantly with no signal at all.
   Strategy: cache-first for everything (instant cold start), with a quiet
   background refresh so a new version is picked up on the NEXT launch.
   Deliberately no skipWaiting: an update must never swap the page out
   from under you mid-workout. */

const VERSION = 'v1';
const CACHE = 'strength-log-' + VERSION;

const SHELL = [
  './',
  './index.html',
  './manifest.webmanifest',
  './icon-192.png',
  './icon-512.png',
  './apple-touch-icon.png'
];

self.addEventListener('install', e => {
  e.waitUntil(
    caches.open(CACHE)
      // individual failures must not abort the whole install
      .then(c => Promise.allSettled(SHELL.map(u => c.add(u))))
  );
});

self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys()
      .then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

const isFont = url =>
  url.hostname === 'fonts.googleapis.com' || url.hostname === 'fonts.gstatic.com';

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return;
  if (url.origin !== self.location.origin && !isFont(url)) return;

  e.respondWith((async () => {
    const cache = await caches.open(CACHE);

    // A navigation offline must still resolve to the app shell.
    const fallback = async () =>
      (await cache.match('./index.html')) ||
      (await cache.match('./')) ||
      new Response(
        '<meta name="viewport" content="width=device-width,initial-scale=1">' +
        '<div style="font:16px system-ui;padding:24px;line-height:1.5">' +
        'Strength Log has not finished caching yet. Open it once with a ' +
        'connection, then it will start offline every time after that.</div>',
        { headers: { 'Content-Type': 'text/html' }, status: 200 }
      );

    const hit = await cache.match(req, { ignoreSearch: url.origin === self.location.origin });

    // Refresh in the background; never let it block or reject the response.
    const refresh = fetch(req)
      .then(res => {
        if (res && (res.ok || res.type === 'opaque')) cache.put(req, res.clone());
        return res;
      })
      .catch(() => null);

    if (hit) { e.waitUntil(refresh); return hit; }

    const net = await refresh;
    if (net) return net;
    if (req.mode === 'navigate') return fallback();
    return new Response('', { status: 504, statusText: 'Offline' });
  })());
});
