// The tour engine (I20, UX §8 *Optional first visit*): a book of short chapters
// (tourbook.ts, tour/*.ts). The chapter list opens from the line on Vandaag
// (tourline.ts) and from Hulp (hulp.ts, F18), and Hoe? in Begin hier starts
// one chapter; a chapter stands on the real screens,
// one step at a time, with a ring around the real control and a card that
// explains it. Later verder (the button, Esc, the back button or leaving
// the page) keeps the step in the account (GET/PUT /api/me/tour), so it
// resumes on any device. The engine never clicks the real control for the
// person, starts a player or microphone, or saves anything but its own
// progress; examples (F11) live in the browser only.
import { PHONE } from './widths.ts';
import { $, app, callsInFlight, esc, formDialog, here, on, owner, pagePath, removeStored, toast } from './core.ts';
import { t, tn } from './i18n.ts';
import { icon } from './icons.ts';
import { moreTabs } from './tiers.ts';
import { CATALOGUE, DOMAINS, anchors, chapter, chapters, hooks, type Chapter, type Role, type Step } from './tourbook.ts';
import { anchorGone, counter, nextPresent, resumeAt, placeCard, overlaps, forward, forYou, nextChapter, union, shadePath, type Box } from './tourplan.ts';
import './tour/index.ts';

type Route = (active?: () => boolean) => Promise<void>;
interface Progress { chapter: string; step?: number; done_at?: number }
/** The line on Vandaag for this membership (F18, design §5.1; server tour.go tourLine). */
export interface TourLineState { show: boolean; existing: boolean; persona: string }
interface TourState { chapters: Progress[]; resume: { chapter: string; step: number; shown: number } | null; help_seen: string[]; for_you: string[]; host_event?: number; line?: TourLineState }

let routeFn: Route = async () => {};
let state: TourState | null = null;
const empty = (): TourState => ({ chapters: [], resume: null, help_seen: [], for_you: [] });
const phone = () => matchMedia(PHONE).matches;
const wait = (ms: number) => new Promise(r => setTimeout(r, ms));
const frame = () => new Promise(requestAnimationFrame);
const nameOf = (id: string) => { const c = chapter(id); return c ? t(c.name) : id };
const DOMAIN: Record<string, string> = { begin: 'tour.domBegin', muziek: 'tour.domMuziek', band: 'tour.domBand', praten: 'tour.domPraten', rollen: 'tour.domRollen' };
const PUT = (body: object, keepalive = false) => fetch('/api/me/tour', { method: 'PUT', keepalive, credentials: 'same-origin',
  headers: { 'Content-Type': 'application/json', 'X-Akkoord': '1' }, body: JSON.stringify(body) });

async function load(): Promise<TourState> {
  try {
    // Opened in Scene without a band: Een avond organiseren comes first (§4.11).
    const r = await fetch('/api/me/tour' + (here().startsWith('/scene') ? '?place=scene' : ''), { credentials: 'same-origin' });
    if (r.ok) state = await r.json();
  } catch { /* offline: what we had */ }
  return state ?? empty();
}
async function save(body: object) {
  try {
    const r = await PUT(body);
    if (r.ok) state = await r.json();
  } catch { /* offline: this pause is lost; the chapter itself is not */ }
}
/** The progress as last read (for the line on Vandaag and Hulp, F18). */
export const tourState = () => state;

/** The person's role for the chapters' roles (design §4). */
function role(): Role {
  const tier = app.me?.tier ?? 'geen';
  // A coach is an invaller with the coach label (E97): the music chapters, not Invallen (§4 P6).
  if (tier === 'invaller' && app.me?.coach) return 'coach';
  if (tier === 'lid' || tier === 'invaller' || tier === 'aanhang') return tier;
  return app.me?.admin ? 'beheerder' : 'geen';
}
/** The chapters this person may open: those of their role, and a server's
 *  chapter for an admin who also plays in a band (F15). */
const mine = () => chapters().filter(c => c.chapter.roles.includes(role()) || !!app.me?.admin && c.chapter.roles.includes('beheerder'));
const eligible = () => !!app.me && mine().length > 0;
/** Whether this person has any chapter (the line on Vandaag and Hulp show the book only then). */
export const tourEligible = () => eligible();

/** The ids of the chapters this person may open, in book order (the line on Vandaag and Hulp, F18). */
export const myChapters = () => mine().map(c => c.id);
/** Read the progress anew (the line on Vandaag and Hulp, F18). */
export const loadTour = () => load();
/** Start chapter number n of the book (Hoe? in Begin hier, Laat het zien in Hoe werkt dit?);
 *  false when this person has no such chapter, so the caller can show the place instead. */
export function startNumber(n: number, opener: HTMLElement | null = null): boolean {
  const c = mine().find(x => x.n === n);
  if (!c || run) return false;
  void startTour(c.id, 0, opener);
  return true;
}
/** A chapter's name in the person's language. */
export const chapterName = (id: string) => nameOf(id);
/** The book as the person sees it (the chapter list, the line on Vandaag, Hulp): where they
 *  paused, the chapters Voor jou, the others and which are done. */
