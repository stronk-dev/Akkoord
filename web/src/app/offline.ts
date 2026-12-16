// Offline: the service worker (/sw.js) serves the app and the last known band
// data when the network is gone; this module registers it, shows when you are
// looking at an offline copy, and keeps the cache filled while online.
//
// Two layers (DESIGN §9d):
// - Offline by default: without any setting, a member's (lid or invaller)
//   device keeps what the next 2 gigs and 2 rehearsals need (offlineplan.ts
//   decides), refreshed on app open, on live changes and when the connection
//   returns, and pruned once an event is over. Ik → Instellingen → "Wat er
//   komt offline" switches it off on this device.
// - Ook alle liedjes offline (the older opt-in, per band): every song and
//   setlist, refreshed at most every six hours.
// Text only; recordings and backing tracks stay online. Sign-out, leaving the
// band or another account on this browser wipes it.

import { $, app, on, owner, removeStored, band, full, esc } from './core.ts';
import { icon } from './icons.ts';
import { onLive } from './live.ts';
import { isoLocal } from './quorum.ts';
import {
  selection, keepPaths, evictions, needsOfSet, needsOfEvent, missing, relPath, reasonText, BASE, plannerPath, songPaths,
  type Keep, type PEvent, type PSet,
} from './offlineplan.ts';

let offline = false;
/** Called by api(): did this response come from the network? */
export function noteNet(fromNetwork: boolean) {
  if (offline === !fromNetwork) return;
  offline = !fromNetwork;
  document.body.classList.toggle('offline', offline);
  const el = $('net');
  el.hidden = !offline;
  paint();
}

// The opt-in is kept per band: akkoord.offline.warm.{band}.{owner}; what's
// next for that member in {that}.next (ids and days only). Both go with
// clearOffline(). The device switch is akkoord.offline.auto ('0' = off).
const WARM_KEY = 'akkoord.offline.warm', WARM_EVERY = 6 * 3600 * 1000, AUTO_KEY = 'akkoord.offline.auto';
const warmKey = () => WARM_KEY + '.' + band() + '.' + owner();
/** Ook alle liedjes offline: on for this band and member on this device. */
export const allSongsOn = () => { try { return !!localStorage.getItem(warmKey()) } catch { return false } };
/** Wat er komt offline: on unless switched off on this device. */
export const autoOn = () => { try { return localStorage.getItem(AUTO_KEY) !== '0' } catch { return false } };
const canKeep = () => 'serviceWorker' in navigator && /^https:|^http:\/\/(localhost|127\.0\.0\.1)/.test(location.href);

type Why = '' | 'storage' | 'network';
/** One fetch for the cache (the owner header lets the service worker store it). */
async function getFor(who: string, p: string, opts: { download?: boolean; keep?: boolean } = {}): Promise<{ j: any; why: Why }> {
  try {
    const r = await fetch(p, { headers: { 'X-Akkoord': '1', ...(opts.keep === false ? {} : { 'X-Akkoord-Owner': who }), ...(opts.download ? { 'X-Akkoord-Download': '1' } : {}) }, credentials: 'same-origin' });
    if (r.headers.get('X-Akkoord-Offline')) return { j: null, why: 'network' };
    if (r.headers.get('X-Akkoord-Cache-Failed')) return { j: null, why: 'storage' };
    return r.ok ? { j: await r.json(), why: '' } : { j: null, why: r.status >= 500 ? 'network' : '' };
  } catch { return { j: null, why: 'network' } }
}

