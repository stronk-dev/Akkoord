import { serverProblem } from './serverproblem.ts';
import { beginMark } from './beginhier.ts';
import { locale, t as uiText, tn, uiAttribute, uiTable } from './i18n.ts';
import { mountAgendaLive, mountEventLive } from './scenelive.ts';
import { mountLive } from './broadcast.ts';
import { t as liveText } from './i18n.ts';
import { coffeeButton } from './coffee.ts';
import { gigSheet, audienceLine } from './gigannounce.ts';
import { previewHtml } from './preview.ts';
import { knowsText } from './reppure.ts';
import type { Knows } from './repertoire.ts';
import { viewSwitch } from './regionmap.ts';
import { eventPath } from './destinations.ts';
// The scene (the Scene rail item, sceneview.ts): the hub agenda of events bands share beyond
// themselves, and an event's page with RSVPs; for an open jam also signups
// per instrument, the voted song pool (chords + scat), the suggested
// line-up and the night's takes. The server trims everything to the viewer
// (internal/server/social.go); this file only draws and sends.
// DESIGN §7.0.2, UX §4n.

import { $, esc, api, app, copy, modal, toast, inspector, tier, menu, settings, setSetting, type CtxItem, may, musician } from './core.ts';
import { hostNight, type WalkIn, type WalkInInvite } from './hostnight.ts';
import type { Place } from './jamboard.ts';
import { loadRegions, regionOptions, type Region } from './regions.ts';
import { icon } from './icons.ts';
import { firstStep } from './firststep.ts';
import { volHtml } from './listen.ts';
import { switchTo } from './bands.ts';
import { showScat, type Scat } from './scat.ts';
import { reportButton } from './report.ts';
import { costsSlot, fillCosts } from './wbw.ts';
import { samenHtml, samenClick, playedHint, type Samen } from './samen.ts';
import { jamCallHtml, jamCall, type JamCall } from './invaller.ts';
import { instSelect, instValue, instStyle, wireInst, showInst } from './instpick.ts';
import { withHelpItem } from './objectpage.ts';

export type SceneRoute = { kind: 'scene' } | { kind: 'sceneEvent'; id: number };

interface Ev {
  venue?: string; city?: string;
  level: string;
  series?: {ordinal: number; weekday: number; following?: boolean};
  id: number; rev: number; scene_rev: number; band: number; band_name: string; day: string; part: string; start: string; plan_kind: string; state: string;
  visibility: string; effective: string; kind: string; region: string; region_name?: string; address?: string; blurb: string; approval: boolean;
  guest_cap: number; play_cap: number; rules: string; share_lyrics: boolean; votes_locked: boolean; public?: boolean;
}
interface LiveNotice { live_notice?: boolean; live_recording?: boolean }
const liveNotice=(e:LiveNotice)=>e.live_notice?`<span class="scgap" data-live-notice>${esc(liveText(e.live_recording?'livepub.recorded':'livepub.broadcast'))}</span>`:'';
interface Item extends Ev, LiveNotice { match?: string; genres?: string[]; followed: boolean; mine?: string; others?: boolean; host?: boolean; faces?: { name: string }[] }
interface RSVP { id: number; member: number; name: string; band: string; aanhang?: boolean; category: string; instrument?: string; status: string; show_name: boolean; note?: string; played_with?: boolean }
interface Person { coffee?: number; name: string; band: string; category: string; instrument?: string; aanhang?: boolean; played_with?: boolean }
interface Inst { instrument: string; cap: number; full: boolean }
interface Pool { id: number; title: string; key?: string; band?: string; from_host: boolean; has_song: boolean; added: boolean; original: boolean; suggested_by?: string; votes: number; mine: boolean }
interface Slot { instrument: string; player: number; name: string }
interface Row { song: number; title: string; votes: number; slots: Slot[] }
interface Take { song?: string; publisher?: string; linked?: boolean; id: number; name: string; day: string; duration: number }
interface Page extends LiveNotice {
  announcement?: { followers: boolean; scene: boolean; public: boolean; plein: number; at: number };
  event: Ev; host: boolean; acting: boolean; followed: boolean; host_slug?: string; profile: { name: string; band: string; tier: string };
  can_play: boolean; mine?: RSVP; audience?: boolean; people: Person[]; rsvps?: RSVP[];
  instruments?: Inst[]; pool?: Pool[]; pool_knows?: Knows; lineup?: Row[]; takes?: Take[]; lyrics_now?: boolean; candidate_takes?: Take[];
  walkins?: WalkIn[]; walkin_invite?: WalkInInvite; places?: Place[]; // walk-ins and the board's places (hostnight.ts), the host only
  samen?: Samen; // Jam follow-up (samen.ts): players, from the day after
  public_agenda?: boolean; page_gig?: boolean; // the host: Openbaar is offered; a gig already Openbaar on the band page
  cohost?: boolean; // a night hosted by a person: its host named you co-host, so you may start its stream
  // The jam-oproep (invaller.ts), the acting host only: what was called, what may be, the weekly dates.
  calls?: JamCall[]; call_instruments?: string[]; call_can?: { ok: boolean; code?: string; message?: string }; call_limits?: { dates: string[]; dates_max: number; last_minute: boolean };
}

export const KIND_NL: Record<string, string> = uiTable(() => ({ gig: uiText('firstsub.gig'), jam: uiText('firstsub.open'), open: uiText('firstday.openRehearsal') }));
const VIS_NL: Record<string, string> = uiTable(() => ({ band: uiText('live.band'), aanhang: uiText('talk.audAanhang'), hub: uiText('uiScene.sceneIedereenDieIsIngelogd') }));
const STATUS_NL: Record<string, string> = uiTable(() => ({ going: uiText('uiScene.jeBentAangemeld'), waitlist: uiText('uiScene.jeStaatOpDeWachtlijst'), pending: uiText('uiScene.wachtOpDeHost'), removed: uiText('uiScene.deHostHeeftJeAfgemeld') }));
const PART_NL: Record<string, string> = uiTable(() => ({ middag: uiText('agenda.afternoon'), avond: uiText('agenda.evening') }));

const CSS = `
.scfind{display:flex;flex-wrap:wrap;gap:6px}
.scfind a{display:inline-flex;align-items:center;min-height:44px;gap:6px}
#scNight{border:1px solid var(--line);border-radius:12px;background:var(--card);padding:0 12px}
#scNight summary{cursor:pointer;min-height:52px;padding:14px 0;font-size:17px;font-weight:700}
.nightpair,.nightsteps{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px;overflow-wrap:anywhere}
.nightpair strong{display:block;font-size:18px}
.nightpair>:first-child{font-weight:700}
.nightpart{padding:9px 0;border-top:1px solid var(--line);margin-top:8px;overflow-wrap:anywhere}
.nightpart b{display:block;font-size:14px;color:var(--mut);margin-bottom:3px}
.nightsteps{margin-top:10px}
.nightsteps button{min-height:52px;font-size:17px}
.scwrap{display:grid;gap:10px;align-content:start;max-width:820px;width:100%}
#scAgenda{min-width:0;grid-template-columns:minmax(0,1fr)}
#scAgenda>.scOptions,#scAgenda>.scResults{display:contents}
@media(min-width:1100px){
  #scAgenda{grid-template-columns:minmax(320px, .85fr) minmax(0,1.6fr);gap:24px}
  #scAgenda>.scOptions,#scAgenda>.scResults{display:grid;align-content:start;grid-template-columns:minmax(0,1fr);min-width:0;gap:12px}
  #scAgenda .scOptions>p{margin:0;line-height:1.55}
  #scAgenda .scOptions .scfilter{align-items:center;gap:8px}
  #scAgenda .scOptions label{flex:1 1 11rem;min-width:0}
  #scAgenda .scOptions select{flex:1;min-width:0;max-width:100%}
  #scAgenda .scOptions #scPeriods button{overflow-wrap:anywhere}
  #scAgenda .scResults .rmtools{margin-top:0}
}
#scPeriods,#scDays{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:4px}
#scPeriods button,#scDays button,.scfilter button,.scfilter select,#scAgenda .sctacts :is(a.btn,button){min-height:44px}
#scPeriods button{padding:0 3px;font-size:14px;white-space:normal}
#scPeriods button[aria-pressed=true]{background:var(--ink);color:var(--bg);border-color:var(--ink)}
#scDays{grid-template-columns:repeat(7,minmax(0,1fr))}
#scDays button{display:grid;gap:4px;justify-items:center;align-content:center;min-height:52px;padding:4px}
#scDays button::after{content:'';height:6px;width:6px;border-radius:50%}
#scDays button:enabled::after{background:var(--acc)}
#scDays[hidden]{display:none}
#scList h3{margin:14px 0 7px;font-size:16px;scroll-margin-top:12px}
#scList h3:first-child{margin-top:0}
.scfilter{display:flex;flex-wrap:wrap;gap:6px;align-items:center}
.scfilter select{max-width:180px}
#scPeople .scpill{max-width:100%;white-space:normal;overflow-wrap:anywhere}
#scResetRegion{display:none}
.scgap{color:light-dark(#17683b,#89dda8);font-weight:600;font-size:14px;overflow-wrap:anywhere}
.scfilter label{display:flex;align-items:center;gap:5px}
#scAgenda .sctacts a.btn{display:inline-flex;align-items:center}
@media(max-width:900px){#scDays{display:none}}
@media(max-width:700px){
  .scfilter{flex-wrap:nowrap;overflow-x:auto;min-width:0}
  .scfilter>*{flex:none}
  #scResetRegion:not([hidden]){display:inline-flex;align-items:center}
  .scfilter button.sm{padding-inline:8px}
  #scLevel{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:4px}
  #scLevel>span{display:none}
  #scLevel button.sm{white-space:normal;line-height:1.2;padding:4px;font-size:13px}
  #scPeriods button{font-size:13px}
}

.scfilter button[aria-pressed=true]{background:var(--action);border-color:var(--action);color:#fff}
.sclist{list-style:none;margin:0;padding:0;display:grid;gap:6px}
.sclist li{display:grid;grid-template-columns:minmax(0,1fr) auto;align-items:center;border:1px solid var(--line);border-radius:12px;background:var(--card);overflow:hidden}
.sclist li>a{display:grid;grid-template-columns:auto minmax(0,1fr);gap:4px 12px;align-items:center;padding:10px 12px;color:inherit;text-decoration:none;min-width:0}
.scdate{display:grid;justify-items:center;min-width:52px;border-radius:10px;background:var(--bg);border:1px solid var(--line);padding:4px 6px;line-height:1.1}
.scdate b{font-size:22px}.scdate span{font-size:11px;text-transform:uppercase;color:var(--mut);letter-spacing:.04em}
.scdate .wd{font-size:10.5px}
.scbody{display:grid;gap:3px;min-width:0}.scbody>b{overflow:hidden;text-overflow:ellipsis}
.scwho{display:flex;align-items:center;gap:6px;font-size:12.5px;color:var(--mut)}
.scfaces{overflow-wrap:anywhere}.scgroup{display:grid;gap:4px}.scgroup h4{margin:0;font-size:14px}
#scSeries [data-series]{min-height:44px}
.sctacts{display:flex;flex-wrap:wrap;flex-direction:column;gap:6px;align-items:flex-end;padding:8px 12px 8px 0}
.sctacts .btn,.sctacts button{white-space:nowrap}
/* On a phone (U93): the intro behind ⓘ, the links under ⋯, Regio and Lijst/Kaart under Filter. */
.scph{display:none}
@media(max-width:700px){
  #scAgenda .scph,.tkmain>header .scph{display:inline-flex;align-items:center;justify-content:center;gap:4px;min-width:44px;min-height:44px}
  #scFilt[aria-pressed=true]{background:var(--ink);color:var(--bg)}
  #scLinks,#scRegionL,#scAgenda #scViews .rmtools{display:none}
}
@media (pointer:coarse){#scAgenda .scph,.tkmain>header .scph{min-width:44px;min-height:44px}} /* COH-12: the same targets for a finger at any width */
@media(max-width:560px){.sclist li{grid-template-columns:1fr}.sctacts{flex-direction:row;justify-content:flex-end;padding:0 12px 10px}}
.scpill{display:inline-block;border:1px solid var(--line);border-radius:999px;padding:0 8px;font-size:12px;white-space:nowrap}
.scpill.going{background:var(--ok-fill);border-color:var(--ok-fill);color:#fff}
.scfacts{display:grid;gap:4px}
.scinsts{list-style:none;margin:4px 0;padding:0;display:grid;gap:6px}.scinst{display:grid;grid-template-columns:minmax(0,1fr) 6.5em auto;gap:6px;align-items:center}.scinst input[name=jcap]{min-width:0}
.scsec{border:1px solid var(--line);border-radius:12px;padding:10px 12px;background:var(--card);display:grid;gap:8px}
.scsec h3{margin:0;font-size:15px;display:flex;gap:6px;align-items:center}
.scppl{list-style:none;margin:0;padding:0;display:flex;flex-wrap:wrap;gap:6px}
.scsec .scpoolhead{flex-wrap:wrap;gap:6px 10px}.scpoolhead .scmine{display:inline-flex;align-items:center;gap:4px;font-size:13px;font-weight:500;color:var(--mut)}.scmine .ic{width:14px;height:14px}
.scpool{list-style:none;margin:0;padding:0;display:grid;gap:4px}
.scpool li{display:flex;gap:8px;align-items:center;flex-wrap:wrap}
.scpool li .grow{flex:1;min-width:140px;overflow-wrap:anywhere}
@media(max-width:560px){
  .scpool li .grow{flex-basis:100%}
  .scpool li>.small:nth-child(2){margin-right:auto}
  .scpool li+li{border-top:1px solid var(--line);margin-top:5px;padding-top:9px}
  .scpool li button{min-height:38px}
}
.scvote[aria-pressed=true]{background:var(--action);border-color:var(--action);color:#fff}
.sclineup{width:100%;border-collapse:collapse;font-size:14px}
.sclineup td,.sclineup th{border-top:1px solid var(--line);padding:4px 6px;text-align:left;vertical-align:top}
.sccancel{background:#c92a2a;color:#fff;border-radius:10px;padding:6px 10px}
.sclyr{white-space:pre-wrap;font-family:inherit;margin:0}
#scPublic{margin:2px 0 0 29px;padding:8px 10px;border-left:3px solid var(--acc);background:var(--bg);border-radius:0 8px 8px 0}
#scPublic[hidden]{display:none}
#scPublic .check{font-weight:600}#scPublic a{color:var(--accent-text)}#scPublic .small{display:block;font-weight:400;margin-top:2px}
`;
function css() {
  if (document.getElementById('sceneCss')) return;
  document.head.append(Object.assign(document.createElement('style'), { id: 'sceneCss', textContent: CSS }));
}

