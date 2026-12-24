import { eventName } from './firstday.ts';
import { t, lang } from './i18n.ts';
import { afspraakPath } from './afspraakpure.ts';
// One path per intent, independent of the current band. Resolve the band
// only after choosing the destination, so cross-band actions keep the detail.
export function eventPath(day?: string, id?: number, request?: number) {
  const month = day?.match(/^\d{4}-\d{2}/)?.[0];
  const base = month ? '/planner/' + month : '/planner';
  if (!id) return base;
  return base + '?event=' + id + (request ? '&vraag=' + request : '');
}
export interface Commitment {
  id: number; day: string; part: string; kind: string; start?: string; place?: string;
  band: string; slug: string; state?: string; source?: string; request?: number; tier?: string;
  /** The linked setlist (a lid's or invaller's own band event only). */
  setlist?: number; setlist_name?: string;
  /** A voorstel or optie whose day part you have not answered yet. */
  waits?: boolean;
  /** That band takes no changes now (the start page sets it on a date that waits; S49). */
  readonly?: boolean;
  /** Under way: the clock time it began (the start page sets it, S60). */
  since?: string;
  /** The date asks you (store askedRule: a lid; an invaller for their own dates; never a coach or aanhang). */
  asked?: boolean;
}
/** Ik → Agenda counts a commitment in clashes and in what it does to your
 *  other bands only where it holds you (G26 Q4): a band date that asks you,
 *  a Scene evening you go to, or an invaller request you were picked for. */
export const holdsYou = (e: Pick<Commitment, 'source' | 'asked'>) => !!e.source || !!e.asked;
export type AgendaAsk = Pick<Commitment, 'id' | 'day' | 'part' | 'kind' | 'start' | 'band' | 'slug'>;
export function agendaAnswerPath(e: AgendaAsk) {
  return '/b/' + e.slug + eventPath(e.day, e.id) + '&antwoord=' + e.part + '&van=mijnagenda';
}
/** A personal round may start anywhere. Keep going that day, even in
 *  another band, then wrap to any earlier questions still unanswered. */
export function nextAgendaAsk(asks: AgendaAsk[], current: Pick<AgendaAsk, 'day' | 'part' | 'slug' | 'start'>) {
  const others = asks.filter(e => e.day !== current.day || e.part !== current.part || e.slug !== current.slug);
  return others.find(e => e.day > current.day || (e.day === current.day && (e.part === current.part
    ? (e.start ?? '') >= (current.start ?? '') : current.part === 'middag'))) ?? others[0];
}
export function commitmentPath(e: Commitment) {
  if (e.source === 'scene') return '/scene/' + e.id;
  if (e.source === 'invaller') return '/scene?vraag=' + e.request;
  // A band's own rehearsal or gig opens its page (K47); aanhang sees the band's Agenda.
  return '/b/' + e.slug + (e.tier === 'aanhang' ? '/agenda?event='+e.id+'&dag='+e.day : afspraakPath(e.id));
}
export function commitmentLabel(e: Commitment) {
  const name = e.source !== 'scene' && lang() === 'nl' ? e.kind : eventName(e.kind);
  return e.source === 'invaller' ? t('firstday.standIn') + ' · ' + name : name;
}

