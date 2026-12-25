import { locale, t as uiText, tn, uiAttribute, uiTable } from './i18n.ts';
// Opnames starts per song, with shortcuts to recent sessions and loose pieces.
// Each scope has a bounded server page. Growth lines appear as rows enter view.
// A row (or one of its dots) opens the song's one takes panel: the same as
// Bronnen → Luisteren on the song page (recordings.ts songRecordings).
//
// The data comes from the host (recordings.ts overview()): the recordings the
// member may see, the band's ratings and references. Drawing is pure.

import { icon } from './icons.ts';
import { layout, growthSvg, legendSvg, legendOf, parseQuery, inMonth, songColour, songInk, ORIGIN_NL, type GTake, shapeOf } from './growth.ts';
import { afspraakPath } from './afspraakpure.ts';

export interface OvTake extends GTake { id: number; chapter: string; by: string; origin: string; rating: number }
export interface OvSong { id: number; title: string; status?: string; takes: OvTake[]; last: string }
export interface OvLoose { id: number; name: string; day: string; by: string; duration: number; origin: string; take: boolean; mine: boolean; unread?: boolean; event?: number }
/** An evening's whole recording (the source of its takes). pieces: its chapters (0: not cut yet); edit: this member may cut it. */
export interface OvWhole { id: number; night: string; failed?: boolean; sample?: boolean; name: string; day: string; by: string; duration: number; pieces: number; edit: boolean; mine: boolean; event?: number; shared: boolean; unread?: boolean }
export type OverviewScope = 'songs' | 'whole' | 'loose';
export interface OverviewRequest { q: string; scope: OverviewScope; limit: number; offset: number; current(): boolean }
export interface Overview { counts?: Record<OverviewScope, number>; scope?: OverviewScope; songs: OvSong[]; loose: OvLoose[]; wholes?: OvWhole[]; lid: boolean; /** every recording the member can see (0: Opnames is empty) */ total?: number;
  /** Aanhang: no song list of their own, so the takes shared with them, newest first. */ shared?: { id: number; title: string; day: string }[] }

// Pure (no app core), so it is unit-tested (recsongs.test.ts): its own escape.
const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
const STATUS: Record<string, string> = uiTable(() => ({ suggestie: uiText('songs.stSuggestie'), uitzoeken: uiText('songs.stUitzoeken'), oefenen: uiText('songs.stOefenen'), klaar: uiText('songs.stKlaar') }));
const dayFmt = (d: string, o: Intl.DateTimeFormatOptions = { weekday: 'short', day: 'numeric', month: 'short' }) => d ? new Date(d + 'T12:00').toLocaleDateString(locale(), o) : '';
const clock = (s: number) => { const t = Math.round(s), h = Math.floor(t / 3600), m = Math.floor(t % 3600 / 60), x = String(t % 60).padStart(2, '0'); return h ? `${h}:${String(m).padStart(2, '0')}:${x}` : `${m}:${x}` };
const norm = (s: string) => s.toLocaleLowerCase('nl').normalize('NFD').replace(/[̀-ͯ]/g, '');
const initials = (t: string) => t.split(/\s+/).filter(Boolean).map(w => w[0]).slice(0, 2).join('').toUpperCase() || '?';

/** What a search leaves: the songs, and per song the takes a named month points at. */
export function searchSongs(ov: Overview, q: string): { songs: OvSong[]; hi: Map<number, Set<string>>; month: boolean } {
  const pq = parseQuery(q.trim()), text = norm(pq.text);
  const month = !!(pq.month || pq.year), hi = new Map<number, Set<string>>();
  const songs = ov.songs.filter(s => {
    const words = !text || norm(s.title).includes(text) || s.takes.some(t => norm(t.by).includes(text));
    if (!words) return false;
    if (!month) return true;
    const hit = new Set(s.takes.filter(t => inMonth(t.day, pq)).map(t => t.key));
    if (hit.size) hi.set(s.id, hit);
    return hit.size > 0;
  });
  return { songs, hi, month };
}
/** The take a tap on a song row points at: in a searched month the best rated one of it, else none. */
export function pointAt(s: OvSong, hi?: Set<string>): string {
  if (!hi?.size) return '';
  return [...s.takes].filter(t => hi.has(t.key)).sort((a, b) => b.rating - a.rating || +!!b.ref - +!!a.ref || b.day.localeCompare(a.day))[0]?.key ?? '';
}

