// Hoe werkt dit? per place (F17, I20 design §7). Every place of the app has
// one explanation in four parts from one source (nl.json help.{place}.*):
// Waarvoor, Wanneer, Zo werkt het (points with the real button names) and
// Daarna. The tour (Laat het zien), the Hulp page and this card use the same
// sentences.
//
// When it shows:
//   open    the first visit of a place, once per person per place on every
//           device (help_seen on the server), while "Uitleg bij het eerste
//           bezoek" is on. Accounts made before this landed have it off
//           (leader, 22 Dec 2026): they see only the button.
//   short   the place is empty: the first line and the first action, the
//           points behind Meer uitleg. Also with the setting off, and after
//           Begrepen, as long as the place stays empty.
//   closed  otherwise: a Hoe werkt dit? button (44 px) at the top of the place.
// Never at the same time as a Tip op het juiste moment (moments.ts): the
// first-visit card then waits for the next visit. Never on Podium or while
// Meespelen plays, in dialogs or on public pages.
//
// What nobody maintains (builder rule 7): the card is derived from the page
// itself. A place whose container is gone simply shows no card; an empty
// state follows the list that the page draws.
import { isPhone } from './widths.ts';
import { app, api, esc, here, nav, on, tier, toast, type CtxItem } from './core.ts';
import { bandMoving, bandReadonly } from './bandgate.ts';
import { t, has } from './i18n.ts';
import { icon } from './icons.ts';
import { firstStepCss } from './firststep.ts';
import { row } from './settingsui.ts';
import { placeOf, type HelpPlace } from './helppure.ts';
import { setHelpItem } from './objectpage.ts';

type Mode = 'open' | 'short' | 'closed';
interface Action { label: string; run: () => void; icon?: string }
type At = () => [Element, Node | null] | null;
interface Slot {
  /** Where the card goes: [parent, the node it goes before (null: at the end)]. */
  at: At;
  /** The place shows its empty state (drawn by the page; never guessed while loading). Test that
   *  the empty line is there, not that it shows: the card hides it (CSS below). */
  empty?: () => boolean;
  /** The real first action on an empty place. */
  first?: () => Action | null;
  /** Never opens by itself (Podium, Meespelen). */
  quiet?: () => boolean;
  /** Other explanations reachable from this card (Setlijsten: Podium and Samen). */
  related?: string[];
  /** Closed, the button stands at the end of the place's own head (I20 §7: "rechts in de kop van de plek"),
   *  not on a row of its own. Absent or not on screen: the closed button keeps its row at `at`. */
  head?: At;
  /** The place's own ⋯ menu where the page has no object head (a desk): its menu asks helpMenuItem(). */
  more?: () => HTMLElement | null;
}
interface Place extends Slot, HelpPlace {}

const view = () => document.querySelector<HTMLElement>('main .view.active');
const q = <T extends Element = HTMLElement>(sel: string) => view()?.querySelector<T>(sel) ?? null;
const shown = (el: Element | null) => !!el && (el as HTMLElement).getClientRects().length > 0;
/** As the first child of el. */
const top = (sel: string): At => () => { const el = q(sel); return el ? [el, el.firstChild] : null };
/** Right after el. */
const after = (sel: string): At => () => { const el = q(sel); return el?.parentElement ? [el.parentElement, el.nextSibling] : null };
/** Right before el. */
const before = (sel: string): At => () => { const el = q(sel); return el?.parentElement ? [el.parentElement, el] : null };
/** The first slot that exists. */
const either = (...ats: At[]): At => () => { for (const at of ats) { const r = at(); if (r) return r } return null };
/** At the end of a head that is on screen. */
const inHead = (sel: string): At => () => { const el = q(sel), r = el?.getBoundingClientRect(); return el && r && r.width > 2 && r.height > 2 ? [el, null] : null };
const click = (sel: string) => () => { document.querySelector<HTMLElement>(sel)?.click() };
/** Right after el inside its parent (a head row whose last control wraps to a line of its own on a phone). */
const afterIn = (sel: string): At => () => { const el = q(sel), r = el?.parentElement?.getBoundingClientRect(); return el?.parentElement && r && r.width > 2 ? [el.parentElement, el.nextSibling] : null };
const wide = () => !isPhone();
/** A ⋯ button of the page that is on screen. */
const moreAt = (sel: string) => () => { const b = q(sel); return b && shown(b) ? b : null };
/** A day head (.tkop): the button right after the mascot, on its first row, before a line Vandaag adds below. */
const inKop = (sel: string): At => () => { const k = q(sel), r = k?.getBoundingClientRect(); if (!k || !r || r.width < 3) return null; const m = k.querySelector(':scope > akkoord-mascot'); return [k, m ? m.nextSibling : null] };

