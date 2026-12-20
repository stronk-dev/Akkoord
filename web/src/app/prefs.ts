// Settings sync: the account's settings document lives on the server
// (GET/PUT /api/me/settings with a rev) and is cached in localStorage, so it
// works offline and from the first paint. Changes are saved shortly after
// they are made; offline they wait (dirty) and go out when the connection is
// back, merged key by key with whatever another device saved meanwhile.

import { api, app, on, load, store, account, adoptAccount, setPushHook, setBandInstHook, setBandInstrument } from './core.ts';
import { onLive } from './live.ts';
import { receive, saved, fresh, type Doc, type Remote, type SyncState } from './prefsync.ts';

const LS_SYNC = 'akkoord.settings.sync';
let state: SyncState = load<SyncState>(LS_SYNC, fresh());
let busy = false, again = false, timer = 0;
const listeners: Array<() => void> = [];

let pulled: () => void = () => {};
const firstPull = new Promise<void>(r => { pulled = r });
/** Resolves once this login's settings came from the server at least once (at
 *  once when this device synced before or nobody is signed in; at most ms):
 *  a page that opens from a remembered choice (Scene, J42) waits for it on a new device. */
export function settingsReady(ms = 1500): Promise<void> {
  if (!app.me || (state.base !== null && state.member === (app.me.account ?? app.me.id))) return Promise.resolve();
  return Promise.race([firstPull, new Promise<void>(r => setTimeout(r, ms))]);
}
const keep = (s: SyncState) => { state = s; store(LS_SYNC, s); for (const f of listeners) f() };
const snapshot = (): Doc => JSON.parse(JSON.stringify(account));

/** 'synced', 'pending' (waiting for a connection) or 'local' (not signed in). */
export function syncStatus(): 'synced' | 'pending' | 'local' {
  if (!app.me) return 'local';
  return state.dirty || state.base === null && Object.keys(account).length > 0 ? 'pending' : 'synced';
}
export const onSync = (f: () => void) => { listeners.push(f) };

function mine(): boolean {
  if (!app.me) return false;
  const who = app.me.account ?? app.me.id; // settings follow the account (same id as the member before bands)
  if (state.member !== who) keep(fresh(who)); // another login: start over
  return true;
}

/** Fetch the account's document and reconcile; saves when this device has something to add. */
export async function pull() {
  if (!mine()) return;
  if (busy) { again = true; return }
  busy = true;
  try {
    const r = await api<Remote>('GET', '/api/me/settings', undefined, true);
    if (!r.ok || !mine()) return;
    await apply(r.j);
  } finally { busy = false; pulled(); if (again) { again = false; pull() } }
}

async function apply(theirs: Remote, tries = 3) {
  const step = receive(state, snapshot(), theirs);
  keep(step.state);
  adoptAccount(step.account);
  if (!step.push) return;
  const sent = snapshot();
  const r = await api<Remote>('PUT', '/api/me/settings', { rev: state.rev, settings: sent }, true);
  if (!mine()) return;
  if (r.ok) keep(saved(state, snapshot(), sent, r.j.rev));
  else if (r.status === 409 && tries > 0) await apply(r.j, tries - 1);
  // Offline or failing: stays dirty, tried again on the next change, 'online', focus or load.
}

function changed() {
  keep({ ...state, dirty: true }); // also signed out: merged in when this member signs in again
  if (!mine()) return;
  clearTimeout(timer);
  timer = window.setTimeout(pull, 700);
}

export function initPrefs() {
  setPushHook(changed);
  // The instrument is per band (docs/BANDS.md Q4): this band's, else the account's.
  setBandInstHook(v => { if (app.me) { app.me.instrument = v; api('PATCH', '/api/me', { instrument: v }, true) } });
  on('me', () => setBandInstrument(app.me?.instrument ?? ''));
  on('me', () => { if (app.me) pull(); else for (const f of listeners) f() });
  onLive(e => { if (e.type === 'changed' && e.topic === 'settings') pull() }); // only ever sent to the person's own pages
  addEventListener('online', () => pull());
  document.addEventListener('visibilitychange', () => { if (!document.hidden) pull() });
}
