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
  /** The band dates of this day part when it holds two or more (S96 B5): one answer covers them all. */
  covers?: { id: number; kind: string; start?: string; state: string }[];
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
  return bandDatePath(e);
}
/** The one page of a band date, for every tile that shows it (A1 #11): its own
 *  page (K47) for a lid or invaller; aanhang may not open that page, so for
 *  them it is that gig on the band's Agenda (times, place, Kom je?). */
export function bandDatePath(e: Pick<Commitment, 'id' | 'day' | 'slug' | 'tier'>) {
  return '/b/' + e.slug + (e.tier === 'aanhang' ? '/agenda?event='+e.id+'&dag='+e.day : afspraakPath(e.id));
}
export function commitmentLabel(e: Commitment) {
  const name = e.source !== 'scene' && lang() === 'nl' ? e.kind : eventName(e.kind);
  return e.source === 'invaller' ? t('firstday.standIn') + ' · ' + name : name;
}
