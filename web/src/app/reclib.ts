// The Opnames library (/opnames, docs/UX.md §4d): a full-width table of the
// recordings a member sees, built to hold thousands. The server pages,
// filters, sorts and groups (GET /api/recordings/library); this module draws
// the rows a page at a time as you scroll (rows the screen does not show are
// skipped by content-visibility), and keeps the filters, search, grouping and
// sort the member chose.
//
//   top       title and count, search (the global search's matcher on the
//             server), Sessies / Per liedje / Mijn bronnen, Groeperen,
//             Filters (a sheet on a phone), Opname toevoegen
//   filters   Liedje, Periode, Afspraak of setlijst, Kenmerk, Door, Archief
//   table     Naam (song title + subtitle), Context (pills), Datum, Lengte,
//             Door, Kenmerken; a sessie or song heads its rows
//
// Keys: ↑/↓ (or j/k) move between rows, Enter opens, Home/End, / searches.
// Opening a row is the host's (recordings.ts): a take or band recording opens
// on the right (a page of its own on narrow screens), a private source opens
// in the editor for its uploader and helpers, a sessie heading opens the
// sessie.

import { esc, api, load, store, app } from './core.ts';
import { icon } from './icons.ts';
import { nightChip, nightKey } from './media.ts';
import { takePills, nameHtml, type PillKind } from './takepills.ts';
import type { TakeName } from '../music/takename.ts';

export interface LibRow {
  id: number; name: string; subtitle?: string; song?: number; song_title?: string; day: string; part?: string;
  event?: number; event_kind?: string; setlist?: number; setlist_name?: string; duration: number;
  uploader: number; uploaded_by: string; take?: boolean; batch?: number; kept?: boolean; faved?: boolean; my_fav?: boolean;
  reference?: boolean; archived?: boolean; unread?: boolean; visibility: 'private' | 'band'; state: string; helpers: number[];
  chapters: number; size: number; received: number; group: string;
}
export interface LibGroup { key: string; count: number; duration: number; day?: string; part?: string; event_kind?: string; setlist_name?: string; uploaded_by?: string; text?: string; title?: string; unread?: number }
interface Page { rows: LibRow[]; total: number; next?: number; groups?: Record<string, LibGroup>; hits?: Record<string, { hit: string; t?: number }> }

export interface LibHost {
  /** A row was chosen (click, Enter). */
  open(row: LibRow): void;
  openBatch(id: number): void;
  /** The open recording and sessie (highlighted). */
  current(): { id: number; batch: number };
  /** Badges for a row (Nieuw, Eigen ronde, Concept, upload progress). */
  badge(row: LibRow): string;
  songs(): { id: number; title: string }[];
  sets(): { id: number; name: string }[];
  members(): { id: number; name: string }[];
  clock(s: number): string;
}

type Mode = 'sessies' | 'liedjes' | 'bronnen';
interface Opts {
  mode: Mode; group: 'sessie' | 'song' | 'flat'; sort: 'day' | 'name' | 'length' | 'who'; dir: 'asc' | 'desc' | '';
  song: number; period: string; from: string; to: string; ctx: string; flag: string; who: number; archived: '' | 'only' | 'all';
}
const KEY = 'akkoord.rec.lib';
const DEF: Opts = { mode: 'sessies', group: 'sessie', sort: 'day', dir: '', song: 0, period: '', from: '', to: '', ctx: '', flag: '', who: 0, archived: '' };
const PAGE = 100;
const PARTS: Record<string, string> = { middag: 'middag', avond: 'avond' };
const KIND: Record<string, string> = { repetitie: 'Repetitie', optreden: 'Optreden' };
const MODES: [Mode, string, string][] = [
  ['sessies', 'Sessies', 'Alles van de band, per sessie: de takes die iemand van een avond publiceerde'],
  ['liedjes', 'Per liedje', 'De takes van de band per liedje, van A tot Z'],
  ['bronnen', 'Mijn bronnen', 'Je eigen opnames (en waar je bij meekijkt): alleen jullie zien ze. Ze openen in de editor.'],
];

let host: LibHost;
let root: HTMLElement;
let o: Opts = { ...DEF, ...load<Partial<Opts>>(KEY, {}) };
let q = '';
let rows: LibRow[] = [];
let groups: Record<string, LibGroup> = {};
let hits: Page['hits'] = {};
let total = 0, next = 0, seq = 0, loading = false, filtersOpen = false, loaded = false;
let observer: IntersectionObserver | null = null;
let qT = 0;