// Each slot is one container of the page (helppure.ts names the words).
const SLOTS: Record<string, Slot> = {
  vandaag: { at: either(after('.jdwrap > .tkop'), top('.jdwrap')), head: inKop('#vToday .jdwrap > .tkop') },
  liedjes: { at: before('.slist .song-create'), head: inHead('#vSongs .slist > .song-create'), empty: () => shown(q('#sList .emptyl')),
    first: () => bandReadonly() ? null : ({ label: '+ ' + t('songs.add'), run: click('#sAdd'), icon: 'plus' }) },
  // A desk: the sheet's toolbar is full; its ⋯ (#sInfo) carries Hoe werkt dit? (F23).
  liedje: { at: after('.song .sbar'), head: either(inHead('.song > .objhead .objrow'), inHead('.song .sbar')), more: moreAt('.song #sInfo'), quiet: () => document.body.classList.contains('np-open') || shown(document.getElementById('stage')) },
  oefenen: { at: after('.prwrap .prhead'), head: inHead('.prwrap > .prhead'), empty: () => shown(q('#prLijst')) && !!q('#prLijst .empty'),
    first: () => ({ label: t('help.firstSong'), run: () => nav('/liedjes'), icon: 'note' }) },
  grepen: { at: after('.gwrap .ghead'), head: inHead('.gwrap > .ghead') },
  setlijsten: { at: after('.slist > .set-create'), related: ['podium', 'samen'], empty: () => !!q('#lList > p.pad') && !q('#lList li'), // present, not shown: the card itself hides the line
    first: () => bandReadonly() ? null : ({ label: t('tour.newSet'), run: click('#lNew'), icon: 'plus' }),
    // An open set on a phone: its own head row, else its ⋯ menu. The list beside it (a desk) or alone:
    // beside Nieuwe setlijst, as + Liedje on Liedjes (F23).
    head: either(inHead('#vSets .setl .objhead .objrow'), inHead('#vSets .slist > .set-create')) },
  agenda: { at: either(after('#agWrap > .agseg'), top('#agWrap'), after('.plwrap > #plHead')), head: either(inHead('#plHead > .plnav'), inHead('#agWrap > .agseg')) },
  // A desk: the gig's own head (Delen, In de Agenda) has room at its end (F23).
  afspraak: { at: either(after('.afwrap[data-kind] > .objhead'), top('.afwrap[data-kind]')), head: either(inHead('.afwrap[data-kind] > .objhead .objrow'), inHead('.afwrap[data-kind] .afhead > .afacts')) },
  opnames: { at: top('.rlib'), head: inHead('.rlib .rsRecActions') },
  overleg: { at: after('.tkmain > header'), head: inHead('.tkmain > header'), empty: () => shown(q('.tkmain .cvempty')),
    // Only with a composer on screen (S47: none while the band moves).
    first: () => q('.tkmain textarea') && !bandMoving() ? { label: t('help.firstMessage'), run: () => q<HTMLTextAreaElement>('.tkmain textarea')?.focus(), icon: 'chat' } : null },
  // Its own head (Band, Statistiek, Gespeeld markeren): at the end on a desk; on a phone, where Gespeeld
  // markeren has a line of its own, at the end of the title's line (F23).
  bandStatistiek: { at: top('#bStats'), head: () => wide() ? inHead('#bStats > .sthead')() : afterIn('#bStats > .sthead > .sp')() },
  band: { at: after('#bBand #bHeadBox'), head: either(inHead('#vBand .secback:not([hidden])'), inHead('#bHeadBox > header.bhead')) },
  ik: { at: after('.pagewrap #ikTabs'), head: either(inHead('#ikBack:not([hidden])'), (() => !isPhone() ? inKop('#ikOverview:not([hidden]) > .tkop')() : null), inHead('.pagewrap #ikTabs')) },
  avond: { at: before('#scNight') },
  // Never inside a tab strip (#scGuide) or, on a wide screen, beside the Scene tabs: a button that comes or
  // goes there moves the tabs under the pointer and changes the tab bar's edges from one Scene page to the next.
  // The page's own header; on a phone also the Scene head's second row (Voor jou has no header).
  scene: { at: after('.scpage .rsSceneHead'), more: moreAt('#scMain > header #scMore'), head: () => !isPhone() ? inHead('#scMain > header:first-child')() : either(inHead('#scMain > header:first-child'), inHead('.scpage > .rsSceneHead'))() },
  beheer: { at: before('#admWrap #admBody') },
};

