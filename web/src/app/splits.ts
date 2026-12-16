// Credits and splits (pure, no DOM): the roles, percent parsing in Dutch or
// English notation, an even split that sums to exactly 100 %, and the check
// the server repeats (store.ValidateCredits): every role with lines sums to
// 100 % in hundredths.

export type Role = 'componist' | 'tekst' | 'arrangement';
export const ROLES: Role[] = ['componist', 'tekst', 'arrangement'];
export const ROLE_NL: Record<Role, string> = { componist: 'Muziek', tekst: 'Tekst', arrangement: 'Arrangement' };

export interface Line { role: Role; member?: number; name: string; share: number } // share in percent

/** "33,33" or "33.33" or "50 %" → 33.33; NaN when it is not a number. */
export function parsePct(s: string): number {
  const t = s.trim().replace(/\s*%$/, '').replace(',', '.');
  if (!/^\d{1,3}(\.\d{0,2})?$/.test(t)) return NaN;
  return Math.round(parseFloat(t) * 100) / 100;
}

/** 33.33 → "33,33", 50 → "50". */
export const fmtPct = (n: number) => (Math.round(n * 100) / 100).toString().replace('.', ',');

/** n even shares in percent that sum to exactly 100 (the first ones get the extra hundredth). */
export function evenSplit(n: number): number[] {
  if (n <= 0) return [];
  const base = Math.floor(10000 / n), extra = 10000 - base * n;
  return Array.from({ length: n }, (_, i) => (base + (i < extra ? 1 : 0)) / 100);
}

/** Sum per role in hundredths of a percent (so 100 % = 10000). */
export function roleSums(lines: Line[]): Record<Role, number> {
  const out = { componist: 0, tekst: 0, arrangement: 0 } as Record<Role, number>;
  for (const l of lines) out[l.role] += Math.round(l.share * 100);
  return out;
}

/** What is wrong with a set of lines, in Dutch; '' when it can be proposed. */
export function checkLines(lines: Line[]): string {
  if (!lines.length) return 'Voeg minstens één naam toe.';
  if (lines.length > 30) return 'Hooguit 30 namen.';
  const seen = new Set<string>();
  for (const l of lines) {
    if (!l.member && !l.name.trim()) return `Een naam bij ${ROLE_NL[l.role]} ontbreekt.`;
    if (!(l.share > 0) || l.share > 100 || Math.abs(Math.round(l.share * 100) - l.share * 100) > 1e-6) return `Een aandeel bij ${ROLE_NL[l.role]} klopt niet (0,01 tot 100).`;
    const k = l.role + (l.member ? '#' + l.member : ':' + l.name.trim().toLowerCase());
    if (seen.has(k)) return `${l.name || 'Iemand'} staat twee keer bij ${ROLE_NL[l.role]}.`;
    seen.add(k);
  }
  const sums = roleSums(lines);
  for (const r of ROLES) {
    if (lines.some(l => l.role === r) && sums[r] !== 10000) return `${ROLE_NL[r]} telt op tot ${fmtPct(sums[r] / 100)}%, niet 100%.`;
  }
  return '';
}

/** "Anna 50%, Bas 50%" for one role. */
export function roleLine(lines: Line[], role: Role): string {
  return lines.filter(l => l.role === role).map(l => `${l.name} ${fmtPct(l.share)}%`).join(', ');
}

/** The Buma deadline: the day a week after the gig (YYYY-MM-DD). */
export function bumaDeadline(day: string): string {
  const d = new Date(day + 'T12:00:00Z');
  d.setUTCDate(d.getUTCDate() + 7);
  return d.toISOString().slice(0, 10);
}
