// Opnames: session recordings of rehearsals and gigs. Upload a recorder's file
// for a date (chunked and resumable), let the browser propose chapters (the
// songs) and skips (the talking in between), adjust them on the waveform,
// publish, and the band listens with the talk skipped. Chapters can be linked
// to the setlist's songs; a song's Meer panel lists its takes.
//
// Everything stays inside the band: the audio is only served to members, never
// through share links. Drafts are visible to the whole band with a "Concept"
// badge (anyone can finish the edit); unfinished uploads only to the uploader.

import { $, esc, api, app, toast, arm, clientId, load, store } from './core.ts';
import { icon } from './icons.ts';
import { onLive } from './live.ts';
import {
  classify, propose, peaks as toPeaks, regions as toRegions, rescale, skipTarget, chapterAt, stepChapter, tidy, splitAt, mergeNext,
  addSpan, assignSetlist, type Chapter, type Span, type Region,
} from '../music/segment.ts';
import { analyzeBytes, fileBytes, urlBytes, type ByteSource } from './recdecode.ts';

type State = 'uploading' | 'draft' | 'published';
interface Rec {
  id: number; name: string; day: string; part: string; event?: number; event_kind?: string; setlist?: number; own_setlist?: number; setlist_name?: string;
  uploader: number; uploaded_by: string; ext: string; type: string; size: number; received: number; state: State; duration: number;
  chapters: Chapter[]; skips: Span[]; peaks?: number[]; rev: number; created_at: number; updated_at: number;
}
interface SongInfo { id: number; title: string; artist: string }
interface SetInfo { id: number; name: string; date: string; items: { song?: number; break?: boolean }[] }
interface EvInfo { id: number; day: string; part: string; kind: string; start: string; place: string; setlist?: number; setlist_name?: string }
interface Up { id: number; file: File; url: string; sent: number; err: string; done: boolean; failed: boolean }
interface An { frac: number; state: 'run' | 'done' | 'err'; msg: string; replace: boolean; result?: { chapters: Chapter[]; skips: Span[]; peaks: number[]; duration: number; regions: Region[] } }

const CHUNK = 16 << 20; // well under Cloudflare's request cap and the server's 32 MB
const PEND = 'akkoord.rec.pending';
const ACCEPT = 'audio/*,.mp3,.m4a,.aac,.wav,.flac,.ogg,.oga,.opus,.webm';
const PARTS: Record<string, string> = { middag: 'Middag', avond: 'Avond' };
const KIND: Record<string, string> = { repetitie: 'Repetitie', optreden: 'Optreden' };

let list: Rec[] = [], listAt = 0;
let cur: Rec | null = null;
let songs: SongInfo[] = [];
let sets: SetInfo[] = [];
const dayEvents = new Map<string, EvInfo[]>();
let editing = false;
let newForm: { day: string; file: File | null } | null = null;
let playAll = load('akkoord.rec.all', false);
let speed = load('akkoord.rec.speed', 1);
let zoom = 1, viewStart = 0;
let saveT = 0, saving = false, dirty = false, peaksDirty = false;
const ups = new Map<number, Up>();
const analyses = new Map<number, An>();
const regionsOf = new Map<number, Region[]>();
let au: HTMLAudioElement;
let raf = 0;

// ---------- small helpers ----------
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
const me = () => app.me?.id ?? 0;
const active = () => $('vRec').classList.contains('active');
export function clock(s: number): string {
  s = Math.max(0, Math.floor(s));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), x = String(s % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${x}` : `${m}:${x}`;
}
const fmtDay = (d: string, o: Intl.DateTimeFormatOptions = { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }) =>
  d ? new Date(d + 'T12:00').toLocaleDateString('nl-NL', o) : '';
const fmtBytes = (n: number) => n >= 1 << 30 ? (n / (1 << 30)).toFixed(1).replace('.', ',') + ' GB' : Math.max(1, Math.round(n / (1 << 20))) + ' MB';
const isoDay = (t: number) => { const d = new Date(t); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` };
const songTitle = (id?: number) => songs.find(s => s.id === id)?.title ?? '';
const audioUrl = (id: number) => `/api/recordings/${id}/audio`;
const dur = () => cur ? (cur.duration || (Number.isFinite(au?.duration) ? au.duration : 0)) : 0;
const pend = (): { id: number; name: string; size: number; modified: number }[] => load(PEND, []);
const setPend = (p: ReturnType<typeof pend>) => store(PEND, p);
const recTitle = (r: Rec) => r.name || `Opname ${fmtDay(r.day, { day: 'numeric', month: 'short' })}`;

// ---------- data ----------
async function refresh() {
  if (!app.me) { list = []; return }
  const [r, s, l] = await Promise.all([api<Rec[]>('GET', '/api/recordings'), api<SongInfo[]>('GET', '/api/songs'), api<SetInfo[]>('GET', '/api/setlists')]);
  if (r.ok) { list = r.j; listAt = Date.now() }
  if (s.ok) songs = [...s.j].sort((a, b) => a.title.localeCompare(b.title, 'nl'));
  if (l.ok) sets = l.j;
}
async function listCached(): Promise<Rec[]> {
  if (Date.now() - listAt > 20000 && app.me) { const r = await api<Rec[]>('GET', '/api/recordings'); if (r.ok) { list = r.j; listAt = Date.now() } }
  return list;
}
async function eventsOn(day: string): Promise<EvInfo[]> {
  if (!day) return [];
  if (!dayEvents.has(day)) {
    const r = await api<{ events: EvInfo[] }>('GET', `/api/planner?from=${day}&to=${day}`);
    dayEvents.set(day, r.ok ? r.j.events : []);
  }
  return dayEvents.get(day)!;
}
function mediaDuration(url: string): Promise<number> {
  return new Promise(res => {
    const a = document.createElement('audio'), t = setTimeout(() => res(0), 20000);
    a.preload = 'metadata';
    a.onloadedmetadata = () => { clearTimeout(t); res(Number.isFinite(a.duration) ? a.duration : 0); a.removeAttribute('src'); a.load() };
    a.onerror = () => { clearTimeout(t); res(0) };
    a.src = url;
  });
}

// ---------- saving ----------
function bodyOf(r: Rec, withPeaks: boolean) {
  return {
    name: r.name, day: r.day, part: r.part, event: r.event ?? 0, setlist: r.own_setlist ?? 0, state: r.state === 'uploading' ? 'draft' : r.state,
    duration: r.duration, chapters: r.chapters, skips: r.skips, rev: r.rev, ...(withPeaks && r.peaks ? { peaks: r.peaks } : {}),
  };
}
async function saveRec(r: Rec, withPeaks: boolean): Promise<boolean> {
  const res = await api<any>('PUT', `/api/recordings/${r.id}`, bodyOf(r, withPeaks));
  if (res.ok) {
    const peaks = r.peaks;
    Object.assign(r, res.j);
    r.peaks = res.j.peaks?.length ? res.j.peaks : peaks;
    const i = list.findIndex(x => x.id === r.id);
    if (i >= 0) list[i] = { ...r, peaks: undefined };
    return true;
  }
  if (res.status === 409 && res.j?.current) {
    Object.assign(r, res.j.current);
    toast('Iemand anders paste deze opname intussen aan; je ziet nu de nieuwste versie.', 6000);
    return true;
  }
  return false;
}
function queueSave() {
  dirty = true; clearTimeout(saveT); saveT = window.setTimeout(save, 700);
  const s = document.getElementById('rState'); if (s) s.textContent = 'Niet opgeslagen…';
}
async function save() {
  if (!cur || cur.state === 'uploading') return;
  if (saving) { dirty = true; clearTimeout(saveT); saveT = window.setTimeout(save, 300); return }
  const c = cur;
  saving = true; dirty = false;
  const ok = await saveRec(c, peaksDirty);
  saving = false;
  if (ok) peaksDirty = false;
  else { dirty = true; saveT = window.setTimeout(save, 5000) }
  const s = document.getElementById('rState'); if (s) s.textContent = ok ? 'Opgeslagen.' : 'Offline? Ik probeer het zo opnieuw.';
  drawList();
  if (ok && cur === c && !dragging) drawMain();
}

