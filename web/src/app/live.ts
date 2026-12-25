import { t as uiText } from './i18n.ts';
import { keepThroughLive } from './keepview.ts';
// Live channel: one EventSource per device and band, shared by its tabs
// (below: the leader tab holds it). A hidden device stays connected for
// presence ("away": the band sees a dimmed avatar, never where or doing) until
// the server says its time as "here" is up (an hour after it was last
// visible); then it stays connected only for this device's notifications
// (notify.ts, bg=1) or closes. The server pings
// "changed" after every successful write by someone else in the band, so open
// pages refresh at once instead of on their next poll; it also carries presence
// and relayed ephemeral events (the ink pointer). Polling stays as the fallback.
//
// Presence detail: each page tells the band its path and what it is doing
// (setDoing: editing, playing along, singing, practising, recording, listening), unless the person
// switched that off under Ik → Privacy. The server relays only the path; this
// side names it from what the viewer may open (titleFor), so a private
// recording shows as "Opnames" and nothing else.
//
// One stream per device: the tabs of one member on one device elect a leader
// with a Web Lock; only the leader opens the EventSource and passes every
// event on over a BroadcastChannel. The other tabs tell the leader whether
// they are visible, where they are and what they do; the leader announces
// the device as a whole (presencepure.ts, deviceView). When the leader tab
// closes, the next tab takes the lock and opens the stream. Without
// BroadcastChannel or Web Locks every tab has its own stream, as before.
// A failed stream (server restart behind a proxy, 503 when the server is
// full) is tried again after a growing, randomly spread delay.

import { $, app, esc, on, api, clientId, here as path, bp, menu, nav, type CtxItem } from './core.ts';
import { avatar, rememberAvatars } from './avatar.ts';
import { examplesOn } from './tourmock.ts';
import { t } from './i18n.ts';
import { spotOf, presenceLine, stateLine, goTarget, DOING_ORDER, deviceView, streamMode, retryDelay, type Activity, type Spot, type TabState } from './presencepure.ts';
import { failGate } from './failgate.ts';

export interface LiveEvent {
  type: 'changed' | 'presence' | 'relay' | 'job' | 'stage' | 'session' | 'away';
  topic?: string; path?: string; by?: string; member?: number; client?: string; deleted?: boolean;
  /** state: '' a visible page, 'away' a hidden one, 'left' net nog hier (no client). */
  data?: any; here?: { client: string; member: number; name: string; where?: string; doing?: string; state?: 'away' | 'left' }[];
}

let roster=new Map<number,string>();
export const memberName=(id:number)=>roster.get(id);
/** The band's members by name ([] until the band list arrived). */
export const memberNames=()=>[...roster.values()];
let es: EventSource | null = null;
let here: NonNullable<LiveEvent['here']> = [];
const subs: Array<(e: LiveEvent) => void> = [];
const presenceSubs: Array<() => void> = [];
/** Called when who is online changes. */
export const onPresence = (f: () => void) => { presenceSubs.push(f) };

/** Listen to events from others (own echoes are dropped). */
export const onLive = (f: (e: LiveEvent) => void) => { subs.push(f) };
const openSubs: Array<() => void> = [];
/** Called each time the stream (re)connects, e.g. after a server restart. */
export const onLiveOpen = (f: () => void) => { openSubs.push(f) };
/** Who else has the app open, per page ('left' entries: net nog hier, no page). */
export const presence = () => here;
export const liveConnected = () => role === 'follower' ? deviceUp : es?.readyState === 1;

// Presence knows ids and names; the band list adds the avatar versions.
async function loadMembers() {
  // The band list is for who is in the band (lid, invaller, aanhang): in no band,
  // not in yet or left, nobody's presence (tiers.go gates /api/members).
  if (!app.me || app.me.tier === 'geen' || app.me.tier === 'wacht' || app.me.tier === 'oud-lid') return;
  const r = await api<{ id: number; name:string; avatar?: number }[]>('GET', '/api/members');
  if (r.ok) { rememberAvatars(r.j); roster=new Map(r.j.map(m=>[m.id,m.name])); drawPresence(); for(const f of presenceSubs)f() }
}