/** Fetch everything the band has, so the service worker has a copy for the studio. */
let generation = 0;
export async function warm(force = false): Promise<number> {
  if (!app.me || !band() || !full() || !navigator.serviceWorker?.controller) return 0; // aanhang: no lyrics to keep
  const ticket = generation, who = owner(), key = WARM_KEY + '.' + band() + '.' + who;
  const old = WARM_KEY + '.' + who; // before bands: adopt that opt-in
  if (!localStorage.getItem(key) && localStorage.getItem(old)) { localStorage.setItem(key, localStorage.getItem(old)!); removeStored(old) }
  const last = +(localStorage.getItem(key) ?? 0);
  if (!force && !last) return 0;
  if (!force && Date.now() - last < WARM_EVERY) return 0;
  // Opted in on this device (now or before): the identity may be stored again.
  const get = async (p: string) => (await getFor(who, p, { download: p === '/api/me' })).j;
  const me = await get('/api/me');
  if (!me || ticket !== generation || who !== owner()) return -1;
  const [songs, sets, sheets, members] = await Promise.all(['/api/songs','/api/setlists','/api/sheets','/api/members'].map(get));
  if (![songs, sets, sheets, members].every(Array.isArray) || ticket !== generation || owner() !== who) return -1;
  let n = 0;
  for (let i = 0; i < songs.length; i += 4) { // a few at a time; this is background work
    if (ticket !== generation || owner() !== who) return -1;
    const got = await Promise.all(songs.slice(i, i + 4).map((s: { id: number }) => get(`/api/songs/${s.id}`)));
    n += got.filter(Boolean).length;
  }
  if (n !== songs.length || ticket !== generation || owner() !== who) return -1;
  localStorage.setItem(key, String(Date.now()));
  return n;
}

// ---------- offline by default: what's next ----------
/** What this device keeps for what's next, remembered between visits (no names, no lyrics). */
interface Saved { at: number; deep: number; keep: Keep; sets: PSet[]; extra: number[]; why: Why }
type Phase = 'bezig' | 'klaar' | 'deels' | 'geen';
let phase: Phase | null = null, saved: Saved | null = null;
const ready = new Map<string, { total: number; songs: number }>(); // 'set:11' / 'ev:3' → missing
let running: Promise<void> | null = null, again = false, liveT = 0;

const nextKey = () => warmKey() + '.next';
const bucket = (who: string) => 'akkoord-data-member-' + who;
function loadSaved(): Saved | null {
  try { const s = JSON.parse(localStorage.getItem(nextKey()) ?? 'null'); return s?.keep ? s : null } catch { return null }
}
function reset() { phase = null; saved = null; ready.clear(); paint() }

/** Paths in this member's offline bucket. */
async function cachedPaths(who: string): Promise<Map<string, Request>> {
  const out = new Map<string, Request>();
  if (!('caches' in self) || !(await caches.has(bucket(who)))) return out;
  for (const r of await (await caches.open(bucket(who))).keys()) out.set(relPath(r.url), r);
  return out;
}

/** Recompute each kept item's readiness from what is actually in the cache (settle: and the phase). */
async function verify(who: string, settle = true) {
  if (!saved) { if (settle) phase = null; return }
  const have = new Set((await cachedPaths(who)).keys());
  if (who !== owner() || !saved) return;
  ready.clear();
  for (const id of saved.keep.sets) ready.set('set:' + id, missing(needsOfSet(id, saved.sets.find(s => s.id === id)), have));
  for (const e of saved.keep.events) ready.set('ev:' + e.id, missing(needsOfEvent(e, saved.sets), have));
  if (settle) phase = [...ready.values()].every(m => !m.total) ? 'klaar' : 'deels';
}
/** Could not refresh: say what is here, and why the rest is not. */
async function settle(who: string, why: Why) {
  if (saved) saved.why = why;
  await verify(who);
  paint();
}

/**
 * Keep what's next on this device: fetch it (the service worker stores each
 * answer), drop what is no longer needed, and tell the badges. Without a
 * connection it only checks what is already here.
 */
export function refreshNext(force = false): Promise<void> {
  if (running) { again = true; return running }
  running = (async () => {
    try { await keepNext(force) } catch { await settle(owner(), 'storage').catch(() => {}) } // background work: never stuck on Bezig…
    running = null;
    if (again) { again = false; await refreshNext() }
  })();
  return running;
}