// ---------- upload ----------
async function startUpload(file: File, meta: { name: string; day: string; part: string; event: number; setlist: number }) {
  const r = await api<any>('POST', '/api/recordings', { ...meta, size: file.size, type: file.type });
  if (!r.ok) {
    toast(r.status === 413 ? `Dit bestand is te groot (maximaal ${fmtBytes(r.j?.max ?? 0)}).` : r.status === 507 ? 'Er is niet genoeg ruimte op de server.' : 'Toevoegen lukte niet.', 7000, 'shake');
    return;
  }
  const rec: Rec = r.j;
  list.unshift(rec); listAt = Date.now();
  setPend([...pend().filter(p => p.id !== rec.id), { id: rec.id, name: file.name, size: file.size, modified: file.lastModified }]);
  newForm = null;
  begin(rec, file);
  await openRec(rec.id);
}

function begin(rec: Rec, file: File) {
  const u: Up = { id: rec.id, file, url: URL.createObjectURL(file), sent: rec.received, err: '', done: false, failed: false };
  ups.set(rec.id, u);
  pump(u);
  analyse(rec.id, fileBytes(file), u.url, false);
}

async function pump(u: Up) {
  let wait = 2000, stuck = 0;
  while (!u.failed && u.sent < u.file.size) {
    const from = u.sent, end = Math.min(u.file.size, from + CHUNK);
    let res: Response | null = null, j: any = null;
    try {
      res = await fetch(`/api/recordings/${u.id}/chunk?offset=${from}`, {
        method: 'PUT', credentials: 'same-origin', body: u.file.slice(from, end),
        headers: { 'X-Akkoord': '1', 'X-Akkoord-Client': clientId, 'Content-Type': 'application/octet-stream' },
      });
      j = await res.json().catch(() => null);
    } catch { res = null }
    if (u.failed) return; // thrown away meanwhile
    if (res && typeof j?.received === 'number' && (res.ok || res.status === 409 || res.status === 413)) {
      if (res.status === 409 && j.error === 'complete') { u.sent = u.file.size; break }
      stuck = j.received > from ? 0 : stuck + 1;
      if (stuck > 3) { fail(u, 'De server neemt het bestand niet aan.'); return }
      u.sent = j.received; u.err = ''; wait = 2000;
      upProgress(u);
      continue;
    }
    if (res && res.status === 415) { fail(u, 'Dit is geen geluidsbestand dat Akkoord kent (mp3, m4a, wav, flac, ogg of webm).'); return }
    if (res && res.status === 507) { fail(u, 'Er is niet genoeg ruimte op de server.'); return }
    if (res && (res.status === 404 || res.status === 403 || res.status === 401)) { fail(u, 'Deze upload bestaat niet meer.'); return }
    u.err = 'Geen verbinding, ik probeer het zo opnieuw…'; upProgress(u);
    await sleep(wait); wait = Math.min(30000, wait * 2);
  }
  for (let wait2 = 2000; ; wait2 = Math.min(30000, wait2 * 2)) {
    if (u.failed) return;
    const r = await api<Rec>('POST', `/api/recordings/${u.id}/complete`, undefined, true);
    if (u.failed) return;
    if (r.ok) {
      u.done = true; u.err = '';
      setPend(pend().filter(p => p.id !== u.id));
      const i = list.findIndex(x => x.id === u.id);
      if (i >= 0) list[i] = r.j;
      if (cur?.id === u.id) { cur = { ...r.j, peaks: cur.peaks }; editing = true }
      await applyAnalysis(u.id);
      drawList(); if (cur?.id === u.id) drawMain();
      toast('Opname geüpload.', 4000, 'nod');
      return;
    }
    if (r.status === 404 || r.status === 403) { fail(u, 'Deze upload bestaat niet meer.'); return }
    u.err = 'Afronden lukte nog niet, ik probeer het zo opnieuw…'; upProgress(u);
    await sleep(wait2);
  }
}
function fail(u: Up, msg: string) {
  u.err = msg; u.failed = true;
  if (msg.startsWith('Dit is geen') || msg.startsWith('Deze upload')) {
    setPend(pend().filter(p => p.id !== u.id));
    list = list.filter(r => r.id !== u.id);
    if (cur?.id === u.id) cur = null;
    toast(msg, 8000, 'shake');
    drawList(); drawMain();
    return;
  }
  upProgress(u);
}
function upProgress(u: Up) {
  const pct = Math.floor((u.sent / u.file.size) * 100);
  const bar = document.getElementById('rUpBar'), txt = document.getElementById('rUpTxt');
  if (bar && cur?.id === u.id) { bar.style.width = pct + '%'; txt!.textContent = u.err || `Uploaden: ${pct}% (${fmtBytes(u.sent)} van ${fmtBytes(u.file.size)})` }
  const li = document.querySelector(`#rList [data-id="${u.id}"] .rbadge`);
  if (li) li.textContent = u.failed ? 'Mislukt' : `${pct}%`;
}

// ---------- analysis ----------
async function analyse(id: number, src: ByteSource, mediaUrl: string, replace: boolean) {
  const a: An = { frac: 0, state: 'run', msg: '', replace };
  analyses.set(id, a);
  anProgress(id);
  try {
    const [real, res] = await Promise.all([mediaDuration(mediaUrl), analyzeBytes(src, f => { a.frac = f; anProgress(id) })]);
    const labels = classify(res), d = real || res.duration, k = real ? real / res.duration : 1;
    const p = propose(labels, res.duration);
    a.result = {
      chapters: rescale(p.chapters, k, d), skips: rescale(p.skips, k, d), peaks: toPeaks(res, 4000), duration: Math.round(d * 1000) / 1000,
      regions: rescale(toRegions(labels), k, d),
    };
    a.state = 'done';
  } catch (e) {
    a.state = 'err';
    a.msg = (e as Error).message === 'too large'
      ? 'Dit bestand is te groot om in de browser te analyseren. Zet de hoofdstukken met de hand.'
      : 'Deze browser kan dit bestand niet analyseren. Zet de hoofdstukken met de hand.';
    const d = await mediaDuration(mediaUrl);
    if (d) a.result = { chapters: [], skips: [], peaks: [], duration: d, regions: [] };
  }
  anProgress(id);
  await applyAnalysis(id);
}
function anProgress(id: number) {
  const a = analyses.get(id), el = document.getElementById('rAnTxt'), bar = document.getElementById('rAnBar');
  if (!a || !el || cur?.id !== id) return;
  el.textContent = a.state === 'run' ? `Analyseren: ${Math.floor(a.frac * 100)}%` : a.state === 'done' ? 'Analyse klaar.' : a.msg;
  if (bar) bar.style.width = Math.floor((a.state === 'run' ? a.frac : 1) * 100) + '%';
}
/** Put the analysis into the recording, once both it and the upload are done. */
async function applyAnalysis(id: number) {
  const a = analyses.get(id);
  if (!a || a.state === 'run' || !a.result) return;
  let r = cur?.id === id ? cur : null;
  if (!r) { const g = await api<Rec>('GET', `/api/recordings/${id}`); if (!g.ok) return; r = g.j }
  if (r.state === 'uploading') return; // the upload's completion calls again
  analyses.delete(id);
  const res = a.result;
  regionsOf.set(id, res.regions);
  r.duration = res.duration;
  if (res.peaks.length) r.peaks = res.peaks;
  if (a.replace || (!r.chapters.length && !r.skips.length)) { r.chapters = res.chapters; r.skips = res.skips }
  const n = r.chapters.length;
  if (a.state === 'err') toast(a.msg, 8000, 'shake');
  else toast(n ? `${n} ${n === 1 ? 'nummer' : 'nummers'} gevonden. Controleer de hoofdstukken en publiceer.` : 'Geen nummers gevonden. Zet de hoofdstukken met de hand.', 7000, n ? 'nod' : undefined);
  if (cur === r) { peaksDirty = true; editing = true; await save() }
  else await saveRec(r, true);
}

