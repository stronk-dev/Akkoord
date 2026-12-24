import { locale, localizeLabel, t as uiText, uiAttribute, uiTable } from './i18n.ts';
import { t as musicText } from './i18n.ts';
// The Opnames library (/opnames, docs/UX.md §4d), v2: one entry per session.
// A session is a night, (day, part, planner event): the sources the member
// sees and every take published from that night, by anyone, together
// (store.NightKey; docs/SESSION_PHOTOS.md hangs photo albums on the same
// key). The server pages by session (GET /api/recordings/library); this module
// draws a page at a time as you scroll and keeps the filters, search,
// grouping, sort and view the member chose.
//
//   top       title and count, the one search (Liedjes only: the past evenings are Agenda → Geweest)
//             (K27: Opnames opens on Liedjes, recsongs.ts), Filters for the
//             moments (a sheet on a phone), Toevoegen, and (next to an open
//             recording) a button that hides the library
//   rows      an accordion (the default): every session collapsed, one open
//             at a time; its header carries the night's whole recording (its
//             facts, Bekijken, Bewerken); open, its takes as compact lines
//             under each publisher's line
//   grid      session cards with a cover slot; a card opens the night page
//             next to the library (/opnames/sessie/{night}, recordings.ts)
//   archive   by hand: any lid archives a session (Archiveren) when the
//             band no longer needs it; archived sessions sit in a collapsed
//             "Archief (n)" section at the end, saying so in words, and
//             Terughalen brings one back. Their takes leave the song's lists
//             except favourites, kept ones and references (the server's rule)
//   notice    whatever a filter hides is counted, with "Alles tonen"
//
// Per liedje is the same accordion by song; "niet" groups nothing (a table).
// The open session is in the URL (?open=…), so back/forward and reload keep it.
// Keys: ↑/↓ (j/k) move, → opens a session (again: into its takes), ← closes
// it (from a take: back to its session), Enter or Space opens, Home/End,
// PgUp/PgDn, / searches.

import { releaseDialog, type Release, manageReleasePath } from './releases.ts';
import { esc, api, may, owner, load, store, app, toast, onCtx, full, nav } from './core.ts';
import { t as tr } from './i18n.ts';
import { contextActions, contextLink } from './context.ts';
import { judged, ratingLine, revealButton } from './judge.ts';
import { rankTakes } from '../music/recmarks.ts';
import { icon } from './icons.ts';
import { nightChip, coverHtml } from './media.ts';
import { takePills, nameHtml, sessieHref, type PillKind } from './takepills.ts';
import type { TakeName } from '../music/takename.ts';
import { kindChip, isLoose, KIND_SHORT, originOf, type Kind } from './tracks.ts';
import { avatar } from './avatar.ts';
import { practiceLater } from './prepare.ts';
import { songsTabHtml, observeSongLines, RECSONGS_CSS, draftsOf, draftsHtml, archiveHtml, type Overview, type OverviewScope, type OverviewRequest, type OvDraft, type OvArchived } from './recsongs.ts';
import { afspraakPath } from './afspraakpure.ts';
import { labelText, labelDeps, type Label } from './searchlabel.ts';
import { parseNight } from './mediapure.ts';
import { thumbSvg } from './thumbwave.ts';
import { mountVideos } from './videos.ts';

export interface LibRow {
  id: number; name: string; subtitle?: string; song?: number; song_title?: string; day: string; part?: string;
  event?: number; event_kind?: string; setlist?: number; setlist_name?: string; duration: number;
  origin?: string; master?:boolean; uploader: number; uploaded_by: string; take?: boolean; batch?: number; kept?: boolean; faved?: boolean; my_fav?: boolean;
  reference?: boolean; archived?: boolean; unread?: boolean; visibility: 'private' | 'band'; state: string; helpers: number[];
  chapters: number; size: number; received: number; group: string;
  kind?: Kind; stem_group?: string; stem_label?: string; own_work?: boolean; // what it is (tracks.ts)
  sample?: boolean; // Voorbeeld (Liedjes, Voorbeeldliedjes)
  work?: 'busy' | 'failed'; // the server still processes the original, or a step failed (uploader and helpers only)
  thumb?: number[]; // a small waveform (store.ThumbOf), for the take strips
}
/** A recording of a night that is not a take (a source, or one shared whole), and what the band has of it. */
export interface LibRec { id: number; name: string; visibility: string; chapters: number; sample?: boolean; edit?: boolean; published?: number; unpublished?: number; changed?: number }
export interface LibGroup {
  key: string; count: number; takes: number; duration: number; day?: string; part?: string; event?: number; event_kind?: string; setlist_name?: string;
  uploaded_by?: string; text?: string; title?: string; unread?: number; archived?: boolean; archived_by?: string; archived_at?: number;
  batches?: { id: number; uploaded_by: string; text?: string; processed?: boolean }[]; recordings?: LibRec[];
}
interface Page { rows: LibRow[]; total: number; count: number; next?: number; archived?: number; groups?: Record<string, LibGroup>; hits?: Record<string, { hit: Label; t?: number }> }
/** One session: its description and its rows (takes in the order of the night, then the other recordings). */
export interface Session { g: LibGroup; rows: LibRow[] }

export interface LibHost {
  /** A take or recording was chosen (click, Enter). */
  open(row: LibRow): void;
  /** Open a recording in the editor, on its night's page (key) when it has one. */
  edit(id: number, key: string): void;
  /** A night's detail next to the library (/opnames/sessie/{night}). */
  openNight(key: string): void;
  /** Play these recordings as a queue from start (at: from that fraction of the first one). */
  play(ids: number[], start: number, at?: number): void;
  /** The open recording and night (highlighted). */
  current(): { id: number; night: string };
  /** A session was archived (on) or brought back: lists that hold its takes are stale. */
  archived(night: string, on: boolean): void;
  /** Badges for a row (Nieuw, Eigen ronde, Concept, upload progress). */
  badge(row: LibRow): string;
  songs(): { id: number; title: string }[];
  /** The Liedjes tab's data: songs with their takes, and what has no song yet (recsongs.ts). */
  overview(req: OverviewRequest): Promise<Overview | null>;
  /** Open a song's takes panel (/opnames/liedje/{id}); take: the take to point at. */
  openSong(id: number, take?: string): void;
  /** The song whose panel is open (0: none). */
  currentSong(): number;
  /** Jams en losse stukken: put a recording under a song (asks which). */
  renameJam(id: number): void;
  toSong(id: number): void;
  /** Jams en losse stukken: propose an idea as a new song in Kiezen (Overleg), the recording along. */
  propose(id: number): void;
  sets(): { id: number; name: string }[];
  members(): { id: number; name: string }[];
  clock(s: number): string;
}

type Mode = 'liedjes';
type Arch = 'bottom' | 'hide' | 'only';
interface Opts {
  mode: Mode; group: 'sessie' | 'song' | 'flat'; sort: 'day' | 'name' | 'length' | 'who'; dir: 'asc' | 'desc' | '';
  song: number; period: string; from: string; to: string; ctx: string; flag: string; who: number; arch: Arch; view: 'rows' | 'grid';
  soort: string; // what it is: '' everything, a kind, 'loose' (Losse opnames) or 'track' (other artists' tracks)
}
const KEY = 'akkoord.rec.lib';
const DEF: Opts = { mode: 'liedjes', group: 'sessie', sort: 'day', dir: '', song: 0, period: '', from: '', to: '', ctx: '', flag: '', who: 0, arch: 'bottom', view: 'rows', soort: '' };
/** The Soort filter: what a recording is (the server's rkind). */
const SOORTEN: [string, string][] = uiTable(() => ([['', uiText('talk.all')], ['loose', uiText('uiOpnames.losseOpnames')], ['home', 'Thuisopnames'], ['original', 'Origineel'], ['track', uiText('uiOpnames.backingInstrumentaalKaraokeOrigineel')], ['backing', 'Instrumentaal'], ['karaoke', 'Karaoke'], ['stem', 'music.stems']]));
/** The group of loose recordings (store.LooseKey): home takes and song tracks, after the nights. */
export const LOOSE = 'l';
const PAGE = 40; // sessions (a flat list: rows, see FLAT)
const FLAT = 100;
const PARTS: Record<string, string> = { middag: 'middag', avond: 'avond' };
const KIND: Record<string, string> = uiTable(() => ({ repetitie: uiText('uiOpnames.repetitie'), optreden: uiText('firstsub.gig') }));
const TABS: [Mode, string, string][] = uiTable(() => ([
  ['liedjes', uiText('rail.liedjes'), uiText('uiOpnames.perLiedjeElkeTakeOp')],
]));
export let ARCH_TEXT: string;
localizeLabel(() => { ARCH_TEXT = uiText('uiOpnames.sessiesDieDeBandNiet') });

let host: LibHost;
let root: HTMLElement;
let o: Opts = (() => {
  const s = load<Partial<Opts> & { archived?: string }>(KEY, {}); delete s.archived;
  // Opnames is per song only (K27; band leader's decision of 20 Dec 2026): the past evenings are Agenda → Geweest.
  return { ...DEF, ...s, mode: 'liedjes', group: 'sessie', view: 'rows' };
})();
let ov: Overview | null = null, ovAsk = false;
// Verder werken and Archief in Liedjes (S88): my unfinished sources, and the archived nights I see (the server's visibility rule).
let ovDrafts: OvDraft[] = [], ovDraftsOpen = false, ovArchN = 0, ovArch: OvArchived[] | null = null, ovArchNext = 0, ovArchOpen = false;
let q = '';
const scopeNames = uiTable(() => ({ songs: uiText('uiLiedjes.perLiedje'), whole: uiText('uiOpnames.heleOpnames'), loose: uiText('uiOpnames.jamsEnLosseStukken') }));
const pageSize = 20;
let scope: OverviewScope = 'songs', offset = 0, pendingOpen = false;
let lines: IntersectionObserver | undefined;
const onOverview = () => /\/opnames\/?$/.test(location.pathname);
function overviewParams() {
  const p = new URLSearchParams();
  if (openKey) p.set('open', openKey);
  if (scope !== 'songs') p.set('scope', scope);
  if (offset) p.set('page', String(offset / pageSize + 1));
  if (q) p.set('q', q);
  return p;
}
function rememberOverview() {
  if (!onOverview()) return;
  const u = new URL(location.href), p = overviewParams();
  for (const k of ['scope', 'page', 'q']) {
    if (p.has(k)) u.searchParams.set(k, p.get(k)!); else u.searchParams.delete(k);
  }
  history.replaceState(history.state, '', u.pathname.replace(/^\/b\/[^/]+/, '') + u.search + u.hash);
}
function readOverview() {
  const p = new URLSearchParams(location.search);
  const name = p.get('scope'), page = Number(p.get('page'));
  scope = name === 'whole' || name === 'loose' ? name : 'songs';
  offset = Number.isInteger(page) && page > 0 && page <= 50000000 ? (page - 1) * pageSize : 0;
  q = p.get('q') ?? '';
}
let rows: LibRow[] = []; // flat
let keys: string[] = []; // grouped: the sessions in order
let archKeys: string[] = [];
const groups: Record<string, LibGroup> = {};
const rowsBy = new Map<string, LibRow[]>();
let hits: NonNullable<Page['hits']> = {};
let total = 0, next = 0, archN = 0, archNext = 0, hidden = 0, seq = 0, loading = false, filtersOpen = false, loaded = false;
let archOpen = false, archLoaded = false, opened = false; // opened: the first load chose what is open
let openKey = new URLSearchParams(location.search).get('open') ?? '';
let observer: IntersectionObserver | null = null;
let qT = 0;

const fmtDay = (d: string) => d ? new Date(d + 'T12:00').toLocaleDateString(locale(), { day: 'numeric', month: 'short', year: 'numeric' }) : '';
const fmtLong = (d: string) => d ? new Date(d + 'T12:00').toLocaleDateString(locale(), { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }) : '';
const isoDay = (t: Date) => `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, '0')}-${String(t.getDate()).padStart(2, '0')}`;
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
const grouped = () => o.group !== 'flat';
const gridOn = () => false;
const sel = (k: string) => `[data-key="${CSS.escape(k)}"]`;

/** A row's name: a take by its song with the chapter's title as subtitle (the server derived it), else its own name. */
export function rowName(r: LibRow): TakeName {
  return { title: r.name || `${uiText('firstcard.recording')} ${fmtDay(r.day)}`, subtitle: r.take ? r.subtitle ?? '' : '' };
}
/** A private source (the uploader's own round): opens in the editor. */
export const isSource = (r: { take?: boolean; visibility: string }) => !r.take && r.visibility === 'private';
/** A night's heading: "do 10 dec 2026 · avond · Optreden · Melkweg". */
export function nightTitle(g: Pick<LibGroup, 'day' | 'part' | 'event_kind' | 'setlist_name'>): string {
  return [fmtLong(g.day ?? ''), PARTS[g.part ?? ''] ?? '', g.event_kind ? KIND[g.event_kind] ?? g.event_kind : '', g.setlist_name ?? ''].filter(Boolean).join(' · ') || uiText('uiOpnames.sessie2');
}

/** ?open=… for the app's URLs, so the open session survives navigation. */
export function libQS(): string { return openKey ? `?open=${encodeURIComponent(openKey)}` : '' }
/** Back to the library: /opnames on the tab it shows (and the open night). */
export function libHome(): string {
  const p = overviewParams().toString();
  return '/opnames' + (p ? '?' + p : '');
}
function writeUrl() {
  const u = new URL(location.href);
  if (openKey) u.searchParams.set('open', openKey); else u.searchParams.delete('open');
  history.replaceState(history.state, '', u.pathname.replace(/^\/b\/[^/]+/, '') + u.search + u.hash);
}
/** Back/forward: the URL decides which session is open. */
export function syncLibraryUrl() {
  if (onOverview()) {
    const before = libHome();
    readOverview();
    if (libHome() !== before) {
      const field = root.querySelector<HTMLInputElement>('#rlQ');
      if (field) field.value = q;
      pendingOpen = false; clearTimeout(qT); void reloadLibrary();
    }
  }
  const k = new URLSearchParams(location.search).get('open') ?? '';
  if (k !== openKey) { const prev = openKey; openKey = k; if (prev) setOpen(prev, false, false); if (k) setOpen(k, true, false) }
}

