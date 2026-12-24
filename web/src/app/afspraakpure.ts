// The afspraak page (K47 step 1, UX §4ar): one page per rehearsal or gig, in
// three phases. Pure rules only (no DOM), so they are tested on their own.

import { t } from './i18n.ts';

export type Phase = 'voor' | 'dag' | 'erna';
export const PHASES: Phase[] = ['voor', 'dag', 'erna'];
export const PHASE_NL: Record<Phase, string> = { get voor() { return t('firstday.before') }, get dag() { return t('firstday.day') }, get erna() { return t('firstday.after') } };

/** The page of one appointment, without a band (core.ts pagePath adds it). */
export const afspraakPath = (id: number, phase?: Phase) => '/afspraak/' + id + (phase ? '?fase=' + phase : '');

/** Pins are deliberate even when the pinned version is today's default.
 *  A dated set also carries the appointment for the player's role. */
/** gone: the version the set had pinned was deleted (W69); the sheet opens the Bandversie and says so. */
export function setSongPath(song: number, version?: number, set?: number, event?: number, gone?: number) {
  const q = new URLSearchParams();
  if (version) q.set('versie', String(version));
  else if (gone) q.set('weg', String(gone));
  if (set && event) { q.set('set', String(set)); q.set('event', String(event)) }
  return '/liedjes/' + song + (q.size ? '?' + q : '');
}

export const setPracticePath = (set: number, event?: number) =>
  `/oefenen?voor=setlist:${set}` + (event ? '&event=' + event : '');

/** The phase the page opens on: the one asked for, else by the date (before
 *  the day Vóór, on the day De dag, after it Erna). */
export function phaseOf(day: string, today: string, asked?: string | null): Phase {
  if (asked && (PHASES as string[]).includes(asked)) return asked as Phase;
  return day > today ? 'voor' : day === today ? 'dag' : 'erna';
}

/** The blocks of the page. Each reads what the band already keeps (the day
 *  sheet's answers, the session's plan, the Draaiboek, the stage plot, the crew
 *  tasks, Opnames, Overleg); the page is their one home for this date (I09). */
export type Block = 'geld' | 'album' | 'klaar' | 'kom' | 'draaiboek' | 'podium' | 'crew' | 'set' | 'agenda' | 'needs' | 'opnemen' | 'strook' | 'studio' | 'takes' | 'afronden' | 'kladblok' | 'overleg' | 'prik';

/** Which blocks a phase shows, in reading order, for a rehearsal, a gig or a
 *  studio day. A studio day is planned like a rehearsal (who comes, its
 *  programme, the set) without the rehearsal room's Wat we nodig hebben, and
 *  afterwards shows its songs, mixes and stems (K27). A cancelled appointment
 *  keeps only what is about the past and the thread. */
export function blocksFor(kind: string, phase: Phase, state = 'bevestigd'): Block[] {
  const gig = kind === 'optreden', studio = kind === 'studio';
  if (state === 'geschrapt') return phase === 'erna' ? ['takes', 'overleg'] : ['overleg'];
  const out: Block[] = [];
  if (phase === 'voor') {
    // A gig's page is the gig (I09): Klaar voor on top, then Kom je?, the set,
    // the Draaiboek, the plan for this night, the crew and the gear.
    if (gig) out.push('klaar');
    out.push('kom');
    if (gig) out.push('set', 'draaiboek', 'podium', 'crew', 'needs');
    else if (studio) out.push('agenda', 'set');
    else out.push('agenda', 'needs', 'set');
  } else if (phase === 'dag') {
    if (gig) out.push('draaiboek', 'opnemen', 'kom', 'podium', 'crew');
    // A rehearsal's evening: an open date round with its QR (G21), right
    // under the agenda, while the band is in the room.
    // W33: a rehearsal's and a studio day's set on the day, as a gig has it in its Draaiboek (with the set times).
    else out.push('agenda', ...(kind === 'repetitie' ? ['prik' as const] : []), 'set', 'opnemen', 'kom');
    if (gig || kind === 'repetitie') out.push('needs');
    // The evening's kladblok (kladblok.ts): its lines so far, and the way in.
    out.push('takes', 'kladblok');
  } else {
    // K27: the evening as a strip (songs as blocks, talk hatched) on top, then its takes and the one Afronden.
    out.push('strook');
    if (studio) out.push('studio');
    // The photos and videos of the night sit on the night too (I09: no Band → Video's tab).
    out.push('takes', 'album', 'afronden', 'kladblok');
    // Gage en kosten (I09 §3.4): what the gig earned and cost, a pointer into Band → Geld.
    if (gig) out.push('geld');
    if (!gig) out.push('agenda');
  }
  out.push('overleg');
  return out;
}

/** The agenda block's heading per phase: the same rehearsal agenda before,
 *  during (Nu bezig) and after it (the summary and Doorschuiven). */
export const agendaTitle = (phase: Phase) => t(phase === 'voor' ? 'firstday.programme' : phase === 'dag' ? 'firstday.inProgress' : 'firstday.review');

/** Ordinal rehearsal letters, leaving extra room for the music from D.
 *  Work in minutes from the date's midnight, even for a curfew after it. */
export function cueLayout(cues: { cue: string; at: string; what: string }[], width: number, days: number, minute: number, set: boolean, before = days > 0) {
  const rest = before ? 44 : 0;
  const left = 22 + rest, right = width - 22;
  const d = cues.findIndex(c => c.cue === 'D');
  const span = Math.max(0, cues.length - 1);
  const step = (right - left) / Math.max(1, span + (set && d >= 0 ? 2 : 0));
  const marks = cues.map((c,i) => {
    const [h,m] = c.at.split(':').map(Number);
    return { ...c, atMin: 60*h+m, x: left + (i + (set && d >= 0 && i>d ? 2 : 0))*step };
  });
  for (let i=1; i<marks.length; i++) {
    if (marks[i].atMin < marks[0].atMin) marks[i].atMin += 1440;
  }
  const now = minute - days*1440;
  const next = marks.findIndex(m => m.atMin > now);
  const a = marks[next-1], b = marks[next];
  const cursor = !marks.length ? null : next === 0 ? left : next < 0 ? marks[marks.length-1].x :
    a.x + (b.x-a.x)*(now-a.atMin)/(b.atMin-a.atMin);
  const from = set && d >= 0 ? marks[d].x + 22 : 0;
  const to = from ? (marks[d+1]?.x ?? width) - (marks[d+1] ? 22 : 6) : 0;
  return { marks, next, cursor, from, to };
}

/** The side column's order at a desk: the blocks' own order, except that
 *  Kom je? comes before the set. On a rehearsal's day the set sits in the side
 *  column too, and answering is what a member comes to do there (integ-90 on
 *  W33). The phone keeps the blocks' order, one column. */
export function sideOrder(blocks: Block[], side: Block[]): Block[] {
  const out = blocks.filter(b => side.includes(b));
  const k = out.indexOf('kom'), s = out.indexOf('set');
  if (s >= 0 && k > s) out.splice(s, 0, ...out.splice(k, 1));
  return out;
}

/** The blocks beside the main column at 1440: for a gig the set and its plan
 *  are the main column; Kom je?, the crew and the gear sit beside it (I09). */
export const sideBlocks = (kind: string): Block[] => kind === 'optreden'
  ? ['kom', 'crew', 'needs', 'opnemen', 'overleg'] : ['prik', 'kom', 'set', 'needs', 'opnemen', 'overleg'];
