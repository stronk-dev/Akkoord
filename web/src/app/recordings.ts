// Opnames: session recordings of rehearsals and gigs. Upload a recorder's file
// for a date (chunked and resumable) or record in the browser, let the browser
// propose chapters (the songs) and skips (the talking in between), adjust them
// on the waveform and publish an independent edition of selected chapters.
// Chapters can be linked to the setlist's songs, carry named markers and the
// members' favourite takes; members leave timed comments; a condensed version
// can be exported for private playback. A song's Meer panel lists
// its takes, favourite first, with loop and slow-down for practice.
//
// Everything stays inside the band: the audio is only served to members, never
// through share links. Uploads and drafts stay private until the uploader
// publishes the recording to the band.
// Playback goes through the shared player (recplayer.ts), so it keeps playing in
// the mini player when you go elsewhere.

import { $, esc, api, app, toast, arm, clientId, load, store } from './core.ts';
import { reviewEdition, EDITION_CSS } from './edition.ts';
import { icon } from './icons.ts';
import { onLive } from './live.ts';
import { avatarStack } from './avatar.ts';
import {
  classify, propose, peaks as toPeaks, regions as toRegions, rescale, chapterAt, tidy, splitAt, mergeNext,
  addSpan, assignSetlist, sensitivity, proposeOpts, DEFAULT_SENS, type Chapter, type Span, type Region, type Analysis, type Sensitivity,
} from '../music/segment.ts';
import { addMark, removeMark, keepMarksInside, splitMarks, stepMark, snapPoints, snap, loopRange, orderTakes, takeKey, votesByTake, LOOP_SPEEDS, type TakeVote, type Mark } from '../music/recmarks.ts';
import { analyzeBytes, fileBytes, urlBytes, setEstimate, type ByteSource } from './recdecode.ts';
import * as P from './recplayer.ts';
import { initComments, loadComments, laneHtml, listHtml as commentsHtml, compose, commentAction, commentSubmit, commentsChanged, COMMENT_CSS } from './reccomments.ts';
import { exportHtml, exportAction, exportChange, EXPORT_CSS, type ExRec } from './recexport.ts';
import { recorderHtml, recorderAction, recorderBusy, recorderForget, initRecorder, RECORD_CSS } from './recrecord.ts';

