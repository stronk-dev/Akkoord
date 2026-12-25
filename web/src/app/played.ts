import { locale, t as uiText, tn, uiAttribute, uiTable } from './i18n.ts';
import { bandReadonly } from './bandgate.ts';
// Gespeeld: mark a setlist (or a planner event) as played, a small history
// block per song, the "lang niet gespeeld" list filter, and setlist fill
// suggestions. The log itself is a list of frozen snapshots (server side);
// the pure logic lives in playlog.ts and sethints.ts.

import { t as labelText } from './i18n.ts';
import { afspraakPath } from './afspraakpure.ts';
import { fmtSteps } from '../song/chord.ts';
import { formDialog, $, esc, api, app, toast, arm, modal, on, inspector, closeInspector, full } from './core.ts';
import { icon } from './icons.ts';
import { onLive } from './live.ts';
import { isoLocal } from './quorum.ts';
import { songHistory, staleSongs, lastPlayed, playSummary, rhythms, longAgo, changedTransitions, performanceText, unplayed, playedProposal, type PerformanceDetail, type PlayedItem, type Played, type Kind, type SongLite } from './playlog.ts';
import { facts, fillTo, type Candidate, type SongFacts } from './sethints.ts';
import { playQueue, type PRec } from './recplayer.ts';
import { evening, type ReserveMark, type SetReserve } from './reserve.ts';

export interface BandSong extends SongLite { artist: string; key: string }
export interface SetLike { id: number; name: string; date: string; place: string; items: { song?: number; version?: number; break?: boolean; transpose?: number; capo?: number }[]; reserve?: SetReserve }
export interface EventLike { id: number; day: string; kind: Kind; place: string; setlist?: number }

export const KIND_NL: Record<Kind, string> = uiTable(() => ({ optreden: uiText('firstsub.gig'), repetitie: uiText('uiOpnames.repetitie'), studio: uiText('agenda.studio') }));
export const today = () => isoLocal(new Date());
export const fmtDay = (d: string, o: Intl.DateTimeFormatOptions = { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }) =>
  d ? new Date(d + 'T12:00').toLocaleDateString(locale(), o) : '';

// ---------- data: the log, band songs and song bodies (cached) ----------
let log: Played[] | null = null, logP: Promise<Played[]> | null = null;
let songs: BandSong[] | null = null;
const bodies = new Map<number, string>();
const subs: Array<() => void> = [];
/** Called when the log (or the band's songs) changed, so open views can redraw. */
export const onPlayed = (f: () => void) => { subs.push(f) };
const changed = () => { for (const f of subs) f() };
/** Forget the cached log and redraw whoever shows it. */
export const refreshPlayed = () => { log = null; changed() };

export function playedLog(): Promise<Played[]> {
  if (log) return Promise.resolve(log);
  if (!app.me) return Promise.resolve([]);
  return logP ??= api<Played[]>('GET', '/api/played', undefined, true).then(r => { logP = null; if (r.ok) log = r.j; return r.ok ? r.j : [] });
}
export const cachedLog = () => log;
export async function bandSongs(): Promise<BandSong[]> {
  if (songs) return songs;
  const r = await api<BandSong[]>('GET', '/api/songs', undefined, true);
  return r.ok ? (songs = r.j) : [];
}
/** Song texts for stats and fill suggestions, a few requests at a time. */
export async function songBodies(ids: number[]): Promise<Map<number, string>> {
  const need = [...new Set(ids)].filter(id => !bodies.has(id));
  for (let i = 0; i < need.length; i += 6) {
    await Promise.all(need.slice(i, i + 6).map(async id => {
      const r = await api<{ body: string }>('GET', `/api/songs/${id}`, undefined, true);
      if (r.ok) bodies.set(id, r.j.body);
    }));
  }
  return bodies;
}
function initPlayed() {
  on('me', () => { detailDialog()?.close(); log = null; songs = null; bodies.clear() });
  onLive(e => {
    if (e.type !== 'changed') return;
    if (e.topic === 'played') { log = null; changed() }
    // A recording tagged, shared or published can change a night's entry (derived on the server).
    if (e.topic === 'recordings') { log = null; changed(); if (draft?.event && !busy && !detailDialog() && !$('inspB').contains(document.activeElement)) reopen() }
    if (e.topic === 'songs') { songs = null; const id = /\/api\/songs\/(\d+)/.exec(e.path ?? '')?.[1]; if (id) bodies.delete(+id) }
  });
  if (!document.getElementById('playedCss')) document.head.append(Object.assign(document.createElement('style'), { id: 'playedCss', textContent: CSS }));
}

/** Open the stats page (inside Band) without a full reload. */
export function goStats() {
  history.pushState(null, '', '/band/statistiek');
  dispatchEvent(new PopStateEvent('popstate'));
}

// ---------- Gespeeld: a review of what was played (inspector) ----------
// A planner event's entry fills itself from that night's recordings (server:
// store/playednight.go): the songs as tagged, in recorded order, each with its
// take. This panel shows that list; changing it (remove, add, reorder) saves
// at once and marks it "aangepast" until "Terug naar opname". Without an
// event (a setlist, or by hand from Statistiek) it is a small form that is
// saved with Vastleggen, after which it works the same way.
interface Row extends PlayedItem { gone?: boolean }
interface Draft {
  id?: number; rev?: number; day: string; kind: Kind; place: string; note: string; setlist: number; setName: string; event: number;
  rows: Row[]; auto: boolean; recorded: number;
  plan: Row[]; // the setlist's songs, to show what was not played
  skipped: number[]; // songs of the set skipped that night on Podium (S55): not proposed, shown as overgeslagen
  reserve: { song: number; title: string }[]; // the evening's Achter de hand (M44): one tap each, a song played from paper
}
let draft: Draft | null = null, busy = false;

const rowsOf = (items: Played['items']): Row[] => items.map(i => ({ song: i.song, title: i.title, transpose: i.transpose, capo: i.capo, version: i.version, take: i.take, performance: i.performance }));
function fromEntry(e: Played, base: Partial<Draft> = {}): Draft {
  return { plan: [], skipped: [], reserve: [], ...base, id: e.id, rev: e.rev, day: e.day, kind: e.kind, place: e.place, note: e.note, setlist: e.setlist ?? 0,
    setName: e.setlist_name || base.setName || '', event: e.event ?? 0, rows: rowsOf(e.items), auto: !!e.auto, recorded: e.recorded ?? 0 };
}

