// The recording editor ("Bewerken", /opnames/{id}/bewerken): a full-window
// shell over the app for one recording (UX §4d). Listening stays the simple
// view in recordings.ts; this is where segments, levels and detection
// suggestions are worked on.
//
//   top bar      the name, save state, shortcuts (?), Klaar
//   transport    play/pause, time, J/K/L, loop, speed, "Speel zoals de band hoort", level meter
//   toolbar      the verbs (Splitsen, Samenvoegen, Overslaan, Koppelen, Verwijderen),
//                Naar stilte, undo/redo, zoom
//   overview     the whole recording with a draggable view window
//   main         ruler, segment lane and a large waveform at the level the band hears
//   side         the selected segment, Niveau, Voorstel, all segments, Gegevens
//
// The model is timeline.ts (song and pause segments over chapters + skips),
// zooming is viewport.ts and levels are levels.ts: all pure and tested. The
// editor plays everything, skips included, unless "Speel zoals de band hoort"
// is on. Saving, undo and the analysis stay with recordings.ts (the host).

import { t as labelText } from './i18n.ts';
import type { VerList } from './versions.ts';
import { api, esc, owner, toast, load, store, onCtx, ctxMenu, type CtxItem } from './core.ts';
import { icon } from './icons.ts';
import { clockCardHtml } from './media.ts';
import * as P from './recplayer.ts';
import * as T from '../music/timeline.ts';
import * as V from '../music/viewport.ts';
import * as L from '../music/levels.ts';
import { auditionPlan } from '../music/recedit.ts';
import { addMark, removeMark } from '../music/recmarks.ts';
import { levelFor, range as peakRange, coarse, onPeaks } from './recpeaks.ts';
import type { Sensitivity, Region } from '../music/segment.ts';
import { takeName, takeLine, subtitleOf } from '../music/takename.ts';
import { songFacts } from './takepills.ts';
import { verb, byPointer } from './touch.ts';

type Chapter = T.TChapter;
export interface StudioRec {
  id: number; name: string; day: string; part: string; event?: number; own_setlist?: number; setlist?: number; setlist_name?: string;
  duration: number; chapters: Chapter[]; skips: T.Span[]; peaks?: number[]; state: string; visibility: string; rev: number;
  gain?: number; norm?: boolean; peak_ref?: number | null; proxy?: string; peak_rate?: number; uploader?: number;
  /** Editions: recordings published from chosen songs of this one (the source stays private), or the source of this one. */
  editions?: { id: number; name: string }[]; source?: { id: number; name: string } | null;
  /** A source's chapters as the band has them (server: published), and whether this is a take. */
  published?: { chapter: string; state: 'published' | 'changed' | 'withdrawn'; take?: number; parts_ready?: boolean }[]; take?: boolean;
}
export interface Proposal { chapters: Chapter[]; skips: T.Span[] }
export interface StudioHost {
  rec(): StudioRec | null;
  songs(): { id: number; title: string; key?: string; status?: string; artist?: string }[];
  dur(): number;
  now(): number;
  seek(t: number): void;
  toggle(): void;
  ensure(): boolean;
  /** The edit document of rec() changed (chapters, skips, gain, norm): one undo step (same key: one step), save, sync the player. */
  changed(key?: string): void;
  /** Metadata changed (name, day, part, event, setlist): save. */
  meta(): void;
  /** The day changed (a valid one): resets the event, and the event's setlist; saves. */
  day(day: string): void;
  undo(redo: boolean): void;
  canUndo(): boolean;
  canRedo(): boolean;
  saveState(): string;
  quietNear(t: number, on: boolean): Promise<number>;
  snapOn(): boolean;
  setSnap(on: boolean): void;
  shuttle(k: 'j' | 'k' | 'l'): void;
  /** The detection's proposal for this recording (null: none yet). */
  proposal(): Proposal | null;
  /** Make a new proposal with the sensitivity (from this session's analysis, or by analysing again). */
  propose(): void;
  dropProposal(): void;
  analysing(): string;
  regions(): Region[] | undefined;
  sens(): Sensitivity;
  setSens(s: Partial<Sensitivity>): void;
  defaultSens(): void;
  normDb(): number;
  eventOptions(): string;
  setOptions(): string;
  assignSetlist(): Promise<void>;
  /** "Selectie publiceren als eigen opname": the chosen songs (chapter ids, in time order) become a recording of their own. */
  publishSelection(chapters: string[]): Promise<void>;
  /** Publishing (UX §4d): may this member publish (the uploader), is it busy, and "Bijwerken": republish the changed songs. */
  canPublish(): boolean;
  publishing(): boolean;
  publishUpdate(): Promise<void>;
  close(): void;
}

let host: StudioHost;
let root: HTMLElement;
let open = false, openId = 0;
let view: V.View = { start: 0, span: 0 };
let sel: T.Span | null = null; // the selected segment, by its span (survives edits)
let selB = -1; // a selected boundary: the arrow keys nudge it
let bounds: number[] = []; // session-only split points in pauses
let preview: { doc: T.Doc; text: string } | null = null;
let rejected = new Set<string>();
let picked = new Set<string>(); // songs chosen for an edition (chapter keys)
let helpOpen = false;
let band = false; // "Speel zoals de band hoort"
let raf = 0;
let lv: { amp: Float32Array; step: number } | null = null; // amplitudes for measuring (server's coarse peaks or the overview)
let lvFor = 0;
let measuredRef: number | null | undefined;
let measurement = 0;
const PALETTE = ['#e2462c', '#2f6fd6', '#2f9e44', '#b5179e', '#c98a00', '#0d9488'];
const RULER = 18, LANE = 28;

// ---------- small helpers ----------
const rec = () => host.rec();
const dur = () => host.dur();
const doc = (): T.Doc => { const r = rec()!; return { chapters: r.chapters, skips: r.skips, bounds } };
const segs = () => rec() ? T.toSegments(doc(), dur()) : [];
const selIdx = (ss = segs()) => T.findSeg(ss, sel);
const songTitle = (id?: number) => host.songs().find(s => s.id === id)?.title ?? '';
const clock = V.clockT;
const sugKey = (s: T.Suggestion) => `${s.kind}|${s.skip}|${Math.round(s.start)}|${Math.round(s.end)}`;
const isTouch = (e: PointerEvent) => e.pointerType === 'touch' || e.pointerType === 'pen';
const levelOf = (): L.Level => { const r = rec()!; return { norm: r.norm !== false, normDb: host.normDb(), gain: r.gain ?? 0 } };
/** The gain (dB) the band hears at t, relative to the file. */
const dbAt = (t: number) => L.recDb(levelOf()) + L.chapterDb(t, rec()!.chapters);
/** A chapter's key for the selection: its id, or its start before the server gave it one. */
const chKey = (c: Chapter) => c.id ?? '@' + c.start;
const isPicked = (s: T.Seg) => s.kind === 'song' && !!rec()?.chapters[s.ch] && picked.has(chKey(rec()!.chapters[s.ch]));
/** The chosen songs as they are now (chapters that went away drop out). */
function pickedChapters(): Chapter[] {
  const r = rec();
  if (!r) return [];
  const have = r.chapters.filter(c => picked.has(chKey(c)));
  picked = new Set(have.map(chKey));
  return have;
}
function togglePick(s: T.Seg | undefined) {
  if (!s || s.kind !== 'song') { toast('Alleen liedjes kun je kiezen voor een eigen opname.'); return }
  const k = chKey(rec()!.chapters[s.ch]);
  if (picked.has(k)) picked.delete(k); else picked.add(k);
  drawAll();
}
const segColor = (s: T.Seg) => s.kind === 'song' ? PALETTE[s.ch % PALETTE.length] : '#8a8a8a';

export const studioOpen = () => open;

/** Apply a new document from one of the verbs. */
function apply(d: T.Doc | null, key = '', select?: T.Span | null): boolean {
  const r = rec();
  if (!d || !r) return false;
  r.chapters = d.chapters as Chapter[]; r.skips = d.skips; bounds = d.bounds ?? [];
  if (select !== undefined) sel = select;
  preview = null;
  host.changed(key);
  drawAll();
  return true;
}

// ---------- the verbs (with a description for the preview) ----------
type Verb = 'split' | 'merge' | 'skip' | 'link' | 'remove' | 'song';
interface Plan { doc: T.Doc | null; text: string; why?: string; select?: T.Span | null }

/** What a verb would do to the selected segment (or the one at the playhead), without doing it. */
function plan(v: Verb, at?: number): Plan {
  const r = rec();
  if (!r) return { doc: null, text: '' };
  const ss = segs(), t = at ?? host.now();
  let i = selIdx(ss);
  if (v === 'split' || i < 0) i = T.segAt(ss, v === 'split' ? t : host.now());
  const s = ss[i], D = dur(), d = doc();
  if (!s) return { doc: null, text: '', why: 'Kies eerst een segment.' };
  const name = T.segName(d, s, songTitle);
  switch (v) {
    case 'split': {
      const n = T.split(d, D, t);
      if (!n) return { doc: null, text: '', why: 'Zet de afspeelpositie binnen een segment, niet vlak bij een rand.' };
      return { doc: n, text: s.kind === 'song' ? `Splitsen: “${name}” wordt twee liedjes, geknipt op ${clock(t)}. Het tweede deel krijgt een nieuwe naam.` : `Splitsen: deze pauze wordt twee pauzes, geknipt op ${clock(t)}. Daarna kun je elk deel apart overslaan of tot liedje maken.`, select: { start: s.start, end: t } };
    }
    case 'merge': {
      const nx = ss[i + 1];
      if (!nx) return { doc: null, text: '', why: 'Dit is het laatste segment: er is geen volgend segment om mee samen te voegen.' };
      const n = T.merge(d, D, i);
      const keep = s.kind === 'song' ? name : nx.kind === 'song' ? T.segName(d, nx, songTitle) : '';
      return { doc: n, text: keep ? `Samenvoegen: “${name}” en “${T.segName(d, nx, songTitle)}” worden samen één liedje “${keep}” (${clock(s.start)}–${clock(nx.end)}).` : `Samenvoegen: de twee pauzes worden één pauze (${clock(s.start)}–${clock(nx.end)}).`, select: { start: s.start, end: nx.end } };
    }
    case 'skip': {
      const n = T.setSkip(d, D, i, !s.skip);
      return { doc: n, text: s.skip ? `Overslaan uit: de band hoort “${name}” (${clock(s.end - s.start)}) weer.` : `Overslaan aan: bij luisteren springt de speler over “${name}” heen (${clock(s.end - s.start)}). In de editor hoor je het nog wel.`, select: s };
    }
    case 'remove': {
      if (s.kind !== 'song') return { doc: null, text: '', why: 'Een pauze kun je niet verwijderen: het geluid blijft altijd staan. Zet Overslaan aan, of voeg hem samen met een liedje.' };
      return { doc: T.remove(d, D, i), text: `Verwijderen: “${name}” is dan geen liedje meer maar een pauze. Het geluid blijft staan.`, select: s };
    }
    case 'song': {
      if (s.kind !== 'pause') return { doc: null, text: '', why: 'Dit is al een liedje.' };
      return { doc: T.toSong(d, D, i), text: `Liedje maken: deze pauze (${clock(s.start)}–${clock(s.end)}) wordt een liedje dat de band hoort.`, select: s };
    }
    case 'link':
      return { doc: null, text: s.kind === 'song' ? `Koppelen: kies hiernaast welk liedje “${name}” is.` : 'Koppelen: kies hiernaast een liedje; deze pauze wordt dan dat liedje.' };
  }
}

function run(v: Verb, at?: number) {
  if (v === 'link') { focusSong(); return }
  const p = plan(v, at);
  if (!p.doc) { if (p.why) toast(p.why, 5000); return }
  apply(p.doc, '', p.select);
}

function focusSong() {
  const ss = segs();
  if (selIdx(ss) < 0) { const i = T.segAt(ss, host.now()); if (i >= 0) sel = ss[i]; drawSide() }
  const s = root.querySelector<HTMLSelectElement>('#reSong');
  if (!s) return;
  s.focus();
  try { (s as any).showPicker?.() } catch { /* not allowed without a gesture */ }
}

// ---------- boundaries: drag, snap, nudge ----------
/** Snap a dragged boundary to nearby boundaries, the playhead and markers (within px), unless exact. */
function magnet(t: number, i: number, W: number): number {
  const ss = segs(), pts = [host.now(), ...ss.slice(0, -1).map(s => s.end).filter((_, k) => k !== i), ...rec()!.chapters.flatMap(c => (c.marks ?? []).map(m => m.t))];
  const tol = (8 / W) * view.span;
  let best = t, bd = tol;
  for (const p of pts) { const d = Math.abs(p - t); if (d < bd) { bd = d; best = p } }
  return best;
}
let dragSeq = 0;
async function snapBoundary(i: number, exact: boolean, key: string) {
  const ss = segs(), b = ss[i];
  if (!b || exact || !host.snapOn()) return;
  const t = b.end, q = await host.quietNear(t, true), [lo, hi] = T.boundaryRange(segs(), i);
  if (q !== t && q > lo && q < hi) apply(T.moveBoundary(doc(), dur(), i, q), key); // the same undo step as the drag
}
function nudge(dt: number) {
  const ss = segs();
  if (selB < 0 || selB >= ss.length - 1) return;
  const t = ss[selB].end + dt;
  if (apply(T.moveBoundary(doc(), dur(), selB, t), 'nudge:' + selB)) {
    const n = segs();
    selB = T.boundaryNear(n, Math.max(0, t), Math.abs(dt) + 0.6);
    host.seek(n[selB]?.end ?? t);
  }
}

