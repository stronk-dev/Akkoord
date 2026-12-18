// Live channel: one EventSource per page. A hidden page stays connected for
// presence ("away": the band sees a dimmed avatar, never where or doing) until
// the server says its time as "here" is up (an hour after it was last
// visible); then it stays connected only for this device's notifications
// (notify.ts, bg=1) or closes. The server pings
// "changed" after every successful write by someone else in the band, so open
// pages refresh at once instead of on their next poll; it also carries presence
// and relayed ephemeral events (the ink pointer). Polling stays as the fallback.
//
// Presence detail: each page tells the band its path and what it is doing
// (setDoing: editing, playing along, recording, listening), unless the person
// switched that off under Ik → Privacy. The server relays only the path; this
// side names it from what the viewer may open (titleFor), so a private
// recording shows as "Opnames" and nothing else.

import { $, app, esc, on, api, clientId, here as path, bp, menu, nav, type CtxItem } from './core.ts';
import { avatar, rememberAvatars } from './avatar.ts';
import { spotOf, presenceLine, stateLine, goTarget, DOING_ORDER, type Spot } from './presencepure.ts';

export interface LiveEvent {
  type: 'changed' | 'presence' | 'relay' | 'job' | 'stage' | 'session' | 'away';
  topic?: string; path?: string; by?: string; member?: number; client?: string;
  /** state: '' a visible page, 'away' a hidden one, 'left' net nog hier (no client). */
  data?: any; here?: { client: string; member: number; name: string; where?: string; doing?: string; state?: 'away' | 'left' }[];
}

let roster=new Map<number,string>();
export const memberName=(id:number)=>roster.get(id);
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
export const liveConnected = () => es?.readyState === 1;

// Presence knows ids and names; the band list adds the avatar versions.
async function loadMembers() {
  if (!app.me) return;
  const r = await api<{ id: number; name:string; avatar?: number }[]>('GET', '/api/members');
  if (r.ok) { rememberAvatars(r.j); roster=new Map(r.j.map(m=>[m.id,m.name])); drawPresence(); for(const f of presenceSubs)f() }
}

// A hidden page stays connected as "away" (hiddenSince: when it was last
// visible) until the server sends "away" (awayDone); after that it closes,
// unless this device wants notifications (notify.ts): then it stays
// connected as "bg", which the band does not see.
let wantBackground: () => boolean = () => false;
let hiddenSince = 0, awayDone = false;
export const keepInBackground = (f: () => boolean) => { wantBackground = f };
const stayClosed = () => document.hidden && awayDone && !wantBackground();
/** Reconnect now (notifications switched on or off while hidden). */
export const reopenLive = () => { if (document.hidden && awayDone) { if (wantBackground()) open(); else close() } };
// A page being left (or put in the back/forward cache) opens nothing more:
// the hidden-for-notifications rule must not start a stream while unloading.
let leaving = false;
function open() {
  close();
  if (leaving || !app.me || app.me.tier === 'geen' || typeof EventSource === 'undefined' || stayClosed()) return; // geen: no band to follow
  loadMembers();
  if (document.hidden && !hiddenSince) hiddenSince = Date.now(); // opened in a background tab
  const q = !document.hidden ? (app.me.hide_where || withheld ? '' : `&where=${encodeURIComponent(path())}`) : awayDone ? '&bg=1' : `&away=${hiddenSince}`;
  es = new EventSource(bp(`/api/live?client=${clientId}${q}`));
  sentKey = ''; if (doingNow()) sendWhere(); // a reconnect while recording or editing
  es.onopen = () => { for (const f of openSubs) f() };
  es.onmessage = m => {
    let e: LiveEvent; try { e = JSON.parse(m.data) } catch { return }
    if (e.type === 'away') { awayDone = true; if (document.hidden) { if (wantBackground()) open(); else close() } return }
    if (e.type === 'presence') { here = e.here ?? []; drawPresence(); for (const f of presenceSubs) f() }
    if (e.type === 'changed' && e.topic && TOPIC_KIND[e.topic]) forget(TOPIC_KIND[e.topic]);
    if (e.client === clientId) return;
    if (e.type === 'changed' && e.topic === 'members') loadMembers();
    for (const f of subs) f(e);
  };
}
function close() { es?.close(); es = null; here = []; drawPresence() }

