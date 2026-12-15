// Akkoord service worker: keeps the app usable on spotty studio internet.
//
// - App shell and content-hashed assets: cached at install, served cache-first.
// - Page navigations: network first, the cached shell when offline.
// - Band data (GET /api/...): network first with a short timeout, else the last
//   copy we saw (marked with X-Akkoord-Offline: 1 so the app can say so).
// - Writes are never cached or replayed here; the app keeps drafts itself.
// The server fills in VERSION and ASSETS when serving this file.

const VERSION = '__VERSION__';
const ASSETS = __ASSETS__;
const SHELL = 'akkoord-shell-' + VERSION;
const DATA = 'akkoord-data';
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
    // Remove recording responses kept by earlier builds without touching song drafts.
    const data = await caches.open(DATA);
    for (const req of await data.keys()) {
      if (/^\/api\/recordings(?:\/|$)/.test(new URL(req.url).pathname)) await data.delete(req);
    }
    await self.clients.claim();
  })());
});

self.addEventListener('message', e => {
  if (e.data === 'clear') e.waitUntil(caches.delete(DATA)); // logout: drop the band's data
});

function withTimeout(p, ms) {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('timeout')), ms);
    p.then(v => { clearTimeout(t); resolve(v) }, err => { clearTimeout(t); reject(err) });
  });
}

async function offlineCopy(req) {
  const hit = await (await caches.open(DATA)).match(req);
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
    if (NO_CACHE.test(p)) return;
    e.respondWith((async () => {
      try {
        const res = await withTimeout(fetch(req), TIMEOUT);
        if (res.ok) (await caches.open(DATA)).put(req, res.clone());
        return res;
      } catch {
        return offlineCopy(req);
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
