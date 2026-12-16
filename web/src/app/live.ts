// Live channel: one EventSource per page while it is visible. The server pings
// "changed" after every successful write by someone else in the band, so open
// pages refresh at once instead of on their next poll; it also carries presence
// and relayed ephemeral events (the ink pointer). Polling stays as the fallback.

import { $, app, esc, on, api, clientId, here as path, bp } from './core.ts';
import { avatar, rememberAvatars } from './avatar.ts';

export interface LiveEvent {
  type: 'changed' | 'presence' | 'relay' | 'job';
  topic?: string; path?: string; by?: string; member?: number; client?: string;
  data?: any; here?: { client: string; member: number; name: string; where?: string }[];
}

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
/** Who else has the app open, per page. */
export const presence = () => here;

// Presence knows ids and names; the band list adds the avatar versions.
async function loadMembers() {
  if (!app.me) return;
  const r = await api<{ id: number; avatar?: number }[]>('GET', '/api/members');
  if (r.ok) { rememberAvatars(r.j); drawPresence() }
}

function open() {
  close();
  if (!app.me || document.hidden || typeof EventSource === 'undefined') return;
  loadMembers();
  es = new EventSource(bp(`/api/live?client=${clientId}&where=${encodeURIComponent(path())}`));
  es.onopen = () => { for (const f of openSubs) f() };
  es.onmessage = m => {
    let e: LiveEvent; try { e = JSON.parse(m.data) } catch { return }
    if (e.type === 'presence') { here = e.here ?? []; drawPresence(); for (const f of presenceSubs) f() }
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

let whereT = 0;
function sendWhere() {
  clearTimeout(whereT);
  whereT = window.setTimeout(() => {
    if (!es || !app.me) return;
    fetch('/api/live', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json', 'X-Akkoord': '1', 'X-Akkoord-Client': clientId }, body: JSON.stringify({ where: path() }) }).catch(() => {});
  }, 400);
}

function drawPresence() {
  const el = document.getElementById('here');
  if (!el) return;
  // One dot per other member (several devices count once); never yourself.
  const others = new Map<number, { id: number; name: string; where: Set<string> }>();
  for (const h of here) {
    if (h.client === clientId || h.member === app.me?.id) continue; // yourself on another tab/device is not company
    const o = others.get(h.member) ?? { id: h.member, name: h.name, where: new Set() };
    if (h.where) o.where.add(h.where);
    others.set(h.member, o);
  }
  el.hidden = !others.size;
  el.innerHTML = [...others.values()].map(o => {
    const same = o.where.has(path());
    return `<span class="hdot${same ? ' same' : ''}" data-tip="${esc(o.name)}${same ? ' kijkt mee op deze pagina' : ' heeft Akkoord open'}">${avatar(o, 24)}</span>`;
  }).join('');
}

export function initLive() {
  on('me', open);
  on('profile', drawPresence);
  // The app changes pages with pushState; tell the band where this page is now.
  for (const k of ['pushState', 'replaceState'] as const) {
    const orig = history[k].bind(history);
    history[k] = (...a: Parameters<History['pushState']>) => { const p = path(); orig(...a); if (path() !== p) { sendWhere(); drawPresence() } };
  }
  addEventListener('popstate', () => { sendWhere(); drawPresence() });
  document.addEventListener('visibilitychange', () => { if (document.hidden) close(); else open() });
  addEventListener('online', open);
  $('here').hidden = true;
}