/** What a search leaves of a list with a name and a day: words in the name or uploader, a named month. */
function searchRows<T extends { name: string; by: string; day: string }>(rows: T[], q: string): T[] {
  const pq = parseQuery(q.trim()), text = norm(pq.text);
  if (!q.trim()) return rows;
  return rows.filter(r => (!text || norm(r.name).includes(text) || norm(r.by).includes(text)) && (!(pq.month || pq.year) || inMonth(r.day, pq)));
}
/** The whole recordings in order: what this member still has to cut first, then the newest. */
export function wholesInOrder(ws: OvWhole[]): OvWhole[] {
  const todo = (w: OvWhole) => +(w.edit && !w.pieces);
  return [...ws].sort((a, b) => todo(b) - todo(a) || b.day.localeCompare(a.day) || b.id - a.id);
}
const WHOLE_SHOWN = 3;
function wholeHtml(w: OvWhole): string {
  const state = w.pieces ? `<span class="rs-wst">${w.pieces} ${w.pieces === 1 ? 'stuk' : 'stukken'}</span>` : `<span class="rs-wst todo">${uiText('uiOpnames.nogOpTeDelen2')}</span>`;
  const act = w.edit ? `<a class="btn sm${w.pieces ? '' : ' pri'}" href="/opnames/${w.id}/bewerken" data-wedit="${w.id}" data-tip="${w.pieces ? uiText('uiOpnames.deEditorEenKnipVerschuiven') : uiText('uiOpnames.deEditorDeAvondIn')}">${icon(w.pieces ? 'pencil' : 'scissors')} ${w.pieces ? uiText('firstchannel.edit') : uiText('context.split')}</a>` : '';
  // I09: an evening with an appointment has one page (De avond below); Sessie only for a loose evening.
  // The same De avond either way (M74): a column of one width, one icon, whichever page the evening has.
  const session = w.night && !w.event ? `<a class="btn sm" href="/opnames/sessie/${esc(w.night)}" data-session="${w.id}" data-tip="${uiAttribute('uiOpnames.naarDeAvondAlleTakes')}" aria-label="${uiAttribute('uiOpnames.deAvond')}">${icon('calendar')}<span class="lbl"> ${uiText('uiOpnames.deAvond')}</span></a>` : '';
  const eve = w.event ? `<a class="btn sm" href="${afspraakPath(w.event, 'erna')}" data-tip="${uiAttribute('uiOpnames.deAvondWatErGespeeld')}" aria-label="${uiAttribute('uiOpnames.deAvond')}">${icon('calendar')}<span class="lbl"> ${uiText('uiOpnames.deAvond')}</span></a>` : '';
  return `<div class="rs-lrow rs-wrow" data-whole="${w.id}">
      <button class="sm rl-play" data-lplay="${w.id}" aria-label="${uiAttribute('context.play')}" data-tip="${uiAttribute('uiOpnames.deHeleOpnameAfspelen')}">${icon('play')}</button>
      <span class="rs-li"><a class="rs-ln" href="/opnames/${w.id}" data-wopen="${w.id}">${esc(w.name || uiText('firstcard.recording'))}</a> ${state}${w.failed ? ` <span class="rbadge warn" data-work="failed" data-tip="${uiAttribute('uiOpnames.openDeOpnameOmDe')}">${uiText('uiLiedjes.mislukt')}</span>` : ''}${w.sample ? ` <span class="rbadge smpb">${uiText('uiLiedjes.voorbeeld')}</span>` : ''}<span class="small rs-lm">${esc([dayFmt(w.day), w.duration ? clock(w.duration) : '', w.mine ? uiText('uiOpnames.vanJou') : `${uiText('uiAgenda.van')} ${w.by}`, w.shared ? '' : uiText('uiOpnames.alleenJij')].filter(Boolean).join(' · '))}</span>${w.unread ? ` <span class="rbadge new">${uiText('uiLiedjes.nieuw2')}</span>` : ''}</span>
      <span class="rs-la">${act}${session}${eve}</span>
    </div>`;
}
/** Hele opnames: the newest three (what is still to cut first), the rest folded; a search lists every match. */
export function wholesHtml(ov: Overview, q: string): string {
  const all = wholesInOrder(searchRows(ov.wholes ?? [], q));
  if (!all.length) return '';
  const paged = ov.counts || q.trim();
  const shown = paged ? all : all.slice(0, WHOLE_SHOWN), rest = paged ? [] : all.slice(WHOLE_SHOWN);
  const todo = all.filter(w => w.edit && !w.pieces).length;
  return `<section class="rs-sec rs-whole" aria-labelledby="rsWholeH"><h3 id="rsWholeH">${icon('wave')} ${uiText('uiOpnames.heleOpnames')} <span class="small">${ov.counts?.whole ?? all.length}${todo && !ov.counts ? ` · ${todo} ${uiText('uiOpnames.nogOpTeDelen')}` : ''}</span></h3>
    <p class="small rs-lnote">${uiText('uiOpnames.deLangeOpnameVanEen')}</p>
    ${shown.map(wholeHtml).join('')}
    ${rest.length ? `<details class="rs-wmore"><summary class="small">${uiText('songs.all')} ${all.length} ${uiText('uiOpnames.heleOpnames2')}</summary>${rest.map(wholeHtml).join('')}</details>` : ''}</section>`;
}
/** Jams en losse stukken: pieces that belong to no song. Fine as they are; Bij een liedje is optional. */
function looseHtml(ov: Overview, q: string): string {
  const ls = searchRows(ov.loose, q);
  if (!ls.length) return '';
  return `<section class="rs-sec rs-loose" aria-labelledby="rsLooseH"><h3 id="rsLooseH">${icon('note')} ${uiText('uiOpnames.jamsEnLosseStukken')} <span class="small">${ov.counts?.loose ?? ls.length}</span></h3>
    <p class="small rs-lnote">${uiText('uiOpnames.eenJamEenIdeeIets')}</p>
    ${ls.map(l => `<div class="rs-lrow" data-loose="${l.id}">
      <button class="sm rl-play" data-lplay="${l.id}" aria-label="${uiAttribute('context.play')}" data-tip="${uiAttribute('context.play')}">${icon('play')}</button>
      <span class="rs-li"><a class="rs-ln" href="/opnames/${l.id}" data-tip="${uiAttribute('uiOpnames.openenLuisterenReagerenDelen')}">${esc(l.name || uiText('firstcard.recording'))}</a> <span class="small rs-lm">${esc([uiText(l.mine ? 'copy.myOrigin' : 'copy.theirOrigin', {origin: ORIGIN_NL[l.origin] ?? uiText('firstcard.recording'), name: l.by}), dayFmt(l.day), l.duration ? clock(l.duration) : ''].filter(Boolean).join(' · '))}</span>${l.unread ? ` <span class="rbadge new">${uiText('uiLiedjes.nieuw2')}</span>` : ''}</span>
      <span class="rs-la">${l.event ? `<a class="btn sm" href="${afspraakPath(l.event, 'erna')}" data-tip="${uiAttribute('uiOpnames.deAvondWaarDitStuk')}" aria-label="${uiAttribute('uiOpnames.deAvond')}">${icon('calendar')}<span class="lbl"> ${uiText('uiOpnames.deAvond')}</span></a>` : ''}${l.mine && l.take ? `<button class="sm" data-lrename="${l.id}" aria-label="${uiAttribute('uiOpnames.naamWijzigen')} ${esc(l.name)}" data-tip="${uiAttribute('context.rename')}">${icon('pencil')}</button>` : ''}<button class="sm" data-lsong="${l.id}" data-tip="${uiAttribute('uiOpnames.hoortHetTochBijEen')}">${icon('link')} ${uiText('context.linkSong')}</button>${ov.lid && !l.take && l.mine ? `<button class="sm" data-lprop="${l.id}" data-tip="${uiAttribute('uiOpnames.maakErEenSuggestieVan')}">${icon('bulb')} ${uiText('search.proposeHead')}</button>` : ''}</span>
    </div>`).join('')}</section>`;
}

