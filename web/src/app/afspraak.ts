import { mountLive } from './broadcast.ts';
import { rehearsalRound } from './prik.ts';
import { beginMark } from './beginhier.ts';
import { eventName, eventState } from './firstday.ts';
import { t as tr, locale, tn } from './i18n.ts';
import { announceButton, gigSheet } from './gigannounce.ts';
// The afspraak page (K47 step 1, UX §4ar): one page per rehearsal or gig,
// `/afspraak/{id}` (under its band, /b/<slug>/afspraak/{id}), in three
// phases: Vóór, De dag, Erna. It shows what exists today and reads only the
// existing endpoints: the day sheet's Kom je? and who comes (planner.ts
// mountKom: the same parts and the same answer call), the setlist, the
// Draaiboek inline, the rehearsal agenda and Wat we nodig hebben (until now
// only under Opnames), the takes of the evening, Afronden and the thread.
// The page writes what it shows (W22, A1 2A): the set is chosen or made in
// its block, the Draaiboek's times are filled in there, and Kom je? carries
// Herinner and Invullen voor a bandmate. Status and moving the date stay in
// the Planner's day sheet (In de Agenda).

import { $, esc, api, app, owner, full, may, nav, toast, type CtxItem } from './core.ts';
import { bandReadonly } from './bandgate.ts';
import { icon } from './icons.ts';
import { appointment, sessionHref, mountChecklist, mountWrapUp, type Appointment } from './sessionpage.ts';
import { mountKom, refreshKom, openKomSheet } from './planner.ts';
import { directAgreement, organiserSet } from './booking.ts';
import { CARD_CSS } from './afspraken.ts';
import { mountBill, mountBillStart, billLabel, BILL_CSS } from './doublebill.ts';
import { bandCard } from './boekbaar.ts';
import { mountDraaiboek, editDetails, type Details } from './draaiboek.ts';
import { pickSetFor } from './setpick.ts';
import { presetInval } from './invaller.ts';
import { showRehearsal, rehearsalPanel, landNote } from './repetitie.ts';
import { rehearsalRooms } from './potrooms.ts';
import { needsSlot, showNeeds } from './needs.ts';
import { roleSummary } from './songroles.ts';
import { dayRecordings, eveningStrook, studioCard } from './recordings.ts';
import { eventTopics } from './overleg.ts';
import { pickFiles, shotButton, albumHtml, mountAlbums } from './media.ts';
import { mountPad } from './kladblok.ts';
import { nightKey } from './mediapure.ts';
import { eventPath } from './destinations.ts';
import { evening, type ReserveMark, type SetReserve } from './reserve.ts';
import { objectHead, dropObjectHead } from './objectpage.ts';
import { onLive } from './live.ts';
import { bandSongs } from './played.ts';
import { isoLocal } from './quorum.ts';
import { dayLines } from './settimes.ts';
import { head as note, stem, finalBar, lines, multiRest, playhead, rehearsalMark, caesura, staffSvg, statusColour, installStaffCss, INK, MUT } from './staff.ts';
import { setSongPath, setPracticePath, agendaTitle, cueLayout, PHASES, phaseOf, blocksFor, sideBlocks, sideOrder, afspraakPath, type Phase, type Block } from './afspraakpure.ts';
import { readyRows, readyDay, type Readiness } from './bandoverzicht.ts';
import { crewButton, crewSummary } from './crew.ts';
import { crewRole } from './firstday.ts';
import { euro } from './potmoney.ts';
import { shareButton } from './delen.ts';
import { learnFromGig, learnFromGigShown, LEARN_GIG_CSS } from './learngig.ts';
import { shareDate } from './groepslink.ts';
import { mergedLines, LOS_CSS } from './afspraaklos.ts';

type Ev = Appointment & { rev?: number; mediated?: number; agreement?: string; agreement_rev?: number; note?: string; details?: Details; setlist_name?: string;
  bill?: { id: number; role: string; with: string; state: string; other?: string; first?: boolean } };
const today = () => isoLocal(new Date());

let ev: Ev | null = null, phase: Phase = 'voor', seq = 0;
const root = () => $('vAfspraak');
const active = () => root()?.classList.contains('active');

export function initAfspraak() {
  const v = document.createElement('div');
  v.className = 'view'; v.id = 'vAfspraak';
  $('vRec').after(v);
  document.head.append(Object.assign(document.createElement('style'), { textContent: CSS + LEARN_GIG_CSS + LOS_CSS }));
  v.addEventListener('click', onClick);
  installStaffCss();
  addEventListener('resize', () => { if (active()) redrawCues?.() });
  setInterval(() => { if (active() && !document.hidden && phase === 'dag') redrawCues?.() }, 30000);
  onLive(e => {
    if (e.type !== 'changed' || !ev || !active()) return;
    if (e.topic === 'planner') void reload();
    if (e.topic === 'rooms') {
      const room=v.querySelector<HTMLElement>('#afRooms');
      if (room && !room.contains(document.activeElement)) void rehearsalRooms(room,ev);
    }
    if (e.topic === 'talk') { const t = v.querySelector<HTMLElement>('[data-b=overleg]'); if (t) void eventTopics(t, ev.id, label(ev)) }
    // A list made, ticked (when shared) or a set edited: the gig's Leerlijst line follows (E91).
    if (e.topic === 'members' || e.topic === 'band' || e.topic === 'setlists') { const l = v.querySelector<HTMLElement>('#afLearn'); if (l && !l.contains(document.activeElement)) void learnFromGig(l, ev) }
  });
  addEventListener('visibilitychange', () => { if (!document.hidden && active() && ev) void reload() });
  // Loshalen (or its Ongedaan maken) on this Erna: its recordings follow (afspraaklos.ts).
  addEventListener('akkoord-night-unmerged', e => {
    const el = v.querySelector<HTMLElement>('[data-b=takes]');
    if (ev && active() && el && (e as CustomEvent<number>).detail === ev.id) void drawTakes(el, ev, nightKey(ev.day, ev.part, ev.id));
  });
}

const fmtDay = (day:string, options:Intl.DateTimeFormatOptions) => new Date(day + 'T12:00').toLocaleDateString(locale(), options);
const label = (e: Ev) => `${eventName(e.kind) ?? e.kind} · ${fmtDay(e.day, { weekday: 'short', day: 'numeric', month: 'short' })}`;

/** Open the page of appointment id (main.ts route). */
export async function showAfspraak(id: number, following?: () => boolean) {
  const v = root(), my = ++seq, who = owner();
  if (!app.me || !full()) { dropObjectHead(v); v.innerHTML = `<div class="afwrap"><p class="small">${tr('firstday.login')}</p></div>`; return }
  if (ev?.id !== id || v.dataset.night) { ev = null; delete v.dataset.night; v.innerHTML = `<div class="afwrap"><p class="small">${tr('common.loading')}</p></div>` }
  const got = await appointment(id) as Ev | undefined;
  if (my !== seq || owner() !== who || (following && !following())) return;
  if (got) beginMark('page'); // Begin hier: Bekijk het draaiboek (startbegin.go)
  if (!got) {
    ev = null; dropObjectHead(v);
    v.innerHTML = `<div class="afwrap"><p>${tr('firstday.gone')}</p><a class="btn" href="/planner">${icon('calendar')} ${tr('firstday.toPlanner')}</a></div>`;
    document.title = tr('firstday.event') + ' · Akkoord';
    return;
  }
  ev = got;
  phase = phaseOf(ev.day, today(), new URLSearchParams(location.search).get('fase'));
  draw();
}