// ---------- list ----------
function badge(r: Rec): string {
  if (r.state === 'uploading') { const u = ups.get(r.id); return `<span class="rbadge">${u ? (u.failed ? 'Mislukt' : Math.floor((u.sent / u.file.size) * 100) + '%') : 'Onderbroken'}</span>` }
  return r.state === 'draft' ? '<span class="rbadge">Concept</span>' : '';
}
function drawList() {
  const el = document.getElementById('rList');
  if (!el) return;
  el.innerHTML = app.me
    ? (list.length ? `<ul>${list.map(r => `<li><button data-id="${r.id}" class="${cur?.id === r.id ? 'cur' : ''}"><b>${esc(recTitle(r))}${badge(r)}</b><span class="small">${esc([fmtDay(r.day), PARTS[r.part]?.toLowerCase(), r.duration ? clock(r.duration) : '', r.chapters.length ? `${r.chapters.length} nrs` : ''].filter(Boolean).join(' · '))}</span></button></li>`).join('')}</ul>`
      : '<p class="small pad">Nog geen opnames.</p>')
    : '<p class="small pad">Opnames zijn van de band. Meld je aan met een uitnodiging (Band).</p>';
  $('rNew').hidden = !app.me;
}

// ---------- main pane ----------
function emptyHtml() {
  return `<div class="lempty"><akkoord-mascot follow></akkoord-mascot><p>${app.me ? 'Kies een opname of voeg er een toe.' : 'Opnames zijn van de band.'}</p></div>`;
}
function eventOptions(evs: EvInfo[], sel?: number) {
  return `<option value="0">Geen afspraak</option>${evs.map(e => `<option value="${e.id}"${sel === e.id ? ' selected' : ''}>${esc([KIND[e.kind] ?? e.kind, PARTS[e.part]?.toLowerCase(), e.start, e.place].filter(Boolean).join(' · '))}</option>`).join('')}`;
}
function setOptions(sel?: number, label = 'Geen setlijst') {
  return `<option value="0">${label}</option>${sets.map(s => `<option value="${s.id}"${sel === s.id ? ' selected' : ''}>${esc(s.name || 'Naamloos')}${s.date ? ' · ' + esc(s.date) : ''}</option>`).join('')}`;
}
function formHtml() {
  const f = newForm!, p = pend().filter(x => list.some(r => r.id === x.id && r.state === 'uploading' && !ups.has(r.id)));
  return `<form class="rform" id="rForm">
    <h2>Opname toevoegen</h2>
    <p class="small">Een opname van een repetitie of optreden (mp3, m4a, wav, flac, ogg). Hij blijft binnen de band. Na het uploaden stelt Akkoord hoofdstukken voor: de nummers, en wat er overgeslagen kan worden (praten, stilte).</p>
    ${p.length ? `<p class="rnote">${icon('warn')} Onderbroken: ${p.map(x => `<b>${esc(x.name)}</b>`).join(', ')}. Kies hetzelfde bestand om verder te gaan.</p>` : ''}
    <label class="rpick"><input type="file" id="rFile" accept="${ACCEPT}"><span>${icon('upload')} ${f.file ? esc(f.file.name) + ' · ' + fmtBytes(f.file.size) : 'Kies een bestand'}</span></label>
    <input name="name" maxlength="120" placeholder="Naam, bv. Repetitie oefenruimte" aria-label="Naam" value="${esc(f.file ? f.file.name.replace(/\.[^.]+$/, '') : '')}">
    <div class="row">
      <input type="date" name="day" value="${esc(f.day)}" aria-label="Datum" required>
      <select name="part" aria-label="Dagdeel"><option value="">Dagdeel</option><option value="middag">Middag</option><option value="avond">Avond</option></select>
      <select name="event" aria-label="Afspraak in de planner"><option value="0">Geen afspraak</option></select>
      <select name="setlist" aria-label="Setlijst" data-tip="De setlijst die gespeeld werd: de hoofdstukken krijgen de liedjes in deze volgorde">${setOptions(undefined, 'Setlijst (of die van de afspraak)')}</select>
    </div>
    <div class="row"><button class="pri" type="submit"${f.file ? '' : ' disabled'}>${icon('upload')} Uploaden</button><button type="button" data-a="cancel">Annuleren</button></div>
  </form>`;
}
async function fillFormEvents() {
  const f = document.getElementById('rForm') as HTMLFormElement | null;
  if (!f) return;
  const day = (f.elements.namedItem('day') as HTMLInputElement).value, evs = await eventsOn(day);
  const sel = f.elements.namedItem('event') as HTMLSelectElement;
  sel.innerHTML = eventOptions(evs, evs.length === 1 ? evs[0].id : undefined);
  if (evs.length === 1 && evs[0].part) (f.elements.namedItem('part') as HTMLSelectElement).value = evs[0].part;
}

function uploadingHtml(r: Rec) {
  const u = ups.get(r.id), a = analyses.get(r.id);
  if (!u) {
    return `<div class="rform"><h2>${esc(recTitle(r))}</h2>
      <p>De upload is onderbroken bij ${Math.floor((r.received / r.size) * 100)}% (${fmtBytes(r.received)} van ${fmtBytes(r.size)}).</p>
      <p class="small">Kies hetzelfde bestand opnieuw om verder te gaan; wat al binnen is, wordt niet opnieuw verstuurd.</p>
      <label class="rpick"><input type="file" id="rResume" accept="${ACCEPT}"><span>${icon('upload')} Bestand kiezen</span></label>
      <div class="row"><button data-a="del">Upload weggooien</button></div></div>`;
  }
  return `<div class="rform"><h2>${esc(recTitle(r))}</h2>
    <div class="rprog"><i id="rUpBar" style="width:${Math.floor((u.sent / u.file.size) * 100)}%"></i></div><p class="small" id="rUpTxt"></p>
    <div class="rprog an"><i id="rAnBar" style="width:${Math.floor((a?.frac ?? 1) * 100)}%"></i></div><p class="small" id="rAnTxt">${a ? '' : 'Analyse klaar.'}</p>
    <p class="small">Laat deze pagina open tot de upload klaar is. Valt de verbinding weg, dan gaat hij vanzelf verder; na herladen kies je het bestand opnieuw.</p>
    <div class="row"><button data-a="del">Upload stoppen en weggooien</button></div></div>`;
}