/** The query for the server from the options. */
function params(offset: number, limit: number, archive = false, plain = false): string {
  const p = new URLSearchParams();
  p.set('kind', o.group === 'sessie' ? 'alles' : 'band');
  p.set('group', o.group); p.set('sort', o.sort);
  if (o.dir) p.set('dir', o.dir);
  if (!plain) {
    if (o.song) p.set('song', String(o.song));
    const [from, to] = period();
    if (from) p.set('from', from);
    if (to) p.set('to', to);
    if (o.ctx.startsWith('k:')) p.set('eventkind', o.ctx.slice(2));
    if (o.ctx.startsWith('s:')) p.set('setlist', o.ctx.slice(2));
    if (o.flag) p.set('flag', o.flag);
    if (o.who) p.set('uploader', String(o.who));
    if (o.soort) p.set('rkind', o.soort);
    if (q.trim().length >= 2) p.set('q', q.trim());
  }
  // Grouped: "" leaves archived sessions out (and counts them), "only" lists them. Flat: per row.
  const arch = archive || (!plain && o.arch === 'only') ? 'only' : grouped() ? '' : plain || o.arch === 'bottom' ? 'all' : '';
  if (arch) p.set('archived', arch);
  p.set('offset', String(offset)); p.set('limit', String(limit));
  return p.toString();
}
/** The chosen period as [from, to]. */
function period(): [string, string] {
  const now = new Date();
  switch (o.period) {
    case '30': { const d = new Date(now); d.setDate(d.getDate() - 30); return [isoDay(d), ''] }
    case '90': { const d = new Date(now); d.setDate(d.getDate() - 90); return [isoDay(d), ''] }
    case 'year': return [`${now.getFullYear()}-01-01`, ''];
    case 'custom': return [o.from, o.to];
    default: return /^\d{4}$/.test(o.period) ? [`${o.period}-01-01`, `${o.period}-12-31`] : ['', ''];
  }
}
const filtered = () => !!(o.song || o.period || o.ctx || o.flag || o.who || o.soort || o.arch !== 'bottom' || q.trim().length >= 2);
const saveOpts = () => { const { mode: _m, ...keep } = o; store(KEY, keep) };
const unit = () => o.group === 'flat' ? ['opname', 'opnames'] : o.group === 'song' ? ['liedje', 'liedjes'] : ['sessie', 'sessies'];

// ---------- loading ----------
function take(p: Page, into: string[]) {
  Object.assign(groups, p.groups ?? {}); Object.assign(hits, p.hits ?? {});
  for (const r of p.rows) {
    let l = rowsBy.get(r.group);
    if (!l) { l = []; rowsBy.set(r.group, l); if (!into.includes(r.group)) into.push(r.group) }
    if (!l.some(x => x.id === r.id)) l.push(r);
  }
}
/** (Re)load from the first page; keep: as many as are on screen now (a refresh after a change). */
export async function reloadLibrary(keep = false): Promise<void> {
  if (!root || !app.me) return;
  if (o.mode === 'liedjes') {
    const my = ++seq;
    const list = root.querySelector<HTMLElement>('#rList');
    list?.setAttribute('aria-busy', 'true');
    const got = await host.overview({ scope, q, offset, limit: pageSize, current: () => my === seq });
    if (my !== seq) return;
    void loadExtras(my); // asked after the list, drawn into their places when they arrive
    list?.removeAttribute('aria-busy');
    if (!got) {
      pendingOpen = false;
      if (list) list.innerHTML = `<p class="pad">${uiText('uiOpnames.opnamesLadenIsNietGelukt')} <button data-oretry>${uiText('learn.retry')}</button></p>`;
      return;
    }
    if (got.counts && offset && offset >= got.counts[scope]) {
      offset = Math.max(0, Math.ceil(got.counts[scope] / pageSize) - 1) * pageSize;
      rememberOverview(); return reloadLibrary();
    }
    ov = got; loaded = true;
    const top = keep ? list?.scrollTop ?? 0 : 0;
    drawBody();
    if (list) list.scrollTop = top;
    if (pendingOpen) {
      pendingOpen = false;
      if (!onOverview() || !got.counts) return;
      const rs = root.querySelectorAll<HTMLElement>('.rs-row');
      if (rs.length === 1 && got.counts.songs === 1) openSongRow(rs[0]);
      else if (q.trim()) {
        // The first page may show just one of hundreds of matching recordings.
        // Only follow an unambiguous title, never start playback or the editor.
        const { songs, whole, loose } = got.counts;
        const matches = scope === 'songs' ? songs + whole + loose : got.counts[scope];
        if (matches === 1) list?.querySelector<HTMLAnchorElement>('.rs-lrow .rs-ln[href]')?.click();
      }
    }
    return;
  }
  const per = grouped() ? PAGE : FLAT;
  const n = keep ? Math.min(500, Math.max(per, grouped() ? keys.length : rows.length)) : per;
  const my = ++seq;
  loading = true;
  const now = new Date();
  const [r, u] = await Promise.all([
    api<Page>('GET', `/api/recordings/library?${params(0, n)}`, undefined, true),
    filtered() ? api<Page>('GET', `/api/recordings/library?${params(0, 1, false, true)}`, undefined, true) : Promise.resolve(null),
  ]);
  loading = false;
  if (my !== seq || !r.ok) return;
  const list = root.querySelector<HTMLElement>('#rList');
  const top = list?.scrollTop ?? 0;
  for (const k in groups) delete groups[k];
  rowsBy.clear(); keys = []; hits = {}; archKeys = []; archLoaded = false; archNext = 0;
  rows = r.j.rows; total = r.j.total; next = r.j.next ?? 0; archN = o.arch === 'bottom' ? r.j.archived ?? 0 : 0; loaded = true;
  if (grouped()) take(r.j, keys); else hits = r.j.hits ?? {};
  // What a filter hides, said in the list.
  const shown = total + archN, all = u?.ok ? u.j.total + (grouped() ? u.j.archived ?? 0 : 0) : shown;
  hidden = Math.max(0, all - shown);
  // A search opens the first session it found; otherwise the open recording's session.
  if (grouped() && q.trim().length >= 2 && keys.length && !keys.includes(openKey)) { openKey = keys[0]; writeUrl() }
  else if (grouped() && !openKey && !opened) {
    // The open recording's session; for aanhang the newest, since a session holds only the takes shared with them (J36).
    const c = host.current(); const k = c.id ? keys.find(k => rowsBy.get(k)!.some(x => x.id === c.id)) : !full() ? keys.find(k => k !== LOOSE) : '';
    if (k) { openKey = k; writeUrl() }
  }
  opened = true;
  drawBody();
  if (archOpen && archN) void loadArchive();
  if (keep && list) list.scrollTop = top; else if (list) list.scrollTop = 0;
}
async function more() {
  if (loading || !next || !root) return;
  const my = seq;
  loading = true;
  const r = await api<Page>('GET', `/api/recordings/library?${params(next, grouped() ? PAGE : FLAT)}`, undefined, true);
  loading = false;
  if (my !== seq || !r.ok) return;
  total = r.j.total; next = r.j.next ?? 0;
  if (grouped()) { const from = keys.length; take(r.j, keys); appendItems(from) }
  else { const from = rows.length; rows = rows.concat(r.j.rows); Object.assign(hits, r.j.hits ?? {}); appendItems(from) }
}
async function loadArchive(more = false) {
  const my = seq;
  const r = await api<Page>('GET', `/api/recordings/library?${params(more ? archNext : 0, 100, true)}`, undefined, true);
  if (my !== seq || !r.ok) return;
  if (!more) archKeys = [];
  take(r.j, archKeys); archNext = r.j.next ?? 0; archLoaded = true;
  drawArchive();
}

/** Verder werken and the size of the Archief (S88), beside the overview; a lid or invaller only. */
async function loadExtras(my: number) {
  if (!full()) { ovDrafts = []; ovArchN = 0; return }
  const [d, a] = await Promise.all([
    api<Page>('GET', '/api/recordings/library?kind=alles&group=sessie&flag=edit&limit=40', undefined, true),
    api<Page>('GET', '/api/recordings/library?kind=alles&group=sessie&archived=only&limit=1', undefined, true),
  ]);
  if (my !== seq) return;
  ovDrafts = d.ok ? draftsOf(d.j.rows, d.j.groups ?? {}) : [];
  ovArchN = a.ok ? a.j.total : 0;
  if (ovArchOpen && ovArchN) void loadOvArchive();
  else ovArch = null;
  drawExtras();
}
/** Fill Verder werken and Archief in the drawn Liedjes page; an empty page decides its words by them, so it redraws. */
function drawExtras() {
  if (!root || o.mode !== 'liedjes' || !ov || ov.shared || videosOn()) return;
  if (!ov.total && !q) { drawBody(); return }
  const extra = !q.trim() && full();
  const d = root.querySelector<HTMLElement>('#rsDraftsBox');
  if (d) d.innerHTML = extra ? draftsHtml(ovDrafts, ovDraftsOpen) : '';
  const a = root.querySelector<HTMLElement>('#rsArchive');
  if (a) a.innerHTML = extra ? archiveHtml(ovArchN, ovArchOpen, ovArch, !!ovArchNext) : '';
}
/** The archived nights, newest first, a page at a time. */
async function loadOvArchive(more = false) {
  const my = seq;
  const r = await api<Page>('GET', `/api/recordings/library?kind=alles&group=sessie&archived=only&offset=${more ? ovArchNext : 0}&limit=40`, undefined, true);
  if (my !== seq || !r.ok) return;
  const keys: string[] = [];
  for (const row of r.j.rows) if (!keys.includes(row.group)) keys.push(row.group);
  const list = keys.map(k => { const g = r.j.groups?.[k]; return g ? { key: k, title: nightTitle(g), by: g.archived_by ?? '', at: g.archived_at ?? 0, takes: g.takes } : null }).filter((x): x is OvArchived => !!x);
  ovArch = more ? [...(ovArch ?? []), ...list] : list; ovArchNext = r.j.next ?? 0;
  drawOvArchive();
}
function drawOvArchive() { drawExtras() }

// ---------- drawing ----------
function topHtml() {
  return `<div class="rl-top">
      <h2 class="rl-h">${uiText('rail.opnames')} <span class="small" id="rlCount"></span></h2>
      <p class="rl-last" id="rlLast" hidden></p>
      ${full() ? `<button type="button" class="sm rl-video" id="rlVideo" aria-pressed="${videosOn()}" data-tip="${uiAttribute('onehome.videosTip')}">${icon('video')} ${uiText('onehome.videos')}</button>` : ''}
      <button class="sm rl-hide" id="rlHide" aria-label="${uiAttribute('uiOpnames.bibliotheekInklappen')}" aria-expanded="true" aria-controls="rLib" data-tip="${uiAttribute('uiOpnames.bibliotheekInklappenDeSessieKrijgt')}">${icon('left')}</button>
      <label class="rl-q">${icon('search')}<input type="search" id="rlQ" placeholder="${uiAttribute('uiOpnames.zoekOpNaamMuzikantOf')}" aria-label="${uiAttribute('uiOpnames.zoekenInOpnames')}" value="${esc(q)}" autocomplete="off"></label>
      ${TABS.length < 2 ? '' : `<div class="seg rmode" role="tablist" aria-label="${uiAttribute('uiOpnames.opnamesPer')}">${TABS.map(([m, l, tip]) => `<button class="sm" role="tab" data-tab="${m}" aria-selected="${o.mode === m}" aria-pressed="${o.mode === m}" data-tip="${esc(tip)}">${l}</button>`).join('')}</div>`}
      <button class="sm rl-fb" id="rlFiltBtn" aria-expanded="${filtersOpen}" aria-label="${uiAttribute('uiOpnames.filters')}" data-tip="${uiAttribute('uiOpnames.filterenOpLiedjePeriodeAfspraak')}"${o.mode === 'liedjes' ? ' hidden' : ''}>${icon('sliders')}<span class="lbl"> ${uiText('uiOpnames.filters')}</span><b id="rlFiltN"></b></button>
      <div class="rsRecActions"><button class="pri fullonly" id="rNew" data-tour="takes" aria-label="${uiAttribute('firstchannel.add')}" data-tip="${uiAttribute('uiOpnames.toevoegenEerstDeVraagWat')}">${icon('upload')}<span class="lbl"> ${uiText('firstbook.add')}</span></button></div>
    </div>
    <div class="rl-filters" id="rlFilters" role="group" aria-label="${uiAttribute('uiOpnames.filters')}">${filtersHtml()}</div>`;
}
function filtersHtml() {
  const songs = host.songs(), sets = host.sets(), ms = host.members();
  const y = new Date().getFullYear();
  const s = (v: unknown, x: unknown) => v === x ? ' selected' : '';
  return `<div class="rl-sheet-h"><b>${uiText('uiOpnames.filters')}</b><button class="sm" data-lf="close">${tr('runband.finish')}</button></div>
    <label>${uiText('uiLiedjes.liedje')} <select id="rlSong"><option value="0">${uiText('learn.allSongs')}</option>${songs.map(x => `<option value="${x.id}"${s(o.song, x.id)}>${esc(x.title || uiText('firstday.untitled'))}</option>`).join('')}</select></label>
    <label>${uiText('uiAgenda.periode')} <select id="rlPeriod"><option value="">${uiText('live.always')}</option><option value="30"${s(o.period, '30')}>${uiText('uiOpnames.laatste30Dagen')}</option><option value="90"${s(o.period, '90')}>${uiText('uiOpnames.laatste3Maanden')}</option><option value="year"${s(o.period, 'year')}>${uiText('uiOpnames.ditJaar')}</option>${[y - 1, y - 2, y - 3].map(v => `<option value="${v}"${s(o.period, String(v))}>${v}</option>`).join('')}<option value="custom"${s(o.period, 'custom')}>${uiText('uiOpnames.vanTot')}</option></select></label>
    ${o.period === 'custom' ? `<label>${uiText('venue.from')} <input type="date" id="rlFrom" value="${esc(o.from)}"></label><label>${uiText('venue.until')} <input type="date" id="rlTo" value="${esc(o.to)}"></label>` : ''}
    <label>${uiText('uiOpnames.afspraakOfSetlijst')} <select id="rlCtx"><option value="">${uiText('talk.all')}</option><optgroup label="${uiAttribute('firstday.event')}"><option value="k:repetitie"${s(o.ctx, 'k:repetitie')}>${uiText('uiOpnames.repetities')}</option><option value="k:optreden"${s(o.ctx, 'k:optreden')}>${uiText('firstday.gigs')}</option></optgroup>${sets.length ? `<optgroup label="${uiAttribute('agenda.setlist')}">${sets.map(x => `<option value="s:${x.id}"${s(o.ctx, 's:' + x.id)}>${esc(x.name || uiText('firstday.untitled'))}</option>`).join('')}</optgroup>` : ''}</select></label>
    <label>${uiText('firstday.type')} <select id="rlSoort" data-tip="${uiAttribute('uiOpnames.watHetIsSessiesThuisopnames')}">${SOORTEN.map(([v, l]) => `<option value="${v}"${s(o.soort, v)}>${esc(v==='stem'?musicText('music.stems'):l)}</option>`).join('')}</select></label>
    <label>${uiText('uiOpnames.kenmerk')} <select id="rlFlag"><option value="">${uiText('talk.all')}</option><option value="ref"${s(o.flag, 'ref')}>${uiText('learn.reference')}</option><option value="kept"${s(o.flag, 'kept')}>${uiText('uiOpnames.bewaard')}</option><option value="fav"${s(o.flag, 'fav')}>${uiText('uiOpnames.favorietVanIemand')}</option><option value="mine"${s(o.flag, 'mine')}>${uiText('uiOpnames.mijnFavorieten')}</option></select></label>
    <label>${uiText('uiLiedjes.door')} <select id="rlWho"><option value="0">${uiText('landing.whoIedereen')}</option>${ms.map(m => `<option value="${m.id}"${s(o.who, m.id)}>${esc(m.name)}</option>`).join('')}</select></label>
    <label>${uiText('uiOpnames.archief')} <select id="rlArch" data-tip="${uiAttribute('uiOpnames.hetArchiefSessiesDieIemand')}"><option value="bottom"${s(o.arch, 'bottom')}>${uiText('uiOpnames.archiefOnderaanTonen')}</option><option value="hide"${s(o.arch, 'hide')}>${uiText('uiOpnames.archiefVerbergen')}</option><option value="only"${s(o.arch, 'only')}>${uiText('uiOpnames.alleenHetArchief')}</option></select></label>
    <button class="sm" data-lf="clear"${filtered() ? '' : ' hidden'}>${icon('x')} ${uiText('firstday.erase')}</button>`;
}
function headHtml() {
  const col = (k: Opts['sort'], label: string, cls: string) => {
    const on = o.sort === k, asc = o.dir ? o.dir === 'asc' : k === 'name' || k === 'who';
    return `<button class="rl-sort ${cls}" data-sort="${k}" aria-sort="${on ? (asc ? 'ascending' : 'descending') : 'none'}" data-tip="${uiAttribute('uiOpnames.sorterenOp')} ${label.toLowerCase()}">${label}${on ? ` ${icon(asc ? 'up' : 'down')}` : ''}</button>`;
  };
  return `<div class="rl-row rl-headrow" role="row">${col('name', uiText('set.name'), 'c-name')}<span class="c-ctx">${uiText('uiOpnames.context')}</span>${col('day', uiText('setlist.date'), 'c-day')}${col('length', 'Lengte', 'c-len')}${col('who', uiText('uiLiedjes.door'), 'c-who')}<span class="c-flags">${uiText('uiOpnames.kenmerken')}</span></div>`;
}