/** The songs of set id skipped on Podium on day (S55); none when unknown or unreachable. */
async function skipsOf(id: number | undefined, day: string): Promise<number[]> {
  if (!id || !day) return [];
  const r = await api<{ songs: number[] }>('GET', `/api/setlists/${id}/skips?day=${day}`, undefined, true);
  return r.ok ? r.j.songs ?? [] : [];
}

/** The evening's Achter de hand (M44, A2 BC-9): the band's list with this set's own adds and leave-outs, minus the
 *  set's songs; without a set the band's list. A song played from it is logged with one tap (it was "invisible"
 *  to Gespeeld, so "lang niet gespeeld", roestig and the derived status misread it). None for aanhang or offline. */
async function reserveOf(setlist: SetLike | undefined, all: BandSong[]): Promise<{ song: number; title: string }[]> {
  if (!full()) return [];
  const r = await api<{ songs: ReserveMark[] }>('GET', '/api/setlists/reserve', undefined, true);
  if (!r.ok) return [];
  const by = new Map(all.map(s => [s.id, s]));
  return evening(r.j.songs ?? [], setlist ?? { items: [] }, id => by.get(id), (a, b) => a.localeCompare(b, locale())).map(x => ({ song: x.song, title: by.get(x.song)!.title }));
}

/** Open Gespeeld for a planner event, a setlist, an existing entry, or nothing (songs by hand). */
export async function markPlayed(src: { setlist?: SetLike; event?: EventLike; entry?: Played } = {}) {
  if (bandReadonly()) { toast(uiText('uiAgenda.deBandIsAlleenLezen')); return } // read-only band (S47): its entries are hidden; a stray call says why
  const all = await bandSongs();
  const title = (id: number) => all.find(s => s.id === id)?.title;
  let { setlist, event } = src;
  if (src.entry?.event && !event) event = { id: src.entry.event, day: src.entry.day, kind: src.entry.kind, place: src.entry.place, setlist: src.entry.setlist };
  if (event?.setlist && !setlist) { const r = await api<SetLike>('GET', `/api/setlists/${event.setlist}`); if (r.ok) setlist = r.j }
  const plan = (setlist?.items ?? []).flatMap(it => it.song ? [{ song: it.song, transpose: it.transpose, capo: it.capo, version: it.version, title: title(it.song) ?? uiText('setlist.gone') }] : []);
  let entry = src.entry;
  if (event) {
    const r = await api<Played[]>('GET', `/api/played?event=${event.id}`, undefined, true);
    if (!r.ok) { toast(uiText('uiAgenda.hetLogboekIsNietBereikbaar')); return }
    entry = r.j[0];
  }
  const day = entry?.day ?? event?.day ?? (setlist?.date && setlist.date <= today() ? setlist.date : today());
  const [skipped, reserve] = await Promise.all([skipsOf(setlist?.id, day), reserveOf(setlist, all)]);
  const base = { plan, skipped, reserve, setName: setlist?.name ?? '' };
  draft = entry ? fromEntry(entry, base) : {
    ...base, day,
    kind: event?.kind ?? 'optreden', place: event?.place || setlist?.place || '', note: '',
    setlist: setlist?.id ?? 0, event: event?.id ?? 0, auto: false, recorded: 0,
    // Marking a setlist as played starts from the set; an event starts empty (its recording fills it).
    // Songs skipped tonight on Podium are left out (S55); they show under not played.
    rows: event ? [] : playedProposal((setlist?.items ?? []).flatMap(it => it.song && title(it.song) ? [{ song: it.song, title: title(it.song)!, transpose: it.transpose, capo: it.capo, version: it.version }] : []), skipped),
  };
  const b = inspector(uiText('setlist.played'), () => { detailDialog()?.close(); draft = null });
  b.onclick = formClick; b.onchange = formChange; b.oninput = formInput; b.onkeydown = formKey;
  b.onsubmit = ev => { ev.preventDefault(); save() };
  drawForm();
}

/** Saved already (or an event, which saves on the first change): every change is stored at once. */
const live = (d: Draft) => !!d.id || !!d.event;
const trOf = (r: Row) => [r.transpose ? fmtSteps(r.transpose) : '', r.capo !== undefined && r.capo !== null ? (r.capo ? `capo ${r.capo}` : uiText('setlist.noCapo')) : ''].filter(Boolean).join(' · ');
const detailDialog = () => document.querySelector<HTMLDialogElement>('#pfDetail[open]');

