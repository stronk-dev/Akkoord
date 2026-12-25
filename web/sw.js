// Akkoord service worker: keeps the app usable on spotty studio internet.
//
// - App shell and content-hashed assets: cached at install, served cache-first.
// - Page navigations: network first, the cached shell when offline.
// - Band data (GET /api/b/{band}/...): network first with a short timeout, else
//   the last copy we saw (marked with X-Akkoord-Offline: 1 so the app can say
//   so). Only once the device keeps band data (offline by default, or the
//   explicit download), and only the offline reader's inputs: the lists, songs,
//   setlists, the member's own view and ink per song, rehearsal agendas and
//   planner months, the member's own keys sounds and the open remarks drawn on
//   a song (offline.ts decides what stays; it prunes the rest).
//   Each band has its own identity entry (/api/b/{band}/me) and its own bucket
//   (keyed by that band's member), so one band's lyrics never answer another
//   band's page and a band you leave is wiped on its own. Bare /api/... (the
//   person's own things, or old pages) is not cached.
// - Writes are never cached or replayed here; the app keeps drafts itself.
// - Browser notifications (opt-in per device, notify.ts and server/push.go):
//   a Web Push message (decrypted by the browser) becomes a notification;
//   tapping one focuses an open Akkoord page and hands it the path, or opens
//   one. A date ask's Kan and Kan niet answer from the notification with this
//   device's session (server/askanswer.go). Nothing about it is cached.
// The server fills in VERSION and ASSETS when serving this file.

const VERSION = '__VERSION__';
const ASSETS = __ASSETS__;
const SHELL = 'akkoord-shell-' + VERSION;
const DATA = 'akkoord-data';
const SHELL_URL = '/liedjes';
const TIMEOUT = 4000;

// Keep only the offline reader's inputs. Room links, discussions, notices,
// recordings and new endpoints must never implicitly opt into storage.
const READABLE = /^\/api\/(?:songs(?:\/\d+(?:\/(?:myview|versions|alignments|comments|files\/\d+))?)?|readings|songroles|sheets|setlists(?:\/\d+)?|members|myviews|mysounds|ink\/\d+|margin\/\d+|agenda\/\d+|planner|practice|me\/settings)$/;
// The planner is read per month grid; seen=1 (the visit) shares the month's copy.
const PLANNER = /^\?from=(\d{4}-\d{2}-\d{2})&to=(\d{4}-\d{2}-\d{2})(?:&seen=1)?$/;
const IDENTITY = '/api/me';
const BAND_API = /^\/api\/b\/([a-z0-9-]{1,64})\//;
const FORMAT = '/owner-format-v3'; // v3: identities per band
const prefix = DATA + '-member-';
let epoch = 0;
// Explicitly saved listening copies have no fetch route. Only the signed-in
// app reads them, by account. Purge other owners even without an open player.
const LISTEN = 'akkoord-listen-';
async function clearListening(except) {
  for (const k of await caches.keys()) if (k.startsWith(LISTEN) && k !== LISTEN + except) await caches.delete(k);
}
async function clearData(alsoListening = true) {
  epoch++;
  if (alsoListening) await clearListening();
  for (const key of await caches.keys()) if (key === DATA || key.startsWith(prefix)) await caches.delete(key);
}
const idURL = slug => '/api/b/' + slug + '/me';
async function account(slug) {
  const response = await (await caches.open(DATA)).match(idURL(slug));
  if (!response) return '';
  const me = await response.json();
  return me?.workspace?.id && me.id ? me.workspace.id + '.' + me.id : '';
}
/** Left (or removed from) one band: drop its identity and its bucket. */
async function clearBand(slug) {
  epoch++;
  const who = await account(slug).catch(() => '');
  if (who) await caches.delete(prefix + who);
  await (await caches.open(DATA)).delete(idURL(slug));
}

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
    // Drop older formats (the shared pre-allowlist cache, one identity for all
    // bands) on the first upgrade; the app downloads again if you had opted in.
    if (!(await (await caches.open(DATA)).match(FORMAT))) await clearData(false);
    // Older builds stored rehearsal discussions with agenda items. Drop
    // those messages on upgrade, including for upcoming agendas not yet read.
    for (const k of await caches.keys()) if (k.startsWith(prefix)) {
      const c = await caches.open(k);
      for (const q of await c.keys()) if (/\/agenda\/\d+$/.test(q.url)) {
        const a = await (await c.match(q))?.json().catch(() => null);
        if (!a) await c.delete(q);
        else if (a.notes?.length) await c.put(q, Response.json({ ...a, notes: [] }));
      }
    }
    await self.clients.claim();
  })());
});

self.addEventListener('message', e => {
  const d = e.data;
  if (d === 'clear') e.waitUntil(clearData()); // logout: drop every band's data
  else if (d === 'clear-reader') e.waitUntil(clearData(false));
  else if (d && d.clear) e.waitUntil(clearBand(d.clear)); // left (or removed from) one band
});

function withTimeout(p, ms) {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('timeout')), ms);
    p.then(v => { clearTimeout(t); resolve(v) }, err => { clearTimeout(t); reject(err) });
  });
}