const dayOf = (d: string) => new Date(d + 'T12:00');
const longDay = (d: string) => dayOf(d).toLocaleDateString(locale(), { weekday: 'long', day: 'numeric', month: 'long' });
const when = (e: Ev) => `${longDay(e.day)}, ${PART_NL[e.part] ?? e.part}${e.start ? ` ${e.start}` : ''}`;
const monthlyLabel = ({ordinal, weekday}: NonNullable<Ev['series']>) =>
  uiText('socialMsg.monthly', {n: ordinal, day: new Date(2023, 0, 1 + weekday).toLocaleDateString(locale(), {weekday:'long'})});

// Preview the same ordinal weekday as monthlyWeekdays, in calendar days.
// Work at noon so crossing a daylight-saving boundary keeps the date.
function previewSeries(f: HTMLFormElement) {
  const count = f.querySelector<HTMLSelectElement>('[name=monthly_count]');
  if (!count) return;
  const out = f.querySelector<HTMLElement>('#scDates')!;
  const day = dayOf(f.querySelector<HTMLInputElement>('[name=day]')!.value);
  out.textContent = '';
  count.setCustomValidity('');
  if (count.disabled || !+count.value || !Number.isFinite(day.getTime())) return;
  const dates: string[] = [];
  for (let month = 0; dates.length < +count.value; month++) {
    const next = new Date(day.getFullYear(), day.getMonth() + month, 1, 12);
    if (next.getFullYear() > 2100) {
      count.setCustomValidity(uiText('uiScene.kiesMinderDatumsDeAgenda'));
      out.textContent = count.validationMessage;
      return;
    }
    const m = next.getMonth();
    next.setDate(1 + (day.getDay() - next.getDay() + 7) % 7 + 7 * Math.floor((day.getDate() - 1) / 7));
    if (m === next.getMonth()) dates.push(next.toLocaleDateString(locale(), {day:'numeric', month:'short', year:'numeric'}));
  }
  out.textContent = `${monthlyLabel({ordinal: Math.ceil(day.getDate() / 7), weekday: day.getDay()})}. ${dates.join(' · ')}${uiText('uiScene.deZichtbaarheidHuisregelsEnPlaatsen')}`;
}

const back = (href: string, label: string) => `<a class="sm btn tkback" href="${href}" aria-label="${esc(label)}">${icon('back')}</a>`;

// The agenda's kind and region: the account's last choice (J42), read again when the agenda opens.
const levels: Record<string, string> = uiTable(() => ({ all: uiText('uiScene.alleNiveaus'), beginners: uiText('uiScene.beginnersWelkom'), advanced: 'Gevorderd' }));
const levelOptions = (value: string) => Object.entries(levels).map(([id, name]) => `<option value="${id}"${id === value ? ' selected' : ''}>${name}</option>`).join('');
let levelFilter = '', kindFilter = '', regionFilter = '', genreFilter = '', period = 'week', matchOnly = false;
function keptAgenda(local: string, prefer: boolean) {
  const k: Record<string, unknown> = settings.agendaFilter ?? {};
  levelFilter = typeof k.level === 'string' && Object.hasOwn(levels,k.level) ? k.level : '';
  kindFilter = ['gig', 'jam', 'open'].includes(k.kind as string) ? k.kind as string : '';
  regionFilter = typeof k.region === 'string' ? k.region.slice(0, 60) : local;
  genreFilter = typeof k.genre === 'string' ? k.genre.slice(0, 100) : '';
  period = k.period === 'tonight' || k.period === 'series' ? k.period : 'week';
  matchOnly = k.match === undefined ? prefer : k.match === '1';
}
const keepAgenda = () => setSetting('agendaFilter', { level: levelFilter, kind: kindFilter, region: regionFilter, genre: genreFilter, period, match: matchOnly ? '1' : '0' });

/** Draw the scene route into Scene's pane. */
export async function showScene(main: HTMLElement, r: SceneRoute) {
  css();
  if (r.kind === 'scene') { cur = null; ++request; return showAgenda(main) }
  return showEvent(main, r.id);
}

// ---------- the hub agenda ----------

/** Only the names visible to this profile. */
function facesHtml(i: Item) {
  if (!i.faces?.length) return '';
  return `<span class="scwho scfaces">${esc(uiText(i.others ? 'sceneView.goingOthers' : 'sceneView.going', { names: i.faces.map(x => x.name).join(', ') }))}</span>`;
}

function seriesButton(e: Ev, host?: boolean) {
  if (!e.series || (!e.series.following && (host || e.kind !== 'jam' || e.state !== 'bevestigd' || e.effective === 'band'))) return '';
  const on = !!e.series.following;
  const title = uiText(on ? 'sceneView.seriesUnfollow' : 'sceneView.seriesFollow', { band: e.band_name, when: monthlyLabel(e.series) });
  return `<button type="button" class="sm" data-series="${e.id}" aria-pressed="${on}" aria-label="${esc(title)}">${icon(on ? 'check' : 'star')} ${liveText(on ? 'publish.following' : 'publish.follow')}</button>`;
}

async function toggleSeries(button: HTMLButtonElement) {
  const on = button.getAttribute('aria-pressed') !== 'true';
  button.disabled = true;
  const r = await api('PUT', `/api/scene/events/${button.dataset.series}/series-follow`, { on });
  button.disabled = false;
  if (!r.ok) { failed(r); return false }
  toast(on ? uiText('uiScene.jeVolgtDezeVasteAvond') : uiText('uiScene.jeVolgtDezeVasteAvond2'), 4500, 'nod');
  return true;
}

/** Ik kom and In je agenda on a tile: a guest's answer without opening the page
 *  (a jam's meespelen and the house rules stay on the page). */
function tileActs(i: Item) {
  if (i.mine === 'going') return `<span class="scpill going">${uiText('firstscene.going')}</span><a class="btn sm" href="/ik/agenda">${icon('calendar')} ${uiText('uiScene.inJeAgenda')}</a>`;
  if (i.mine) return `<span class="scpill">${esc(i.mine === 'waitlist' ? uiText('uiScene.wachtlijst') : 'Aangevraagd')}</span>`;
  if (i.host) return '';
  if (i.kind !== 'gig' && tier() !== 'aanhang' && musician()) return `<a class="btn sm" href="/scene/${i.id}#meespelen">${uiText('firstsub.join')}</a>`;
  return `<button class="sm" data-come="${i.id}">${icon('check')} ${uiText('uiScene.ikKom')}</button>`;
}
/** An empty week (P0-44): *Zet een vaste avond op* opens the one Vaste avond form
 *  (host, date, who sees it and Herhalen in one sheet, E60 review); a band's lid may host
 *  it as the band or as themselves, anyone else as themselves, who may also organise one night. */
function firstNight(title: string) {
  const series = { href: '/scene/spelen?vaste-avond=1', label: uiText('firstStep.series'), icon: 'repeat' as const, primary: true };
  return may('beheer')
    ? firstStep('scFirst', title, uiText('firstStep.seriesText'), [series])
    : firstStep('scFirst', title, uiText('firstStep.soloText'), [series, { href: '/scene/spelen?organiseren=1', label: uiText('uiScene.eenAvondOrganiseren'), icon: 'plus' }]);
}
/** The one Vaste avond form (`/scene/spelen?vaste-avond=1`). A lid of a band chooses the band
 *  or themselves as host (switching keeps the date and the text); anyone else hosts as
 *  themselves. Who may not organise yet (no name, probation, frozen) reads why under the
 *  choice. The three-step path (Agenda, Zichtbaarheid, Herhalen) stays. */