/** The take a song card plays (S54): the band's newest take of it, never the original it is learnt from. */
export function newestTake(s: OvSong): OvTake | undefined {
  return s.takes.filter(t => t.origin !== 'referentie').sort((a, b) => b.day.localeCompare(a.day) || b.id - a.id)[0];
}
/** Per liedje keeps one thing that is not a song: my own evening still to cut (J69), as a to-do above the songs. */
function todoHtml(ov: Overview, q: string): string {
  const todo = wholesInOrder(searchRows(ov.wholes ?? [], q)).filter(w => w.edit && !w.pieces);
  if (!todo.length) return '';
  return `<section class="rs-sec rs-whole rs-todo" aria-label="${uiAttribute('uiOpnames.nogOpTeDelen2')}">${todo.map(wholeHtml).join('')}</section>`;
}
// ---------- Verder werken and Archief (S88, A1 proposal 1G) ----------
// K27 made Opnames per song; the library's session mode, and with it these two lists,
// stopped drawing. They come back here as sections, never as a mode.
/** A library row (reclib.ts LibRow) as far as Verder werken reads it. */
export interface DraftRow { id: number; name: string; day: string; state: string; kind?: string; visibility: string; chapters: number; group: string; take?: boolean; sample?: boolean; archived?: boolean }
/** A night's source on the library page: what of it is not shared yet (filled in only for its uploader and helpers). */
export interface DraftGroup { recordings?: { id: number; unpublished?: number; changed?: number }[] }
/** Something of mine to continue: an upload that broke off, or a cut not (fully) shared. */
export interface OvDraft { id: number; name: string; day: string; state: 'uploading' | 'draft' | 'open'; unpublished: number; changed: number }
/** An archived night this member sees. */
export interface OvArchived { key: string; title: string; by: string; at: number; takes: number }

