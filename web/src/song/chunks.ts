// Chunks (stukken) for playing together on unlike screens (docs/UX.md, Samen on Podium).
// A chunk is a run of whole lines and sections that fits, with its head, on every joined
// screen at a readable size. The leader's device computes the breaks once per song from
// the screens the session reports and shares them; every device then shows as many
// consecutive chunks as fit, one per column, and a turn moves the current chunk by one
// everywhere. Pure: no DOM, the fit is song/stage.ts.
import { stageFit } from './stage.ts';
import { hasKant, kantMargin, inkIdentity, lineKeys, type Extra, type FitOptions, type Frame } from './layout.ts';
import { sameHead, type Line, type Section } from './parse.ts';
import { sectionChords } from './resolve.ts';
import { planHead, type HeadPlan } from './strip.ts';

/** A screen as a device reports it: stage area (px), text scale, margin, character width (em), diagram scale. */
export interface Screen { w: number; h: number; k: number; m: number; cw: number; d: number; who?: number }
/** One non-blank line of the arranged song, in play order. */
export interface Unit { seq: number; li: number }
export type Range = [number, number];

/** Stage fit options at scale k; the fit never goes under `floor` px. */
export function stageOpts(k: number, cw: number, max = 46, floor = 20): FitOptions {
  // splitFit's floor is ceil(readable * 0.85): ask for that floor exactly.
  return { minFont: 12 * k, readable: floor * k / 0.85, maxFont: Math.max(floor * k, max * k), step: 1, columns: [1, 2, 3], charWidth: cw, lineHeight: 1.2 };
}
export const READABLE = 20;
/** Room the stage keeps under a page for its dots (song/stage.ts reserves it too). */
const GUTTER = 32;

export function units(secs: Section[]): Unit[] {
  const out: Unit[] = [];
  secs.forEach((s, seq) => s.lines.forEach((l, li) => { if (l.kind !== 'blank') out.push({ seq, li }) }));
  return out;
}

/** The sections of units [a, b): whole lines only; a section cut at its start reads "(vervolg)". seqBase: data-seq of the first. */
export function cut(secs: Section[], us: Unit[], a: number, b: number): { sections: Section[]; seqBase: number } {
  const out: Section[] = [];
  let i = a;
  while (i < b) {
    const seq = us[i].seq, s = secs[seq];
    let j = i;
    while (j < b && us[j].seq === seq) j++;
    const from = us[i].li, to = us[j - 1].li + 1;
    const lines: Line[] = s.lines.slice(from, to);
    const cont = i === a && a > 0 && us[a - 1].seq === seq;
    const part: Section = { ...s, lines, name: cont && s.name ? s.name + ' (vervolg)' : s.name };
    const piece = cont ? part : sameHead(s, part);
    // Ink keeps to the whole section: its name, which occurrence it is and its line keys.
    inkIdentity.set(piece, { name: s.name, occ: secs.slice(0, seq).filter(x => x.name === s.name).length, keys: lineKeys(s.lines).slice(from, to) });
    out.push(piece);
    i = j;
  }
  return { sections: out, seqBase: us[a]?.seq ?? 0 };
}

/** Distinct chords in units [a, b), in order of appearance (the strip that follows the chunk). */
export function chordsIn(secs: Section[], us: Unit[], ranges: Range[]): string[] {
  const out: string[] = [];
  for (const [a, b] of ranges) for (const s of cut(secs, us, a, b).sections) for (const c of sectionChords(s)) if (!out.includes(c)) out.push(c);
  return out;
}

