// Vrij voor invalwerk (E94, DESIGN §10.11): the days a dep marked free and
// that are still free, as the server sends them (sorted local dates), drawn
// as runs: "za 9 jan", "vr 15 jan – zo 17 jan". Pure: the locale comes in.

export interface Run { from: string; to: string }

const next = (d: string) => {
  const t = new Date(d + 'T12:00');
  t.setDate(t.getDate() + 1);
  return `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, '0')}-${String(t.getDate()).padStart(2, '0')}`;
};

/** Consecutive days become one run. */
export function freeRuns(days: string[]): Run[] {
  const out: Run[] = [];
  for (const d of days) {
    const last = out.at(-1);
    if (last && next(last.to) === d) last.to = d;
    else out.push({ from: d, to: d });
  }
  return out;
}

const fmt = (d: string, loc: string) => new Date(d + 'T12:00').toLocaleDateString(loc, { weekday: 'short', day: 'numeric', month: 'short' });

/** One run in words: a day, or "from – to". */
export function runLabel(r: Run, loc: string): string {
  return r.from === r.to ? fmt(r.from, loc) : `${fmt(r.from, loc)} – ${fmt(r.to, loc)}`;
}

/** The first max runs, and how many more there are. */
export function freeLine(days: string[], loc: string, max = 4): { text: string; more: number } {
  const runs = freeRuns(days);
  return { text: runs.slice(0, max).map(r => runLabel(r, loc)).join(' · '), more: Math.max(0, runs.length - max) };
}