/** The place on screen now, or null. */
function placeFor(): Place | null {
  const kind = q('.afwrap[data-kind]')?.dataset.kind ?? '';
  const p = placeOf(here(), location.search, kind, tier());
  return p && SLOTS[p.slot] ? { ...SLOTS[p.slot], ...p } : null;
}

// ---------- the account's state (GET /api/me/help) ----------

let state: { who: number; auto: boolean; seen: Set<string> } | null = null;
let pending: { who: number; done: Promise<void> } | null = null;
/** A device that asked for quiet: the explanation never opens by itself here (the e2e harness, a shared kiosk). */
const quietDevice = () => { try { return localStorage.getItem('akkoord.helpQuiet') === '1' } catch { return false } };
const account = () => app.me?.account ?? app.me?.id ?? 0;

function loadState(): Promise<void> {
  const who = account();
  if (!who) { state = null; return Promise.resolve() }
  if (state?.who === who) return Promise.resolve();
  if (pending?.who === who) return pending.done;
  const done = api<{ auto: boolean; seen: string[] }>('GET', '/api/me/help', undefined, true).then(r => {
    if (pending?.done === done) pending = null;
    if (account() !== who) return;
    state = { who, auto: r.ok ? r.j.auto : false, seen: new Set(r.ok ? r.j.seen : []) };
    schedule();
  });
  pending = { who, done };
  return done;
}

// ---------- Laat het zien: the tour engine (F10) registers how to start a chapter ----------

let startChapter: ((chapter: number) => void) | null = null;
export function onShowMe(start: (chapter: number) => void) { startChapter = start; visit = null; schedule() }

// ---------- one visit of one place ----------

interface Visit { key: string; place: Place; mode: Mode; auto: boolean; marked: boolean; userMode: boolean; showing: string;
  /** Closed: where the button stands (F22, UX §8): the head when it fits, else the place's ⋯ menu, else its own row. Decided once per width. */
  where?: 'head' | 'menu' | 'none'; at?: number; tries?: number;
  /** The ⋯ menu offered the button (S53): it stays there for this visit, so it never shows in both. */
  pinned?: boolean }
let visit: Visit | null = null;
let host: HTMLElement | null = null;

/** A tip (§4z) on the page, or the tour's line on Vandaag (I20 §5.1, F19): one explanation per screen, the card waits. */
const tipShown = () => [...document.querySelectorAll('main .view.active .momc, main .view.active #tourLine')].some(shown);

function text(id: string) {
  const z: string[] = [];
  for (let i = 1; has(`help.${id}.z${i}`); i++) z.push(t(`help.${id}.z${i}`));
  return { w: t(`help.${id}.w`), wn: t(`help.${id}.wn`), z, d: t(`help.${id}.d`) };
}
/** *Name* in a help sentence is a button or place name: shown in bold. */
const words = (s: string) => esc(s).replace(/\*([^*]+)\*/g, '<b>$1</b>');

function cardHtml(v: Visit): string {
  const p = v.place, id = v.showing, x = text(id), short = v.mode === 'short';
  const first = short || v.mode === 'open' && p.empty?.() ? p.first?.() : null;
  const showMe = startChapter && p.chapter && v.showing === p.id ? `<button type="button" class="btn sm" data-help="show">${icon('play')} ${esc(t('help.showMe'))}</button>` : '';
  const related = v.showing === p.id ? (p.related ?? []).map(r => `<button type="button" class="btn sm" data-help-rel="${r}">${esc(t(r === 'podium' ? 'songs.stage' : 'setlist.together'))}</button>`).join('') : '';
  const back = v.showing !== p.id ? `<button type="button" class="btn sm" data-help-rel="${p.id}">${icon('back')} ${esc(t('help.button'))}</button>` : '';
  const body = short ? '' : `<p class="small helpwn"><b>${esc(t('help.when'))}</b> ${words(x.wn)}</p>
      <p class="small helpk"><b>${esc(t('help.how'))}</b></p><ul class="helpz">${x.z.map(z => `<li>${words(z)}</li>`).join('')}</ul>
      <p class="small helpd"><b>${esc(t('help.after'))}</b> ${words(x.d)}</p>`;
  return `<div class="firststep helpcard" id="helpCard" role="region" aria-label="${esc(t('help.region', { place: x.w }))}">
    <p class="helpw" id="helpW" tabindex="-1"><b>${words(x.w)}</b></p>${body}
    <div class="row">${first ? `<button type="button" class="btn sm pri" data-help="first">${first.icon ? icon(first.icon) + ' ' : ''}${esc(first.label)}</button>` : ''}${showMe}${related}${back}
      ${short ? `<button type="button" class="btn sm" data-help="more" aria-expanded="false" aria-controls="helpCard">${esc(t('help.more'))}</button>` : `<button type="button" class="btn sm" data-help="got">${icon('check')} ${esc(t('help.gotIt'))}</button>`}</div></div>`;
}