// ---------- levels: measuring ----------
async function measure() {
  const r = rec();
  if (!r) return;
  lvFor = r.id;
  const ticket = ++measurement;
  measuredRef = r.peak_ref;
  // Normalization uses the browser's measured overview. Use that same
  // reference for clipping, especially for quiet files where absolute
  // 8-bit server peaks lose resolution. Older recordings lack this reference.
  const c = r.peak_rate && (r.peak_ref == null || !r.peaks?.length) ? await coarse(r.id) : null;
  if (ticket !== measurement || rec()?.id !== r.id) return;
  if (c) lv = c;
  else if (r.peaks?.length) lv = { amp: L.amplitudes(r.peaks, r.peak_ref), step: dur() / (r.peaks.length / 2) };
  else lv = null;
  drawLevels(); drawCanvas();
}

// ---------- shell ----------
function shell(): string {
  const r = rec()!;
  return `<header class="re-top">
      <input id="reName" class="re-name" value="${esc(r.name)}" placeholder="Naam van de opname" aria-label="Naam van de opname" maxlength="120">
      <span id="reSrc"></span>
      <span class="small re-state" id="reState"></span>
      <span class="sp"></span>
      <button class="sm" data-e="help" aria-label="Sneltoetsen" data-tip="Alle sneltoetsen (?)">?</button>
      <button class="pri" data-e="done" data-tip="${labelText('runband.finishEdit')}">${icon('check')} ${labelText('runband.finish')}</button>
    </header>
    <div class="re-trans" role="toolbar" aria-label="Afspelen">
      <div class="rc-badge"></div>
      <button data-e="prev" aria-label="Vorig segment" data-tip="Naar het begin van het vorige segment (Shift + ←)">${icon('prev')}</button>
      <button class="pri" data-e="play" id="rePlay" aria-label="Afspelen of pauzeren" data-tip="Afspelen / pauze (spatie)">${icon('play')}</button>
      <button data-e="next" aria-label="Volgend segment" data-tip="Naar het volgende segment (Shift + →)">${icon('next')}</button>
      <b class="rtime re-time" id="reTime">0:00,0</b>
      <button class="sm re-more" data-e="more" aria-expanded="false">Meer gereedschap</button>
      <span class="seg" role="group" aria-label="Shuttle">
        <button class="sm" data-e="j" data-tip="J: terug en afspelen (vaker drukken: verder terug)">J</button><button class="sm" data-e="k" data-tip="K: stop">K</button><button class="sm" data-e="l" data-tip="L: afspelen; nog eens drukken: sneller (1,5×, 2×, 3×)">L</button>
      </span>
      <button class="sm" data-e="loop" id="reLoop" aria-pressed="false" data-tip="Het gekozen segment herhalen (R)">${icon('repeat')} Herhalen</button>
      <label class="small" data-tip="Afspeelsnelheid (de toonhoogte blijft gelijk)">Snelheid <select id="reSpeed">${[0.5, 0.75, 1, 1.25, 1.5].map(v => `<option value="${v}"${P.playSpeed() === v ? ' selected' : ''}>${String(v).replace('.', ',')}×</option>`).join('')}</select></label>
      <label class="chk small re-band" data-tip="Aan: je hoort het zoals de band het hoort, de overgeslagen stukken worden overgeslagen. Uit (standaard in de editor): je hoort alles, ook wat overgeslagen wordt, zodat je het kunt beoordelen. (B)"><input type="checkbox" id="reBand"${band ? ' checked' : ''}> Speel zoals de band hoort</label>
      <span class="sp"></span>
      <span class="re-meter" data-tip="Het niveau dat de band hoort, na normaliseren en volume. Rood: te hard (vervormt)."><i id="reMeterBar"></i><b id="reMeterTxt" class="small">−∞</b></span>
      <button class="sm" data-e="tab-level" id="reGainChip" data-tip="Niveau: normaliseren en volume van de hele opname">${icon('gain')} <span id="reGainTxt"></span></button>
    </div>
    <div class="re-tools" role="toolbar" aria-label="Bewerken">
      <button class="sm" data-v="split" data-tip="Splitsen (S): knip het segment op de afspeelpositie in twee. Een liedje wordt twee liedjes; er gaat geen geluid verloren.">${icon('scissors')} Splitsen</button>
      <button class="sm" data-v="merge" data-tip="Samenvoegen (V): maak van het gekozen segment en het volgende één segment. Is een van beide een liedje, dan wordt het samen dat liedje.">${icon('merge')} Samenvoegen</button>
      <button class="sm" data-v="skip" data-tip="Overslaan aan/uit (O): of de band dit stuk hoort. Aan: bij luisteren springt de speler eroverheen (praten, stemmen, stilte). In de editor hoor je alles.">${icon('hop')} Overslaan</button>
      <button class="sm" data-v="link" data-tip="Koppelen aan liedje (Enter): zeg welk liedje van de band dit is. Een pauze wordt dan dat liedje.">${icon('link')} Koppelen</button>
      <button class="sm" data-v="song" data-tip="Liedje maken (N): deze pauze is toch een liedje.">${icon('plus')} Liedje maken</button>
      <button class="sm" data-v="remove" data-tip="Verwijderen (Delete): het liedje wordt een pauze. Het geluid blijft staan.">${icon('x')} Verwijderen</button>
      <span class="re-div"></span>
      <button class="sm re-pub" data-e="pubsel" id="rePub">${icon('share')} <span id="rePubL">Selectie publiceren</span> <b id="rePubN"></b></button>
      <span class="re-div"></span>
      <button class="sm" data-e="snap" id="reSnap" aria-pressed="${host.snapOn()}" data-tip="Naar stilte: een rand die je loslaat springt naar het stilste punt in de buurt (houd Alt ingedrukt voor precies waar je hem zet)">${icon('magnet')} Naar stilte</button>
      <span class="seg"><button class="sm" data-e="undo" id="reUndo" aria-label="Ongedaan maken" data-tip="Ongedaan maken (Ctrl/Cmd + Z)">${icon('undo')}</button><button class="sm" data-e="redo" id="reRedo" aria-label="Opnieuw" data-tip="Opnieuw (Shift + Ctrl/Cmd + Z)">${icon('redo')}</button></span>
      <span class="sp"></span>
      <span class="seg" role="group" aria-label="Zoomen">
        <button class="sm" data-e="zout" aria-label="Uitzoomen" data-tip="Uitzoomen (−). Ctrl/Cmd + scrollen of knijpen zoomt waar je wijst">−</button>
        <button class="sm" data-e="zin" aria-label="Inzoomen" data-tip="Inzoomen rond de afspeelpositie (+)">+</button>
        <button class="sm" data-e="fitseg" data-tip="Het gekozen segment passend in beeld (F)">Segment</button>
        <button class="sm" data-e="fitall" data-tip="De hele opname in beeld (0)">Alles</button>
      </span>
    </div>
    <p class="re-hint small" id="reHint" aria-live="polite"></p>
    <div class="re-body">
      <div class="re-waves">
        <canvas id="reOv" class="re-ov" aria-label="Overzicht van de hele opname: sleep het kader om te schuiven, klik om ernaartoe te gaan"></canvas>
        <div class="re-mainwrap"><canvas id="reMain" class="re-main" aria-label="Golfvorm: klik om te spoelen, sleep de achtergrond om te schuiven, sleep een rand om een segment aan te passen, sleep de afspeellijn om te scrubben"></canvas></div>
        <p class="small re-legend">${icon('scissors')} Sleep een rand (Alt: precies). Scrollen schuift, Ctrl/Cmd + scrollen of knijpen zoomt. ${byPointer('Klik op een rand en gebruik ← → om hem te verschuiven.', '')}</p>
      </div>
      <aside class="re-side" id="reSide" aria-label="Segment en niveau"></aside>
    </div>
    <div class="re-help" id="reHelp" hidden></div>`;
}

function drawAll() { if (!open) return; drawTop(); drawSource(); drawSide(); drawTools(); drawCanvas() }

function drawTop() {
  const st = root.querySelector('#reState'); if (st) st.textContent = host.saveState();
  const u = root.querySelector<HTMLButtonElement>('#reUndo'), r = root.querySelector<HTMLButtonElement>('#reRedo');
  if (u) u.disabled = !host.canUndo();
  if (r) r.disabled = !host.canRedo();
  const s = root.querySelector('#reSnap'); if (s) s.setAttribute('aria-pressed', String(host.snapOn()));
  const g = root.querySelector('#reGainTxt'); if (g) g.textContent = L.fmtDb(L.recDb(levelOf()));
}

function drawSource() {
  const el = root.querySelector('#reSrc'), r = rec();
  if (!el || !r) return;
  const eds = r.editions ?? [];
  el.innerHTML = [
    r.source ? `<a class="rbadge re-ed" href="/opnames/${r.source.id}" data-tip="Deze opname is een eigen opname gemaakt uit “${esc(r.source.name)}”">Editie van ${esc(r.source.name)}</a>` : '',
    r.visibility === 'private' ? `<span class="rbadge own" data-tip="De bron: alleen jij (en wie meekijkt) ziet en hoort deze opname. Wat je met Selectie publiceren deelt, wordt een aparte opname.">${icon('lock')} Privé bron</span>` : '',
    eds.length ? `<span class="small re-eds">Gepubliceerd als: ${eds.map(e => `<a href="/opnames/${e.id}">${esc(e.name)}</a>`).join(', ')}</span>` : '',
  ].join(' ');
}

/** Chapters whose take differs from the source now (and are still in the selection): "Bijwerken (n)". */
const changedN = () => { const r = rec(); return r ? (r.published ?? []).filter(p => p.state === 'changed' && !r.chapters.find(c => c.id === p.chapter)?.omit).length : 0 };
function drawTools() {
  const n = pickedChapters().length, pb = root.querySelector<HTMLButtonElement>('#rePub'), pn = root.querySelector('#rePubN'), pl = root.querySelector('#rePubL');
  // One publishing action: the songs picked here, else Bijwerken for what changed since, else the saved choice in the dialog.
  const r = rec()!, upd = !n && changedN() > 0, busy = host.publishing();
  if (pb) {
    pb.hidden = !!r.take;
    pb.disabled = busy || !host.canPublish() || !r.chapters.length;
    pb.dataset.e = upd ? 'pubupd' : 'pubsel';
    pb.classList.toggle('pri', upd || n > 0);
    pb.dataset.tip = !host.canPublish() ? 'Alleen wie de opname uploadde, publiceert voor de band.' : busy ? 'De takes worden gemaakt…'
      : upd ? 'Bijwerken: wat je na het publiceren veranderde (randen, knippen, volume, titel) naar de band; gesprek en favorieten blijven'
      : n ? 'De gekozen liedjes publiceren: elk wordt een eigen take voor de band. Deze opname en het geluid ervan blijven privé.'
      : `Selectie publiceren: kies welke nummers elk een eigen take voor de band worden${byPointer(' (Shift- of Cmd-klik kiest liedjes hier)', '')}. Deze opname blijft privé.`;
  }
  if (pl) pl.textContent = busy ? 'Takes worden gemaakt…' : upd ? 'Bijwerken' : 'Selectie publiceren';
  if (pn) pn.textContent = n ? `(${n})` : upd ? `(${changedN()})` : '';
  for (const b of root.querySelectorAll<HTMLButtonElement>('[data-v]')) {
    const v = b.dataset.v as Verb, p = v === 'link' ? { doc: {} as T.Doc, text: '' } : plan(v);
    b.disabled = !p.doc;
    b.classList.toggle('on', v === 'skip' && !!segs()[selIdx()]?.skip);
  }
}

// ----- side panel -----
function drawSide() {
  const el = root.querySelector<HTMLElement>('#reSide');
  if (!el || !rec()) return;
  const keep = el.scrollTop, focus = document.activeElement?.id;
  const meta = el.querySelector('#reMeta');
  if (focus === 'reDay' && meta) {
    // Replacing a focused date field resets its segmented editor and closes
    // the calendar: redraw the cards above it and only the lists in Gegevens.
    while (el.firstChild !== meta) el.firstChild!.remove();
    meta.insertAdjacentHTML('beforebegin', segHtml() + pickHtml() + levelHtml() + suggHtml() + listHtml());
    meta.querySelector('#reEvent')!.innerHTML = host.eventOptions();
    meta.querySelector('#reSet')!.innerHTML = host.setOptions();
    meta.querySelector('[data-e=assign]')?.toggleAttribute('hidden', !rec()!.setlist);
  } else el.innerHTML = segHtml() + pickHtml() + levelHtml() + suggHtml() + listHtml() + metaHtml() + (rec() ? clockCardHtml(rec()!.id) : '');
  const slot = el.querySelector<HTMLElement>('[data-versions]');
  if (slot) showChapterVersions(slot);
  el.scrollTop = keep;
  if (focus && focus !== 'reName') (el.querySelector('#' + focus) as HTMLElement | null)?.focus();
  drawLevels();
}