// A hidden device stays connected as "away" (since: when its last tab was
// visible) until the server sends "away" (awayDone); after that it closes,
// unless this device wants notifications (notify.ts): then it stays
// connected as "bg", which the band does not see.
let wantBackground: () => boolean = () => false;
let hiddenSince = 0, seenAt = Date.now(), awayDone = false;
export const keepInBackground = (f: () => boolean) => { wantBackground = f };
/** Notifications switched on or off: the device may need a different stream. */
export const reopenLive = () => changed();
// A page being left (or put in the back/forward cache) opens nothing more:
// the hidden-for-notifications rule must not start a stream while unloading.
let leaving = false;

// ---------- the device's tabs ----------
type Role = 'solo' | 'leader' | 'follower';
let role: Role = 'solo', chan: BroadcastChannel | null = null, chanKey = '', deviceUp = false;
let release: (() => void) | null = null, abortLock: AbortController | null = null;
const tabs = new Map<string, TabState>(); // leader: the device's other tabs
const shareable = () => typeof BroadcastChannel === 'function' && !!(navigator as any).locks?.request;
const setRole = (r: Role) => { role = r; document.documentElement.dataset.live = r };

function myState(): TabState {
  if (document.hidden && !hiddenSince) hiddenSince = Date.now(); // opened in a background tab
  // In no band nobody sees this page; during a tour chapter presence says nothing about examples (I20 §6.4).
  const quiet = !app.me || app.me.hide_where || withheld || app.me.tier === 'geen' || examplesOn();
  return { id: clientId, vis: !document.hidden, since: document.hidden ? hiddenSince : 0, bg: wantBackground(), where: quiet ? '' : path(), doing: quiet ? '' : doingNow(), seen: seenAt, at: Date.now() };
}
const device = () => deviceView([myState(), ...tabs.values()], Date.now());
const post = (m: unknown) => { try { chan?.postMessage(m) } catch { /* closed */ } };
/** Something about this tab changed: the leader re-reads the device, a follower tells the leader. */
function changed() { if (role === 'follower') post({ t: 'state', s: myState() }); else sync() }

/** Join the stream of this member on this device (a new member: a new group). */
function join() {
  // geen: no band to follow, only what is sent to the account (its Gesprekken, notices, bands): one stream per account.
  const key = !app.me ? '' : app.me.tier === 'geen' ? `akkoord-live-a${app.me.account ?? 0}` : `akkoord-live-${app.me.id}`;
  if (key === chanKey && !leaving) { if (role === 'follower') post({ t: 'state', s: myState() }); else sync(true); return }
  part();
  chanKey = key;
  if (!key || leaving) return;
  loadMembers();
  if (!shareable()) { setRole('solo'); sync(true); return }
  chan = new BroadcastChannel(key);
  chan.onmessage = e => heard(e.data);
  setRole('follower');
  post({ t: 'hello', s: myState() });
  const ac = abortLock = new AbortController();
  (navigator as any).locks.request(key, { signal: ac.signal }, () => new Promise<void>(res => { release = res; lead() })).catch(() => { /* aborted */ });
}
/** Leave the group: the lock goes to the next tab, which opens the stream. */
function part() {
  if (role === 'follower') post({ t: 'bye', id: clientId });
  stop();
  abortLock?.abort(); release?.(); abortLock = release = null;
  chan?.close(); chan = null; chanKey = ''; tabs.clear(); deviceUp = false;
  setRole('solo');
}
function lead() {
  setRole('leader');
  tabs.clear();
  post({ t: 'who' }); // the other tabs answer with their state
  setTimeout(() => { if (role === 'leader') sync(true) }, document.hidden ? 200 : 0); // a hidden leader waits a moment to hear of visible tabs
}
function heard(m: any) {
  if (!m || typeof m !== 'object') return;
  if (role === 'leader') {
    if ((m.t === 'state' || m.t === 'hello') && m.s?.id) { tabs.set(m.s.id, m.s); sync() }
    if (m.t === 'hello') post({ t: 'snap', here, up: liveConnected() });
    if (m.t === 'bye') { tabs.delete(m.id); sync() }
    if (m.t === 'reopen') sync(true);
    return;
  }
  if (role !== 'follower') return;
  if (m.t === 'ev') handle(String(m.d));
  else if (m.t === 'open') { deviceUp = true; for (const f of openSubs) f() }
  else if (m.t === 'down') { deviceUp = false; here = []; drawPresence(); for (const f of presenceSubs) f() }
  else if (m.t === 'snap') {
    // A tab that joins a device whose stream is already open hears it here, not through 'open':
    // tell the open listeners too (Samen fetches the running sessions then).
    const was = deviceUp; deviceUp = !!m.up; here = m.here ?? []; drawPresence(); for (const f of presenceSubs) f();
    if (deviceUp && !was) for (const f of openSubs) f();
  }
  else if (m.t === 'who') post({ t: 'state', s: myState() });
}
// Followers say they are still there; the leader forgets tabs it no longer hears from.
setInterval(() => { if (role === 'follower') post({ t: 'state', s: myState() }); else if (role === 'leader' && tabs.size) sync() }, 20_000);