export async function tourParts() {
  const st = await load();
  const list = mine(), have = new Set(list.map(c => c.id));
  const done = new Set(st.chapters.filter(c => c.done_at).map(c => c.chapter));
  const top = forYou(st.for_you, have);
  const resume = st.resume && have.has(st.resume.chapter) ? st.resume : null;
  return { st, list, top, rest: list.filter(c => !top.includes(c.id)), done, resume };
}
// ---------- after Nu echt: the tour goes on (F22) ----------
// Nu echt ends the chapter's examples, not the tour: the real action happens on the
// real page, and Verder met de rondleiding stays on Vandaag and in Hulp with the next
// chapter and the chapter list, until the person starts a chapter, hides it with × or
// has done every chapter. Kept per person on this device; the chapters' progress is the
// account's (GET/PUT /api/me/tour), so the next chapter is the same on every device.
const GOON = 'akkoord.tourGoOn.';
/** The chapter that ended with Nu echt, while Verder met de rondleiding stands. */
export function goOnAfter(): string {
  try { return localStorage.getItem(GOON + owner()) ?? '' } catch { return '' }
}
function setGoOn(chapter: string) { try { if (chapter) localStorage.setItem(GOON + owner(), chapter); else localStorage.removeItem(GOON + owner()) } catch { /* private mode */ } }
/** × on Verder met de rondleiding. */
export const hideGoOn = () => setGoOn('');
/** What the bar offers: the next chapter (if any) after the one done with Nu echt. */
export async function goOnParts() {
  const after = goOnAfter();
  if (!after || !eligible()) return null;
  const { st, list, resume } = await tourParts();
  const have = new Set(list.map(c => c.id)), done = new Set(st.chapters.filter(c => c.done_at).map(c => c.chapter));
  const next = nextChapter(st.for_you, have, done, after);
  // Every chapter done and nothing paused: the tour is finished, the bar has done its work.
  if (!next && !resume && list.every(c => done.has(c.id))) { setGoOn(''); return null }
  return { after, next, resume };
}
/** The bar itself (Vandaag's Kop, the top of Hulp): one look everywhere. */
export function goOnHtml(id: string, p: { after: string; next: string; resume?: { chapter: string; step: number; shown: number } | null }) {
  return `<div class="tgoon" id="${id}" role="region" aria-label="${esc(t('tour.goOn'))}"><span class="tlIc" aria-hidden="true">${icon('compass')}</span>
    <p class="tgText"><b>${esc(t('tour.goOn'))}</b> <span class="small">${esc(t('tour.goOnText', { chapter: nameOf(p.after) }))}</span></p>
    <div class="tgBtns">${p.resume ? `<button type="button" class="pri" data-goon="next" data-chapter="${esc(p.resume.chapter)}" data-step="${p.resume.step}">${icon('start')} ${esc(t('tour.lineGoOn', { chapter: nameOf(p.resume.chapter), n: p.resume.shown || p.resume.step + 1 }))}</button>`
      : p.next ? `<button type="button" class="pri" data-goon="next" data-chapter="${esc(p.next)}">${icon('start')} ${esc(t('tour.cardNextChapter', { chapter: nameOf(p.next) }))}</button>` : ''}
    <button type="button" data-goon="book">${esc(t('tour.bookChapters'))}</button></div>
    <button type="button" class="tlX" data-goon="hide" aria-label="${esc(t('tour.goOnHide'))}" title="${esc(t('tour.goOnHide'))}">${icon('x')}</button></div>`;
}
/** Wire a drawn bar: next chapter, the list, ×. */
export function wireGoOn(el: HTMLElement) {
  el.addEventListener('click', e => {
    const b = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-goon]');
    if (!b) return;
    if (b.dataset.goon === 'next' && b.dataset.chapter) void startTour(b.dataset.chapter, +(b.dataset.step ?? 0), b);
    else if (b.dataset.goon === 'book') void openBook(b);
    else if (b.dataset.goon === 'hide') { hideGoOn(); el.remove(); toast(t('tour.lineHidden'), 5000) }
  });
}
export const GOON_CSS = `.tgoon{grid-column:1/-1;display:grid;grid-template-columns:auto minmax(0,1fr) auto;grid-template-areas:"ic text x" "btns btns btns";gap:8px 12px;align-items:center;
  padding:10px 4px 10px 12px;border:1px solid var(--line);border-radius:14px;background:color-mix(in srgb,var(--accent,var(--ink)) 6%,var(--bg,transparent))}
.tgoon .tlIc{grid-area:ic;display:inline-flex}.tgoon .tlIc .ic{width:22px;height:22px}
.tgoon .tgText{grid-area:text;margin:0;font-size:15px;line-height:1.35;overflow-wrap:anywhere}.tgoon .tgText .small{display:block;color:var(--mut)}
.tgoon .tgBtns{grid-area:btns;display:flex;flex-wrap:wrap;gap:8px}.tgoon .tgBtns button{min-height:44px}
.tgoon .tlX{grid-area:x;min-width:44px;min-height:44px;border:0;background:none;display:inline-flex;align-items:center;justify-content:center;border-radius:10px}
@media (min-width:701px){.tgoon{grid-template-columns:auto minmax(0,1fr) auto auto;grid-template-areas:"ic text btns x"}.tgoon .tgBtns{justify-content:flex-end}}`;

/** × on the line on Vandaag (or an existing member's tour opened from it). */
export async function hideLine() { await save({ line: 'hide' }) }

// ---------- the chapter list (§2.1) ----------

