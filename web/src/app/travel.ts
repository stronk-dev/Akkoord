// Separate from the band reader: account-scoped, explicitly saved audio
// only. Cache keys are synthetic and are never served by a fetch handler.
// Blob URLs keep native range/seek behaviour and the first tap synchronous.
import { api, app, band, bp, on, owner, settings } from './core.ts';
import { onLive } from './live.ts';
import { preferLowVideo, type VideoConnection } from './mediapure.ts';
import { saveOrder, travelLifetime, usable, type TravelCopy, type TravelStamp } from './travelpure.ts';
import type { Release } from './releases.ts';

const prefix = 'akkoord-listen-';
const marker = 'akkoord.travel.owner';
let offlineOwner = 0;
const account = () => app.me?.account || offlineOwner;
const scope = (id: number) => JSON.stringify([band(),id]);
function markedAccount() {
  try { return JSON.parse(localStorage.getItem(marker) || '[]')[1] } catch { return 0 }
}
function clearMarker() {
  try { localStorage.removeItem(marker) } catch { /* unavailable */ }
}
const key = (id: number) => '/_listening/' + id;
const stamp = 'X-Akkoord-Copy';
type Copy = TravelCopy & { track: Release };
const copies = new Map<number, { meta: Copy; url: string }>();
let timer = 0, generation = 0;
let ready: Promise<void> = Promise.resolve();
const changed = () => dispatchEvent(new Event('akkoord-travel'));
const supported = () => 'caches' in window && 'serviceWorker' in navigator;
export const lowAudio = () => preferLowVideo(settings.lowVideo, (navigator as Navigator & {connection?:VideoConnection}).connection);
export const releaseURL = (path: string) => bp(path) + (lowAudio() ? '?v=rlow' : '');
export function travelSource(id: number) {
  const x = copies.get(id);
  return x && usable(x.meta,account(),Date.now()) ? x.url : '';
}
export const travelList = () => [...copies.values()].map(x=>x.meta).filter(x=>usable(x,account(),Date.now())).sort(saveOrder).map(x=>x.track);
// Opening an unrelated page checks the manifest but never reads hundreds
// of audio bodies into memory. Prepare playback only in the listening view.
let playingView = false;
export async function travelReady() {
  await ready;
  if (!playingView) {
    playingView = true;
    if (copies.size) { sync(false); await ready }
  }
}

function revoke(id: number) {
  const x = copies.get(id);
  if (!x) return;
  copies.delete(id);
  if (!x.url) return;
  dispatchEvent(new CustomEvent('akkoord-travel-removed', {detail:x.url}));
  URL.revokeObjectURL(x.url);
}
function expiry() {
  clearTimeout(timer);
  if (!copies.size) return;
  let delay = 24 * 3600000;
  for (const {meta} of copies.values()) delay = Math.min(delay,meta.kept + travelLifetime - Date.now());
  timer = window.setTimeout(() => sync(false),Math.max(1, delay));
}

// Serialize reads and writes in this tab. Changing accounts immediately
// invalidates outstanding work, including a late body from the previous tab.
function serial(work: (acct: number, active: () => boolean) => Promise<void>) {
  const acct = account(), epoch = generation;
  const active = () => epoch === generation && account() === acct;
  const next = ready.then(async () => { if (active() && acct && supported()) await work(acct,active) });
  ready = next.catch(() => {});
  return next;
}

function sync(online = true) {
  void serial(async (acct, active) => {
    const name = prefix + acct;
    const keys = await caches.keys();
    for (const k of keys) if (!offlineOwner && active() && k.startsWith(prefix) && k !== name) await caches.delete(k);
    if (!active()) return;
    if (!keys.includes(name)) {
      if (copies.size) { for (const id of copies.keys()) revoke(id); changed() }
      return;
    }
    const cache = await caches.open(name);
    let valid: Map<number,string> | undefined;
    if (!offlineOwner && online && navigator.onLine) {
      const res = await api<{account:number;items:TravelStamp[]}>('GET','/api/scene/luisteren/offline',undefined,true);
      if (!active()) return;
      if (res.ok && res.j.account===acct) valid = new Map(res.j.items.map(x=>[x.id,x.version]));
      else if (res.ok || [401,403,404].includes(res.status)) valid = new Map();
      else if (res.status) return; // transient server error; no new authority
    }
    const seen = new Set<number>();
    for (const req of await cache.keys()) {
      if (!active()) return;
      const response = await cache.match(req);
      if (!response) continue;
      let meta: Copy | undefined;
      try { meta = JSON.parse(decodeURIComponent(response.headers.get(stamp) || '')) } catch { /* malformed entry */ }
      if (!meta || !usable(meta,acct,Date.now(),valid) || meta.track?.id !== meta.id || new URL(req.url).pathname !== key(meta.id)) {
        await cache.delete(req);
        continue;
      }
      seen.add(meta.id);
      const current = copies.get(meta.id);
      if (current?.meta.kept === meta.kept && (current.url || !playingView)) continue;
      const blob = playingView ? await response.blob() : undefined;
      if (!active()) return;
      revoke(meta.id);
      copies.set(meta.id, {meta, url:blob ? URL.createObjectURL(blob) : ''});
    }
    if (!active()) return;
    for (const id of copies.keys()) if (!seen.has(id)) revoke(id);
    if (copies.size && !offlineOwner) {
      try { localStorage.setItem(marker,scope(acct)) } catch { /* no offline restart */ }
    }
    expiry();
    changed();
  });
}

