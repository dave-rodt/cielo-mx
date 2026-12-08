// Service worker: lets the installed app open without a network. Caches only this app's own files.
// NOT cached: OpenStreetMap tiles (their tile policy forbids offline use, https://operations.osmfoundation.org/policies/tiles/),
// Cesium ion terrain and imagery, weather and traffic APIs (all other origins pass straight through).
// Weather has its own offline copy in localStorage. VERSION is replaced at build time (scripts/fix-cesium-path.mjs).
const VERSION = '__BUILD__';
const CACHE = 'cielo-' + VERSION;

self.addEventListener('install', e => { e.waitUntil(caches.open(CACHE).then(c => c.addAll(['./', './index.html', './manifest.webmanifest', './icon-192.png']))); self.skipWaiting(); });
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k.startsWith('cielo-') && k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});

self.addEventListener('fetch', e => {
  const r = e.request, url = new URL(r.url);
  if (r.method !== 'GET' || url.origin !== self.location.origin) return;
  if (r.mode === 'navigate') {
    // Page: network first (gets updates), cached copy when offline.
    e.respondWith(fetch(r).then(res => { const c = res.clone(); caches.open(CACHE).then(k => k.put('./index.html', c)); return res; })
      .catch(() => caches.match('./index.html')));
    return;
  }
  // Scripts, styles, Cesium's static files, icons: cache first, filled as they are used.
  e.respondWith(caches.match(r).then(hit => hit || fetch(r).then(res => {
    if (res.ok && res.type === 'basic') { const c = res.clone(); caches.open(CACHE).then(k => k.put(r, c)); }
    return res;
  })));
});
