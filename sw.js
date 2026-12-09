/* Class 12 Study Tracker - minimal service worker.
   Goal: installable + opens offline. It never touches Firebase (auth / Firestore), PeerJS / WebRTC,
   or any other cross-origin request, and never caches anything the app writes (progress lives in
   localStorage / Firestore, not here). Bump VERSION to force clients to refresh the cached shell. */
const VERSION = 'c12-shell-v1';
const FONT_CACHE = 'c12-fonts-v1';
const SCOPE = self.registration.scope;                      // works on GitHub Pages sub-paths too
const SHELL = new URL('index.html', SCOPE).href;
const ASSETS = ['manifest.webmanifest', 'icon-192.png', 'icon-512.png', 'icon-maskable-512.png', 'apple-touch-icon.png']
  .map(p => new URL(p, SCOPE).href);
const NAV_TIMEOUT = 4000;                                   // slow network -> fall back to cached shell

self.addEventListener('install', e => {
  e.waitUntil((async () => {
    const c = await caches.open(VERSION);
    await c.add(new Request(SHELL, { cache: 'reload' }));   // required: the app shell
    await Promise.allSettled(ASSETS.map(u => c.add(new Request(u, { cache: 'reload' }))));  // optional
    self.skipWaiting();
  })());
});

self.addEventListener('activate', e => {
  e.waitUntil((async () => {
    const keep = [VERSION, FONT_CACHE];
    for (const k of await caches.keys()) if (!keep.includes(k)) await caches.delete(k);
    await self.clients.claim();
  })());
});

/* page loads: network first (always the newest version when online), cached shell when offline/slow */
async function navigate(req) {
  const cache = await caches.open(VERSION);
  const fromNet = fetch(req).then(res => {
    if (res && res.ok && res.type === 'basic' && !res.redirected) cache.put(SHELL, res.clone());
    return res;
  });
  try {
    return await Promise.race([
      fromNet,
      new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), NAV_TIMEOUT))
    ]);
  } catch (err) {
    const cached = await cache.match(SHELL);
    if (cached) { fromNet.catch(() => {}); return cached; }   // let the slow request finish quietly
    return fromNet;                                            // nothing cached yet: just wait for the network
  }
}

/* own static files (icons, manifest): cached copy first, refreshed in the background */
async function staticAsset(req) {
  const cache = await caches.open(VERSION);
  const hit = await cache.match(req);
  const net = fetch(req).then(res => { if (res && res.ok) cache.put(req, res.clone()); return res; }).catch(() => null);
  return hit || (await net) || Response.error();
}

/* Google Fonts: cached copy first so text keeps its look offline */
async function font(req) {
  const cache = await caches.open(FONT_CACHE);
  const hit = await cache.match(req);
  const net = fetch(req).then(res => { if (res && (res.ok || res.type === 'opaque')) cache.put(req, res.clone()); return res; }).catch(() => null);
  return hit || (await net) || Response.error();
}

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;                          // never touch POST/PUT (Firestore, auth, etc.)
  const url = new URL(req.url);
  if (url.origin === self.location.origin) {
    if (req.mode === 'navigate') return void e.respondWith(navigate(req));
    if (ASSETS.includes(url.origin + url.pathname)) return void e.respondWith(staticAsset(req));
    return;                                                  // everything else: browser default
  }
  if (url.hostname === 'fonts.googleapis.com' || url.hostname === 'fonts.gstatic.com') {
    return void e.respondWith(font(req));
  }
  /* identitytoolkit / securetoken / firestore / unpkg (PeerJS) / jsdelivr / WebRTC signalling: not intercepted */
});
