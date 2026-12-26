// Vandaag, the start page (UX §4ad, §4af, §4ag): `/` for everyone signed
// in, now and next for you across all your bands. The server composes the
// widgets per band tier and account role and orders them by urgency
// (GET /api/me/start, start.go, startwidgets.go); this page draws each by id
// on weighted tiles (tiling.ts) under a day ribbon. Below them stay Afronden
// and Sinds je laatste keer. Opening the page marks nothing read.
import { installOffer } from './install.ts';
import { bindDemo, demoButton } from './demo.ts';
import { $, api, app, esc, full, toast, band, mascot, load, store, owner, menu, settings, setSetting, type Me } from './core.ts';
import { pull as syncSettings } from './prefs.ts';
import { tourLine } from './tourline.ts';
import { t as tr, tn, locale, lang } from './i18n.ts';
import { wrapUp } from './sessies.ts';
import { songRoles } from './songroles.ts';
import { icon } from './icons.ts';
import { elapsed as ago, eventName, eventState, shortDate as date, dayText, todoText, roleText, type RoleLine } from './firstday.ts';
import { addMonths, isoLocal } from './quorum.ts';
import { commitmentPath, commitmentLabel, bandDatePath, type Commitment } from './destinations.ts';
import { afspraakPath } from './afspraakpure.ts';
import { askHtml, bindAsks, type BandAsk } from './boekbaar.ts';
import { switchTo, joinWithCode } from './bands.ts';
import { onLive } from './live.ts';
import { nextEvents, plannerPath, type PEvent } from './offlineplan.ts';
import { kop, dateBlock, tile, tiles, row, list, style, bindList, type Tile, type Kind } from './tiles.ts';
import { layout, order, quickRepeats, ribbonSide, type TileIn, type Fill, type Urgency, type Place } from './tiling.ts';
import { readyLink, type Readiness } from './bandoverzicht.ts';
import { eventPath } from './destinations.ts';
import { diffHtml } from './histdiff.ts';
import { diffSong } from '../song/diff.ts';
import { euro } from './potmoney.ts';
import { spoor, type Loop } from './spoor.ts';
import { beginTile, bindBegin, answerKom, readOnly, type BeginList } from './beginhier.ts';
import { coversLine } from './coverline.ts';
import { regelActions, regelRows, regelStanding, type Regel } from './regelpure.ts';
import { sendReminder } from './reminders.ts';

type Shape = 'full' | 'aanhang' | 'home' | 'mixed' | 'wacht';
/** One Te doen row. group: '' for Voor jou, else the band's slug. */
interface Details {
  day?: string; start?: string; kind?: string; state?: string; name?: string; place?: string;
  title?: string; part?: string; n?: number; ready?: number;
}
export interface Todo {
  details?: Details;
  kind: string; group: string; band?: string; decide?: boolean; icon: string; title: string; hint?: string; href: string;
  vote?: { thread: number };
  ask?: { ask: BandAsk; may: boolean };
  rsvp?: { event: number };
}
interface Gig { slug: string; band: string; id: number; day: string; start?: string; place?: string; songs?: number }
/** Optredens only ever holds gigs of bands the person follows as aanhang (startFan). */
const gigPath = (g: Gig) => bandDatePath({ ...g, tier: 'aanhang' });
export interface Start {
  /** Providers that missed the server's deadline (start.go): their tiles are missing this time. */
  late?: string[];
  shape: Shape;
  context: string;
  summary: { text: string; kind: Kind };
  bands: { slug: string; name: string; tier: string; coach?: boolean }[];
  roles: RoleLine[];
  next: Commitment[];
  todo: Todo[];
  practice: { title: string; hint?: string; href: string }[];
  learn?: Learn;
  gigs: Gig[];
  new_takes?: { slug: string; band: string; count: number; titles: string[]; latest?: number; night?: string };
  channel?: { slug: string; band: string; count: number; href: string };
  home?: { card?: { visible: boolean; lines: string[] }; wanted?: number; prikbord?: boolean; afscheid?: { band: string; since: string } };
  missed: { slug: string; name: string; count: number }[];
  /** Coaching (DESIGN §10.2 "Coach"): each band the person coaches, what is new there and its next date. */
  coach?: Coach[];
  kop?: { welcome?: string; steps?: number; learn?: boolean; title?: string; text: string; context: string; kind: Kind; urgent: boolean };
  /** Zo staat de band ervoor: for someone without roles in the tab's band, instead of an empty Gemist. */
  band_state?: { slug: string; band: string; lines: { details?: Details; icon: string; text: string; href: string }[] };
  ribbon?: Day[];
  widgets?: Widget[];
}
/** One event on the day ribbon: a planner commitment plus its shape. */
export interface Day extends Commitment { mark: 'gig' | 'reh' | 'ask' | 'jam' | 'other' }
/** One widget as the composer sends it (startwidgets.go). */
export interface Widget { id: string; u: Urgency; b: number; d: number; mine?: boolean; r?: number; fill?: Fill; sizes: string[]; hideable?: boolean; hidden?: boolean; pinned?: boolean; data?: any }
interface LiveNow { id: number; band: string; started: number; path: string }
/** One coached band (start.go startCoach): new since the last look (its Gemist), the newest new take, the next date. */
export interface Coach { slug: string; band: string; new: number; take?: number; day?: string; start?: string; kind?: string; event?: number }
interface Chat { slug: string; band: string; title: string; by?: string; line?: string; unread: number; href: string; aanhang?: boolean }

/** The tab band's Leerlijst while songs on it are open (start.go startLearn). */
export interface Learn { slug: string; band?: string; day?: string; place?: string; total: number; done: number; own?: number; items: { song: number; title: string; done: boolean; reference?: number }[]; spoor?: string }

let render = 0;
const empty = (text: string) => `<p class="small">${esc(text)}</p>`;
const ROLE_ICON = { admin: 'lock', mediator: 'calendar' } as const;
const RSVP = (): [string, string][] => ([['ja', tr('firstday.imIn')], ['nee', tr('firstday.no')]]);

/** Daarna: what comes after as real rows, a date block, the kind with its time, then the day, band and place. */
function nextRows(items: { day: string; href: string; title: string; sub: string[] }[], ribbon = false, now = new Date()): string {
  const rows = ribbon ? items.filter(e => ribbonSide(e.day, now) !== 'ribbon') : items;
  if (!rows.length) return '';
  const near = (e: typeof items[number]) => ribbon && ribbonSide(e.day, now) === 'phone';
  const row = (e: typeof items[number]) => {
    const d = new Date(e.day + 'T12:00'), wd = date().formatToParts(d).find(p => p.type === 'weekday')?.value.replace('.', '') ?? '';
    return `<li${near(e) ? ' class="rib14"' : ''}><a class="tnrow" href="${esc(e.href)}" data-band-link><span class="tnday" aria-hidden="true"><small>${esc(wd.toUpperCase())}</small><b>${d.getDate()}</b></span>
      <span class="rt"><b>${esc(e.title)}</b><small>${esc([dayText(e.day), ...e.sub].filter(Boolean).join(' · '))}</small></span></a></li>`;
  };
  return `<ul class="tnext${rows.every(near) ? ' rib14' : ''}" aria-label="${esc(tr('firstday.later'))}"><li class="tnh" aria-hidden="true">${tr('firstday.later')}</li>${rows.map(row).join('')}</ul>`;
}
/** How many Daarna rows show at 1440 (for the tile's height estimate). */
const deskRows = (days: string[], ribbon: boolean) => days.slice(0, 2).filter(d => !ribbon || ribbonSide(d) === 'both').length;

/** Whether it needs your answer (the server's one rule); you answer on the day sheet the row opens. */
const waitsText = (e: Commitment) => e.waits ? [e.state && e.state !== 'bevestigd' ? eventState(e.state).toLowerCase() : '', tr('firstday.wait')].filter(Boolean).join(' · ') : '';
/** The line under Straks: the kind, whether it waits for your answer, the place and band. */
const straksLine = (e: Commitment) => [commitmentLabel(e), waitsText(e), e.place, e.band].filter(Boolean).join(' · ');

/** The Straks tile: the next commitment large, with its actions; what comes
 * after only where the ribbon does not show it already. */
function straks(next: Commitment[], ribbon = false): Tile {
  const [first, ...rest] = next;
  if (!first) return { id: 'tStraks', title: tr('firstday.next'), lines: [] };
  return {
    id: 'tStraks', title: tr('firstday.next'), wide: true, accent: true, band: true,
    // Under way (S60): since when, not a time to come; nothing is asked any more.
    value: first.since ? tr('firstday.underWay', { time: first.since }) : dayText(first.day) + (first.start ? ' · ' + first.start : ''),
    lines: [straksLine(first)],
    href: commitmentPath(first),
    // The set of what comes next, one tap from the start page (the gig pack's setlist, UX §4ad).
    // The tile opens the appointment's page (K47), which holds the rehearsal's programme too.
    extra: (first.setlist ? `<div class="row">${first.setlist
      ? `<a class="btn sm" href="/b/${esc(first.slug)}/setlijsten/${first.setlist}?event=${first.id}" data-band-link data-setlist="${first.setlist}"${first.setlist_name ? ` aria-label="${esc(tr('firstday.setlist'))} ${esc(first.setlist_name)}" data-tip="${esc(first.setlist_name)}"` : ''}>${icon('list')} ${tr('agenda.setlist')}</a>` : ''}</div>` : '') +
      nextRows(rest.slice(0, 2).map(e => ({ day: e.day, href: commitmentPath(e), title: cap(commitmentLabel(e)) + (e.start ? ' ' + e.start : ''), sub: [waitsText(e), e.band, e.place ?? ''] })), ribbon),
    more: { href: '/ik/agenda', label: tr('firstday.diary') },
  };
}

/** Net geweest (startonehome.go): the tab band's last evening, for three days. */
interface Night { slug: string; band: string; event: number; day: string; kind: string; recordings: number; takes: number; photos: number; videos: number }
/** Geld (startonehome.go): the viewer's open balance in the band after a gig. */
interface Money { slug: string; band: string; balance: number; day: string; event: number }
/** Vandaag only counts and points (I09): one line per question, each to its one home. Kom je? opens
 *  the day sheet over Vandaag; Net geweest the evening's page; Geld the band's Geld. */
