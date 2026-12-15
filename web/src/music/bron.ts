// Bronnen (docs/PRACTICE.md §3), pure: what a member can practise. A bron is
// a collectie (stored), or a song, a section, a setlist, the next gig or the
// werklijst (derived live from the parsed songs, never written back). Each
// yields:
//  - reeksen: loops of chords as they are played (a song's sections in play
//    order, a collectie in its own order);
//  - wissels: unordered pairs of vormen with how often they occur and where,
//    merged across songs (Em <-> F in two songs is one wissel);
//  - grips: every distinct vorm, in order of first use.
// The grips come from a resolver (the player's own picks, song/resolve.ts),
// so this file never decides which grip a chord gets.

import { parseSong, arranged, type Song } from '../song/parse.ts';
import { transposeSource } from '../song/edit.ts';
import { transposeSheet, type Grip } from '../song/resolve.ts';
import { chordSequence, changeCost, type Cost, type Shape } from './changes.ts';
import { vormKey, pairKey, loopKey } from './vorm.ts';

export type G = Shape & { n?: string; b?: number; i?: string };
export interface Step<T extends G = G> { sym: string; grip: T | null; key: string } // key: vorm key, '' when the grip is unknown
export interface Where { song?: number; title?: string; section: string }
export interface Reeks<T extends G = G> { id: string; name: string; song?: number; section?: string; steps: Step<T>[] }
export interface Wissel<T extends G = G> { key: string; a: Step<T>; b: Step<T>; count: number; where: Where[]; cost: Cost }
export interface Bron<T extends G = G> { title: string; reeksen: Reeks<T>[]; wissels: Wissel<T>[]; grips: Step<T>[] }
export type Resolver<T extends G> = (sym: string, section: string) => T | null;

const step = <T extends G>(sym: string, grip: T | null): Step<T> => ({ sym, grip, key: vormKey(grip) });
/** Two steps are the same chord in the hand: same vorm, or (grip unknown) same name. */
const same = (a: Step, b: Step) => (a.key || '?' + a.sym) === (b.key || '?' + b.sym);
/** A wissel's identity: the vorm pair, or the names when a grip is unknown. */
export const wisselKey = (a: Step, b: Step) => pairKey(a.key || '?' + a.sym, b.key || '?' + b.sym);
/** What a drill stores as shapes: '' unless every step has a vorm. */
export const shapesOf = (steps: Step[], loop: boolean): string =>
  steps.every(s => s.key) ? (loop ? loopKey(steps.map(s => s.key)) : pairKey(steps[0].key, steps[1].key)) : '';

/** The harder direction of a wissel: drills go back and forth. */
function unordered(a: Shape | null, b: Shape | null): Cost {
  const x = changeCost(a, b), y = changeCost(b, a);
  return y.score > x.score ? y : x;
}

function addWissel<T extends G>(out: Map<string, Wissel<T>>, a: Step<T>, b: Step<T>, where: Where, n = 1) {
  const key = wisselKey(a, b), w = out.get(key);
  if (w) {
    w.count += n;
    if (!w.where.some(x => x.song === where.song && x.section === where.section)) w.where.push(where);
    return;
  }
  out.set(key, { key, a, b, count: n, where: [where], cost: unordered(a.grip, b.grip) });
}
const sorted = <T extends G>(m: Map<string, Wissel<T>>) =>
  [...m.values()].sort((p, q) => q.cost.score - p.cost.score || q.count - p.count);

function distinct<T extends G>(steps: Step<T>[]): Step<T>[] {
  const out: Step<T>[] = [];
  for (const s of steps) if (!out.some(o => same(o, s))) out.push(s);
  return out;
}
/** Adjacent duplicates out: G G Em -> G Em. */
function collapse<T extends G>(steps: Step<T>[]): Step<T>[] {
  return steps.filter((s, i) => i === 0 || !same(steps[i - 1], s));
}

/**
 * A song as a bron, or one of its sections. Reeksen: each section once, in
 * play order, with at least two different chords. Wissels: every change in
 * play order (Order: repeats counted, section boundaries included); for a
 * section only the changes inside it, plus its loop back to the start.
 */
export function songBron<T extends G>(song: Song, resolve: Resolver<T>, meta: { id?: number; title?: string } = {}, section?: string): Bron<T> {
  const title = meta.title ?? (song.title || 'Liedje');
  const reeksen: Reeks<T>[] = [], seen = new Set<string>();
  const cache = new Map<string, T | null>();
  const grip = (sym: string, sec: string) => { const k = sym + '\u0000' + sec; if (!cache.has(k)) cache.set(k, resolve(sym, sec)); return cache.get(k)! };
  for (const sec of arranged(song)) {
    if (seen.has(sec.name) || (section !== undefined && sec.name !== section)) continue;
    seen.add(sec.name);
    const steps = collapse(chordSequence({ ...song, order: [], sections: [sec] }).map(c => step(c.sym, grip(c.sym, sec.name))));
    if (distinct(steps).length >= 2) reeksen.push({ id: `${meta.id ?? 0}:${sec.name}`, name: sec.name || 'Zonder naam', song: meta.id, section: sec.name, steps });
  }
  const seq = chordSequence(song).filter(c => section === undefined || c.section === section).map(c => ({ ...step(c.sym, grip(c.sym, c.section)), section: c.section }));
  const w = new Map<string, Wissel<T>>();
  for (let i = 1; i < seq.length; i++)
    if (!same(seq[i - 1], seq[i])) addWissel(w, seq[i - 1], seq[i], { song: meta.id, title, section: seq[i].section });
  if (section !== undefined && reeksen[0]) {
    const s = reeksen[0].steps, first = s[0], last = s[s.length - 1];
    if (!same(first, last)) addWissel(w, last, first, { song: meta.id, title, section });
  }
  return { title: section !== undefined ? `${title} · ${section || 'zonder naam'}` : title, reeksen, wissels: sorted(w), grips: distinct(seq) };
}