/** Send an ephemeral event to the rest of the band (not stored). */
export function relay(data: unknown) {
  if (!app.me) return;
  fetch('/api/live', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json', 'X-Akkoord': '1', 'X-Akkoord-Client': clientId }, body: JSON.stringify({ data }) }).catch(() => { /* offline */ });
}

// ---------- what this page is doing ----------
const doing = new Set<string>();
const doingNow = () => DOING_ORDER.find(k => doing.has(k)) ?? '';
/** This page starts or stops an activity the band may see (edit, play, record, listen). */
export function setDoing(kind: 'edit' | 'play' | 'record' | 'listen', on: boolean) {
  if (doing.has(kind) === on) return;
  const before = doingNow();
  if (on) doing.add(kind); else doing.delete(kind);
  if (doingNow() !== before) sendWhere();
}

let whereT = 0, sentKey = '', withheld=false;
// Privé kijken must also withhold the passive one-time visit shortcut.
export function withholdPresence(hide:boolean){
  if(hide===withheld)return;
  withheld=hide;sendWhere();
}
function sendWhere() {
  clearTimeout(whereT);
  whereT = window.setTimeout(() => {
    if (!es || !app.me || app.me.hide_where) return; // switched off: the page says nothing
    const body = withheld ? {where:'',doing:''} : { where: path(), doing: doingNow() }, key = JSON.stringify(body);
    if (key === sentKey) return;
    sentKey = key;
    fetch('/api/live', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json', 'X-Akkoord': '1', 'X-Akkoord-Client': clientId }, body: key }).catch(() => { sentKey = '' });
  }, 400);
}

/** Ik → Privacy changed: send where this page is again (or stop sending). */
export function whereChanged() { open() } // reconnects with or without ?where=

// ---------- naming a bandmate's page, from what this viewer may open ----------
// Per item: the title, null when the viewer can't open it (or it's gone), or
// missing while the lookup runs. Only GETs the viewer could make themselves.
const TOPIC_KIND: Record<string, Spot['kind']> = { songs: 'song', setlists: 'set', recordings: 'rec' };
const titles = new Map<string, { t: string | null; at: number }>();
const looking = new Set<string>();
const TTL = 5 * 60_000;
function forget(kind: Spot['kind']) { for (const k of [...titles.keys()]) if (k.startsWith(kind + ':')) titles.delete(k) }
async function lookup(kind: NonNullable<Spot['kind']>, id: number): Promise<string | null | undefined> {
  const one = async <T,>(url: string, f: (j: T) => string | undefined) => { const r = await api<T>('GET', url, undefined, true); return r.ok ? f(r.j) || null : r.status === 403 || r.status === 404 ? null : undefined };
  const list = async <T extends { id: number },>(url: string, f: (x: T) => string, pick: (j: any) => T[] = j => j) => one<any>(url, j => { const x = (pick(j) ?? []).find((x: T) => x.id === id); return x ? f(x) : '' });
  switch (kind) {
    case 'song': return one<{ title?: string }>(`/api/songs/${id}`, j => j.title || 'Naamloos');
    case 'set': return one<{ name?: string }>(`/api/setlists/${id}`, j => j.name || 'Naamloos');
    case 'rec': return one<{ name?: string }>(`/api/recordings/${id}`, j => j.name || 'Naamloos');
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
  if (!looking.has(k)) {
    looking.add(k);
    lookup(s.kind, s.id).then(t => { if (t !== undefined) titles.set(k, { t, at: Date.now() }) }).catch(() => {}).finally(() => { looking.delete(k); drawPresence() });
  }
  return c?.t;
}

interface Other { id: number; name: string; where?: string; doing?: string; state?: 'away' | 'left'; same: boolean }
/** One line per other member (several pages count once: a visible one before a
 *  hidden one, the busiest, else the one on this page), the visible ones first. */
export function others(): Other[] {
  const out = new Map<number, Other>();
  const rank = (o: Other) => (o.state ? 0 : 100) + (o.state === 'left' ? 0 : 50) + (o.doing ? 4 - DOING_ORDER.indexOf(o.doing) + 10 : 0) + (o.same ? 2 : 0) + (o.where ? 1 : 0);
  for (const h of here) {
    if (h.client === clientId || h.member === app.me?.id) continue; // yourself on another tab/device is not company
    const o: Other = { id: h.member, name: h.name, where: h.where, doing: h.doing, state: h.state, same: !h.state && !!h.where && h.where === path() };
    const had = out.get(h.member);
    if (!had || rank(o) > rank(had)) out.set(h.member, o);
  }
  return [...out.values()].sort((a, b) => +!!a.state - +!!b.state || +(a.state === 'left') - +(b.state === 'left'));
}
/** Who of the band edits the song at path p right now (the editor's "Anna bewerkt dit liedje ook"). */
export const editingHere = (p: string) => others().filter(o => o.doing === 'edit' && o.where === p).map(o => o.name);

const lineOf = (o: Other) => o.state ? stateLine(o.name, o.state) : presenceLine(o.name, o.where, o.doing, titleFor(o.where));

function drawPresence() {
  const el = document.getElementById('here');
  if (!el) return;
  const list = others();
  el.hidden = !list.length;
  el.innerHTML = list.map(o => {
    const tip = lineOf(o) + (o.same ? ' (op deze pagina)' : '');
    return `<button type="button" class="hdot${o.same ? ' same' : ''}${o.state ? ' pr-' + o.state : ''}" data-member="${o.id}" data-tip="${esc(tip)}" aria-label="${esc(tip)}" aria-haspopup="menu">${avatar(o, 24)}</button>`;
  }).join('');
}

/** The dots' popover: everyone with their line, and Ga erheen where this viewer may go. */
export function presenceItems(): CtxItem[] {
  const list = others();
  if (!list.length) return [];
  const items: CtxItem[] = [{ label: 'Nu in Akkoord' }, ...list.map(o => {
    const t = o.state ? null : titleFor(o.where), to = o.state ? '' : goTarget(o.where, t);
    const it: CtxItem = { label: lineOf(o), lead: o.state ? `<span class="hstate pr-${o.state}">${avatar(o, 20)}</span>` : avatar(o, 20) };
    if (to && to !== path()) Object.assign(it, { hint: 'Ga erheen', run: () => nav(to) });
    else if (o.same) it.hint = 'Op deze pagina';
    return it;
  })];
  return items;
}
function openHere(anchor: HTMLElement) {
  menu(anchor, presenceItems(), 'Wie er nu in Akkoord is', 'end');
}

// Another page: editing was about the last one (audio keeps playing across pages).
let locationChanged=(push:boolean)=>{};
export const watchLocation=(f:(push:boolean)=>void)=>{locationChanged=f};
function moved() { doing.delete('edit'); sendWhere(); drawPresence() }

export function initLive() {
  on('me', ()=>{roster.clear();open()});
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
    if (document.hidden) hiddenSince ||= Date.now(); else { hiddenSince = 0; awayDone = false }
    if (stayClosed()) close(); else open();
  });
  addEventListener('pagehide', () => { leaving = true; close() });
  addEventListener('pageshow', e => { if (leaving || e.persisted) { leaving = false; open() } });
  addEventListener('online', open);
  $('here').hidden = true;
  $('here').addEventListener('click', e => { const b = (e.target as HTMLElement).closest<HTMLElement>('.hdot'); if (b) openHere(b) });
}