function hostHtml(v: Visit): string {
  if (v.mode === 'closed') return `<div class="helprow"><button type="button" class="helpbtn" data-help="open" aria-expanded="false" aria-controls="helpCard" aria-label="${esc(t('help.button'))}" data-tip="${esc(t('help.button'))}">${icon('info')}<span>${esc(t('help.button'))}</span></button></div>`;
  return cardHtml(v);
}

function draw(v: Visit, focus = false) {
  if (!host) return;
  const html = hostHtml(v);
  if (host.dataset.html !== html) { host.dataset.html = html; host.innerHTML = html }
  host.dataset.mode = v.mode;
  // Opened by a tap while a tip is on the page: the tip steps aside until Begrepen (CSS below).
  host.toggleAttribute('data-user', v.userMode && v.mode !== 'closed');
  host.dataset.place = v.showing;
  if (focus) (host.querySelector<HTMLElement>(v.mode === 'closed' ? '[data-help=open]' : '#helpW'))?.focus();
}

function mark(v: Visit) {
  if (v.marked || !state) return;
  v.marked = true;
  state.seen.add(v.place.id);
  void api('POST', '/api/me/help/seen', { place: v.place.id }, true);
}

let markTimer = 0;
function sync() {
  const p = app.me ? placeFor() : null;
  const at = p?.at();
  if (!p || !at || !state) { host?.remove(); if (!p) visit = null; return }
  const key = p.id + '|' + here() + location.search;
  const empty = !!p.empty?.();
  if (visit?.key !== key) {
    clearTimeout(markTimer);
    const auto = state.auto && !quietDevice() && !state.seen.has(p.id) && !p.quiet?.() && !tipShown();
    visit = { key, place: p, mode: auto ? 'open' : empty && !tipShown() ? 'short' : 'closed', auto, marked: false, userMode: false, showing: p.id };
    // Seen once it stayed open a moment without a tip coming in on top of it.
    if (auto) { const v = visit; markTimer = window.setTimeout(() => { if (visit === v && v.mode === 'open' && !tipShown()) mark(v) }, 1500) }
  } else {
    visit.place = p;
    // One explanation per screen: a tip that came in after the card opened by
    // itself wins, and the card waits for the next visit (unless it was already seen).
    if (!visit.userMode && visit.mode !== 'closed' && tipShown()) { clearTimeout(markTimer); visit.mode = 'closed' }
    // The list arrived empty, or got its first item.
    else if (!visit.userMode && visit.mode === 'closed' && empty && !tipShown()) visit.mode = 'short';
    if (visit.mode === 'short' && !empty) visit.mode = 'closed';
  }
  if (!host) {
    firstStepCss();
    css();
    host = document.createElement('section');
    host.className = 'helpbox';
    host.addEventListener('click', act);
  }
  draw(visit);
  const more = menuButton(p);
  if (visit.mode !== 'closed') { if (more) delete more.dataset.help; host.classList.remove('inhead'); put(at); return }
  // Closed (F22, UX §8 "Hoe werkt dit? in a place's head"): one 44 px icon at the end of the place's own
  // head row, only when it fits there; else an item in the place's ⋯ menu; a place with neither shows no
  // button (never a row squeezed between the head and the content): its explanation is in Hulp.
  if (!visit.where || visit.at !== innerWidth) {
    const head = p.head?.() ?? null;
    // The head or the menu not drawn yet: decide on a later render (the page's observer calls again).
    if (!head && !more && p.head) { host.remove(); return }
    visit.at = innerWidth;
    const fit = head ? fits(head) : 'no head';
    visit.where = fit === '' ? 'head' : more ? 'menu' : 'none';
    // Why it is where it is, for the placement check (uitlegkijk) and anyone looking at the page.
    document.querySelector('main')?.setAttribute('data-help-at', visit.where + (fit ? ': ' + fit : ''));
    // A page still settling (fonts, its list, the view switch) may not fit yet: look again twice.
    if (visit.where !== 'head' && head && (visit.tries ?? 0) < 2) {
      const v = visit; v.tries = (v.tries ?? 0) + 1;
      setTimeout(() => { if (visit === v && v.where !== 'head' && v.mode === 'closed' && !v.pinned) { v.where = undefined; schedule() } }, 700);
    }
  }
  if (more) more.toggleAttribute('data-help', visit.where === 'menu');
  if (visit.where !== 'head') { host.remove(); return }
  const head = p.head?.() ?? null;
  if (!head) { visit.where = undefined; host.remove(); return }
  host.classList.add('inhead');
  put(head);
}
function put([parent, ref]: [Element, Node | null]) {
  if (!host) return;
  if (host.parentElement !== parent || (ref !== host && host.nextSibling !== ref)) parent.insertBefore(host, ref === host ? host.nextSibling : ref);
}
/** The place's own ⋯ menu (an object page's head on a phone, else the page's own ⋯), when one is on screen. */
const menuButton = (p?: Place | null) => { const b = q<HTMLButtonElement>('.objhead .objmore'); return b && shown(b) ? b : p?.more?.() ?? null };
/** Put the closed button at the end of head, and keep it only when the row still reads as before:
 *  the title on as many lines, every control on its line, nothing overlapping it. '' when it fits, else why not. */