const capital = (x: string) => x.charAt(0).toUpperCase() + x.slice(1);
/** The date Straks's Kom je? line asks (the first commitment that waits for your answer). */
export const straksAsk = (next: Commitment[]) => next.find(e => e.waits && !e.source && e.tier !== 'aanhang');
/** Wie antwoordt nog (S97 P1, startWaitingFor): the next gig the viewer may manage still waits for answers. */
export interface Waiting { slug: string; event: number; day: string; start?: string; n: number; names: string[] }
/** The line for it: the count, at most three names, and the gig's day when Straks leads with another date. */
export function waitingLine(w: Waiting, next: Commitment[]): string {
  const names = w.names.slice(0, 3).join(', ') + (w.names.length > 3 ? ' ' + tr('agenda.asksMore', { n: w.names.length - 3 }) : '');
  const other = next[0]?.id !== w.event || next[0]?.slug !== w.slug;
  const when = other ? capital(tr('agenda.gig')) + ' ' + dayText(w.day) + (w.start ? ' ' + w.start : '') : '';
  return `<a class="tline twait" id="tWaiting" href="/b/${esc(w.slug)}${afspraakPath(w.event)}?kom=1" data-band-link data-wait="${w.event}" data-day="${esc(w.day)}" data-slug="${esc(w.slug)}">
    <b>${esc(tn('firstday.noAnswerYet', w.n))}</b> <span>${esc([when, names].filter(Boolean).join(' · '))}</span>${icon('right')}</a>`;
}
/** De regelaar's week (W23, A1 2B): per date of the coming week the viewer may manage, one line while it needs
 *  them: *2 nog geen antwoord · Do 19:30 · Repetitie* with Herinner, or *Voorstel za · iedereen kan* with Bevestigen.
 *  The line opens the date's Kom je? (the day sheet over Vandaag, another band's date on its page). The next gig's
 *  line keeps Wie antwoordt nog's id (W55, tWaiting), so it is the same line with Herinner beside it. */
export function regelLine(r: Regel, w55 = false): string {
  const wd = cap(new Intl.DateTimeFormat(locale(), { weekday: 'short' }).format(new Date(r.day + 'T12:00')).replace(/\.$/, ''));
  const days = Math.round((+new Date(r.day + 'T12:00') - +new Date(isoLocal(new Date()) + 'T12:00')) / 864e5);
  // An evening with two or more dates (S96 B5) is one line: the times go with the dates it names.
  const evening = [r, ...(r.also ?? [])], folded = evening.length > 1;
  const day = [days === 0 ? cap(tr('firstday.today')) : days === 1 ? cap(tr('firstday.tomorrow')) : wd, folded ? evening.map(x => x.start).filter(Boolean).join(' + ') : r.start].filter(Boolean).join(' ');
  const open = !folded && (r.state === 'voorstel' || r.state === 'optie');
  const when = open ? `${tr(r.state === 'optie' ? 'firstday.optionWord' : 'firstday.proposal')} ${day.charAt(0).toLowerCase() + day.slice(1)}` : day;
  const kind = cap(evening.map(x => commitmentLabel({ kind: x.kind } as Commitment)).join(' + '));
  const st = regelStanding(r);
  const names = (r.names ?? []).slice(0, 3).join(', ') + ((r.names?.length ?? 0) > 3 ? ' ' + tr('agenda.asksMore', { n: r.names!.length - 3 }) : '');
  // The date leads (the regelaar scans the week by day); on a phone the kind and names give way first.
  // Old standing answers (M22) are named like the silent ones: the regelaar asks them again.
  const reask = r.n > 0 ? [] : r.reask ?? [];
  const acts = regelActions(r), complete = acts.includes('confirm') && r.n > 0;
  // Compleet while someone is silent (M38, I21: silence never counts): the line says so and names who is silent.
  const head = `${when} · ${complete ? tr('firstday.lineupComplete') : r.n > 0 ? tn('firstday.noAnswerYet', r.n) : reask.length ? tn('firstday.reaskHead', reask.length) : st.all ? tr('firstday.allCan') : tn('firstday.canOf', st.kan, { total: st.total })}${r.not_in ? ' · ' + tn('agenda.notIn', r.not_in) : ''}`;
  // Another band's date names its band (R6 runs dates in two bands).
  const other = r.slug !== band() ? r.band ?? '' : '';
  const rest = complete ? [kind, other, tr('firstday.silentList', { names })] : r.n > 0 ? [kind, other, names] : reask.length ? [kind, other, reask.slice(0, 3).join(', ')] : [kind, other];
  const aria = head, data = `data-slug="${esc(r.slug)}" data-day="${esc(r.day)}" data-part="${esc(r.part)}"`;
  const date = `data-kind="${esc(r.kind)}" data-start="${esc(r.start ?? '')}" data-state="${esc(r.state)}"`;
  const button = (act: string) => act === 'remind' ? `<button type="button" class="sm" data-regel-remind="${r.event}" ${data} data-names="${esc(JSON.stringify(r.names ?? []))}" aria-label="${esc(tr('firstday.remind') + ': ' + aria)}">${icon('bell')} ${esc(tr('firstday.remind'))}</button>`
    : act === 'reminded' ? `<span class="small tregeldone" data-tip="${esc(tr('firstday.remindedToday'))}">${icon('check')} ${esc(tr('firstday.remindedShort'))}</span>`
    : act === 'reask' ? `<button type="button" class="sm" data-regel-reask="${r.event}" ${data} ${date} aria-label="${esc(tr('firstday.reask') + ': ' + aria)}" data-tip="${esc(tr('firstday.reaskTip'))}">${icon('share')} ${esc(tr('firstday.reask'))}</button>`
    // Delen beside Herinner (M38): the date's group link reaches who ignores the app's notices.
    : act === 'share' ? `<button type="button" class="sm" data-regel-share="${r.event}" ${data} ${date} aria-label="${esc(tr('delen.askWho') + ': ' + aria)}" data-tip="${esc(tr('firstday.shareTip'))}">${icon('share')} ${esc(tr('delen.label'))}</button>`
    : act === 'confirm' ? `<button type="button" class="sm pri" data-regel-confirm="${r.event}" data-slug="${esc(r.slug)}" data-rev="${r.rev}" aria-label="${esc(tr('agenda.confirmAria', { what: `${kind} ${when}` }))}">${icon('check')} ${esc(tr('agenda.confirm'))}</button>` : '';
  const btn = acts.map(button).join('');
  const hook = w55 ? `id="tWaiting" data-wait="${r.event}"` : `data-regel-open="${r.event}"`;
  return `<div class="tkomrow tregel${acts.length > 1 ? ' acts' : ''}" data-regel="${r.event}"><a class="tline${w55 ? ' twait' : ''}" ${hook} href="/b/${esc(r.slug)}${afspraakPath(r.event)}?kom=1" data-band-link data-day="${esc(r.day)}" data-slug="${esc(r.slug)}">
    <b>${esc(head)}</b> <span>${esc(rest.filter(Boolean).join(' · '))}</span>${btn ? '' : icon('right')}</a>${btn ? `<span class="tkans">${btn}</span>` : ''}</div>`;
}
/** S96 B5: the line under Kom je?'s Kan / Kan niet that names the dates of the dagdeel it covers. */
export const komCovers = (ask: Commitment): string => coversLine(ask.covers, 'tkcov');
export function straksPointers(next: Commitment[], night?: Night, money?: Money, waiting?: Waiting, regel?: Regel[]): string {
  const lines: string[] = [];
  // Your own Kom je? comes first: answering is the primary act; the regelaar's lines for others follow (integ-90).
  const ask = straksAsk(next);
  // Kom je?: the line opens the day sheet (Misschien, who comes); Kan and Kan niet answer in place,
  // as the push does (leader 23 Dec, S49). Left out on a read-only band.
  const label = ask ? [dayText(ask.day), capital(commitmentLabel(ask)) + (ask.start ? ' ' + ask.start : '')].join(' · ') : '';
  const ans = ask && ask.part && !readOnly(ask.slug, ask.readonly) ? `<span class="tkans" role="group" aria-label="${esc(tr('agenda.answerLink') + ' ' + label)}">${([['kan', 'agenda.can', ' pri'], ['niet', 'agenda.cannot', '']] as const).map(([a, k, c]) =>
    `<button type="button" class="sm${c}" data-kom-ans="${a}" data-day="${esc(ask.day)}" data-part="${esc(ask.part)}" data-slug="${esc(ask.slug)}">${esc(tr(k))}</button>`).join('')}</span>` : '';
  // The date is the tile's own (Straks names it above): on a phone the line keeps only Kom je? and the
  // two buttons on one row, so a live stream below still shows on the first screen.
  const same = !!ask && next[0]?.id === ask.id && next[0]?.slug === ask.slug;
  if (ask) lines.push(`<div class="tkomrow${ans ? ' ans' : ''}${ans && same ? ' same' : ''}"><button type="button" class="tline tkom" id="tKom" data-kom="${ask.id}" data-day="${esc(ask.day)}" data-slug="${esc(ask.slug)}" aria-haspopup="dialog" aria-label="${esc(tr('agenda.answerLink') + ' ' + label)}">
    <b>${tr('agenda.answerLink')}</b> <span>${esc(label)}</span>${icon('right')}</button>${ans}${komCovers(ask)}</div>`);
  const rg = regelRows(regel, waiting);
  lines.push(...rg.shown.map(r => regelLine(r, r === rg.waitingIn)));
  if (rg.more) lines.push(`<a class="tline" id="tRegelMore" href="/agenda">${esc(tn('firstday.regelMore', rg.more))} ${icon('right')}</a>`);
  if (waiting?.n && !rg.waitingIn) lines.push(waitingLine(waiting, next));
  if (night) {
    const what = [night.takes ? tn('onehome.takes', night.takes) : night.recordings ? tn('onehome.recordings', night.recordings) : '',
      night.photos ? tn('onehome.photos', night.photos) : '', night.videos ? tn('onehome.videosN', night.videos) : ''].filter(Boolean).join(' · ');
    lines.push(`<a class="tline tnight" id="tNight" href="/b/${esc(night.slug)}${afspraakPath(night.event, 'erna')}" data-band-link>
      <b>${tr('onehome.justBeen')}</b> <span>${esc([(eventName(night.kind) || tr('firstday.event')).toLowerCase() + ' ' + dayText(night.day), what].filter(Boolean).join(' · '))}</span>${icon('right')}</a>`);
  }
  if (money) lines.push(`<a class="tline tmoney" id="tMoney" href="/b/${esc(money.slug)}/band/geld" data-band-link>
    <b>${tr('onehome.money')}</b> <span>${esc(tr(money.balance > 0 ? 'onehome.youGet' : 'onehome.youGive', { amount: euro(Math.abs(money.balance)) }))}</span>${icon('right')}</a>`);
  return lines.length ? `<div class="tlines">${lines.join('')}</div>` : '';
}

/** Leren voor {gig}: first for whoever has songs to learn (an invaller, a
 * new member). Vandaag only counts and points (UX §4ap): the songs are ticked
 * off in the one list on Oefenen, where the member's own items are too. */
export function learnTile(l: Learn, when: (day: string) => string = dayText): Tile {
  const open = l.items.filter(i => !i.done), max = 3, own = l.own ?? 0;
  // Another band's list (W33, a dep in a second band): the tile names that band and opens its Oefenen.
  const other = !!l.slug && l.slug !== band();
  return {
    id: 'tLeren', title: l.day ? tr('firstday.learnFor', { when: when(l.day) }) : tr('firstday.learn'), wide: true, accent: true,
    value: tn('firstday.songsLeft', open.length),
    lines: [[other ? l.band : '', tr('firstday.done', { done:l.done, total:l.total }), l.place, own ? tn('firstday.own', own) : ''].filter(Boolean).join(' · '),
      open.slice(0, max).map(it => it.title).join(', ') + (open.length > max ? ' ' + tr('agenda.asksMore', { n:open.length - max }) : '')],
    href: (other ? `/b/${l.slug}` : '') + '/oefenen?lijst=1#prLearnG', band: other,
    // An invaller's Oefenen station is this list: while it is her step, this tile stands in for the Spoor (UX §4ao).
    ...(l.spoor ? { kicker: tr('firstday.step', { step:lang() === 'nl' ? l.spoor : tr('rail.oefenen') }), attrs: `data-spoor="${esc(l.spoor.toLowerCase())}"` } : {}),
  };
}

