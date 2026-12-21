// Tablature transposition. Pure, no DOM.
//
// A tab block is a run of consecutive staff lines ("e|--3--0--|"). Every fret
// number is a pitch (open string + fret). Transposing keeps a note on its
// string when the new fret fits (0..maxFret); otherwise the note moves to
// another string with the same pitch, chosen per bar so the hand stays in one
// position and chords stay playable. A bar that cannot be played at all is
// shifted an octave, with a warning. Columns are re-padded on every string
// together, so vertical stacks stay aligned when "9" becomes "10".

import { drumRow, laneRanges, laneStrings, type LaneRange } from './lanes.ts';
import { tabPrefix, tabRows, isHeaderLine } from './parse.ts';
import { splitSystems, staffNames } from './staff.ts';
import type { Tuning } from '../music/tuning.ts';

export interface TabOptions {
  /** The song's tuning (Tuning:/Stemming:), used when the line names don't say enough. */
  tuning?: Tuning | null;
  /** Highest usable fret, default 22. */
  maxFret?: number;
  lane?: Pick<LaneRange,'part'|'spec'>;
}
export interface TabResult { lines: string[]; warnings: string[] }

const PC: Record<string, number> = { c: 0, d: 2, e: 4, f: 5, g: 7, a: 9, b: 11 };
const FILL = new Set(['-', '=', ' ']);
// Characters that tie two notes on one string into one gesture (hammer-on,
// pull-off, bend, release, slide, tap, ghost brackets): they move together.
const LINK = /^[hpbrst\/\\()]{1,3}$/;

function pcOf(name: string): number {
  const n = name.toLowerCase();
  return (PC[n[0]] + (n[1] === '#' ? 1 : n[1] === 'b' ? -1 : 0) + 12) % 12;
}

/** Lowest-string reference pitch by string count: bass, guitar, extended range. */
const REF: Record<number, number> = { 4: 28, 5: 23, 6: 40, 7: 35, 8: 30 };
const STD_NAMES: Record<number, string> = { 4: 'EADG', 5: 'BEADG', 6: 'EADGBE', 7: 'BEADGBE', 8: 'F#BEADGBE' };

/**
 * Open-string pitches (midi) for a staff, top line first (the highest string
 * is written on top). Names come from the line prefixes; a song tuning wins
 * when the names are just the standard ones (people rarely rename "E|" to "D|").
 */
export function stringPitches(names: string[], tuning?: Tuning | null): number[] {
  const up = [...names].reverse(); // low to high
  const pcs = up.map(pcOf);
  if (tuning && tuning.midi.length === up.length) {
    const std = up.map(n => n.toUpperCase()).join('') === STD_NAMES[up.length];
    for (const m of [tuning.midi.map(x => x + tuning.shift), tuning.midi])
      if (std || m.every((x, i) => ((x % 12) + 12) % 12 === pcs[i])) return m.slice().reverse();
  }
  // Ukulele (G C E A, re-entrant high G).
  if (up.length === 4 && up.map(n => n.toUpperCase()).join('') === 'GCEA') return [69, 64, 60, 67];
  const ref = REF[up.length] ?? 40;
  let m = ref + ((pcs[0] - ref) % 12 + 18) % 12 - 6; // pitch class nearest the reference
  const out = [m];
  for (let i = 1; i < pcs.length; i++) {
    m += ((pcs[i] - m) % 12 + 12) % 12 || 12;
    out.push(m);
  }
  return out.reverse();
}

interface Tok { line: number; col: number; len: number; fret: number; text: string; unit: number }
interface Unit { line: number; toks: Tok[]; start: number; end: number; bar: number; to: number }

/** Fret numbers on a staff line, from the body (after the first "|"). */
function tokens(line: string, li: number, from: number): Tok[] {
  const out: Tok[] = [];
  const lastBar = line.lastIndexOf('|');
  const tail = line.slice(lastBar + 1);
  const end = lastBar >= from && !tail.includes('-') ? lastBar + 1 : line.length; // "| x2" repeat counts
  const re = /\d+/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(line))) {
    if (m.index < from || m.index >= end) continue;
    // Runs like "1012" are two frets written without a gap.
    let s = m[0], at = m.index;
    while (s) {
      const n = s.length > 1 && +s.slice(0, 2) <= 24 ? 2 : 1;
      out.push({ line: li, col: at, len: n, fret: +s.slice(0, n), text: s.slice(0, n), unit: -1 });
      at += n; s = s.slice(n);
    }
  }
  return out;
}