// ---------- the stream (leader or solo tab) ----------
let mode = '', fails = 0, retryT = 0;
/** Open, keep or close the stream as the device needs (force: reconnect anyway). */
function sync(force = false) {
  if (role === 'follower') return;
  const d = device();
  if (d.vis) awayDone = false;
  const want = leaving || !app.me || typeof EventSource === 'undefined' ? '' : streamMode(d, awayDone);
  if (want === mode && !force && (es || !want)) { if (es) sendWhere(); return }
  mode = want;
  if (want) connect(want, d.where); else stop();
}
function connect(m: string, where: string) {
  es?.close(); clearTimeout(retryT);
  const q = m === 'vis' ? (where ? `&where=${encodeURIComponent(where)}` : '') : m === 'bg' ? '&bg=1' : `&away=${m.slice(5)}`;
  const src = es = new EventSource(bp(`/api/live?client=${clientId}${q}`));
  sentKey = ''; if (device().doing) sendWhere(); // a reconnect while recording or editing
  src.onopen = () => { fails = 0; lookFailed.clear(); for (const f of openSubs) f(); post({ t: 'open' }) };
  src.onmessage = e => { handle(e.data); post({ t: 'ev', d: e.data }) };
  src.onerror = () => {
    if (src !== es || src.readyState !== 2) return; // the browser retries by itself (after the server's spread retry delay)
    // Closed for good (a 503 when the server is full, a proxy error during a
    // restart): try again later, spread so a whole band does not come back at once.
    es = null; mode = ''; post({ t: 'down' });
    retryT = window.setTimeout(() => sync(), retryDelay(fails++, Math.random()));
  };
}
function stop() {
  clearTimeout(retryT);
  if (es) { es.close(); es = null; post({ t: 'down' }) }
  mode = ''; here = []; drawPresence();
}
function handle(raw: string) {
  let e: LiveEvent; try { e = JSON.parse(raw) } catch { return }
  if (e.type === 'away') { if (role !== 'follower') { awayDone = true; sync() } return }
  if (e.type === 'presence') { here = e.here ?? []; drawPresence(); for (const f of presenceSubs) f() }
  if (e.type === 'changed' && e.topic && TOPIC_KIND[e.topic]) forget(TOPIC_KIND[e.topic]);
  if (e.client === clientId) return;
  if (e.type === 'changed' && e.topic === 'members') loadMembers();
  if (e.type === 'changed') keepThroughLive(); // what the person opened, focused and scrolled to survives the redraw (keepview.ts)
  for (const f of subs) f(e);
}

