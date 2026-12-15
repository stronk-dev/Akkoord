// Gespeeld: mark a setlist (or a planner event) as played, a small history
// block per song, the "lang niet gespeeld" list filter, and setlist fill
// suggestions. The log itself is a list of frozen snapshots (server side);
// the pure logic lives in playlog.ts and sethints.ts.

import { $, esc, api, app, toast, arm, on, inspector, closeInspector } from './core.ts';
import { icon } from './icons.ts';
import { onLive } from './live.ts';
import { isoLocal } from './quorum.ts';
import { songHistory, staleSongs, lastPlayed, type Played, type Kind, type SongLite } from './playlog.ts';
import { facts, fillTo, type Candidate, type SongFacts } from './sethints.ts';

export interface BandSong extends SongLite { artist: string; key: string }
export interface SetLike { id: number; name: string; date: string; place: string; items: { song?: number; break?: boolean; transpose?: number; capo?: number }[] }
export interface EventLike { id: number; day: string; kind: Kind; place: string; setlist?: number }

export const KIND_NL: Record<Kind, string> = { optreden: 'Optreden', repetitie: 'Repetitie' };
export const today = () => isoLocal(new Date());
export const fmtDay = (d: string, o: Intl.DateTimeFormatOptions = { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }) =>
  d ? new Date(d + 'T12:00').toLocaleDateString('nl-NL', o) : '';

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
  on('me', () => { log = null; songs = null; bodies.clear() });
  onLive(e => {
    if (e.type !== 'changed') return;
    if (e.topic === 'played') { log = null; changed() }
    if (e.topic === 'songs') { songs = null; const id = /\/api\/songs\/(\d+)/.exec(e.path ?? '')?.[1]; if (id) bodies.delete(+id) }
  });
  if (!document.getElementById('playedCss')) document.head.append(Object.assign(document.createElement('style'), { id: 'playedCss', textContent: CSS }));
}

/** Open the stats page (inside Band) without a full reload. */
export function goStats() {
  history.pushState(null, '', '/band/statistiek');
  dispatchEvent(new PopStateEvent('popstate'));
}

// ---------- mark as played (inspector form) ----------
interface Row { song: number; title: string; transpose?: number; capo?: number; encore?: boolean; on: boolean; gone?: boolean }
interface Draft { id?: number; rev?: number; day: string; kind: Kind; place: string; note: string; setlist: number; event: number; rows: Row[] }
let draft: Draft | null = null;

/** Open the "Gespeeld markeren" form for a setlist, a planner event, an existing entry, or nothing (pick songs by hand). */
export async function markPlayed(src: { setlist?: SetLike; event?: EventLike; entry?: Played } = {}) {
  const all = await bandSongs();
  const title = (id: number) => all.find(s => s.id === id)?.title;
  let { setlist, event } = src;
  if (event?.setlist && !setlist) { const r = await api<SetLike>('GET', `/api/setlists/${event.setlist}`); if (r.ok) setlist = r.j }
  const e = src.entry;
  draft = e
    ? { id: e.id, rev: e.rev, day: e.day, kind: e.kind, place: e.place, note: e.note, setlist: e.setlist ?? 0, event: e.event ?? 0,
        rows: e.items.map(i => ({ song: i.song, title: i.title, transpose: i.transpose, capo: i.capo, encore: i.encore, on: true })) }
    : {
        day: event?.day ?? (setlist?.date && setlist.date <= today() ? setlist.date : today()),
        kind: event?.kind ?? 'optreden', place: event?.place || setlist?.place || '', note: '',
        setlist: setlist?.id ?? 0, event: event?.id ?? 0,
        rows: (setlist?.items ?? []).flatMap(it => it.song ? [{ song: it.song, title: title(it.song) ?? 'Verwijderd liedje', transpose: it.transpose, capo: it.capo, on: !!title(it.song), gone: !title(it.song) }] : []),
      };
  const b = inspector(e ? 'Gespeeld aanpassen' : 'Gespeeld markeren', () => { draft = null });
  b.onclick = formClick; b.onchange = formChange; b.oninput = formInput; b.onsubmit = ev => { ev.preventDefault(); savePlayed() };
  drawForm(setlist?.name ?? e?.setlist_name ?? '');
}

