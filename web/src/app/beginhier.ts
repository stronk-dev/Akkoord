// Begin hier per role (UX §4ad, *Begin hier per role*; startbegin.go): one
// tile on Vandaag per band, and one for an organiser's evening or an account
// without a band. The server derives every row from the band's own state;
// this file only draws it: the role in the heading, "3 van 6" with a thin
// bar, the open rows first and the ticked rows greyed at the bottom, Hoe? on
// a row when the tour (F10) or the place's own Hoe werkt dit? (F17) is there
// (Zeg of je komt carries Kan and Kan niet instead, as the push does, S49),
// and Niet meer tonen in the tile's ⋯ menu, with Ongedaan maken. Hulp shows
// what was hidden (beginHidden) and brings it back.
import { api, band as tabBand, esc, menu, undoToast, toast } from './core.ts';
import { bandReadonly } from './bandgate.ts';
import { icon } from './icons.ts';
import { t, tn, locale } from './i18n.ts';
import { dayText, eventName } from './firstday.ts';
import { coversSaid } from './plannerpure.ts';

export interface BeginRow {
  kind: string; icon: string; title: string; hint?: string; href: string; group?: string; band?: string;
  done?: boolean; chapter?: number; place?: string;
  details?: { day?: string; part?: string; kind?: string; state?: string; start?: string; name?: string; place?: string; n?: number; covers?: Covered[] };
}
export interface BeginList {
  kind: string; band?: string; slug?: string; rows: BeginRow[];
  /** The band takes no changes now (the server's band status, any band; S49). */
  readonly?: boolean;
  total: number; done: number; open: number; klaar?: boolean; new?: boolean;
}

/** One date an answer for the day part covers (the server's store.Covered). */
export interface Covered { id: number; kind: string; start?: string; state?: string }
/** S96 B5 (leader 23 Dec, Q2): Kan or Kan niet answers for the whole dagdeel, so with two or more
 *  live dates in it the line under the buttons names them (*Geldt voor beide: repetitie 19:00 ·
 *  optreden 21:30*). Vandaag's Kom je? (cls tkcov) and Begin hier's Zeg of je komt (bgcov) draw
 *  the same line; nothing for a dagdeel with one date. */
export function coversLine(covers: Covered[] | undefined, cls: string): string {
  const said = coversSaid(covers ?? [], e => [eventName(e.kind).toLocaleLowerCase(locale()), e.start].filter(Boolean).join(' '));
  return said ? `<p class="${cls} small">${icon('layers')} <span>${esc(t(said[0], said[1]))}</span></p>` : '';
}

// ---- Hoe? (the tour chapter, F10; or the place's Hoe werkt dit?, F17) ----
/** A way to show how a row is done: returns false when it cannot (no such chapter or place). */
export type HowTo = (chapter: number, place: string, href: string) => boolean;
const ways: HowTo[] = [];
/** The tour (F10) and the explanation per place (F17) register here; the
 *  first that can show the row's chapter or place does. */
export function onHowTo(h: HowTo) { ways.push(h) }
export const hasHowTo = () => ways.length > 0;
function howTo(chapter: number, place: string, href: string) {
  for (const h of ways) if (h(chapter, place, href)) return true;
  return false;
}

// ---- the words (one key each, so every language says the same) ----
const ROLE: Record<string, string> = {
  founder: 'begin.roleFounder', lid: 'begin.roleLid', lid_few: 'begin.roleLid', invaller: 'begin.roleInvaller', coach: 'begin.roleCoach',
  aanhang: 'begin.roleAanhang', host: 'begin.roleHost', noband: 'begin.roleNoband',
};
/** Title and hint per kind of row that has no facts of its own. */
const ROW: Record<string, [string, string]> = {
  begin_songs: ['begin.songs', 'begin.songsHint'], begin_invite: ['begin.invite', 'begin.inviteHint'],
  roles: ['begin.roles', 'begin.rolesHint'], begin_plan: ['begin.plan', 'begin.planHint'],
  begin_setlist: ['begin.setlist', 'begin.setlistHint'], begin_record: ['begin.record', 'begin.recordHint'],
  begin_work: ['begin.work', 'begin.workHint'], recovery: ['begin.way', 'begin.wayHint'],
  begin_date: ['begin.date', 'begin.dateHint'], begin_gig: ['begin.gig', 'begin.gigHint'],
  begin_listen: ['begin.listen', 'begin.listenHint'], begin_notify: ['begin.notify', 'begin.notifyHint'],
  host_night: ['begin.hostNight', 'begin.hostNightHint'], host_open: ['begin.hostOpen', 'begin.hostOpenHint'],
  host_share: ['begin.hostShare', 'begin.hostShareHint'], host_list: ['begin.hostList', 'begin.hostListHint'],
  noband_card: ['begin.card', 'begin.cardHint'], noband_scene: ['begin.scene', 'begin.sceneHint'],
  noband_join: ['begin.join', 'begin.joinHint'],
  coach_bands: ['begin.coachBands', 'begin.coachBandsHint'], coach_react: ['begin.coachReact', 'begin.coachReactHint'],
};
/** The row's title and hint in the person's language, from its kind and
 *  facts (never from the server's Dutch); list: the list's kind. */