export async function openBook(opener?: HTMLElement | null) {
  if (!eligible() || run || document.getElementById('tourBook')) return;
  const { top, rest, done, resume } = await tourParts();
  const row = (id: string) => {
    const c = CATALOGUE.find(x => x.id === id)!, ch = chapter(id)!, ok = done.has(id);
    return `<button type="button" class="tbRow${ok ? ' done' : ''}" data-chapter="${id}">${icon(c.icon)}<span class="tbName">${esc(nameOf(id))}</span>`
      + `<span class="tbSteps small">${esc(tn('tour.bookSteps', ch.steps.length))}</span>`
      + `${ok ? `<span class="tbDone">${icon('check')}<span class="vh">${esc(t('tour.bookDone'))}</span></span>` : ''}<span class="tbGo" aria-hidden="true">${icon('right')}</span></button>`;
  };
  const { dialog: d, show } = formDialog('panel');
  d.id = 'tourBook';
  d.className = 'dlg';
  d.setAttribute('aria-labelledby', 'tourBookH');
  d.innerHTML = `<h2 id="tourBookH">${esc(t('tour.bookTitle'))}</h2><div class="ovBody">
    <p class="tbIntro">${esc(t('tour.bookIntro'))}</p>
    ${resume ? `<button type="button" class="pri tbResume" data-resume>${icon('start')} ${esc(t('tour.bookResume', { chapter: nameOf(resume.chapter), n: resume.shown || resume.step + 1 }))}</button>` : ''}
    ${top.length ? `<h3>${esc(t('tour.bookForYou'))}</h3><div class="tbList" data-list="voor-jou">${top.map(row).join('')}</div>` : ''}
    ${rest.length ? `<h3>${esc(t(top.length ? 'tour.bookAll' : 'tour.bookChapters'))}</h3>${DOMAINS.map(dm => {
      const part = rest.filter(c => c.domain === dm);
      return part.length ? `<details class="tbDomain"${top.length ? '' : ' open'}><summary>${esc(t(DOMAIN[dm]))} <span class="small">${part.length}</span></summary><div class="tbList">${part.map(c => row(c.id)).join('')}</div></details>` : '';
    }).join('')}` : ''}
    </div><div class="ovFoot"><button type="button" data-close>${esc(t('common.close'))}</button></div>`;
  document.body.append(d);
  d.addEventListener('close', () => d.remove(), { once: true });
  d.addEventListener('click', e => {
    const b = (e.target as HTMLElement).closest<HTMLButtonElement>('button');
    if (!b) return;
    if (b.hasAttribute('data-close')) d.close();
    else if (b.hasAttribute('data-resume') && resume) { d.close(); void startTour(resume.chapter, resume.step, opener) }
    else if (b.dataset.chapter) { d.close(); void startTour(b.dataset.chapter, 0, opener) }
  });
  show({ opener: opener ?? null });
}

// ---------- a chapter (§2.2–2.5) ----------

interface Run {
  ch: Chapter; member: string; opener: HTMLElement | null;
  present: boolean[]; i: number; tried: boolean; busy: boolean;
  leaving: '' | 'pause' | 'done' | 'real' | 'next'; next: string;
  root: HTMLElement; card: HTMLElement; ring: number; timers: number[]; poll: number;
  inerted: HTMLElement[]; described: HTMLElement | null;
}
let run: Run | null = null;

function visible(e: HTMLElement) {
  if (!e.isConnected || !e.getClientRects().length || e.closest('[hidden]')) return false;
  const s = getComputedStyle(e);
  return s.visibility === 'visible' && s.display !== 'none';
}
function resolve(name: string): HTMLElement[] {
  const f = anchors[name];
  const all = f ? f() : [...document.querySelectorAll<HTMLElement>(`[data-tour~="${CSS.escape(name)}"]`)];
  return all.filter(visible);
}
const boxOf = (els: HTMLElement[]): Box | null => union(els.map(e => { const r = e.getBoundingClientRect(); return { left: r.left, top: r.top, width: r.width, height: r.height } }));
const routeOf = (s: Step) => typeof s.route === 'function' ? s.route() : s.route;
const active = () => !!run && !run.leaving && run.member === owner();

async function go(path: string) {
  if (!run) return;
  // The query counts: Beheer's tabs (/beheer, /beheer?tab=bewaken) are one path.
  if (here() + location.search !== path) {
    history.replaceState(history.state, '', pagePath(path));
    await routeFn(active);
  }
  await frame();
}
async function anchorOf(s: Step, ms: number) {
  const end = Date.now() + ms;
  for (;;) {
    if (!active()) return [];
    const els = resolve(s.anchor);
    if (els.length) return els;
    if (Date.now() > end) return [];
    await wait(120);
  }
}
/** The plan's look (M71): like anchorOf, but a control that is late on a slow device is not
 *  called absent while the page is still loading or drawing (tourplan.ts anchorGone). */
async function anchorSettled(s: Step, ms: number) {
  const start = Date.now();
  let changed = start;
  const seen = new MutationObserver(list => { if (list.some(m => !(m.target instanceof Element ? m.target : m.target.parentElement)?.closest('#appTour'))) changed = Date.now() });
  seen.observe(document.body, { childList: true, subtree: true, attributes: true, characterData: true });
  try {
    for (;;) {
      if (!active()) return [];
      const els = resolve(s.anchor);
      if (els.length) return els;
      const now = Date.now();
      if (anchorGone({ elapsed: now - start, wait: ms, reads: callsInFlight(), quietFor: now - changed })) return [];
      await wait(120);
    }
  } finally { seen.disconnect() }
}

function build(): { root: HTMLElement; card: HTMLElement } {
  const root = document.createElement('div');
  root.id = 'appTour';
  root.innerHTML = `<div class="tourSafe" aria-hidden="true"></div><div class="tourShade" aria-hidden="true"></div><div class="tourBlock" aria-hidden="true"></div>
    <div class="tourRing" aria-hidden="true" hidden></div><div class="tourRing tourRing2" aria-hidden="true" hidden></div>
    <div class="tourStrip"><span class="tsText"></span><span class="tsDots" aria-hidden="true"></span><button type="button" class="sm" data-later>${esc(t('tour.cardLater'))}</button></div>
    <section class="tourCard" role="region" aria-labelledby="tourTitle"><div class="tcBody">
      <div class="tcHead"><span id="tourCount"></span><button type="button" class="sm" data-later>${esc(t('tour.cardLater'))}</button></div>
      <div aria-live="polite" aria-atomic="true"><h2 id="tourTitle" tabindex="-1"></h2><p id="tourText"></p><p id="tourTry" hidden></p></div>
    </div><div class="tcActs">
      <div class="tcFoot"><button type="button" data-prev>${esc(t('tour.back'))}</button><button type="button" class="pri" data-next></button></div>
      <div class="tcEnd" hidden><button type="button" class="pri" data-real hidden></button><button type="button" class="lnk" data-nextch hidden></button><p class="tcStop small" hidden></p><button type="button" class="lnk" data-stop hidden></button></div>
    </div></section>`;
  return { root, card: root.querySelector<HTMLElement>('.tourCard')! };
}

