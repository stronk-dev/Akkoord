// Akkoord service worker: keeps the app usable on spotty studio internet.
//
// - App shell and content-hashed assets: cached at install, served cache-first.
// - Page navigations: network first, the cached shell when offline.
// - Band data (GET /api/b/{band}/...): network first with a short timeout, else
//   the last copy we saw (marked with X-Akkoord-Offline: 1 so the app can say
//   so). One cache per band (akkoord-data-{band}), so a band you leave can be
//   wiped on its own and one band's lyrics never answer another band's page.
//   Bare /api/... (the person's own things, or old pages) is not cached.
// - Writes are never cached or replayed here; the app keeps drafts itself.
// The server fills in VERSION and ASSETS when serving this file.

const VERSION = '__VERSION__';
const ASSETS = __ASSETS__;
const SHELL = 'akkoord-shell-' + VERSION;
const DATA = 'akkoord-data-'; // + band slug
const LEGACY = 'akkoord-data'; // before bands: one bucket keyed by bare /api URLs
const BAND_API = /^\/api\/b\/([a-z0-9-]{1,64})\//;
const SHELL_URL = '/liedjes';
const TIMEOUT = 4000;

// Never cache: public token lookups, approval polling, auth, the live channel.
// Publication can be withdrawn. Never replay recording metadata or audio offline.
const NO_CACHE = /^\/api\/(s\/|invites\/|claim|join|requests|links|logout|live|account|devices|recover|recordings(?:\/|$))/;

self.addEventListener('install', e => {
  e.waitUntil((async () => {
    const c = await caches.open(SHELL);
    await c.addAll([SHELL_URL, ...ASSETS]);
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', e => {
  e.waitUntil((async () => {
    for (const k of await caches.keys()) if (k.startsWith('akkoord-shell-') && k !== SHELL) await caches.delete(k);
    // The bucket from before bands was keyed by bare URLs: which band's it was
    // is unknown, so it goes (the app refills its band's bucket while online).
    await caches.delete(LEGACY);
    // Remove recording responses kept by earlier builds.
    for (const k of await caches.keys()) {
      if (!k.startsWith(DATA)) continue;
      const data = await caches.open(k);
      for (const req of await data.keys()) {
        if (/^\/api\/b\/[a-z0-9-]+\/recordings(?:\/|$)/.test(new URL(req.url).pathname)) await data.delete(req);
      }
    }
    await self.clients.claim();
  })());
});

self.addEventListener('message', e => {
  const d = e.data;
  if (d === 'clear') { // logout: drop every band's data
    e.waitUntil((async () => { for (const k of await caches.keys()) if (k.startsWith(DATA) || k === LEGACY) await caches.delete(k) })());
  } else if (d && d.clear) e.waitUntil(caches.delete(DATA + d.clear)); // left (or removed from) one band
});

function withTimeout(p, ms) {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('timeout')), ms);
    p.then(v => { clearTimeout(t); resolve(v) }, err => { clearTimeout(t); reject(err) });
  });
}

async function offlineCopy(req, bucket) {
  const hit = await (await caches.open(bucket)).match(req);
  if (!hit) return new Response(JSON.stringify({ error: 'offline' }), { status: 503, headers: { 'Content-Type': 'application/json', 'X-Akkoord-Offline': '1' } });
  const h = new Headers(hit.headers);
  h.set('X-Akkoord-Offline', '1');
  return new Response(hit.body, { status: hit.status, headers: h });
}

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET' || req.headers.has('range')) return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  const p = url.pathname;

  if (p.startsWith('/assets/') || p.startsWith('/brand/') || p === '/manifest.webmanifest' || p === '/favicon.ico') {
    e.respondWith((async () => {
      const hit = await caches.match(req);
      if (hit) return hit;
      const res = await fetch(req);
      if (res.ok) (await caches.open(SHELL)).put(req, res.clone());
      return res;
    })());
    return;
  }

  if (p.startsWith('/api/')) {
    const band = BAND_API.exec(p);
    if (!band || NO_CACHE.test('/api/' + p.slice(band[0].length))) return;
    const bucket = DATA + band[1];
    e.respondWith((async () => {
      try {
        const res = await withTimeout(fetch(req), TIMEOUT);
        if (res.ok) (await caches.open(bucket)).put(req, res.clone());
        else if (res.status === 404 && res.headers.get('X-Akkoord-Band') === 'gone') await caches.delete(bucket);
        return res;
      } catch {
        return offlineCopy(req, bucket);
      }
    })());
    return;
  }

  if (req.mode === 'navigate') {
    e.respondWith((async () => {
      try {
        const res = await withTimeout(fetch(req), TIMEOUT);
        if (res.ok) (await caches.open(SHELL)).put(SHELL_URL, res.clone());
        return res;
      } catch {
        return (await caches.match(SHELL_URL)) || Response.error();
      }
    })());
  }
});