function drawForm(setName = $('inspB').dataset.setName ?? '') {
  const d = draft, b = $('inspB');
  if (!d) return;
  b.dataset.setName = setName;
  const n = d.rows.filter(r => r.on).length;
  const tr = (r: Row) => [r.transpose ? (r.transpose > 0 ? '+' : '') + r.transpose : '', r.capo !== undefined ? (r.capo ? `capo ${r.capo}` : 'geen capo') : ''].filter(Boolean).join(' · ');
  const opts = (songs ?? []).slice().sort((a, b) => a.title.localeCompare(b.title, 'nl')).map(s => `<option value="${s.id}">${esc(s.title || 'Naamloos')}</option>`).join('');
  b.innerHTML = `<form class="pform" id="pfForm">
    ${setName ? `<p class="small">Setlijst: <b>${esc(setName)}</b>. Wat je hier vastlegt blijft zo staan, ook als de setlijst of de liedjes later veranderen.</p>` : '<p class="small">Wat je hier vastlegt blijft zo staan, ook als de liedjes later veranderen.</p>'}
    <div class="seg" role="group" aria-label="Soort">${(['optreden', 'repetitie'] as const).map(k => `<button type="button" data-kind="${k}" class="${d.kind === k ? 'on' : ''}" aria-pressed="${d.kind === k}">${KIND_NL[k]}</button>`).join('')}</div>
    <div class="row"><input type="date" name="day" value="${esc(d.day)}" required aria-label="Datum"><input name="place" maxlength="120" value="${esc(d.place)}" placeholder="Plaats, bv. Café de Zon" aria-label="Plaats"></div>
    <textarea name="note" maxlength="1000" rows="2" placeholder="Notitie, bv. geluid was matig" aria-label="Notitie">${esc(d.note)}</textarea>
    <h3>Gespeeld <span class="small">${n} van ${d.rows.length}</span></h3>
    <p class="small">Vink uit wat je oversloeg; schuif als de volgorde anders was.</p>
    <ol class="pfitems" id="pfItems">${d.rows.map((r, i) => `<li data-i="${i}" class="${r.on ? '' : 'off'}">
      <label><input type="checkbox" data-on${r.on ? ' checked' : ''}${r.gone ? ' disabled' : ''}> <span>${esc(r.title || 'Naamloos')}</span>${tr(r) ? ` <span class="small">${esc(tr(r))}</span>` : ''}</label>
      <span class="sp"></span>
      <button type="button" class="sm${r.encore ? ' on' : ''}" data-a="enc" aria-pressed="${!!r.encore}" data-tip="Als toegift gespeeld">Toegift</button>
      <button type="button" class="sm" data-a="up" aria-label="Omhoog">${icon('up')}</button><button type="button" class="sm" data-a="dn" aria-label="Omlaag">${icon('down')}</button>
      ${d.id || !d.setlist ? `<button type="button" class="sm" data-a="rm" aria-label="Weghalen">${icon('x')}</button>` : ''}</li>`).join('') || '<li class="small">Nog geen liedjes. Voeg ze hieronder toe.</li>'}</ol>
    <div class="row"><select id="pfAdd" aria-label="Liedje toevoegen"><option value="">${d.rows.length ? 'Toegift of extra liedje…' : 'Liedje toevoegen…'}</option>${opts}</select></div>
    <div class="row"><button class="pri" type="submit">${icon('check')} Vastleggen</button><button type="button" data-a="cancel">Annuleren</button>
      ${d.id ? '<span class="sp"></span><button type="button" data-a="del">Verwijderen</button>' : ''}</div>
  </form>`;
}
function formInput(e: Event) {
  const t = e.target as HTMLInputElement;
  if (!draft) return;
  if (t.name === 'day') draft.day = t.value;
  if (t.name === 'place') draft.place = t.value;
  if (t.name === 'note') draft.note = t.value;
}
function formChange(e: Event) {
  const t = e.target as HTMLInputElement;
  if (!draft) return;
  if (t.matches('[data-on]')) { draft.rows[+t.closest<HTMLElement>('[data-i]')!.dataset.i!].on = t.checked; drawForm() }
  if (t.id === 'pfAdd' && t.value) {
    const s = songs?.find(x => x.id === +t.value);
    if (s) draft.rows.push({ song: s.id, title: s.title, on: true, encore: draft.rows.length > 0 });
    drawForm();
    $('pfAdd').focus();
  }
}
function formClick(e: MouseEvent) {
  const t = e.target as HTMLElement, d = draft;
  if (!d) return;
  const k = t.closest<HTMLElement>('[data-kind]');
  if (k) { d.kind = k.dataset.kind as Kind; drawForm(); return }
  const b = t.closest<HTMLElement>('[data-a]');
  if (!b) return;
  const i = +(b.closest<HTMLElement>('[data-i]')?.dataset.i ?? -1);
  switch (b.dataset.a) {
    case 'enc': d.rows[i].encore = !d.rows[i].encore; drawForm(); break;
    case 'up': case 'dn': {
      const j = i + (b.dataset.a === 'up' ? -1 : 1);
      if (j < 0 || j >= d.rows.length) return;
      [d.rows[i], d.rows[j]] = [d.rows[j], d.rows[i]]; drawForm();
      document.querySelector<HTMLElement>(`#pfItems [data-i="${j}"] [data-a="${b.dataset.a}"]`)?.focus(); break;
    }
    case 'rm': d.rows.splice(i, 1); drawForm(); break;
    case 'cancel': closeInspector(); break;
    case 'del': arm(b, 'Echt verwijderen?', async () => {
      const r = await api('DELETE', `/api/played/${d.id}`);
      if (!r.ok && r.status !== 404) { toast('Verwijderen lukte niet.', 5000, 'shake'); return }
      log = null; closeInspector(); changed(); toast('Uit het logboek gehaald.');
    }); break;
  }
}
async function savePlayed() {
  const d = draft;
  if (!d) return;
  const items = d.rows.filter(r => r.on && !r.gone).map(r => ({ song: r.song, transpose: r.transpose ?? 0, capo: r.capo ?? null, encore: !!r.encore }));
  if (!items.length) { toast('Vink minstens één liedje aan.', 4000, 'shake'); return }
  if (!d.day) { toast('Kies een datum.', 4000, 'shake'); return }
  const body = { day: d.day, kind: d.kind, place: d.place, note: d.note, setlist: d.setlist, event: d.event, items, rev: d.rev };
  const r = await api<Played>(d.id ? 'PUT' : 'POST', d.id ? `/api/played/${d.id}` : '/api/played', body);
  if (r.status === 409) { toast('Iemand anders heeft dit intussen aangepast. Open het opnieuw.', 6000, 'shake'); log = null; closeInspector(); changed(); return }
  if (!r.ok) { toast('Vastleggen lukte niet.', 5000, 'shake'); return }
  log = null; closeInspector(); changed();
  toast(d.id ? 'Aangepast.' : `${KIND_NL[d.kind]} vastgelegd: ${items.length} liedje${items.length === 1 ? '' : 's'} gespeeld.`, 5000, 'nod');
}