/** A live change: the header and Kom je? follow; the rest keeps its state. */
async function reload() {
  if (!ev) return;
  const id = ev.id, my = ++seq;
  const got = await appointment(id) as Ev | undefined;
  if (my !== seq || !got || !active()) return;
  const changed = JSON.stringify(got.bill ?? null) !== JSON.stringify(ev.bill ?? null) || got.agreement !== ev.agreement || got.start !== ev.start || got.place !== ev.place || got.state !== ev.state || got.day !== ev.day || got.part !== ev.part || got.setlist !== ev.setlist || got.kind !== ev.kind || JSON.stringify(got.details ?? {}) !== JSON.stringify(ev.details ?? {});
  const newCard = got.agreement_rev !== ev.agreement_rev;
  ev = got;
  if (changed) draw(); else {
    head(); void refreshKom();
    if (newCard) loadAgreement();
    // The shared evening's card follows the other band's changes, unless a form in it is open.
    const bill = root().querySelector<HTMLElement>('#afBill');
    if (bill && ev.bill && !bill.querySelector('form')) void mountBill(bill, ev.id, () => void reload());
  }
}

function agreement(e: Ev) {
  if (e.agreement === 'verlopen') return `<p class="small" data-purged>${tr('firstday.expired')}</p>`;
  if (e.agreement === 'verwijderd') return `<p class="small" data-deleted>${tr('firstday.removedBy')}</p>`;
  if (e.agreement === 'reserve') return `<p class="small">${tr('firstday.reserveList')}</p>`;
  if (e.agreement === 'wacht') return `<p class="small">${tr('firstday.register')}</p>`;
  const open = root().querySelector('#afAgreement[open]') || new URLSearchParams(location.search).has('afspraken');
  if (e.agreement === 'direct' && may('beheer')) return `<details id="afAgreement"${open ? ' open' : ''}>
    <summary>${tr('booking.title')}</summary><div data-direct>${tr('common.loading')}</div></details>`;
  if (e.agreement !== 'kaart') return '';
  return `<details id="afAgreement"${open ? ' open' : ''}><summary>${tr('firstday.agreements')}</summary>
    <div data-cardbox="${e.mediated}"><p class="small">${tr('common.loading')}</p></div></details>`;
}

/** A lid's own upcoming gig without a shared evening may become one (E80). */
const startable = (e: Ev) => e.kind === 'optreden' && e.state !== 'geschrapt' && e.day >= today() && may('beheer') && !e.mediated;

function loadAgreement() {
  const direct = root().querySelector<HTMLElement>('#afAgreement[open] [data-direct]');
  if (direct && ev) void directAgreement(direct, ev.id, ev.agreement_rev);
  const box = root().querySelector<HTMLElement>('#afAgreement[open] [data-cardbox]');
  if (box && ev?.mediated) void bandCard(box, ev.mediated, reload);
}

function head() {
  const v = root(), e = ev!;
  const time = [e.start, e.details?.set_end].filter(Boolean).join('–');
  const when = [fmtDay(e.day, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }), time || (e.part === 'middag' ? tr('agenda.afternoon') : tr('agenda.evening')), e.place].filter(Boolean).join(' · ');
  const state = e.state && e.state !== 'bevestigd' ? e.state === 'geschrapt' ? tr('firstday.cancel') : eventState(e.state) : '';
  const h = v.querySelector<HTMLElement>('.afhead');
  const announce = announceButton(e), together = billLabel(e.bill);
  if (h) h.innerHTML = `<div class="afkind small">${icon('calendar')} ${esc(eventName(e.kind) ?? e.kind)}${state ? ` · <span class="afst st-${esc(e.state)}">${esc(state)}</span>` : ''}${together ? ` · <span data-together>${esc(together)}</span>` : ''}</div>
    <h2>${esc(e.place || eventName(e.kind) || tr('firstday.event'))}</h2><p class="small">${esc(when)}</p>
    <div class="row afacts">${shareButton('data-a="delen"')}${announce}<a class="btn sm" href="${eventPath(e.day, e.id)}" data-tip="${esc(tr('firstday.manageEvent'))}">${icon('calendar')} ${tr('firstday.inPlanner')}</a></div>`;
  h?.querySelector('[data-a=announce]')?.addEventListener('click', () => gigSheet(e.id));
  const wrap = v.querySelector<HTMLElement>('.afwrap');
  if (wrap) objectHead(wrap, {
    // Back returns where you came from (objectHead); opened cold (a notice, a group link), the list the date lives in.
    back: e.day < today() ? '/agenda/geweest' : '/agenda', backLabel: tr('firstday.planner'), title: label(e),
    sub: [time, e.place, state].filter(Boolean).join(' · '),
    // Delen sits beside ⋯ unless the gig's Laten weten has that place; then it heads the sheet (2 taps).
    tool: announce ? { icon: e.day < today() ? 'users' : 'megaphone', label: e.day < today() ? tr('firstday.went') : tr('firstday.notify'),
      run: () => void gigSheet(e.id) } : { icon: 'share', label: shareLabel(e), tip: tr('delen.tip'), run: () => void share() },
    more: () => moreItems(), moreLabel: tr('firstday.moreEvent'),
  });
  wrap?.querySelector('.objhead .objtool')?.toggleAttribute('data-share', !announce);
  document.title = `${label(e)} · Akkoord`;
}

function moreItems(): CtxItem[] {
  const e = ev!;
  return [
    { label: tr('firstday.inPlanner'), hint: tr('firstday.manageEvent'), icon: 'calendar', run: () => nav(eventPath(e.day, e.id)) },
    { label: shareLabel(e), hint: tr('delen.tip'), icon: 'share', run: () => void share() },
    { label: tr('rail.overleg'), icon: 'chat', run: () => root().querySelector('[data-b=overleg]')?.scrollIntoView({ block: 'start', behavior: 'smooth' }) },
  ];
}

type SetBeat = { song?: number; seconds: number };
let redrawCues: (() => void) | undefined;

/** The strip reads only the Draaiboek's running order, not the song sheets.
 *  Erna has no Draaiboek, so read the set's item ids with equal spacing. */
async function setBeats(id: number) {
  const r = await api<{ items: { song?: number; version?: number; break?: boolean }[]; version_names?: Record<number, string> }>('GET', `/api/setlists/${id}`, undefined, true);
  return r.ok ? r.j.items.map(i => ({ song: i.song, seconds: 1 })) : [];
}