function drawForm() {
  const d = draft, b = $('inspB');
  if (!d) return;
  const keep = document.activeElement?.id === 'pfAdd' ? ($('pfAdd') as HTMLInputElement).value : null;
  const notPlayed = unplayed(d.plan, d.rows), proposal = playedProposal(d.plan, d.skipped);
  const takes = d.rows.filter(r => r.take).length;
  const head = d.event
    ? `<p class="pfev">${icon('calendar')} <b>${KIND_NL[d.kind]}</b> <span>${esc([fmtDay(d.day, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }), d.place].filter(Boolean).join(' · '))}</span>${d.setName ? `<span class="small">${uiText('firstday.setlist')} ${d.setlist ? `<a href="/setlijsten/${d.setlist}">${esc(d.setName)}</a>` : esc(d.setName)}</span>` : ''}</p>`
    : `<div class="seg" role="group" aria-label="${uiAttribute('firstday.type')}">${(['optreden', 'repetitie'] as const).map(k => `<button type="button" data-kind="${k}" class="${d.kind === k ? 'on' : ''}" aria-pressed="${d.kind === k}">${KIND_NL[k]}</button>`).join('')}</div>
    <div class="row"><input type="date" name="day" value="${esc(d.day)}" required aria-label="${uiAttribute('setlist.date')}"><input name="place" maxlength="120" value="${esc(d.place)}" placeholder="${uiAttribute('uiAgenda.plaatsBvCafeDeZon')}" aria-label="${uiAttribute('firstday.place')}"></div>
    ${d.setName ? `<p class="small">${uiText('firstday.setlist')} <b>${esc(d.setName)}</b></p>` : ''}`;
  const src = !d.event ? ''
    : d.id && d.auto ? `<p class="pfsrc" data-src="auto">${icon('rec')} <span><b>${uiText('uiLiedjes.uitDeOpname')}</b> <span class="small">${uiText('uiAgenda.volgtDeGetagdeLiedjesVan')}</span></span></p>`
    : d.id && d.recorded ? `<p class="pfsrc" data-src="hand">${icon('pencil')} <span><b>${uiText('uiAgenda.aangepast')}</b> <span class="small">${uiText('uiAgenda.deOpnameHeeft')} ${d.recorded} ${uiText('setlist.song')}${d.recorded === 1 ? '' : 's'}${uiText('uiAgenda.dezeLijstVolgtHemNiet')}</span></span><button type="button" class="sm" data-a="reset">${icon('undo')} ${uiText('uiAgenda.terugNaarOpname')}</button></p>`
    : d.id ? `<p class="pfsrc" data-src="hand">${icon('pencil')} <span><b>${uiText('uiAgenda.handmatig')}</b><span class="small">${uiText('uiAgenda.dezeLijstBlijftStaanAls')}</span></span></p>`
    : `<p class="pfsrc" data-src="none">${icon('mic')} <span class="small">${uiText('uiAgenda.nogGeenGedeeldeOpnameMet')} <a href="/opnames?dag=${esc(d.day)}">${uiText('uiAgenda.opnameToevoegen')}</a>${uiText('uiAgenda.ofZetHieronderZelfWat')}</span></p>`;
  b.innerHTML = `<form class="pform" id="pfForm">
    ${head}${src}
    <div class="pfh"><h3>${uiText('setlist.played')} <span class="small">${d.rows.length} ${uiText('setlist.song')}${d.rows.length === 1 ? '' : 's'}</span></h3>${takes > 1 ? `<button type="button" class="sm" data-a="playall">${icon('play')} ${uiText('firstchannel.play')}</button>` : ''}</div>
    <ol class="pfitems" id="pfItems">${d.rows.map((r, i) => `<li data-i="${i}"${r.song ? '' : ' class="los"'}>
      ${r.take ? `<button type="button" class="sm pfplay" data-a="play" aria-label="${esc(r.title)} ${uiAttribute('uiAgenda.afspelen')}" data-tip="${uiAttribute('uiAgenda.takeVanDezeAvondAfspelen')}">${icon('play')}</button>` : `<span class="pfn" aria-hidden="true">${i + 1}</span>`}
      <span class="pft">${r.take ? `<a href="/opnames/${r.take}">${esc(r.title || uiText('firstday.untitled'))}</a>` : r.song ? `<a href="/liedjes/${r.song}">${esc(r.title || uiText('firstday.untitled'))}</a>` : esc(r.title)}${r.song ? '' : ' <span class="pfbadge">los nummer</span>'}${trOf(r) ? ` <span class="small">${esc(trOf(r))}</span>` : ''}</span>
      <span class="pfact"><button type="button" class="sm" data-a="detail" aria-label="${uiAttribute('uiAgenda.detailsVan')} ${i + 1}. ${esc(r.title)}" data-tip="${uiAttribute('uiAgenda.bandnotitieEnOvergang')}">${icon('pencil')}</button><button type="button" class="sm" data-a="up" aria-label="${uiAttribute('setlist.up')}"${i ? '' : ' disabled'}>${icon('up')}</button><button type="button" class="sm" data-a="dn" aria-label="${uiAttribute('setlist.down')}"${i < d.rows.length - 1 ? '' : ' disabled'}>${icon('down')}</button><button type="button" class="sm" data-a="rm" aria-label="${esc(r.title)} weghalen" data-tip="${uiAttribute('uiAgenda.nietGespeeld')}">${icon('x')}</button></span>
      ${r.song ? '' : `<div class="pfadoptw"><button type="button" class="pfadopt" data-a="adopt" data-tip="${uiAttribute('uiAgenda.eenLiedjeVanDeBand')}">${icon('plus')} ${uiText('uiAgenda.maakErEenLiedjeVan')}</button></div>`}
      ${r.performance ? `<div class="pfObservation">${esc(performanceText(r, d.rows[i+1]))}</div>` : ''}</li>`).join('')}</ol>
    ${d.rows.length ? '' : proposal.length
      // K27 (journey C): without a recording, the set as played in one tap; then take out what was skipped.
      // S55: what was skipped tonight on Podium is already left out.
      ? `<div class="pfasset"><button type="button" class="pri" data-a="asset">${icon('list')} ${uiText('uiAgenda.zoalsDeSetlijst')}</button><span class="small">${proposal.length < d.plan.length ? uiText('uiAgenda.asSetSkipped', { songs: tn('firstday.song', proposal.length) }) : `${uiText('songs.all')} ${notPlayed.length} ${uiText('uiAgenda.liedjesVanDeSetlijstAls')}`}</span></div>`
      : `<p class="small pfempty">${uiText('uiAgenda.nogGeenLiedjesZoekHieronder')}</p>`}
    ${notPlayed.length ? `<ul class="pfitems pfnot" aria-label="${uiAttribute('uiAgenda.nietGespeeldVanDeSetlijst')}">${notPlayed.map(p => `<li data-song="${p.song}" data-plan="${d.plan.indexOf(p)}"><span class="pft">${esc(p.title)}</span><span class="small">${p.song && d.skipped.includes(p.song) ? uiText('uiAgenda.overgeslagen') : uiText('uiAgenda.nietGespeeld2')}</span><button type="button" class="sm" data-a="addplan" aria-label="${esc(p.title)} toch gespeeld" data-tip="${uiAttribute('uiAgenda.tochGespeeld')}">${icon('plus')}</button></li>`).join('')}</ul>` : ''}
    ${reserveHtml(d)}
    <div class="pfadd"><input id="pfAdd" autocomplete="off" maxlength="120" placeholder="${uiAttribute('uiAgenda.liedjeToevoegenZoekOfTyp')}" aria-label="${uiAttribute('songs.addLabel')}" aria-controls="pfSug" aria-autocomplete="list"><div id="pfSug" class="pfsug" role="listbox" hidden></div></div>
    <textarea name="note" maxlength="1000" rows="2" placeholder="${uiAttribute('uiAgenda.notitieBvGeluidWasMatig')}" aria-label="${uiAttribute('firstday.note')}" aria-describedby="pfNoteWho">${esc(d.note)}</textarea>
    <p class="small" id="pfNoteWho">${uiText('whoSees.band')}</p>
    <div class="row">${live(d)
      ? `<button type="button" class="pri" data-a="cancel">${icon('check')} ${labelText('runband.finish')}</button>${d.id && d.rows.length ? `<span class="sp"></span><button type="button" data-a="del" data-tip="${uiAttribute('uiAgenda.dezeAvondNietInHet')}">${uiText('uiAgenda.uitHetLogboek')}</button>` : ''}`
      : `<button class="pri" type="submit">${icon('check')} ${uiText('uiAgenda.vastleggen')}</button><button type="button" data-a="cancel">${uiText('firstsub.cancel')}</button>`}</div>
  </form>`;
  if (keep !== null) { const i = $('pfAdd') as HTMLInputElement; i.value = keep; i.focus(); suggest() }
}

