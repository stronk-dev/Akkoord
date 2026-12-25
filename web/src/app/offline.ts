import { t as uiText, tn, uiTable } from './i18n.ts';
// Offline: the service worker (/sw.js) serves the app and the last known band
// data when the network is gone; this module registers it, shows when you are
// looking at an offline copy, and keeps the cache filled while online.
//
// One device switch covers every band with full access. A revision index
// keeps refreshes small even when a band has never made a setlist (DESIGN §9d).

import { $, app, on, owner, removeStored, band, full, esc, type MyBand, type Me } from './core.ts';
import { icon } from './icons.ts';
import { staleWorkKeys, workOwners } from '../music/workedits.ts';
import { onLive } from './live.ts';
import { isoLocal } from './quorum.ts';
import {
  selection, keepPaths, evictions, needsOfSet, needsOfEvent, missing, relPath, reasonText, BASE, plannerPath, songPaths, ownPath, remarkPath, keptPdfs, pdfPath, type PdfRead,
  keptVersions, type Keep, type PEvent, type PSet, type Head,
} from './offlineplan.ts';

let offline = false;
/** The last answer came from the cache, not the network (or the browser says it is offline). */
export const netDown = () => offline || !navigator.onLine;
/** Called by api(): did this response come from the network? */
export function noteNet(fromNetwork: boolean) {
  if (offline === !fromNetwork) return;
  offline = !fromNetwork;
  document.body.classList.toggle('offline', offline);
  const el = $('net');
  el.hidden = !offline;
  paint();
}

// Leave the former per-band opt-in untouched. It no longer controls caching.
const WARM_KEY = 'akkoord.offline.warm', AUTO_KEY = 'akkoord.offline.auto';
const nextKey = (slug = band(), who = owner()) => `${WARM_KEY}.${slug}.${who}.next`;
/** Wat er komt offline: on unless switched off on this device. */
export const autoOn = () => { try { return localStorage.getItem(AUTO_KEY) !== '0' } catch { return false } };
const canKeep = () => 'serviceWorker' in navigator && /^https:|^http:\/\/(localhost|127\.0\.0\.1)/.test(location.href);

type Why = '' | 'storage' | 'network';
/** One fetch for the cache (the owner header lets the service worker store it). */
async function getFor(who: string, p: string, opts: { download?: boolean; keep?: boolean; raw?: boolean } = {}): Promise<{ j: any; why: Why }> {
  try {
    const r = await fetch(p, { headers: { 'X-Akkoord': '1', ...(opts.keep === false ? {} : { 'X-Akkoord-Owner': who }), ...(opts.download ? { 'X-Akkoord-Download': '1' } : {}) }, credentials: 'same-origin' });
    if (r.headers.get('X-Akkoord-Offline')) return { j: null, why: 'network' };
    if (r.headers.get('X-Akkoord-Cache-Failed')) return { j: null, why: 'storage' };
    if (r.ok && opts.raw) { await r.arrayBuffer(); return { j: true, why: '' } } // a PDF (M29): kept by the worker, not read here
    return r.ok ? { j: await r.json(), why: '' } : { j: null, why: r.status >= 500 ? 'network' : '' };
  } catch { return { j: null, why: 'network' } }
}

let generation = 0;
// Only ids, revision stamps, counts and dates in localStorage. The service
// worker owns all private content and checks the owner on every cache hit.
interface Stamp extends Head { versions: boolean; semis?: number; capo?: number | null }
interface Saved { keep: Keep; sets: PSet[]; extra: number[]; why: Why; stamps: Record<number,Stamp>; pending: string[]; pdfs?: PdfRead[] }
interface OfflineIndex { songs: Head[]; events: PEvent[] }
type View = { song: number; semis: number; capo: number | null };
let capacity = '', persistInfo = '', requested = false;
let storedSongs = 0, storedSets = 0;
async function measureStorage(request: boolean) {
  const storage = navigator.storage;
  if (!storage) return;
  try {
    let durable = await storage.persisted?.();
    if (!durable && request && !requested && storage.persist) {
      requested = true;
      durable = await storage.persist();
    }
    persistInfo = durable ? uiText('uiIk.blijftBewaard') : uiText('uiIk.deBrowserKanDitOpruimen');
  } catch { persistInfo = uiText('uiIk.deBrowserKanDitOpruimen2') }
  try {
    const bytes = (await storage.estimate()).usage;
    capacity = bytes == null ? '' : (bytes / 1e6).toLocaleString('nl-NL', { minimumFractionDigits: 1, maximumFractionDigits: 1 }) + ' MB';
  } catch { capacity = '' }
}