export function beginText(r: BeginRow, list = ''): { title: string; hint: string } {
  const d = r.details ?? {}, day = d.day ? dayText(d.day) : '';
  const gig = d.kind === 'optreden';
  switch (r.kind) {
    case 'begin_planner':
      if (!d.day) return { title: t('begin.answer'), hint: t('begin.answerHint') };
      return { title: t(gig ? 'begin.answerGig' : 'begin.answerReh', { day }),
        hint: [t('begin.answerHint'), d.state === 'voorstel' ? t('begin.stateVoorstel') : d.state === 'optie' ? t('begin.stateOptie') : '', d.start ?? ''].filter(Boolean).join(' · ') };
    case 'begin_set':
      if (!d.day) return { title: t('begin.set'), hint: t('rail.setlijsten') };
      // W33: the next date with a set, a rehearsal as much as a gig, says which it is.
      return { title: t(d.kind === 'repetitie' ? 'begin.setForReh' : gig ? 'begin.setForGig' : 'begin.setFor', { day }), hint: [d.name ?? '', d.n ? tn('firstday.song', d.n) : ''].filter(Boolean).join(' · ') };
    case 'begin_take':
      if (!d.day) return { title: t('begin.take'), hint: t('rail.opnames') };
      return { title: t(d.kind === 'repetitie' ? 'begin.takeReh' : gig ? 'begin.takeGig' : 'begin.takeOther', { day }), hint: t('rail.opnames') + ' · ' + day };
    case 'coach_set':
      if (!d.day) return { title: t('begin.coachSet'), hint: t('rail.setlijsten') };
      return { title: t('begin.coachSetFor', { day }), hint: [d.name ?? '', d.n ? tn('firstday.song', d.n) : ''].filter(Boolean).join(' · ') };
    case 'begin_add': return { title: t('begin.add'), hint: d.n ? tn('begin.addHint', d.n) : t('begin.addEmpty') };
    case 'begin_learn': return { title: t('begin.learn'), hint: d.n ? tn('begin.learnHint', d.n) : t('begin.learnKey') };
    case 'begin_rsvp': return { title: day ? t('begin.rsvpOn', { day }) : t('begin.answer'), hint: t('begin.rsvpHint') };
    case 'recovery': return { title: t(list === 'invaller' ? 'begin.wayBack' : 'begin.way'), hint: t('begin.wayHint') };
  }
  const k = ROW[r.kind];
  return k ? { title: t(k[0]), hint: t(k[1]) } : { title: r.title, hint: r.hint ?? '' };
}
/** "3 van 6" and a thin bar; the words lead for screen readers (Basis uses it too). */
export function progress(done: number, total: number, id = ''): string {
  const pct = total ? Math.round(done / total * 100) : 0;
  return `<p class="bgprog"${id ? ` id="${esc(id)}"` : ''}><span class="bgcount">${esc(t('begin.progress', { done, total }))}</span>
    <span class="bgbar" aria-hidden="true"><i style="width:${pct}%"></i></span></p>`;
}

/** The tile's id per kind of list (the band's own list keeps #jdBegin). */
export const beginId = (kind: string) => kind === 'host' ? 'jdBeginHost' : kind === 'noband' ? 'jdBeginNoband' : 'jdBegin';

/** Whether this band takes no changes now (read-only: paused, resting, closing, plan ended, moving):
 *  the server's flag for any band, and the tab band's gate (bandgate) as it changes live. */
export const readOnly = (slug: string, flag?: boolean) => !!flag || ((!slug || slug === tabBand()) && bandReadonly());

