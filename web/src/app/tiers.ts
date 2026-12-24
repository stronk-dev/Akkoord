import { t as uiText } from './i18n.ts';
// Tiers in the client (docs/UX.md §4i). The server decides what each tier
// may see (internal/server/tiers.go). What a lid and an invaller may do is
// one table, the server's tierRules (internal/server/tierrules.go; DESIGN
// §10.2 "Lid and invaller"): /api/me sends the member's rules as `may`, and
// every control asks may(rule) (core.ts, re-exported here):
//   - muziek (lid, invaller): full musical access;
//   - oefenruimte (lid, invaller): booking a slot in the shared rehearsal room;
//   - lesbrief (lid, coach): a Lesbrief link of a set for pupils;
//   - bandnaam, bandagenda, beheer (lid): the band name and logo, the band's
//     calendar feed, and all other band management.
// Beyond that this module only shapes the shell:
//   - body[data-tier] slims the rail (CSS in app.html): aanhang gets
//     Overleg, Scene (its agenda), Agenda, Opnames and Ik; someone waiting only Ik;
//   - Agenda (/agenda): aanhang's list of gigs with the setlist's titles;
//   - the waiting screen for a member whose invite still needs a second lid;
//   - an oud-lid gets their farewell page (/afscheid, lineup.ts), Ik and
//     their home without a band: Scene → Prikbord and Muzikanten, and
//     Overleg → Gesprekken (the server's homeRoutes);
//   - someone in no band at all (geen) keeps Ik and Overleg → Gesprekken
//     (the server's gesprekRoutes), and the no-band start page (Vandaag,
//     today.ts) for anything else; ever let in (me.home), the whole home as
//     an oud-lid has it: Scene → Prikbord and Muzikanten (and the Pleinen
//     once the Muzikantkaart is on), Ik → Muzikantkaart (body[data-home]);
//   - Vandaag, the start page, is in every rail but the waiting one;
//   - on a phone the rail is the bottom bar, arranged around the band's loop
//     (CSS in app.html, U85): lid and invaller Vandaag, Liedjes, Scene or
//     Oefenen (body[data-bar3], SC16), Agenda (/agenda, the Planner and
//     Setlijsten as one place) and Overleg, with Meer for Terugluisteren
//     (Opnames), the other of Scene and Oefenen, and Band; aanhang
//     Vandaag, Agenda, Opnames, Overleg and Scene, without Meer. The third
//     slot is the account's choice (settings.bar3, under Meer "… in de balk
//     zetten" or Ik → Instellingen), by default Automatisch (E51): Oefenen,
//     or the Scene for someone who opens it on most days (bar3pure.ts). Ik is the avatar, Grepen is reached from the song and from
//     Oefenen. Meer gets a dot when a tab inside it has a badge, and an
//     invaller's Oefenen counts the leerlijst songs to go (a dot on Meer when
//     Oefenen sits there);
//   - a badge counts only what needs you (open answers in the planner),
//     never changes since your last visit;
//   - when my tier changes (live), the page reloads into the new shape.
import { $, api, app, bp, esc, here, may, on, store, tier, toast, bar3, settings, account, setSetting, type Me, type Tier } from './core.ts';
import { serverProblem } from './serverproblem.ts';
import { showGeweest } from './sessies.ts';
import { settingsReady } from './prefs.ts';
import { deMaat, maatRange, positionMaat } from './demaat.ts';
export { may, type TierRule } from './core.ts';
import { icon } from './icons.ts';
import { rehearsalRuns, periodFor, upcomingCoverage, type UpcomingPlan, type UpcomingDate } from './upcoming.ts';
import { afspraakPath } from './afspraakpure.ts';
import { pickSetFor } from './setpick.ts';
import { roleIcon } from './roleicon.ts';
import { groupByMember, PLAYED, partName } from './lineuppure.ts';
import { countLabel, isStale } from './quorum.ts';
import { askLine } from './askline.ts';
import { onLive } from './live.ts';
import { t, locale } from './i18n.ts';

const AS: Partial<Record<Tier, string>> = { lid: 'invite.asLid', invaller: 'invite.asInvaller', aanhang: 'invite.asAanhang' };
const HINT: Partial<Record<Tier, string>> = { lid: 'tier.lid', invaller: 'tier.invaller', aanhang: 'tier.aanhang' };
import { crewButton } from './crew.ts';
import { leaveCurrent } from './bands.ts';

interface Gig extends UpcomingDate { note?: string; details?: { address?: string; doors?: string; load_in?: string; set_end?: string };
  /** W32: Kom je? (the gig shared with the aanhang) with the viewer's answer, and the night's watch link; aanhang's planner only. */
  rsvp?: { mine: string }; watch?: string; id: number; state: string; rev?: number; creator?: number; state_by?: string; kind?: string; day: string; part: string; start: string; place: string; setlist?: number; setlist_name?: string; setlist_titles?: string[] }

const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const longDay = (s: string) => new Date(s + 'T12:00').toLocaleDateString(locale(), { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });

/** Views aanhang may open; anything else goes to Overleg (a planner link to Agenda). */
export function tierView<V extends string>(v: V): V | 'overleg' | 'agenda' | 'wacht' | 'afscheid' {
  if (!app.me || v === 'live' || v === 'beheer' || v === 'aanvragen' || v === 'aanhang' || v === 'over' || v === 'avond' || v === 'bemiddeling' || v === 'hulp') return v; // the account's, not the band's (the server checks)
  const t = tier();
  // geen: the no-band start page (Vandaag), Ik and their own Gesprekken; ever let in, also Scene (the home, UX §4q3).
  if (t === 'geen') return v === 'ik' || v === 'overleg' || v === 'vandaag' || (v === 'scene' && !!app.me.home) ? v : 'vandaag' as V;
  if (t === 'wacht') return v === 'ik' ? v : 'wacht';
  if (t === 'oud-lid') return v === 'ik' || v === 'scene' || v === 'overleg' || v === 'vandaag' ? v : 'afscheid';
  // The farewell folder is a former member's page (GET /api/afscheid answers 404 to anyone else):
  // a lid, invaller or aanhang opening an old /afscheid link lands on Vandaag.
  if (v === 'afscheid') return 'vandaag' as V;
  if (t === 'aanhang') {
    if (v === 'planner' || v === 'repetitie') return 'agenda';
    return ['vandaag', 'overleg', 'scene', 'opnames', 'agenda', 'ik'].includes(v) ? v : 'overleg';
  }
  return v;
}

/** Kom je? on a gig the band shared with its aanhang (W32): Ik kom, or the
 *  answer with Toch niet. The answer is the scene RSVP as publiek, as on Vandaag. */
function comeHTML(g: Gig) {
  if (!g.rsvp) return '';
  const mine = g.rsvp.mine;
  if (!mine) return `<span class="gigq">${t('agenda.comeQ')}</span><button type="button" class="sm pri" data-gig-come="${g.id}">${icon('check')} ${t('uiScene.ikKom')}</button>`;
  const word = mine === 'going' ? t('firstscene.going') : mine === 'waitlist' ? t('uiScene.wachtlijst') : t('agenda.requested');
  return `<span class="gigq gigyes" data-gig-coming>${mine === 'going' ? icon('check') : ''}${esc(word)}</span><button type="button" class="sm" data-gig-uncome="${g.id}">${t('agenda.notAfterAll')}</button>`;
}

/** One gig for aanhang (W32, R8 "where exactly, what time"): the place, the
 *  day and when they play, the doors and the address (the draaiboek's public
 *  part), then Kom je?, the gig in their own calendar and the night's watch
 *  link. A past gig keeps only the watch link (watching back). */
function gigHTML(g: Gig, past: boolean) {
  const titles = g.setlist_titles ?? [], d = g.details ?? {};
  const watch = g.watch ? `<a class="btn sm" data-gig-watch href="${esc(g.watch)}">${icon('video')} ${t('firstday.liveWatch')}</a>` : '';
  const acts = past ? watch : comeHTML(g) + `<a class="btn sm" data-gig-ics href="${esc(bp(`/api/planner/events/${g.id}/ics`))}">${icon('calendar')} ${t('uiScene.inJeAgenda')}</a>` + watch;
  return `<li class="gig${past ? ' past' : ''}" data-gig="${g.id}"><h3>${esc(g.place || t('agenda.gig'))}</h3>
    <span class="small">${esc(longDay(g.day))} · ${esc([g.start, d.set_end].filter(Boolean).join('–') || t(g.part === 'middag' ? 'agenda.afternoon' : 'agenda.evening'))}</span>
    ${d.doors && !past ? `<div class="small" data-gig-doors>${esc(t('firstday.doors'))} ${esc(d.doors)}</div>` : ''}
    ${d.address ? `<div class="gigwhere" data-gig-where>${icon('compass')}<span>${esc(d.address)}</span></div>` : ''}
    ${acts || crewButton(g) ? `<div class="gigacts">${acts}${crewButton(g)}</div>` : ''}
    ${titles.length ? `<div class="small">${g.setlist_name ? t('agenda.setlistNamed', { name: esc(g.setlist_name) }) : t('agenda.setlist')}:</div><ol>${titles.map(x => `<li>${esc(x)}</li>`).join('')}</ol>`
      : g.setlist_name ? `<div class="small">${t('agenda.setlistNamed', { name: esc(g.setlist_name) })}</div>` : ''}</li>`;
}

const PART_ORDER: Record<string, number> = { ochtend: 0, middag: 1, avond: 2 };
const ANSWERS: [string, string][] = [['kan', 'agenda.can'], ['misschien', 'agenda.maybe'], ['niet', 'agenda.cannot']];
const answerWord = (a: string) => t(ANSWERS.find(x => x[0] === a)?.[1] ?? 'agenda.maybe').toLowerCase();

/** Agenda as one place for a lid or invaller (U85): Komend, Maand (the
 *  Planner), Geweest (the past evenings, K27) and Setlijsten. The views keep
 *  their own URLs; this strip switches between them on a phone, and on the
 *  wide screen in Agenda and Maand (without Setlijsten, which the rail has). */
export function agendaTabs(active: 'komend' | 'week' | 'maand' | 'geweest' | 'sets') {
  const tab = (k: typeof active, href: string, label: string) => `<a href="${href}" data-agseg="${k}" role="tab" aria-selected="${k === active}"${k === active ? ' aria-current="page"' : ''}>${esc(label)}</a>`;
  return `<nav class="agseg" role="tablist" aria-label="${esc(t('rail.agenda'))}">${tab('komend', '/agenda', t('agenda.upcoming'))}${tab('week', '/planner/week', t('agenda.week'))}${tab('maand', '/planner', t('agenda.month'))}${tab('geweest', '/agenda/geweest', t('agenda.past'))}${tab('sets', '/setlijsten', t('rail.setlijsten'))}</nav>`;
}

/** Fill `box` with the agenda tab strip and `rest`. An unchanged strip
 *  stays in place as the same element, so a tap that lands while the view
 *  redraws after loading (pointer down before, up after) still opens its
 *  tab instead of being lost. */