type Phase = 'bezig' | 'klaar' | 'deels' | 'geen';
let phase: Phase | null = null, saved: Saved | null = null;
const ready = new Map<string, { total: number; songs: number }>(); // 'set:11' / 'ev:3' → missing
let running: Promise<void> | null = null, again = false, liveT = 0;

const bucket = (who: string) => 'akkoord-data-member-' + who;
function loadSaved(key = nextKey()): Saved | null {
  try { const s = JSON.parse(localStorage.getItem(key) ?? 'null'); return s?.stamps ? s : null } catch { return null }
}
function reset() { storedSongs = storedSets = 0; phase = null; saved = null; ready.clear(); paint() }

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
  for (const p of saved.pending) have.delete(p);
  storedSongs = saved.keep.songs.filter(id => have.has(`/api/songs/${id}`)).length;
  storedSets = saved.keep.sets.filter(id => have.has(`/api/setlists/${id}`)).length;
  // A song with no confirmed timing or no open remark has no such cache
  // entry. Retain optional entries through eviction without requiring one for every song.
  const optional=(p:string)=>p.endsWith('/alignments')||p.endsWith('/comments');
  const required=[...keepPaths(saved.keep,saved.extra,saved.pdfs)].filter(p=>!optional(p));
  ready.set('all', missing([...required,...saved.pending.filter(optional)], have));
  for (const id of saved.keep.sets) ready.set('set:' + id, missing(needsOfSet(id, saved.sets.find(s => s.id === id), saved.pdfs), have));
  for (const e of saved.keep.events) ready.set('ev:' + e.id, missing(needsOfEvent(e, saved.sets, saved.pdfs), have));
  if (settle) phase = [...ready.values()].every(m => !m.total) ? 'klaar' : 'deels';
}
/** Could not refresh: say what is here, and why the rest is not. */
async function settle(who: string, why: Why) {
  if (saved) saved.why = why;
  await verify(who);
  paint();
}

// Serialise refreshes. Prefer the visible band so the reader needn't wait for
// all the other memberships. Never change the tab's active band to fetch one.
export function refreshNext(): Promise<void> {
  if (running) { again = true; return running }
  running = (async () => {
    do {
      again = false;
      try { await refreshBands() }
      catch { await settle(owner(), 'storage').catch(() => {}) }
    } while (again);
  })().finally(() => { running = null });
  return running;
}

async function refreshBands() {
  if (!app.me || !band() || !autoOn()) { reset(); return }
  const who = owner(), ticket = generation;
  const stale = () => ticket !== generation || owner() !== who || !autoOn();
  if (!saved && full()) saved = loadSaved();
  if (!canKeep()) { phase = 'geen'; paint(); return }
  if (!navigator.serviceWorker.controller) {
    await Promise.race([navigator.serviceWorker.ready, new Promise(r => setTimeout(r, 4000))]);
    if (stale() || !navigator.serviceWorker.controller) return;
  }
  if (!navigator.onLine) { await settle(who,'network'); await measureStorage(false); paint(); return }
  if (full()) { phase = 'bezig'; paint() }
  const { j, why } = await getFor(who, '/api/me', {download: full()});
  const me = j as Me | null;
  if (stale()) return;
  if (!me || who !== `${me.workspace.id}.${me.id}` || !Array.isArray(me.bands)) {
    await settle(who, why || 'network');
    return;
  }
  const bands = me.bands.filter(b => b.tier === 'lid' || b.tier === 'invaller');
  const keys = new Set(bands.map(b => nextKey(b.slug, `${b.id}.${b.member}`)));
  for (const k of Object.keys(localStorage)) {
    if (k.startsWith(WARM_KEY+'.') && k.endsWith('.next') && !keys.has(k)) removeStored(k);
  }
  if (!keys.has(nextKey())) reset();
  for (const b of bands.sort((a,b) => Number(b.slug === band()) - Number(a.slug === band()))) {
    if (stale()) return;
    try { await keepBand(b, stale) }
    catch { if (!stale() && b.slug === band()) await settle(who,'storage') }
  }
  if (!stale() && bands.length) { await measureStorage(true); paint() }
}