/** Achter de hand in the form (M44): the evening's reserve songs not logged yet, one tap each. */
function reserveHtml(d: Draft): string {
  const logged = new Set(d.rows.flatMap(r => r.song ? [r.song] : []));
  const left = d.reserve.filter(r => !logged.has(r.song));
  if (!left.length) return '';
  return `<div class="pfres"><span class="small"><b>${esc(uiText('reserve.title'))}</b> · ${esc(uiText('reserve.playedHint'))}</span>${left.map(r => `<button type="button" class="sm" data-a="addres" data-song="${r.song}" aria-label="${esc(uiText('reserve.playedAdd', { title: r.title }))}">${icon('plus')} ${esc(r.title)}</button>`).join('')}</div>`;
}

// ---------- adding: band songs, or any title as a los nummer ----------
let sugs: { song: number; title: string }[] = [], sugAt = 0;
function suggest() {
  const i = document.getElementById('pfAdd') as HTMLInputElement | null, box = document.getElementById('pfSug');
  if (!i || !box) return;
  const q = i.value.trim(), ql = q.toLowerCase();
  if (!q) { box.hidden = true; sugs = []; return }
  const fold = (t: string) => t.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '');
  const qf = fold(q);
  const hits = (songs ?? []).filter(s => fold(s.title).includes(qf))
    .sort((a, b) => +!fold(a.title).startsWith(qf) - +!fold(b.title).startsWith(qf) || a.title.localeCompare(b.title, 'nl')).slice(0, 6);
  sugs = hits.map(s => ({ song: s.id, title: s.title }));
  if (!hits.some(s => s.title.trim().toLowerCase() === ql)) sugs.push({ song: 0, title: q });
  sugAt = Math.min(sugAt, sugs.length - 1);
  box.innerHTML = sugs.map((s, k) => `<button type="button" role="option" data-sug="${k}" class="${k === sugAt ? 'on' : ''}" aria-selected="${k === sugAt}">${s.song ? esc(s.title) : `${icon('plus')} ‘${esc(s.title)}${uiText('uiAgenda.toevoegen')} <span class="small">los nummer</span>`}</button>`).join('');
  box.hidden = false;
}
function addRow(r: Row) {
  const d = draft;
  if (!d) return;
  d.rows.push(r);
  sugs = []; sugAt = 0;
  const i = document.getElementById('pfAdd') as HTMLInputElement | null;
  if (i) i.value = '';
  drawForm();
  if (live(d)) persist();
}

function formInput(e: Event) {
  const t = e.target as HTMLInputElement;
  if (!draft) return;
  if (t.id === 'pfAdd') { sugAt = 0; suggest(); return }
  if (t.name === 'day') draft.day = t.value;
  if (t.name === 'place') draft.place = t.value;
  if (t.name === 'note') draft.note = t.value;
}
function formChange(e: Event) {
  const t = e.target as HTMLInputElement, d = draft;
  if (!d || !live(d) || !d.id) return;
  if (t.name === 'note' || t.name === 'day' || t.name === 'place') persist();
}
function formKey(e: KeyboardEvent) {
  const t = e.target as HTMLElement;
  if (t.id !== 'pfAdd' || !sugs.length) return;
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); sugAt = (sugAt + (e.key === 'ArrowDown' ? 1 : sugs.length - 1)) % sugs.length; suggest() }
  else if (e.key === 'Enter') { e.preventDefault(); const s = sugs[sugAt]; if (s) addRow({ song: s.song, title: s.title }) }
  else if (e.key === 'Escape') { e.stopPropagation(); (t as HTMLInputElement).value = ''; suggest() }
}
// A segue describes a pair, not just the first song. Confirm before
// losing that observation, even if the two titles are identical.
async function replaceRows(d: Draft, rows: Row[]) {
  const edges = changedTransitions(d.rows, rows);
  const removal = d.rows.some(r => r.performance && !rows.includes(r));
  if (removal || edges.length) {
    const note = [removal && uiText('uiAgenda.deDetailsVanDitLiedje'),
      edges.length && uiText('uiAgenda.eenOvergangNaarEenAnder')].filter(Boolean).join(' ');
    if (!await modal({ title: uiText('copy.clearDetails'), note, ok: uiText('copy.proceed') })) return false;
  }
  if (draft !== d || busy) return false;
  for (const r of edges) {
    const { note } = r.performance!;
    r.performance = note ? { note } : undefined;
  }
  d.rows = rows;
  return true;
}