/**
 * Verder werken from /api/recordings/library?kind=alles&group=sessie&flag=edit (the server lists only
 * sources this member uploaded or helps with). Left out: takes, samples, archived nights, an uncut night
 * (Hele opnames puts it first as Nog op te delen), and home recordings and song tracks, which Per liedje
 * and Jams already list as they are.
 */
export function draftsOf(rows: DraftRow[], groups: Record<string, DraftGroup>): OvDraft[] {
  const out: OvDraft[] = [];
  for (const r of rows) {
    if (r.take || r.sample || r.archived) continue;
    const src = groups[r.group]?.recordings?.find(x => x.id === r.id);
    const unpublished = src?.unpublished ?? 0, changed = src?.changed ?? 0;
    const base = { id: r.id, name: r.name, day: r.day, unpublished, changed };
    if (r.state === 'uploading') out.push({ ...base, state: 'uploading' });
    else if ((r.kind ?? 'session') === 'session') {
      if (unpublished || changed) out.push({ ...base, state: 'open' });
      else if (r.state === 'draft' && r.chapters > 0) out.push({ ...base, state: 'draft' });
    }
  }
  return out.sort((a, b) => b.day.localeCompare(a.day) || b.id - a.id);
}
function draftLine(d: OvDraft): string {
  if (d.state === 'uploading') return uiText('uiOpnames.onderbroken');
  const parts = [d.unpublished ? tn('uiOpnames.draftUnpub', d.unpublished) : '', d.changed ? tn('uiOpnames.draftChanged', d.changed) : ''].filter(Boolean);
  return parts.join(' · ') || uiText('uiOpnames.draftNothing');
}
/** Verder werken (n): folded at the top of Liedjes; nothing unfinished, no section. */
export function draftsHtml(ds: OvDraft[], open = false): string {
  if (!ds.length) return '';
  const rows = ds.map(d => {
    const href = `/opnames/${d.id}${d.state === 'uploading' ? '' : '/bewerken'}`;
    return `<div class="rs-xrow" data-draftrow="${d.id}">
      <span class="rs-li"><a class="rs-ln" href="${href}">${esc(d.name || uiText('firstcard.recording'))}</a> <span class="rs-wst${d.state === 'uploading' ? ' todo' : ''}">${esc(draftLine(d))}</span><span class="small rs-lm">${esc(dayFmt(d.day))}</span></span>
      <span class="rs-la"><a class="btn sm" href="${href}" data-draft="${d.id}">${icon(d.state === 'uploading' ? 'upload' : 'pencil')} ${uiText('uiOpnames.draftGo')}</a></span>
    </div>`;
  }).join('');
  return `<details class="rs-sec rs-drafts" id="rsDrafts"${open ? ' open' : ''}><summary class="rs-h">${icon('pencil')} ${uiText('uiLiedjes.verderWerken')} <span class="rs-n">${ds.length}</span>${icon('down')}</summary>
    <p class="small rs-lnote">${uiText('uiOpnames.draftNote')}</p>${rows}</details>`;
}
/** Archief (n): folded at the foot of Liedjes; open, the nights (null: still loading) with who archived them and Terughalen. */
export function archiveHtml(n: number, open: boolean, list: OvArchived[] | null, more: boolean): string {
  if (!n) return '';
  const rows = !open ? '' : list === null ? `<p class="small pad">${uiText('firstguide.loading')}</p>`
    : !list.length ? `<p class="small pad">${uiText('uiOpnames.nietsInHetArchief')}</p>`
    : list.map(a => {
      const when = a.at ? new Date(a.at).toLocaleDateString(locale(), { day: 'numeric', month: 'short', year: 'numeric' }) : '';
      const meta = [a.by ? uiText('uiOpnames.archivedByOn', { name: a.by, day: when }) : '', a.takes ? tn('uiOpnames.archiveTakes', a.takes) : ''].filter(Boolean).join(' · ');
      return `<div class="rs-xrow" data-archrow="${esc(a.key)}">
        <span class="rs-li"><a class="rs-ln" href="/opnames/sessie/${esc(a.key)}?deel=opnames">${esc(a.title)}</a><span class="small rs-lm">${esc(meta)}</span></span>
        <span class="rs-la"><button type="button" class="sm" data-ounarch="${esc(a.key)}">${icon('undo')} ${uiText('context.restore')}</button></span>
      </div>`;
    }).join('') + (more ? `<p class="small pad"><button type="button" class="sm" data-oarchmore>${uiText('uiOpnames.meerUitHetArchief')}</button></p>` : '');
  return `<section class="rs-sec rs-archive" aria-labelledby="rsArchH"><h3 id="rsArchH"><button type="button" class="rs-archt" aria-expanded="${open}" data-oarch>${icon('archive')} ${uiText('uiOpnames.archiveHead')} <span class="rs-n">${n}</span>${icon('down')}</button></h3>
    <p class="small rs-lnote">${uiText('uiOpnames.avondenDieDeBandNiet')}</p>${rows}</section>`;
}