// ---------- per song (song's Meer panel) ----------
/** Fill `el` with the song's played history. */
export async function playedInto(el: HTMLElement, id: number) {
  el.innerHTML = '<h3>Gespeeld</h3><p class="small">Laden…</p>';
  const h = songHistory(await playedLog(), id);
  const total = h.gigs + h.rehearsals;
  el.innerHTML = `<h3>Gespeeld</h3>` + (total ? `
    <p class="pfcount"><b>${total}× gespeeld</b> <span class="small">${[h.gigs ? `${h.gigs}× live` : '', h.rehearsals ? `${h.rehearsals}× op repetitie` : ''].filter(Boolean).join(', ')}</span></p>
    <p class="small">Laatst: ${esc([fmtDay(h.last!.day), h.last!.place].filter(Boolean).join(', '))}${h.lastGig && h.lastGig !== h.last ? ` · laatste optreden ${esc(fmtDay(h.lastGig.day))}` : ''}</p>
    <details class="pfocc"><summary>Alle keren</summary><ul>${h.occurrences.map(o => `<li><span>${esc(fmtDay(o.day))}</span> <span class="small">${esc([KIND_NL[o.kind], o.place, o.setlist_name, o.encore ? 'toegift' : ''].filter(Boolean).join(' · '))}</span></li>`).join('')}</ul></details>`
    : '<p class="small">Nog niet gespeeld. Markeer een setlijst als gespeeld (Setlijsten of Planner).</p>') +
    `<p><button class="sm" data-stats>Statistiek van de band</button></p>`;
  el.querySelector<HTMLElement>('[data-stats]')!.onclick = e => { e.stopPropagation(); closeInspector(); goStats() };
}