async function showSeriesNew(main: HTMLElement, j: { organize: { ok: boolean; message?: string }; organizer: string; today: string; local: string }) {
  await loadRegions();
  if (!main.isConnected) return;
  const me = app.me;
  const vaste: Vaste = { band: me && tier() === 'lid' && may('beheer') && me.workspace?.id ? me.workspace.name : undefined, self: j.organizer || me?.name || '' };
  document.title = `${uiText('uiScene.vasteAvondTitel')} · Akkoord`;
  const draw = (host: 'band' | 'self', keep?: FormData) => {
    const band = host === 'band' && !!vaste.band;
    const event: Ev = { id:0, rev:0, scene_rev:0, band: band ? me!.workspace.id : 0, band_name: band ? vaste.band! : j.organizer, day:j.today, part:'avond', start:'20:00', plan_kind:'optreden', state:'bevestigd',
      visibility:'hub', effective:'hub', kind:'jam', region:j.local, blurb:'', approval:false, guest_cap:0, play_cap:0, rules:'', share_lyrics:false, votes_locked:false, level:'all' };
    main.innerHTML = `<header>${back('/scene/spelen',liveText('publish.back'))}<h2>${uiText('uiScene.vasteAvondTitel')}</h2></header>
      <div class="tkpanel scwrap" id="scSeriesNew">${band || j.organize.ok ? hostHtml({event}, vaste) : `<section class="scsec">${hostChoice(vaste, false)}<p id="scWhy">${esc(j.organize.message ?? '')}</p></section>`}</div>`;
    const f = main.querySelector<HTMLFormElement>('#scHost');
    main.querySelectorAll<HTMLInputElement>('#scSeriesNew [name=host]').forEach(x => x.addEventListener('change', () => draw(x.value === 'band' ? 'band' : 'self', f ? new FormData(f) : keep)));
    if (!f) return;
    if (keep) for (const n of ['day', 'part', 'start', 'region', 'level', 'blurb', 'address', 'rules', 'guest_cap', 'monthly_count']) {
      const el = f.elements.namedItem(n) as HTMLInputElement | null, v = keep.get(n);
      if (el && typeof v === 'string' && v) el.value = v;
    }
    wireHost(f);
    f.onsubmit = ev => { ev.preventDefault(); void saveVaste(f, event) };
  };
  draw(vaste.band ? 'band' : 'self');
}

async function showAgenda(main: HTMLElement) {
  document.title = liveText('landing.ss1H') + ' · ' + liveText('rail.scene') + ' · Akkoord';
  const r = await api<{ organize: {ok:boolean; message?:string}; organizer:string; public_agenda?: boolean; items: Item[]; regions: Region[]; today: string; local: string; prefer_match: boolean }>('GET', '/api/scene/agenda');
  if (!main.isConnected) return;
  if (!r.ok) { main.innerHTML = `<p class="tkpanel">${uiText('uiScene.deAvondenKondenNietWorden')}</p>`; return }
  const {items, regions, today} = r.j;
  if (new URLSearchParams(location.search).has('vaste-avond')) return showSeriesNew(main, r.j);
  if (new URLSearchParams(location.search).has('organiseren')) {
    const {organize, organizer} = r.j;
    await loadRegions();
    if (!main.isConnected) return;
    const event: Ev = { id:0, rev:0, scene_rev:0, band:0, band_name:organizer, day:today, part:'avond', start:'20:00', plan_kind:'repetitie', state:'bevestigd',
      visibility:'hub', effective:'hub', kind:'jam', region:r.j.local, blurb:'', approval:false, guest_cap:0, play_cap:0, rules:'', share_lyrics:false, votes_locked:false, level:'all' };
    document.title = uiText('uiScene.eenAvondOrganiserenAkkoord');
    main.innerHTML = `<header>${back('/scene/spelen',liveText('publish.back'))}<h2>${uiText('uiScene.eenAvondOrganiseren')}</h2></header>
      <div class="tkpanel scwrap" id="scNewNight">${organize.ok ? hostHtml({event, public_agenda: r.j.public_agenda}) : `<p>${esc(organize.message ?? '')}</p>`}</div>`;
    const f = main.querySelector<HTMLFormElement>('#scHost');
    if (f) {
      wireHost(f);
      f.onsubmit = ev => { ev.preventDefault(); void saveHost(f,event,false) };
    }
    return;
  }
  const genres = [...new Set(items.flatMap(i => i.genres ?? []))].sort((a,b) => a.localeCompare(b,'nl'));
  const matches = [...new Set(items.flatMap(i => i.match ? [i.match] : []))];
  keptAgenda(r.j.local, r.j.prefer_match);
  if (!matches.length) matchOnly = false;
  if (!genres.includes(genreFilter)) genreFilter = '';
  if (!regions.some(x => x.id === regionFilter)) regionFilter = '';
  const days = Array.from({length: 7}, (_, index) => {
    const d = dayOf(today);
    d.setDate(d.getDate() + index);
    return [d.getFullYear(), String(d.getMonth()+1).padStart(2,'0'), String(d.getDate()).padStart(2,'0')].join('-');
  });
  const tile = (i: Item) => `<li data-item="${i.id}"><a href="/scene/${i.id}" data-ev="${i.id}">
    <span class="scdate"><span class="wd">${esc(dayOf(i.day).toLocaleDateString(locale(), { weekday: 'short' }))}</span><b>${dayOf(i.day).getDate()}</b><span>${esc(dayOf(i.day).toLocaleDateString(locale(), { month: 'short' }))}</span></span>
    <span class="scbody"><b>${esc(KIND_NL[i.kind] ?? i.kind)} · ${i.band ? '' : 'met '}${esc(i.band_name)}</b>
      <span class="small">${esc([(PART_NL[i.part] ?? i.part) + (i.start ? ' ' + i.start : ''), i.venue, i.city, i.region_name || i.region, i.kind !== 'gig' && levels[i.level], i.series && monthlyLabel(i.series), i.followed && uiText('uiScene.jeVolgtDezeBand')].filter(Boolean).join(' · '))}${i.blurb ? ` · ${esc(i.blurb.slice(0, 90))}` : ''}</span>
      ${liveNotice(i)}${i.match ? `<span class="scgap">${uiText('uiScene.plekVoor')} ${esc(i.match)}</span>` : ''}${facesHtml(i)}</span></a>
    <span class="sctacts"><span data-event-live="${i.id}" hidden></span>${period === 'series' ? seriesButton(i, i.host) : ''}${tileActs(i)}</span></li>`;
  const draw = () => {
    const shown = items.filter(i => (!kindFilter || i.kind === kindFilter) && (!regionFilter || i.region === regionFilter)
      && (!levelFilter || i.kind !== 'gig' && i.level === levelFilter) && (!genreFilter || i.genres?.includes(genreFilter)) && (!matchOnly || i.match || i.mine || i.host)
      && (period === 'tonight' ? i.day === today && i.part === 'avond' : period === 'series' ? !!i.series : true));
    viewSwitch(wrap.querySelector<HTMLElement>('#scViews')!, shown, (mode, region) => {
      main.querySelector('#scFilt')?.setAttribute('aria-pressed', String(!!regionFilter || mode === 'kaart'));
      const reset = wrap.querySelector<HTMLButtonElement>('#scResetRegion')!;
      reset.hidden = !regionFilter;
      const area = regions.find(x => x.id === regionFilter)?.name ?? regionFilter;
      reset.textContent = area + ' ×';
      reset.setAttribute('aria-label', `${uiText('firstsub.region')} ${area} ${uiText('uiScene.wissenEnOveralZoeken')}`);
      const byDay = new Map<string, Item[]>();
      for (const i of shown) {
        if (region && i.region !== region) continue;
        if (!byDay.has(i.day)) byDay.set(i.day, []);
        byDay.get(i.day)!.push(i);
      }
      const strip = wrap.querySelector<HTMLElement>('#scDays')!;
      strip.hidden = period !== 'week';
      strip.innerHTML = days.map(day => `<button type="button" class="sm" data-day="${day}" aria-label="${esc(longDay(day))}"${byDay.has(day) ? '' : ' disabled'}>${esc(dayOf(day).toLocaleDateString(locale(),{weekday:'short',day:'numeric'}))}</button>`).join('');
      const groups = [...byDay.keys()].sort().map(day => {
        const events = byDay.get(day)!;
        const tonight = day === today && events.every(x => x.part === 'avond');
        const title = day === today ? (tonight ? 'Vanavond' : uiText('agenda.today')) + ' · ' + longDay(day) : longDay(day);
        return `<h3 tabindex="-1" id="scDay-${day}">${esc(title)}</h3><ul class="sclist">${events.map(tile).join('')}</ul>`;
      });
      const later = period === 'week' ? [...byDay.keys()].sort().findIndex(d => d > days[6]) : -1;
      const filtered = !!(levelFilter || kindFilter || genreFilter || matchOnly); // a region is the account's own default, not a search
      if (later >= 0) groups.splice(later,0,`${later ? '' : filtered ? `<p class="small">${uiText('uiScene.dezeWeekNietsGevonden')}</p>` : firstNight(uiText('uiScene.dezeWeekNietsGevonden'))}<h2>${uiText('uiScene.later')}</h2>`);
      wrap.querySelector('#scList')!.innerHTML = groups.join('') || (!items.length && !filtered ? firstNight(uiText('firstStep.nightsTitle')) : '') || `<p class="small">${!items.length ? uiText('uiScene.nogNietsGedeeld') : period === 'tonight' ? uiText('uiScene.vanavondNietsGevonden') : period === 'series' ? uiText('uiScene.geenVasteAvondenGevonden') : uiText('uiScene.geenAvondenGevonden')}</p>${levelFilter || kindFilter || regionFilter || genreFilter || matchOnly ? `<button type="button" data-reset>${uiText('firstguide.reset')}</button>` : ''}`;
      drawLive();
    }, { memo: 'agendaView' });
    for (const b of wrap.querySelectorAll<HTMLElement>('[data-level]')) b.setAttribute('aria-pressed', String(b.dataset.level === levelFilter));
    for (const b of wrap.querySelectorAll<HTMLElement>('[data-sk]')) b.setAttribute('aria-pressed', String(b.dataset.sk === kindFilter));
    for (const b of wrap.querySelectorAll<HTMLElement>('[data-period]')) b.setAttribute('aria-pressed', String(b.dataset.period === period));
    wrap.querySelector('[data-gap]')?.setAttribute('aria-pressed', String(matchOnly));
  };
  main.innerHTML = `<header>${icon('calendar')}<h2>${liveText('landing.ss1H')}</h2><span class="sp"></span><button type="button" class="sm scph" id="scFilt" aria-haspopup="menu" aria-label="${uiAttribute('uiScene.filterWeergaveEnRegio')}" data-tip="${uiAttribute('uiScene.filterLijstOfKaartEn')}">${icon('sliders')}</button><button type="button" class="sm scph" id="scMore" aria-haspopup="menu" aria-label="${uiAttribute('uiScene.meerMijnAgendaOpenbareUitagenda')}">${icon('dots')}</button></header>
    <div class="tkpanel scwrap" id="scAgenda">
      <div class="scOptions">
      <nav class="jlinks" id="scLinks"><a href="/ik/agenda">${uiText('agenda.mine')}</a>${musician() ? `<a href="/scene/spelen/wil-spelen/nieuw">${uiText('uiScene.wilSpelenPlaatsen')}</a>` : ''}<a href="/uitagenda" target="_blank" rel="noopener">${uiText('uiScene.openbareUitagenda')}</a></nav>
      <div id="scPeriods" role="group" aria-label="${uiAttribute('firstcard.when')}">
        <button data-period="tonight">${uiText('uiScene.vanavond')}</button><button data-period="week">${uiText('agenda.weekThis')}</button><button data-period="series">${uiText('uiScene.vasteAvonden')}</button>
      </div>
      <nav class="scfind" aria-label="${uiAttribute('uiScene.oproepen')}">${musician() ? `<a class="btn sm" href="/scene/spelen/support">${icon('users')} ${uiText('uiScene.gezochtVoorEenAvond')}</a><a class="btn sm" href="/scene/spelen/wil-spelen">${icon('note')} ${uiText('uiScene.wilSpelen')}</a>` : ''}<a class="btn sm" id="scOrganize" href="/scene/spelen?organiseren=1">${icon('plus')} ${uiText('uiScene.eenAvondOrganiseren')}</a><a class="btn sm" id="scVaste" href="/scene/spelen?vaste-avond=1">${icon('repeat')} ${uiText('uiScene.vasteAvondTitel')}</a></nav>
      <div class="scfilter" role="group" aria-label="${uiAttribute('uiOpnames.filters')}">
        <button class="sm" id="scResetRegion" type="button" hidden></button>
        ${matches.length ? `<button type="button" class="sm" data-gap>${uiText('uiScene.plekVoor')} ${matches.length === 1 ? esc(matches[0]) : uiText('uiScene.mijnInstrument')}</button>` : ''}
        ${[['', uiText('talk.all')], ['gig', uiText('firstday.gigs')], ['jam', 'Jams'], ['open', 'Open repetities']].map(([k, l]) => `<button class="sm" data-sk="${k}" aria-pressed="false">${l}</button>`).join('')}
        ${regions.length ? `<label class="small" id="scRegionL">${uiText('firstsub.region')} <select id="scRegion"><option value="">${uiText('firstguide.anywhere')}</option>${regions.map(x => `<option value="${esc(x.id)}"${x.id === regionFilter ? ' selected' : ''}>${esc(x.name)}</option>`).join('')}</select></label>` : ''}
        ${genres.length ? `<label class="small">${uiText('uiScene.genre')} <select id="scGenre"><option value="">${uiText('uiScene.alleGenres')}</option>${genres.map(g => `<option${genreFilter === g ? ' selected' : ''}>${esc(g)}</option>`).join('')}</select></label>` : ''}
      </div>
      <div class="scfilter" id="scLevel" role="group" aria-label="${uiAttribute('uiOpnames.niveau')}">
        <span class="small">${uiText('uiOpnames.niveau')}</span>${Object.entries(levels).map(([id,label]) => `<button type="button" class="sm" data-level="${id}" aria-pressed="false">${label}</button>`).join('')}
      </div>
      </div><div class="scResults"><div id="scViews"></div><div id="scDays" role="group" aria-label="${uiAttribute('uiScene.springNaarEenDag')}"></div><div id="scList"></div></div>
    </div>`;
  const wrap = main.querySelector<HTMLElement>('#scAgenda')!;
  const drawLive=mountAgendaLive(wrap);
  // One way to the explanation (F24, UX §4n2): Hoe werkt dit? in the head when it fits, else in this ⋯.
  const more = main.querySelector<HTMLElement>('#scMore')!;
  more.onclick = () => menu(more, withHelpItem([...wrap.querySelectorAll<HTMLAnchorElement>('#scLinks a')].map(a => ({ label: a.textContent!.replace(' ↗', ''), icon: a.target ? 'open' : 'calendar', run: () => a.click() }))), liveText('landing.ss1H'), 'end', { sheet: true });
  const filt = main.querySelector<HTMLElement>('#scFilt')!;
  filt.onclick = () => {
    const modes = [...wrap.querySelectorAll<HTMLElement>('#scViews [data-mode]')];
    const sel = wrap.querySelector<HTMLSelectElement>('#scRegion');
    const out: CtxItem[] = [{ label: uiText('agenda.view') }, ...modes.map(b => ({ label: b.textContent!.trim(), icon: b.dataset.mode === 'kaart' ? 'globe' : 'list', on: b.getAttribute('aria-pressed') === 'true', run: () => b.click() }))];
    if (sel) out.push('-', { label: uiText('firstsub.region') }, ...[...sel.options].map(o => ({ label: o.textContent!, icon: 'flag', on: o.value === regionFilter, run: () => { sel.value = o.value; regionFilter = o.value; keepAgenda(); draw() } })));
    menu(filt, out, 'Filter', 'end', { sheet: true });
  };
  wrap.onclick = async e => {
    const el = (e.target as HTMLElement).closest<HTMLButtonElement>('button');
    if (el?.dataset.series) {
      // Read the new state of all visible dates without exposing other dates or a series id.
      if (await toggleSeries(el) && wrap.isConnected) await showAgenda(main);
      return;
    }
    if (el?.id === 'scResetRegion') {
      regionFilter = '';
      wrap.querySelector<HTMLSelectElement>('#scRegion')!.value = '';
      keepAgenda(); draw(); return;
    }
    if (el?.dataset.level) { levelFilter = levelFilter === el.dataset.level ? '' : el.dataset.level; keepAgenda(); draw(); return }
    if (el?.dataset.period) { period = el.dataset.period; keepAgenda(); draw(); return }
    if (el?.hasAttribute('data-gap')) { matchOnly = !matchOnly; keepAgenda(); draw(); return }
    if (el?.hasAttribute('data-reset')) {
      levelFilter = kindFilter = regionFilter = genreFilter = ''; matchOnly = false;
      for (const input of wrap.querySelectorAll<HTMLSelectElement>('#scRegion,#scGenre')) input.value = '';
      keepAgenda(); draw(); return;
    }
    if (el?.dataset.day) {
      const section = wrap.querySelector<HTMLElement>('#scDay-' + el.dataset.day);
      section?.focus({preventScroll:true}); section?.scrollIntoView({block:'start'}); return;
    }
    const b = (e.target as HTMLElement).closest<HTMLElement>('[data-sk]');
    if (b) { kindFilter = b.dataset.sk!; keepAgenda(); draw() }
    const k = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-come]');
    if (!k) return;
    k.disabled = true;
    const id = +k.dataset.come!, rr = await api<{ status: string }>('PUT', `/api/scene/events/${id}/rsvp`, { category: 'publiek', show_name: false });
    k.disabled = false;
    if (!rr.ok) { toast(serverProblem(rr.j) ?? uiText('uiScene.aanmeldenLukteNietOpenHet'), 5000, 'shake'); return }
    const it = items.find(x => x.id === id);
    if (it) it.mine = rr.j.status;
    toast(rr.j.status === 'going' ? uiText('uiScene.aangemeldZonderNaamJeVindt') : rr.j.status === 'waitlist' ? uiText('uiScene.volJeStaatOpDe') : uiText('uiScene.gevraagdDeHostLaatHet'), 5000, 'nod');
    draw();
  };
  wrap.onchange = e => {
    const t = e.target as HTMLSelectElement;
    if (t.id === 'scGenre') { genreFilter = t.value; keepAgenda(); draw() }
    if (t.id === 'scRegion') { regionFilter = t.value; keepAgenda(); draw() }
  };
  draw();
}