/** The Liedjes page. width: the room for a row's growth line; phone: rows stack. */
export function songsTabHtml(ov: Overview, q: string, width: number, phone: boolean): string {
  const { songs, hi, month } = searchSongs(ov, q);
  const lw = Math.max(160, Math.min(phone ? width - 24 : 340, width));
  if (ov.scope && ov.scope !== 'songs') {
    return (ov.scope === 'whole' ? wholesHtml(ov, q) : looseHtml(ov, q)) || `<p class="rl-empty">${uiText('uiOpnames.geenOpnamesInDezeSelectie')}</p>`;
  }
  const legend: ReturnType<typeof legendOf> = { shapes: new Set(), ref: false, master: false, fresh: false };
  const rows = songs.map(s => {
    for (const t of s.takes) {
      legend.shapes.add(shapeOf(t.origin));
      legend.ref ||= !!t.ref; legend.master ||= !!t.master; legend.fresh ||= !!t.fresh;
    }
    const fresh = s.takes.some(t => t.fresh), ref = s.takes.find(t => t.ref), master = s.takes.some(t => t.master);
    const st = STATUS[s.status ?? ''], newest = newestTake(s);
    const playLabel = newest ? uiText('uiOpnames.nieuwsteTakeAfspelen', { title: s.title || uiText('firstday.untitled'), day: dayFmt(newest.day) }) : '';
    const play = newest ? `<button type="button" class="rs-play" data-lplay="${newest.id}" style="--song:${songColour(s.id)}" aria-label="${esc(playLabel)}" data-tip="${esc(playLabel)}">${icon('play')}</button>`
      : `<span class="rs-play rs-noplay" style="--song:${songColour(s.id)}" aria-hidden="true">${esc(initials(s.title))}</span>`;
    return `<div class="rs-card" role="listitem">${play}<div class="rs-row" data-song="${s.id}" data-point="${esc(pointAt(s, hi.get(s.id)))}" role="button" tabindex="0" aria-label="${esc(s.title)}: ${s.takes.length} ${s.takes.length === 1 ? 'take' : 'takes'}, laatst ${esc(dayFmt(s.last))}">
      <span class="rs-t"><span class="rs-tt"><b>${esc(s.title || uiText('firstday.untitled'))}</b>${st ? `<span class="rs-st st-${esc(s.status!)}">${esc(st)}</span>` : ''}${fresh ? `<i class="rs-new" title="${uiAttribute('firstday.newPerformance')}"></i>` : ''}</span>
        <span class="small rs-sub">${s.takes.length} ${s.takes.length === 1 ? 'take' : 'takes'} · laatst ${esc(dayFmt(s.last))}${ref ? ` · ${icon('star')} referentie` : ''}${master ? ` · ${icon('flag')} master` : ''}</span></span>
      <span class="rs-gl">${ov.counts ? '' : songLine(s, lw, phone, hi.get(s.id))}</span>
    </div></div>`;
  }).join('');
  const empty = !songs.length && !(ov.counts && (ov.counts.whole || ov.counts.loose)) ? `<div class="rl-empty"><p>${q.trim() ? (month ? uiText('uiOpnames.geenTakesInDieMaand') : uiText('uiOpnames.geenLiedjeMetOpnamesDat')) : `${uiText('uiOpnames.nogGeenTakesBijEen')} <a href="/agenda/geweest">${uiText('uiOpnames.agendaGeweest')}</a>${uiText('uiOpnames.ofVoegEenOpnameToe')} <b>${uiText('firstbook.add')}</b>.`}</p></div>` : '';
  const hint = month && songs.length ? `<p class="small rs-hint">${icon('search')} ${uiText('uiOpnames.gemarkeerdDeTakesUitDie')}</p>` : '';
  // The tab already says Per liedje: no second title, only the legend the growth lines need (J69: no hover-only marks).
  const head = songs.length ? `<div class="rs-songsh">${legendSvg(legend)}</div>` : '';
  // S54: Per liedje lists songs. Whole recordings and jams have their own tabs; only my evening still to cut stays here,
  // and a search shows what else it found (Enter opens the one match).
  const todo = q.trim() ? wholesHtml(ov, q) + looseHtml(ov, q) : todoHtml(ov, q);
  return `${todo ? `<div class="rs-preview">${todo}</div>` : ''}${hint}${head}<div class="rs-rows${phone ? ' phone' : ''}" role="list">${rows}</div>${empty}`;
}