export function withAgendaTabs(box: HTMLElement, tabs: string, rest: string) {
  const kept = box.querySelector<HTMLElement>(':scope > nav.agseg');
  // Compare what the strip says and links to, not its markup: keyboard
  // and tooltip helpers add attributes to the tabs after they are drawn.
  const fresh = document.createElement('template');
  fresh.innerHTML = tabs;
  // (The band prefix is also added to each href once it is in the page.)
  const sig = (n: Element | null) => n ? n.getAttribute('aria-label') + [...n.querySelectorAll('a')].map(a => `|${a.getAttribute('data-agseg')} ${a.getAttribute('aria-selected')} ${a.textContent}`).join('') : '';
  if (kept && sig(kept) === sig(fresh.content.firstElementChild)) {
    // Never detach the strip, even for a moment: a press on a link that
    // leaves the document gets no click when the pointer comes up.
    while (kept.previousSibling) kept.previousSibling.remove();
    while (kept.nextSibling) kept.nextSibling.remove();
    kept.insertAdjacentHTML('afterend', rest);
  } else box.innerHTML = tabs + rest;
}

interface BandPlan extends UpcomingPlan {
  events?: Gig[];
  gigs?: Record<number, { total: number; klaar: number; to_learn?: number }>;
  my_confirmed?: number;
}
/** What asks, in words, for the line's tip: "Repetitie (voorstel), avond". */
const askWhat = (a: OpenAsk) => `${a.kind === 'optreden' ? t('agenda.gig') : t('agenda.rehearsal')}${a.state !== 'bevestigd' ? ` (${t(a.state === 'optie' ? 'agenda.option' : 'agenda.proposal').toLowerCase()})` : ''}, ${a.part}`;
/** The row goes to the appointment. The answer button and the open-asks
 *  line go straight to Kom je? on the day sheet, with its Volgende action. */
const answerPath = (day: string, id: number) => `/planner/${day.slice(0,7)}?event=${id}`;
/** Who may confirm (store.MayManageEvent): a lid, or the invaller who planned it. */
const mayConfirm = (e: Gig) => may('beheer') || (tier() === 'invaller' && !!e.creator && e.creator === app.me?.id);
const mayPlan = () => may('beheer') && app.me?.band_status?.state !== 'readonly';

// The rhythm spans whole weeks regardless of the archive's page and filters.
async function pastRhythm() {
  const today = iso(new Date()), { from, to } = maatRange(today, true);
  const [r, open] = await Promise.all([api<BandPlan>('GET', `/api/planner?from=${from}&to=${to}&maat=1`, undefined, true), askBadge()]);
  if (!r.ok) return '';
  const asking = new Set(open.map(a => a.day + ' ' + a.part));
  return deMaat(r.j, { today, past:true, me:app.me?.id ?? 0, canPlan:mayPlan(), asking });
}

