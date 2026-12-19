// History compare (docs/UX.md §4b3 (edit model), decision 3): a line diff of two song
// texts with the chord changes marked, and the changes between two grip
// sheets. Pure and dependency-free; a small LCS, trimmed to the changed
// middle first, so a typical edit compares only a few lines.
import { lineKinds } from './parse.ts';
import type { Grip } from './resolve.ts';

export type Op = '=' | '-' | '+';
/** A part of a changed line: kept, removed or added text. */
export interface Part { op: Op; text: string }
export type LineDiff =
  | { op: Op; text: string }
  /** A line changed in place: from → to, with its word or chord changes. chord: both are chord lines. */
  | { op: '~'; from: string; to: string; chord: boolean; parts: Part[] };

/** Past this many cells the middle is shown as removed + added (no LCS). */
const MAX_CELLS = 4_000_000;

/** The edit script turning a into b: LCS on eq, common prefix and suffix first. */
export function lcs<T>(a: T[], b: T[], eq: (x: T, y: T) => boolean = (x, y) => x === y): { op: Op; i: number; j: number }[] {
  let pre = 0;
  while (pre < a.length && pre < b.length && eq(a[pre], b[pre])) pre++;
  let suf = 0;
  while (suf < a.length - pre && suf < b.length - pre && eq(a[a.length - 1 - suf], b[b.length - 1 - suf])) suf++;
  const out: { op: Op; i: number; j: number }[] = [];
  for (let k = 0; k < pre; k++) out.push({ op: '=', i: k, j: k });
  const n = a.length - pre - suf, m = b.length - pre - suf;
  if (n * m > MAX_CELLS) {
    for (let k = 0; k < n; k++) out.push({ op: '-', i: pre + k, j: -1 });
    for (let k = 0; k < m; k++) out.push({ op: '+', i: -1, j: pre + k });
  } else {
    // len[x][y]: LCS length of a[pre+x..] and b[pre+y..], row-major in one array.
    const w = m + 1, len = new Uint32Array((n + 1) * w);
    for (let x = n - 1; x >= 0; x--)
      for (let y = m - 1; y >= 0; y--)
        len[x * w + y] = eq(a[pre + x], b[pre + y]) ? len[(x + 1) * w + y + 1] + 1 : Math.max(len[(x + 1) * w + y], len[x * w + y + 1]);
    let x = 0, y = 0;
    while (x < n || y < m) {
      if (x < n && y < m && eq(a[pre + x], b[pre + y])) { out.push({ op: '=', i: pre + x, j: pre + y }); x++; y++ }
      else if (y < m && (x === n || len[x * w + y + 1] >= len[(x + 1) * w + y])) { out.push({ op: '+', i: -1, j: pre + y }); y++ }
      else { out.push({ op: '-', i: pre + x, j: -1 }); x++ }
    }
    // Removals before additions within a run of changes: reads as "was → is".
    for (let s = pre; s < out.length;) {
      if (out[s].op === '=') { s++; continue }
      let e = s;
      while (e < out.length && out[e].op !== '=') e++;
      const run = out.slice(s, e);
      out.splice(s, e - s, ...run.filter(r => r.op === '-'), ...run.filter(r => r.op === '+'));
      s = e;
    }
  }
  for (let k = 0; k < suf; k++) out.push({ op: '=', i: a.length - suf + k, j: b.length - suf + k });
  return out;
}

/** Words and the spaces between them, so parts join back into the line. */
const words = (l: string) => l.match(/\s+|\S+/g) ?? [];

/** The word-level changes of one line, adjacent parts of one op merged. */
export function diffWords(from: string, to: string): Part[] {
  const a = words(from), b = words(to), parts: Part[] = [];
  for (const s of lcs(a, b)) {
    const text = s.op === '+' ? b[s.j] : a[s.i];
    const last = parts[parts.length - 1];
    if (last && last.op === s.op) last.text += text;
    else parts.push({ op: s.op, text });
  }
  return parts;
}