/** During a kijk step everything but the tour is inert (§2.2); a probeer step frees it. */
function inert(on: boolean) {
  if (!run) return;
  if (on) {
    // Every kijk step again: the page may have drawn new parts since.
    for (const e of document.body.children) if (e instanceof HTMLElement && e !== run.root && !e.inert && !e.matches('script,dialog')) { e.inert = true; run.inerted.push(e) }
    run.root.dataset.inert = String(run.inerted.length);
  } else {
    for (const e of run.inerted) e.inert = false;
    run.inerted = [];
    delete run.root.dataset.inert;
  }
}

function clearStep() {
  if (!run) return;
  // What the person opened on a probeer step (a menu, a sound) does not stay behind on the next.
  if (run.root.dataset.ready) {
    try { run.ch.steps[run.i]?.after?.() } catch { /* the step's own cleanup must not stop the tour */ }
    document.querySelector('.pop.ctx')?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  }
  for (const n of run.timers) clearTimeout(n);
  run.timers = [];
  clearInterval(run.poll);
  if (run.described) { run.described.removeAttribute('aria-describedby'); run.described = null }
}

function ringAt(box: Box | null, second: Box | null = null) {
  const two = run!.root.querySelector<HTMLElement>('.tourRing2')!;
  if (second) Object.assign(two.style, { left: second.left - 6 + 'px', top: second.top - 6 + 'px', width: second.width + 12 + 'px', height: second.height + 12 + 'px' });
  two.hidden = !second;
  const ring = run!.root.querySelector<HTMLElement>('.tourRing:not(.tourRing2)')!;
  if (box) Object.assign(ring.style, { left: box.left - 6 + 'px', top: box.top - 6 + 'px', width: box.width + 12 + 'px', height: box.height + 12 + 'px' });
  ring.hidden = !box;
}
const shade = (holes: Box[]) => { run!.root.querySelector<HTMLElement>('.tourShade')!.style.clipPath = `path(evenodd, "${shadePath(innerWidth, innerHeight, holes)}")` };

/** Ring, shade and card in place for the current step. */
function place() {
  const r = run;
  if (!r || r.leaving || r.root.dataset.step === 'wayfinder') return;
  const looking = !!r.root.dataset.looking, s = r.ch.steps[r.i];
  // A step with a second control ("then the avatar") rings both at once: nothing moves while the person reads.
  const els = looking ? [] : resolve(s.anchor);
  const box = boxOf(els);
  // A control of the app bar or the rail itself; any other keeps its ring below the app header (F23).
  const chrome = els.some(e => !!e.closest('header.top,nav.rail'));
  const thenBox = !looking && s.then ? boxOf(resolve(s.then)) : null;
  const tryBox = !looking && s.kind === 'probeer' && s.try ? boxOf(resolve(s.try.anchor)) : null;
  const w = innerWidth, h = innerHeight, isPhone = phone();
  const bar = document.querySelector<HTMLElement>('nav.rail')?.getBoundingClientRect();
  const head = document.querySelector<HTMLElement>('header.top')?.getBoundingClientRect();
  // The strip on top gives way when the ring is up there (the avatar).
  r.root.classList.toggle('stripLow', !isPhone && !!box && box.top - 6 < 48);
  const strip = r.root.querySelector<HTMLElement>('.tourStrip')!.getBoundingClientRect();
  const barBox = bar ? { left: bar.left, top: bar.top, width: bar.width, height: bar.height } : null;
  // The safe area (notch, rounded corners, the keyboard): .tourSafe has its insets.
  const safe = r.root.querySelector<HTMLElement>('.tourSafe')!.getBoundingClientRect();
  const view = isPhone
    ? { w, h, left: safe.left, right: safe.right, top: Math.max(safe.top, head && head.bottom > 0 ? head.bottom : 0), bottom: Math.min(safe.bottom, barBox && barBox.top > h / 2 && !(box && overlaps(box, barBox)) ? barBox.top : h) }
    : { w, h, left: safe.left, right: safe.right, top: Math.max(safe.top, strip.height && strip.top < h / 2 ? strip.bottom : 0, head && head.bottom > 0 && !chrome ? head.bottom : 0), bottom: Math.min(safe.bottom, strip.height && strip.top > h / 2 ? strip.top : h) };
  const card = r.card;
  // Only the words scroll (.tcBody), so its arrow can stand outside the card and its buttons
  // (Terug, Volgende, Nu echt) are never cut off below a phone's 45 % (F23).
  const max = isPhone ? Math.min(Math.round(h * 0.45), view.bottom - view.top - 16) : view.bottom - view.top - 16;
  card.style.setProperty('--tc-max', max + 'px');
  const body = card.querySelector<HTMLElement>('.tcBody')!, acts = card.querySelector<HTMLElement>('.tcActs')!;
  const p = placeCard(view, box ? { left: box.left - 6, top: box.top - 6, width: box.width + 12, height: box.height + 12 } : null, { w: card.offsetWidth, h: Math.min(body.scrollHeight + acts.offsetHeight, max) + 2 }, isPhone);
  Object.assign(card.style, { left: p.left + 'px', top: p.top + 'px', width: p.width + 'px' });
  moreBelow(body);
  card.dataset.side = p.side;
  // A control taller than the room (a long tile, the rail): the ring keeps to
  // the part on screen beside the card and the strip, never under them.
  let ringBox = box;
  if (box) {
    const c = { left: p.left, top: p.top, width: p.width, height: card.offsetHeight };
    let top = Math.max(box.top, view.top + 6), bottom = Math.min(box.top + box.height, view.bottom - 6);
    if (overlaps(c, { left: box.left - 6, top: top - 6, width: box.width + 12, height: bottom - top + 12 })) {
      if (c.top > (top + bottom) / 2) bottom = Math.min(bottom, c.top - 12); else top = Math.max(top, c.top + c.height + 12);
    }
    if (bottom - top >= 16) ringBox = { left: box.left, top, width: box.width, height: bottom - top };
  }
  // On a probeer step, what the try opens (a menu, Podium) is shown and tappable through the shade.
  const opened = !looking && s.kind === 'probeer' ? openedBoxes() : [];
  // Podium covers the page: the ring stays off the control hidden under it.
  if (opened.length && [...document.querySelectorAll<HTMLElement>('#stage:not([hidden])')].some(visible)) ringBox = null;
  // The second control only while it is in view: never a ring on the app's bar over a message scrolled under it.
  const thenChrome = !!s.then && resolve(s.then).some(e => !!e.closest('header.top,nav.rail'));
  const thenSeen = !!thenBox && (thenChrome || (thenBox.top >= view.top - 1 && thenBox.top + thenBox.height <= view.bottom + 1));
  const second = thenBox && thenSeen && !(ringBox && overlaps(thenBox, ringBox)) ? thenBox : null;
  shade([ringBox, second, tryBox, ...opened].filter((b): b is Box => !!b));
  ringAt(ringBox, second);
  if (box && p.side !== 'none') card.style.setProperty('--arrow', Math.round(['left', 'right'].includes(p.side)
    ? Math.max(18, Math.min(p.height - 18, box.top + box.height / 2 - p.top))
    : Math.max(18, Math.min(p.width - 18, box.left + box.width / 2 - p.left))) + 'px');
}