async function offlineCopy(req, cache) {
  const hit = cache && await cache.match(req);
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
  // Public band pages (/p/…) and the notice form (/melden) are server pages, not the app: never cached, never the shell.
  if (p.startsWith('/kijken/') || p.startsWith('/geheim/') || p.startsWith('/p/') || p.startsWith('/muzikant/') || /^\/(?:luisteren(?:\/feed\.rss)?|uitagenda(?:\.ics|\.rss)?|privacy|huisregels|cookies|licenties)\/?$/.test(p) || /^\/melden(?:\/|$)/.test(p)) return;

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
    if (!band) return;
    const slug = band[1], rest = '/api/' + p.slice(band[0].length);
    if (rest !== IDENTITY && !READABLE.test(rest)) return;
    // The cache key: the request itself, or a planner month without the visit flag.
    let key = req;
    const rolePlan = rest === '/api/songroles' && /^\?(?:set|event)=\d+$/.test(url.search);
    if(rest==='/api/practice'&&/^\?today=\d{4}-\d{2}-\d{2}$/.test(url.search))key=url.origin+p;
    else if ((url.search && !rolePlan && !(rest === '/api/songs' && (url.search === '?archived=1' || url.search === '?all=1'))) || rest === '/api/planner') {
      const m = rest === '/api/planner' && PLANNER.exec(url.search);
      if (!m) return;
      key = url.origin + p + '?from=' + m[1] + '&to=' + m[2];
    }
    const generation = epoch;
    e.respondWith((async () => {
      const expected = req.headers.get('X-Akkoord-Owner');
      let res;
      try { res = await withTimeout(fetch(req), TIMEOUT) }
      catch {
        const who = await account(slug).catch(() => '');
        if (!who || generation !== epoch || (expected && expected !== who) || (!expected && rest !== IDENTITY)) return offlineCopy(key, null);
        return offlineCopy(key, await caches.open(rest === IDENTITY ? DATA : prefix + who));
      }
      try {
        if (generation !== epoch) return res;
        if (res.status === 401) { await clearData(); return res }
        if (res.status === 404 && res.headers.get('X-Akkoord-Band') === 'gone') { await clearBand(slug); return res }
        const who = await account(slug);
        if (rest === IDENTITY && res.ok) {
          const me = await res.clone().json();
          if (generation !== epoch) return res;
          const next = me.workspace.id + '.' + me.id;
          await clearListening(me.account);
          // A fresh identity also revokes access in bands no longer open in a tab.
          if (Array.isArray(me.bands)) {
            const allowed = new Set(me.bands.filter(b => b.tier === 'lid' || b.tier === 'invaller').map(b => b.id + '.' + b.member));
            const ids = await caches.open(DATA);
            for (const q of await ids.keys()) {
              const other = BAND_API.exec(new URL(q.url).pathname)?.[1];
              if (other && !allowed.has(await account(other))) await clearBand(other);
            }
          }
          if (who && who !== next) await clearBand(slug);
          // Not (or no longer) lid or invaller here: never keep this band's songs.
          if (me.tier !== 'lid' && me.tier !== 'invaller') { if (who) await clearBand(slug); return res }
          // Only a signed-in member's explicit download enables private storage.
          if (who !== next && !(expected === next && req.headers.get('X-Akkoord-Download') === '1')) return res;
          const c = await caches.open(DATA);
          await c.put(FORMAT, new Response('1'));
          await c.put(idURL(slug), res.clone());
        } else if (who && who === expected && generation === epoch) {
          const c = await caches.open(prefix + who);
          if (generation !== epoch) return res;
          if (res.ok && rest.endsWith('/alignments')) {
            // Only confirmed, accessible band timing. Never keep a private
            // draft, proposal, history, recording list or audio.
            const data = await res.clone().json();
            const items = (data.items || []).filter(a=>!a.private && !a.stale && a.blocks?.length)
              .map(({source, signature, rev, song_rev, blocks, author, original})=>
                ({source, signature, rev, song_rev, blocks, author, original, writable:false}));
            if (generation === epoch) {
              if (items.length) await c.put(key,Response.json({items,writable:false}));
              else await c.delete(key);
            }
          } else if (res.ok && rest.endsWith('/comments')) {
            // The remark layer as the member was served it (the server decides
            // who sees which remark): only the open remarks with a place on the
            // sheet, which Podium draws, never the settled ones or the talk.
            const layer = await res.clone().json();
            const items = (layer.items || []).filter(r => r.state === 'open' && r.place && !r.deleted && !r.hidden)
              .map(({id, conv, author, author_name, body, mine, replies, at, end, rec, role, anchor, state, place, created_at}) =>
                ({id, conv, author, author_name, body, mine, replies, at, end, rec, role, anchor, state, place, created_at}));
            if (generation === epoch) await c.put(key, Response.json({rev: layer.rev, items}));
          } else if (res.ok && rest.startsWith('/api/agenda/')) {
            // The live agenda includes discussion messages. Offline material
            // keeps the rehearsal plan, never the chat attached to it.
            const agenda = await res.clone().json();
            agenda.notes = [];
            if (generation === epoch) await c.put(key, Response.json(agenda));
          } else if (res.ok) await c.put(key, res.clone());
          else if ([403,404,410].includes(res.status)) await c.delete(key);
        }
      } catch {
        // A storage failure must not turn a successful network read into a failure.
        if (res.ok) {
          const h = new Headers(res.headers); h.set('X-Akkoord-Cache-Failed','1');
          return new Response(res.body,{status:res.status,headers:h});
        }
      }
      return res;
    })());
    return;
  }

  if (req.mode === 'navigate') {
    e.respondWith((async () => {
      try {
        const res = await withTimeout(fetch(req), TIMEOUT);
        // Only install populates the versioned shell, together with its matching assets.
        // A successful navigation can also be a public page, a feed or a download.
        return res;
      } catch {
        return (await caches.match(SHELL_URL)) || Response.error();
      }
    })());
  }
});