export function drawRatings() { if (root && app.me) drawBody() }
export function drawLibrary(reset = false) {
  if (!root) return;
  if (reset) {
    ++seq; clearTimeout(qT); pendingOpen = false; loaded = false; ov = null;
    scope = 'songs'; offset = 0; q = '';
    if (onOverview()) readOverview();
  }
  const top = reset ? 0 : root.querySelector('#rList')?.scrollTop ?? 0;
  if (!app.me) { revealed.clear(); root.innerHTML = `<p class="small pad">${uiText('uiOpnames.opnamesZijnVanDeBand')}</p>`; return }
  const focus = document.activeElement?.id;
  root.innerHTML = `${topHtml()}<button id="rDraftStatus" type="button" hidden></button><div class="rl-table"><div class="rl-body" id="rList" role="${grouped() ? 'tree' : 'grid'}" aria-label="${uiAttribute('rail.opnames')}"></div></div>`;
  root.classList.toggle('rl-fopen', filtersOpen);
  if (focus === 'rlQ') { const i = root.querySelector<HTMLInputElement>('#rlQ')!; i.focus(); i.setSelectionRange(i.value.length, i.value.length) }
  drawBody();
  root.querySelector('#rList')!.scrollTop = top;
  void lastNight();
}
/** Bovenaan de bibliotheek (I09): one line to the last evening, the home of "the recording of Thursday". */
let lastCache: { who: string; at: number; html: string } | null = null;
async function lastNight() {
  const box = root?.querySelector<HTMLElement>('#rlLast');
  if (!box || !full()) return;
  const who = owner();
  if (!lastCache || lastCache.who !== who || Date.now() - lastCache.at > 60000) {
    const now = new Date(), day = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
    const r = await api<{ past: { day: string; event?: number; kind?: string }[] }>('GET', `/api/sessions?today=${day}&hour=${now.getHours()}&offset=0&limit=1`, undefined, true);
    if (owner() !== who) return;
    const p = r.ok ? r.j.past.find(x => x.event) : undefined;
    const when = p ? new Date(p.day + 'T12:00').toLocaleDateString(locale(), { weekday: 'short', day: 'numeric', month: 'short' }) : '';
    lastCache = { who, at: Date.now(), html: p?.event ? `<a href="${esc(afspraakPath(p.event, 'erna'))}">${icon('calendar')} <span>${esc(uiText('onehome.lastNight', { when }))}</span> ${icon('right')}</a>` : '' };
  }
  const el = root?.querySelector<HTMLElement>('#rlLast');
  if (!el) return;
  el.innerHTML = lastCache.html; el.hidden = !lastCache.html;
}
function countText() {
  if (!loaded) return '';
  const [one, many] = unit();
  return `${plural(total, one, many)}${filtered() ? ' gevonden' : ''}`;
}
function noticeHtml() {
  if (!hidden) return '';
  const [one, many] = unit();
  return `<div class="rl-notice small" role="status">${icon('sliders')} <span>${plural(hidden, one, many)} ${uiText('uiOpnames.verborgenDoorFilters')}</span> · <button class="sm" data-lf="clear">${uiText('firstday.showAll')}</button></div>`;
}
// A live rating or recording update can redraw a tree item between two
// keystrokes. Return to that exact visible row, even if its rank changed.
// Never move focus from a control or to another recording by list index.
function focusedRow(): string {
  const row = document.activeElement;
  if (!(row instanceof HTMLElement) || !root?.contains(row)) return '';
  const kind = ['rl-sh', 'rl-t', 'rl-card', 'rl-item'].find(k => row.classList.contains(k));
  if (!kind) return '';
  const { key, id } = row.dataset;
  return '.' + kind + (key ? sel(key) : '') + (id ? `[data-id="${CSS.escape(id)}"]` : '');
}
function restoreRow(selector: string) {
  if (!selector || document.activeElement !== document.body) return;
  const row = root.querySelector<HTMLElement>('#rList ' + selector);
  if (row && !row.closest('[inert]')) focusItem(row);
}
/** The Liedjes page (recsongs.ts): Hele opnames, Jams en losse stukken, then each song with its growth line. */
function drawSongs(el: HTMLElement) {
  el.removeAttribute('role'); // the song cards are their own list (recsongs.ts)
  const c = root.querySelector('#rlCount');
  if (c) c.textContent = '';
  lines?.disconnect();
  if (!ov) {
    el.innerHTML = `<p class="small pad">${uiText('firstguide.loading')}</p>`;
    // The overview went stale while no reload was on its way (a change while Opnames was hidden): fetch it now.
    if (!ovAsk) { ovAsk = true; void reloadLibrary().finally(() => { ovAsk = false }) }
    return;
  }
  // Nothing at all yet: no search or tabs over nothing, the first step in words (U83).
  const extra = !q.trim() && full(), draftsIn = extra ? draftsHtml(ovDrafts, ovDraftsOpen) : '', archIn = extra ? archiveHtml(ovArchN, ovArchOpen, ovArch, !!ovArchNext) : '';
  // Their places are always there, so they fill in when they arrive without redrawing the list.
  const drafts = `<div id="rsDraftsBox">${draftsIn}</div>`, arch = `<div id="rsArchive">${archIn}</div>`;
  const bare = !ov.total && !q && !draftsIn && !archIn;
  root.classList.toggle('rl-bare', bare);
  if (!ov.total && !q && !bare) {
    // Nothing in the lists, but something unfinished or archived: those, said in words (S88).
    el.innerHTML = `${drafts}<div class="rl-empty"><p>${ovArchN ? uiText('uiOpnames.allesStaatInHetArchief') : uiText('uiOpnames.nogGeenOpnamesVanDe')}</p></div>${arch}`;
    return;
  }
  if (bare) {
    el.innerHTML = `<div class="rl-empty"><p>${full() ? `${uiText('uiOpnames.nogGeenOpnamesNeemDe')} <b>${uiText('firstbook.add')}</b>${uiText('uiOpnames.eenOpnameBlijftPriveTot')}`
      : uiText('uiOpnames.deBandHeeftNogGeen')}</p></div>`;
    return;
  }
  if (ov.shared) {
    el.innerHTML = `<p class="small pad">${uiText('uiOpnames.watDeBandMetJe')}</p><ul class="rs-shared">${ov.shared.map(x => `<li><a class="rs-srow" href="/opnames/${x.id}" data-id="${x.id}">${icon('play')} <b>${esc(x.title)}</b> <span class="small">${esc(new Date(x.day + 'T12:00').toLocaleDateString(locale(), { day: 'numeric', month: 'short', year: 'numeric' }))}</span></a></li>`).join('')}</ul>`;
    return;
  }
  const w = el.clientWidth || root.clientWidth || 360;
  const narrow = w < 640 || document.getElementById('vRec')?.classList.contains('has-rec') === true;
  const counts = ov.counts!, n = counts[scope];
  const buttons = (Object.keys(scopeNames) as OverviewScope[]).map(k =>
    `<button type="button" data-oscope="${k}" aria-pressed="${scope === k}">${scopeNames[k]} <span>${counts[k]}</span></button>`).join('');
  const pages = n > pageSize ? `<div class="rs-pages">
    <button data-opage="${offset - pageSize}" ${offset ? '' : 'disabled'}>${uiText('firstmovie.prev')}</button>
    <span class="small" role="status">${offset + 1}–${Math.min(n, offset + pageSize)} ${uiText('uiAgenda.van')} ${n}</span>
    <button data-opage="${offset + pageSize}" ${offset + pageSize < n ? '' : 'disabled'}>${uiText('firstmovie.next')}</button></div>` : '';
  el.innerHTML = drafts + `<div class="rs-scope" role="group" aria-label="${uiAttribute('uiOpnames.opnamesWeergeven')}">${buttons}</div>` +
    songsTabHtml(ov, q, narrow ? w - 16 : Math.min(360, w - 420), narrow) + pages + arch;
  if (ov.songs.length) lines = observeSongLines(el, ov, q, narrow);
  const curSong = host.currentSong();
  if (curSong) el.querySelector(`.rs-row[data-song="${curSong}"]`)?.classList.add('cur');
}
/** A song row was chosen: open its panel, pointing at the take a searched month names (or the dot tapped). */
function openSongRow(row: HTMLElement, dot = '') {
  const id = +row.dataset.song!;
  for (const r of root.querySelectorAll('.rs-row.cur')) r.classList.remove('cur');
  row.classList.add('cur');
  host.openSong(id, dot || row.dataset.point || '');
}
const videosOn = () => full() && new URLSearchParams(location.search).get('weergave') === 'video';
function drawBody() {
  const focus = focusedRow();
  const el = root?.querySelector<HTMLElement>('#rList');
  if (!el) return;
  const c = root.querySelector('#rlCount'); if (c) c.textContent = countText();
  const n = root.querySelector('#rlFiltN'); if (n) n.textContent = filtered() ? ' ·' : '';
  if (!loaded) { el.innerHTML = `<p class="small pad">${uiText('firstguide.loading')}</p>`; return }
  root.classList.toggle('rl-songs', o.mode === 'liedjes');
  // Video's (I09): the band's videos as a view of the library; a night's videos also sit on that night.
  if (videosOn()) { root.classList.remove('rl-songs'); el.innerHTML = '<div id="bVideos" class="pad"></div>'; mountVideos(el.firstElementChild as HTMLElement, 'band'); return }
  if (o.mode === 'liedjes') { drawSongs(el); return }
  root.classList.remove('rl-bare');
  el.setAttribute('role', grouped() ? 'tree' : 'grid');
  const head = grouped() ? '' : headHtml();
  const empty = !(grouped() ? keys.length : rows.length);
  // Only surface sources returned for this member and current library filters.
  const unfinished = grouped() || rows.length ? (grouped() ? keys.flatMap(k => rowsBy.get(k) || []) : rows).filter(r => !r.take && !r.sample && !r.archived &&
    (r.state === 'uploading' || r.state === 'draft' || groups[r.group]?.recordings?.some(x=>x.id===r.id && (x.unpublished || x.changed)))) : [];
  const resume = unfinished.length ? `<details class="rl-resume"><summary>${uiText('uiOpnames.verderWerken')} ${unfinished.length} ${uiText('uiOpnames.inDezeSelectie')}</summary>
    ${unfinished.map(r=>`<a href="/opnames/${r.id}${r.state === 'uploading' ? '' : '/bewerken'}"><span>${esc(r.name)} · ${esc(r.day)}</span>${host.badge(r)}</a>`).join('')}</details>` : '';
  el.innerHTML = `${noticeHtml()}${resume}${head}<div id="rlItems" class="${gridOn() ? 'rl-grid' : 'rl-acc'}"></div><div id="rlArchive"></div>`;
  // Nothing at all (Sessies holds the member's own sources too): no search,
  // views or filters over nothing; the empty state names the first step.
  const bare = empty && !filtered() && !q && !archN;
  root.classList.toggle('rl-bare', bare);
  if (empty) {
    el.querySelector('#rlItems')!.innerHTML = `<div class="rl-empty"><p>${filtered() ? uiText('uiOpnames.nietsGevondenMetDezeFilters') : archN ? uiText('uiOpnames.allesStaatInHetArchief')
      : !bare ? uiText('uiOpnames.nogGeenOpnamesVanDe') : full() ? `${uiText('uiOpnames.nogGeenOpnamesNeemDe')} <b>${uiText('firstbook.add')}</b>${uiText('uiOpnames.eenOpnameBlijftPriveTot')}`
      : uiText('uiOpnames.deBandHeeftNogGeen')}</p>${filtered() ? `<button class="sm" data-lf="clear">${uiText('firstguide.reset')}</button>` : ''}</div>`;
  }
  appendItems(0);
  restoreRow(focus);
}
/** Draw items[from…] at the end and watch the last one for more. */
const monthOf = (day: string) => day.slice(0, 7);
const monthHtml = (day: string) => `<h4 class="rl-month small" role="none">${esc(new Date(day + 'T12:00').toLocaleDateString(locale(), { month: 'long', year: 'numeric' }))}</h4>`;
function appendItems(from: number) {
  const el = root?.querySelector<HTMLElement>('#rlItems');
  if (!el) return;
  root.querySelector('.rl-more')?.remove();
  const cur = host.current(), out: string[] = [];
  if (grouped()) {
    let month = from > 0 ? monthOf(groups[keys[from - 1]]?.day ?? '') : '';
    for (let i = from; i < keys.length; i++) {
      const k = keys[i], day = k === LOOSE ? '' : groups[k]?.day ?? '';
      if (day && !filtered() && !q.trim() && monthOf(day) !== month) { month = monthOf(day); out.push(monthHtml(day)) }
      out.push(gridOn() && k !== LOOSE ? cardHtml(k, cur) : sessHtml(k, cur));
    }
  }
  else for (let i = from; i < rows.length; i++) out.push(rowHtml(rows[i], i, cur.id));
  el.insertAdjacentHTML('beforeend', out.join(''));
  if (next) el.insertAdjacentHTML('afterend', `<div class="rl-more small" role="none"><button class="sm" data-lf="more">${uiText('uiOpnames.meerLaden')}${grouped() ? keys.length : rows.length} ${uiText('uiAgenda.van')} ${total})</button></div>`);
  if (!root.querySelector('#rList [tabindex="0"]')) {
    const first = root.querySelector<HTMLElement>(`.rl-t[data-id="${cur.id}"], .rl-item[data-id="${cur.id}"]`) ?? root.querySelector<HTMLElement>('.rl-sh, .rl-card, .rl-item');
    first?.setAttribute('tabindex', '0');
  }
  const m = root.querySelector('.rl-more');
  if (m) { observer ??= new IntersectionObserver(es => { if (es.some(e => e.isIntersecting)) void more() }, { root: root.querySelector('#rList'), rootMargin: '600px' }); observer.disconnect(); observer.observe(m) }
  drawArchive();
}
/** The archive section at the end (grouped, archive shown at the bottom, everything else loaded). */
function drawArchive() {
  const el = root?.querySelector<HTMLElement>('#rlArchive');
  if (!el) return;
  if (!grouped() || o.arch !== 'bottom' || !archN || next) { el.innerHTML = ''; return }
  const cur = host.current();
  const items = archOpen ? (archLoaded ? archKeys.map(k => gridOn() ? cardHtml(k, cur) : sessHtml(k, cur)).join('') || `<p class="small pad">${uiText('uiOpnames.nietsInHetArchief')}</p>` : `<p class="small pad">${uiText('firstguide.loading')}</p>`) : '';
  el.className = 'rl-archs' + (archOpen ? ' open' : '');
  el.innerHTML = `<div class="rl-archh" role="button" tabindex="-1" aria-expanded="${archOpen}" data-arch>${icon('right')}<span><b>${uiText('uiOpnames.archief2')}${archN})</b>: ${ARCH_TEXT}</span></div>
    ${archOpen ? `<div class="${gridOn() ? 'rl-grid' : 'rl-acc'}">${items}</div>${archNext ? `<div class="small pad"><button class="sm" data-lf="archmore">${uiText('uiOpnames.meerUitHetArchief')}</button></div>` : ''}` : ''}`;
}

