// One night, one page (S96 B4). Every evening opens on the afspraak page;
// an evening nobody planned (a losse opname) opens /afspraak/los/{night}:
// the same page with only its Erna blocks (the strip of the evening, its
// recordings, photos and videos, and the kladblok), because nothing was
// planned. From there a lid or invaller puts it on an afspraak of that day
// (Bij een afspraak zetten, a short sheet of only that day's afspraken) or
// makes an afspraak of it. On an afspraak's Erna, a losse opname that was
// added to it (by hand or by the automatic match of a day with one
// afspraak) is one line under its recordings, with Loshalen to undo.
//
// Persona moments (product/W60/README.md): R1 Noor and R2 Bram looking back
// at an evening; R2/R5 Vera the day after, when a file upload missed the
// recorder and landed as a losse opname.
import { t as tr, locale, tn } from './i18n.ts';
import { $, api, app, esc, full, nav, owner, toast, undoToast, menu, type CtxItem } from './core.ts';
import { bandReadonly } from './bandgate.ts';
import { icon } from './icons.ts';
import { eventName } from './firstday.ts';
import { afspraakPath } from './afspraakpure.ts';
import { objectHead, dropObjectHead } from './objectpage.ts';
import { dayRecordings, eveningStrook } from './recordings.ts';
import { albumHtml, mountAlbums, pickFiles } from './media.ts';
import { mountPad } from './kladblok.ts';
import { sessionHref } from './sessionpage.ts';
import { makeAppointment } from './sessies.ts';
import { showGone } from './gone.ts';
import { isGone } from './goneinfo.ts';
import { isoLocal } from './quorum.ts';

export interface NightAfspraak { id: number; kind: string; part: string; start?: string; place?: string; state: string }
export interface MergedNight { id: number; rev: number; day: string; part?: string; recordings: number; takes: number; photos: number; videos: number; pad: number; by: string[] }
export interface NightPage {
  id: number; day: string; part?: string; event?: number; merged_into?: number; archived_at?: number; rev: number;
  key: string; home: number; home_event?: number; home_key: string;
  afspraken: NightAfspraak[]; merged: MergedNight[];
}

/** The page of a losse opname, without a band (core.ts pagePath adds it). */
export const loosePath = (night: number) => '/afspraak/los/' + night;

const fmt = (day: string, o: Intl.DateTimeFormatOptions) => new Date(day + 'T12:00').toLocaleDateString(locale(), o);
const partName = (part?: string) => part === 'middag' ? tr('firstday.afternoon') : part === 'avond' ? tr('firstday.evening') : '';
/** The evening's name, as Opnames names a night without an afspraak (W43): "Avond do 17 dec". */
export function looseName(n: { day: string; part?: string }) {
  const thisYear = n.day.slice(0, 4) === String(new Date().getFullYear());
  const day = fmt(n.day, { weekday: 'short', day: 'numeric', month: 'short', ...(thisYear ? {} : { year: 'numeric' }) });
  return [partName(n.part), day].filter(Boolean).join(' ');
}
/** One afspraak of the sheet: "Repetitie · do 17 dec · avond · Oefenruimte Noord". */
export function afspraakLine(a: NightAfspraak, day: string) {
  return [eventName(a.kind) ?? a.kind, fmt(day, { weekday: 'short', day: 'numeric', month: 'short' }), a.start || partName(a.part).toLowerCase(), a.place].filter(Boolean).join(' · ');
}
/** What a losse opname added to an afspraak holds, as its viewer sees it: "1 opname · 2 foto's". */
export function mergedWhat(m: MergedNight) {
  return [m.recordings ? tn('nightlos.recordings', m.recordings) : '', m.takes ? tn('nightlos.takes', m.takes) : '',
    m.photos ? tn('nightlos.photos', m.photos) : '', m.videos ? tn('nightlos.videos', m.videos) : '',
    m.pad ? tn('nightlos.lines', m.pad) : ''].filter(Boolean).join(' · ');
}

const mayChange = () => full() && !bandReadonly();
let seq = 0;
const root = () => $('vAfspraak');

/** Open the page of losse opname night (main.ts route). A night that is an afspraak's, or was added to one, opens that afspraak's Erna. */
export async function showLooseNight(id: number, following?: () => boolean, open?: (event: number) => Promise<void>) {
  const v = root(), my = ++seq, who = owner();
  if (!app.me || !full()) { dropObjectHead(v); v.innerHTML = `<div class="afwrap"><p class="small">${tr('firstday.login')}</p></div>`; return }
  if (v.dataset.night !== String(id)) v.innerHTML = `<div class="afwrap"><p class="small">${tr('common.loading')}</p></div>`;
  const r = await api<NightPage>('GET', '/api/nights/' + id, undefined, true);
  if (my !== seq || owner() !== who || (following && !following())) return;
  if (!r.ok) {
    delete v.dataset.night;
    if (isGone(r.status)) { showGone('session'); return }
    dropObjectHead(v);
    v.innerHTML = `<div class="afwrap"><p>${tr(r.status === 0 ? 'nightlos.offline' : 'nightlos.failed')}</p><div class="row"><button type="button" data-los="retry">${icon('repeat')} ${tr('uiOpnames.opnieuw')}</button></div></div>`;
    v.querySelector<HTMLButtonElement>('[data-los=retry]')!.onclick = () => void showLooseNight(id, following, open);
    return;
  }
  const n = r.j, ev = n.event || n.home_event;
  if (ev && open) {
    history.replaceState(history.state, '', afspraakPath(ev, 'erna'));
    await open(ev);
    return;
  }
  draw(n);
}

