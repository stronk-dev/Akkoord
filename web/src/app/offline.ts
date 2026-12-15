// Offline: the service worker (/sw.js) serves the app and the last known band
// data when the network is gone; this module registers it, shows when you are
// looking at an offline copy, and keeps the cache warm while online.

import { $, app, on, owner, removeStored } from './core.ts';

let offline = false;
/** Called by api(): did this response come from the network? */
export function noteNet(fromNetwork: boolean) {
  if (offline === !fromNetwork) return;
  offline = !fromNetwork;
  document.body.classList.toggle('offline', offline);
  const el = $('net');
  el.hidden = !offline;
}

const WARM_KEY = 'akkoord.offline.warm', WARM_EVERY = 6 * 3600 * 1000;
/** Fetch everything the band has, so the service worker has a copy for the studio. */
let generation = 0;
export async function warm(force = false): Promise<number> {
  if (!app.me || !navigator.serviceWorker?.controller) return 0;
  const ticket = generation, who = owner(), key = WARM_KEY + '.' + who;
  const last = +(localStorage.getItem(key) ?? 0);
  if (!force && !last) return 0;
  if (!force && Date.now() - last < WARM_EVERY) return 0;
  const get = async (p: string) => { try { const r = await fetch(p, { headers: { 'X-Akkoord': '1', 'X-Akkoord-Owner': who, ...(p === '/api/me' && force ? { 'X-Akkoord-Download': '1' } : {}) }, credentials: 'same-origin' }); return r.ok && !r.headers.get('X-Akkoord-Cache-Failed') && !r.headers.get('X-Akkoord-Offline') ? r.json() : null } catch { return null } };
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

/** Logout: drop the band's cached data from this device. */
export function clearOffline() {
  ++generation;
  removeStored(WARM_KEY);
  try {
    for (const key of Object.keys(localStorage)) if (key.startsWith(WARM_KEY + '.')) removeStored(key);
  } catch { /* unavailable */ }
  navigator.serviceWorker?.controller?.postMessage('clear');
}

export function initOffline() {
  addEventListener('online', () => { warm().catch(() => -1) });
  addEventListener('offline', () => noteNet(false));
  if (!navigator.onLine) noteNet(false);
  on('me', () => { if (app.me) setTimeout(() => warm().catch(() => -1), 3000); else clearOffline() });
  if (!('serviceWorker' in navigator) || !/^https:|^http:\/\/(localhost|127\.0\.0\.1)/.test(location.href)) return;
  navigator.serviceWorker.register('/sw.js', { scope: '/' }).then(() => navigator.serviceWorker.ready).then(() => setTimeout(() => warm().catch(() => -1), 3000)).catch(() => { /* unsupported */ });
}
