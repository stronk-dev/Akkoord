// Small, calm bar charts as inline SVG strings: a sparkline of counts per
// month (Band → Overzicht, the Kroniek) and money in and out per month
// (Band → Pot). Pure: no DOM, unit-tested in minibars.test.ts. The numbers
// are also given in words (aria-label and a caption beside the chart), so
// colour and height are never the only carrier.

import { t, locale, lang } from './i18n.ts';

const MONTH = ['jan', 'feb', 'mrt', 'apr', 'mei', 'jun', 'jul', 'aug', 'sep', 'okt', 'nov', 'dec'];
/** "2026-03" → "mrt". */
export const monthName = (ym: string) => {
  const i = Math.max(0, Math.min(11, Number(ym.slice(5, 7)) - 1));
  if (!Number.isFinite(i)) return ym;
  return lang() === 'nl' ? MONTH[i] : new Date(2000, i, 1).toLocaleDateString(locale(), {month: 'short'});
};

const escAttr = (s: string) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');

/** A row of bars, one per month: height follows the count, an empty month a
 *  short tick on the baseline. label names what is counted ("Optredens"). */
export function sparkBars(months: string[], values: number[], label: string, w = 132, h = 30): string {
  const n = months.length, max = Math.max(1, ...values), gap = 2, bw = n ? (w - gap * (n - 1)) / n : 0;
  const bars = values.map((v, i) => {
    const bh = v ? Math.max(3, Math.round((v / max) * (h - 2))) : 1.5;
    return `<rect x="${(i * (bw + gap)).toFixed(1)}" y="${(h - bh).toFixed(1)}" width="${bw.toFixed(1)}" height="${bh}" rx="1"${v ? '' : ' class="z"'}/>`;
  }).join('');
  const words = months.map((m, i) => `${monthName(m)} ${values[i] ?? 0}`).join(', ');
  return `<svg class="spark" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" role="img" aria-label="${escAttr(t('copy.bars', {label, words}))}">${bars}</svg>`;
}

export interface MonthMoney { month: string; income: number; costs: number }

/** Money per month: income up from the middle line, costs down, and the
 *  month's result as a short line. Amounts in cents. No text inside (it
 *  stretches with the width): the caller puts month names under it. */
export function balanceBars(rows: MonthMoney[], euro: (c: number) => string, w = 600, h = 120): string {
  const n = rows.length, max = Math.max(1, ...rows.map(r => Math.max(r.income, r.costs))), mid = h / 2, gap = 6;
  const bw = n ? (w - gap * (n - 1)) / n : 0, half = mid - 4;
  const parts = rows.map((r, i) => {
    const x = i * (bw + gap), up = r.income ? Math.max(2, (r.income / max) * half) : 0, down = r.costs ? Math.max(2, (r.costs / max) * half) : 0;
    const net = r.income - r.costs, ny = mid - (net / max) * half;
    const title = t('copy.cash', {month: monthName(r.month), in: euro(r.income), out: euro(r.costs), net: euro(net)});
    return `<g data-month="${r.month}"><title>${escAttr(title)}</title>`
      + (up ? `<rect class="in" x="${x.toFixed(1)}" y="${(mid - up).toFixed(1)}" width="${bw.toFixed(1)}" height="${up.toFixed(1)}" rx="2"/>` : '')
      + (down ? `<rect class="out" x="${x.toFixed(1)}" y="${mid.toFixed(1)}" width="${bw.toFixed(1)}" height="${down.toFixed(1)}" rx="2"/>` : '')
      + (r.income || r.costs ? `<rect class="net" x="${x.toFixed(1)}" y="${(ny - 1).toFixed(1)}" width="${bw.toFixed(1)}" height="2"/>` : '')
      + '</g>';
  }).join('');
  const words = rows.filter(r => r.income || r.costs).map(r => t('copy.movement', {month: monthName(r.month), in: euro(r.income), out: euro(r.costs)})).join('; ') || t('copy.noCash');
  return `<svg class="potbars" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none" role="img" aria-label="${escAttr(t('copy.monthly', {words}))}"><line class="mid" x1="0" x2="${w}" y1="${mid}" y2="${mid}"/>${parts}</svg>`;
}

/** Income and costs per month of one year from ledger lines (YYYY-MM-DD). */
export function moneyByMonth(year: string, lines: { day: string; kind: string; amount: number }[]): MonthMoney[] {
  const out = MONTH.map((_, i) => ({ month: `${year}-${String(i + 1).padStart(2, '0')}`, income: 0, costs: 0 }));
  for (const l of lines) {
    if (l.day.slice(0, 4) !== year) continue;
    const r = out[Number(l.day.slice(5, 7)) - 1];
    if (!r) continue;
    if (l.kind === 'inkomst') r.income += l.amount;
    else if (l.kind === 'kosten') r.costs += l.amount;
  }
  return out;
}