// ---------- a session ----------
const takesOf = (k: string) => (rowsBy.get(k) ?? []).filter(r => r.take);
const othersOf = (k: string) => (rowsBy.get(k) ?? []).filter(r => !r.take);
function sessTitle(g: LibGroup, k: string) {
  if (k === LOOSE) return uiText('uiOpnames.losseOpnames');
  if (k.startsWith('s')) return +k.slice(1) ? g.title || rowsBy.get(k)?.[0]?.song_title || uiText('uiLiedjes.liedje') : uiText('uiOpnames.zonderLiedje');
  return nightTitle(g);
}
function sessMeta(g: LibGroup, k: string) {
  if (k === LOOSE) {
    const rs = rowsBy.get(k) ?? [], by = new Map<string, number>();
    for (const r of rs) { const s = r.origin==='studio'&&r.kind==='home'?uiText('uiOpnames.studio'):KIND_SHORT[(r.kind || 'home') as Kind]; by.set(s, (by.get(s) ?? 0) + 1) }
    return [plural(g.count, 'opname', 'opnames'), uiText('uiOpnames.thuisopnamesEnSporenVanLiedjes'), [...by].map(([s, n]) => `${n} ${s.toLowerCase()}`).join(', ')].filter(Boolean).join(' · ');
  }
  const sample = !!g.recordings?.length && g.recordings.every(r => r.sample);
  const parts = [g.takes ? plural(g.takes, 'take', 'takes') : sample ? g.recordings!.map(r => r.name).join(', ') : (g.recordings?.length ? plural(g.recordings.length, 'opname', 'opnames') : ''), g.takes && g.duration ? host.clock(g.duration) : ''];
  // Who: on this line, unless the one recording's line below says it.
  if (!k.startsWith('s') && (g.takes || (g.recordings?.length ?? 0) !== 1)) parts.push(g.uploaded_by ?? '');
  return parts.filter(Boolean).join(' · ');
}
/**
 * The night's whole recording(s), on its header (band leader, 16 Dec): one recording says what it is, its length, chapters, what the band has of it and who
 * recorded it; several say how many (the night page lets you pick one).
 */
/** Processing of a session's sources: Mislukt (the server sends it only to the uploader and helpers) before Verwerken. */
function workBadge(rows: (LibRow | undefined)[]) {
  return rows.some(r => r?.work === 'failed') ? `<span class="rbadge warn" data-work="failed" data-tip="${uiAttribute('uiOpnames.eenStapVanDeVerwerking')}">${uiText('uiLiedjes.mislukt')}</span>`
    : rows.some(r => r?.work === 'busy') ? `<span class="rbadge" data-work="busy" data-tip="${uiAttribute('uiOpnames.deServerMaaktNogDe')}">${uiText('uiOpnames.verwerken')}</span>` : '';
}
export function recInfo(g: LibGroup, rs: LibRow[]): string {
  const recs = g.recordings ?? [];
  if (!recs.length) return '';
  if (recs.length > 1) {
    const d = rs.filter(r => !r.take).reduce((s, r) => s + (r.duration || 0), 0);
    return `<span class="small rl-rm">${icon('wave')} ${esc([plural(recs.length, 'opname', 'opnames'), d ? host.clock(d) : ''].filter(Boolean).join(' · '))}${workBadge(recs.map(x => rs.find(y => y.id === x.id)))}</span>`;
  }
  const x = recs[0], r = rs.find(y => y.id === x.id);
  const pub = x.edit && !x.sample && (x.published || x.unpublished) ? `${x.published ?? 0} ${uiText('uiAgenda.van')} ${(x.published ?? 0) + (x.unpublished ?? 0)} gepubliceerd` : '';
  const what = x.visibility === 'private' ? uiText('uiLiedjes.bron') : uiText('uiOpnames.heleOpname');
  return `<span class="small rl-rm">${icon(x.visibility === 'private' ? 'wave' : 'listen')} ${esc([what, r?.duration ? host.clock(r.duration) : '', x.chapters ? plural(x.chapters, 'nummer', 'nummers') : '', pub, r?.uploaded_by ?? ''].filter(Boolean).join(' · '))}${workBadge([r])}</span>`;
}
/** The badges and state chips of a session: Nieuw, Gearchiveerd, Eigen ronde, what is not published or changed. */
function sessBadges(g: LibGroup) {
  const recs = g.recordings ?? [];
  // A sample (Voorbeeld-sessie) is the band's as a whole recording: no nudge to publish takes from it.
  const unpub = recs.reduce((s, r) => s + (r.edit && !r.sample ? r.unpublished ?? 0 : 0), 0), changed = recs.reduce((s, r) => s + (r.edit && !r.sample ? r.changed ?? 0 : 0), 0);
  return (recs.length && recs.every(r => r.sample) ? `<span class="rbadge smpb" data-tip="${uiAttribute('uiOpnames.voorbeeldGemaaktBijDeVoorbeeldliedjes')}">${uiText('uiLiedjes.voorbeeld')}</span>` : '')
    + (g.unread ? `<span class="rbadge new">${uiText('uiLiedjes.nieuw2')}</span>` : '')
    + (g.archived ? `<span class="rbadge arch" data-tip="${uiAttribute('uiOpnames.gearchiveerd')}${g.archived_by ? ` door ${esc(g.archived_by)}` : ''}${g.archived_at ? ` op ${esc(new Date(g.archived_at).toLocaleDateString(locale(), { day: 'numeric', month: 'long', year: 'numeric' }))}` : ''}">${uiText('uiOpnames.gearchiveerd')}</span>` : '')
    + (recs.some(r => r.visibility === 'private') && !g.takes ? `<span class="rbadge own" data-tip="${uiAttribute('uiOpnames.nogNietGepubliceerdAlleenJij')}">${uiText('uiOpnames.eigenRonde')}</span>` : '')
    + (unpub ? `<span class="rchip" data-tip="${uiAttribute('uiOpnames.nummersDieDeBandNog')}">${unpub} ${uiText('uiLiedjes.nietGepubliceerd')}</span>` : '')
    + (changed ? `<span class="rchip warn" data-tip="${uiAttribute('uiOpnames.gepubliceerdeNummersDieJeDaarna')}">${changed} ${uiText('firstday.changed')}</span>` : '');
}
/** Who archived a session and when (an archived one). */
function soonHtml(g: LibGroup, k: string) {
  if (!k.startsWith('n') || !g.archived) return '';
  const when = g.archived_at ? new Date(g.archived_at).toLocaleDateString(locale(), { day: 'numeric', month: 'short', year: 'numeric' }) : '';
  return `<span class="rl-soon small">${uiText('uiOpnames.gearchiveerd')}${g.archived_by ? ` door ${esc(g.archived_by)}` : ''}${when ? ` op ${esc(when)}` : ''}</span>`;
}
function sessActions(g: LibGroup, k: string, page = false) {
  const ed = (g.recordings ?? []).find(r => r.edit);
  const night = k.startsWith('n');
  if (k === LOOSE) return (rowsBy.get(k) ?? []).length ? `<button class="sm" data-sa="all" data-key="${esc(k)}" aria-label="${uiAttribute('firstchannel.play')}" data-tip="${uiAttribute('uiOpnames.alleLosseOpnamesNaElkaar')}">${icon('play')}<span class="lbl"> ${uiText('firstchannel.play')}</span></button>` : '';
  // A song's takes, heard: the song on my own werklijst in one tap (U90's take action, here for the song as a whole).
  const work = k.startsWith('s') && +k.slice(1) && full() && !page ? `<button class="sm" data-sa="work" data-key="${esc(k)}" aria-label="${uiAttribute('songs.workLabel')}" data-tip="${uiAttribute('uiOpnames.ditLiedjeOpJeEigen')}">${icon('list')}<span class="lbl"> ${uiText('uiOpnames.werklijst')}</span></button>` : '';
  return (night && !page ? nightChip(k) : '') + work + (g.takes ? `<button class="sm" data-sa="all" data-key="${esc(k)}" aria-label="${uiAttribute('firstchannel.play')}" data-tip="${uiAttribute('uiOpnames.alleTakesVanDezeSessie')}">${icon('play')}<span class="lbl"> ${uiText('firstchannel.play')}</span></button>` : '')
    + (night && !page ? `<button class="sm" data-sa="view" data-key="${esc(k)}" aria-label="${uiAttribute('set.view')}" data-tip="${uiAttribute('uiOpnames.deSessieBekijkenDeHele')}">${icon('listen')}<span class="lbl"> ${uiText('set.view')}</span></button>` : '')
    + (ed ? `<button class="sm" data-sa="edit" data-id="${ed.id}" data-key="${esc(night ? k : '')}" aria-label="${page ? uiText('context.source') : uiText('firstchannel.edit')}" data-tip="${uiAttribute('uiOpnames.deOpnameVanDezeSessie')}">${icon('pencil')}<span class="lbl"> ${page ? uiText('context.source') : uiText('firstchannel.edit')}</span></button>` : '')
    + (k.startsWith('n') ? g.archived
      ? `<button class="sm lidonly" data-sa="unarch" data-key="${esc(k)}" aria-label="${uiAttribute('talk.restore')}" data-tip="${uiAttribute('uiOpnames.uitHetArchiefHalenDe')}">${icon('undo')}<span class="lbl"> ${uiText('talk.restore')}</span></button>`
      : `<button class="sm rl-arch lidonly" data-sa="arch" data-key="${esc(k)}" aria-label="${uiAttribute('talk.archive')}" data-tip="${uiAttribute('uiOpnames.archiverenDeBandHeeftDeze')}">${icon('archive')}<span class="lbl"> ${uiText('talk.archive')}</span></button>` : '');
}
function isCur(k: string, cur: { id: number; night: string }) {
  return cur.night === k || (!!cur.id && (rowsBy.get(k) ?? []).some(r => r.id === cur.id));
}
function sessHtml(k: string, cur: { id: number; night: string }) {
  const g = groups[k];
  if (!g) return '';
  const open = k === openKey;
  return `<div class="rl-s${open ? ' open' : ''}${isCur(k, cur) ? ' cur' : ''}${g.archived ? ' arch' : ''}" data-key="${esc(k)}" data-ids="${(rowsBy.get(k) ?? []).map(r => r.id).join(',')}" role="none">
    <div class="rl-sh" role="treeitem" tabindex="-1" aria-expanded="${open}" data-key="${esc(k)}">
      <span class="rl-chev">${icon('right')}</span>
      <span class="rl-st"><span class="rl-stt">${k === LOOSE ? `<span class="rl-form">${icon('bulb')}</span>` : ''}<b${k.startsWith('n') ? ` data-tip="${(g.event ?? parseNight(k)?.event) ? uiText('uiOpnames.deAvondOpenen') : uiText('context.session')}" class="rl-jump"` : ''}>${esc(sessTitle(g, k))}</b>${sessBadges(g)}</span><span class="small rl-sm">${esc(sessMeta(g, k))}</span>${k.startsWith('n') ? recInfo(g, rowsBy.get(k) ?? []) : ''}${soonHtml(g, k)}</span>
      <span class="rl-sa">${sessActions(g, k)}</span>
    </div>
    <div class="rl-sb"${open ? '' : ' inert'}><div class="rl-sbi" role="group">${open ? bodyHtml(k, cur.id) : ''}</div></div>
  </div>`;
}
const revealed = new Set<string>();
function ordered(k: string, rows: LibRow[]) {
  if (!k.startsWith('s')) return { items: rows, hidden: 0 };
  return rankTakes(rows, r => {
    const tally = judged(r.id);
    return { recording: r.id, day: r.day, tally, reference: tally?.reference ?? r.reference,
      favourites: tally?.favourites ?? Number(!!r.faved) };
  }, revealed.has(k));
}