// ---------- the event page ----------
let cur: Page | null = null;
let request = 0;
function kindFields(f: HTMLFormElement) {
  const kind = (f.elements.namedItem('kind') as HTMLSelectElement).value;
  const vis = f.querySelector<HTMLElement>('[data-visibility]');
  if (vis) vis.hidden = kind === 'gig' && !!cur?.announcement && cur.event.state === 'bevestigd';
  f.querySelectorAll<HTMLElement>('[data-kinds]').forEach(x => {
    x.hidden = !x.dataset.kinds!.split(' ').includes(kind);
    x.querySelectorAll<HTMLInputElement | HTMLSelectElement>('input,textarea,select').forEach(el => { el.disabled = x.hidden });
  });
  previewSeries(f);
  f.querySelectorAll<HTMLSelectElement>('.scinst select[data-inst]').forEach(x => { x.disabled = kind !== 'jam' });
}
/** One instrument of a jam: chosen from the one list (instpick.ts), with its places. */
const jamRow = (inst = '', cap = 0) => `<li class="scinst">${instSelect({ name: 'jinst', as: 'part', value: inst, empty: uiText('firstsub.choose'), label: uiText('firstguide.instrument') })}
  <input name="jcap" type="number" min="0" max="100" value="${cap || ''}" placeholder="${uiAttribute('uiScene.geenGrens')}" aria-label="${uiAttribute('firstchannel.post')}"><button type="button" class="sm" data-sc="rminst" aria-label="${uiAttribute('firstbook.remove')}">${icon('x')}</button></li>`;
function conflict(f: HTMLFormElement) {
  const box = f.querySelector<HTMLElement>('[data-conflict]')!;
  box.hidden = false;
  f.querySelector<HTMLButtonElement>('[type=submit]')!.disabled = true;
  box.querySelector<HTMLButtonElement>('button')!.onclick = () => {
    delete f.dataset.dirty;
    redraw();
  };
}

