// Which grip does a chord in a song use? (docs/UX.md §2)
//  1. the song's grepenset, entry for this section
//  2. the song's grepenset, song-wide entry
//  3. the grip table in the song text ("C#m  x46654")
//  4. the library's suggestion for that chord (not chosen yet): a chart shape, else
//     the first grip with the root lowest; a slash chord's bass note lowest where playable
// Only grips for the player's instrument count (Grip.i; absent = guitar): a
// ukulele pick never shows as a guitar grip. The text grip table is guitar.

import { findChord } from '../music/find.ts';
import { rootOf } from '../music/theory.ts';
import { instrument, instOf } from '../music/instrument.ts';
import { grips, slashGrips, firstGrip, norm, finger } from '../music/grips.ts';
import { tokenize, bareToken } from './chord.ts';
import type { Song, Section } from './parse.ts';
import { songOrn, type Orn } from './versiering.ts';

// dropped: library grips only, never saved: the chord tones a simplified grip leaves out (Dutch names).
// nobass: a guitar slash chord whose bass note no playable shape puts lowest (the written note). Never saved either.
export interface Grip { n: string; b: number; f: number[]; g: number[]; s?: string; i?: string; dropped?: string[]; nobass?: string }
export type Source = 'section' | 'song' | 'text' | 'library' | 'none';
export interface Resolved { sym: string; grip: Grip | null; source: Source }

const strip = (sym: string) => sym.replace(/^\((.*)\)$/, '$1');