function rowHtml(r: BeginRow, list: string, slug = '', ro = false): string {
  const { title, hint } = beginText(r, list);
  // Zeg of je komt: the row is the question, so it carries Kan and Kan niet, as the push
  // does (S49, the same answer the day sheet writes); its title opens the day sheet on that
  // date for Misschien and who comes (bindBegin). Without a day part it only points there.
  const d = r.details, ev = r.kind === 'begin_planner' && !r.done && d?.day ? +(/[?&]event=(\d+)/.exec(r.href)?.[1] ?? 0) : 0;
  const ans = ev && d?.part && !readOnly(slug, ro)
    ? `<span class="bgans" role="group" aria-label="${esc(title)}">${([['kan', 'agenda.can', ' pri'], ['niet', 'agenda.cannot', '']] as const).map(([a, k, c]) =>
      `<button type="button" class="sm${c}" data-begin-ans="${a}" data-day="${esc(d.day!)}" data-part="${esc(d.part!)}">${esc(t(k))}</button>`).join('')}</span>` : '';
  const how = !ans && !r.done && r.chapter && hasHowTo()
    ? `<button type="button" class="sm bghow" data-how="${r.chapter}" data-place="${esc(r.place ?? '')}" data-href="${esc(r.href)}" aria-label="${esc(t('begin.how') + ': ' + title)}">${esc(t('begin.how'))}</button>` : '';
  const kom = ev ? ` data-kom="${ev}" data-day="${esc(d!.day!)}"` : '';
  const cov = ans ? coversLine(d?.covers, 'bgcov') : '';
  return `<div class="jdrow trow bgrow${r.done ? ' done' : ''}${ans ? ' bgask' : ''}${cov ? ' bgcovd' : ''}"><a class="rl" href="${esc(r.href)}" data-kind="${esc(r.kind)}"${r.done ? ' data-done' : ''}${kom}>
    <span class="ri">${icon(r.done ? 'check' : r.icon)}</span><span class="rt"><b>${esc(title)}</b>${hint ? `<small>${esc(hint)}</small>` : ''}</span>
    ${r.done ? `<span class="sr">${esc(t('begin.doneRow'))}</span>` : ''}</a>${ans || how}${cov}</div>`;
}

/** One Begin hier tile. extra: more buttons in the head. The tour itself is offered by the line
 *  on Vandaag and Hulp (F18): Begin hier is about doing, each row's Hoe? starts its chapter. */
export function beginTile(d: BeginList, attrs = '', multi = false, extra = ''): string {
  beginStyle();
  const id = beginId(d.kind);
  const head = t('begin.title', { role: t(ROLE[d.kind] ?? 'begin.roleLid') }) + (multi && d.band ? ' · ' + d.band : '');
  const body = d.klaar
    ? `<p class="bgklaar" role="status"><b>${esc(t('begin.klaar'))}</b> ${esc(t('begin.klaarText'))}</p>`
    : d.rows.map(r => rowHtml(r, d.kind, d.slug, d.readonly)).join('');
  return `<section class="jcard tlist tile bghier${d.new ? ' firstweek' : ''}" id="${id}" data-list="${esc(d.kind)}"${d.slug ? ` data-slug="${esc(d.slug)}" data-band="${esc(d.band ?? '')}"` : ''} data-total="${d.total}" data-done="${d.done}"${attrs ? ' ' + attrs : ''}>
    <div class="jhead"><h3>${esc(head)}</h3>${extra}<button type="button" class="sm bgmore" data-begin-menu aria-haspopup="menu" aria-label="${esc(t('begin.menu'))}">${icon('dots')}</button></div>
    ${progress(d.done, d.total)}${body}</section>`;
}

/** Hoe? buttons under root (Begin hier, Basis): the tour's chapter or the place's
 *  Hoe werkt dit?; when neither can, the row's own place. */