// Keep requests scoped to this editor session. The global sheet picker
// belongs to a different song and may be open in the background.
const chapterLists = new Map<number, Promise<VerList | null>>();
async function showChapterVersions(slot: HTMLElement) {
  const song = Number(slot.dataset.versions), current = Number(slot.dataset.selected), who = owner();
  let pending = chapterLists.get(song);
  if (!pending) {
    pending = api<VerList>('GET', '/api/songs/' + song + '/versions', undefined, true).then(r => r.ok ? r.j : null);
    chapterLists.set(song, pending);
  }
  const list = await pending;
  if (!slot.isConnected || who !== owner() || chapterLists.get(song) !== pending) return;
  if (!list) {
    chapterLists.delete(song);
    slot.textContent = 'Versies laden lukt nu niet.';
    slot.hidden = false;
    return;
  }
  if (list.versions.length < 2) return;
  slot.innerHTML = `<label class="re-f">Versie <select id="reVersion" data-song="${song}">${list.versions.map(v =>
    `<option value="${v.id}"${v.id === (current || list.band) ? ' selected' : ''}>${esc(v.name)}${v.band ? ' · Bandversie' : v.old ? ' · Oud' : ''}</option>`
  ).join('')}</select></label>`;
  slot.hidden = false;
}

function segHtml(): string {
  const r = rec()!, ss = segs(), i = selIdx(ss), s = ss[i];
  if (!s) return `<section class="re-card"><h3>Segment</h3><p class="small">${verb('click')} op een segment in de golfvorm of in de lijst hieronder.</p></section>`;
  const c = s.kind === 'song' ? r.chapters[s.ch] : null;
  const nudger = (edge: 'start' | 'end') => {
    const b = edge === 'start' ? i - 1 : i, fixed = b < 0 || b >= ss.length - 1;
    return `<span class="re-tin"><input id="re${edge}" value="${clock(s[edge])}" aria-label="${edge === 'start' ? 'Begin' : 'Eind'}" inputmode="decimal"${fixed ? ' disabled' : ''} data-b="${b}">
      ${fixed ? '' : `<button class="sm" data-nb="${b}" data-d="-0.1" aria-label="0,1 s eerder" data-tip="0,1 seconde eerder (← als deze rand gekozen is)">−</button><button class="sm" data-nb="${b}" data-d="0.1" aria-label="0,1 s later" data-tip="0,1 seconde later (→)">+</button><button class="sm" data-pb="${b}" aria-label="Op de afspeelpositie" data-tip="Deze rand op de afspeelpositie">${icon(edge === 'start' ? 'start' : 'end')}</button>`}</span>`;
  };
  const marks = c?.marks ?? [];
  return `<section class="re-card re-seg">
    <h3><span class="re-kind" data-kind="${s.kind}" style="--c:${segColor(s)}">${s.kind === 'song' ? 'Liedje' : 'Pauze'}</span> ${i + 1} van ${ss.length}${s.skip ? ' <span class="rbadge">Overgeslagen</span>' : ''}</h3>
    ${c ? titleField(c) : ''}
    ${c && pubChip(c) ? `<p class="re-f re-pubrow small">Voor de band ${pubChip(c)}</p>` : ''}
    <label class="re-f" data-tip="Koppelen aan liedje: welk liedje van de band dit is${s.kind === 'pause' ? ' (de pauze wordt dan dat liedje)' : ''}">Liedje <select id="reSong"><option value="0">${s.kind === 'song' ? 'Geen liedje' : 'Kies om er een liedje van te maken'}</option>${host.songs().map(x => `<option value="${x.id}"${c?.song === x.id ? ' selected' : ''}>${esc(x.title || 'Naamloos')}</option>`).join('')}</select></label>
    ${c?.song ? `<div hidden data-versions="${c.song}" data-selected="${c.version || 0}"></div>` : ''}
    <div class="re-f">Begin ${nudger('start')}</div>
    <div class="re-f">Eind ${nudger('end')}</div>
    <p class="small">Lengte ${clock(s.end - s.start)}</p>
    <label class="chk re-f" data-tip="Aan: de band hoort dit stuk niet (de speler springt eroverheen). Je hoort het hier wel."><input type="checkbox" id="reSkip"${s.skip ? ' checked' : ''}> Overslaan bij luisteren</label>
    ${c ? `<label class="re-f" data-tip="Volume van dit liedje bovenop het volume van de hele opname">Volume <input type="range" id="reChGain" min="${L.MIN_REC_GAIN}" max="12" step="0.5" value="${c.gain ?? 0}"> <b id="reChGainTxt">${L.fmtDb(c.gain ?? 0)}</b></label>` : ''}
    ${c ? `<div class="re-f"><span>Markeringen</span><div class="re-marks">${marks.map((m, k) => `<span class="rmk"><button class="sm" data-mj="${m.t}">${icon('flag')} ${clock(m.t)} ${esc(m.label)}</button><button class="sm rm" data-md="${k}" aria-label="Markering weghalen">${icon('x')}</button></span>`).join('')}
      <form class="re-mkf" data-mkf><input maxlength="60" placeholder="Markering op de afspeelpositie" aria-label="Naam van de markering"><button class="sm" type="submit">${icon('flag')} Zetten</button></form></div></div>` : ''}
    <div class="re-acts">
      <button class="sm" data-e="segplay">${icon('play')} Afspelen</button>
      ${s.skip || ss[i - 1]?.skip || ss[i + 1]?.skip ? `<button class="sm" data-e="audition" data-tip="De knip beluisteren zoals de band hem hoort: 3 seconden ervoor, eroverheen springen, 3 seconden erna (A)">${icon('hop')} Knip beluisteren</button>` : ''}
    </div>
  </section>`;
}

/**
 * The name field (takename.ts): linked to a band song, the song is the
 * heading and the field is its subtitle ("eerste poging"); a title equal to
 * the song shows as an empty subtitle. Not linked, the field is the name.
 */
function titleField(c: Chapter & { song?: number }): string {
  const st = c.song ? songTitle(c.song) : '';
  if (!st) return `<label class="re-f" id="reTitleL">Naam van het stuk <input id="reTitle" value="${esc(c.title)}" maxlength="120" placeholder="bv. Jam in E"></label>`;
  const facts = songFacts(host.songs().find(x => x.id === c.song));
  return `<p class="re-songh"><b>${esc(st)}</b>${facts ? ` <span class="small">${esc(facts)}</span>` : ''}</p>
    <label class="re-f" id="reTitleL">Ondertitel <input id="reTitle" value="${esc(subtitleOf(c.title, st))}" maxlength="120" placeholder="bv. eerste poging, warming-up" aria-label="Ondertitel (bv. eerste poging, warming-up)"></label>`;
}

const PUB: Record<string, [string, string]> = {
  none: ['niet gepubliceerd', 'De band heeft dit nummer nog niet'],
  published: ['gepubliceerd', 'De band heeft dit nummer als eigen take: naar de take'],
  changed: ['gewijzigd', 'Veranderd sinds het publiceren: Bijwerken geeft de band de nieuwe versie (naar de take)'],
  withdrawn: ['uit de band', 'Uit de band gehaald: publiceer opnieuw om hem terug te brengen'],
};
/** A song segment's publication state as a chip (a source only): niet gepubliceerd / gepubliceerd → / gewijzigd. */
function pubChip(c: Chapter | undefined): string {
  const r = rec();
  if (!c || !r || r.take || (!r.published?.length && !host.canPublish())) return '';
  const p = r.published?.find(x => x.chapter === c.id), st = p?.state ?? 'none', [label, tip] = PUB[st];
  return p?.take ? `<a class="re-chip ${st}" href="/opnames/${p.take}" data-tip="${esc(tip)}${p.parts_ready ? ' · Sporen beschikbaar' : ''}">${p.parts_ready ? icon('sliders') : ''}${label} →</a>` : `<span class="re-chip ${st}" data-tip="${esc(tip)}">${label}</span>`;
}

function pickHtml(): string {
  const chs = pickedChapters();
  if (!chs.length) return '';
  const r = rec()!, keep = (c: Chapter) => Math.max(0, c.end - c.start - r.skips.reduce((a, k) => a + Math.max(0, Math.min(c.end, k.end) - Math.max(c.start, k.start)), 0));
  return `<section class="re-card re-pick"><h3>${icon('share')} Selectie voor een eigen opname</h3>
    <ol class="re-pl">${chs.map(c => `<li><b>${esc(takeLine(takeName(c, songTitle, 'Naamloos')))}</b> <span class="rtime small">${clock(keep(c))}</span></li>`).join('')}</ol>
    <p class="small">${chs.length} ${chs.length === 1 ? 'liedje' : 'liedjes'}, samen ${clock(chs.reduce((a, c) => a + keep(c), 0))}. De band krijgt een aparte opname met alleen deze liedjes (overgeslagen stukken vallen weg). ${r.visibility === 'private' ? 'Deze opname blijft privé.' : ''}</p>
    <div class="row"><button class="sm pri" data-e="pubsel">${icon('share')} Selectie publiceren als eigen opname</button><button class="sm" data-e="pickall">Alle liedjes</button><button class="sm" data-e="picknone">Wissen</button></div>
  </section>`;
}

function levelHtml(): string {
  const r = rec()!, l = levelOf();
  const proxy = !!r.proxy;
  return `<details class="re-card re-level" id="reLevel"${load('akkoord.re.level', true) ? ' open' : ''}><summary><h3>${icon('gain')} Niveau</h3> <b class="small" id="reLvlSum">${L.fmtDb(L.recDb(l))}</b></summary>
    <div class="re-normrow">
      <button class="sm" data-e="norm" id="reNorm" aria-pressed="${l.norm}" data-tip="${proxy ? 'Normaliseren: de server maakte een versie met gelijkmatig volume (EBU R128); de band hoort die. Uit: het bestand zoals het is.' : 'Normaliseren: Akkoord zet het luide deel op een goed niveau (berekend uit de golfvorm). Uit: het bestand zoals het is.'}">${icon('auto')} Normaliseren</button>
      <span class="small">${l.norm ? `${proxy ? 'server, ' : ''}≈ ${L.fmtDb(l.normDb)}` : 'uit'}</span>
    </div>
    <label class="re-f" data-tip="Het volume van de hele opname, bovenop normaliseren. Zachte opnames: omhoog.">Volume hele opname
      <span class="re-gainrow"><input type="range" id="reGain" min="${L.MIN_REC_GAIN}" max="${L.MAX_REC_GAIN}" step="0.5" value="${l.gain}"><input type="number" id="reGainN" min="${L.MIN_REC_GAIN}" max="${L.MAX_REC_GAIN}" step="0.5" value="${l.gain}" aria-label="Volume in dB"> dB</span></label>
    <div class="re-gainbtns"><button class="sm" data-gd="-3">−3 dB</button><button class="sm" data-gd="3">+3 dB</button><button class="sm" data-gd="6">+6 dB</button><button class="sm" data-e="gain0">0 dB</button></div>
    <p class="small" id="reLvlStat"></p>
  </details>`;
}
function drawLevels() {
  const el = root?.querySelector('#reLvlStat');
  if (!el || !rec()) return;
  if (!lv) { el.textContent = 'Nog geen golfvorm om het niveau te meten.'; return }
  const peak = L.peakAfter(lv.amp, lv.step, dbAt), clip = L.clipping(lv.amp, lv.step, dbAt);
  el.innerHTML = `Piek na versterking: <b>${L.fmtDb(peak).replace(' dB', ' dBFS')}</b>${clip.bins ? ` · <span class="re-clip">${icon('warn')} te hard op ${clip.spans.length} ${clip.spans.length === 1 ? 'plek' : 'plekken'}</span> <button class="sm" data-e="clipnext">Toon</button> <button class="sm" data-e="clipfix" data-tip="Het volume zo ver omlaag dat niets meer te hard is">Oplossen</button>` : ' · niets te hard'}${rec()!.peak_ref == null && !rec()!.peak_rate ? '<br>Het niveau van deze opname is nog niet gemeten (geschat). Analyseer opnieuw voor een precieze meting.' : ''}`;
}