/** The library's suggestion for a symbol (guitar: a slash bass lowest where playable; on bass, the slash note itself). */
export function libraryGrip(sym: string): Grip | null {
  const sl = /\/([A-G][#b♯♭]?)$/.exec(strip(sym)), base = strip(sym).replace(/\/[A-G][#b♯♭]?$/, '');
  const f = findChord(base);
  if (!f) return null;
  if (sl && instrument().kind === 'bass') {
    const g = grips(rootOf(sl[1])!, '5').find((x: any) => x.fam === 'Grondtoon');
    return g ? { ...g.c, f: g.c.f.slice(), g: g.c.g.slice(), n: sym } : null;
  }
  // Guitar: the slash note lowest where playable, else the plain grip that says so (nobass).
  const s = sl ? slashGrips(f.r, f.k, rootOf(sl[1])!)[0] : null, g = s ?? firstGrip(f.r, f.k);
  if (!g) return null;
  const out: Grip = { ...g.c, f: g.c.f.slice(), g: g.c.g.slice(), n: sym };
  if (sl && !s && instrument().kind !== 'bass' && g.c.f.length >= 6) out.nobass = sl[1];
  return out;
}

const sequence = (part: Section) => part.lines.flatMap(l => l.kind === 'pair' || l.kind === 'chords'
  ? tokenize(l.chords).filter(t => t.chord).map(t => bareToken(t.text)) : []).join(' ');

/** A rename must leave the part in place with exactly the same chord order.
 * Never merge names, clobber a destination pick, or guess between repeats. */
export function renamedPicks(before: Song, after: Song, picks: Grip[]): Grip[] {
  if (before.sections.length !== after.sections.length || !picks.some(g => g.s)) return picks;
  const from = before.sections, to = after.sections;
  const changes = new Map<string,string>();
  from.forEach((s,i) => {
    const name = to[i].name;
    if (!name || !s.name || name === s.name || [...name].length > 60 || picks.some(g => g.s === name)) return;
    if (from.some((x,j) => x.name === name || (j !== i && x.name === s.name)) ||
        to.some((x,j) => x.name === s.name || (j !== i && x.name === name))) return;
    if (sequence(s) && sequence(s) === sequence(to[i])) changes.set(s.name, name);
  });
  return picks.some(g => g.s && changes.has(g.s))
    ? picks.map(g => g.s && changes.has(g.s) ? { ...g, s: changes.get(g.s)! } : g)
    : picks;
}

export function resolve(sym: string, section: string | null, sheet: Grip[], song: Song): Resolved {
  const me = instrument().id;
  sheet = sheet.filter(g => instOf(g) === me);
  if (section) {
    const s = sheet.find(g => g.n === sym && g.s === section);
    if (s) return { sym, grip: s, source: 'section' };
    // A repeated part expanded by the importer still plays the same shape.
    // Only inherit when both sections exist and have the same chord sequence.
    const base=section.replace(/ \d+$/,'');
    const parent=base!==section && sheet.find(g=>g.n===sym && g.s===base);
    if (parent) {
      const first=song.sections.find(x=>x.name===base), here=song.sections.find(x=>x.name===section);
      if (first && here && sequence(first)===sequence(here)) return {sym,grip:parent,source:'section'};
    }
  }
  const w = sheet.find(g => g.n === sym && !g.s);
  if (w) return { sym, grip: w, source: 'song' };
  const t = me === 'guitar' ? song.grips.find(g => g.name === sym) : undefined;
  if (t) return { sym, grip: norm({ n: sym, b: 1, f: t.frets.slice(), g: finger(t.frets) }), source: 'text' };
  const l = libraryGrip(sym);
  return { sym, grip: l, source: l ? 'library' : 'none' };
}

/** Chords used in a section, in order of first use. */
export function sectionChords(s: Section): string[] {
  const out: string[] = [];
  for (const l of s.lines)
    if (l.kind === 'pair' || l.kind === 'chords')
      for (const t of tokenize(l.chords)) {
        const sym = strip(bareToken(t.text));
        if (t.chord && !out.includes(sym)) out.push(sym);
      }
  return out;
}

/** ghost: the song's versieringen for this chord that fit its grip (blue rings on the diagram). */
export interface StripItem extends Resolved { section: string | null; ghost?: Orn[] }

export const withOrn = (song: Song, i: StripItem): StripItem => {
  const fit = songOrn(song, i.sym, i.grip).fit;
  return fit.length ? { ...i, ghost: fit } : i;
};

/**
 * The chord strip: every chord once, song-wide; plus an extra entry for each
 * section that overrides it.
 */
export function chordStrip(song: Song, sheet: Grip[]): StripItem[] {
  const out: StripItem[] = song.chords.map(sym => withOrn(song, { ...resolve(sym, null, sheet, song), section: null }));
  for (const sec of song.sections) {
    if (!sec.name) continue;
    for (const sym of sectionChords(sec)) {
      const r = resolve(sym, sec.name, sheet, song);
      if (r.source === 'section' && !out.some(o => o.sym === sym && o.section === sec.name))
        out.push(withOrn(song, { ...r, section: sec.name }));
    }
  }
  return out;
}

/** Set (or with grip=null, clear) the player's grip for sym, song-wide or for one section. Other instruments' picks stay. */
export function pick(sheet: Grip[], sym: string, grip: Grip | null, section: string | null = null): Grip[] {
  const me = grip ? instOf(grip) : instrument().id;
  const out = sheet.filter(g => !(g.n === sym && (g.s || null) === section && instOf(g) === me));
  if (grip) {
    const e: Grip = { n: sym, b: grip.b, f: grip.f.slice(), g: grip.g.slice() };
    if (section) e.s = section;
    if (me !== 'guitar') e.i = me;
    out.push(e);
  }
  return out;
}

/**
 * A grip moved up by semis frets (mod 12, down an octave rather than off the
 * neck). null when it can't move: open strings don't move with the hand, and
 * a shape can't leave the neck.
 */
export function moveGrip(g: Grip, semis: number): Grip | null {
  let d = ((semis % 12) + 12) % 12;
  const fr = g.f.filter(f => f >= 0);
  if (fr.length && Math.max(...fr) + d > 15) d -= 12; // prefer moving down than off the neck
  if (fr.some(f => f + d < 0) || fr.some(f => f + d > 20)) return null;
  if (d !== 0 && g.f.some(x => x === 0)) return null;
  return norm({ ...g, b: 1, f: g.f.map(x => (x < 0 ? x : x + d)), g: g.g.slice() });
}

/**
 * Carry picked grips along when the song text is transposed. oldSyms/newSyms
 * are Song.chords before and after (same order). Grips move by `semis` frets;
 * one that would leave the neck is dropped (the library suggests a new one).
 */
export function transposeSheet(sheet: Grip[], oldSyms: string[], newSyms: string[], semis: number): Grip[] {
  const map = new Map<string, string>();
  if (oldSyms.length === newSyms.length) oldSyms.forEach((s, i) => map.set(s, newSyms[i]));
  const out: Grip[] = [];
  for (const g of sheet) {
    const n = map.get(g.n), m = n ? moveGrip(g, semis) : null;
    if (!n || !m) continue;
    const e: Grip = { n, b: m.b, f: m.f, g: m.g };
    if (g.s) e.s = g.s;
    if (g.i) e.i = g.i;
    out.push(e);
  }
  return out;
}