async function showBandAgenda(tick?: Set<string>) {
  const box = $('agWrap');
  if (!box.querySelector('#agList')) withAgendaTabs(box, agendaTabs('komend'), `<p class="small">${t('common.loading')}</p>`);
  const now = new Date(), to = new Date(now);
  to.setDate(to.getDate() + 120);
  const today = iso(now), target = Number(new URLSearchParams(location.search).get('event'));
  const { from } = maatRange(today, false);
  const [r, open] = await Promise.all([api<BandPlan>('GET', `/api/planner?from=${from}&to=${iso(to)}&upcoming=1&maat=1`), askBadge()]);
  if (!$('vAgenda').classList.contains('active') || !/^\/agenda\/?$/.test(here())) return;
  if (!r.ok) { withAgendaTabs(box, agendaTabs('komend'), `<p class="small">${t('agenda.unavailable')}</p>`); return }
  const me = app.me?.id ?? 0;
  const own = (r.j.availability ?? []).filter(a => a.member === me && a.day >= today && !a.auto); // an automatic answer follows the other band
  const mine = new Map((r.j.availability ?? []).filter(a => a.member === me).map(a => [a.day + ' ' + a.part, a.answer]));
  // A bandmate filled my answer in (E12): "Jij: kan · via Sam".
  const via = new Map((r.j.availability ?? []).filter(a => a.member === me && a.by && !a.auto).map(a => [a.day + ' ' + a.part, a.by_name || '']));
  // Klopt nog (band leader, 20 Dec 2026; UX §4at): an answer goes stale after stale_days without a re-confirm.
  const conf = new Map(own.map(a => [a.day + ' ' + a.part, a.confirmed_at ?? 0]));
  const nowSec = r.j.now / 1000;
  const isOld = (k: string) => isStale(k.slice(0,10), conf.get(k) ?? 0, today, nowSec, r.j.stale_days);
  const rel = new Intl.RelativeTimeFormat(locale(), { numeric: 'auto' });
  const since = (sec: number) => { const d = Math.max(0, Math.floor((nowSec - sec) / 86400)); return d < 14 ? rel.format(-d, 'day') : d < 63 ? rel.format(-Math.floor(d / 7), 'week') : rel.format(-Math.floor(d / 30), 'month') };
  const member = (r.j.members ?? []).some(m => m.id === me);
  const asking = new Set(open.map(a => a.day + ' ' + a.part));
  const evs = (r.j.events ?? []).filter(e => e.state !== 'geschrapt' && e.day >= today)
    .sort((a, b) => a.day.localeCompare(b.day) || (PART_ORDER[a.part] ?? 1) - (PART_ORDER[b.part] ?? 1) || (a.start || '').localeCompare(b.start || ''));
  // One entry per day for the line, the first part that asks opens.
  const days = open.filter((a, i) => !i || a.day !== open[i-1].day);
  const line = askLine(days.map(a => ({ day: a.day, what: open.filter(x => x.day === a.day).map(askWhat).join('; '), href: answerPath(a.day, a.event) })), { head: t('agenda.asksHead'), more: n => t('agenda.asksMore', { n }), locale: locale() });
  const forDate = upcomingCoverage(r.j, today, me);
  const exceptions = new Set<number>();
  const primary: Gig[] = [], others: Gig[] = [];
  const coverage = new Map<number, ReturnType<typeof forDate>['coverage']>();
  for (const e of evs) {
    const status = forDate(e);
    coverage.set(e.id, status.coverage);
    if (status.exception) exceptions.add(e.id);
    const invited = status.expected || r.j.gigs?.[e.id]?.to_learn !== undefined;
    (tier() === 'invaller' && !invited ? others : primary).push(e);
  }
  // W23: for whoever may change the date, *mist: drums* is a tap to the fix on the gig page (Kom je? on top:
  // Herinner for who has not answered, Invaller zoeken on a part whose player cannot), not a word in the row.
  const fixes = mayPlan();
  const missOf = (e: Gig) => coverage.get(e.id)!.slots.filter(s => s.state === 'wacht' || s.state === 'open');
  const lineup = (e: Gig) => {
    const c = coverage.get(e.id)!;
    const required = missOf(e);
    const missing = fixes ? [] : required.map(s => partName(s, r.j.members));
    const people = groupByMember(c.slots.map(s => ({ ...s, member: s.state === 'invaller' ? 0 : s.by || s.member || 0 })));
    const marks = people.map(({member, slots}) => {
      const player = r.j.members.find(m => m.id === member);
      const roles = slots.map(s => partName(s, r.j.members)).join(', ');
      const external = slots[0].state === 'invaller';
      const name = external ? t('agenda.substitute') : player?.name;
      const standIn = external || player?.tier === 'invaller' || slots.some(s => s.state === 'over');
      const text = name ? (standIn ? `${roles}: ${name}` : name) : roles;
      const state = slots.some(s => s.state === 'misschien') ? 'maybe' : slots.some(s => PLAYED.has(s.state)) ? 'yes' : slots.every(s => s.state === 'optioneel') ? 'optional' : 'open';
      const label = state === 'open' ? t('agenda.missing',{ parts:roles }) : state === 'optional' ? roles : roles + ' · ' + t(state === 'yes' ? 'agenda.can' : 'agenda.maybe');
      return `<span class="agmark ${state}" data-tip="${esc(label)}"><span class="agparts">${slots.map(s=>roleIcon(s.role)).join('')}</span><span>${esc(text)}</span></span>`;
    });
    const text = !marks.length ? t('agenda.noParts') : [
      c.maybe ? countLabel(c) : '',
      c.green ? t('agenda.complete') : missing.length ? t('agenda.missing', { parts:missing.join(', ') }) : '',
    ].filter(Boolean).join(' · ');
    return `<span class="agline small${c.green ? ' ready' : missing.length ? ' missing' : ''}"><span class="agmarks">${marks.join('')}</span><span>${esc(text)}</span></span>`;
  };
  const weekday = new Intl.DateTimeFormat(locale(), { weekday:'short' });
  const shortMonth = new Intl.DateTimeFormat(locale(), { month:'short' });
  const row = (e: Gig, other = false) => {
    const date = new Date(e.day+'T12:00');
    const kind = e.kind === 'optreden' ? t('agenda.gig') : e.kind === 'studio' ? t('agenda.studio') : t('agenda.rehearsal');
    const state = e.state !== 'bevestigd' ? ` · ${t(e.state === 'optie' ? 'agenda.option' : 'agenda.proposal')}` : '';
    const time = `${[e.start, e.details?.set_end].filter(Boolean).join('–') || t(e.part === 'middag' ? 'agenda.afternoon' : e.part === 'ochtend' ? 'agenda.morning' : 'agenda.evening')}${state}`;
    const when = `${longDay(e.day)} · ${time}`;
    const ans = mine.get(e.day + ' ' + e.part);
    const progress = r.j.gigs?.[e.id];
    const ready = progress && progress.total > 0 ? t('agenda.ready', { done: progress.klaar, total:progress.total }) : '';
    const load = e.kind === 'optreden' ? [e.details?.load_in && t('agenda.loadIn',{time:e.details.load_in}), e.details?.address].filter(Boolean).join(' · ') : '';
    const set = e.setlist ? `<a class="agset" href="/setlijsten/${e.setlist}?event=${e.id}" data-setlist="${e.setlist}">${icon('list')}<span>${esc(e.setlist_name ? t('agenda.setlistNamed', { name: e.setlist_name }) : t('agenda.setlist'))}${ready ? ` · ${esc(ready)}` : ''}</span></a>`
      : e.kind === 'optreden' ? (fixes ? `<button type="button" class="sm agfix agnoset" data-pickset="${e.id}" aria-haspopup="dialog" data-tip="${esc(t('firstday.pickSet'))}">${icon('list')} ${t('agenda.noSet')}</button>` : `<span class="small agnoset">${t('agenda.noSet')}</span>`) : '';
    const miss = fixes ? missOf(e) : [];
    const gap = miss.length ? `<a class="btn sm agfix agmiss" href="${afspraakPath(e.id)}?mist=${encodeURIComponent(miss.filter(s => s.state === 'open' && s.role).map(s => s.role).join(','))}" data-tip="${esc(miss.some(s => s.state === 'open') ? t('firstday.find') : t('firstday.remind'))}">${icon('users')} ${esc(t('agenda.missing', { parts: miss.map(s => partName(s, r.j.members)).join(', ') }))}</a>` : '';
    const learn = progress?.to_learn === undefined ? '' : `<a class="aglearn small" href="${e.setlist ? `/oefenen?voor=setlist:${e.setlist}#prLearnG` : '/oefenen?lijst=1#prLearnG'}">${icon('flag')} ${esc(t('agenda.learnGig'))} · ${esc(progress.to_learn ? t('agenda.toLearn',{n:progress.to_learn}) : t('agenda.learned'))}</a>`;
    const k = e.day + ' ' + e.part, hand = conf.has(k), old = hand && isOld(k);
    const needsAnswer = !ans && asking.has(k);
    const you = ans ? `<span class="small agmine${old ? ' old' : ''}">${esc(t('agenda.youAnswered', { answer: answerWord(ans) }))}${via.has(k) ? ` · <span class="agvia">${esc(t('avfor.via', { name: via.get(k) || t('firstday.theBand') }))}</span>` : ''}${hand ? ` · ${esc(since(conf.get(k)!))}` : ''}</span>` : '';
    const answer = `<a class="btn sm aganswer${needsAnswer ? ' agopen' : ''}" href="${answerPath(e.day,e.id)}" aria-label="${esc(t('agenda.answerLink') + ' ' + when)}">${needsAnswer ? icon('open') : icon('calendar')} ${esc(t(needsAnswer ? 'agenda.yourAnswer' : 'agenda.answerLink'))}</a>`;
    // Klopt nog has one place, on top of Komend (#agStill, I09): a row only says what you answered and when.
    const still = ans && hand ? `<button type="button" class="sm agstill${old ? ' pri' : ''}" data-still="${e.day}|${e.part}|${ans}" aria-label="${esc(t('agenda.stillAria', { what: `${longDay(e.day)}, ${answerWord(ans)}` }))}">${icon('check')} ${esc(t('agenda.still'))}</button>` : '';
    // Bevestigen in sight (band leader, 20 Dec 2026): an open date is confirmed here in one tap; a confirmed one says by whom.
    const conf2 = e.state === 'voorstel' || e.state === 'optie'
      ? (mayConfirm(e) ? `<button type="button" class="sm pri agconf" data-confirm="${e.id}" data-rev="${e.rev ?? 0}" aria-label="${esc(t('agenda.confirmAria', { what: `${kind} ${longDay(e.day)}` }))}">${icon('check')} ${esc(t('agenda.confirm'))}</button>` : '')
      : e.state_by ? `<span class="small agok">${icon('check')} ${esc(t('agenda.confirmedBy', { name: e.state_by }))}</span>` : '';
    return `<li class="gig agrow${e.kind === 'optreden' ? ' aggig' : ''}${other ? ' agother' : ''}" data-gig="${e.id}">
      <a class="agwhen" href="${afspraakPath(e.id)}">
        <time datetime="${e.day}" aria-label="${esc(longDay(e.day))}">${esc(weekday.format(date))}<b>${date.getDate()}</b>${esc(shortMonth.format(date))}</time>
        <div class="aginfo"><h4>${esc(kind)}${e.place ? ' · ' + esc(e.place) : ''}</h4>
          <span class="small">${esc(time)}</span>${e.kind === 'repetitie' && exceptions.has(e.id) ? `<strong class="small">${esc(t('agenda.exception'))}</strong>` : ''}${load ? `<span class="small agload">${esc(load)}</span>` : ''}</div>
        ${lineup(e)}
      </a>${set || learn || gap ? `<div class="agpack">${set}${gap}${learn}</div>` : ''}
      <div class="agacts">${you}${answer}${conf2}</div></li>`;
  };
  const month = new Intl.DateTimeFormat(locale(), {month:'long',year:'numeric'});
  let current = '';
  const groups = rehearsalRuns(primary, e => {
    const c = coverage.get(e.id)!;
    return c.green && c.total === c.can && !exceptions.has(e.id) && !asking.has(e.day + ' ' + e.part);
  });
  const rows = groups.map(group => {
    const e = group[0];
    const short = (x:Gig) => new Date(x.day+'T12:00').toLocaleDateString(locale(), { weekday:'short', day:'numeric', month:'short' });
    const dates = group.length <= 3 ? group.map(short).join(' · ') : `${short(e)} – ${short(group[group.length-1])}`;
    const content = group.length === 1 ? row(e) : `<li class="agseries"><details>
      <summary>${esc(dates)} · ${esc(t('agenda.rehearsal'))} ${esc(e.start || t(e.part === 'middag' ? 'agenda.afternoon' : 'agenda.evening'))}${e.place ? ' · ' + esc(e.place) : ''}
        <strong>${esc(t('agenda.completeSeries',{ n:group.length }))}</strong></summary>
      <ul class="gigs">${group.map(x=>row(x)).join('')}</ul></details></li>`;
    const period = periodFor(e.day,today);
    if (period === current) return content;
    current = period;
    const title = period === 'this' ? t('agenda.thisWeek') : period === 'next' ? t('agenda.nextWeek') : month.format(new Date(e.day+'T12:00'));
    return `<li class="agperiod" role="presentation"><h3>${esc(title)}</h3></li>` + content;
  });
  if (others.length) rows.push(`<li class="agperiod" role="presentation"><h3>${esc(t('agenda.alsoBand'))}</h3></li>`,...others.map(e => row(e,true)));
  const oldN = own.filter(a => isOld(a.day + ' ' + a.part)).length;
  // Returning from Kom je? A previously open day part now has my answer.
  const changed = tick ?? new Set<string>();
  for (const note of box.querySelectorAll<HTMLElement>('.deMaat .dmWait')) {
    const k = note.dataset.slot;
    if (k && mine.has(k) && !asking.has(k)) changed.add(k);
  }
  const offset = box.querySelector('#agList') ? box.querySelector('.deMaat')?.scrollLeft : undefined;
  withAgendaTabs(box, agendaTabs('komend'), `
    <h2 id="agTitle">${t('agenda.nextTitle')}</h2>
    ${deMaat(r.j, { today, past:false, me, canPlan:mayPlan(), asking, tick:changed })}
    ${member && own.length ? `<p class="agstillall" id="agStill">${icon('check')} <span>${esc(oldN ? t('agenda.stillOld', { n: own.length, old: oldN }) : t('agenda.stillFresh', { when: since(Math.max(...conf.values())) }))}</span><button type="button" class="sm${oldN ? ' pri' : ''}" data-still-all data-tip="${esc(t('firstday.myAvail'))}">${icon('check')} ${esc(t('agenda.stillAll'))}</button></p>` : ''}
    ${line ? `<nav class="plask" id="agAsks" aria-label="${esc(t('agenda.asksLabel'))}">${icon('open')} ${line}</nav>` : ''}
    ${evs.length ? `<ul class="gigs" id="agList">${rows.join('')}</ul>` : `<p id="agNone">${t('agenda.nothing')} <a href="/planner">${t('agenda.planInMonth')}</a></p>`}`);
  positionMaat(box, offset);
  box.querySelectorAll<HTMLButtonElement>('[data-still]').forEach(b => b.addEventListener('click', async () => {
    const [day, part, answer] = b.dataset.still!.split('|');
    b.disabled = true;
    // The same answer again only re-confirms it (store.SetAvailability); the band sees no change.
    const r = await api('PUT', '/api/planner/availability', { day, part, answer }, true);
    if (!r.ok) { b.disabled = false; toast(t('agenda.stillFailed'), 5000, 'shake'); return }
    toast(t('agenda.stillDone'), 2500, 'nod');
    void showBandAgenda(new Set([day + ' ' + part]));
  }));
  box.querySelector<HTMLButtonElement>('[data-still-all]')?.addEventListener('click', async ev => {
    const b = ev.currentTarget as HTMLButtonElement;
    b.disabled = true;
    const r = await api<{ confirmed: number }>('POST', '/api/planner/confirm', { today, month: '' }, true);
    if (!r.ok) { b.disabled = false; toast(t('agenda.stillFailed'), 5000, 'shake'); return }
    toast(t('agenda.stillAllDone', { n: r.j.confirmed }), 3000, 'nod');
    void showBandAgenda(new Set(conf.keys()));
  });
  box.querySelectorAll<HTMLButtonElement>('[data-confirm]').forEach(b => b.addEventListener('click', async () => {
    b.disabled = true;
    const r = await api('PUT', `/api/planner/events/${b.dataset.confirm}/state`, { state: 'bevestigd', rev: +b.dataset.rev! }, true);
    if (!r.ok) { b.disabled = false; toast(t(r.status === 409 ? 'agenda.confirmStale' : 'agenda.confirmFailed'), 5000, 'shake'); void showBandAgenda(); return }
    toast(t('agenda.confirmDone'), 3000, 'nod');
    void showBandAgenda();
  }));
  // Nog geen setlijst (W23): the gig page's Setlijst kiezen of maken, here in place.
  box.querySelectorAll<HTMLButtonElement>('[data-pickset]').forEach(b => b.addEventListener('click', () => {
    const e = evs.find(x => x.id === +b.dataset.pickset!);
    if (!e) return;
    const label = new Date(e.day + 'T12:00').toLocaleDateString(locale(), { day: 'numeric', month: 'short' });
    void pickSetFor(e, label, { still: () => b.isConnected, done: () => void showBandAgenda(), stale: () => void showBandAgenda() });
  }));
  if (target > 0) {
    const selected = box.querySelector<HTMLElement>(`[data-gig="${target}"]`);
    if (selected) {
      const group = selected.closest('details');
      if (group) group.open = true;
      selected.tabIndex = -1; selected.focus({ preventScroll: true }); selected.scrollIntoView({ block: 'center' });
    }
  }
}