function suggHtml(): string {
  const p = host.proposal(), busy = host.analysing(), s = host.sens();
  const list = p ? T.suggestions(doc(), p, dur()).filter(x => !rejected.has(sugKey(x))) : [];
  const row = (k: keyof Sensitivity, label: string, min: number, max: number, step: number, fmt: (v: number) => string, tip: string) =>
    `<label class="small re-sens" data-tip="${tip}">${label} <input type="range" data-sens="${k}" min="${min}" max="${max}" step="${step}" value="${s[k]}"> <b data-sv="${k}">${fmt(s[k])}</b></label>`;
  return `<details class="re-card" id="reSugg"${list.length || load('akkoord.re.sugg', false) ? ' open' : ''}><summary><h3>${icon('auto')} Voorstel</h3> ${list.length ? `<span class="rbadge new">${list.length}</span>` : ''}</summary>
    ${busy ? `<p class="small">${esc(busy)}</p>` : ''}
    ${list.length ? `<p class="small">Akkoord hoort het anders dan het nu staat. Neem een voorstel over of wijs het af; gestippeld in de golfvorm.</p>
      <ol class="re-sugs">${list.map((x, k) => `<li data-sg="${k}"><button class="sm re-sgo" data-sgo="${k}" data-tip="Laat zien">${x.kind === 'song' ? `<b>Liedje</b>${x.ch >= 0 ? ` (${esc(rec()!.chapters[x.ch]?.title ?? '')})` : ''}` : `<b>Pauze</b>${x.skip ? ', overslaan' : ''}`} <span class="rtime small">${clock(x.start)}–${clock(x.end)}</span></button>
        <button class="sm" data-sga="${k}" aria-label="Overnemen" data-tip="Dit voorstel overnemen">${icon('check')}</button><button class="sm" data-sgr="${k}" aria-label="Afwijzen" data-tip="Dit voorstel afwijzen">${icon('x')}</button></li>`).join('')}</ol>
      <div class="row"><button class="sm pri" data-e="sugall" data-tip="Alle voorstellen overnemen; namen, koppelingen en markeringen van liedjes die blijven, blijven staan">Alles overnemen</button><button class="sm" data-e="sugnone">Alles afwijzen</button></div>`
      : `<p class="small">${p ? 'Geen verschillen met het voorstel.' : 'Nog geen voorstel in deze sessie.'}</p>`}
    <p class="small"><b>Gevoeligheid</b></p>
    ${row('music', 'Muziek of praten', -2, 2, 0.5, v => v > 0 ? 'meer muziek' : v < 0 ? 'meer praten' : 'normaal', 'Hoort Akkoord te veel als praten (een zachte akoestische set)? Schuif naar meer muziek. Telt rumoer als muziek? Naar meer praten.')}
    ${row('silence', 'Stilte onder', 20, 50, 1, v => `${v} dB`, 'Hoeveel zachter dan het luide deel telt als stilte')}
    ${row('minSong', 'Kortste nummer', 15, 180, 5, v => V.tickLabel(v, 1), 'Muziek die korter duurt wordt geen liedje (inspelen, een riffje)')}
    ${row('gap', 'Pauze binnen een nummer', 2, 30, 1, v => `${v} s`, 'Stiltes binnen een nummer korter dan dit horen er nog bij (een break)')}
    <div class="row"><button class="sm" data-e="propose" data-tip="Een nieuw voorstel met deze gevoeligheid. Er verandert niets tot je het overneemt.">${icon('auto')} Opnieuw voorstellen</button><button class="sm" data-e="sensreset">Standaard</button></div>
  </details>`;
}

function listHtml(): string {
  const ss = segs(), i = selIdx(ss), d = doc();
  return `<details class="re-card" id="reList"${load('akkoord.re.list', true) ? ' open' : ''}><summary><h3>${icon('list')} Alle segmenten</h3> <span class="small">${d.chapters.length} liedjes · ${clock(T.skippedTime(d))} overgeslagen</span></summary>
    <ol class="re-segs">${ss.map((s, k) => `<li>${s.kind === 'song' ? `<input type="checkbox" data-pick="${k}"${isPicked(s) ? ' checked' : ''} aria-label="Kiezen voor een eigen opname" data-tip="Kiezen voor Selectie publiceren als eigen opname">` : '<span></span>'}<button class="${k === i ? 'cur' : ''}${s.skip ? ' skip' : ''}" data-si="${k}" style="--c:${segColor(s)}"><i></i><b>${esc(T.segName(d, s, songTitle))}</b><span class="rtime small">${clock(s.start)}</span><span class="small">${clock(s.end - s.start)}${s.skip ? ' · overslaan' : ''}</span></button>${s.kind === 'song' ? pubChip(rec()!.chapters[s.ch]) : ''}</li>`).join('')}</ol>
  </details>`;
}

function metaHtml(): string {
  const r = rec()!;
  return `<details class="re-card" id="reMeta"${load('akkoord.re.meta', false) ? ' open' : ''}><summary><h3>${icon('calendar')} Gegevens</h3></summary>
    <label class="re-f">Datum <input type="date" min="2000-01-01" max="2100-12-31" required id="reDay" value="${esc(r.day)}"></label>
    <label class="re-f">Dagdeel <select id="rePart"><option value="">Geen</option><option value="middag"${r.part === 'middag' ? ' selected' : ''}>Middag</option><option value="avond"${r.part === 'avond' ? ' selected' : ''}>Avond</option></select></label>
    <label class="re-f">Afspraak <select id="reEvent">${host.eventOptions()}</select></label>
    <label class="re-f">Setlijst <select id="reSet">${host.setOptions()}</select></label>
    ${r.setlist ? `<button class="sm" data-e="assign" data-tip="De liedjes krijgen de liedjes van de setlijst, in volgorde (pauzes overgeslagen)">${icon('link')} Liedjes uit de setlijst</button>` : ''}
  </details>`;
}

// ---------- drawing ----------
let hatch: CanvasPattern | null = null;
function fit(cv: HTMLCanvasElement): CanvasRenderingContext2D | null {
  const dpr = devicePixelRatio || 1, W = cv.clientWidth, H = cv.clientHeight;
  if (!W || !H) return null;
  if (cv.width !== Math.round(W * dpr) || cv.height !== Math.round(H * dpr)) { cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr) }
  const g = cv.getContext('2d')!;
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.clearRect(0, 0, W, H);
  if (!hatch) {
    const p = document.createElement('canvas'); p.width = p.height = 8;
    const pg = p.getContext('2d')!; pg.strokeStyle = 'rgba(128,128,128,.55)'; pg.lineWidth = 1.5;
    pg.beginPath(); pg.moveTo(0, 8); pg.lineTo(8, 0); pg.moveTo(-2, 2); pg.lineTo(2, -2); pg.moveTo(6, 10); pg.lineTo(10, 6); pg.stroke();
    hatch = g.createPattern(p, 'repeat');
  }
  return g;
}

/** Amplitude (absolute, 0..1) over [t0, t1): server peaks when zoomed in, else the overview. */
function ampRange(t0: number, t1: number, fineLv: { spp: number; perSec: number } | null): number | null {
  const r = rec()!;
  if (fineLv) {
    const i0 = Math.max(0, Math.floor(t0 * fineLv.perSec)), i1 = Math.max(i0 + 1, Math.ceil(t1 * fineLv.perSec));
    const f = peakRange(r.id, fineLv.spp, i0, i1);
    if (f) return Math.max(-f[0], f[1]) / 128;
  }
  const pk = r.peaks, n = pk ? pk.length / 2 : 0, d = dur();
  if (!n || !d) return null;
  const i0 = Math.max(0, Math.floor((t0 / d) * n)), i1 = Math.min(n, Math.max(i0 + 1, Math.ceil((t1 / d) * n)));
  let m = 0;
  for (let i = i0; i < i1; i++) m = Math.max(m, Math.abs(pk![2 * i]), Math.abs(pk![2 * i + 1]));
  return (m / 127) * (r.peak_ref != null ? L.dbToGain(r.peak_ref) : 1);
}

function drawCanvas() {
  if (!open || !rec()) return;
  view = V.clampView(view.span ? view : V.all(dur()), dur());
  root.dataset.view = `${view.start.toFixed(3)},${view.span.toFixed(3)}`; // for tests and debugging
  drawMain(); drawOverview(); drawTime();
}

function drawMain() {
  const cv = root.querySelector<HTMLCanvasElement>('#reMain');
  if (!cv) return;
  const g = fit(cv);
  if (!g) return;
  const W = cv.clientWidth, H = cv.clientHeight, r = rec()!, d = dur();
  if (!d) { g.fillStyle = getComputedStyle(cv).color; g.fillText('De duur is nog niet bekend.', 12, 40); return }
  const ink = getComputedStyle(cv).color;
  const top = RULER + LANE + 4, bottom = H - 8, mid = (top + bottom) / 2, amp = (bottom - top) / 2;
  const x = (t: number) => V.xOf(t, view, W);
  const ss = segs(), si = selIdx(ss);
  // ruler
  g.font = '500 11px Inter, system-ui, sans-serif'; g.textBaseline = 'middle';
  const tk = V.ticks(view, W);
  g.fillStyle = ink; g.globalAlpha = 0.55;
  for (const t of tk.at) { const px = x(t); g.fillRect(px, RULER - 5, 1, 5); g.fillText(V.tickLabel(t, tk.step), px + 3, RULER / 2 - 1) }
  g.globalAlpha = 0.12; g.fillRect(0, RULER - 1, W, 1); g.globalAlpha = 1;
  // segments: lane and background
  ss.forEach((s, k) => {
    const a = x(s.start), b = x(s.end);
    if (b < 0 || a > W) return;
    const col = segColor(s);
    g.fillStyle = col; g.globalAlpha = s.kind === 'song' ? 0.1 : 0.04; g.fillRect(a, top, b - a, bottom - top);
    g.globalAlpha = s.kind === 'song' ? 1 : 0.35; g.fillRect(a + 1, RULER + 3, Math.max(1, b - a - 2), LANE - 6);
    if (s.skip) { g.globalAlpha = 1; g.fillStyle = hatch!; g.fillRect(a, top, b - a, bottom - top); g.fillRect(a + 1, RULER + 3, Math.max(1, b - a - 2), LANE - 6) }
    g.globalAlpha = 1;
    if (k === si) { g.strokeStyle = ink; g.lineWidth = 2; g.strokeRect(a + 1, RULER + 2, Math.max(2, b - a - 2), bottom - RULER - 2) }
    if (isPicked(s)) { g.strokeStyle = '#e2462c'; g.lineWidth = 3; g.strokeRect(a + 2, RULER + 2, Math.max(2, b - a - 4), LANE - 4) }
    g.save(); g.beginPath(); g.rect(a + 4, RULER, Math.max(0, b - a - 8), LANE); g.clip();
    g.fillStyle = s.kind === 'song' ? '#fff' : ink; g.font = '600 12px Inter, system-ui, sans-serif';
    g.fillText(`${isPicked(s) ? '✓ ' : ''}${s.kind === 'song' ? T.segName(doc(), s, songTitle) : 'Pauze'}${s.skip ? ' · overslaan' : ''}`, a + 6, RULER + LANE / 2); g.restore();
  });
  // the waveform at the level the band hears; red where it clips
  const fineLv = levelFor(r.id, view.span, W, r.peaks ? r.peaks.length / 2 : 0, d);
  const inSkip = (t: number) => r.skips.some(s => t >= s.start && t < s.end);
  for (let px = 0; px < W; px++) {
    const t0 = V.tOf(px, view, W), t1 = V.tOf(px + 1, view, W);
    const a = ampRange(t0, t1, fineLv);
    if (a === null) continue;
    const v = a * L.dbToGain(dbAt((t0 + t1) / 2)), h = Math.min(1, v) * amp;
    g.fillStyle = v >= 0.999 ? '#e03131' : ink;
    g.globalAlpha = inSkip((t0 + t1) / 2) ? 0.4 : 0.85;
    g.fillRect(px, mid - h, 1, Math.max(1, 2 * h));
  }
  g.globalAlpha = 1;
  // full-scale lines
  g.fillStyle = ink; g.globalAlpha = 0.1; g.fillRect(0, top, W, 1); g.fillRect(0, bottom, W, 1); g.globalAlpha = 1;
  // markers
  for (const c of r.chapters) for (const m of c.marks ?? []) {
    const px = x(m.t); if (px < 0 || px > W) continue;
    g.fillStyle = '#7a3fd0'; g.fillRect(px - 0.5, top, 1, bottom - top);
    g.beginPath(); g.moveTo(px, top); g.lineTo(px + 7, top + 4); g.lineTo(px, top + 8); g.fill();
  }
  // the detection's suggestions: dotted outlines
  const p = host.proposal();
  if (p) {
    g.setLineDash([4, 3]); g.lineWidth = 1.5;
    for (const s of T.suggestions(doc(), p, d).filter(x => !rejected.has(sugKey(x)))) {
      const a = x(s.start), b = x(s.end); if (b < 0 || a > W) continue;
      g.strokeStyle = s.kind === 'song' ? '#2f9e44' : '#c98a00'; g.strokeRect(a + 1, top + 2, Math.max(2, b - a - 2), bottom - top - 4);
    }
    g.setLineDash([]);
  }
  // the preview of a verb: the lane as it would be
  if (preview) {
    const ps = T.toSegments(preview.doc, d);
    g.fillStyle = getComputedStyle(root).backgroundColor || '#000'; g.globalAlpha = 0.85; g.fillRect(0, RULER, W, LANE); g.globalAlpha = 1;
    g.setLineDash([5, 3]); g.lineWidth = 2;
    for (const s of ps) {
      const a = x(s.start), b = x(s.end); if (b < 0 || a > W) continue;
      g.fillStyle = segColor(s); g.globalAlpha = s.kind === 'song' ? 0.75 : 0.3; g.fillRect(a + 1, RULER + 3, Math.max(1, b - a - 2), LANE - 6);
      if (s.skip) { g.globalAlpha = 1; g.fillStyle = hatch!; g.fillRect(a + 1, RULER + 3, Math.max(1, b - a - 2), LANE - 6) }
      g.globalAlpha = 1; g.strokeStyle = ink; g.strokeRect(a + 1, RULER + 3, Math.max(1, b - a - 2), LANE - 6);
    }
    g.setLineDash([]);
  }
  // boundaries: handles in the lane, a line through the wave
  ss.slice(0, -1).forEach((s, k) => {
    const px = x(s.end); if (px < -4 || px > W + 4) return;
    g.fillStyle = ink; g.globalAlpha = 0.5; g.fillRect(px - 0.5, top, 1, bottom - top);
    g.globalAlpha = 1; g.fillStyle = k === selB ? '#e2462c' : ink; g.fillRect(px - 3, RULER + 4, 6, LANE - 8);
  });
  // analysis: what was heard (after an analysis in this session)
  const rg = host.regions();
  if (rg) for (const q of rg) { const a = x(q.start), b = x(q.end); if (b < 0 || a > W) continue; g.fillStyle = q.label === 'music' ? '#2f9e44' : q.label === 'talk' ? '#d9a400' : 'rgba(128,128,128,.5)'; g.fillRect(a, H - 4, b - a, 4) }
  // the loop
  const lp = P.currentLoop();
  if (lp) { const a = x(lp.start), b = x(lp.end); g.fillStyle = 'rgba(47,158,68,.14)'; g.fillRect(a, top, b - a, bottom - top) }
  // playhead with a handle in the ruler
  const ph = x(host.now());
  g.fillStyle = '#e2462c'; g.fillRect(ph - 1, RULER - 2, 2, H - RULER + 2);
  g.beginPath(); g.moveTo(ph - 6, 0); g.lineTo(ph + 6, 0); g.lineTo(ph, RULER - 2); g.fill();
}