/** A session's content: each publisher's line with their takes, the takes without one, then the night's other recordings. */
export function bodyHtml(k: string, cur: number, rs = rowsBy.get(k) ?? [], g = groups[k], recs = false, hi = 0): string {
  const { items: takes, hidden } = ordered(k, rs.filter(r => r.take)), others = rs.filter(r => !r.take), out: string[] = [];
  if (hidden) out.push(revealButton(hidden, revealed.has(k)));
  const song = k.startsWith('s');
  const bs = g?.batches ?? [];
  if (!song && bs.length) {
    for (const b of bs) {
      const mine = takes.filter(r => r.batch === b.id);
      if (!mine.length) continue;
      out.push(`<div class="rl-bg${b.id === hi ? ' hi' : ''}" data-batch="${b.id}"><p class="rl-bl small">${icon('share')} ${uiText('uiOpnames.gepubliceerdDoor')} ${esc(b.uploaded_by || 'iemand')}${b.text ? `: <q>${esc(b.text)}</q>` : ''}${b.processed ? ` ${uiText('uiOpnames.sessieVerwerkt')}` : ''}</p>${mine.map(r => lineHtml(r, takes.indexOf(r), k, cur, song)).join('')}</div>`);
    }
    out.push(...takes.filter(r => !bs.some(b => b.id === r.batch)).map(r => lineHtml(r, takes.indexOf(r), k, cur, song)));
  } else out.push(...takes.map((r, i) => lineHtml(r, i, k, cur, song)));
  // The night's whole recordings are on its header (and its page); Mijn bronopnames lists them, since that is all it has.
  // A search lists its matches, so a recording it found is shown as a line too.
  const searching = q.trim().length >= 2;
  for (const r of others) if (recs || searching) out.push(recHtml(r, g?.recordings?.find(x => x.id === r.id), k, cur));
  return out.join('') || `<p class="small pad">${others.length ? uiText('uiOpnames.geenLosseTakesDeOpname') : uiText('uiOpnames.nietsDatJeKuntZien')}</p>`;
}
function flagsHtml(r: LibRow) {
  return `${(r.take ? judged(r.id)?.reference ?? r.reference : r.reference) ? `<span class="rl-f ref" data-tip="${uiAttribute('uiOpnames.deReferentieVanDeBand')}">${icon('flag')}</span>` : ''}${r.kept ? `<span class="rl-f keep" data-tip="${uiAttribute('uiOpnames.bewaard')}">${icon('heart')}</span>` : ''}${r.faved ? `<span class="rl-f fav${r.my_fav ? ' mine' : ''}" data-tip="${r.my_fav ? uiText('uiOpnames.jouwFavorieteTake') : uiText('uiOpnames.iemandsFavorieteTake')}">${icon('star')}</span>` : ''}`;
}
function lineHtml(r: LibRow, i: number, k: string, cur: number, song: boolean) {
  const h = hits[String(r.id)], found = !!h || q.trim().length >= 2; // a search lists its matches only
  // Per liedje the song is the heading: the line says when and where; in a night, its song.
  // Per liedje every line leads with its date (and part of the day), whatever else it has: a take
  // without a publish batch has no Sessie pill, and the date is what tells takes of one song apart.
  const loose = isLoose(r);
  const day = (song || loose) && r.day ? `${esc(fmtDay(r.day))}${r.part ? ` <span class="rl-part">${esc(PARTS[r.part] ?? r.part)}</span>` : ''}` : '';
  const when = !day ? '' : r.batch ? `<a class="small rl-when" href="${esc(sessieHref(r))}" data-tip="${uiAttribute('uiOpnames.naarDeSessieAlleTakes')}" tabindex="-1">${icon('calendar')} ${day}</a>` : `<span class="small rl-when">${icon('calendar')} ${day}</span>`;
  const pills = (loose ? (originOf(r) === 'idee' ? `<span class="rchip rl-idee" data-tip="${uiAttribute('uiOpnames.eenIdeeOfSpraakmemo')}">${icon('bulb')} ${uiText('uiOpnames.idee')}</span>` : kindChip(r)) + (r.own_work ? `<span class="rchip" data-tip="${uiAttribute('uiOpnames.eigenWerk')}">${uiText('uiOpnames.eigenWerk')}</span>` : '') : '') + takePills(r, song ? ['song', 'sessie', 'kept', 'faved', 'uploader'] : loose ? ['sessie', 'event', 'setlist', 'kept', 'faved'] : ['sessie', 'event', 'setlist', 'kept', 'faved', 'uploader']);
  // A take strip (U56 #13): who (face), when, a waveform to play from a spot, the rating.
  const face = r.uploader ? `<span class="rl-face" role="img" aria-label="${uiAttribute('uiLiedjes.door')} ${esc(r.uploaded_by || uiText('uiOpnames.eenBandlid'))}" data-tip="${uiAttribute('uiLiedjes.door')} ${esc(r.uploaded_by || uiText('uiOpnames.eenBandlid'))}">${avatar({ id: r.uploader, name: r.uploaded_by || '?' }, 20)}</span>` : '';
  const wave = r.thumb?.length ? `<button type="button" class="rl-wave" data-sa="at" tabindex="-1" aria-label="${uiAttribute('uiOpnames.afspelenVanafDezePlek')}" data-tip="${uiAttribute('uiOpnames.tikWaarJeWiltBeginnen')}">${thumbSvg(r.thumb)}</button>` : '';
  return `<div class="rl-t${r.id === cur ? ' cur' : ''}${found ? ' hit' : ''}${wave ? ' has-wave' : ''}" role="treeitem" tabindex="-1" data-id="${r.id}" data-key="${esc(k)}" data-i="${i}" aria-selected="${r.id === cur}">
    <button class="sm rl-play" data-sa="one" aria-label="${uiAttribute('context.playFrom')}" tabindex="-1">${icon('play')}</button>
    <span class="rl-tn">${face}${nameHtml(rowName(r))}${host.badge(r)}${when}${h ? `<span class="small rl-hit">${icon('search')} ${esc(labelText(h.hit, labelDeps))}</span>` : ''}</span>
    <span class="rl-tp">${pills}</span>
    <span class="small rtime">${r.duration ? host.clock(r.duration) : ''}</span>
    <span class="rl-tf">${flagsHtml(r)}${r.take && r.visibility==='band' && may('beheer')?`<button type="button" class="sm" data-sa="release" data-release-take="${r.id}" aria-label="${uiAttribute('publish.action')}" data-tip="${uiAttribute('publish.action')}">${icon('send')}</button>`:''}</span>
    ${wave}
    ${r.take ? ratingLine(judged(r.id)) : ''}
  </div>`;
}
/** A recording of the night that is not a take: the source (Bewerken), or one shared whole (to listen). */
function recHtml(r: LibRow, x: LibRec | undefined, k: string, cur: number) {
  const n = r.chapters ? plural(r.chapters, 'nummer', 'nummers') : '';
  const pub = x?.edit && (x.published || x.unpublished) ? `${x.published ?? 0} ${uiText('uiAgenda.van')} ${(x.published ?? 0) + (x.unpublished ?? 0)} gepubliceerd` : '';
  const what = isSource(r) ? uiText('uiLiedjes.bron') : uiText('uiOpnames.heleOpname');
  const found = !!hits[String(r.id)] || q.trim().length >= 2;
  return `<div class="rl-t rl-rec${r.id === cur ? ' cur' : ''}${found ? ' hit' : ''}" role="treeitem" tabindex="-1" data-id="${r.id}" data-key="${esc(k)}" data-rec="1" aria-selected="${r.id === cur}">
    <span class="rl-play rl-ic" aria-hidden="true">${icon(isSource(r) ? 'wave' : 'listen')}</span>
    <span class="rl-tn"><span class="small rl-kind">${esc(what)}</span> <b class="tname">${esc(r.name || uiText('firstcard.recording'))}</b>${host.badge(r)}<span class="small rl-nrs">${esc([n, pub, r.uploaded_by].filter(Boolean).join(' · '))}</span></span>
    <span class="rl-tp">${x?.changed ? `<span class="rchip warn">${x.changed} ${uiText('firstday.changed')}</span>` : ''}</span>
    <span class="small rtime">${r.duration ? host.clock(r.duration) : ''}</span>
    <span class="rl-tf">${x?.edit ? `<button class="sm" data-sa="edit" data-id="${r.id}" tabindex="-1">${icon('pencil')} ${uiText('firstchannel.edit')}</button>` : ''}</span>
  </div>`;
}
function cardHtml(k: string, cur: { id: number; night: string }) {
  const g = groups[k];
  if (!g) return '';
  const ctx = [PARTS[g.part ?? ''] ?? '', g.event_kind ? KIND[g.event_kind] ?? g.event_kind : '', g.setlist_name ?? ''].filter(Boolean).join(' · ');
  return `<div class="rl-card${isCur(k, cur) ? ' cur' : ''}${g.archived ? ' arch' : ''}" role="treeitem" tabindex="-1" data-key="${esc(k)}" data-ids="${(rowsBy.get(k) ?? []).map(r => r.id).join(',')}" data-card="1" aria-label="${esc(nightTitle(g))}">
    <div class="rl-cover" data-cover aria-hidden="true">${coverHtml(k)}</div>
    <div class="rl-cb"><span class="rl-stt"><b>${esc(fmtLong(g.day ?? ''))}</b>${sessBadges(g)}</span>${ctx ? `<span class="small">${esc(ctx)}</span>` : ''}<span class="small rl-sm">${esc(sessMeta(g, k))}</span>${recInfo(g, rowsBy.get(k) ?? [])}${soonHtml(g, k)}</div>
    <div class="rl-ca">${sessActions(g, k)}</div>
  </div>`;
}
function rowHtml(r: LibRow, i: number, cur: number) {
  const omit: PillKind[] = ['kept', 'faved', 'uploader', ...(r.reference ? [] : ['song'] as PillKind[])];
  const pills = kindChip(r) + (r.take || r.visibility === 'band' || isLoose(r) ? takePills(r, omit) : '');
  const h = hits[String(r.id)];
  const nrs = !r.take && r.chapters ? `<span class="small rl-nrs">${plural(r.chapters, 'nummer', 'nummers')}</span>` : '';
  return `<div class="rl-row rl-item${r.id === cur ? ' cur' : ''}" role="row" tabindex="-1" data-id="${r.id}" data-i="${i}" aria-selected="${r.id === cur}">
    <span class="c-name"><span class="rnm">${nameHtml(rowName(r))}${host.badge(r)}</span>${nrs}${h ? `<span class="small rl-hit">${icon('search')} ${esc(labelText(h.hit, labelDeps))}</span>` : ''}</span>
    <span class="c-ctx">${pills}</span>
    <span class="c-day small">${esc(fmtDay(r.day))}${r.part ? ` <span class="rl-part">${esc(PARTS[r.part] ?? r.part)}</span>` : ''}</span>
    <span class="c-len small rtime">${r.duration ? host.clock(r.duration) : ''}</span>
    <span class="c-who small">${esc(r.uploaded_by)}</span>
    <span class="c-flags">${flagsHtml(r)}</span>
    ${r.take ? ratingLine(judged(r.id)) : ''}
  </div>`;
}

/** Open (on) or close a session in place; anim: animate. */
function setOpen(k: string, on: boolean, anim = true) {
  const s = root?.querySelector<HTMLElement>(`.rl-s${sel(k)}`);
  if (!s) return;
  const b = s.querySelector<HTMLElement>('.rl-sb')!, inner = b.firstElementChild as HTMLElement;
  s.querySelector('.rl-sh')!.setAttribute('aria-expanded', String(on));
  b.inert = !on;
  if (on) {
    if (!inner.innerHTML.trim()) inner.innerHTML = bodyHtml(k, host.current().id);
    if (anim) { s.classList.add('opening'); void s.offsetHeight }
    s.classList.add('open'); s.classList.remove('opening');
  } else s.classList.remove('open');
}
/** The accordion: open k (closing the one that was open), or close it. */
function toggle(k: string, on = k !== openKey) {
  const prev = openKey;
  openKey = on ? k : '';
  if (prev && prev !== openKey) setOpen(prev, false);
  if (on) setOpen(k, true);
  else setOpen(k, false);
  writeUrl();
}

