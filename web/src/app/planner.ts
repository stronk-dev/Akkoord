import { DESK, PHONE } from './widths.ts';
import { billLabel } from './doublebill.ts';
import { delen, shareButton } from './delen.ts';
import { shareDate as shareGroupDate } from './groepslink.ts';
import { t as uiText } from './i18n.ts';
import { elapsed as ago, eventName, eventState, partName } from './firstday.ts';
import { heldBy, type SetGig } from './setgig.ts';
import { gigText, copiedLine } from './setpick.ts';
import { openAvailabilityRange } from './availabilityrange.ts';
import { roomSummary } from './potrooms.ts';
import { announceButton, gigSheet } from './gigannounce.ts';
import { openCrew } from './crew.ts';
import { showGone, isGone } from './gone.ts';
import { roleIcon } from './roleicon.ts';
import { reminderButton, sendReminder } from './reminders.ts';
import { begunAt, mayRemind } from './kompure.ts';
import { discuss, refreshTalk } from './overleg.ts';
import { agendaAnswerPath, eventPath, nextAgendaAsk, type AgendaAsk } from './destinations.ts';
import { afspraakPath } from './afspraakpure.ts';
import { loadRounds, roundsHtml, bindRounds, openPrik, openShare } from './prik.ts';
import { roundTitle, rankDates, countsSaid } from './prikpure.ts';
// Planner: a shared month agenda. Everyone answers per day part (middag /
// avond) whether they can; a part turns green (Compleet) when every part of
// its line-up is played (K47 step 2, lineuppure.ts): the date's own line-up,
// else the band's standing one; "kan niet" opens that part. Rehearsals and gigs are planned on a part and
// can be subscribed to as an .ics feed. Changes by others since your last
// visit are highlighted (and counted on the rail badge); answers nobody
// re-confirmed for weeks are stale: faded, and a stale "kan" counts as maybe.
// Events have a state (voorstel → optie → bevestigd, or geschrapt). A
// booking in someone's other band fills in their answer here automatically
// ("Bezet bij <band>", docs/BANDS.md §13); a hand answer given after it wins.

import { detailsForm, detailsOf, timesLine, openDaySheet, type Details } from './draaiboek.ts';
import { $, esc, api, app, band, tier, emit, toast, undoToast, arm, on, copy, inspector, inspectorOpen, closeInspector, here, menu, nav, byPress, onCtx, contextSelection, type CtxItem, may, settings, setSetting } from './core.ts';
import { phoneWidth } from './objectpage.ts';
import { badgePills, type Badge } from './badges.ts';
import { icon } from './icons.ts';
import { locale, t as tr, tn } from './i18n.ts';
import { onLive } from './live.ts';
import { askBadge, agendaTabs, openAsks, withAgendaTabs } from './tiers.ts';
import { askLine, nextAsk } from './askline.ts';
import { offBadge } from './offline.ts';
import { dayRecordings, markRecordingDays } from './recordings.ts';
import { shotButton, isTonight } from './media.ts';
import { nightKey } from './mediapure.ts';
import { invalSlot, fillInval, invalFor, presetInval, openInval } from './invaller.ts';
import { fillNeedsChips, needsHref } from './needs.ts';
import { avatar, avatarStack, initials, rememberAvatars } from './avatar.ts';
import { openProfile } from './profile.ts';
import {
  type Answer, type Part, type QMember, PARTS,
  nextAnswer, prevAnswer, coverage, countLabel, monthGrid, addMonths, parseMonth, isoLocal, isStale, effective, soleLid, asksMember } from './quorum.ts';
import { finePointer } from './touch.ts';
import { bandWritable } from './bandgate.ts';
import { NO_FILTER, bestCan, cleanFilter, coversSaid, fadedHead, facesOf, fadeWhy, whySaid, filterActive, filterCount, filterRoles, listOf, partState, type FaceAnswer, type FadeWhy, type PartState, type PlanFilter } from './plannerpure.ts';
import { lineupCoverage, groupByMember, slotLabel, vocal, meets, PLAYED, type RoleWord, type Slot, type SlotState } from './lineuppure.ts';
import { offerTrial } from './trialinvite.ts';
import { briefButton, markBriefs, openPersonBrief, personalBriefs } from './brief.ts';
import { editLineup, lineupPlayers } from './lineupedit.ts';
import { addDays, mondayOf, parseWeek, weekDays } from './weekpure.ts';

type EvState = 'voorstel' | 'optie' | 'bevestigd' | 'geschrapt';
interface Ev { weekly_series?: number; id: number; day: string; part: Part; kind: 'repetitie' | 'optreden' | 'studio'; start: string; place: string; note: string; setlist?: number; setlist_name?: string; created_by: string; creator?: number; rev: number; state: EvState; state_by?: string; details?: Details; mediated?: number; agreement?: string; programme?: string; bill?: { id: number; role: string; with: string; state: string; other?: string }; lineup?: Slot[]; lineup_own?: boolean; subs?: string[]; sub_names?: string[]; asked?: number[] }
/** Another band of the member's that has them booked (only band and state cross). */
// No band and no name: only "bezet" (the musician did not let this band see where, store withAuto).
// afwezig: the member's own period away (M27, Ik → Mijn agenda); it carries no band, period or reason.
interface Busy { band?: number; name?: string; state: 'optie' | 'bevestigd' | 'afwezig'; badges?: Badge[] }
interface Avail { exception?: boolean; weekly?: boolean; member: number; day: string; part: Part; answer: Answer; updated_at: number; confirmed_at: number; auto?: boolean; override?: boolean; hand?: Answer; busy?: Busy[]; by?: number; by_name?: string }
/** by: a bandmate recorded this answer for member (E12, via {naam}). */
interface Change { member: number; name: string; day: string; part: Part; what: string; event_kind?: Ev['kind']; at: number; by?: number; by_name?: string }
type PMember = QMember & { avatar?: number; all_roles?: string[]; tier?: string };
interface Plan {
  weekly?: { weekday: number; part: Part; answer: Answer }[];
  members: PMember[]; required: string[]; events: Ev[]; feed: boolean;
  /** The band's standing line-up (lineuppure.ts); lineup_set: saved, else every lid on their usual role. */
  lineup: Slot[]; lineup_set: boolean;
  /** The band's roles a part is chosen from (J49), and the platform's instruments for Andere rol…. */
  role_vocab?: RoleWord[]; role_instruments?: string[];
  availability: Avail[];
  last_seen: number; first_visit?: boolean; changes: Change[]; stale_days: number; now: number; my_stale: number; my_confirmed: number;
}
interface SetInfo { id: number; name: string; date: string; items?: { song?: number }[]; events?: SetGig[] }
/** My own leerlijst (GET /api/leerlijst): what the gig sheet counts for a gig. */
interface Learn { event?: number; items: { song: number; done: boolean }[] }

let month = isoLocal(new Date()).slice(0, 7);
/** The filter bar under the head is open (G24); the filter itself lives in account settings. */
let filterOpen = false;
/** An old Week link: the list scrolls to this day's first row once the month is drawn. */
/** The Monday of Agenda → Week (S79); '' while Maand shows. month is then the
 *  Monday's month, whose grid (and so the loaded range) holds the whole week. */
let week = '';
/** Filling in for a bandmate (G24, G23 §3.3 entered from a face): the list's buttons record their answers. 0: my own. */
let forWho = 0;
const empty = (): Plan => ({ members: [], required: [], lineup: [], lineup_set: false, availability: [], events: [], feed: false, last_seen: 0, changes: [], stale_days: 42, now: Date.now(), my_stale: 0, my_confirmed: 0 });
let plan: Plan = empty();
const answers = new Map<string, Answer>(); // "member day part"
const confirmed = new Map<string, number>(); // same key -> unix seconds
const standing = new Set<string>(); // same key: the answer is the member's standing weekly one (it may age, M22)
const autos = new Map<string, Avail>(); // same key -> an automatic or overriding answer (with its bands)
const vias = new Map<string, string>(); // same key -> the bandmate who filled the answer in (E12), by name
let lastSeen = Number.MAX_SAFE_INTEGER; // previous visit (ms); everything newer by others is "new"
let unseen: Change[] = []; // kept until "gezien", across month changes
let chgOpen: boolean | undefined; // the changes list unfolded by hand (undefined: by width)
let skew = 0; // server clock - our clock (ms)
let openDay: string | null = null;
/** A weekly series date's edit form (M25): standing rule or finite series, how many later dates follow, an exception. */
interface SeriesInfo { open: boolean; following: number; last?: string; exception?: boolean }
let editing: { ev: Partial<Ev>; series?: SeriesInfo | null } | null = null;
/** Edit a date; a weekly series date first learns what Deze en de volgende would change (M25). */
function startEdit(e: Ev) {
  const ed: NonNullable<typeof editing> = { ev: { ...e } };
  editing = ed; drawDay();
  if (!e.weekly_series) return;
  void api<SeriesInfo>('GET', `/api/planner/events/${e.id}/series`, undefined, true).then(r => {
    if (editing !== ed) return;
    ed.series = r.ok ? r.j : null;
    const box = document.getElementById('plScope');
    if (!box) return;
    // A choice made while the series was read stays (unless the series now rules it out).
    const picked = box.querySelector<HTMLInputElement>('input[name=scope]:checked')?.value ?? '';
    box.outerHTML = scopeHtml(ed.series);
    const choice = document.querySelector<HTMLInputElement>(`#plScope input[name=scope][value="${picked}"]`);
    if (choice && !choice.disabled) choice.checked = true;
  });
}
const moreOpen = new Set<number>(); // event cards whose Meer is unfolded
let setlists: SetInfo[] = [];
let learn: Learn | null = null;
let feedUrl = '';
let loadSeq = 0;
/** My own answers on their way to the server: a reload meanwhile would show an older one (quick flips, S79). */
let saves = 0;

const parts = (): Record<Part, string> => ({ middag: tr('firstday.afternoon'), avond: tr('firstday.evening') });
const answerLabels = (): Record<Answer | 'geen', string> => ({ kan: tr('agenda.can'), misschien: tr('agenda.maybe'), niet: tr('agenda.cannot'), geen: tr('firstday.openAns') });
const ANSWER_IC: Record<Answer | 'geen', string> = { kan: 'check', misschien: 'maybe', niet: 'x', geen: 'open' };
const STATE_IC: Record<EvState, string> = { voorstel: 'bulb', optie: 'flag', bevestigd: 'check', geschrapt: 'x' };
const stateTips = (): Record<EvState, string> => ({
  voorstel: tr('firstday.proposalTip'),
  optie: tr('firstday.optionTip'),
  bevestigd: tr('firstday.firmTip'),
  geschrapt: tr('firstday.cancelTip'),
});
/** State moves per state: [to, label, tip]. */
const movesForState = (): Record<EvState, [EvState, string, string][]> => ({
  voorstel: [['optie', tr('firstday.reserve'), tr('firstday.hold')], ['bevestigd', tr('agenda.confirm'), tr('firstday.go')], ['geschrapt', tr('firstday.cross'), tr('firstday.crossTip')]],
  optie: [['bevestigd', tr('agenda.confirm'), tr('firstday.go')], ['voorstel', tr('firstday.release'), tr('firstday.releaseTip')], ['geschrapt', tr('firstday.cross'), tr('firstday.crossTip')]],
  bevestigd: [['optie', tr('firstday.backHold'), tr('firstday.unsure')], ['geschrapt', tr('firstday.cross'), tr('firstday.crossTip')]],
  geschrapt: [['voorstel', tr('firstday.restore'), tr('firstday.restoreTip')]],
});
// Another band sees only "Bezet" unless the musician lets it see the band's
// name (Ik → Instellingen → Privacy, per band; band leader, 20 Dec 2026).
const named = (bs: Busy[]) => bs.filter(b => b.band && b.name), unnamed = (bs: Busy[]) => bs.find(b => !b.band || !b.name);
const away = (bs: Busy[]) => bs.some(b => b.state === 'afwezig');
const busyHtml = (bs: Busy[]) => {
  // Afwezig says only that: the bands behind it do not show (M27, "bands zien alleen dát je er niet bent").
  if (away(bs)) return `<span data-busy-away data-tip="${esc(tr('firstday.awayHint'))}">${tr('firstday.away')}</span>`;
  const n = named(bs), u = unnamed(bs);
  const anon = (word: string) => `<span data-busy-anon data-tip="${esc(tr('firstday.anon'))}">${word}${u?.state === 'optie' ? ` (${tr('agenda.option')})` : ''}</span>`;
  if (!n.length) return anon(tr('firstday.busy'));
  return tr('firstday.busyWith') + ' ' + n.map(b => `<a href="/scene/bands/${b.band}" data-tip="${esc(tr('firstday.profile', { name:b.name ?? '' }))}">${esc(b.name)}</a>${badgePills(b.badges)}${b.state === 'optie' ? ` (${tr('agenda.option')})` : ''}`).join(` ${tr('firstday.and')} `) + (u ? ` ${tr('firstday.and')} ` + anon(tr('firstday.other')) : '');
};
const busyText = (bs: Busy[]) => { if (away(bs)) return tr('firstday.away'); const n = named(bs), u = unnamed(bs); return (n.length ? tr('firstday.busyWith').toLowerCase() + ' ' + n.map(b => b.name + (b.state === 'optie' ? ` (${tr('agenda.option')})` : '')).join(` ${tr('firstday.and')} `) + (u ? ` ${tr('firstday.and')} ${tr('firstday.other')}` : '') : tr('firstday.busyLow') + (u?.state === 'optie' ? ` (${tr('agenda.option')})` : '')) };
const key = (m: number, day: string, part: Part) => `${m} ${day} ${part}`;
const me = () => app.me?.id ?? 0;
const myRoles = () => plan.members.find(m => m.id === me())?.roles ?? [];
const nowMs = () => Date.now() + skew;
const today = () => isoLocal(new Date());
const clock = () => new Date(nowMs()).toTimeString().slice(0, 5);
/** A date of today that has begun (kompure.ts): Herinner is no longer offered; Kom je? still takes an answer. */
const begun = (e: { day: string; part: string; start?: string }) => begunAt(e, today(), clock());
const confirmedAt = (id: number, day: string, part: Part) => confirmed.get(key(id, day, part));
/** Only a standing answer ages (M22): one given for the date keeps counting, whatever its age. */
const stale = (id: number, day: string, part: Part) => {
  const c = confirmedAt(id, day, part);
  return c !== undefined && answers.has(key(id, day, part)) && isStale({ day, confirmed_at: c, weekly: standing.has(key(id, day, part)) }, today(), nowMs() / 1000, plan.stale_days);
};
const answerOf = (day: string, part: Part) => (id: number) => effective(answers.get(key(id, day, part)), stale(id, day, part));
const changesOf = (day: string, part: Part) => plan.changes.filter(c => c.day === day && c.part === part);
const changeLabels = (): Record<string, string> => ({ kan: tr('firstday.can'), misschien: tr('agenda.fxMaybe'), niet: tr('agenda.fxNo'), gewist: tr('firstday.answered'), gepland: tr('firstday.scheduleDone'), gewijzigd: tr('firstday.changed'), geschrapt: tr('agenda.cancelled'),
  voorgesteld: tr('firstday.proposed'), optie: tr('firstday.held'), bevestigd: tr('agenda.confirmed'), vrijgegeven: tr('firstday.freed'), teruggehaald: tr('firstday.restored') });
const changeText = (c: Change) => c.event_kind ? `${eventName(c.event_kind)} ${changeLabels()[c.what]}` : `${changeLabels()[c.what] ?? c.what}${c.by ? ` (${tr('avfor.via', { name: c.by_name || tr('firstday.theBand') })})` : ''}`;
/** The appointment a day part is about: the first that goes ahead. */
const liveEvent = (day: string, part: Part) => plan.events.find(e => e.day === day && e.part === part && e.state !== 'geschrapt');
/** The line-up a day part is read with: its appointment's, else the band's standing one. */
const lineupOf = (day: string, part: Part) => liveEvent(day, part)?.lineup ?? plan.lineup;
/** Who comes and whether every part is played (Compleet), from the line-up (K47 step 2). */
const cov = (day: string, part: Part) => { const e = liveEvent(day, part); return lineupCoverage(plan.members, answerOf(day, part), e?.lineup ?? plan.lineup, e?.subs ?? [], e?.asked ?? []) };
/** The roles to ask an invaller for: the parts of the line-up nobody plays yet. */
const needRoles = (c: ReturnType<typeof cov>) => [...new Set(c.slots.filter(x => !PLAYED.has(x.state) && x.role).map(x => x.role))];
const eventsOf = (day: string, part?: Part) => plan.events.filter(e => e.day === day && (!part || e.part === part));
/** A mouse (or trackpad) is the main pointer: right-click hints may show. On
 *  touch the hints say what a finger does instead (touch.ts, shared). */
const mouse = finePointer;
const fmtDay = (d: string, o: Intl.DateTimeFormatOptions = { weekday: 'long', day: 'numeric', month: 'long' }) => new Date(d + 'T12:00').toLocaleDateString(locale(), o);
/** "4 – 10 jan. 2027": the week in the reader's locale. */
const weekTitle = (mon: string) => new Intl.DateTimeFormat(locale(), { day: 'numeric', month: 'short', year: 'numeric' }).formatRange(new Date(mon + 'T12:00'), new Date(addDays(mon, 6) + 'T12:00'));

// Quiet cells, my answer's word, the folded changes line, role slots, the
// non-responders' faces and the event card's Meer (after app.html's planner rules).
const CSS = `
.plweekly summary,.plform label.plrepeat{min-height:44px;cursor:pointer;line-height:1.55;padding-block:10px}
.plform.prik :is(.plnoprik,#plRepeat,.pldb){display:none}
.plscope{border:0;padding:0;margin:0;min-width:0}.plscope legend{padding:0}.plscopes{display:flex;flex-wrap:wrap;column-gap:16px}.plscopes label.check{min-height:44px;display:flex;align-items:center;gap:8px;cursor:pointer}
.plweekly .seg button{min-height:44px;min-width:0;white-space:normal;padding-inline:6px}
.plform label.plrepeat{display:flex;gap:8px;align-items:center;padding:0}
.plform label.plrepeat input{width:20px;min-height:20px;flex-shrink:0}
.plpreview{max-height:12rem;overflow:auto;overscroll-behavior:contain}
.plpreview div{display:flex;justify-content:space-between;gap:8px;padding:4px 0}
.plpreview div+div{border-top:1px solid var(--line)}
.plexpl .plfeed{display:flex;flex-wrap:wrap;align-items:center;gap:6px}
/* The samples in Uitleg (G24): small inline swatches, not cells; an automatic answer is a dashed face in the list. */
.plexpl .pp{display:inline-flex;min-height:0;height:18px;min-width:34px;padding:0 5px;vertical-align:middle;cursor:default}.plexpl .pp .cnt{display:inline}
.plexpl .lgauto{display:inline-block;width:16px;height:16px;border-radius:50%;background:var(--mut);outline:1.5px dashed var(--mut);outline-offset:1px;vertical-align:middle}
.plexpl .plfeed a{display:inline-flex;align-items:center;min-height:44px}
.plchg summary{display:flex;align-items:center;gap:8px;cursor:pointer;list-style:none;min-height:36px}.plchg summary::-webkit-details-marker{display:none}
.plchg summary::before{content:"";width:7px;height:7px;border:solid var(--mut);border-width:0 2px 2px 0;transform:rotate(-45deg);flex:none;transition:transform .15s}.plchg[open] summary::before{transform:rotate(45deg)}
.plchgs{display:inline-flex;align-items:center;gap:6px;flex-wrap:wrap;min-width:0}.plchgs .avs{display:inline-flex}
.plchg li .plcw{display:inline}
.plrec span+span::before{content:" · ";color:var(--mut)}
/* The days that still ask for my answer, one quiet line under the month (U74). */
.plask{display:flex;flex-wrap:wrap;align-items:center;gap:4px 6px;margin:2px 0 8px;font-size:14px}.plask[hidden]{display:none}
.plask>.ic{width:16px;height:16px;color:var(--sup);flex:none}.plask :is(button,.btn){font-variant-numeric:tabular-nums}
@media (max-width:700px){.plask :is(button,.btn){min-height:36px}}
/* The decision on top of the day sheet (U51): what, the answers, Bevestigen. */
.pldecide{display:grid;gap:6px;padding:10px 12px;margin:0 0 10px;border:1px solid color-mix(in srgb,var(--action) 35%,var(--line));border-radius:12px;background:color-mix(in srgb,var(--action) 6%,var(--bg))}
.pldecide .pldh{display:flex;flex-wrap:wrap;gap:4px 8px;align-items:baseline}
.pldecide .pldc{margin:0;font-size:14.5px}
.pldecide .plmoves{gap:6px;flex-wrap:wrap}
.pldecide .plmoves .pri{min-width:120px}
@media (max-width:700px){.plchgs .plsince{display:none}.plchg summary{padding:0}.plrec span:nth-child(n+3){display:none}.pldecide .plmoves button{min-height:40px}}
@media (prefers-reduced-motion:reduce){.plchg summary::before{transition:none}}
.plfaces{display:inline-flex;flex-wrap:wrap;gap:4px 10px;align-items:center}.plfaces .pname{flex-direction:column;gap:1px;font-size:11.5px;color:var(--mut);max-width:64px;text-align:center}
.plfaces .plfn{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:64px}
.plwait{display:flex;align-items:center;gap:8px;flex-wrap:wrap;padding:6px 8px;border-radius:10px;background:color-mix(in srgb,var(--sup) 7%,var(--card))}
.plwait [data-remind]{margin-inline-start:auto}.plwaitf .avs{display:inline-flex}
/* The band's required roles as slots: face, mark and word; a dashed one has its own Invaller zoeken. */
.plslots{list-style:none;margin:0;padding:0;display:grid;grid-template-columns:1fr;gap:6px}
.plslot{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr) auto;align-items:center;gap:6px;align-content:start;padding:7px 8px;border-radius:10px;border:1px solid var(--line);background:var(--card);font-size:13px;min-width:0}
.plslot.a-kan{background:color-mix(in srgb,#2f9e44 9%,var(--card));border-color:color-mix(in srgb,#2f9e44 35%,var(--line))}
.plslot.a-misschien{background:color-mix(in srgb,#d9a400 10%,var(--card));border-color:color-mix(in srgb,#d9a400 40%,var(--line))}
.plslot.open{background:transparent;border:1.5px dashed color-mix(in srgb,var(--acc) 55%,var(--line))}
.plsr{display:inline-flex;align-items:center;gap:4px;font-size:11.5px;color:var(--mut);text-transform:capitalize}.plsr .ic{width:14px;height:14px}
.plsw{display:flex;align-items:center;gap:6px;min-width:0;font-weight:600}.plsn{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.plsnone{display:inline-grid;place-items:center;width:26px;height:26px;border-radius:50%;border:1.5px dashed var(--line);color:var(--mut)}.plsnone .ic{width:14px;height:14px}
.plsa{display:inline-flex;align-items:center;gap:3px;font-size:12px;font-weight:600}.plsa .ic{width:13px;height:13px}
.plslot .plsacts{grid-column:1/-1;flex-direction:row;flex-wrap:wrap}
.plslot .plsr{flex-wrap:wrap;overflow-wrap:anywhere}
@media(max-width:600px){.plslot{grid-template-columns:minmax(0,1fr) auto}.plslot .plsr{grid-area:2/1/3/-1}.plslot .plsa{grid-area:1/2}}
.plslot button{justify-self:start;margin-top:2px}
.plsacts{display:flex;flex-wrap:wrap;gap:4px}.plsacts button{margin-top:0}
.plsacts [data-a=brief].on{border-color:color-mix(in srgb,var(--acc) 45%,var(--line))}
#pbDlg .pbhas{list-style:none;padding:0;margin:4px 0 10px;display:grid;gap:3px}#pbDlg .pbhas li{display:flex;gap:6px;align-items:flex-start}#pbDlg .pbhas svg{flex:none;width:16px;height:16px;margin-top:1px}
#pbDlg #pbOld{display:flex;flex-wrap:wrap;gap:6px;align-items:center}#pbDlg #pbResult .row{gap:6px;margin-top:6px}
.plslotsf{display:flex;flex-wrap:wrap;align-items:center;gap:6px;margin:6px 0 0}.plown{color:var(--mut)}
.plbandline .plline{flex:1;min-width:0}
#inspB .plextra{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,125px),1fr));gap:6px}
#inspB .plextra:is([hidden]){display:none}
#inspB .plextra :is(button,.btn){width:100%;min-height:40px;white-space:normal;justify-content:center}
#inspB .plactions{display:flex;flex-wrap:wrap}#inspB .plactions>*{flex:1 1 125px}#inspB .plactions>.plmorebtn{flex:0 0 auto;width:auto;min-width:44px}
/* The day sheet (U87, U99a): "Kom je?" sticks on top at every width and is
   the sheet's one place to answer (UX §4ad); that part's own answer row goes. On a
   phone management sits behind its ⋯ as one grouped bottom sheet. */
#inspB .plkom{display:grid;gap:8px;position:sticky;top:-12px;z-index:3;margin:-12px -16px 12px;padding:10px 16px 12px;background:var(--bg);border-bottom:1px solid var(--line);box-shadow:0 6px 12px -10px #0005}
.plkh{display:flex;align-items:center;gap:8px;min-width:0}
.plkh .plkt{flex:1;min-width:0;display:grid}
.plkh .plkt>*{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.plkh .plkmore{flex:none;min-width:44px;min-height:44px;padding:0;display:inline-grid;place-items:center}
.plkc{margin:0;overflow-wrap:anywhere}
.plkcov,.afkomcov{display:flex;align-items:flex-start;gap:6px;margin:0;color:var(--mut);overflow-wrap:anywhere}.plkcov .ic,.afkomcov .ic{flex:none;width:14px;height:14px;margin-top:2px}.afkomcov{margin:6px 2px 0}
.plkconf,.plkom .plknext{min-height:44px;width:100%;justify-content:center}
.plknext[data-band-link]{white-space:normal;overflow-wrap:anywhere;min-width:0;text-align:center}
.plkans{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:6px}
.plkans button{min-height:44px;padding:4px 6px;display:inline-flex;align-items:center;justify-content:center;gap:5px;white-space:normal;overflow-wrap:anywhere;line-height:1.2}
.plkans button.on[data-ans=kan]{background:var(--ok-fill);border-color:var(--ok-fill);color:#fff}
.plkans button.on[data-ans=misschien]{background:#d9a400;border-color:#d9a400;color:#1d1600}
.plkans button.on[data-ans=niet]{background:var(--accent-text);border-color:var(--accent-text);color:#fff}
#inspB .plday.kom-middag>.plpart[data-part=middag]>:is(.plmine,.plviamine),#inspB .plday.kom-avond>.plpart[data-part=avond]>:is(.plmine,.plviamine){display:none}
/* Voor een bandgenoot invullen (E12): a lid taps a name that has no answer of its own. */
button.pname.plfor{background:none;border:0;padding:2px 4px;margin:-2px -4px;font:inherit;color:inherit;text-align:start;cursor:pointer;min-height:44px;border-radius:8px}
button.pname.plfor:hover,button.pname.plfor:focus-visible{background:var(--hover,#8881)}
.plfaces button.pname.plfor{min-width:44px;margin:0;padding:2px}
.plvia{display:inline-flex;align-items:center;gap:3px;color:var(--mut)}.plvia .ic{width:12px;height:12px}
.plforhint{margin:4px 0 0}
.plkvia,.plviamine{display:flex;flex-wrap:wrap;align-items:center;gap:6px;margin:0}.plkvia .ic,.plviamine .ic{width:14px;height:14px;vertical-align:-2px}.plkvia>span,.plviamine>span{flex:1 1 200px}
.plkvia button,.plviamine button{min-height:40px}
/* From 701 px management stays inline on the day (the ⋯ and its Bevestigen are the phone's). */
@media (min-width:701px){#inspB .plkh .plkmore,#inspB .plkconf,#inspB .plkc [data-remind]{display:none}}
/* On a phone, Komend and the day sheet carry Bevestigen; the month keeps its room. */
@media (max-width:700px){#plConfirm{display:none!important}}
.plkby{display:inline-flex;align-items:center;gap:4px}.plkby .ic{width:14px;height:14px;color:var(--ok)}
.plconfirm .plk{font-weight:600}.plconfirm>.ic{color:var(--ok)}
.plkc:has([data-remind]){display:flex;align-items:center;gap:8px;flex-wrap:wrap}.plkc [data-remind]{margin-inline-start:auto;min-height:40px}
@media (max-width:700px){
  /* One place for management: nothing of it inline on the sheet. */
  #inspB .plday.haskom :is(.plmoves,.plmorebtn,.plextra,[data-remind],[data-a=findsub],.plroom),
  #inspB .plday.haskom .ivslot .row:has(>[data-iv=open]){display:none!important}
  #inspB .plday.haskom.kom-ask>.plallday,#inspB .plday.haskom>.pldecide{display:none}
  #plHead .plnav button{min-height:44px;min-width:44px}
  #plHead .plnav .plconf #plConfAt{display:none}
  /* Each button as wide as its label on one line; what does not fit wraps to the next line and fills it (de/fr/en at 390). */
  #plHead .plnav .plconf button{flex:1 1 auto;padding:0 8px;white-space:normal}
  /* G24: Filter on its own line with its summary under it, then Delen and the rest. */
  #plHead .plnav .plconf{flex-wrap:wrap}
  #plHead .plnav .plconf .plfwrap{flex:none;gap:4px 8px}#plHead .plnav .plconf .plfwrap:has(.plfsum){flex-basis:100%}
  #plHead .plnav .plconf .plfwrap .plfbtn{flex:none;padding:0 14px}
  #plHead .plnav .plconf .plfsum{flex-basis:100%}
  #plHead .plnav .plconf .plflink{flex:none;min-height:32px;min-width:0;padding:0 2px}
  .plask :is(button,.btn),.plchg summary{min-height:44px}
}
@media (pointer:coarse){#plHead .plnav button{min-height:44px;min-width:44px}.plask :is(button,.btn),.plchg summary{min-height:44px}} /* COH-12: the same targets for a finger at any width */`;