function drawOverview() {
  const cv = root.querySelector<HTMLCanvasElement>('#reOv');
  if (!cv) return;
  const g = fit(cv);
  if (!g) return;
  const W = cv.clientWidth, H = cv.clientHeight, r = rec()!, d = dur();
  if (!d) return;
  const ink = getComputedStyle(cv).color, x = (t: number) => (t / d) * W;
  for (const s of segs()) {
    const a = x(s.start), b = x(s.end);
    g.fillStyle = segColor(s); g.globalAlpha = s.kind === 'song' ? 0.35 : 0.12; g.fillRect(a, 0, b - a, H);
    if (s.skip) { g.globalAlpha = 1; g.fillStyle = hatch!; g.fillRect(a, 0, b - a, H) }
  }
  g.globalAlpha = 1;
  const pk = r.peaks, n = pk ? pk.length / 2 : 0, ref = r.peak_ref != null ? L.dbToGain(r.peak_ref) : 1;
  g.fillStyle = ink; g.globalAlpha = 0.7;
  for (let px = 0; px < W && n; px++) {
    const i0 = Math.floor((px / W) * n), i1 = Math.max(i0 + 1, Math.floor(((px + 1) / W) * n));
    let m = 0;
    for (let i = i0; i < i1 && i < n; i++) m = Math.max(m, Math.abs(pk![2 * i]), Math.abs(pk![2 * i + 1]));
    const t = ((px + 0.5) / W) * d, v = (m / 127) * ref * L.dbToGain(dbAt(t)), h = Math.min(1, v) * (H / 2 - 2);
    g.fillStyle = v >= 0.999 ? '#e03131' : ink;
    g.fillRect(px, H / 2 - h, 1, Math.max(1, 2 * h));
  }
  g.globalAlpha = 1;
  // the view window
  const w = V.windowRect(view, d, W);
  g.fillStyle = 'rgba(226,70,44,.12)'; g.fillRect(w.x, 0, w.w, H);
  g.strokeStyle = '#e2462c'; g.lineWidth = 2; g.strokeRect(w.x + 1, 1, w.w - 2, H - 2);
  g.fillStyle = '#e2462c'; g.fillRect(x(host.now()) - 1, 0, 2, H);
}

function drawTime() {
  const t = root.querySelector('#reTime');
  if (t) t.textContent = `${clock(host.now())} / ${clock(dur())}`;
  const pb = root.querySelector<HTMLElement>('#rePlay'), on = P.isPlaying() && P.playing()?.id === rec()?.id;
  if (pb && pb.dataset.on !== String(on)) { pb.dataset.on = String(on); pb.innerHTML = icon(on ? 'pause' : 'play') }
  const lb = root.querySelector('#reLoop'); if (lb) lb.setAttribute('aria-pressed', String(!!P.currentLoop()));
}

/** The level meter, every frame while playing. */
function meterTick() {
  cancelAnimationFrame(raf);
  if (!open) return;
  const db = P.meterDb(), bar = root.querySelector<HTMLElement>('#reMeterBar'), txt = root.querySelector('#reMeterTxt');
  if (bar) { bar.style.width = `${L.meterFill(db ?? -Infinity) * 100}%`; bar.classList.toggle('hot', (db ?? -99) > -1) }
  if (txt) txt.textContent = db === null ? '−∞' : L.fmtDb(db, false);
  if (db !== null) raf = requestAnimationFrame(meterTick);
}

// ---------- pointer: main waveform ----------
type Drag = { k: 'b'; i: number; free: boolean } | { k: 'pan'; x0: number; start0: number; moved: boolean; t: number } | { k: 'scrub'; was: boolean } | { k: 'pinch'; d0: number; v0: V.View; x: number } | null;
let drag: Drag = null, lastSeek = 0;
const pts = new Map<number, { x: number; y: number }>();

function hitBoundary(x: number, y: number, W: number, touch: boolean): number {
  const ss = segs(), tol = touch ? 16 : y < RULER + LANE ? 9 : 5;
  let best = -1, bd = tol;
  ss.slice(0, -1).forEach((s, k) => { const d = Math.abs(V.xOf(s.end, view, W) - x); if (d <= bd) { bd = d; best = k } });
  return best;
}

function bindMain(cv: HTMLCanvasElement) {
  const local = (e: PointerEvent | WheelEvent | MouseEvent) => { const r = cv.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top, W: r.width } };
  cv.onpointerdown = e => {
    if (!rec() || !dur() || e.button > 0) return;
    const { x, y, W } = local(e);
    pts.set(e.pointerId, { x, y });
    try { cv.setPointerCapture(e.pointerId) } catch { /* not active */ }
    if (pts.size === 2) {
      const [a, b] = [...pts.values()];
      drag = { k: 'pinch', d0: Math.hypot(a.x - b.x, a.y - b.y), v0: view, x: (a.x + b.x) / 2 };
      return;
    }
    e.preventDefault();
    const b = hitBoundary(x, y, W, isTouch(e));
    if (b >= 0) { drag = { k: 'b', i: b, free: e.altKey }; selB = b; drawCanvas(); return }
    // on the playhead (or its handle in the ruler): scrub
    if (Math.abs(V.xOf(host.now(), view, W) - x) <= (isTouch(e) ? 14 : 7) || y < RULER) {
      const was = P.isPlaying();
      drag = { k: 'scrub', was };
      host.seek(V.tOf(x, view, W));
      if (!was && host.ensure()) P.play(); // hear it while scrubbing
      return;
    }
    drag = { k: 'pan', x0: x, start0: view.start, moved: false, t: V.tOf(x, view, W) };
    cv.style.cursor = 'grabbing';
  };
  cv.onpointermove = e => {
    if (!rec()) return;
    const { x, y, W } = local(e);
    if (pts.has(e.pointerId)) pts.set(e.pointerId, { x, y });
    if (drag?.k === 'pinch') {
      if (pts.size < 2) return;
      const [a, b] = [...pts.values()];
      view = V.pinch(drag.v0, drag.d0, Math.hypot(a.x - b.x, a.y - b.y), drag.x, W, dur());
      drawCanvas(); return;
    }
    if (drag?.k === 'b') {
      let t = V.tOf(x, view, W);
      if (!drag.free && !e.altKey) t = magnet(t, drag.i, W);
      const n = T.moveBoundary(doc(), dur(), drag.i, t);
      if (n) { const r = rec()!; r.chapters = n.chapters as Chapter[]; r.skips = n.skips; bounds = n.bounds ?? [] }
      hint(`Rand op ${clock(segs()[drag.i]?.end ?? t)}${e.altKey || drag.free ? ' (precies)' : host.snapOn() ? ' · loslaten: naar de stilte in de buurt' : ''}`);
      drawCanvas(); return;
    }
    if (drag?.k === 'scrub') {
      const now = performance.now();
      if (now - lastSeek > 50) { lastSeek = now; host.seek(V.tOf(x, view, W)) }
      return;
    }
    if (drag?.k === 'pan') {
      if (Math.abs(x - drag.x0) > 4) drag.moved = true;
      if (drag.moved) { view = V.clampView({ start: drag.start0 - ((x - drag.x0) / W) * view.span, span: view.span }, dur()); drawCanvas() }
      return;
    }
    const b = hitBoundary(x, y, W, false);
    cv.style.cursor = b >= 0 ? 'ew-resize' : Math.abs(V.xOf(host.now(), view, W) - x) <= 7 || y < RULER ? 'col-resize' : V.zoomedIn(view, dur()) ? 'grab' : 'pointer';
  };
  const up = (e: PointerEvent) => {
    pts.delete(e.pointerId);
    const d = drag;
    if (d?.k === 'pinch') { if (pts.size < 2) drag = null; return }
    drag = null;
    cv.style.cursor = '';
    if (!d) return;
    const { x, y, W } = local(e);
    if (d.k === 'b') {
      const key = 'drag:' + ++dragSeq;
      host.changed(key);
      const exact = d.free || e.altKey || e.type !== 'pointerup';
      snapBoundary(d.i, exact, key).then(() => { hint(''); drawAll() });
      drawAll(); return;
    }
    if (d.k === 'scrub') { if (!d.was) P.pause(); return }
    if (d.k === 'pan' && !d.moved && e.type === 'pointerup') {
      // a click: seek there and select the segment
      const t = V.tOf(x, view, W), ss = segs(), i = T.segAt(ss, t);
      if (e.shiftKey || e.metaKey || e.ctrlKey) { togglePick(ss[i]); return }
      host.seek(t);
      if (y < RULER + LANE || !sel || T.findSeg(ss, sel) !== i) { sel = ss[i] ?? null; selB = -1; drawSide(); drawTools() }
      drawCanvas();
    }
  };
  cv.onpointerup = up; cv.onpointercancel = up;
  cv.ondblclick = e => { const { x, W } = local(e), ss = segs(), i = T.segAt(ss, V.tOf(x, view, W)); if (ss[i]) { sel = ss[i]; view = V.fit(ss[i], dur()); drawAll() } };
  cv.onwheel = e => {
    if (!rec() || !dur()) return;
    const { x, W } = local(e);
    const n = V.wheel(view, { dx: e.deltaX, dy: e.deltaY, zoom: e.ctrlKey || e.metaKey, shift: e.shiftKey, lines: e.deltaMode === 1 }, x, W, dur());
    e.preventDefault(); // the editor has nothing else to scroll here
    if (n) { view = n; drawCanvas() }
  };
  // Safari's trackpad pinch
  let g0: V.View | null = null;
  cv.addEventListener('gesturestart', (e: any) => { e.preventDefault(); g0 = view });
  cv.addEventListener('gesturechange', (e: any) => { e.preventDefault(); if (!g0) return; const { x, W } = local(e); view = V.zoomAt(g0, e.scale, V.tOf(x, g0, W), dur()); drawCanvas() });
  cv.addEventListener('gestureend', () => { g0 = null });
}