// ---------- browser notifications ----------
// A date ask (an availability reminder) carries its own answers, Kan and
// Kan niet, as notification actions (E13). The button answers with this
// device's own session, the same request as Kom je? in the day sheet, and
// the notification then says what it noted, with Toch anders to open the
// day. Misschien and the rest stay in the day sheet. Browsers without
// actions (Safari) show the notification without buttons: a tap opens the day.
function noticeOptions(a) {
  const path = typeof a.path === 'string' && a.path.startsWith('/') ? a.path : '/';
  const o = { body: String(a.body || ''), tag: String(a.tag || ''), icon: '/brand/icon-192.png', badge: '/brand/icon-192.png', lang: a.lang || 'nl', data: { path } };
  const ans = a.answer;
  if (ans && typeof ans.api === 'string' && /^\/api\/b\/[a-z0-9-]{1,64}\/planner\/availability$/.test(ans.api) && Array.isArray(ans.actions)) {
    o.data.answer = { api: ans.api, day: String(ans.day), part: String(ans.part), done: ans.done || {}, other: String(ans.other || '') };
    o.actions = ans.actions.filter(x => x && (x.action === 'kan' || x.action === 'niet')).map(x => ({ action: x.action, title: String(x.title) }));
  }
  return o;
}

self.addEventListener('push', e => {
  let a = null;
  try { a = e.data && e.data.json() } catch { a = null }
  if (!a || typeof a.title !== 'string') return;
  e.waitUntil(self.registration.showNotification(a.title, noticeOptions(a)));
});

async function openNoticePath(path) {
  const all = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
  const same = all.find(c => new URL(c.url).origin === self.location.origin);
  if (same) {
    await same.focus().catch(() => {}); // only allowed from a tap
    same.postMessage({ open: path }); // notify.ts openPath: within the app, or to the right band
    return;
  }
  await self.clients.openWindow(path).catch(() => {});
}

/** Answer a date ask from its notification: 'answered', or 'opened' when the
 *  answer could not be given here and the day opened instead. */
async function answerFromNotice(n, which) {
  const d = n.data || {}, ans = d.answer, path = d.path || '/';
  if (!ans || (which !== 'kan' && which !== 'niet')) { await openNoticePath(path); return 'opened' }
  try {
    const r = await fetch(ans.api, { method: 'PUT', credentials: 'same-origin', headers: { 'Content-Type': 'application/json', 'X-Akkoord': '1' }, body: JSON.stringify({ day: ans.day, part: ans.part, answer: which }) });
    if (r.ok) {
      await self.registration.showNotification(n.title, { body: String(ans.done[which] || ''), tag: n.tag, icon: '/brand/icon-192.png', badge: '/brand/icon-192.png', lang: n.lang || 'nl',
        data: { path, answered: which }, actions: ans.other ? [{ action: 'open', title: ans.other }] : [] });
      return 'answered';
    }
  } catch { /* offline: the day opens below */ }
  await openNoticePath(path);
  return 'opened';
}

self.addEventListener('notificationclick', e => {
  const n = e.notification;
  n.close();
  if (e.action === 'kan' || e.action === 'niet') { e.waitUntil(answerFromNotice(n, e.action)); return }
  e.waitUntil(openNoticePath((n.data && n.data.path) || '/')); // a tap, or Toch anders
});

// The browser renewed the subscription: tell the server (same session cookie).
self.addEventListener('pushsubscriptionchange', e => {
  e.waitUntil((async () => {
    const old = e.oldSubscription, key = old && old.options && old.options.applicationServerKey;
    const sub = e.newSubscription || (key ? await self.registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key }) : null);
    if (!sub) return;
    const kinds = (await (await fetch('/api/push', { credentials: 'same-origin' })).json().catch(() => ({}))).kinds || [];
    if (!kinds.length) return;
    const j = sub.toJSON();
    await fetch('/api/push', { method: 'PUT', credentials: 'same-origin', headers: { 'Content-Type': 'application/json', 'X-Akkoord': '1' }, body: JSON.stringify({ endpoint: j.endpoint, keys: j.keys, kinds }) });
  })().catch(() => {}));
});