function draw(n: NightPage) {
  const v = root();
  v.dataset.night = String(n.id);
  const name = looseName(n);
  const when = [fmt(n.day, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }), partName(n.part).toLowerCase()].filter(Boolean).join(' · ');
  const acts = mayChange() ? `<div class="row afacts afLosActs">${n.afspraken.length ? `<button type="button" class="sm pri" data-los="merge" aria-haspopup="menu">${icon('calendar')} ${esc(tr('pad.link'))}</button>` : ''}<button type="button" class="sm" data-los="make">${icon('plus')} ${esc(tr('context.newEvent'))}</button></div>` : '';
  v.innerHTML = `<div class="afwrap los" data-kind="los">
    <header class="afhead"><div class="afkind small">${icon('wave')} ${esc(tr('uiAgenda.losseOpname'))}</div>
      <h2>${esc(name)}</h2><p class="small">${esc(when)}</p>${acts}</header>
    <section class="afb af-strook" data-b="strook" hidden></section>
    <div class="afcols" id="afPanel"><div class="afmain">
      <section class="afb af-main" data-b="takes"></section>
      <section class="afb af-main" data-b="album"><h3>${icon('image')} ${esc(tr('onehome.album'))}</h3>${albumHtml(n.key)}</section>
      <section class="afb af-main" data-b="kladblok" id="kladblok"></section>
    </div></div></div>`;
  const wrap = v.querySelector<HTMLElement>('.afwrap')!;
  objectHead(wrap, { back: '/agenda/geweest', backLabel: tr('agenda.past'), title: name, sub: tr('uiAgenda.losseOpname'), more: () => moreItems(n), moreLabel: tr('nightlos.more') });
  document.title = `${tr('uiAgenda.losseOpname')} · ${name} · Akkoord`;
  const slot = (b: string) => v.querySelector<HTMLElement>(`[data-b="${b}"]`)!;
  void eveningStrook(slot('strook'), n.key);
  void drawTakes(slot('takes'), n);
  mountAlbums(slot('album'));
  mountPad(slot('kladblok'), n.key);
  if (location.hash === '#kladblok') requestAnimationFrame(() => slot('kladblok').scrollIntoView({ block: 'start' }));
  wrap.querySelector<HTMLButtonElement>('[data-los=merge]')?.addEventListener('click', e => mergeSheet(n, e.currentTarget as HTMLButtonElement));
  wrap.querySelector<HTMLButtonElement>('[data-los=make]')?.addEventListener('click', () => makeAppointment(n.key, { id: n.id, rev: n.rev }));
}

function moreItems(n: NightPage): CtxItem[] {
  if (!mayChange()) return [];
  return [
    ...(n.afspraken.length ? [{ label: tr('pad.link'), icon: 'calendar', run: () => mergeSheet(n, root().querySelector<HTMLElement>('[data-los=merge]') ?? root()) }] : []),
    { label: tr('context.newEvent'), icon: 'plus', run: () => makeAppointment(n.key, { id: n.id, rev: n.rev }) },
  ];
}

async function drawTakes(el: HTMLElement, n: NightPage) {
  const box = document.createElement('div');
  box.className = 'aftakes';
  el.replaceChildren(box);
  await dayRecordings(box, n.day, undefined, n.id);
  if (!el.isConnected) return;
  if (box.hidden) {
    box.hidden = false;
    box.innerHTML = `<h3>${icon('wave')} ${tr('rail.opnames')}</h3><p class="small">${tr('firstday.noTakes')}</p>`;
  }
  const add = mayChange() && n.day <= isoLocal(new Date());
  el.insertAdjacentHTML('beforeend', `<div class="row"><a class="btn sm" href="${sessionHref(n.key, 'opnames')}">${icon('wave')} ${tr('firstday.allEvening')}</a>${add ? `<a class="btn sm" href="/opnames?dag=${n.day}" data-tip="${esc(tr('firstday.upload'))}">${icon('upload')} ${tr('firstday.add')}</a><button type="button" class="sm" data-los-media>${icon('camera')} ${tr('wrap.photos')}</button>` : ''}</div>`);
  el.querySelector('[data-los-media]')?.addEventListener('click', () => pickFiles(n.key));
}

