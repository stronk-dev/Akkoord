import { t, locale } from './i18n.ts';
// Where a song's status comes from (DESIGN §4e, *Derived status*; the
// server's store/songstatus.go). Klaar once the band played it at a gig,
// Instuderen while it is on a set, Uitzoeken otherwise; a member's choice on
// the status chip overrides that and shows as manual, until the facts agree
// or the band plays it at a gig after the choice. Pure: the status menus in
// songs.ts add these lines, the test pins the words.

/** status_from as GET /api/songs gives it (absent on Suggestie and Niet meer). */
export interface StatusFrom {
  kind: 'gig' | 'rehearsals' | 'set' | 'programma' | 'none' | 'manual';
  day?: string;
  event?: number;
  by?: string;
  at?: number; // unix ms
  auto?: string; // with manual: what Automatisch would give
  /** The first confirmed date to come whose set has the song, whatever the status (S53). */
  next?: { day: string; event: number; kind: string };
  from?: 'gig' | 'rehearsals' | 'set' | 'programma' | 'none';
  from_day?: string;
  /** Rehearsal evenings the song was played at (M24). */
  count?: number;
  /** The band's rehearsal plays that make a song Klaar; 0: only a gig (M24). */
  need?: number;
}

const day = (d: string) => new Date(d + 'T12:00').toLocaleDateString(locale(), { weekday: 'short', day: 'numeric', month: 'short' }).replace(/\./g, '');

/** The fact in a few words: "gespeeld op za 10 okt", "op de set van wo 30 dec", "nog op geen set of programma en niet gespeeld". */
export function whyWords(kind?: string, d?: string, count = 0): string {
  if (kind === 'gig' && d) return t('songStatus.whyGig', { day: day(d) });
  // Played at enough rehearsals (M24, leader 25 Dec "Programma telt mee").
  if (kind === 'rehearsals' && d) return t('songStatus.whyRehearsals', { n: count, day: day(d) });
  if (kind === 'set' && d) return t('songStatus.whySet', { day: day(d) });
  // A date without a set: its rehearsal programme counts (M23, leader 25 Dec "Programma telt mee").
  if (kind === 'programma' && d) return t('songStatus.whyProgramme', { day: day(d) });
  return t('songStatus.whyNone');
}

/** One line under the status choices: where this status comes from. */
export function statusLine(f: StatusFrom | undefined): string {
  if (!f) return '';
  if (f.kind === 'manual') {
    const when = f.at ? new Date(f.at).toLocaleDateString(locale(), { day: 'numeric', month: 'short' }).replace(/\./g, '') : '';
    return f.by ? t('songStatus.manualBy', { name: f.by, day: when }) : t('songStatus.manual', { day: when });
  }
  return t('songStatus.derived', { why: whyWords(f.kind, f.day, f.count) });
}

/** With a manual status: what Automatisch would give ("Wordt Klaar: gespeeld op za 10 okt"). */
export function autoHint(f: StatusFrom, name: (s: string) => string): string {
  return t('songStatus.autoHint', { status: name(f.auto ?? 'uitzoeken'), why: whyWords(f.from, f.from_day, f.count) });
}

export const isManual = (f?: StatusFrom) => f?.kind === 'manual';

/** The rule in one line, with the band's number of rehearsals (M24). */
export function ruleWords(need?: number): string {
  return need ? t('songStatus.ruleRehearsals', { n: need }) : t('songStatus.rule');
}

/** The choices for Klaar na repetities: 2 to 5 evenings, or only a gig. */
export const KLAAR_AFTER = [2, 3, 4, 5, 0];

type Extra = { label: string; icon: string; hint?: string; run?: () => void; action?: string; on?: boolean; sub?: Extra[] };
/** The menu lines after the status choices: where it comes from, and, when
 *  set by hand, the way back to automatic. run: hand the status back.
 *  rule: a lid sets the band's number of rehearsals (M24); without it the
 *  line is not offered. */
export function statusExtras(f: StatusFrom | undefined, name: (s: string) => string, run: () => void, rule?: (n: number) => void): Extra[] {
  if (!f) return [];
  const out: Extra[] = [
    { label: statusLine(f), icon: isManual(f) ? 'pencil' : 'auto', hint: isManual(f) ? t('songStatus.until') : ruleWords(f.need) },
  ];
  if (isManual(f)) out.push({ label: t('songStatus.auto'), icon: 'auto', hint: autoHint(f, name), run, action: 'status-auto' });
  if (rule && f.need !== undefined) out.push({
    label: f.need ? t('songStatus.klaarAfter', { n: f.need }) : t('songStatus.klaarAfterOff'), icon: 'sliders', hint: t('songStatus.klaarAfterHint'), action: 'klaar-after',
    sub: KLAAR_AFTER.map(n => ({ label: n ? t('songStatus.klaarAfterN', { n }) : t('songStatus.klaarAfterGig'), icon: n === f.need ? 'check' : '', on: n === f.need, run: () => rule(n) })),
  });
  return out;
}
