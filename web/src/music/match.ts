// "Waar zit deze reeks?": find a collectie's chord order in a song's sections,
// and seed new song text from it (docs/PRACTICE.md §9, options B and C).
//
// Only chords and grips are involved. Writing a match changes section picks in
// the song's grepenset; it never touches the song text (lyrics, anchors). A
// seeded song is new text with chord-only lines. Pure, no DOM.

import type { Song } from '../song/parse.ts';
import { parseChord, transposeChord } from '../song/chord.ts';
import { chordSequence } from './changes.ts';
import { pick, moveGrip, type Grip } from '../song/resolve.ts';
import { instOf } from './instrument.ts';

/** What a cell of the preview shows: the section's chord against the collectie's, at one position. */
export interface Cell {
  have: string | null; // the section's chord here (null: the section is shorter than the reeks)
  want: string; // the collectie's chord, moved by the match's interval
  ok: boolean;
  grip: Grip | null; // the collectie's grip for this chord, moved; null when it can't move (open strings)
}
export interface Match {
  section: string;
  kind: 'exact' | 'transposed' | 'partial';
  semis: number; // section = collectie moved up this many semitones (0..11)
  rotate: number; // the reeks is a loop: the section starts at this step of it
  hits: number;
  total: number;
  cells: Cell[];
  /** Section picks to write: only chords that matched. */
  writes: { sym: string; grip: Grip }[];
  /** Chords left alone: they differ from the collectie, or their grip can't move to the new key. */
  skipped: { sym: string; why: 'differs' | 'open' }[];
}

const QUAL: [RegExp, string][] = [
  [/^(?:min|mi|-)(?!aj)/, 'm'], [/^(?:maj|ma|M|Δ)(?=\d)/, 'maj'], [/^(?:maj|ma|M|Δ)$/, 'maj7'],
  [/^(?:°|o)/, 'dim'], [/^ø/, 'm7b5'], [/^\+/, 'aug'],
];
/** A spelling-free chord identity: "Bb" and "A#" are the same chord, "Am" and "Amin" too. */
export function chordId(sym: string): string {
  const c = parseChord(sym);
  if (!c) return '?' + sym;
  let q = c.quality.replace(/[()]/g, '');
  for (const [re, to] of QUAL) q = q.replace(re, to);
  return `${c.root}|${q}|${c.bass ?? ''}`;
}

/** A section's chords in order, repeats of the same chord collapsed ("G G D" = "G D"). */
export function sectionSeq(song: Song, section: string): string[] {
  const sec = song.sections.find(s => s.name === section);
  if (!sec) return [];
  const all = chordSequence({ ...song, order: [], sections: [sec] }).map(c => c.sym);
  return all.filter((s, i) => i === 0 || chordId(all[i - 1]) !== chordId(s));
}

/** How many of n steps must match for a partial match: 3 of 4, 6 of 8, 2 of 3. Never fewer than 2. */
export const enough = (n: number) => Math.max(2, n - Math.max(1, Math.floor(n / 4)));

/**
 * The best place of the reeks in one section: exact first, then transposed,
 * then partial ("3 van 4", in the collectie's own key only). The reeks is a
 * loop, so the section may start at any of its steps. null when fewer than enough(n) steps line up anywhere.
 */
export function matchSection(seq: string[], reeks: Grip[], section = ''): Match | null {
  const n = reeks.length;
  if (n < 2 || !seq.length) return null;
  const ids = seq.map(chordId), base = reeks.map(g => parseChord(g.n) ? g.n : '');
  if (base.some(s => !s)) return null; // a nameless grip can't be found in text
  let best: { hits: number; t: number; r: number; i: number } | null = null;
  const windows = Math.max(1, seq.length - n + 1);
  for (let t = 0; t < 12; t++) {
    const want = base.map(s => chordId(transposeChord(s, t)));
    for (let r = 0; r < n; r++)
      for (let i = 0; i < windows; i++) {
        let hits = 0;
        for (let j = 0; j < n; j++) if (i + j < seq.length && ids[i + j] === want[(j + r) % n]) hits++;
        // Partial only in the collectie's own key: with twelve keys and every
        // start of the loop, three of four line up by chance too often.
        if (hits < n && t) continue;
        // Prefer more hits, then the collectie's own key, then its own start, then the earliest place.
        if (!best || hits > best.hits) best = { hits, t, r, i };
      }
  }
  if (!best || best.hits < enough(n)) return null;
  const { hits, t, r, i } = best;
  const cells: Cell[] = [];
  for (let j = 0; j < n; j++) {
    const g = reeks[(j + r) % n], have = seq[i + j] ?? null, want = transposeChord(g.n, t);
    const ok = have !== null && chordId(have) === chordId(want);
    const moved = moveGrip(g, t);
    cells.push({ have, want, ok, grip: moved ? { ...moved, n: have ?? want } : null });
  }
  const writes: Match['writes'] = [], skipped: Match['skipped'] = [];
  for (const c of cells) {
    if (!c.ok || !c.have || writes.some(w => w.sym === c.have)) continue;
    if (c.grip) writes.push({ sym: c.have, grip: c.grip });
    else if (!skipped.some(s => s.sym === c.have)) skipped.push({ sym: c.have, why: 'open' });
  }
  for (const c of cells) // a chord that differs is never written, unless it matched at another step
    if (!c.ok && c.have && !writes.some(w => w.sym === c.have) && !skipped.some(s => s.sym === c.have)) skipped.push({ sym: c.have, why: 'differs' });
  const kind = hits < n ? 'partial' : t ? 'transposed' : 'exact';
  return { section, kind, semis: t, rotate: r, hits, total: n, cells, writes, skipped };
}