/** Words that scroll fade out at the bottom until the end is in view. */
function moreBelow(body: HTMLElement) {
  body.classList.toggle('more', body.scrollTop + body.clientHeight < body.scrollHeight - 2);
  body.onscroll ??= () => moreBelow(body);
}

/** Menus and full screens a probeer step opened from the ringed control. */
function openedBoxes(): Box[] {
  return [...document.querySelectorAll<HTMLElement>('.pop, #stage:not([hidden])')].filter(visible).map(e => { const r = e.getBoundingClientRect(); return { left: r.left, top: r.top, width: r.width, height: r.height } });
}

function text(s: Step, part: 'title' | 'lead' | 'text') {
  const key = !phone() && s.desk?.[part] || s[part];
  return t(key, s.vars?.());
}

function draw() {
  if (!run) return;
  const r = run, s = r.ch.steps[r.i], card = r.card;
  const { n, total } = counter(r.present, r.i);
  const name = nameOf(r.ch.id);
  const last = nextPresent(r.present, r.i, 1) < 0;
  r.root.dataset.step = r.ch.id + '.' + r.i;
  r.root.dataset.kind = s.kind;
  r.root.dataset.anchor = s.anchor;
  delete r.root.dataset.looking;
  card.querySelector('#tourCount')!.textContent = t('tour.cardCount', { chapter: name, n, total });
  r.root.querySelector('.tsText')!.textContent = t('tour.cardStrip', { chapter: name, n, total });
  r.root.querySelector('.tsDots')!.innerHTML = Array.from({ length: total }, (_, k) => `<i${k + 1 === n ? ' class="on"' : k + 1 < n ? ' class="past"' : ''}></i>`).join('');
  card.querySelector('#tourTitle')!.textContent = text(s, 'title');
  card.querySelector('#tourText')!.innerHTML = `<b>${esc(text(s, 'lead'))}</b> ${esc(text(s, 'text'))}`;
  const tryLine = card.querySelector<HTMLElement>('#tourTry')!;
  tryLine.hidden = s.kind !== 'probeer';
  tryLine.innerHTML = s.kind === 'probeer' && s.try ? (r.tried ? esc(t(s.try.done, s.vars?.())) : `<b>${esc(t('tour.cardTry'))}</b> ${esc(t(s.try.say, s.vars?.()))}`) : '';
  const prev = card.querySelector<HTMLButtonElement>('[data-prev]')!, next = card.querySelector<HTMLButtonElement>('[data-next]')!;
  prev.disabled = nextPresent(r.present, r.i, -1) < 0;
  const fw = forward(s.kind, r.tried, last);
  next.textContent = t(fw === 'skip' ? 'tour.cardSkip' : fw === 'done' ? 'tour.cardDone' : 'tour.next');
  next.disabled = false;
  next.dataset.fw = fw;
  const end = card.querySelector<HTMLElement>('.tcEnd')!, real = end.querySelector<HTMLButtonElement>('[data-real]')!, nextch = end.querySelector<HTMLButtonElement>('[data-nextch]')!;
  const realOn = last && !!r.ch.end && !r.ch.end.skipIf?.();
  real.hidden = !realOn;
  if (realOn) real.textContent = t('tour.cardReal', { action: t(r.ch.end!.label) });
  const st = state ?? empty();
  r.next = last ? nextChapter(st.for_you, new Set(mine().map(c => c.id)), new Set(st.chapters.filter(c => c.done_at).map(c => c.chapter)), r.ch.id) : '';
  nextch.hidden = !r.next;
  if (r.next) nextch.textContent = t('tour.cardNextChapter', { chapter: nameOf(r.next) });
  // A new member of a full band, after De set en het podium (design §4 P2, R3): when and what is
  // known now; one tap ends here, and the line on Vandaag goes. The other chapters stay under Hulp.
  const stopOn = last && r.ch.id === 'set' && st.for_you[0] === 'plannen' && st.for_you[1] === 'set';
  const stopText = end.querySelector<HTMLElement>('.tcStop')!, stop = end.querySelector<HTMLButtonElement>('[data-stop]')!;
  stopText.hidden = stop.hidden = !stopOn;
  if (stopOn) { stopText.textContent = t('tour.cardStopText', { help: t('menu.help') }); stop.textContent = t('tour.cardStop') }
  end.hidden = real.hidden && nextch.hidden && !stopOn;
}