/* G24: the Filter button and its bar, the list beside the month. */
const CSS_G24 = `
.plfwrap{display:inline-flex;align-items:center;gap:8px;flex-wrap:wrap;min-width:0}
.plfbtn.on{background:var(--ink);color:var(--bg);border-color:var(--ink)}
.plfn{background:var(--acc);color:#fff;border-radius:999px;font-size:11px;font-weight:700;padding:0 6px;line-height:16px}
.plfsum{display:inline-flex;align-items:center;gap:4px;flex-wrap:wrap}
.plflink{border:0;background:none;padding:0 2px;min-height:32px;color:var(--sup);font:inherit;cursor:pointer;text-decoration:underline;text-underline-offset:2px}
.plfbar{border:1px solid var(--line);background:var(--card);border-radius:12px;padding:10px 12px;display:flex;flex-wrap:wrap;gap:10px 22px;align-items:center}
.plfg{display:flex;align-items:center;gap:6px 8px;flex-wrap:wrap;min-width:0}
.plfl{font-size:13px;font-weight:600}
.plstep{display:inline-flex;align-items:center;border:1px solid var(--line);border-radius:9px;background:var(--bg)}
.plstep button{border:0;background:none;min-width:40px;min-height:40px;font-size:18px;padding:0;cursor:pointer;color:inherit}
.plstep button:disabled{color:var(--mut);cursor:default}
.plstep output{min-width:22px;text-align:center;font-weight:700}
.plchipf{border:1px solid var(--line);background:var(--bg);border-radius:999px;padding:0 12px;min-height:36px;font-size:13px;display:inline-flex;align-items:center;gap:5px;cursor:pointer;color:inherit}
.plchipf .ic{width:14px;height:14px}
.plchipf[aria-pressed=true]{background:var(--sup-fill);border-color:var(--sup-fill);color:#fff}
.plfx{margin-left:auto;display:flex;gap:6px}
.plfnote{flex-basis:100%;margin:-4px 0 0}
.pllist{min-width:0}
.pllist .plh{font-size:15px;margin:18px 0 6px;display:flex;align-items:baseline;gap:8px;flex-wrap:wrap}.pllist .plh:first-child{margin-top:0}
.pllist .plh .small{font-weight:400}
.pllist .plhrow{display:flex;align-items:center;justify-content:space-between;gap:6px 10px;flex-wrap:wrap;margin:18px 0 6px}.pllist .plhrow .plh{margin:0}
.plsort button{padding:0 10px;white-space:nowrap}@media (max-width:700px){.plsort button{min-height:44px}}
.plempty{margin:4px 0 8px}
.plrow{border:1px solid var(--line);background:var(--card);border-radius:12px;padding:10px 12px;margin-bottom:8px;display:grid;gap:4px 12px;grid-template-columns:minmax(0,1fr)}
.plrow.asks{border-color:var(--acc);box-shadow:inset 0 0 0 1px var(--acc)}
.plrh{display:flex;align-items:center;gap:4px 8px;flex-wrap:wrap;min-width:0}
.pld{border:0;background:none;padding:0 4px;margin:0 -4px;min-height:32px;font:inherit;font-weight:700;color:inherit;cursor:pointer;border-radius:6px;text-align:start}
.pld:hover{background:var(--hover,#8881);text-decoration:underline;text-underline-offset:3px}
.pltag{font-size:11.5px;font-weight:700;border-radius:6px;padding:1px 7px;display:inline-flex;align-items:center;gap:3px;white-space:nowrap}
.pltag.ev{background:var(--sup-fill);color:#fff}.pltag.ev.ev-optreden{background:var(--action)}
.pltag.ev:is(.st-voorstel,.st-optie){background:transparent;color:var(--sup);box-shadow:inset 0 0 0 1.5px var(--sup)}.pltag.ev.st-voorstel{box-shadow:none;outline:1.5px dashed var(--sup);outline-offset:-1.5px}
.pltag.ok{background:var(--ok-fill);color:#fff}
.pltag.no{color:var(--accent-text);font-weight:600;padding:0;white-space:normal}.pltag .ic{width:13px;height:13px}
.plplace{overflow-wrap:anywhere}
.plst2{margin-left:auto}
.plask2{margin:0;color:var(--accent-text);font-weight:600;display:flex;align-items:center;gap:4px}.plask2 .ic{width:14px;height:14px}
.plfaces2{display:flex;flex-wrap:wrap;gap:4px;margin:2px 0;min-width:0}
.plf{display:flex;flex-direction:column;align-items:center;gap:3px;width:56px;font-size:11.5px;line-height:1.2;border:0;background:none;padding:2px 0;border-radius:8px;color:inherit;font-family:inherit}
button.plf{cursor:pointer;min-height:44px}button.plf:hover{background:var(--hover,#8881)}
.plfp{position:relative;display:inline-flex}
.plf .plnm{max-width:56px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
/* The word under a face wraps instead of being cut (S65); each language keeps it short enough for one line (S95: German "offen"). */
.plf .w{font-size:10.5px;color:var(--mut);max-width:56px;text-align:center;white-space:normal;overflow-wrap:break-word;hyphens:auto}
.plf.f-niet .plfp>.av{background:light-dark(#6b645c,#5a544e)!important;filter:grayscale(1)}.plf:is(.f-niet,.f-geen) .plnm{color:var(--mut)}
.plf.isauto .plfp>.av{outline:1.5px dashed var(--mut);outline-offset:1px}
.plbd{position:absolute;right:-4px;bottom:-4px;width:15px;height:15px;border-radius:50%;display:grid;place-items:center;color:#fff;box-shadow:0 0 0 1.5px var(--card)}.plbd .ic{width:10px;height:10px;stroke-width:3}
.plbd.b-kan{background:var(--ok-fill)}.plbd.b-misschien{background:#8a6700}.plbd.b-niet{background:#c33620}
.plans{margin-top:2px}
.plans button{min-height:44px}
.plans button.on[data-ans=misschien]{background:#8a6700;border-color:#8a6700;color:#fff}
.plans button.on[data-ans=niet]{background:#b3321f;border-color:#b3321f;color:#fff}
.plforstrip{position:sticky;top:0;z-index:3;display:flex;align-items:center;justify-content:space-between;gap:8px;margin:0 0 8px;padding:6px 6px 6px 12px;border-radius:10px;background:var(--acc);color:#fff;font-weight:600}
.plforstrip .ic{width:16px;height:16px;vertical-align:-.2em}.plforstrip button{background:#fff;color:#141210;border-color:#fff;min-height:36px}
.plself{margin:0;align-self:center}
.plrow.asks .plans button:not(.on){border-color:color-mix(in srgb,var(--acc) 55%,var(--line))}
html[data-band-ro] .plrow.asks{border-color:var(--line);box-shadow:none}
.plfold{border:1px dashed var(--line);border-radius:12px;padding:4px 12px;margin:10px 0}
.plfold summary{cursor:pointer;min-height:40px;display:flex;align-items:center;gap:8px;flex-wrap:wrap;list-style:none}.plfold summary::-webkit-details-marker{display:none}
.plfold summary::before{content:"";width:7px;height:7px;border:solid var(--mut);border-width:0 2px 2px 0;transform:rotate(-45deg);flex:none}.plfold[open] summary::before{transform:rotate(45deg)}
/* The fold's rows share one date column (S61), so each reason starts at the same place. */
.plfrows{display:grid;grid-template-columns:max-content minmax(0,1fr) max-content;column-gap:8px}
.plfrow{grid-column:1/-1;display:grid;grid-template-columns:subgrid;align-items:center;width:100%;min-height:40px;padding:4px 0;border:0;border-top:1px solid var(--line);background:none;font:inherit;font-size:13.5px;color:inherit;text-align:start;cursor:pointer}
.plfrow:hover .go{text-decoration:underline}
.plfrow .d{color:var(--mut)}.plfrow .r{color:var(--mut);min-width:0;white-space:normal;overflow-wrap:anywhere}
.plfrow.plfoff .r{grid-column:1/3}
.plfrow .go{justify-self:end;color:var(--sup);font-size:12.5px;display:inline-flex;align-items:center;white-space:nowrap}.plfrow .go .ic{width:13px;height:13px}
.pllegend .plchips{display:flex;flex-wrap:wrap;align-items:center;gap:4px 12px;line-height:1.6}.pllegend .plchips>span{display:inline-flex;align-items:center;gap:5px;white-space:nowrap}
@media (min-width:701px){
  .plrow{grid-template-columns:minmax(0,1fr) auto;align-items:center}
  .plrow>:is(.plrh,.plask2){grid-column:1/-1}
  .plf{width:48px}.plf .plnm,.plf .w{max-width:48px}
  /* Four faces fit on one line beside the answer buttons, also in German (S70):
     the 48 px a face takes already leaves room around each picture. */
  .plfaces2{column-gap:0}
  .plans{display:flex;gap:4px;margin:0}.plans button{min-height:36px;font-size:13px;padding:0 9px;gap:4px}
}
@media (max-width:700px){
  .plfbar{gap:10px}.plfx{margin-left:0;width:100%}.plfx button{flex:1;justify-content:center;min-height:44px}
  .plchipf{min-height:40px}
  .pllist{padding:0 4px}
}
@media (pointer:coarse){.plfx button{min-height:44px}} /* COH-12: the same targets for a finger at any width */`;

/* Agenda → Week (S79): seven days side by side at a desk, a list on a phone; per day part the faces by answer. */
const CSS_S79 = `
/* ‹ Vandaag › stay together when the head wraps (both views). */
.plstepnav{display:inline-flex;align-items:center;gap:6px;margin-left:auto;flex:none}
#plGrid.plweekv{display:block;max-height:none;container:plw/inline-size}
#vPlan.plwkmode .plbody{grid-template-columns:minmax(0,1fr)}
#vPlan.plwkmode #plList,#vPlan.plwkmode .pllegend .plchips{display:none}
.plwk{list-style:none;margin:0;padding:0;display:grid;gap:8px}
.plwd{display:grid;gap:6px;align-content:start;min-width:0;padding:6px;border:1px solid var(--line);border-radius:12px;background:var(--card)}
.plwd.today{border-color:color-mix(in srgb,#b3321f 55%,var(--line));box-shadow:inset 0 3px 0 #b3321f}
.plwd.sel{outline:3px solid var(--sup);outline-offset:1px}
.plwd.past{border-style:dashed;background:repeating-linear-gradient(45deg,transparent 0 6px,color-mix(in srgb,var(--mut) 16%,transparent) 6px 7.5px),color-mix(in srgb,var(--line) 28%,transparent)}
.plwd.past .plwdn{color:var(--mut)}
.plwdn{display:flex;align-items:center;flex-wrap:wrap;gap:2px 8px;width:100%;min-height:44px;margin:0;padding:4px 6px;border:0;border-radius:8px;background:none;box-shadow:none;color:inherit;font:inherit;text-align:start;cursor:pointer}
.plwdn:hover{background:var(--hover,#8881)}.plwdn:focus-visible{outline:2px solid var(--sup);outline-offset:1px}
.plwdn b{text-transform:capitalize;font-size:15px}
.plwtoday{font-size:11.5px;font-weight:700;line-height:18px;padding:0 6px;border-radius:6px;background:#b3321f;color:#fff}
.plwgo{margin-left:auto;display:inline-flex;color:var(--sup)}.plwgo .ic{width:14px;height:14px}
.plwp{display:flex;flex-direction:column;gap:6px;min-width:0;padding:7px;border:1px solid var(--line);border-radius:10px;background:color-mix(in srgb,var(--line) 22%,var(--card))}
.plwp.ok{background:color-mix(in srgb,var(--ok-fill) 14%,var(--card));border-color:color-mix(in srgb,var(--ok) 45%,var(--line))}
.plwp.has-ev:not(.ok){background:color-mix(in srgb,var(--sup-fill) 9%,var(--card));border-color:color-mix(in srgb,var(--sup) 40%,var(--line))}
.plwp.s-fade{border-style:dashed;background:repeating-linear-gradient(45deg,transparent 0 6px,color-mix(in srgb,var(--mut) 18%,transparent) 6px 7.5px),color-mix(in srgb,var(--line) 30%,transparent)}
.plwp.s-fade .plwg{opacity:.75}
.plwd.past .plwp{background:transparent;border-style:dashed}
.plwph{display:flex;flex-wrap:wrap;align-items:center;gap:4px 6px;min-width:0}
.plwpn{font-weight:700;font-size:13.5px}
.plwev{white-space:normal;overflow-wrap:anywhere;text-decoration:none;min-height:22px}.plwev>span{white-space:nowrap}
.plwev.st-geschrapt{background:#6b645c;text-decoration:line-through}
.plwplace{color:var(--mut);overflow-wrap:anywhere}
.plwhy{margin:0;color:var(--mut);overflow-wrap:break-word}
.plwp .plask2{margin:0}
.plwme{display:flex;align-items:center;gap:6px;width:100%;min-height:44px;margin:0;padding:4px 10px;border:1px solid var(--line);border-radius:9px;background:var(--bg);color:inherit;font:inherit;font-size:13.5px;font-weight:600;text-align:start;cursor:pointer;white-space:normal;overflow-wrap:anywhere}
.plwme .ic{width:16px;height:16px;flex:none}
button.plwme:hover{border-color:var(--ink)}button.plwme:active{transform:scale(.97)}
.plwme.a-geen{color:var(--mut);border-style:dashed}
.plwme.a-kan{background:var(--ok-fill);border-color:var(--ok-fill);color:#fff}
.plwme.a-misschien{background:#8a6700;border-color:#8a6700;color:#fff}
.plwme.a-niet{background:#b3321f;border-color:#b3321f;color:#fff}
.plwme.auto{border-style:dashed;border-width:2px}
.plwme.asks{border:1.5px solid var(--acc);color:var(--accent-text)}
p.plwme.ro{cursor:default;background:none;border-color:transparent;color:var(--mut);min-height:0;padding:0 2px}
.plwg{display:grid;gap:2px;min-width:0}
.plwgh{color:var(--mut);font-weight:600}
.plwfs{display:flex;flex-wrap:wrap;gap:2px 0;min-width:0}
.plwg .plf .w:not(.via){display:none}
@media(prefers-reduced-motion:reduce){button.plwme:active{transform:none}}
/* A desk: the seven days side by side; the middagen and the avonden each share one row. */
@container plw (min-width:820px){
  .plwk{grid-template-columns:repeat(7,minmax(0,1fr));gap:6px}
  .plwd{grid-row:span 3;grid-template-rows:subgrid;row-gap:6px}
  .plwdn{flex-direction:column;align-items:flex-start;gap:0;padding:2px 4px}
  .plwgo{position:absolute;right:8px;top:10px}.plwd{position:relative}
  .plwp{padding:6px 5px}
  .plwme{padding:4px 7px;font-size:13px;gap:4px}
}
/* Between a phone and a desk: a day per row, the two parts beside each other. */
@container plw (min-width:560px) and (max-width:819.98px){
  .plwd{grid-template-columns:minmax(96px,120px) minmax(0,1fr) minmax(0,1fr);align-items:start}
  .plwdn{flex-direction:column;align-items:flex-start;gap:0}
}
/* A phone: the seven days as a list with large rows. */
@container plw (max-width:559.98px){
  .plwk{gap:10px}.plwd{padding:8px}
  .plwdn b{font-size:16px}
  .plwp .plf{width:56px}.plwp .plf .plnm{max-width:56px}
}`;

// ---------- data ----------
/** visit: this opens the planner (records the visit; highlights what's newer than the one before). */
async function load(visit = false) {
  if (!app.me) return;
  const days = monthGrid(month), seq = ++loadSeq;
  const [r] = await Promise.all([api<Plan>('GET', `/api/planner?from=${days[0]}&to=${days[days.length - 1]}${visit ? '&seen=1' : ''}`), loadRounds()]);
  // A load that raced my own flips brings an answer from before them; the last save reloads.
  if (seq !== loadSeq || !r.ok || saves) return;
  plan = r.j;
  skew = plan.now - Date.now();
  rememberAvatars(plan.members);
  // A first visit has no "since your last visit": everything there is
  // history from before you joined. The change list starts next time.
  if (visit) lastSeen = plan.first_visit ? plan.now : plan.last_seen;
  const seen = new Set(unseen.map(c => `${c.member} ${c.day} ${c.part} ${c.what} ${c.at}`));
  unseen = unseen.concat(plan.changes.filter(c => c.at > lastSeen && !seen.has(`${c.member} ${c.day} ${c.part} ${c.what} ${c.at}`))).sort((a, b) => b.at - a.at);
  answers.clear(); confirmed.clear(); autos.clear(); vias.clear(); standing.clear();
  for (const a of plan.availability) { const k = key(a.member, a.day, a.part); answers.set(k, a.answer); confirmed.set(k, a.confirmed_at); if (a.weekly && !a.auto) standing.add(k); if (a.busy?.length) autos.set(k, a); if (a.by && !a.auto) vias.set(k, a.by < 0 ? tr('prik.viaGroup') : a.by_name || tr('firstday.theBand')) }
}

// ---------- bar badge: the day parts that still need my answer (tiers.ts askBadge) ----------
function refreshBadge() { void askBadge() }

async function confirmMine(monthOnly: boolean) {
  const r = await api<{ confirmed: number }>('POST', '/api/planner/confirm', { today: today(), month: monthOnly ? month : '' });
  if (!r.ok) { toast(tr('agenda.confirmFailed'), 5000, 'shake'); return }
  toast(r.j.confirmed ? tn('firstday.confirmed', r.j.confirmed) : tr('firstday.nothingToConfirm'), 4000, 'nod');
  await load(); drawAll();
}

/** The saves of one day part in flight, chained (setAnswer). */
const putChain = new Map<string, Promise<unknown>>();
async function setAnswer(day: string, part: Part, a: Answer | undefined) {
  const k = key(me(), day, part), before = answers.get(k);
  const round = activeRound();
  const current = round?.event.day === day && round.event.part === part ? round : null;
  if (current?.saving) {
    // M42: shown at once and saved right after the save in flight.
    current.queued = { a };
    if (a) answers.set(k, a); else answers.delete(k);
    drawGrid(); if (openDay === day) drawDay();
    return true;
  }
  if (current) current.saving = true;
  const beforeC = confirmed.get(k);
  const beforeAuto = autos.get(k);
  const beforeVia = vias.get(k);
  vias.delete(k); // my own tap makes the answer mine (E12)
  if (a) { answers.set(k, a); confirmed.set(k, Math.floor(nowMs() / 1000)); if (beforeAuto) autos.set(k, { ...beforeAuto, answer: a, auto: false, override: true }) }
  else { answers.delete(k); autos.delete(k) }
  drawGrid(); if (openDay === day) drawDay();
  ++loadSeq; // a refresh already on its way would bring back the old answer
  saves++;
  // Quick flips (S74) send one save per tap: they go out one after another per day part, so the
  // server ends on the last tap, also when a slow answer would otherwise overtake the next save.
  const put = (putChain.get(k) ?? Promise.resolve()).then(() => api('PUT', '/api/planner/availability', { day, part, answer: a ?? null }, true));
  putChain.set(k, put.catch(() => undefined));
  const r = await put.finally(() => saves--);
  if (current) {
    const q = current.queued;
    current.queued = undefined;
    if (q && (q.a ?? null) !== (a ?? null)) { current.saving = false; return setAnswer(day, part, q.a) }
    if (r.ok) await refreshRound(current);
    current.saving = false;
  }
  // The badge's list also tells Volgende which later months still ask.
  if (r.ok) void askBadge().then(() => { if (openDay === day && !editing) drawDay() });
  if (r.ok && !editing && !saves) { await load(); drawAll(); if (a) void refreshTalk() }
  if (!r.ok) {
    if (before) answers.set(k, before); else answers.delete(k);
    if (beforeC !== undefined) confirmed.set(k, beforeC);
    if (beforeAuto) autos.set(k, beforeAuto);
    if (beforeVia) vias.set(k, beforeVia);
    drawGrid(); if (openDay === day) drawDay();
    toast(tr('firstday.online'), 5000, 'shake');
  }
  return r.ok;
}
/** What Ongedaan maken puts back: my own dated answer; a standing weekly or an
 *  automatic answer comes back by clearing the dated one. */
function restoreOf(day: string, part: Part): Answer | undefined {
  // What shows now, not the last load: quick flips (S74) come faster than a reload.
  const k = key(me(), day, part), a = answers.get(k);
  if (!a || autos.get(k)?.auto) return undefined;
  const row = plan.availability.find(x => x.member === me() && x.day === day && x.part === part);
  return row && row.answer === a && (row.weekly || row.auto) ? undefined : a;
}
/** My own answer, chosen on purpose (G23): one toast that says what changed
 *  with Ongedaan maken, so a wrong tap is one tap back. It shows at once, as
 *  the answer does (S74: quick flips come faster than a save); a failed save
 *  replaces it with its own message. */