export function bindHow(root: ParentNode) {
  root.querySelectorAll<HTMLButtonElement>('[data-how]').forEach(b => b.onclick = () => {
    if (!howTo(+b.dataset.how!, b.dataset.place ?? '', b.dataset.href ?? '')) location.assign(b.dataset.href ?? '/');
  });
}
/** Hoe? and Niet meer tonen in every Begin hier tile under root; redraw after a change. */
export function bindBegin(root: ParentNode, redraw: () => void) {
  bindHow(root);
  root.querySelectorAll<HTMLElement>('.bghier').forEach(box => {
    const kind = box.dataset.list!, slug = box.dataset.slug ?? '', band = box.dataset.band ?? '';
    // Zeg of je komt: the day sheet over Vandaag in this band, as Straks's Kom je? line (today.ts #tKom); another band's opens there.
    box.querySelectorAll<HTMLAnchorElement>('a[data-kom]').forEach(a => a.onclick = e => {
      if (e.metaKey || e.ctrlKey || e.shiftKey) return;
      e.preventDefault();
      const id = +a.dataset.kom!, day = a.dataset.day!;
      if (!slug || slug === tabBand()) void import('./planner.ts').then(m => m.openKomSheet(id, day));
      else void import('./bands.ts').then(m => m.switchTo(slug, a.getAttribute('href')!));
    });
    // Kan / Kan niet on Zeg of je komt: answered here, in this row's band; Ongedaan maken takes it back.
    box.querySelectorAll<HTMLButtonElement>('button[data-begin-ans]').forEach(b => b.onclick = () => void answerKom(slug, b, b.dataset.beginAns!, redraw));
    const more = box.querySelector<HTMLButtonElement>('[data-begin-menu]');
    if (more) more.onclick = () => menu(more, [{ label: t('begin.hide'), icon: 'x', run: () => void hide(kind, slug, band, redraw) }], t('begin.menu'), 'end');
  });
}

/** Kan / Kan niet in place (Begin hier's row, Straks's Kom je? line; leader 23 Dec, S49): the
 *  availability answer of that band, day and day part, as the push and the day sheet write it;
 *  a toast with Ongedaan maken, which clears it again. b: the tapped button (its group is disabled meanwhile). */
export async function answerKom(slug: string, b: HTMLButtonElement, a: string, redraw: () => void) {
  const { day, part } = b.dataset;
  const url = slug ? `/api/b/${encodeURIComponent(slug)}/planner/availability` : '/api/planner/availability';
  const put = (v: string | null) => api('PUT', url, { day, part, answer: v }, true);
  const group = b.closest('[role=group]')?.querySelectorAll('button') ?? [b];
  group.forEach(x => x.disabled = true);
  const r = await put(a);
  if (!r.ok) { group.forEach(x => x.disabled = false); toast(t('uiOverleg.doorgevenLukteNiet'), 6000, 'shake'); return }
  redraw();
  undoToast(t(a === 'kan' ? 'uiOverleg.jeKuntDoorgegeven' : 'uiOverleg.jeKuntNietDoorgegeven'), async () => {
    if (!(await put(null)).ok) throw Error('answer');
    redraw();
  }, 10000);
}

async function setHidden(kind: string, slug: string, hidden: boolean) {
  const band = !!slug && kind !== 'host' && kind !== 'noband';
  return band ? api('PUT', `/api/b/${encodeURIComponent(slug)}/begin/hidden`, { hidden }, true)
    : api('PUT', '/api/me/begin/hidden', { kind, hidden }, true);
}

async function hide(kind: string, slug: string, band: string, redraw: () => void) {
  const r = await setHidden(kind, slug, true);
  if (!r.ok) { toast(t('begin.hideFail'), 6000, 'shake'); return }
  redraw();
  undoToast(slug && band ? t('begin.hidden', { band }) : t('begin.hiddenList'), async () => {
    const back = await setHidden(kind, slug, false);
    if (!back.ok) throw Error('begin');
    redraw();
  }, 15000);
}

// ---- the marks the server cannot see happen ----
const marked = new Set<string>();
/** Report once per page load, without content: learn (an invaller opened the
 *  leerlijst), page (the gig's page), share (a night's link shared or copied),
 *  list (the Avondlijst opened), scene (Scene → Voor jou opened). */
export function beginMark(mark: 'learn' | 'page' | 'share' | 'list' | 'scene', slug = '') {
  const key = mark + ':' + slug;
  if (marked.has(key)) return;
  marked.add(key);
  void api('POST', slug ? `/api/b/${encodeURIComponent(slug)}/me/begin/mark` : '/api/me/begin/mark', { mark }, true);
}

// ---- Hulp: Begin hier weer tonen ----
interface Hidden { slug?: string; band?: string; kind: string }
/** Hulp's "Begin hier weer tonen": per band (and list without a band) that
 *  was hidden, one button. Nothing hidden: nothing drawn. */