function scrollTo(el: HTMLElement) {
  if (el.closest('nav.rail,header.top')) return;
  const keep = el.style.scrollMarginTop;
  // A control taller than most of a desk's screen starts below the header, as on a phone (centred, its top went under it).
  const start = phone() || el.getBoundingClientRect().height > innerHeight * 0.6;
  if (start) el.style.scrollMarginTop = '72px';
  el.scrollIntoView({ block: start ? 'start' : 'center', inline: 'nearest', behavior: 'instant' });
  el.style.scrollMarginTop = keep;
}

/** Move to step i, searching on in direction d past steps whose anchor is gone. */
async function show(i: number, d: 1 | -1 = 1) {
  const r = run;
  if (!r || r.busy) return;
  r.busy = true;
  clearStep();
  delete r.root.dataset.ready;
  r.card.querySelectorAll<HTMLButtonElement>('.tcFoot button').forEach(b => b.disabled = true);
  try {
    for (let j = i; j >= 0 && j < r.present.length; j = nextPresent(r.present, j, d)) {
      if (!r.present[j]) continue;
      const s = r.ch.steps[j];
      if (s.wayfinder) await wayfind(s.wayfinder);
      if (!active()) return;
      await go(routeOf(s));
      const els = await anchorOf(s, s.wait ?? 2500);
      if (!active()) return;
      // Gone since the plan (the page is still drawing): the step shows its words without a ring and
      // the ring comes as soon as the control is there; a step is never skipped behind the person's back.
      r.i = j; r.tried = false; r.ring = 0;
      if (els.length) scrollTo(els[0]);
      draw();
      await frame();
      if (s.kind === 'probeer') {
        inert(false);
        r.root.classList.add('trying');
        const target = s.try ? resolve(s.try.anchor)[0] : els[0];
        if (target) { target.setAttribute('aria-describedby', 'tourText'); r.described = target; target.focus({ preventScroll: true }) }
        let opened = '';
        r.poll = window.setInterval(() => {
          if (run !== r) return;
          // A menu or Podium opened or closed, or the control moved (the page drew again): the shade follows.
          const now = [...openedBoxes(), boxOf(resolve(s.try?.anchor ?? s.anchor)), boxOf(resolve(s.anchor))].map(b => b ? [b.left, b.top, b.width, b.height].map(Math.round).join() : '-').join('|');
          if (now !== opened) {
            opened = now;
            // While the person uses a menu the try opened, the card steps aside (it would cover the menu on a phone).
            r.root.classList.toggle('aside', !!document.querySelector('.pop') && [...document.querySelectorAll<HTMLElement>('.pop')].some(visible));
            place();
          }
          if (r.tried || !s.try?.until()) return;
          r.tried = true; draw(); place();
        }, 200);
      } else {
        r.root.classList.remove('trying', 'aside');
        inert(true);
        r.card.querySelector<HTMLElement>('#tourTitle')!.focus({ preventScroll: true });
        // The control may still settle (its data arrives, a line grows): the ring follows it.
        // Compared with the box the ring was placed on, so a shift before the first tick is followed too.
        const key = () => [s.anchor, s.then].map(n => { const b = n ? boxOf(resolve(n)) : null; return b ? [b.left, b.top, b.width, b.height].map(Math.round).join() : '-' }).join('|');
        let at = key();
        r.poll = window.setInterval(() => {
          if (run !== r) return;
          const now = key();
          if (now !== at) { place(); at = now }
        }, 250);
      }
      place();
      r.root.dataset.ready = '1';
      return;
    }
    // Nothing left that way: forward is the end of the chapter.
    if (d === 1) { r.busy = false; leave('done') }
  } finally {
    if (run === r) r.busy = false;
  }
}