async function answerUndo(day: string, ps: Part[], a: Answer | undefined) {
  const round = activeRound();
  const back = ps.map(p => ({ p, a: restoreOf(day, p) }));
  const label = tr('agenda.answerChanged', { day: fmtDay(day, { weekday: 'short', day: 'numeric', month: 'short' }), part: ps.length > 1 ? tr('firstday.allDay').toLowerCase() : partName(ps[0]).toLowerCase(), answer: a ? answerLabels()[a].toLowerCase() : tr('firstday.openAns').toLowerCase() });
  const saving = Promise.all(ps.map(p => setAnswer(day, p, a)));
  undoToast(label, async () => { await saving; for (const b of back) await setAnswer(day, b.p, b.a) });
  await saving;
}

// ---------- header + roles ----------
/** My answers count here: I am one of the planner's members (a coach is not: store askedRule, G26 Q4). */
const counted = () => plan.members.some(m => m.id === me());
function drawHead() {
  const [y, m] = month.split('-').map(Number);
  const title = week ? weekTitle(week) : new Date(y, m - 1, 15).toLocaleDateString(locale(), { month: 'long', year: 'numeric' });
  const prev = week ? tr('agenda.prevWeek') : tr('firstday.prev'), next = week ? tr('agenda.nextWeek') : tr('firstday.nextMonth');
  const f = currentFilter(), on = filterActive(f), n = filterCount(f);
  withAgendaTabs($('plHead'), agendaTabs(week ? 'week' : 'maand'), `
    <div class="row plnav">
      <h2 id="plTitle">${esc(title)}</h2>
      <div class="plconf"><span class="plfwrap"><button class="sm plfbtn${on ? ' on' : ''}" data-a="filter" aria-expanded="${filterOpen}" aria-controls="plFilter" data-tip="${esc(tr('plf.filterTip'))}"${on ? ` aria-label="${esc(tr('plf.filterSet', { n }))}"` : ''}>${icon('sliders')} ${tr('plf.filter')}${on ? ` <span class="plfn">${n}</span>` : ''}</button>${on && !filterOpen ? `<span class="small plfsum">${esc(filterSummary(f))} · <button type="button" class="plflink" data-a="fclear">${tr('plf.clear')}</button></span>` : ''}</span>${tier() === 'lid' ? `<button class="sm" data-a="prik" data-tip="${esc(tr('prik.buttonTip'))}">${icon('share')} ${tr('prik.button')}</button>` : ''}${counted() ? `<button class="sm" data-a="range" data-tour="meerdere-dagen">${tr('firstday.range')}</button><button class="sm${plan.my_stale ? ' pri' : ''}" data-a="confirmAll" data-lines="2" data-tip="${esc(tr('firstday.myAvail'))} · ${esc(tr('agenda.stillAllTip'))}">${icon('check')} ${esc(tr('agenda.stillAll'))}</button>
        <span class="small" id="plConfAt">${plan.my_confirmed ? esc(tr('agenda.stillFresh', { when:ago(nowMs() - plan.my_confirmed * 1000) })) : tr('firstday.never')}</span>` : ''}</div>
      <span class="sp"></span>
      <span class="plstepnav"><button data-a="prev" aria-label="${esc(prev)}" data-tip="${esc(prev)}">${icon('left')}</button>
      <button data-a="today" data-tip="${esc(week ? tr('agenda.thisWeek') : tr('firstday.reset'))}">${tr('agenda.today')}</button>
      <button data-a="next" aria-label="${esc(next)}" data-tip="${esc(next)}">${icon('right')}</button></span>
    </div>
    ${filterOpen ? filterBar(f) : ''}
    <nav class="plask plconfirm" id="plConfirm" aria-label="${esc(tr('firstday.toConfirm'))}" hidden></nav>
    <div id="plPrik">${roundsHtml()}</div>${notesHtml()}`);
  // The band's own calendar link is a lid's (lidOnly); the tier can change while the page lives.
  document.querySelector<HTMLElement>('#plLegend [data-a=feed]')?.toggleAttribute('hidden', !may('beheer'));
  document.title = `${tr('rail.planner')} · Akkoord`;
}
// ---------- the filter (G24): one person's way of looking, per band ----------
/** The members the filter counts, with every role each plays (overlap counts). */
const fMembers = () => plan.members.map(m => ({ id: m.id, roles: m.all_roles ?? m.roles }));
const bandKey = () => String(app.me?.workspace.id ?? '');
/** This person's filter for this band (account settings), made safe for the band as it is now. */
function currentFilter(): PlanFilter {
  if (!plan.members.length) return { ...NO_FILTER, parts: [...NO_FILTER.parts] };
  return cleanFilter((settings.planFilter ?? {})[bandKey()], filterRoles(fMembers()), plan.members.length);
}
function saveFilter(f: PlanFilter) {
  const all = { ...(settings.planFilter ?? {}) };
  if (filterActive(f)) all[bandKey()] = f; else delete all[bandKey()];
  setSetting('planFilter', all);
  drawHead(); drawGrid();
}
/** "Minstens 3 · drums en bas gedekt · alleen avonden". */
function filterSummary(f: PlanFilter) {
  const and = (xs: string[]) => xs.length > 1 ? `${xs.slice(0, -1).join(', ')} ${tr('firstday.and')} ${xs[xs.length - 1]}` : xs.join('');
  return [f.min ? tr('plf.sumMin', { n: f.min }) : '', f.roles.length ? tr('plf.sumRoles', { roles: and(f.roles) }) : '',
    f.parts.length < PARTS.length ? tr(f.parts[0] === 'middag' ? 'plf.onlyAft' : 'plf.onlyEve') : ''].filter(Boolean).join(' · ').replace(/^./, c => c.toLocaleUpperCase(locale()));
}
/** The bar under the head: at least X can, the roles covered, the day parts; Wissen, Klaar. */
function filterBar(f: PlanFilter) {
  const roles = filterRoles(fMembers()), has = (r: string) => f.roles.some(x => x.toLocaleLowerCase('nl') === r.toLocaleLowerCase('nl'));
  return `<div class="plfbar" id="plFilter" role="group" aria-label="${esc(tr('plf.filter'))}">
    <div class="plfg"><span class="plfl">${tr('plf.min')}</span><span class="plstep"><button type="button" data-fmin="-1" aria-label="${esc(tr('plf.less'))}"${f.min ? '' : ' disabled'}>−</button><output aria-live="polite">${f.min}</output><button type="button" data-fmin="1" aria-label="${esc(tr('plf.more'))}"${f.min >= plan.members.length ? ' disabled' : ''}>+</button></span><span class="small">${tr('plf.can')}</span></div>
    ${roles.length ? `<div class="plfg"><span class="plfl">${tr('plf.covered')}</span>${roles.map(r => `<button type="button" class="plchipf" data-frole="${esc(r)}" aria-pressed="${has(r)}">${has(r) ? icon('check') : roleIcon(r)} ${esc(r)}</button>`).join('')}</div>` : ''}
    <div class="plfg"><span class="plfl">${tr('plf.parts')}</span>${PARTS.map(p => `<button type="button" class="plchipf" data-fpart="${p}" aria-pressed="${f.parts.includes(p)}">${f.parts.includes(p) ? icon('check') + ' ' : ''}${esc(partName(p).toLowerCase())}</button>`).join('')}</div>
    <div class="plfx"><button type="button" class="sm" data-a="fclear"${filterActive(f) ? '' : ' disabled'}>${tr('plf.clear')}</button><button type="button" class="sm pri" data-a="fdone">${tr('plf.done')}</button></div>
    <p class="small plfnote">${tr('plf.note')}</p></div>`;
}
function filterClick(t: HTMLElement): boolean {
  const f = currentFilter();
  const step = t.closest<HTMLElement>('[data-fmin]');
  if (step) { saveFilter({ ...f, min: Math.max(0, Math.min(plan.members.length, f.min + Number(step.dataset.fmin))) }); refocus('[data-fmin="' + step.dataset.fmin + '"]'); return true }
  const role = t.closest<HTMLElement>('[data-frole]')?.dataset.frole;
  if (role) { const k = role.toLocaleLowerCase('nl'); const roles = f.roles.some(r => r.toLocaleLowerCase('nl') === k) ? f.roles.filter(r => r.toLocaleLowerCase('nl') !== k) : [...f.roles, role]; saveFilter({ ...f, roles }); refocus(`[data-frole="${globalThis.CSS.escape(role)}"]`); return true }
  const part = t.closest<HTMLElement>('[data-fpart]')?.dataset.fpart as Part | undefined;
  if (part) {
    // One part always stays on: no part at all would show nothing.
    const parts = f.parts.includes(part) ? (f.parts.length > 1 ? f.parts.filter(p => p !== part) : f.parts) : PARTS.filter(p => p === part || f.parts.includes(p));
    saveFilter({ ...f, parts }); refocus(`[data-fpart="${part}"]`); return true;
  }
  return false;
}
const refocus = (sel: string) => $('plHead').querySelector<HTMLElement>(`#plFilter ${sel}`)?.focus({ preventScroll: true });
/** The days in view, from today, where a rehearsal or gig (not geschrapt)
 *  asks for an answer and I have none yet, with the parts that ask. */
function askDays() {
  const self = plan.members.find(m => m.id === me());
  if (!self) return []; // aanhang or a coach: nobody asks them (store askedRule)
  if (soleLid(plan.members) === me()) return []; // a band of one: she is the band (E95, store askOpen)
  const from = today();
  // An invaller only for the dates that ask them (G26 Q4): e.asked.
  return monthGrid(month).filter(d => d >= from).map(d => ({ day: d, parts: PARTS.filter(p => !answers.has(key(me(), d, p)) && eventsOf(d, p).some(e => e.state !== 'geschrapt' && asksMember(self, e.asked))) })).filter(x => x.parts.length);
}
/** Bevestigen in sight (band leader, 20 Dec 2026): under the month, each open
 *  voorstel or optie from today that this person may confirm, one tap each. */
function drawConfirm() {
  const el = document.getElementById('plConfirm');
  if (!el) return;
  const from = today(), open = plan.events.filter(e => e.day >= from && e.day.slice(0, 7) === month && (e.state === 'voorstel' || e.state === 'optie') && mayManage(e) && deleting?.id !== e.id);
  el.hidden = !open.length;
  el.innerHTML = open.length ? `${icon('check')} <span class="plk">${tr('firstday.confirm')}</span> ${open.slice(0, 4).map(e => `<button class="sm pri" data-confirm-ev="${e.id}" aria-label="${esc(tr('firstday.confirmFor', { kind:eventName(e.kind), day:fmtDay(e.day) }))}" data-tip="${esc(`${eventName(e.kind)} (${eventState(e.state).toLowerCase()}): ${tr('firstday.go').toLowerCase()}`)}">${tr('agenda.confirm')} · ${esc(fmtDay(e.day, { weekday: 'short', day: 'numeric' }).replace('.', ''))}</button>`).join('')}${open.length > 4 ? ` <span class="small">+${open.length - 4}</span>` : ''}` : '';
}
/** The day sheet's Volgende (UX §4ad, *Kom je?*): the next day that still
 *  needs my answer, from this month's own answers or, past it, the server's
 *  list behind the badge (openAsks); after the last, the first left. */
function nextAskOf(d: string): { day: string; event?: number } | undefined {
  const here = askDays().filter(x => x.day !== d).map(x => ({ day: x.day }));
  const later = openAsks().filter(a => a.day.slice(0, 7) !== month && a.day !== d).map(a => ({ day: a.day, event: a.event }));
  const all = [...here, ...later].sort((a, b) => a.day.localeCompare(b.day));
  return nextAsk(all, d) ?? all[0];
}
/** Volgende: in this month the day opens on its Kom je?; another month loads first. */
async function goNextAsk(n: { day: string; event?: number }) {
  if (n.day.slice(0, 7) === month) { jumpToAsk(n.day); return }
  month = n.day.slice(0, 7);
  history.pushState(null, '', n.event ? eventPath(n.day, n.event) : `/planner/${month}`);
  await load(); drawAll(); jumpToAsk(n.day);
}
/** From the line to the answer: the day sheet open on the first part that asks. */
function jumpToAsk(d: string) {
  const part = askDays().find(x => x.day === d)?.parts[0];
  openDayPanel(d);
  if (matchMedia(DESK).matches) document.querySelector(`.pday[data-day="${d}"]`)?.scrollIntoView({ block: 'nearest' });
  // Kom je? on top is the answer, at every width (U87, U99a).
  const kom = $('inspB').querySelector<HTMLElement>(`.plkom[data-part="${part}"]`);
  if (kom) { kom.tabIndex = -1; kom.focus({ preventScroll: true }); return }
  const sec = part && $('inspB').querySelector<HTMLElement>(`.plpart[data-part="${part}"]`);
  if (sec) { sec.tabIndex = -1; sec.focus({ preventScroll: true }); if (part !== PARTS[0]) sec.scrollIntoView({ block: 'start' }) }
}
function notesHtml() {
  // One row per day part ("do 24 dec, avond: Noor kan, Finn kan niet"), newest first; four on a phone.
  const groups = [...unseen.reduce((m, c) => { const k = c.day + ' ' + c.part; m.set(k, [...(m.get(k) ?? []), c]); return m }, new Map<string, Change[]>()).values()];
  const shown = groups.slice(0, matchMedia(PHONE).matches ? 4 : 8), rest = groups.slice(shown.length).reduce((n, g) => n + g.length, 0);
  // One line above the grid ("9 wijzigingen · Gezien"); the list unfolds on
  // a tap. Open by default where there is room beside the grid.
  const open = chgOpen ?? matchMedia(DESK).matches;
  const faces = [...new Map(unseen.map(c => [c.member, { id: c.member, name: c.name }])).values()];
  const changes = unseen.length ? `<details class="plchg" role="status"${open ? ' open' : ''}><summary><span class="plchgs">${icon('bulb')} <b>${tn('firstday.changed', unseen.length)}</b> <span class="small plsince">${tr('firstday.since')}</span> ${avatarStack(faces, 18, 4)}</span><span class="sp"></span>
      <button class="sm" data-a="seen" data-tip="${esc(tr('firstday.clearMarks'))}">${tr('firstday.seen')}</button></summary>
    <ul>${shown.map(g => `<li><button class="sm" data-goday="${g[0].day}" data-tip="${esc(tr('firstday.openDay'))}">${avatarStack([...new Map(g.map(c => [c.member, { id: c.member, name: c.name }])).values()], 18, 3)} <b>${esc(fmtDay(g[0].day, { weekday: 'short', day: 'numeric', month: 'short' }))}, ${partName(g[0].part)}:</b> <span class="plcw">${esc(g.map(c => `${c.name} ${changeText(c)}`).join(', '))}</span> <span class="small">${esc(ago(nowMs() - g[0].at))}</span></button></li>`).join('')}</ul>
    ${rest ? `<p class="small">${tr('firstday.otherChanges', { changes:tn('firstday.changed', rest) })}</p>` : ''}</details>` : '';
  const n = plan.my_stale;
  const st = n ? `<div class="plstale"><span>${icon('warn')} ${tn('firstday.stale', n, { weeks:Math.round(plan.stale_days / 7) })}</span>
      <span class="row"><button data-a="confirmMonth" data-tip="${esc(tr('firstday.monthTip'))}">${tr('firstday.monthOnly')}</button></span></div>` : '';
  return changes + st;
}

/** The band's standing line-up (former Vereist and Vast together, K47 step 2). */
export async function openBandLineup(after?: () => void) {
  if (!plan.members.length) await load();
  const r = await editLineup({
    title: tr('firstday.fixedLine'), path: '/api/planner/lineup', slots: plan.lineup, players: lineupPlayers(plan.members), vocab: plan.role_vocab, instruments: plan.role_instruments,
    note: tr('firstday.fixedLineTip'),
  });
  if (!r) return;
  plan.lineup = r.lineup; plan.lineup_set = !!r.set;
  await load(); drawAll(); after?.();
}
/** One date's own line-up: a part left out, another player, an invaller of the band for that date. */
async function openEventLineup(e: Ev) {
  const r = await editLineup({
    title: `${uiText('uiAgenda.bezettingVoor')} ${fmtDay(e.day, { weekday: 'short', day: 'numeric', month: 'short' })}`, path: `/api/planner/events/${e.id}/lineup`,
    answer: answerOf(e.day,e.part), slots: e.lineup ?? plan.lineup, base: plan.lineup, own: e.lineup_own, players: lineupPlayers(plan.members), vocab: plan.role_vocab, instruments: plan.role_instruments,
    note: uiText(e.kind === 'optreden' ? 'uiAgenda.bezettingAlleenOptreden' : e.kind === 'studio' ? 'uiAgenda.bezettingAlleenStudio' : 'uiAgenda.bezettingAlleenRepetitie'),
  });
  if (!r) return;
  e.lineup = r.lineup; e.lineup_own = r.own;
  drawAll(); if (openDay) drawDay(); drawKom();
}

// ---------- month grid ----------
/** One day part in words: my answer, who can, the event (the cell's label; on a phone the day button reads both parts). */
function partWords(day: string, part: Part) {
  const c = cov(day, part), mine = answers.get(key(me(), day, part)), ev = eventsOf(day, part)[0];
  const chs = changesOf(day, part), isNew = chs.some(x => x.at > lastSeen), recent = chs.some(x => x.at > nowMs() - 3 * 864e5);
  const old = mine && stale(me(), day, part), who = c.by.kan as PMember[];
  const au = autos.get(key(me(), day, part)), isAuto = !!au?.auto;
  return `${tr('copy.availability', {part: parts()[part], answer: mine ? answerLabels()[mine] : tr('firstday.waitingReply')})}${isAuto ? ` (${tr('firstday.auto')}: ${busyText(au!.busy!)})` : ''}. ${tr('firstday.available', { n:c.can, total:c.total })}${who.length ? ` (${who.map(m => m.name).join(', ')})` : ''}${c.maybe ? `, ${c.maybe} ${tr('agenda.fxMaybe')}` : ''}${c.green ? ', ' + tr('firstday.full') : ''}${old ? '. ' + tr('firstday.due') : ''}${isNew ? '. ' + tr('firstday.sinceChange') : recent ? '. ' + tr('firstday.recent') : ''}${ev ? `. ${eventName(ev.kind)}${ev.start ? ' ' + ev.start : ''}${ev.state !== 'bevestigd' ? ' (' + eventState(ev.state).toLowerCase() + ')' : ''}` : ''}`;
}
/** A day part as the month and the list read it (G24): its appointment, who can,
 *  and where the relevance rule puts it (only the past by itself; the rest the filter). */
interface PInfo { day: string; part: Part; c: ReturnType<typeof cov>; ev?: Ev; evs: Ev[]; why: FadeWhy | null; state: PartState }
function info(day: string, part: Part, f: PlanFilter): PInfo {
  const evs = eventsOf(day, part), c = cov(day, part);
  const answered = plan.members.some(m => answers.has(key(m.id, day, part)));
  const why = fadeWhy(f, fMembers(), (id, d, p) => answerOf(d, p)(id), day, part);
  return { day, part, c, ev: evs[0], evs, why, state: partState({ day, today: today(), event: !!liveEvent(day, part), why, answered }) };
}
/** Why a part falls away by the filter (S61): short and whole in a desk cell
 *  ("Finn kan niet", "2 van 3", "geen drums"), the sentence in the list row and
 *  the cell's tooltip ("Geen drums: Finn kan niet"). */
function whyText(w: FadeWhy, full = false) {
  const said = whySaid(w, id => plan.members.find(m => m.id === id)?.name ?? '', xs => new Intl.ListFormat(locale(), { type: 'conjunction' }).format(xs));
  const [k, vars] = full ? said.full : said.short;
  return tr(k, vars);
}
/** A day part that is off in the filter as a whole folds into one line (S65),
 *  "Middagen staan uit in je filter", which opens the filter bar to switch it back on. */
/** The fold's head counts what the member sees in it (S70): "middagen uit · 29 avonden". */
function fadedSub(faded: PInfo[]) {
  const h = fadedHead(faded);
  return [...h.off.map(p => tr(p === 'middag' ? 'plf.offAftShort' : 'plf.offEveShort')),
    !h.n ? '' : h.part === 'middag' ? tn('plf.nAft', h.n) : h.part === 'avond' ? tn('plf.nEve', h.n) : tn('plf.nParts', h.n), tr('plf.fadedSub')].filter(Boolean).map(esc).join(' · ');
}
function offRows(faded: PInfo[]) {
  return PARTS.filter(p => faded.some(x => x.part === p && x.why!.kind === 'part')).map(p => `<button type="button" class="plfrow plfoff" data-a="filteropen" data-offpart="${p}"><span class="r">${tr(p === 'middag' ? 'plf.offAft' : 'plf.offEve')}</span><span class="go">${tr('plf.changeFilter')} ${icon('right')}</span></button>`).join('');
}
/** Faces of who can, then who cannot (grey, a red ×), up to five; more as +n. */
function cellFaces(c: PInfo['c'], size: number) {
  const can = c.by.kan as PMember[], no = c.by.niet as PMember[], all = [...can.map(m => ({ m, no: false })), ...no.map(m => ({ m, no: true }))];
  if (!all.length) return '';
  const shown = all.length > 5 ? all.slice(0, 4) : all, rest = all.length - shown.length;
  return `<span class="plcf" aria-hidden="true">${shown.map(x => x.no ? `<span class="plno">${avatar(x.m, size)}<span class="plx">${icon('x')}</span></span>` : avatar(x.m, size)).join('')}${rest ? `<span class="av more" style="--s:${size}px">+${rest}</span>` : ''}</span>`;
}
function partCell(i: PInfo) {
  const { day, part, c, ev, evs, why, state } = i, mine = answers.get(key(me(), day, part));
  const chs = changesOf(day, part), isNew = chs.some(x => x.at > lastSeen), recent = chs.some(x => x.at > nowMs() - 3 * 864e5);
  const old = mine && stale(me(), day, part), au = autos.get(key(me(), day, part));
  const label = `${partWords(day, part)}${why ? `. ${tr('plf.faded')}: ${whyText(why, true)}` : ''}. ${!flips(day) ? tr('firstday.tapDay') : mouse() ? tr('firstday.click') : tr('firstday.tap')}`;
  const counted = c.can > 0 || c.maybe > 0;
  const green = c.green && state !== 'fade';
  // On a phone the part is a bar inside the day's one target: out of the tab
  // order, its words read on the day button instead (U87).
  const phone = phoneWidth();
  const lv = green ? 1 : c.level;
  const short = part === 'middag' ? tr('firstday.aft') : tr('firstday.eve');
  const evb = ev ? `<span class="evb">${ev.state !== 'bevestigd' ? `<i>${esc(eventState(ev.state))}</i> ` : ''}${esc(eventName(ev.kind))}${ev.start ? ` <span>${esc(ev.start)}</span>` : ''}${ev.programme ? ' · ' + esc(tr('prog.word')) : ev.mediated ? ' · bemiddeling' : ''}${evs.length > 1 ? ` <span>+${evs.length - 1}</span>` : ''}</span>` : '';
  const cnt = counted ? `<span class="cnt${green || (c.by.kan.length + c.by.niet.length) > 5 ? ' show' : ''}">${c.can ? `${c.can}/${c.total}` : ''}${c.maybe ? ` <span>${c.can ? '+' : ''}${c.maybe}?</span>` : ''}</span>` : '';
  // A part that is off as a whole shows only the dashed fade (S65): the filter's
  // summary and the fold's one line say it once, not in every cell of the month.
  const body = state === 'fade' ? (why!.kind === 'part' ? '' : `<span class="why">${esc(whyText(why!))}</span>`) : `${cellFaces(c, 19)}${cnt}`;
  return `<button class="pp s-${state}${green ? ' ok' : ''}${counted ? '' : ' quiet'}${ev ? ' has-ev ev-' + ev.kind + ' st-' + ev.state : ''}${old ? ' stale' : ''}${isNew ? ' new' : recent ? ' chg' : ''}" data-part="${part}" data-mine="${mine ?? ''}" style="--lv:${Math.round(lv * 100)}%"${state === 'fade' && !phone ? ` data-tip="${esc(whyText(why, true))}"` : ''} ${phone ? 'tabindex="-1" aria-hidden="true"' : `aria-label="${esc(label)}"`}>
    <span class="pl">${esc(short)}</span>${mine ? `<span class="me a-${mine}${au?.auto ? ' auto' : ''}" aria-hidden="true">${icon(ANSWER_IC[mine])}</span>` : ''}${evb}${body}</button>`;
}
/** A part flips my answer with one tap (S74) where it is a button of its own:
 *  from 701 px, for a member of a band that can be written, on a day not past. */
const flips = (day: string) => !phoneWidth() && day >= today() && bandWritable() && plan.members.some(m => m.id === me());
/** One day: the whole cell is the target (G24): the date button covers it, the
 *  parts sit on top and open the day on their part. A past day keeps only its number. */