function openDetails(d: Draft, i: number) {
  const row = d.rows[i], next = d.rows[i+1], old = row.performance;
  const { dialog, show: showForm } = formDialog('ask');
  dialog.className = 'dlg'; dialog.id = 'pfDetail'; dialog.setAttribute('aria-labelledby', 'pfTitle');
  dialog.innerHTML = `<header><h2 id="pfTitle">${i+1}. ${esc(row.title)}</h2><button type="button" aria-label="${uiAttribute('firstcard.close')}" autofocus>${icon('x')}</button></header>
    <form>
      <label class="dlgf">${uiText('uiAgenda.bandnotitie')}<textarea rows="3" maxlength="300" name="note" placeholder="${uiAttribute('uiAgenda.hoeGingDezeUitvoering')}">${esc(old?.note ?? '')}</textarea></label>
      ${next ? `<label class="dlgf">${uiText('uiAgenda.overgangNaar')} ${esc(next.title)}<select name="segue">
        <option value="">${uiText('uiAgenda.nietIngevuld')}</option><option value="door"${old?.segue === 'door' ? ' selected' : ''}>${uiText('uiAgenda.meteenDoor')}</option>
        <option value="stop"${old?.segue === 'stop' ? ' selected' : ''}>${uiText('uiAgenda.eerstStoppen')}</option></select></label>` : ''}
      <p class="small">${uiText('uiAgenda.zichtbaarVoorDeBandAlleen')}${d.auto ? ` ${uiText('uiAgenda.naOpslaanStaatDeLijst')}` : ''}</p>
      <p role="alert" hidden></p>
      <div class="dlga"><button type="button">${uiText('firstsub.cancel')}</button><button type="submit" class="pri">${live(d) ? uiText('firstday.save') : uiText('setlist.apply')}</button></div>
    </form>`;
  document.body.append(dialog);
  const form = dialog.querySelector('form')!, save = form.querySelector<HTMLButtonElement>('[type=submit]')!;
  const error = form.querySelector<HTMLElement>('[role=alert]')!;
  const close = () => { if (!busy) dialog.close() };
  for (const b of dialog.querySelectorAll<HTMLButtonElement>('[type=button]')) b.onclick = close;
  dialog.oncancel = e => { if (busy) e.preventDefault() };
  dialog.onclose = () => dialog.remove();
  dialog.onkeydown = e => e.stopPropagation();
  form.onsubmit = async ev => {
    ev.preventDefault();
    if (busy || save.disabled || draft !== d) return;
    const values = new FormData(form);
    const note = String(values.get('note')).trim();
    const segue = values.get('segue') || undefined;
    if (note === (old?.note ?? '') && segue === old?.segue) { close(); return }
    const performance = note || segue ? { note, segue } as PerformanceDetail : undefined;
    const rows = d.rows.slice(); rows[i] = { ...row, performance };
    if (live(d)) {
      save.disabled = true;
      form.inert = true;
      const r = await writePlayed({ ...d, rows });
      form.inert = false;
      if (draft !== d || !dialog.open) return;
      if (!r.ok) {
        const stale = r.status === 409 || r.status === 404;
        error.textContent = stale ? uiText('uiAgenda.deAvondIsGewijzigdKopieer') : uiText('uiAgenda.opslaanLukteNietProbeerHet');
        error.hidden = false; error.scrollIntoView({ block: 'nearest' });
        save.disabled = stale;
        if (stale) refreshConflict(d, r.j.current);
        return;
      }
      draft = fromEntry(r.j, d);
      refreshPlayed();
    } else d.rows = rows;
    close(); drawForm();
    document.querySelector<HTMLElement>(`#pfItems [data-i="${i}"] [data-a="detail"]`)?.focus({ preventScroll: true });
  };
  showForm({head:dialog.querySelector('header')!,busy:()=>busy});
}

async function formClick(e: MouseEvent) {
  const t = e.target as HTMLElement, d = draft;
  if (!d) return;
  const k = t.closest<HTMLElement>('[data-kind]');
  if (k) { d.kind = k.dataset.kind as Kind; drawForm(); if (d.id) persist(); return }
  const sg = t.closest<HTMLElement>('[data-sug]');
  if (sg) { const s = sugs[+sg.dataset.sug!]; if (s) addRow({ song: s.song, title: s.title }); return }
  const b = t.closest<HTMLElement>('[data-a]');
  if (!b) return;
  const i = +(b.closest<HTMLElement>('[data-i]')?.dataset.i ?? -1);
  switch (b.dataset.a) {
    case 'detail': if (!busy) openDetails(d, i); break;
    case 'up': case 'dn': {
      const j = i + (b.dataset.a === 'up' ? -1 : 1);
      if (j < 0 || j >= d.rows.length) return;
      const rows = d.rows.slice();
      [rows[i], rows[j]] = [rows[j], rows[i]];
      if (!await replaceRows(d, rows)) return;
      drawForm();
      document.querySelector<HTMLElement>(`#pfItems [data-i="${j}"] [data-a="${b.dataset.a}"]`)?.focus();
      if (live(d)) persist(); break;
    }
    case 'rm':
      if (!await replaceRows(d, d.rows.filter((_, n) => n !== i))) return;
      drawForm(); if (live(d)) persist(); break;
    case 'asset':
      d.rows = playedProposal(d.plan, d.skipped).map(p => ({ ...p }));
      drawForm(); document.querySelector<HTMLElement>('#pfItems li')?.focus();
      if (live(d)) persist(); break;
    case 'addres': {
      const r = d.reserve.find(x => x.song === +b.dataset.song!);
      if (r) addRow({ song: r.song, title: r.title }); break;
    }
    case 'addplan': {
      const p = d.plan[+b.closest<HTMLElement>('[data-plan]')!.dataset.plan!];
      if (p) addRow({ ...p }); break;
    }
    case 'play': case 'playall': playTakes(b.dataset.a === 'play' ? d.rows[i].take! : 0); break;
    case 'adopt': adopt(i, b); break;
    case 'reset':
      if (d.rows.some(r => r.performance)) arm(b, uiText('uiAgenda.ookDeDetailsPerLiedje'), reset);
      else reset();
      break;
    case 'cancel': closeInspector(); break;
    case 'del': arm(b, d.rows.some(r => r.performance) ? uiText('uiAgenda.ookDeDetailsPerLiedje') : uiText('uiAgenda.echtUitHetLogboek'), async () => {
      const r = await api('DELETE', `/api/played/${d.id}?rev=${d.rev}`);
      if (!r.ok && r.status !== 404) { toast(uiText('uiLiedjes.verwijderenLukteNiet'), 5000, 'shake'); return }
      log = null; changed(); toast(uiText('uiAgenda.uitHetLogboekGehaald'));
      if (d.event) reopen(); else closeInspector();
    }); break;
  }
}

/** Play the night's takes in the mini player, from `from` (a take id; 0: the first). */
async function playTakes(from: number) {
  const ids = (draft?.rows ?? []).flatMap(r => r.take ? [r.take] : []);
  const rs = (await Promise.all(ids.map(id => api<PRec>('GET', `/api/recordings/${id}`, undefined, true)))).flatMap(g => g.ok ? [g.j] : []);
  if (!rs.length) { toast(uiText('uiAgenda.dezeTakesKunJeNiet')); return }
  playQueue(rs, Math.max(0, rs.findIndex(r => r.id === from)));
}

