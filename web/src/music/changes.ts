// Chord changes ("Wisseltrainer"), pure: every chord-to-chord change of a
// song in play order, with the grips this player uses, ranked by how hard
// the change is for the fretting hand. Heuristic, not science: fingers that
// move, barre in/out, position shift, stretch and a new bass string.

import { arranged, type Song } from '../song/parse.ts';
import { tokenize, bareToken } from '../song/chord.ts';
import { clampBpm } from './beat.ts';

export interface Shape { b?: number; f: number[]; g: number[] }
export type Level = 'makkelijk' | 'gemiddeld' | 'lastig';
export interface Cost {
  score: number;
  level: Level;
  moved: number; // fingers that have to go somewhere else
  stays: number[]; // fingers that stay where they are
  slides: number[]; // fingers that slide along their string
  barre: number; // cost of barre in/out
  shift: number; // frets the hand moves
  stretch: number; // frets beyond a comfortable span in the target grip
  unknown: boolean;
  hints: string[]; // Dutch
}

export interface Change<G extends Shape = Shape> {
  key: string;
  from: string; to: string; // chord symbols
  a: G | null; b: G | null; // grips (as resolved per section)
  count: number; // how often it happens in the song
  sections: string[]; // sections it happens in (the section of the target chord)
  first: number; // index of the first occurrence (play order)
  cost: Cost;
}

const FINGER = ['', 'wijsvinger', 'middelvinger', 'ringvinger', 'pink', 'duim'];
const strip = (sym: string) => sym.replace(/^\((.*)\)$/, '$1');

/** All chords of a song in play order (Order: repeats included), with their section. */
export function chordSequence(song: Song): { sym: string; section: string }[] {
  const out: { sym: string; section: string }[] = [];
  for (const sec of arranged(song))
    for (const l of sec.lines)
      if (l.kind === 'pair' || l.kind === 'chords')
        for (const t of tokenize(l.chords)) if (t.chord) out.push({ sym: strip(bareToken(t.text)), section: sec.name });
  return out;
}

const fretted = (g: Shape) => g.f.filter(x => x > 0);
/** Where each finger is: finger -> "string:fret" list. Fingering missing -> one finger per fretted string, low to high. */
function fingers(g: Shape): Map<number, string[]> {
  const m = new Map<number, string[]>();
  const has = g.g.some((x, s) => x > 0 && g.f[s] > 0);
  let auto = 1;
  g.f.forEach((f, s) => {
    if (f <= 0) return;
    const k = has ? g.g[s] : Math.min(4, auto++);
    if (!k) return;
    m.set(k, [...(m.get(k) ?? []), `${s}:${f}`]);
  });
  return m;
}
/** Fret of a barre (one finger on two or more strings at one fret), or 0. */
export function barreOf(g: Shape): number {
  for (const [, pos] of fingers(g)) {
    const fr = new Set(pos.map(p => p.split(':')[1]));
    if (pos.length >= 2 && fr.size === 1) return +[...fr][0];
  }
  return 0;
}
/** Where the hand sits: the lowest fretted fret (1 for open shapes). */
const position = (g: Shape) => { const f = fretted(g); return f.length ? Math.min(...f) : 1 };
const span = (g: Shape) => { const f = fretted(g); return f.length ? Math.max(...f) - Math.min(...f) : 0 };
const bassString = (g: Shape) => g.f.findIndex(x => x >= 0);

export function level(score: number): Level { return score < 2 ? 'makkelijk' : score < 4 ? 'gemiddeld' : 'lastig' }