async function showEvent(main: HTMLElement, id: number) {
  const turn = ++request;
  const [r] = await Promise.all([api<Page>('GET', `/api/scene/events/${id}`, undefined, true), loadRegions()]);
  if (turn !== request || !main.isConnected) return;
  if (!r.ok) {
    main.innerHTML = `<header>${back('/scene/spelen', liveText('publish.back'))}<h2>${uiText('uiScene.evenement')}</h2></header><p class="tkpanel">${uiText('uiScene.ditEvenementBestaatNietMeer')}</p>`;
    return;
  }
  const firstVisit = !main.querySelector(`#scEvent[data-id="${id}"]`);
  const nightOpen = !firstVisit && main.querySelector<HTMLDetailsElement>('#scNight')?.open;
  const draft = main.querySelector<HTMLFormElement>(`#scEvent[data-id="${id}"] #scHost[data-dirty]`);
  const p = cur = r.j, e = p.event;
  document.title = `${KIND_NL[e.kind]} · ${e.band_name} · Akkoord`;
  const jam = e.kind === 'jam', insider = p.pool !== undefined;
  main.innerHTML = `<header>${back('/scene/spelen', liveText('publish.back'))}${icon('calendar')}<h2 id="scTitle">${esc(KIND_NL[e.kind])} · ${esc(e.band_name)}</h2>
      <span class="sp"></span>${p.host || !e.band ? '' : `<button class="sm" data-sc="follow" aria-pressed="${p.followed}" id="scFollow" aria-label="${liveText(p.followed ? 'publish.bandUnfollow' : 'publish.bandFollow')}">${icon(p.followed ? 'check' : 'star')} ${liveText(p.followed ? 'publish.following' : e.series ? 'publish.bandFollow' : 'publish.follow')}</button>`}${p.host ? '' : reportButton('event', e.id).replace('class="ctxi"', 'class="sm"')}</header>
    <div class="tkpanel scwrap" id="scEvent" data-id="${e.id}">
      ${e.state === 'geschrapt' ? `<p class="sccancel">${uiText('uiScene.afgelast')}</p>` : ''}
      ${p.acting && jam && e.state === 'bevestigd' ? '<details id="scNight"></details>' : ''}
      <div class="scfacts">
        <div class="row"><b>${esc(when(e))}</b>${p.acting && e.band ? `<a class="btn sm" href="${eventPath(e.day,e.id)}">${uiText('firstday.planner')}</a>` : p.acting || p.mine?.status === 'going' ? `<a href="/ik/agenda">${uiText('agenda.mine')}</a>` : ''}</div>
        ${p.acting||p.cohost?'<div class="row bc-event" data-host-live hidden></div>':''}
        <div class="row bc-event" data-watch-live hidden></div>
        ${!e.band ? `<div id="scVenue"><b>${esc(e.venue)} · ${esc(e.city)}</b> ${uiText('uiScene.georganiseerdDoor')} ${esc(e.band_name)}</div>` : ''}
        ${e.kind !== 'gig' ? `<div id="scLevelText">${esc(levels[e.level])}</div>` : ''}
        ${e.effective === 'hub' ? `<div class="row"><button class="sm" data-sc="share">${icon('copy')} ${uiText('setlist.share')}</button><span class="small">${uiText('uiScene.linkVoorWieIsIngelogd')}</span></div>` : ''}
        ${e.series ? `<div id="scSeries">${uiText('uiScene.vasteAvond')} ${esc(monthlyLabel(e.series))}. ${p.acting ? uiText('uiScene.wijzigingenGeldenAlleenVoorDeze') : uiText('uiScene.meldJePerDatumAan')} ${seriesButton(e, p.host)}</div>` : ''}
        <div id="scWhere">${e.address ? `${icon('flag')} <b>${uiText('uiScene.adres')}</b> <span id="scAddress">${esc(e.address)}</span>${e.region ? ` <span class="small">(${esc(e.region_name || e.region)})</span>` : ''}` : e.region ? `${icon('flag')} ${uiText('uiScene.regio')} <span id="scRegionTxt">${esc(e.region_name || e.region)}</span> <span class="small">${uiText('uiScene.hetAdresZieJeAls')}</span>` : ''}</div>
        ${e.blurb ? `<p id="scBlurb">${esc(e.blurb)}</p>` : ''}
        ${p.announcement && e.state === 'bevestigd' ? audienceLine(p) : `<div class="small">${icon('eye')} ${esc(VIS_NL[e.effective] ?? e.effective)}${e.effective !== e.visibility ? ` ${uiText('uiScene.sceneZodraHetBevestigdIs')}` : ''}${p.acting && e.band && may('beheer') ? ` · <button class="sm" data-to-host>${uiText('uiScene.zichtbaarheidWijzigen')}</button>` : ''}${p.page_gig ? ` · ${uiText('uiScene.openbaarViaDeBandpagina')}` : ''}${e.public && e.effective === 'hub' && (!p.acting || p.public_agenda) ? ` · <span id="scIsPublic">${uiText('uiScene.ookOpenbaarOpDe')} <a href="/uitagenda/${e.id}" target="_blank" rel="noopener">uitagenda</a></span> <button class="sm" data-share-night>${icon('share')} ${uiText('night.share')}</button>` : ''}</div>`}
      </div>
      ${samenHtml(p.samen, e.band_name, e.id)}
      ${whoHtml(p)}
      ${rsvpHtml(p)}
      ${jam && insider ? poolHtml(p) + lineupHtml(p) : ''}
      ${insider && p.takes?.length ? takesHtml(p) : ''}
      ${costsSlot(e.id, 'h3').replace('class="wbwcosts"', 'class="scsec wbwcosts" id="scCosts"')}
      ${p.acting && jam && e.state !== 'geschrapt' ? jamCallHtml(p.instruments ?? [], p.call_instruments, p.calls, p.call_can, p.call_limits) : ''}
      ${p.acting ? (!e.band && e.state === 'geschrapt' ? '' : hostHtml(p)) : p.host && p.host_slug ? `<p class="small">${uiText('uiScene.jullieBandOrganiseertDit')} <button class="sm" data-sc="tohost">${uiText('uiScene.beherenAls')} ${esc(e.band_name)}</button></p>` : ''}
    </div>`;
  const wrap = main.querySelector<HTMLElement>('#scEvent')!;
  mountEventLive(wrap.querySelector<HTMLElement>('[data-watch-live]')!,e.id,p.acting);
  if(p.acting||p.cohost)void mountLive(wrap.querySelector<HTMLElement>('[data-host-live]')!,{
    id:e.id,day:e.day,part:e.part,kind:e.plan_kind||e.kind,state:e.state,place:e.venue||e.band_name,
  });
  const night = wrap.querySelector<HTMLDetailsElement>('#scNight');
  if (night) {
    hostNight(night, id, p.instruments ?? [], p.lineup ?? [], p.rsvps ?? [],
      { list: p.walkins ?? [], invite: p.walkin_invite, places: p.places, host: e.band_name, redraw });
    night.open = !!nightOpen;
  }
  const fresh = wrap.querySelector<HTMLFormElement>('#scHost');
  if (fresh) {
    if (draft) {
      fresh.replaceWith(draft);
      if (draft.dataset.rev !== fresh.dataset.rev || draft.dataset.scene !== fresh.dataset.scene) conflict(draft);
    }
    const form = draft ?? fresh;
    wireHost(form);
  }
  wrap.querySelector('[data-a=announce]')?.addEventListener('click', () => gigSheet(id, redraw));
  if (firstVisit && p.announcement && new URLSearchParams(location.search).has('aankondigen')) void gigSheet(id, redraw);
  // The night's own public page (P0-40): the link a host shares in a group chat or a story.
  const shareNight = wrap.querySelector<HTMLButtonElement>('[data-share-night]');
  if (shareNight) shareNight.onclick = async () => {
    const url = location.origin + '/uitagenda/' + e.id;
    if (p.acting && !e.band) beginMark('share'); // Begin hier for an organiser: Deel de link
    if (navigator.share) { try { await navigator.share({ url }); return } catch (err) { if ((err as Error).name === 'AbortError') return } }
    toast(await copy(url) ? uiText('context.copied') : url);
  };
  const visibility = wrap.querySelector<HTMLButtonElement>('[data-to-host]');
  if (visibility) visibility.onclick = () => {
    wrap.querySelector('#scHostSec')?.scrollIntoView({block:'start'});
    wrap.querySelector<HTMLInputElement>('#scHost [name=vis]:checked')?.focus({preventScroll:true});
  };
  wrap.onclick = click;
  wrap.onsubmit = submit;
  // Openbaar only goes with Scene: the tick shows when Scene is chosen.
  wrap.onchange = ev => {
    const t = ev.target as HTMLInputElement;
    if (t.name === 'vis') { const box = document.getElementById('scPublic'); if (box) box.hidden = t.value !== 'hub' }
  };
  const fb = main.querySelector<HTMLElement>('#scFollow');
  if (fb) fb.onclick = click;
  if (p.acting && e.band) loadHostSongs();
  else loadOwnSongs();
  if (firstVisit && location.hash === '#meespelen') wrap.querySelector('#scMine')?.scrollIntoView({block:'start'});
  fillCosts(main);
  const take = Number(new URLSearchParams(location.search).get('take'));
  if (firstVisit && p.acting && take > 0) {
    const field = wrap.querySelector<HTMLInputElement>(`[data-sc=attach][data-id="${take}"]`);
    if (field) { field.focus({preventScroll:true}); field.scrollIntoView({block:'center'}) }
    else toast(uiText('uiScene.dezeTakeIsHierNiet'));
  }
}

function whoHtml(p: Page) {
  const groups = new Map<string, Person[]>();
  for (const x of p.people) {
    const group = x.category === 'publiek' ? 'Publiek' : x.instrument ? showInst(x.instrument) : uiText('uiScene.meespelen');
    if (!groups.has(group)) groups.set(group, []);
    groups.get(group)!.push(x);
  }
  const audience = groups.get('Publiek');
  if (audience) { groups.delete('Publiek'); groups.set('Publiek', audience) }
  return `<section class="scsec" id="scWho"><h3>${icon('people')} ${liveText('firstday.whoCan')}</h3>
    ${groups.size ? `<div id="scPeople">${[...groups].map(([label, people]) =>
      `<div class="scgroup"><h4>${esc(label)}</h4><ul class="scppl">${people.map(x => `<li class="scpill">${esc([x.name,x.band].filter(Boolean).join(" · "))}${playedHint(x.played_with)}</li>`).join('')}</ul></div>`).join('')}</div>` : ''}
    ${p.audience ? `<div id="scAudience">${uiText('uiScene.ookPubliek')}</div>` : ''}
    ${!groups.size && !p.audience ? `<p class="small">${p.profile.tier === 'aanhang' ? uiText('uiScene.alleenMuzikantenDieZichMet') : !p.host && (!p.mine?.show_name || p.mine.status !== 'going') ? uiText('uiScene.alsJeJeMetNaam') : uiText('uiScene.nogGeenNamenOmTe')}</p>` : ''}</section>`;
}

function rsvpHtml(p: Page) {
  const e = p.event, m = p.mine, jam = e.kind === 'jam';
  if (e.state === 'geschrapt') return '';
  if (m?.status === 'removed') return `<section class="scsec" id="scMine"><p>${esc(STATUS_NL.removed)}.</p></section>`;
  const aanhang = p.profile.tier === 'aanhang';
  const cat = m?.category ?? (p.can_play && e.kind !== 'gig' ? 'meespelen' : 'publiek');
  const insts = p.instruments ?? [];
  return `<section class="scsec" id="scMine"><h3>${icon('check')} ${uiText('uiScene.aanmelden')}</h3>
    ${liveNotice(p)}
    ${m ? `<p id="scStatus"><b>${esc(STATUS_NL[m.status] ?? m.status)}</b>${m.category === 'meespelen' ? ` ${uiText('uiScene.omMeeTeSpelen')}${m.instrument ? ` (${esc(m.instrument)})` : ''}` : ` ${uiText('uiScene.alsPubliek')}`}. <button class="sm" data-sc="cancel">${uiText('uiScene.afmelden')}</button></p>` : ''}
    <form id="scRsvp" class="form">
      <p class="small">${uiText('uiBand.jeMeldtJeAanAls')} <b>${esc([p.profile.name,p.profile.band].filter(Boolean).join(" · "))}</b>${aanhang ? ` ${uiText('uiScene.aanhangJeKomtAlsPubliek')}` : ''}.</p>
      ${e.kind !== 'gig' ? `<fieldset class="field"><legend>${uiText('uiScene.hoeKomJe')}</legend><div class="checks">
        <label class="check"><input type="radio" name="cat" value="meespelen"${cat === 'meespelen' ? ' checked' : ''}${p.can_play ? '' : ' disabled'}> ${uiText('uiScene.meespelen')}${p.can_play ? '' : ` <span class="small">${uiText('uiScene.alsLidOfInvallerVan')}</span>`}</label>
        <label class="check"><input type="radio" name="cat" value="publiek"${cat === 'publiek' ? ' checked' : ''}> ${uiText('uiScene.publiek')}</label></div></fieldset>` : '<input type="hidden" name="cat" value="publiek">'}
      ${jam && p.can_play ? `<label class="field">${uiText('firstguide.instrument')} <select name="instrument">${insts.map(i => `<option value="${esc(i.instrument)}"${m?.instrument === i.instrument ? ' selected' : ''}>${esc(showInst(i.instrument))}${i.full ? ' (wachtlijst)' : ''}</option>`).join('')}</select></label>` : ''}
      ${e.rules && p.can_play ? `<div class="field"><b>${uiText('scene.jamRules')}</b><p class="small" id="scRules">${esc(e.rules)}</p><label class="check"><input type="checkbox" name="rules"${m?.category === 'meespelen' ? ' checked' : ''}> ${uiText('uiScene.ikKenDeHuisregelsNodig')}</label></div>` : ''}
      <label class="check"><input type="checkbox" name="anonymous"${m && !m.show_name ? ' checked' : ''}> ${uiText('uiScene.zonderNaamAanmelden')}</label>
      <p class="small">${aanhang ? uiText('uiScene.andereMuzikantenZienAlleenOok') : uiText('uiScene.alleenAlsJeJeMet')} ${uiText('uiScene.deOrganisatorZietAltijdJe')}</p>
      <div class="actions"><button class="pri" type="submit">${m ? uiText('uiLiedjes.bijwerken') : uiText('uiScene.ikKom')}</button>${e.approval ? `<span class="small">${uiText('uiScene.deHostKeurtAanmeldingenGoed')}</span>` : ''}</div>
    </form></section>`;
}

