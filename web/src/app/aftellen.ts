// Both return codes wait three periods of 24 hours, even across a clock change.
// The server alone decides when the account can be claimed.
import { esc, finalBar, LINE, MUT, playhead, restWhole, staffSvg, statusColour } from './staff.ts';

const day = 86400;
export function countdown(due: number, now: number) {
  const left = Math.max(0, Math.min(3 * day, due - now));
  const hours = Math.ceil(left / 3600);
  return { elapsed: 1 - left / (3 * day), passed: Math.floor((3 * day - left) / day),
    days: Math.floor(hours / 24), hours: hours % 24, minutes: Math.ceil(left / 60) };
}

export function waitBars(c: ReturnType<typeof countdown>, words: string, days: string[]) {
  let marks = `<path d="M10 19h300M10 27h300M10 35h300M110 19v16M210 19v16" stroke="${MUT}" opacity=".6"/>`;
  for (let i = 0; i < 3; i++) {
    const x = 60 + i * 100;
    marks += restWhole(x, 19, i < c.passed ? LINE : MUT, 15);
    marks += `<text x="${x}" y="53" font-size="12" fill="${MUT}" text-anchor="middle">${esc(days[i])}</text>`;
  }
  marks += finalBar(310, 19, 35, statusColour('klaar'));
  marks += playhead(10 + 300 * c.elapsed, 10, 39);
  return staffSvg(320, 57, words, marks, 'waitBars');
}