async function keepBand(b: MyBand, stale: () => boolean) {
  const who = `${b.id}.${b.member}`, active = b.slug === band();
  const key = nextKey(b.slug, who), prev = loadSaved(key);
  let why: Why = '';
  const pending = new Set<string>();
  const get = async (p: string, download = false, raw = false) => {
    if (stale()) return null;
    const r = await getFor(who, '/api/b/'+b.slug+p.slice(4), {download, raw});
    if (r.why && why !== 'storage') why = r.why;
    if (r.j == null) pending.add(p);
    return r.j;
  };
  if (!active) {
    const m: Me = await get('/api/me', true);
    if (!m || m.id !== b.member || m.workspace.id !== b.id || !['lid','invaller'].includes(m.tier!)) return;
  }
  const today = isoLocal(new Date());
  const [index, sets, views, reads]: [OfflineIndex, PSet[], View[], PdfRead[] | null] = await Promise.all([
    get('/api/offline?from='+today), get('/api/setlists'), get('/api/myviews'), get('/api/readings')
  ]);
  if (stale()) return;
  if (!index || !Array.isArray(sets) || !Array.isArray(views)) {
    if (active) await settle(who, why || 'network');
    return;
  }
  const keep = selection(index.events, sets, today, index.songs);
  const extra = keptVersions(index.songs, sets);
  const keptSets = sets.map(s => ({id:s.id, items:s.items.map(it => ({ song:it.song, version:it.version }))}));
  const stamps: Record<number,Stamp> = {};
  // The PDFs this member reads the kept songs as (M29), kept like the songs.
  const pdfs = keptPdfs(keep, Array.isArray(reads) ? reads.map(r => ({ song: r.song, file: r.file, rev: r.rev })) : prev?.pdfs ?? []);
  const result = (): Saved => ({ keep, sets:keptSets, extra, stamps, why, pending:[...pending], pdfs });
  if (active) { saved = result(); await verify(who,false); paint() }
  const cache = await cachedPaths(who);
  const fixed = [...BASE.filter(p => p !== '/api/myviews' && p !== '/api/setlists' && p !== '/api/readings'), ...keep.months.map(plannerPath),
    ...keep.sets.flatMap(id => [`/api/setlists/${id}`,`/api/songroles?set=${id}`]), ...keep.events.map(e=>`/api/songroles?event=${e.id}`), ...keep.events.filter(e => e.kind === 'repetitie').map(e => `/api/agenda/${e.id}`)];
  await batch(fixed, p => get(p), stale);

  // The head revision includes the song's grips. Views, extra versions and
  // ink have independent lifecycles, even on an otherwise untouched song.
  const transposes = new Map(views.map(v => [v.song, v]));
  const versions = new Set(index.songs.map(h => h.parent).filter(Boolean));
  const live = new Set(extra);
  await batch(index.songs, async h => {
    if (h.parent && !live.has(h.id)) return;
    const paths = h.parent ? [`/api/songs/${h.id}`] : [...songPaths(h.id), ownPath(h.id)];
    const v = transposes.get(h.id);
    const stamp: Stamp = { ...h, versions: versions.has(h.id), semis: v?.semis, capo: v?.capo };
    const old = prev?.stamps[h.id];
    const dirty = [
      old?.rev !== h.rev || old.parent !== h.parent || old.old !== h.old,
      old?.semis !== stamp.semis || old?.capo !== stamp.capo,
      stamp.versions || old?.versions !== stamp.versions,
      old?.ink !== h.ink,
      old?.ink !== h.ink, // my own notes: their stamp rides on the ink's (p:, m:)
    ];
    const timing=`/api/songs/${h.id}/alignments`;
    if ((h.timing && (old?.timing!==h.timing || old?.rev!==h.rev || !cache.has(timing))) ||
        (!h.timing && cache.has(timing)) || prev?.pending.includes(timing)) await get(timing);
    // The remarks drawn on the sheet (Podium too): read again when one changed or the text moved them.
    const remarks=remarkPath(h.id);
    if (!h.parent && ((h.remarks && (old?.remarks!==h.remarks || old?.rev!==h.rev || !cache.has(remarks))) ||
        (!h.remarks && cache.has(remarks)) || prev?.pending.includes(remarks))) await get(remarks);
    for (const [i,p] of paths.entries()) {
      if (dirty[i] || !cache.has(p) || prev?.pending.includes(p)) await get(p);
    }
    stamps[h.id] = stamp;
  }, stale);
  if (stale()) return;
  const keptRev = new Map((prev?.pdfs ?? []).map(r => [pdfPath(r), r.rev]));
  await batch(pdfs, async r => {
    const p = pdfPath(r);
    if (!cache.has(p) || keptRev.get(p) !== r.rev || prev?.pending.includes(p)) await get(p, false, true);
  }, stale);
  if (stale()) return;
  const keepSet = keepPaths(keep, extra, pdfs);
  const c = await caches.open(bucket(who));
  for (const p of evictions([...cache.keys()], keepSet)) {
    if (stale()) return;
    await c.delete(cache.get(p)!);
  }
  if (stale()) return;
  const current = result();
  try { localStorage.setItem(key, JSON.stringify(current)) } catch { /* cache remains usable */ }
  if (active) { saved = current; await verify(who); paint() }
}