interface Destination {
  kind: string; band?: string; night?: string; expense?: number; event?: number; day?: string; request?: number; what?: string; post?: number;
  one_lid?: boolean; subject_id?: number; page?: string; follow_band?: number; space?: number; plein?: number; batch?: number; recording?: number; t?: number; conv?: number; message?: number;
}
/** With one item waiting the server puts its id in the label: open that item (S86). */
const opsItem = (label?: string) => label && /^[1-9]\d*$/.test(label) ? '&item=' + label : '';
/** An operator notice (server/opsnotices.go, opsAlert): the place in Beheer that answers it. */
export function opsPath(what?: string, label?: string): string {
  switch (what) {
    case 'spotify': return '/beheer?tab=inrichten&view=spotify&focus=admSpotify';
    case 'musicians': case 'requests': return '/beheer?tab=toelaten&view=aanvragen&category=open&focus=admReqs';
    case 'reports': return '/beheer?tab=moderatie&view=meldingen&category=open&focus=admReports' + opsItem(label);
    case 'problems': return '/beheer?tab=bewaken&view=problemen&category=open&focus=admProbs' + opsItem(label);
    case 'plans': return '/beheer?tab=plannen&focus=admPlanReqs' + opsItem(label);
    case 'held': return '/beheer?tab=toelaten&view=uitnodigingen&focus=admHeld';
    case 'jobs': return '/beheer?tab=bewaken&view=taken&jobs=failed&focus=admRuns';
    case 'backup_none': case 'backup_stale': return '/beheer?tab=bewaken&focus=admBackup';
    case 'backup_sheet': return '/beheer?tab=bewaken&focus=admBackup&row=recovery';
    case 'disk': return '/beheer?tab=bewaken&focus=admDisk-' + (label && /^[a-z]+$/.test(label) ? label : 'db');
    case 'machine': return '/beheer?tab=machines&focus=admMachSummary';
    case 'version': return '/beheer?tab=bewaken&focus=admVersionCheck';
  }
  return '/beheer';
}
export function noticePath(n: Destination): string {
  const request = n.request ? '?vraag=' + n.request : '';
  // A reminder to answer opens the appointment's page, where Kom je? is on top (K47).
  if (n.kind === 'reminder') return n.conv ? '/overleg/onderwerpen?onderwerp=' + n.conv : n.event ? afspraakPath(n.event) : eventPath(n.day);
  if (n.kind === 'crew') {
    const [state, id] = (n.what || '').split(':');
    if (state === 'seat') return '/band/leden#vastecrew';
    if (state === 'accepted') return '/ik?crew=0';
    if (!id || !/^\d+$/.test(id)) return '/ik';
    return state === 'host' && n.event ? eventPath(n.day, n.event) + '&crew=' + id : '/ik?crew=' + id;
  }
  // A notice about a rehearsal or gig opens its page (K47); a deleted one (no id) its day.
  // A shared evening's notice opens its card (E80).
  if (n.kind === 'event' && n.event && n.what?.startsWith('samen')) return afspraakPath(n.event) + '?afspraken=1';
  if (n.kind === 'event' && n.event) return afspraakPath(n.event);
  if (n.kind === 'scene-event' && n.what === 'series' && n.event) return '/scene/' + n.event + '#meespelen';
  if (n.kind === 'scene-inval') return n.what === 'kan' ? eventPath(n.day, n.event, n.request) : '/scene' + request;
  if (n.kind === 'scene-wbw' && (n.what === 'verrekenen' || n.what === 'betaald')) return '/band/geld'; // Verrekenen: that band's Geld (home_slug)
  if (n.kind === 'scene-wbw') return '/ik/geld' + (n.expense ? '?uitgave=' + n.expense : '');
  if (n.kind === 'scene-prikbord') return n.post ? '/scene/prikbord/' + n.post : '/scene/prikbord';
  if (n.kind === 'scene-aanhang') return '/scene/luisteren';
  if (n.kind === 'scene-live' && n.page && /^\/live\/[1-9]\d*$/.test(n.page)) return n.page;
  if (n.kind === 'scene-live' || n.kind === 'scene-credit' || n.kind === 'scene-release' || n.kind === 'scene-post') return n.page && /^\/scene\/(?:bands\/\d+\/r\/\d+|muzikanten\/\d+(?:\/r\/\d+)?)$/.test(n.page) ? n.page : n.follow_band ? '/scene/bands/' + n.follow_band : '/scene/muzikanten';
  if (n.kind === 'scene-spotify') return '/ik/instellingen#diensten';
  if (n.kind === 'scene-server') return opsPath(n.what, n.band);
  // An admin answered your problem report (S86): it opens in Hulp.
  if (n.kind === 'scene-problem') return n.page && /^\/hulp\?melding=\d+$/.test(n.page) ? n.page : '/hulp';
  if (n.kind === 'scene-vraag') return '/ik/muzikantkaart#mkVragen';
  // Mediation (store/mediation.go): the mediator's request in Bemiddeling; the asked band's card on Vandaag.
  if (n.kind === 'scene-bemiddeling') return n.request ? '/bemiddeling?aanvraag=' + n.request : '/bemiddeling';
  if (n.kind === 'scene-digest') return '/ik#week';
  if (n.kind.startsWith('scene-')) return n.event ? '/scene/' + n.event : '/scene';
  // Moved or cancelled: the day itself; a deleted event (no id) opens the day it was on.
  if (n.kind === 'event') return n.event || !n.day ? eventPath(n.day, n.event) : eventPath(n.day) + '?dag=' + n.day;
  if (n.kind === 'plan') return '/band/instellingen#plan';
  if (n.kind === 'roles') return '/band/leden#bezetting';
  if (n.kind === 'lid') return '/band';
  if (n.kind === 'invaller') return '/band/leden';
  // Stil geworden (drift.go): that member's card in Leden, with what a lid can do.
  if (n.kind === 'stil') return n.subject_id ? '/band/leden?lid=' + n.subject_id + '&stil=' + encodeURIComponent(n.day ?? '') : '/band/leden';
  if (n.kind === 'aanvraag') return n.what === 'binnen' ? '/band/leden#wacht' : '/band/leden';
  if ((n.kind === 'reply' || n.kind === 'mention') && n.page && /^\/scene\/(?:bands|muzikanten)\/\d+\/bericht\/\d+$/.test(n.page)) return n.page;
  // A plein lives in the Scene (Pleinen tab): a mention or reply there opens it at the message.
  if (n.page && /^\/scene\/(?:plein|onderwerp)\/\d+$/.test(n.page)) return n.page + (n.message ? '#m' + n.message : '');
  if (n.kind === 'release') return n.page && /^\/scene\/bands\/\d+\/r\/\d+$/.test(n.page) ? n.page : '/band/bandpagina#uitgaven';
  if (n.kind === 'opheffen') return '/band/instellingen#opheffen';
  if (n.kind === 'bemiddeling') return '/vandaag';
  if (n.kind === 'leerlijst') return '/oefenen';
  // A bandmate filled in your answer (E12): your Kom je? on that day sheet.
  if (n.kind === 'invullen' && n.day) return eventPath(n.day, n.event);
  // Photos of the night on the band page: the night's album, where the badges and Weghalen are.
  if (n.kind === 'fotos' && n.night && /^n\d{4}-\d{2}-\d{2}_(?:middag|avond|)_\d+$/.test(n.night)) return '/opnames/album/' + n.night;
  if (n.kind === 'plein') return n.what === 'admin' ? '/beheer?tab=moderatie&view=pleinen' : n.plein ? '/scene/plein/' + n.plein + (n.what === 'report' ? '#meldingen' : '') : '/scene/pleinen';
  if (n.kind === 'approval') return n.one_lid ? '/band/instellingen' + request + '#toegang' : '/band/leden' + request;
  if (n.kind === 'connect') return '/scene/bands';
  if (n.kind === 'space' && n.space) return '/overleg/ruimte/' + n.space;
  if (n.kind === 'judge' && n.night) return '/opnames/sessie/' + encodeURIComponent(n.night) + '?beoordelen=1';
  if (n.kind === 'takes' && n.batch) return '/opnames/sessie/' + n.batch;
  // A pupil's take opens its take page; a full lesbrief its panel (S98 P5).
  if (n.kind === 'lesinbox') return n.what === 'full' ? (n.page && /^\/setlijsten\/\d+\?lesbrief=1$/.test(n.page) ? n.page : '/setlijsten') : n.recording ? '/opnames/' + n.recording : '/opnames';
  if (n.kind === 'comment' && n.recording) return '/opnames/' + n.recording + (n.t != null ? '?t=' + n.t : '') + (n.message ? '#m' + n.message : '');
  if (n.conv) return '/overleg/' + n.conv + (n.message ? '#m' + n.message : '');
  return '/overleg';
}