/** Agenda: for aanhang the band's gigs, upcoming first; for a lid or invaller the band's agenda. */
export async function showAgenda() {
  document.title = t('rail.agenda') + ' · Akkoord';
  if (tier() !== 'aanhang' && /^\/agenda\/geweest\/?$/.test(here())) { document.title = t('agenda.past') + ' · Akkoord'; return showGeweest($('agWrap'), agendaTabs('geweest'), pastRhythm) }
  if (tier() !== 'aanhang') return showBandAgenda();
  const box = $('agWrap');
  if (!box.innerHTML) box.innerHTML = `<p class="small">${t('common.loading')}</p>`;
  const now = new Date(), from = new Date(now), to = new Date(now);
  from.setDate(from.getDate() - 30); to.setDate(to.getDate() + 365); // within the planner's 400 days
  const query = new URLSearchParams(location.search);
  const target = Number(query.get('event')), day = query.get('dag') || '';
  if (target > 0 && /^\d{4}-\d{2}-\d{2}$/.test(day) && (day < iso(from) || day > iso(to))) {
    const when = new Date(day+'T12:00');
    if (Number.isFinite(when.getTime())) { from.setTime(+when); to.setTime(+when); from.setDate(from.getDate()-30); to.setDate(to.getDate()+90) }
  }
  const r = await api<{ events: Gig[] }>('GET', `/api/planner?from=${iso(from)}&to=${iso(to)}&seen=1`);
  if (!r.ok) { box.innerHTML = `<p class="small">${t('agenda.unavailable')}</p>`; return }
  const today = iso(now), gigs = r.j.events ?? [];
  const next = gigs.filter(g => g.day >= today).sort((a, b) => a.day.localeCompare(b.day));
  const past = gigs.filter(g => g.day < today).sort((a, b) => b.day.localeCompare(a.day));
  box.innerHTML = `<h2>${t('agenda.gigsOf', { band: esc(app.me?.workspace.name ?? t('wait.theBand')) })}</h2>
    <p class="small">${t('agenda.aanhangIntro')}</p>
    ${next.length ? `<ul class="gigs" id="gigsNext">${next.map(g => gigHTML(g, false)).join('')}</ul>` : `<p id="gigsNone">${t('agenda.noGigs')}</p>`}
    ${past.length ? `<h3>${t('agenda.earlier')}</h3><ul class="gigs">${past.map(g => gigHTML(g, true)).join('')}</ul>` : ''}`;
  if (target > 0) {
    const selected = box.querySelector<HTMLElement>(`[data-gig="${target}"]`);
    if (selected) { selected.tabIndex = -1; selected.focus({preventScroll:true}); selected.scrollIntoView({block:'center'}) }
  }
  box.onclick = e => { const b = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-gig-come],[data-gig-uncome]'); if (b) void answerGig(box, b) };
}

