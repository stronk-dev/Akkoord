import { locale, tn, localizeLabel, t as uiText, uiAttribute, uiTable } from './i18n.ts';
import { t as mediaText } from './i18n.ts';
import { bindArchive } from './archiveclip.ts';
import { filesHtml, bindFilesPanels } from './filespanel.ts';
import { claimPlayback } from './playback.ts';
// Photos and videos of a night (docs/SESSION_PHOTOS.md, UX.md §4e): the
// album on the sessie and album pages, the uploader's own tray, uploads with
// per-file progress (the recordings' chunked, resumable protocol), the
// lightbox, covers in the library, camera marks on a take's waveform and the
// clock nudge in the editor. Everything the server sends is already filtered
// to what this member may see; nothing here hides anything.

import { api, app, settings, bp, esc, toast, actToast, on, load, store, owner, clientId, nav, full, arm, byPress } from './core.ts';
import { icon } from './icons.ts';
import { videoPlayback } from './videoplay.ts';
import { onLive } from './live.ts';
import { stepOf, stateNL, reasonNL, etaNL, type Work } from './work.ts';
import { preferLowVideo, type VideoConnection, nightKey, nightHref, parseNight, isTonight, jpegTaken, movTaken, clampView, zoomAt, swipeDir, swipeClose, type View } from './mediapure.ts';
import { verb } from './touch.ts';
import { bindPublic, loadPub, forgetPubs, pubBadge, pubButton, pubLine, pubLightbox, pubClick, PUB_CSS } from './mediapublic.ts';

export { nightKey, isTonight };

export interface MItem {
  source_stream?: number; source_encoder?: boolean; source_moment?: number; session_recording?: number; can_clip?: boolean; can_public?: boolean;
  id: number; night: { day: string; part?: string; event?: number }; uploader: number; uploaded_by: string;
  kind: 'photo' | 'video' | ''; state: 'uploading' | 'processing' | 'ready' | 'failed'; shared_at?: number;
  name: string; ext: string; size: number; received: number; taken_at: number; taken_src: string;
  width?: number; height?: number; duration?: number; thumb?: boolean; display?: boolean; poster?: boolean; stream?: string;
  warn?: string; error?: string; src: Record<string, string>; mine?: boolean; shared?: boolean; can_delete?: boolean;
  fw_expires?: number; song?: number; card_video?: boolean; shown?: boolean;
  work?: Work & { media: number }; // processing that waits, runs or (the uploader only) failed
}
interface Album {
  night: { key: string; day: string; part: string; event: number; aanhang: boolean; aanhang_by?: string; cover?: number; cover_by?: string };
  items: MItem[]; tray: MItem[]; can_manage: boolean; quota?: { used: number; max?: number; warn?: boolean }; caps: { ffmpeg: boolean; video?:boolean; max_file: number };
}
export interface NightSum { key: string; day: string; part?: string; event?: number; count: number; videos?: number; tray?: number; cover?: string; thumbs?: string[] }

const CHUNK = 16 << 20;
const albums = new Map<string, Album | 'loading'>();
let nights: NightSum[] | null = null, nightsFor = '';
const sel = new Map<string, Set<number>>(); // tray selection per night (default: everything)
const unsel = new Set<number>();