/** The open recording or night changed: move the highlight (no reload). */
let lastMarked = 0;
export function markLibrary() {
  if (!root) return;
  const cur = host.current();
  // Opening a take (from anywhere) shows it in its session: that one opens.
  if (cur.id && cur.id !== lastMarked && grouped()) {
    const k = [...keys, ...archKeys].find(k => rowsBy.get(k)!.some(r => r.id === cur.id));
    if (k && k !== openKey) toggle(k, true);
  }
  lastMarked = cur.id;
  for (const e of root.querySelectorAll<HTMLElement>('.rl-item, .rl-t')) {
    const on = +e.dataset.id! === cur.id;
    e.classList.toggle('cur', on); e.setAttribute('aria-selected', String(on));
  }
  for (const e of root.querySelectorAll<HTMLElement>('.rl-s, .rl-card')) e.classList.toggle('cur', isCur(e.dataset.key!, cur));
}
/** Change a row in place (Bewaard, Referentie, read …) without asking the server. */
export function patchRow(id: number, f: Partial<LibRow>) {
  const focus = focusedRow();
  const i = rows.findIndex(r => r.id === id);
  if (i >= 0) {
    rows[i] = { ...rows[i], ...f };
    const el = root?.querySelector<HTMLElement>(`.rl-item[data-id="${id}"]`);
    if (el) { const t = document.createElement('div'); t.innerHTML = rowHtml(rows[i], i, host.current().id); const n = t.firstElementChild!; n.setAttribute('tabindex', el.getAttribute('tabindex') ?? '-1'); el.replaceWith(n) }
  }
  for (const [k, l] of rowsBy) {
    const j = l.findIndex(r => r.id === id);
    if (j < 0) continue;
    l[j] = { ...l[j], ...f };
    if (f.unread === false && groups[k]?.unread) groups[k].unread = Math.max(0, l.filter(r => r.unread).length);
    const s = root?.querySelector<HTMLElement>(`.rl-s${sel(k)} .rl-sbi`);
    if (s?.innerHTML.trim()) s.innerHTML = bodyHtml(k, host.current().id);
  }
  restoreRow(focus);
}
/** Everything loaded (flat rows, or every session's rows). */
export const libraryRows = () => grouped() ? [...rowsBy.values()].flat() : rows;

// ---------- input ----------
function setOpt<K extends keyof Opts>(k: K, v: Opts[K]) { o[k] = v; saveOpts(); void reloadLibrary() }
function refreshFilters() {
  const f = root.querySelector('#rlFilters'); if (f) f.innerHTML = filtersHtml();
  const n = root.querySelector('#rlFiltN'); if (n) n.textContent = filtered() ? ' ·' : '';
}
function focusItem(el: HTMLElement | null | undefined) {
  if (!el) return;
  for (const r of root.querySelectorAll<HTMLElement>('#rList [tabindex="0"]')) r.setAttribute('tabindex', '-1');
  el.setAttribute('tabindex', '0'); el.focus(); el.scrollIntoView({ block: 'nearest' });
}
/** The items the keys walk through, in order: session headings, the lines of the open one, cards, table rows. */
const items = () => [...root.querySelectorAll<HTMLElement>('.rl-sh, .rl-t, .rl-card, .rl-item, .rl-archh')].filter(e => !e.closest('[inert]'));
const rowOf = (el: HTMLElement) => (rowsBy.get(el.dataset.key!) ?? []).find(r => r.id === +el.dataset.id!);

/** Archive a session (any lid) or bring it back: the server keeps it; nothing is deleted. */
async function archiveSession(k: string, on: boolean) {
  const r = await api('PUT', '/api/recordings/archive', { night: k, archived: on });
  if (!r.ok) { toast(on ? uiText('uiOpnames.archiverenLukteNiet') : uiText('uiOpnames.terughalenLukteNiet')); return }
  if (on && openKey === k) { openKey = ''; writeUrl() }
  toast(on ? uiText('uiOpnames.gearchiveerdDeSessieStaatOnderaan') : uiText('uiOpnames.teruggehaaldUitHetArchief'), 4000, 'nod');
  archLoaded = false;
  host.archived(k, on);
  void reloadLibrary(true);
}
/** A session action ([data-sa]) or a line inside a session (also in the night detail). */
async function releaseRow(r:LibRow) {
  const who=owner(), url=location.href;
  const page=await api<{releases:Release[];covers:boolean;public_page?:string}>('GET','/api/band/releases');
  if(who!==owner()||url!==location.href||!page.ok)return;
  const existing=page.j.releases.find(x=>x.recording===r.id&&!x.media_id&&x.state!=='withdrawn');
  if(existing)return nav(manageReleasePath(existing));
  await releaseDialog({id:r.id,song:r.song,name:r.song_title||r.name,day:r.day,kind:r.event_kind==='gig'?'live':'demo',own_work:r.own_work},undefined,page.j.covers,page.j.public_page);
}
export function sessionClick(e: MouseEvent, scope: { rows(k: string): LibRow[] } = { rows: k => rowsBy.get(k) ?? [] }): boolean {
  const t = e.target as HTMLElement;
  if (t.closest('[data-jshow]')) {
    const k = t.closest<HTMLElement>('.rl-s')!.dataset.key!;
    if (revealed.has(k)) revealed.delete(k); else revealed.add(k);
    drawBody();
    root.querySelector<HTMLElement>('.rl-s.open [data-jshow]')?.focus({ preventScroll: true });
    return true;
  }
  const a = t.closest<HTMLElement>('[data-sa]');
  if (a) {
    e.preventDefault(); e.stopPropagation();
    const k = a.dataset.key ?? a.closest<HTMLElement>('[data-key]')?.dataset.key ?? '';
    const takes = ordered(k, scope.rows(k).filter(r => r.take || isLoose(r))).items; // the lines: takes, and loose recordings
    switch (a.dataset.sa) {
      case 'release': {
        const take=takes.find(x=>x.id===Number(a.dataset.releaseTake));
        if(take)void releaseRow(take);
        return true;
      }
      case 'all': host.play(takes.map(r => r.id), 0); break;
      case 'one': { const line = a.closest<HTMLElement>('.rl-t')!; const i = takes.findIndex(r => r.id === +line.dataset.id!); host.play(takes.map(r => r.id), Math.max(0, i)); break }
      case 'at': { // the strip's waveform: play this take from where it was tapped
        const line = a.closest<HTMLElement>('.rl-t')!, i = takes.findIndex(r => r.id === +line.dataset.id!), box = a.getBoundingClientRect();
        const at = box.width > 0 && e.clientX ? Math.min(0.98, Math.max(0, (e.clientX - box.left) / box.width)) : 0;
        host.play(takes.map(r => r.id), Math.max(0, i), at); break;
      }
      case 'view': host.openNight(k); break;
      case 'work': void practiceLater(+k.slice(1)); break;
      case 'edit': host.edit(+a.dataset.id!, a.dataset.key ?? ''); break;
      case 'arch': void archiveSession(k, true); break;
      case 'unarch': void archiveSession(k, false); break;
    }
    return true;
  }
  if (t.closest('.tpill[data-href], a[href]')) return true; // pills and links navigate themselves
  const line = t.closest<HTMLElement>('.rl-t');
  if (line) {
    const r = scope.rows(line.dataset.key!).find(x => x.id === +line.dataset.id!);
    if (r) { if (root.contains(line)) focusItem(line); host.open(r) }
    return true;
  }
  return false;
}