function chapterRow(c: Chapter, i: number, now: number) {
  const playing = chapterAt(now, cur!.chapters) === i;
  const song = c.song ? songs.find(s => s.id === c.song) : null;
  if (!editing) {
    return `<li data-i="${i}" class="${playing ? 'now' : ''}"><button class="sm" data-a="cplay" aria-label="Afspelen vanaf hier">${icon('play')}</button>
      <span class="n">${i + 1}</span><span class="rt"><b>${esc(c.title || 'Naamloos')}</b>${song ? ` <a href="/liedjes/${song.id}" class="small">liedje</a>` : c.song ? ' <span class="small">verwijderd liedje</span>' : ''}</span>
      <span class="small rtime">${clock(c.start)} · ${clock(c.end - c.start)}</span></li>`;
  }
  return `<li data-i="${i}" class="ed${playing ? ' now' : ''}"><button class="sm" data-a="cplay" aria-label="Afspelen vanaf hier">${icon('play')}</button>
    <span class="n">${i + 1}</span>
    <input data-f="title" value="${esc(c.title)}" aria-label="Titel" maxlength="120">
    <select data-f="song" aria-label="Liedje"><option value="0">Geen liedje</option>${songs.map(s => `<option value="${s.id}"${c.song === s.id ? ' selected' : ''}>${esc(s.title || 'Naamloos')}</option>`).join('')}</select>
    <span class="small rtime">${clock(c.start)}–${clock(c.end)}</span>
    <span class="rbtns">
      <button class="sm" data-a="cstart" aria-label="Begin op de afspeelpositie" data-tip="Begin = afspeelpositie">${icon('start')}</button>
      <button class="sm" data-a="cend" aria-label="Eind op de afspeelpositie" data-tip="Eind = afspeelpositie">${icon('end')}</button>
      <button class="sm" data-a="csplit" aria-label="Splitsen" data-tip="Splitsen op de afspeelpositie">${icon('scissors')}</button>
      ${i < cur!.chapters.length - 1 ? `<button class="sm" data-a="cmerge" aria-label="Samenvoegen met volgende" data-tip="Samenvoegen met het volgende hoofdstuk">${icon('merge')}</button>` : ''}
      <button class="sm" data-a="cskip" aria-label="Overslaan" data-tip="Geen nummer: dit stuk overslaan bij afspelen">${icon('hop')}</button>
      <button class="sm rm" data-a="cdel" aria-label="Hoofdstuk weghalen" data-tip="Hoofdstuk weghalen (het geluid blijft)">${icon('x')}</button>
    </span></li>`;
}

function playerHtml(r: Rec) {
  const now = au.currentTime || 0;
  const setLabel = r.setlist ? `<a href="/setlijsten/${r.setlist}">${esc(r.setlist_name || 'setlijst')}</a>` : '';
  const meta = [fmtDay(r.day, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }), PARTS[r.part]?.toLowerCase(),
    r.event_kind ? `<a href="/planner/${r.day.slice(0, 7)}">${esc(KIND[r.event_kind] ?? r.event_kind)}</a>` : '', setLabel,
    r.duration ? clock(r.duration) : '', r.uploaded_by ? `door ${esc(r.uploaded_by)}` : ''].filter(Boolean);
  const evs = dayEvents.get(r.day) ?? [];
  return `
    <div class="rhead">
      ${editing ? `<input id="rName" class="lname" value="${esc(r.name)}" placeholder="Naam van de opname" aria-label="Naam" maxlength="120">` : `<h2>${esc(recTitle(r))}${r.state === 'draft' ? ' <span class="rbadge">Concept</span>' : ''}</h2>`}
      <p class="small">${meta.map(m => m.startsWith('<') ? m : esc(m)).join(' · ')}</p>
      ${editing ? `<div class="row">
        <input type="date" id="rDay" value="${esc(r.day)}" aria-label="Datum">
        <select id="rPart" aria-label="Dagdeel"><option value="">Dagdeel</option>${Object.entries(PARTS).map(([k, v]) => `<option value="${k}"${r.part === k ? ' selected' : ''}>${v}</option>`).join('')}</select>
        <select id="rEvent" aria-label="Afspraak">${eventOptions(evs, r.event)}</select>
        <select id="rSet" aria-label="Setlijst">${setOptions(r.own_setlist, r.event && r.setlist && !r.own_setlist ? 'Setlijst van de afspraak' : 'Geen setlijst')}</select>
      </div>` : ''}
      <div class="row">
        ${r.state === 'draft' ? `<button class="pri" data-a="publish" data-tip="Iedereen in de band ziet de opname zonder concept-label">${icon('check')} Publiceren</button>` : ''}
        <button data-a="edit" aria-pressed="${editing}">${editing ? 'Klaar met bewerken' : `${icon('pencil')} Bewerken`}</button>
        ${editing ? `<button data-a="reanalyse" data-tip="Opnieuw laten voorstellen (vervangt de hoofdstukken en wat er overgeslagen wordt)">Opnieuw voorstellen</button>
          ${r.state === 'published' ? '<button data-a="unpublish">Terug naar concept</button>' : ''}
          <button data-a="del">Verwijderen</button>` : ''}
        <span class="small" id="rState">${dirty ? 'Niet opgeslagen…' : ''}</span>
      </div>
      <p class="small" id="rAnTxt"></p>
    </div>
    <div class="rwave"><canvas id="rCanvas" aria-label="Golfvorm: tik om te spoelen${editing ? ', sleep een rand om een hoofdstuk of overgeslagen stuk aan te passen' : ''}"></canvas></div>
    <div class="rtrans">
      <button data-a="prev" aria-label="Vorig hoofdstuk" data-tip="Vorig hoofdstuk (Shift + ←)">${icon('prev')}</button>
      <button class="pri" data-a="play" id="rPlay" aria-label="Afspelen of pauzeren" data-tip="Afspelen / pauze (spatie)">${icon(au.paused ? 'play' : 'pause')}</button>
      <button data-a="next" aria-label="Volgend hoofdstuk" data-tip="Volgend hoofdstuk (Shift + →)">${icon('next')}</button>
      <b id="rTime" class="rtime">${clock(now)} / ${clock(dur())}</b>
      <span id="rNow" class="small"></span>
      <span class="sp"></span>
      <label class="small" data-tip="Afspeelsnelheid (de toonhoogte blijft gelijk)">Snelheid <select id="rSpeed">${[0.5, 0.75, 1, 1.25, 1.5].map(v => `<option value="${v}"${speed === v ? ' selected' : ''}>${String(v).replace('.', ',')}×</option>`).join('')}</select></label>
      <label class="chk small" data-tip="Ook de overgeslagen stukken (praten, stilte) afspelen"><input type="checkbox" id="rAll"${playAll ? ' checked' : ''}> Alles afspelen</label>
      <span class="seg"><button data-a="zout" aria-label="Uitzoomen">−</button><button data-a="zin" aria-label="Inzoomen" data-tip="Inzoomen rond de afspeelpositie">+</button></span>
    </div>
    ${editing ? `<div class="row redit">
      <button class="sm" data-a="addch" data-tip="Een hoofdstuk vanaf de afspeelpositie">${icon('plus')} Hoofdstuk hier</button>
      <button class="sm" data-a="addsk" data-tip="30 seconden overslaan vanaf de afspeelpositie (sleep de randen om aan te passen)">${icon('hop')} Overslaan vanaf hier</button>
      ${r.setlist ? `<button class="sm" data-a="assign" data-tip="De hoofdstukken krijgen de liedjes van de setlijst, in volgorde (pauzes overgeslagen)">${icon('link')} Liedjes uit de setlijst</button>` : ''}
    </div>` : ''}
    <h3>Hoofdstukken</h3>
    <ol class="rchaps" id="rChaps">${r.chapters.map((c, i) => chapterRow(c, i, now)).join('') || `<li class="small pad">${editing ? 'Nog geen hoofdstukken. Speel af en zet ze met “Hoofdstuk hier”, of laat ze opnieuw voorstellen.' : 'Geen hoofdstukken.'}</li>`}</ol>
    ${editing ? `<h3>Overgeslagen <span class="small">${r.skips.length ? clock(r.skips.reduce((a, s) => a + s.end - s.start, 0)) : ''}</span></h3>
      <ul class="rskips">${r.skips.map((s, i) => `<li data-i="${i}"><span class="rtime">${clock(s.start)}–${clock(s.end)}</span><span class="small">${clock(s.end - s.start)}</span>
        <button class="sm" data-a="splay" data-tip="Dit stuk beluisteren (zet Alles afspelen aan)">${icon('listen')} Luisteren</button>
        <button class="sm" data-a="sdel" data-tip="Niet meer overslaan">Toch afspelen</button></li>`).join('') || '<li class="small">Niets.</li>'}</ul>` : ''}`;
}