// ---------- song list: "lang niet gespeeld" ----------
export const STALE_FILTER = 'rust';
export const STALE_MONTHS = 6;
export const staleChip = (filter: string) =>
  `<button class="sm${filter === STALE_FILTER ? ' on' : ''}" data-f="${STALE_FILTER}" data-tip="Klaar maar nooit gespeeld, of al ${STALE_MONTHS} maanden of langer niet gespeeld; langst geleden bovenaan">Lang niet gespeeld</button>`;
/**
 * The song list for the stale filter (null when another filter is on). The
 * log loads on first use; `redraw` runs once it is there.
 */
export function staleList<S extends BandSong>(filter: string, band: S[], redraw: () => void): { song: S; sub: string }[] | null {
  if (filter !== STALE_FILTER) return null;
  if (!log) { playedLog().then(() => { if (log) redraw() }); return [] }
  return staleSongs(band, log, today(), STALE_MONTHS).map(x => ({ song: x.song, sub: x.last ? `laatst ${fmtDay(x.last, { day: 'numeric', month: 'short', year: 'numeric' })}` : 'nog nooit gespeeld' }));
}

// ---------- setlist helpers ----------
const factsMemo = new Map<string, SongFacts>();
/** Song facts (tuning, capo, tempo, duration) from a text, memoised. */
export function factsOfBody(body: string): SongFacts {
  let f = factsMemo.get(body);
  if (!f) { f = facts(body); if (factsMemo.size > 500) factsMemo.clear(); factsMemo.set(body, f) }
  return f;
}
/** Suggestions to bring a set of `have` seconds up to `minutes`. */
export async function suggestFill(minutes: number, onSet: number[], have: number): Promise<Candidate[]> {
  const [all, l] = await Promise.all([bandSongs(), playedLog()]);
  const klaar = all.filter(s => s.status === 'klaar');
  const bs = await songBodies(klaar.map(s => s.id));
  const last = lastPlayed(l);
  const cands = klaar.map(s => ({ id: s.id, title: s.title, status: s.status, duration: bs.has(s.id) ? factsOfBody(bs.get(s.id)!).duration : 0, last: last.get(s.id) ?? null }));
  return fillTo(cands, new Set(onSet), minutes * 60 - have);
}

const CSS = `
.pform{display:grid;gap:8px}.pform textarea{border:1px solid var(--line);border-radius:9px;background:var(--bg);padding:6px 10px;resize:vertical}
.pform h3{margin:8px 0 0}.pform input[name=place]{flex:1}
.pfitems{list-style:none;margin:0;padding:0;display:grid;gap:3px}
.pfitems li{display:flex;align-items:center;gap:4px;padding:3px 6px;border:1px solid var(--line);border-radius:9px;background:var(--card)}
.pfitems li.off label span{text-decoration:line-through;color:var(--mut)}
.pfitems label{display:flex;align-items:center;gap:6px;min-width:0;flex:0 1 auto}.pfitems label>span:first-of-type{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.pfitems button{min-height:32px;padding:0 6px;flex:none}
.pfitems input[type=checkbox]{flex:none;width:18px;height:18px}
.pfitems label{flex:1}
.pfitems .sp{display:none}
@media(max-width:700px){
  .pfitems button{min-height:36px;min-width:36px}
  .pfitems label>span:first-of-type{overflow-wrap:anywhere;white-space:normal}
  .pfitems li{flex-wrap:wrap;justify-content:flex-end;gap:6px;padding-block:6px}
  .pfitems label{flex-basis:100%}
  .pform .row select{max-width:100%}
}
.pfcount{margin:0}.pfocc ul{margin:6px 0;padding-left:18px}.pfocc li{margin:2px 0}
.litems>li.lhint{background:none;border:0;padding:0 8px 0 44px;font-size:12px;color:var(--mut);gap:10px}
.litems>li.lhint .ic{width:14px;height:14px;color:var(--acc)}
.lfill{display:flex;flex-wrap:wrap;gap:6px;align-items:center;font-size:13px;color:var(--mut)}.lfill input{width:5em;min-height:32px}
.lsugg{display:flex;flex-wrap:wrap;gap:6px;align-items:center;max-width:980px;margin-top:6px}
`;
initPlayed();