function poolHtml(p: Page) {
  const pool = p.pool ?? [], left = 3 - pool.filter(x => x.mine).length;
  const voter = p.mine?.status === 'going' && p.mine.category === 'meespelen';
  const item = (x: Pool) => `<li data-pool="${x.id}"><span class="grow"><b>${esc(x.title)}</b>${x.key ? ` <span class="small">${esc(x.key)}</span>` : ''}
      <span class="small">${x.from_host ? (x.original ? uiText('uiScene.eigenNummerVanDeHost') : uiText('uiScene.repertoireVanDeHost')) : x.band ? `${uiText('uiScene.vanBand')} ${esc(x.band)}` : uiText('uiScene.titel')}${x.suggested_by && !x.from_host ? ` ${uiText('uiScene.voorgesteldDoor')} ${esc(x.suggested_by)}` : ''}${x.added ? '' : ` ${uiText('uiScene.wachtOpDeHost2')}`}</span></span>
      <span class="small">${tn('uiScene.aantalStemmen', x.votes)}</span>
      ${x.has_song ? `<button class="sm" data-sc="open" data-id="${x.id}">${icon('page')} ${uiText('set.view')}</button>` : ''}
      ${voter && x.added ? `<button class="sm scvote" data-sc="vote" data-id="${x.id}" aria-pressed="${x.mine}"${!x.mine && (left <= 0 || p.event.votes_locked) ? ' disabled' : ''}>${icon('heart')} ${uiText('uiScene.stem')}</button>` : ''}
      ${p.acting ? `${x.added ? '' : `<button class="sm pri" data-sc="take" data-id="${x.id}">${uiText('copy.pool')}</button>`}
        <button class="sm" data-sc="drop" data-id="${x.id}" aria-label="${uiAttribute('uiScene.uitDePool')}">${icon('x')}</button>` : ''}</li>`;
  return `<section class="scsec" id="scPool"><h3 class="scpoolhead">${icon('list')} ${uiText('uiScene.nummers')}
    ${p.pool_knows ? `<span class="scmine" data-tip="${uiAttribute('uiScene.alleenJijZietDitGebaseerd')}">${icon('lock')} ${uiText('uiScene.je')} ${knowsText(p.pool_knows)}</span>` : ''}</h3>
    <p class="small">${uiText('uiScene.akkoordenEnScatDeTekst')}${p.lyrics_now ? ` ${uiText('uiScene.lyricsOwnWorkTonight')}` : ''}${voter ? ` ${tn('uiScene.stemmenOver', Math.max(0, left))}` : ''}${p.event.votes_locked ? ` ${uiText('uiScene.stemmenIsGesloten')}` : ''}</p>
    <ul class="scpool">${pool.map(item).join('') || `<li class="small">${uiText('uiScene.nogGeenNummers')}</li>`}</ul>
    ${voter || p.acting ? `<form id="scSuggest" class="row">
      ${p.acting ? `<select name="song" id="scHostSong"><option value="">${uiText('uiScene.nummerVanDeBand')}</option></select>`
        : may('beheer') || tier() === 'invaller' ? `<select name="song" id="scOwnSong"><option value="">${uiText('uiScene.nummerVanJeEigenBand')}</option></select>` : ''}
      <input name="title" placeholder="${uiAttribute('uiScene.ofEenTitelBvStormy')}" maxlength="120">
      <button class="sm" type="submit">${icon('plus')} ${p.acting ? uiText('firstbook.add') : uiText('uiOverleg.voorstellen')}</button></form>` : ''}
  </section>`;
}

function lineupHtml(p: Page) {
  const rows = p.lineup ?? [];
  if (!rows.length) return '';
  return `<section class="scsec" id="scLineup"><h3>${icon('users')} ${uiText('uiScene.voorgesteldeBezetting')}</h3>
    <p class="small">${uiText('uiScene.opStemmenIedereenSpeeltEerst')}</p>
    <table class="sclineup"><tbody>${rows.map(r => `<tr><th>${esc(r.title)} <span class="small">${r.votes}</span></th><td>${r.slots.map(s => `${esc(s.instrument)}: ${esc(s.name)} ${p.people.some(x => x.coffee === s.player) ? coffeeButton(s.name, { jam: p.event.id, player: s.player }) : ''}`).join('<br>') || `<span class="small">${uiText('uiAgenda.nogNiemand')}</span>`}</td></tr>`).join('')}</tbody></table></section>`;
}

function takesHtml(p: Page) {
  return `<section class="scsec" id="scTakes" data-lv-scope><div class="vcrow"><h3>${icon('wave')} ${uiText('uiScene.opnamesVanDeAvond')}</h3>${p.takes?.length ? volHtml() : ''}</div>
    ${(p.takes ?? []).map(t => `<div class="pv-row"><span><b>${esc(t.name)}</b>${t.publisher ? `<small>${esc(t.publisher)}</small>` : ''}</span>${previewHtml(`/api/scene/events/${p.event.id}/takes/${t.id}/audio`,t.name,uiText('uiScene.opnamesVanDeAvond'),t.duration)}</div>`).join('')}</section>`;
}

type HostPage = Pick<Page,'event'|'instruments'|'rsvps'|'candidate_takes'|'takes'|'public_agenda'|'page_gig'>;
/** The one Vaste avond form (E60 review): who may host it. band: the band's name when
 *  this profile may set a band event's audience (a lid); self: the organiser's own name.
 *  Both: a choice at the top of the sheet. */
interface Vaste { band?: string; self: string }
const hostChoice = (v: Vaste, band: boolean) => v.band ? `<fieldset class="field" data-host><legend>${uiText('uiScene.wieOrganiseert')}</legend><div class="checks">
        <label class="check"><input type="radio" name="host" value="band"${band ? ' checked' : ''}> ${esc(uiText('uiScene.alsBand', { name: v.band }))}</label>
        <label class="check"><input type="radio" name="host" value="self"${band ? '' : ' checked'}> ${esc(uiText('uiScene.alsIkzelf', { name: v.self }))}</label></div></fieldset>` : '';
