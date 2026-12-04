/* Strength Log — service worker.
   Goal: the app opens instantly with no signal at all.
   Strategy: cache-first for everything (instant cold start), with a background
   refresh so a new version is picked up on the next launch. */

const VERSION = 'v2';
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
      // bypass the HTTP cache so a precache can never store a stale file
      .then(c => Promise.allSettled(
        SHELL.map(u => fetch(u, { cache: 'reload' }).then(r => r.ok && c.put(u, r)))
      ))
      // v1 could strand itself behind an uncloseable iOS client; take over now.
      // Safe here: the page is one self-contained file with no sibling assets,
      // and an already-open page keeps running its own code until relaunched.
      .then(() => self.skipWaiting())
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
  const sameOrigin = url.origin === self.location.origin;
  if (!sameOrigin && !isFont(url)) return;

  e.respondWith((async () => {
    const cache = await caches.open(CACHE);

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

    const hit = await cache.match(req, { ignoreSearch: sameOrigin });

    /* THE FIX, and it is two bugs deep:

       1. `fetch(req, {cache:'reload'})` THROWS a TypeError when `req` is a
          navigation request — the spec forbids rebuilding a Request whose mode
          is 'navigate' from an init object. The .catch below swallowed it, so
          the page's own background refresh silently never ran. The app could
          therefore never update, no matter how many times it was relaunched.
       2. A plain `fetch(req)` avoids the throw but can be answered from the
          browser's HTTP cache (GitHub Pages serves max-age=600), which just
          re-stores the same stale file.

       Building a fresh same-origin Request from the URL avoids both. Fonts keep
       the default policy: immutable, cross-origin, and 'reload' on them would
       defeat the point of caching them at all. */
    const fresh = (sameOrigin && !isFont(url))
      ? new Request(url.href, { cache: 'reload', credentials: 'same-origin' })
      : req;
    const refresh = fetch(fresh)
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