function fits([parent, ref]: [Element, Node | null]): string {
  if (!host) return 'no host';
  const kids = () => [...parent.children].filter(e => e !== host && shown(e) && getComputedStyle(e).position !== 'absolute') as HTMLElement[];
  const title = parent.querySelector<HTMLElement>('h1, h2, .objtitle');
  const lines = (el: HTMLElement | null) => { if (!el) return 0; const r = document.createRange(); r.selectNodeContents(el); return new Set([...r.getClientRects()].filter(x => x.width > 1).map(x => Math.round(x.top))).size };
  const tops = () => kids().map(e => Math.round(e.getBoundingClientRect().top));
  const before = { title: lines(title), tops: tops(), h: Math.round(parent.getBoundingClientRect().height) };
  // A desk head's 32–36 px controls may centre a few px lower beside the 44 px button, and the head may grow to
  // the button's 44 px (UX §4n2); a control on a new line moves a row.
  const sameRow = (now: number[]) => now.length === before.tops.length && now.every((y, i) => Math.abs(y - before.tops[i]) <= 6);
  host.classList.add('inhead');
  put([parent, ref]);
  const b = host.getBoundingClientRect();
  const over = kids().some(e => { const k = e.getBoundingClientRect(); return k.width > 0 && b.left < k.right - 1 && k.left < b.right - 1 && b.top < k.bottom - 1 && k.top < b.bottom - 1 });
  // Never wedged before another control on its row that belongs elsewhere (a page's send button beside the head).
  const beside = document.elementFromPoint(Math.min(innerWidth - 1, b.right + 10), b.top + b.height / 2)?.closest('button, a, [role=button]');
  const wedged = !!beside && !parent.contains(beside) && !host.contains(beside);
  const why = over ? 'overlaps' : wedged ? 'wedged' : b.right > innerWidth + 1 || !b.width ? 'off screen' : lines(title) !== before.title ? 'title wraps'
    : !sameRow(tops()) ? 'a control moves' : Math.round(parent.getBoundingClientRect().height) > Math.max(before.h + 10, !isPhone() ? 46 : 0) ? 'head grows' : '';
  if (why) { host.classList.remove('inhead'); host.remove() }
  return why;
}
/** The ⋯ menu's item (objectpage.ts asks it when the menu opens). */
export function helpMenuItem(): CtxItem | null {
  // Decide once more as the menu opens (S53): a head that settled since (fonts, the status chip) may
  // hold the button by now, and then the menu offers no second door beside it.
  if (visit?.where === 'menu' && visit.mode === 'closed' && !visit.pinned) { visit.where = undefined; sync() }
  const v = visit, more = menuButton(v?.place);
  if (!v || v.where !== 'menu' || !more?.hasAttribute('data-help')) return null;
  v.pinned = true;
  return { label: t('help.button'), icon: 'info', run: () => { v.mode = 'open'; v.userMode = true; v.where = undefined; sync(); draw(v, true) } };
}