/** A collectie as a bron: its order is one loop; its wissels are that loop's neighbours. */
export function collectieBron<T extends G>(name: string, grips: T[], id = ''): Bron<T> {
  const steps = grips.map(g => step(g.n || '?', g));
  const w = new Map<string, Wissel<T>>();
  for (let i = 0; i < steps.length && steps.length > 1; i++) {
    const a = steps[i], b = steps[(i + 1) % steps.length];
    if (steps.length === 2 && i === 1) break; // A <-> B once
    if (!same(a, b)) addWissel(w, a, b, { section: '' });
  }
  return {
    title: name || 'Collectie',
    reeksen: distinct(steps).length >= 2 ? [{ id: 'coll:' + id, name: name || 'Collectie', steps }] : [],
    wissels: sorted(w), grips: distinct(steps),
  };
}

/** Several bronnen as one (a setlist, the werklijst): wissels merged, reeksen named after their song. */
export function mergeBronnen<T extends G>(title: string, list: Bron<T>[]): Bron<T> {
  const w = new Map<string, Wissel<T>>(), reeksen: Reeks<T>[] = [], grips: Step<T>[] = [];
  for (const b of list) {
    for (const x of b.wissels) for (const [i, where] of x.where.entries()) addWissel(w, x.a, x.b, where, i === 0 ? x.count : 0);
    for (const r of b.reeksen) if (!reeksen.some(o => o.id === r.id)) reeksen.push({ ...r, name: `${b.title} · ${r.name}` });
    for (const g of b.grips) if (!grips.some(o => same(o, g))) grips.push(g);
  }
  return { title, reeksen, wissels: sorted(w), grips };
}

/**
 * A song as played at a gig: transposed by `transpose` semitones of sounding
 * pitch and played with `capo` (null: the song's own). The text and the
 * song's grip picks move along (shapes = sounding - capo), as on the stage.
 */
export function gigSong(src: string, sheet: Grip[], transpose = 0, capo: number | null = null): { song: Song; sheet: Grip[] } {
  const base = parseSong(src);
  const c = Math.max(0, Math.min(12, parseInt(base.meta.capo || '0', 10) || 0)), g = capo ?? c;
  const semis = transpose + c - g;
  if (!semis) return { song: base, sheet };
  const vs = parseSong(transposeSource(src, semis));
  return { song: vs, sheet: transposeSheet(sheet, base.chords, vs.chords, semis) };
}

/**
 * Door elkaar: n chords in a row where every change is one of the bron's
 * wissels, chosen at random, harder and more frequent wissels more often.
 * rand: () => [0, 1).
 */
export function mixWalk<T extends G>(wissels: Wissel<T>[], n: number, rand: () => number = Math.random): Step<T>[] {
  if (!wissels.length || n <= 0) return [];
  const weight = (w: Wissel<T>) => (w.cost.score + 0.5) * Math.sqrt(w.count);
  const pickW = (ws: Wissel<T>[]) => {
    let r = rand() * ws.reduce((s, w) => s + weight(w), 0);
    for (const w of ws) { r -= weight(w); if (r < 0) return w }
    return ws[ws.length - 1];
  };
  const first = pickW(wissels);
  const out: Step<T>[] = rand() < 0.5 ? [first.a, first.b] : [first.b, first.a];
  let prev = first;
  while (out.length < n) {
    const cur = out[out.length - 1];
    const next = wissels.filter(w => same(w.a, cur) || same(w.b, cur));
    // Not straight back over the same wissel unless there is nothing else.
    const fresh = next.length > 1 ? next.filter(w => w !== prev) : next;
    const w = pickW(fresh.length ? fresh : wissels);
    out.push(same(w.a, cur) ? w.b : same(w.b, cur) ? w.a : w.a);
    prev = w;
  }
  return out.slice(0, n);
}

export interface Drilled { song: number; section: string; change: string; shapes: string; bpm?: number; at: number }

/**
 * The tempo last used for these shapes (any song, any bron); for steps
 * without shapes, the last tempo for this label in this song. null: never.
 */
export function rememberedTempo(drills: Drilled[], shapes: string, label = '', song = 0): number | null {
  let best: Drilled | null = null;
  for (const d of drills) {
    if (!d.bpm) continue;
    const hit = shapes ? d.shapes === shapes : d.change === label && d.song === song;
    if (hit && (!best || d.at >= best.at)) best = d;
  }
  return best?.bpm ?? null;
}

/**
 * Shapes for a drill row from before vormen (only song + "Am>F" + section):
 * resolved as the song is now. '' when a chord is gone or has no grip.
 */
export function oldShapes<T extends G>(change: string, section: string, resolve: Resolver<T>): string {
  const [from, to] = change.split('>');
  if (!from || !to) return '';
  const a = vormKey(resolve(from, section)), b = vormKey(resolve(to, section));
  return a && b ? pairKey(a, b) : '';
}

/**
 * How much of a song a set of vormen covers: chord occurrences in play order
 * whose vorm is in the set, and the distinct chords that are missing.
 */
export function coverage<T extends G>(have: Set<string>, song: Song, resolve: Resolver<T>): { total: number; covered: number; missing: Step<T>[] } {
  let total = 0, covered = 0;
  const missing: Step<T>[] = [];
  for (const c of chordSequence(song)) {
    const s = step(c.sym, resolve(c.sym, c.section));
    total++;
    if (s.key && have.has(s.key)) covered++;
    else if (!missing.some(m => same(m, s))) missing.push(s);
  }
  return { total, covered, missing };
}