/** §2.4: at 390, a place behind Meer is first shown there. Not a counted step. */
async function wayfind(nav: string) {
  const r = run!;
  const link = document.querySelector<HTMLAnchorElement>(`nav.rail a[data-nav="${nav}"]`), more = $('railMore');
  if (!phone() || !link || link.offsetWidth || !more?.offsetWidth || !moreTabs().includes(link)) return;
  // The place's own name, without the badge count the rail adds ("Opnames0").
  const bare = link.cloneNode(true) as HTMLElement;
  bare.querySelectorAll('[hidden], [id$="Badge"], .tabn, svg').forEach(e => e.remove());
  const label = (bare.textContent ?? '').trim() || t('rail.' + nav);
  r.root.dataset.step = 'wayfinder';
  r.card.querySelector('#tourTitle')!.textContent = nameOf(r.ch.id);
  r.card.querySelector('#tourText')!.textContent = t('tour.wayfinder', { name: label });
  r.card.querySelector<HTMLElement>('#tourTry')!.hidden = true;
  inert(true);
  // A tap on the ringed control or on Volgende: never a timer, the person reads at their own pace.
  const next = r.card.querySelector<HTMLButtonElement>('[data-next]')!;
  next.textContent = t('tour.next');
  const point = (el: HTMLElement) => new Promise<void>(done => {
    const b = el.getBoundingClientRect(), box = { left: b.left, top: b.top, width: b.width, height: b.height };
    ringAt(box); shade([box]);
    next.disabled = false;
    const block = r.root.querySelector<HTMLElement>('.tourBlock')!;
    const tap = (e: MouseEvent) => { if (e.clientX >= b.left - 6 && e.clientX <= b.right + 6 && e.clientY >= b.top - 6 && e.clientY <= b.bottom + 6) finish() };
    const gone = window.setInterval(() => { if (!active()) finish() }, 300);
    function finish() { clearInterval(gone); block.removeEventListener('click', tap); next.removeEventListener('click', finish); next.disabled = true; done() }
    block.addEventListener('click', tap);
    next.addEventListener('click', finish);
  });
  await point(more);
  if (!active()) return;
  more.click();
  let item: HTMLElement | undefined;
  for (let k = 0; k < 20 && !item; k++) {
    item = [...document.querySelectorAll<HTMLElement>('.pop.ctx button')].find(b => b.textContent?.trim().startsWith(label));
    if (!item) await wait(50);
  }
  if (item && active()) await point(item);
  document.querySelector('.pop.ctx')?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  ringAt(null);
}

/** Which steps are there, each looked for on its own screen, so the counter
 *  counts only those (§9 F10). */
async function plan(r: Run) {
  r.root.dataset.looking = '1';
  r.card.querySelector('#tourTitle')!.textContent = nameOf(r.ch.id);
  r.card.querySelector('#tourText')!.textContent = t('tour.cardLooking');
  r.card.querySelector('#tourCount')!.textContent = '';
  r.card.querySelector<HTMLElement>('#tourTry')!.hidden = true;
  r.card.querySelector<HTMLElement>('.tcEnd')!.hidden = true;
  r.card.querySelectorAll<HTMLButtonElement>('.tcFoot button').forEach(b => b.disabled = true);
  place();
  for (const [j, s] of r.ch.steps.entries()) {
    if (!active()) return;
    if (s.skipIf?.()) { r.present[j] = false; continue }
    await go(routeOf(s));
    r.present[j] = (await anchorSettled(s, s.wait ?? 2500)).length > 0;
  }
}

/** Start chapter id at step from (Verder: where the account paused). */
export async function startTour(id: string, from = 0, opener: HTMLElement | null = null, again = false) {
  const ch = chapter(id);
  if (!ch || !app.me || (run && !again)) return;
  const prev = again ? run : null;
  if (!prev) history.pushState({ tour: id }, '', location.href); // Later verder and the back button return here
  const { root, card } = prev ? { root: prev.root, card: prev.card } : build();
  run = { ch, member: owner(), opener: opener ?? prev?.opener ?? null, present: ch.steps.map(() => true), i: from, tried: false, busy: false,
    leaving: '', next: '', root, card, ring: 0, timers: [], poll: 0, inerted: prev?.inerted ?? [], described: null };
  root.dataset.chapter = id;
  // Het hoognodige: large letters, a thick edge, one button per step (F15).
  root.classList.toggle('simple', !!ch.simple);
  delete root.dataset.ready;
  if (!root.isConnected) document.body.append(root);
  document.documentElement.dataset.tourRun = id; // the phone's scroll tail (app.html)
  inert(true);
  card.querySelector<HTMLElement>('#tourTitle')!.focus({ preventScroll: true });
  for (const f of hooks.begin) await f(ch);
  await plan(run);
  if (!active()) return;
  const at = resumeAt(run.present, from);
  if (at < 0) { toast(t('tour.cardNothing', { chapter: nameOf(id) }), 5000); leave('done'); return }
  await show(at);
}
/** The chapter list, e.g. from Hulp (F18). */
export const openTour = (opener?: HTMLElement | null) => openBook(opener);

/** Stop: pause (Later verder, Esc, back), done (Klaar), real (Nu echt), next (Volgend hoofdstuk). */
function leave(how: Run['leaving']) {
  const r = run;
  if (!r || r.leaving || r.busy) return;
  r.leaving = how;
  clearStep();
  if (how === 'pause') void save(pauseAt(r));
  else void save({ chapter: r.ch.id, done: true });
  if (how === 'next') { for (const f of hooks.end) void f(r.ch); void startTour(r.next, 0, r.opener, true); return }
  // Pop our history entry: the app routes back to where the chapter began.
  history.back();
}

/** Later verder: the step's index and its number on the card. */
const pauseAt = (r: Run) => ({ chapter: r.ch.id, step: r.i, shown: counter(r.present, r.i).n });

function teardown(r: Run) {
  clearStep();
  for (const e of r.inerted) e.inert = false;
  r.root.remove();
  delete document.documentElement.dataset.tourRun;
  if (run === r) run = null;
}