function songLine(s: OvSong, width: number, phone: boolean, hi?: Set<string>): string {
  const lay = layout(s.takes, { width, height: 46, base: 3, step: 1.3, pad: 10, axis: 15 });
  const label = (key: string) => { const t = s.takes.find(x => x.key === key); return t ? esc(`${dayFmt(t.day, { day: 'numeric', month: 'short', year: 'numeric' })} · ${ORIGIN_NL[t.origin] ?? uiText('firstcard.recording')}`) : '' };
  return growthSvg(lay, songInk(s.id), phone ? { hi } : { hi, label: d => label(d.key) });
}

/** Reserve the chart height so loading a line never moves a tap target. */
export function observeSongLines(el: HTMLElement, ov: Overview, q: string, phone: boolean) {
  const { songs, hi } = searchSongs(ov, q);
  const observer = new IntersectionObserver(entries => {
    for (const e of entries) if (e.isIntersecting) {
      observer.unobserve(e.target);
      const row = e.target.closest<HTMLElement>('[data-song]');
      const s = songs.find(x => x.id === Number(row?.dataset.song));
      if (s) e.target.innerHTML = songLine(s, Math.max(160, Math.min(e.target.clientWidth, phone ? el.clientWidth : 340)), phone, hi.get(s.id));
    }
  }, { root: el, rootMargin: '220px' });
  for (const line of el.querySelectorAll('.rs-gl')) observer.observe(line);
  return observer;
}