/** Read the event's entry again (after a delete or reset) and redraw. */
async function reopen() {
  const d = draft;
  if (!d?.event) return;
  const r = await api<Played[]>('GET', `/api/played?event=${d.event}`, undefined, true);
  if (!r.ok || draft !== d || detailDialog()) return;
  const e = r.j[0];
  draft = e ? fromEntry(e, d) : { ...d, id: undefined, rev: undefined, rows: [], auto: false, recorded: 0 };
  drawForm();
}
async function reset() {
  const d = draft;
  if (!d?.id) return;
  const r = await api<Played>('POST', `/api/played/${d.id}/reset?rev=${d.rev}`);
  if (!r.ok) { toast(uiText('uiAgenda.terugzettenLukteNiet'), 5000, 'shake'); return }
  log = null; changed();
  if (r.status === 204 || draft !== d) { reopen(); return }
  draft = fromEntry(r.j, d); drawForm();
  toast(uiText('uiAgenda.weerUitDeOpname'), 3000, 'nod');
}
async function adopt(i: number, b: HTMLElement) {
  const d = draft, row = d?.rows[i];
  if (!d || !row || row.song) return;
  (b as HTMLButtonElement).disabled = true;
  if (d.id) {
    const r = await api<{ song: number; entry: Played }>('POST', `/api/played/${d.id}/adopt`, { title: row.title });
    if (!r.ok) { toast(uiText('uiAgenda.liedjeMakenLukteNiet'), 5000, 'shake'); (b as HTMLButtonElement).disabled = false; return }
    songs = null; await bandSongs(); log = null; changed();
    if (draft === d) { draft = fromEntry(r.j.entry, d); drawForm() }
  } else {
    const r = await api<{ id: number }>('POST', '/api/songs', { body: `Title: ${row.title}\n` });
    if (!r.ok) { toast(uiText('uiAgenda.liedjeMakenLukteNiet'), 5000, 'shake'); (b as HTMLButtonElement).disabled = false; return }
    songs = null; await bandSongs();
    for (const x of d.rows) if (!x.song && x.title.trim().toLowerCase() === row.title.trim().toLowerCase()) x.song = r.j.id;
    drawForm();
  }
  toast(`‘${row.title}${uiText('uiAgenda.staatNuBijDeLiedjes')}`, 5000, 'nod');
}

function body(d: Draft) {
  return { day: d.day, kind: d.kind, place: d.place, note: d.note, setlist: d.setlist, event: d.event, rev: d.rev,
    reviewed_performance: true,
    items: d.rows.filter(r => !r.gone).map(r => ({ performance: r.performance, ...(r.song ? { song: r.song, transpose: r.transpose ?? 0, capo: r.capo ?? null, ...(r.version ? { version: r.version } : {}) } : { title: r.title }) })) };
}
async function writePlayed(d: Draft) {
  busy = true;
  try {
    return await api<Played & { current?: Played }>(d.id ? 'PUT' : 'POST', d.id ? `/api/played/${d.id}` : '/api/played', body(d));
  } finally { busy = false }
}
function refreshConflict(d: Draft, current?: Played) {
  refreshPlayed();
  if (draft !== d) return;
  if (current) { draft = fromEntry(current, d); drawForm(); return }
  // If the entry was removed, keep any open detail editor available
  // until the user can copy their unsaved text.
  const dialog = detailDialog();
  if (dialog) dialog.addEventListener('close', () => { if (draft === d) closeInspector() });
  else if (d.event) reopen();
  else closeInspector();
}
/** Store the open entry now (a saved entry, or an event's first change). */
async function persist() {
  const d = draft;
  if (!d || busy) return;
  if (!d.rows.length) {
    if (d.id) { // nothing left: the night is not in the log
      const r = await api('DELETE', `/api/played/${d.id}?rev=${d.rev}`);
      if (!r.ok && r.status !== 404) { toast(uiText('uiAgenda.verwijderenLukteNietControleerHet'), 5000, 'shake'); refreshConflict(d); return }
      refreshPlayed();
      if (draft === d) { if (d.event) reopen(); else closeInspector() }
    }
    return;
  }
  if (!d.day) { toast(uiText('uiAgenda.kiesEenDatum'), 4000, 'shake'); return }
  const r = await writePlayed(d);
  if (r.status === 409) { toast(uiText('uiAgenda.iemandAndersHeeftDitIntussen'), 6000, 'shake'); refreshConflict(d, r.j.current); return }
  if (!r.ok) { toast(uiText('firstday.failedSave'), 5000, 'shake'); return }
  log = null; changed();
  if (draft !== d) return;
  draft = fromEntry(r.j, d);
  drawForm();
}
async function save() {
  const d = draft;
  if (!d) return;
  if (live(d)) { closeInspector(); return }
  if (!d.rows.length) { toast(uiText('uiAgenda.voegMinstensEenLiedjeToe'), 4000, 'shake'); return }
  if (!d.day) { toast(uiText('uiAgenda.kiesEenDatum'), 4000, 'shake'); return }
  const r = await api<Played>('POST', '/api/played', body(d));
  if (!r.ok) { toast(uiText('uiAgenda.vastleggenLukteNiet'), 5000, 'shake'); return }
  log = null; closeInspector(); changed();
  toast(uiText('musicMsg.played',{kind:KIND_NL[d.kind],songs:tn('firstday.song',d.rows.length)}), 5000, 'nod');
}

/** Gespeeld zoals de setlijst (K27, journey C): an appointment without a recording logs its set as played in
 *  one tap, from Afronden on its Erna; Gespeeld bijwerken then takes out what was skipped. */
export async function playedAsSet(event: EventLike): Promise<boolean> {
  if (!event.setlist) return false;
  const [set, all] = await Promise.all([api<SetLike>('GET', `/api/setlists/${event.setlist}`, undefined, true), bandSongs()]);
  if (!set.ok) { toast(uiText('uiAgenda.deSetlijstIsNietBereikbaar'), 4000, 'shake'); return false }
  const ids = new Set(all.map(s => s.id)), skipped = await skipsOf(event.setlist, event.day);
  // S55: a song skipped tonight on Podium is not logged as played.
  const left = (set.j.items ?? []).filter(it => it.song && skipped.includes(it.song) && ids.has(it.song));
  const items = (set.j.items ?? []).flatMap(it => it.song && ids.has(it.song) && !skipped.includes(it.song) ? [{ song: it.song, transpose: it.transpose ?? 0, capo: it.capo ?? null, ...(it.version ? { version: it.version } : {}) }] : []);
  if (!items.length) { toast(uiText('uiAgenda.deSetlijstHeeftNogGeen'), 4000); return false }
  const r = await api<Played>('POST', '/api/played', { day: event.day, kind: event.kind, place: event.place ?? '', note: '', setlist: event.setlist, event: event.id, reviewed_performance: true, items });
  if (!r.ok) { toast(uiText('uiAgenda.vastleggenLukteNiet'), 5000, 'shake'); return false }
  log = null; changed();
  const skipNote = left.length ? ` ${uiText('uiAgenda.skippedOnStage', { titles: [...new Set(left.map(it => all.find(s => s.id === it.song)?.title ?? ''))].filter(Boolean).join(', ') })}` : '';
  toast(`${uiText('musicMsg.playedCount',{songs:tn('firstday.song',items.length)})} ${uiText('uiAgenda.zoalsDeSetlijstHaalWeg')}${skipNote}`, 6000, 'nod');
  return true;
}