function dayCell(d: string, f: PlanFilter) {
  const t = today(), past = d < t, phone = phoneWidth();
  const ps = past ? [] : PARTS.map(p => info(d, p, f));
  const best = bestCan(ps.map(x => ({ can: x.c.can, passes: x.state !== 'fade' })));
  const nope = ps.some(x => x.state !== 'fade' && x.c.by.niet.length);
  const words = past ? tr('plf.past') : phone ? PARTS.map(p => partWords(d, p)).join('. ') + '. ' + tr('firstday.tapDay') : tr('firstday.details');
  return `<div class="pday${d.slice(0, 7) !== month ? ' out' : ''}${d === t ? ' today' : ''}${past ? ' past' : ''}${d === openDay ? ' sel' : ''}" data-day="${d}">
    <button class="dn" data-a="day"${d === t ? ' data-tour="calendar"' : ''} aria-label="${esc(fmtDay(d))}: ${esc(words)}" data-tip="${esc(tr('firstday.tip'))} ${mouse() ? tr('firstday.rightClick') : tr('firstday.close')}"><span class="dnn">${+d.slice(8)}</span><span class="dno" aria-hidden="true"><span class="dnot">${tr('plf.open')}</span>${icon('right')}</span></button>
    ${ps.map(partCell).join('')}${past ? '' : `<span class="kc" aria-hidden="true">${best && ps[0] ? `${best}/${ps[0].c.total}` : ''}</span>`}${nope ? `<span class="nd" aria-hidden="true"></span>` : ''}</div>`;
}
function drawGrid() {
  $('vPlan').classList.toggle('plwkmode', !!week);
  $('plGrid').classList.toggle('plweekv', !!week);
  if (week) { drawWeek(); return }
  const days = monthGrid(month), f = currentFilter();
  // Keep the keyboard on the cell it was on: a tap redraws the grid.
  const had = document.activeElement?.closest<HTMLElement>('#plGrid .pp, #plGrid .dn');
  const back = had ? `.pday[data-day="${had.closest<HTMLElement>('[data-day]')!.dataset.day}"] ${had.matches('.pp') ? `.pp[data-part="${had.dataset.part}"]` : '.dn'}` : '';
  // Every date keeps its cell (S74): a past day stays in place, greyed and hatched.
  const heads = days.slice(0, 7).map(d => `<div class="pwd">${esc(fmtDay(d, { weekday: 'short' }))}</div>`).join('');
  $('plGrid').innerHTML = heads + days.map(d => dayCell(d, f)).join('');
  markRecordingDays($('plGrid'));
  drawConfirm(); drawLegend(f); drawList(f);
  if (back) $('plGrid').querySelector<HTMLElement>(back)?.focus({ preventScroll: true });
}
// ---------- Agenda → Week (S79) ----------
/** Seven days, Monday first: side by side at a desk, a list on a phone. A week
 *  has fewer dates than the month, so each day part shows more: the faces with
 *  names by answer, its appointments whole, the filter's fade in place, and my
 *  own answer as one button that flips it (S74's flip, with Ongedaan maken). */
function drawWeek() {
  const g = $('plGrid'), t = today(), f = currentFilter();
  // Keep the keyboard where it was: a flip redraws the week.
  const had = document.activeElement?.closest<HTMLElement>('#plGrid :is([data-a=flip],[data-a=day],[data-face])');
  const at = had?.closest<HTMLElement>('[data-day]')?.dataset.day, part = had?.closest<HTMLElement>('[data-part]')?.dataset.part;
  const back = had && at ? `.plwd[data-day="${at}"] ${had.dataset.a === 'day' ? '.plwdn' : `.plwp[data-part="${part}"] ${had.dataset.face ? `[data-face="${had.dataset.face}"]` : '[data-a=flip]'}`}` : '';
  g.innerHTML = `<ol class="plwk" aria-label="${esc(weekTitle(week))}">${weekDays(week).map(d => weekDay(d, t, f)).join('')}</ol>`;
  drawConfirm();
  if (back) g.querySelector<HTMLElement>(back)?.focus({ preventScroll: true });
}
function weekDay(d: string, t: string, f: PlanFilter) {
  const past = d < t;
  return `<li class="plwd${d === t ? ' today' : ''}${past ? ' past' : ''}${d === openDay ? ' sel' : ''}" data-day="${d}">
    <button type="button" class="plwdn" data-a="day" aria-label="${esc(fmtDay(d))}: ${esc(tr('firstday.details'))}" data-tip="${esc(tr('firstday.openDay'))}"><b>${esc(fmtDay(d, { weekday: 'short' }).replace('.', ''))}</b><span>${esc(fmtDay(d, { day: 'numeric', month: 'short' }))}</span>${d === t ? `<span class="plwtoday">${tr('agenda.today')}</span>` : ''}<span class="plwgo" aria-hidden="true">${icon('right')}</span></button>
    ${PARTS.map(p => weekPart(info(d, p, f), past)).join('')}</li>`;
}
/** My answer flips here on a day still to come, as a member of a band that can be written (as the month's flips, at every width). */
const weekFlips = (day: string) => day >= today() && bandWritable() && plan.members.some(m => m.id === me());
function weekPart(i: PInfo, past: boolean) {
  const { day, part, c, evs, why, state } = i, k = key(me(), day, part), mine = answers.get(k);
  const member = plan.members.some(m => m.id === me()), live = !!liveEvent(day, part);
  const ask = !past && member && !mine && live && soleLid(plan.members) !== me();
  const everyone = plan.members.length > 0 && c.by.kan.length === plan.members.length;
  const evHtml = evs.map(e => `<a class="pltag ev plwev ev-${e.kind} st-${e.state}" href="${afspraakPath(e.id)}">${esc(eventName(e.kind))}${e.start ? ` <span>${esc(e.start)}</span>` : ''}${e.state !== 'bevestigd' ? ` · ${esc(eventState(e.state).toLowerCase())}` : ''}</a>${e.place && e.state !== 'geschrapt' ? `<span class="small plwplace">${esc(e.place)}</span>` : ''}`).join('');
  const tag = state === 'fade' ? '' : everyone ? `<span class="pltag ok">${tr('plf.everyone')}</span>` : c.green ? `<span class="pltag ok">${tr('plf.complete')}</span>` : '';
  const word = faceWords()[mine ?? 'geen'], tip = mouse() ? tr('firstday.click') : tr('firstday.tap');
  const me1 = !member ? '' : !past && weekFlips(day)
    ? `<button type="button" class="plwme a-${mine ?? 'geen'}${ask ? ' asks' : ''}${autos.get(k)?.auto ? ' auto' : ''}" data-a="flip" data-mine="${mine ?? ''}" aria-label="${esc(`${fmtDay(day)}, ${partName(part).toLowerCase()}: ${tr('onehome.you', { answer: word })}. ${tip}`)}" data-tip="${esc(tip)}">${icon(ANSWER_IC[mine ?? 'geen'])}<span>${esc(tr('onehome.you', { answer: word }))}</span></button>`
    : mine ? `<p class="plwme ro a-${mine}">${icon(ANSWER_IC[mine])}<span>${esc(tr('onehome.you', { answer: word }))}</span></p>` : '';
  // Who said what, by answer. Who has not answered shows by face only where an
  // appointment waits for them (someone to remind or fill in for); elsewhere a count.
  const fs = past ? [] : facesOf(plan.members, answerOf(day, part)).filter(x => x.member.id !== me() || x.answer !== 'geen');
  const groups = (['kan', 'misschien', 'niet', 'geen'] as FaceAnswer[]).map(a => {
    const xs = fs.filter(x => x.answer === a);
    if (!xs.length) return '';
    const head = `<span class="plwgh small">${esc(faceWords()[a])} · ${xs.length}</span>`;
    if (a === 'geen' && !live) return `<div class="plwg" data-g="geen">${head}</div>`;
    return `<div class="plwg" data-g="${a}">${head}<div class="plwfs">${xs.map(x => faceHtml(day, part, x.member, x.answer)).join('')}</div></div>`;
  }).join('');
  const reason = state === 'fade' && why && why.kind !== 'part' ? `<p class="plwhy small">${esc(whyText(why, true))}</p>` : '';
  return `<div class="plwp s-${state}${c.green && state !== 'fade' ? ' ok' : ''}${evs.length ? ' has-ev' : ''}" data-part="${part}"${state === 'fade' && why ? ` data-tip="${esc(whyText(why, true))}"` : ''}>
    <div class="plwph"><span class="plwpn">${esc(parts()[part])}</span>${evHtml}${tag}</div>${reason}
    ${ask ? `<p class="plask2 small">${icon('open')} ${tr('plf.askEvent')}</p>` : ''}${me1}${groups}</div>`;
}
/** A tap in the week: my answer flips (with Ongedaan maken), a face fills in for
 *  or reminds that bandmate, the date opens the day; an appointment is a link. */
function weekClick(t: HTMLElement, day: string) {
  if (t.closest('a[href]')) return;
  const part = t.closest<HTMLElement>('[data-part]')?.dataset.part as Part | undefined;
  if (t.closest('[data-a=flip]') && part && weekFlips(day)) { void answerUndo(day, [part], nextAnswer(answers.get(key(me(), day, part)))); return }
  const face = t.closest<HTMLElement>('[data-face]');
  if (face && part) { const id = +face.dataset.face!; if (mayAnswerFor(id, day, part)) answerForMenu(face, day, part, id); else faceMenu(face, day, part, id); return }
  if (t.closest('[data-a=day]')) { openDayPanel(day); if (part) showPart(part) }
}
function goWeek(mon: string) {
  week = mon; month = mon.slice(0, 7);
  history.pushState(null, '', `/planner/week/${mon}`);
  closeInspector();
  drawAll();
  load().then(drawAll);
}
// ---------- the list beside the month (G24) ----------
const foldOpen = new Set<string>();
/** M77: the rows by most can (the setting, default) or by date. While I answer
 *  in the list the order holds (rows never jump away under the finger) until
 *  the month, the filter or the order changes, or the Agenda opens again. */
const byMostCan = () => settings.planSort !== 'date';
let listOrder: string[] = [];
let listHold = '';
const rowKey = (x: { day: string; part: Part }) => `${x.day} ${x.part}`;
const tallyOfInfo = (x: PInfo) => ({ kan: x.c.can, misschien: x.c.maybe, niet: x.c.no, open: x.c.open });
function rankedRows(rows: PInfo[], sig: string): PInfo[] {
  if (!byMostCan()) { listHold = ''; listOrder = []; return rows }
  let out = rankDates(rows, tallyOfInfo);
  if (listHold === sig) { const at = new Map(listOrder.map((k, i) => [k, i])); out = out.map((x, i) => ({ x, i, at: at.get(rowKey(x)) ?? listOrder.length + i })).sort((a, b) => a.at - b.at).map(r => r.x) }
  else listHold = '';
  listOrder = out.map(rowKey);
  return out;
}
const listSig = (f: PlanFilter) => `${month} ${JSON.stringify(f)}`;
/** Volgorde: Meeste kunnen · Op datum, beside the list's heading. */
const sortSwitch = () => `<div class="seg plsort" role="group" aria-label="${esc(tr('plf.sort'))}">${(['most', 'date'] as const).map(k => `<button type="button" data-plsort="${k}" aria-pressed="${byMostCan() === (k === 'most')}">${tr(k === 'most' ? 'plf.sortMost' : 'plf.sortDate')}</button>`).join('')}</div>`;
/** Afspraken, then what was answered (or what fits the filter), then the folds:
 *  nobody answered yet, and what the filter leaves out. Each row shows every
 *  member's face, name and word, and my own three labelled buttons. */
function drawList(f = currentFilter()) {
  const el = document.getElementById('plList');
  if (!el) return;
  if (!app.me || !plan.members.length || week) { el.innerHTML = ''; return }
  const t = today(), on = filterActive(f);
  const had = document.activeElement?.closest<HTMLElement>('#plList [data-ans], #plList [data-face], #plList summary, #plList [data-a=day]');
  const row = had?.closest<HTMLElement>('[data-day][data-part]');
  const back = had && row ? `[data-day="${row.dataset.day}"][data-part="${row.dataset.part}"] ${had.dataset.ans !== undefined ? `[data-ans="${had.dataset.ans}"]` : had.dataset.face ? `[data-face="${had.dataset.face}"]` : ''}`.trim() : had?.matches('summary') ? `details[data-fold="${had.closest<HTMLElement>('details')!.dataset.fold}"] summary` : '';
  const days = monthGrid(month).filter(d => d.slice(0, 7) === month);
  if (days[days.length - 1] < t) {
    el.innerHTML = `<p class="small plempty">${tr('plf.pastMonth')} <a href="/agenda/geweest">${tr('agenda.past')} ${icon('right')}</a></p>`;
    return;
  }
  const l = listOf(days.filter(d => d >= t).flatMap(d => PARTS.map(p => info(d, p, f))));
  const rows = rankedRows(l.rows, listSig(f));
  const fold = (k: string, head: string, sub: string, rows: string) => `<details class="plfold" data-fold="${k}"${foldOpen.has(k) ? ' open' : ''}><summary><b>${head}</b> <span class="small">${sub}</span></summary><div class="plfrows">${rows}</div></details>`;
  const frow = (x: PInfo, what: string, go: string) => `<button type="button" class="plfrow" data-a="day" data-day="${x.day}" data-part="${x.part}"><span class="d">${esc(rowDate(x.day, x.part))}</span><span class="r">${what}</span><span class="go">${go} ${icon('right')}</span></button>`;
  const who = forMember();
  const strip = who ? `<div class="plforstrip" role="status"><span>${icon('pencil')} ${esc(tr('agenda.fillingFor', { name: who.name }))}</span><button type="button" class="sm" data-a="fordone">${tr('agenda.fillDone')}</button></div>` : '';
  el.innerHTML = `${strip}<h2 class="plh">${tr('plf.events')} <span class="small">${tr('plf.eventsSub')}</span></h2>
    ${l.events.map(rowHtml).join('') || `<p class="small plempty">${tr('plf.noEvents')}</p>`}
    <div class="plhrow"><h2 class="plh">${on ? tr('plf.fits') : tr('plf.answered')} <span class="small">${esc(tn('plf.nParts', l.rows.length))}${on ? '' : ' ' + tr('plf.withAnswers')}</span></h2>${l.rows.length > 1 ? sortSwitch() : ''}</div>
    ${rows.map(rowHtml).join('') || `<p class="small plempty">${on ? tr('plf.noneFit') : tr('plf.noneAnswered')}</p>`}
    ${l.none.length ? fold('none', tr('plf.none'), esc(tn('plf.nParts', l.none.length)), l.none.map(x => frow(x, tr('plf.noneRow'), tr('plf.fillIn'))).join('')) : ''}
    ${on && l.faded.length ? fold('faded', tr('plf.faded'), fadedSub(l.faded), offRows(l.faded) + l.faded.filter(x => x.why!.kind !== 'part').map(x => frow(x, esc(whyText(x.why!, true)), tr('plf.view'))).join('')) : ''}`;
  if (back) el.querySelector<HTMLElement>(back)?.focus({ preventScroll: true });
}
const rowDate = (day: string, part: Part) => `${fmtDay(day, { weekday: 'short', day: 'numeric', month: 'short' }).replace('.', '')} · ${partName(part).toLowerCase()}`;
/** Words under a face: what they said, or "nog niet". */
const faceWords = (): Record<FaceAnswer, string> => ({ kan: tr('firstday.can'), misschien: tr('agenda.fxMaybe'), niet: tr('agenda.fxNo'), geen: tr('plf.notYet') });
/** May I nudge who has not answered this part (the day sheet's Herinner)? */
function remindable(day: string, part: Part) {
  const e = liveEvent(day, part);
  return !!e && mayRemind(e, { manage: mayManage(e), today: today(), clock: clock(), firstLive: eventsOf(day, part).find(x => x.state !== 'geschrapt')?.id });
}
function faceHtml(day: string, part: Part, m: PMember, a: FaceAnswer) {
  const k = key(m.id, day, part), via = vias.get(k), mine = m.id === me();
  const fill = !mine && mayAnswerFor(m.id, day, part), nudge = !mine && a === 'geen' && remindable(day, part);
  const tag = fill || nudge ? `button type="button" data-face="${m.id}" aria-haspopup="menu" aria-label="${esc(fill ? tr('avfor.fillFor', { name: m.name }) : `${m.name}: ${tr('firstday.remind')}`)}"` : 'span';
  const pic = a === 'geen' ? `<span class="av plopen" aria-hidden="true" style="--s:30px">${esc(initials(m.name))}</span>` : avatar(m, 30);
  const name = mine ? tr('plf.you') : m.name;
  return `<${tag} class="plf f-${a}${autos.get(k)?.auto ? ' isauto' : ''}"><span class="plfp">${pic}${a !== 'geen' ? `<span class="plbd b-${a}">${icon(ANSWER_IC[a])}</span>` : ''}</span><span class="plnm">${esc(name)}</span><span class="w${via && a !== 'geen' ? ' via' : ''}">${esc(via && a !== 'geen' ? tr('avfor.via', { name: via }) : faceWords()[a])}</span></${tag === 'span' ? 'span' : 'button'}>`;
}
function rowHtml(i: PInfo) {
  const { day, part, c } = i, e = liveEvent(day, part), mine = answers.get(key(me(), day, part));
  const self = plan.members.find(m => m.id === me()), member = !!self;
  // Asked: a lid, or an invaller for a date that asks them (store askedRule, G26 Q4); they may still answer.
  const ask = member && !mine && soleLid(plan.members) !== me() && (e ? asksMember(self, e.asked) : self!.tier !== 'invaller');
  const everyone = plan.members.length > 0 && c.by.kan.length === plan.members.length;
  const no = (c.by.niet as PMember[]).map(m => m.id === me() ? tr('firstday.youName') : m.name);
  const tags = [
    e ? `<span class="pltag ev ev-${e.kind} st-${e.state}">${esc(eventName(e.kind))}${e.start ? ' ' + esc(e.start) : ''}${e.state !== 'bevestigd' ? ' · ' + esc(eventState(e.state).toLowerCase()) : ''}</span>${e.place ? `<span class="small plplace">${esc(e.place)}</span>` : ''}` : '',
    everyone ? `<span class="pltag ok">${tr('plf.everyone')}</span>` : c.green ? `<span class="pltag ok">${tr('plf.complete')}</span>` : '',
    no.length ? `<span class="pltag no">${icon('x')} ${esc(tr('plf.cant', { names: no.join(', ') }))}</span>` : '',
  ].join('');
  const faces = facesOf(plan.members, answerOf(day, part)).map(x => faceHtml(day, part, x.member, x.answer)).join('');
  const who = forMember(), theirs = who ? answers.get(key(who.id, day, part)) : mine;
  const label = who ? `${fmtDay(day)}, ${tr('avfor.fillFor', { name: who.name })}` : `${fmtDay(day)}, ${tr('firstday.yourReply', { part: partName(part).toLowerCase() })}`;
  const buttons = `<div class="plkans plans" role="group" aria-label="${esc(label)}"${who ? ` data-for="${who.id}"` : ''}>${(['kan', 'misschien', 'niet'] as Answer[]).map(a => `<button type="button" class="${theirs === a ? 'on' : ''}" data-ans="${a}" aria-pressed="${theirs === a}"${theirs === a ? ` data-tip="${esc(tr('firstday.tapClear'))}"` : ''}>${icon(ANSWER_IC[a])} ${answerLabels()[a]}</button>`).join('')}</div>`;
  // Their own word wins: where they answered themselves, it reads "Noor zelf: kan" and takes no tap.
  const btns = who ? (mayAnswerFor(who.id, day, part) ? buttons : `<p class="plself small">${esc(tr('agenda.ownAnswer', { name: who.name }))} <b>${esc(theirs ? answerLabels()[theirs].toLowerCase() : tr('plf.notYet'))}</b></p>`) : member ? buttons : '';
  return `<article class="plrow${ask && !who ? ' asks' : ''}${e ? ' isev' : ''}" data-day="${day}" data-part="${part}">
    <div class="plrh"><button type="button" class="pld" data-a="day" data-tip="${esc(tr('firstday.openDay'))}">${esc(rowDate(day, part))}</button>${tags}<span class="plst2 small">${everyone ? '' : esc([tr('plf.ofCan', { n: c.can, total: c.total }), ...countsSaid({ kan: c.can, misschien: c.maybe, niet: 0, open: c.open }).slice(1).map(([k, v]) => tr(k, v))].join(' · '))}</span></div>
    ${ask && !who ? `<p class="plask2 small">${icon('open')} ${e ? tr('plf.askEvent') : tr('plf.askMissing')}</p>` : ''}
    <div class="plfaces2">${faces}</div>${btns}</article>`;
}
/** The bandmate the list fills in for, while they are still in the band and I am a lid. */
function forMember() {
  const m = forWho && tier() === 'lid' ? plan.members.find(x => x.id === forWho && x.id !== me()) : undefined;
  if (!m) forWho = 0;
  return m;
}
/** Invullen voor Noor: the list's buttons become hers until Klaar; the keyboard stays on the row it came from. */
function fillFor(id: number, day: string, part: Part) {
  forWho = id;
  drawList();
  const at = document.querySelector<HTMLElement>(`#plList .plrow[data-day="${day}"][data-part="${part}"] .plans [data-ans]`) ?? document.querySelector<HTMLElement>('#plList .plforstrip button');
  at?.focus({ preventScroll: true });
  at?.closest('.plrow')?.scrollIntoView({ block: 'nearest' });
}
/** A face in a row: Invullen voor them (a lid, E12; G23's mode, entered from the face), and Herinner where the day sheet offers it. */
function faceMenu(at: HTMLElement, day: string, part: Part, id: number) {
  const m = plan.members.find(x => x.id === id);
  if (!m) return;
  const items: CtxItem[] = [];
  if (mayAnswerFor(id, day, part)) items.push({ label: tr('avfor.fillFor', { name: m.name }), icon: 'edit', run: () => fillFor(id, day, part) });
  const e = liveEvent(day, part);
  if (e && !answers.has(key(id, day, part)) && remindable(day, part)) {
    if (items.length) items.push('-');
    items.push({ label: tr('firstday.remind'), hint: tr('firstday.remindTip'), icon: 'bell', run: () => void sendReminder(document.createElement('button'), { event: e.id, day, part }) });
  }
  if (items.length) menu(at, items, tr('avfor.fillFor', { name: m.name }), 'start', { sheet: true });
}
/** Six marks under the month: compleet, an appointment, kan niet, the filter's fade (only while set), kan, no answer. */
function drawLegend(f: PlanFilter) {
  const el = document.querySelector<HTMLElement>('#plLegend .plchips');
  if (!el) return;
  el.innerHTML = `<span><span class="lg ok"></span>${tr('firstday.full')}</span><span><span class="lg ev"></span>${tr('plf.lgEvent')}</span><span><span class="plno lgf">${avatar({ id: 0, name: '' }, 14)}<span class="plx">${icon('x')}</span></span>${tr('agenda.fxNo')}</span>${filterActive(f) ? `<span><span class="lg fade"></span>${tr('plf.lgFade')}</span>` : ''}<span>${avatar({ id: 0, name: '' }, 14)}${tr('firstday.can')}</span><span><span class="av plopen" style="--s:14px"></span>${tr('firstday.waitingReply')}</span>`;
}
/** Arrow keys move between day parts like the grid reads: left and right a
 *  day, up and down a part (avond above the next week's middag). Space or
 *  Enter on a part opens the day there (it is a button; it never answers). */
function gridKey(e: KeyboardEvent) {
  const pp = (e.target as HTMLElement).closest<HTMLElement>('.pp');
  if (!pp || e.altKey || e.ctrlKey || e.metaKey) return;
  const step: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
  const s = step[e.key];
  if (!s) return;
  e.preventDefault();
  const days = monthGrid(month), day = pp.closest<HTMLElement>('[data-day]')!.dataset.day!;
  // Number the parts row by row: a week row has middag then avond.
  let i = days.indexOf(day), p = PARTS.indexOf(pp.dataset.part as Part);
  i += s[0];
  if (s[1]) { p += s[1]; if (p < 0) { p = PARTS.length - 1; i -= 7 } else if (p >= PARTS.length) { p = 0; i += 7 } }
  const to = days[i];
  if (to) $('plGrid').querySelector<HTMLElement>(`.pday[data-day="${to}"] .pp[data-part="${PARTS[p]}"]`)?.focus();
}

// ---------- inspector: one day ----------
function ageLabel(sec: number) {
  const d = Math.max(0, Math.floor(sec / 86400));
  if (d < 14) return tn('firstday.timeDays', d);
  if (d < 63) return tr('firstday.timeWeeks', { n:Math.floor(d / 7) });
  return tn('firstday.timeMonths', Math.floor(d / 30));
}