/** Run f over items, four at a time, while current() holds. */
async function batch<T>(items: T[], f: (x: T) => Promise<unknown>, stale: () => boolean) {
  for (let i = 0; i < items.length; i += 4) {
    if (stale()) return;
    await Promise.all(items.slice(i, i + 4).map(f));
  }
}

// The device switch covers every band, including ones not open in a tab.
export function setAuto(enabled: boolean) {
  try { if (enabled) removeStored(AUTO_KEY); else localStorage.setItem(AUTO_KEY, '0') } catch { /* storage disabled */ }
  if (enabled) void refreshNext();
  else clearOffline(undefined, true);
}

// ---------- the badge ----------
type Kind = 'set' | 'ev';
function stateOf(kind: Kind, id: number): { st: 'klaar' | 'bezig' | 'deels'; reason: string } | null {
  if (!app.me || !full() || !autoOn() || !phase) return null;
  if (phase === 'geen') return { st: 'deels', reason: uiText('uiIk.dezeBrowserBewaartHierNiets') };
  if (!saved) return null;
  const kept = kind === 'set' ? saved.keep.sets.includes(id) : saved.keep.events.some(e => e.id === id);
  if (!kept) return null;
  const m = ready.get(kind + ':' + id);
  if (phase === 'bezig' && (!m || m.total)) return { st: 'bezig', reason: '' };
  if (!m) return null;
  return m.total ? { st: 'deels', reason: reasonText(m, saved.why) } : { st: 'klaar', reason: '' };
}
const TIP = uiTable(() => ({
  set: uiText('uiIk.dezeSetlijstEnDeLiedjes'),
  ev: uiText('uiIk.ditStaatOpDitApparaat'),
}));
function inner(kind: Kind, id: number, compact: boolean): [string, string] {
  const s = stateOf(kind, id);
  if (!s) return ['', ''];
  const label = s.st === 'klaar' ? (offline ? uiText('uiIk.offlineBeschikbaar') : uiText('uiIk.klaarVoorOffline')) : s.st === 'bezig' ? uiText('uiBeheer.bezig') : uiText('uiIk.nietAllesOffline');
  const ic = s.st === 'klaar' ? 'devok' : s.st === 'bezig' ? 'devdl' : 'devpart';
  const tip = s.st === 'klaar' ? TIP[kind] : s.st === 'bezig' ? uiText('uiIk.wordtNuOpDitApparaat') : `${s.reason}${uiText('uiIk.openDeAppNogEens')}`;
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
  // Only the badges: other markup may carry data-off of its own (S70).
  for (const el of document.querySelectorAll<HTMLElement>('.offb[data-off]')) {
    const [kind, id] = el.dataset.off!.split(':'), [st, html] = inner(kind as Kind, +id, el.dataset.compact === '1');
    if (st) el.dataset.st = st; else delete el.dataset.st;
    if (el.innerHTML !== html) el.innerHTML = html;
  }
  for (const f of subs) f();
}