/** Share of a line's non-space words kept in the other: pair two lines only when they are alike. */
function alike(parts: Part[]): boolean {
  let kept = 0, all = 0;
  for (const p of parts) {
    const n = p.text.trim() ? p.text.trim().split(/\s+/).length : 0;
    all += n; if (p.op === '=') kept += n;
  }
  return all === 0 || kept * 3 >= all; // kept words count once, changed ones once per side
}

/**
 * Line diff of two song texts. A removed line followed by an added one in
 * the same run becomes one changed line ('~') when both are chord lines or
 * when they share enough words; chord marks the chord lines.
 */
export function diffSong(from: string, to: string): LineDiff[] {
  const a = from.replace(/\r\n?/g, '\n').split('\n'), b = to.replace(/\r\n?/g, '\n').split('\n');
  const ka = lineKinds(from), kb = lineKinds(to);
  const steps = lcs(a, b), out: LineDiff[] = [];
  for (let s = 0; s < steps.length;) {
    if (steps[s].op === '=') { out.push({ op: '=', text: a[steps[s].i] }); s++; continue }
    let e = s;
    while (e < steps.length && steps[e].op !== '=') e++;
    const del = steps.slice(s, e).filter(r => r.op === '-').map(r => r.i);
    const add = steps.slice(s, e).filter(r => r.op === '+').map(r => r.j);
    const pairs = Math.min(del.length, add.length);
    const lines: LineDiff[] = [], tail: LineDiff[] = [];
    for (let k = 0; k < pairs; k++) {
      const i = del[k], j = add[k];
      const chord = ka[i]?.kind === 'chord' && kb[j]?.kind === 'chord';
      const parts = diffWords(a[i], b[j]);
      if (chord || alike(parts)) lines.push({ op: '~', from: a[i], to: b[j], chord, parts });
      else { lines.push({ op: '-', text: a[i] }); tail.push({ op: '+', text: b[j] }) }
    }
    for (const i of del.slice(pairs)) lines.push({ op: '-', text: a[i] });
    out.push(...lines, ...tail);
    for (const j of add.slice(pairs)) out.push({ op: '+', text: b[j] });
    s = e;
  }
  return out;
}

/** True when the texts differ (any line not '='). */
export const changed = (d: LineDiff[]) => d.some(l => l.op !== '=');

export interface GripChange { op: '+' | '-' | '~'; name: string; section: string; instrument: string; from?: Grip; to?: Grip }

const gripKey = (g: Grip) => `${g.n}\u0000${g.s ?? ''}\u0000${g.i ?? ''}`;
const sameGrip = (x: Grip, y: Grip) => x.b === y.b && x.f.join() === y.f.join() && x.g.join() === y.g.join();

/**
 * The grip changes from one sheet to another, keyed by chord name, section
 * and instrument, in the order of the newer sheet (removed ones last).
 * from null: the grips of that version are unknown, so there is no list.
 */
export function diffGrips(from: Grip[] | null, to: Grip[] | null): GripChange[] | null {
  if (!from || !to) return null;
  const old = new Map(from.map(g => [gripKey(g), g])), out: GripChange[] = [];
  const seen = new Set<string>();
  const change = (op: GripChange['op'], g: Grip, f?: Grip, t?: Grip): GripChange =>
    ({ op, name: g.n, section: g.s ?? '', instrument: g.i ?? '', ...(f ? { from: f } : {}), ...(t ? { to: t } : {}) });
  for (const g of to) {
    const k = gripKey(g), o = old.get(k);
    seen.add(k);
    if (!o) out.push(change('+', g, undefined, g));
    else if (!sameGrip(o, g)) out.push(change('~', g, o, g));
  }
  for (const g of from) if (!seen.has(gripKey(g))) out.push(change('-', g, g));
  return out;
}

/** Frets (absolute, as stored) as a short shape: "x32010"; space-separated with a two-digit fret. */
export function shape(g: Grip): string {
  const f = g.f.map(v => (v < 0 ? 'x' : String(v)));
  return f.some(v => v.length > 1) ? f.join(' ') : f.join('');
}