/** Send an ephemeral event to the rest of the band (not stored). */
export function relay(data: unknown) {
  if (!app.me) return;
  fetch('/api/live', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json', 'X-Akkoord': '1', 'X-Akkoord-Client': clientId }, body: JSON.stringify({ data }) }).catch(() => { /* offline */ });
}

// ---------- what this page is doing ----------
const doing = new Set<string>();
const doingNow = () => DOING_ORDER.find(k => doing.has(k)) ?? '';
/** This page starts or stops an activity the band may see. */
export function setDoing(kind: Activity, on: boolean) {
  if (doing.has(kind) === on) return;
  const before = doingNow();
  if (on) doing.add(kind); else doing.delete(kind);
  if (doingNow() !== before) changed();
}

let whereT = 0, sentKey = '', withheld=false;
// Privé kijken must also withhold the passive one-time visit shortcut.
export function withholdPresence(hide:boolean){
  if(hide===withheld)return;
  withheld=hide;changed();
}
/** Tell the band where the device is now (the leader's stream; withheld places are already empty). */
function sendWhere() {
  clearTimeout(whereT);
  whereT = window.setTimeout(() => {
    if (!es || !app.me || app.me.hide_where || app.me.tier === 'geen') return; // switched off, or in no band (no presence): the page says nothing
    if (document.getElementById('appTour')) return; // a tour chapter moves the page, not the person: the band hears nothing of it
    const d = device(), body = { where: d.where, doing: d.doing }, key = JSON.stringify(body);
    if (key === sentKey) return;
    sentKey = key;
    fetch('/api/live', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json', 'X-Akkoord': '1', 'X-Akkoord-Client': clientId }, body: key }).catch(() => { sentKey = '' });
  }, 400);
}

/** Ik → Privacy changed: send where this page is again (or stop sending). */
export function whereChanged() { if (role === 'follower') post({ t: 'reopen' }); else sync(true) } // reconnects with or without ?where=

// ---------- naming a bandmate's page, from what this viewer may open ----------
// Per item: the title, null when the viewer can't open it (or it's gone), or
// missing while the lookup runs. Only GETs the viewer could make themselves.
const TOPIC_KIND: Record<string, Spot['kind']> = { songs: 'song', setlists: 'set', recordings: 'rec' };
const titles = new Map<string, { t: string | null; at: number }>();
const looking = new Set<string>();
const lookFailed = failGate();
const TTL = 5 * 60_000;
function forget(kind: Spot['kind']) { for (const k of [...titles.keys()]) if (k.startsWith(kind + ':')) titles.delete(k) }
async function lookup(kind: NonNullable<Spot['kind']>, id: number): Promise<string | null | undefined> {
  const one = async <T,>(url: string, f: (j: T) => string | undefined) => { const r = await api<T>('GET', url, undefined, true); return r.ok ? f(r.j) || null : r.status === 403 || r.status === 404 ? null : undefined };
  const list = async <T extends { id: number },>(url: string, f: (x: T) => string, pick: (j: any) => T[] = j => j) => one<any>(url, j => { const x = (pick(j) ?? []).find((x: T) => x.id === id); return x ? f(x) : '' });
  switch (kind) {
    case 'song': return one<{ title?: string }>(`/api/songs/${id}`, j => j.title || uiText('firstday.untitled'));
    case 'set': return one<{ name?: string }>(`/api/setlists/${id}`, j => j.name || uiText('firstday.untitled'));
    case 'rec': return one<{ name?: string }>(`/api/recordings/${id}`, j => j.name || uiText('firstday.untitled'));
    case 'conv': return list<{ id: number; title: string }>('/api/convs?kind=channel', x => x.title); // the band's channels this viewer is in
    case 'plein': return list<{ id: number; title: string }>('/api/pleinen', x => x.title, j => j.pleinen);
    case 'space': return list<{ id: number; name: string }>('/api/spaces', x => x.name);
  }
}
/** The title of what where points at for this viewer: string, null (not theirs to see), undefined (still looking). */
function titleFor(where?: string): string | null | undefined {
  const s = spotOf(where);
  if (!s?.kind || !s.id || !app.me || app.me.tier === 'aanhang' || app.me.tier === 'wacht') return null;
  const k = `${s.kind}:${s.id}`, c = titles.get(k);
  if (c && Date.now() - c.at < TTL) return c.t;
  if (!looking.has(k) && lookFailed.mayTry(k)) {
    looking.add(k);
    // ROB-0: redraw only when a title arrived. Offline, a 5xx or a throw is remembered for a
    // while (lookFailed), so drawPresence → titleFor → lookup → drawPresence cannot loop.
    lookup(s.kind, s.id).then(t => {
      looking.delete(k);
      if (t === undefined) { lookFailed.fail(k); return }
      lookFailed.ok(k); titles.set(k, { t, at: Date.now() }); drawPresence();
    }, () => { looking.delete(k); lookFailed.fail(k) });
  }
  return c?.t;
}

interface Other { id: number; name: string; where?: string; doing?: string; state?: 'away' | 'left'; same: boolean }
/** One line per other member (several pages count once: a visible one before a
 *  hidden one, the busiest, else the one on this page), the visible ones first. */
export function others(): Other[] {
  const out = new Map<number, Other>();
  const rank = (o: Other) => (o.state ? 0 : 100) + (o.state === 'left' ? 0 : 50) + (o.doing ? DOING_ORDER.length - DOING_ORDER.indexOf(o.doing) + 10 : 0) + (o.same ? 2 : 0) + (o.where ? 1 : 0);
  for (const h of here) {
    if (h.client === clientId || h.member === app.me?.id) continue; // yourself on another tab/device is not company
    const o: Other = { id: h.member, name: h.name, where: h.where, doing: h.doing, state: h.state, same: !h.state && !!h.where && h.where === path() };
    const had = out.get(h.member);
    if (!had || rank(o) > rank(had)) out.set(h.member, o);
  }
  // The server sends them in no fixed order: sort by name too, so the dots stay put.
  return [...out.values()].sort((a, b) => +!!a.state - +!!b.state || +(a.state === 'left') - +(b.state === 'left') ||
    (a.name ?? '').localeCompare(b.name ?? '', 'nl') || a.id - b.id);
}
/** Who of the band edits the song at path p right now (the editor's "Anna bewerkt dit liedje ook"). */
export const editingHere = (p: string) => others().filter(o => o.doing === 'edit' && o.where === p).map(o => o.name);

const lineOf = (o: Other) => o.state ? stateLine(o.name, o.state) : presenceLine(o.name, o.where, o.doing, titleFor(o.where));

function drawPresence() {
  const el = document.getElementById('here');
  if (!el) return;
  const list = others();
  el.hidden = !list.length;
  // One button for the whole row (SC16): a 44 px target on a phone, the faces as they were; each face keeps its own tip.
  const tips = list.map(o => lineOf(o) + (o.same ? ` ${uiText('uiScene.opDezePagina')}` : ''));
  el.setAttribute('aria-label', t('shell.hereLabel', { names: tips.join(', ') }));
  el.innerHTML = list.map((o, i) =>
    `<span class="hdot${o.same ? ' same' : ''}${o.state ? ' pr-' + o.state : ''}" data-member="${o.id}" data-tip="${esc(tips[i])}">${avatar(o, 24)}</span>`).join('');
}

/** The dots' popover: everyone with their line, and Ga erheen where this viewer may go. */
export function presenceItems(): CtxItem[] {
  const list = others();
  if (!list.length) return [];
  const items: CtxItem[] = [{ label: uiText('uiScene.nuInAkkoord') }, ...list.map(o => {
    const t = o.state ? null : titleFor(o.where), to = o.state ? '' : goTarget(o.where, t);
    const it: CtxItem = { label: lineOf(o), lead: o.state ? `<span class="hstate pr-${o.state}">${avatar(o, 20)}</span>` : avatar(o, 20) };
    if (to && to !== path()) Object.assign(it, { hint: uiText('copy.go'), run: () => nav(to) });
    else if (o.same) it.hint = uiText('landing.navLabel');
    return it;
  })];
  return items;
}
function openHere(anchor: HTMLElement) {
  menu(anchor, presenceItems(), uiText('uiScene.wieErNuInAkkoord'), 'end');
}

// Another page: editing was about the last one (audio keeps playing across pages).
let locationChanged=(push:boolean)=>{};
export const watchLocation=(f:(push:boolean)=>void)=>{locationChanged=f};
function moved() { doing.delete('edit'); seenAt = Date.now(); changed(); drawPresence() }

export function initLive() {
  // Let in after waiting: the same member (same stream), now with a band list.
  let tier = app.me?.tier;
  on('me', ()=>{const was=tier;tier=app.me?.tier;roster.clear();join();if(was==='wacht'&&tier!=='wacht')loadMembers()});
  on('profile', drawPresence);
  // The app changes pages with pushState; tell the band where this page is now.
  for (const k of ['pushState', 'replaceState'] as const) {
    const orig = history[k].bind(history);
    history[k] = (...a: Parameters<History['pushState']>) => { const p = path(), before=location.href; orig(...a); if (path() !== p) moved(); if(before!==location.href) locationChanged(k==='pushState') };
  }
  addEventListener('popstate', ()=>{moved();locationChanged(true)});
  // Every switch reconnects, so the stream's address says what the band may see.
  document.addEventListener('visibilitychange', () => {
    if (leaving) return;
    if (document.hidden) hiddenSince ||= Date.now(); else { hiddenSince = 0; seenAt = Date.now() }
    changed();
  });
  // Leaving, or frozen in the background: hand the stream to another tab.
  const away = () => { leaving = true; part() }, back = () => { if (leaving) { leaving = false; join() } };
  addEventListener('pagehide', away);
  addEventListener('pageshow', e => { if (leaving || e.persisted) back() });
  document.addEventListener('freeze', away);
  document.addEventListener('resume', back);
  addEventListener('online', () => { fails = 0; if (role !== 'follower') sync(true) });
  $('here').hidden = true;
  $('here').addEventListener('click', () => openHere($('here')));
}