function act(e: MouseEvent) {
  const b = (e.target as HTMLElement).closest<HTMLElement>('[data-help],[data-help-rel]');
  const v = visit;
  if (!b || !v) return;
  // Opening moves the card out of the head to its own place, closing back into the head: sync places it.
  if (b.dataset.helpRel) { v.showing = b.dataset.helpRel; v.mode = 'open'; v.userMode = true; draw(v, true); sync(); return }
  switch (b.dataset.help) {
    case 'open': case 'more': v.mode = 'open'; v.userMode = true; draw(v, true); break;
    case 'got': host?.removeAttribute('data-user'); mark(v); v.showing = v.place.id; v.mode = v.place.empty?.() && !tipShown() ? 'short' : 'closed'; v.userMode = false; draw(v, true); break;
    case 'first': v.place.first?.()?.run(); break;
    case 'show': if (startChapter && v.place.chapter) startChapter(v.place.chapter); break;
  }
  if (b.dataset.help === 'open' || b.dataset.help === 'more' || b.dataset.help === 'got') sync();
}

let queued = false;
function schedule() {
  if (queued) return;
  queued = true;
  requestAnimationFrame(() => { queued = false; sync() });
}

export function initHelp() {
  setHelpItem(helpMenuItem);
  on('me', () => { if (!app.me) { state = null; visit = null; host?.remove() } void loadState(); schedule() });
  const main = document.querySelector('main');
  if (main) new MutationObserver(muts => { if (muts.some(m => !host || !host.contains(m.target))) schedule() }).observe(main, { childList: true, subtree: true });
  addEventListener('popstate', schedule);
  addEventListener('resize', schedule);
}

/** The four parts of a place's explanation, as on its card (Hulp → Hoe werkt …, F18). */
export function helpBody(id: string): string {
  css();
  const x = text(id);
  return `<p><b>${words(x.w)}</b></p><p class="small"><b>${esc(t('help.when'))}</b> ${words(x.wn)}</p>
    <p class="small"><b>${esc(t('help.how'))}</b></p><ul class="helpz">${x.z.map(z => `<li>${words(z)}</li>`).join('')}</ul>
    <p class="small"><b>${esc(t('help.after'))}</b> ${words(x.d)}</p>`;
}

/** The explanation of a place as an inline block (Zoeken, the bell): the same words, folded. */
export function helpDetails(id: string, open = false): string {
  css();
  const x = text(id);
  return `<details class="helpinline"${open ? ' open' : ''}><summary>${icon('info')} ${esc(t('help.button'))}</summary>
    <p><b>${words(x.w)}</b></p><p class="small"><b>${esc(t('help.when'))}</b> ${words(x.wn)}</p>
    <ul class="helpz">${x.z.map(z => `<li>${words(z)}</li>`).join('')}</ul><p class="small"><b>${esc(t('help.after'))}</b> ${words(x.d)}</p></details>`;
}

// ---------- Ik → Instellingen: "Uitleg bij het eerste bezoek", next to the tips ----------

/** The row; its value is the account's (unknown until loaded: on, like a new account). */
export function helpSwitchHtml() {
  if (!app.me) return '';
  const on = state?.auto ?? true;
  return row({ id: 'help', label: t('help.setting'), attrs: 'data-field="help"', words: t('help.button'),
    hint: esc(t('help.settingHint')),
    action: `<div class="seg"><button class="${on ? 'on' : ''}" data-help-auto="1" aria-pressed="${on}">${esc(t('common.on'))}</button><button class="${on ? '' : 'on'}" data-help-auto="0" aria-pressed="${!on}">${esc(t('common.off'))}</button></div>` });
}
/** Clicks on [data-help-auto] save the setting; redraw after loading and saving. */
export function wireHelpSwitch(root: HTMLElement, redraw: () => void) {
  root.addEventListener('click', async e => {
    const b = (e.target as HTMLElement).closest<HTMLElement>('[data-help-auto]');
    if (!b) return;
    if (await setHelpAuto(b.dataset.helpAuto === '1')) redraw();
    else toast(t('firstday.failedSave'), 4000, 'shake');
  });
}
/** Ik → Instellingen opened: the row shows the account's value once it is known. */
export async function loadHelpSwitch(redraw: () => void) {
  const had = !!state;
  await loadState();
  if (!had && state) redraw();
}