function drawMain() {
  const m = document.getElementById('rMain');
  if (!m) return;
  $('vRec').classList.toggle('has-rec', !!(cur || newForm));
  if (newForm) { m.innerHTML = formHtml(); fillFormEvents(); return }
  if (!cur) { m.innerHTML = emptyHtml(); return }
  if (cur.state === 'uploading') { m.innerHTML = uploadingHtml(cur); const u = ups.get(cur.id); if (u) upProgress(u); anProgress(cur.id); return }
  m.innerHTML = playerHtml(cur);
  anProgress(cur.id);
  setupCanvas();
  if (editing && !dayEvents.has(cur.day)) eventsOn(cur.day).then(() => { if (editing && !dirty && cur) { const s = document.getElementById('rEvent'); if (s) s.innerHTML = eventOptions(dayEvents.get(cur.day) ?? [], cur.event) } });
}

export async function openRec(id: number | null, push = true, t?: number) {
  if (dirty) await save();
  newForm = null;
  if (id === null) { cur = null }
  else {
    const r = await api<Rec>('GET', `/api/recordings/${id}`);
    cur = r.ok ? r.j : null;
    if (cur && !cur.peaks?.length) cur.peaks = undefined;
  }
  if (cur?.id !== +(au.dataset.id ?? 0)) {
    au.pause();
    const u = cur ? ups.get(cur.id) : undefined;
    if (cur && (u || cur.state !== 'uploading')) { au.src = u ? u.url : audioUrl(cur.id); au.dataset.id = String(cur.id) }
    else { au.removeAttribute('src'); delete au.dataset.id }
    au.load();
    zoom = 1; viewStart = 0;
  }
  editing = !!cur && cur.state === 'draft';
  if (t !== undefined && Number.isFinite(t)) seek(t);
  if (push) history.pushState(null, '', cur ? `/opnames/${cur.id}` : '/opnames');
  document.title = `${cur ? recTitle(cur) : 'Opnames'} · Akkoord`;
  drawList(); drawMain();
}

// ---------- playback ----------
function seek(t: number) {
  const d = dur();
  t = Math.max(0, d ? Math.min(t, d) : t);
  if (au.readyState >= 1) au.currentTime = t;
  else au.addEventListener('loadedmetadata', () => { au.currentTime = t }, { once: true });
  tick();
}
function toggle() {
  if (!cur || !au.src) return;
  if (au.paused) {
    if (!playAll) { const k = skipTarget(au.currentTime, cur.skips); if (k !== null) au.currentTime = k }
    au.playbackRate = speed;
    au.play().catch(() => toast('Afspelen lukte niet.'));
  } else au.pause();
}
function stepCh(dir: 1 | -1) {
  if (!cur) return;
  const i = stepChapter(au.currentTime, cur.chapters, dir);
  if (i >= 0) seek(cur.chapters[i].start);
  else if (dir > 0) toast('Dit is het laatste hoofdstuk.');
}
/** Keep playback out of the skips; update time, chapter and playhead. */
function tick() {
  if (!cur) return;
  const d = dur();
  if (!au.paused && !playAll) {
    const k = skipTarget(au.currentTime, cur.skips);
    if (k !== null) { if (k >= d - 0.05) { au.pause(); au.currentTime = d } else au.currentTime = k }
  }
  const t = au.currentTime || 0;
  const tm = document.getElementById('rTime'); if (tm) tm.textContent = `${clock(t)} / ${clock(d)}`;
  const i = chapterAt(t, cur.chapters);
  const nw = document.getElementById('rNow'); if (nw) nw.textContent = i >= 0 ? cur.chapters[i].title : '';
  document.querySelectorAll('#rChaps > li[data-i]').forEach(li => li.classList.toggle('now', +(li as HTMLElement).dataset.i! === i));
  // keep the playhead in view when zoomed
  if (zoom > 1 && !au.paused) { const w = d / zoom; if (t < viewStart || t > viewStart + w) viewStart = Math.max(0, Math.min(d - w, t - w * 0.1)) }
  drawWave();
}
function loop() { cancelAnimationFrame(raf); if (!au.paused) { tick(); raf = requestAnimationFrame(loop) } }

// ---------- waveform ----------
const LANE = 22; // chapter lane height (CSS px)
let cv: HTMLCanvasElement | null = null, dragging: { kind: 'ch' | 'sk'; i: number; edge: 'start' | 'end' } | null = null, scrubbing = false;
const win = () => { const d = dur(), w = d / zoom; viewStart = Math.max(0, Math.min(viewStart, d - w)); return [viewStart, viewStart + w] as const };
const xOf = (t: number, W: number) => { const [a, b] = win(); return ((t - a) / (b - a || 1)) * W };
const tOf = (x: number, W: number) => { const [a, b] = win(); return a + (x / W) * (b - a) };

function setupCanvas() {
  cv = document.getElementById('rCanvas') as HTMLCanvasElement;
  if (!cv) return;
  cv.onpointerdown = e => {
    if (!cur || !dur()) return;
    const W = cv!.clientWidth, hit = editing ? edgeAt(e.offsetX, e.offsetY) : null;
    cv!.setPointerCapture(e.pointerId);
    if (hit) { dragging = hit; e.preventDefault(); return }
    scrubbing = true; seek(tOf(e.offsetX, W));
  };
  cv.onpointermove = e => {
    if (!cur) return;
    const W = cv!.clientWidth, t = tOf(e.offsetX, W);
    if (dragging) { moveEdge(dragging, t); drawWave(); return }
    if (scrubbing) { seek(t); return }
    cv!.style.cursor = editing && edgeAt(e.offsetX, e.offsetY) ? 'ew-resize' : 'pointer';
  };
  cv.onpointerup = cv.onpointercancel = () => {
    if (dragging) { dragging = null; queueSave(); drawMain() }
    scrubbing = false;
  };
  drawWave();
}
function edgeAt(x: number, y: number): typeof dragging {
  if (!cur || !cv) return null;
  const W = cv.clientWidth;
  let best: typeof dragging = null, bd = 7;
  const look = (kind: 'ch' | 'sk', spans: Span[]) => spans.forEach((s, i) => (['start', 'end'] as const).forEach(edge => {
    const d = Math.abs(xOf(s[edge], W) - x);
    if (d < bd) { bd = d; best = { kind, i, edge } }
  }));
  if (y < LANE) look('ch', cur.chapters); else { look('sk', cur.skips); if (!best) look('ch', cur.chapters) }
  return best;
}
function moveEdge(h: NonNullable<typeof dragging>, t: number) {
  const spans: Span[] = h.kind === 'ch' ? cur!.chapters : cur!.skips, s = spans[h.i], d = dur();
  if (h.edge === 'start') s.start = Math.round(Math.max(h.i ? spans[h.i - 1].end : 0, Math.min(s.end - 0.5, t)) * 1000) / 1000;
  else s.end = Math.round(Math.min(h.i < spans.length - 1 ? spans[h.i + 1].start : d, Math.max(s.start + 0.5, t)) * 1000) / 1000;
  const tm = document.getElementById('rTime'); if (tm) tm.textContent = `${clock(t)} / ${clock(d)}`;
}