export interface Env {
  secs: Section[];
  us: Unit[];
  /** Title rows above the first chunk (layout.ts headRows), 0 without a title. */
  titleRows: number;
  /** Diagrams shown for these chunks; 0 when the song's Akkoorden are off. */
  diagrams: (ranges: Range[]) => number;
  /** Per screen: the song's own fit options (Opmaak) over stageOpts. */
  opts?: (o: FitOptions) => FitOptions;
  /** The song's diagram scale (Opmaak → Akkoorden), 1 by default. */
  gk?: number;
  /** Grips per section (Opmaak: by the sections): the strip's height in a block, as on the sheet. */
  extra?: Extra;
  /** Added to a section index for its data-seq on the sheet (-1 when the song's notes lead). */
  seqOff?: number;
}
export interface Head { plan: HeadPlan; height: number; title: number }
/**
 * The head of one column (one chunk) `width` wide: the title above the song's first
 * chunk, and the strip of the chords this chunk uses (the strip follows the chunk, so
 * the grip you need now is beside the lines you play). A wide column keeps title and
 * facts in the left third and the diagrams in the right two thirds (planHead).
 */
export function head(env: Env, s: Screen, width: number, range: Range, first: boolean): Head {
  const cw = width - 2 * s.m, row = READABLE * s.k * 1.2;
  const title = first ? env.titleRows * row : 0;
  const n = env.diagrams([range]), w0 = Math.min(width, s.h) / 11 * s.d * (env.gk ?? 1);
  const plan = planHead(n, cw, w0);
  const height = plan.inline ? Math.max(title, plan.height) : title + plan.height;
  return { plan, height: height ? height + s.m / 2 : 0, title };
}
export interface Fitted { ok: boolean; font: number; heads: Head[]; cols: number; over: boolean[] }
/**
 * Fit chunks side by side on one screen, one column each, every column with its own
 * head. ok: every chunk fits its column in one screen at READABLE px or more. With
 * `max` the fit grows the text up to max (font: the smallest over the columns).
 * firstAt: the index (in ranges) of the song's first chunk, if shown.
 */
export function fitScreen(env: Env, s: Screen, ranges: Range[], first: boolean, max = READABLE, cols = ranges.length): Fitted {
  const n = cols, width = s.w / n, heads: Head[] = [], over: boolean[] = [];
  let ok = true, font = Infinity;
  for (const [i, r] of ranges.entries()) {
    const h = head(env, s, width, r, first && i === 0);
    heads.push(h);
    const sections = cut(env.secs, env.us, r[0], r[1]).sections;
    const frame: Frame = { width, height: s.h - h.height, margin: s.m, gutter: GUTTER, headRows: 0, ...(hasKant(sections) ? { kant: kantMargin(width) } : {}) };
    if (!ok || frame.height < 120) { ok = false; over.push(true); continue }
    const base = stageOpts(s.k, s.cw, max), o = env.opts ? { ...env.opts(base), charWidth: s.cw, minFont: base.minFont, readable: base.readable, maxFont: base.maxFont } : base;
    const f = stageFit(sections, frame, o, false, env.extra);
    const fits = !f.over && f.pages === 1 && f.font >= READABLE * s.k - 1e-6;
    over.push(!fits);
    if (!fits) ok = false;
    font = Math.min(font, f.font);
  }
  return { ok, font: Number.isFinite(font) ? font : 0, heads, cols: n, over };
}

/**
 * The chunk breaks for these screens: greedy, the longest run that fits every screen,
 * cut at the last section boundary in the last 40% of it, else between lines with at
 * least two lines of a section on each side. overlap: the next chunk starts with the
 * last line of this one (a turn during that line is on time). binding: index of the
 * screen that stopped most chunks (it sets the size).
 */