function todoRow(t: Todo): string {
  const { title, hint } = todoText(t);
  const data: Record<string, string> = { kind: t.kind };
  if (t.group && t.group !== band()) { data.switch = t.group; data['band-link'] = '' } // fixHref leaves it: the band switch adds the prefix
  let inline: string | undefined;
  if (t.vote) { data.vote = String(t.vote.thread); inline = `<button class="sm" data-v="ja">${icon('check')} ${tr('firstday.yes')}</button><button class="sm" data-v="nee">${tr('firstday.no')}</button>` }
  if (t.rsvp) { data.rsvp = String(t.rsvp.event); inline = RSVP().map(([v, l], i) => `<button class="sm${i ? '' : ' pri'}" data-r="${v}">${l}</button>`).join('') }
  // Answered in place in the tab's band; another band's ask opens there (its answer call is that band's).
  if (t.ask && !data.switch) return `<div class="jdrow trow" data-kind="ask">${askHtml(t.ask.ask, t.ask.may)}</div>`;
  return row({ icon: t.icon, title, hint: [hint, t.group && t.group !== band() ? t.band : ''].filter(Boolean).join(' · '), href: t.href, inline, data });
}

/** Te doen: Voor jou first, then one group per band (the tab's band first),
 * with the Beslissen rows on top of each band's group. */
export function todoGroups(todo: Todo[], tab: string): { name?: string; decide?: boolean; rows: Todo[] }[] {
  const mine = todo.filter(t => !t.group);
  const slugs = [...new Set(todo.filter(t => t.group).map(t => t.group))].sort((a, b) => +(b === tab) - +(a === tab));
  const out: { name?: string; decide?: boolean; rows: Todo[] }[] = [];
  if (mine.length) out.push({ name: slugs.length ? tr('firstday.forYou') : undefined, rows: mine });
  for (const s of slugs) {
    const rows = todo.filter(t => t.group === s), name = rows[0].band ?? s;
    const decide = rows.filter(t => t.decide), rest = rows.filter(t => !t.decide);
    if (decide.length) out.push({ name: name + ' · ' + tr('firstday.decide'), decide: true, rows: decide });
    if (rest.length) out.push({ name, rows: rest });
  }
  return out;
}

/** The urgency in words, in the kicker and the accessible name (never by colour alone). */
const UWORD = (): Record<Urgency, string> => ({ 1: tr('firstday.now'), 2: tr('firstday.soon'), 3: tr('firstday.waiting'), 4: '' });
/** The look of the page (UX §4ag), one switch each: colour (one solid tile,
 * the most urgent) and motion (live tiles that flip now and then; a small
 * spring when a widget changes band). Reduced motion turns motion off. */
export const LOOK = { colour: 'rustig', motion: 'levendig' } as const;
const reduced = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
/** Band colours on the ribbon, only with more than one band (the name is always in words too). */
const BAND_COLOURS = ['var(--sup)', '#a8641a', '#2f7d4a', '#8e44ad'];

const cap = (t: string) => t ? t[0].toUpperCase() + t.slice(1) : t;
const dayLabel = (e: Commitment) => cap(commitmentLabel(e)) + (e.start ? ' ' + e.start : '');

/** The day ribbon: 14 days (7 on a phone), a shape and a word per event, today
 * marked; on a phone one line under it says what is on today and tomorrow. */
export function ribbon(days: Day[], bands: { slug: string; name: string }[], now = new Date()): string {
  const multi = bands.length > 1, colour = (slug: string) => multi ? BAND_COLOURS[Math.max(0, bands.findIndex(b => b.slug === slug)) % BAND_COLOURS.length] : 'var(--ink)';
  const wd = new Intl.DateTimeFormat(locale(), { weekday: 'short' }), long = new Intl.DateTimeFormat(locale(), { weekday: 'long', day: 'numeric', month: 'long' });
  const base = new Date(now); base.setHours(12, 0, 0, 0);
  let cells = '';
  for (let i = 0; i < 14; i++) {
    const d = new Date(+base + i * 864e5), iso = isoLocal(d), evs = days.filter(e => e.day === iso), we = d.getDay() === 0 || d.getDay() === 6;
    const short = wd.format(d).replace('.', ''), when = i === 0 ? tr('firstday.today') : i === 1 ? tr('firstday.tomorrow') : short;
    // A shape for the kind (in the band's colour) and the time on one line; the
    // kind's word only where it fits whole (fitRibbon); everything in words in
    // the accessible name and the tooltip.
    const items = evs.map(e => { const full = [long.format(d), dayLabel(e), e.place, e.band].filter(Boolean).join(' · ');
      return `<a class="rev" href="${esc(commitmentPath(e))}" data-band-link style="--c:${colour(e.slug)}" aria-label="${esc(full)}" title="${esc(full)}"><span class="rl"><i class="mk mk-${e.mark}" aria-hidden="true"></i>${e.start ? `<span class="rt">${esc(e.start)}</span>` : ''}</span><span class="kw" aria-hidden="true">${esc(cap(commitmentLabel(e)))}</span></a>` }).join('');
    cells += `<li class="rd${i === 0 ? ' today' : ''}${we ? ' we' : ''}${i >= 7 ? ' far' : ''}"${evs.length ? '' : ` aria-label="${esc(long.format(d))}: ${tr('firstday.none')}"`}><span class="wd"><span class="wl">${esc(when)}</span><span class="ws" aria-hidden="true">${esc(short)}</span></span><b class="dn">${d.getDate()}</b>${items}</li>`;
  }
  const soon = days.filter(e => { const n = Math.round((+new Date(e.day + 'T12:00') - +base) / 864e5); return n >= 0 && n < 7 }).slice(0, 2);
  // When and where (S49): the day, the kind and time, then the place, and the band with more than one.
  // Each date on its own line: a line break never splits one date, and no separator dangles.
  const say = (e: Commitment) => { const n = Math.round((+new Date(e.day + 'T12:00') - +base) / 864e5); return `<span class="rn"><b>${n === 0 ? tr('firstday.today') : n === 1 ? tr('firstday.tomorrow') : esc(wd.format(new Date(e.day + 'T12:00')).replace('.', ''))}</b> ${esc([dayLabel(e).toLowerCase(), e.place, multi ? e.band : ''].filter(Boolean).join(' · '))}</span>` };
  return `<nav class="tribbon" id="jdRibbon" aria-label="${esc(tr('firstday.days'))}"><ol>${cells}</ol></nav>
    <p class="rnext" id="jdRibbonNext">${soon.length ? soon.map(say).join('') : tr('firstday.emptyWeek')}</p>`;
}

/** Ribbon words show only where they fit whole: never cut, never broken. A
 * day word (Vandaag, Morgen) wider than its day shows the short weekday in
 * its place (S75). */
function fitRibbon(root: ParentNode = document) {
  root.querySelectorAll<HTMLElement>('#jdRibbon .kw').forEach(k => { k.classList.remove('nofit'); if (k.offsetWidth && k.scrollWidth > k.clientWidth + 1) k.classList.add('nofit') });
  root.querySelectorAll<HTMLElement>('#jdRibbon .wd').forEach(d => { d.classList.remove('short'); if (d.offsetWidth && d.scrollWidth > d.clientWidth + 1) d.classList.add('short') });
}
if (typeof document !== 'undefined') document.fonts?.ready.then(() => fitRibbon());
/** The ribbon narrows without a window resize when a side panel opens beside
 * Vandaag (a date's panel at a desk): measure again when its own width changes,
 * so a kind word (fr Répétition) hides instead of being cut. */
let ribbonWatch: ResizeObserver | undefined;
function watchRibbon(root: ParentNode) {
  ribbonWatch?.disconnect();
  const r = root.querySelector<HTMLElement>('#jdRibbon');
  if (!r || typeof ResizeObserver === 'undefined') return;
  let w = r.clientWidth;
  ribbonWatch = new ResizeObserver(() => { if (r.clientWidth !== w) { w = r.clientWidth; fitRibbon(root) } });
  ribbonWatch.observe(r);
}
let fitT = 0;
if (typeof window !== 'undefined') addEventListener('resize', () => { clearTimeout(fitT); fitT = window.setTimeout(() => { fitRibbon(); quickTrim() }, 150) });

/** Snel follows whatever the bar holds: hide its repeats, measured on the page as it is now. */
function quickTrim(root: ParentNode = document) {
  const box = root.querySelector<HTMLElement>('#wSnel');
  if (!box) return;
  const shown = [...document.querySelectorAll<HTMLAnchorElement>('nav.rail a[href]')].filter(a => a.getClientRects().length).map(a => a.getAttribute('href')!)
    .concat([...root.querySelectorAll<HTMLAnchorElement>('#jdTiles a[href]')].filter(a => !box.contains(a)).map(a => a.getAttribute('href')!));
  const bs = [...box.querySelectorAll<HTMLAnchorElement>('a[data-q]')];
  quickRepeats(bs.map(b => b.getAttribute('href')!), shown).forEach((r, i) => { bs[i].hidden = r });
  box.hidden = bs.every(b => b.hidden);
}