let hatch: CanvasPattern | null = null;
function drawWave() {
  if (!cv || !cv.isConnected || !cur) return;
  const dpr = devicePixelRatio || 1, W = cv.clientWidth, H = cv.clientHeight;
  if (!W || !H) return;
  if (cv.width !== Math.round(W * dpr) || cv.height !== Math.round(H * dpr)) { cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr) }
  const g = cv.getContext('2d')!;
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.clearRect(0, 0, W, H);
  const d = dur();
  if (!d) return;
  const cs = getComputedStyle(cv), ink = cs.color, mut = getComputedStyle(cv.parentElement!).color;
  const top = LANE + 2, bottom = H - 6, mid = (top + bottom) / 2, amp = (bottom - top) / 2;
  if (!hatch) {
    const p = document.createElement('canvas'); p.width = p.height = 8;
    const pg = p.getContext('2d')!; pg.strokeStyle = 'rgba(128,128,128,.45)'; pg.lineWidth = 1.5;
    pg.beginPath(); pg.moveTo(0, 8); pg.lineTo(8, 0); pg.moveTo(-2, 2); pg.lineTo(2, -2); pg.moveTo(6, 10); pg.lineTo(10, 6); pg.stroke();
    hatch = g.createPattern(p, 'repeat');
  }
  // skipped parts: hatched
  for (const s of cur.skips) { const a = xOf(s.start, W), b = xOf(s.end, W); if (b < 0 || a > W) continue; g.fillStyle = hatch!; g.fillRect(a, top, b - a, bottom - top) }
  // waveform
  const pk = cur.peaks, P = pk ? pk.length / 2 : 0;
  const inSkip = (t: number) => cur!.skips.some(s => t >= s.start && t < s.end);
  for (let x = 0; x < W; x++) {
    const t0 = tOf(x, W), t1 = tOf(x + 1, W);
    let lo = 0, hi = 0;
    if (P) {
      const i0 = Math.max(0, Math.floor((t0 / d) * P)), i1 = Math.min(P, Math.max(i0 + 1, Math.ceil((t1 / d) * P)));
      for (let i = i0; i < i1; i++) { lo = Math.min(lo, pk![2 * i]); hi = Math.max(hi, pk![2 * i + 1]) }
    }
    g.fillStyle = inSkip((t0 + t1) / 2) ? mut : ink;
    g.globalAlpha = inSkip((t0 + t1) / 2) ? 0.45 : 0.85;
    const y0 = mid - (hi / 128) * amp, y1 = mid - (lo / 128) * amp;
    g.fillRect(x, y0, 1, Math.max(1, y1 - y0));
  }
  g.globalAlpha = 1;
  // chapters lane
  g.font = '600 12px Inter, system-ui, sans-serif'; g.textBaseline = 'middle';
  cur.chapters.forEach((c, i) => {
    const a = xOf(c.start, W), b = xOf(c.end, W);
    if (b < 0 || a > W) return;
    const col = i % 2 ? '#2f6fd6' : '#e2462c';
    g.fillStyle = col; g.globalAlpha = 0.12; g.fillRect(a, top, b - a, bottom - top);
    g.globalAlpha = 1; g.fillRect(a, 2, Math.max(2, b - a - 1), LANE - 4);
    g.save(); g.beginPath(); g.rect(a + 4, 0, Math.max(0, b - a - 8), LANE); g.clip();
    g.fillStyle = '#fff'; g.fillText(`${i + 1}. ${c.title}`, a + 5, LANE / 2); g.restore();
    if (editing) { g.fillStyle = col; g.fillRect(a - 1, 0, 2, H); g.fillRect(b - 1, 0, 2, H) }
  });
  // analysis: what was heard (only right after an analysis, while editing)
  const rg = editing ? regionsOf.get(cur.id) : undefined;
  if (rg) for (const r of rg) {
    const a = xOf(r.start, W), b = xOf(r.end, W);
    g.fillStyle = r.label === 'music' ? '#2f9e44' : r.label === 'talk' ? '#d9a400' : 'rgba(128,128,128,.5)';
    g.fillRect(a, H - 4, b - a, 4);
  }
  // playhead
  const px = xOf(au.currentTime || 0, W);
  g.fillStyle = '#e2462c'; g.fillRect(px - 1, 0, 2, H);
}

// ---------- events ----------
function bind() {
  $('rNew').onclick = () => { if (dirty) save(); cur = null; newForm = { day: isoDay(Date.now()), file: null }; history.pushState(null, '', '/opnames'); drawList(); drawMain() };
  $('rList').addEventListener('click', e => { const b = (e.target as HTMLElement).closest<HTMLElement>('[data-id]'); if (b) openRec(+b.dataset.id!) });
  $('rBack').onclick = () => { newForm = null; openRec(null) };
  const m = $('rMain');
  m.addEventListener('change', e => {
    const t = e.target as HTMLInputElement;
    if (t.id === 'rFile' && newForm && t.files?.[0]) {
      const f = t.files[0], p = pend().find(x => x.name === f.name && x.size === f.size && x.modified === f.lastModified);
      const r = p && list.find(x => x.id === p.id && x.state === 'uploading');
      if (r) { toast('Ik ga verder waar de upload bleef.', 4000, 'nod'); resume(r, f); return }
      const day = (m.querySelector('[name=day]') as HTMLInputElement)?.value;
      newForm.file = f;
      if (!new URLSearchParams(location.search).get('dag') && f.lastModified) newForm.day = isoDay(f.lastModified);
      else newForm.day = day || newForm.day;
      drawMain();
      return;
    }
    if (t.id === 'rResume' && cur && t.files?.[0]) { resume(cur, t.files[0]); return }
    if (t.name === 'day' && newForm) { newForm.day = t.value; fillFormEvents(); return }
    if (t.id === 'rSpeed') { speed = +t.value; store('akkoord.rec.speed', speed); au.playbackRate = speed; return }
    if (t.id === 'rAll') { playAll = t.checked; store('akkoord.rec.all', playAll); return }
    if (!cur || !editing) return;
    if (t.id === 'rDay' && t.value) { cur.day = t.value; cur.event = 0; eventsOn(t.value).then(() => { queueSave(); drawMain() }); return }
    if (t.id === 'rPart') { cur.part = t.value; queueSave(); return }
    if (t.id === 'rEvent') { cur.event = +t.value; queueSave(); return }
    if (t.id === 'rSet') { cur.own_setlist = +t.value; queueSave(); return }
    if (t.dataset.f === 'song') {
      const c = cur.chapters[+t.closest<HTMLElement>('[data-i]')!.dataset.i!];
      c.song = +t.value || undefined; delete c.item;
      if (c.song && (!c.title || /^Nummer \d+$/.test(c.title))) c.title = songTitle(c.song);
      queueSave(); drawMain();
    }
  });
  m.addEventListener('input', e => {
    const t = e.target as HTMLInputElement;
    if (!cur || !editing) return;
    if (t.id === 'rName') { cur.name = t.value; queueSave() }
    if (t.dataset.f === 'title') { cur.chapters[+t.closest<HTMLElement>('[data-i]')!.dataset.i!].title = t.value; queueSave(); drawWave() }
  });
  m.addEventListener('submit', async e => {
    e.preventDefault();
    const f = e.target as HTMLFormElement;
    if (f.id !== 'rForm' || !newForm?.file) return;
    const v = (n: string) => (f.elements.namedItem(n) as HTMLInputElement).value;
    (f.querySelector('[type=submit]') as HTMLButtonElement).disabled = true;
    await startUpload(newForm.file, { name: v('name').trim(), day: v('day'), part: v('part'), event: +v('event'), setlist: +v('setlist') });
  });
  m.addEventListener('click', e => {
    const b = (e.target as HTMLElement).closest<HTMLElement>('[data-a]');
    if (!b) return;
    const li = b.closest<HTMLElement>('[data-i]'), i = li ? +li.dataset.i! : -1;
    action(b, b.dataset.a!, i);
  });
}

function resume(r: Rec, f: File) {
  if (f.size !== r.size) { toast(`Dit is een ander bestand (${fmtBytes(f.size)}; de upload is ${fmtBytes(r.size)}).`, 6000, 'shake'); return }
  api<Rec>('GET', `/api/recordings/${r.id}`).then(g => {
    if (!g.ok) { toast('Deze upload bestaat niet meer.'); return }
    newForm = null; begin(g.j, f); openRec(r.id);
  });
}

