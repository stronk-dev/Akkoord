// Offline: the service worker (/sw.js) serves the app and the last known band
// data when the network is gone; this module registers it, shows when you are
// looking at an offline copy, and keeps the cache warm while online.

import { $, app, on } from './core.ts';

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
export async function warm(force = false): Promise<number> {
  if (!app.me || !navigator.serviceWorker?.controller) return 0;
  const last = +(localStorage.getItem(WARM_KEY) ?? 0);
  if (!force && Date.now() - last < WARM_EVERY) return 0;
  const get = async (p: string) => { try { const r = await fetch(p, { headers: { 'X-Akkoord': '1' }, credentials: 'same-origin' }); return r.ok && !r.headers.get('X-Akkoord-Offline') ? r.json() : null } catch { return null } };
  const songs: { id: number }[] = (await get('/api/songs')) ?? [];
  await Promise.all([get('/api/setlists'), get('/api/sheets'), get('/api/members'), get('/api/me')]);
  let n = 0;
  for (let i = 0; i < songs.length; i += 4) { // a few at a time; this is background work
    const got = await Promise.all(songs.slice(i, i + 4).map(s => get(`/api/songs/${s.id}`)));
    n += got.filter(Boolean).length;
  }
  if (n === songs.length) localStorage.setItem(WARM_KEY, String(Date.now()));
  return n;
}

/** Logout: drop the band's cached data from this device. */
export function clearOffline() {
  localStorage.removeItem(WARM_KEY);
  navigator.serviceWorker?.controller?.postMessage('clear');
}

export function initOffline() {
  addEventListener('online', () => { warm() });
  addEventListener('offline', () => noteNet(false));
  if (!navigator.onLine) noteNet(false);
  on('me', () => { if (app.me) setTimeout(() => warm(), 3000); else clearOffline() });
  if (!('serviceWorker' in navigator) || !/^https:|^http:\/\/(localhost|127\.0\.0\.1)/.test(location.href)) return;
  navigator.serviceWorker.register('/sw.js', { scope: '/' }).then(() => navigator.serviceWorker.ready).then(() => setTimeout(() => warm(), 3000)).catch(() => { /* unsupported */ });
}