async function after(r: Run) {
  teardown(r);
  // The end hooks (the examples, F11) run once the chapter has left. Clearing the
  // examples may load the page anew; Nu echt then runs after that load (initTour).
  const o = r.opener;
  // Written only as the page unloads: until the examples are gone their storage is a shadow (tourmock.ts).
  document.documentElement.dataset.tourEnding = '1'; // the chapter is still ending (tests wait for it)
  ending = { how: r.leaving, chapter: r.ch.id, n: counter(r.present, r.i).n, focus: o?.id || (o?.hasAttribute('data-tour-start') ? 'data-tour-start' : '') };
  // A hook that answers true loads the page anew: the rest happens after that load (afterReload).
  let reloading = false;
  for (const f of hooks.end) reloading = (await f(r.ch)) === true || reloading;
  if (reloading) return;
  ending = null;
  delete document.documentElement.dataset.tourEnding;
  if (r.leaving === 'real' && r.ch.end) {
    setGoOn(r.ch.id);
    await routeFn();
    await r.ch.end.run();
    return;
  }
  if (r.leaving === 'pause') toast(t('tour.cardPaused', { chapter: nameOf(r.ch.id), n: counter(r.present, r.i).n }), 5000);
  await frame();
  // The page may have been drawn anew: the same control, by id or as Begin hier.
  // On Hulp a chapter's row (its Verder button is gone once the chapter is done).
  const back = o?.isConnected ? o : (o?.id ? document.getElementById(o.id) : o?.hasAttribute('data-tour-start') ? document.querySelector<HTMLElement>('[data-tour-start]') : null)
    ?? document.querySelector<HTMLElement>(`#hulpTour [data-chapter="${r.ch.id}"]`);
  back?.focus({ preventScroll: true });
}

/** After the page loaded anew while a chapter ended (see after): its pause line, Nu echt, or focus back on the opener. */
async function afterReload(a: { how: Run['leaving']; chapter: string; n: number; focus: string }) {
  document.documentElement.dataset.tourEnding = '1';
  try { await finishReload(a) } finally { delete document.documentElement.dataset.tourEnding }
}
async function finishReload(a: { how: Run['leaving']; chapter: string; n: number; focus: string }) {
  // The app first draws the page it loaded (main.ts sets data-ready), then the chapter's end follows.
  for (let k = 0; k < 150 && document.body.dataset.ready !== '1'; k++) await new Promise(f => setTimeout(f, 100));
  if (a.how === 'pause') toast(t('tour.cardPaused', { chapter: nameOf(a.chapter), n: a.n }), 5000);
  const end = chapter(a.chapter)?.end;
  if (a.how === 'real' && end) { setGoOn(a.chapter); await end.run(); return }
  for (let k = 0; k < 40 && a.focus; k++) {
    const back = (a.focus === 'data-tour-start' ? document.querySelector<HTMLElement>('[data-tour-start]') : document.getElementById(a.focus))
      ?? document.querySelector<HTMLElement>(`#hulpTour [data-chapter="${a.chapter}"]`);
    if (back && visible(back)) { back.focus({ preventScroll: true }); return }
    await new Promise(f => setTimeout(f, 100));
  }
}

/** An old device finished the six-step tour (akkoord.tour.<owner>): that is chapter 1 done, once. */
function migrate() {
  let seen = false;
  try {
    for (const k of Object.keys(localStorage)) if (k.startsWith('akkoord.tour.')) { seen ||= localStorage.getItem(k) === 'true'; removeStored(k) }
  } catch { return }
  if (seen) void save({ chapter: 'akkoord', done: true });
}

/** How a chapter ended, kept over the page load that clearing its examples may need (see after). */
const AFTER = 'akkoord.tourAfter';
let ending: Parameters<typeof afterReload>[0] | null = null;

export function initTour(route: Route) {
  routeFn = route;
  let pending: Parameters<typeof afterReload>[0] | null = null;
  try { pending = JSON.parse(sessionStorage.getItem(AFTER) || 'null'); sessionStorage.removeItem(AFTER) } catch { /* nothing kept */ }
  if (pending) on('me', () => { const a = pending; pending = null; if (a && app.me) void afterReload(a) });
  on('me', () => {
    if (app.me) migrate();
    if (run && run.member !== owner()) { const r = run; r.leaving ||= 'pause'; void save(pauseAt(r)); teardown(r) }
  });
  document.addEventListener('click', e => {
    const opener = (e.target as Element).closest<HTMLElement>('[data-tour-start]');
    if (opener && !run) { void openBook(opener); return }
    if (!run) return;
    const b = (e.target as Element).closest<HTMLButtonElement>('#appTour button');
    if (!b || b.disabled) return;
    if (b.hasAttribute('data-later')) { run.busy = false; leave('pause') }
    else if (b.hasAttribute('data-prev')) void show(nextPresent(run.present, run.i, -1), -1);
    else if (b.hasAttribute('data-next')) {
      if (b.dataset.fw === 'done') leave('done');
      else void show(nextPresent(run.present, run.i, 1), 1);
    } else if (b.hasAttribute('data-real')) leave('real');
    else if (b.hasAttribute('data-nextch')) leave('next');
    else if (b.hasAttribute('data-stop')) { void hideLine(); leave('done') }
  });
  // Esc is Later verder, unless it closes a menu or dialog first.
  document.addEventListener('keydown', e => {
    if (!run || e.key !== 'Escape' || !e.isTrusted || e.isComposing || document.querySelector('.pop.ctx, dialog[open]')) return;
    e.preventDefault(); e.stopPropagation();
    run.busy = false;
    leave('pause');
  }, true);
  // The back button (or anything else that pops our entry): Later verder.
  addEventListener('popstate', () => {
    const r = run;
    if (!r) return;
    if (!r.leaving) { r.leaving = 'pause'; void save(pauseAt(r)) }
    void after(r);
  });
  // A link or the address bar: the step is kept as Later verder.
  addEventListener('pagehide', () => { if (ending) try { sessionStorage.setItem(AFTER, JSON.stringify(ending)) } catch { /* private mode */ } });
  addEventListener('pagehide', () => { if (run && !run.leaving) void PUT(pauseAt(run), true).catch(() => {}) });
  addEventListener('resize', () => place());
  addEventListener('scroll', () => { if (run && !run.busy) place() }, true);
}