function bindOverview(cv: HTMLCanvasElement) {
  let grab: number | null = null;
  const local = (e: PointerEvent) => { const r = cv.getBoundingClientRect(); return { x: e.clientX - r.left, W: r.width } };
  cv.onpointerdown = e => {
    if (!dur()) return;
    const { x, W } = local(e), w = V.windowRect(view, dur(), W);
    try { cv.setPointerCapture(e.pointerId) } catch { /* not active */ }
    if (x >= w.x && x <= w.x + w.w) grab = x - w.x;
    else { view = V.centerOn(view, (x / W) * dur(), dur()); grab = V.windowRect(view, dur(), W).w / 2; drawCanvas() }
    e.preventDefault();
  };
  cv.onpointermove = e => { if (grab === null) return; const { x, W } = local(e); view = V.fromOverview(view, x, grab, W, dur()); drawCanvas() };
  cv.onpointerup = cv.onpointercancel = () => { grab = null };
  cv.onwheel = e => {
    e.preventDefault();
    const r = cv.getBoundingClientRect(), n = V.wheel(view, { dx: e.deltaX, dy: e.deltaY, zoom: e.ctrlKey || e.metaKey, shift: e.shiftKey, lines: e.deltaMode === 1 }, ((view.start + view.span / 2) / dur()) * r.width, r.width, dur());
    if (n && !(e.ctrlKey || e.metaKey)) view = V.panBy(view, (e.deltaY || e.deltaX) / r.width * dur() * 0.5, dur()); else if (n) view = n;
    drawCanvas();
  };
}

function hint(t: string) { const h = root?.querySelector('#reHint'); if (h) h.textContent = t }

// ---------- zoom ----------
function zoom(f: number) { view = V.zoomAt(view, f, host.now() >= view.start && host.now() <= view.start + view.span ? host.now() : view.start + view.span / 2, dur()); drawCanvas() }
function fitSel() { const ss = segs(), s = ss[selIdx(ss)] ?? ss[T.segAt(ss, host.now())]; if (s) { view = V.fit(s, dur()); drawCanvas() } }

// ---------- actions (buttons) ----------
async function action(a: string, b: HTMLElement) {
  const r = rec();
  if (!r) return;
  switch (a) {
    case 'done': host.close(); return;
    case 'help': helpOpen = !helpOpen; drawHelp(); return;
    case 'play': host.toggle(); return;
    case 'prev': case 'next': {
      const ss = segs(), i = T.segAt(ss, host.now()), t = host.now();
      const j = a === 'next' ? i + 1 : (t - (ss[i]?.start ?? 0) > 1.5 ? i : i - 1);
      if (ss[j]) { sel = ss[j]; host.seek(ss[j].start); keepInView(ss[j].start); drawAll() }
      return;
    }
    case 'j': case 'k': case 'l': host.shuttle(a); return;
    case 'loop': {
      if (P.currentLoop()) P.setLoop(null);
      else { const ss = segs(), s = ss[selIdx(ss)] ?? ss[T.segAt(ss, host.now())]; if (s && host.ensure()) { P.setLoop({ start: s.start, end: s.end }); if (!P.isPlaying()) P.play() } }
      drawTime(); drawCanvas(); return;
    }
    case 'snap': host.setSnap(!host.snapOn()); drawTop(); return;
    case 'undo': host.undo(false); return;
    case 'redo': host.undo(true); return;
    case 'zin': zoom(2); return;
    case 'zout': zoom(0.5); return;
    case 'fitseg': fitSel(); return;
    case 'fitall': view = V.all(dur()); drawCanvas(); return;
    case 'segplay': { const ss = segs(), s = ss[selIdx(ss)]; if (s && host.ensure()) { host.seek(s.start); if (!P.isPlaying()) P.play() } return }
    case 'audition': audition(); return;
    case 'norm': r.norm = r.norm === false; host.changed(); drawAll(); return;
    case 'gain0': setGain(0); return;
    case 'clipnext': {
      if (!lv) return;
      const c = L.clipping(lv.amp, lv.step, dbAt).spans, n = c.find(s => s.start > host.now() + 0.5) ?? c[0];
      if (n) { host.seek(n.start); view = V.fit({ start: n.start - 2, end: n.end + 2 }, dur()); drawCanvas() }
      return;
    }
    case 'clipfix': {
      if (!lv) return;
      const peak = L.peakAfter(lv.amp, lv.step, dbAt);
      setGain(L.clampRecGain((r.gain ?? 0) - Math.max(0, peak + 0.5)));
      return;
    }
    case 'tab-level': { const d = root.querySelector<HTMLDetailsElement>('#reLevel'); if (d) { d.open = true; d.scrollIntoView({ block: 'nearest' }); root.querySelector<HTMLInputElement>('#reGain')?.focus() } return }
    case 'propose': host.propose(); rejected.clear(); drawSide(); return;
    case 'sensreset': host.defaultSens(); drawSide(); return;
    case 'sugall': {
      const p = host.proposal();
      if (!p) return;
      const left = T.suggestions(doc(), p, dur()).filter(x => !rejected.has(sugKey(x)));
      let d: T.Doc | null = doc();
      if (!rejected.size) d = T.adopt(doc(), p, dur());
      else for (const s of left) d = T.accept(d!, dur(), { ...s, ch: T.suggestions(d!, p, dur()).find(x => sugKey(x) === sugKey(s))?.ch ?? -1 }) ?? d;
      apply(d, '', null); host.dropProposal(); rejected.clear(); toast('Voorstel overgenomen.', 3000, 'nod'); drawAll(); return;
    }
    case 'sugnone': host.dropProposal(); rejected.clear(); drawAll(); return;
    case 'assign': await host.assignSetlist(); drawAll(); return;
    case 'pickall': picked = new Set(r.chapters.map(chKey)); drawAll(); return;
    case 'picknone': picked.clear(); drawAll(); return;
    case 'pubsel': {
      // The picked songs, or (none picked) the saved choice in the dialog.
      await host.publishSelection(pickedChapters().map(c => c.id ?? '').filter(Boolean));
      return;
    }
    case 'pubupd': await host.publishUpdate(); return;
  }
}

function setGain(db: number) {
  const r = rec()!;
  r.gain = L.clampRecGain(db);
  host.changed('gain');
  drawTop(); drawCanvas(); drawLevels();
  const s = root.querySelector<HTMLInputElement>('#reGain'), n = root.querySelector<HTMLInputElement>('#reGainN'), sum = root.querySelector('#reLvlSum');
  if (s && document.activeElement !== s) s.value = String(r.gain);
  if (n && document.activeElement !== n) n.value = String(r.gain);
  if (sum) sum.textContent = L.fmtDb(L.recDb(levelOf()));
}

function audition() {
  const r = rec();
  if (!r || !host.ensure()) return;
  // the cut nearest to the selected segment (or the playhead)
  const t = host.now();
  let best: T.Span | null = null, bd = Infinity;
  for (const k of r.skips) { const d = t >= k.start && t <= k.end ? 0 : Math.min(Math.abs(t - k.start), Math.abs(t - k.end)); if (d < bd) { bd = d; best = k } }
  if (!best) { toast('Er wordt niets overgeslagen.'); return }
  const plan = auditionPlan(best, dur());
  if (plan.length) { P.playPlan(plan); toast(`Knip ${clock(best.start)}–${clock(best.end)}: 3 seconden ervoor, dan erna.`, 3000) }
}

function keepInView(t: number) { if (t < view.start || t > view.start + view.span) { view = V.centerOn(view, t, dur()); drawCanvas() } }

// ---------- context menu ----------
function ctxItems(t: number): CtxItem[] {
  const ss = segs(), i = T.segAt(ss, t), s = ss[i];
  if (!s) return [];
  sel = s; drawSide(); drawTools(); drawCanvas();
  const can = (v: Verb) => !!plan(v, t).doc;
  return [
    { label: 'Hier afspelen', icon: 'play', run: () => { host.seek(t); if (host.ensure() && !P.isPlaying()) P.play() } },
    '-',
    { label: 'Splitsen hier', icon: 'scissors', hint: 'S', off: !can('split'), run: () => run('split', t) },
    { label: 'Samenvoegen met volgende', icon: 'merge', hint: 'V', off: !can('merge'), run: () => run('merge') },
    { label: s.skip ? 'Overslaan uit' : 'Overslaan aan', icon: 'hop', hint: 'O', on: s.skip, run: () => run('skip') },
    { label: 'Koppelen aan liedje…', icon: 'link', hint: 'Enter', run: () => run('link') },
    s.kind === 'pause' ? { label: 'Liedje maken', icon: 'plus', hint: 'N', run: () => run('song') } : { label: 'Verwijderen (wordt pauze)', icon: 'x', hint: 'Del', danger: true, run: () => run('remove') },
    '-',
    s.kind === 'song' ? { label: isPicked(s) ? 'Uit de selectie halen' : 'Kiezen voor een eigen opname', icon: 'share', hint: byPointer('Shift-klik', ''), on: isPicked(s), run: () => togglePick(s) } : '-',
    { label: 'Segment passend in beeld', hint: 'F', run: () => { view = V.fit(s, dur()); drawCanvas() } },
    { label: 'Knip beluisteren', icon: 'hop', hint: 'A', off: !rec()!.skips.length, run: audition },
  ];
}

// ---------- shortcuts ----------
const KEYS: [string, string][] = [
  ['Spatie', 'Afspelen / pauze'], ['J / K / L', 'Terug / stop / vooruit (L nog eens: sneller)'], ['← / →', '5 seconden terug / vooruit, of de gekozen rand 0,1 s verschuiven (Shift: 1 s, Alt: 0,01 s)'],
  ['Shift + ← / →', 'Vorig / volgend segment'], ['Alt + PageUp / PageDown', 'Vorig / volgend segment kiezen'], ['Esc', 'Rand of venster loslaten'],
  ['S', 'Splitsen op de afspeelpositie'], ['V', 'Samenvoegen met het volgende segment'], ['O', 'Overslaan aan/uit'], ['Enter', 'Koppelen aan liedje'], ['N', 'Pauze wordt liedje'], ['Delete', 'Liedje verwijderen (wordt pauze)'],
  ['A', 'Knip beluisteren'], ['R', 'Gekozen segment herhalen'], ['B', 'Speel zoals de band hoort aan/uit'], ['M', 'Markering op de afspeelpositie'],
  ['+ / −', 'In- / uitzoomen'], ['F', 'Segment passend'], ['0', 'Alles in beeld'], ['Shift/Cmd + klik', 'Liedje kiezen voor Selectie publiceren als eigen opname'], ['Ctrl/Cmd + Z', 'Ongedaan maken'], ['Shift + Ctrl/Cmd + Z', 'Opnieuw'], ['?', 'Deze lijst'],
];
function drawHelp() {
  const h = root.querySelector<HTMLElement>('#reHelp');
  if (!h) return;
  const closing = !h.hidden && !helpOpen;
  for (const child of root.children) if (child !== h) (child as HTMLElement).inert = helpOpen;
  h.hidden = !helpOpen;
  h.innerHTML = helpOpen ? `<div class="re-helpbox" role="dialog" aria-modal="true" aria-label="Sneltoetsen"><header class="row"><h3>Sneltoetsen</h3><span class="sp"></span><button class="pri" data-e="help">Sluiten</button></header><dl>${KEYS.map(([k, v]) => `<dt><kbd>${esc(k)}</kbd></dt><dd>${esc(v)}</dd>`).join('')}</dl>
    <p class="small">Muis en trackpad: scrollen schuift, Ctrl/Cmd + scrollen of knijpen zoomt waar je wijst. Sleep de achtergrond of het kader in het overzicht om te schuiven; sleep de afspeellijn om te scrubben; sleep een rand om een segment te veranderen (Alt: precies). Rechtsklik op een segment voor alle acties.</p>
    </div>` : '';
  if (helpOpen) h.querySelector('button')?.focus({ preventScroll: true });
  else if (closing) root.querySelector<HTMLButtonElement>('.re-top [data-e=help]')?.focus({ preventScroll: true });
}