/** One widget as a tile: its HTML from the data, and what a flip may show. */
function widgetTile(w: Widget, s: Start, attrs: string): string {
  const badge = UWORD()[w.u] || undefined, d = w.data ?? {};
  const T = (t: Tile) => tile({ ...t, wide: false, accent: false, badge, attrs: [attrs, t.attrs].filter(Boolean).join(' ') });
  const L = (id: string, title: string, groups: { name?: string; decide?: boolean; rows: Todo[] }[]) =>
    list(id, title + (badge ? ' · ' + badge : ''), groups.map(g => ({ name: g.name, rows: g.rows.map(todoRow) })), 5, attrs, 'tile');
  switch (w.id) {
    case 'beheer': case 'mediation': {
      const r = d as Start['roles'][number];
      return T({ id: w.id === 'beheer' ? 'wBeheer' : 'wBemiddeling', title: w.id === 'beheer' ? tr('firstday.admin') : tr('rail.bemiddeling'), extra: `<div class="troles">${row({ icon: ROLE_ICON[r.role], title: roleText(r), href: r.href, data: { role: r.role, ...(r.calm ? { calm: '1' } : {}) } })}</div>` });
    }
    // Nu live (LIVE.md, The band's own members): a band stream running now, Kijken to the player.
    case 'live': {
      const [l, ...more] = (d.streams ?? []) as LiveNow[];
      if (!l) return '';
      const started = (x: LiveNow) => x.started ? tr('firstday.liveStarted', { ago: ago(Date.now() - x.started * 1000) }) : '';
      return T({
        id: 'tLive', title: tr('firstday.live'), value: l.band, lines: [started(l)].filter(Boolean),
        extra: `<div class="row"><a class="btn pri" id="tLiveWatch" href="${esc(l.path)}">${icon('play')} ${tr('firstday.liveWatch')}</a></div>` +
          (more.length ? `<div class="trows">${more.map(x => row({ icon: 'play', title: x.band, hint: started(x), href: x.path })).join('')}</div>` : ''),
      });
    }
    case 'learn': return T(learnTile(d as Learn));
    case 'straks': {
      const next = (d.next ?? []) as Commitment[];
      const pointers = straksPointers(next, d.night as Night | undefined, d.money as Money | undefined, d.waiting as Waiting | undefined, d.regel as Regel[] | undefined);
      if (!next.length) return T({ id: 'tStraks', title: tr('firstday.next'), value: tr('firstday.empty'), lines: [], extra: pointers || undefined, more: { href: '/planner', label: tr('firstday.planner') } });
      const rib = !!s.ribbon, t = straks(next, rib), second = next[1], ready = d.ready as Readiness | undefined;
      // The band's readiness for this gig: one line that points to its home, the top of the gig's own page (I09).
      const rl = readyLink(ready);
      if (rl && ready) t.extra = (t.extra ?? '') + `<a class="tready" id="tReady" href="/b/${esc(next[0].slug)}${afspraakPath(ready.event.id)}" data-band-link>${esc(rl)} ${icon('right')}</a>`;
      if (pointers) t.extra = (t.extra ?? '') + pointers;
      return T({ ...t, accent: false, back: second ? { q: tr('firstday.later'), v: `${dayText(second.day)} · ${dayLabel(second)}` } : undefined });
    }
    // Optredens: the gigs of a band followed as aanhang (start.go startFan). Each opens the gig's one
    // page by the rule Straks uses (bandDatePath, A1 #11): for aanhang that gig on the band's Agenda.
    case 'gigs': {
      const [g, ...more] = (d.gigs ?? []) as Gig[];
      if (!g) return T({ id: 'tGigs', title: tr('firstday.gigs'), value: tr('firstday.emptyGig'), lines: [] });
      return T({
        id: 'tGigs', title: tr('firstday.gigs'), band: true,
        value: dayText(g.day) + (g.start ? ' · ' + g.start : ''),
        lines: [[g.place, g.songs ? tn('firstday.song', g.songs) : '', s.bands.length > 1 ? g.band : ''].filter(Boolean).join(' · ')],
        extra: nextRows(more.slice(0, 2).map(x => ({ day: x.day, href: gigPath(x), title: tr('agenda.gig') + (x.start ? ' ' + x.start : ''), sub: [s.bands.length > 1 ? x.band : '', x.place ?? ''] })), !!s.ribbon),
        href: gigPath(g),
        more: { href: `/b/${g.slug}/agenda`, label: tr('firstday.allGigs') },
        back: more[0] ? { q: tr('firstday.later'), v: date().format(new Date(more[0].day + 'T12:00')) + (more[0].place ? ' · ' + more[0].place : '') } : undefined,
      });
    }
    // Begin hier (startbegin.go): a newcomer's first jobs as steps of the loop, or a new band's set-up.
    // Begin hier per role (startbegin.go, beginhier.ts): the band's list; an organiser's evening; no band.
    case 'begin': return beginTile(onceOnVandaag(d as BeginList, s), attrs, s.bands.length > 1);
    case 'begin_host': case 'begin_noband': return beginTile(d as BeginList, attrs);
    case 'decide': return L('jdDecide', tr('firstday.decide'), bandGroups(d.rows as Todo[]));
    case 'todo': return L('jdTodo', tr('firstday.todo'), todoGroups(d.rows as Todo[], band()));
    case 'account': return L('jdAccount', tr('firstday.forYou'), [{ rows: d.rows as Todo[] }]);
    case 'chat': {
      const rows = (d.rows ?? []) as Todo[], [p,p2] = (d.previews ?? []) as Chat[];
      const sender = (x: Chat) => [x.by, x.title, s.bands.length > 1 && x.band].filter(Boolean).join(' · ');
      const fans = (d.fans ?? []) as Chat[];
      const links = [...rows.map(todoRow), ...fans.map(ch => row({ icon:'chat', title:tr('firstday.fans') + ' · ' + tn('firstday.news', ch.unread),
        hint:s.bands.length>1 ? ch.band : '', href:ch.href, data:{channel:ch.slug} }))];
      const extra = links.length > 4 ? `<details><summary>${tr('firstday.showAll')} · ${links.length}</summary>${links.slice(3).join('')}</details>` : '';
      return T({
        id: 'jdChat', title: tr('firstday.whoWrote'), value: tn('firstday.news', d.count),
        extra: (p ? `<p class="tquote"><b>${esc(sender(p))}</b>${p.line ? ' · “' + esc(p.line) + '”' : ''}</p>` : '') +
          `<div class="trows">${links.slice(0,extra ? 3 : links.length).join('')}${extra}</div>`,
        back: p2?.line ? { q: sender(p2), v: '“' + p2.line + '”' } : undefined,
        more: { href: '/overleg/inbox', label: tr('firstday.talk') },
      });
    }
    case 'practise': {
      const ps = (d.items ?? []) as Start['practice'];
      return T({
        id: 'tOefenen', title: tr('rail.oefenen'), value: ps[0].title, href: '/oefenen?lijst=1',
        lines: [ps[0].hint ?? '', ...ps.slice(1, 3).map(p => p.title + (p.hint ? ' · ' + p.hint : ''))].filter(Boolean),
        more: { href: '/oefenen?lijst=1', label: tr('firstday.worklist') },
        back: ps[1] ? { q: tr('firstday.later'), v: ps[1].title } : undefined,
      });
    }
    case 'takes': {
      const t = d as NonNullable<Start['new_takes']>;
      // Only a band followed as aanhang uses this listening tile. It points to the evening (I09), not the library.
      const night = t.night ? `/b/${t.slug}/opnames/sessie/${t.night}` : '';
      return T({ id: 'tTakes', title: tr('firstday.listen'), value: tn('firstday.takes', t.count),
        lines: (t.titles ?? []).slice(0, 2),
        href: t.latest ? `/b/${t.slug}/opnames/${t.latest}` : night || `/b/${t.slug}/opnames`, band: true,
        more: t.count > 1 ? { href: night || `/b/${t.slug}/opnames`, label: night ? tr('onehome.theNight') : tr('firstday.allTakes') } : undefined });
    }
    // Coaching (DESIGN §10.2 "Coach"): every coached band in one tile, nearest date first. A row opens
    // the next date's page, plan and set first (A2 BC-26); without a date, what is new. The newest new
    // take keeps its own line under the row.
    case 'coach': {
      const rows = (d.rows ?? []) as Coach[];
      if (!rows.length) return '';
      const news = rows.reduce((n, c) => n + c.new, 0);
      return T({
        id: 'tCoach', title: tr('coach.title'), value: rows.length > 1 ? tr('coach.bands', { n: rows.length }) : rows[0].band,
        lines: [news ? tr('coach.news', { n: news }) : tr('coach.quiet')],
        extra: `<div class="trows">${rows.map(c => row({
          icon: c.event ? 'calendar' : c.new ? 'listen' : 'people', title: c.band,
          hint: [c.new ? tr('coach.news', { n: c.new }) : tr('coach.quiet'), c.day ? dayText(c.day) + (c.start ? ' ' + c.start : '') : tr('coach.noDate')].join(' · '),
          href: c.event ? `/b/${c.slug}${afspraakPath(c.event)}` : c.take ? `/b/${c.slug}/opnames/${c.take}` : c.new ? `/b/${c.slug}/vandaag#jdCatchup` : `/b/${c.slug}/vandaag`, data: { coach: c.slug },
        }) + (c.event && c.take ? `<a class="tsub" href="/b/${esc(c.slug)}/opnames/${c.take}" data-coach-take="${esc(c.slug)}">${icon('listen')} ${tr('coach.newTake')}</a>` : '')).join('')}</div>`,
      });
    }
    case 'missed': {
      const others = (d.others ?? []) as Start['missed'], here = +(d.here ?? 0);
      return T({ id: 'tGemist', title: tr('firstday.missed'), value: here ? tr('firstday.new', { n:here }) : tr('firstday.newElse'), lines: others.map(m => `${m.name} · ${m.count}`), href: here ? '#jdCatchup' : `/b/${others[0]?.slug}/vandaag#jdCatchup`, band: !here });
    }
    case 'join': {
      const h = d as { prikbord?: boolean };
      return T({
        id: 'tErbij', title: tr('firstday.join'),
        extra: `<div class="row"><button class="pri" data-code>${icon('link')} ${tr('firstday.code')}</button>${app.me?.band_start === 'request' ? `<a class="btn" href="/aanvragen">${icon('plus')} ${tr('bandStart.title')}</a>` : ''}</div>` +
          (h.prikbord ? `<a class="tsub" href="/scene">${tr('firstday.scene')}</a>` : ''),
        lines: [app.me?.band_start === 'direct' ? tr('bandStart.menuTip') : tr('firstday.joinTip')],
      });
    }
    case 'demo': return T({ id: 'tDemo', title: tr('firstday.music'), extra: demoButton(tr('firstday.demo')) });
    case 'card': return T({ id: 'tKaart', title: tr('firstday.musician'), value: d.visible ? tr('firstday.visible') : tr('firstday.off'), lines: d.lines ?? [], href: '/ik/muzikantkaart' });
    case 'afscheid': return T({ id: 'tAfscheid', title: tr('firstday.bye'), value: d.band, lines: [tr('firstday.sinceWhen') + ' ' + date().format(new Date(d.since + 'T12:00')), tr('firstday.byeBox')], href: '/afscheid' });
    case 'quick': {
      const quick: Record<string,string> = { record:tr('firstday.record'), night:tr('firstday.session'), availability:tr('firstday.avail'), practise:tr('rail.oefenen') };
      // Snel holds actions; a button that only opens a place the navigation or another tile already shows is dropped (quickTrim).
      const bs = (d.buttons ?? []) as { id: string; label: string; icon: string; href: string }[];
      return `<section class="tile tquick" id="wSnel" ${attrs}><span class="tq">${tr('firstday.quick')}</span><div class="row">${bs.map(b => `<a class="btn" data-q="${esc(b.id)}" href="${esc(b.href)}">${icon(b.icon)} ${esc(quick[b.id] ?? b.label)}</a>`).join('')}</div></section>`;
    }
    case 'jubilee': return T({ id: 'wJubileum', title: tr('agenda.today'), value: d.text, lines: [d.line], href: `/b/${d.slug}/band`, band: true });
  }
  return '';
}

/** A date is asked once on Vandaag (leader 23 Dec, S49): while Straks's Kom je? line asks the
 *  same date, Begin hier leaves its Zeg of je komt row out (and out of its count). */
export function onceOnVandaag(d: BeginList, s: Pick<Start, 'widgets'>): BeginList {
  const st = s.widgets?.find(w => w.id === 'straks'), ask = st ? straksAsk((st.data?.next ?? []) as Commitment[]) : undefined;
  if (!ask) return d;
  const same = (r: BeginList['rows'][number]) => r.kind === 'begin_planner' && !r.done && (!d.slug || d.slug === ask.slug) && new RegExp(`[?&]event=${ask.id}(?:&|$)`).test(r.href);
  const rows = d.rows.filter(r => !same(r));
  return rows.length === d.rows.length ? d : { ...d, rows, total: d.total - 1, open: d.open - 1 };
}