/** Every named section of a song where the reeks sits, best first. */
export function findReeks(song: Song, reeks: Grip[]): Match[] {
  const out: Match[] = [], seen = new Set<string>();
  for (const sec of song.sections) {
    if (!sec.name || seen.has(sec.name)) continue;
    seen.add(sec.name);
    const m = matchSection(sectionSeq(song, sec.name), reeks, sec.name);
    if (m) out.push(m);
  }
  const rank = { exact: 0, transposed: 1, partial: 2 };
  return out.sort((a, b) => rank[a.kind] - rank[b.kind] || b.hits / b.total - a.hits / a.total);
}

const sameGrip = (a: Grip, b: Grip) => a.f.join() === b.f.join() && a.g.join() === b.g.join();
const entry = (sheet: Grip[], sym: string, section: string, inst: string) =>
  sheet.find(g => g.n === sym && g.s === section && instOf(g) === inst) ?? null;

/** The grepenset with the match's picks for its section. Other chords and sections stay as they are. */
export function applyMatch(sheet: Grip[], m: Pick<Match, 'section' | 'writes'>): Grip[] {
  return m.writes.reduce((sh, w) => pick(sh, w.sym, w.grip, m.section), sheet);
}

/** What the match would change: per written chord, the section pick before (null: none). For undo and conflict checks. */
export function matchBefore(sheet: Grip[], m: Pick<Match, 'section' | 'writes'>): { sym: string; inst: string; was: Grip | null }[] {
  return m.writes.map(w => ({ sym: w.sym, inst: instOf(w.grip), was: entry(sheet, w.sym, m.section, instOf(w.grip)) }));
}

/** Do the entries the match writes still look as they did? (Someone else may have picked one meanwhile.) */
export function untouched(sheet: Grip[], section: string, before: ReturnType<typeof matchBefore>): boolean {
  return before.every(b => { const e = entry(sheet, b.sym, section, b.inst); return e === b.was || (!!e && !!b.was && sameGrip(e, b.was)) });
}

/**
 * Undo a written match on a possibly newer grepenset: each pick goes back to
 * what it was, but only where it is still what the match wrote. kept: chords
 * someone changed since, left alone.
 */
export function undoMatch(sheet: Grip[], m: Pick<Match, 'section' | 'writes'>, before: ReturnType<typeof matchBefore>): { sheet: Grip[]; kept: string[] } {
  const kept: string[] = [];
  for (const w of m.writes) {
    const inst = instOf(w.grip), now = entry(sheet, w.sym, m.section, inst), b = before.find(x => x.sym === w.sym && x.inst === inst);
    if (!now || !sameGrip(now, w.grip)) { kept.push(w.sym); continue }
    sheet = b?.was ? pick(sheet, w.sym, b.was, m.section) : sheet.filter(g => !(g.n === w.sym && g.s === m.section && instOf(g) === inst));
  }
  return { sheet, kept };
}

// ---------- seeding (option C) ----------

export interface SeedOpts { section: string; bars: number; beats: number; perLine?: number }

/** Chord-only lines for a reeks: one chord per bar ("| G . . . |"), more bars as "%". */
export function seedLines(syms: string[], o: SeedOpts): string[] {
  const bars: string[] = [];
  const beats = Math.max(1, Math.min(12, Math.round(o.beats))), per = Math.max(1, Math.min(8, Math.round(o.bars)));
  for (const s of syms) {
    bars.push([s, ...Array(beats - 1).fill('.')].join(' '));
    for (let k = 1; k < per; k++) bars.push('%');
  }
  const line = o.perLine ?? 4, out: string[] = [];
  for (let i = 0; i < bars.length; i += line) out.push('| ' + bars.slice(i, i + line).join(' | ') + ' |');
  return out;
}

/** A section block for the song text: "[Name]" plus the chord lines. */
export function seedSection(syms: string[], o: SeedOpts): string {
  return [`[${o.section}]`, ...seedLines(syms, o)].join('\n');
}

/** A new song from a reeks: title, one section of chord-only lines, and the grips as that section's picks. */
export function seedSong(title: string, reeks: Grip[], o: SeedOpts): { body: string; picks: Grip[]; skipped: number } {
  const ok = reeks.filter(g => parseChord(g.n));
  const t = title.replace(/[\r\n]+/g, ' ').trim() || 'Nieuw liedje';
  return { body: `Titel: ${t}\n\n${seedSection(ok.map(g => g.n), o)}\n`, picks: seedPicks([], ok, o.section), skipped: reeks.length - ok.length };
}

/** The reeks' grips as picks for one section (first grip per chord name wins). */
export function seedPicks(sheet: Grip[], reeks: Grip[], section: string): Grip[] {
  const done = new Set<string>();
  for (const g of reeks) {
    if (!parseChord(g.n) || done.has(g.n + '\u0000' + instOf(g))) continue;
    done.add(g.n + '\u0000' + instOf(g));
    sheet = pick(sheet, g.n, g, section);
  }
  return sheet;
}

/** A section name not in use yet: "Intro", "Intro 2", … */
export function freeName(want: string, used: string[]): string {
  const w = want.trim() || 'Intro';
  if (!used.includes(w)) return w;
  let n = 2;
  while (used.includes(`${w} ${n}`)) n++;
  return `${w} ${n}`;
}