// ---------- per song (song's Meer panel) ----------
/** Fill `el` with the song's played history. */
export async function playedInto(el: HTMLElement, id: number) {
  el.innerHTML = `<h3>${uiText('setlist.played')}</h3><p class="small">${uiText('firstguide.loading')}</p>`;
  const h = songHistory(await playedLog(), id);
  const total = h.gigs + h.rehearsals;
  el.innerHTML = `<h3>${uiText('setlist.played')}</h3>` + (total ? `
    <p class="pfcount"><b>${total}× gespeeld</b> <span class="small">${[h.gigs ? `${h.gigs}× live` : '', h.rehearsals ? `${h.rehearsals}${uiText('uiAgenda.opRepetitie')}` : ''].filter(Boolean).join(', ')}</span></p>
    <p class="small">${uiText('uiAgenda.laatst')} ${esc([fmtDay(h.last!.day), h.last!.place].filter(Boolean).join(', '))}${h.lastGig && h.lastGig !== h.last ? ` ${uiText('uiAgenda.laatsteOptreden')} ${esc(fmtDay(h.lastGig.day))}` : ''}</p>
    <details class="pfocc"><summary>${uiText('uiAgenda.alleKeren')}</summary><ul>${h.occurrences.map(o => `<li>${o.event?`<a href="${afspraakPath(o.event, 'erna')}#afronden">${esc(fmtDay(o.day))}</a>`:`<span>${esc(fmtDay(o.day))}</span>`} <span class="small">${esc([KIND_NL[o.kind], o.place, o.setlist_name].filter(Boolean).join(' · '))}</span>${o.details.map(s => `<div class="pfObservation">${esc(s)}</div>`).join('')}</li>`).join('')}</ul></details>`
    : `<p class="small">${uiText('uiAgenda.nogNietGespeeldLegDe')}</p>`) +
    `<p><button class="sm" data-stats>${uiText('uiAgenda.statistiekVanDeBand')}</button></p>`;
  el.querySelector<HTMLElement>('[data-stats]')!.onclick = e => { e.stopPropagation(); closeInspector(); goStats() };
}

// ---------- song list: "lang niet gespeeld" ----------
export const STALE_FILTER = 'rust';
// Open choice (U56): three months without a Gespeeld, for the filter and the list's quiet line alike.
export const STALE_MONTHS = 3;
export const staleChip = (filter: string) =>
  `<button class="sm${filter === STALE_FILTER ? ' on' : ''}" data-f="${STALE_FILTER}" aria-pressed="${filter === STALE_FILTER}" data-tip="${uiAttribute('uiAgenda.klaarMaarNooitGespeeldOf')} ${STALE_MONTHS} ${uiAttribute('uiAgenda.maandenOfLangerNietGespeeld')}">${uiText('uiAgenda.langNietGespeeld')}</button>`;
/**
 * The song list for the stale filter (null when another filter is on). The
 * log loads on first use; `redraw` runs once it is there.
 */
export function staleList<S extends BandSong>(filter: string, band: S[], redraw: () => void): { song: S; sub: string }[] | null {
  if (filter !== STALE_FILTER) return null;
  if (!log) { playedLog().then(() => { if (log) redraw() }); return [] }
  return staleSongs(band, log, today(), STALE_MONTHS).map(x => ({ song: x.song, sub: x.last ? `laatst ${fmtDay(x.last, { day: 'numeric', month: 'short', year: 'numeric' })}` : uiText('uiAgenda.nogNooitGespeeld') }));
}

/**
 * The Liedjes rows' quiet line: per song, how often and when last played, and
 * whether that is "lang niet" (STALE_MONTHS). Null until the log is loaded;
 * `redraw` runs once it is there.
 */
let summary: { of: Played[]; rhythms: ReturnType<typeof rhythms>; m: Map<number, { n: number; last: string; stale: boolean }> } | null = null;
export function playedSummary(redraw: () => void) {
  if (!log) { playedLog().then(() => { if (log) redraw() }); return null }
  if (summary?.of !== log) {
    const t = today();
    summary = { of: log, rhythms: rhythms(log), m: new Map([...playSummary(log)].map(([id, x]) => [id, { ...x, stale: longAgo(x.last, t, STALE_MONTHS) }])) };
  }
  return summary.m;
}
/** Read from the same snapshot as the count. No separate fetch per row. */
export function playedRhythm(id: number) {
  return summary && summary.of === log ? summary.rhythms.get(id) ?? summary.rhythms.get(0)! : [];
}

// ---------- setlist helpers ----------
const factsMemo = new Map<string, SongFacts>();
/** Song facts (tuning, capo, tempo, duration) from a text, memoised. */
export function factsOfBody(body: string): SongFacts {
  let f = factsMemo.get(body);
  if (!f) { f = facts(body); if (factsMemo.size > 500) factsMemo.clear(); factsMemo.set(body, f) }
  return f;
}
/** Suggestions to bring a set of `have` seconds up to `minutes`. leave: the evening's Achter de hand songs (W74), never suggested (R2-11). */
export async function suggestFill(minutes: number, onSet: number[], have: number, leave: Set<number> = new Set()): Promise<Candidate[]> {
  const [all, l] = await Promise.all([bandSongs(), playedLog()]);
  const klaar = all.filter(s => s.status === 'klaar');
  const bs = await songBodies(klaar.map(s => s.id));
  const last = lastPlayed(l);
  const cands = klaar.map(s => ({ id: s.id, title: s.title, status: s.status, duration: bs.has(s.id) ? factsOfBody(bs.get(s.id)!).duration : 0, last: last.get(s.id) ?? null }));
  return fillTo(cands, new Set(onSet), minutes * 60 - have, leave);
}