function draw() {
  const v = root(), e = ev!;
  const blocks = blocksFor(e.kind, phase, e.state);
  // A link from the group chat (?kom=1, E11) puts Kom je? on top in every phase.
  // Komend's *mist: drums* (?mist=<roles whose player cannot>, W23) too: Herinner for who has not answered, and
  // Invaller zoeken opened on those parts.
  const q = new URLSearchParams(location.search), mist = q.has('mist');
  if ((q.has('kom') || mist) && blocks.includes('kom')) blocks.unshift(...blocks.splice(blocks.indexOf('kom'), 1));
  if (mist && blocks.includes('kom') && mistShown !== e.id) {
    mistShown = e.id;
    const roles = (q.get('mist') ?? '').split(',').filter(Boolean);
    if (roles.length) presetInval(e.id, roles);
    requestAnimationFrame(() => slot('kom')?.scrollIntoView({ block: 'start' }));
  }
  const side = sideBlocks(e.kind);
  // The avondstrook spans the page, above both columns (K27 step 2).
  // Side blocks carry their phone order as --o: at a desk the side column keeps its DOM order (sideOrder).
  const order = (b: Block) => ` style="${b==='afronden'?'--wrap-order':side.includes(b)?'--o':'order'}:${blocks.indexOf(b)}"`;
  const sec = (b: Block, inner = '') => `<section class="afb ${side.includes(b) ? 'af-side' : 'af-main'}" data-b="${b}"${order(b)}>${inner}</section>`;
  const main = blocks.filter(b => !side.includes(b) && b !== 'strook' && b !== 'afronden'), aside = sideOrder(blocks, side);
  // A phase with nothing for the main column reads as one column.
  v.innerHTML = `<div class="afwrap${main.length ? '' : ' one'}" data-kind="${esc(e.kind)}">
    <header class="afhead"></header>
    <div class="row bc-event" hidden></div>
    ${agreement(e)}
    ${e.bill ? `<section id="afBill"></section>` : startable(e) ? `<div id="afBillStart" hidden></div>` : ''}
    ${e.state === 'geschrapt' ? `<p class="afgone">${icon('x')} ${esc(tr('firstday.cancelEvent', { kind:eventName(e.kind).toLowerCase() }))}</p>` : ''}
    <div class="afphase" role="tablist" aria-label="${esc(tr('firstday.phase'))}">${PHASES.map(p => `<button type="button" role="tab" id="afT-${p}" data-fase="${p}" aria-selected="${p === phase}" aria-controls="afPanel"${p === phase ? '' : ' tabindex="-1"'}>${tr(p === 'voor' ? 'firstday.before' : p === 'dag' ? 'firstday.day' : 'firstday.after')}</button>`).join('')}</div>
    ${e.kind === 'optreden' && e.state !== 'geschrapt' ? `<div class="afcues" hidden></div>` : ''}
    ${e.kind === 'optreden' && e.state === 'bevestigd' && phase === 'erna' && e.day <= today() && e.setlist && may('beheer') ?
      `<details id="afOrganiserSet"><summary>${tr('booking.set')}</summary><div>${tr('common.loading')}</div></details>` : ''}
    ${blocks.includes('strook') ? `<section class="afb af-strook" data-b="strook" hidden></section>` : ''}
    <div class="afcols" id="afPanel" role="tabpanel" aria-labelledby="afT-${phase}">
      ${blocks.includes('afronden')?sec('afronden'):''}
      <div class="afmain">${main.map(b => sec(b)).join('')}</div>
      <div class="afside">${aside.map(b => sec(b)).join('')}</div>
    </div></div>`;
  head();
  void mountLive(v.querySelector<HTMLElement>('.bc-event')!,e);
  v.querySelector('#afAgreement')?.addEventListener('toggle', loadAgreement);
  const bill = v.querySelector<HTMLElement>('#afBill'), billStart = v.querySelector<HTMLElement>('#afBillStart');
  if (bill) {
    void mountBill(bill, e.id, () => void reload()).then(() => {
      if (new URLSearchParams(location.search).has('afspraken') && bill.isConnected) bill.scrollIntoView({ block: 'start' });
    });
  }
  if (billStart) void mountBillStart(billStart, e.id, () => void showAfspraak(e.id));
  const exportSet = v.querySelector<HTMLDetailsElement>('#afOrganiserSet');
  exportSet?.addEventListener('toggle', () => {
    if (exportSet.open) void organiserSet(exportSet.querySelector('div')!, e.id);
  });
  const slot = (b: Block) => v.querySelector<HTMLElement>(`[data-b="${b}"]`);
  const key = nightKey(e.day, e.part, e.id);
  const beforeNeeds: Promise<unknown>[] = [];
  let sheet: ReturnType<typeof mountDraaiboek> | undefined;
  let takes: ReturnType<typeof drawTakes> | undefined;
  for (const b of blocks) {
    const el = slot(b)!;
    if (b === 'kom') beforeNeeds.push(mountKom(el, e.id, e.day));
    if (b === 'klaar') void drawReady(el, e);
    if (b === 'podium') void drawPodium(el, e);
    if (b === 'crew') void drawCrew(el, e);
    if (b === 'geld') void drawGeld(el, e);
    if (b === 'draaiboek') sheet = mountDraaiboek(el, { ...e, start: e.start ?? '', place: e.place ?? '', note: e.note ?? '' }, writable(e) ? () => fillTimes(e) : undefined);
    if (b === 'set') void drawSet(el, e);
    if (b === 'agenda') {
      el.innerHTML = `<h3>${icon('list')} ${agendaTitle(phase)}</h3>`;
      const panel = rehearsalPanel();
      el.append(panel); panel.classList.add('active');
      beforeNeeds.push(showRehearsal(e.id).then(() => {
        // Erna: the summary (what was done, Doorschuiven) opens by itself.
        const sum = panel.querySelector<HTMLDetailsElement>('#rSum');
        if (phase === 'erna' && sum && el.contains(panel)) sum.open = true;
        // A rehearsal note found in search (/afspraak/5#n12, W38): that note in view, marked until the next tap.
        const n = /^#n(\d+)$/.exec(location.hash)?.[1];
        const li = n ? panel.querySelector<HTMLElement>(`li[data-note="${n}"]`) : null;
        if (li && el.contains(panel)) {
          for (let d = li.closest('details'); d; d = d.parentElement?.closest('details') ?? null) d.open = true;
          landNote(+n!); li.setAttribute('data-landed', ''); // repetitie.ts keeps it through redraws
          requestAnimationFrame(() => li.scrollIntoView({ block: 'center' }));
        }
      }));
    }
    if (b === 'needs') {
      el.innerHTML = (e.kind==='repetitie' && may('oefenruimte') ? '<div id="afRooms"></div>' : '') + needsSlot(e.id);
      const rooms = el.querySelector<HTMLElement>('#afRooms');
      const needs = el.querySelector<HTMLElement>('.ndBox')!;
      if (rooms) beforeNeeds.push(rehearsalRooms(rooms, e));
      beforeNeeds.push(showNeeds(needs));
      // The room bookings and their equipment can push the list below
      // the viewport. Land once, after those blocks have their height.
      if (location.hash === '#needs') void Promise.allSettled(beforeNeeds).then(() => {
        if (active() && needs.isConnected && location.hash === '#needs') needs.scrollIntoView({ block: 'start' });
      });
    }
    if (b === 'opnemen' && bandReadonly()) el.hidden = true; // read-only band (S47): nothing to record or add; the takes block below still plays
    else if (b === 'opnemen') el.innerHTML = `<h3>${icon('mic')} ${tr('firstday.record')}</h3><p class="small">${tr('firstday.recordTip')}</p>
      <div class="row"><a class="btn sm pri" href="/opnames?dag=${e.day}&amp;event=${e.id}&amp;microfoon=1">${icon('mic')} ${tr('firstday.record')}</a>${shotButton(key, true)}<a class="btn sm" href="/opnames?dag=${e.day}&amp;event=${e.id}" data-tip="${esc(tr('firstday.upload'))}">${icon('upload')} ${tr('firstday.add')}</a></div>`;
    if (b === 'strook') { el.hidden = true; void eveningStrook(el, key, +(new URLSearchParams(location.search).get('take') ?? 0)) }
    if (b === 'studio') void studioCard(el, e.day, e.id);
    // The album draws its own head (name, count, Toevoegen): no second one above it.
    if (b === 'album') { el.innerHTML = albumHtml(key); mountAlbums(el) }
    if (b === 'takes') takes = drawTakes(el, e, key);
    if (b === 'afronden') {
      el.id = 'afronden';
      el.innerHTML=`<div class="afreview"><div class="afcontext">${esc([label(e),e.place].filter(Boolean).join(' · '))} <a class="btn sm" href="#kladblok" data-pad-jump>${icon('pad')} ${esc(tr('pad.title'))}</a></div><div class="afcheck"></div></div>`;
      el.querySelector('[data-pad-jump]')?.addEventListener('click', ev0 => { ev0.preventDefault(); root().querySelector('#kladblok')?.scrollIntoView({ block: 'start', behavior: 'smooth' }) });
      mountChecklist(el.querySelector<HTMLElement>('.afcheck')!, key);
      mountWrapUp(el, e);
      if (location.hash === '#afronden') requestAnimationFrame(() => el.scrollIntoView({ block: 'start' }));
    }
    if (b === 'kladblok') {
      el.id = 'kladblok';
      mountPad(el, key);
      if (location.hash === '#kladblok') requestAnimationFrame(() => el.scrollIntoView({ block: 'start' }));
    }
    if (b === 'overleg') void eventTopics(el, e.id, label(e));
    if (b === 'prik') { el.hidden = true; if (e.day === today() && e.state !== 'geschrapt') void rehearsalRound(el) }
  }
  redrawCues = undefined;
  const strip = v.querySelector<HTMLElement>('.afcues');
  if (strip) mountCues(strip, e, sheet, takes);
  // The group chat's link (?kom=1, E11) answers in one tap: the day sheet, Kom je?'s one home (I09), opens over the page once.
  if (new URLSearchParams(location.search).has('kom') && blocks.includes('kom') && full() && komOpened !== e.id) { komOpened = e.id; void openKomSheet(e.id, e.day) }
}
let komOpened = 0, mistShown = 0;