async function keepNext(force: boolean) {
  if (!app.me || !band() || !full() || !autoOn()) { reset(); return }
  const who = owner(), ticket = generation, stale = () => ticket !== generation || who !== owner();
  if (!saved) saved = loadSaved();
  if (!canKeep()) { await cannotKeep(who); return }
  const sw = navigator.serviceWorker;
  if (!sw.controller) { await Promise.race([sw.ready, new Promise(r => setTimeout(r, 4000))]); if (!sw.controller) { await settle(who, saved?.why ?? ''); return } }
  if (!navigator.onLine) { await settle(who, 'network'); return }
  phase = 'bezig'; paint();
  let why: Why = '';
  const get = async (p: string, o?: { download?: boolean; keep?: boolean }) => { const r = await getFor(who, p, o); if (r.why && why !== 'storage') why = r.why; return r.j };
  // The identity first: it lets the service worker keep this member's copies.
  const me = await get('/api/me', { download: true });
  if (stale()) return;
  if (!me) { await settle(who, why || 'network'); return }
  const today = isoLocal(new Date()), until = isoLocal(new Date(Date.now() + 365 * 864e5));
  // Which events are next: one look a year ahead, not stored (keep: false).
  const [plan, sets, songs] = await Promise.all([get(`/api/planner?from=${today}&to=${until}`, { keep: false }), get('/api/setlists'), get('/api/songs')]);
  if (stale()) return;
  if (!plan || !Array.isArray(sets) || !Array.isArray(songs)) { await settle(who, why || 'network'); return }
  const keep = selection(plan.events as PEvent[], sets as PSet[], today);
  const keptSets: PSet[] = (sets as PSet[]).filter(s => keep.sets.includes(s.id)).map(s => ({ id: s.id, date: s.date, items: s.items.map(it => ({ song: it.song, version: it.version })) }));
  const prev = saved, fresh = !!prev && Date.now() - (prev.deep ?? 0) < WARM_EVERY && !force;
  // Show what's next at once: items already complete stay calm, the rest say Bezig….
  saved = { at: prev?.at ?? 0, deep: prev?.deep ?? 0, keep, sets: keptSets, extra: prev?.extra ?? [], why: '' };
  await verify(who, false); paint();
  const cache = await cachedPaths(who);
  const rev = new Map((songs as { id: number; rev: number }[]).map(s => [s.id, s.rev]));
  // Lists, months, setlists and rehearsal agendas: small, always.
  const fixed = [...BASE.filter(p => p !== '/api/songs' && p !== '/api/setlists'), ...keep.months.map(plannerPath), ...keep.sets.map(id => `/api/setlists/${id}`),
    ...keep.events.filter(e => e.kind === 'repetitie').map(e => `/api/agenda/${e.id}`)];
  await batch(fixed, p => get(p), stale);
  // Per song: skip when the cached copy has the same rev and was checked lately.
  const extra = new Set<number>();
  const sameRev = async (id: number) => {
    const r = cache.get(`/api/songs/${id}`);
    if (!r || !fresh) return false;
    try { const hit = await (await caches.open(bucket(who))).match(r); return !!hit && rev.has(id) && (await hit.json()).rev === rev.get(id) } catch { return false }
  };
  await batch(keep.songs, async id => {
    if (await sameRev(id) && songPaths(id).every(p => cache.has(p) || p.startsWith('/api/ink/') || p.endsWith('/myview'))) {
      for (const v of prev?.extra ?? []) extra.add(v);
      return;
    }
    const [, vs] = await Promise.all([get(`/api/songs/${id}`), get(`/api/songs/${id}/versions`), get(`/api/songs/${id}/myview`), get(`/api/ink/${id}`)]);
    for (const v of (vs?.versions ?? []) as { id: number; old?: number }[]) if (!v.old && v.id !== id && !keep.songs.includes(v.id)) { extra.add(v.id); await get(`/api/songs/${v.id}`) }
  }, stale);
  if (stale()) return;
  // Drop what is no longer needed (after the event; browsed but not planned).
  const keepSet = keepPaths(keep, [...extra]), all = allSongsOn();
  const now = await cachedPaths(who);
  const c = await caches.open(bucket(who));
  for (const p of evictions([...now.keys()], keepSet, all)) await c.delete(now.get(p)!);
  if (stale()) return;
  saved = { at: Date.now(), deep: fresh ? prev!.deep : Date.now(), keep, sets: keptSets, extra: [...extra], why };
  try { localStorage.setItem(nextKey(), JSON.stringify(saved)) } catch { /* full: the cache still holds it */ }
  await verify(who);
  paint();
}

/** No service worker here (plain http, some private windows): say so on what's next. */
async function cannotKeep(who: string) {
  if (!navigator.onLine) return;
  const today = isoLocal(new Date()), until = isoLocal(new Date(Date.now() + 365 * 864e5));
  const [plan, sets] = await Promise.all([getFor(who, `/api/planner?from=${today}&to=${until}`, { keep: false }), getFor(who, '/api/setlists', { keep: false })]);
  if (who !== owner() || !plan.j || !Array.isArray(sets.j)) return;
  saved = { at: 0, deep: 0, keep: selection(plan.j.events, sets.j, today), sets: [], extra: [], why: '' };
  phase = 'geen'; paint();
}