export async function beginHidden(box: HTMLElement) {
  const r = await api<{ hidden: Hidden[] }>('GET', '/api/me/begin/hidden', undefined, true);
  const list = (r.ok ? r.j.hidden : []).filter(h => h.kind !== 'basis');
  if (!list.length) { box.hidden = true; box.innerHTML = ''; return }
  const label = (h: Hidden) => h.kind === 'band' ? h.band ?? h.slug ?? '' : t(ROLE[h.kind] ?? 'begin.roleLid');
  box.hidden = false;
  box.innerHTML = `<h3>${esc(t('begin.again'))}</h3><p class="small">${esc(t('begin.againText'))}</p>
    <div class="row">${list.map((h, i) => `<button type="button" class="sm" data-begin-again="${i}">${icon('undo')} ${esc(t('begin.showFor', { name: label(h) }))}</button>`).join('')}</div>`;
  box.querySelectorAll<HTMLButtonElement>('[data-begin-again]').forEach(b => b.onclick = async () => {
    const h = list[+b.dataset.beginAgain!];
    b.disabled = true;
    const res = await setHidden(h.kind === 'band' ? 'band' : h.kind, h.slug ?? '', false);
    if (!res.ok) { b.disabled = false; toast(t('begin.hideFail'), 6000, 'shake'); return }
    toast(t('begin.shown', { name: label(h) }), 5000, 'nod');
    void beginHidden(box);
  });
}

/** The tile's CSS, once (Basis in Beheer and Hulp use it too). */
export function beginStyle() {
  if (typeof document === 'undefined' || document.getElementById('beginCss')) return;
  document.head.append(Object.assign(document.createElement('style'), { id: 'beginCss', textContent: BEGIN_CSS }));
}
const BEGIN_CSS = `
.bghier .jhead{display:flex;align-items:center;gap:8px}
.bghier .jhead h3{flex:1;min-width:0}
.bghier .bgmore{min-width:44px;min-height:44px;display:inline-grid;place-items:center;padding:0}
.bghier .bgmore svg{width:20px;height:20px}
.bgprog{display:grid;gap:4px;margin:0 0 4px;font-size:14px;font-weight:700;color:var(--ink)}
.bgbar{display:block;height:4px;border-radius:2px;background:var(--line);overflow:hidden}
.bgbar i{display:block;height:100%;background:var(--action,var(--acc));border-radius:2px}
.bghier .bgrow{display:flex;align-items:center;gap:8px;min-height:48px;padding:0;border-top:1px solid var(--line)}
.bghier .bgrow:first-of-type{border-top:0}
.bghier .bgrow a.rl{flex:1;min-width:0;display:flex;align-items:center;gap:12px;color:var(--ink);text-decoration:none;min-height:48px}
#jdBegin.firstweek .bgrow,#jdBegin.firstweek .bgrow a.rl{min-height:44px}
.bghier .bgrow a.rl:hover b,.bghier .bgrow a.rl:focus-visible b{text-decoration:underline}
.bghier .bgrow .rt{display:grid;min-width:0}
.bghier .bgrow .rt small{color:var(--mut)}
.bghier .bgrow.done .rt b{color:var(--mut);text-decoration:line-through;font-weight:600}
.bghier .bgrow.done .ri{color:var(--ok,#2f7d4a)}
.bghier .bghow{flex:none;min-height:44px;min-width:44px}
.bghier .bgans{flex:none;display:flex;gap:8px}
.bghier .bgans button{min-height:44px;min-width:44px}
.bghier .bgrow.bgcovd{flex-wrap:wrap;padding-bottom:8px}
.bghier .bgcov{flex-basis:100%;display:flex;align-items:flex-start;gap:6px;margin:-4px 0 0;padding-left:32px;color:var(--mut);overflow-wrap:anywhere}
.bghier .bgcov svg{width:14px;height:14px;flex:none;margin-top:2px}
@media(max-width:700px){.bghier .bgrow.bgask{flex-wrap:wrap;padding-bottom:8px}.bghier .bgrow.bgask .bgans{flex-basis:100%;padding-left:32px}.bghier .bgrow.bgask .bgans button{flex:1}}
.bghier .bgklaar{margin:6px 0 0;font-size:15px}
@media(min-width:701px){.bghier .bghow{background:none;border:0;color:var(--accent-text);font-weight:600;text-decoration:underline}}
`;