function mountCues(strip: HTMLElement, e: Ev, sheet?: ReturnType<typeof mountDraaiboek>, takes?: ReturnType<typeof drawTakes>) {
  const cues = dayLines({ ...e.details, set_start: e.details?.set_start || e.start }, null)
    .flatMap(row => row.cue ? [{ ...row, cue: row.cue, what: row.cue === 'D' ? tr('firstday.setStart') : row.what }] : []);
  if (!cues.length) return;
  const set = !!e.setlist && cues.some(c => c.cue === 'D');
  let beats: SetBeat[] = [], recorded = new Set<number>(), colours = new Map<number,string>();
  strip.hidden = false;
  const render = redrawCues = () => {
    if (!strip.isConnected || !strip.clientWidth) return;
    const w = Math.max(344, strip.clientWidth), now = new Date();
    const days = Math.round((Date.parse(e.day) - Date.parse(isoLocal(now))) / 86400000);
    const before = phase === 'voor' && days > 0, after = phase === 'erna';
    const { marks, next, cursor, from, to } = cueLayout(cues, w, days, now.getHours()*60+now.getMinutes(), set, before);
    const live = phase === 'dag' && (days === 0 || days === -1 && next >= 0);
    const col = after ? MUT : INK, words = marks.map(c => `${c.cue} ${c.what} ${c.at}`);
    let svg = lines(3,w-3,40,4,5,col,.28) + finalBar(w-3,40,56,col);
    if (before) {
      words.unshift(tr('firstday.until', { n:days, unit:days===1?tr('firstday.dayWord'):tr('firstday.dayWords') }));
      svg += multiRest(6,38,48,days,'var(--sup)',12) + `<text x="22" y="72" font-size="11" fill="${MUT}" text-anchor="middle">${days===1?tr('firstday.dayWord'):tr('firstday.dayWords')}</text>`;
    }
    const wide = w >= 760;
    const brief = { A:tr('firstday.arrive'), B:'Check', C:tr('firstday.doors'), D:'Set', E:tr('firstday.end') };
    const buttons = marks.map((c,i) => {
      const current = live && next === i;
      svg += rehearsalMark(c.x,15,c.cue,current?'var(--accent-text)':col,current);
      svg += `<path d="M${c.x} 26V56" stroke="${col}" opacity=".7"/><text x="${c.x}" y="73" font-size="12" font-weight="700" fill="${col}" text-anchor="middle">${c.at}</text>`;
      const anchor = !wide ? 'middle' : !i ? 'start' : i===marks.length-1 ? 'end' : 'middle';
      svg += `<text x="${c.x}" y="89" font-size="${wide ? 12 : 10}" fill="${MUT}" text-anchor="${anchor}">${esc(wide ? c.what : brief[c.cue])}</text>`;
      return `<button type="button" class="afmark" data-afcue="${c.cue}" style="left:${100*c.x/w}%" aria-label="${c.cue} ${esc(c.what)} ${c.at}"></button>`;
    }).join('');
    let link = '';
    if (set) {
      const count = beats.filter(b => b.song).length;
      const taken = beats.filter(b => b.song && recorded.has(b.song)).length;
      words.push(`${tr('agenda.setlist')} ${e.setlist_name || ''}${count ? `, ${tn('firstday.song', count)}` : ''}${after ? `, ${tr('firstday.moreTakes',{n:taken})}` : ''}`);
      const total = beats.reduce((n,b) => n+b.seconds,0) || 1;
      const size = Math.min(4, Math.max(1.3, (to-from)/(beats.length*3+1)));
      let at = 0;
      for (const b of beats) {
        const x = from+5 + (to-from-10) * (at+b.seconds/2)/total;
        at += b.seconds;
        if (!b.song) { svg += caesura(x,53,10,col); continue }
        const fill = after ? MUT : statusColour(colours.get(b.song));
        svg += note(x,50,{ rx:size, ry:size*.8, fill, w:1 }) + stem(x+size,49,12,fill);
        if (after && recorded.has(b.song)) svg += `<path d="M${x-4} 31q2 -6 4 0t4 0" stroke="var(--st-take)" stroke-width="2" fill="none"/>`;
      }
      svg += `<text x="${(from+to)/2}" y="73" fill="${after?MUT:'var(--accent-text)'}" text-anchor="middle" font-size="12" font-weight="700">${tr('agenda.setlist')}</text>`;
      link = `<a class="afmark" style="left:${100*from/w}%;width:${100*(to-from)/w}%" href="/setlijsten/${e.setlist}?event=${e.id}" aria-label="${esc(tr('firstday.openSet'))}"></a>`;
    }
    if (live && cursor !== null) {
      svg += playhead(cursor,37,59);
      words.push(`${tr('firstday.now')} ${now.toLocaleTimeString(locale(),{ hour:'2-digit', minute:'2-digit' })}${next>=0?`, ${tr('firstday.later').toLowerCase()} ${marks[next].what}`:''}`);
    }
    const active = [...strip.querySelectorAll('.afmark')].indexOf(document.activeElement!);
    strip.innerHTML = staffSvg(w,96,words.join('. '),svg) + buttons + link;
    if (active >= 0) strip.querySelectorAll<HTMLElement>('.afmark')[active]?.focus({ preventScroll:true });
  };
  render();
  if (set) {
    const who = owner();
    void Promise.all([sheet ?? setBeats(e.setlist!), bandSongs(), takes]).then(([items, songs, ids]) => {
      if (!strip.isConnected || who !== owner()) return;
      beats = items ?? [];
      colours = new Map(songs.map(s => [s.id,s.status]));
      recorded = ids ?? new Set();
      render();
    });
  }
  strip.onclick = async event => {
    const cue = (event.target as HTMLElement).closest<HTMLElement>('[data-afcue]')?.dataset.afcue;
    if (!cue) return;
    if (!sheet) {
      root().querySelector<HTMLButtonElement>('[data-fase=dag]')?.click();
      root().querySelector<HTMLButtonElement>(`[data-afcue="${cue}"]`)?.click();
      return;
    }
    await sheet;
    if (!strip.isConnected || !active()) return;
    const time = root().querySelector<HTMLElement>(`[data-b=draaiboek] [data-cue="${cue}"]`);
    time?.focus({ preventScroll:true });
    time?.scrollIntoView({ block:'center', behavior:'instant' });
  };
}