async function action(b: HTMLElement, a: string, i: number) {
  if (a === 'cancel') { newForm = null; history.pushState(null, '', '/opnames'); drawMain(); return }
  if (!cur) return;
  const c = cur, now = au.currentTime || 0, d = dur();
  const ch = c.chapters[i];
  const changed = () => { c.chapters = tidy(c.chapters, d); c.skips = tidy(c.skips, d); queueSave(); drawMain() };
  switch (a) {
    case 'play': toggle(); break;
    case 'prev': stepCh(-1); break;
    case 'next': stepCh(1); break;
    case 'zin': case 'zout': {
      const z = Math.max(1, Math.min(64, a === 'zin' ? zoom * 2 : zoom / 2));
      if (z !== zoom) { zoom = z; viewStart = now - d / zoom / 2; drawWave() }
      break;
    }
    case 'cplay': seek(ch.start); if (au.paused) toggle(); break;
    case 'edit': editing = !editing; if (!editing && dirty) await save(); drawMain(); break;
    case 'publish': c.state = 'published'; await save(); toast('Gepubliceerd: de band kan luisteren.', 5000, 'nod'); editing = false; drawMain(); break;
    case 'unpublish': c.state = 'draft'; queueSave(); drawMain(); break;
    case 'del': arm(b, c.state === 'uploading' ? 'Echt weggooien?' : 'Echt verwijderen?', async () => {
      const r = await api('DELETE', `/api/recordings/${c.id}`);
      if (!r.ok && r.status !== 404) { toast('Verwijderen lukte niet.'); return }
      const u = ups.get(c.id); if (u) { u.failed = true; URL.revokeObjectURL(u.url); ups.delete(c.id) }
      analyses.delete(c.id);
      setPend(pend().filter(p => p.id !== c.id));
      list = list.filter(x => x.id !== c.id); dirty = false; au.pause();
      await openRec(null); toast('Opname verwijderd.');
    }); break;
    case 'reanalyse': arm(b, 'Vervangt je hoofdstukken. Zeker?', () => {
      const u = ups.get(c.id);
      analyse(c.id, u ? fileBytes(u.file) : urlBytes(audioUrl(c.id), c.size), u ? u.url : audioUrl(c.id), true);
    }); break;
    case 'assign': {
      if (!c.setlist) return;
      const r = await api<SetInfo>('GET', `/api/setlists/${c.setlist}`);
      if (!r.ok) { toast('Setlijst niet gevonden.'); return }
      if (!c.chapters.length) { toast('Nog geen hoofdstukken om liedjes aan te geven.'); return }
      c.chapters = assignSetlist(c.chapters, r.j.items, songTitle);
      const n = r.j.items.filter(it => it.song).length;
      if (n !== c.chapters.length) toast(`Let op: ${c.chapters.length} hoofdstukken, ${n} liedjes op de setlijst. Kijk de volgorde na.`, 7000);
      changed(); break;
    }
    case 'addch': {
      if (chapterAt(now, c.chapters) >= 0) { toast('Hier is al een hoofdstuk. Splits het, of zet de afspeelpositie ergens anders.'); return }
      const next = c.chapters.find(x => x.start > now);
      c.chapters.push({ start: now, end: Math.min(next ? next.start : d, now + 180, d), title: `Nummer ${c.chapters.filter(x => x.start < now).length + 1}` });
      changed(); break;
    }
    case 'addsk': c.skips = addSpan(c.skips, { start: now, end: Math.min(d, now + 30) }); changed(); break;
    case 'cstart': if (now >= ch.end - 0.5) { toast('Het begin moet voor het eind liggen.'); return } ch.start = Math.max(i ? c.chapters[i - 1].end : 0, now); changed(); break;
    case 'cend': if (now <= ch.start + 0.5) { toast('Het eind moet na het begin liggen.'); return } ch.end = Math.min(i < c.chapters.length - 1 ? c.chapters[i + 1].start : d, now); changed(); break;
    case 'csplit':
      if (now <= ch.start + 0.1 || now >= ch.end - 0.1) { toast('Zet de afspeelpositie binnen dit hoofdstuk om het te splitsen.'); return }
      c.chapters = splitAt(c.chapters, i, now, `Nummer ${i + 2}`).map((x, k) => k === i + 1 ? { ...x, song: undefined, item: undefined } : x); changed(); break;
    case 'cmerge': c.chapters = mergeNext(c.chapters, i); changed(); break;
    case 'cskip': c.skips = addSpan(c.skips, { start: ch.start, end: ch.end }); c.chapters.splice(i, 1); changed(); break;
    case 'cdel': c.chapters.splice(i, 1); changed(); break;
    case 'splay': playAll = true; store('akkoord.rec.all', true); seek(c.skips[i].start); if (au.paused) toggle(); drawMain(); break;
    case 'sdel': c.skips.splice(i, 1); changed(); break;
  }
}

// ---------- hooks for other views ----------
/** Planner day inspector: this day's recordings and a way to add one. */
export async function dayRecordings(el: HTMLElement, day: string) {
  if (!app.me) return;
  const l = (await listCached()).filter(r => r.day === day);
  if (!el.isConnected) return;
  el.innerHTML = `<h3>${icon('wave')} Opnames</h3>
    ${l.map(r => `<a class="rday" href="/opnames/${r.id}"><b>${esc(recTitle(r))}</b><span class="small">${esc([PARTS[r.part], r.duration ? clock(r.duration) : '', r.chapters.length ? `${r.chapters.length} nummers` : '', r.state === 'draft' ? 'concept' : r.state === 'uploading' ? 'onderbroken' : ''].filter(Boolean).join(' · '))}</span></a>`).join('')}
    <a class="rday add" href="/opnames?dag=${day}">${icon('upload')} Opname toevoegen</a>`;
}

/** Song Meer panel: every chapter of this song across recordings, with a small player. */
export async function songRecordings(el: HTMLElement, songId: number) {
  if (!app.me) return;
  listAt = 0;
  const hits = (await listCached()).flatMap(r => r.state === 'uploading' ? [] : r.chapters.filter(c => c.song === songId).map(c => ({ r, c })));
  if (!el.isConnected) return;
  if (!hits.length) { el.innerHTML = ''; return }
  el.innerHTML = `<h3>Opnames</h3><ul class="rsong">${hits.map((h, i) => `<li><button class="sm" data-rp="${i}" aria-label="Afspelen" data-tip="Deze opname van het liedje afspelen">${icon('play')}</button>
    <a href="/opnames/${h.r.id}?t=${h.c.start}"><b>${esc(fmtDay(h.r.day, { day: 'numeric', month: 'short', year: 'numeric' }))}</b> <span class="small">${esc([recTitle(h.r), clock(h.c.end - h.c.start), h.r.state === 'draft' ? 'concept' : ''].filter(Boolean).join(' · '))}</span></a></li>`).join('')}</ul>`;
  const a = document.createElement('audio');
  a.preload = 'none'; el.append(a);
  let on = -1;
  const stop = () => { a.pause(); on = -1; el.querySelectorAll('[data-rp]').forEach(b => b.innerHTML = icon('play')) };
  a.ontimeupdate = () => {
    if (!el.isConnected) { a.pause(); a.removeAttribute('src'); return }
    const h = hits[on]; if (!h) return;
    if (a.currentTime >= h.c.end) { stop(); return }
    const k = skipTarget(a.currentTime, h.r.skips); if (k !== null) a.currentTime = k;
  };
  el.onclick = e => {
    const b = (e.target as HTMLElement).closest<HTMLElement>('[data-rp]');
    if (!b) return;
    const i = +b.dataset.rp!, h = hits[i];
    if (on === i) { stop(); return }
    stop(); on = i;
    if (a.dataset.id !== String(h.r.id)) { a.src = audioUrl(h.r.id); a.dataset.id = String(h.r.id) }
    const go = () => { a.currentTime = h.c.start; a.play().catch(() => toast('Afspelen lukte niet.')) };
    if (a.readyState >= 1) go(); else { a.preload = 'metadata'; a.addEventListener('loadedmetadata', go, { once: true }); a.load() }
    b.innerHTML = icon('pause');
  };
}