/** Beslissen: one group per band, the tab's band first. */
function bandGroups(rows: Todo[]): { name?: string; rows: Todo[] }[] {
  const slugs = [...new Set(rows.map(t => t.group))].sort((a, b) => +(b === band()) - +(a === band()));
  return slugs.map(g => ({ name: slugs.length > 1 ? rows.find(t => t.group === g)?.band : undefined, rows: rows.filter(t => t.group === g) }));
}

/** The tiles: each widget placed for both widths at once (CSS picks one), in composer order. */
export function tiled(ws: Widget[], s: Start): string {
  // A list tells the tiling how many rows and band headings it shows, so it gets the room it fills.
  const n = (w: Widget): TileIn['n'] => { const r = w.fill === 'rows' && Array.isArray(w.data?.rows) ? w.data.rows as Todo[] : null; if (!r) return undefined;
    const g = new Set(r.map(t => t.group)).size; return { rows: Math.min(8, r.length), groups: g > 1 ? g : 0 } };
  // Straks and Optredens: a headline, a line and a link (about 150 px), plus the Daarna rows.
  // Daarna counts only the rows that show at 1440 (the ribbon has the first two weeks).
  const after = (xs: { day: string }[] | undefined) => { const k = deskRows((xs ?? []).slice(1).map(x => x.day), !!s.ribbon); return k ? 35 + 62 * k : 0 };
  // Under the headline Straks may also hold its setlist button (40 px), the
  // band's readiness line and one line per pointer (Kom je?, Net geweest, Geld; 44 px each).
  const extra = (d: Record<string, unknown> | undefined) => {
    const next = (d?.next ?? []) as Commitment[];
    if (!next.length) return 0;
    const lines = [next.find(e => e.waits && !e.source && e.tier !== 'aanhang'), d?.night, d?.money, readyLink(d?.ready as Readiness | undefined)].filter(Boolean).length;
    return (next[0].setlist ? 40 : 0) + 44 * lines;
  };
  const px = (w: Widget) => w.id === 'straks' ? 150 + extra(w.data) + after(w.data?.next)
    : w.id === 'gigs' && !w.fill ? 150 + after(w.data?.gigs) : undefined;
  // Nu live holds a name, a line and Kijken, Leren voor a count and two lines: on a phone each is only as tall as that (S60, integ-91).
  const ins: TileIn[] = ws.map(w => ({ id: w.id, u: w.u, b: w.b, d: w.d, mine: !!w.mine, r: w.r, fill: w.fill ?? '', quick: w.id === 'quick', n: n(w), px: px(w), snug: w.id === 'live' || w.id === 'learn' || undefined }));
  const desk = new Map(layout(ins, 'desk').map(p => [p.id, p])), phone = new Map(layout(ins, 'phone').map(p => [p.id, p]));
  const master = order(ins.filter(w => !w.quick))[0]?.id;
  const area = (p?: Place) => p ? `${p.c}/span ${p.cs}` : 'auto';
  const rows = (p?: Place) => p ? `${p.r}/span ${p.rs}` : 'auto';
  const html = ws.map(w => {
    const dp = desk.get(w.id), pp = phone.get(w.id), word = UWORD()[w.u];
    const attrs = `data-w="${w.id}" data-u="${w.u}" data-sd="${dp?.size}" data-sp="${pp?.size}"${w.id === master ? ' data-master' : ''}${w.mine ? ' data-mine' : ''} style="--dc:${area(dp)};--dr:${rows(dp)};--pc:${area(pp)};--pr:${rows(pp)}"${word ? ` data-word="${word}"` : ''}`;
    return withMenu(widgetTile(w, s, attrs), w);
  }).filter(Boolean);
  return html.length ? `<div class="tgrid tiled" id="jdTiles">${html.join('')}</div>` : '';
}

/** Each hideable widget's name, for its ⋯ and the page foot (the catalogue's Hideable ids, startwidgets.go). */
const TILE_NAME: Record<string, () => string> = {
  live: () => tr('firstday.live'), learn: () => tr('firstday.learn'), straks: () => tr('firstday.next'), gigs: () => tr('firstday.gigs'),
  chat: () => tr('firstday.whoWrote'), practise: () => tr('rail.oefenen'), takes: () => tr('firstday.listen'), afscheid: () => tr('firstday.bye'),
  coach: () => tr('coach.title'), missed: () => tr('firstday.missed'), demo: () => tr('firstday.music'), card: () => tr('firstday.musician'),
  account: () => tr('firstday.forYou'), quick: () => tr('firstday.quick'), jubilee: () => tr('firstday.jubilee'),
};
/** Where a switched-off tile's content still lives (the ⋯ item's hint); the rest: only Vandaag changes. */
const OFF_HINT: Record<string, () => string> = {
  chat: () => tr('firstday.chatOffHint'), straks: () => tr('firstday.offHintStraks'), gigs: () => tr('firstday.offHintGigs'),
  practise: () => tr('firstday.offHintPractise'), learn: () => tr('firstday.offHintLearn'), takes: () => tr('firstday.offHintTakes'),
};
const tileName = (id: string) => TILE_NAME[id]?.() ?? id;
/** Widgets this person switched off (UX §4af Personalisation; synced, key start.hidden). */
const offList = (): string[] => Array.isArray(settings.start?.hidden) ? settings.start.hidden.filter(x => typeof x === 'string') : [];
/** A hideable tile's quiet ⋯ (UX §4af Personalisation), the section's last child; a tile switched off that is
 *  back because it is Nu says so first. */
function withMenu(html: string, w: Widget): string {
  if (!html || !w.hideable) return html;
  const i = html.lastIndexOf('</section>');
  if (i < 0) return html;
  const label = esc(tr('firstday.tileMenu', { name: tileName(w.id) }));
  const was = w.hidden || (w.u === 1 && offList().includes(w.id)) ? `<p class="small twasoff">${icon('belloff')}<span>${tr('firstday.wasOff')}</span></p>` : '';
  return html.slice(0, i) + was + `<button type="button" class="sm tmenu"${w.id === 'chat' ? ' id="jdChatMenu"' : ''} data-tmenu="${esc(w.id)}" aria-haspopup="menu" aria-label="${label}" data-tip="${label}">${icon('dots')}</button>` + html.slice(i);
}
/** The page foot while tiles are off: one by name with Weer aanzetten, several counted with a menu of them. */
function offFoot(): string {
  const off = offList().filter(id => TILE_NAME[id]);
  if (!off.length) return '';
  const one = off.length === 1;
  return `<p class="small jdoff" id="jdHidden">${icon('belloff')}<span>${one ? tr('firstday.tileIsOff', { name: tileName(off[0]) }) : tr('firstday.tilesOff', { n: off.length })}</span>` +
    `<button type="button" class="sm" ${one ? `data-unhide="${esc(off[0])}"` : 'data-unhide-menu aria-haspopup="menu"'}>${tr('firstday.tileOn')}</button></p>`;
}
/** The widgets of an older response (before the composer): none, so the page draws nothing but the Kop.
 *  A widget switched off here leaves at once, before the server has the setting (it drops it too, unless Nu). */
const widgetsOf = (s: Start): Widget[] => (s.widgets ?? []).filter(w => !(w.hideable && w.u !== 1 && offList().includes(w.id)));
/** Switch a widget off or back on, for this person on every device; the page draws again once the server has it.
 *  One tile at a time (S43: no Alles weer aanzetten; nobody asked for it). */
async function switchWidget(id: string, off: boolean, nu = false) {
  const now = offList().filter(x => x !== id);
  setSetting('start', { ...settings.start, hidden: off ? [...now, id] : now });
  // A tile at Nu stays until it is past (the composer's rule), so the toast says that instead of where it went.
  toast(tr(off ? (nu ? 'firstday.tileOffNuToast' : 'firstday.tileOffToast') : 'firstday.tileOnToast', { name: tileName(id) }), 5000, 'nod');
  await syncSettings();
  void showToday();
}

function startHeading(s: Start) {
  const k = s.kop ?? { text:s.summary.text, context:s.context, kind:s.summary.kind, urgent:false };
  if (lang() === 'nl') return k;
  const bands = s.bands.filter(b => b.tier !== 'wacht'), first = bands[0];
  const name = bands.map(b => b.name).join(', ');
  // A coach is an invaller with the coach label (tierLabel): the head says coach, never invaller.
  const context = !first ? tr('firstday.noBand') : bands.length === 1 && first.tier === 'invaller'
    ? tr(first.coach ? 'firstday.coachOf' : 'firstday.fillIn', { name }) : s.shape === 'aanhang' ? tr('firstday.supporters', { name }) : name;
  // A2 M47: the count is the Begin hier tile's; the leerlijst is named beside it. A founder has no welcome.
  const steps = !k.steps ? '' : k.learn ? tn('firstday.startLearn', k.steps) : tn('firstday.start', k.steps);
  if (k.welcome && k.steps) return { ...k, context, title:tr('firstday.welcome', { name:k.welcome }), text:steps };
  if (k.steps) return { ...k, context, text:steps };
  const n = s.todo.length, e = s.next[0], g = s.gigs[0];
  const next = e ? [dayText(e.day), e.start, commitmentLabel(e), e.band, e.place] :
    g ? [tr('firstday.nextGig', { day:dayText(g.day) }), g.band, g.place] : [];
  const text = [next.filter(Boolean).join(' · '), n ? tn('firstday.waits', n) : s.shape === 'home' ? tr('firstday.joinTip') : tr('firstday.noTodo')].filter(Boolean).join(' · ');
  return { ...k, context, text };
}

function draw(root: HTMLElement, s: Start) {
  const ws = widgetsOf(s).filter(w => w.id !== 'todo' || (w.data?.rows ?? []).length);
  const tab = s.bands.find(b => b.slug === band());
  const bandFull = !!tab && (tab.tier === 'lid' || tab.tier === 'invaller');
  const k = startHeading(s);
  const before = new Map([...root.querySelectorAll<HTMLElement>('[data-w]')].map(el => [el.dataset.w!, { r: el.getBoundingClientRect(), u: el.dataset.u }]));
  const wasMaster = root.querySelector<HTMLElement>('[data-w][data-master]')?.dataset.w;
  const motion = LOOK.motion === 'levendig' && !reduced() ? 'on' : 'off';
  root.innerHTML = `<div class="jdwrap" data-colour="${LOOK.colour}" data-motion="${motion}">
    ${kop({ pic: dateBlock(new Date()), title: k.title || tr('agenda.today'), context: k.context, summary: k.text, kind: k.kind, urgent: k.urgent })}
    ${s.ribbon ? ribbon(s.ribbon, s.bands.filter(b => b.tier !== 'wacht')) : ''}
    ${installOffer()}
    <p class="sr" id="jdLive" aria-live="polite"></p>
    ${tiled(ws, s)}
    ${bandFull ? `<section id="jdWrapUp" class="jcard" aria-live="polite" hidden></section>
    <section id="jdCatchup" aria-live="polite"></section>` : ''}
    ${offFoot()}
  </div>`;
  root.querySelector('.tkop')?.classList.toggle('long', k.text.length > 60);
  bindDemo(root);
  fitRibbon(root);
  watchRibbon(root);
  quickTrim(root);
  root.querySelectorAll<HTMLElement>('.tlist .tgroup').forEach(h => h.classList.toggle('decide', h.closest('#jdDecide') !== null));
  bindList(root);
  // A widget changed band: say so, and move the tiles once with a small spring.
  const changed = [...root.querySelectorAll<HTMLElement>('[data-w]')].some(el => before.has(el.dataset.w!) ? before.get(el.dataset.w!)!.u !== el.dataset.u : before.size > 0 && el.dataset.u === '1');
  const master = root.querySelector<HTMLElement>('[data-w][data-master]');
  if (changed && master && wasMaster && master.dataset.w !== wasMaster) {
    const name = master.querySelector('.tq,h3')?.textContent?.replace(/ · .*$/, '') ?? '';
    root.querySelector('#jdLive')!.textContent = `${name} staat nu bovenaan.`;
  }
  if (changed && motion === 'on') spring(root, before);
}