const mark = (st: string, ic: string) => `<span class="offb" data-st="${st}">${icon(ic)}</span>`;
export const offlineReady = () => autoOn() && !!app.me && full() && !!saved && phase === 'klaar';
export function offlineSummary(): string {
  if (!autoOn()) return uiText('uiIk.uitOpDitApparaat');
  if (!app.me || !full()) return '';
  if (phase === 'geen') return `${mark('deels', 'devpart')}${uiText('uiIk.dezeBrowserBewaartHierNiets2')}`;
  if (phase === 'bezig') return `${mark('bezig', 'devdl')}${uiText('uiScene.bezigMetBewaren')}`;
  if (!saved || !phase) return '';
  const count = [tn('setlist.songs', storedSongs), tn('copy.offlineSets', storedSets)].join(', ');
  const what = `${uiText('uiIk.offlineInDezeBand')} ${count}.`;
  const usage = [capacity && uiText('copy.disk', {size: capacity}), persistInfo].filter(Boolean).join(' ');
  const status = phase === 'klaar' ? `${mark('klaar','devok')}${uiText('uiIk.klaarVoorOffline')}` :
    `${mark('deels','devpart')}${uiText('uiIk.nietAllesOffline2')} ${esc(reasonText(ready.get('all')!,saved.why))}`;
  return `<strong>${status}</strong><br>${what}${usage ? '<br>'+esc(usage) : ''}`;
}

function prunePractice(owners?:Set<string>, slug?:string) {
  try {
    for(const k of staleWorkKeys(Object.keys(localStorage),'work',owners,slug)) removeStored(k);
  } catch { /* local storage unavailable */ }
  try {
    for(const k of staleWorkKeys(Object.keys(sessionStorage),'practise',owners,slug)) sessionStorage.removeItem(k);
  } catch { /* session storage unavailable */ }
}

/** Drop cached band data from this device: one band (left it, or switched off), or all (logout). */
export function clearOffline(slug?: string, keepBandChoice = false) {
  ++generation;
  removeStored(WARM_KEY);
  if(!keepBandChoice)prunePractice(undefined,slug);
  try {
    for (const key of Object.keys(localStorage)) {
      if (key.startsWith(WARM_KEY + '.' + (slug ? slug + '.' : '')) || key.startsWith('akkoord.role.draft.' + (slug ? slug + '.' : ''))) removeStored(key);
    }
  } catch { /* unavailable */ }
  clearTimeout(liveT);
  if (!slug && !keepBandChoice) removeStored('akkoord.band');
  navigator.serviceWorker?.controller?.postMessage(slug ? { clear: slug } : keepBandChoice ? 'clear-reader' : 'clear');
  reset();
}

let lastOwner = '';
export function initOffline() {
  const schedule = (ms = 3000) => {
    clearTimeout(liveT);
    if (app.me && autoOn()) liveT = window.setTimeout(() => void refreshNext(), ms);
  };
  addEventListener('online', () => void refreshNext());
  addEventListener('storage', e => {
    if (e.key !== AUTO_KEY) return;
    generation++;
    reset(); schedule();
  });
  addEventListener('offline', () => noteNet(false));
  if (!navigator.onLine) noteNet(false);
  on('me', () => {
    if (!app.me) { clearOffline(); lastOwner = ''; return }
    if(Array.isArray(app.me.bands)) {
      prunePractice(workOwners(app.me.bands,full()?band()+'.'+owner():undefined));
    }
    if (owner() !== lastOwner) { reset(); lastOwner = owner() }
    schedule();
  });
  addEventListener('akkoord-library-changed', () => schedule(4000));
  onLive(e => {
    if (e.type === 'changed' && ['songs','songroles','setlists','sheets','planner','ink','agenda','members','talk'].includes(e.topic ?? '')) schedule(4000);
  });
  if (!canKeep()) return;
  navigator.serviceWorker.register('/sw.js', { scope: '/' }).then(() => navigator.serviceWorker.ready).then(() => schedule()).catch(() => { /* unsupported */ });
}