// ---------- view ----------
export async function showRecordings(id: number | null) {
  await refresh();
  const q = new URLSearchParams(location.search), t = q.get('t');
  if (id === null && q.get('dag')) { if (dirty) await save(); cur = null; newForm = { day: q.get('dag')!, file: null } }
  else if (id !== null && (id !== cur?.id || t !== null)) await openRec(id, false, t !== null ? +t : undefined);
  else if (id === null && !newForm) cur = null;
  document.title = `${cur ? recTitle(cur) : newForm ? 'Opname toevoegen' : 'Opnames'} · Akkoord`;
  drawList(); drawMain();
}

const CSS = `
#vRec{display:none}#vRec.active{display:grid;grid-template-columns:270px minmax(0,1fr);width:100%}
#vRec .slist li button{padding-right:9px}
.rbadge{display:inline-block;margin-left:6px;font-size:11px;font-weight:700;border-radius:20px;padding:0 7px;background:color-mix(in srgb,#d9a400 25%,var(--card));color:var(--ink);vertical-align:middle;white-space:nowrap}
h2 .rbadge{font-size:12px}
.recm{overflow:auto;min-height:0;padding:16px 20px 60px}#rBack{display:none}
.rhead{display:grid;gap:6px;max-width:1100px}.rhead p{margin:0}.rhead a{color:var(--sup)}
.rwave{margin:12px 0 6px;color:var(--mut);max-width:1400px}
.rwave canvas{display:block;width:100%;height:150px;color:var(--ink);background:var(--card);border-radius:10px;touch-action:none;cursor:pointer}
.rtrans{display:flex;flex-wrap:wrap;gap:6px;align-items:center;max-width:1400px}
.rtrans .chk{margin:0}.rtime{font-variant-numeric:tabular-nums}
#rNow{max-width:30ch;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.redit{margin-top:8px}
.rchaps{list-style:none;padding:0;margin:6px 0;display:grid;gap:4px;max-width:1100px}
.rchaps>li{display:flex;align-items:center;gap:8px;flex-wrap:wrap;background:var(--card);border:1px solid var(--line);border-radius:10px;padding:5px 8px}
.rchaps>li.now{border-color:var(--acc);box-shadow:inset 3px 0 0 var(--acc)}
.rchaps .n{width:1.6em;text-align:right;color:var(--mut);font-variant-numeric:tabular-nums}
.rchaps .rt{flex:1 1 200px}.rchaps .rt a{color:var(--sup)}
.rchaps input[data-f=title]{flex:1 1 180px;min-height:32px}.rchaps select{min-height:32px;max-width:220px}
.rchaps .rbtns{display:inline-flex;gap:2px}.rchaps .rm{border:0;background:none;color:var(--mut)}
.rskips{list-style:none;padding:0;margin:4px 0;display:grid;gap:3px;max-width:700px}
.rskips li{display:flex;gap:8px;align-items:center;flex-wrap:wrap}
.rform{display:grid;gap:10px;max-width:640px}.rform p{margin:0}
.rpick{display:block;border:2px dashed var(--line);border-radius:12px;padding:18px;text-align:center;cursor:pointer;font-weight:600}
.rpick:hover{border-color:var(--mut)}.rpick input{position:absolute;opacity:0;width:1px;height:1px}
.rnote{background:color-mix(in srgb,#d9a400 16%,var(--card));border-radius:10px;padding:8px 10px}
.rprog{height:10px;border-radius:6px;background:var(--card);overflow:hidden;border:1px solid var(--line)}
.rprog i{display:block;height:100%;background:var(--acc);transition:width .3s}.rprog.an i{background:#2f9e44}
.rday{display:grid;gap:1px;padding:6px 10px;border-radius:8px;background:var(--card);color:inherit;text-decoration:none;margin-top:4px}
.rday:hover b{text-decoration:underline}.rday.add{display:flex;gap:6px;align-items:center;background:none;border:1px dashed var(--line);font-size:13px}
.rsong{list-style:none;padding:0;margin:0;display:grid;gap:4px}.rsong li{display:flex;gap:8px;align-items:center}
.rsong a{color:inherit;text-decoration:none}.rsong a:hover b{text-decoration:underline}
@media (max-width:900px){#vRec.active{grid-template-columns:minmax(0,1fr)}#vRec.has-rec .slist{display:none}#vRec:not(.has-rec) .recm{display:none}#rBack{display:inline-block}}
@media print{#vRec{display:none!important}}`;

export function initRecordings() {
  const v = $('vRec');
  v.innerHTML = `<aside class="slist" aria-label="Opnames"><button class="pri" id="rNew">${icon('upload')} Opname toevoegen</button><div id="rList"></div></aside>
    <section class="recm" aria-label="Opname"><button id="rBack" class="sm" aria-label="Terug naar de lijst">${icon('back')}</button><div id="rMain"></div></section>`;
  document.head.append(Object.assign(document.createElement('style'), { id: 'recCss', textContent: CSS }));
  au = document.createElement('audio');
  au.id = 'recAudio'; au.preload = 'metadata';
  v.append(au);
  for (const ev of ['play', 'pause', 'ended']) au.addEventListener(ev, () => { const p = document.getElementById('rPlay'); if (p) p.innerHTML = icon(au.paused ? 'play' : 'pause'); loop() });
  au.addEventListener('timeupdate', tick);
  au.addEventListener('loadedmetadata', () => { if (cur && !cur.duration && Number.isFinite(au.duration)) tick(); drawWave() });
  bind();
  // Leaving the view stops playback (the song panel has its own small player).
  new MutationObserver(() => { if (!active()) au.pause() }).observe(v, { attributes: true, attributeFilter: ['class'] });
  addEventListener('resize', () => drawWave());
  addEventListener('keydown', e => {
    if (!active() || !cur || cur.state === 'uploading' || !$('stage').hidden) return;
    const t = e.target as HTMLElement;
    if (t.closest('input:not([type=checkbox]),select,textarea,[contenteditable]') || (e.key === ' ' && t.closest('button,a')) || e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.key === ' ') { e.preventDefault(); toggle() }
    else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      e.preventDefault();
      const dir = e.key === 'ArrowLeft' ? -1 : 1;
      if (e.shiftKey) stepCh(dir); else seek((au.currentTime || 0) + dir * 5);
    }
  });
  addEventListener('beforeunload', e => { if ([...ups.values()].some(u => !u.done && !u.failed) || dirty) e.preventDefault() });
  onLive(async e => {
    if (e.type !== 'changed' || e.topic !== 'recordings') return;
    listAt = 0;
    if (!active() || !app.me) return;
    const r = await api<Rec[]>('GET', '/api/recordings');
    if (r.ok) { list = r.j; listAt = Date.now(); drawList() }
    if (cur && !dirty && !saving && !dragging && e.path?.startsWith(`/api/recordings/${cur.id}`)) {
      const g = await api<Rec>('GET', `/api/recordings/${cur.id}`);
      if (g.ok && g.j.rev !== cur.rev && !dirty) { cur = { ...g.j, peaks: g.j.peaks?.length ? g.j.peaks : cur.peaks }; drawMain() }
      else if (!g.ok && g.status === 404) { cur = null; drawMain() }
    }
  });
}