/** Run f over items, four at a time, while current() holds. */
async function batch<T>(items: T[], f: (x: T) => Promise<unknown>, stale: () => boolean) {
  for (let i = 0; i < items.length; i += 4) {
    if (stale()) return;
    await Promise.all(items.slice(i, i + 4).map(f));
  }
}

/** Switch "Wat er komt offline" on this device. Off (and not all songs): the band's copies go. */
export function setAuto(onNow: boolean) {
  try { if (onNow) removeStored(AUTO_KEY); else localStorage.setItem(AUTO_KEY, '0') } catch { /* storage disabled */ }
  if (onNow) { void refreshNext(true); return }
  removeStored(nextKey()); reset();
  if (!allSongsOn() && band()) clearOffline(band());
}
/** Switch "Ook alle liedjes offline" off: keep only what's next (or nothing). */
export function allSongsOff() {
  removeStored(warmKey());
  if (autoOn()) void refreshNext(true);
  else if (band()) clearOffline(band());
}

// ---------- the badge ----------
type Kind = 'set' | 'ev';
function stateOf(kind: Kind, id: number): { st: 'klaar' | 'bezig' | 'deels'; reason: string } | null {
  if (!app.me || !full() || !autoOn() || !phase) return null;
  if (!saved) return null;
  const kept = kind === 'set' ? saved.keep.sets.includes(id) : saved.keep.events.some(e => e.id === id);
  if (!kept) return null;
  if (phase === 'geen') return { st: 'deels', reason: 'Deze browser bewaart hier niets offline' };
  const m = ready.get(kind + ':' + id);
  if (phase === 'bezig' && (!m || m.total)) return { st: 'bezig', reason: '' };
  if (!m) return null;
  return m.total ? { st: 'deels', reason: reasonText(m, saved.why) } : { st: 'klaar', reason: '' };
}
const TIP = {
  set: 'Deze setlijst en de liedjes erop (tekst, akkoorden, grepen, jouw eigen weergave) staan op dit apparaat: ze werken ook zonder internet.',
  ev: 'Dit staat op dit apparaat, met de planner, het draaiboek en de setlijst: het werkt ook zonder internet.',
};
function inner(kind: Kind, id: number, compact: boolean): [string, string] {
  const s = stateOf(kind, id);
  if (!s) return ['', ''];
  const label = s.st === 'klaar' ? (offline ? 'Offline beschikbaar' : 'Klaar voor offline') : s.st === 'bezig' ? 'Bezig…' : 'Niet alles offline';
  const ic = s.st === 'klaar' ? 'devok' : s.st === 'bezig' ? 'devdl' : 'devpart';
  const tip = s.st === 'klaar' ? TIP[kind] : s.st === 'bezig' ? 'Wordt nu op dit apparaat bewaard, voor als er geen internet is.' : `${s.reason}. Open de app nog eens met internet om het aan te vullen.`;
  if (compact) return s.st === 'bezig' ? ['bezig', ''] : [s.st, `<span class="offb-i" role="img" aria-label="${esc(label)}" data-tip="${esc(label + (s.reason ? ': ' + s.reason : ''))}">${icon(ic)}</span>`];
  return [s.st, `<span class="offb-t" data-tip="${esc(tip)}">${icon(ic)}<span>${label}</span></span>${s.reason ? `<span class="offr">${esc(s.reason)}</span>` : ''}`];
}
/** A badge for a setlist or planner event; empty when it is not among what's next. Repainted in place. */
export function offBadge(kind: Kind, id: number, compact = false): string {
  const [st, html] = inner(kind, id, compact);
  return `<span class="offb${compact ? ' sm' : ''}" data-off="${kind}:${id}"${st ? ` data-st="${st}"` : ''}${compact ? ' data-compact="1"' : ''}>${html}</span>`;
}
const subs: Array<() => void> = [];
/** Called when what's offline changes (Ik → Instellingen shows the summary). */
export const onOfflineChange = (f: () => void) => { subs.push(f) };
function paint() {
  // What a list may dim while offline: only what's next is here (not all songs).
  document.body.dataset.offkeep = app.me && full() && autoOn() && saved && phase && phase !== 'geen' ? (allSongsOn() ? 'all' : 'next') : '';
  for (const el of document.querySelectorAll<HTMLElement>('[data-off]')) {
    const [kind, id] = el.dataset.off!.split(':'), [st, html] = inner(kind as Kind, +id, el.dataset.compact === '1');
    if (st) el.dataset.st = st; else delete el.dataset.st;
    if (el.innerHTML !== html) el.innerHTML = html;
  }
  for (const f of subs) f();
}