/** A media URL as the browser loads it: API paths go to this tab's band. */
export const srcOf = (u?: string) => !u ? '' : u.startsWith('/api/') ? bp(u) : u;
const fmtBytes = (n: number) => n >= 1 << 30 ? (n / (1 << 30)).toFixed(1).replace('.', ',') + ' GB' : Math.max(1, Math.round(n / (1 << 20))) + ' MB';
const clock = (s: number) => { s = Math.max(0, Math.round(s)); const h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60, x = s % 60; return (h ? `${h}:${String(m).padStart(2, '0')}` : `${m}`) + ':' + String(x).padStart(2, '0') };
const PARTS: Record<string, string> = { middag: 'middag', avond: 'avond' };
export function nightLabel(key: string, long = false) {
  const n = parseNight(key);
  if (!n) return key;
  const d = new Date(n.day + 'T12:00').toLocaleDateString(locale(), long ? { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' } : { weekday: 'short', day: 'numeric', month: 'short' });
  return [d, PARTS[n.part]].filter(Boolean).join(' · ');
}
const when = (ms: number) => new Date(ms).toLocaleString(locale(), { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

// ---------- data ----------
async function loadAlbum(key: string, quiet = true) {
  if (albums.get(key) === 'loading') return;
  if (!albums.has(key)) albums.set(key, 'loading');
  const r = await api<Album>('GET', `/api/media?night=${encodeURIComponent(key)}`, undefined, quiet);
  if (r.ok) albums.set(key, r.j); else albums.delete(key);
  drawAlbums(key);
  if (r.ok && r.j.items.some(it => it.kind === 'photo')) void loadPub(key); // photos of the night on the band page (mediapublic.ts)
}
// ROB-0: one read at a time; library rows asking while it runs share it (no burst per row).
let nightsP: Promise<NightSum[]> | null = null;
export async function loadNights(force = false) {
  if (nights && !force && nightsFor === owner()) return nights;
  if (nightsP && !force) return nightsP;
  nightsFor = owner();
  const p = nightsP = api<NightSum[]>('GET', '/api/media/nights', undefined, true).then(r => {
    if (nightsP === p) nightsP = null;
    nights = r.ok ? r.j : [];
    fillChips();
    return nights;
  });
  return p;
}
let videoRefresh: () => void = () => {};
let videoAction: (it:MItem, action:string) => void = () => {};
export function bindVideos(refresh: () => void, action: typeof videoAction) { videoRefresh = refresh; videoAction = action }
export function changed(key?: string) {
  videoRefresh();
  if (key?.startsWith('video:')) return;
  if (key) { if (albums.has(key)) void loadAlbum(key) } else for (const k of [...albums.keys()]) void loadAlbum(k);
  void loadNights(true);
}

// ---------- the album ----------
/** The album of a night: an empty shell, filled by mountAlbums. */
export const albumHtml = (key: string) => `<section class="malb" data-night="${esc(key)}" aria-label="${uiAttribute('uiOpnames.fotoSEnVideoS')}"></section>`;
/** Fill every album shell in root (fetching what is not loaded yet). */
export function mountAlbums(root: ParentNode = document) {
  for (const el of root.querySelectorAll<HTMLElement>('.malb[data-night]')) {
    const key = el.dataset.night!, a = albums.get(key);
    if (!a) { void loadAlbum(key); el.innerHTML = `<p class="small">${uiText('uiOpnames.fotoSLaden')}</p>` }
    else if (a !== 'loading') el.innerHTML = albumInner(a);
  }
}
function drawAlbums(key: string) {
  for (const el of document.querySelectorAll<HTMLElement>(`.malb[data-night="${CSS.escape(key)}"]`)) {
    const a = albums.get(key);
    if (a && a !== 'loading') el.innerHTML = albumInner(a);
  }
  drawPage();
}
export const videoExpiry=(it:MItem)=>it.fw_expires?`<span class="small videoExpiry">${uiText('uiOpnames.verdwijntOp')} ${new Date(it.fw_expires*1000).toLocaleDateString(locale(),{day:'numeric',month:'short',year:'numeric'})}</span>`:'';

function tile(it: MItem, tray: boolean, key: string) {
  const t = srcOf(it.src.t || it.src.p);
  const label = `${it.kind === 'video' ? uiText('uiLiedjes.video') : uiText('set.photo')} ${uiText('uiAgenda.van')} ${it.uploaded_by || 'iemand'}, ${when(it.taken_at)}`;
  const w = it.work, step = w ? stepOf(w.kind, it.kind) : null;
  const busy = it.state === 'uploading' ? uiText('uiOpnames.onderbrokenProcent', {pct: Math.floor((it.received / Math.max(1, it.size)) * 100)})
    : w && step && w.state === 'failed' ? `${step.name} mislukt: ${reasonNL(w.reason)}`
    : w && step && (w.state === 'running' || w.state === 'queued') ? `${step.name} · ${w.state === 'running' ? `${Math.floor(w.progress * 100)} %` : 'wacht'}${etaNL(w.eta_s) ? ` · ${etaNL(w.eta_s)}` : ''}`
    : it.state === 'processing' ? uiText('firstmovie.working') : it.state === 'failed' ? uiText('uiLiedjes.mislukt') : it.warn === 'meta' ? uiText('uiOpnames.deLocatieKonNietWorden') : '';
  const retry = w?.state === 'failed' && it.mine;
  const checked = tray && !unsel.has(it.id) && it.state === 'ready' && !it.warn;
  return `<li class="mtile${it.kind === 'video' ? ' vid' : ''}${busy ? ' busy' : ''}${w?.state === 'failed' ? ' mfail' : ''}" data-id="${it.id}">
    <button class="mth" data-m="open" data-id="${it.id}" data-night="${esc(key)}" aria-label="${esc(label)}"${it.state === 'uploading' ? ' disabled' : ''}>
      ${t ? `<img src="${esc(t)}" alt="" loading="lazy" decoding="async">` : `<span class="mph">${icon(it.kind === 'video' ? 'video' : 'image')}</span>`}
      ${it.kind === 'video' ? `<span class="mdur">${icon('play')}${it.duration ? ' ' + clock(it.duration) : ''}</span>` : ''}
      ${busy ? `<span class="mbusy small"${step ? ` data-tip="${esc(step.tip)}"` : ''}>${esc(busy)}</span>` : ''}
      ${!tray && it.kind === 'photo' ? pubBadge(key, it.id) : ''}
    </button>
    ${videoExpiry(it)}
    ${retry ? `<button class="sm mretry" data-m="retry" data-id="${it.id}" data-tip="${esc(step!.name)} ${uiAttribute('uiOpnames.opnieuwLatenMakenHetOrigineel')}">${icon('auto')} ${uiText('learn.retry')}</button>` : ''}
    ${tray ? `<label class="msel" data-tip="${uiAttribute('uiOpnames.meenemenBijDelenMetBand')}"><input type="checkbox" data-m="pick" data-id="${it.id}"${checked ? ' checked' : ''}${it.state !== 'ready' || it.warn ? ' disabled' : ''} aria-label="${uiAttribute('uiOpnames.kiezen')} ${esc(label)}"></label>` : ''}
  </li>`;
}
function albumInner(a: Album) {
  const key = a.night.key, n = a.items.length;
  const shareable = a.tray.filter(it => it.state === 'ready' && !it.warn), chosen = shareable.filter(it => !unsel.has(it.id));
  const q = a.quota, photoOnly=a.caps?.video===false;
  return `<header class="malb-h">
      <h3>${icon('camera')} ${uiText('uiOpnames.fotoSEnVideoS')}${n ? ` <span class="small">(${n})</span>` : ''}</h3>
      ${full() ? `<button class="sm pri" data-m="add" data-night="${esc(key)}" data-tip="${uiAttribute(photoOnly?'musicMsg.pickPhotos':'musicMsg.pickMedia')}">${icon('upload')} ${photoOnly?uiText('uiOpnames.fotoSToevoegen'):uiText('uiOpnames.fotoSVideoSToevoegen')}</button>` : ''}
      ${pubButton(key, a.items.some(it => it.kind === 'photo'))}
      ${a.can_manage ? `<label class="chk small maanh" data-tip="${uiAttribute('uiOpnames.deHeleAvondOokLaten')}"><input type="checkbox" data-m="aanhang" data-night="${esc(key)}"${a.night.aanhang ? ' checked' : ''}> ${uiText('uiOpnames.ookVoorAanhang')}${a.night.aanhang && a.night.aanhang_by ? ` <span class="small">${uiText('uiOpnames.aangezetDoor')} ${esc(a.night.aanhang_by)})</span>` : ''}</label>` : ''}
    </header>
    ${pubLine(key)}
    ${full() && photoOnly?`<p class="small">${esc(blockedVideo)}</p>`:''}
    ${q?.warn ? `<p class="rnote small">${icon('warn')} ${uiText('copy.mediaQuota')} ${fmtBytes(q.used)} ${uiText('uiAgenda.van')} ${fmtBytes(q.max ?? 0)}.</p>` : ''}
    ${a.tray.length ? `<div class="mtray" data-night="${esc(key)}">
      <div class="mtray-h"><b>${uiText('uiOpnames.mijnUploadsNogNietGedeeld')}${a.tray.length})</b><span class="small">${uiText('uiOpnames.alleenJijZietZe')}</span>
        ${shareable.length > 1 ? `<label class="chk small"><input type="checkbox" data-m="all" data-night="${esc(key)}"${chosen.length === shareable.length ? ' checked' : ''}> ${uiText('uiOpnames.allesSelecteren')}</label>` : ''}
        <span class="sp"></span>
        <button class="sm pri" data-m="share" data-night="${esc(key)}"${chosen.length ? '' : ' disabled'}>${icon('users')} ${uiText('uiOpnames.delenMetBand')}${chosen.length ? ` (${chosen.length})` : ''}</button>
        <button class="sm" data-m="traydel" data-night="${esc(key)}"${chosen.length ? '' : ' disabled'}>${icon('x')} ${uiText('firstday.delete')}</button></div>
      <ul class="mgrid">${a.tray.map(it => tile(it, true, key)).join('')}</ul></div>` : ''}
    ${n ? `<ul class="mgrid">${a.items.map(it => tile(it, false, key)).join('')}</ul>`
      : `<p class="small mempty">${icon('camera')} ${uiText('musicMsg.noMedia')}${full() && matchMedia('(pointer:fine)').matches ? ` ${uiText('uiOpnames.sleepZeHierheenOfKies')}` : ''}</p>`}`;
}

// ---------- covers in the library and on cards ----------
/** A night's cover and count (library rows and cards), filled from the nights list. */
export const nightChip = (key: string) => (nights || void loadNights(), `<span class="mchip" data-night="${esc(key)}">${chipInner(key)}</span>`);
function chipInner(key: string) {
  const n = nights?.find(x => x.key === key);
  const addLabel=videoAllowed(key)?uiText('uiOpnames.fotoSVideoSToevoegen'):uiText('uiOpnames.fotoSToevoegen');
  const add = !full() ? '' : `<button class="sm mchip-add" data-m="add" data-night="${esc(key)}" aria-label="${addLabel}" data-tip="${addLabel} ${uiAttribute('uiOpnames.aanDezeAvond')}">${icon('camera')}<b>+</b></button>`;
  if (!n || !n.count) return add;
  return `<button class="sm mchip-c" data-m="go" data-href="${esc(nightHref(key, full()))}" data-tip="${uiText(n.count === 1 ? 'musicMsg.photo' : 'musicMsg.photos',{n:n.count})}">${n.cover ? `<img src="${esc(srcOf(n.cover))}" alt="" loading="lazy">` : icon('camera')} ${n.count}</button>${add}`;
}
/** The night's cover for the library's grid card and night page (the slot library v2 left for it). */
export function coverHtml(key: string) {
  if (!nights) void loadNights();
  const n = nights?.find(x => x.key === key);
  return n?.cover ? `<img src="${esc(srcOf(n.cover))}" alt="" loading="lazy">` : icon('image');
}
export function fillChips(root: ParentNode = document) {
  if (!nights) { void loadNights(); return }
  for (const el of root.querySelectorAll<HTMLElement>('.mchip[data-night]')) el.innerHTML = chipInner(el.dataset.night!);
  for (const el of root.querySelectorAll<HTMLElement>('[data-cover]')) { const k = el.closest<HTMLElement>('[data-key]')?.dataset.key; if (k?.startsWith('n')) el.innerHTML = coverHtml(k) }
}
/** Up to 4 thumbnails on a sessie card in Overleg (what the server sent: only what the viewer may see). */
export function cardMediaHtml(c: { media?: string[]; media_count?: number; night?: string }) {
  if (!c.media?.length || !c.night) return '';
  const more = (c.media_count ?? 0) - c.media.length;
  return `<a class="cvmedia" href="${esc(nightHref(c.night, full()))}" aria-label="${c.media_count} ${uiAttribute('uiOpnames.fotoSEnVideoS2')}">${c.media.map(u => `<img src="${esc(srcOf(u))}" alt="" loading="lazy">`).join('')}${more > 0 ? `<span>+${more}</span>` : ''}</a>`;
}

// ---------- the album page (/opnames/album/{key}) ----------
let pageKey = '';
export function albumPageHtml(key: string) {
  pageKey = key;
  const n = parseNight(key);
  return `<div class="mpage" data-page="${esc(key)}">
    <div class="rhead"><h2>${icon('camera')} ${uiText('uiOpnames.fotoSEnVideoS')}: ${esc(nightLabel(key, true))}</h2>
      <form class="row mnight" data-m="nightform"><input type="date" name="day" value="${esc(n?.day ?? '')}" aria-label="${uiAttribute('setlist.date')}" required>
        <select name="part" aria-label="${uiAttribute('firstday.part')}"><option value="">${uiText('firstday.allDay')}</option><option value="middag"${n?.part === 'middag' ? ' selected' : ''}>${uiText('firstday.afternoon')}</option><option value="avond"${n?.part === 'avond' ? ' selected' : ''}>${uiText('firstday.evening')}</option></select>
        <button class="sm" type="submit">${uiText('uiOpnames.andereAvond')}</button></form></div>
    ${albumHtml(key)}
    <h3 class="mothers-h">${uiText('uiOpnames.andereAvondenMetFotoS')}</h3><ul class="mothers"></ul></div>`;
}
function drawPage() {
  const ul = document.querySelector<HTMLElement>(`.mpage[data-page] .mothers`);
  if (!ul) return;
  const list = (nights ?? []).filter(n => n.key !== pageKey).slice(0, 30);
  ul.innerHTML = list.map(n => `<li><a href="/opnames/album/${esc(n.key)}">${n.cover ? `<img src="${esc(srcOf(n.cover))}" alt="" loading="lazy">` : `<span class="mph">${icon('camera')}</span>`}<span>${esc(nightLabel(n.key))}<br><span class="small">${n.count}${n.tray ? ` · ${n.tray} ${uiText('uiOpnames.vanJouNogNietGedeeld')}` : ''}</span></span></a></li>`).join('') || `<li class="small">${uiText('uiOpnames.nogGeenAndere')}</li>`;
}
export function mountAlbumPage(root: ParentNode) { mountAlbums(root); void loadNights().then(drawPage) }

// ---------- uploads ----------
interface Up { file: File; key: string; name: string; id: number; sent: number; size: number; state: 'wait' | 'send' | 'done' | 'dup' | 'fail'; err: string; who: string; quick?: boolean }
const ups: Up[] = [];
let running = 0, panelOpen = true;
const LS_PEND = 'akkoord.mup';
type Pend = { id: number; night: string; name: string; size: number };
const pend = () => load<Pend[]>(LS_PEND, []);
const setPend = (p: Pend[]) => store(LS_PEND, p.slice(-200));
let blockedVideo: string;
localizeLabel(() => { blockedVideo = uiText('uiOpnames.videoUploadenStaatUitVoor') });
const videoAllowed=(key:string)=>{
  const album=albums.get(key);
  return !album || album==='loading' || album.caps?.video!==false;
};
const ACCEPT = 'image/*,video/*,.heic,.heif,.mov,.mp4';

// ---------- the quick Foto/video during a session ----------
// Where you are during a session (today's planner event, the recording screen,
// the night page tonight): one tap opens the camera (on a phone or iPad it
// offers photo or video), the shot goes up through the same resumable upload
// into the night's album, in your own tray. Then *Bekijk album* or *Nog een*.
const SHOT_ACCEPT = 'image/*,video/*';
/** The quick button for a night ('' for aanhang, who never add). label: show the text (else the icon only). */
export function shotButton(key: string, label = true, cls = '') {
  if (!full() || !parseNight(key)) return '';
  const kind=videoAllowed(key)?uiText('uiOpnames.fotoVideo'):uiText('set.photo');
  return `<button type="button" class="sm mshot${cls ? ' ' + cls : ''}" data-m="shot" data-night="${esc(key)}" aria-label="${kind} ${uiAttribute('uiOpnames.makenVoorHetAlbumVan')}" data-tip="${kind} ${uiAttribute('uiOpnames.makenVoorHetAlbumVan2')}">${icon('camera')}${label ? ' '+kind : ''}</button>`;
}
/** Open the camera for a night (a file picker where there is no camera app). */
export function quickShot(key: string) {
  if (!full()) return;
  let inp = document.getElementById('mShot') as HTMLInputElement | null;
  if (!inp) {
    inp = Object.assign(document.createElement('input'), { type: 'file', id: 'mShot', accept: SHOT_ACCEPT, hidden: true });
    inp.setAttribute('capture', 'environment');
    inp.onchange = () => { const i = inp!; if (i.files?.length) addFiles([...i.files], i.dataset.night!, true); i.value = '' };
    document.body.append(inp);
  }
  inp.accept=videoAllowed(key)?SHOT_ACCEPT:'image/*';
  inp.dataset.night = key;
  inp.multiple = !matchMedia('(pointer:coarse)').matches; // the camera takes one at a time; a picker may take several
  inp.click();
}

/** Open the file picker for a night. */
export function pickFiles(key: string) {
  const inp = Object.assign(document.createElement('input'), { type: 'file', multiple: true, accept: videoAllowed(key)?ACCEPT:'image/*,.heic,.heif' });
  inp.onchange = () => { if (inp.files?.length) addFiles([...inp.files], key) };
  inp.click();
}
export function addFiles(files: File[], key: string, quick = false) {
  if (!app.me || (!full() && key !== 'video:card')) return;
  for (const f of files) ups.push({ file: f, key, name: f.name, id: 0, sent: 0, size: f.size, state: 'wait', err: '', who: owner(), quick });
  panelOpen = true; drawPanel(); pumpAll();
}
function pumpAll() {
  while (running < 2) {
    const u = ups.find(x => x.state === 'wait');
    if (!u) break;
    running++; u.state = 'send';
    void send(u).catch(e => fail(u, String(e))).finally(() => { running--; drawPanel(); pumpAll(); if (!ups.some(x => x.state === 'wait' || x.state === 'send')) finished() });
  }
}
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
function fail(u: Up, msg: string) { u.state = 'fail'; u.err = msg; drawPanel() }
async function sha256(f: Blob) { const h = await crypto.subtle.digest('SHA-256', await f.arrayBuffer()); return [...new Uint8Array(h)].map(b => b.toString(16).padStart(2, '0')).join('') }
function hash32(s: string) { let h = 2166136261; for (const c of s) h = Math.imul(h ^ c.charCodeAt(0), 16777619); return (h >>> 0).toString(36) }

/** HEIC: Safari decodes it; then it goes up as a JPEG. Elsewhere the server converts it (ffmpeg) or says why not. */
async function heicToJpeg(f: File): Promise<File | null> {
  try {
    const bmp = await createImageBitmap(f);
    const c = Object.assign(document.createElement('canvas'), { width: bmp.width, height: bmp.height });
    c.getContext('2d')!.drawImage(bmp, 0, 0);
    const b = await new Promise<Blob | null>(r => c.toBlob(r, 'image/jpeg', 0.92));
    return b ? new File([b], f.name.replace(/\.(heic|heif)$/i, '') + '.jpg', { type: 'image/jpeg', lastModified: f.lastModified }) : null;
  } catch { return null }
}
async function takenOf(f: File): Promise<[number, string]> {
  try {
    const head = new Uint8Array(await f.slice(0, 256 << 10).arrayBuffer());
    if (head[0] === 0xff && head[1] === 0xd8) { const t = jpegTaken(head); if (t) return [t, 'exif'] }
    if (String.fromCharCode(...head.subarray(4, 8)) === 'ftyp') {
      const t = await movTaken(async (at, n) => new Uint8Array(await f.slice(at, at + n).arrayBuffer()), f.size);
      if (t) return [t, 'meta'];
    }
  } catch { /* unreadable: the file's own time */ }
  return [f.lastModified || Date.now(), 'file'];
}
const MSG415: Record<string, string> = uiTable(() => ({
  heic: uiText('uiOpnames.ditIsEenHEICFoto'),
  webm: uiText('uiOpnames.dezeServerKanWebMVideo'),
  photo_size: uiText('uiOpnames.dezeFotoIsTeGroot'),
  unreadable: uiText('uiOpnames.ditBestandKanAkkoordNiet'),
  type: uiText('uiOpnames.ditIsGeenFotoOf'),
}));
async function send(u: Up) {
  const own = u.key === 'video:card', standalone = u.key.startsWith('video:');
  const endpoint = own ? '/api/me/videos' : '/api/media';
  const orig = u.file;
  let f = orig;
  if (/heic|heif/i.test(f.type) || /\.(heic|heif)$/i.test(f.name)) f = (await heicToJpeg(f)) ?? f;
  const [taken, src] = await takenOf(orig);
  u.size = f.size;
  const key = `${standalone ? 'v-'+hash32(u.key)+'-' : ''}${f.size}-${orig.lastModified}-${hash32(orig.name)}`;
  const body: Record<string, unknown> = { night: u.key, name: f.name, size: f.size, type: f.type, taken_at: taken, taken_src: src, client_key: key };
  if (standalone) { delete body.night; body.standalone = true; if (!own) body.song = Number(u.key.slice(6)) }
  if (f.size <= 64 << 20) body.sha256 = await sha256(f);
  const r = await api<any>('POST', endpoint, body, true);
  if (u.who !== owner()) return;
  if (!r.ok) {
    if (r.status===403 && r.j?.capability==='video') return fail(u,blockedVideo);
    if (r.status === 413) return fail(u, `Te groot (maximaal ${fmtBytes(r.j?.max ?? 0)}).`);
    if (r.status === 507 && own && r.j?.error === 'quota') return fail(u, uiText('uiOpnames.jeRuimteVoorEigenOpnames'));
    if (r.status === 507) return fail(u, r.j?.plan ? uiText('uiOpnames.deGezamenlijkeOpslagVoorOpnames') : r.j?.error === 'quota' ? uiText('uiOpnames.deRuimteVoorFotoS') : uiText('uiOpnames.erIsNietGenoegRuimte'));
    return fail(u, uiText('firstbook.addFailed'));
  }
  if (r.j.dup) { u.state = 'dup'; u.sent = u.size; drawPanel(); return }
  const it: MItem = r.j;
  u.id = it.id; u.sent = it.received;
  if (it.state !== 'uploading') { u.state = 'done'; return }
  setPend([...pend().filter(p => p.id !== it.id), { id: it.id, night: u.key, name: f.name, size: f.size }]);
  drawPanel();
  for (let wait = 1500, stuck = 0; u.sent < f.size;) {
    let res: Response | null = null, j: any = null;
    try {
      res = await fetch(`${endpoint}/${u.id}/chunk?offset=${u.sent}`, { method: 'PUT', credentials: 'same-origin', body: f.slice(u.sent, Math.min(f.size, u.sent + CHUNK)),
        headers: { 'X-Akkoord': '1', 'X-Akkoord-Client': clientId, 'X-Akkoord-Owner': u.who, 'Content-Type': 'application/octet-stream' } });
      j = await res.json().catch(() => null);
    } catch { res = null }
    if (u.who !== owner()) return;
    if (res && typeof j?.received === 'number' && (res.ok || res.status === 409)) {
      if (res.status === 409 && j.error === 'complete') break;
      stuck = j.received > u.sent ? 0 : stuck + 1;
      if (stuck > 3) return fail(u, uiText('uiOpnames.deServerNeemtHetBestand'));
      u.sent = j.received; wait = 1500; u.err = ''; drawRow(u); continue;
    }
    if (res?.status===403 && j?.capability==='video')return fail(u,blockedVideo);
    if (res?.status===413 && j?.max)return fail(u,uiText('uiOpnames.teGrootMax',{max:fmtBytes(j.max)}));
    if (res?.status === 415) { setPend(pend().filter(p => p.id !== u.id)); return fail(u, MSG415[j?.code] ?? MSG415.type) }
    if (res?.status === 422) return fail(u, uiText('uiOpnames.ditBestandVerschiltVanWat'));
    if (res && [401, 403, 404].includes(res.status)) return fail(u, uiText('uiOpnames.dezeUploadBestaatNietMeer'));
    if (res?.status === 507) return fail(u, uiText('uiOpnames.erIsNietGenoegRuimte'));
    u.err = uiText('uiOpnames.geenVerbindingIkProbeerHet'); drawRow(u);
    await sleep(wait); wait = Math.min(30000, wait * 2);
  }
  for (let wait = 1500; ; wait = Math.min(30000, wait * 2)) {
    const c = await api<any>('POST', `${endpoint}/${u.id}/complete`, undefined, true);
    if (u.who !== owner()) return;
    if (c.ok) {
      setPend(pend().filter(p => p.id !== u.id));
      if (c.j.dup) { u.state = 'dup'; return }
      const done: MItem = c.j;
      if (done.kind === 'video' && done.state === 'ready' && !done.poster) await sendPoster(done.id, f, endpoint);
      u.state = 'done'; changed(u.key); return;
    }
    if (c.status===403 && c.j?.capability==='video')return fail(u,blockedVideo);
    if (c.status===413 && c.j?.max)return fail(u,uiText('uiOpnames.teGrootMax',{max:fmtBytes(c.j.max)}));
    if (c.status === 415) return fail(u, MSG415[c.j?.code] ?? MSG415.unreadable);
    if (c.status === 404 || c.status === 403) return fail(u, uiText('uiOpnames.dezeUploadBestaatNietMeer'));
    u.err = uiText('uiOpnames.afrondenLukteNogNietIk'); drawRow(u);
    await sleep(wait);
  }
}
/** A server without ffmpeg: the browser grabs the poster frame. */
async function sendPoster(id: number, f: File, endpoint: string) {
  const url = URL.createObjectURL(f);
  try {
    const v = Object.assign(document.createElement('video'), { muted: true, preload: 'auto', src: url, playsInline: true });
    await new Promise<void>((res, rej) => { v.onloadeddata = () => res(); v.onerror = () => rej(new Error('video')); setTimeout(() => rej(new Error('timeout')), 15000) });
    v.currentTime = Math.min(1, (v.duration || 3) / 3);
    await new Promise<void>(res => { v.onseeked = () => res(); setTimeout(res, 3000) });
    const k = Math.min(1, 1280 / Math.max(v.videoWidth, v.videoHeight, 1));
    const c = Object.assign(document.createElement('canvas'), { width: Math.round(v.videoWidth * k), height: Math.round(v.videoHeight * k) });
    c.getContext('2d')!.drawImage(v, 0, 0, c.width, c.height);
    const b = await new Promise<Blob | null>(r => c.toBlob(r, 'image/jpeg', 0.85));
    if (b) await fetch(`${endpoint}/${id}/poster`, { method: 'PUT', credentials: 'same-origin', body: b, headers: { 'X-Akkoord': '1', 'X-Akkoord-Client': clientId, 'Content-Type': 'image/jpeg' } });
  } catch { /* no poster: a video icon instead */ }
  finally { URL.revokeObjectURL(url) }
}
function finished() {
  const done = ups.filter(u => u.state === 'done').length, dup = ups.filter(u => u.state === 'dup').length, bad = ups.filter(u => u.state === 'fail').length;
  const keys = [...new Set(ups.map(u => u.key))];
  for (const k of keys) changed(k);
  if(done)dispatchEvent(new CustomEvent('nightuploads',{detail:keys}));
  const quick = ups.filter(u => u.quick && u.state === 'done');
  if (quick.length) {
    const k = quick[quick.length - 1].key, one = quick.length === 1, what = one ? (quick[0].file.type.startsWith('video/') ? uiText('uiLiedjes.video') : uiText('set.photo')) : uiText('copy.mediaCount', {n: quick.length});
    actToast(uiText('copy.mediaPrivate', { what, when: isTonight(k, new Date()) ? uiText('copy.tonight') : nightLabel(k), object: uiText(one ? 'copy.it' : 'copy.them') }), [
      { label: uiText('copy.album'), icon: 'image', run: () => nav(`/opnames/album/${k}`) },
      { label: uiText('uiOpnames.nogEen'), icon: 'camera', run: () => quickShot(k), cls: 'mshot-again' },
    ], 12000, 'nod');
    if (!bad) { ups.length = 0; drawPanel() } // the toast says it; the panel would cover it on a phone
  } else if (done && keys.some(k => k.startsWith('video:'))) toast(uiText('uiOpnames.videoToegevoegdAlleenJijKunt'), 5000, 'nod');
  else if (done) toast(tn('copy.myUploads', done), 7000, 'nod');
  else if (dup && !bad) toast(uiText('uiOpnames.dieStondenErAl'), 4000);
  if (!bad) setTimeout(() => { if (!ups.some(u => u.state === 'wait' || u.state === 'send')) { ups.length = 0; drawPanel() } }, 4000);
}
function rowHtml(u: Up, i: number) {
  const pct = u.state === 'done' || u.state === 'dup' ? 100 : Math.floor((u.sent / Math.max(1, u.size)) * 100);
  const st = u.state === 'done' ? uiText('uiOpnames.klaar') : u.state === 'dup' ? uiText('uiOpnames.stondErAl') : u.state === 'fail' ? u.err : u.state === 'wait' ? uiText('uiAgenda.wacht') : u.err || `${pct}%`;
  return `<li data-u="${i}" class="${u.state}"><span class="mupn">${esc(u.name)}</span><span class="mupb"><i style="width:${pct}%"></i></span><span class="small mups">${esc(st)}</span></li>`;
}
function drawPanel() {
  let el = document.getElementById('mUp');
  if (!ups.length) { el?.remove(); return }
  if (!el) { el = Object.assign(document.createElement('div'), { id: 'mUp', className: 'mup' }); el.setAttribute('role', 'status'); document.body.append(el) }
  const left = ups.filter(u => u.state === 'wait' || u.state === 'send').length, bad = ups.filter(u => u.state === 'fail').length;
  el.innerHTML = `<div class="mup-h"><b>${left ? uiText('uiOpnames.uploadenNog', {left, total: ups.length}) : bad ? tn('copy.failedUploads', bad) : uiText('uiOpnames.klaar')}</b>
    <button class="sm" data-m="uptoggle" aria-expanded="${panelOpen}" aria-label="${uiAttribute(panelOpen ? 'copy.fold' : 'copy.unfold')}">${icon(panelOpen ? 'down' : 'up')}</button>
    ${left ? '' : `<button class="sm" data-m="upclose" aria-label="${uiAttribute('firstcard.close')}">${icon('x')}</button>`}</div>
    ${panelOpen ? `<ul>${ups.map(rowHtml).join('')}</ul>` : ''}`;
}
function drawRow(u: Up) {
  const i = ups.indexOf(u), li = document.querySelector(`#mUp li[data-u="${i}"]`);
  if (li) li.outerHTML = rowHtml(u, i); else drawPanel();
}

// ---------- the lightbox ----------
let lb: HTMLDialogElement | null = null, lbItems: MItem[] = [], lbAt = 0, lbKey = '', view: View = { scale: 1, x: 0, y: 0 };
let releaseVideo: (() => void) | undefined;
function stopVideo() {
  lb?.querySelector('video')?.pause();
  releaseVideo?.(); releaseVideo = undefined;
}
function lbAlbum() { const a = albums.get(lbKey); return a && a !== 'loading' ? a : null }
export function openLightbox(items: MItem[], at: number, key = '') {
  lbItems = items.filter(it => it.state !== 'uploading'); lbAt = Math.max(0, Math.min(at, lbItems.length - 1)); lbKey = key;
  if (!lbItems.length) return;
  if (!lb) {
    lb = Object.assign(document.createElement('dialog'), { className: 'mlb' });
    lb.setAttribute('aria-label', uiText('uiOpnames.fotoSEnVideoS'));
    document.body.append(lb);
    // A queued close can arrive after another tile has already reopened the viewer.
    lb.addEventListener('close', () => {
      if (!lb || lb.open) return;
      stopVideo();
      lb.innerHTML = '';
    });
    lb.addEventListener('keydown', e => {
      if (e.key === 'ArrowLeft') { e.preventDefault(); step(-1) }
      else if (e.key === 'ArrowRight') { e.preventDefault(); step(1) }
      else if (e.key === '+' || e.key === '=') zoomBy(1.5)
      else if (e.key === '-') zoomBy(1 / 1.5)
    });
    gestures(lb);
  }
  drawLb();
  if (!lb.open) lb.showModal();
}
const footLine = (it: MItem) => `<b>${esc(it.uploaded_by || uiText('uiOpnames.oudLid'))}</b> · ${esc(when(it.taken_at))}${it.taken_src === 'upload' ? ' (upload)' : ''} · ${lbAt + 1} ${uiText('uiAgenda.van')} ${lbItems.length}${!it.shared_at ? ` · <span class="rbadge own">${uiText('firstmovie.private')}</span>` : ''}${workLine(it)}`;
function step(d: number) { if (lbAt + d < 0 || lbAt + d >= lbItems.length) return; lbAt += d; drawLb() }
function drawLb() {
  if (!lb) return;
  const it = lbItems[lbAt];
  if (!it) { lb.close(); return }
  view = { scale: 1, x: 0, y: 0 };
  const a = lbAlbum();
  const normal = srcOf(it.src.s || it.src.o);
  const low = it.src.z && preferLowVideo(settings.lowVideo, (navigator as Navigator & {connection?:VideoConnection}).connection);
  const media = it.source_stream && it.warn && !it.src.s ? `<p>${esc(mediaText('archiveClip.part'))}</p>` : it.kind === 'video'
    ? `<video class="mlb-v" controls playsinline preload="metadata" src="${esc(low ? srcOf(it.src.z) : normal)}" ${it.src.p ? ` poster="${esc(srcOf(it.src.p))}"` : ''}></video>`
    : `<img class="mlb-i" src="${esc(srcOf(it.src.d || it.src.t))}" alt="${esc(`${uiText('uiOpnames.fotoVan')} ${it.uploaded_by}`)}" draggable="false">`;
  const acts = [
    it.src.o ? `<a class="btn sm" href="${esc(srcOf(it.src.o) + (it.src.o.includes('?') ? '&' : '?') + 'dl=1')}" download>${icon('download')} ${esc(mediaText('archiveClip.download'))}</a>` : '',
    !it.shared_at && it.mine && it.state === 'ready' && !it.warn ? `<button class="sm pri" data-m="lbshare">${icon('users')} ${uiText('uiOpnames.delenMetBand')}</button>` : '',
    it.kind === 'video' && it.mine && it.state === 'ready' && !it.warn ? `<button class="sm" data-m="lbmove">${uiText('firstmovie.move')}</button><button class="sm" data-m="lbsong">${it.song ? uiText('uiOpnames.liedjeWijzigen') : uiText('uiOpnames.koppelenAanEenLiedje')}</button>` : '',
    a?.can_manage && it.shared_at && a.night.cover !== it.id ? `<button class="sm" data-m="lbcover" data-tip="${uiAttribute('uiOpnames.deOmslagVanDezeAvond')}">${icon('image')} ${uiText('uiOpnames.alsOmslag')}</button>` : '',
    it.work?.state === 'failed' && it.mine ? `<button class="sm" data-m="lbretry">${icon('auto')} ${uiText('learn.retry')}</button>` : '',
    it.can_delete ? `<button class="sm" data-m="lbdel">${icon('x')} ${uiText('firstday.delete')}</button>` : '',
  ].filter(Boolean).join('');
  stopVideo();
  lb.innerHTML = `<div class="mlb-stage" data-kind="${it.kind}">${media}</div>
    <button class="mlb-x" data-m="lbclose" aria-label="${uiAttribute('chart.close')}">${icon('x')}</button>
    ${lbAt > 0 ? `<button class="mlb-nav prev" data-m="lbprev" aria-label="${uiAttribute('uiOpnames.vorige')}">${icon('left')}</button>` : ''}
    ${lbAt < lbItems.length - 1 ? `<button class="mlb-nav next" data-m="lbnext" aria-label="${uiAttribute('uiOpnames.volgende')}">${icon('right')}</button>` : ''}
    <footer class="mlb-f"><span class="small">${footLine(it)}${videoExpiry(it)}${low ? '<span data-low-copy> · ≤ 480p</span>' : ''}</span>
      <span class="mlb-a">${acts}</span>${it.shared_at && it.kind === 'photo' && lbKey ? `<div class="mlb-pub" data-night="${esc(lbKey)}">${pubLightbox(lbKey, it.id)}</div>` : ''}${it.mine && it.state !== 'uploading' ? `<div class="mlb-files small">${filesHtml('/api/media/' + it.id)}</div>` : ''}</footer>`;
  bindArchive(lb.querySelector<HTMLElement>('.mlb-a')!, it, normal, () => { lb?.close(); changed(lbKey) });
  const video = lb.querySelector('video');
  if (video) {
    videoPlayback(video, srcOf(it.src.play));
    // A cached album can outlive a derived copy. Fall back only once, on
    // this same item, and leave the original download untouched.
    if (low && normal) video.addEventListener('error', () => {
      if (!lb?.open || !lb.contains(video)) return;
      lb.querySelector('[data-low-copy]')?.remove();
      const position = video.currentTime, resume = !video.paused;
      video.addEventListener('loadedmetadata', () => {
        if (!lb?.open || !lb.contains(video)) return;
        if (position) video.currentTime = position;
        if (resume) void video.play().catch(() => {});
      }, {once:true});
      video.src = normal;
    }, {once:true});
    video.onplay = () => {
      if (!lb?.open || !lb.contains(video) || video.paused) { video.pause(); return }
      releaseVideo = claimPlayback('video', () => video.pause());
    };
    video.onpause = () => { if (lb?.contains(video) && video.paused) { releaseVideo?.(); releaseVideo = undefined } };
  }
  const nx = lbItems[lbAt + 1];
  if (nx?.src.d) { const im = new Image(); im.src = srcOf(nx.src.d) }
}
/** The lightbox's processing line: the step, its state and what plays meanwhile. */
function workLine(it: MItem) {
  const w = it.work;
  if (!w) return it.kind === 'video' && !it.stream && !it.error && it.state === 'ready' ? ` ${uiText('uiOpnames.deVideokopieWordtNogGemaakt')}` : '';
  const step = stepOf(w.kind, it.kind);
  const line = w.state === 'failed' ? `${step.name} mislukt: ${reasonNL(w.reason)}` : `${step.name}: ${stateNL(w).toLowerCase()}`;
  const plays = it.kind !== 'video' || w.kind !== 'mstream' ? '' : origPlays(it) ? ` ${uiText('uiOpnames.hetOrigineelSpeeltAl')}` : ` ${uiText('uiOpnames.afspelenKanZodraDeVideokopie')}`;
  return ` · <span class="mwork" data-state="${w.state}">${esc(line)}</span>${plays}`;
}
/** Can this browser play the uploaded original? */
function origPlays(it: MItem) {
  if (it.stream === 'orig') return true;
  const mime = it.ext === 'mov' ? 'video/quicktime' : it.ext === 'mkv' ? 'video/x-matroska' : `video/${it.ext}`;
  return !!document.createElement('video').canPlayType(mime);
}
async function retryItem(id: number, key: string) {
  const r = await api<Work>('POST', `/api/media/${id}/retry`, undefined, true);
  if (r.ok) { toast(uiText('uiOpnames.opnieuwGestart'), 3000, 'nod'); changed(key); return }
  toast(r.status === 429 ? uiText('uiOpnames.datProbeerdeJeNetAl') : r.status === 409 ? uiText('uiOpnames.erIsHierNietsMeer') : uiText('firstsub.failed'), 5000);
  changed(key);
}
/** A live step of one item: patch its tile and, when open, the lightbox line. */
function workChanged(w: Work & { media: number }) {
  for (const [key, a] of albums) {
    if (a === 'loading') continue;
    const it = [...a.items, ...a.tray].find(x => x.id === w.media);
    if (!it) continue;
    it.work = w.state === 'done' ? undefined : w;
    const inTray = a.tray.includes(it);
    for (const li of document.querySelectorAll<HTMLElement>(`.malb[data-night="${CSS.escape(key)}"] .mtile[data-id="${it.id}"]`)) li.outerHTML = tile(it, inTray, key);
  }
  const cur = lbItems[lbAt];
  if (lb?.open && cur?.id === w.media) {
    cur.work = w.state === 'done' ? undefined : w;
    const sp = lb.querySelector('.mlb-f > span.small');
    if (sp) sp.innerHTML = footLine(cur);
  }
}
function applyView() {
  const img = lb?.querySelector<HTMLElement>('.mlb-i');
  if (img) { img.style.transform = `translate(${view.x}px,${view.y}px) scale(${view.scale})`; img.classList.toggle('zoomed', view.scale > 1) }
}
function boxOf() { const img = lb?.querySelector<HTMLElement>('.mlb-i'); return img ? { w: img.offsetWidth, h: img.offsetHeight } : { w: 1, h: 1 } }
function zoomBy(f: number, px = 0, py = 0) { const b = boxOf(); view = zoomAt(view, f, px, py, b.w, b.h); applyView() }
function gestures(el: HTMLElement) {
  const pts = new Map<number, { x: number; y: number }>();
  let start: { x: number; y: number; t: number; vx: number; vy: number } | null = null, pinch = 0, lastTap = 0;
  const centre = (e: { clientX: number; clientY: number }) => { const r = el.querySelector('.mlb-i')!.getBoundingClientRect(); return [e.clientX - (r.left + r.width / 2) + view.x * 0, e.clientY - (r.top + r.height / 2)] };
  el.addEventListener('wheel', e => { if (!(e.target as HTMLElement).closest('.mlb-i')) return; e.preventDefault(); const [x, y] = centre(e); zoomBy(e.deltaY < 0 ? 1.2 : 1 / 1.2, x, y) }, { passive: false });
  el.addEventListener('dblclick', e => { if (!(e.target as HTMLElement).closest('.mlb-i')) return; const [x, y] = centre(e); if (view.scale > 1) { view = { scale: 1, x: 0, y: 0 }; applyView() } else zoomBy(2.5, x, y) });
  el.addEventListener('pointerdown', e => {
    if ((e.target as HTMLElement).closest('button,a,video,footer')) return;
    pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pts.size === 1) start = { x: e.clientX, y: e.clientY, t: performance.now(), vx: view.x, vy: view.y };
    if (pts.size === 2) { const [a, b] = [...pts.values()]; pinch = Math.hypot(a.x - b.x, a.y - b.y) }
    try { el.setPointerCapture(e.pointerId) } catch { /* fine */ }
  });
  el.addEventListener('pointermove', e => {
    if (!pts.has(e.pointerId)) return;
    pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pts.size === 2 && pinch) { const [a, b] = [...pts.values()], d = Math.hypot(a.x - b.x, a.y - b.y); zoomBy(d / pinch); pinch = d; return }
    if (start && view.scale > 1) { const b = boxOf(); view = clampView({ ...view, x: start.vx + e.clientX - start.x, y: start.vy + e.clientY - start.y }, b.w, b.h); applyView() }
  });
  const up = (e: PointerEvent) => {
    if (!pts.has(e.pointerId)) return;
    pts.delete(e.pointerId);
    if (pts.size || !start) { if (pts.size < 2) pinch = 0; return }
    const dx = e.clientX - start.x, dy = e.clientY - start.y, dt = performance.now() - start.t, zoomed = view.scale > 1;
    start = null;
    const d = swipeDir(dx, dy, dt, zoomed);
    if (d) { step(d); return }
    if (swipeClose(dx, dy, zoomed)) { lb!.close(); return }
    if (Math.abs(dx) < 6 && Math.abs(dy) < 6 && byPress(e)) { const now = performance.now(); if (now - lastTap < 300) { if (view.scale > 1) { view = { scale: 1, x: 0, y: 0 }; applyView() } else zoomBy(2.5) } lastTap = now }
  };
  el.addEventListener('pointerup', up); el.addEventListener('pointercancel', up);
}

// ---------- on the waveform ----------
interface Mark { id: number; t: number; kind: string; thumb?: string; night: string }
interface Marks { marks: Mark[]; clock?: { start: number; src: string; offset: number; editable: boolean } }
const marks = new Map<number, Marks | 'loading'>();
const markSubs: (() => void)[] = [];
/** Recordings redraw their waveform lane when marks arrive or move. */
export const onMarks = (f: () => void) => { markSubs.push(f) };
async function loadMarks(rec: number) {
  if (marks.get(rec) === 'loading') return;
  marks.set(rec, 'loading');
  const r = await api<Marks>('GET', `/api/media/marks?recording=${rec}`, undefined, true);
  marks.set(rec, r.ok ? r.j : { marks: [] });
  for (const f of markSubs) f();
  const slot = document.querySelector(`#mClock[data-rec="${rec}"]`);
  if (slot) slot.outerHTML = clockCardHtml(rec);
}
/** Camera marks on the lane over a recording's waveform, for the window [a, b] seconds. */
export function marksLaneHtml(rec: number, a: number, b: number): string {
  const m = marks.get(rec);
  if (!m) { void loadMarks(rec); return '' }
  if (m === 'loading') return '';
  const w = b - a || 1;
  return m.marks.filter(k => k.t >= a && k.t <= b).map(k => `<button class="mmk" style="left:${((k.t - a) / w) * 100}%" data-mm="${k.id}" data-rec="${rec}" aria-label="${k.kind === 'video' ? uiText('uiLiedjes.video') : uiText('set.photo')} ${uiText('uiLiedjes.bij')} ${clock(k.t)}" data-tip="${k.kind === 'video' ? uiText('uiLiedjes.video') : uiText('set.photo')} ${uiText('uiLiedjes.bij')} ${clock(k.t)}: ${verb('clickLow')} ${uiAttribute('uiOpnames.omTeBekijken')}">${k.thumb ? `<img src="${esc(srcOf(k.thumb))}" alt="">` : icon(k.kind === 'video' ? 'video' : 'camera')}</button>`).join('');
}
async function openMark(rec: number, id: number) {
  const m = marks.get(rec);
  if (!m || m === 'loading') return;
  const mk = m.marks.find(x => x.id === id);
  if (!mk) return;
  await loadAlbum(mk.night);
  const a = albums.get(mk.night);
  if (!a || a === 'loading') return;
  const all = [...a.items, ...a.tray], i = all.findIndex(x => x.id === id);
  openLightbox(all, Math.max(0, i), mk.night);
}
/** The editor's card: the recording's clock, so photos land where they were taken. */
export function clockCardHtml(rec: number): string {
  const m = marks.get(rec);
  if (!m || m === 'loading') { if (!m) void loadMarks(rec); return `<div id="mClock" data-rec="${rec}" hidden></div>` }
  if (!m.clock?.editable) return '';
  const c = m.clock, src = c.src === 'start' ? uiText('uiOpnames.deKlokVanHetOpnameapparaat') : c.src === 'file_end' ? uiText('uiOpnames.deTijdVanHetBestand') : uiText('uiOpnames.hetMomentVanUploadenSchatting');
  const off = c.offset / 1000;
  return `<details class="re-card mclock" id="mClock" data-rec="${rec}"${load('akkoord.re.clock', false) ? ' open' : ''}><summary><h3>${icon('camera')} ${uiText('uiOpnames.fotoSOpDeTijdlijn')}</h3> <b class="small">${m.marks.length}</b></summary>
    <p class="small">${uiText('uiOpnames.deOpnameBegonOm')} <b>${esc(new Date(c.start).toLocaleTimeString('nl-NL'))}</b> (${off ? uiText('uiOpnames.volgensVerschoven', {src, off: `${off > 0 ? '+' : ''}${off}`}) : uiText('uiOpnames.volgensBron', {src})}${uiText('uiOpnames.staanDeFotoSTe')}</p>
    <div class="row">${[-60, -10, -1, 1, 10, 60].map(d => `<button class="sm" data-m="nudge" data-d="${d}">${d > 0 ? '+' : '−'}${Math.abs(d)} s</button>`).join('')}${off ? `<button class="sm" data-m="nudge" data-d="0">${uiText('venue.back')}</button>` : ''}</div>
  </details>`;
}
async function nudge(rec: number, d: number) {
  const m = marks.get(rec);
  if (!m || m === 'loading' || !m.clock) return;
  const offset = d === 0 ? 0 : m.clock.offset + d * 1000;
  const r = await api<Marks>('PUT', `/api/media/clock?recording=${rec}`, { offset });
  if (r.ok) { marks.set(rec, r.j); for (const f of markSubs) f(); const el = document.getElementById('mClock'); if (el) el.outerHTML = clockCardHtml(rec) }
}
/** A new recording: its device clock (the start of a browser recording, or a file's modification time = its end). */
// One recording's clock writes go out one after the other: the file time is sent at upload and the
// recorder's own start after /complete; on a slow network the first could land last and win.
const clockQueue = new Map<number, Promise<unknown>>();
export function setClock(rec: number, start: number, src: 'start' | 'file_end') {
  if (!(start > 0)) return;
  const next = (clockQueue.get(rec) ?? Promise.resolve()).then(() => api('PUT', `/api/media/clock?recording=${rec}`, { start, src }, true)).catch(() => {});
  clockQueue.set(rec, next);
  void next.then(() => { if (clockQueue.get(rec) === next) clockQueue.delete(rec) });
}

// ---------- input ----------
function albumOf(el: HTMLElement) { const k = el.closest<HTMLElement>('[data-night]')?.dataset.night ?? ''; const a = albums.get(k); return { key: k, a: a && a !== 'loading' ? a : null } }
async function shareIds(key: string, ids: number[]) {
  const r = await api<{ shared: number[]; refused: number[] }>('POST', '/api/media/share', { ids });
  if (!r.ok) { toast(uiText('uiLiedjes.delenLukteNiet'), 5000, 'shake'); return }
  const n = r.j.shared.length;
  toast(n ? uiText(n === 1 ? 'musicMsg.shared' : 'musicMsg.sharedFiles',{n}) : uiText('uiOpnames.nietsGedeeld'), 4000, n ? 'nod' : undefined);
  changed(key);
}
async function deleteIds(key: string, ids: number[]) {
  for (const id of ids) await api('DELETE', `/api/media/${id}`, undefined, true);
  changed(key);
}
function onClick(e: MouseEvent) {
  const t = e.target as HTMLElement;
  const mm = t.closest<HTMLElement>('[data-mm]');
  if (mm) { e.preventDefault(); e.stopPropagation(); void openMark(+mm.dataset.rec!, +mm.dataset.mm!); return }
  const pm = t.closest<HTMLElement>('[data-pubm]');
  if (pm) {
    const key = pm.closest<HTMLElement>('[data-night]')?.dataset.night ?? pm.dataset.night ?? '', al = albums.get(key);
    const thumbs = () => al && al !== 'loading' ? al.items.filter(it => it.kind === 'photo').map(it => ({ id: it.id, src: srcOf(it.src.t), label: `${uiText('set.photo')} ${uiText('uiAgenda.van')} ${it.uploaded_by || ''}, ${when(it.taken_at)}` })) : [];
    if (pubClick(pm, key, thumbs, nightLabel(key, true), () => { if (lb?.open && lbKey === key) drawLb() })) { e.preventDefault(); e.stopPropagation() }
    return;
  }
  const b = t.closest<HTMLElement>('[data-m]');
  if (!b || b.tagName === 'INPUT' || b.tagName === 'FORM') return;
  const m = b.dataset.m!, { key, a } = albumOf(b);
  switch (m) {
    case 'add': e.preventDefault(); e.stopPropagation(); pickFiles(b.dataset.night ?? key); break;
    case 'shot': e.preventDefault(); e.stopPropagation(); quickShot(b.dataset.night ?? key); break;
    case 'go': e.preventDefault(); e.stopPropagation(); nav(b.dataset.href!); break;
    case 'open': {
      if (!a) break;
      const id = +b.dataset.id!, inTray = a.tray.some(x => x.id === id), list = inTray ? a.tray : a.items;
      openLightbox(list, list.findIndex(x => x.id === id), key); break;
    }
    case 'share': if (a) void shareIds(key, a.tray.filter(it => it.state === 'ready' && !it.warn && !unsel.has(it.id)).map(it => it.id)); break;
    case 'traydel': if (a) { const ids = a.tray.filter(it => !unsel.has(it.id)).map(it => it.id); if (ids.length) arm(b, uiText('musicMsg.really',{n:ids.length}), () => void deleteIds(key, ids)) } break;
    case 'uptoggle': panelOpen = !panelOpen; drawPanel(); break;
    case 'upclose': ups.length = 0; drawPanel(); break;
    case 'lbclose': lb?.close(); break;
    case 'lbprev': step(-1); break;
    case 'lbnext': step(1); break;
    case 'lbmove': case 'lbsong': { const it = lbItems[lbAt]; lb?.close(); videoAction(it, b.dataset.m === 'lbmove' ? 'move' : 'song'); break }
    case 'lbshare': { const it = lbItems[lbAt]; void shareIds(lbKey, [it.id]).then(() => lb?.close()); break }
    case 'lbcover': { const it = lbItems[lbAt]; void api('PUT', `/api/media/night?night=${encodeURIComponent(lbKey)}`, { cover: it.id }).then(r => { if (r.ok) { albums.set(lbKey, r.j); drawAlbums(lbKey); drawLb(); void loadNights(true); toast('Omslag gekozen.', 3000, 'nod') } }); break }
    case 'retry': e.preventDefault(); e.stopPropagation(); void retryItem(+b.dataset.id!, key); break;
    case 'lbretry': { const it = lbItems[lbAt]; void retryItem(it.id, lbKey).then(() => lb?.close()); break }
    case 'lbdel': {
      const it = lbItems[lbAt];
      arm(b, it.mine ? uiText('setlist.really') : uiText('musicMsg.removeAll',{name:it.uploaded_by || uiText('musicMsg.uploader')}), () => void api('DELETE', `/api/media/${it.id}`).then(r => {
        if (!r.ok) { toast(uiText('uiLiedjes.verwijderenLukteNiet')); return }
        lbItems.splice(lbAt, 1); lbAt = Math.min(lbAt, lbItems.length - 1);
        if (lbItems.length) drawLb(); else lb?.close();
        changed(lbKey);
      }));
      break;
    }
    case 'nudge': { const c = b.closest<HTMLElement>('[data-rec]'); if (c) void nudge(+c.dataset.rec!, +b.dataset.d!); break }
  }
}
function onChange(e: Event) {
  const t = e.target as HTMLInputElement, m = t.dataset?.m;
  if (!m) return;
  const { key, a } = albumOf(t);
  if (m === 'pick') { if (t.checked) unsel.delete(+t.dataset.id!); else unsel.add(+t.dataset.id!); if (a) drawAlbums(key) }
  if (m === 'all' && a) { for (const it of a.tray) if (t.checked) unsel.delete(it.id); else unsel.add(it.id); drawAlbums(key) }
  if (m === 'aanhang') void api<Album>('PUT', `/api/media/night?night=${encodeURIComponent(t.dataset.night!)}`, { aanhang: t.checked }).then(r => { if (r.ok) { albums.set(t.dataset.night!, r.j); drawAlbums(t.dataset.night!) } });
}
function onSubmit(e: SubmitEvent) {
  const f = (e.target as HTMLElement).closest<HTMLFormElement>('form[data-m="nightform"]');
  if (!f) return;
  e.preventDefault();
  const day = (f.elements.namedItem('day') as HTMLInputElement).value, part = (f.elements.namedItem('part') as HTMLSelectElement).value;
  if (day) nav(`/opnames/album/${nightKey(day, part)}`);
}
// Drag and drop onto an album (desktop).
function onDrag(e: DragEvent) {
  const al = (e.target as HTMLElement).closest?.<HTMLElement>('.malb[data-night]');
  if (!al || !e.dataTransfer?.types.includes('Files')) return;
  e.preventDefault();
  al.classList.toggle('drop', e.type === 'dragover');
  if (e.type === 'drop') {
    const fs = [...e.dataTransfer.files].filter(f => /^(image|video)\//.test(f.type) || /\.(heic|heif|mov|mp4)$/i.test(f.name));
    if (fs.length) addFiles(fs, al.dataset.night!); else toast(uiText('uiOpnames.alleenFotoSEnVideo'));
  }
}

const MEDIA_CSS = `
.malb{margin:18px 0 8px;max-width:1400px;border-radius:12px;padding:2px 0 6px}
.malb.drop{outline:2px dashed var(--acc);outline-offset:4px;background:color-mix(in srgb,var(--acc) 6%,transparent)}
.malb-h{display:flex;flex-wrap:wrap;gap:6px 12px;align-items:center;margin:0 0 8px}.malb-h h3{margin:0;font-size:16px}.malb-h h3 .ic{vertical-align:-3px}
.malb-h .maanh{margin:0}
.mgrid{list-style:none;margin:0;padding:0;display:grid;grid-template-columns:repeat(auto-fill,minmax(132px,1fr));gap:6px}
.mtile{position:relative;aspect-ratio:1;border-radius:8px;overflow:hidden;background:var(--card)}
.videoExpiry.small{display:block;color:var(--warn);font-weight:600;line-height:1.35;overflow-wrap:anywhere}
.mtile:has(.videoExpiry){aspect-ratio:auto;align-self:start;min-width:0}
.mtile:has(.videoExpiry) .mth{height:auto;aspect-ratio:1}
.mtile .videoExpiry{padding:5px 6px}
.mlb-f .videoExpiry{color:#ffb99b}
.mth{all:unset;box-sizing:border-box;display:block;width:100%;height:100%;cursor:zoom-in;position:relative}
.mth:focus-visible{outline:3px solid var(--acc);outline-offset:-3px}
.mth img{width:100%;height:100%;object-fit:cover;display:block}
.mph{display:grid;place-items:center;width:100%;height:100%;color:var(--mut)}.mph .ic{width:34px;height:34px}
.mdur{position:absolute;left:6px;bottom:6px;font-size:12px;font-weight:700;color:#fff;background:#000a;border-radius:12px;padding:1px 7px 1px 4px;display:flex;gap:3px;align-items:center}.mdur .ic{width:12px;height:12px}
.mbusy{position:absolute;inset:auto 0 0 0;background:#000b;color:#fff;padding:4px 6px;line-height:1.25}
.mtile.busy img{opacity:.6}.mtile.mfail .mbusy{background:#a51d1de6}
.mretry{position:absolute;top:4px;left:4px;font-size:12px;padding:2px 8px;background:var(--card)}
.msel{position:absolute;top:4px;right:4px;margin:0;background:#fffd;border-radius:6px;padding:2px 4px;display:flex}
.msel input{width:20px;height:20px;margin:0}
.mtray{border:1px dashed var(--line);border-radius:12px;padding:8px;margin:0 0 12px;background:color-mix(in srgb,var(--card) 50%,transparent)}
.mtray-h{display:flex;flex-wrap:wrap;gap:6px 10px;align-items:center;margin:0 0 8px}.mtray-h .sp{flex:1}.mtray-h .chk{margin:0}
.mempty{color:var(--mut)}
.mchip{display:inline-flex;gap:4px;align-items:center;vertical-align:middle}
.mchip-c{gap:4px;padding-left:3px}.mchip-c .ic{width:14px;height:14px}.mchip-c img{width:30px;height:22px;object-fit:cover;border-radius:4px;display:block}
.rl-cover img{width:100%;height:100%;object-fit:cover;display:block}.rl-cover:has(img){background:var(--card)}
.mshot .ic{width:16px;height:16px}
.mchip-add{min-height:26px;padding:0 6px;gap:1px}.mchip-add .ic{width:15px;height:15px}.mchip-add b{font-size:12px}
.cvmedia{display:grid;grid-template-columns:repeat(4,minmax(0,64px));gap:4px;margin:6px 0 2px;position:relative;width:max-content;max-width:100%}
.cvmedia img{width:64px;height:48px;object-fit:cover;border-radius:6px;display:block}
.cvmedia span{position:absolute;right:4px;bottom:4px;background:#000a;color:#fff;font-size:11px;font-weight:700;border-radius:10px;padding:0 6px}
.mpage .mnight{gap:6px;margin-top:6px}.mothers-h{margin:24px 0 8px;font-size:15px}
.mothers{list-style:none;margin:0;padding:0;display:grid;grid-template-columns:repeat(auto-fill,minmax(220px,1fr));gap:8px}
.mothers a{display:flex;gap:8px;align-items:center;color:inherit;text-decoration:none;background:var(--card);border-radius:10px;padding:6px}
.mothers img,.mothers .mph{width:64px;height:48px;object-fit:cover;border-radius:6px;flex:none}
.mup{position:fixed;right:16px;bottom:16px;z-index:60;width:min(360px,calc(100vw - 32px));background:var(--bg);color:var(--ink);border:1px solid var(--line);border-radius:12px;box-shadow:0 8px 28px #0004;padding:8px 10px}
.mup-h{display:flex;gap:6px;align-items:center}.mup-h b{flex:1}
.mup ul{list-style:none;margin:6px 0 0;padding:0;max-height:40vh;overflow:auto;display:grid;gap:6px}
.mup li{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:2px 8px;font-size:13px}
.mupn{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.mups{grid-column:1/-1;color:var(--mut)}.mup li.fail .mups{color:#c33620}
.mupb{grid-column:1/-1;height:4px;border-radius:2px;background:var(--line);overflow:hidden}.mupb i{display:block;height:100%;background:var(--acc)}
.mup li.done .mupb i,.mup li.dup .mupb i{background:#2f9e44}
@media (max-width:700px){.mup{right:8px;left:8px;bottom:calc(64px + env(safe-area-inset-bottom));width:auto}.mgrid{grid-template-columns:repeat(3,minmax(0,1fr));gap:3px}.mtile{border-radius:4px}}
.mlb{position:fixed;inset:0;width:100vw;height:100dvh;max-width:none;max-height:none;margin:0;padding:0;border:0;background:#000;color:#fff;overflow:hidden;overscroll-behavior:contain}
.mlb::backdrop{background:#000}
.mlb:has(video[data-adaptive]) [data-low-copy]{display:none}
.mlb-stage{position:absolute;inset:0 0 64px 0;display:grid;place-items:center;touch-action:none;overflow:hidden}
.mlb-i{max-width:100%;max-height:100%;object-fit:contain;transition:transform .08s;cursor:zoom-in;user-select:none;-webkit-user-select:none}.mlb-i.zoomed{cursor:grab}
.mlb-v{max-width:100%;max-height:100%;background:#000}
.mlb-x,.mlb-nav{position:absolute;background:#0008;color:#fff;border:0;border-radius:50%;width:44px;height:44px;display:grid;place-items:center;padding:0}
.mlb-x{top:12px;right:12px}.mlb-nav{top:calc(50% - 54px)}.mlb-nav.prev{left:12px}.mlb-nav.next{right:12px}
.mlb-x:hover,.mlb-nav:hover{background:#000c}
.mlb-f{position:absolute;left:0;right:0;bottom:0;min-height:64px;display:flex;flex-wrap:wrap;gap:6px 12px;align-items:center;justify-content:space-between;padding:8px 14px calc(8px + env(safe-area-inset-bottom));background:#111}
.mlb[open]:has([data-kind=video]){display:grid;grid-template-rows:minmax(0,1fr) auto}
.mlb-stage[data-kind=video]{position:static;grid-template-rows:minmax(0,1fr);grid-template-columns:minmax(0,1fr)}
.mlb-stage[data-kind=video]~.mlb-f{position:static;max-height:48dvh;overflow:auto;overscroll-behavior:contain}
.mlb-f .small{color:#ccc}.mlb-a{display:flex;flex-wrap:wrap;gap:6px}
.mlb-files{flex-basis:100%}.mlb-files .rfiles{max-width:none;max-height:45vh;overflow:auto;border-color:#444}.mlb-files .rfiles-w{color:#aaa}
.mlb-a .btn,.mlb-a button{background:#2a2a2a;color:#fff;border-color:#444}.mlb-a .pri{background:var(--action);color:#fff}
.mlb a.btn{display:inline-flex;gap:4px;align-items:center;text-decoration:none;border:1px solid #444;border-radius:8px;padding:0 10px;min-height:32px;font-size:13px}
@media (max-width:700px){.mlb-nav{display:none}.mlb-stage{inset:0 0 96px 0}.mlb-f{min-height:96px}}
.rcl .mmk{position:absolute;top:2px;transform:translateX(-50%);height:24px;width:24px;padding:0;border:2px solid var(--bg);border-radius:6px;background:var(--card);overflow:hidden;display:grid;place-items:center;cursor:zoom-in;z-index:1}
.rcl .mmk img{width:100%;height:100%;object-fit:cover}.rcl .mmk .ic{width:14px;height:14px}
.rcl .mmk:hover{outline:2px solid var(--acc);z-index:3}
.mclock .row{gap:4px;flex-wrap:wrap}
`;

export function initMedia() {
  if (document.getElementById('mediaCss')) return;
  document.head.append(Object.assign(document.createElement('style'), { id: 'mediaCss', textContent: MEDIA_CSS + PUB_CSS }));
  bindPublic(key => { drawAlbums(key); if (lb?.open && lbKey === key) drawLb() });
  bindFilesPanels();
  document.addEventListener('click', onClick, true);
  document.addEventListener('change', onChange);
  document.addEventListener('submit', onSubmit);
  for (const t of ['dragover', 'dragleave', 'drop'] as const) document.addEventListener(t, onDrag);
  document.addEventListener('toggle', e => { const d = e.target as HTMLElement; if (d.id === 'mClock') store('akkoord.re.clock', (d as HTMLDetailsElement).open) }, true);
  onLive(e => {
    if (e.type === 'job' && e.topic === 'media' && e.data) { workChanged(e.data as Work & { media: number }); return }
    if (e.type !== 'changed' || e.topic !== 'media') return;
    if (e.path === '/api/media/marks') { marks.clear(); for (const f of markSubs) f(); return }
    const k = /night=([\w-]+)/.exec(e.path ?? '')?.[1];
    changed(k);
    marks.clear(); for (const f of markSubs) f();
  });
  on('me', () => { albums.clear(); forgetPubs(); marks.clear(); nights = null; ups.length = 0; drawPanel() });
  // Uploads interrupted by a reload: say how to continue (the same file picks up where it stopped).
  const p = pend();
  if (p.length) setTimeout(() => toast(tn('uiOpnames.uploadsOnderbroken', p.length), 8000), 3000);
}