/** FLIP with a small spring: every tile from its old box to its new one. */
function spring(root: HTMLElement, before: Map<string, { r: DOMRect }>) {
  for (const el of root.querySelectorAll<HTMLElement>('[data-w]')) {
    const a = before.get(el.dataset.w!)?.r, b = el.getBoundingClientRect();
    if (!a) { el.animate?.([{ opacity: 0 }, { opacity: 1 }], { duration: 260 }); continue }
    const dx = a.left - b.left, dy = a.top - b.top, sx = a.width / (b.width || 1), sy = a.height / (b.height || 1);
    if (Math.abs(dx) < 1 && Math.abs(dy) < 1 && Math.abs(sx - 1) < .01 && Math.abs(sy - 1) < .01) continue;
    el.style.transformOrigin = '0 0';
    el.animate?.([{ transform: `translate(${dx}px,${dy}px) scale(${sx},${sy})` }, { transform: 'none' }], { duration: 560, easing: 'cubic-bezier(.3,1.35,.6,1)' });
  }
}

// Live tiles (LOOK.motion levendig): one tile at a time flips to its second
// face for a few seconds, then back. Never with reduced motion, never while
// the pointer or focus is in that tile or someone is typing, paused while the
// tab is hidden, and each tile at most twice per visit (WCAG 2.2.2: it stops).
let flipTimer = 0, lastKey = 0;
if (typeof document !== 'undefined') document.addEventListener('keydown', () => { lastKey = Date.now() }, true);
function flips(root: HTMLElement, active: () => boolean) {
  clearInterval(flipTimer);
  const wrap = root.querySelector<HTMLElement>('.jdwrap');
  if (wrap?.dataset.motion !== 'on') return;
  const all = [...root.querySelectorAll<HTMLElement>('.tile.tflip')];
  if (!all.length) return;
  const count = new Map<HTMLElement, number>();
  let n = 0;
  // Only the head turns over; the rows and buttons below it stay put.
  const turn = (el: HTMLElement, on: boolean) => {
    const h = el.querySelector<HTMLElement>('.tmain') ?? el;
    h.animate?.([{ transform: 'none' }, { transform: 'perspective(800px) rotateX(90deg)' }], { duration: 220, easing: 'ease-in' });
    setTimeout(() => {
      el.classList.toggle('flipped', on);
      h.animate?.([{ transform: 'perspective(800px) rotateX(-90deg)' }, { transform: 'none' }], { duration: 220, easing: 'ease-out' });
    }, 220);
  };
  const busy = (el: HTMLElement) => el.matches(':hover') || el.contains(document.activeElement) || Date.now() - lastKey < 3000;
  for (const el of all) {
    const back = () => { if (el.classList.contains('flipped')) { el.classList.remove('flipped') } };
    el.addEventListener('pointerenter', back); el.addEventListener('focusin', back);
  }
  flipTimer = window.setInterval(() => {
    if (!active() || !root.contains(all[0])) { clearInterval(flipTimer); return }
    if (document.hidden || root.querySelector('.tile.flipped')) return;
    const left = all.filter(el => (count.get(el) ?? 0) < 2);
    if (!left.length) { clearInterval(flipTimer); return }
    const el = left[n++ % left.length];
    if (busy(el)) return;
    count.set(el, (count.get(el) ?? 0) + 1);
    turn(el, true);
    setTimeout(() => { if (el.classList.contains('flipped')) turn(el, false) }, 3200);
  }, 5000);
}

/** Offline: the Kop, Straks from the offline planner copy (§4ab) and one line. */
async function offline(root: HTMLElement, active: () => boolean) {
  const now = new Date(), today = isoLocal(now), month = today.slice(0, 7);
  const months = await Promise.all([month, addMonths(month, 1)].map(m => full() && band() ? api<{ events: (PEvent & { place?: string; part?: string })[] }>('GET', plannerPath(m), undefined, true) : null));
  if (!active()) return;
  const seen = new Set<number>(), events: (PEvent & { place?: string })[] = [];
  for (const r of months) for (const e of r?.ok ? r.j.events ?? [] : []) if (!seen.has(e.id)) { seen.add(e.id); events.push(e) }
  const next: Commitment[] = nextEvents(events, today).slice(0, 3).map(e => ({ id: e.id, day: e.day, part: (e as { part?: string }).part ?? '', kind: e.kind, start: e.start, place: e.place, band: app.me?.workspace.name ?? '', slug: band(), state: e.state ?? '' } as Commitment));
  root.innerHTML = `<div class="jdwrap">
    ${kop({ pic: dateBlock(now), title: tr('agenda.today'), context: app.me?.workspace.name ?? '', kind: 'calm' })}
    <p class="toff" id="jdOffline">${icon('device')} <span>${tr('firstday.offline')} <a href="/liedjes">${tr('firstday.ready')}</a></span></p>
    ${tiles([next.length ? { ...straks(next), href: afspraakPath(next[0].id), band: false } : { id: 'tStraks', title: tr('firstday.next') }])}
  </div>`;
  root.querySelectorAll<HTMLAnchorElement>('#tStraks a[data-band-link]').forEach(a => { a.removeAttribute('data-band-link') });
  bindList(root);
}

/** Only read personal data while the signed-in person has this view open.
 * Opening the start page must not mark the planner, messages or notices seen. */
// A pending membership may be approved in a different tab. Keep just a
// one-shot marker for that seat, never the band's text or draft in storage.
const welcomeKey = (seat: string) => 'akkoord.newBandMember.' + seat;
export function markBandWelcome(me: Me) {
  if (me.workspace?.id && me.id && (!me.tier || ['lid','invaller','wacht'].includes(me.tier)))
    store(welcomeKey(me.workspace.id + '.' + me.id), true);
}
function showAgreement(root: HTMLElement, body: string) {
  const box = document.createElement('section');
  box.id = 'jdAgreement';
  box.className = 'jcard';
  box.innerHTML = `<h3>${esc(tr('welcome.rules'))}</h3>
    <div tabindex="0">${esc(body)}</div>
    <div class="row"><a href="/band/leden#afspraken">${esc(tr('welcome.find'))}</a>
    <button class="sm">${esc(tr('welcome.close'))}</button></div>`;
  box.querySelector('button')!.onclick = () => box.remove();
  root.querySelector('.tkop')!.after(box);
}

/** Reloads after a start page with late providers (a busy server): at most two in a row. */
let lateTries = 0;
export async function showToday() {
  style();
  const turn = ++render, root = $('vToday'), who = app.me?.id;
  document.title = tr('agenda.today') + ' · Akkoord';
  if (!app.me) { root.innerHTML = empty(tr('firstday.signin')); return }
  const active = () => turn === render && who === app.me?.id && root.classList.contains('active');
  if (!root.querySelector('.jdwrap')) root.innerHTML = `<div class="jdwrap">${empty(tr('common.loading'))}</div>`;
  const key = welcomeKey(owner());
  const pending = full() && load(key, false);
  const [r, rules] = await Promise.all([
    api<Start>('GET', '/api/me/start', undefined, true),
    pending ? api<{ current?: { body:string } }>('GET', '/api/afspraken', undefined, true) : null,
  ]);
  if (!active()) return;
  if (!r.ok) {
    if (r.status === 0 || !navigator.onLine) { await offline(root, active); return }
    root.innerHTML = `<div class="jdwrap">${empty(tr('firstday.todayFail'))}</div>`;
    return;
  }
  const focus = document.activeElement?.closest('#vToday') ? (document.activeElement as HTMLElement).id : '';
  // A live refresh while reading must keep the same panel and scroll position.
  const current = root.querySelector('#jdAgreement');
  const carried = carry(root);
  draw(root, r.j);
  carried();
  // The line that offers the tour (F18, design §5.1): in the Kop, above the first tile.
  void tourLine(root, active);
  if (current && full()) root.querySelector('.tkop')!.after(current);
  else if (rules?.ok && full() && key === welcomeKey(owner()) && load(key, false)) {
    localStorage.removeItem(key);
    if (rules.j.current?.body) showAgreement(root, rules.j.current.body);
  }
  if (focus) document.getElementById(focus)?.focus();
  bind(root, r.j, active);
  flips(root, active);
  // A provider past the server's deadline left its tiles out (Te doen, Straks…): ask again
  // shortly instead of showing a Vandaag with nothing to do until the next visit.
  if (r.j.late?.length && lateTries < 2) { lateTries++; setTimeout(() => { if (active()) void showToday() }, 1200) }
  else if (!r.j.late?.length) lateTries = 0;
  const wrap = root.querySelector<HTMLElement>('#jdWrapUp'), gem = root.querySelector<HTMLElement>('#jdCatchup');
  await Promise.all([wrap ? wrapUp(wrap) : null, gem ? catchup(gem, active, r.j.band_state) : null]);
}

/**
 * A live redraw keeps the cards below the tiles that it fills after a read of its own (Sinds je laatste keer,
 * Afronden): the drawn ones stay in place until their new content is there, and what the member was reading stays
 * where it was on the screen. A fresh, empty card would collapse the page while it asks again and move the
 * reader's open lines away.
 */
function carry(root: HTMLElement): () => void {
  const who = String(app.me?.id ?? ''), kept = ['#jdCatchup', '#jdWrapUp']
    .map(sel => root.querySelector<HTMLElement>(sel))
    .filter((el): el is HTMLElement => !!el && el.dataset.who === who && !!el.childElementCount);
  const view = root.getBoundingClientRect();
  const seen = (el: Element | null) => { const r = el?.getBoundingClientRect(); return !!r && r.height > 0 && r.bottom > view.top && r.top < view.bottom };
  const open = root.querySelector('#jdCatchup .jddiff:not([hidden])'), anchor = seen(open) ? open : kept.find(seen) ?? null;
  const top = anchor?.getBoundingClientRect().top ?? 0;
  return () => {
    for (const el of kept) root.querySelector('#' + el.id)?.replaceWith(el);
    root.querySelectorAll<HTMLElement>('#jdCatchup,#jdWrapUp').forEach(el => el.dataset.who = who);
    if (anchor?.isConnected) root.scrollTop += anchor.getBoundingClientRect().top - top;
  };
}