type State = 'uploading' | 'draft' | 'published';
type RChapter = Chapter & { id?: string; omit?: boolean; marks?: Mark[] };
interface Short { id: number; duration: number; cuts?: Span[]; type: string; size: number; uploaded_by: string; created_at: number; state: State }
export interface Rec {
  id: number; name: string; day: string; part: string; event?: number; event_kind?: string; setlist?: number; own_setlist?: number; setlist_name?: string;
  edition?: number; rendered?: boolean; uploader: number; uploaded_by: string; ext: string; type: string; size: number; received: number; state: State; duration: number;
  chapters: RChapter[]; skips: Span[]; peaks?: number[]; rev: number; created_at: number; updated_at: number; short?: Short | null;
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
const SPEEDS = [...LOOP_SPEEDS, 1.25, 1.5];

let list: Rec[] = [], listAt = 0;
let cur: Rec | null = null;
let songs: SongInfo[] = [];
let sets: SetInfo[] = [];
let takes: TakeVote[] = [];
const dayEvents = new Map<string, EvInfo[]>();
let editing = false;
let newForm: { day: string; file: File | null; manualDay?: boolean } | null = null;
let zoom = 1, viewStart = 0;
let idleT = 0; // position shown for a recording the player is not playing
let saveT = 0, dirty = false, peaksDirty = false;
let saving: Promise<unknown> | null = null;
let loopMode = false;
let markFor: { ch: number; t: number } | null = null;
let exportOpen = false;
let sens: Sensitivity = sensitivity(load('akkoord.rec.sens', DEFAULT_SENS));
const ups = new Map<number, Up>();
const analyses = new Map<number, An>();
const regionsOf = new Map<number, Region[]>();
let lastAn: { id: number; a: Analysis; real: number } | null = null; // the last analysis, to propose again at once

// ---------- small helpers ----------
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
const active = () => $('vRec').classList.contains('active');
export function clock(s: number): string {
  s = Math.max(0, Math.floor(s));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), x = String(s % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${x}` : `${m}:${x}`;
}
const fmtDay = (d: string, o: Intl.DateTimeFormatOptions = { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }) =>
  d ? new Date(d + 'T12:00').toLocaleDateString('nl-NL', o) : '';
export const fmtBytes = (n: number) => n >= 1 << 30 ? (n / (1 << 30)).toFixed(1).replace('.', ',') + ' GB' : Math.max(1, Math.round(n / (1 << 20))) + ' MB';
const isoDay = (t: number) => { const d = new Date(t); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` };
// Match validDay in the planner API. Native date inputs can emit a change
// for every digit of a year, including intermediate years such as 0002.
const validDay = (day: string) => day.length === 10 && day >= '2000-01-01' && day <= '2100-12-31';
const songTitle = (id?: number) => songs.find(s => s.id === id)?.title ?? '';
const audioUrl = (id: number) => `/api/recordings/${id}/audio`;
const mine = () => !!cur && P.playing()?.id === cur.id;
const now = () => mine() ? P.pos() : idleT;
const dur = () => cur ? (cur.duration || (mine() ? P.duration() : 0)) : 0;
const pend = (): { id: number; name: string; size: number; modified: number }[] => load(PEND, []);
const setPend = (p: ReturnType<typeof pend>) => store(PEND, p);
export const recTitle = (r: { name: string; day: string }) => r.name || `Opname ${fmtDay(r.day, { day: 'numeric', month: 'short' })}`;
const shortOf = (r: Rec) => r.short && r.short.state !== 'uploading' ? { id: r.short.id, duration: r.short.duration, cuts: r.short.cuts ?? [] } : null;
const toP = (r: Rec): P.PRec => ({ id: r.id, name: recTitle(r), day: r.day, duration: r.duration, chapters: r.chapters, skips: r.skips, short: shortOf(r) });
const playable = (r: Rec) => r.state !== 'uploading' || ups.has(r.id);
/** Make the open recording the player's (paused where it was shown). */
function ensure(): boolean {
  if (!cur || !playable(cur)) return false;
  if (!mine()) { const t = idleT; P.loadRec(toP(cur), ups.get(cur.id)?.url ?? ''); if (t) P.seek(t) }
  return true;
}
function seek(t: number) { if (!ensure()) return; P.seek(t); tickUI() }
function toggle() { if (ensure()) P.toggle() }

// ---------- data ----------
async function refresh() {
  if (!app.me) { list = []; return }
  const [r, s, l, k] = await Promise.all([api<Rec[]>('GET', '/api/recordings'), api<SongInfo[]>('GET', '/api/songs'), api<SetInfo[]>('GET', '/api/setlists'), api<TakeVote[]>('GET', '/api/recordings/takes')]);
  if (r.ok) { list = r.j; listAt = Date.now() }
  if (s.ok) songs = [...s.j].sort((a, b) => a.title.localeCompare(b.title, 'nl'));
  if (l.ok) sets = l.j;
  if (k.ok) takes = k.j;
}
async function listCached(): Promise<Rec[]> {
  if (Date.now() - listAt > 20000 && app.me) { const r = await api<Rec[]>('GET', '/api/recordings'); if (r.ok) { list = r.j; listAt = Date.now() } }
  return list;
}
async function eventsOn(day: string): Promise<EvInfo[]> {
  if (!validDay(day)) return [];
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
async function saveRec(r: Rec, withPeaks: boolean, visibility?: State): Promise<boolean> {
  const res = await api<any>('PUT', `/api/recordings/${r.id}`, { ...bodyOf(r, withPeaks), ...(visibility && { state: visibility }) });
  if (res.ok) {
    // An edit made while this snapshot was in flight is waiting for its own
    // save. Advance its base revision without replacing the new input.
    if (r === cur && dirty) {
      r.rev = res.j.rev;
      r.state = res.j.state;
      return true;
    }
    const peaks = r.peaks;
    Object.assign(r, { edition: undefined, event: undefined, event_kind: undefined,
      setlist: undefined, setlist_name: undefined, own_setlist: undefined }, res.j);
    r.peaks = res.j.peaks?.length ? res.j.peaks : peaks;
    const i = list.findIndex(x => x.id === r.id);
    if (i >= 0) list[i] = { ...r, peaks: undefined };
    P.sync(toP(r));
    return true;
  }
  if (res.status === 409 && res.j?.current) {
    Object.assign(r, res.j.current);
    P.sync(toP(r));
    toast('Iemand anders paste deze opname intussen aan; je ziet nu de nieuwste versie.', 6000);
    return true;
  }
  return false;
}
function queueSave() {
  dirty = true; clearTimeout(saveT); saveT = window.setTimeout(save, 700);
  const s = document.getElementById('rState'); if (s) s.textContent = 'Niet opgeslagen…';
}
async function save(visibility?: State) {
  if (!cur || cur.state === 'uploading') return;
  if (saving) { dirty = true; clearTimeout(saveT); saveT = window.setTimeout(save, 300); return }
  clearTimeout(saveT);
  const c = cur;
  dirty = false;
  const request = saveRec(c, peaksDirty, visibility);
  saving = request;
  const ok = await request;
  saving = null;
  if (visibility === 'draft' && ok && c.state === 'draft' && cur === c) {
    editing = true;
    toast('Privé. Alleen jij kunt deze opname openen.', 5000, 'nod');
  } else if (visibility && !ok) {
    toast('Wijzigen van de zichtbaarheid is niet bevestigd. Controleer de opname voor je verdergaat.', 6000);
  }
  if (cur !== c || dirty) return;
  if (ok) peaksDirty = false;
  else { dirty = true; saveT = window.setTimeout(save, 5000) }
  const s = document.getElementById('rState'); if (s) s.textContent = ok ? 'Opgeslagen.' : 'Offline? Ik probeer het zo opnieuw.';
  drawList();
  if (ok && !dragging && !markFor) {
    // Replacing a focused date field resets its segmented editor and closes
    // the calendar. The metadata line can be refreshed independently.
    const meta = document.getElementById('rMeta');
    if (meta && document.activeElement?.id === 'rDay') meta.innerHTML = recordingMeta(c);
    else drawMain();
  }
}

interface EditionJob { state: 'running' | 'done' | 'failed' | 'stale' | 'idle'; percent: number; id?: number }
const publishing = new Set<number>();

async function watchEdition(c: Rec, start?: EditionJob) {
  if (publishing.has(c.id)) return;
  let watching = !!start;
  if (watching) publishing.add(c.id);
  try {
    let job = start;
    let retries = 0;
    for (;;) {
      if (!job) {
        const res = await api<EditionJob>('GET', `/api/recordings/${c.id}/publish`);
        if (!res.ok) {
          if (res.status === 404 || ++retries > 3) {
            if (start) toast('Status onbekend. Open de opname opnieuw om de bandversie te controleren.', 6500);
            return;
          }
          await sleep(2500); continue;
        }
        retries = 0; job = res.j;
      }
      if (!watching && publishing.has(c.id)) return;
      if (job.state !== 'running') {
        if (job.state === 'done' && job.id) {
          c.edition = job.id;
          if (cur?.id === c.id) cur.edition = job.id;
          if (start) toast('Bandversie klaar. Je origineel blijft privé.', 5500, 'nod');
          await refresh(); drawList();
        } else if (job.state !== 'idle' || start) {
          toast(job.state === 'stale' ? 'De selectie is gewijzigd. Controleer de hoofdstukken en publiceer opnieuw.' : 'Geen bandversie gemaakt. Je opname blijft privé. Probeer het opnieuw.', 7500);
        }
        return;
      }
      watching = true;
      publishing.add(c.id);
      if (cur?.id === c.id) {
        const b = document.querySelector<HTMLButtonElement>('#rMain [data-a=publish]');
        if (b) { b.disabled = true; b.textContent = `Bandversie maken · ${job.percent}%` }
      }
      await sleep(1800); job = undefined;
    }
  } finally {
    if (watching) publishing.delete(c.id);
    if ((watching || c.edition) && cur?.id === c.id && !dirty && !saving && !dragging && !markFor) drawMain();
  }
}

async function publishChapters(c: Rec) {
  if (c.state !== 'draft' || publishing.has(c.id)) return;
  if (saving || analyses.get(c.id)?.state === 'run') { toast('Wacht tot de analyse en het opslaan klaar zijn.'); return }
  if (dirty) await save();
  if (dirty || saving || cur !== c) return;
  const revision = c.rev;
  const selection = await reviewEdition(c, clock);
  if (!selection || cur !== c || c.rev !== revision || dirty || saving) return;
  if (c.chapters.some((ch,i) => !!ch.omit !== selection.omit[i])) {
    const chapters = c.chapters.map((ch,i) => ({ ...ch, omit: selection.omit[i] }));
    const request = api<Rec>('PUT', `/api/recordings/${c.id}`, bodyOf({ ...c, chapters }, false));
    saving = request;
    const saved = await request;
    saving = null;
    if (!saved.ok) { toast('Selectie niet opgeslagen. Open de opname opnieuw en controleer je keuze.', 6000); return }
    if (cur !== c || dirty) return;
    Object.assign(c, saved.j);
    const i = list.findIndex(r => r.id === c.id);
    if (i >= 0) list[i] = { ...c, peaks: undefined };
    drawMain();
  }
  if (!selection.publish) { toast('Selectie bewaard. Je opname blijft privé.'); return }
  const res = await api<EditionJob>('POST', `/api/recordings/${c.id}/publish`, { rev: c.rev });
  if (!res.ok) {
    toast(res.status === 409 ? 'De opname is gewijzigd. Open die opnieuw en controleer je selectie.' :
      res.status === 429 ? 'Er wordt al een bandversie gemaakt. Probeer het straks opnieuw.' :
      res.status === 507 ? 'Niet genoeg ruimte op de server.' :
      res.status === 503 ? 'De server kan nog geen audio knippen. FFmpeg ontbreekt.' :
      'Publicatie niet bevestigd. Open de opname opnieuw om de status te controleren.', 6500);
    return;
  }
  if (res.j.state === 'running') toast('De server maakt je bandversie. Je mag dit tabblad sluiten. Bewerk de opname pas als de versie klaar is.', 7500);
  void watchEdition(c, res.j);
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
      toast('Opname als privéconcept opgeslagen.', 4000, 'nod');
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
function proposal(a: Analysis, real: number) {
  const labels = classify(a, sens), d = real || a.duration, k = real ? real / a.duration : 1;
  const p = propose(labels, a.duration, proposeOpts(sens));
  return { chapters: rescale(p.chapters, k, d), skips: rescale(p.skips, k, d), duration: Math.round(d * 1000) / 1000, regions: rescale(toRegions(labels), k, d) };
}
async function analyse(id: number, src: ByteSource, mediaUrl: string, replace: boolean, known = 0) {
  const a: An = { frac: 0, state: 'run', msg: '', replace };
  analyses.set(id, a);
  anProgress(id);
  try {
    setEstimate(known);
    let [real, res] = await Promise.all([(known ? Promise.resolve(known) : mediaDuration(mediaUrl)).then(d => { setEstimate(d); return d }), analyzeBytes(src, f => { a.frac = f; anProgress(id) }, () => false, mediaUrl)]);
    // Decoding tells the exact length; a browser guesses it for some formats (ADTS, MP3 without a header).
    if (res.length && (!real || Math.abs(real - res.length) > Math.max(0.1, res.length * 0.002))) real = res.length;
    lastAn = { id, a: res.analysis, real };
    a.result = { ...proposal(res.analysis, real), peaks: toPeaks(res.analysis, 4000) };
    a.state = 'done';
    if (res.note) a.msg = res.note;
  } catch (e) {
    a.state = 'err';
    a.msg = (e as Error).message === 'too large'
      ? 'Dit bestand is te groot om in de browser te analyseren. Zet de hoofdstukken met de hand.'
      : 'Deze browser kan dit bestand niet analyseren. Zet de hoofdstukken met de hand.';
    const d = known || await mediaDuration(mediaUrl);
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
  else toast((n ? `${n} ${n === 1 ? 'nummer' : 'nummers'} gevonden. Controleer de hoofdstukken en publiceer.` : 'Geen nummers gevonden. Zet de hoofdstukken met de hand.') + (a.msg ? ' ' + a.msg : ''), 7000, n ? 'nod' : undefined);
  if (cur === r) { peaksDirty = true; editing = true; await save() }
  else await saveRec(r, true);
}
/** Propose again with the current sensitivity: at once from the last analysis, else decode again. */
function repropose() {
  if (!cur) return;
  const c = cur;
  if (lastAn?.id === c.id) {
    const p = proposal(lastAn.a, lastAn.real || c.duration);
    regionsOf.set(c.id, p.regions);
    c.chapters = p.chapters; c.skips = p.skips;
    toast(`${p.chapters.length} ${p.chapters.length === 1 ? 'nummer' : 'nummers'} voorgesteld.`, 4000, 'nod');
    queueSave(); drawMain(); P.sync(toP(c));
    return;
  }
  const u = ups.get(c.id);
  analyse(c.id, u ? fileBytes(u.file) : urlBytes(audioUrl(c.id), c.size), u ? u.url : audioUrl(c.id), true, c.duration);
}

// ---------- list ----------
function badge(r: Rec): string {
  if (r.state === 'uploading') { const u = ups.get(r.id); return `<span class="rbadge">${u ? (u.failed ? 'Mislukt' : Math.floor((u.sent / u.file.size) * 100) + '%') : recorderBusy(r.id) ? 'Opnemen' : 'Onderbroken'}</span>` }
  return r.state === 'draft' ? `<span class="rbadge">${r.rendered ? 'Privékopie' : 'Privé'}</span>` : '<span class="rbadge">Band</span>';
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
    <p class="small">Een opname van een repetitie of optreden (mp3, m4a, wav, flac, ogg, webm). Je origineel blijft privé. Je kiest later welke hoofdstukken je met de band deelt. Na het uploaden stelt Akkoord hoofdstukken voor: de nummers, en wat er overgeslagen kan worden (praten, stilte).</p>
    ${p.length ? `<p class="rnote">${icon('warn')} Onderbroken: ${p.map(x => `<b>${esc(x.name)}</b>`).join(', ')}. Kies hetzelfde bestand om verder te gaan.</p>` : ''}
    <label class="rpick"><input type="file" id="rFile" accept="${ACCEPT}"><span>${icon('upload')} ${f.file ? esc(f.file.name) + ' · ' + fmtBytes(f.file.size) : 'Kies een bestand'}</span></label>
    <input name="name" maxlength="120" placeholder="Naam, bv. Repetitie oefenruimte" aria-label="Naam" value="${esc(f.file ? f.file.name.replace(/\.[^.]+$/, '') : '')}">
    <div class="row">
      <input type="date" min="2000-01-01" max="2100-12-31" name="day" value="${esc(f.day)}" aria-label="Datum" required>
      <select name="part" aria-label="Dagdeel"><option value="">Dagdeel</option><option value="middag">Middag</option><option value="avond">Avond</option></select>
      <select name="event" aria-label="Afspraak in de planner"><option value="0">Geen afspraak</option></select>
      <select name="setlist" aria-label="Setlijst" data-tip="De setlijst die gespeeld werd: de hoofdstukken krijgen de liedjes in deze volgorde">${setOptions(undefined, 'Setlijst (of die van de afspraak)')}</select>
    </div>
    <div class="row"><button class="pri" type="submit"${f.file ? '' : ' disabled'}>${icon('upload')} Uploaden</button>
      <button type="button" data-a="record" data-tip="Neem nu op met de microfoon van dit apparaat; de opname wordt in delen als privéconcept opgeslagen">${icon('mic')} Opnemen in de browser</button>
      <button type="button" data-a="cancel">Annuleren</button></div>
  </form>`;
}
function formMeta() {
  const f = document.getElementById('rForm') as HTMLFormElement | null;
  const v = (n: string) => (f?.elements.namedItem(n) as HTMLInputElement | null)?.value ?? '';
  return { name: v('name').trim(), day: v('day') || isoDay(Date.now()), part: v('part'), event: +v('event') || 0, setlist: +v('setlist') || 0 };
}
async function fillFormEvents() {
  const f = document.getElementById('rForm') as HTMLFormElement | null;
  if (!f) return;
  const input = f.elements.namedItem('day') as HTMLInputElement;
  const day = input.value;
  const sel = f.elements.namedItem('event') as HTMLSelectElement;
  sel.innerHTML = eventOptions([]);
  const evs = await eventsOn(day);
  if (!f.isConnected || input.value !== day) return;
  sel.innerHTML = eventOptions(evs, evs.length === 1 ? evs[0].id : undefined);
  if (evs.length === 1 && evs[0].part) (f.elements.namedItem('part') as HTMLSelectElement).value = evs[0].part;
}

async function fillRecordingEvents(r: Rec) {
  const day = r.day;
  const select = document.getElementById('rEvent');
  const evs = await eventsOn(day);
  if (select?.isConnected && cur === r && r.day === day) select.innerHTML = eventOptions(evs, r.event);
}

function changeRecordingDay(input: HTMLInputElement) {
  if (!editing || !cur || !input.validity.valid || !validDay(input.value) || cur.day === input.value) return;
  cur.day = input.value;
  cur.event = 0;
  cur.event_kind = undefined;
  if (!cur.own_setlist) { cur.setlist = undefined; cur.setlist_name = undefined }
  queueSave();
  $('rMeta').innerHTML = recordingMeta(cur);
  $('rEvent').innerHTML = eventOptions([]);
  $('rSet').innerHTML = setOptions(cur.own_setlist);
  void fillRecordingEvents(cur);
}

function uploadingHtml(r: Rec) {
  const rec = recorderHtml(r.id);
  if (rec) return rec;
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

// ----- chapters: rows, markers, favourite takes -----
function votesFor(c: RChapter): TakeVote[] {
  return c.id && c.song && cur ? takes.filter(v => v.recording === cur!.id && v.chapter === c.id && v.song === c.song) : [];
}
function favHtml(c: RChapter) {
  if (!c.song) return '';
  const vs = votesFor(c), me = vs.some(v => v.member === app.me?.id);
  return `<button class="sm rfav" data-a="fav" aria-pressed="${me}" aria-label="Mijn favoriete take" data-tip="${me ? 'Jouw favoriete take van dit liedje (klik om weg te halen)' : 'Kies dit als jouw favoriete take van dit liedje'}${vs.length ? ': ' + esc(vs.map(v => v.name).join(', ')) : ''}">${icon('star')}${vs.length ? ` ${avatarStack(vs.map(v => ({ id: v.member, name: v.name })), 16, 3)}` : ''}</button>`;
}
function marksHtml(c: RChapter, i: number) {
  const ms = c.marks ?? [], form = markFor?.ch === i;
  if (!ms.length && !form) return '';
  return `<div class="rmks">${ms.map((m, k) => `<span class="rmk"><button class="sm" data-a="mjump" data-t="${m.t}" data-tip="Naar ${esc(m.label)}">${icon('flag')} <span class="rtime">${clock(m.t)}</span> ${esc(m.label)}</button>${editing ? `<button class="sm rm" data-a="mdel" data-k="${k}" aria-label="Markering weghalen">${icon('x')}</button>` : ''}</span>`).join('')}
    ${form ? `<form class="rmkf" data-mkf><span class="small rtime">${clock(markFor!.t)}</span><input maxlength="60" placeholder="Naam, bv. solo begint" aria-label="Naam van de markering" required><button class="sm pri" type="submit">Bewaren</button><button class="sm" type="button" data-a="mcancel">Annuleren</button></form>` : ''}</div>`;
}
function chapterRow(c: RChapter, i: number, t: number) {
  const playing = chapterAt(t, cur!.chapters) === i;
  const song = c.song ? songs.find(s => s.id === c.song) : null;
  const loopOn = isLoop(c);
  const loopBtn = `<button class="sm" data-a="cloop" aria-pressed="${loopOn}" aria-label="Herhalen" data-tip="Dit hoofdstuk herhalen om mee te oefenen (snelheid kies je bij Snelheid)">${icon('repeat')}</button>`;
  if (!editing) {
    return `<li data-i="${i}" class="${playing ? 'now' : ''}"><button class="sm" data-a="cplay" aria-label="Afspelen vanaf hier">${icon('play')}</button>
      <span class="n">${i + 1}</span><span class="rt"><b>${esc(c.title || 'Naamloos')}</b>${song ? ` <a href="/liedjes/${song.id}" class="small">liedje</a>` : c.song ? ' <span class="small">verwijderd liedje</span>' : ''}</span>
      ${favHtml(c)}${loopBtn}<span class="small rtime">${clock(c.start)} · ${clock(c.end - c.start)}</span>${marksHtml(c, i)}</li>`;
  }
  return `<li data-i="${i}" class="ed${playing ? ' now' : ''}"><button class="sm" data-a="cplay" aria-label="Afspelen vanaf hier">${icon('play')}</button>
    <span class="n">${i + 1}</span>
    ${c.omit ? '<span class="small">Niet geselecteerd</span>' : ''}
    <input data-f="title" value="${esc(c.title)}" aria-label="Titel" maxlength="120">
    <select data-f="song" aria-label="Liedje"><option value="0">Geen liedje</option>${songs.map(s => `<option value="${s.id}"${c.song === s.id ? ' selected' : ''}>${esc(s.title || 'Naamloos')}</option>`).join('')}</select>
    <span class="small rtime">${clock(c.start)}–${clock(c.end)}</span>
    <span class="rbtns">
      ${favHtml(c)}${loopBtn}
      <button class="sm" data-a="cstart" aria-label="Begin op de afspeelpositie" data-tip="Begin = afspeelpositie">${icon('start')}</button>
      <button class="sm" data-a="cend" aria-label="Eind op de afspeelpositie" data-tip="Eind = afspeelpositie">${icon('end')}</button>
      <button class="sm" data-a="csplit" aria-label="Splitsen" data-tip="Splitsen op de afspeelpositie">${icon('scissors')}</button>
      ${i < cur!.chapters.length - 1 ? `<button class="sm" data-a="cmerge" aria-label="Samenvoegen met volgende" data-tip="Samenvoegen met het volgende hoofdstuk">${icon('merge')}</button>` : ''}
      <button class="sm" data-a="cskip" aria-label="Overslaan" data-tip="Geen nummer: dit stuk overslaan bij afspelen">${icon('hop')}</button>
      <button class="sm rm" data-a="cdel" aria-label="Hoofdstuk weghalen" data-tip="Hoofdstuk weghalen (het geluid blijft)">${icon('x')}</button>
    </span>${marksHtml(c, i)}</li>`;
}
const isLoop = (s: Span) => { const l = P.currentLoop(); return mine() && !!l && Math.abs(l.start - s.start) < 0.01 && Math.abs(l.end - s.end) < 0.01 };

function sensHtml() {
  const row = (k: keyof Sensitivity, label: string, min: number, max: number, step: number, fmt: (v: number) => string, tip: string) =>
    `<label class="small" data-tip="${tip}">${label} <input type="range" data-sens="${k}" min="${min}" max="${max}" step="${step}" value="${sens[k]}"> <b data-sv="${k}">${fmt(sens[k])}</b></label>`;
  return `<details class="rsens"${load('akkoord.rec.sensOpen', false) ? ' open' : ''}><summary>Gevoeligheid</summary>
    ${row('music', 'Muziek of praten', -2, 2, 0.5, v => v > 0 ? 'meer muziek' : v < 0 ? 'meer praten' : 'normaal', 'Hoort Akkoord te veel als praten (een zachte akoestische set)? Schuif naar meer muziek. Telt rumoer als muziek? Naar meer praten.')}
    ${row('silence', 'Stilte onder', 20, 50, 1, v => `${v} dB`, 'Hoeveel zachter dan het luide deel telt als stilte')}
    ${row('minSong', 'Kortste nummer', 15, 180, 5, v => clock(v), 'Muziek die korter duurt wordt geen hoofdstuk (inspelen, een riffje)')}
    ${row('gap', 'Pauze binnen een nummer', 2, 30, 1, v => `${v} s`, 'Stiltes binnen een nummer korter dan dit horen er nog bij (een break)')}
    <div class="row"><button class="sm" data-a="reanalyse" data-tip="Opnieuw voorstellen met deze gevoeligheid (vervangt de hoofdstukken en wat er overgeslagen wordt)">Opnieuw voorstellen</button><button class="sm" data-a="sensreset">Standaard</button></div></details>`;
}

function recordingMeta(r: Rec) {
  const setLabel = r.setlist ? `<a href="/setlijsten/${r.setlist}">${esc(r.setlist_name || 'setlijst')}</a>` : '';
  const meta = [fmtDay(r.day, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }), PARTS[r.part]?.toLowerCase(),
    r.event_kind ? `<a href="/planner/${r.day.slice(0, 7)}">${esc(KIND[r.event_kind] ?? r.event_kind)}</a>` : '', setLabel,
    r.duration ? clock(r.duration) : '', r.uploaded_by ? `door ${esc(r.uploaded_by)}` : ''].filter(Boolean);
  return meta.map(m => m.startsWith('<') ? m : esc(m)).join(' · ');
}

function playerHtml(r: Rec) {
  const t = now();
  const evs = dayEvents.get(r.day) ?? [];
  const playingHere = mine() && P.isPlaying(), loop = mine() ? P.currentLoop() : null;
  const sh = shortOf(r);
  return `
    <div class="rhead">
      ${editing ? `<input id="rName" class="lname" value="${esc(r.name)}" placeholder="Naam van de opname" aria-label="Naam" maxlength="120">` : `<h2>${esc(recTitle(r))}</h2>`}
      <p class="small">${r.state === 'draft' ? '<strong>Privéconcept</strong> · Alleen jij ziet deze opname. Kies welke hoofdstukken je als aparte bandversie deelt.' : 'Bandversie · Alleen de gekozen hoofdstukken. Het origineel blijft privé.'}</p>
      <p class="small" id="rMeta">${recordingMeta(r)}</p>
      ${editing ? `<div class="row">
        <input type="date" min="2000-01-01" max="2100-12-31" required id="rDay" value="${esc(r.day)}" aria-label="Datum">
        <select id="rPart" aria-label="Dagdeel"><option value="">Dagdeel</option>${Object.entries(PARTS).map(([k, v]) => `<option value="${k}"${r.part === k ? ' selected' : ''}>${v}</option>`).join('')}</select>
        <select id="rEvent" aria-label="Afspraak">${eventOptions(evs, r.event)}</select>
        <select id="rSet" aria-label="Setlijst">${setOptions(r.own_setlist, r.event && r.setlist && !r.own_setlist ? 'Setlijst van de afspraak' : 'Geen setlijst')}</select>
      </div>` : ''}
      <div class="row">
        ${r.state === 'draft' ? r.edition ? `<button class="pri" data-a="edition">Bandversie openen</button>` :
          `<button class="pri" data-a="publish"${r.chapters.length && !publishing.has(r.id) ? '' : ' disabled'}>${icon('check')} Hoofdstukken publiceren…</button>` : ''}
        ${r.state === 'draft' ? `<button data-a="edit" aria-pressed="${editing}">${editing ? 'Klaar met bewerken' : `${icon('pencil')} Bewerken`}</button>` : ''}
        <button data-a="export" aria-pressed="${exportOpen}" data-tip="Een ingekorte versie (zonder de overgeslagen stukken) downloaden, van alles of van één hoofdstuk">${icon('download')} Downloaden</button>
        ${(editing || r.state === 'published') && r.uploader === app.me?.id ? `${r.state === 'published' ? '<button data-a="unpublish">Weer privé maken</button>' : ''}
          <button data-a="del">${r.edition ? 'Privéorigineel verwijderen' : 'Verwijderen'}</button>` : ''}
        <span class="small" id="rState">${dirty ? 'Niet opgeslagen…' : ''}</span>
      </div>
      ${r.edition ? '<p class="small">Je bandversie staat los van dit origineel. Wijzigingen en verwijderen hebben geen invloed op die versie. Wil je opnieuw publiceren? Maak de bandversie eerst weer privé.</p>' : ''}
      ${sh ? `<p class="small">${icon('hop')} Ingekorte versie (${clock(sh.duration)})${P.playAll() ? ', behalve nu: Alles afspelen staat aan' : ''}.</p>` : ''}
      <p class="small" id="rAnTxt"></p>
      ${exportOpen ? `<div id="rExport" class="rexport">${exportHtml(exRec(r))}</div>` : ''}
      ${editing ? sensHtml() : ''}
    </div>
    <div class="rwave"><canvas id="rCanvas" aria-label="Golfvorm: tik om te spoelen${editing ? ', sleep een rand om een hoofdstuk of overgeslagen stuk aan te passen' : ''}${loopMode ? ', sleep om een stuk te kiezen om te herhalen' : ''}"></canvas>
      <div class="rcl" id="rCl" data-tip="Klik hier om een opmerking op dat moment te plaatsen"></div></div>
    <div class="rtrans">
      <button data-a="prev" aria-label="Vorig hoofdstuk" data-tip="Vorig hoofdstuk (Shift + ←)">${icon('prev')}</button>
      <button class="pri" data-a="play" id="rPlay" aria-label="Afspelen of pauzeren" data-tip="Afspelen / pauze (spatie)">${icon(playingHere ? 'pause' : 'play')}</button>
      <button data-a="next" aria-label="Volgend hoofdstuk" data-tip="Volgend hoofdstuk (Shift + →)">${icon('next')}</button>
      <b id="rTime" class="rtime">${clock(t)} / ${clock(dur())}</b>
      <span id="rNow" class="small"></span>
      <span class="sp"></span>
      <label class="small" data-tip="Afspeelsnelheid (de toonhoogte blijft gelijk)">Snelheid <select id="rSpeed">${SPEEDS.map(v => `<option value="${v}"${P.playSpeed() === v ? ' selected' : ''}>${String(v).replace('.', ',')}×</option>`).join('')}</select></label>
      <button class="sm" data-a="loop" aria-pressed="${!!loop}" data-tip="Herhalen (L): het hoofdstuk dat speelt, of sleep over de golfvorm om een stuk te kiezen (het springt naar hoofdstukranden en markeringen)">${icon('repeat')} ${loop ? `<span class="rtime">${clock(loop.start)}–${clock(loop.end)}</span>` : 'Herhalen'}</button>
      <button class="sm" data-a="mark" data-tip="Markering op de afspeelpositie, bv. “solo begint” (M); [ en ] springen ernaartussen">${icon('flag')} Markering</button>
      <button class="sm" data-a="cmnew" data-tip="Opmerking bij de afspeelpositie (C)">${icon('chat')}</button>
      ${r.state === 'draft' ? `<label class="chk small" data-tip="Ook de overgeslagen stukken (praten, stilte) afspelen"><input type="checkbox" id="rAll"${P.playAll() ? ' checked' : ''}> Alles afspelen</label>` : ''}
      <span class="seg"><button data-a="zout" aria-label="Uitzoomen">−</button><button data-a="zin" aria-label="Inzoomen" data-tip="Inzoomen rond de afspeelpositie">+</button></span>
    </div>
    ${loopMode ? `<p class="small rloophint">${icon('repeat')} Sleep over de golfvorm om het stuk te kiezen dat herhaald wordt.</p>` : ''}
    ${editing ? `<div class="row redit">
      <button class="sm" data-a="addch" data-tip="Een hoofdstuk vanaf de afspeelpositie">${icon('plus')} Hoofdstuk hier</button>
      <button class="sm" data-a="addsk" data-tip="30 seconden overslaan vanaf de afspeelpositie (sleep de randen om aan te passen)">${icon('hop')} Overslaan vanaf hier</button>
      ${r.setlist ? `<button class="sm" data-a="assign" data-tip="De hoofdstukken krijgen de liedjes van de setlijst, in volgorde (pauzes overgeslagen)">${icon('link')} Liedjes uit de setlijst</button>` : ''}
    </div>` : ''}
    <h3>Hoofdstukken</h3>
    <ol class="rchaps" id="rChaps">${r.chapters.map((c, i) => chapterRow(c, i, t)).join('') || `<li class="small pad">${editing ? 'Nog geen hoofdstukken. Speel af en zet ze met “Hoofdstuk hier”, of laat ze opnieuw voorstellen.' : 'Geen hoofdstukken.'}</li>`}</ol>
    ${editing ? `<h3>Overgeslagen <span class="small">${r.skips.length ? clock(r.skips.reduce((a, s) => a + s.end - s.start, 0)) : ''}</span></h3>
      <ul class="rskips">${r.skips.map((s, i) => `<li data-i="${i}"><span class="rtime">${clock(s.start)}–${clock(s.end)}</span><span class="small">${clock(s.end - s.start)}</span>
        <button class="sm" data-a="splay" data-tip="Dit stuk beluisteren (zet Alles afspelen aan)">${icon('listen')} Luisteren</button>
        <button class="sm" data-a="sdel" data-tip="Niet meer overslaan">Toch afspelen</button></li>`).join('') || '<li class="small">Niets.</li>'}</ul>` : ''}
    <section id="rCms" class="rcmsec">${commentsHtml()}</section>`;
}
const exRec = (r: Rec): ExRec => ({ privateDraft: r.state === 'draft', id: r.id, name: recTitle(r), day: r.day, size: r.size, type: r.type, duration: dur(), chapters: r.chapters, skips: r.skips, short: r.short ?? null, file: ups.get(r.id)?.file });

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
  tickUI();
  if (editing && !dayEvents.has(cur.day)) void fillRecordingEvents(cur);
  const mf = m.querySelector<HTMLInputElement>('[data-mkf] input'); if (mf) mf.focus();
}
/** Redraw after the open recording's data changed elsewhere (save result, live). */
function redraw() { if (cur) P.sync(toP(cur)); drawMain() }

// Do not let a queued correction follow the user into a different recording.
async function flushRecording() {
  const c = cur;
  if (saving) await saving;
  if (cur !== c) return false;
  if (dirty) await save();
  return cur === c && !dirty && !saving;
}

export async function openRec(id: number | null, push = true, t?: number) {
  if (!await flushRecording()) return;
  newForm = null; markFor = null; loopMode = false;
  if (id === null) { cur = null }
  else {
    if (cur?.id !== id) exportOpen = false;
    const [r] = await Promise.all([api<Rec>('GET', `/api/recordings/${id}`), loadComments(id)]);
    cur = r.ok ? r.j : null;
    if (cur && !cur.peaks?.length) cur.peaks = undefined;
  }
  if (cur && !mine()) {
    idleT = 0; zoom = 1; viewStart = 0;
    // An idle player takes the recording you open; one that is playing keeps playing until you press play here.
    if (!P.isPlaying() && playable(cur)) P.loadRec(toP(cur), ups.get(cur.id)?.url ?? '');
  } else if (cur) P.sync(toP(cur));
  P.setViewing(cur?.id ?? 0);
  editing = !!cur && cur.state === 'draft';
  if (cur?.state === 'draft' && !cur.edition && !analyses.has(cur.id)) void watchEdition(cur);
  if (t !== undefined && Number.isFinite(t)) seek(t);
  if (push) history.pushState(null, '', cur ? `/opnames/${cur.id}` : '/opnames');
  document.title = `${cur ? recTitle(cur) : 'Opnames'} · Akkoord`;
  drawList(); drawMain();
}

// ---------- playback UI ----------
function stepCh(dir: 1 | -1) {
  if (!cur || !ensure()) return;
  if (!P.step(dir) && dir > 0) toast('Dit is het laatste hoofdstuk.');
}
/** Time, chapter and playhead (the player's clock, or the idle position). */
function tickUI() {
  if (!cur || !active()) return;
  const d = dur(), t = now();
  const tm = document.getElementById('rTime'); if (tm) tm.textContent = `${clock(t)} / ${clock(d)}`;
  const i = chapterAt(t, cur.chapters);
  const nw = document.getElementById('rNow'); if (nw) nw.textContent = i >= 0 ? cur.chapters[i].title : '';
  document.querySelectorAll('#rChaps > li[data-i]').forEach(li => li.classList.toggle('now', +(li as HTMLElement).dataset.i! === i));
  const pb = document.getElementById('rPlay'), on = mine() && P.isPlaying();
  if (pb && pb.dataset.on !== String(on)) { pb.dataset.on = String(on); pb.innerHTML = icon(on ? 'pause' : 'play') }
  // keep the playhead in view when zoomed
  if (zoom > 1 && on) { const w = d / zoom; if (t < viewStart || t > viewStart + w) viewStart = Math.max(0, Math.min(d - w, t - w * 0.1)) }
  drawWave();
}
function toggleLoop() {
  if (!cur || !ensure()) return;
  if (P.currentLoop() || loopMode) { P.setLoop(null); loopMode = false; drawMain(); return }
  const i = chapterAt(now(), cur.chapters);
  if (i >= 0) P.setLoop({ start: cur.chapters[i].start, end: cur.chapters[i].end });
  loopMode = true;
  drawMain();
}
function startMark() {
  if (!cur) return;
  const t = now(), i = chapterAt(t, cur.chapters);
  if (i < 0) { toast('Een markering hoort bij een hoofdstuk: zet de afspeelpositie in een nummer.'); return }
  markFor = { ch: i, t };
  drawMain();
}
async function toggleFav(c: RChapter) {
  if (!cur || !c.song) return;
  const vs = votesFor(c), mineVote = vs.some(v => v.member === app.me?.id);
  if (mineVote) {
    const r = await api('DELETE', `/api/recordings/takes?song=${c.song}`);
    if (r.ok) takes = takes.filter(v => !(v.member === app.me?.id && v.song === c.song));
  } else {
    if (!c.id) { dirty = true; await save() } // chapters made before ids existed get one on the next save
    const ch = cur.chapters.find(x => x.start === c.start && x.song === c.song) ?? c;
    if (!ch.id) { toast('Opslaan lukte niet; probeer het zo nog eens.'); return }
    const r = await api<TakeVote[]>('PUT', '/api/recordings/takes', { song: ch.song, recording: cur.id, chapter: ch.id });
    if (!r.ok) { toast('Dat lukte niet.'); return }
    takes = [...takes.filter(v => v.song !== ch.song), ...r.j];
    toast(`Jouw favoriete take van ${songTitle(ch.song) || 'dit liedje'}.`, 3000, 'nod');
  }
  drawMain();
}

// ---------- waveform ----------
const LANE = 22; // chapter lane height (CSS px)
let cv: HTMLCanvasElement | null = null, dragging: { kind: 'ch' | 'sk'; i: number; edge: 'start' | 'end' } | null = null, scrubbing = false;
let looping: { a: number; x: number } | null = null, loopDraft: { start: number; end: number } | null = null;
const win = () => { const d = dur(), w = d / zoom; viewStart = Math.max(0, Math.min(viewStart, d - w)); return [viewStart, viewStart + w] as const };
const xOf = (t: number, W: number) => { const [a, b] = win(); return ((t - a) / (b - a || 1)) * W };
const tOf = (x: number, W: number) => { const [a, b] = win(); return a + (x / W) * (b - a) };

function setupCanvas() {
  cv = document.getElementById('rCanvas') as HTMLCanvasElement;
  if (!cv) return;
  const lane = document.getElementById('rCl')!;
  lane.onclick = e => {
    if ((e.target as HTMLElement).closest('[data-cm]') || !cur || !dur()) return;
    compose(tOf(e.offsetX, lane.clientWidth));
  };
  laneKey = '';
  cv.onpointerdown = e => {
    if (!cur || !dur()) return;
    const W = cv!.clientWidth, hit = editing ? edgeAt(e.offsetX, e.offsetY) : null;
    cv!.setPointerCapture(e.pointerId);
    if (hit) { dragging = hit; e.preventDefault(); return }
    if (loopMode) { looping = { a: snapT(tOf(e.offsetX, W), W), x: e.offsetX }; return }
    scrubbing = true; seek(tOf(e.offsetX, W));
  };
  cv.onpointermove = e => {
    if (!cur) return;
    const W = cv!.clientWidth, t = tOf(e.offsetX, W);
    if (dragging) { moveEdge(dragging, t); drawWave(); return }
    if (looping) { if (Math.abs(e.offsetX - looping.x) > 4) { loopDraft = loopRange(looping.a, snapT(t, W), dur()); drawWave() } return }
    if (scrubbing) { seek(t); return }
    cv!.style.cursor = editing && edgeAt(e.offsetX, e.offsetY) ? 'ew-resize' : loopMode ? 'col-resize' : 'pointer';
  };
  cv.onpointerup = cv.onpointercancel = e => {
    if (dragging) { dragging = null; if (cur) cur.chapters = keepMarksInside(cur.chapters); queueSave(); redraw() }
    if (looping) {
      const W = cv!.clientWidth;
      if (loopDraft) { P.setLoop(loopDraft); seek(loopDraft.start) } else seek(tOf(e.offsetX, W));
      looping = null; loopDraft = null; drawMain();
    }
    scrubbing = false;
  };
  drawWave();
}
/** Snap a loop edge to chapter edges and markers within 8 px. */
function snapT(t: number, W: number) { const [a, b] = win(); return snap(t, snapPoints(cur!.chapters), (8 / W) * (b - a)) }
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

let hatch: CanvasPattern | null = null, laneKey = '';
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
  const [wa, wb] = win(), key = `${wa.toFixed(2)}|${wb.toFixed(2)}|${W}`;
  const lane = document.getElementById('rCl');
  if (lane && key !== laneKey) { laneKey = key; lane.innerHTML = laneHtml(wa, wb) }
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
  // the loop
  const loop = loopDraft ?? (mine() ? P.currentLoop() : null);
  if (loop) { const a = xOf(loop.start, W), b = xOf(loop.end, W); g.fillStyle = 'rgba(47,158,68,.16)'; g.fillRect(a, top, b - a, bottom - top); g.fillStyle = '#2f9e44'; g.fillRect(a - 1, top, 2, bottom - top); g.fillRect(b - 1, top, 2, bottom - top) }
  // waveform
  const pk = cur.peaks, Pn = pk ? pk.length / 2 : 0;
  const inSkip = (t: number) => cur!.skips.some(s => t >= s.start && t < s.end);
  for (let x = 0; x < W; x++) {
    const t0 = tOf(x, W), t1 = tOf(x + 1, W);
    let lo = 0, hi = 0;
    if (Pn) {
      const i0 = Math.max(0, Math.floor((t0 / d) * Pn)), i1 = Math.min(Pn, Math.max(i0 + 1, Math.ceil((t1 / d) * Pn)));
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
    // markers: a flag on a thin line
    g.font = '500 11px Inter, system-ui, sans-serif';
    for (const m of (c as RChapter).marks ?? []) {
      const x = xOf(m.t, W);
      if (x < 0 || x > W) continue;
      g.fillStyle = '#7a3fd0'; g.fillRect(x - 0.5, top, 1, bottom - top);
      g.beginPath(); g.moveTo(x, top); g.lineTo(x + 7, top + 4); g.lineTo(x, top + 8); g.fill();
      g.fillStyle = ink; g.globalAlpha = 0.85; g.fillText(m.label, x + 9, top + 5, 140); g.globalAlpha = 1;
    }
    g.font = '600 12px Inter, system-ui, sans-serif';
  });
  // analysis: what was heard (only right after an analysis, while editing)
  const rg = editing ? regionsOf.get(cur.id) : undefined;
  if (rg) for (const r of rg) {
    const a = xOf(r.start, W), b = xOf(r.end, W);
    g.fillStyle = r.label === 'music' ? '#2f9e44' : r.label === 'talk' ? '#d9a400' : 'rgba(128,128,128,.5)';
    g.fillRect(a, H - 4, b - a, 4);
  }
  // playhead
  const px = xOf(now(), W);
  g.fillStyle = '#e2462c'; g.fillRect(px - 1, 0, 2, H);
}

// ---------- events ----------
function bind() {
  $('rNew').onclick = async () => { if (!await flushRecording()) return; cur = null; P.setViewing(0); newForm = { day: isoDay(Date.now()), file: null }; history.pushState(null, '', '/opnames'); drawList(); drawMain() };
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
      const stamp = f.lastModified ? isoDay(f.lastModified) : '';
      if (!newForm.manualDay && !new URLSearchParams(location.search).get('dag') && validDay(stamp)) newForm.day = stamp;
      else newForm.day = day || newForm.day;
      drawMain();
      return;
    }
    if (t.id === 'rResume' && cur && t.files?.[0]) { resume(cur, t.files[0]); return }
    if (t.name === 'day' && newForm) { newForm.manualDay = true; newForm.day = t.value; fillFormEvents(); return }
    if (t.id === 'rSpeed') { P.setSpeed(+t.value); return }
    if (t.id === 'rAll') { P.setAll(t.checked); drawMain(); return }
    if (t.closest('#rExport') && cur) { exportChange(t, exRec(cur)); return }
    if (t.dataset.sens) { sens = sensitivity({ ...sens, [t.dataset.sens]: +t.value }); store('akkoord.rec.sens', sens); return }
    if (!cur || !editing) return;
    if (t.id === 'rDay') { changeRecordingDay(t); return }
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
  m.addEventListener('toggle', e => { const d = e.target as HTMLDetailsElement; if (d.classList?.contains('rsens')) store('akkoord.rec.sensOpen', d.open) }, true);
  m.addEventListener('focusout', e => {
    const t = e.target as HTMLInputElement;
    if (t.id === 'rDay' && cur && !t.validity.valid) {
      t.value = cur.day;
      toast('Vul een geldige datum in tussen 2000 en 2100. De vorige datum is behouden.');
    }
  });
  m.addEventListener('input', e => {
    const t = e.target as HTMLInputElement;
    if (t.id === 'rDay') { changeRecordingDay(t); return }
    if (t.dataset.sens) { const k = t.dataset.sens as keyof Sensitivity, v = +t.value, b = m.querySelector(`[data-sv="${k}"]`); if (b) b.textContent = k === 'music' ? (v > 0 ? 'meer muziek' : v < 0 ? 'meer praten' : 'normaal') : k === 'silence' ? `${v} dB` : k === 'minSong' ? clock(v) : `${v} s`; return }
    if (!cur || !editing) return;
    if (t.id === 'rName') { cur.name = t.value; queueSave() }
    if (t.dataset.f === 'title') { cur.chapters[+t.closest<HTMLElement>('[data-i]')!.dataset.i!].title = t.value; queueSave(); drawWave() }
  });
  m.addEventListener('submit', async e => {
    e.preventDefault();
    const f = e.target as HTMLFormElement;
    if (await commentSubmit(f)) return;
    if (f.dataset.mkf !== undefined && cur && markFor) {
      const label = f.querySelector('input')!.value, i = markFor.ch, c = cur.chapters[i];
      if (c && label.trim()) { cur.chapters[i] = addMark(c, markFor.t, label); queueSave() }
      markFor = null; redraw(); return;
    }
    if (f.id !== 'rForm' || !newForm?.file) return;
    (f.querySelector('[type=submit]') as HTMLButtonElement).disabled = true;
    await startUpload(newForm.file, formMeta());
  });
  m.addEventListener('click', async e => {
    const b = (e.target as HTMLElement).closest<HTMLElement>('[data-a],[data-cm]');
    if (!b) return;
    if (await commentAction(b)) return;
    if (b.closest('#rExport') && cur) { if (await exportAction(b, exRec(cur), r => { if (cur?.id === r.id) { cur.short = r.short as Short; redraw() } })) return }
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
  if (a === 'record') { const meta = formMeta(); newForm = null; await recorderAction('start', meta); return }
  if (a?.startsWith('rec')) { await recorderAction(a, formMeta()); return }
  if (!cur) return;
  const c = cur, t = now(), d = dur();
  const ch = c.chapters[i];
  const changed = () => { c.chapters = keepMarksInside(tidy(c.chapters, d)); c.skips = tidy(c.skips, d); queueSave(); redraw() };
  switch (a) {
    case 'play': toggle(); break;
    case 'prev': stepCh(-1); break;
    case 'next': stepCh(1); break;
    case 'zin': case 'zout': {
      const z = Math.max(1, Math.min(64, a === 'zin' ? zoom * 2 : zoom / 2));
      if (z !== zoom) { zoom = z; viewStart = t - d / zoom / 2; drawWave() }
      break;
    }
    case 'loop': toggleLoop(); break;
    case 'cloop':
      if (!ensure()) return;
      if (isLoop(ch)) { P.setLoop(null); loopMode = false } else { P.setLoop({ start: ch.start, end: ch.end }); if (!P.isPlaying()) P.play() }
      drawMain(); break;
    case 'mark': startMark(); break;
    case 'mcancel': markFor = null; drawMain(); break;
    case 'mjump': seek(+b.dataset.t!); break;
    case 'mdel': c.chapters[i] = removeMark(ch, +b.dataset.k!); queueSave(); drawMain(); break;
    case 'fav': await toggleFav(ch); break;
    case 'export': exportOpen = !exportOpen; drawMain(); break;
    case 'cplay': seek(ch.start); if (!P.isPlaying()) P.play(); break;
    case 'edit': editing = !editing; if (!editing && dirty) await save(); drawMain(); break;
    case 'edition': if (c.edition) await openRec(c.edition); break;
    case 'publish': await publishChapters(c); break;
    case 'unpublish':
      if (saving) { toast('Er wordt nog opgeslagen. Probeer het zo opnieuw.'); break }
      await save('draft');
      break;
    case 'del': arm(b, c.state === 'uploading' ? 'Echt weggooien?' : c.edition ? 'Origineel definitief wissen? Bandversie blijft.' : 'Echt verwijderen?', async () => {
      const r = await api('DELETE', `/api/recordings/${c.id}`);
      if (!r.ok && r.status !== 404) { toast('Verwijderen lukte niet.'); return }
      const u = ups.get(c.id); if (u) { u.failed = true; URL.revokeObjectURL(u.url); ups.delete(c.id) }
      analyses.delete(c.id);
      recorderForget(c.id);
      setPend(pend().filter(p => p.id !== c.id));
      list = list.filter(x => x.id !== c.id); dirty = false;
      if (P.playing()?.id === c.id) P.closePlayer();
      await openRec(null); toast('Opname verwijderd.');
    }); break;
    case 'reanalyse': arm(b, 'Vervangt je hoofdstukken. Zeker?', repropose); break;
    case 'sensreset': sens = { ...DEFAULT_SENS }; store('akkoord.rec.sens', sens); drawMain(); break;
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
      if (chapterAt(t, c.chapters) >= 0) { toast('Hier is al een hoofdstuk. Splits het, of zet de afspeelpositie ergens anders.'); return }
      const next = c.chapters.find(x => x.start > t);
      c.chapters.push({ start: t, end: Math.min(next ? next.start : d, t + 180, d), title: `Nummer ${c.chapters.filter(x => x.start < t).length + 1}` });
      changed(); break;
    }
    case 'addsk': c.skips = addSpan(c.skips, { start: t, end: Math.min(d, t + 30) }); changed(); break;
    case 'cstart': if (t >= ch.end - 0.5) { toast('Het begin moet voor het eind liggen.'); return } ch.start = Math.max(i ? c.chapters[i - 1].end : 0, t); changed(); break;
    case 'cend': if (t <= ch.start + 0.5) { toast('Het eind moet na het begin liggen.'); return } ch.end = Math.min(i < c.chapters.length - 1 ? c.chapters[i + 1].start : d, t); changed(); break;
    case 'csplit': {
      if (t <= ch.start + 0.1 || t >= ch.end - 0.1) { toast('Zet de afspeelpositie binnen dit hoofdstuk om het te splitsen.'); return }
      const parts = splitAt(c.chapters, i, t, `Nummer ${i + 2}`);
      const [x, y] = splitMarks(parts[i], parts[i + 1]);
      parts[i] = x; parts[i + 1] = y;
      c.chapters = parts; changed(); break;
    }
    case 'cmerge': {
      const marks = [...(c.chapters[i].marks ?? []), ...(c.chapters[i + 1]?.marks ?? [])];
      const omit = ch.omit || c.chapters[i + 1]?.omit;
      c.chapters = mergeNext(c.chapters, i);
      if (omit) c.chapters[i].omit = true;
      if (marks.length) c.chapters[i] = { ...c.chapters[i], marks };
      changed(); break;
    }
    case 'cskip': c.skips = addSpan(c.skips, { start: ch.start, end: ch.end }); c.chapters.splice(i, 1); changed(); break;
    case 'cdel': c.chapters.splice(i, 1); changed(); break;
    case 'splay': P.setAll(true); seek(c.skips[i].start); if (!P.isPlaying()) P.play(); drawMain(); break;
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
    ${l.map(r => `<a class="rday" href="/opnames/${r.id}"><b>${esc(recTitle(r))}</b><span class="small">${esc([PARTS[r.part], r.duration ? clock(r.duration) : '', r.chapters.length ? `${r.chapters.length} nummers` : '', r.state === 'draft' ? 'privé' : r.state === 'uploading' ? 'onderbroken' : ''].filter(Boolean).join(' · '))}</span></a>`).join('')}
    <a class="rday add" href="/opnames?dag=${day}">${icon('upload')} Opname toevoegen</a>`;
}

/**
 * Song Meer panel: every chapter of this song across recordings, the band's
 * favourite take first. Play one (it keeps playing in the mini player), loop
 * it at a practice speed, or pick your favourite.
 */
export async function songRecordings(el: HTMLElement, songId: number) {
  if (!app.me) return;
  listAt = 0;
  const [l, k] = await Promise.all([listCached(), api<TakeVote[]>('GET', `/api/recordings/takes?song=${songId}`)]);
  let votes: TakeVote[] = k.ok ? k.j : [];
  const all = l.flatMap(r => r.state === 'uploading' ? [] : r.chapters.filter(c => c.song === songId).map(c => ({ r, c, recording: r.id, chapter: c.id, day: r.day })));
  if (!el.isConnected) return;
  if (!all.length) { el.innerHTML = ''; return }
  let hits = orderTakes(all, votes);
  let looping = -1;
  const draw = () => {
    if (!el.isConnected) return;
    const by = votesByTake(votes), playingNow = P.playing(), lp = P.currentLoop();
    el.innerHTML = `<h3>Opnames</h3><ul class="rsong">${hits.map((h, i) => {
      const vs = h.chapter ? by.get(takeKey(h)) ?? [] : [], me = vs.some(v => v.member === app.me?.id);
      const on = playingNow?.id === h.r.id && P.isPlaying() && P.pos() >= h.c.start - 0.5 && P.pos() <= h.c.end;
      const isL = playingNow?.id === h.r.id && !!lp && Math.abs(lp.start - h.c.start) < 0.01;
      return `<li><button class="sm" data-rp="${i}" aria-label="Afspelen" data-tip="Deze opname van het liedje afspelen (speelt door als je verder gaat)">${icon(on ? 'pause' : 'play')}</button>
      <a href="/opnames/${h.r.id}?t=${h.c.start}"><b>${esc(fmtDay(h.r.day, { day: 'numeric', month: 'short', year: 'numeric' }))}</b> <span class="small">${esc([recTitle(h.r), clock(h.c.end - h.c.start), h.r.state === 'draft' ? 'privé' : ''].filter(Boolean).join(' · '))}</span></a>
      <span class="sp"></span>
      ${h.chapter ? `<button class="sm rfav" data-rf="${i}" aria-pressed="${me}" aria-label="Mijn favoriete take" data-tip="${me ? 'Jouw favoriete take (klik om weg te halen)' : 'Kies dit als jouw favoriete take'}${vs.length ? ': ' + esc(vs.map(v => v.name).join(', ')) : ''}">${icon('star')}${vs.length ? ` <b>${vs.length}</b>${avatarStack(vs.map(v => ({ id: v.member, name: v.name })), 14, 3)}` : ''}</button>` : ''}
      <button class="sm" data-rl="${i}" aria-pressed="${isL}" aria-label="Herhalen" data-tip="Herhalen om mee te oefenen">${icon('repeat')}</button></li>
      ${isL && looping === i ? `<li class="rsl"><label class="small">Snelheid <select data-rs>${LOOP_SPEEDS.map(v => `<option value="${v}"${P.playSpeed() === v ? ' selected' : ''}>${String(v).replace('.', ',')}×</option>`).join('')}</select></label><span class="small">de toonhoogte blijft gelijk</span></li>` : ''}`;
    }).join('')}</ul>`;
  };
  draw();
  const start = async (i: number, loop: boolean) => {
    const h = hits[i];
    const g = await api<Rec>('GET', `/api/recordings/${h.r.id}`);
    const r = g.ok ? g.j : h.r;
    P.loadRec(toP(r));
    P.setLoop(loop ? { start: h.c.start, end: h.c.end } : null);
    P.seek(h.c.start);
    P.setUntil(loop ? null : h.c.end);
    P.play();
  };
  P.onPlayer(e => { if (e === 'state' && el.isConnected) draw() });
  el.onclick = async e => {
    const b = (e.target as HTMLElement).closest<HTMLElement>('[data-rp],[data-rl],[data-rf]');
    if (!b) return;
    if (b.dataset.rp) {
      const i = +b.dataset.rp, h = hits[i], p = P.playing();
      if (p?.id === h.r.id && P.isPlaying() && P.pos() >= h.c.start - 0.5 && P.pos() <= h.c.end) { P.pause(); return }
      looping = -1; await start(i, false); return;
    }
    if (b.dataset.rl) {
      const i = +b.dataset.rl, h = hits[i], lp = P.currentLoop();
      if (P.playing()?.id === h.r.id && lp && Math.abs(lp.start - h.c.start) < 0.01) { P.setLoop(null); looping = -1; draw(); return }
      looping = i; await start(i, true); draw(); return;
    }
    if (b.dataset.rf) {
      const h = hits[+b.dataset.rf], me = votes.some(v => v.member === app.me?.id);
      const mineHere = votes.some(v => v.member === app.me?.id && takeKey(v) === takeKey(h));
      const r = mineHere ? await api('DELETE', `/api/recordings/takes?song=${songId}`) : await api<TakeVote[]>('PUT', '/api/recordings/takes', { song: songId, recording: h.r.id, chapter: h.chapter });
      if (!r.ok) { toast('Dat lukte niet.'); return }
      votes = mineHere ? votes.filter(v => v.member !== app.me?.id) : r.j;
      if (!mineHere) toast(me ? 'Je favoriete take is veranderd.' : 'Jouw favoriete take.', 3000, 'nod');
      takes = [...takes.filter(v => v.song !== songId), ...votes.map(v => ({ ...v, song: songId }))];
      hits = orderTakes(all, votes); draw();
    }
  };
  el.onchange = e => { const t = e.target as HTMLSelectElement; if (t.dataset.rs !== undefined) P.setSpeed(+t.value) };
}

// ---------- view ----------
export async function showRecordings(id: number | null) {
  await refresh();
  const q = new URLSearchParams(location.search), t = q.get('t');
  if (id === null && !await flushRecording()) return;
  if (id === null && q.get('dag')) { cur = null; newForm = { day: q.get('dag')!, file: null } }
  else if (id !== null && (id !== cur?.id || t !== null)) await openRec(id, false, t !== null ? +t : undefined);
  else if (id === null && !newForm) cur = null;
  P.setViewing(cur?.id ?? 0);
  document.title = `${cur ? recTitle(cur) : newForm ? 'Opname toevoegen' : 'Opnames'} · Akkoord`;
  drawList(); drawMain();
}

const CSS = `
${EDITION_CSS}
#vRec{display:none}#vRec.active{display:grid;grid-template-columns:270px minmax(0,1fr);width:100%}
#vRec .slist li button{padding-right:9px}
.rbadge{display:inline-block;margin-left:6px;font-size:11px;font-weight:700;border-radius:20px;padding:0 7px;background:color-mix(in srgb,#d9a400 25%,var(--card));color:var(--ink);vertical-align:middle;white-space:nowrap}
h2 .rbadge{font-size:12px}
.recm{overflow:auto;min-height:0;padding:16px 20px 60px}#rBack{display:none}
body.has-recmini .recm,body.has-recmini .setl{padding-bottom:90px}
.rhead{display:grid;gap:6px;max-width:1100px}.rhead p{margin:0}.rhead a{color:var(--sup)}
.rwave{margin:12px 0 0;color:var(--mut);max-width:1400px}
.rwave canvas{display:block;width:100%;height:150px;color:var(--ink);background:var(--card);border-radius:10px;touch-action:none;cursor:pointer}
.rtrans{display:flex;flex-wrap:wrap;gap:6px;align-items:center;max-width:1400px}
.rtrans .chk{margin:0}.rtime{font-variant-numeric:tabular-nums}
.rtrans [aria-pressed=true],.rfav[aria-pressed=true],.rchaps [data-a=cloop][aria-pressed=true],.rsong [aria-pressed=true]{background:var(--ink);color:var(--bg);border-color:var(--ink)}
.rloophint{margin:4px 0}
#rNow{max-width:30ch;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.redit{margin-top:8px}
.rchaps{list-style:none;padding:0;margin:6px 0;display:grid;gap:4px;max-width:1100px}
.rchaps>li{display:flex;align-items:center;gap:8px;flex-wrap:wrap;background:var(--card);border:1px solid var(--line);border-radius:10px;padding:5px 8px}
.rchaps>li.now{border-color:var(--acc);box-shadow:inset 3px 0 0 var(--acc)}
.rchaps .n{width:1.6em;text-align:right;color:var(--mut);font-variant-numeric:tabular-nums}
.rchaps .rt{flex:1 1 200px}.rchaps .rt a{color:var(--sup)}
.rchaps input[data-f=title]{flex:1 1 180px;min-height:32px}.rchaps select{min-height:32px;max-width:220px}
.rchaps .rbtns{display:inline-flex;gap:2px;flex-wrap:wrap}.rchaps .rm,.rmk .rm{border:0;background:none;color:var(--mut)}
.rfav .avs{margin-left:2px}
.rmks{flex:1 1 100%;display:flex;flex-wrap:wrap;gap:4px;padding-left:2.4em}
.rmk{display:inline-flex;align-items:center}.rmk .ic{color:#7a3fd0}
.rmkf{display:inline-flex;gap:4px;align-items:center}.rmkf input{min-height:32px}
.rskips{list-style:none;padding:0;margin:4px 0;display:grid;gap:3px;max-width:700px}
.rskips li{display:flex;gap:8px;align-items:center;flex-wrap:wrap}
.rsens{max-width:1100px}.rsens summary{cursor:pointer;font-weight:600;font-size:13.5px}.rsens label{display:flex;gap:8px;align-items:center;margin:4px 0}.rsens input[type=range]{width:160px}
.rform{display:grid;gap:10px;max-width:640px}.rform p{margin:0}
.rpick{display:block;border:2px dashed var(--line);border-radius:12px;padding:18px;text-align:center;cursor:pointer;font-weight:600}
.rpick:hover{border-color:var(--mut)}.rpick input{position:absolute;opacity:0;width:1px;height:1px}
.rnote{background:color-mix(in srgb,#d9a400 16%,var(--card));border-radius:10px;padding:8px 10px}
.rprog{height:10px;border-radius:6px;background:var(--card);overflow:hidden;border:1px solid var(--line)}
.rprog i{display:block;height:100%;background:var(--acc);transition:width .3s}.rprog.an i{background:#2f9e44}
.rday{display:grid;gap:1px;padding:6px 10px;border-radius:8px;background:var(--card);color:inherit;text-decoration:none;margin-top:4px}
.rday:hover b{text-decoration:underline}.rday.add{display:flex;gap:6px;align-items:center;background:none;border:1px dashed var(--line);font-size:13px}
.rsong{list-style:none;padding:0;margin:0;display:grid;gap:4px}.rsong li{display:flex;gap:6px;align-items:center}.rsong .sp{flex:1}
.rsong a{color:inherit;text-decoration:none}.rsong a:hover b{text-decoration:underline}.rsong .rsl{padding-left:40px;gap:10px}
.rcmsec{margin-top:10px}
@media (max-width:900px){#vRec.active{grid-template-columns:minmax(0,1fr)}#vRec.has-rec .slist{display:none}#vRec:not(.has-rec) .recm{display:none}#rBack{display:inline-block}}
@media print{#vRec{display:none!important}}`;

export function initRecordings() {
  const v = $('vRec');
  v.innerHTML = `<aside class="slist" aria-label="Opnames"><button class="pri" id="rNew">${icon('upload')} Opname toevoegen</button><div id="rList"></div></aside>
    <section class="recm" aria-label="Opname"><button id="rBack" class="sm" aria-label="Terug naar de lijst">${icon('back')}</button><div id="rMain"></div></section>`;
  document.head.append(Object.assign(document.createElement('style'), { id: 'recCss', textContent: CSS + COMMENT_CSS + EXPORT_CSS + RECORD_CSS }));
  P.initPlayer();
  P.onPlayer(() => { if (active() && mine()) tickUI() });
  initComments({ recId: () => cur?.id ?? 0, seek, now, clock, redraw: () => { laneKey = ''; drawWave() } });
  initRecorder({
    opened: async (id: number) => { await refresh(); await openRec(id) },
    analysed: (id: number, a: Analysis, duration: number) => {
      lastAn = { id, a, real: duration };
      analyses.set(id, { frac: 1, state: 'done', msg: '', replace: false, result: { ...proposal(a, duration), peaks: toPeaks(a, 4000) } });
    },
    complete: async (id: number) => {
      if (cur?.id === id) { const g = await api<Rec>('GET', `/api/recordings/${id}`); if (g.ok) cur = g.j }
      await applyAnalysis(id); await refresh();
      if (cur?.id === id) await openRec(id, false); else drawList();
    },
    redraw: () => { drawList(); drawMain() },
  });
  bind();
  addEventListener('resize', () => drawWave());
  addEventListener('keydown', e => {
    if (!active() || !cur || cur.state === 'uploading' || !$('stage').hidden || document.querySelector('dialog[open]')) return;
    const t = e.target as HTMLElement;
    if (t.closest('input:not([type=checkbox]):not([type=range]),select,textarea,[contenteditable]') || (e.key === ' ' && t.closest('button,a')) || e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.key === ' ') { e.preventDefault(); toggle() }
    else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      e.preventDefault();
      const dir = e.key === 'ArrowLeft' ? -1 : 1;
      if (e.shiftKey) stepCh(dir); else seek(now() + dir * 5);
    }
    else if (e.key === 'c' || e.key === 'C') { e.preventDefault(); compose(now()) }
    else if (e.key === 'm' || e.key === 'M') { e.preventDefault(); startMark() }
    else if (e.key === 'l' || e.key === 'L') { e.preventDefault(); toggleLoop() }
    else if (e.key === '[' || e.key === ']') { const k = stepMark(now(), cur.chapters, e.key === ']' ? 1 : -1); if (k !== null) seek(k) }
  });
  addEventListener('beforeunload', e => { if ([...ups.values()].some(u => !u.done && !u.failed) || dirty || saving || recorderBusy()) e.preventDefault() });
  onLive(async e => {
    if (e.type !== 'changed' || e.topic !== 'recordings') return;
    listAt = 0;
    if (!app.me) return;
    if (e.path?.startsWith('/api/recordings/takes')) { const k = await api<TakeVote[]>('GET', '/api/recordings/takes'); if (k.ok) { takes = k.j; if (active() && cur && !dirty) drawMain() } return }
    const cm = /^\/api\/recordings\/(\d+)\/comments/.exec(e.path ?? '');
    if (cm) { if (active() && cur?.id === +cm[1]) await commentsChanged(+cm[1]); return }
    const id = Number(/^\/api\/recordings\/(\d+)$/.exec(e.path ?? '')?.[1]);
    if (id && (cur?.id === id || P.playing()?.id === id)) {
      const current = await api<Rec>('GET', `/api/recordings/${id}`);
      if (current.status === 404) {
        if (P.playing()?.id === id) P.closePlayer();
        if (cur?.id === id) {
          cur = null; dirty = false; peaksDirty = false; clearTimeout(saveT);
          P.setViewing(0); drawMain();
          if (active()) { history.replaceState(null, '', '/opnames'); document.title = 'Opnames · Akkoord' }
        }
      }
    }
    if (!active()) return;
    const r = await api<Rec[]>('GET', '/api/recordings');
    if (r.ok) { list = r.j; listAt = Date.now(); drawList() }
    if (cur && cur.state === 'draft' && r.ok && cur.edition !== list.find(x => x.id === cur?.id)?.edition) {
      cur.edition = list.find(x => x.id === cur?.id)?.edition;
      if (!dirty && !saving) drawMain();
    }
    if (cur && !dirty && !saving && !dragging && !markFor && e.path?.startsWith(`/api/recordings/${cur.id}`)) {
      const g = await api<Rec>('GET', `/api/recordings/${cur.id}`);
      if (g.ok && (g.j.rev !== cur.rev || g.j.short?.id !== cur.short?.id) && !dirty) { cur = { ...g.j, peaks: g.j.peaks?.length ? g.j.peaks : cur.peaks }; redraw() }
      else if (!g.ok && g.status === 404) { cur = null; drawMain() }
    } else if (cur && e.path && /^\/api\/recordings\/\d+\/complete/.test(e.path)) {
      // a condensed version of this recording may have landed
      const g = await api<Rec>('GET', `/api/recordings/${cur.id}`);
      if (g.ok && g.j.short?.id !== cur.short?.id) { cur.short = g.j.short; redraw() }
    }
  });
}