/** *Klaar voor {dag}?* (I09: its home is the gig, on top): the set, the
 *  answers, the line-up and the open crew tasks, band totals only. */
async function drawReady(el: HTMLElement, e: Ev) {
  const who = owner();
  el.innerHTML = `<h3>${icon('check')} ${esc(tr('onehome.readyFor', { day: readyDay(e.day) }))}</h3><p class="small">${tr('common.loading')}</p>`;
  const r = await api<{ ready?: Readiness }>('GET', `/api/band/klaar?event=${e.id}`, undefined, true);
  if (!el.isConnected || owner() !== who) return;
  const rd = r.ok ? r.j.ready : undefined;
  if (!rd) { el.hidden = true; return }
  const s = rd.songs, rows = readyRows(rd);
  el.innerHTML = `<h3>${icon('check')} ${esc(tr('onehome.readyFor', { day: readyDay(e.day) }))}${s?.total ? ` <span class="afready">${esc(tr('onehome.ready', { done: s.klaar, total: s.total }))}</span>` : ''}</h3>
    ${rows.length ? `<div class="brrows">${rows.join('')}</div>` : `<p class="small">${tr('firstday.noSet')}</p>`}`;
}

/** Het podiumplan voor deze avond (I09): the gig's own copy of the band's plan, or the band's plan it follows. */
async function drawPodium(el: HTMLElement, e: Ev) {
  const who = owner(), href = `/band/podiumplan?event=${e.id}`;
  el.innerHTML = `<h3>${icon('layout')} ${tr('onehome.plotTitle')}</h3><p class="small">${tr('common.loading')}</p>`;
  const r = await api<{ own?: boolean; body?: { items?: unknown[]; inputs?: unknown[] } }>('GET', `/api/stageplot?event=${e.id}`, undefined, true);
  if (!el.isConnected || owner() !== who) return;
  const items = r.ok ? r.j.body?.items?.length ?? 0 : 0, inputs = r.ok ? r.j.body?.inputs?.length ?? 0 : 0;
  const what = !r.ok ? '' : !items && !inputs ? tr('onehome.plotEmpty') : [items ? tn('onehome.plotItems', items) : '', inputs ? tn('onehome.plotInputs', inputs) : ''].filter(Boolean).join(' · ');
  el.innerHTML = `<h3>${icon('layout')} ${tr('onehome.plotTitle')}</h3>
    <p class="small">${r.ok ? (r.j.own ? tr('onehome.plotOwn') : tr('onehome.plotBand')) : tr('firstday.load')}${what ? ' · ' + esc(what) : ''}</p>
    <div class="row"><a class="btn sm" href="${href}">${icon('layout')} ${tr('onehome.plotOpen')}</a></div>`;
}

/** Crew (I09): who does what at this gig, and Vragen opens the same crew dialog as before. */
interface PotLine { id: number; kind: string; category: string; event?: number; description: string; amount: number }
/** Gage en kosten (I09 §3.4): this gig's lines in Band → Geld (a substitute sees only their own,
 *  the server limits it), and the way in. Costs one person paid stay in Afronden above. */
async function drawGeld(el: HTMLElement, e: Ev) {
  if (!full()) { el.hidden = true; return }
  const who = owner(), year = e.day.slice(0, 4), href = `/band/geld?gage=${e.id}&jaar=${year}`;
  const head = `<h3>${icon('euro')} ${tr('onehome.feeCosts')}</h3>`;
  el.innerHTML = head + `<p class="small">${tr('common.loading')}</p>`;
  const r = await api<{ entries: PotLine[] }>('GET', `/api/pot?year=${year}`, undefined, true);
  if (!el.isConnected || owner() !== who) return;
  const lines = r.ok ? (r.j.entries ?? []).filter(x => x.event === e.id && x.kind !== 'verrekend') : [];
  const sum = lines.reduce((n, x) => n + (x.kind === 'inkomst' ? x.amount : -x.amount), 0);
  el.innerHTML = head + (lines.length
    ? `<ul class="afgeld">${lines.map(x => `<li data-entry="${x.id}"><span>${esc(x.description || tr(x.kind === 'inkomst' ? 'onehome.fee' : 'onehome.cost'))}</span><b>${x.kind === 'inkomst' ? '' : '− '}${euro(x.amount)}</b></li>`).join('')}
      <li class="afgeldsum"><span>${tr('onehome.net')}</span><b>${sum < 0 ? '− ' : ''}${euro(Math.abs(sum))}</b></li></ul>`
    : `<p class="small">${tr('onehome.feeNone')}</p>`)
    + `<div class="row"><a class="btn sm" id="afGeld" href="${href}">${icon('euro')} ${tr(lines.length ? 'onehome.inGeld' : 'onehome.feeAdd')}</a></div>`;
}

async function drawCrew(el: HTMLElement, e: Ev) {
  const who = owner(), ask = crewButton({ ...e, place: e.place ?? '', start: e.start ?? '' } as Parameters<typeof crewButton>[0]);
  el.innerHTML = `<h3>${icon('people')} ${tr('onehome.crew')}</h3><p class="small">${tr('common.loading')}</p>`;
  const jobs = await crewSummary(e.id);
  if (!el.isConnected || owner() !== who) return;
  if (!jobs.length && !ask) { el.hidden = true; return }
  el.innerHTML = `<h3>${icon('people')} ${tr('onehome.crew')}</h3>
    ${jobs.length ? `<p class="afcrew">${jobs.map(j => `<span>${esc(crewRole(j.role).toLowerCase())}: ${j.who.length ? esc(j.who.join(', ')) : `<b>${tr('onehome.open')}</b>`}</span>`).join(' · ')}</p>` : `<p class="small">${tr('onehome.crewNone')}</p>`}
    ${ask ? `<div class="row">${ask}</div>` : ''}`;
}

/** Whoever may change the date writes on its page (W22): a lid of a band that is not read-only, while it goes ahead
 *  (the server's MayManageEvent also lets an invaller who planned it; the planner keeps that case). */
const writable = (e: Ev) => may('beheer') && !bandReadonly() && e.state !== 'geschrapt' && e.rev !== undefined;
const pickSetButton = (e: Ev) => writable(e) ? `<button type="button" class="sm${e.setlist ? '' : ' pri'}" data-a="pickset" aria-haspopup="dialog">${icon('list')} ${tr(e.setlist ? 'firstday.otherSet' : 'firstday.pickSet')}</button>` : '';

/** Setlijst kiezen of maken (W22, L6): the shared sheet (setpick.ts); picking stays on the page. */
function pickSet(e: Ev) {
  return pickSetFor(e, fmtDay(e.day, { day: 'numeric', month: 'short' }), { still: () => ev?.id === e.id, done: () => void reload(), stale: () => void reload() });
}

/** Tijden invullen (W22, L7): the planner form's draaiboek fields over the page. */
function fillTimes(e: Ev) {
  editDetails({ ...e, rev: e.rev!, start: e.start ?? '', place: e.place ?? '', note: e.note ?? '' }, label(e), () => void reload());
}