export function initLibrary(el: HTMLElement, h: LibHost) {
  root = el; host = h;
  // Session controls can wrap below a long title. Offer the very same actions
  // from its tree item, including in the keyboard-only roving focus model.
  onCtx(el, t => {
    const link = t.closest<HTMLAnchorElement>('a[href]');
    if (link && !link.matches('.rs-ln,.rs-srow')) return null;
    if (link?.matches('.rs-srow')) return contextLink(link, tr('context.recording'), 'wave');
    const song = t.closest<HTMLElement>('.rs-row');
    if (song) {
      const dot = t.closest<SVGElement>('[data-dot]')?.dataset.dot;
      return [
        { label: dot ? tr('context.viewTake') : tr('context.viewTakes'), icon: 'listen', run: () => openSongRow(song, dot) },
        { label: tr('context.song'), icon: 'note', run: () => nav('/liedjes/' + song.dataset.song) },
      ];
    }
    const whole = t.closest('.rs-lrow');
    if (whole) {
      const items = contextActions(whole, [
        ['.rs-ln', 'context.recording', 'wave'], ['[data-lplay]', 'context.play', 'play'],
        ['[data-session]', 'context.session', 'calendar'], ['[data-wedit].pri', 'context.split', 'scissors'],
        ['[data-wedit]:not(.pri)', 'songs.editLabel', 'pencil'], ['[data-lrename]', 'context.rename', 'pencil'],
        ['[data-lsong]', 'context.linkSong', 'link'], ['[data-lprop]', 'search.proposeHead', 'bulb'],
      ]);
      if (link) items.push(...contextLink(link, tr('context.recording'), 'wave').slice(1));
      return items;
    }
    const take = t.closest<HTMLElement>('.rl-t,.rl-item');
    if (take) return [
      { label: tr('context.recording'), icon: 'wave', run: () => { if (take.isConnected) take.click() } },
      { label: tr('context.play'), icon: 'play', run: () => host.play([+take.dataset.id!], 0) },
      ...contextActions(take, [['[data-sa=edit]', 'songs.editLabel', 'pencil']]),
    ];
    const row = t.closest('.rl-sh,.rl-card');
    if (!row) return null;
    const usable = (b: HTMLButtonElement) => b.isConnected && !b.disabled && !!b.getClientRects().length && !b.closest('[inert]');
    const buttons = [...row.querySelectorAll<HTMLButtonElement>('[data-sa][aria-label]')].filter(usable);
    const actionKeys: Record<string, string> = {
      all: 'context.playAll', work: 'context.myList', view: 'context.view', edit: 'songs.editLabel',
      arch: 'context.archive', unarch: 'context.restore',
    };
    return buttons.length ? buttons.map(b => ({
      label: actionKeys[b.dataset.sa!] ? tr(actionKeys[b.dataset.sa!]) : b.getAttribute('aria-label')!,
      run: () => { if (usable(b)) b.click() },
    })) : null;
  }, () => tr('rail.opnames'), { sheet: true });
  el.addEventListener('toggle', e => { if ((e.target as HTMLElement).id === 'rsDrafts') ovDraftsOpen = (e.target as HTMLDetailsElement).open }, true);
  el.addEventListener('click', e => {
    const t = e.target as HTMLElement;
    // Video's (I09): the band's videos as a view of the library, in every mode.
    if (t.closest('#rlVideo')) {
      const u = new URL(location.href);
      if (videosOn()) u.searchParams.delete('weergave'); else u.searchParams.set('weergave', 'video');
      history.replaceState(history.state, '', u.pathname + u.search);
      drawLibrary(); return;
    }
    if (o.mode === 'liedjes') {
      const choice = t.closest<HTMLElement>('[data-oscope],[data-opage],[data-oretry]');
      if (choice) {
        clearTimeout(qT); pendingOpen = false;
        if (choice.dataset.oscope) { scope = choice.dataset.oscope as OverviewScope; offset = 0 }
        if (choice.dataset.opage) offset = Math.max(0, Number(choice.dataset.opage));
        rememberOverview();
        void reloadLibrary().then(() => root.querySelector<HTMLElement>(`[data-oscope="${scope}"]`)?.focus({ preventScroll: true }));
        return;
      }
      // Archief (S88): open or fold it, more of it, Terughalen.
      if (t.closest('[data-oarch]')) { ovArchOpen = !ovArchOpen; if (ovArchOpen && !ovArch) void loadOvArchive(); drawOvArchive(); root.querySelector<HTMLElement>('[data-oarch]')?.focus({ preventScroll: true }); return }
      if (t.closest('[data-oarchmore]')) { void loadOvArchive(true); return }
      const back = t.closest<HTMLElement>('[data-ounarch]');
      if (back) { const b = back as HTMLButtonElement; b.disabled = true; void archiveSession(b.dataset.ounarch!, false).finally(() => { b.disabled = false }); return }
      const lp = t.closest<HTMLElement>('[data-lplay],[data-lsong],[data-lprop],[data-lrename]');
      if (lp) {
        if (lp.dataset.lplay) host.play([+lp.dataset.lplay], 0);
        else if (lp.dataset.lrename) host.renameJam(+lp.dataset.lrename);
        else if (lp.dataset.lsong) host.toSong(+lp.dataset.lsong);
        else host.propose(+lp.dataset.lprop!);
        return;
      }
      const row = t.closest<HTMLElement>('.rs-row');
      if (row) { openSongRow(row, t.closest<SVGElement>('[data-dot]')?.dataset.dot ?? ''); return }
      return;
    }
    const s = t.closest<HTMLElement>('[data-sort]');
    if (s) {
      const k = s.dataset.sort as Opts['sort'], asc = o.dir ? o.dir === 'asc' : k === 'name' || k === 'who';
      if (o.sort === k) o.dir = asc ? 'desc' : 'asc'; else { o.sort = k; o.dir = '' }
      // Sessions follow the calendar: another column sorts the whole list, so it ungroups.
      if (k !== 'day' && o.group === 'sessie') { o.group = 'flat'; const g = el.querySelector<HTMLSelectElement>('#rlGroup'); if (g) g.value = 'flat' }
      saveOpts(); const hd = el.querySelector('.rl-headrow'); if (hd) hd.outerHTML = headHtml();
      void reloadLibrary(); return;
    }
    const lf = t.closest<HTMLElement>('[data-lf]');
    if (lf) {
      if (lf.dataset.lf === 'more') void more();
      if (lf.dataset.lf === 'archmore') void loadArchive(true);
      if (lf.dataset.lf === 'close') { filtersOpen = false; el.classList.remove('rl-fopen'); el.querySelector('#rlFiltBtn')?.setAttribute('aria-expanded', 'false') }
      if (lf.dataset.lf === 'clear') { Object.assign(o, { song: 0, period: '', from: '', to: '', ctx: '', flag: '', who: 0, arch: 'bottom', soort: '' }); q = ''; saveOpts(); const i = el.querySelector<HTMLInputElement>('#rlQ'); if (i) i.value = ''; refreshFilters(); void reloadLibrary() }
      return;
    }
    if (t.closest('#rlFiltBtn')) { filtersOpen = !filtersOpen; el.classList.toggle('rl-fopen', filtersOpen); t.closest('#rlFiltBtn')!.setAttribute('aria-expanded', String(filtersOpen)); return }
    if (t.closest('[data-arch]')) { archOpen = !archOpen; if (archOpen && !archLoaded) void loadArchive(); drawArchive(); return }
    if (sessionClick(e)) return;
    const card = t.closest<HTMLElement>('.rl-card');
    if (card) { focusItem(card); host.openNight(card.dataset.key!); return }
    const sh = t.closest<HTMLElement>('.rl-sh');
    if (sh) {
      focusItem(sh);
      const key = sh.dataset.key!;
      // K27 step 2: an evening with an appointment opens as its date page, on Erna (the strip, the takes, Afronden).
      const ev = key.startsWith('n') ? groups[key]?.event ?? parseNight(key)?.event : 0;
      if (key.startsWith('n') && t.closest('.rl-stt b')) { if (ev && full()) nav(afspraakPath(ev, 'erna')); else host.openNight(key) }
      else toggle(key);
      return;
    }
    const row = t.closest<HTMLElement>('.rl-item');
    if (row) { const r = rows[+row.dataset.i!]; if (r) { focusItem(row); host.open(r) } }
  });
  el.addEventListener('change', e => {
    const t = e.target as HTMLInputElement;
    switch (t.id) {
      case 'rlSong': setOpt('song', +t.value); break;
      case 'rlPeriod': o.period = t.value; saveOpts(); refreshFilters(); void reloadLibrary(); return;
      case 'rlFrom': setOpt('from', t.value); break;
      case 'rlTo': setOpt('to', t.value); break;
      case 'rlCtx': setOpt('ctx', t.value); break;
      case 'rlFlag': setOpt('flag', t.value); break;
      case 'rlWho': setOpt('who', +t.value); break;
      case 'rlSoort': setOpt('soort', t.value); break;
      case 'rlArch': setOpt('arch', t.value as Arch); break;
      default: return;
    }
    const c = el.querySelector<HTMLElement>('[data-lf=clear]'); if (c) c.hidden = !filtered();
  });
  el.addEventListener('input', e => {
    const t = e.target as HTMLInputElement;
    if (t.id !== 'rlQ') return;
    q = t.value; clearTimeout(qT);
    if (o.mode === 'liedjes') {
      ++seq; offset = 0; pendingOpen = false;
      rememberOverview();
      qT = window.setTimeout(() => { void reloadLibrary() }, 160);
      return;
    }
    qT = window.setTimeout(() => { void reloadLibrary(); const c = el.querySelector<HTMLElement>('[data-lf=clear]'); if (c) c.hidden = !filtered() }, 250);
  });
  el.addEventListener('keydown', e => {
    const t = e.target as HTMLElement;
    if (t.closest('[data-jshow],[data-judge-key]')) return;
    if (o.mode === 'liedjes') {
      // Enter opens one song (at the take of a named month) or the only matching recording.
      if (t.id === 'rlQ' && e.key === 'Enter' && !e.isComposing) {
        e.preventDefault(); clearTimeout(qT); pendingOpen = true; void reloadLibrary(); return;
      }
      if (t.id === 'rlQ' && e.key === 'ArrowDown') { e.preventDefault(); root.querySelector<HTMLElement>('.rs-row')?.focus(); return }
      const row = t.closest<HTMLElement>('.rs-row');
      if (row && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); openSongRow(row); return }
      if (row && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) { e.preventDefault(); const card = row.closest('.rs-card'); ((e.key === 'ArrowDown' ? card?.nextElementSibling : card?.previousElementSibling)?.querySelector('.rs-row') as HTMLElement | null)?.focus(); return }
      return;
    }
    if (t.id === 'rlQ' && e.key === 'ArrowDown') { e.preventDefault(); focusItem(items()[0]); return }
    if (t.id === 'rlQ' && e.key === 'Escape' && t instanceof HTMLInputElement && t.value) { e.preventDefault(); t.value = ''; q = ''; void reloadLibrary(); return }
    const it = t.closest<HTMLElement>('.rl-sh, .rl-t, .rl-card, .rl-item, .rl-archh');
    if (!it || t.closest('button:not(.rl-sh):not(.rl-t)') || e.metaKey || e.ctrlKey || e.altKey) return;
    const all = items(), k = all.indexOf(it);
    const go = (i: number) => { e.preventDefault(); focusItem(all[Math.max(0, Math.min(all.length - 1, i))]); if (i >= all.length - 3) void more() };
    const sh = it.classList.contains('rl-sh');
    switch (e.key) {
      case 'ArrowDown': case 'j': go(k + 1); break;
      case 'ArrowUp': case 'k': if (k === 0) { e.preventDefault(); el.querySelector<HTMLElement>('#rlQ')?.focus() } else go(k - 1); break;
      case 'Home': go(0); break;
      case 'End': go(all.length - 1); break;
      case 'PageDown': go(k + 10); break;
      case 'PageUp': go(k - 10); break;
      case 'ArrowRight':
        if (sh) { e.preventDefault(); if (it.dataset.key !== openKey) toggle(it.dataset.key!, true); else go(k + 1) }
        else if (it.classList.contains('rl-card')) go(k + 1);
        else if (it.classList.contains('rl-archh') && !archOpen) { e.preventDefault(); it.click() }
        break;
      case 'ArrowLeft':
        if (sh) { e.preventDefault(); if (it.dataset.key === openKey) toggle(it.dataset.key!, false) }
        else if (it.classList.contains('rl-t')) { e.preventDefault(); focusItem(root.querySelector<HTMLElement>(`.rl-sh${sel(it.dataset.key!)}`)) }
        else if (it.classList.contains('rl-card')) go(k - 1);
        else if (it.classList.contains('rl-archh') && archOpen) { e.preventDefault(); it.click() }
        break;
      case 'Enter': case ' ': {
        e.preventDefault();
        if (sh) toggle(it.dataset.key!);
        else if (it.classList.contains('rl-archh')) it.click();
        else if (it.classList.contains('rl-card')) host.openNight(it.dataset.key!);
        else if (it.classList.contains('rl-t')) { const r = rowOf(it); if (r) host.open(r) }
        else { const r = rows[+it.dataset.i!]; if (r) host.open(r) }
        break;
      }
    }
  });
}
/** The URL asks for a tab: Opnames has one (Liedjes) since the past evenings moved to Agenda → Geweest (K27). */
export function libraryTabFromUrl() {
  if (o.mode !== 'liedjes') { o.mode = 'liedjes'; loaded = false; drawLibrary(); void reloadLibrary() }
}
/** Something changed in the recordings: the Liedjes tab draws again from the host. */
export function libraryOverviewStale() { ov = null }
/** The open song changed (or closed): its row is highlighted. */
export function markLibrarySong(id: number) {
  if (!root) return;
  for (const r of root.querySelectorAll<HTMLElement>('.rs-row')) r.classList.toggle('cur', +r.dataset.song! === id);
}
/** "/" anywhere in Opnames (not typing): to the search field. */
export function focusLibrarySearch() { root?.querySelector<HTMLInputElement>('#rlQ')?.focus() }
/** The open row (for Esc back from the detail). */
export function focusLibraryRow(id: number) { focusItem(root?.querySelector<HTMLElement>(`.rl-t[data-id="${id}"], .rl-item[data-id="${id}"]`) ?? root?.querySelector<HTMLElement>(`.rl-sh${sel(openKey || '-')}`)) }

// ---------- a night next to the library (/opnames/sessie/{night}) ----------
export interface Night { key: string; g: LibGroup; rows: LibRow[] }
export async function loadNight(key: string): Promise<Night | null> {
  const r = await api<Page>('GET', `/api/recordings/library?kind=alles&archived=all&night=${encodeURIComponent(key)}&limit=1`, undefined, true);
  const g = r.ok ? r.j.groups?.[key] : undefined;
  return g ? { key, g, rows: r.j.rows } : null;
}
/** The night page's header: the cover slot (photos: docs/SESSION_PHOTOS.md), what the night was, its state and actions. */
export function nightHtml(n: Night, extra = ''): string {
  const g = n.g;
  return `<div class="rnhead rl-night" data-key="${esc(n.key)}">
      <div class="rl-cover big" data-cover aria-hidden="true">${coverHtml(n.key)}</div>
      <h2>${esc(nightTitle(g))}</h2>
      <p class="small">${esc(sessMeta(g, n.key))} ${sessBadges(g)}</p>${soonHtml(g, n.key)}
      <div class="row rbar">${extra}${sessActions(g, n.key, true).replace(/<span class="lbl">/g, '<span>')}</div>
    </div>`;
}
/** The night page's takes: grouped by who published them, with their line; hi: the group to highlight (a batch id). */
/** A night's line for headers: what it holds (takes, recordings, length, who). */
export const nightMeta = (n: Night) => sessMeta(n.g, n.key);
export function nightTakesHtml(n: Night, cur: number, hi = 0): string {
  return `<div class="rl-acc rl-nbody" data-key="${esc(n.key)}">${bodyHtml(n.key, cur, n.rows, n.g, false, hi)}</div>`;
}