function onKey(e: KeyboardEvent) {
  if (!open || e.defaultPrevented || document.querySelector('dialog[open]')) return;
  const t = e.target as HTMLElement;
  if (t.closest('.ctx')) return;
  // Docked: keys in the library next to the editor are the library's.
  if (docked() && t !== document.body && !root.contains(t) && t.closest('#vRec')) return;
  if (helpOpen) {
    if (e.key === 'Escape' || e.key === '?') {
      e.preventDefault(); e.stopImmediatePropagation();
      helpOpen = false; drawHelp();
    }
    return;
  }
  if (e.key === 'Escape') { if (selB >= 0) { selB = -1; drawCanvas() } else if (preview) { preview = null; drawCanvas() } return }
  if (t.closest('input,select,textarea,[contenteditable]')) return;
  const mod = e.metaKey || e.ctrlKey;
  if (mod && !e.altKey && (e.key === 'z' || e.key === 'Z' || e.key === 'y')) { e.preventDefault(); host.undo(e.key === 'y' || e.shiftKey); return }
  if (mod) return;
  if ((e.key === ' ' || e.key === 'Enter') && t.closest('button,a,summary')) return;
  const k = e.key;
  const stop = () => { e.preventDefault(); e.stopImmediatePropagation() };
  if (k === ' ') { stop(); host.toggle() }
  else if (k === 'ArrowLeft' || k === 'ArrowRight') {
    stop();
    const dir = k === 'ArrowLeft' ? -1 : 1;
    if (selB >= 0 && !e.shiftKey) nudge(dir * (e.altKey ? 0.01 : 0.1));
    else if (selB >= 0) nudge(dir);
    else if (e.shiftKey) action(dir > 0 ? 'next' : 'prev', t);
    else { host.seek(host.now() + dir * 5); keepInView(host.now()) }
  }
  else if (e.altKey && (k === 'PageUp' || k === 'PageDown')) {
    stop();
    const ss = segs(), i = selIdx(ss), j = Math.max(0, Math.min(ss.length - 1, (i < 0 ? T.segAt(ss, host.now()) : i) + (k === 'PageUp' ? -1 : 1)));
    if (ss[j]) { sel = ss[j]; selB = -1; keepInView(ss[j].start); drawAll() }
  }
  else if (k === 's' || k === 'S') { stop(); run('split') }
  else if (k === 'v' || k === 'V') { stop(); run('merge') }
  else if (k === 'o' || k === 'O') { stop(); run('skip') }
  else if (k === 'n' || k === 'N') { stop(); run('song') }
  else if (k === 'Enter') { stop(); run('link') }
  else if (k === 'Delete' || k === 'Backspace') { stop(); run('remove') }
  else if (k === 'a' || k === 'A') { stop(); audition() }
  else if (k === 'r' || k === 'R') { stop(); action('loop', t) }
  else if (k === 'b' || k === 'B') { stop(); setBand(!band) }
  else if (k === 'm' || k === 'M') { stop(); root.querySelector<HTMLInputElement>('[data-mkf] input')?.focus() }
  else if (k === 'j' || k === 'k' || k === 'l') { stop(); host.shuttle(k) }
  else if (k === '+' || k === '=') { stop(); zoom(2) }
  else if (k === '-' || k === '_') { stop(); zoom(0.5) }
  else if (k === '0') { stop(); view = V.all(dur()); drawCanvas() }
  else if (k === 'f' || k === 'F') { stop(); fitSel() }
  else if (k === '?') { stop(); helpOpen = !helpOpen; drawHelp() }
  else if (k === 'Home') { stop(); host.seek(0); keepInView(0) }
  else if (k === 'End') { stop(); host.seek(dur()); keepInView(dur()) }
}

function setBand(on: boolean) {
  band = on; store('akkoord.re.band', on);
  P.setEditMode(on ? 'band' : 'all');
  const c = root.querySelector<HTMLInputElement>('#reBand'); if (c) c.checked = on;
  toast(on ? 'Je hoort het nu zoals de band: overgeslagen stukken worden overgeslagen.' : 'Je hoort alles, ook wat overgeslagen wordt.', 3000);
}

// ---------- binding ----------
function bind() {
  root.addEventListener('click', e => {
    const b = (e.target as HTMLElement).closest<HTMLElement>('[data-e],[data-v],[data-si],[data-nb],[data-pb],[data-gd],[data-sga],[data-sgr],[data-sgo],[data-mj],[data-md]');
    if (!b || !rec()) return;
    if (b.dataset.e === 'more') {
      const expanded = b.getAttribute('aria-expanded') !== 'true';
      b.setAttribute('aria-expanded', String(expanded));
      b.textContent = expanded ? 'Minder gereedschap' : 'Meer gereedschap';
      return;
    }
    if (b.dataset.v) { run(b.dataset.v as Verb); return }
    if (b.dataset.si && (e.shiftKey || e.metaKey || e.ctrlKey)) { togglePick(segs()[+b.dataset.si]); return }
    if (b.dataset.si) { const ss = segs(), s = ss[+b.dataset.si]; if (s) { sel = s; selB = -1; host.seek(s.start); keepInView(s.start); drawAll() } return }
    if (b.dataset.nb) { selB = +b.dataset.nb; nudge(+b.dataset.d!); return }
    if (b.dataset.pb) { const i = +b.dataset.pb; host.quietNear(host.now(), host.snapOn()).then(q => apply(T.moveBoundary(doc(), dur(), i, q), '', sel)); return }
    if (b.dataset.gd) { setGain((rec()!.gain ?? 0) + +b.dataset.gd); return }
    if (b.dataset.mj) { host.seek(+b.dataset.mj); keepInView(+b.dataset.mj); return }
    if (b.dataset.md) { const ss = segs(), s = ss[selIdx(ss)]; if (s?.kind === 'song') { const r = rec()!; r.chapters[s.ch] = removeMark(r.chapters[s.ch], +b.dataset.md); host.changed(); drawAll() } return }
    const p = host.proposal();
    const list = p ? T.suggestions(doc(), p, dur()).filter(x => !rejected.has(sugKey(x))) : [];
    if (b.dataset.sgo) { const s = list[+b.dataset.sgo]; if (s) { view = V.fit(s, dur(), 0.2); host.seek(s.start); drawCanvas() } return }
    if (b.dataset.sgr) { const s = list[+b.dataset.sgr]; if (s) { rejected.add(sugKey(s)); drawAll() } return }
    if (b.dataset.sga) { const s = list[+b.dataset.sga]; if (s) apply(T.accept(doc(), dur(), s), '', s); return }
    action(b.dataset.e!, b);
  });
  // A verb's preview while pointing at (or focusing) its button.
  const show = (e: Event) => {
    const b = (e.target as HTMLElement).closest?.<HTMLElement>('[data-v]');
    if (!b) return;
    const p = plan(b.dataset.v as Verb);
    preview = p.doc ? { doc: p.doc, text: p.text } : null;
    hint(p.doc ? `Voorbeeld — ${p.text}` : p.text || p.why || '');
    drawCanvas();
  };
  const hide = (e: Event) => { if ((e.target as HTMLElement).closest?.('[data-v]')) { preview = null; hint(''); drawCanvas() } };
  root.addEventListener('pointerover', show); root.addEventListener('focusin', show);
  root.addEventListener('pointerout', hide); root.addEventListener('focusout', hide);
  root.addEventListener('focusout', e => {
    const t = e.target as HTMLInputElement, r = rec();
    if (t.id === 'reDay' && r && !t.validity.valid) { t.value = r.day; toast('Vul een geldige datum in tussen 2000 en 2100. De vorige datum is behouden.') }
  });
  root.addEventListener('input', e => {
    const t = e.target as HTMLInputElement, r = rec();
    if (!r) return;
    if (t.id === 'reName') { r.name = t.value; host.meta(); return }
    if (t.id === 'reDay') { if (t.validity.valid) host.day(t.value); return }
    if (t.id === 'reTitle') { const ss = segs(), s = ss[selIdx(ss)]; if (s?.kind === 'song') { r.chapters[s.ch] = { ...r.chapters[s.ch], title: t.value }; host.changed('title:' + s.ch); drawCanvas() } return }
    if (t.id === 'reGain' || t.id === 'reGainN') { setGain(+t.value); return }
    if (t.id === 'reChGain') {
      const ss = segs(), s = ss[selIdx(ss)];
      if (s?.kind === 'song') { const v = Math.round(+t.value * 10) / 10, c = { ...r.chapters[s.ch] }; if (v) c.gain = v; else delete c.gain; r.chapters[s.ch] = c; host.changed('chgain:' + s.ch); const b = root.querySelector('#reChGainTxt'); if (b) b.textContent = L.fmtDb(v); drawCanvas(); drawLevels() }
      return;
    }
    if (t.dataset.sens) {
      const k = t.dataset.sens as keyof Sensitivity, v = +t.value, b = root.querySelector(`[data-sv="${k}"]`);
      if (b) b.textContent = k === 'music' ? (v > 0 ? 'meer muziek' : v < 0 ? 'meer praten' : 'normaal') : k === 'silence' ? `${v} dB` : k === 'minSong' ? V.tickLabel(v, 1) : `${v} s`;
    }
  });
  root.addEventListener('change', e => {
    const t = e.target as HTMLInputElement, r = rec();
    if (!r) return;
    if (t.id === 'reSpeed') { P.setSpeed(+t.value); return }
    if (t.id === 'reBand') { setBand(t.checked); return }
    if (t.dataset.sens) { host.setSens({ [t.dataset.sens]: +t.value }); return }
    if (t.dataset.pick) { togglePick(segs()[+t.dataset.pick]); return }
    if (t.id === 'reSkip') { const ss = segs(), i = selIdx(ss); if (i >= 0) apply(T.setSkip(doc(), dur(), i, t.checked)); return }
    if (t.id === 'reVersion') {
      const ss = segs(), s = ss[selIdx(ss)];
      if (s?.kind === 'song' && r.chapters[s.ch].song === Number(t.dataset.song) && +t.value > 0) {
        r.chapters[s.ch] = { ...r.chapters[s.ch], version: +t.value };
        host.changed();
      }
      return;
    }
    if (t.id === 'reSong') {
      const ss = segs(), i = selIdx(ss);
      if (i >= 0) apply(T.link(doc(), dur(), i, +t.value, id => songTitle(id)), '', ss[i]);
      return;
    }
    if (t.id === 'restart' || t.id === 'reend') {
      const v = V.parseTime(t.value), b = +t.dataset.b!;
      if (v === null || !apply(T.moveBoundary(doc(), dur(), b, v), '', sel)) { toast('Die tijd past hier niet.'); drawSide() }
      return;
    }
    if (t.id === 'reDay') { if (t.validity.valid) host.day(t.value); return }
    if (t.id === 'rePart') { r.part = t.value; host.meta(); return }
    if (t.id === 'reEvent') { r.event = +t.value; host.meta(); return }
    if (t.id === 'reSet') { r.own_setlist = +t.value; host.meta(); return }
  });
  root.addEventListener('submit', e => {
    const f = e.target as HTMLFormElement;
    if (f.dataset.mkf === undefined) return;
    e.preventDefault();
    const r = rec(), label = f.querySelector('input')!.value, ss = segs(), i = T.segAt(ss, host.now()), s = ss[i];
    if (!r || !label.trim()) return;
    if (s?.kind !== 'song') { toast('Een markering hoort bij een liedje: zet de afspeelpositie in een liedje.'); return }
    r.chapters[s.ch] = addMark(r.chapters[s.ch], host.now(), label);
    host.changed(); drawAll();
  });
  root.addEventListener('toggle', e => {
    const d = e.target as HTMLDetailsElement, k = ({ reLevel: 'level', reSugg: 'sugg', reList: 'list', reMeta: 'meta' } as Record<string, string>)[d.id];
    if (k) store('akkoord.re.' + k, d.open);
  }, true);
  onCtx(root, (t, at) => {
    const cv = t.closest<HTMLCanvasElement>('#reMain');
    if (cv) { const r = cv.getBoundingClientRect(); return ctxItems(V.tOf(at.x - r.left, view, r.width)) }
    const li = t.closest<HTMLElement>('[data-si]');
    if (li) { const s = segs()[+li.dataset.si!]; if (s) return ctxItems((s.start + s.end) / 2) }
    return null;
  });
  addEventListener('keydown', onKey, true);
  addEventListener('resize', () => { if (open) drawCanvas() });
  onPeaks(() => { if (open) drawCanvas() });
  P.onPlayer(ev => {
    if (!open) return;
    if (P.isPlaying() && P.playing()?.id === rec()?.id) { const nv = V.follow(view, host.now(), dur()); if (nv !== view) view = nv }
    drawTime(); drawMain(); drawOverview();
    if (ev === 'state') { meterTick(); drawTime() }
  });
}

// ---------- open / close ----------
export function initStudio(h: StudioHost) {
  host = h;
  root = Object.assign(document.createElement('div'), { id: 'recEd', hidden: true });
  root.tabIndex = -1; root.setAttribute('aria-modal','true');
  root.setAttribute('role', 'dialog'); root.setAttribute('aria-label', 'Opname bewerken');
  document.body.append(root);
  document.head.append(Object.assign(document.createElement('style'), { id: 'recEdCss', textContent: CSS }));
  band = load('akkoord.re.band', false);
  bind();
}

const studioBackground = new Set<HTMLElement>();
let studioReturn: HTMLElement | null = null;
/** Docked: on desktop and tablet the editor opens in the Opnames detail column, next to the (resizable,
 *  hideable) library, and is not modal; on a phone it is a full window over the app. */
const wide = matchMedia('(min-width:701px)');
const docked = () => wide.matches && !!root.parentElement?.closest('#vRec');
/** Make everything but the editor inert (full window only): its ancestors' siblings, up to the body. */
function modal(on: boolean) {
  studioBackground.forEach(el => { el.inert = false }); studioBackground.clear();
  root.setAttribute('aria-modal', String(on && !docked()));
  if (!on || docked()) return;
  for (let n: HTMLElement = root; n.parentElement && n !== document.body; n = n.parentElement) {
    for (const el of n.parentElement.children) {
      if (el !== n && el instanceof HTMLElement && !el.inert && !['SCRIPT', 'STYLE', 'TEMPLATE'].includes(el.tagName) && el.id !== 'recEdHelp') { studioBackground.add(el); el.inert = true }
    }
  }
}
wide.addEventListener('change', () => { if (open) { modal(true); requestAnimationFrame(() => drawCanvas()) } });