const mark = (st: string, ic: string) => `<span class="offb" data-st="${st}">${icon(ic)}</span>`;
/** One line for Ik → Instellingen. */
export function offlineSummary(): string {
  if (!autoOn()) return allSongsOn() ? 'Uit. Alle liedjes staan wel op dit apparaat.' : 'Uit op dit apparaat.';
  if (!app.me || !full()) return '';
  if (phase === 'geen') return `${mark('deels', 'devpart')}Deze browser bewaart hier niets offline (alleen via https).`;
  if (!saved || !phase) return '';
  if (phase === 'bezig') return `${mark('bezig', 'devdl')}Bezig met bewaren…`;
  const gigs = saved.keep.events.filter(e => e.kind === 'optreden').length, reps = saved.keep.events.length - gigs, n = saved.keep.songs.length;
  if (!saved.keep.events.length) return `${mark('', 'devok')}Er staat nog niets gepland. Zodra er een optreden of repetitie is, wordt die hier bewaard.`;
  const what = [gigs && `${gigs} optreden${gigs === 1 ? '' : 's'}`, reps && `${reps} repetitie${reps === 1 ? '' : 's'}`, `${n} liedje${n === 1 ? '' : 's'}`].filter(Boolean).join(', ');
  if (phase === 'klaar') return `${mark('klaar', 'devok')}Klaar voor offline: ${what}.`;
  const m = [...ready.values()].reduce((a, x) => ({ total: a.total + x.total, songs: a.songs + x.songs }), { total: 0, songs: 0 });
  return `${mark('deels', 'devpart')}Niet alles offline (${esc(reasonText(m, saved.why).toLowerCase())}): ${what}.`;
}

/** Drop cached band data from this device: one band (left it, or switched off), or all (logout). */
export function clearOffline(slug?: string) {
  ++generation;
  removeStored(WARM_KEY);
  try {
    for (const key of Object.keys(localStorage)) if (key.startsWith(WARM_KEY + '.' + (slug ? slug + '.' : ''))) removeStored(key);
  } catch { /* unavailable */ }
  if (!slug) removeStored('akkoord.band');
  navigator.serviceWorker?.controller?.postMessage(slug ? { clear: slug } : 'clear');
  reset();
}

let lastOwner = '';
export function initOffline() {
  addEventListener('online', () => { warm().catch(() => -1); void refreshNext() });
  addEventListener('offline', () => noteNet(false));
  if (!navigator.onLine) noteNet(false);
  on('me', () => {
    if (!app.me) { clearOffline(); lastOwner = ''; return }
    if (owner() !== lastOwner) {
      reset(); lastOwner = owner();
      // Another account in this band on this browser: forget the other one's note (its copies go in the service worker).
      try { for (const k of Object.keys(localStorage)) if (k.startsWith(`${WARM_KEY}.${band()}.`) && k.endsWith('.next') && k !== nextKey()) removeStored(k) } catch { /* unavailable */ }
    }
    setTimeout(() => { warm().catch(() => -1); void refreshNext() }, 3000);
  });
  // Live changes by others to what's next: refresh a moment later, in one go.
  onLive(e => {
    if (e.type !== 'changed' || !['songs', 'setlists', 'sheets', 'planner', 'ink', 'agenda'].includes(e.topic ?? '') || !autoOn()) return;
    clearTimeout(liveT); liveT = window.setTimeout(() => void refreshNext(), 4000);
  });
  if (!canKeep()) return;
  navigator.serviceWorker.register('/sw.js', { scope: '/' }).then(() => navigator.serviceWorker.ready).then(() => setTimeout(() => { warm().catch(() => -1); void refreshNext() }, 3000)).catch(() => { /* unsupported */ });
}