function staleNote(id: number, day: string, part: Part) {
  if (!stale(id, day, part)) {
    // A dated answer never ages (M22); the regelaar only sees how old it is.
    const c = confirmedAt(id, day, part), age = c === undefined ? 0 : nowMs() / 1000 - c;
    return answers.has(key(id, day, part)) && day >= today() && age > plan.stale_days * 86400 ? ` <span class="small plage">${esc(tr('firstday.answeredAgo', { age:ageLabel(age) }))}</span>` : '';
  }
  const a = answers.get(key(id, day, part))!;
  return ` <span class="plold">${a === 'kan' ? tr('firstday.can') + ', ' : ''}${esc(tr('firstday.staleName', { age:ageLabel(nowMs() / 1000 - confirmedAt(id, day, part)!) }))}</span>`;
}
/** Automatic (from another band) or given by hand despite a booking elsewhere. */
function autoNote(id: number, day: string, part: Part) {
  const a = autos.get(key(id, day, part));
  if (!a?.busy?.length) return '';
  return a.auto
    ? ` <span class="plauto" data-tip="${esc(tr('firstday.autoHint'))}"><span class="plsrc">${icon('auto')} ${tr('firstday.auto')}</span> ${busyHtml(a.busy)}</span>`
    : ` <span class="plauto ov" data-tip="${esc(tr('firstday.manualHint'))}"><span class="plsrc">${icon('pencil')} ${tr('firstday.manual')}</span> ${tr('firstday.despite')} ${busyHtml(a.busy).replace(tr('firstday.busy'), tr('firstday.busyLow'))}</span>`;
}
function names(ms: QMember[], day: string, part: Part, forOn = false) {
  // The name on one line; a note (Bezet bij <band> (optie), not confirmed) on one line under it (U59).
  return ms.length ? ms.map(m => {
    const exception = plan.availability.some(a => a.member === m.id && a.day === day && a.part === part && a.exception);
    const sub = staleNote(m.id, day, part) + autoNote(m.id, day, part) + viaNote(m.id, day, part) + (exception ? ' ' + tr('agenda.exception') : '');
    const tag = forOn && mayAnswerFor(m.id, day, part) ? `button type="button" data-for="${m.id}" aria-label="${esc(tr('avfor.fillFor', { name: m.name }))}"` : 'span';
    return `<${tag} class="pname${tag !== 'span' ? ' plfor' : ''}${autos.get(key(m.id, day, part))?.auto ? ' isauto' : ''}${sub ? ' hassub' : ''}">${avatar(m, 20)}<span class="pnm">${esc(m.name)}${m.id === me() ? ` (${tr('firstday.youName')})` : ''}${m.roles.length ? ` <span class="small">${esc(m.roles.join(', '))}</span>` : ''}</span>${sub ? `<span class="plsub" title="${sub.replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim()}">${sub.trim()}</span>` : ''}</${tag === 'span' ? 'span' : 'button'}>`;
  }).join('') : `<span class="small">${tr('firstday.nobodyHere')}</span>`;
}
/** "via Sam": a bandmate filled this answer in (E12). */
function viaNote(id: number, day: string, part: Part) {
  const by = vias.get(key(id, day, part));
  return by ? ` <span class="plvia">${icon('people')} ${esc(tr('avfor.via', { name: by }))}</span>` : '';
}
/** Voor een bandgenoot invullen (E12, UX §4ay): a lid fills in what another
 *  lid or invaller said elsewhere, on any day part from today on (G23: also
 *  a round of open dates without an appointment), unless that member answered
 *  themselves (their own answer always wins; store.SetAvailabilityFor). */
function mayAnswerFor(id: number, day: string, part: Part) {
  if (tier() !== 'lid' || id === me() || day < today() || !plan.members.some(m => m.id === id)) return false;
  const k = key(id, day, part);
  // A standing weekly answer is a default, not their word for this date (leader, 22 Dec 2026).
  return !answers.has(k) || vias.has(k) || plan.availability.some(a => a.member === id && a.day === day && a.part === part && a.weekly && !a.auto);
}
/** The answers a lid can record for a bandmate, as a short sheet: "Wat zei Noor?" */
function answerForMenu(at: HTMLElement, day: string, part: Part, id: number) {
  const m = plan.members.find(x => x.id === id);
  if (!m) return;
  const now = answers.get(key(id, day, part));
  const items: CtxItem[] = [{ label: tr('avfor.head', { name: m.name }) },
    ...(['kan', 'misschien', 'niet'] as Answer[]).map((a): CtxItem => ({ label: answerLabels()[a], icon: ANSWER_IC[a], on: now === a, run: () => void answerFor(day, part, m, a) }))];
  if (now && vias.has(key(id, day, part))) items.push({ label: tr('avfor.clear'), icon: 'x', run: () => void answerFor(day, part, m, undefined) });
  menu(at, items, tr('avfor.fillFor', { name: m.name }), 'start', { sheet: true });
}
async function answerFor(day: string, part: Part, m: PMember, a: Answer | undefined, undoing = false) {
  // What Ongedaan maken puts back: the earlier via answer; else clearing (a standing weekly answer returns).
  const k = key(m.id, day, part), back = vias.has(k) ? answers.get(k) : undefined;
  const r = await api('PUT', '/api/planner/availability', { day, part, answer: a ?? null, for: m.id }, true);
  if (r.status === 409) toast(tr('avfor.own', { name: m.name }), 5000, 'shake');
  else if (!r.ok) toast(tr('avfor.failed'), 5000, 'shake');
  else if (!undoing) undoToast(`${fmtDay(day, { weekday: 'short', day: 'numeric', month: 'short' })} · ${partName(part).toLowerCase()}: ${a ? tr('avfor.saved', { name: m.name, answer: answerLabels()[a].toLowerCase() }) : tr('avfor.cleared', { name: m.name })}`, () => answerFor(day, part, m, back, true));
  await load(); drawAll(); refreshBadge();
  if (komHost?.isConnected) drawKom();
  const onPage = komHost?.isConnected && komHost.closest('.view.active') ? komHost : null;
  (onPage ?? document).querySelector<HTMLElement>(onPage ? `[data-for="${m.id}"]` : `#inspB .plpart[data-part="${part}"] [data-for="${m.id}"]`)?.focus({ preventScroll: true });
}
/** My own answer was filled in by a bandmate: say who, and Klopt makes it mine. */
function viaMine(day: string, part: Part, cls: string) {
  const by = vias.get(key(me(), day, part)), mine = answers.get(key(me(), day, part));
  if (!by || !mine) return '';
  return `<p class="small ${cls}"><span>${icon('people')} ${esc(tr('avfor.mine', { name: by }))} ${esc(tr('avfor.mineHint'))}</span> <button type="button" class="sm" data-viaok="${part}" data-ans-of="${mine}">${icon('check')} ${tr('avfor.confirm')}</button></p>`;
}
/** "Leren voor dit optreden · 2 te gaan": my leerlijst's songs for this
 *  event (the list was made for it) or in its setlist, to Mijn leerlijst. */
function learnLine(e: Ev) {
  if (!learn?.items.length || e.state === 'geschrapt') return '';
  const set = new Set((setlists.find(s => s.id === e.setlist)?.items ?? []).map(i => i.song).filter(Boolean));
  const mine = learn.event === e.id ? learn.items : learn.items.filter(i => set.has(i.song));
  if (!mine.length) return '';
  const todo = mine.filter(i => !i.done).length;
  return `<a class="small pllearn" href="${e.setlist ? `/oefenen?voor=setlist:${e.setlist}&amp;event=${e.id}#prLearnG` : '/oefenen?lijst=1#prLearnG'}" data-tip="${esc(tr('firstday.line'))}">${icon('flag')} ${e.kind === 'optreden' ? tr('agenda.learnGig') : tr('firstday.rehearse')} · ${todo ? tr('agenda.toLearn', { n:todo }) : tr('agenda.learned').toLowerCase()}</a>`;
}
const norm = (r: string) => r.trim().toLocaleLowerCase('nl');
const SLOT_ORDER: (Answer | 'geen')[] = ['kan', 'misschien', 'geen', 'niet'];
const ABSENT_CLASS = 'a-niet';
const SLOT_CLASS: Record<SlotState['state'], string> = { optioneel:'a-geen', speelt: 'a-kan', over: 'a-kan', invaller: 'a-kan', misschien: 'a-misschien', wacht: 'a-geen', open: [ABSENT_CLASS, 'open'].join(' ') };
const SLOT_IC: Record<SlotState['state'], string> = { optioneel:'open', speelt: 'check', over: 'check', invaller: 'check', misschien: 'maybe', wacht: 'open', open: 'x' };
/** The date's line-up as slots (K47 step 2): per part who plays it, with
 *  face, mark and word. A part whose player said "kan niet" is open and
 *  dashed, with its own Invaller zoeken when the event allows asking;
 *  someone else of the band who plays it and can takes it over; a found
 *  substitute fills it. Whoever may manage the event adjusts the line-up
 *  for that date only. */
function slotStrip(day: string, part: Part, ev?: Ev) {
  const c = cov(day, part), ask = ev && invalFor(ev, today()), edit = !!ev && mayManage(ev) && may('bezetting');
  const editBtn = edit ? `<button class="sm pllineup" data-a="lineup" data-id="${ev!.id}" data-tip="${esc(tr('firstday.lineTip', { kind:eventName(ev!.kind).toLowerCase() }))}">${icon('people')} ${tr('firstday.lineEdit')}</button>` : '';
  // Without any named part (nobody set an instrument) Wie kan er? says it all.
  if (!c.slots.length || (!c.slots.some(s => s.role) && !ev?.lineup_own)) return editBtn ? `<p class="plslotsf">${editBtn}</p>` : '';
  const person = (id?: number) => plan.members.find(m => m.id === id);
  const groups = groupByMember(c.slots.map(x => ({ ...x, original:x.member, member:x.by ?? x.member })));
  const slots = groups.sort((a,b) => Number(b.member === me()) - Number(a.member === me())).map(({ member, slots }) => {
    const gaps = slots.filter(x => x.state === 'open' && x.role);
    const x = gaps[0] ?? slots.find(x => x.state !== 'optioneel') ?? slots[0];
    const who = person(member), answer = member ? answerOf(day, part)(member) : undefined;
    // One link per outsider (E14): a personal gig brief from this row, for the player or whoever fills the part.
    const brief = !!ev && personalBriefs(ev);
    const word = x.state === 'speelt' ? tr('firstday.plays') : x.state === 'over' ? tr('firstday.override', { name:person(x.original)?.name ?? tr('firstday.theBand') })
      : x.state === 'invaller' ? `${tr('agenda.substitute')} (${x.sub})` : x.state === 'misschien' ? tr('agenda.fxMaybe') : x.state === 'wacht' ? tr('firstday.waitingReply') : x.state === 'optioneel' ? tr('firstday.optional') : answer === 'niet' ? tr('agenda.fxNo') : tr('firstday.open').toLowerCase();
    // A picked scene sub stands by name (A2 BC-19), and their brief opens with that name.
    const subName = x.state === 'invaller' && x.subAt !== undefined ? ev?.sub_names?.[x.subAt] ?? '' : '';
    const name = x.state === 'invaller' ? (subName ? esc(subName) : tr('firstday.sub')) : who ? esc(who.name) + (who.id === me() ? ` (${tr('firstday.youName')})` : '') : tr('firstday.open');
    return `<li class="plslot ${SLOT_CLASS[x.state]}" data-member="${member}" data-role="${esc(x.role)}" data-state="${x.state}">
      <span class="plsw">${who && x.state !== 'invaller' ? avatar(who, 26) : `<span class="plsnone" aria-hidden="true">${icon('people')}</span>`}<span class="plsn">${name}</span></span>
      <span class="plsr">${slots.map(s=>`${s.role ? roleIcon(s.role) : ''}${esc(slotLabel(s))}${s.state==='optioneel'?` (${tr('firstday.optional')})`:''}`).join(' · ')}</span>
      <span class="plsa ${SLOT_CLASS[x.state].split(' ')[0]}">${icon(SLOT_IC[x.state])} ${esc(word)}</span>
      ${(gaps.length || brief) && ev && day >= today() ? `<span class="plsacts">
        ${gaps.filter(g=>takeable(g,c.slots)).map(g=>`<button class="sm pri" data-a="takeover" data-id="${ev.id}" data-role="${esc(g.role)}">${icon('check')} ${gaps.length>1 ? esc(tr('firstday.cover', { role:g.role })) : tr('firstday.takeOver')}</button>`).join('')}
        ${edit ? gaps.flatMap(g=>ownSubs(g,c.slots,day,part).map(o=>`<button class="sm pri" data-a="asksub" data-id="${ev.id}" data-role="${esc(g.role)}" data-member="${o.id}" data-name="${esc(o.name)}" data-tip="${esc(tr('firstday.askOwnTip', { name:o.name }))}">${icon('users')} ${esc(tr('firstday.askOwn', { name:o.name }))}</button>`)).join('') : ''}
        ${gaps.length && ask ? `<button class="sm" data-a="findsub" data-id="${ev.id}" data-roles="${esc(JSON.stringify(gaps.map(g=>g.role)))}">${icon('users')} ${tr('firstday.find')}</button>` : ''}
        ${gaps.length && may('beheer') ? `<button class="sm" data-a="invitedate" data-id="${ev.id}" data-role="${esc(x.role)}">${icon('link')} ${tr('firstday.invite')}</button>` : ''}
        ${brief ? briefButton(ev.id, who && !subName ? member : 0, x.role, subName || who?.name || '', ev.kind) : ''}</span>` : ''}
    </li>`;
  }).join('');
  // The replacement owns the part. Keep the absent player alongside it
  // without creating a second vacancy or counting their part twice.
  const off = ev ? groupByMember(plan.lineup).filter(({member}) => member && !groups.some(g=>g.member===member) && answerOf(day,part)(member)==='niet')
    .map(({member,slots})=>{
      const who=person(member);
      return who?`<li class="plslot ${ABSENT_CLASS}" data-member="${member}" data-state="absent"><span class="plsw">${avatar(who,26)}<span class="plsn">${esc(who.name)}</span></span><span class="plsr">${esc(slots.map(slotLabel).join(' · '))}</span><span class="plsa">${tr('agenda.fxNo')}</span></li>`:'';
    }).join(''):'';
  const short = c.missing.length;
  return `<ul class="plslots" aria-label="${tr('firstday.standing')}: ${short ? tr('firstday.partial', { n:short, total:c.slots.length }) : tr('firstday.all')}">${slots}${off}</ul>
    ${editBtn || ev?.lineup_own ? `<p class="plslotsf small">${ev?.lineup_own ? `<span class="plown">${tr('firstday.ownLine')}</span> ` : ''}${editBtn}</p>` : ''}`;
}
/** Ik neem over: an open part I play (one of my roles), including a voice alongside an instrument. */
function takeable(x: SlotState, slots: SlotState[]): boolean {
  const mine = plan.members.find(m => m.id === me());
  if (!mine || !may('bezetting') || x.member === me()) return false; // a coach takes no part (DESIGN §10.2 "Coach")
  if (!vocal(x.role) && slots.some(s => !vocal(s.role) && s.role && (s.by ?? s.member) === me())) return false;
  return (mine.all_roles ?? mine.roles).some(r => meets(x.role, r));
}
/** The band's own invallers for an open part (M37, A2 BC-4), asked before the scene:
 *  they play the role, are not on this date yet and did not say kan niet for it. */
function ownSubs(x: SlotState, slots: SlotState[], day: string, part: Part): PMember[] {
  const on = new Set(slots.map(s => s.by ?? s.member).filter(Boolean));
  return plan.members.filter(m => m.tier === 'invaller' && !on.has(m.id) && answerOf(day, part)(m.id) !== 'niet'
    && (m.all_roles ?? m.roles).some(r => meets(x.role, r))).slice(0, 2);
}
/** Vraag {eigen invaller}: this date's line-up puts them on the part; the server asks them once. */
async function askOwnSub(e: Ev, role: string, member: number, name: string) {
  const r = await api<{ lineup: Slot[]; lineup_own: boolean }>('POST', `/api/planner/events/${e.id}/lineup/ask`, { role, member });
  if (!r.ok) { toast(r.status === 409 ? tr('firstday.taken') : tr('firstday.failed'), 4000, 'shake'); return }
  e.lineup = r.j.lineup; e.lineup_own = r.j.lineup_own;
  toast(tr('firstday.askOwnDone', { name, role }), 4000, 'nod');
  drawAll(); if (openDay) drawDay(); drawKom();
}
/** Ik neem over (K47 step 3): this date's line-up puts me on the part, and my answer becomes Kan. */
async function takeOver(e: Ev, role: string) {
  const r = await api<{ lineup: Slot[]; lineup_own: boolean }>('POST', `/api/planner/events/${e.id}/lineup/take`, { role });
  if (!r.ok) { toast(r.status === 409 ? tr('firstday.taken') : tr('firstday.failed'), 4000, 'shake'); return }
  e.lineup = r.j.lineup; e.lineup_own = r.j.lineup_own;
  { const k = key(me(), e.day, e.part as Part); answers.set(k, 'kan'); confirmed.set(k, Math.floor(nowMs() / 1000)); autos.delete(k) }
  toast(`${uiText('uiAgenda.jijSpeelt')} ${role} op ${fmtDay(e.day, { weekday: 'long', day: 'numeric', month: 'long' })}.`, 3500, 'nod');
  drawAll(); if (openDay) drawDay(); drawKom();
}
/** Iemand uitnodigen: an invaller link for this date and part only. */
function inviteForDate(b: HTMLElement, e: Ev, role: string) {
  offerTrial(b, '', 0, { event: e.id, role, day: e.day, kind: e.kind });
}
/** On the event card: who has not answered yet, as faces, with Herinner
 *  for whoever may edit the event (once a day per day part). */
function waitLine(open: QMember[], e: Ev, allowed: boolean) {
  const others = open.filter(m => m.id !== me());
  return `<div class="plwait"><span class="plwaitf">${avatarStack(others, 22, 6)}</span><span class="small"><b>${others.length}</b> ${tr(others.length === 1 ? 'firstday.noReply' : 'firstday.noReplies')}</span>${reminderButton(e.id, false, allowed)}</div>`;
}
/** Who comes, per answer: faces and names (the day sheet's Wie komt er?, also on the afspraak page). */
/** forOn: the day sheet, where a lid fills in a bandmate's answer (E12); the afspraak page only shows. */
function whoHtml(day: string, part: Part, forOn = false) {
  const c = cov(day, part);
  const face = (m: QMember) => forOn && mayAnswerFor(m.id, day, part)
    ? `<button type="button" class="pname plfor" data-for="${m.id}" aria-label="${esc(tr('avfor.fillFor', { name: m.name }))}" data-tip="${esc(tr('avfor.fillFor', { name: m.name }))}">${avatar(m, 26)}<span class="plfn">${esc(m.name)}</span></button>`
    : `<span class="pname" data-tip="${esc(m.name)}">${avatar(m, 26)}<span class="plfn">${esc(m.name)}${m.id === me() ? ` (${tr('firstday.youName')})` : ''}</span></span>`;
  const hint = forOn && [...c.by.geen, ...c.notInList].some(m => mayAnswerFor(m.id, day, part)) ? `<p class="small plforhint">${esc(tr('avfor.hint'))}</p>` : '';
  // Seats without an account (A2 M39): outside the counts until a lid fills in what they said.
  const notIn = c.notInList.length ? `<dt class="a-notin">${icon('user')} ${tr('agenda.notInHead')}</dt><dd class="plnotin"><span class="plfaces">${c.notInList.map(face).join('')}</span></dd>` : '';
  return `<dl class="plwho">${(['kan', 'misschien', 'niet', 'geen'] as const).filter(a => c.by[a].length).map(a => `<dt class="a-${a}">${icon(ANSWER_IC[a])} ${a === 'geen' ? tr('firstday.noAnswer') : answerLabels()[a]}</dt><dd>${a === 'geen' ? `<span class="plfaces">${c.by.geen.map(face).join('')}</span>` : names(c.by[a], day, part, forOn)}</dd>`).join('')}${notIn}</dl>${hint}`;
}
function weeklyHtml(day: string, part: Part) {
  if (day < today() || editing) return '';
  const weekday = new Date(day + 'T12:00').getDay();
  const rule = plan.weekly?.find(w => w.weekday === weekday && w.part === part);
  const own = plan.availability.find(a => a.member === me() && a.day === day && a.part === part);
  const label = tr('firstday.each', { weekday:fmtDay(day, { weekday:'long' }), part:partName(part) });
  return `<details class="plweekly"><summary class="small">${label} · ${rule ? answerLabels()[rule.answer] : tr('firstday.fixed')}${own?.exception ? ` · <b>${tr('firstday.except')}</b>` : ''}</summary>
    <p class="small">${tr('firstday.repeatTip')}</p>
    <div class="seg" role="group" aria-label="${label}">${(['kan','misschien','niet'] as Answer[]).map(a => `<button type="button" class="${rule?.answer === a ? 'on' : ''}" data-weekly="${a}" aria-pressed="${rule?.answer === a}">${answerLabels()[a]}</button>`).join('')}${rule ? `<button type="button" data-weekly="" aria-label="${esc(tr('firstday.clearFixed'))}">${icon('x')}</button>` : ''}</div>
    ${rule && own && !own.weekly && !own.auto && eventsOf(day,part).some(e=>e.kind==='repetitie' && e.state!=='geschrapt') ? `<button type="button" class="sm" data-restore-weekly>${tr('firstday.useFixed')}</button>` : ''}
  </details>`;
}

async function setWeekly(day: string, part: Part, answer: string) {
  const r = await api('PUT', '/api/planner/availability', { day, part, weekly:true, answer:answer || null });
  if (!r.ok) { toast(tr('firstday.fixedFail'), 5000, 'shake'); return }
  await load(); refreshBadge();
  if (!editing) drawAll();
  toast(answer ? tr('firstday.fixedSaved') : tr('firstday.fixedClear'));
}