function bind(root: HTMLElement, s: Start, active: () => boolean) {
  // A row of another band: switch to that band first, with its home path.
  root.querySelectorAll<HTMLAnchorElement>('a.trow[data-switch]').forEach(a => a.onclick = e => {
    if (e.metaKey || e.ctrlKey || e.shiftKey) return;
    e.preventDefault(); e.stopPropagation();
    const slug = a.dataset.switch!, name = s.bands.find(b => b.slug === slug)?.name ?? slug;
    sessionStorage.setItem('akkoord.hello', tr('socialMsg.switch', {name}));
    toast(tr('socialMsg.switch', {name}));
    switchTo(slug, a.getAttribute('href')!);
  });
  root.querySelector<HTMLButtonElement>('[data-code]')?.addEventListener('click', () => void joinWithCode());
  // Every hideable tile is each person's choice (E70, F24): Uitzetten in its ⋯ menu; a tile switched off that is
  // back because it is Nu offers Weer aanzetten there.
  root.querySelectorAll<HTMLButtonElement>('#jdTiles [data-tmenu]').forEach(b => b.addEventListener('click', () => {
    const id = b.dataset.tmenu!, nu = b.closest<HTMLElement>('[data-w]')?.dataset.u === '1';
    menu(b, [offList().includes(id)
      ? { label: tr('firstday.tileOn'), icon: 'bell', run: () => void switchWidget(id, false) }
      : { label: tr('firstday.tileOff'), hint: (OFF_HINT[id] ?? (() => tr('firstday.tileOffHint')))(), icon: 'belloff', run: () => void switchWidget(id, true, nu) }], tileName(id), 'end');
  }));
  root.querySelector<HTMLButtonElement>('#jdHidden [data-unhide]')?.addEventListener('click', e => void switchWidget((e.currentTarget as HTMLElement).dataset.unhide!, false));
  root.querySelector<HTMLButtonElement>('#jdHidden [data-unhide-menu]')?.addEventListener('click', e => menu(e.currentTarget as HTMLElement, [
    ...offList().filter(id => TILE_NAME[id]).map(id => ({ label: tileName(id), icon: 'bell', run: () => void switchWidget(id, false) })),
  ], tr('firstday.offMenu')));
  // Kom je? (I09): the day sheet over Vandaag, in this band; another band's question opens there.
  root.querySelector<HTMLButtonElement>('#tKom')?.addEventListener('click', e => {
    const b = e.currentTarget as HTMLButtonElement, id = +b.dataset.kom!, day = b.dataset.day!, slug = b.dataset.slug!;
    if (slug === band()) void import('./planner.ts').then(m => m.openKomSheet(id, day));
    else switchTo(slug, eventPath(day, id));
  });
  // Wie antwoordt nog (S97 P1): the same day sheet, its answers and who to remind; another band's date opens on its page.
  root.querySelector<HTMLAnchorElement>('#tWaiting')?.addEventListener('click', e => {
    const a = e.currentTarget as HTMLAnchorElement;
    if (e.metaKey || e.ctrlKey || e.shiftKey || a.dataset.slug !== band()) return;
    e.preventDefault(); e.stopPropagation();
    void import('./planner.ts').then(m => m.openKomSheet(+a.dataset.wait!, a.dataset.day!));
  });
  // De regelaar's week (W23): the line opens the date's Kom je? like Wie antwoordt nog; Herinner and Bevestigen act in place.
  root.querySelectorAll<HTMLAnchorElement>('#tStraks [data-regel-open]').forEach(a => a.addEventListener('click', e => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || a.dataset.slug !== band()) return;
    e.preventDefault(); e.stopPropagation();
    void import('./planner.ts').then(m => m.openKomSheet(+a.dataset.regelOpen!, a.dataset.day!));
  }));
  root.querySelectorAll<HTMLButtonElement>('#tStraks [data-regel-remind]').forEach(b => b.onclick = () =>
    void sendReminder(b, { event: +b.dataset.regelRemind!, day: b.dataset.day!, part: b.dataset.part! }, b.dataset.slug, JSON.parse(b.dataset.names || '[]')));
  // Delen beside Herinner (M38): the date's group link into the band's chat.
  root.querySelectorAll<HTMLButtonElement>('#tStraks [data-regel-share]').forEach(b => b.onclick = () => {
    const d = b.dataset;
    void import('./groepslink.ts').then(m => m.shareDate({ id: +d.regelShare!, kind: d.kind!, day: d.day!, part: d.part, start: d.start || undefined, state: d.state }, isoLocal(new Date()), tr('delen.askWho'), d.slug));
  });
  // Old standing answers (M22): the date's group link into the band's chat, never a push or mail.
  root.querySelectorAll<HTMLButtonElement>('#tStraks [data-regel-reask]').forEach(b => b.onclick = () => {
    const d = b.dataset;
    void import('./groepslink.ts').then(m => m.shareDate({ id: +d.regelReask!, kind: d.kind!, day: d.day!, part: d.part, start: d.start || undefined, state: d.state }, isoLocal(new Date()), tr('firstday.reask'), d.slug));
  });
  root.querySelectorAll<HTMLButtonElement>('#tStraks [data-regel-confirm]').forEach(b => b.onclick = async () => {
    b.disabled = true;
    const res = await api('PUT', `/api/b/${encodeURIComponent(b.dataset.slug!)}/planner/events/${b.dataset.regelConfirm}/state`, { state: 'bevestigd', rev: +b.dataset.rev! }, true);
    if (!active()) return;
    if (!res.ok) { b.disabled = false; toast(tr(res.status === 409 ? 'firstday.lost' : 'agenda.confirmFailed'), 6000, 'shake'); if (res.status === 409) void showToday(); return }
    mascot('nod'); toast(tr('agenda.confirmDone'), 3000);
    void showToday();
  });
  root.querySelectorAll<HTMLButtonElement>('#tStraks [data-kom-ans]').forEach(b => b.onclick = () => void answerKom(b.dataset.slug!, b, b.dataset.komAns!, () => void showToday()));
  bindBegin(root, () => void showToday());
  // Votes: Ja / Nee in place, with the thread's own vote call.
  root.querySelectorAll<HTMLElement>('.trow[data-vote]').forEach(r => r.querySelectorAll<HTMLButtonElement>('[data-v]').forEach(b => b.onclick = async () => {
    b.disabled = true;
    const res = await api('POST', `${r.dataset.switch ? '/api/b/' + r.dataset.switch : '/api'}/threads/${r.dataset.vote}/vote`, { choice: b.dataset.v }, true);
    if (!active()) return;
    if (!res.ok) { b.disabled = false; toast(tr('firstday.voteFail'), 6000, 'shake'); return }
    mascot('nod'); toast(tr('firstday.voteSaved'));
    void showToday();
  }));
  // Kom je kijken? (aanhang): Ja / Nee in place; both are kept on the server (A2 BC-27).
  root.querySelectorAll<HTMLElement>('.trow[data-rsvp]').forEach(r => r.querySelectorAll<HTMLButtonElement>('[data-r]').forEach(b => b.onclick = async () => {
    b.disabled = true;
    const id = +r.dataset.rsvp!, no = b.dataset.r === 'nee';
    const ok = await rsvp(id, r.dataset.switch, no);
    if (!active()) return;
    if (!ok) { b.disabled = false; toast(tr('firstday.answerFail'), 6000, 'shake'); return }
    mascot('nod'); toast(no ? tr('firstday.declined') : tr('firstday.accepted'));
    void showToday();
  }));
  const asks = root.querySelector<HTMLElement>('#jdTodo');
  if (asks?.querySelector('.bkreq')) bindAsks(asks, () => void showToday());
  root.querySelector<HTMLAnchorElement>('#tGemist a.tmain[href="#jdCatchup"]')?.addEventListener('click', e => {
    e.preventDefault(); root.querySelector('#jdCatchup')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  });
}

/** Kom je kijken? Ja: the scene RSVP as publiek (social.go), as on the event page; Nee: not coming,
 *  which the server keeps so the question stays away on every device. */
async function rsvp(event: number, slug?: string, no = false): Promise<boolean> {
  const path = (slug ? `/api/b/${slug}` : '/api') + `/scene/events/${event}/rsvp`;
  const r = no ? await api('DELETE', path, undefined, true) : await api('PUT', path, { category: 'publiek' }, true);
  return r.ok;
}

/** The planner's words for a date's change (planner.ts changeLabels), for Gemist's date lines (M40). */
const DATE_WORDS = (): Record<string, string> => ({ gepland: tr('firstday.scheduleDone'), gewijzigd: tr('firstday.changed'), geschrapt: tr('agenda.cancelled'),
  voorgesteld: tr('firstday.proposed'), optie: tr('firstday.held'), bevestigd: tr('agenda.confirmed'), vrijgegeven: tr('firstday.freed'), teruggehaald: tr('firstday.restored') });
interface BandChange {
  kind: 'role' | 'add' | 'drop' | 'reference' | 'recording' | 'topic' | 'song' | 'remark' | 'setsplit' | 'date' | 'notes';
  /** setsplit: how many dates got their own copy of a set they shared (one set per gig, M18). */
  count?: number;
  /** notes (M40): how many band lines a missed evening's kladblok got. */
  n?: number;
  at: number; title: string; label?: string; mine?: boolean;
  thread?: number; song_title?: string; recording?: number; take?: boolean; start?: number;
  song: number; version?: number; set?: number; event?: number; day?: string;
  /** song: the revision I last played and the head; who changed it; how I last played it (oefenen, or the date's kind). */
  base?: number; head?: number; by?: string; via?: string;
  /** remark: its message (Title holds its first words, Label the part). */
  message?: number;
}
interface Waiting { id: number; day: string; part: string; kind: string; start?: string }
interface Catchup { items: BandChange[]; waiting?: Waiting[]; receipt?: string; since?: number }

function stateText(l: { details?:Details; icon:string; text:string }) {
  const d = l.details;
  if (!d || lang() === 'nl') return l.text;
  const day = d.day ? dayText(d.day) : '';
  if (l.icon === 'note') return tr('firstday.readySongs', { songs:tn('firstday.song', d.n ?? 0), n:d.ready ?? 0 });
  if (l.icon === 'list') return [tr('firstday.nextGig', { day }), d.place, tr('agenda.setlist') + ' ' + d.name].filter(Boolean).join(' · ');
  return [tr('firstday.last'), eventName(d.kind ?? ''), day].filter(Boolean).join(' · ');
}

/** Sinds je laatste keer (W31, A1 3D): the tab band's catch-up in full. Dates that wait for my answer,
 *  songs changed since I last played them (the changed lines on request), open remarks for my part, and the
 *  band's news (new takes among them). Only Alles als gelezen reads the news; a date leaves when answered. */
