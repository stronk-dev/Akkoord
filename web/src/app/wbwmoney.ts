import { t as uiText } from './i18n.ts';
// Wie betaalde wat (wbw.ts): the split preview, the same sums as the server
// (internal/pot ByWeights, store.WbwSplit) so the euros shown live are the
// euros saved. Pure; amounts are euro cents.

/** The weight steps, in halves: 0, ½, 1, 2, 3. */
export const STEPS = [0, 1, 2, 4, 6];

/** A weight in halves as people read it: 1 → "½", 3 → "1½", 4 → "2". */
export function weightText(h: number): string {
  const whole = Math.floor(h / 2), half = h % 2 === 1;
  return half ? (whole ? `${whole}½` : '½') : String(whole);
}

/** The next step up or down from h (stays within 0..3). */
export function step(h: number, dir: 1 | -1): number {
  const i = STEPS.findIndex(s => s >= h);
  if (dir > 0) return STEPS[Math.min(STEPS.length - 1, STEPS[i] === h ? i + 1 : Math.max(i, 0))];
  return STEPS[Math.max(0, (i < 0 ? STEPS.length : i) - 1)];
}

/**
 * Split total by weights (parts in the order given: member id ascending):
 * every part its floor, the cents left to the largest fractions, ties to the
 * earlier part. null when it cannot be split (no weight, or no amount).
 */
export function splitWeights(total: number, halves: number[]): number[] | null {
  const sum = halves.reduce((a, b) => a + b, 0);
  if (total <= 0 || !halves.length || sum <= 0 || halves.some(h => h < 0)) return null;
  const out = halves.map(h => Math.floor(total * h / sum));
  const frac = halves.map(h => (total * h) % sum);
  let left = total - out.reduce((a, b) => a + b, 0);
  for (; left > 0; left--) {
    let best = -1;
    for (let i = 0; i < halves.length; i++) if (halves[i] > 0 && (best < 0 || frac[i] > frac[best])) best = i;
    out[best]++;
    frac[best] = -1;
  }
  return out;
}

/** Exact amounts: what is still to divide (0 = adds up; negative = too much). */
export function exactLeft(total: number, amounts: number[]): number {
  return total - amounts.reduce((a, b) => a + b, 0);
}

/** A balance with one person, from the viewer's side. */
export function owesText(cents: number): string {
  if (cents === 0) return 'quitte';
  return cents > 0 ? 'is jou schuldig' : uiText('uiBand.jijBentSchuldig');
}