function partHtml(day: string, part: Part) {
  // A lid manages every event; an invaller only one they planned (edit,
  // state moves, delete: store.MayManageEvent). Zichtbaarheid and Invaller
  // zoeken stay a lid's (tierrules.go beheer, invalMay).
  const lid = may('beheer'), manage = (e: Ev) => lid || (tier() === 'invaller' && !!e.creator && e.creator === me());
  const c = cov(day, part), mine = answers.get(key(me(), day, part));
  const status = c.green
    ? `<p class="plok">${icon('check')} ${tr('firstday.complete')}</p>`
    : c.slots.length
      ? `<p class="small">${tr('firstday.missing')} <b>${esc(c.missing.join(', '))}</b>${c.maybeCovers.length ? ` (${tr('firstday.possibly')} ${esc(c.maybeCovers.join(', '))})` : ''}</p>`
      : `<p class="small">${tr('firstday.available', { n:c.can, total:c.total })}.</p>`;
  const question = day >= today() && !deleting && c.by.geen.some(m => m.id !== me())
    ? eventsOf(day, part).find(e => e.state !== 'geschrapt') : undefined;
  const evs = eventsOf(day, part).map(e => deleting?.id === e.id ? `<div class="plev" role="status" data-ev="${e.id}">
    <strong>${eventName(e.kind)} · ${esc(e.start || partName(e.part))}</strong>
    <p>${tr('firstday.undoHint')}</p>
    <button class="pri" data-a="undoDel">${icon('undo')} ${tr('firstday.undo')}</button></div>` : editing?.ev.id === e.id ? formHtml() : `
    <div class="plev ev-${e.kind} st-${e.state}" data-ev="${e.id}">
      <div><span class="plst st-${e.state}" data-tip="${esc(stateTips()[e.state])}">${icon(STATE_IC[e.state])} ${eventState(e.state)}${e.state === 'bevestigd' && e.state_by ? ` ${tr('firstday.by')} ${esc(e.state_by)}` : ''}</span> <a class="plpermalink" href="${afspraakPath(e.id)}" data-tip="${esc(tr('firstday.eventPage'))}"><b>${icon('calendar')} ${eventName(e.kind)}</b></a>${e.start ? ` <span>${esc([e.start, e.details?.set_end].filter(Boolean).join("–"))}</span>` : ''}${e.place ? ` · ${esc(e.place)}` : ''} ${offBadge('ev', e.id)}</div>
      ${manage(e) && !decideFirst(e) ? `<div class="row plmoves" role="group" aria-label="${esc(tr('firstday.status'))}">${movesForState()[e.state].map(([to, l, tip]) => `<button class="sm${to === 'bevestigd' ? ' pri' : ''}" data-a="state" data-to="${to}" data-id="${e.id}" data-tip="${esc(tip)}">${l}</button>`).join('')}${toRound(e) ? `<button class="sm" data-a="toRound" data-id="${e.id}" data-tip="${esc(tr('prik.toRoundTip'))}">${icon('calendar')} ${tr('prik.title')}</button>` : ''}</div>` : ''}
      ${e.details ? `<div class="small pltimes">${esc(timesLine(e.details))}</div>` : ''}
      ${e.setlist ? `<div class="small">${tr('firstday.setlist')} <a class="btn sm" href="/setlijsten/${e.setlist}?event=${e.id}">${esc(e.setlist_name || 'setlijst')}</a></div>` : ''}
      ${learnLine(e)}
      ${e.state !== 'geschrapt' ? slotStrip(day, part, e) : ''}
      ${question?.id === e.id ? waitLine(c.by.geen, e, manage(e) && !begun(e)) : ''}
      ${invalFor(e, today()) ? invalSlot(e.id, needRoles(c)) : ''}
      ${e.kind === 'repetitie' && e.state !== 'geschrapt' ? `<a class="small plneeds" data-needs="${e.id}" href="${needsHref(e.id)}" hidden></a>` : ''}
      ${e.note ? `<div class="small plnote">${esc(e.note)}</div>` : ''}
      ${e.mediated ? `<div class="small plmed" data-mediated="${e.mediated}">${icon('calendar')} <b>${e.programme ? `${tr('prog.word')} · ${esc(e.programme)}` : tr('rail.bemiddeling')}</b> · <a href="${afspraakPath(e.id)}?afspraken=1">${e.agreement === 'kaart' ? tr('firstday.agreements') : tr('firstday.view')}</a></div>` : ''}
      ${e.bill ? `<div class="small plbill" data-bill="${e.bill.id}">${icon('users')} <b>${esc(billLabel(e.bill) || tr('bill.off'))}</b>${e.bill.other && billLabel(e.bill) ? ` · ${esc(tr('bill.otherSet', { band: e.bill.with, set: e.bill.other }))}` : ''} · <a href="${afspraakPath(e.id)}?afspraken=1">${tr('bill.card')}</a></div>` : ''}
      ${e.kind === 'repetitie' && e.state !== 'geschrapt' && may('oefenruimte') ? `<div class="small" data-room-summary data-start="${esc(e.start)}" data-part="${e.part}" hidden></div><a class="small plroom" href="${afspraakPath(e.id)}#oefenruimte">${tr('firstday.book')}</a>` : ''}
      <div class="plactions"><a class="btn sm pri" data-afspraak="${e.id}" href="${afspraakPath(e.id)}" data-tip="${esc(tr(e.kind === 'optreden' ? 'firstday.openGig' : 'firstday.openReh', { kind:eventName(e.kind).toLowerCase() }))}">${icon('list')} ${tr('firstday.openEvent')}</a>${shares(e) ? shareButton(`data-a="delen" data-id="${e.id}"`, 'sm', tr('delen.askWho')) : ''}${announceButton(e)}<button class="sm plmorebtn" data-a="more" data-id="${e.id}" aria-expanded="${moreOpen.has(e.id)}" aria-controls="plMore${e.id}" aria-label="${tr('firstday.more')}: ${esc([manage(e) ? tr('firstday.edit') : '', tr('rail.overleg'), lid ? tr('firstday.visibility') : '', manage(e) ? tr('firstday.delete') : ''].filter(Boolean).join(', ').toLowerCase())}">${icon('dots')}<span class="plhide"> ${tr('firstday.more')}</span></button></div>
      <div class="plextra" id="plMore${e.id}"${moreOpen.has(e.id) ? '' : ' hidden'}>${manage(e) ? `<button class="sm" data-a="edit" data-id="${e.id}">${icon('pencil')} ${tr('firstday.edit')}</button>` : ''}<button class="sm" data-a="discuss" data-id="${e.id}">${icon('chat')} ${tr('rail.overleg')}</button>${lid ? `<a class="btn sm" href="/scene/${e.id}" data-scene="${e.id}" data-tip="${esc(tr('firstday.visibilityTip'))}">${icon('globe')} ${e.kind === 'optreden' ? tr('firstday.organise') : tr('firstday.visibility')}</a>` : ''}${manage(e) ? `<button class="sm" data-a="del" data-id="${e.id}" data-tip="${esc(tr('firstday.clearPlan'))}">${e.weekly_series ? tr('rule.deleteOne') : tr('firstday.delete')}</button>` : ''}${manage(e) && e.weekly_series ? `<button class="sm" data-a="stopRule" data-id="${e.id}" data-tip="${esc(tr('rule.stopTip'))}">${tr('rule.stop')}</button>` : ''}</div>
      <div>${e.created_by ? `<span class="small">${tr('firstday.by')} ${esc(e.created_by)}</span>` : ''}</div>
    </div>`).join('');
  return `<section class="plpart" data-part="${part}">
    <h3>${parts()[part]} <span class="small">${countLabel(c)}${c.notIn ? ` · <span class="plnotin">${esc(tn('agenda.notIn', c.notIn))}</span>` : ''}</span></h3>
    <div class="seg plmine" role="group" aria-label="${esc(tr('firstday.yourReply', { part:partName(part) }))}">${(['kan', 'misschien', 'niet'] as Answer[]).map(a => `<button class="${mine === a ? 'on' : ''}${mine === a && autos.get(key(me(), day, part))?.auto ? ' auto' : ''}" data-ans="${a}" aria-pressed="${mine === a}">${icon(ANSWER_IC[a])} ${answerLabels()[a]}</button>`).join('')}<button data-ans="" aria-label="${esc(tr('firstday.clear'))}" class="${mine ? '' : 'on'}" aria-pressed="${!mine}" data-tip="${esc(tr('firstday.notNow'))}">${icon('open')}</button></div>
    ${mine && stale(me(), day, part) ? `<p class="plold">${icon('warn')} ${esc(tr('firstday.staleReply', { age:ageLabel(nowMs() / 1000 - confirmedAt(me(), day, part)!) }))}${mine === 'kan' ? ' ' + tr('firstday.counts') : ''}. <button class="sm" data-ans="${mine}">${tr('agenda.still')}</button></p>` : ''}
    ${viaMine(day, part, 'plviamine')}
    ${myAutoHtml(day, part)}
    ${weeklyHtml(day, part)}
    ${status}
    ${changesOf(day, part).length ? `<p class="small plrec">${changesOf(day, part).slice(0, 4).map(x => `<span class="${x.at > lastSeen ? 'isnew' : ''}">${esc(x.name)}: ${esc(changeText(x))}, ${esc(ago(nowMs() - x.at))}</span>`).join('')}</p>` : ''}
    <h4 class="plwhoh">${tr('firstday.whoCan')}</h4>
    ${whoHtml(day, part, true)}
    ${evs}
    ${eventsOf(day, part).some(e => e.state !== 'geschrapt') ? '' : slotStrip(day, part)}
    ${editing && !editing.ev.id && editing.ev.part === part ? formHtml() : `<button class="sm" data-a="plan" data-tip="${esc(tr('firstday.openTip', { part:partName(part) }))}">${icon('plus')} ${tr('firstday.plan')}</button>`}
  </section>`;
}
/** A voorstel or optie this person may decide on: its Bevestigen sits on top of the day sheet (U51). */
const decideFirst = (e: Ev) => (e.state === 'voorstel' || e.state === 'optie') && deleting?.id !== e.id && editing?.ev.id !== e.id
  && (may('beheer') || (tier() === 'invaller' && !!e.creator && e.creator === me()));
/** "4 kunnen · 1 misschien · 1 open": the answers for the decision, in words. */
function decideCounts(c: ReturnType<typeof cov>) {
  return [c.can ? tn('firstday.yesCount', c.can) : '', c.maybe ? `${c.maybe} ${tr('agenda.fxMaybe')}` : '', c.no ? `${c.no} ${tr('agenda.fxNo')}` : '', c.open ? `${c.open} ${tr('firstday.await')}` : ''].filter(Boolean).join(' · ') || tr('firstday.nobody');
}
/** The decision first: per open voorstel or optie on this day, what it is, how the answers stand and the moves (Bevestigen first). */
function decideHtml(d: string) {
  return eventsOf(d).filter(decideFirst).map(e => {
    const c = cov(d, e.part as Part);
    return `<section class="pldecide st-${e.state}" data-decide="${e.id}" aria-label="${tr('firstday.decide')}: ${esc(eventName(e.kind))} ${esc(eventState(e.state).toLowerCase())}">
      <div class="pldh"><span class="plst st-${e.state}">${icon(STATE_IC[e.state])} ${eventState(e.state)}</span> <b>${eventName(e.kind)}</b>${e.start ? ` ${esc(e.start)}` : ''} <span class="small">${esc(parts()[e.part as Part].toLowerCase())}${e.place ? ' · ' + esc(e.place) : ''}</span></div>
      <p class="pldc"><b>${esc(decideCounts(c))}</b>${c.slots.length ? ` <span class="small">${c.green ? '· ' + tr('firstday.all') : '· ' + tr('firstday.missingLow') + ' ' + esc(c.missing.join(', '))}</span>` : ''}</p>
      <div class="row plmoves" role="group" aria-label="${esc(tr('firstday.status'))}">${[...movesForState()[e.state]].sort((a, b) => +(b[0] === 'bevestigd') - +(a[0] === 'bevestigd')).map(([to, l, tip]) => `<button class="sm${to === 'bevestigd' ? ' pri' : ''}" data-a="state" data-to="${to}" data-id="${e.id}" data-tip="${esc(tip)}">${l}</button>`).join('')}${toRound(e) ? `<button class="sm" data-a="toRound" data-id="${e.id}" data-tip="${esc(tr('prik.toRoundTip'))}">${icon('calendar')} ${tr('prik.title')}</button>` : ''}</div>
    </section>`;
  }).join('');
}
/** My own answer here was filled in from another band, or I overrode that. */
function myAutoHtml(day: string, part: Part) {
  const a = autos.get(key(me(), day, part));
  if (!a?.busy?.length) return '';
  // My own afwezig here: where it comes from, and Telt hier niet for this band (M27).
  if (a.auto && away(a.busy)) return `<p class="plautome" data-away-mine>${icon('auto')} <span>${tr('firstday.awayMine')} ${tr('firstday.overrideHint')} <button class="sm" data-away-off data-tip="${esc(tr('firstday.awayNotHereTip'))}">${tr('firstday.awayNotHere')}</button></span></p>`;
  return a.auto
    ? `<p class="plautome">${icon('auto')} <span>${tr('firstday.autoSet')} ${busyHtml(a.busy)}. ${tr(a.busy.some(b => b.state === 'optie') ? 'firstday.privacyOpt' : 'firstday.privacy')} (<a href="/ik/privacy#pvBusy">${tr('firstday.myPrivacy')}</a>). ${tr('firstday.overrideHint')}</span></p>`
    : `<p class="plautome ov">${icon('pencil')} <span>${tr('firstday.manualSet')} (${busyHtml(a.busy).replace(tr('firstday.busy'), tr('firstday.busyLow'))}). <button class="sm" data-ans="" data-tip="${esc(tr('firstday.manualClear'))}">${tr('firstday.backAuto')}</button></span></p>`;
}
function repeatHtml(day: string) {
  // Elke {dag}: a standing rehearsal without an end date (M25, leader 25 Dec 2026: "Vaste regel, geen einde").
  return `<div id="plRepeat">
    <label class="plrepeat"><input type="checkbox" name="repeat">${tr('firstday.every')} ${fmtDay(day,{weekday:'long'})}</label>
    <div hidden><p class="small">${tr('firstday.repeat')}</p>
      <div class="plpreview small" role="status"></div>
    </div>
  </div>`;
}

async function previewWeekly(f: HTMLFormElement) {
  const wrap = f.querySelector<HTMLElement>('#plRepeat');
  if (!wrap || !editing || !openDay) return;
  wrap.hidden = editing.ev.kind !== 'repetitie';
  const preview = wrap.querySelector<HTMLElement>('.plpreview')!;
  const enabled = !wrap.hidden && wrap.querySelector<HTMLInputElement>('[name=repeat]')!.checked;
  wrap.querySelector<HTMLElement>('div')!.hidden = !enabled;
  preview.dataset.url = '';
  preview.textContent = '';
  if (!enabled) return;
  // The first four dates and who can come; the rule goes on after them.
  const part = f.querySelector<HTMLSelectElement>('[name=part]')!.value;
  const url = `/api/planner?from=${openDay}&to=${addDays(openDay, 21)}&preview=${part}`;
  preview.dataset.url = url;
  preview.textContent = tr('firstday.loadAnswers');
  const r = await api<{day:string; can:number; total:number}[]>('GET', url);
  if (!preview.isConnected || preview.dataset.url !== url) return;
  if (!r.ok) { preview.textContent = tr('firstday.loadAnswersFailed'); return }
  preview.innerHTML = `<b>${tr('rule.firstDates', { n:r.j.length })}</b>` + r.j.map(x => `<div><time datetime="${x.day}">${fmtDay(x.day,{weekday:'short',day:'numeric',month:'short'})}</time><span>${tr('firstday.available', { n:x.can, total:x.total })}</span></div>`).join('');
}

/** Alleen deze or Deze en de volgende on a weekly series date (M25); undefined while the series is read. */
function scopeHtml(info: SeriesInfo | null | undefined) {
  const note = info?.exception ? tr('rule.isException') : info && !info.open ? tr('rule.finite', { date:fmtDay(info.last ?? '', { day:'numeric', month:'long' }) }) : tr('rule.followingTip');
  const following = info && !info.open ? tr('rule.followingFinite') : tr('rule.following');
  return `<fieldset class="plscope" id="plScope"><legend class="small">${tr('rule.scope')}</legend>
    <div class="plscopes"><label class="check"><input type="radio" name="scope" value="" checked> ${tr('rule.only')}</label><label class="check"><input type="radio" name="scope" value="following"${info === null ? ' disabled' : ''}> ${following}</label></div>
    <p class="small" data-scope-note>${esc(note)}</p></fieldset>`;
}

function formHtml() {
  const e = editing!.ev;
  const previous = e.id && plan.events.find(x=>x.id===e.id);
  return `<form class="plform${(e.state as string) === 'prik' ? ' prik' : ''}" id="plForm">
    ${previous && previous.kind==='optreden' && previous.state==='bevestigd' ? `<p class="small">${icon('warn')} ${tr('firstday.editGig')}</p>`:''}
    <div class="seg" role="group" aria-label="${esc(tr('firstday.type'))}">${(['repetitie', 'optreden', 'studio'] as const).map(k => `<button type="button" data-kind="${k}" class="${e.kind === k ? 'on' : ''}">${eventName(k)}</button>`).join('')}</div>
    ${e.id ? '' : `<div class="seg plstate" role="group" aria-label="${esc(tr('firstday.status'))}">${(askFirst() ? ['prik', 'optie', 'bevestigd'] as const : ['voorstel', 'optie', 'bevestigd'] as const).map(k => k === 'prik' ? `<button type="button" data-state="prik" class="${(e.state as string) === 'prik' ? 'on' : ''}" data-tip="${esc(tr('prik.askFirstTip'))}">${icon('calendar')} ${tr('prik.askFirst')}</button>` : `<button type="button" data-state="${k}" class="${(e.state ?? 'bevestigd') === k ? 'on' : ''}" data-tip="${esc(stateTips()[k])}">${icon(STATE_IC[k])} ${eventState(k)}</button>`).join('')}</div>`}
    <div class="field-pair"><label class="small">${tr('firstday.part')} <select name="part">${PARTS.map(p => `<option value="${p}"${e.part === p ? ' selected' : ''}>${parts()[p]}</option>`).join('')}</select></label>
      <label class="small">${tr('firstday.starts')} <input type="time" name="start" value="${esc(e.start ?? '')}" data-tip="${esc(tr('firstday.startsTip'))}"></label></div>
    ${!e.id ? repeatHtml(openDay!) : e.weekly_series ? `<label class="small">${tr('rule.day')}<input type="date" name="day" value="${esc(e.day ?? '')}" required></label>${scopeHtml(editing!.series)}` : ''}
    <label class="small">${tr('firstday.room')}<input name="place" maxlength="120" value="${esc(e.place ?? '')}" aria-label="${esc(tr('firstday.place'))}"></label>
    <label class="small plnoprik">${tr('agenda.setlist')}<select name="setlist" aria-label="${esc(tr('agenda.setlist'))}"><option value="0">${tr('firstday.noSetlist')}</option>${setlists.map(s => { const held = heldBy(s, e.id); return `<option value="${s.id}"${e.setlist === s.id ? ' selected' : ''}>${esc(s.name || tr('firstday.untitled'))}${held ? ' · ' + esc(tr('setlist.heldBy', { gig: gigText(held) })) : s.date ? ' · ' + esc(s.date) : ''}</option>` }).join('')}</select></label>
    <label class="small plnoprik">${tr('firstday.note')}<textarea name="note" maxlength="1000" rows="2" placeholder="${esc(tr('firstday.noteEg'))}" aria-label="${esc(tr('firstday.note'))}">${esc(e.note ?? '')}</textarea></label>
    ${detailsForm(e.details ?? {}, e.kind !== 'optreden', e.start ?? '')}
    <div class="row"><button class="pri" type="submit">${tr('firstday.save')}</button><button type="button" data-a="cancel">${tr('common.cancel')}</button></div>
  </form>`;
}
// ---------- the day sheet on a phone: Kom je? on top, management behind ⋯ (U87) ----------
/** The appointment the sheet asks about: the one a link points at, else the
 *  first that still waits for my answer, else the first that goes ahead. */
function komEvent(d: string): Ev | undefined {
  const evs = eventsOf(d).filter(e => deleting?.id !== e.id);
  const target = Number(new URLSearchParams(location.search).get('event'));
  const live = evs.filter(e => e.state !== 'geschrapt');
  return evs.find(e => e.id === target) ?? live.find(e => !answers.has(key(me(), d, e.part))) ?? live[0] ?? evs[0];
}
/** Who may move an event's state (store.MayManageEvent): a lid, or the invaller who planned it. */
const mayManage = (e: Ev) => may('beheer') || (tier() === 'invaller' && !!e.creator && e.creator === me());
/** A voorstel or optie keeps Bevestigen in the bar for whoever may confirm, at every width (band leader's decisions, 19 and 20 Dec 2026: not behind ⋯). */
const komConfirm = (e: Ev) => (e.state === 'voorstel' || e.state === 'optie') && mayManage(e) && !editing && deleting?.id !== e.id;
/** Kom je? asks only a member, for an appointment that still goes ahead, from today on. */
const komAsks = (e: Ev) => e.state !== 'geschrapt' && e.day >= today() && plan.members.some(m => m.id === me()) && !editing;
function komHtml(e: Ev, ask: boolean) {
  const round = activeRound(e.id);
  // A suggested busy answer in another band still needs a hand answer here.
  const mine = round?.open && !round.saving ? undefined : answers.get(key(me(), e.day, e.part)), c = cov(e.day, e.part);
  const what = `${eventName(e.kind)}${e.state !== 'bevestigd' ? ` (${eventState(e.state).toLowerCase()})` : ''}`;
  const when = [e.start || parts()[e.part].toLowerCase(), e.place].filter(Boolean).join(' · ');
  const n = manageItems(openDay!).filter(x => x !== '-' && x.run).length;
  return `<div class="plkom" data-part="${e.part}" data-ev="${e.id}" role="group" aria-label="${esc(ask ? `${tr('agenda.answerLink')} ${what}, ${when}` : `${what}, ${when}`)}">
    <div class="plkh"><span class="plkt">${ask ? `<b>${tr('agenda.answerLink')}${round ? ' · ' + esc(app.me?.workspace.name) : ''}</b><span class="small">${esc(what)} · ${esc(when)}</span>` : `<b>${esc(what)}</b><span class="small">${esc(when)}</span>`}${e.state === 'bevestigd' && e.state_by ? `<span class="small plkby">${icon('check')} ${esc(tr('agenda.confirmedBy', { name:e.state_by }))}</span>` : ''}</span>
      ${n ? `<button type="button" class="plkmore" data-a="manage" aria-haspopup="menu" aria-label="${esc(tr('firstday.moreDay'))}" data-tip="${esc(tr('firstday.moreTip'))}">${icon('dots')}</button>` : ''}</div>
    ${ask ? `<div class="plkans" data-tour="komje">${(['kan', 'misschien', 'niet'] as Answer[]).map(a => `<button type="button" class="${mine === a ? 'on' : ''}" data-ans="${a}" aria-pressed="${mine === a}"${mine === a ? ` data-tip="${esc(tr('firstday.tapClear'))}"` : ''}>${icon(ANSWER_IC[a])} ${answerLabels()[a]}</button>`).join('')}</div>` : ''}
    ${ask ? coversLine(e, 'plkcov') : ''}
    ${ask && mine ? viaMine(e.day, e.part, 'plkvia') : ''}
    ${round ? roundNext(round) : ask && mine ? nextHtml(e.day) : ''}
    ${komConfirm(e) ? `<button type="button" class="pri plkconf" data-a="state" data-to="bevestigd" data-id="${e.id}" data-tip="${esc(tr('firstday.go'))}">${icon('check')} ${tr('agenda.confirm')}</button>` : ''}
    ${e.state !== 'geschrapt' ? `<p class="plkc small"><span><b>${esc(decideCounts(c))}</b>${c.slots.length ? ` · ${c.green ? tr('firstday.all') : tr('firstday.missingLow') + ' ' + esc(c.missing.join(', '))}` : ''}</span>${komRemind(e) ? reminderButton(e.id, false, true) : ''}</p>` : ''}
  </div>`;
}
/** S96 B5 (leader 23 Dec, Q2): the answer is per dagdeel, so with two or more live
 *  dates in it the line under Kom je? says what the one tap covers and names them:
 *  *Geldt voor beide: repetitie 19:00 · optreden 21:30* (R3 Jules, R6 Anna at the
 *  moment of answering). Nothing for a dagdeel with one date. */
function coversLine(e: Ev, cls: string) {
  const said = coversSaid(eventsOf(e.day, e.part).filter(x => deleting?.id !== x.id), x => [eventName(x.kind).toLocaleLowerCase(locale()), x.start].filter(Boolean).join(' '));
  return said ? `<p class="${cls} small">${icon('layers')} <span>${esc(tr(said[0], said[1]))}</span></p>` : '';
}
/** Herinner beside the open count in the phone's bar, for whoever may manage
 *  the appointment, while others still have to answer (J40): the count says
 *  who is open, the nudge is the next step, not a sheet away. The same rule as
 *  the card's own Herinner (partHtml's question); from 701 px it stays on the card. */
function komRemind(e: Ev) {
  if (deleting || editing) return false;
  return mayRemind(e, { manage: mayManage(e), today: today(), clock: clock(), firstLive: eventsOf(e.day, e.part).find(x => x.state !== 'geschrapt')?.id,
    othersOpen: cov(e.day, e.part).by.geen.filter(m => m.id !== me()).length });
}
// Only links from the personal agenda opt into crossing bands. The band
// badge and ordinary day sheet keep using the band's own open days.
/** queued: a tap made while the answer still saves (M42); it goes out right after, never swallowed. */
interface PersonalRound { event: Ev; saving: boolean; open: boolean; next?: AgendaAsk; queued?: { a: Answer | undefined } }
let personalRound: PersonalRound | null = null;
function activeRound(id = personalRound?.event.id) {
  return personalRound && personalRound.event.id === id && openDay === personalRound.event.day
    && new URLSearchParams(location.search).get('van') === 'mijnagenda' ? personalRound : null;
}
async function refreshRound(round: PersonalRound) {
  const r = await api<AgendaAsk[]>('GET', '/api/me/agenda?open=' + today(), undefined, true);
  const e = round.event, slug = band();
  round.open = r.ok && r.j.some(x => x.slug === slug && x.day === e.day && x.part === e.part);
  round.next = r.ok ? nextAgendaAsk(r.j, { ...e, slug }) : undefined;
}
function roundNext(round: PersonalRound) {
  if (round.open || round.saving) return '';
  const n = round.next;
  if (!n) return `<a class="btn plknext" href="/ik/agenda">${tr('agenda.mine')} ${icon('right')}</a>`;
  const d = new Date(n.day + 'T12:00').toLocaleDateString(locale(), { weekday: 'short', day: 'numeric', month: 'short' });
  const part = n.part === 'middag' ? tr('agenda.afternoon') : tr('agenda.evening');
  return `<a class="btn plknext" data-band-link href="${esc(agendaAnswerPath(n))}">${tr('agenda.nextAsk')} · ${esc(n.band)} · ${esc(d)} ${part} ${icon('right')}</a>`;
}

/** After an answer, while other days still ask: "Volgende: za 26 ›" (it
 *  replaces answering a list of days in place, UX §4ad). */
function nextHtml(d: string) {
  const n = nextAskOf(d);
  if (!n) return '';
  const label = `${fmtDay(n.day, { weekday: 'short' }).replace('.', '')} ${+n.day.slice(8)}${n.day.slice(0, 7) !== d.slice(0, 7) ? ' ' + fmtDay(n.day, { month: 'short' }).replace('.', '') : ''}`;
  return `<button type="button" class="plknext" data-a="nextask" data-day="${n.day}"${n.event ? ` data-ev="${n.event}"` : ''} aria-label="${esc(tr('firstday.replyNext', { day:fmtDay(n.day) }))}">${tr('firstday.nextOne')} ${esc(label)} ${icon('right')}</button>`;
}
/** Everything that manages the day's appointments, grouped by step, for the ⋯
 *  sheet. The same rules as the inline buttons (who may manage which event). */