async function drawSet(el: HTMLElement, e: Ev) {
  if (!e.setlist) {
    const pick = pickSetButton(e);
    el.innerHTML = `<h3>${icon('list')} ${tr('agenda.setlist')}</h3><p class="small">${tr('firstday.noSet')}</p>${pick ? `<div class="row">${pick}</div>` : ''}`;
    // Without a set the rehearsal programme is the date's songs (M23, "Programma telt mee"): Oefenen opens them.
    if (!full()) return;
    const who = owner();
    const r = await api<{ source: string; songs: { song: number }[] }>('GET', `/api/planner/events/${e.id}/songs`, undefined, true);
    if (!el.isConnected || owner() !== who || !r.ok || r.j.source !== 'programma') return;
    const n = new Set(r.j.songs.map(x => x.song)).size;
    el.innerHTML = `<h3>${icon('list')} ${tr('agenda.setlist')}</h3><p class="small" id="afProg">${esc(tr('firstday.programmeCounts', { songs: tn('firstday.song', n) }))}</p>
      <div class="row"><a class="btn sm" id="afProgPractice" href="/oefenen?voor=programma&amp;event=${e.id}">${icon('flag')} ${tr('rail.oefenen')}</a>${pick}</div>`;
    return;
  }
  const who = owner();
  el.innerHTML = `<h3>${icon('list')} ${esc(e.setlist_name || tr('agenda.setlist'))}</h3><p class="small">${tr('common.loading')}</p>`;
  const [r, songs, rl] = await Promise.all([api<{ items: { song?: number; version?: number; gone?: { id: number; name: string }; break?: boolean }[]; version_names?: Record<number, string>; reserve?: SetReserve }>('GET', `/api/setlists/${e.setlist}`, undefined, true), bandSongs(),
    api<{ songs: ReserveMark[] }>('GET', '/api/setlists/reserve', undefined, true)]);
  if (!el.isConnected || owner() !== who) return;
  const titles = new Map(songs.map(s => [s.id, s.title]));
  const items = r.ok ? r.j.items.filter(i => i.song) : [];
  // Achter de hand (W74): what the band keeps ready for this evening, one line under the set (R2 knows on Tuesday what may come up).
  const byId = new Map(songs.map(s => [s.id, s]));
  const extra = r.ok && rl.ok ? evening(rl.j.songs ?? [], r.j, id => byId.get(id), (a, b) => a.localeCompare(b, locale())) : [];
  const reserveLine = extra.length ? `<p class="small afreserve"><a href="/setlijsten/${e.setlist}?event=${e.id}#lReserve">${tr('reserve.onDate')}</a> ${esc(extra.slice(0, 4).map(x => titles.get(x.song) || '').join(', '))}${extra.length > 4 ? ' ' + esc(tr('reserve.onDateMore', { n: extra.length - 4 })) : ''}</p>` : '';
  const names = r.ok ? r.j.version_names : undefined;
  el.innerHTML = `<h3>${icon('list')} ${esc(e.setlist_name || tr('agenda.setlist'))} <span class="small">${tn('firstday.song', items.length)}</span></h3>
    ${items.length ? `<ol class="afset">${items.slice(0, 30).map(i => {
      const song = i.song!, gone = !i.version ? i.gone : undefined, version = gone ? '' : names?.[i.version || song];
      const label = [titles.get(song) || tr('firstday.song'), version].filter(Boolean).join(' · ');
      // A deleted pin (W69): said on the row; the sheet (title) and the set page pick again.
      return `<li><a href="${esc(setSongPath(song, i.version, e.setlist, e.id, gone?.id))}">${esc(label)}</a>${gone ? ` <span class="vertag gone">${icon('warn')}${esc(tr('verGone.tag', { name: gone.name }))}</span>` : ''}</li>`;
    }).join('')}</ol>${items.length > 30 ? `<p class="small afmore">${esc(tr('learn.gigMore', { n: items.length - 30 }))}</p>` : ''}` : r.ok ? `<p class="small">${tr('firstday.emptySet')}</p>` : `<p class="small">${tr('firstday.load')}</p>`}${reserveLine}
    <div class="row"><a class="btn sm" href="/setlijsten/${e.setlist}?event=${e.id}">${icon('list')} ${tr('firstday.openSet')}</a><a class="btn sm" href="${esc(setPracticePath(e.setlist, e.id))}">${icon('flag')} ${tr('rail.oefenen')}</a>${pickSetButton(e)}</div>
    ${e.kind === 'optreden' ? '<div class="afroles"></div>' : ''}
    ${learnFromGigShown(e) ? '<div id="afLearn" class="aflearnbox" hidden></div>' : ''}`;
  const roles = el.querySelector<HTMLElement>('.afroles');
  if (roles) roleSummary(roles, e.setlist, e.id);
  const learn = el.querySelector<HTMLElement>('#afLearn');
  if (learn) void learnFromGig(learn, e);
}

async function drawTakes(el: HTMLElement, e: Ev, key: string) {
  const box = document.createElement('div');
  box.className = 'aftakes';
  // S96: the losse opnames added to this afspraak, one line each with Loshalen (afspraaklos.ts).
  const merged = document.createElement('div');
  merged.className = 'afmergedBox';
  merged.hidden = true;
  el.replaceChildren(box, merged);
  const night = await mergedLines(merged, e.id);
  if (!el.isConnected) return;
  const ids = await dayRecordings(box, e.day, e.id, night);
  if (!el.isConnected) return;
  if (box.hidden) {
    box.hidden = false;
    box.innerHTML = `<h3>${icon('wave')} ${tr('rail.opnames')}</h3><p class="small">${e.day > today() ? tr('firstday.takesLater') : tr('firstday.noTakes')}</p>`;
  }
  box.after(merged);
  // I09: this page is the evening. "Alle opnames van de avond" opens its recordings side by side (groups,
  // photos in the private tray), a view of this evening rather than a second home.
  // Photos of the evening are added with its takes; Afronden only says how many came out (C16).
  el.insertAdjacentHTML('beforeend', `<div class="row"><a class="btn sm" href="${sessionHref(key, 'opnames')}">${icon('wave')} ${tr('firstday.allEvening')}</a>${e.day <= today() && phase === 'erna' ? `<a class="btn sm" href="/opnames?dag=${e.day}&amp;event=${e.id}" data-write data-tip="${esc(tr('firstday.upload'))}">${icon('upload')} ${tr('firstday.add')}</a><button type="button" class="sm" data-write data-erna-media data-tip="${esc(tr('uiAgenda.kiesBestandenVoorJeEigen'))}">${icon('camera')} ${tr('wrap.photos')}</button>` : ''}</div>`);
  el.querySelector('[data-erna-media]')?.addEventListener('click', () => pickFiles(key));
  return ids;
}

/** Naar de groepsapp (E11): the date's line with its group link, answered signed out (G22). */
/** The date's Delen says what it asks (M26): a date to come asks who's coming; a past or cancelled one only shares. */
const shareLabel = (e: { day: string; state: string }) => e.day >= today() && e.state !== 'geschrapt' ? tr('delen.askWho') : tr('delen.label');

function share() {
  const e = ev;
  if (e) return shareDate(e, today(), `${eventName(e.kind) ?? e.kind} · Akkoord`);
}

function onClick(ev0: MouseEvent) {
  const t = ev0.target as HTMLElement;
  if (t.closest('[data-a=delen]')) { void share(); return }
  if (t.closest('[data-a=pickset]') && ev) { void pickSet(ev); return }
  const tab = t.closest<HTMLElement>('[data-fase]');
  if (tab && ev) {
    phase = tab.dataset.fase as Phase;
    history.replaceState(history.state, '', location.pathname + '?fase=' + phase);
    draw();
    root().querySelector<HTMLElement>(`[data-fase="${phase}"]`)?.focus();
    return;
  }
}
// Arrow keys move between the phase tabs: the shared tablist behaviour (viewpick.ts).