/** How hard is it to go from grip a to grip b? Unknown grips count as medium. */
export function changeCost(a: Shape | null, b: Shape | null): Cost {
  const c: Cost = { score: 0, level: 'makkelijk', moved: 0, stays: [], slides: [], barre: 0, shift: 0, stretch: 0, unknown: false, hints: [] };
  if (!a || !b) { c.unknown = true; c.score = 3; c.level = level(3); c.hints.push('greep onbekend: telt als gemiddeld'); return c }
  const fa = fingers(a), fb = fingers(b);
  let moveCost = 0;
  for (const k of [1, 2, 3, 4, 5]) {
    const pa = fa.get(k), pb = fb.get(k);
    if (!pa && !pb) continue;
    if (pa && pb && pa.join() === pb.join()) { c.stays.push(k); continue }
    if (!pb) { moveCost += 0.25; continue } // lifting a finger is cheap
    c.moved++;
    // One string, same string in both: the finger can slide along it.
    if (pa && pa.length === 1 && pb.length === 1 && pa[0].split(':')[0] === pb[0].split(':')[0]) { c.slides.push(k); moveCost += 0.6 }
    else moveCost += 1;
  }
  const ba = barreOf(a), bb = barreOf(b);
  if (!ba && bb) { c.barre = 1.5; c.hints.push('barré erbij') }
  else if (ba && !bb) { c.barre = 0.5; c.hints.push('barré los') }
  else if (ba && bb && ba !== bb) { c.barre = 0.5; c.hints.push('barré verschuift') }
  const sh = Math.abs(position(a) - position(b));
  c.shift = sh;
  const stretch = Math.max(0, span(b) - 3);
  c.stretch = stretch;
  const bass = Math.abs(bassString(a) - bassString(b));
  c.score = moveCost + c.barre + Math.min(3, 0.4 * sh) + 0.8 * stretch + Math.min(1, 0.3 * bass);
  c.score = Math.round(c.score * 100) / 100;
  c.level = level(c.score);
  if (c.moved) c.hints.unshift(c.moved === 1 ? '1 vinger verplaatsen' : `${c.moved} vingers verplaatsen`);
  for (const k of c.stays) c.hints.push(`${FINGER[k]} blijft staan`);
  for (const k of c.slides) c.hints.push(`${FINGER[k]} schuift over de snaar`);
  if (sh >= 3) c.hints.push(`${sh} fretten verschuiven`);
  if (stretch) c.hints.push('wijde greep');
  if (bass >= 2) c.hints.push('andere bassnaar');
  return c;
}

/**
 * Every distinct change of a song (A -> B with A != B), with the grips
 * resolved per section (resolve: the player's own grips, see song/resolve.ts),
 * hardest first; equal ones by how often they occur, then by play order.
 */
export function changesOf<G extends Shape>(song: Song, resolve: (sym: string, section: string) => G | null): Change<G>[] {
  const seq = chordSequence(song), grip = new Map<string, G | null>();
  const g = (sym: string, sec: string) => {
    const k = sym + '\u0000' + sec;
    if (!grip.has(k)) grip.set(k, resolve(sym, sec));
    return grip.get(k)!;
  };
  const out = new Map<string, Change<G>>();
  for (let i = 1; i < seq.length; i++) {
    const x = seq[i - 1], y = seq[i];
    if (x.sym === y.sym) continue;
    const a = g(x.sym, x.section), b = g(y.sym, y.section);
    const key = `${x.sym}|${a?.f.join(',') ?? '?'}>${y.sym}|${b?.f.join(',') ?? '?'}`;
    const c = out.get(key);
    if (c) { c.count++; if (!c.sections.includes(y.section)) c.sections.push(y.section); continue }
    out.set(key, { key, from: x.sym, to: y.sym, a, b, count: 1, sections: [y.section], first: i, cost: changeCost(a, b) });
  }
  return [...out.values()].sort((p, q) => q.cost.score - p.cost.score || q.count - p.count || p.first - q.first);
}

/** What a drill is stored as: "Am>F". */
export const changeId = (c: { from: string; to: string }) => `${c.from}>${c.to}`;

/** Target changes per minute at a tempo: one change every two beats (no tempo: 40). */
export const drillTarget = (bpm: number) => (bpm > 0 ? bpm / 2 : 40);

/**
 * After a drill: suggest a faster tempo when the last two drills at this
 * tempo (newest last) both reached 90% of the target. Null: stay.
 */
export function suggestBpm(scores: { bpm: number; count: number; seconds?: number }[], bpm: number): number | null {
  const at = scores.filter(s => s.bpm === bpm).slice(-2);
  if (at.length < 2 || bpm <= 0) return null;
  const ok = at.every(s => s.count / ((s.seconds || 60) / 60) >= 0.9 * drillTarget(bpm));
  if (!ok) return null;
  const next = clampBpm(bpm + (bpm < 100 ? 8 : 5));
  return next > bpm ? next : null;
}