async function catchup(box: HTMLElement, active: () => boolean, state?: Start['band_state']) {
  const res = await api<Catchup>('GET', '/api/catchup', undefined, true);
  if (!active() || !box.isConnected) return;
  const title = tr('firstday.catchUp');
  const tileValue = (v: string) => { const t = document.querySelector('#tGemist:has(a.tmain[href="#jdCatchup"]) .tv'); if (t) t.textContent = v };
  if (!res.ok) {
    box.innerHTML = empty(title + ' ' + tr('firstday.loginIssue'));
    tileValue('—');
    return;
  }
  const { items, receipt, since } = res.j, waiting = res.j.waiting ?? [];
  const when = since ? ' ' + tr('firstday.sinceWhen') + ' ' + new Date(since).toLocaleString(locale(), { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '';
  tileValue(items.length ? tr('firstday.new', { n:items.length }) : tr('firstday.nothing'));
  const tl = document.querySelector('#tGemist .tl') ?? document.querySelector('#tGemist .tq');
  if (tl && !document.querySelector('#tGemist .tband')) tl.insertAdjacentHTML('afterend', `<span class="tl tband">in ${esc(app.me?.workspace.name ?? '')}</span>`);
  const waitRows = waiting.map(w => {
    const name = [eventName(w.kind), dayText(w.day), w.start].filter(Boolean).join(' · ');
    return `<a class="jdrow" data-since="date" href="${esc(eventPath(w.day, w.id) + '&antwoord=' + w.part)}"><span><b>${esc(name)}</b><small>${esc(tr('since.kom'))}</small></span>${icon('right')}</a>`;
  }).join('');
  const waitGroup = waitRows ? `<h4 class="jdsub">${tr('since.waiting')}</h4>${waitRows}` : '';
  if (!items.length && state?.lines.length) {
    // No roles yet: "nothing new for your parts" would read as an empty band.
    box.className = 'jcard';
    box.innerHTML = `${waitGroup ? `<div class="jhead"><h3>${title}</h3></div>${waitGroup}` : ''}<div class="jhead"><h3>${tr('firstday.state')}</h3><span class="small">${esc(state.band)}</span></div>
      ${state.lines.map(l => row({ icon: l.icon, title: stateText(l), href: l.href, data: { state: '' } })).join('')}`;
    tileValue(tr('firstday.nothing'));
    return;
  }
  if (!items.length && !waitGroup) {
    box.className = '';
    box.innerHTML = empty(tr('firstday.noChanges') + when + '.');
    return;
  }
  box.className = 'jcard';
  const describe = (it: BandChange) => {
    const day = it.day ? date().format(new Date(it.day + 'T12:00')) : '';
    const action = { role: it.mine ? tr('firstday.yourPart') : tr('firstday.lineup'), add: tr('firstday.added'), drop: tr('firstday.removed'), topic: tr('firstday.newTopic'), recording: it.take ? tr('firstday.newPerformance') : tr('firstday.newTake'), reference: tr('firstday.newRef'), song: '', remark: '', setsplit: '' }[it.kind];
    const context = day || (it.set ? tr('agenda.setlist') : it.version ? tr('firstday.version') : '');
    return [action, it.song_title, it.label, context, ago(Date.now() - it.at)].filter(Boolean).join(' · ');
  };
  const songHint = (it: BandChange) => {
    const day = it.day ? date().format(new Date(it.day + 'T12:00')) : '';
    const last = it.via === 'oefenen' ? tr('since.practised', { day }) : tr('since.played', { what: eventName(it.via ?? '').toLowerCase(), day });
    return [it.by ? tr('since.changedBy', { by: it.by }) : tr('since.changed'), last, ago(Date.now() - it.at)].join(' · ');
  };
  const rowHtml = (it: BandChange, i: number) => {
    const name = it.title || tr('firstday.untitled');
    if (it.kind === 'song') return `<div class="jdsong" data-since-song="${it.song}"><a class="jdrow" data-since="song" href="/liedjes/${it.song}"><span><b>${esc(name)}</b><small>${esc(songHint(it))}</small></span>${icon('right')}</a>
      <button type="button" class="sm jddiffb" data-diff="${i}" aria-expanded="false">${tr('since.diff')}</button><div class="jddiff" hidden></div></div>`;
    if (it.kind === 'remark') {
      const href = it.recording ? `/opnames/${it.recording}${it.start != null ? '?t=' + it.start : ''}#m${it.message}` : `/overleg/${it.thread}#m${it.message}`;
      return `<a class="jdrow" data-since="remark" href="${esc(href)}"><span><b>${esc(name)}</b><small>${esc([it.song_title, it.label, it.by, ago(Date.now() - it.at)].filter(Boolean).join(' · '))}</small></span>${icon('right')}</a>`;
    }
    if (it.kind === 'setsplit') return `<a class="jdrow" data-news="setsplit" href="/setlijsten"><span><b>${esc(tr('since.setSplit'))}</b><small>${esc(tn('since.setSplitHint', it.count ?? 1))}</small></span>${icon('right')}</a>`;
    // M40: a changed date (its latest change, who made it) and a missed evening's band notes (counted, never the text).
    if (it.kind === 'date' || it.kind === 'notes') {
      const day = it.day ? date().format(new Date(it.day + 'T12:00')) : '';
      const what = [eventName(it.label ?? '') || tr('firstday.event'), day].filter(Boolean).join(' · ');
      const hint = it.kind === 'date' ? [cap(DATE_WORDS()[it.title] ?? it.title), it.by, ago(Date.now() - it.at)] : [tn('since.notes', it.n ?? 0), ago(Date.now() - it.at)];
      const href = it.kind === 'notes' && it.event ? `/afspraak/${it.event}#kladblok` : eventPath(it.day, it.event || undefined);
      return `<a class="jdrow" data-news="${it.kind}" href="${esc(href)}"><span><b>${esc(what)}</b><small>${esc(hint.filter(Boolean).join(' · '))}</small></span>${icon('right')}</a>`;
    }
    const hint = describe(it);
    if (it.kind === 'role') return `<button type="button" class="jdrow" data-change="${i}"><span><b>${esc(name)}</b><small>${esc(hint)}</small></span>${icon('right')}</button>`;
    // Open the evening strip at the take or recording for that date.
    // References and standalone recordings open at the exact chapter.
    const href = it.thread ? `/overleg/onderwerpen?onderwerp=${it.thread}`
      : it.kind === 'recording' && it.event ? `/afspraak/${it.event}?fase=erna&take=${it.recording}`
      : `/opnames/${it.recording}?t=${it.start || 0}`;
    return `<a class="jdrow" data-news="${it.kind}" href="${esc(href)}"><span><b>${esc(name)}</b><small>${esc(hint)}</small></span>${icon('right')}</a>`;
  };
  // The news in four groups, each its first three until Nog n tonen. Do not mark unseen rows below a
  // collapsed disclosure as read.
  const groups: [string, (it: BandChange) => boolean][] = [
    [tr('since.songs'), it => it.kind === 'song'],
    [tr('since.remarks'), it => it.kind === 'remark'],
    // M40: the planning in its own group, so the band's news keeps its first three.
    [tr('since.planning'), it => it.kind === 'date' || it.kind === 'notes'],
    [tr('since.news'), it => it.kind !== 'song' && it.kind !== 'remark' && it.kind !== 'date' && it.kind !== 'notes'],
  ];
  const CAP = 3;
  const drawList = (all: boolean) => {
    let hidden = 0;
    const body = groups.map(([name, f]) => {
      const rows = items.map((it, i) => [it, i] as const).filter(([it]) => f(it));
      if (!rows.length) return '';
      const shown = all ? rows : rows.slice(0, CAP);
      hidden += rows.length - shown.length;
      return `<h4 class="jdsub">${esc(name)}</h4><div class="jdgrid">${shown.map(([it, i]) => rowHtml(it, i)).join('')}</div>`;
    }).join('');
    const more = hidden > 0;
    box.innerHTML = `<div class="jhead"><h3>${title}</h3><span class="small">${items.length ? tr('firstday.new', { n:items.length }) + esc(when) : esc(tr('firstday.nothing'))}</span></div>
      ${waitGroup}${body || `<p class="small">${esc(tr('firstday.noChanges') + when)}.</p>`}
      ${items.length ? `<div class="row"><button class="sm" data-catchup="${more ? 'more' : 'read'}">${more ? tr('firstday.showMore', { n:hidden }) : tr('firstday.markAll')}</button></div>` : ''}`;
    box.querySelectorAll<HTMLButtonElement>('[data-change]').forEach(b => b.onclick = () => {
      if (active()) void songRoles(items[+b.dataset.change!]);
    });
    box.querySelectorAll<HTMLButtonElement>('[data-diff]').forEach(b => {
      const it = items[+b.dataset.diff!];
      b.onclick = () => { if (active()) void songDiff(b, it) };
      // A live redraw keeps the lines the person had open (a bandmate's change elsewhere must not fold them).
      if (openDiffs.has(diffKey(it))) void songDiff(b, it);
    });
    const button = box.querySelector<HTMLButtonElement>('[data-catchup]');
    if (!button) return;
    button.onclick = async () => {
      if (!active()) return;
      if (more) {
        const n = box.querySelectorAll('.jdrow').length;
        drawList(true);
        box.querySelectorAll<HTMLElement>('.jdrow')[n]?.focus();
        return;
      }
      button.disabled = true;
      const mark = await api('POST', '/api/catchup', { receipt }, true);
      if (!active()) return;
      if (!mark.ok && mark.status !== 409) { button.disabled = false; toast(tr('firstday.saveFail')); return }
      if (mark.status === 409) toast(tr('firstday.updated'));
      await catchup(box, active);
    };
  };
  drawList(false);
}

/** The lines that changed since I last played the song, marked as in the history compare (histdiff.ts). */
// The song changes whose lines are open on Vandaag, kept across its live redraws.
const openDiffs = new Set<string>();
const diffKey = (it: BandChange) => `${it.song}:${it.base}:${it.head}`;
// The marked lines once read: a redraw opens them again at once, without a moment of loading in between.
const diffShown = new Map<string, string>();

async function songDiff(b: HTMLButtonElement, it: BandChange) {
  const box = b.nextElementSibling as HTMLElement;
  const open = b.getAttribute('aria-expanded') !== 'true';
  if (open) openDiffs.add(diffKey(it)); else openDiffs.delete(diffKey(it));
  b.setAttribute('aria-expanded', String(open));
  box.hidden = !open;
  if (!open || box.dataset.loaded) return;
  const was = diffShown.get(diffKey(it));
  if (was) { box.dataset.loaded = '1'; box.innerHTML = was; return }
  box.innerHTML = `<p class="small">${tr('since.loading')}</p>`;
  const [from, to] = await Promise.all([it.base, it.head].map(r => api<{ body: string }>('GET', `/api/songs/${it.song}/revisions/${r}`, undefined, true)));
  if (!b.isConnected) return;
  if (!from.ok || !to.ok) { box.innerHTML = `<p class="small">${tr('since.diffFail')}</p>`; return }
  box.dataset.loaded = '1';
  box.innerHTML = diffHtml(diffSong(from.j.body, to.j.body));
  diffShown.set(diffKey(it), box.innerHTML);
}

// Live: reload on the events that change what waits, at most once per 5 s,
// never while focus sits in a field of the page.
let liveT = 0, liveAt = 0;
onLive(e => {
  if (e.type !== 'changed' || !$('vToday').classList.contains('active')) return;
  if (!['notices', 'privacy', 'band', 'members', 'planner', 'setlists', 'played', 'bands', 'threads', 'talk', 'recordings', 'gear', 'crew', 'wbw'].includes(e.topic ?? '')) return;
  clearTimeout(liveT);
  liveT = window.setTimeout(() => {
    if (document.activeElement?.closest('#vToday input,#vToday textarea')) return;
    liveAt = Date.now(); void showToday();
  }, Math.max(0, 5000 - (Date.now() - liveAt)));
});