const CSS = `
#rehReview{display:grid;gap:12px;overflow-wrap:anywhere}
#rehReview :is(h3,p){margin:0}
#rehReview .rrExisting{padding:10px 12px;border-radius:10px;background:var(--bg)}
#rehReview summary{font-weight:650;cursor:pointer}
#rehReview ol{padding-inline-start:24px}
.rrChoices{list-style:none;padding:0;margin:0}
.rrChoices li{display:grid;grid-template-columns:minmax(0,1fr) auto;align-items:center;gap:12px;border-bottom:1px solid var(--line);padding:10px 0}
.rrChoices small{display:block;color:var(--mut);margin-top:3px}
.rrChoices select{min-width:88px;min-height:44px}
.rrChoices .small{display:flex;align-items:center;gap:4px}
.rrActions{display:flex;gap:8px;flex-wrap:wrap}
.rrActions button{flex:1 1 auto;min-height:44px}

.pform{display:grid;gap:8px}.pform textarea{border:1px solid var(--field);border-radius:9px;background:var(--bg);padding:6px 10px;resize:vertical}
.pform h3{margin:0}.pform input[name=place]{flex:1}
.pfev{margin:0;display:flex;flex-wrap:wrap;align-items:center;gap:4px 8px}.pfev .ic{width:16px;height:16px;color:var(--acc)}.pfev .small{flex-basis:100%}
.pfsrc{margin:0;display:flex;align-items:center;gap:8px;flex-wrap:wrap;padding:8px 10px;border-radius:10px;background:var(--bg);border:1px solid var(--line)}
.pfsrc>span{flex:1;min-width:12em;display:grid;gap:1px}.pfsrc>.ic{flex:none;width:18px;height:18px;color:var(--mut)}
.pfsrc[data-src=auto]>.ic{color:var(--acc)}.pfsrc[data-src=none]>span{display:block}
.pfh{display:flex;align-items:center;gap:8px;margin-top:6px}.pfh h3{flex:1}
.pfitems{list-style:none;margin:0;padding:0;display:grid;gap:3px}
.pfObservation{flex-basis:100%;font-size:13px;color:var(--mut);overflow-wrap:anywhere;white-space:pre-wrap}
.pfitems .pfObservation{padding:0 6px 6px 38px}
#pfDetail[open]{display:flex;flex-direction:column;overflow:hidden}
#pfDetail header{display:flex;align-items:center;gap:12px;padding:12px 16px;border-bottom:1px solid var(--line);flex:none}
#pfDetail header h2{flex:1;min-width:0;display:block;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
#pfDetail header button{width:44px;height:44px}
#pfDetail form{overflow:auto;overscroll-behavior:contain;overflow-wrap:anywhere}
#pfDetail :is(select,textarea){width:100%;min-width:0;font:inherit;font-weight:400;font-size:16px;color:var(--ink);background:var(--card);border:1px solid var(--field);border-radius:8px;padding:10px}
#pfDetail button,#pfDetail select{min-height:44px}
.pfitems li{display:flex;flex-wrap:wrap;align-items:center;gap:6px;padding:3px 6px;border:1px solid var(--line);border-radius:9px;background:var(--card);min-height:40px}
.pfitems button{min-height:32px;padding:0 6px;flex:none}
.pfn{flex:none;width:32px;text-align:center;font-variant-numeric:tabular-nums;color:var(--mut);font-size:13px}
.pfplay{width:32px;justify-content:center;color:var(--accent-text)}
.pft{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.pft a{color:inherit;display:inline-block;vertical-align:middle;line-height:24px;max-width:100%;overflow:hidden;text-overflow:ellipsis}
.pfbadge{display:inline-block;white-space:nowrap;font-size:11px;border:1px solid var(--line);border-radius:999px;padding:0 6px;color:var(--mut);vertical-align:1px}
.pfact{display:flex;gap:2px;flex:none}
.pfnot li{background:none;border-style:dashed;color:var(--mut)}
.pfres{display:flex;flex-wrap:wrap;align-items:center;gap:6px;padding:8px 10px;border:1px dashed var(--line);border-radius:10px}.pfres>.small{flex:1 0 100%;color:var(--mut)}.pfres button{min-height:40px}
.pfitems li.los .pft{white-space:normal}
/* S57: Maak er een liedje van takes its own line under the title, aligned with it, so the four row
   buttons never squeeze it; on a phone it is a 44 px target. */
.pfadoptw{flex-basis:100%;display:flex;padding-left:32px;margin-top:-4px}
.pfitems .pfadopt{display:inline-flex;align-items:center;gap:4px;border:0;background:none;padding:0 6px;min-height:32px;max-width:100%;font-size:13px;color:var(--accent-text);cursor:pointer;white-space:nowrap}.pfadopt .ic{width:14px;height:14px}
.pfadopt:hover{text-decoration:underline}
.pfempty{margin:0}
.pfasset{display:flex;flex-wrap:wrap;align-items:center;gap:6px 10px}.pfasset .small{flex:1 1 200px}
.pfadd{position:relative}.pfadd input{width:100%}
.pfsug{position:absolute;z-index:5;left:0;right:0;top:calc(100% + 2px);display:grid;background:var(--card);border:1px solid var(--line);border-radius:10px;padding:4px;box-shadow:0 8px 24px rgba(0,0,0,.25)}
.pfsug button{color:var(--ink);justify-content:flex-start;text-align:left;border:0;background:none;min-height:34px;padding:0 8px;border-radius:7px;display:flex;align-items:center;gap:6px}
.pfsug button.on,.pfsug button:hover{background:var(--bg);color:var(--ink)}.pfsug .ic{color:var(--acc)}.pfsug .small{margin-left:auto}
@media(max-width:700px){
  .pfitems button{min-height:36px;min-width:36px}
  .pft{white-space:normal;overflow-wrap:anywhere}
  .pfitems .pfadopt{min-height:44px}.pfadoptw{margin-top:-6px}
}
@media (pointer:coarse){.pfitems .pfadopt{min-height:44px}} /* COH-12: the same targets for a finger at any width */
.pfcount{margin:0}.pfocc ul{margin:6px 0;padding-left:18px}.pfocc li{margin:2px 0}
.litems>li.lhint{background:none;border:0;padding:0 8px 0 44px;font-size:12px;color:var(--mut);gap:10px}
.litems>li.lhint .ic{width:14px;height:14px;color:var(--acc)}
.lfill{display:flex;flex-wrap:wrap;gap:6px;align-items:center;font-size:13px;color:var(--mut)}.lfill input{width:5em;min-height:32px}
.lsugg{display:flex;flex-wrap:wrap;gap:6px;align-items:center;max-width:980px;margin-top:6px}
`;
initPlayed();