export function breaks(env: Env, screens: Screen[], overlap = false): { chunks: Range[]; binding: number } {
  const us = env.us, out: Range[] = [], stops = screens.map(() => 0);
  if (!us.length || !screens.length) return { chunks: us.length ? [[0, us.length]] : [], binding: 0 };
  const fits = (a: number, b: number) => {
    for (const [i, s] of screens.entries()) if (!fitScreen(env, s, [[a, b]], a === 0).ok) return i;
    return -1;
  };
  let a = 0;
  while (a < us.length) {
    let e = a + 1, stop = -1;
    while (e < us.length) {
      stop = fits(a, e + 1);
      if (stop >= 0) break;
      e++;
    }
    let end = e;
    if (e < us.length) {
      if (stop >= 0) stops[stop]++;
      let lastB = 0;
      for (let i = a + 1; i <= e; i++) if (us[i].seq !== us[i - 1].seq) lastB = i;
      if (lastB && lastB - a >= 0.6 * (e - a)) end = lastB;
      else {
        const seq = us[end - 1].seq;
        let tail = 0;
        for (let i = end; i < us.length && us[i].seq === seq; i++) tail++;
        if (tail === 1 && end - 1 > a) end--;
        let headN = 0;
        for (let i = end - 1; i >= a && us[i].seq === us[end - 1].seq; i--) headN++;
        if (headN === 1 && us[end - 1].seq !== us[a].seq && end - 1 > a) end--;
      }
    }
    out.push([a, end]);
    if (end >= us.length) break;
    a = overlap && end - 1 > a ? end - 1 : end;
  }
  let binding = 0;
  stops.forEach((n, i) => { if (n > stops[binding]) binding = i });
  if (!stops.some(Boolean)) binding = screens.reduce((m, s, i) => s.w * s.h < screens[m].w * screens[m].h ? i : m, 0);
  return { chunks: out, binding };
}

// Screens of a device showing k chunks at a time. A screen stays until the current
// chunk is its last one, then the next screen starts at that chunk: the next chunk is
// always in view and a large screen changes rarely. Screen j shows chunks
// [j(k-1), j(k-1)+k-1]; with k = 1 every chunk is a screen.
export function screenCount(n: number, k: number) { return k <= 1 ? n : Math.max(1, Math.ceil((n - 1) / (k - 1))) }
export function screenOf(cur: number, n: number, k: number) { return k <= 1 ? cur : Math.min(screenCount(n, k) - 1, Math.floor(cur / (k - 1))) }
export function screenRange(j: number, n: number, k: number): Range { if (k <= 1) return [j, j + 1]; const s = j * (k - 1); return [s, Math.min(n, s + k)] }

/** How many chunks this screen shows at once (1 to 4): the most for which every screen of the song fits. */
export function columns(env: Env, s: Screen, chunks: Range[]): number {
  const n = chunks.length;
  for (let k = Math.min(4, n); k > 1; k--) {
    let ok = true;
    for (let j = 0; ok && j < screenCount(n, k); j++) {
      const [x, y] = screenRange(j, n, k);
      ok = fitScreen(env, s, chunks.slice(x, y), x === 0, READABLE, k).ok;
    }
    if (ok) return k;
  }
  return 1;
}

/** Shared form: "0-9,8-17,16-28". Bounded: at most 200 chunks of at most 9999 units. */
export function encode(chunks: Range[]): string { return chunks.map(([a, b]) => a + '-' + b).join(',') }
export function decode(s: string | undefined): Range[] | null {
  if (!s || s.length > 2000 || !/^\d{1,4}-\d{1,4}(,\d{1,4}-\d{1,4}){0,199}$/.test(s)) return null;
  const out = s.split(',').map(p => p.split('-').map(Number) as Range);
  for (const [i, [a, b]] of out.entries()) if (b <= a || (i && (a > out[i - 1][1] || a < out[i - 1][0]))) return null;
  return out;
}
/** A device's screen for the session, with sane bounds: a tiny window never shrinks the band below a phone. */
export function screenOfSize(w: number, h: number, k = 1, m = 18, cw = 0.6, d = 1, who?: number): Screen {
  return { w: Math.max(300, Math.min(4000, Math.round(w))), h: Math.max(400, Math.min(4000, Math.round(h))), k: Math.max(0.5, Math.min(3, k)), m: Math.max(0, Math.min(80, Math.round(m))), cw: Math.max(0.4, Math.min(0.8, cw)), d: Math.max(0.3, Math.min(3, d)), who };
}
