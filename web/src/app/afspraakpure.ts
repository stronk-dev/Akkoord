// The afspraak page (K47 step 1, UX §4ap): one page per rehearsal or gig, in
// three phases. Pure rules only (no DOM), so they are tested on their own.

export type Phase = 'voor' | 'dag' | 'erna';
export const PHASES: Phase[] = ['voor', 'dag', 'erna'];
export const PHASE_NL: Record<Phase, string> = { voor: 'Vóór', dag: 'De dag', erna: 'Erna' };

/** The page of one appointment, without a band (core.ts pagePath adds it). */
export const afspraakPath = (id: number, phase?: Phase) => '/afspraak/' + id + (phase ? '?fase=' + phase : '');

/** The phase the page opens on: the one asked for, else by the date (before
 *  the day Vóór, on the day De dag, after it Erna). */
export function phaseOf(day: string, today: string, asked?: string | null): Phase {
  if (asked && (PHASES as string[]).includes(asked)) return asked as Phase;
  return day > today ? 'voor' : day === today ? 'dag' : 'erna';
}

/** The blocks of the page. What each one shows already exists elsewhere today
 *  (the day sheet, the session's plan, the Draaiboek, Opnames, Overleg). */
export type Block = 'kom' | 'draaiboek' | 'set' | 'agenda' | 'needs' | 'opnemen' | 'strook' | 'studio' | 'takes' | 'afronden' | 'overleg';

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
    out.push('kom');
    if (gig) out.push('set', 'draaiboek');
    else if (studio) out.push('agenda', 'set');
    else out.push('agenda', 'needs', 'set');
  } else if (phase === 'dag') {
    if (gig) out.push('draaiboek', 'opnemen', 'kom');
    else out.push('agenda', 'opnemen', 'kom');
    out.push('takes');
  } else {
    // K27: the evening as a strip (songs as blocks, talk hatched) on top, then its takes and the one Afronden.
    out.push('strook');
    if (studio) out.push('studio');
    out.push('takes', 'afronden');
    if (!gig) out.push('agenda');
  }
  out.push('overleg');
  return out;
}

/** The agenda block's heading per phase: the same rehearsal agenda before,
 *  during (Nu bezig) and after it (the summary and Doorschuiven). */
export const agendaTitle = (phase: Phase) => phase === 'voor' ? 'Programma' : phase === 'dag' ? 'Programma · nu bezig' : 'Programma · terugblik';