export const RECSONGS_CSS = `
.rs-drafts>summary{cursor:pointer;list-style:none;min-height:36px}.rs-drafts>summary::-webkit-details-marker{display:none}
.rs-drafts>summary>.ic:last-child{margin-left:auto;color:var(--mut);transition:transform .16s ease}.rs-drafts[open]>summary>.ic:last-child{transform:rotate(180deg)}
.rs-n{font-weight:400;color:var(--mut)}
.rs-archive .rs-lnote::first-letter{text-transform:uppercase}
.rs-xrow .rs-la .btn.sm,.rs-xrow .rs-la .sm{min-height:36px}
.rs-archt{all:unset;box-sizing:border-box;display:flex;align-items:center;gap:6px;width:100%;min-height:36px;cursor:pointer;font:inherit;font-weight:700;color:var(--ink)}
.rs-archt:focus-visible{outline:2px solid var(--sup);outline-offset:2px;border-radius:6px}
.rs-archt>.ic:last-child{margin-left:auto;color:var(--mut);transition:transform .16s ease}.rs-archt[aria-expanded=true]>.ic:last-child{transform:rotate(180deg)}
.rs-xrow{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:8px;align-items:center;padding:6px 0;border-top:1px solid var(--line)}
@media (max-width:640px){.rs-drafts .rs-lnote,.rs-archive .rs-lnote{display:block}.rs-xrow .rs-la .lbl{display:inline}}
#vRec.has-rec .rs-xrow{grid-template-columns:minmax(0,1fr)}#vRec.has-rec .rs-xrow .rs-la{justify-content:flex-start}
.rs-shared{list-style:none;margin:0;padding:0}.rs-srow{display:flex;align-items:center;gap:8px;min-height:44px;padding:6px 8px;border-bottom:1px solid var(--line);color:var(--ink);text-decoration:none}.rs-srow .small{margin-left:auto;color:var(--mut)}
.rs-sec{margin:4px 2px 14px;padding:10px 12px;border:1px solid var(--line);border-radius:12px;background:var(--card);color:var(--ink)}
.rs-sec h3,.rs-h{margin:0;font-size:15px;display:flex;align-items:center;gap:6px;color:var(--ink)}.rs-sec h3 .ic,.rs-h .ic{width:16px;height:16px}.rs-sec h3 .small{color:var(--mut);font-weight:400}
.rs-lnote{margin:2px 0 6px;color:var(--mut)}
.rs-lrow{display:grid;grid-template-columns:30px minmax(0,1fr) auto;gap:8px;align-items:center;padding:6px 0;border-top:1px solid var(--line)}
.rs-li{min-width:0;overflow-wrap:anywhere;color:var(--ink)}.rs-li .small{color:var(--mut)}.rs-lm{display:block}
.rs-ln{color:var(--ink);font-weight:700;text-decoration:none}
@media (max-width:760px),(pointer:coarse){.rs-ln{display:inline-flex;align-items:center;min-height:44px;min-width:44px;max-width:100%;vertical-align:middle}}
.rs-ln:hover{text-decoration:underline}
.rs-la{display:flex;gap:6px;flex-wrap:wrap;justify-content:flex-end}.rs-la .sm,.rs-la .btn{min-height:36px}
.rs-la [data-lrename]{min-width:44px;min-height:44px}
.rs-wrow .rs-ln{text-decoration:underline;text-underline-offset:3px}
@media (max-width:640px){
  .rs-wrow .rs-li{grid-column:2/-1}
  .rs-wrow .rs-la{grid-column:2/-1;justify-content:flex-start}
  .rs-wrow .rs-la .btn{min-height:44px}
}
@media (pointer:coarse){.rs-wrow .rs-la .btn{min-height:44px}} /* COH-12: the same targets for a finger at any width */
.rs-wst{display:inline-block;font-size:11px;font-weight:600;border:1px solid var(--line);border-radius:20px;padding:0 7px;color:var(--mut);vertical-align:1px}
.rs-wst.todo{border-color:var(--warn);color:var(--warn)}
.rs-wmore>summary{cursor:pointer;padding:8px 0 2px;color:var(--sup)}
.rs-hint{margin:2px 6px 8px;color:var(--mut)}.rs-hint .ic{width:13px;height:13px;vertical-align:-2px}
.rs-songsh{display:flex;flex-wrap:wrap;align-items:baseline;gap:2px 14px;margin:6px 6px 2px}
.rs-songsh .gl-legend{margin:0}
.gl-legend{display:flex;flex-wrap:wrap;gap:4px 12px;color:var(--mut)}.gl-legend span{display:inline-flex;gap:4px;align-items:center}.gl-legend svg{flex:none}
.rs-rows{display:grid}
/* A song card (S54): the newest take's play button first, then the row that opens the song's takes. */
.rs-card{display:grid;grid-template-columns:44px minmax(0,1fr);gap:8px;align-items:center;padding-left:4px;border-bottom:1px solid var(--line)}
.rs-play{width:44px;height:44px;min-height:44px;padding:0;border:0;border-radius:50%;display:grid;place-items:center;background:var(--song);color:#fff;cursor:pointer;font-weight:800;font-size:13px}
.rs-play .ic{width:20px;height:20px}
.rs-play:hover{filter:brightness(1.12)}.rs-play:active{transform:scale(.95)}
.rs-play:focus-visible{outline:2px solid var(--sup);outline-offset:2px}
.rs-noplay{cursor:default;width:38px;height:38px;border-radius:9px;margin-left:3px}
.rs-row{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:10px;align-items:center;padding:8px 6px;border-radius:10px;cursor:pointer;min-height:56px;color:var(--ink)}
.rs-row:hover,.rs-row.cur{background:var(--card)}.rs-row.cur{box-shadow:inset 3px 0 0 var(--acc)}
.rs-row:focus-visible{outline:2px solid var(--sup);outline-offset:-2px}
.rs-t{display:grid;gap:1px;min-width:0}.rs-tt{display:flex;align-items:center;gap:6px;flex-wrap:wrap}.rs-tt b{overflow-wrap:anywhere}
.rs-sub{color:var(--mut)}.rs-sub .ic{width:12px;height:12px;vertical-align:-2px}
/* The song's state as words with a small dot in its colour: never a filled pill (the shared .st-* colours paint backgrounds). */
.rs-st{display:inline-flex;align-items:center;gap:4px;font-size:11px;border:1px solid var(--line);border-radius:20px;padding:0 7px;color:var(--mut);background:none!important}
.rs-st::before{content:"";width:7px;height:7px;border-radius:50%;background:var(--mut)}
.rs-st.st-suggestie::before{background:var(--maybe)}.rs-st.st-oefenen::before{background:var(--sup)}.rs-st.st-klaar::before{background:var(--ok)}
.rs-new{width:8px;height:8px;border-radius:50%;background:var(--acc);display:inline-block}
.rs-preview .rs-sec{margin:0 2px;padding:2px 6px;border:0;border-radius:0;background:transparent}
.rs-preview .rs-lnote,.rs-preview .rs-sec h3{display:none}
.rs-preview .rs-lrow{grid-template-columns:44px minmax(0,1fr) auto}
.rs-preview .rl-play{width:44px;min-height:44px}
.rs-preview .rs-la .sm,.rs-preview .rs-la .btn{min-height:44px}
@media (max-width:640px){
  .rs-loose .rs-li,.rs-loose .rs-la{grid-column:2/-1}
  .rs-loose .rs-la{justify-content:flex-start}
  .rs-preview .rs-lm{font-size:12px}
}
.rs-gl{display:block;height:46px;min-width:0}.rs-rows:not(.phone) .rs-gl{width:clamp(160px,24vw,340px)}
.rs-pages{display:flex;align-items:stretch;gap:4px;padding:4px 2px}
.rs-scope{display:flex;align-items:stretch;margin:4px 2px}
.rs-scope button,.rs-pages button{min-height:44px;white-space:normal;line-height:1.2;padding:4px 6px}
.rs-scope button{flex:1;display:grid;place-items:center;gap:2px;font-size:13px}
.rs-pages{align-items:center;justify-content:space-between}
.rs-gl svg{display:block;overflow:visible}
.rs-rows.phone .rs-row{grid-template-columns:minmax(0,1fr);grid-template-areas:"t" "g";row-gap:4px}
/* A phone row is one target: its line shows the takes, the song's own line (once open) picks one. */
.rs-rows.phone .rs-gl{pointer-events:none}
.rs-rows.phone .rs-t{grid-area:t}.rs-rows.phone .rs-gl{grid-area:g}
#vRec.has-rec .rs-row{grid-template-columns:minmax(0,1fr);grid-template-areas:"t" "g";row-gap:4px}
#vRec.has-rec .rs-t{grid-area:t}#vRec.has-rec .rs-gl{grid-area:g;overflow:hidden}
.rs-card>.rs-row{min-width:0}#vRec.has-rec .rs-rows:not(.phone) .rs-gl{width:auto;max-width:100%}
#vRec.has-rec .rs-la .sm,#vRec.has-rec .rs-la .btn{padding:0 8px}
/* A phone keeps the sections short, so the songs stay near: the note folds away, De avond is its icon. */
@media (max-width:640px){.rs-lrow{grid-template-columns:30px minmax(0,1fr) auto}.rs-lnote{display:none}.rs-la .lbl{display:none}.rs-la .btn,.rs-la .sm{padding:0 10px}.rs-la [data-wedit] .lbl,.rs-la [data-lsong] .lbl{display:inline}}
#vRec.has-rec .rs-lrow{grid-template-columns:44px minmax(0,1fr)}#vRec.has-rec .rs-la{grid-column:2;justify-content:flex-start}
/* M72: where a finger's buttons are 44 px (W96: any width with a coarse pointer, and a phone), the play button of Hele opnames
   and Jams en losse stukken gets a 44 px column of its own, so it never covers the name and every row starts its name at one x. */
@media (max-width:700px),(pointer:coarse){.rs-lrow{grid-template-columns:44px minmax(0,1fr) auto}.rs-lrow>.rl-play{width:44px;height:44px}}
`;
