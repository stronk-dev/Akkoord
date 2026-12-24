// The name of a night in Opnames and on its page (leader, 23 Dec, G26 Q6:
// "ieder z'n eigen woord"): named for its afspraak, kind first and the short
// day after it, *Repetitie do 17 dec*; a night without an afspraak is named
// for its day part, *Avond do 17 dec*. The year shows only when it is not
// this year's. Never "Sessie".
import { locale, t } from './i18n.ts';

export interface NightNameOf { day?: string; part?: string; event_kind?: string }

const KIND_KEY: Record<string, string> = { repetitie: 'uiOpnames.repetitie', optreden: 'firstsub.gig' };
const PART_KEY: Record<string, string> = { middag: 'firstday.afternoon', avond: 'firstday.evening' };
const cap = (s: string) => s ? s[0].toLocaleUpperCase(locale()) + s.slice(1) : s;

/** The short day: "do 17 dec", with the year when it is not this year's. */
export function nightDay(day: string, now = new Date()): string {
  const d = new Date(day + 'T12:00');
  if (!day || isNaN(+d)) return day ?? '';
  return d.toLocaleDateString(locale(), { weekday: 'short', day: 'numeric', month: 'short', ...(d.getFullYear() !== now.getFullYear() ? { year: 'numeric' } : {}) });
}

/** "Repetitie do 17 dec", "Avond do 17 dec", or the day alone. */
export function nightName(g: NightNameOf, now = new Date()): string {
  const what = g.event_kind ? (KIND_KEY[g.event_kind] ? t(KIND_KEY[g.event_kind]) : cap(g.event_kind))
    : g.part && PART_KEY[g.part] ? t(PART_KEY[g.part]) : '';
  return [what, nightDay(g.day ?? '', now)].filter(Boolean).join(' ') || t('uiOpnames.eenAvond');
}