/** Merge token column ranges that overlap (across all strings) into clusters [c0, c1). */
function clusters(toks: Tok[]): [number, number][] {
  const iv = toks.map(t => [t.col, t.col + t.len] as [number, number]).sort((a, b) => a[0] - b[0]);
  const out: [number, number][] = [];
  for (const [a, b] of iv) {
    const last = out[out.length - 1];
    if (last && a < last[1]) last[1] = Math.max(last[1], b);
    else out.push([a, b]);
  }
  return out;
}

/** Transpose one staff system. */
function transposeSystem(lines: string[], semis: number, opts: TabOptions, warnings: string[]): string[] {
  const maxFret = opts.maxFret ?? 22;
  const L = lines.length;
  const pre = lines.map(l => tabPrefix(l).body + (/^[|:]/.test(l.slice(tabPrefix(l).body)) ? 1 : 0));
  const lane=opts.lane;
  const open = lane
    ? stringPitches(laneStrings(lane.part,lane.spec,lines,opts.tuning))
    : stringPitches(staffNames(lines), opts.tuning);
  const lo = Math.min(...open), hi = Math.max(...open) + maxFret;
  const toks = lines.flatMap((l, i) => tokens(l, i, pre[i]));
  if (!toks.length || !semis) return lines;

  // Bar lines: columns where most strings have "|".
  const bodyFrom = Math.max(...pre);
  const width = Math.max(...lines.map(l => l.length));
  const bars: number[] = [];
  for (let c = bodyFrom; c < width; c++) if (lines.filter(l => l[c] === '|').length * 2 > L) bars.push(c);
  const barOf = (col: number) => bars.filter(b => b < col).length;

  // Units: notes on one string tied by technique marks.
  const units: Unit[] = [];
  for (let i = 0; i < L; i++) {
    let u: Unit | null = null;
    for (const t of toks.filter(t => t.line === i)) {
      const prev = u?.toks[u.toks.length - 1];
      if (!u || !prev || !LINK.test(lines[i].slice(prev.col + prev.len, t.col))) {
        u = { line: i, toks: [], start: t.col, end: 0, bar: barOf(t.col), to: i };
        units.push(u);
      }
      t.unit = units.length - 1; u.toks.push(t); u.end = t.col + t.len;
    }
  }
  // Harmonic brackets and ghost-note parentheses travel with their notes.
  for (const u of units) {
    const l = lines[u.line];
    if (l[u.start - 1] === '<' || l[u.start - 1] === '(') u.start--;
    if (l[u.end] === '>' || l[u.end] === ')') u.end++;
  }
  const orig = clusters(toks);
  const clusterOf = (t: Tok) => orig.findIndex(([a, b]) => t.col >= a && t.col < b);
  const fretOn = (u: Unit, t: Tok, s: number, n: number) => open[u.line] + t.fret + n - open[s];
  const fits = (u: Unit, s: number, n: number) => u.toks.every(t => { const f = fretOn(u, t, s, n); return f >= 0 && f <= maxFret });

  /**
   * May unit u sit on string s, next to the units already placed? The cells
   * must be empty (or, when the whole bar is being re-placed, hold this bar's
   * own notes), nothing may touch it, and no column may get two notes on one string.
   */
  function room(u: Unit, s: number, bar: Unit[], placed: Unit[], movable: boolean): boolean {
    if (s !== u.line) {
      const l = lines[s];
      const owned = (c: number) => movable && bar.some(w => w.line === s && c >= w.start && c < w.end);
      for (let c = u.start; c < u.end; c++) if (c < l.length && !FILL.has(l[c]) && !owned(c)) return false;
      for (const c of [u.start - 1, u.end]) if (/\d/.test(l[c] ?? '') && !owned(c)) return false;
    }
    for (const v of placed) {
      if (v.to !== s || (v.to === v.line && s === u.line)) continue;
      if (v.start - 1 < u.end && u.start < v.end + 1) return false;
      if (u.toks.some(t => v.toks.some(x => clusterOf(x) === clusterOf(t)))) return false;
    }
    return true;
  }
  /** How awkward a placement is: chord stretches, hand movement, string changes. */
  function cost(us: Unit[], n: number): number {
    const span = (fs: number[]) => { const f = fs.filter(x => x > 0); return f.length > 1 ? Math.max(...f) - Math.min(...f) : 0 };
    const byCluster = new Map<number, number[]>();
    const all: number[] = [];
    let moves = 0;
    for (const u of us) {
      if (u.to !== u.line) moves++;
      for (const t of u.toks) {
        const f = fretOn(u, t, u.to, n), c = clusterOf(t);
        all.push(f);
        if (!byCluster.has(c)) byCluster.set(c, []);
        byCluster.get(c)!.push(f);
      }
    }
    let k = span(all) + moves;
    for (const fs of byCluster.values()) { const s = span(fs); k += 2 * s + (s > 4 ? 10 * (s - 4) : 0) }
    return k;
  }
  /** Notes that fit stay on their string; the others move to the cheapest free string. */
  function keep(us: Unit[], n: number): boolean {
    const placed: Unit[] = [];
    for (const u of us) if (fits(u, u.line, n)) { u.to = u.line; placed.push(u) }
    for (const u of us) {
      if (placed.includes(u)) continue;
      let best = -1, bestCost = Infinity;
      for (let s = 0; s < L; s++) {
        if (s === u.line || !fits(u, s, n) || !room(u, s, us, placed, false)) continue;
        u.to = s;
        const k = cost([...placed, u], n) + Math.abs(s - u.line);
        if (k < bestCost) { bestCost = k; best = s }
      }
      if (best < 0) return false;
      u.to = best; placed.push(u);
    }
    return true;
  }
  /** Re-place the whole bar (e.g. an open chord that has to become a barre): small branch and bound. */
  function replace(us: Unit[], n: number): boolean {
    const order = us.slice().sort((a, b) => a.start - b.start);
    const cands = order.map(u => [...Array(L).keys()].filter(s => fits(u, s, n)).sort((a, b) => Math.abs(a - u.line) - Math.abs(b - u.line)));
    let best: number[] | null = null, bestCost = Infinity, nodes = 0;
    const placed: Unit[] = [];
    const go = (i: number) => {
      if (++nodes > 20000) return;
      if (i === order.length) {
        const k = cost(placed, n);
        if (k < bestCost) { bestCost = k; best = placed.map(u => u.to) }
        return;
      }
      const u = order[i];
      for (const s of cands[i]) {
        if (!room(u, s, us, placed, true)) continue;
        u.to = s; placed.push(u);
        if (cost(placed, n) < bestCost) go(i + 1);
        placed.pop();
      }
    };
    go(0);
    if (!best) return false;
    const b: number[] = best;
    order.forEach((u, i) => u.to = b[i]);
    return true;
  }

  const nBars = bars.length + 1;
  const shiftOf: number[] = [];
  for (let b = 0; b < nBars; b++) {
    const us = units.filter(u => u.bar === b);
    const ok = (n: number) => keep(us, n) || replace(us, n);
    if (!us.length || ok(semis)) { shiftOf.push(semis); continue }
    // Too low → up an octave; too high → down; otherwise towards the original.
    const pitches = us.flatMap(u => u.toks.map(t => open[u.line] + t.fret + semis));
    const up = Math.min(...pitches) < lo || (Math.max(...pitches) <= hi && semis < 0);
    const n = (up ? [semis + 12, semis - 12] : [semis - 12, semis + 12]).find(ok);
    if (n !== undefined) { shiftOf.push(n); warnings.push(`Tab buiten bereik: een octaaf verschoven in maat ${b + 1}`) }
    else { us.forEach(u => u.to = u.line); shiftOf.push(0); warnings.push(`Tab buiten bereik: maat ${b + 1} niet getransponeerd`) }
  }

  // New fret texts, and move relocated units (their marks too) to the new string.
  const rows = lines.map(l => [...l]);
  for (const u of units) {
    const n = shiftOf[u.bar];
    for (const t of u.toks) t.text = String(open[u.line] + t.fret + n - open[u.to]);
    if (u.to === u.line) continue;
    const seg = rows[u.line].slice(u.start, u.end);
    for (let c = u.start; c < u.end; c++) rows[u.line][c] = '-';
    while (rows[u.to].length < u.end) rows[u.to].push('-');
    rows[u.to].splice(u.start, u.end - u.start, ...seg);
    u.toks.forEach(t => t.line = u.to);
  }

  // Re-pad per cluster, the same amount on every string.
  const cl = clusters(toks);
  const at = new Map(toks.map(t => [t.line + ':' + t.col, t] as const));
  const out = rows.map(() => '');
  const pos = rows.map(() => 0);
  for (const [c0, c1] of cl) {
    const changed = toks.some(t => t.col >= c0 && t.col < c1 && t.text.length !== t.len);
    const regions = rows.map((r, i) => {
      if (r.length <= c0) return null;
      let s = '', keep = 0;
      for (let c = c0; c < Math.min(c1, r.length); c++) {
        const t = at.get(i + ':' + c);
        if (t) { s += t.text; c += t.len - 1; keep = s.length } else s += r[c];
      }
      if (!changed) return s;
      let e = s.length;
      while (e > keep && FILL.has(s[e - 1])) e--;
      return s.slice(0, e);
    });
    const w = changed ? Math.max(0, ...regions.map(r => r?.length ?? 0)) : c1 - c0;
    rows.forEach((r, i) => {
      const reg = regions[i];
      if (reg === null) return;
      const fill = FILL.has(r[c1]) ? r[c1] : FILL.has(r[c0 - 1]) ? r[c0 - 1] : '-';
      out[i] += r.slice(pos[i], c0).join('') + reg + fill.repeat(Math.max(0, w - reg.length));
      pos[i] = c1;
    });
  }
  return rows.map((r, i) => out[i] + r.slice(pos[i]).join(''));
}