/** Vandaag's "Nee" to a Kom je? on this device (today.ts noKey: the same key). */
const noKey = (id: number) => 'akkoord.rsvp.nee.' + id;

/** Ik kom / Toch niet on aanhang's Agenda (W32): the scene RSVP (social.go),
 *  then the row again with focus on its new button. Toch niet also keeps
 *  Vandaag's Kom je? quiet on this device, as its Nee does. */
async function answerGig(box: HTMLElement, b: HTMLButtonElement) {
  const come = b.dataset.gigCome !== undefined, id = Number(b.dataset.gigCome ?? b.dataset.gigUncome);
  b.disabled = true;
  const r = await api<{ status?: string }>(come ? 'PUT' : 'DELETE', `/api/scene/events/${id}/rsvp`, come ? { category: 'publiek', show_name: false } : undefined, true);
  if (!r.ok) { b.disabled = false; toast(serverProblem(r.j) ?? t('firstday.answerFail'), 5000, 'shake'); return }
  if (come) localStorage.removeItem(noKey(id)); else store(noKey(id), true);
  toast(!come ? t('firstday.declined') : r.j?.status === 'waitlist' ? t('uiScene.volJeStaatOpDe') : r.j?.status === 'going' ? t('firstday.accepted') : t('uiScene.gevraagdDeHostLaatHet'), 4500, 'nod');
  await showAgenda();
  box.querySelector<HTMLElement>(`[data-gig="${id}"] :is([data-gig-come],[data-gig-uncome])`)?.focus();
}