function hostHtml(p: HostPage, vaste?: Vaste) {
  const e = p.event, rs = p.rsvps ?? [];
  const insts = p.instruments ?? [];
  const rsvpRow = (x: RSVP) => `<li><span class="grow"><b>${esc([x.name,x.band].filter(Boolean).join(" · "))}</b>${playedHint(x.played_with)} <span class="small">${esc(x.category)}${x.instrument ? ` (${esc(x.instrument)})` : ''}${x.aanhang ? ` · ${uiText('ov.tierAanhang')}` : ''} · ${esc(x.status === 'going' ? uiText('uiScene.gaat') : x.status === 'waitlist' ? uiText('uiScene.wachtlijstKlein') : x.status === 'pending' ? uiText('uiScene.wachtOpJullie') : uiText('uiScene.afgemeldDoorJullie'))}${x.show_name ? '' : ` ${uiText('uiScene.naamVerborgenVoorAnderen')}`}</span></span>
    <span class="acts">${x.status === 'pending' ? `<button class="sm pri" data-sc="approve" data-id="${x.id}">${uiText('uiScene.goedkeuren')}</button>` : ''}${x.status !== 'removed' ? `<button class="sm" data-sc="remove" data-id="${x.id}">${uiText('uiScene.afmelden')}</button>` : ''}</span></li>`;
  // Zichtbaarheid and the settings are a lid's (tiers.go lidOnly); an
  // invaller of the band still sees and handles the Aanmeldingen.
  return `<section class="scsec" id="scHostSec"><h3>${icon(vaste ? 'repeat' : 'sliders')} ${vaste ? uiText('uiScene.vasteAvondTitel') : e.id ? uiText('firstday.organise') : uiText('uiScene.nieuweAvond')}</h3>
    ${e.band && !may('beheer') ? `<p class="small" id="scLidOnly">${uiText('uiScene.wieDitZietEnDe')}</p>` : `<form id="scHost" class="form" data-rev="${e.rev}" data-scene="${e.scene_rev}">
      <div role="alert" data-conflict hidden>${uiText('uiScene.deAfspraakIsIntussenGewijzigd')} <a href="/scene/${e.id}" target="_blank" rel="noopener">${uiText('uiScene.bekijkDeHuidigeVersie')}</a> of <button type="button" class="sm">${uiText('uiScene.verwerpMijnInvoerEnHerlaad')}</button></div>
      ${vaste ? `<p class="small">${uiText('uiScene.vasteAvondUitleg')}</p>` : ''}
      ${vaste ? hostChoice(vaste, !!e.band) : ''}
      ${!e.band ? `<p>${liveText('publish.eventBy', { name: '<b>'+esc(e.band_name)+'</b>' })}</p>
        <div class="field-pair"><label class="field">${uiText('uiScene.naamVanDeZaal')} <input name="venue" value="${esc(e.venue ?? '')}" required maxlength="100"></label>
          <label class="field">${uiText('firstday.place')} <input name="city" value="${esc(e.city ?? '')}" required maxlength="80"></label></div>
        ${publicHtml(p)}` :
        `<fieldset class="field" data-visibility><legend>${uiText('uiScene.wieZietDitInAkkoord')}</legend><div class="checks">
        ${(['band', 'aanhang', 'hub'] as const).map(v => `<label class="check"><input type="radio" name="vis" value="${v}"${e.visibility === v ? ' checked' : ''}${v === 'hub' && e.state !== 'bevestigd' ? ' disabled' : ''}> ${esc(VIS_NL[v])}${v === 'hub' && e.state !== 'bevestigd' ? ` <span class="small">${uiText('uiScene.eerstBevestigenInDeAgenda')}</span>` : ''}</label>`).join('')}
      </div>${publicHtml(p)}</fieldset>`}
      <div class="field-pair" id="scWhen"><label class="field">${uiText('setlist.date')} <input name="day" type="date" required${e.id ? '' : ` min="${esc(e.day)}"`} value="${esc(e.day)}"></label>
        <label class="field">${uiText('firstday.part')} <select name="part">${(['middag', 'avond'] as const).map(x => `<option value="${x}"${e.part === x ? ' selected' : ''}>${esc(PART_NL[x] ?? x)}</option>`).join('')}</select></label>
        <label class="field">${uiText('firstday.starts')} <input name="start" type="time" value="${esc(e.start)}"></label></div>
      ${e.id ? `<p class="small">${uiText('uiScene.verschuifJeDeDatumOf')}</p>` : ''}
      <div class="field-pair">
        <label class="field"><span>${uiText('firstday.type')}</span><select name="kind">${Object.entries(KIND_NL).filter(([k]) => vaste ? k === 'jam' : e.band || k !== 'gig').map(([k, l]) => `<option value="${k}"${e.kind === k ? ' selected' : ''}>${l}</option>`).join('')}</select></label>
        <label class="field"><span>${uiText('firstsub.region')}</span><select name="region"${e.band ? '' : ' required'}>${regionOptions(e.region)}</select></label>
      </div>
      <label data-kinds="jam open" class="field">${uiText('uiOpnames.niveau')} <select name="level">${levelOptions(e.level)}</select></label>
      ${e.series || e.state === 'geschrapt' ? '' : `<div data-kinds="jam">
        <label class="field">${uiText('uiLiedjes.herhalen')} <select name="monthly_count" aria-describedby="scDates"${vaste ? ' required' : ''}>
          ${vaste ? '' : `<option value="0">${uiText('uiScene.alleenDezeDatum')}</option>`}
          ${Array.from({length:11}, (_, i) => `<option value="${i+2}"${vaste && i+2 === 6 ? ' selected' : ''}>${uiText('uiScene.maandelijks')} ${uiText('uiScene.avondenInTotaal', { n: i+2 })}</option>`).join('')}
        </select></label>
        <p class="small" id="scDates" aria-live="polite"></p>
      </div>`}
      <label class="field">${uiText('uiLiedjes.adres')} <input name="address" value="${esc(e.address ?? '')}" maxlength="200" placeholder="${uiAttribute('uiScene.alleenVoorWieIsAangemeld')}"></label>
      <label class="field">${uiText('songs.textTab')} <textarea name="blurb" rows="2" maxlength="1000">${esc(e.blurb)}</textarea></label>
      <label class="field">${uiText('uiScene.plaatsenVoorPubliek')} <input name="guest_cap" type="number" min="0" value="${e.guest_cap}"> <span class="small">${uiText('uiScene.n0GeenGrensDaarnaEen')}</span></label>
      <label data-kinds="open" class="field">${uiText('uiScene.plaatsenOmMeeTeSpelen')} <input name="play_cap" type="number" min="0" max="1000" value="${e.play_cap}"></label>
      <fieldset data-kinds="jam" class="field" id="scInsts"><legend>${uiText('uiScene.instrumentenEnPlaatsen')}</legend>
        <ol class="scinsts">${(insts.length ? insts : [{ instrument: '', cap: 0 }]).map(i => jamRow(i.instrument, i.cap)).join('')}</ol>
        <button type="button" class="sm" data-sc="addinst">${icon('plus')} ${uiText('firstguide.instrument')}</button>
        <span class="small">${uiText('uiScene.minstensEenInstrumentZonderAantal')}</span></fieldset>
      <label data-kinds="jam open" class="field">${uiText('scene.jamRules')} <textarea name="rules" rows="2" maxlength="2000">${esc(e.rules)}</textarea></label>
      <label class="check"><input type="checkbox" name="approval"${e.approval ? ' checked' : ''}> ${uiText('uiScene.aanmeldingenGoedkeuren')}</label>
      ${e.band ? `<label data-kinds="jam" class="check"><input type="checkbox" name="share_lyrics"${e.share_lyrics ? ' checked' : ''}> <span>${uiText('uiScene.tekstDelenMetDeelnemers')}<span class="small" id="scShareLyricsHint">${uiText('uiScene.shareLyricsOwnWork')}</span></span></label>
      <label data-kinds="jam" class="check"><input type="checkbox" name="votes_locked"${e.votes_locked ? ' checked' : ''}> ${uiText('uiScene.stemmenSluiten')}</label>` : ''}
      <div class="actions"><button class="pri" type="submit">${vaste ? uiText('uiScene.vasteAvondOpzetten') : e.id ? uiText('firstcard.save') : uiText('firstchannel.post')}</button>${e.id && !e.band ? `<button id="scCancelNight" type="submit">${uiText('uiScene.avondAfgelasten')}</button>` : ''}</div>
    </form>`}
    ${!e.id ? '' : `<h3>${icon('people')} ${uiText('uiScene.aanmeldingen')}</h3>
    <ul class="tkcards" id="scRsvps">${rs.map(rsvpRow).join('') || `<li class="small">${uiText('uiScene.nogNiemand')}</li>`}</ul>`}
    ${p.candidate_takes?.length ? `<h3>${icon('wave')} ${uiText('uiScene.takesVanDezeAvondDelen')}</h3>
      <div class="checks">${p.candidate_takes.map(t => `<label class="check"><input type="checkbox" data-sc="attach" data-id="${t.id}"${p.takes?.some(x => x.id === t.id) ? ' checked' : ''}> <span>${esc(t.song || t.name)} · ${Math.round(t.duration)} s <span class="small">${esc([t.song && t.name, t.publisher, t.linked ? uiText('uiScene.gekoppeld') : uiText('uiScene.controleerDeAfspraak')].filter(Boolean).join(' · '))}</span></span></label>`).join('')}</div>` : ''}
  </section>`;
}

/** Openbaar (the public agenda /uitagenda), under Scene: only when the server
 *  and the plan offer it, shown while Scene is chosen on a confirmed event. */
function publicHtml(p: HostPage) {
  const e = p.event;
  if (!p.public_agenda || e.state !== 'bevestigd') return '';
  // A night hosted by a person (no band): its host's name is shown where a
  // band's would be, never the venue, the address or who comes.
  return `${p.page_gig ? `<p class="small" id="scPageGig">${uiText('sceneView.alsoOnBandPage')}</p>` : ''}
    <div id="scPublic"${e.visibility === 'hub' ? '' : ' hidden'}><label class="check"><input type="checkbox" name="public"${e.public ? ' checked' : ''}> <span>${liveText('live.public')}
      <span class="small">${uiText('uiScene.ookZichtbaarVoorMensenZonder')} <a href="/uitagenda" target="_blank" rel="noopener">${uiText('uiScene.openbareAgenda')}</a> ${uiText(e.band ? 'uiScene.vanDezeServerMetSoort' : 'uiScene.vanDezeServerPersoon')}</span></span></label>
    </div>`;
}

async function loadHostSongs() {
  const r = await api<{ id: number; title: string }[]>('GET', '/api/songs', undefined, true);
  const sel = document.getElementById('scHostSong') as HTMLSelectElement | null;
  if (!r.ok || !sel) return;
  sel.innerHTML += r.j.map(s => `<option value="${s.id}">${esc(s.title)}</option>`).join('');
}
async function loadOwnSongs() {
  const sel = document.getElementById('scOwnSong') as HTMLSelectElement | null;
  if (!sel || sel.options.length > 1) return;
  const r = await api<{ id: number; title: string }[]>('GET', '/api/songs', undefined, true);
  if (r.ok) sel.innerHTML += r.j.map(s => `<option value="${s.id}">${esc(s.title)}</option>`).join('');
}

const evPath = (sub = '') => `/api/scene/events/${cur!.event.id}${sub}`;
const redraw = () => { const m = document.getElementById('scMain'); if (m && cur) showEvent(m, cur.event.id) };
const failed = (r: { status: number; j: any }) => toast(r.j?.removed ? uiText('uiScene.deHostHeeftJeAfgemeld2') : r.j?.rules ? uiText('uiScene.vinkEerstDeHuisregelsAan') : r.j?.category ? uiText('uiScene.meespelenKanAlsLidOf')
  : r.j?.limit ? uiText('uiScene.jeHebtAl3Stemmen') : r.j?.hub_state ? uiText('uiScene.eerstBevestigenInDeAgenda2') : r.j?.blocked ? uiText('uiScene.datKanNietBijDit') : uiText('firstsub.failed'), 4000, 'shake');

async function click(e: MouseEvent) {
  if (cur && await samenClick(e.target as HTMLElement, cur.event.id, cur.samen, redraw)) return;
  const series = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-series]');
  if (series) {
    if (await toggleSeries(series) && series.isConnected && cur?.event.series) {
      cur.event.series.following = series.getAttribute('aria-pressed') !== 'true';
      series.outerHTML = seriesButton(cur.event, cur.host);
    }
    return;
  }
  const b = (e.target as HTMLElement).closest<HTMLElement>('[data-sc]');
  if (!b || !cur) return;
  const id = +(b.dataset.id ?? 0), p = cur;
  switch (b.dataset.sc) {
    case 'share': {
      const url = `${location.origin}/scene/${p.event.id}`;
      if (p.acting && !p.event.band) beginMark('share');
      if (await copy(url)) toast(uiText('context.copied'));
      else await modal({title:uiText('uiScene.kopieerDezeLink'),field:{label:uiText('uiScene.linkVoorWieIsIngelogd'),value:url},ok:uiText('firstcard.close')});
      return;
    }
    case 'follow': {
      const r = await api('PUT', `/api/scene/follow/${p.event.band}`, { on: !p.followed });
      if (r.ok) { toast(liveText(p.followed ? 'publish.stopped' : 'publish.eventFollowed', { name: p.event.band_name }), 3000, 'nod'); redraw() }
      return;
    }
    case 'tohost': switchTo(p.host_slug!, `/scene/${p.event.id}`); return;
    case 'call': { b.setAttribute('disabled', ''); await jamCall(p.event.id, b.dataset.inst!, !p.event.band); redraw(); return }
    case 'cancel': { const r = await api('DELETE', evPath('/rsvp')); if (!r.ok) failed(r); redraw(); return }
    case 'vote': {
      const on = b.getAttribute('aria-pressed') !== 'true';
      const r = await api('POST', evPath('/votes'), { pool: id, on });
      if (!r.ok) failed(r);
      redraw(); return;
    }
    case 'open': return openSong(id);
    case 'take': case 'drop': {
      const r = await api('PUT', evPath(`/pool/${id}`), b.dataset.sc === 'take' ? { added: true } : { remove: true });
      if (!r.ok) failed(r);
      redraw(); return;
    }
    case 'attach': {
      const field = b as HTMLInputElement;
      field.disabled = true;
      const r = await api('PUT', evPath('/takes'), { recording: id, on: field.checked });
      if (!r.ok) { field.checked = !field.checked; field.disabled = false; failed(r); return }
      redraw(); return;
    }
    case 'approve': case 'remove': {
      const r = await api('POST', evPath(`/rsvps/${id}`), { approve: b.dataset.sc === 'approve' });
      if (!r.ok) failed(r);
      redraw(); return;
    }
  }
}

async function openSong(pid: number) {
  const r = await api<Scat & { kind: string; key?: string; band?: string; tracks?: JamTrack[] }>('GET', evPath(`/pool/${pid}`));
  if (!r.ok) { toast(uiText('uiScene.openenLukteNiet'), 3000, 'shake'); return }
  if (r.j.kind === 'scat') {
    showScat(r.j as Scat, () => document.getElementById('scatView')?.remove());
    document.querySelector('#scatView .bar')?.after(jamTracks(pid, r.j.tracks));
    return;
  }
  // The host's own original, its words shared for tonight.
  const b = inspector(r.j.title);
  b.innerHTML = `<p class="small">${uiText('uiScene.tekstGedeeldDoorDeHost')}</p><pre class="sclyr" id="scLyrics">${esc(r.j.body)}</pre>`;
  b.prepend(jamTracks(pid, r.j.tracks));
}