const CSS = `
#vAfspraak{overflow:auto;width:100%;align-items:flex-start}
#vAfspraak .afwrap{display:grid;gap:14px;padding:20px 24px 40px;max-width:1180px;margin:0 auto;width:100%;align-content:start}
#vAfspraak .afhead{display:grid;gap:4px}
#vAfspraak .afhead h2{margin:0;font-size:24px}
#vAfspraak .afhead p{margin:0}
${CARD_CSS}
${BILL_CSS}
#afAgreement,#afOrganiserSet{min-width:0}
#afTerms{display:grid;gap:12px;grid-template-columns:repeat(auto-fit,minmax(min(240px,100%),1fr));align-items:end;background:var(--card);border-radius:12px;border:1px solid var(--line);padding:14px}
#afTerms>p,#afTerms>.row{grid-column:1/-1;margin:0}
#afTerms label{display:grid;gap:4px;min-width:0}
#afTerms input{min-height:44px;font-size:16px;box-sizing:border-box;width:100%;min-width:0}
#afAgreement [data-direct],#afOrganiserSet>div{display:grid;grid-template-columns:minmax(0,1fr);gap:10px}
#afAgreement [data-direct] button,#afOrganiserSet button{min-height:44px}
#afAgreement [data-direct] code{overflow-wrap:anywhere;user-select:all}
.afexport{margin:0;white-space:pre-wrap;overflow-wrap:anywhere;font:16px/1.6 Inter,system-ui,sans-serif}
#print .afexport{font-size:12pt;padding:12mm;color:#111}
#afOrganiserSet summary,
#afAgreement summary{cursor:pointer;min-height:44px;line-height:24px;padding:10px 14px;border:1px solid var(--line);border-radius:12px;background:var(--card);font-weight:600}
#afOrganiserSet[open] summary,#afAgreement[open] summary{margin-bottom:8px}
#afAgreement [data-why]{min-width:0;max-width:100%}
#vAfspraak .afkind{display:flex;align-items:center;gap:6px;text-transform:uppercase;letter-spacing:.05em}
#vAfspraak .afst.st-voorstel,#vAfspraak .afst.st-optie{color:var(--accent-text)}
#vAfspraak .afacts{margin-top:4px;gap:8px;flex-wrap:wrap}
#vAfspraak .afgone{margin:0;padding:10px 12px;border-radius:10px;background:var(--card);border:1px solid var(--line);display:flex;gap:8px;align-items:center;font-weight:600}
#vAfspraak .afphase{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));max-width:460px;border:1px solid var(--line);border-radius:10px;overflow:hidden}
#vAfspraak .afphase button{min-height:40px;border:0;border-radius:0;background:var(--bg);color:var(--mut);font-weight:600}
#vAfspraak .afphase button+button{border-inline-start:1px solid var(--line)}
#vAfspraak .afphase button[aria-selected=true]{background:var(--ink);color:var(--bg)}
#vAfspraak .afcues{position:relative;min-width:0;background:var(--card);border-radius:12px}
#vAfspraak .afcues svg{display:block;width:100%;height:auto}
#vAfspraak .afmark{position:absolute;top:0;bottom:0;padding:0;border:0;border-radius:8px;background:transparent}
#vAfspraak button.afmark{width:44px;transform:translateX(-50%)}
#vAfspraak .afmark:is(:hover,:focus-visible){background:color-mix(in srgb,var(--acc) 10%,transparent)}
#vAfspraak .gs-time dt:focus,#vAfspraak .gs-time dt:focus+dd{background:var(--card);color:var(--accent-text)}
#vAfspraak .afcols{display:grid;grid-template-columns:minmax(0,1.7fr) minmax(300px,1fr);gap:16px;align-items:start}
#vAfspraak .afwrap.one .afcols{grid-template-columns:minmax(0,1fr);max-width:720px}
#vAfspraak .afmain,#vAfspraak .afside{display:grid;gap:14px;align-content:start;min-width:0}
#vAfspraak .afwrap.one .afmain{display:none}
/* In a populated rehearsal the note and practice actions can share one
   line. Longer translations and narrower inspector layouts wrap naturally. */
@media(min-width:901px){
  #vAfspraak .afwrap:has(.ritem){max-width:1450px}
  #vAfspraak .ritem>.rmain:has(>.jlinks+.rnote){display:flex;flex-wrap:wrap}
  #vAfspraak .ritem>.rmain>:is(.ritemHead,.rctl){flex-basis:100%}
  #vAfspraak .ritem>.rmain>.jlinks+.rnote{flex:1 1 248px;min-width:0}
  #vAfspraak .ritem>.rmain>.jlinks+.rnote .mfw{min-width:0}
}
/* On wide screens the review stays beside the receipt through a long split.
   Keep the two columns independent of the programme and its thread below. */
#vAfspraak .afgeld{list-style:none;margin:0;padding:0}.afgeld li{display:flex;justify-content:space-between;gap:10px;padding:4px 0;border-bottom:1px solid var(--line)}.afgeld .afgeldsum{font-weight:650;border-bottom:0}
#vAfspraak #afronden{grid-column:1/-1;order:-1;grid-template-columns:minmax(0,1fr);align-items:start;gap:16px;scroll-margin-top:12px}
#afronden .afreview{display:grid;grid-template-columns:minmax(0,1fr);gap:10px;overflow-wrap:anywhere}
#afronden .afcontext{font-size:14px;font-weight:650}
#afronden .rnLog{min-width:0}
#afronden #rnPlayed ol{margin:4px 0;padding-inline-start:22px;max-height:30vh;overflow:auto}
#afronden #rnPlayed li{padding-block:3px}
#afronden .rnCheck li{min-height:48px}
#afronden .rnCheck li :is(button,a),#afronden .rnLog button,#afronden .wbwcosts :is(button,select,input:not([type=checkbox],[type=radio])){min-height:44px}
#afronden .wbwcosts,#afronden .wbwform{min-width:0}
#afronden .wbwlist{max-height:32vh;overflow:auto;padding-right:3px}
@media(min-width:901px){
  #vAfspraak #afronden:has([data-wbw]:not([hidden])){grid-template-columns:minmax(310px,1fr) minmax(0,1.42fr);gap:24px;padding:20px}
  #afronden .afreview{position:sticky;top:14px;max-height:calc(100dvh - 100px);overflow:auto;padding:3px}
  #afronden .wbwcosts{padding-inline-start:20px;border-left:1px solid var(--line)}
}
@media(max-width:900px){
  #vAfspraak .afcols #afronden{order:var(--wrap-order)}
}
@media(max-width:1100px){
}
#vAfspraak .afb{min-width:0;padding:14px;border:1px solid var(--line);border-radius:14px;background:var(--bg);display:grid;gap:8px;align-content:start}
#vAfspraak .afb>.malb{margin:0;padding:0}
#vAfspraak .afb:empty{display:none}
#vAfspraak .afb[hidden]{display:none}
#vAfspraak .af-strook{overflow:hidden}
#vAfspraak .af-strook .sk-hint{color:var(--mut)}
#vAfspraak .afb>h3,#vAfspraak .aftakes>h3{margin:0;font-size:16px;display:flex;align-items:center;gap:6px;flex-wrap:wrap}
#vAfspraak .afb .row{display:flex;flex-wrap:wrap;gap:6px}
#vAfspraak .afb p{margin:0}
#vAfspraak .afb[data-b=needs]{padding:0;border:0;display:grid;gap:12px}
#afRooms{display:grid;gap:8px;min-width:0;padding:14px;border:1px solid var(--line);border-radius:14px;scroll-margin-top:70px;overflow-wrap:anywhere}
#afRooms :is(p,h3,h4,ul){margin:0}
#afRooms :is(ul,li){padding:0;list-style:none;display:grid;gap:8px;min-width:0;grid-template-columns:minmax(0,1fr)}
#afRooms .potroom{border-top:1px solid var(--line);padding-top:10px}
#afRooms .potbook li{display:flex;flex-wrap:wrap;align-items:center;font-size:14px}
#afRooms .roomBook{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px;align-items:end}
#afRooms .roomBook label{display:grid;min-width:0;font-size:13px}
#afRooms .roomBook label:last-of-type{grid-column:1/-1}
#afRooms .roomBook input{min-width:0;width:100%;box-sizing:border-box}
#afRooms .roomBook button{grid-column:1/-1}
#afRooms :is(input,button){min-height:44px}
#afRooms .potclash,.potclashtxt{color:var(--warn,#b3541e)}
#vAfspraak .afb[data-b=needs] .ndBox{margin:0}
#vAfspraak .afb[data-b=agenda] #vReh .rAgendaHead h3{display:none}
#vAfspraak .rnotes li[data-landed]{outline:2px solid var(--acc);outline-offset:3px;border-radius:6px;background:color-mix(in srgb,var(--acc) 8%,transparent)}
@media (max-width:640px){
  #vAfspraak .rnCheck li:is([data-wrap=notities],[data-wrap=kosten]) :is(button,a,.row){min-height:44px}
}
@media (pointer:coarse){#vAfspraak .rnCheck li:is([data-wrap=notities],[data-wrap=kosten]) :is(button,a,.row){min-height:44px}} /* COH-12: the same targets for a finger at any width */
#vAfspraak .afready{margin-inline-start:auto;font-size:14px;color:var(--mut);font-weight:600}
#vAfspraak .afb[data-b=klaar]{border-color:var(--ink)}
#vAfspraak .brrows{display:grid;gap:6px;margin-top:2px}
#vAfspraak .brbar{display:flex;height:12px;border-radius:6px;overflow:hidden;background:var(--line)}
#vAfspraak .brbar i,#vAfspraak .brlegend i{display:block;background:var(--c)}
#vAfspraak .brbar .k,#vAfspraak .brlegend .k{--c:#2f9e44}#vAfspraak .brbar .o,#vAfspraak .brlegend .o{--c:#d9a400}#vAfspraak .brbar .u,#vAfspraak .brlegend .u{--c:var(--mut)}
#vAfspraak .brlegend{display:flex;flex-wrap:wrap;gap:4px 14px;margin:0;font-size:13.5px;color:var(--mut)}
#vAfspraak .brlegend span{display:inline-flex;align-items:center;gap:5px}
#vAfspraak .brlegend i{width:10px;height:10px;border-radius:2px}
#vAfspraak .brline{margin:0;font-size:14px;overflow-wrap:anywhere}
#vAfspraak .brline b{font-weight:600;color:var(--mut)}
#vAfspraak .afcrew{font-size:14px;overflow-wrap:anywhere}
#vAfspraak .afkomline{display:flex;align-items:center;gap:8px;width:100%;min-height:48px;text-align:start;justify-content:space-between;white-space:normal;overflow-wrap:anywhere}
#vAfspraak .afkomline.ask{border-color:var(--accent-text)}
#vAfspraak .afkomline .grow{flex:1;min-width:0}
#vAfspraak .afkomgo{display:inline-flex;align-items:center;gap:4px;color:var(--accent-text);font-weight:600;white-space:nowrap}
#vAfspraak .afset{margin:0;padding-inline-start:22px;columns:2 180px;column-gap:18px;font-size:14px}
#vAfspraak .afset a{color:var(--ink);overflow-wrap:anywhere}
#vAfspraak .afreserve{margin:6px 0 0}
#vAfspraak .afreserve a{color:var(--ink);font-weight:600}
#vAfspraak .afstudio{list-style:none;margin:0;padding:0;display:grid;gap:4px}
#vAfspraak .afstudio li{display:flex;align-items:center;gap:8px;min-height:40px;border-bottom:1px solid var(--line)}
#vAfspraak .afstudio a{color:var(--ink);flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis}
#vAfspraak .afstudio .k-stem a{padding-left:6px}
#vAfspraak .aftakes{display:grid;gap:6px}
/* Kom je? on this page: the day sheet's bar, at every width (planner.ts komHtml). */
#vAfspraak .plkom{display:grid;gap:8px}
#vAfspraak .plkh{display:flex;align-items:center;gap:8px;min-width:0}
#vAfspraak .plkh .plkt{flex:1;min-width:0;display:grid}
#vAfspraak .plkh .plkmore{display:none}
#vAfspraak .plkc{margin:0;overflow-wrap:anywhere}
#vAfspraak .plkconf{min-height:44px;width:100%;justify-content:center}
#vAfspraak .plkans{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:6px}
#vAfspraak .plkans button{min-height:44px;padding:4px 6px;display:inline-flex;align-items:center;justify-content:center;gap:5px;white-space:normal;overflow-wrap:anywhere;line-height:1.2;min-width:0}
#vAfspraak .plkans button.on[data-ans=kan]{background:var(--ok-fill);border-color:var(--ok-fill);color:#fff}
#vAfspraak .plkans button.on[data-ans=misschien]{background:#d9a400;border-color:#d9a400;color:#1d1600}
#vAfspraak .plkans button.on[data-ans=niet]{background:var(--accent-text);border-color:var(--accent-text);color:#fff}
#vAfspraak .gs-time{display:grid;grid-template-columns:auto 1fr;gap:4px 12px;margin:0}
#vAfspraak .gs-time dt{font-weight:700;font-variant-numeric:tabular-nums;font-size:18px}
#vAfspraak .gs-time dd,#vAfspraak .gs-grid dd{margin:0}
#vAfspraak .gs-grid{display:grid;grid-template-columns:auto 1fr;gap:4px 12px;margin:0}
#vAfspraak .gs-grid dt{color:var(--mut)}
#vAfspraak .gs-songs{margin:0;padding-inline-start:22px}@media (max-width:520px){#vAfspraak .gs-songs{columns:1}} /* a phone keeps each song and its minutes on one line */
#vAfspraak .gs-songs .t{display:inline-block;min-width:48px;color:var(--mut);font-variant-numeric:tabular-nums}
@media(max-width:900px){#vAfspraak .afcols{grid-template-columns:minmax(0,1fr)}
  #vAfspraak .afcols,#vAfspraak .afwrap.one .afcols{display:flex;flex-direction:column;align-items:stretch;gap:12px}
  #vAfspraak .afmain,#vAfspraak .afside{display:contents}
  #vAfspraak .afside>.afb{order:var(--o)}}
@media(max-width:700px){
  #vAfspraak .afwrap{padding:0 10px 24px;gap:10px}
  #vAfspraak .afwrap>.objhead{margin:0 -10px}
  #vAfspraak .afhead{display:none}
  #vAfspraak .afphase{max-width:none}
  #vAfspraak .afphase button{min-height:44px}
  #vAfspraak .afb{padding:12px}
  #vAfspraak .afb .row :is(.btn,button){min-height:44px}
  #vAfspraak .afset{columns:1}
}
@media (pointer:coarse){#vAfspraak .afphase button{min-height:44px}#vAfspraak .afb .row :is(.btn,button){min-height:44px}} /* COH-12: the same targets for a finger at any width */`;
