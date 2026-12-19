// Podiumplan, "Begin met jullie bezetting": a first stage plot from the
// members' fixed roles (Ik → Profiel). One position per member and kind,
// labelled with the first name, in a common stage layout (drums at the
// back, singers at the front, audience at the bottom). Pure: unit-tested in
// stagefill.test.ts; plot.ts saves the result like any other edit.

export interface FillMember { id: number; name: string; roles?: string[]; usual?: string[]; tier?: string; memoriam?: boolean }
export interface FillItem { k: string; l: string; x: number; y: number }

/** The plot kind for a free-text role ("slaggitaar" → gitaar). */
export function roleKind(role: string): string {
  const words = role.toLocaleLowerCase('nl').split(/[^a-z]+/);
  const has = (...names: string[]) => names.some(n => words.includes(n));
  if (has('zang', 'zanger', 'zangeres', 'stem', 'backings', 'vocals', 'vocal', 'koor', 'achtergrondzang')) return 'zang';
  if (has('bas', 'bass', 'basgitaar', 'contrabas', 'bassist')) return 'bas';
  if (has('gitaar', 'guitar', 'gitarist', 'slaggitaar', 'sologitaar', 'ukulele', 'banjo')) return 'gitaar';
  if (has('drums', 'drummer', 'drum', 'slagwerk')) return 'drums';
  if (has('toetsen', 'keys', 'keyboard', 'piano', 'synth', 'orgel')) return 'toetsen';
  if (has('blazers', 'sax', 'saxofoon', 'trompet', 'trombone', 'hoorn')) return 'blazers';
  return 'overig';
}

// Where each kind stands: centre x, row y (percent of the stage) and the step between two of a kind.
const SPOT: Record<string, [number, number, number]> = {
  drums: [50, 24, 18], bas: [27, 32, 12], toetsen: [74, 32, 14],
  gitaar: [24, 56, 14], blazers: [78, 56, 12], overig: [50, 54, 14], zang: [50, 80, 18],
};
const ORDER = ['drums', 'bas', 'toetsen', 'gitaar', 'blazers', 'overig', 'zang'];
const firstName = (n: string) => n.trim().split(/\s+/)[0] ?? n;
const clamp = (v: number) => Math.max(4, Math.min(96, Math.round(v * 2) / 2));

/** Who plays what, for lids and invallers with roles (fixed roles first, else all). */
export function lineupFill(ms: FillMember[]): FillItem[] {
  const groups = new Map<string, string[]>();
  for (const m of ms) {
    if (m.memoriam || (m.tier && m.tier !== 'lid' && m.tier !== 'invaller')) continue;
    const roles = m.usual?.length ? m.usual : m.roles ?? [];
    const seen = new Set<string>();
    for (const r of roles) {
      const k = roleKind(r);
      if (seen.has(k)) continue;
      seen.add(k);
      const label = k === 'overig' ? `${firstName(m.name)} (${r})` : firstName(m.name);
      groups.set(k, [...(groups.get(k) ?? []), label.slice(0, 40)]);
    }
  }
  const out: FillItem[] = [];
  for (const k of ORDER) {
    const ls = groups.get(k) ?? [], [cx, y, step] = SPOT[k];
    ls.forEach((l, i) => out.push({ k, l, x: clamp(cx + (i - (ls.length - 1) / 2) * step), y }));
  }
  return out;
}