/** The waiting screen: in the band, but a second lid has not approved yet. */
export async function showWait() {
  document.title = t('wait.docTitle');
  if (tier() === 'geen') { // signed in, in no band: Vandaag, Ik, and how to get back
    $('waitWrap').innerHTML = `<akkoord-mascot follow></akkoord-mascot>
      <h2 id="waitTitle" data-none>${t('wait.noneTitle')}</h2>
      <p>${t('wait.noneBody')}</p>
      <p class="small" id="waitBack">${t('wait.noneBack')}</p>
      <p><a class="btn pri" href="/" id="waitHome">${uiText('rail.vandaag')}</a> <a class="btn" href="/ik" id="waitIk">${uiText('rail.ik')}</a></p>`;
    return;
  }
  const r = await api<{ tier: Tier; asker?: string; via?: string }[]>('GET', '/api/approvals');
  const q = r.ok ? r.j[0] : undefined;
  const band = esc(app.me?.workspace.name ?? t('wait.theBand'));
  $('waitWrap').innerHTML = `<akkoord-mascot follow></akkoord-mascot>
    <h2 id="waitTitle">${t('wait.title')}</h2>
    <p>${q?.via === 'page' ? t('wait.bodyAsked', { band }) : t('wait.body', { band, as: q ? t(AS[q.tier] ?? 'invite.asLid') : '', by: q?.asker ? t('wait.by', { name: esc(q.asker) }) : '' })}</p>
    ${q && HINT[q.tier] ? `<p class="small">${esc(t(HINT[q.tier]!))}</p>` : ''}
    <p class="small">${t('wait.leave')}</p>
    <p><button type="button" id="waitWithdraw">${t('wait.withdraw')}</button></p>`;
  $('waitWithdraw').onclick = () => leaveCurrent();
}

/** One day part that needs my answer (store.OpenAsk, the server's one rule). */
export interface OpenAsk { event: number; day: string; part: string; kind: string; state: string; start?: string }
let asks: OpenAsk[] = [];
/** The day parts that need my answer, as the last askBadge read them. */
export const openAsks = () => asks;
/** The bar badge (Planner in the rail, Agenda on a phone): the day parts in
 *  the coming 30 days that still need my answer. Only what needs you counts,
 *  never changes since a visit; aanhang are never asked. Keeps the list for
 *  Komend's line and the day sheet's Volgende. */
export async function askBadge(): Promise<OpenAsk[]> {
  const set = (n: number) => { for (const id of ['planBadge', 'gigBadge']) { const b = $(id); b.hidden = !n; b.textContent = n > 99 ? '99+' : String(n) } };
  if (!app.me || !['lid', 'invaller'].includes(tier())) { set(0); asks = []; return asks }
  const r = await api<{ count: number; asks?: OpenAsk[] }>('GET', `/api/planner/open?today=${iso(new Date())}`, undefined, true);
  if (r.ok) { set(r.j.count); asks = r.j.asks ?? [] }
  return asks;
}