export async function forgetTravel(id:number) {
  revoke(id);
  await serial(async acct => { if (await caches.has(prefix+acct)) await (await caches.open(prefix+acct)).delete(key(id)) }).catch(()=>{});
  changed();
}

export async function keepTravel(x: Release, keep: boolean) {
  if (!supported() || !account()) return false;
  const path = `/api/releases/${x.id}/offline`;
  if (!keep) {
    await forgetTravel(x.id);
    if (!offlineOwner) await api('PUT',path,{on:false},true);
    return true;
  }
  if (offlineOwner) return false;
  let kept = false;
  await serial(async (acct,active) => {
    if (travelSource(x.id)) { kept=true; return }
    const cache = await caches.open(prefix+acct);
    if (!active()) return;
    const res = await api<TravelStamp>('PUT',path,{on:true},true);
    if (!active() || !res.ok) return;
    try {
      const response = await fetch(releaseURL(path),{headers:{'X-Akkoord-Owner':owner()},cache:'no-store'});
      const mime = response.headers.get('Content-Type') || '';
      if (response.status!==200 || !mime.startsWith('audio/') || response.headers.get('X-Akkoord-Account')!==String(acct)
          || response.headers.get('X-Akkoord-Version')!==res.j.version) return;
      const blob = await response.blob();
      if (!active() || !blob.size) return;
      // Do not retain the release page, lyrics, download links or any other
      // private fields. This is just enough to recognise and play the track.
      const {id,title,band,band_name,card,day,duration,kind,page,audio,audience} = x;
      const meta: Copy = {...res.j,account:acct,kept:Date.now(),track:{id,title,band,band_name,card,day,duration,kind,page,audio,audience,cover:'none',saved:true}};
      await cache.put(key(id),new Response(blob,{headers:{'Content-Type':mime,[stamp]:encodeURIComponent(JSON.stringify(meta))}}));
      if (!active()) { await cache.delete(key(id)); return }
      copies.set(id,{meta,url:URL.createObjectURL(blob)});
      try { localStorage.setItem(marker,scope(acct)) } catch { /* no offline restart */ }
      kept = true;
      expiry();
      changed();
    } finally {
      if (!kept && active()) await api('PUT',path,{on:false},true);
    }
  }).catch(()=>{});
  return kept;
}

// A fan without the offline band reader can reopen just the player when
// the identity request is unreachable. Never fabricate a signed-in session.
export async function resumeTravel() {
  if (!supported() || app.me) return false;
  try {
    const [slug,id] = JSON.parse(localStorage.getItem(marker) || '[]');
    if (slug !== band() || !Number.isSafeInteger(id) || id<=0 || !await caches.has(prefix+id)) return false;
    offlineOwner = id;
    playingView = true;
    sync(false);
    await ready;
    if (copies.size && localStorage.getItem(marker) === scope(id)) {
      addEventListener('online',()=>location.reload(),{once:true});
      return true;
    }
  } catch { /* blocked or evicted storage */ }
  offlineOwner = 0;
  return false;
}

export function initTravel() {
  let last = 0;
  on('me', () => {
    offlineOwner = 0;
    const acct = account();
    if (last !== acct) {
      generation++;
      for (const id of copies.keys()) revoke(id);
      clearTimeout(timer);
      last = acct;
      playingView = false;
    }
    if (!acct || acct !== markedAccount()) clearMarker();
    if (acct) sync();
    else if (supported()) void caches.keys().then(keys => { for (const k of keys) if (!account() && k.startsWith(prefix)) void caches.delete(k) }).catch(()=>{});
  });
  addEventListener('storage',e=>{
    if (e.key !== marker || !account()) return;
    if (markedAccount() !== account()) {
      generation++;
      for (const id of copies.keys()) revoke(id);
      changed();
      if (offlineOwner) location.reload();
    }
  });
  onLive(e=>{ if (e.type==='changed' && e.topic==='releases' && copies.size) sync() });
  addEventListener('online',()=>sync());
  addEventListener('pageshow', e=>{ if (e.persisted) sync() });
  document.addEventListener('visibilitychange',()=>{ if (!document.hidden && copies.size) sync() });
}