const fmtDay = (d: string) => d ? new Date(d + 'T12:00').toLocaleDateString('nl-NL', { day: 'numeric', month: 'short', year: 'numeric' }) : '';
const fmtLong = (d: string) => d ? new Date(d + 'T12:00').toLocaleDateString('nl-NL', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }) : '';
const isoDay = (t: Date) => `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, '0')}-${String(t.getDate()).padStart(2, '0')}`;

/** A row's name: a take by its song with the chapter's title as subtitle (the server derived it), else its own name. */
export function rowName(r: LibRow): TakeName {
  return { title: r.name || `Opname ${fmtDay(r.day)}`, subtitle: r.take ? r.subtitle ?? '' : '' };
}
/** A private source (the uploader's own round): opens in the editor. */
export const isSource = (r: { take?: boolean; visibility: string }) => !r.take && r.visibility === 'private';

/** The query for the server from the options. */
function params(offset: number, limit = PAGE): string {
  const p = new URLSearchParams();
  p.set('kind', o.mode === 'bronnen' ? 'bronnen' : o.mode === 'liedjes' ? 'takes' : 'band');
  p.set('group', o.group); p.set('sort', o.sort);
  if (o.dir) p.set('dir', o.dir);
  if (o.song) p.set('song', String(o.song));
  const [from, to] = period();
  if (from) p.set('from', from);
  if (to) p.set('to', to);
  if (o.ctx.startsWith('k:')) p.set('eventkind', o.ctx.slice(2));
  if (o.ctx.startsWith('s:')) p.set('setlist', o.ctx.slice(2));
  if (o.flag) p.set('flag', o.flag);
  if (o.who) p.set('uploader', String(o.who));
  if (o.archived) p.set('archived', o.archived);
  if (q.trim().length >= 2) p.set('q', q.trim());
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
const filtered = () => !!(o.song || o.period || o.ctx || o.flag || o.who || o.archived || q.trim().length >= 2);
const saveOpts = () => store(KEY, o);

// ---------- loading ----------
/** (Re)load from the first page; keep: as many rows as are on screen now (a refresh after a change). */
export async function reloadLibrary(keep = false) {
  if (!root || !app.me) return;
  const n = keep ? Math.min(500, Math.max(PAGE, rows.length)) : PAGE;
  const my = ++seq;
  loading = true;
  const r = await api<Page>('GET', `/api/recordings/library?${params(0, n)}`, undefined, true);
  loading = false;
  if (my !== seq || !r.ok) return;
  const list = root.querySelector<HTMLElement>('#rList');
  const top = list?.scrollTop ?? 0;
  rows = r.j.rows; groups = r.j.groups ?? {}; hits = r.j.hits ?? {}; total = r.j.total; next = r.j.next ?? 0; loaded = true;
  drawBody();
  if (keep && list) list.scrollTop = top; else if (list) list.scrollTop = 0;
}
async function more() {
  if (loading || !next || !root) return;
  const my = seq;
  loading = true;
  const r = await api<Page>('GET', `/api/recordings/library?${params(next)}`, undefined, true);
  loading = false;
  if (my !== seq || !r.ok) return;
  const from = rows.length;
  rows = rows.concat(r.j.rows); Object.assign(groups, r.j.groups ?? {}); Object.assign(hits!, r.j.hits ?? {});
  total = r.j.total; next = r.j.next ?? 0;
  appendRows(from);
}

// ---------- drawing ----------
function topHtml() {
  return `<div class="rl-top">
      <h2 class="rl-h">Opnames <span class="small" id="rlCount"></span></h2>
      <label class="rl-q">${icon('search')}<input type="search" id="rlQ" placeholder="Zoeken: liedje, titel, markering, opmerking" aria-label="Zoeken in opnames" value="${esc(q)}" autocomplete="off"></label>
      <div class="seg rmode" role="group" aria-label="Welke opnames">${MODES.map(([m, l, tip]) => `<button class="sm${m === 'bronnen' ? ' fullonly' : ''}" data-mode="${m}" aria-pressed="${o.mode === m}" data-tip="${esc(tip)}">${l}</button>`).join('')}</div>
      <label class="small rl-grp">Groeperen <select id="rlGroup"><option value="sessie"${o.group === 'sessie' ? ' selected' : ''}>per sessie</option><option value="song"${o.group === 'song' ? ' selected' : ''}>per liedje</option><option value="flat"${o.group === 'flat' ? ' selected' : ''}>niet</option></select></label>
      <button class="sm rl-fb" id="rlFiltBtn" aria-expanded="${filtersOpen}" data-tip="Filteren op liedje, periode, afspraak, kenmerk, wie en archief">${icon('sliders')} Filters<b id="rlFiltN"></b></button>
      <button class="pri fullonly" id="rNew">${icon('upload')} Opname toevoegen</button>
    </div>
    <div class="rl-filters" id="rlFilters" role="group" aria-label="Filters">${filtersHtml()}</div>`;
}
function filtersHtml() {
  const songs = host.songs(), sets = host.sets(), ms = host.members();
  const y = new Date().getFullYear();
  const sel = (v: unknown, x: unknown) => v === x ? ' selected' : '';
  return `<div class="rl-sheet-h"><b>Filters</b><button class="sm" data-lf="close">Klaar</button></div>
    <label>Liedje <select id="rlSong"><option value="0">Alle liedjes</option>${songs.map(s => `<option value="${s.id}"${sel(o.song, s.id)}>${esc(s.title || 'Naamloos')}</option>`).join('')}</select></label>
    <label>Periode <select id="rlPeriod"><option value="">Altijd</option><option value="30"${sel(o.period, '30')}>Laatste 30 dagen</option><option value="90"${sel(o.period, '90')}>Laatste 3 maanden</option><option value="year"${sel(o.period, 'year')}>Dit jaar</option>${[y - 1, y - 2, y - 3].map(v => `<option value="${v}"${sel(o.period, String(v))}>${v}</option>`).join('')}<option value="custom"${sel(o.period, 'custom')}>Van … tot …</option></select></label>
    ${o.period === 'custom' ? `<label>Van <input type="date" id="rlFrom" value="${esc(o.from)}"></label><label>Tot <input type="date" id="rlTo" value="${esc(o.to)}"></label>` : ''}
    <label>Afspraak of setlijst <select id="rlCtx"><option value="">Alles</option><optgroup label="Afspraak"><option value="k:repetitie"${sel(o.ctx, 'k:repetitie')}>Repetities</option><option value="k:optreden"${sel(o.ctx, 'k:optreden')}>Optredens</option></optgroup>${sets.length ? `<optgroup label="Setlijst">${sets.map(s => `<option value="s:${s.id}"${sel(o.ctx, 's:' + s.id)}>${esc(s.name || 'Naamloos')}</option>`).join('')}</optgroup>` : ''}</select></label>
    <label>Kenmerk <select id="rlFlag"><option value="">Alles</option><option value="ref"${sel(o.flag, 'ref')}>Referentie</option><option value="kept"${sel(o.flag, 'kept')}>Bewaard</option><option value="fav"${sel(o.flag, 'fav')}>Favoriet van iemand</option><option value="mine"${sel(o.flag, 'mine')}>Mijn favorieten</option></select></label>
    <label>Door <select id="rlWho"><option value="0">Iedereen</option>${ms.map(m => `<option value="${m.id}"${sel(o.who, m.id)}>${esc(m.name)}</option>`).join('')}</select></label>
    <label>Archief <select id="rlArch" data-tip="Opnames van meer dan een half jaar oud die niemand bewaarde, favoriet maakte of als referentie koos"><option value="">Zonder archief</option><option value="only"${sel(o.archived, 'only')}>Alleen het archief</option><option value="all"${sel(o.archived, 'all')}>Met archief</option></select></label>
    <button class="sm" data-lf="clear"${filtered() ? '' : ' hidden'}>${icon('x')} Wissen</button>`;
}
function headHtml() {
  const col = (k: Opts['sort'], label: string, cls: string) => {
    const on = o.sort === k, asc = o.dir ? o.dir === 'asc' : k === 'name' || k === 'who';
    return `<button class="rl-sort ${cls}" data-sort="${k}" aria-sort="${on ? (asc ? 'ascending' : 'descending') : 'none'}" data-tip="Sorteren op ${label.toLowerCase()}">${label}${on ? ` ${icon(asc ? 'up' : 'down')}` : ''}</button>`;
  };
  return `<div class="rl-row rl-headrow" role="row">${col('name', 'Naam', 'c-name')}<span class="c-ctx">Context</span>${col('day', 'Datum', 'c-day')}${col('length', 'Lengte', 'c-len')}${col('who', 'Door', 'c-who')}<span class="c-flags">Kenmerken</span></div>`;
}

export function drawLibrary() {
  if (!root) return;
  if (!app.me) { root.innerHTML = '<p class="small pad">Opnames zijn van de band. Meld je aan met een uitnodiging (Band).</p>'; return }
  const focus = document.activeElement?.id;
  root.innerHTML = `${topHtml()}<div class="rl-table"><div class="rl-body" id="rList" role="grid" aria-label="Opnames"></div></div>`;
  root.classList.toggle('rl-fopen', filtersOpen);
  if (focus === 'rlQ') { const i = root.querySelector<HTMLInputElement>('#rlQ')!; i.focus(); i.setSelectionRange(i.value.length, i.value.length) }
  drawBody();
}
function countText() {
  if (!loaded) return '';
  return `${total} ${total === 1 ? 'opname' : 'opnames'}${filtered() ? ' gevonden' : ''}`;
}
function drawBody() {
  const el = root?.querySelector<HTMLElement>('#rList');
  if (!el) return;
  const c = root.querySelector('#rlCount'); if (c) c.textContent = countText();
  const n = root.querySelector('#rlFiltN'); if (n) n.textContent = filtered() ? ' ·' : '';
  if (!loaded) { el.innerHTML = '<p class="small pad">Laden…</p>'; return }
  el.setAttribute('aria-rowcount', String(total));
  if (!rows.length) {
    el.innerHTML = `${headHtml()}<div class="rl-empty"><p>${filtered() ? 'Niets gevonden met deze filters.' : o.mode === 'bronnen' ? 'Je hebt geen eigen opnames. Voeg er een toe: hij blijft privé tot je er nummers uit publiceert.' : 'Nog geen opnames van de band.'}</p>${filtered() ? '<button class="sm" data-lf="clear">Filters wissen</button>' : ''}</div>`;
    return;
  }
  el.innerHTML = headHtml();
  appendRows(0);
}
/** Draw rows[from…] at the end of the body (with group headings) and watch the last one for more. */
function appendRows(from: number) {
  const el = root?.querySelector<HTMLElement>('#rList');
  if (!el) return;
  el.querySelector('.rl-more')?.remove();
  const cur = host.current(), out: string[] = [];
  for (let i = from; i < rows.length; i++) {
    const r = rows[i];
    if (o.group !== 'flat' && (i === 0 || rows[i - 1].group !== r.group)) out.push(groupHtml(r));
    out.push(rowHtml(r, i, cur.id));
  }
  if (next) out.push(`<div class="rl-more small" role="row"><button class="sm" data-lf="more">Meer laden (${rows.length} van ${total})</button></div>`);
  el.insertAdjacentHTML('beforeend', out.join(''));
  if (!el.querySelector('.rl-row[tabindex="0"]')) el.querySelector<HTMLElement>(`.rl-row[data-id="${cur.id}"]`)?.setAttribute('tabindex', '0') ?? el.querySelector<HTMLElement>('.rl-item')?.setAttribute('tabindex', '0');
  const m = el.querySelector('.rl-more');
  if (m) { observer ??= new IntersectionObserver(es => { if (es.some(e => e.isIntersecting)) void more() }, { root: el, rootMargin: '600px' }); observer.disconnect(); observer.observe(m) }
}
function groupHtml(r: LibRow) {
  const g = groups[r.group];
  if (r.group.startsWith('b') && g) {
    const label = [fmtLong(g.day ?? r.day), PARTS[g.part ?? ''] ?? '', g.event_kind ? KIND[g.event_kind] ?? g.event_kind : '', g.setlist_name ?? ''].filter(Boolean).join(' · ');
    const cur = host.current().batch === r.batch;
    return `<div class="rl-grouprow rbatch${cur ? ' cur' : ''}" role="row"><a href="/opnames/sessie/${r.batch}" data-batch="${r.batch}" class="rl-gl" data-tip="De sessie openen: alle takes van die avond, met Alles afspelen">
      <b>${icon('list')} ${esc(label || 'Sessie')}</b>${g.unread ? '<span class="rbadge new">Nieuw</span>' : ''}
      <span class="small">${g.count} ${g.count === 1 ? 'take' : 'takes'} · ${host.clock(g.duration)}${g.uploaded_by ? ` · ${esc(g.uploaded_by)}` : ''}</span>${g.text ? `<span class="small rl-gtext">“${esc(g.text)}”</span>` : ''}</a>${nightChip(nightKey(g.day ?? r.day, g.part ?? r.part, r.event))}</div>`;
  }
  if (r.group.startsWith('s')) {
    const id = +r.group.slice(1);
    return `<div class="rl-grouprow rsg" role="row"><span class="rl-gl"><b>${icon('note')} ${id ? `<a href="/liedjes/${id}">${esc(g?.title || r.song_title || 'Liedje')}</a>` : 'Zonder liedje'}</b>${g ? `<span class="small">${g.count} ${g.count === 1 ? 'opname' : 'opnames'} · ${host.clock(g.duration)}</span>` : ''}</span></div>`;
  }
  return '';
}
function rowHtml(r: LibRow, i: number, cur: number) {
  const inBatch = o.group === 'sessie' && r.group.startsWith('b');
  // The name is the song already: its pill only when it is the band's reference. The heading and the columns say the rest.
  const omit: PillKind[] = ['kept', 'faved', 'uploader', ...(inBatch ? ['sessie', 'event', 'setlist'] as PillKind[] : []), ...(o.group === 'song' || !r.reference ? ['song'] as PillKind[] : [])];
  const pills = r.take || r.visibility === 'band' ? takePills(r, omit) : '';
  const h = hits?.[String(r.id)];
  const nrs = !r.take && r.chapters ? `<span class="small rl-nrs">${r.chapters} ${r.chapters === 1 ? 'nummer' : 'nummers'}</span>` : '';
  const flags = `${r.reference ? `<span class="rl-f ref" data-tip="De referentie van de band voor dit liedje">${icon('flag')}</span>` : ''}${r.kept ? `<span class="rl-f keep" data-tip="Bewaard">${icon('heart')}</span>` : ''}${r.faved ? `<span class="rl-f fav${r.my_fav ? ' mine' : ''}" data-tip="${r.my_fav ? 'Jouw favoriete take' : 'Iemands favoriete take'}">${icon('star')}</span>` : ''}`;
  return `<div class="rl-row rl-item${r.id === cur ? ' cur' : ''}${inBatch ? ' in' : ''}" role="row" tabindex="-1" data-id="${r.id}" data-i="${i}" aria-selected="${r.id === cur}">
    <span class="c-name"><span class="rnm">${nameHtml(rowName(r))}${host.badge(r)}</span>${nrs}${h ? `<span class="small rl-hit">${icon('search')} ${esc(h.hit)}</span>` : ''}</span>
    <span class="c-ctx">${pills}</span>
    <span class="c-day small">${esc(fmtDay(r.day))}${r.part ? ` <span class="rl-part">${esc(PARTS[r.part] ?? r.part)}</span>` : ''}</span>
    <span class="c-len small rtime">${r.duration ? host.clock(r.duration) : ''}</span>
    <span class="c-who small">${esc(r.uploaded_by)}</span>
    <span class="c-flags">${flags}</span>
  </div>`;
}

/** The open recording or sessie changed: move the highlight (no reload). */
export function markLibrary() {
  if (!root) return;
  const cur = host.current();
  for (const e of root.querySelectorAll<HTMLElement>('.rl-item')) {
    const on = +e.dataset.id! === cur.id;
    e.classList.toggle('cur', on); e.setAttribute('aria-selected', String(on));
  }
  for (const e of root.querySelectorAll<HTMLElement>('.rl-grouprow.rbatch')) e.classList.toggle('cur', +(e.querySelector<HTMLElement>('[data-batch]')?.dataset.batch ?? 0) === cur.batch);
}
/** Change a row in place (Bewaard, Referentie, read …) without asking the server. */
export function patchRow(id: number, f: Partial<LibRow>) {
  const i = rows.findIndex(r => r.id === id);
  if (i < 0) return;
  rows[i] = { ...rows[i], ...f };
  const el = root?.querySelector<HTMLElement>(`.rl-item[data-id="${id}"]`);
  if (el) { const t = document.createElement('div'); t.innerHTML = rowHtml(rows[i], i, host.current().id); const n = t.firstElementChild!; n.setAttribute('tabindex', el.getAttribute('tabindex') ?? '-1'); el.replaceWith(n) }
}
export const libraryRows = () => rows;

// ---------- input ----------
function setOpt<K extends keyof Opts>(k: K, v: Opts[K]) { o[k] = v; saveOpts(); void reloadLibrary() }
function refreshFilters() {
  const f = root.querySelector('#rlFilters'); if (f) f.innerHTML = filtersHtml();
  const n = root.querySelector('#rlFiltN'); if (n) n.textContent = filtered() ? ' ·' : '';
}
function focusRow(el: HTMLElement | null | undefined) {
  if (!el) return;
  for (const r of root.querySelectorAll<HTMLElement>('.rl-item[tabindex="0"]')) r.setAttribute('tabindex', '-1');
  el.setAttribute('tabindex', '0'); el.focus(); el.scrollIntoView({ block: 'nearest' });
}

export function initLibrary(el: HTMLElement, h: LibHost) {
  root = el; host = h;
  el.addEventListener('click', e => {
    const t = e.target as HTMLElement;
    const md = t.closest<HTMLElement>('[data-mode]');
    if (md) {
      const m = md.dataset.mode as Mode;
      o.mode = m; o.group = m === 'liedjes' ? 'song' : m === 'bronnen' ? 'flat' : 'sessie'; saveOpts();
      for (const b of el.querySelectorAll<HTMLElement>('[data-mode]')) b.setAttribute('aria-pressed', String(b.dataset.mode === m));
      const g = el.querySelector<HTMLSelectElement>('#rlGroup'); if (g) g.value = o.group;
      void reloadLibrary(); return;
    }
    const s = t.closest<HTMLElement>('[data-sort]');
    if (s) {
      const k = s.dataset.sort as Opts['sort'], asc = o.dir ? o.dir === 'asc' : k === 'name' || k === 'who';
      if (o.sort === k) o.dir = asc ? 'desc' : 'asc'; else { o.sort = k; o.dir = '' }
      // Sessies follow the calendar: another column sorts the whole list, so it ungroups.
      if (k !== 'day' && o.group === 'sessie') { o.group = 'flat'; const g = el.querySelector<HTMLSelectElement>('#rlGroup'); if (g) g.value = 'flat' }
      saveOpts(); const hd = el.querySelector('.rl-headrow'); if (hd) hd.outerHTML = headHtml();
      void reloadLibrary(); return;
    }
    const lf = t.closest<HTMLElement>('[data-lf]');
    if (lf) {
      if (lf.dataset.lf === 'more') void more();
      if (lf.dataset.lf === 'close') { filtersOpen = false; el.classList.remove('rl-fopen'); el.querySelector('#rlFiltBtn')?.setAttribute('aria-expanded', 'false') }
      if (lf.dataset.lf === 'clear') { Object.assign(o, { song: 0, period: '', from: '', to: '', ctx: '', flag: '', who: 0, archived: '' }); q = ''; saveOpts(); const i = el.querySelector<HTMLInputElement>('#rlQ'); if (i) i.value = ''; refreshFilters(); void reloadLibrary() }
      return;
    }
    if (t.closest('#rlFiltBtn')) { filtersOpen = !filtersOpen; el.classList.toggle('rl-fopen', filtersOpen); t.closest('#rlFiltBtn')!.setAttribute('aria-expanded', String(filtersOpen)); return }
    if (t.closest('.tpill[data-href], a[href]')) return; // pills and links navigate themselves
    const b = t.closest<HTMLElement>('[data-batch]');
    if (b) { e.preventDefault(); host.openBatch(+b.dataset.batch!); return }
    const row = t.closest<HTMLElement>('.rl-item');
    if (row) { const r = rows[+row.dataset.i!]; if (r) { focusRow(row); host.open(r) } }
  });
  el.addEventListener('change', e => {
    const t = e.target as HTMLInputElement;
    switch (t.id) {
      case 'rlGroup': setOpt('group', t.value as Opts['group']); return;
      case 'rlSong': setOpt('song', +t.value); break;
      case 'rlPeriod': o.period = t.value; saveOpts(); refreshFilters(); void reloadLibrary(); return;
      case 'rlFrom': setOpt('from', t.value); break;
      case 'rlTo': setOpt('to', t.value); break;
      case 'rlCtx': setOpt('ctx', t.value); break;
      case 'rlFlag': setOpt('flag', t.value); break;
      case 'rlWho': setOpt('who', +t.value); break;
      case 'rlArch': setOpt('archived', t.value as Opts['archived']); break;
      default: return;
    }
    const c = el.querySelector<HTMLElement>('[data-lf=clear]'); if (c) c.hidden = !filtered();
  });
  el.addEventListener('input', e => {
    const t = e.target as HTMLInputElement;
    if (t.id !== 'rlQ') return;
    q = t.value; clearTimeout(qT);
    qT = window.setTimeout(() => { void reloadLibrary(); const c = el.querySelector<HTMLElement>('[data-lf=clear]'); if (c) c.hidden = !filtered() }, 250);
  });
  el.addEventListener('keydown', e => {
    const t = e.target as HTMLElement;
    if (t.id === 'rlQ' && e.key === 'ArrowDown') { e.preventDefault(); focusRow(el.querySelector<HTMLElement>('.rl-item')); return }
    if (t.id === 'rlQ' && e.key === 'Escape' && t instanceof HTMLInputElement && t.value) { e.preventDefault(); t.value = ''; q = ''; void reloadLibrary(); return }
    const row = t.closest<HTMLElement>('.rl-item');
    if (!row || e.metaKey || e.ctrlKey || e.altKey) return;
    const all = [...el.querySelectorAll<HTMLElement>('.rl-item')], k = all.indexOf(row);
    const go = (i: number) => { e.preventDefault(); focusRow(all[Math.max(0, Math.min(all.length - 1, i))]); if (i >= all.length - 3) void more() };
    switch (e.key) {
      case 'ArrowDown': case 'j': go(k + 1); break;
      case 'ArrowUp': case 'k': if (k === 0) { e.preventDefault(); el.querySelector<HTMLElement>('#rlQ')?.focus() } else go(k - 1); break;
      case 'Home': go(0); break;
      case 'End': go(all.length - 1); break;
      case 'PageDown': go(k + 10); break;
      case 'PageUp': go(k - 10); break;
      case 'Enter': case ' ': { e.preventDefault(); const r = rows[+row.dataset.i!]; if (r) host.open(r); break }
    }
  });
}
/** "/" anywhere in Opnames (not typing): to the search field. */
export function focusLibrarySearch() { root?.querySelector<HTMLInputElement>('#rlQ')?.focus() }
/** The open row (for Esc back from the detail). */
export function focusLibraryRow(id: number) { focusRow(root?.querySelector<HTMLElement>(`.rl-item[data-id="${id}"]`)) }

export const LIB_CSS = `
.rlib{display:flex;flex-direction:column;min-height:0;min-width:0;overflow:hidden;border-right:1px solid var(--line)}
.rl-top{display:flex;flex-wrap:wrap;gap:8px 10px;align-items:center;padding:12px 16px 8px}
.rl-h{margin:0;font-size:20px;display:flex;gap:8px;align-items:baseline;margin-right:auto}.rl-h .small{font-weight:400;color:var(--mut)}
.rl-q{display:flex;align-items:center;gap:6px;flex:1 1 260px;max-width:460px;border:1px solid var(--line);border-radius:9px;padding:0 0 0 10px;background:var(--bg)}
.rl-q .ic{width:16px;height:16px;color:var(--mut);flex:none}.rl-q input{border:0;flex:1;min-width:0;background:none;padding-left:0}.rl-q:focus-within{outline:3px solid var(--sup);outline-offset:1px}.rl-q input:focus-visible{outline:0}
.rlib .rmode{display:inline-flex;margin:0}.rlib .rmode button{flex:none}
.rl-grp{display:flex;align-items:center;gap:6px}.rl-grp select{min-height:32px}
.rl-fb b{color:var(--acc)}
.rl-filters{display:flex;flex-wrap:wrap;gap:6px 12px;align-items:end;padding:0 16px 10px;border-bottom:1px solid var(--line)}
.rl-filters label{display:grid;gap:2px;font-size:12px;color:var(--mut)}.rl-filters select,.rl-filters input{min-height:32px;max-width:200px;color:var(--ink)}
.rl-sheet-h{display:none}
.rl-table{display:flex;flex-direction:column;min-height:0;flex:1}
.rl-body{overflow:auto;min-height:0;flex:1;padding:0 8px 80px}
body.has-recmini .rl-body{padding-bottom:110px}
.rl-row{display:grid;grid-template-columns:minmax(200px,2.4fr) minmax(0,1.5fr) 128px 56px minmax(70px,110px) 64px;gap:10px;align-items:center;padding:5px 10px;min-height:40px}
.rl-headrow{position:sticky;top:0;z-index:1;font-size:12px;color:var(--mut);border-bottom:1px solid var(--line);min-height:32px;background:var(--bg)}
.rl-sort{border:0;background:none;min-height:28px;padding:0;text-align:left;color:inherit;font-weight:600;display:inline-flex;gap:3px;align-items:center;justify-content:flex-start}.rl-sort .ic{width:12px;height:12px}
.rl-sort[aria-sort=ascending],.rl-sort[aria-sort=descending]{color:var(--ink)}
.rl-headrow .c-len,.rl-row .c-len{justify-self:end;text-align:right}
.rl-item{border-radius:8px;cursor:pointer;content-visibility:auto;contain-intrinsic-size:auto 44px;border-bottom:1px solid color-mix(in srgb,var(--line) 55%,transparent)}
.rl-item:hover{background:var(--card)}.rl-item.cur{background:var(--card);box-shadow:inset 3px 0 0 var(--acc)}
.rl-item:focus-visible{outline:2px solid var(--sup);outline-offset:-2px}
.rl-item.in{padding-left:28px}
.rl-item .c-name{min-width:0;display:grid}.rl-item .rnm{overflow-wrap:anywhere}.rl-item .tname{font-weight:650}
.rl-item .c-ctx{min-width:0}.rl-item .c-ctx .tpills{margin:0}
.rl-item .c-day,.rl-item .c-who{color:var(--mut);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.rl-part{opacity:.8}
.rl-nrs,.rl-hit{color:var(--mut)}.rl-hit .ic{width:12px;height:12px;vertical-align:-2px}
.rl-f{display:inline-flex;line-height:0;margin-right:5px}.rl-f .ic{width:15px;height:15px}.rl-f.ref{color:#1c7ed6}.rl-f.keep{color:#c2255c}.rl-f.fav{color:var(--mut)}.rl-f.fav.mine{color:#d9a400}
.rl-grouprow{display:block;padding:12px 10px 3px;border-bottom:1px solid var(--line)}
.rl-gl{display:flex;flex-wrap:wrap;gap:2px 10px;align-items:baseline;color:inherit;text-decoration:none;border-radius:8px;padding:3px 6px}
a.rl-gl:hover b{text-decoration:underline}.rl-grouprow.cur .rl-gl{background:var(--card);box-shadow:inset 3px 0 0 var(--acc)}
.rl-gl b .ic{width:14px;height:14px;vertical-align:-2px;color:var(--mut)}.rl-gl a{color:inherit}.rl-gl .small{color:var(--mut)}.rl-gtext{font-style:italic;flex-basis:100%}
.rl-more{padding:12px;text-align:center}
.rl-empty{padding:30px 16px;color:var(--mut)}
/* a recording open next to the library (wide screens): the library keeps name, date and length */
#vRec.has-rec .rl-row{grid-template-columns:minmax(0,1fr) 88px 46px}
#vRec.has-rec .rl-row .c-ctx,#vRec.has-rec .rl-row .c-who,#vRec.has-rec .rl-row .c-flags,#vRec.has-rec .rl-part{display:none}
#vRec.has-rec .rl-filters,#vRec.has-rec .rl-grp{display:none}
#vRec.has-rec .rlib.rl-fopen .rl-filters{display:flex}
#vRec.has-rec .rl-q{flex-basis:100%;max-width:none;order:5}
@media (max-width:1100px){
  .rl-row{grid-template-columns:minmax(0,2fr) minmax(0,1.3fr) 92px 48px 52px}
  .rl-row .c-who,.rl-part{display:none}
  .rl-filters{display:none}.rlib.rl-fopen .rl-filters{display:flex}
}
@media (max-width:700px){
  .rl-top{padding:10px 10px 6px;gap:6px}.rl-h{font-size:18px;flex-basis:100%}
  .rl-q{flex:1 1 0;max-width:none;order:3}
  .rlib .rmode{order:5;flex:1 1 100%;display:flex}.rlib .rmode button{flex:1;padding-inline:4px}
  .rl-grp{display:none}.rl-fb{order:4}
  .rl-row .c-flags,.rl-part{display:inline}
  #rNew{order:2;position:absolute;right:10px;top:6px;min-height:34px;padding:0 10px}
  .rl-top{position:relative}
  .rl-headrow{display:none}
  .rl-body{padding:0 4px 90px}
  .rl-row{grid-template-columns:minmax(0,1fr) auto;gap:2px 8px;padding:7px 8px}
  .rl-item .c-name{grid-column:1/-1}.rl-item .c-ctx{display:block;grid-column:1/-1}
  .rl-item .c-day{grid-column:1}.rl-item .c-len{grid-column:2}.rl-item .c-flags{grid-column:1/-1}.rl-item .c-flags:empty{display:none}
  .rl-item .c-who{display:none}
  .rl-item.in{padding-left:14px}
  .rlib .rl-filters{display:none;position:fixed;inset:auto 0 0 0;z-index:60;background:var(--bg);border-top:1px solid var(--line);border-radius:16px 16px 0 0;padding:12px 14px calc(14px + env(safe-area-inset-bottom));box-shadow:0 -8px 30px #0006;max-height:80dvh;overflow:auto}
  .rlib.rl-fopen .rl-filters{display:grid;grid-template-columns:1fr 1fr;gap:10px}
  .rl-filters select,.rl-filters input{max-width:100%;width:100%}
  .rl-sheet-h{display:flex;grid-column:1/-1;justify-content:space-between;align-items:center}
}`;