/** Open the editor for the host's current recording. */
export function openStudio() {
  const r = rec();
  if (!r) return;
  if (!open || openId !== r.id) {
    chapterLists.clear();
    view = V.all(dur()); sel = null; selB = -1; bounds = []; rejected = new Set(); picked = new Set(); preview = null; lv = null;
  }
  if (!open) studioReturn = document.activeElement as HTMLElement;
  open = true; openId = r.id;
  modal(true);
  root.hidden = false;
  document.body.classList.add('has-recedit');
  root.innerHTML = shell();
  root.focus({ preventScroll: true });
  bindMain(root.querySelector('#reMain')!);
  bindOverview(root.querySelector('#reOv')!);
  P.setEditMode(band ? 'band' : 'all');
  if (!sel) { const ss = segs(); sel = ss[T.segAt(ss, host.now())] ?? ss[0] ?? null }
  drawAll(); drawHelp();
  if (lvFor !== r.id || !lv || measuredRef !== r.peak_ref) measure();
  requestAnimationFrame(() => drawCanvas());
}

/** The recording changed elsewhere (saved, reloaded, someone else's edit): redraw. */
export function studioChanged() {
  if (!open) return;
  if (rec()?.id !== openId) { closeStudio(); return }
  if (!lv || measuredRef !== rec()?.peak_ref) measure();
  drawAll();
}
/** A short status line (analysis progress) under the toolbar. */
export function studioHint(t: string) { if (open && !preview && !drag) hint(t) }
/** Save state, undo availability. */
export function studioState() { if (open) drawTop() }

export function closeStudio() {
  if (!open) return;
  open = false;
  chapterLists.clear();
  root.hidden = true; root.innerHTML = '';
  modal(false);
  studioReturn?.focus({ preventScroll: true }); studioReturn = null;
  document.body.classList.remove('has-recedit');
  P.setEditMode(null);
  helpOpen = false;
  cancelAnimationFrame(raf);
}

const CSS = `
#recEd{position:fixed;inset:var(--safe-y) var(--safe-r) var(--safe-end) var(--safe-l);box-shadow:0 0 0 100vmax var(--bg);z-index:56;background:var(--bg);color:var(--ink);display:grid;grid-template-rows:auto auto auto auto minmax(0,1fr);overflow:hidden}
#recEd:focus{outline:none}
body.has-recedit{overflow:hidden}body.has-recedit #recMini{display:none}
.re-top{display:flex;align-items:center;gap:8px;padding:8px 12px;border-bottom:1px solid var(--line)}
.re-top .sp,.re-trans .sp,.re-tools .sp{flex:1}
.re-name{font-weight:700;font-size:17px;border:1px solid transparent;background:none;min-width:0;flex:0 1 420px;padding:4px 6px;border-radius:8px}.re-name:hover,.re-name:focus{border-color:var(--line);background:var(--card)}
.re-state{color:var(--mut);white-space:nowrap}
.re-trans,.re-tools{display:flex;flex-wrap:wrap;align-items:center;gap:6px;padding:6px 12px}
.re-trans{border-bottom:1px solid var(--line)}
.re-time{font-size:16px;min-width:9.5em}
.re-trans [aria-pressed=true],.re-tools [aria-pressed=true],.re-tools button.on{background:var(--ink);color:var(--bg);border-color:var(--ink)}
.re-tools button[disabled]{opacity:.4}
.re-div{width:1px;align-self:stretch;background:var(--line);margin:0 4px}
.re-band{margin:0}
.re-meter{position:relative;display:inline-flex;align-items:center;width:150px;height:22px;border-radius:6px;background:var(--card);border:1px solid var(--line);overflow:hidden}
.re-meter i{position:absolute;left:0;top:0;bottom:0;width:0;background:linear-gradient(90deg,#2f9e44 0%,#2f9e44 75%,#d9a400 90%,#e03131 100%);background-size:150px 100%;transition:width .05s}
.re-meter i.hot{box-shadow:inset -4px 0 0 #e03131}.re-meter b{position:relative;margin-left:auto;padding:0 6px;font-variant-numeric:tabular-nums}
.re-hint{margin:0;padding:0 12px 4px;min-height:1.3em;color:var(--mut)}
.re-body{display:grid;grid-template-columns:minmax(0,1fr) 360px;min-height:0}
.re-waves{display:grid;grid-template-rows:auto minmax(0,1fr) auto;gap:8px;padding:4px 12px 10px;min-height:0}
.re-ov{display:block;width:100%;height:46px;color:var(--ink);background:var(--card);border-radius:8px;touch-action:none;cursor:pointer}
.re-mainwrap{min-height:200px;display:flex}
.re-main{display:block;width:100%;height:100%;color:var(--ink);background:var(--card);border-radius:10px;touch-action:none;cursor:pointer}
.re-legend{margin:0;color:var(--mut)}
.re-side{overflow:auto;border-left:1px solid var(--line);padding:10px 12px 40px;display:grid;gap:10px;align-content:start}
.re-card{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:8px 10px;display:grid;gap:6px}
.re-card h3{margin:0;font-size:14px;display:inline-flex;align-items:center;gap:6px}
.re-card summary{cursor:pointer;display:flex;align-items:center;gap:8px;list-style:none}.re-card summary::-webkit-details-marker{display:none}
.re-card[open]>summary{margin-bottom:4px}.re-card>summary h3{flex:1}
.re-kind{display:inline-block;border-radius:20px;padding:0 8px;font-size:12px;color:#fff;background:var(--c)}.re-kind[data-kind=pause]{color:var(--ink);background:color-mix(in srgb,var(--c) 30%,var(--card))}
.re-f{display:grid;gap:3px;font-size:13px;color:var(--mut)}.re-f input:not([type=checkbox]):not([type=range]),.re-f select{min-width:0;max-width:100%;min-height:32px;color:var(--ink)}
label.chk.re-f{display:flex;color:var(--ink)}
.re-songh{margin:2px 0 0;font-size:15px;overflow-wrap:anywhere}.re-songh .small{display:block;color:var(--mut)}
.re-tin{display:flex;gap:4px;align-items:center}.re-tin input{width:7.5em;font-variant-numeric:tabular-nums}
.re-acts{display:flex;flex-wrap:wrap;gap:4px}
.re-marks{display:flex;flex-wrap:wrap;gap:4px}.re-mkf{display:flex;gap:4px;flex:1 1 100%}.re-mkf input{flex:1;min-height:30px}
.re-normrow,.re-gainbtns{display:flex;gap:6px;align-items:center;flex-wrap:wrap}.re-gainrow{display:flex;gap:6px;align-items:center;color:var(--ink)}.re-gainrow input[type=range]{flex:1}.re-gainrow input[type=number]{width:4.6em}
.re-level [aria-pressed=true]{background:var(--ink);color:var(--bg);border-color:var(--ink)}
.re-clip{color:#e03131;font-weight:600}.re-clip .ic{vertical-align:-3px}
.re-sugs{list-style:none;margin:0;padding:0;display:grid;gap:3px}.re-sugs li{display:flex;gap:3px;align-items:center}.re-sugo{flex:1;justify-content:flex-start;text-align:left}
.re-sens{display:flex;align-items:center;gap:6px}.re-sens input{flex:1;min-width:80px}
.re-segs{list-style:none;margin:0;padding:0;display:grid;gap:2px;max-height:300px;overflow:auto}
.re-segs li{display:grid;grid-template-columns:22px minmax(0,1fr) auto;align-items:center}
.re-chip{font-size:11px;font-weight:600;white-space:nowrap;border-radius:20px;padding:0 7px;line-height:1.6;border:1px solid var(--line);color:var(--mut);text-decoration:none;margin-left:4px}
.re-chip.published{color:var(--ink);background:color-mix(in srgb,#2f9e44 22%,var(--card));border-color:transparent}
.re-chip.changed{color:var(--ink);background:color-mix(in srgb,#d9a400 28%,var(--card));border-color:transparent}
a.re-chip:hover{text-decoration:underline}
.re-pubrow{display:flex;gap:6px;align-items:center;margin:2px 0}.re-segs input{margin:0 4px;width:24px;height:24px;flex:none}
.re-pick{border-color:var(--acc)}.re-pl{margin:0;padding-left:20px;display:grid;gap:2px}
.re-eds a,.re-ed{color:var(--sup)}.rbadge .ic{width:12px;height:12px;vertical-align:-2px}
.re-segs button{display:grid;grid-template-columns:8px minmax(0,1fr) auto auto;gap:6px;align-items:center;width:100%;text-align:left;border:0;background:none;padding:4px 6px;border-radius:6px;min-height:30px}
.re-segs button i{width:8px;height:18px;border-radius:3px;background:var(--c)}.re-segs button b{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-weight:600}
.re-segs button.skip b{text-decoration:line-through;opacity:.7}.re-segs button.cur{background:color-mix(in srgb,var(--acc) 18%,var(--card))}
.re-help{position:fixed;inset:var(--safe-y) var(--safe-r) var(--safe-end) var(--safe-l);background:rgba(0,0,0,.45);display:grid;place-items:center;z-index:57}
.re-helpbox{background:var(--bg);border-radius:14px;padding:0 16px 16px;max-width:min(640px,calc(var(--safe-w) - 16px));max-height:calc(var(--safe-h) - 16px);overflow:auto;overscroll-behavior:contain;box-shadow:0 20px 60px rgba(0,0,0,.35)}
.re-helpbox header{position:sticky;top:0;background:var(--bg);padding-block:8px}
.re-helpbox h3{margin:0}.re-helpbox dd{overflow-wrap:anywhere}
.re-helpbox dl{display:grid;grid-template-columns:auto 1fr;gap:4px 14px;margin:8px 0}.re-helpbox dt{white-space:nowrap}.re-helpbox dd{margin:0}
@media(max-width:480px){
  .re-helpbox dl{grid-template-columns:minmax(0,1fr);gap:4px}
  .re-helpbox dt:not(:first-child){margin-top:8px}
}
@media(pointer:coarse),(max-width:900px){
  .re-segs li{grid-template-columns:34px minmax(0,1fr) auto}
  .re-top [data-e=help]{min-width:34px}
}
.re-helpbox kbd{font:600 12px Inter,system-ui,sans-serif;border:1px solid var(--line);border-bottom-width:2px;border-radius:5px;padding:1px 6px;background:var(--card)}
@media (max-width:1100px){.re-body{grid-template-columns:minmax(0,1fr) 300px}}
.re-card p{margin:0}
@media (max-width:860px),(max-height:540px){
.re-top{position:sticky;top:0;background:var(--bg);z-index:6}
#recEd{display:block;overflow:auto;overscroll-behavior:contain}.re-body{grid-template-columns:minmax(0,1fr)}.re-waves{grid-template-rows:auto auto auto}.re-side{border-left:0;border-top:1px solid var(--line);overflow:visible}.re-mainwrap{height:min(46vh,420px)}.re-meter{width:110px}.re-time{min-width:0}}
.re-more{display:none}
@media(max-width:700px),(max-height:500px){
.re-more{display:inline-flex;align-items:center;justify-content:center}
.re-more[aria-expanded=false] ~ :not(#reLoop),
.re-trans:has(.re-more[aria-expanded=false]) + .re-tools > :not([data-v=split],[data-v=skip],#rePub,.seg){display:none}
.re-tools,.re-trans{padding:5px 8px;gap:5px}
.re-trans:has(.re-more[aria-expanded=false]) + .re-tools [role=group]{display:none}
.re-top button,.re-tools button,.re-trans button{flex:none}
}
@media(max-width:700px){
.re-top{display:grid;grid-template-columns:minmax(0,1fr) auto auto;gap:5px;padding:6px}
.re-top .sp{display:none}.re-top button{padding:0 8px;min-height:38px}
.re-name{grid-row:1;grid-column:1;width:100%;background:var(--card)}
#reState:empty{display:none}
#reState:not(:empty){grid-row:3;grid-column:1/-1;white-space:normal}
#reSrc{grid-row:2;grid-column:1/-1;overflow-wrap:anywhere}
#reSrc:empty{display:none}
.re-card summary{flex-wrap:wrap;gap:4px 8px}
.re-card>summary h3{flex:auto}
.re-card summary .small{white-space:normal}
.re-card .re-tin{flex-wrap:wrap}
.re-card .re-tin button{flex:none}
.re-card .re-tin input,.re-card .re-f input:not([type=checkbox],[type=range]),.re-card .re-f select{font-size:16px}
.re-card .re-marks button,.re-card .re-sgo{white-space:normal;overflow-wrap:anywhere}
}
@media(max-height:400px) and (min-width:500px){
.re-top{display:flex;gap:5px;padding:4px 6px}
.re-name{flex:1}
.re-state{max-width:22vw;overflow:hidden;text-overflow:ellipsis}
}
@media print{#recEd{display:none!important}}`;