function manageItems(d: string): CtxItem[] {
  const lid = may('beheer'), manage = (e: Ev) => lid || (tier() === 'invaller' && !!e.creator && e.creator === me());
  const evs = eventsOf(d).filter(e => deleting?.id !== e.id && editing?.ev.id !== e.id);
  const out: CtxItem[] = [];
  for (const e of evs) {
    const canManage = manage(e), c = cov(d, e.part);
    const group = (head: string, items: CtxItem[]) => { if (items.length) out.push({ label: evs.length > 1 ? `${head} · ${eventName(e.kind).toLowerCase()} ${e.start || e.part}` : head }, ...items) };
    // Bevestigen of the bar's voorstel is in the bar itself, not twice.
    const shown = komConfirm(e) && komEvent(d)?.id === e.id;
    group(tr('firstday.status'), canManage ? [...movesForState()[e.state]].filter(([to]) => !(shown && to === 'bevestigd')).sort((a, b) => +(b[0] === 'bevestigd') - +(a[0] === 'bevestigd')).map(([to, l, tip]): CtxItem => ({
      label: l, hint: tip, icon: STATE_IC[to], danger: to === 'geschrapt',
      run: () => {
        const sure = e.kind === 'optreden' && e.state === 'bevestigd' ? (to === 'optie' ? tr('firstday.reroll') : tr('firstday.tasks')) : to === 'geschrapt' ? tr('firstday.cancelAsk') : '';
        if (sure) confirmSheet(sure, l, () => moveEvent(e, to)); else void moveEvent(e, to);
      },
    } as CtxItem)).concat(toRound(e) ? [{ label: tr('prik.title'), hint: tr('prik.toRoundTip'), icon: 'calendar', run: () => void proposalToRound(e) }] : []) : []);
    const people: CtxItem[] = [];
    if (shares(e)) people.push({ label: tr('delen.askWho'), hint: tr('delen.tip'), icon: 'share', run: () => void shareDate(e) });
    // Herinner of the bar's appointment is in the bar itself, not twice.
    const remind = komRemind(e) && komEvent(d)?.id === e.id ? null : document.querySelector<HTMLElement>(`#inspB .plday [data-remind="${e.id}"]`);
    if (remind && !remind.hasAttribute('disabled')) people.push({ label: tr('firstday.remind'), hint: tr('firstday.remindTip'), icon: 'bell', run: () => void sendReminder(remind, { event: e.id, day: d, part: e.part }) });
    if (invalFor(e, today())) people.push({ label: tr('firstday.find'), hint: needRoles(c).length ? `${uiText('copy.for')} ${needRoles(c).join(', ')}` : tr('firstday.free'), icon: 'users', run: () => openInval(e.id, needRoles(c)) });
    group(tr('firstday.people'), people);
    const arrange: CtxItem[] = [];
    if (e.kind === 'repetitie' && may('oefenruimte')) arrange.push({ label: tr('firstday.book'), icon: 'calendar', run: () => nav(`${afspraakPath(e.id)}#oefenruimte`) });
    // Draaiboek and Taken (crew) live on the gig's own page (I09, one home per
    // question): the card's Afspraak openen leads there.
    arrange.push({ label: tr('rail.overleg'), icon: 'chat', run: () => void discuss('event', e.id, e.kind + ' · ' + e.day) });
    if (lid) arrange.push({ label: e.kind === 'optreden' ? tr('firstday.organise') : tr('firstday.visibility'), hint: tr('firstday.placeHint'), icon: 'globe', run: () => nav(`/scene/${e.id}`) });
    group(tr('firstday.arrange'), arrange);
    group(tr('firstday.manage'), canManage ? [
      { label: tr('firstday.edit'), icon: 'pencil', run: () => startEdit(e) },
      { label: e.weekly_series ? tr('rule.deleteOne') : tr('firstday.delete'), icon: 'x', danger: true, run: () => confirmSheet(e.kind === 'optreden' && e.state === 'bevestigd' ? tr('firstday.dropTasks') : tr('firstday.dropAgenda'), tr('firstday.delete'), () => startDelete(e)) },
      ...(e.weekly_series ? [{ label: tr('rule.stop'), icon: 'x', danger: true, run: () => confirmSheet(tr('rule.stopAsk'), tr('rule.stop'), () => void endRule(e)) }] : []),
    ] : []);
  }
  return out;
}
/** A second, short sheet for a step that cannot simply be undone. */
function confirmSheet(question: string, label: string, run: () => void) {
  const at = document.querySelector<HTMLElement>('#inspB .plkom [data-a=manage]') ?? $('inspX');
  menu(at, [{ label: question }, { label, danger: true, run }, { label: tr('common.cancel'), run: () => at.focus() }], question, 'end', { sheet: true });
}
function drawDay() {
  if (!openDay || !inspectorOpen()) return;
  const b = $('inspB'), d = openDay;
  const all = PARTS.map(p => answers.get(key(me(), d, p)));
  const same = all[0] === all[1] ? all[0] : null;
  const kept = document.activeElement?.closest<HTMLElement>('#inspB .plkom [data-ans], #inspB .plkom [data-a=manage]');
  const keep = kept ? (kept.dataset.ans !== undefined ? `[data-ans="${kept.dataset.ans}"]` : '[data-a=manage]') : '';
  const kom = komEvent(d), ask = !!kom && komAsks(kom);
  b.innerHTML = `<div class="plday${kom ? ' haskom' : ''}${ask ? ` kom-ask kom-${kom!.part}` : ''}">
    <div class="row plallday"><span class="small" data-tip="${esc(tr('firstday.allDayTip'))}">${tr('firstday.allDay')}</span>
      <div class="seg plmine" role="group" aria-label="${esc(tr('firstday.allDay'))}">${(['kan', 'misschien', 'niet'] as Answer[]).map(a => `<button data-all="${a}" class="${same === a ? 'on' : ''}">${answerLabels()[a]}</button>`).join('')}<button data-all="" aria-label="${esc(tr('firstday.erase'))}" data-tip="${esc(tr('firstday.clearDay'))}">${icon('open')}</button></div></div>
    ${partOrder(d).map(p => partHtml(d, p)).join('')}<section class="plpart" id="plRecs"></section>
    ${app.me && counted() ? `<div class="row plrangeday"><button type="button" class="sm" data-a="range" data-day="${d}">${icon('calendar')} ${tr('onehome.moreDays')}</button></div>` : ''}</div>`;
  void roomSummary(b,d);
  b.querySelector('.plday')!.insertAdjacentHTML('afterbegin', nowHtml(d));
  // A link lands on the actual appointment before availability and other
  // bookings. Move the card rather than cloning its forms or action IDs.
  const target = Number(new URLSearchParams(location.search).get('event'));
  const selected = b.querySelector<HTMLElement>(`.plev[data-ev="${target}"]`);
  const slot = selected?.closest<HTMLElement>('.plpart');
  if (selected && slot && new URLSearchParams(location.search).get('antwoord') === slot.dataset.part) {
    // A reminder opens the actual answer, even on an evening with other bookings.
    b.querySelector('.plday')!.prepend(slot);
    slot.querySelector('.plev')?.before(selected);
  } else if (selected && slot) {
    // Keep the linked event first. Show the shared answers once, before its line-up.
    b.querySelector('.plday')!.prepend(slot);
    slot.prepend(selected);
    const lineup = selected.querySelector('.plslots, .plslotsf');
    if (lineup) lineup.before(...slot.querySelectorAll(':scope > .plwhoh, :scope > .plwho, :scope > .plforhint'));
    selected.insertAdjacentHTML('afterbegin',`<span class="small">${esc(parts()[plan.events.find(e=>e.id===target)!.part])}</span>`);
  }
  b.querySelector('.plday')!.insertAdjacentHTML('afterbegin', decideHtml(d));
  if (kom) b.insertAdjacentHTML('afterbegin', komHtml(kom, ask)); // before the day: its first child stays the decision
  if (keep) b.querySelector<HTMLElement>(`.plkom ${keep}`)?.focus({ preventScroll: true });
  dayRecordings($('plRecs'), d);
  fillInval(b);
  if (komHost?.isConnected && !komHost.contains(b)) drawKom();
  void fillNeedsChips(b);
  if (editing) {
    // Don't open the phone keyboard over the form before a field is selected.
    const form = b.querySelector<HTMLFormElement>('#plForm');
    if (form) {
      form.onchange = event => { if ((event.target as Element).matches('[name=repeat],[name=part]')) void previewWeekly(form) };
      void previewWeekly(form);
    }
    if (matchMedia('(pointer:coarse)').matches) form?.scrollIntoView({ block: 'nearest' });
    else form?.querySelector<HTMLElement>('[name=place]')?.focus();
  }
}
/** The day's parts in the order the sheet shows them: a part with an appointment
 *  before one without (J40), so a rehearsal in the evening comes before an
 *  empty afternoon; otherwise the day's own order. */
function partOrder(d: string): Part[] {
  const busy = (p: Part) => eventsOf(d, p).some(e => e.state !== 'geschrapt');
  return [...PARTS].sort((a, b) => +busy(b) - +busy(a));
}
/** Tonight's rehearsal or gig, on top of its day: the quick Foto/video into its night's album (lid and invaller). */
function nowHtml(d: string) {
  const evs = eventsOf(d).filter(e => e.state !== 'geschrapt' && isTonight(nightKey(e.day, e.part, e.id), new Date()));
  return evs.map(e => {
    const btn = shotButton(nightKey(e.day, e.part, e.id), true, 'pri');
    return `<div class="plnow ev-${e.kind}" data-ev="${e.id}"><span class="grow"><b>${eventName(e.kind)}${e.start ? ' ' + esc(e.start) : ''}</b> <span class="small">${e.part === 'middag' ? tr('firstday.afternoonNow') : tr('firstday.eveningNow')}${e.place ? ' · ' + esc(e.place) : ''}</span></span><a href="/opnames?dag=${e.day}&amp;event=${e.id}&amp;microfoon=1" class="btn sm">${icon('mic')} ${tr('firstday.record')}</a>${btn}</div>`;
  }).join('');
}
// Keep the event and all dependent rows intact until the grace period expires.
let deleting: { id: number; timer: number } | null = null;
function keepEvent() {
  if (deleting) clearTimeout(deleting.timer);
  deleting = null;
}
export const plannerBusy=()=>!!editing;
export const plannerDay=()=>openDay;
function openDayPanel(d: string) {
  const caption = matchMedia('(max-width:420px)').matches ? fmtDay(d,{ weekday:'short', day:'numeric', month:'short', year:'numeric' }) : fmtDay(d);
  // inspector() first: it runs the close handler of the day open before (which clears openDay).
  const b = inspector(caption, () => { keepEvent(); openDay = null; editing = null; emit('destination'); document.querySelector('.pday.sel')?.classList.remove('sel') });
  openDay = d; editing = null; emit('destination');
  // The inspector body is shared: replace whatever handlers the last panel set.
  b.onclick = dayClick; b.onsubmit = daySubmit; b.onchange = null; b.oninput = null;
  document.querySelectorAll('.pday.sel').forEach(x => x.classList.remove('sel'));
  document.querySelector(`.pday[data-day="${d}"]`)?.classList.add('sel');
  drawDay();
}
/** The part that was clicked in Maand, in view in the day sheet with its answer under the hand. */
function showPart(p: Part) {
  const kom = document.querySelector<HTMLElement>(`#inspB .plkom[data-part="${p}"]`);
  const sec = document.querySelector<HTMLElement>(`#inspB .plday .plpart[data-part="${p}"]`);
  if (!kom) sec?.scrollIntoView({ block: 'nearest' });
  const first = kom?.querySelector<HTMLElement>('[data-ans]') ?? sec?.querySelector<HTMLElement>('.plmine [data-ans]');
  first?.focus({ preventScroll: true });
}
/** Telt hier niet: my afwezig stops counting in this band (M27); the other bands and invalwerk keep it. */
async function awayOffHere() {
  const r = await api('PUT', '/api/me/afwezig/band', { member: me(), counts: false });
  if (!r.ok) return;
  toast(tr('firstday.awayNotHereDone'), 3500, 'nod');
  await load(); drawAll();
}
async function loadSetlists() {
  const r = await api<SetInfo[]>('GET', '/api/setlists');
  if (r.ok) setlists = r.j;
}
async function loadLearn() {
  learn = null;
  if (!app.me || (!may('beheer') && tier() !== 'invaller')) return;
  const r = await api<Learn | null>('GET', '/api/leerlijst', undefined, true); // null: no list
  if (r.ok) learn = r.j;
}

/** One way to propose a date (M26; band leader, 25 Dec 2026: "Voorstel wordt prikken"): a lid
 *  who is not sure yet asks the band with Datum prikken holding this one date. Invallers and
 *  coaches keep Voorstel: a round is the band's own. */
const askFirst = () => tier() === 'lid';
/** A lid's voorstel of a rehearsal or gig offers Datum prikken with its one date. */
const toRound = (e: Ev) => e.state === 'voorstel' && askFirst() && e.kind !== 'studio' && e.day >= today();
/** Prikken in the new-date form: a one-date round, then its share step (the group link first). */
async function askDate(f: HTMLFormElement, e: Partial<Ev>) {
  const fd = new FormData(f), submit = f.querySelector<HTMLButtonElement>('[type=submit]')!;
  if (submit.disabled) return;
  submit.disabled = true;
  const kind = e.kind === 'optreden' ? 'optreden' : 'repetitie';
  const r = await api<any>('POST', '/api/planner/rounds', { kind, title: roundTitle(eventName(kind), [openDay!], locale()), start: String(fd.get('start') || ''), place: String(fd.get('place') ?? '').trim(), options: [{ day: openDay, part: fd.get('part') }] });
  submit.disabled = false;
  if (!r.ok) { toast(tr('prik.saveFail'), 5000, 'shake'); return }
  if (editing?.ev === e) editing = null;
  await loadRounds(); await load(); drawAll();
  openShare(r.j);
}
/** A lid's voorstel from before (or through the API) becomes Datum prikken with its one date. */
async function proposalToRound(ev: Ev) {
  const r = await api<any>('POST', `/api/planner/events/${ev.id}/prik`, { rev: ev.rev, title: roundTitle(eventName(ev.kind), [ev.day], locale()) });
  if (!r.ok) { toast(r.status === 409 ? tr('firstday.lost') : tr('prik.notBare'), 6000, 'shake'); await load(); drawAll(); return }
  await loadRounds(); await load(); drawAll();
  openShare(r.j);
}

async function saveEvent(f: HTMLFormElement) {
  const e = editing!.ev, fd = new FormData(f);
  if (!e.id && (e.state as string) === 'prik') {
    if (e.kind !== 'studio') { await askDate(f, e); return }
    e.state = 'voorstel'; // a studio day is no rehearsal or gig round: it stays a voorstel
  }
  const repeat = !e.id && e.kind === 'repetitie' && fd.has('repeat');
  const scope = e.id && e.weekly_series && fd.get('scope') === 'following' ? 'following' : undefined;
  const body = { day: (e.id && e.weekly_series && fd.get('day')) || openDay, weekly: repeat || undefined, scope, part: fd.get('part'), kind: e.kind, start: fd.get('start') || '', place: fd.get('place'), note: fd.get('note'), setlist: +(fd.get('setlist') || 0), rev: e.rev, state: e.id ? undefined : e.state ?? 'bevestigd',
    details: e.kind === 'optreden' ? detailsOf(fd) : e.details ?? {} };
  const submit = f.querySelector<HTMLButtonElement>('[type=submit]')!;
  if (submit.disabled) return;
  submit.disabled = true;
  const r = await api<any>(e.id ? 'PUT' : 'POST', e.id ? `/api/planner/events/${e.id}` : '/api/planner/events', body);
  submit.disabled = false;
  if (r.ok && repeat) {
    if (editing?.ev === e) editing = null;
    await load(); refreshBadge();
    if (!editing) drawAll();
    toast(tr('rule.created', { day:fmtDay(r.j.day, { weekday:'long' }), n:r.j.count }), 5000, 'nod');
    return;
  }
  if (r.ok && scope) {
    if (editing?.ev === e) editing = null;
    await load(); refreshBadge(); drawAll();
    toast(tn('rule.savedFollowing', r.j.following ?? 0), 5000, 'nod');
    return;
  }
  if (r.status === 409) {
    const i = plan.events.findIndex(x => x.id === e.id);
    if (i >= 0) plan.events[i] = r.j.current;
    editing = null; drawGrid(); drawDay();
    toast(tr('firstday.lost'), 6000, 'shake');
    return;
  }
  if (!r.ok) { toast(tr('firstday.failedSave'), 5000, 'shake'); return }
  const copied = r.j.set_copied ? setlists.find(s => s.id === r.j.set_copied) : undefined;
  if (copied) void loadSetlists(); // the copy joins the band's sets
  const refresh = e.kind === 'repetitie' || plan.events.some(x=>x.id===e.id && x.kind==='repetitie');
  plan.events = plan.events.filter(x => x.id !== r.j.id).concat(r.j).sort((a, b) => a.day.localeCompare(b.day) || +(a.part === 'avond') - +(b.part === 'avond') || a.start.localeCompare(b.start));
  if (refresh) await load();
  editing = null; drawGrid(); drawDay();
  toast(`${eventName(r.j.kind)} ${r.j.state === 'voorstel' ? tr('firstday.proposed') : r.j.state === 'optie' ? tr('firstday.reserveDone') : tr('firstday.scheduleDone')}.${copied ? ' ' + copiedLine(copied.name, heldBy(copied, r.j.id)) : ''}`, copied ? 7000 : 4000, 'nod');
}

async function moveEvent(ev: Ev, to: EvState) {
  const r = await api<any>('PUT', `/api/planner/events/${ev.id}/state`, { state: to, rev: ev.rev });
  if (r.status === 409 && r.j?.current) {
    const i = plan.events.findIndex(x => x.id === ev.id);
    if (i >= 0) plan.events[i] = r.j.current;
    drawGrid(); drawDay();
    toast(tr('agenda.confirmStale'), 6000, 'shake');
    return;
  }
  if (!r.ok) { toast(tr('firstday.failedAction'), 5000, 'shake'); return }
  const i = plan.events.findIndex(x => x.id === ev.id);
  if (i >= 0) plan.events[i] = r.j;
  if (ev.kind === 'repetitie') await load();
  drawGrid(); drawDay();
  toast({ voorstel: ev.state === 'optie' ? tr('firstday.dateFreed') : tr('firstday.proposedAgain'), optie: tr('firstday.reserved'), bevestigd: tr('agenda.confirmDone'), geschrapt: tr('firstday.dateCancelled') }[to], 4000, 'nod');
}

// ---------- inspector: calendar feed ----------
function openFeed() {
  const b = inspector(tr('firstday.subscribe'), () => { feedUrl = '' });
  b.onsubmit = null; b.onchange = null; b.oninput = null;
  b.onclick = async e => {
    const t = (e.target as HTMLElement).closest<HTMLElement>('[data-f]');
    if (!t) return;
    const make = async () => {
      const r = await api<{ url: string }>('POST', '/api/planner/feed');
      if (!r.ok) { toast(tr('firstday.noLink'), 5000, 'shake'); return }
      plan.feed = true; feedUrl = r.j.url; drawFeed();
    };
    if (t.dataset.f === 'copy') toast((await copy(feedUrl)) ? tr('firstday.copied') : tr('firstday.copyFailed'));
    if (t.dataset.f === 'new') { if (plan.feed && !feedUrl) arm(t, tr('firstday.replace'), make); else make() }
    if (t.dataset.f === 'revoke') arm(t, tr('firstday.remove'), async () => {
      const r = await api('DELETE', '/api/planner/feed');
      if (r.ok) { plan.feed = false; feedUrl = ''; drawFeed(); toast(tr('firstday.removedLink')) } else toast(tr('firstday.removeFail'));
    });
  };
  drawFeed();
}
function drawFeed() {
  const b = $('inspB');
  const host = location.host, path = feedUrl ? new URL(feedUrl).pathname : '';
  b.innerHTML = `<p class="small">${tr('firstday.feedHelp')}</p>
    ${feedUrl ? `<h3>${tr('firstday.yourLink')}</h3><textarea class="code" readonly id="plFeedUrl" aria-label="${esc(tr('firstday.calendarLink'))}">${esc(feedUrl)}</textarea>
      <div class="row"><button class="pri" data-f="copy">${icon('copy')} ${tr('firstday.copy')}</button><a class="small" href="webcal://${esc(host + path)}">${tr('firstday.launch')}</a></div>
      <p class="small">${tr('firstday.storeLink')}</p>`
      : plan.feed ? `<p class="plok">${icon('check')} ${tr('firstday.active')}</p><p class="small">${tr('firstday.hiddenLink')}</p>`
        : `<p class="small">${tr('firstday.noFeed')}</p>`}
    <div class="row"><button data-f="new"${plan.feed ? '' : ' class="pri"'}>${plan.feed ? tr('firstday.newFeed') : tr('firstday.makeFeed')}</button>${plan.feed ? `<button data-f="revoke" data-tip="${esc(tr('firstday.stopFeed'))}">${tr('firstday.revoke')}</button>` : ''}</div>`;
}

// ---------- view ----------
function drawAll() {
  if (!app.me) {
    $('plHead').innerHTML = `<h2>${tr('rail.planner')}</h2>`;
    $('plGrid').innerHTML = `<div class="lempty" style="grid-column:1/-1"><akkoord-mascot follow></akkoord-mascot><p>${tr('firstday.unavailable')}</p></div>`;
    $('plLegend').hidden = true;
    document.getElementById('plList')?.replaceChildren();
    return;
  }
  $('plLegend').hidden = false;
  drawHead(); drawGrid();
  // A refresh that was already on its way when Plannen or Bewerken opened the form must not draw the form
  // again: that drops what was typed and ticked (Elke week) before it is saved.
  if (openDay && !(editing && document.getElementById('plForm')?.isConnected)) drawDay();
}

export async function showPlanner(m: string | null, following?:()=>boolean, wk?: string | null) {
  personalRound = null;
  listHold = ''; // M77: a fresh visit ranks afresh
  if (wk !== undefined) {
    // Agenda → Week (S79): /planner/week is this week, /planner/week/YYYY-MM-DD the week that holds that day.
    const mon = parseWeek(wk) ?? mondayOf(today());
    if (mon !== week) openDay = null;
    week = mon; month = mon.slice(0, 7);
    if (wk !== mon) history.replaceState(history.state, '', `/planner/week/${mon}` + location.search);
  } else {
    week = '';
    const want = parseMonth(m) ?? month;
    if (want !== month) { month = want; openDay = null }
    if (!m && here() !== '/planner') history.replaceState(null, '', '/planner');
  }
  drawAll();
  const url = location.href, q = new URLSearchParams(location.search);
  const target = Number(q.get('event'));
  await Promise.all([load(!following), loadSetlists(), loadLearn()]);
  if ((following && !following()) || location.href !== url) return;
  drawAll();
  // A link from a moment card (moments.ts) or an agenda: ?dag=YYYY-MM-DD opens that day;
  // &inval=<event>&inst=a,b opens Invaller zoeken on the event with those instruments on.
  const dag = q.get('dag');
  if (!target && dag && /^\d{4}-\d{2}-\d{2}$/.test(dag) && dag.slice(0, 7) === month) {
    const ev = +(q.get('inval') ?? 0);
    if (ev) presetInval(ev, (q.get('inst') ?? '').split(',').filter(Boolean));
    if(!following)history.replaceState(null, '', location.pathname);
    openDayPanel(dag);
    // &plannen=middag|avond (from a rehearsal agenda without a next one): the
    // planning form on that part, as if Plannen was tapped there.
    const part = q.get('plannen');
    if (part === 'middag' || part === 'avond') {
      document.querySelector<HTMLElement>(`#inspB .plpart[data-part="${part}"] [data-a=plan]`)?.click();
      document.querySelector(`#inspB .plpart[data-part="${part}"] form`)?.scrollIntoView({ block: 'center' });
    }
    if (ev) setTimeout(() => document.querySelector(`[data-inval="${ev}"]`)?.scrollIntoView({ block: 'center' }), 400);
  }
  if (!Number.isSafeInteger(target) || target <= 0 || !app.me || editing) return;
  let event = plan.events.find(x => x.id === target);
  if (!event) {
    // The date on an older notification may no longer be the event's month.
    const r = await api<Ev>('GET', `/api/planner/events/${target}`, undefined, true);
    if (location.href !== url) return;
    if (!r.ok) { if (isGone(r.status)) showGone('event'); else toast(tr('firstday.loadFail')); return }
    month = r.j.day.slice(0,7);
    await load();
    if (location.href !== url) return;
    event = plan.events.find(x => x.id === target);
    drawAll();
    if (!event) { toast(tr('firstday.loadFail')); return }
  }
  const answering = q.get('antwoord') === event.part && event.state !== 'geschrapt';
  if (!following && q.get('van') === 'mijnagenda') {
    const round: PersonalRound = { event, saving: false, open: true };
    await refreshRound(round);
    if (location.href !== url) return;
    personalRound = round;
  }
  history.replaceState(history.state, '', eventPath(event.day, target, Number(q.get('vraag'))) + (answering ? '&antwoord=' + event.part : '') + (personalRound ? '&van=mijnagenda' : ''));
  openDayPanel(event.day);
  const kom = document.querySelector<HTMLElement>(`#inspB .plkom[data-ev="${target}"]`);
  const card = kom ?? document.querySelector<HTMLElement>(answering ? `.plpart[data-part="${event.part}"]` : `.plev[data-ev="${target}"]`);
  if (card) { card.tabIndex = -1; card.focus({preventScroll:true}); card.scrollIntoView({block:'start'}) }
  const job = Number(q.get('crew'));
  if (!following && job > 0 && event.kind === 'optreden' && event.state === 'bevestigd') openCrew(event, job);
}

function go(m: string) {
  month = m; week = '';
  history.pushState(null, '', `/planner/${m}`);
  closeInspector();
  drawAll();
  load().then(drawAll);
}