export const LIB_CSS = `${RECSONGS_CSS}
.rl-month{margin:14px 12px 4px;color:var(--mut);text-transform:capitalize;font-weight:600;letter-spacing:.02em}
.rl-thd{flex:none;min-width:110px;font-size:12px}
.rl-form{display:inline-flex;margin-right:4px;color:var(--mut)}.rl-form .ic{width:14px;height:14px}
.rlib{display:flex;flex-direction:column;min-height:0;min-width:0;overflow:hidden;border-right:1px solid var(--line);position:relative}
.rl-top{display:flex;flex-wrap:wrap;gap:8px 10px;align-items:center;padding:12px 16px 8px}
.rl-last{flex-basis:100%;grid-column:1/-1;order:9;margin:0;min-width:0}.rl-last[hidden]{display:none}.rl-last a{display:flex;align-items:center;gap:6px;min-height:44px;color:var(--ink);font-weight:600;text-decoration:none;overflow-wrap:anywhere}.rl-last a span{min-width:0}
.rl-h{margin:0;font-size:20px;display:flex;gap:8px;align-items:baseline;margin-right:auto}.rl-h .small{font-weight:400;color:var(--mut)}
.rl-hide{display:none;min-height:30px;padding:0 6px;align-self:center}
.rlib.rl-bare :is(.rl-q,.rmode,.rl-fb,.rl-filters){display:none!important}
.rlib.rl-songs .rl-q{grid-column:q-start/filt-end}
.rl-q{display:flex;align-items:center;gap:6px;flex:1 1 260px;max-width:460px;border:1px solid var(--line);border-radius:9px;padding:0 0 0 10px;background:var(--bg)}
.rl-q .ic{width:16px;height:16px;color:var(--mut);flex:none}.rl-q input{border:0;flex:1;min-width:0;background:none;padding-left:0}.rl-q:focus-within{outline:3px solid var(--sup);outline-offset:1px}.rl-q input:focus-visible{outline:0}
.rlib .rmode{display:inline-flex;margin:0}.rlib .rmode button{flex:none}
/* Keep adding a recording with the heading. Filtering and layout belong with search. */
#vRec:not(.has-rec) .rl-top{display:grid;grid-template-columns:auto minmax(0,1fr) auto;grid-template-areas:"h h new" "mode q filt"}
.rl-h{grid-area:h}.rl-q{grid-area:q;max-width:none;min-width:0}.rl-fb{grid-area:filt}
.rmode{grid-area:mode}.rsRecActions{grid-area:new;justify-self:end;display:flex;align-items:center;gap:6px}
#vRec.has-rec .rsRecActions span:not(.ic){display:none}
@media(min-width:701px) and (max-width:1030px){
  .rl-fb .lbl{display:none}
}
.rl-top #rlFiltBtn{min-height:36px}
.rl-night .rl-cover:not(:has(img)){display:none}
.rl-night .rl-cover.big:has(img){justify-self:start;width:min(180px,100%)}
.rl-fb b{color:var(--accent-text)}
.rl-filters{display:none;flex-wrap:wrap;gap:6px 12px;align-items:end;padding:0 16px 10px;border-bottom:1px solid var(--line)}.rlib.rl-fopen .rl-filters{display:flex}
.rl-filters label{display:grid;gap:2px;font-size:12px;color:var(--mut)}.rl-filters select,.rl-filters input{min-height:32px;max-width:220px;color:var(--ink)}
.rl-sheet-h{display:none}
.rl-table{display:flex;flex-direction:column;min-height:0;flex:1}
.rl-body{overflow:auto;min-height:0;flex:1;padding:6px 8px 80px}
.rl-notice{display:flex;flex-wrap:wrap;gap:4px 6px;align-items:center;margin:4px 2px 8px;padding:6px 10px;border-radius:9px;background:color-mix(in srgb,#d9a400 14%,var(--card))}.rl-notice .ic{width:14px;height:14px}.rl-notice button{min-height:26px}
/* the accordion */
.rl-s{border-bottom:1px solid color-mix(in srgb,var(--line) 70%,transparent);content-visibility:auto;contain-intrinsic-size:auto 52px}
.rl-sh{display:grid;grid-template-columns:18px minmax(0,1fr) auto;gap:8px;align-items:center;padding:8px 8px;border-radius:9px;cursor:pointer;min-height:48px}
.rl-sh:hover{background:var(--card)}.rl-sh:focus-visible,.rl-t:focus-visible,.rl-card:focus-visible,.rl-archh:focus-visible{outline:2px solid var(--sup);outline-offset:-2px}
.rl-s.cur>.rl-sh{box-shadow:inset 3px 0 0 var(--acc)}
.rl-chev{display:inline-flex;color:var(--mut);transition:transform .16s ease}.rl-chev .ic{width:14px;height:14px}
.rl-s.open .rl-chev,.rl-archs.open .rl-archh>.ic{transform:rotate(90deg)}
.rl-jump:hover{text-decoration:underline;text-underline-offset:3px}
.rl-resume{margin:8px 12px 12px;padding:10px;border:1px solid var(--line);border-radius:12px}
.rl-resume summary{cursor:pointer;font-weight:600}.rl-resume a{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:10px 0;overflow-wrap:anywhere}
.rl-st{display:grid;gap:1px;min-width:0}.rl-stt{display:flex;flex-wrap:wrap;gap:2px 0;align-items:center;overflow-wrap:anywhere}.rl-stt b{margin-right:2px}
.rl-sm{color:var(--mut)}
.rl-sa,.rl-ca{display:flex;gap:4px;align-items:center;flex-wrap:wrap}.rl-sa .sm,.rl-ca .sm{min-height:30px;white-space:nowrap}
.rl-sb{display:grid;grid-template-rows:0fr;transition:grid-template-rows .16s ease}.rl-s.open>.rl-sb{grid-template-rows:1fr}
.rl-sbi{overflow:hidden;min-height:0;padding:0 0 0 26px}.rl-s.open .rl-sbi{padding-bottom:8px}
@media (prefers-reduced-motion:reduce){.rl-sb,.rl-chev{transition:none}}
.rl-bl{margin:6px 0 2px;color:var(--mut)}.rl-bl .ic{width:13px;height:13px;vertical-align:-2px}.rl-bl q{font-style:italic}
.rl-t{display:grid;grid-template-columns:30px minmax(0,1.6fr) minmax(0,1fr) 46px auto;gap:8px;align-items:center;padding:3px 6px;border-radius:8px;min-height:36px;cursor:pointer}
.rl-t:hover{background:var(--card)}.rl-t.cur{background:var(--card);box-shadow:inset 3px 0 0 var(--acc)}
.rl-t.hit{background:color-mix(in srgb,var(--sup) 14%,transparent)}
.rl-play{min-height:28px;min-width:28px;padding:0;display:inline-grid;place-items:center}.rl-play .ic{width:13px;height:13px}.rl-ic{color:var(--mut)}
.rl-tn{min-width:0;overflow-wrap:anywhere}.rl-kind{color:var(--mut);text-transform:uppercase;font-size:10px;letter-spacing:.04em}.rl-tn .tname{font-weight:600}.rl-tn .rl-nrs{display:block}
.rl-tp{min-width:0}.rl-tp .tpills{margin:0}.rl-when{display:inline-flex;align-items:center;gap:3px;margin-left:6px;color:var(--mut);text-decoration:none;white-space:nowrap}a.rl-when:hover{color:var(--ink);text-decoration:underline}.rl-when svg{width:12px;height:12px}.rl-t .rtime{text-align:right;color:var(--mut)}
.rl-tf{display:flex;gap:2px;align-items:center;justify-content:flex-end;min-width:20px}.rl-tf .sm{min-height:28px}
.rl-face{display:inline-flex;vertical-align:-5px;margin-right:6px}.rl-face .av{flex:none}
.rl-wave{grid-column:2/-1;display:block;width:100%;max-width:520px;height:30px;min-height:0;padding:3px 0;margin:0;border:0;border-radius:6px;background:none;color:color-mix(in srgb,var(--mut) 55%,transparent);cursor:pointer}
.rl-wave:hover,.rl-wave:focus-visible,.rl-t.cur .rl-wave{color:var(--ink)}.rl-wave svg{display:block;width:100%;height:100%;fill:currentColor}
.rchip{display:inline-block;margin-left:6px;font-size:11px;border:1px solid var(--line);border-radius:20px;padding:0 7px;color:var(--mut);white-space:nowrap}.rchip.warn{border-color:#d9a400;color:var(--ink)}
.rbadge.arch{background:color-mix(in srgb,var(--mut) 25%,var(--card))}
.rl-soon{color:var(--mut);display:flex;flex-wrap:wrap;gap:4px;align-items:center}.rl-soon .sm{min-height:26px;padding:0 8px}.rl-soon .ic{width:13px;height:13px}
/* the grid */
.rl-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(220px,1fr));gap:12px;padding:6px 2px}
.rl-card{display:grid;grid-template-rows:auto 1fr auto;border:1px solid var(--line);border-radius:12px;overflow:hidden;cursor:pointer;background:var(--bg)}
.rl-card:hover{border-color:var(--mut)}.rl-card.cur{box-shadow:0 0 0 2px var(--acc)}
.rl-cover{aspect-ratio:16/9;display:grid;place-items:center;background:linear-gradient(135deg,var(--card),color-mix(in srgb,var(--acc) 12%,var(--card)));color:var(--mut)}.rl-cover .ic{width:28px;height:28px;opacity:.5}
.rl-cover.big{aspect-ratio:auto;height:90px;border-radius:10px;max-width:420px}
.rl-cb{display:grid;gap:2px;padding:8px 10px;min-width:0}.rl-cb .small{color:var(--mut)}
.rl-ca{padding:6px 8px 8px;border-top:1px solid var(--line);justify-content:flex-end;flex-wrap:wrap;min-width:0}.rl-ca:empty{display:none}.rl-ca .lbl{display:none}.rl-ca .sm{min-width:34px;justify-content:center}
.rl-card.arch,.rl-s.arch>.rl-sh{opacity:.85}
/* the archive */
.rl-archs{margin-top:14px;border-top:1px solid var(--line);padding-top:6px}
.rl-archh{display:flex;gap:8px;align-items:baseline;padding:8px;border-radius:9px;cursor:pointer;color:var(--mut)}.rl-archh b{color:var(--ink)}.rl-archh:hover{background:var(--card)}
.rl-archh>.ic{width:14px;height:14px;flex:none;transition:transform .16s ease;align-self:center}
/* a flat table */
.rl-row{display:grid;grid-template-columns:minmax(200px,2.4fr) minmax(0,1.5fr) 128px 56px minmax(70px,110px) 64px;gap:10px;align-items:center;padding:5px 10px;min-height:40px}
.rl-headrow{position:sticky;top:0;z-index:1;font-size:12px;color:var(--mut);border-bottom:1px solid var(--line);min-height:32px;background:var(--bg)}
.rl-sort{border:0;background:none;min-height:28px;padding:0;text-align:left;color:inherit;font-weight:600;display:inline-flex;gap:3px;align-items:center;justify-content:flex-start}.rl-sort .ic{width:12px;height:12px}
.rl-sort[aria-sort=ascending],.rl-sort[aria-sort=descending]{color:var(--ink)}
.rl-headrow .c-len,.rl-row .c-len{justify-self:end;text-align:right}
.rl-item{border-radius:8px;cursor:pointer;content-visibility:auto;contain-intrinsic-size:auto 44px;border-bottom:1px solid color-mix(in srgb,var(--line) 55%,transparent)}
.rl-item:hover{background:var(--card)}.rl-item.cur{background:var(--card);box-shadow:inset 3px 0 0 var(--acc)}
.rl-item:focus-visible{outline:2px solid var(--sup);outline-offset:-2px}
.rl-item .c-name{min-width:0;display:grid}.rl-item .rnm{overflow-wrap:anywhere}.rl-item .tname{font-weight:650}
.rl-item .c-ctx{min-width:0}.rl-item .c-ctx .tpills{margin:0}
.rl-item .c-day,.rl-item .c-who{color:var(--mut);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.rl-part{opacity:.8}
.rl-nrs,.rl-hit{color:var(--mut)}.rl-hit .ic{width:12px;height:12px;vertical-align:-2px}
.rl-f{display:inline-flex;line-height:0;margin-right:5px}.rl-f .ic{width:15px;height:15px}.rl-f.ref{color:light-dark(#1c6fc2,#74b5ff)}.rl-f.keep{color:light-dark(#b0215a,#f783ac)}.rl-f.fav{color:var(--mut)}.rl-f.fav.mine{color:light-dark(#8a6a00,#fcc419)}
.rl-more{padding:12px;text-align:center}
.rl-empty{padding:30px 16px;color:var(--mut)}
.rl-rm{display:block;color:var(--mut)}.rl-rm .ic{width:13px;height:13px;vertical-align:-2px}
.rl-bg{border-radius:10px;transition:background .3s}.rl-bg.hi{background:color-mix(in srgb,var(--acc) 12%,transparent);box-shadow:inset 3px 0 0 var(--acc);padding:2px 0 4px}.rl-bg.hi .rl-bl{color:var(--ink);padding-left:8px}
.rl-night{gap:8px}.rl-nbody{margin-top:12px;max-width:1100px}.rl-nbody .rl-t{grid-template-columns:30px minmax(0,1.6fr) minmax(0,1fr) 56px auto}
/* next to an open recording or the editor: a sidebar (its width is the divider's) */
#vRec.has-rec .rl-hide{display:inline-flex}
#vRec.has-rec .rl-row{grid-template-columns:minmax(0,1fr) 88px 46px}
#vRec.has-rec .rl-row .c-ctx,#vRec.has-rec .rl-row .c-who,#vRec.has-rec .rl-row .c-flags,#vRec.has-rec .rl-part{display:none}
#vRec.has-rec .rl-filters{display:none}
#vRec.has-rec .rlib.rl-fopen .rl-filters{display:flex}
#vRec.has-rec .rl-top{display:grid;grid-template-columns:minmax(0,1fr) auto auto;grid-template-areas:"h new hide" "mode mode mode" "q q filt";gap:8px;align-items:center;padding:10px 12px 8px}
#vRec.has-rec .rl-h{grid-area:h;margin:0;font-size:18px}#vRec.has-rec #rNew{grid-area:new;justify-self:end;min-height:32px;padding:0 9px}#vRec.has-rec #rlHide{grid-area:hide}
#vRec.has-rec .rmode{grid-area:mode;display:flex}#vRec.has-rec .rmode button{flex:1}
#vRec.has-rec .rl-q{grid-area:q;max-width:none}#vRec.has-rec .rl-fb{grid-area:filt}
#vRec.has-rec .rl-top .lbl{display:none}
.rl-hide{border:0;background:none;color:var(--mut);min-width:32px;min-height:32px;justify-content:center;align-items:center;align-self:center}.rl-hide:hover{color:var(--ink);background:var(--card)}
#vRec.has-rec .rl-sa .lbl{display:none}
/* Once a night is open, its actions live beside the player. Keep shortcuts on other nights. */
#vRec.has-rec:has(#rnHead .rl-night) :is(.rl-s,.rl-card).cur[data-key^="n"] :is(.rl-sh .rl-sa,.rl-ca){display:none}
#vRec.has-rec .rl-sh{grid-template-columns:14px minmax(0,1fr);align-items:start}#vRec.has-rec .rl-sh .rl-chev{margin-top:3px}#vRec.has-rec .rl-sa{grid-column:2;flex-wrap:wrap}
#vRec.has-rec .rl-sm,#vRec.has-rec .rl-rm{display:block;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
#vRec.has-rec .rl-t{grid-template-columns:30px minmax(0,1fr) 42px auto}#vRec.has-rec .rl-tp{display:none}
#vRec.has-rec .rl-sbi{padding-left:10px}
#vRec.has-rec .rl-grid{grid-template-columns:repeat(auto-fill,minmax(180px,1fr))}
@media (max-width:1100px){
  .rl-row{grid-template-columns:minmax(0,2fr) minmax(0,1.3fr) 92px 48px 52px}
  .rl-row .c-who,.rl-part{display:none}
}
@media (max-width:700px){
  #vRec:not(.has-rec) .rl-top{padding:10px;gap:6px;grid-template-columns:minmax(0,1fr) auto;grid-template-areas:"h new" "mode mode" "q filt"}
  .rl-h{font-size:18px;flex-wrap:wrap;gap:4px}
  .rlib .rmode{display:flex}.rlib .rmode button{flex:1;padding-inline:4px}
  .rl-fb .lbl{display:none}
  .rl-top #rNew{min-height:36px;padding:0 10px}
  .rl-top #rlCount{font-size:12px}
  .rl-top .rl-fb{justify-self:end}
  .rl-top #rlFiltBtn{width:37px;justify-content:center}
  .rl-top .rl-q input{padding-right:0}
  .rl-headrow{display:none}
  .rl-body{padding:0 4px 90px}
  .rl-row{grid-template-columns:minmax(0,1fr) auto;gap:2px 8px;padding:7px 8px}
  .rl-item .c-name{grid-column:1/-1}.rl-item .c-ctx{display:block;grid-column:1/-1}
  .rl-item .c-day{grid-column:1}.rl-item .c-len{grid-column:2}.rl-item .c-flags{grid-column:1/-1}.rl-item .c-flags:empty{display:none}
  .rl-item .c-who{display:none}
  .rl-sh{grid-template-columns:14px minmax(0,1fr);padding:8px 4px}
  .rl-sh [data-sa=arch] .lbl,.rl-sh [data-sa=unarch] .lbl{display:none}
  .rl-sh :is([data-sa=arch],[data-sa=unarch]){margin-left:auto}
  .rl-sh .rl-sa .sm{min-height:36px;padding:0 8px}
  .rl-sh .rl-sa .mchip:empty{display:none}
  .rl-sa{grid-column:2;flex-wrap:wrap}.rl-sa .lbl{display:inline}
  .rl-sbi{padding-left:6px}
  .rl-t{grid-template-columns:30px minmax(0,1fr) auto;row-gap:0}.rl-tp{grid-column:2/-1;grid-row:2}.rl-t .rtime{grid-column:3;grid-row:1}.rl-tf{grid-column:2/-1;justify-content:flex-start}.rl-tf [data-release-take]{display:none}.rl-tf:not(:has(>:not([data-release-take]))){display:none}
  .rl-grid{grid-template-columns:1fr 1fr;gap:8px}.rl-cb{padding:6px 8px}
  .rlib .rl-filters{display:none;position:fixed;inset:auto var(--safe-r) var(--safe-end) var(--safe-l);z-index:60;background:var(--bg);border-top:1px solid var(--line);border-radius:16px 16px 0 0;padding:0 14px 14px;box-shadow:0 -8px 30px #0006;max-height:min(80dvh,var(--safe-h));overflow:auto;overscroll-behavior:contain}
  .rlib.rl-fopen .rl-filters{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px}
  .rl-filters select,.rl-filters input{max-width:100%;width:100%}
  .rl-sheet-h{position:sticky;top:0;background:var(--bg);z-index:1;padding-block:10px 6px;display:flex;grid-column:1/-1;justify-content:space-between;align-items:center}
}`;