// ---------- Ik → Instellingen: the state ----------

export const helpAuto = () => state?.auto ?? null;
export async function setHelpAuto(on: boolean): Promise<boolean> {
  const r = await api<{ auto: boolean }>('PUT', '/api/me/help', { auto: on });
  if (!r.ok) return false;
  if (state) state.auto = r.j.auto;
  toast(t(on ? 'help.settingOn' : 'help.settingOff'), 3000);
  return true;
}

const CSS = `.helpbox{grid-column:1/-1;min-width:0;width:100%;box-sizing:border-box}
.helprow{display:flex;justify-content:flex-end}
/* Closed in the place's head: one more 44 px button at its end (I20 §7). On a phone only the icon, with its name kept. */
.helpbox.inhead{grid-column:auto;width:auto;flex:none;margin-left:auto;align-self:center}
.helpbox.inhead .helprow{display:contents}
.objrow>.helpbox.inhead{order:99}
.tkop:has(>.helpbox.inhead){grid-template-columns:auto minmax(0,1fr) auto auto}
.helpbtn{min-height:44px;min-width:44px;display:inline-flex;align-items:center;gap:6px;padding:0 10px;border:0;background:none;color:var(--accent-text,var(--ink));font-size:13px;font-weight:600;border-radius:10px}
.helpbtn:hover{background:color-mix(in srgb,var(--mut) 12%,transparent)}
.helpbtn .ic{width:18px;height:18px}
.helpcard{max-width:720px;margin:0 0 4px;overflow-wrap:anywhere}
.helpcard .helpw{font-size:15px;line-height:1.4}
.helpcard .helpw:focus{outline:none}.helpcard .helpw:focus-visible{outline:2px solid var(--accent-text,var(--ink));outline-offset:2px}
.helpcard p.small{color:var(--mut)}
.helpcard p.small b,.helpinline p.small b{color:var(--ink)}
.helpz{margin:0;padding-left:20px;display:grid;gap:4px;font-size:14px;line-height:1.45}
.helpinline{border:1px dashed var(--line);border-radius:12px;padding:0 12px;margin:8px 0}
.helpinline>summary{min-height:44px;display:flex;align-items:center;gap:6px;cursor:pointer;font-weight:600}
.helpinline>summary .ic{width:16px;height:16px}
.helpinline[open]{padding-bottom:10px}.helpinline p{margin:6px 0}
/* An empty place: the card replaces the thin empty state (I20 §7.1). */
.slist:has(.helpbox[data-mode]:not([data-mode=closed])) #sList .emptyl>:is(akkoord-mascot,span:first-of-type),
.slist:has(.helpbox[data-mode]:not([data-mode=closed])) #lList>p.pad,
.prwrap:has(.helpbox[data-mode]:not([data-mode=closed])) #prLijst .empty{display:none}
/* One explanation per screen (I20 §7.2): the tip waits while the person reads this. */
main .view:has(.helpbox[data-user]:not([data-mode=closed])) .momc{display:none}
/* In a head: the same 44 px icon at every width and on every place; its name stays for screen readers and as the tip. */
.helpbox.inhead .helpbtn{padding:0;justify-content:center;width:44px}
.helpbox.inhead .helpbtn span{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap}
@media (max-width:700px){.helpcard .row>*{min-height:44px}
/* Ik's Overzicht on a phone (§7.1): closed, Hoe werkt dit? stands right in the Kop as an icon with its name, not on a row of its own above it. */
#vIk .pagewrap:has(>.helpbox[data-mode=closed]+#ikOverview:not([hidden])){position:relative}
#vIk .helpbox[data-mode=closed]:has(+#ikOverview:not([hidden])){position:absolute;top:10px;right:10px;width:auto;z-index:2}
#vIk .helpbox[data-mode=closed]:has(+#ikOverview:not([hidden])) .helpbtn span{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap}
#vIk .helpbox[data-mode=closed]+#ikOverview:not([hidden]) .tkoptext{padding-right:44px}}
@media (pointer:coarse){.helpcard .row>*{min-height:44px}} /* COH-12: the same targets for a finger at any width */`;
function css() {
  if (!document.getElementById('helpCss')) document.head.append(Object.assign(document.createElement('style'), { id: 'helpCss', textContent: CSS }));
}