/** The Oefenen tab of anyone with a leerlijst (an invaller, a new lid): its
 *  songs still to tick off in the one list (shown on a phone only). Oefenen
 *  keeps it current while ticking. */
async function learnBadge() {
  const b = $('learnBadge');
  if (!['lid', 'invaller'].includes(tier())) { b.hidden = true; return }
  const r = await api<{ items?: { done: boolean }[] }>('GET', '/api/leerlijst', undefined, true);
  const n = r.ok ? (r.j?.items ?? []).filter(i => !i.done).length : 0; // null: no list
  b.hidden = !n; b.textContent = String(n);
}

/** Tabs never listed under Meer: Ik is the avatar, and the Planner and
 *  Setlijsten are Agenda. (Grepen has no tab: a tool reached from the song
 *  and Oefenen.) */
const NOT_IN_MORE = ['ik', 'planner', 'setlijsten', 'agenda'];
/** The tabs the phone bar folds into Meer, only those the tier opens (an
 *  aanhang's Liedjes or a lid's Sessies on another tier are no tab of theirs). */
export function moreTabs() {
  const t = document.body.dataset.tier ?? '', full = ['lid', 'invaller'].includes(t);
  // Signed out, the bar is the old one: Meer keeps Ik (Ik → Instellingen for this device).
  const skip = full || t === 'aanhang' ? NOT_IN_MORE : ['agenda'];
  return [...document.querySelectorAll<HTMLAnchorElement>('nav.rail a[data-nav]')].filter(a => {
    const n = a.dataset.nav!;
    return !a.offsetWidth && !a.hidden && !skip.includes(n) && tierView(n) === n && (n !== 'vandaag' || !!app.me);
  });
}

/** Meer on a phone: a dot when a tab folded into it has something new (a
 * badge, or Overleg's unread dot). Watches the rail, so every badge counts. */
function moreDot() {
  const nav = document.querySelector<HTMLElement>('nav.rail')!, more = $('railMore');
  const draw = () => {
    const on = moreTabs().some(a => a.classList.contains('tkunread') || !!a.querySelector('span[id]:not([hidden])'));
    if (more.classList.contains('unread') !== on) more.classList.toggle('unread', on);
  };
  new MutationObserver(draw).observe(nav, { subtree: true, attributes: true, attributeFilter: ['hidden', 'class'], childList: true });
  matchMedia('(max-width:700px)').addEventListener('change', draw);
  on('me', () => requestAnimationFrame(draw));
  // The third slot moved (SC16): Meer's dot, and Meer lit when the page's own tab went in or out.
  on('settings', () => requestAnimationFrame(() => { draw(); more.classList.toggle('on', moreTabs().some(a => a.classList.contains('on'))) }));
}

/** Automatisch moved the phone bar's third slot (E51): say so once, on a phone, with where the other went.
 *  Before E51 a lid's slot was the Scene: someone who used the Scene then is told it moved under Meer;
 *  someone who never opened it has nothing to look for, and nothing is said. */
const SCENE_MEMO = ['sceneWelcome', 'prikView', 'prikFilter', 'agendaView', 'agendaFilter', 'listeningFilter', 'topicMine', 'sceneEverywhere', 'musiciansView', 'bandsView'];
async function sayBar3Moved() {
  if (!app.me || settings.bar3 || !['lid', 'invaller'].includes(tier()) || !matchMedia('(max-width:700px)').matches) return;
  await settingsReady(); // on a new device: the account's days first, not this device's empty ones
  if (!app.me || settings.bar3) return;
  // What the bar showed last: recorded once something was said, else Oefenen, or the Scene for a lid who used it before E51.
  const now = bar3(), was = settings.bar3Shown || (tier() === 'lid' && SCENE_MEMO.some(k => k in account) ? 'scene' : 'oefenen');
  if (now === was) return;
  setSetting('bar3Shown', now);
  toast(t('rail.autoMoved', { name: t('rail.' + now), other: t('rail.' + was) }), 8000, 'nod');
}

/** My tier may have changed (a lid changed it, or approved me): reload into the new shape. */
async function recheck() {
  const was = app.me?.tier;
  if (!app.me) return;
  const r = await api<Me>('GET', '/api/me', undefined, true);
  if (r.ok && r.j.tier !== was && r.j.id === app.me?.id) location.reload();
}

export function initTiers() {
  on('me', () => {
    document.body.dataset.tier = app.me ? tier() : '';
    document.body.toggleAttribute('data-home', !!app.me?.home);
    document.body.dataset.bar3 = bar3();
    sayBar3Moved();
    learnBadge();
  });
  on('settings', () => { if (document.body.dataset.bar3 !== bar3()) document.body.dataset.bar3 = bar3(); sayBar3Moved() });
  moreDot();
  onLive(e => {
    if (e.type !== 'changed') return;
    if (e.topic === 'members' || e.topic === 'bands') { recheck(); learnBadge() }
    if (e.topic === 'planner') {
      if ($('vAgenda').classList.contains('active')) showAgenda();
    }
  });
  // Someone waiting has no member list to watch: look now and then as well.
  setInterval(() => { if (!document.hidden && tier() === 'wacht') recheck() }, 10000);
  // A hidden tab may miss the live event (the stream rests): look on return.
  document.addEventListener('visibilitychange', () => { if (!document.hidden) recheck() });
}