/** A backing or karaoke track the host band shares with the jam's players (docs/TRACKS.md). */
interface JamTrack { id: number; name: string; kind: string; duration: number; shared: boolean }

/** The pool song's shared backing tracks: players get a player (the jam's day
 *  plus 24 hours, the server decides); the acting host ticks which to share. */
function jamTracks(pid: number, tracks: JamTrack[] | undefined): HTMLElement {
  const box = Object.assign(document.createElement('div'), { id: 'scJamTracks', className: 'scjt' });
  if (!tracks?.length || !cur) return box;
  const host = cur.acting, label = (t: JamTrack) => `${t.kind === 'karaoke' ? 'Karaoke' : 'Instrumentaal'}: ${esc(t.name)}`;
  const shared = tracks.filter(t => t.shared || !host);
  box.innerHTML = (host
    ? `<p class="small"><b>${uiText('uiScene.meespeelsporen')}</b> ${uiText('uiScene.deelEenInstrumentaalOfKaraokespoor')}</p>`
      + tracks.map(t => `<label class="row"><input type="checkbox" data-jt="${t.id}"${t.shared ? ' checked' : ''}> ${label(t)}</label>`).join('')
    : `<p class="small"><b>${uiText('uiScene.meespeelspoor')}</b> ${uiText('uiScene.gedeeldDoorDeHostAlleen')}</p>`)
    + (shared.length ? `<div class="vcrow" data-lv-scope><span class="small">${uiText('uiScene.volumeVoorElkeSpelerOp')}</span>${volHtml()}</div>` : '')
    + shared.map(t => `<div class="pv-row"><span>${label(t)}</span>${previewHtml(evPath(`/pool/${pid}/tracks/${t.id}/audio`),t.name,'Jam',t.duration,true)}</div>`).join('');
  box.addEventListener('change', async e => {
    const c = (e.target as HTMLElement).closest<HTMLInputElement>('[data-jt]');
    if (!c) return;
    const r = await api('PUT', evPath(`/pool/${pid}/tracks`), { recording: +c.dataset.jt!, on: c.checked });
    if (!r.ok) { c.checked = !c.checked; toast(uiText('firstsub.failed'), 3000, 'shake'); return }
    toast(c.checked ? uiText('uiScene.gedeeldMetWieMeespeelt') : uiText('uiOverleg.nietMeerGedeeld'), 2500, 'nod');
    openSong(pid);
  });
  return box;
}

function wireHost(form: HTMLFormElement) {
  kindFields(form);
  form.oninput = () => { form.dataset.dirty = '1' };
  form.onchange = () => { form.dataset.dirty = '1'; kindFields(form) };
  instStyle(); wireInst(form);
  // The jam's instrument rows (J57): add one, take one away (the last one empties).
  if (!form.dataset.rowsWired) form.dataset.rowsWired = '1', form.addEventListener('click', e => {
    const b = (e.target as HTMLElement).closest<HTMLElement>('[data-sc=addinst],[data-sc=rminst]');
    if (!b) return;
    form.dataset.dirty = '1';
    if (b.dataset.sc === 'addinst') { const ol = form.querySelector('.scinsts')!; ol.insertAdjacentHTML('beforeend', jamRow()); kindFields(form); ol.querySelector<HTMLSelectElement>('li:last-child select')?.focus(); return }
    const li = b.closest('li')!;
    if (li.parentElement!.children.length > 1) li.remove(); else li.querySelector<HTMLSelectElement>('select')!.value = '';
  });
}

/** The host form's settings as the server takes them; null after a toast when a jam has no instrument. */
function hostBody(f: HTMLFormElement, event: Ev, cancel: boolean): Record<string, unknown> | null {
  const val = (n: string) => ((f.elements.namedItem(n) as HTMLInputElement | null)?.value ?? '').trim();
  const checked = (n: string) => !!(f.elements.namedItem(n) as HTMLInputElement | null)?.checked;
  kindFields(f);
  const instruments: Record<string, number> = Object.create(null);
  if (val('kind') === 'jam') for (const li of f.querySelectorAll<HTMLElement>('.scinst')) {
    const k = instValue(li.querySelector<HTMLSelectElement>('select[data-inst]'), 'part'), n = +(li.querySelector<HTMLInputElement>('[name=jcap]')!.value || 0);
    if (n > 100) { toast('Maximaal 100 per instrument.'); return null }
    if (k) instruments[k] = Math.max(0, n || 0);
  }
  const body: Record<string, unknown> = {
    rev: Number(f.dataset.rev), scene_rev: Number(f.dataset.scene),
    ...(event.band ? { visibility: (f.elements.namedItem('vis') as RadioNodeList).value } : { visibility:'hub', venue:val('venue'), city:val('city'), cancel }), kind: val('kind'), level: val('level'), region: val('region'), address: val('address'), blurb: val('blurb'),
    approval: checked('approval'), guest_cap: +val('guest_cap') || 0, play_cap: +val('play_cap') || 0, rules: val('rules'),
    share_lyrics: checked('share_lyrics'), votes_locked: checked('votes_locked'),
    ...(f.elements.namedItem('public') ? { public: checked('public') } : {}),
    day: val('day'), part: val('part'), start: val('start'),
  };
  if (body.kind === 'jam') {
    if (!Object.keys(instruments).length) { toast(uiText('uiScene.kiesMinstensEenInstrument')); return null }
    body.instruments = instruments;
    if (+val('monthly_count')) body.monthly_count = +val('monthly_count');
  } else { body.share_lyrics = false; body.votes_locked = false }
  return body;
}

/** Vaste avond opzetten: a band's first date is planned in its Agenda and gets its scene
 *  side with Herhalen right after (a date the scene side refuses is taken back); a host
 *  without a band sends it all at once. Then the first date opens. */
async function saveVaste(f: HTMLFormElement, event: Ev) {
  const body = hostBody(f, event, false);
  const save = f.querySelector<HTMLButtonElement>('.pri[type=submit]')!;
  if (!body || save.disabled) return;
  save.disabled = true;
  let id = 0;
  if (event.band) {
    const plan = await api<{ id: number; rev: number }>('POST', '/api/planner/events', { day: body.day, part: body.part, start: body.start, kind: 'optreden' });
    if (plan.ok) {
      const r = await api('PUT', `/api/scene/events/${plan.j.id}`, { ...body, rev: plan.j.rev, scene_rev: 0 });
      if (r.ok) id = plan.j.id;
      else { await api('DELETE', `/api/planner/events/${plan.j.id}`); failed(r) }
    } else failed(plan);
  } else {
    const r = await api<{ id: number }>('POST', '/api/scene/avonden', body);
    if (r.ok) id = r.j.id; else failed(r);
  }
  save.disabled = false;
  if (!id) return;
  toast(uiText('uiScene.avondenGezet', { n: Number(body.monthly_count) }), 3000, 'nod');
  history.replaceState(null, '', '/scene/' + id);
  dispatchEvent(new PopStateEvent('popstate'));
}

async function saveHost(f: HTMLFormElement, event: Ev, cancel: boolean) {
  if (cancel && !await modal({title:uiText('uiScene.dezeAvondAfgelasten'),note:uiText('uiScene.iedereenDieZichAanmelddeKrijgt'),ok: uiText('copy.cancelEvent')})) return;
  const body = hostBody(f, event, cancel);
  if (!body) return;
  const moved = body.day !== event.day || body.part !== event.part || body.start !== event.start;
  const path = event.band ? evPath() : '/api/scene/avonden' + (event.id ? '/' + event.id : '');
  const save = f.querySelector<HTMLButtonElement>('.pri[type=submit]')!;
  if (save.disabled) return;
  save.disabled=true;
  const r = await api(event.id ? 'PUT' : 'POST', path, body);
  save.disabled=false;
  if (r.ok && !event.id) {
    toast(liveText('publish.listed'),3000,'nod');
    history.replaceState(null,'','/scene/'+r.j.id);
    dispatchEvent(new PopStateEvent('popstate'));
    return;
  }
  if (!r.ok) { if (r.status === 409 && r.j?.error === 'stale') { conflict(f); f.querySelector('[data-conflict]')?.scrollIntoView({block:'nearest'}); return } failed(r); return }
  delete f.dataset.dirty;
  toast(cancel ? uiText('uiScene.avondAfgelast') : body.monthly_count ? uiText('uiScene.avondenGezet', { n: Number(body.monthly_count) }) : moved ? uiText('uiScene.bewaardWieZichAanmelddeHoort') : uiText('firstsub.saved'), 3000, 'nod');
  redraw();
}

async function submit(e: SubmitEvent) {
  const f = e.target as HTMLFormElement;
  if (!cur) return;
  e.preventDefault();
  const val = (n: string) => ((f.elements.namedItem(n) as HTMLInputElement | null)?.value ?? '').trim();
  const checked = (n: string) => !!(f.elements.namedItem(n) as HTMLInputElement | null)?.checked;
  if (f.id === 'scRsvp') {
    const catEl = f.elements.namedItem('cat') as RadioNodeList | HTMLInputElement | null;
    const category = catEl ? catEl.value || 'publiek' : 'publiek';
    const r = await api('PUT', evPath('/rsvp'), { category, instrument: val('instrument'), show_name: !checked('anonymous'), rules: checked('rules') });
    if (!r.ok) { failed(r); return }
    toast(r.j.status === 'going' ? uiText('uiScene.jeBentAangemeld2') : r.j.status === 'waitlist' ? uiText('uiScene.volJeStaatOpDe2') : uiText('uiScene.aangevraagdDeHostKeurtHet'), 4000, 'nod');
    redraw();
    return;
  }
  if (f.id === 'scSuggest') {
    const song = +val('song') || 0, title = val('title');
    if (!song && !title) { toast(uiText('uiScene.kiesEenNummerOfTyp')); return }
    const r = await api('POST', evPath('/pool'), song ? { song } : { title });
    if (!r.ok) { failed(r); return }
    toast(cur.acting ? uiText('uiScene.inDePool') : uiText('uiScene.voorgesteldDeHostNeemtHet'), 3000, 'nod');
    redraw();
    return;
  }
  if (f.id === 'scHost') await saveHost(f,cur.event,e.submitter?.id === 'scCancelNight');
}

/** Live: an event page that changed reloads (unless someone is typing in it);
 *  the Uitagenda reloads on any evening's change it hears of (W39: the bare
 *  agenda ping of social.go agendaChanged, or an event of the viewer's band). */
let agendaT = 0;
export function sceneLive(path: string | undefined) {
  const agenda = document.getElementById('scAgenda'), main = agenda?.closest<HTMLElement>('#scMain');
  if (main && path && (path === '/api/scene/agenda' || path.startsWith('/api/scene/events/')) && $('vScene').classList.contains('active')) {
    clearTimeout(agendaT);
    agendaT = window.setTimeout(() => {
      if (!main.isConnected || !document.getElementById('scAgenda') || (document.activeElement as HTMLElement | null)?.closest('#scMain form')) return;
      void showAgenda(main);
    }, 300);
    return;
  }
  if (!cur || !path || path !== `/api/scene/events/${cur.event.id}`) return;
  const typing = (document.activeElement as HTMLElement | null)?.closest('#scEvent form');
  if (!typing && $('vScene').classList.contains('active') && document.getElementById('scEvent')) redraw();
}
