import { t as uiText } from './i18n.ts';
// "Nog jouw antwoord: do 24, za 26, wo 30 dec" (UX §4ad, *Kom je?*): one
// quiet line that only points. Kom je? is answered on the day sheet; the
// Planner's Maand and Agenda → Komend show this same line, each day one tap
// to its day sheet. Pure (no DOM), so it is tested on its own.

const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
const dayOf = (d: string, o: Intl.DateTimeFormatOptions, locale = 'nl-NL') => new Date(d + 'T12:00').toLocaleDateString(locale, o).replace('.', '');

/** The words around the days; Dutch by default (the Planner), Agenda passes its catalogue's. */
export interface AskWords { head?: string; more?: (n: number) => string; locale?: string }

/** One day that needs an answer: what asks (for the tip), and where its day
 *  sheet is (a link); without href it is a button the page handles itself. */
export interface AskItem { day: string; what: string; href?: string }

/** The short label of each day: "do 24", the month only where it changes
 *  or at the end ("do 24, za 26 dec, wo 6 jan"). */
export function askLabels(days: string[], locale = 'nl-NL'): string[] {
  return days.map((d, i) => {
    const next = days[i + 1];
    return `${dayOf(d, { weekday: 'short' }, locale)} ${+d.slice(8)}${!next || next.slice(0, 7) !== d.slice(0, 7) ? ' ' + dayOf(d, { month: 'short' }, locale) : ''}`;
  });
}

/** The line's content after its icon; '' when nothing asks. At most max days, then "en nog n". */
export function askLine(items: AskItem[], words: AskWords = {}, max = 6): string {
  if (!items.length) return '';
  const { head = uiText('agenda.asksHead'), more = (n: number) => `${uiText('uiLiedjes.enNog')} ${n}`, locale = 'nl-NL' } = words;
  const shown = items.slice(0, max), labels = askLabels(shown.map(x => x.day), locale);
  const one = (x: AskItem, i: number) => {
    const attrs = `data-askday="${x.day}" aria-label="${esc(dayOf(x.day, { weekday: 'long', day: 'numeric', month: 'long' }, locale))}: ${esc(x.what)}" data-tip="${esc(x.what)}"`;
    return x.href ? `<a class="btn sm" href="${esc(x.href)}" ${attrs}>${esc(labels[i])}</a>` : `<button class="sm" ${attrs}>${esc(labels[i])}</button>`;
  };
  return `<b>${esc(head)}</b> ${shown.map(one).join('')}${items.length > shown.length ? ` <span class="small">${esc(more(items.length - shown.length))}</span>` : ''}`;
}

/** The day sheet's Volgende: the first day after this one that still asks. */
export function nextAsk<T extends { day: string }>(asks: T[], after: string): T | undefined {
  return asks.find(a => a.day > after);
}