export function initPlanner() {
  const style = document.createElement('style'); style.textContent = '.plev a.pllearn{display:inline-flex;align-items:center;gap:4px;color:var(--accent-text);font-weight:600}' + CSS + CSS_G24 + CSS_S79; document.head.append(style);
  // A compact chip legend under the grid; the long explanation folds behind Uitleg.
  // Six marks under the month (drawLegend, G24); the long explanation folds behind Uitleg.
  $('plLegend').innerHTML = `<div class="plchips"></div>
    <details class="plexpl"><summary>${tr('firstday.help')}</summary><p><span class="pp" style="--lv:50%"><span class="cnt">2/4</span></span> ${tr('firstday.legendFull')} <span class="pp new" style="--lv:0%"><span class="cnt">1/4</span></span> ${tr('firstday.legendChange')} <span class="pp stale" style="--lv:0%"><span class="cnt">1/4</span></span> ${tr('firstday.legendOld')} <span class="lgauto" aria-hidden="true"></span> ${tr('firstday.legendAuto')} <span class="evb lg st-geschrapt"><i>${tr('firstday.cancelled')}</i></span> ${tr('firstday.legendCancel')}</p>
    <p>${phoneWidth() && !mouse()
      ? tr('firstday.legendPhone')
      : mouse()
      ? tr('firstday.legendMouse')
      : tr('firstday.legendTouch')}</p>
    <p class="plfeed">${icon('calendar')} ${tr('firstday.personal')} <a href="/ik/agenda">${tr('firstday.myCalendar')}</a> ${tr('firstday.allBands')} <button class="sm" data-a="feed" data-tip="${esc(tr('firstday.linkTip'))}"${may('bandagenda') ? '' : ' hidden'}>${tr('firstday.link')}</button></p></details>`;
  $('plLegend').addEventListener('click', e => { if ((e.target as HTMLElement).closest('[data-a=feed]')) openFeed() });
  $('plHead').addEventListener('toggle', e => {
    const d = e.target as HTMLDetailsElement;
    if (d.matches?.('details.plchg')) chgOpen = d.open;
  }, true);
  $('plHead').addEventListener('click', e => {
    const t = e.target as HTMLElement;
    const a = t.closest<HTMLElement>('[data-a]')?.dataset.a;
    if (a === 'prev') { if (week) goWeek(addDays(week, -7)); else go(addMonths(month, -1)) }
    if (a === 'next') { if (week) goWeek(addDays(week, 7)); else go(addMonths(month, 1)) }
    if (a === 'today') { if (week) goWeek(mondayOf(today())); else go(isoLocal(new Date()).slice(0, 7)) }
    // The filter (G24): the button opens one bar; Wissen clears it, Klaar closes the bar.
    if (a === 'filter') { filterOpen = !filterOpen; drawHead(); $('plHead').querySelector<HTMLElement>(filterOpen ? '#plFilter [data-fmin="1"]' : '[data-a=filter]')?.focus({ preventScroll: true }); return }
    if (a === 'fdone') { filterOpen = false; drawHead(); $('plHead').querySelector<HTMLElement>('[data-a=filter]')?.focus({ preventScroll: true }); return }
    if (a === 'fclear') { saveFilter({ ...NO_FILTER, parts: [...NO_FILTER.parts] }); $('plHead').querySelector<HTMLElement>(filterOpen ? '#plFilter [data-fmin="1"]' : '[data-a=filter]')?.focus({ preventScroll: true }); return }
    if (t.closest('#plFilter') && filterClick(t)) return;
    if (a === 'seen') { e.preventDefault(); unseen = []; lastSeen = nowMs(); api('POST', '/api/planner/seen', undefined, true); drawAll() }
    if (a === 'confirmAll' || a === 'confirmMonth') confirmMine(a === 'confirmMonth');
    if (a === 'range') openAvailabilityRange(month === today().slice(0, 7) ? today() : month + '-01', me(), async () => {
      await load(); drawAll(); void askBadge(); void refreshTalk();
    });
    if (a === 'profile') openProfile();
    // Delen starts Datum prikken from the filter in view (G24): the same fields, set once.
    if (a === 'prik') void openPrik(month, () => { void load().then(drawAll) }, currentFilter());
    const ce = t.closest<HTMLElement>('[data-confirm-ev]')?.dataset.confirmEv;
    if (ce) { const ev = plan.events.find(x => x.id === +ce); if (ev) { (t.closest('button') as HTMLButtonElement).disabled = true; void moveEvent(ev, 'bevestigd') } return }
    const ad = t.closest<HTMLElement>('[data-askday]')?.dataset.askday;
    if (ad) { jumpToAsk(ad); return }
    const gd = t.closest<HTMLElement>('[data-goday]')?.dataset.goday;
    if (gd) { if (gd.slice(0, 7) !== month) { go(gd.slice(0, 7)); setTimeout(() => openDayPanel(gd), 0) } else openDayPanel(gd); return }
    if (a === 'bandlineup') void openBandLineup();
  });
  $('plGrid').addEventListener('click', e => {
    const t = e.target as HTMLElement;
    const day = t.closest<HTMLElement>('[data-day]')?.dataset.day;
    if (!day) return;
    if (week) { weekClick(t, day); return }
    // One tap on a part flips my answer (S74, as before G23): kan, misschien,
    // kan niet, open, with Ongedaan maken. The date and the rest of the cell
    // open the day; on a phone the whole day opens it (U87).
    const pp = t.closest<HTMLElement>('.pp');
    if (pp && flips(day)) { const p = pp.dataset.part as Part; void answerUndo(day, [p], nextAnswer(answers.get(key(me(), day, p)))); return }
    openDayPanel(day);
    if (pp) showPart(pp.dataset.part as Part);
  });
  // The list (G24): my labelled answers with Ongedaan maken, a face to fill in
  // for or remind, a date or a folded line to open the day on its part.
  $('plList').addEventListener('click', e => {
    const t = e.target as HTMLElement, row = t.closest<HTMLElement>('[data-day][data-part]');
    if (t.closest('[data-a=fordone]')) { forWho = 0; drawList(); document.querySelector<HTMLElement>('#plList .plrow .plans [data-ans]')?.focus({ preventScroll: true }); return }
    const sort = t.closest<HTMLElement>('[data-plsort]')?.dataset.plsort as 'most' | 'date' | undefined;
    if (sort) { setSetting('planSort', sort); listHold = ''; drawList(); $('plList').querySelector<HTMLElement>(`[data-plsort="${sort}"]`)?.focus({ preventScroll: true }); return }
    if (t.closest('[data-a=filteropen]')) { filterOpen = true; drawHead(); const f = $('plHead').querySelector<HTMLElement>('#plFilter [data-fpart]'); f?.scrollIntoView({ block: 'nearest' }); f?.focus({ preventScroll: true }); return }
    if (!row) return;
    const day = row.dataset.day!, part = row.dataset.part as Part;
    const ans = t.closest<HTMLElement>('.plans [data-ans]');
    // Answering in the list holds the order (M77) until the view changes.
    if (ans || t.closest('[data-face]')) listHold = listSig(currentFilter());
    const who = ans?.closest<HTMLElement>('[data-for]') ? forMember() : undefined;
    if (ans && who) { const a = ans.dataset.ans as Answer; void answerFor(day, part, who, answers.get(key(who.id, day, part)) === a ? undefined : a); return }
    if (ans) { const a = ans.dataset.ans as Answer; void answerUndo(day, [part], answers.get(key(me(), day, part)) === a ? undefined : a); return }
    const face = t.closest<HTMLElement>('[data-face]');
    if (face) { faceMenu(face, day, part, +face.dataset.face!); return }
    if (t.closest('[data-a=day]')) { openDayPanel(day); showPart(part) }
  });
  $('plList').addEventListener('toggle', e => { const d = e.target as HTMLDetailsElement; if (d.dataset?.fold) { if (d.open) foldOpen.add(d.dataset.fold); else foldOpen.delete(d.dataset.fold) } }, true);
  $('plGrid').addEventListener('keydown', gridKey);
  bindRounds($('plHead'), () => { void load().then(drawAll) }, () => currentFilter());
  // A mouse right click steps back on a part and closes the selected day.
  // Other dates, the keyboard and a long press still offer day actions.
  $('plGrid').addEventListener('contextmenu', e => {
    const t = e.target as HTMLElement, day = t.closest<HTMLElement>('[data-day]')?.dataset.day;
    if (byPress(e as PointerEvent) || contextSelection(t)) return;
    const pp = t.closest<HTMLElement>('.pp, .plwp:has(> .plwme[data-a=flip]) [data-a=flip]');
    if (day && pp && (week ? weekFlips(day) : flips(day))) { e.preventDefault(); const p = pp.closest<HTMLElement>('[data-part]')!.dataset.part as Part; void answerUndo(day, [p], prevAnswer(answers.get(key(me(), day, p)))); return }
    if (openDay && (!day || day === openDay)) { e.preventDefault(); closeInspector() }
  });
  onCtx($('plGrid'), target => {
    const day = target.closest<HTMLElement>('.pday[data-day]')?.dataset.day;
    if (!day) return null;
    const items: CtxItem[] = [
      { label: new Date(day + 'T12:00').toLocaleDateString(locale(), { weekday: 'long', day: 'numeric', month: 'long' }) },
      { label: tr('context.openDay'), icon: 'calendar', run: () => openDayPanel(day) },
    ];
    for (const e of eventsOf(day)) {
      if (e.state === 'geschrapt') continue;
      const kind = tr(e.kind === 'optreden' ? 'agenda.gig' : e.kind === 'studio' ? 'agenda.studio' : 'agenda.rehearsal');
      const when = e.start || tr(e.part === 'ochtend' ? 'agenda.morning' : e.part === 'middag' ? 'agenda.afternoon' : 'agenda.evening');
      items.push({ label: `${kind} · ${when}`, icon: 'open', run: () => nav(afspraakPath(e.id)) });
      if (e.setlist) items.push({ label: e.setlist_name || tr('context.setlist'), icon: 'list', run: () => nav('/setlijsten/' + e.setlist) });
    }
    return items;
  }, () => tr('context.day'), { sheet: true });
  bindLive();
}

function dayClick(e: MouseEvent) {
  if (!openDay) return;
  const t = e.target as HTMLElement, d = openDay;
  const reminder = t.closest<HTMLElement>('[data-remind]');
  if (reminder) {
    // The card may sit above its day part (a link to the event): ask the event.
    const id = +reminder.dataset.remind!, part = plan.events.find(x => x.id === id)?.part ?? reminder.closest<HTMLElement>('[data-part]')!.dataset.part!;
    void sendReminder(reminder, { event: id, day: d, part });
    return;
  }
  const weekly = t.closest<HTMLElement>('[data-weekly],[data-restore-weekly]');
  if (weekly) {
    const part = weekly.closest<HTMLElement>('[data-part]')!.dataset.part as Part;
    if (weekly.dataset.weekly === undefined) void setAnswer(d, part, undefined);
    else void setWeekly(d, part, weekly.dataset.weekly);
    return;
  }
  const forB = t.closest<HTMLElement>('[data-for]');
  if (forB) { answerForMenu(forB, d, forB.closest<HTMLElement>('[data-part]')!.dataset.part as Part, +forB.dataset.for!); return }
  if (t.closest('[data-away-off]')) { void awayOffHere(); return }
  const viaOk = t.closest<HTMLElement>('[data-viaok]');
  if (viaOk) { void setAnswer(d, viaOk.dataset.viaok as Part, viaOk.dataset.ansOf as Answer); return }
  // Every own answer in the sheet offers Ongedaan maken (G23).
  const all = t.closest<HTMLElement>('[data-all]');
  if (all) { void answerUndo(d, [...PARTS], (all.dataset.all || undefined) as Answer | undefined); return }
  const kom = t.closest<HTMLElement>('.plkom [data-ans]');
  if (kom) { const a = kom.dataset.ans as Answer, p = kom.closest<HTMLElement>('[data-part]')!.dataset.part as Part; void answerUndo(d, [p], kom.getAttribute('aria-pressed') === 'true' ? undefined : a); return }
  const ans = t.closest<HTMLElement>('[data-ans]');
  if (ans) { void answerUndo(d, [ans.closest<HTMLElement>('[data-part]')!.dataset.part as Part], (ans.dataset.ans || undefined) as Answer | undefined); return }
  const kind = t.closest<HTMLElement>('[data-kind]');
  if (kind && editing) { editing.ev.kind = kind.dataset.kind as Ev['kind']; kind.parentElement!.querySelectorAll('button').forEach(x => x.classList.toggle('on', x === kind)); const db = document.querySelector<HTMLElement>('#plForm .pldb'); if (db) db.hidden = editing.ev.kind !== 'optreden'; void previewWeekly(kind.closest('form')!); return }
  const st = t.closest<HTMLElement>('[data-state]');
  if (st && editing) { editing.ev.state = st.dataset.state as EvState; st.parentElement!.querySelectorAll('button').forEach(x => x.classList.toggle('on', x === st)); st.closest('#plForm')?.classList.toggle('prik', st.dataset.state === 'prik'); return }
  const b = t.closest<HTMLElement>('[data-a]');
  if (!b) return;
  const ev = plan.events.find(x => x.id === +(b.dataset.id ?? 0));
  if (deleting) { keepEvent(); drawDay() }
  switch (b.dataset.a) {
    case 'announce': if (ev) void gigSheet(ev.id); return;
    case 'delen': if (ev) void shareDate(ev); return;
    case 'more': {
      const id = +b.dataset.id!, box = document.getElementById('plMore' + id);
      if (moreOpen.has(id)) moreOpen.delete(id); else moreOpen.add(id);
      if (box) box.hidden = !moreOpen.has(id);
      b.setAttribute('aria-expanded', String(moreOpen.has(id)));
      if (moreOpen.has(id)) box?.querySelector<HTMLElement>('button,a')?.focus();
    } break;
    case 'findsub': openInval(+b.dataset.id!, JSON.parse(b.dataset.roles!)); break;
    case 'lineup': { const x = plan.events.find(x => x.id === +b.dataset.id!); if (x) void openEventLineup(x) } break;
    case 'takeover': { const x = plan.events.find(x => x.id === +b.dataset.id!); if (x) void takeOver(x, b.dataset.role!) } break;
    case 'asksub': { const x = plan.events.find(x => x.id === +b.dataset.id!); if (x) void askOwnSub(x, b.dataset.role!, +b.dataset.member!, b.dataset.name!) } break;
    case 'invitedate': { const x = plan.events.find(x => x.id === +b.dataset.id!); if (x) inviteForDate(b, x, b.dataset.role!) } break;
    case 'brief': { const x = plan.events.find(x => x.id === +b.dataset.id!); if (x) openPersonBrief(b, x) } break;
    case 'nextask': void goNextAsk({ day: b.dataset.day!, event: +(b.dataset.ev ?? 0) || undefined }); break;
    case 'undoDel': toast(tr('firstday.kept')); break;
    case 'plan': editing = { ev: { kind: 'repetitie', state: 'bevestigd', part: b.closest<HTMLElement>('[data-part]')!.dataset.part as Part } }; drawDay(); break;
    case 'edit': if (ev) startEdit(ev); break;
    case 'cancel': editing = null; drawDay(); break;
    case 'discuss': if (ev) void discuss('event', ev.id, ev.kind + ' · ' + ev.day); break;
    case 'sheet': if (ev) openDaySheet(ev); break;
    // Meer dagen tegelijk: a series of answers (a holiday) from the day sheet, the home of Kom je? (I09).
    case 'range': openAvailabilityRange(b.dataset.day ?? d, me(), async () => { await load(); drawAll(); void askBadge(); void refreshTalk(); drawKom() }); break;
    case 'state': if (ev) {
      const to = b.dataset.to as EvState;
      if (ev.kind==='optreden' && ev.state==='bevestigd') arm(b, to==='optie'?tr('firstday.reroll'):tr('firstday.tasks'), () => moveEvent(ev, to));
      else if (to === 'geschrapt') arm(b, tr('firstday.cancelAsk'), () => moveEvent(ev, to));
      else moveEvent(ev, to);
    } break;
    case 'del': if (ev) arm(b, ev.kind==='optreden' && ev.state==='bevestigd'?tr('firstday.dropTasks'):tr('firstday.dropAgenda'), () => startDelete(ev)); break;
    case 'stopRule': if (ev) arm(b, tr('rule.stopAsk'), () => void endRule(ev)); break;
    case 'toRound': if (ev) void proposalToRound(ev); break;
    case 'manage': { const items = manageItems(d), at = document.querySelector<HTMLElement>('#inspB .plkom [data-a=manage]'); if (items.length && at) menu(at, items, tr('firstday.dayMore'), 'end', { sheet: true }) } break;
  }
}
/** Delen for a date to come that still goes ahead, in view on every card (leader 22 Dec: open on a gig too); a gig's Taken moves under Meer, so the card keeps three actions in view (U59). */
const shares = (e: Ev) => e.state !== 'geschrapt' && e.day >= today();
/** Naar de groepsapp (E11): the date's line with its group link, answered signed out (G22). */
const shareDate = (e: Ev) => shareGroupDate(e, today(), `${eventName(e.kind)} · Akkoord`);
/** Deze en de volgende on Verwijderen (M25): the weekly rehearsal stops from this date on. */
async function endRule(ev: Ev) {
  const r = await api<{ deleted: number }>('DELETE', `/api/planner/events/${ev.id}?rev=${ev.rev}&scope=following`);
  if (!r.ok) { toast(r.status === 409 ? tr('firstday.deleteStale') : tr('firstday.deleteFailed'), 6000, 'shake'); await load(); drawAll(); return }
  await load(); drawAll();
  toast(tn('rule.stopped', r.j.deleted), 5000, 'nod');
}
/** Remove an event after 10 seconds, with Ongedaan maken in its place meanwhile. */
function startDelete(ev: Ev) {
  deleting = { id: ev.id, timer: window.setTimeout(async () => {
    deleting = null;
    if (openDay !== ev.day || !inspectorOpen() || editing) return;
    const r = await api('DELETE', `/api/planner/events/${ev.id}?rev=${ev.rev}`);
    if (r.ok || r.status === 404) {
      plan.events = plan.events.filter(x => x.id !== ev.id);
      if (ev.kind === 'repetitie') await load();
      toast(tr('firstday.deleted'));
    } else {
      toast(r.status === 409 ? tr('firstday.deleteStale') : tr('firstday.deleteFailed'));
      await load();
    }
    drawGrid(); if (openDay === ev.day && !editing) drawDay();
  }, 10000) };
  drawDay();
  document.querySelector<HTMLButtonElement>('[data-a=undoDel]')?.focus();
}
function daySubmit(e: SubmitEvent) {
  const f = e.target as HTMLFormElement;
  if (f.id !== 'plForm' || !editing) return;
  e.preventDefault();
  saveEvent(f);
}

function bindLive() {
  on('profile', async () => { if (app.me && $('vPlan').classList.contains('active') && !editing) { await load(); drawAll() } });
  on('me', () => {
    personalRound = null;
    plan = empty(); answers.clear(); confirmed.clear(); standing.clear(); unseen = []; lastSeen = Number.MAX_SAFE_INTEGER;
    if ($('vPlan').classList.contains('active')) showPlanner(month); else refreshBadge();
  });
  setInterval(() => { if (!document.hidden) refreshBadge() }, 30000);
  // Pick up the others' answers when coming back to the tab.
  addEventListener('visibilitychange', async () => {
    if (!document.hidden) refreshBadge();
    if (document.hidden || !app.me || !$('vPlan').classList.contains('active') || editing) return;
    const round = activeRound();
    await Promise.all([load(), round && !round.saving ? refreshRound(round) : null]);
    drawAll();
  });
  // A bandmate changed something: badge and grid follow at once.
  onLive(async e => {
    if (e.type === 'changed' && e.topic === 'rooms' && openDay && inspectorOpen()) void roomSummary($('inspB'),openDay);
    if (e.type !== 'changed' || e.topic !== 'planner') return;
    refreshBadge();
    if (!$('vPlan').classList.contains('active') || editing) return;
    await load(); drawAll();
  });
}

// ---------- the afspraak page (K47, UX §4ar): this day sheet's Kom je? for one appointment ----------
// The page reuses the day sheet's own parts (komHtml, slotStrip, whoHtml, the
// Invaller zoeken slot) and its calls (setAnswer, moveEvent), so the answer
// has one implementation and one place. The page writes what it shows (W22):
// Herinner and Invullen voor a bandmate (via) sit here too; status and
// moving the date stay in the Planner's day sheet, which the page links to.
let komHost: HTMLElement | null = null, komId = 0, komLoaded = false;
/** Mount Kom je?, the role slots and who comes for appointment id in host. */
export async function mountKom(host: HTMLElement, id: number, day: string) {
  komHost = host; komId = id; komLoaded = false;
  host.onclick = komClick; host.onsubmit = null;
  if (day.slice(0, 7) !== month) { month = day.slice(0, 7); openDay = null }
  drawKom();
  await refreshKom();
}
/** Reload the month and redraw (a live change, or back on the tab). */
export async function refreshKom() {
  if (!komHost?.isConnected || !app.me) return;
  await Promise.all([load(), loadLearn(), loadSetlists()]);
  komLoaded = true; drawKom();
}
function drawKom() {
  const host = komHost, e = plan.events.find(x => x.id === komId);
  if (!host?.isConnected) return;
  // Before the month loads: a placeholder; an appointment the planner does not show (aanhang): nothing.
  if (!e) { host.hidden = komLoaded; host.innerHTML = komLoaded ? '' : `<p class="small">${tr('common.loading')}</p>`; return }
  host.hidden = false;
  const c = cov(e.day, e.part), live = e.state !== 'geschrapt';
  // Herinner beside who has not answered, and a face opens Wat zei Noor? (W22, as on the day sheet).
  host.innerHTML = `${live ? komLine(e) : ''}
    ${live && komRemind(e) ? waitLine(c.by.geen, e, true) : ''}
    ${learnLine(e)}
    ${live ? slotStrip(e.day, e.part, e) : ''}
    <h4 class="plwhoh">${tr('firstday.whoCan')}</h4>${whoHtml(e.day, e.part, true)}
    ${invalFor(e, today()) ? invalSlot(e.id, needRoles(c)) : ''}`;
  fillInval(host);
  void markBriefs(host, e.id);
}
/** Kom je? on the afspraak page (I09): the page does not answer itself. It
 *  says how you and the band stand in one line; a tap opens the day sheet
 *  over the page, the answer is given there, and the line follows it.
 *  (Elsewhere Vandaag, Begin hier, the month, Week and the list answer in place.) */
function komLine(e: Ev) {
  const mine = answers.get(key(me(), e.day, e.part)), c = cov(e.day, e.part), ask = komAsks(e);
  const you = mine ? tr('onehome.you', { answer: answerLabels()[mine].toLowerCase() }) : ask ? tr('agenda.answerLink') : '';
  return `<button type="button" class="afkomline${ask && !mine ? ' ask' : ''}" data-a="openday" data-ev="${e.id}" aria-haspopup="dialog"${mine ? ` data-mine="${mine}"` : ''}>
    <span class="grow">${you ? `<b>${esc(you)}</b> · ` : ''}<span>${esc(decideCounts(c))}</span></span>
    <span class="afkomgo">${esc(mine || !ask ? tr('onehome.change') : tr('onehome.answer'))} ${icon('right')}</span></button>${mine || ask ? coversLine(e, 'afkomcov') : ''}`;
}
/** The day sheet over the current page, on appointment id's Kom je? (I09):
 *  Vandaag's question line and the afspraak page open it here, in place. */
export async function openKomSheet(id: number, day: string) {
  if (day.slice(0, 7) !== month || !plan.events.some(x => x.id === id)) {
    month = day.slice(0, 7); openDay = null;
    await Promise.all([load(), loadLearn(), loadSetlists()]);
  }
  openDayPanel(day);
  const kom = document.querySelector<HTMLElement>(`#inspB .plkom[data-ev="${id}"]`) ?? document.querySelector<HTMLElement>(`#inspB .plev[data-ev="${id}"]`);
  if (kom) { kom.tabIndex = -1; kom.focus({ preventScroll: true }); kom.scrollIntoView({ block: 'start' }) }
}
function komClick(ev: MouseEvent) {
  const t = ev.target as HTMLElement, e = plan.events.find(x => x.id === komId);
  if (!e || t.closest('[data-inval]')) return;
  if (t.closest('[data-a=openday]')) { void openKomSheet(e.id, e.day); return }
  const reminder = t.closest<HTMLElement>('[data-remind]');
  if (reminder) { void sendReminder(reminder, { event: e.id, day: e.day, part: e.part }); return }
  const forB = t.closest<HTMLElement>('[data-for]');
  if (forB) { answerForMenu(forB, e.day, e.part, +forB.dataset.for!); return }
  const viaOk = t.closest<HTMLElement>('[data-viaok]');
  if (viaOk) { void setAnswer(e.day, e.part, viaOk.dataset.ansOf as Answer).then(drawKom); return }
  const ans = t.closest<HTMLElement>('.plkom [data-ans]');
  if (ans) {
    const a = ans.dataset.ans as Answer;
    void answerUndo(e.day, [e.part], answers.get(key(me(), e.day, e.part)) === a ? undefined : a).then(drawKom);
    drawKom(); komHost?.querySelector<HTMLElement>(`.plkom [data-ans="${a}"]`)?.focus({ preventScroll: true });
    return;
  }
  const b = t.closest<HTMLElement>('[data-a]');
  switch (b?.dataset.a) {
    case 'state': void moveEvent(e, b.dataset.to as EvState).then(drawKom); break;
    case 'findsub': openInval(e.id, JSON.parse(b.dataset.roles!)); drawKom(); break;
    case 'lineup': void openEventLineup(e); break;
    case 'takeover': void takeOver(e, b.dataset.role!); break;
    case 'asksub': void askOwnSub(e, b.dataset.role!, +b.dataset.member!, b.dataset.name!); break;
    case 'invitedate': inviteForDate(b, e, b.dataset.role!); break;
    case 'brief': openPersonBrief(b, e); break;
    // The day sheet's Volgende (another day that asks) opens that day's own page.
    case 'nextask': nav(b.dataset.ev ? afspraakPath(+b.dataset.ev) : eventPath(b.dataset.day)); break;
  }
}