/** Bij een afspraak zetten: the day's afspraken, one tap each; then that afspraak's Erna, with Ongedaan maken. */
function mergeSheet(n: NightPage, anchor: HTMLElement) {
  const items: CtxItem[] = [{ label: tr('nightlos.sheetTitle') }, ...n.afspraken.map(a => ({
    label: afspraakLine(a, n.day), icon: 'calendar', hint: a.state !== 'bevestigd' ? stateWord(a.state) : undefined,
    run: () => void merge(n, a),
  }))];
  menu(anchor, items, tr('pad.link'), 'start', { sheet: true });
}
const stateWord = (s: string) => s === 'geschrapt' ? tr('firstday.cancelled') : s === 'voorstel' ? tr('firstday.proposal') : s === 'optie' ? tr('firstday.option') : '';

async function merge(n: NightPage, a: NightAfspraak) {
  const who = owner();
  const r = await api<{ rev: number; merged_into?: number }>('POST', `/api/nights/${n.id}/merge`, { event: a.id, base: n.rev }, true);
  if (owner() !== who) return;
  if (!r.ok) { toast(tr(r.status === 409 ? 'nightlos.stale' : r.status === 0 ? 'nightlos.offline' : 'nightlos.failed'), 6000, 'shake'); if (r.status === 409) void showLooseNight(n.id); return }
  dispatchEvent(new Event('akkoord-nights-changed'));
  dispatchEvent(new Event('akkoord-library-changed'));
  const rev = r.j.rev;
  nav(afspraakPath(a.id, 'erna'));
  undoToast(tr('nightlos.merged', { what: (eventName(a.kind) ?? a.kind).toLowerCase() }), async () => {
    const u = await api('POST', `/api/nights/${n.id}/unmerge`, { base: rev }, true);
    if (!u.ok) throw new Error('unmerge');
    dispatchEvent(new Event('akkoord-nights-changed'));
    nav(loosePath(n.id));
  });
}

/** Erna of an afspraak: one line per losse opname added to it, with Loshalen (lid and invaller). */
export async function mergedLines(el: HTMLElement, event: number): Promise<number | undefined> {
  const who = owner();
  const r = await api<NightPage>('GET', `/api/nights/afspraak/${event}`, undefined, true);
  if (!el.isConnected || owner() !== who || !r.ok) return;
  const night = r.j.id || undefined;
  el.replaceChildren(...r.j.merged.map(m => {
    const line = document.createElement('p');
    line.className = 'afmerged small';
    line.dataset.merged = String(m.id);
    const by = m.by.length ? ' ' + tr('nightlos.by', { who: m.by.join(', ') }) : '';
    line.innerHTML = `${icon('wave')} <span>${esc(tr('nightlos.also', { what: mergedWhat(m) || tr('uiAgenda.losseOpname').toLowerCase() }) + by)}</span>${mayChange() ? ` <button type="button" class="sm lnk" data-unmerge="${m.id}">${esc(tr('nightlos.loose'))}</button>` : ''}`;
    line.querySelector<HTMLButtonElement>('[data-unmerge]')?.addEventListener('click', e => void unmerge(m, event, e.currentTarget as HTMLButtonElement));
    return line;
  }));
  el.hidden = !r.j.merged.length;
  return night;
}

async function unmerge(m: MergedNight, event: number, b: HTMLButtonElement) {
  const who = owner();
  b.disabled = true;
  const r = await api<{ rev: number }>('POST', `/api/nights/${m.id}/unmerge`, { base: m.rev }, true);
  if (owner() !== who) return;
  if (!r.ok) { b.disabled = false; toast(tr(r.status === 409 ? 'nightlos.stale' : r.status === 0 ? 'nightlos.offline' : 'nightlos.failed'), 6000, 'shake'); return }
  dispatchEvent(new Event('akkoord-nights-changed'));
  dispatchEvent(new Event('akkoord-library-changed'));
  dispatchEvent(new CustomEvent('akkoord-night-unmerged', { detail: event }));
  const rev = r.j.rev;
  undoToast(tr('nightlos.loosed'), async () => {
    const again = await api('POST', `/api/nights/${m.id}/merge`, { event, base: rev }, true);
    if (!again.ok) throw new Error('merge');
    dispatchEvent(new Event('akkoord-nights-changed'));
    dispatchEvent(new CustomEvent('akkoord-night-unmerged', { detail: event }));
  });
}

export const LOS_CSS = `
#vAfspraak .afwrap.los .afcols{grid-template-columns:minmax(0,1fr);max-width:820px}
#vAfspraak .afLosActs .pri{font-weight:650}
#vAfspraak .afmerged{display:flex;flex-wrap:wrap;align-items:center;gap:6px;margin:8px 0 0;color:var(--mut)}
#vAfspraak .afmerged .ic{width:16px;height:16px}
#vAfspraak .afmerged button{min-height:40px}
`;