/** Transpose one block of staff lines (one or more systems). */
export function transposeTab(lines: string[], semis: number, opts: TabOptions = {}): TabResult {
  const warnings: string[] = [];
  if (lines.some(l => drumRow.test(l))) {
    const out = lines.slice();
    for (let i=0; i<lines.length;) {
      if (drumRow.test(lines[i])) { i++; continue }
      let j=i+1;
      while(j<lines.length && !drumRow.test(lines[j])) j++;
      const part=transposeTab(lines.slice(i,j),semis,opts);
      out.splice(i,j-i,...part.lines); warnings.push(...part.warnings);
      i=j;
    }
    return {lines:out,warnings};
  }
  const out = splitSystems(lines).flatMap(sys => transposeSystem(sys, semis, opts, warnings));
  return { lines: out, warnings };
}

/**
 * Transpose every tab block in a list of source lines; other lines are left
 * alone. Warnings are collected (deduplicated).
 */
export function transposeTabLines(lines: string[], semis: number, opts: TabOptions = {}): TabResult {
  const out = lines.slice(), warnings: string[] = [];
  const kinds = tabRows(out);
  const ranges = laneRanges(out,kinds,isHeaderLine);
  let index=0;
  for (let i = 0; i < out.length;) {
    if (kinds[i] !== 1) { i++; continue }
    let j = i;
    while (j < out.length && kinds[j] === 1) j++;
    while(index<ranges.length && ranges[index].end<=i)index++;
    const lane=ranges[index];
    const r = transposeTab(out.slice(i, j), semis, lane&&lane.row<i?{...opts,lane}:opts);
    out.splice(i, j - i, ...r.lines);
    for (const w of r.warnings) if (!warnings.includes(w)) warnings.push(w);
    i = j;
  }
  return { lines: out, warnings };
}
