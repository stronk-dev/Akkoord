// Chunks (stukken) for playing together on unlike screens (docs/UX.md, Samen on Podium).
// A chunk is a run of whole lines that fits, with its head, as one page on every joined
// screen, laid out by the same stage fit as the solo Podium (1 to 3 columns, the largest
// text). The leader's device computes the breaks once per song from the screens the
// session reports and shares them. Each device then groups consecutive chunks into its
// own screens (screens()): a screen is one solo-style page of as many chunks as fit at
// about the device's solo text size, so a tablet turns about as often as alone and a
// phone about as often as its own pages. The shared position is a chunk index; a turn
// moves one screen of the device that turns. Pure: no DOM, the fit is song/stage.ts.
import type { Notation } from './display.ts';
import { stageFit } from './stage.ts';
import { hasKant, kantMargin, inkIdentity, lineKeys, type Extra, type FitOptions, type Frame } from './layout.ts';
import { rowOf, sameHead, type Line, type Section } from './parse.ts';
import { sectionChords } from './resolve.ts';
import { planHead, SCREEN_DIA_MIN, type HeadPlan } from './strip.ts';

/** A screen as a device reports it: stage area (px), text scale, margin, character width (em), diagram scale. */
export interface Screen { w: number; h: number; k: number; m: number; cw: number; d: number; who?: number }
/** One musical row in play order. A chord row carries all the staves
 * anchored to it, even on a device that only shows one of the parts. */
export interface Unit { seq: number; li: number; end?: number }
export type Range = [number, number];

/** Stage fit options at scale k: the solo Podium's own (songs.ts stageLayout), its floor ceil(readable * 0.85). */
export function stageOpts(k: number, cw: number, max = 46): FitOptions {
  return { minFont: 12 * k, readable: READABLE * k, maxFont: Math.max(READABLE * k, max * k), step: 1, columns: [1, 2, 3], charWidth: cw, lineHeight: 1.2 };
}
export const READABLE = 20;
/** Room the stage keeps under a page for its dots (song/stage.ts reserves it too). */
const GUTTER = 32;

export function units(secs: Section[]): Unit[] {
  const out: Unit[] = [];
  secs.forEach((s, seq) => {
    const labels = new Map(s.lanes?.map(l => [l.lines[0], l]));
    for (let li = 0; li < s.lines.length; li++) {
      const l = s.lines[li];
      if (l.kind === 'blank') continue;
      const row = rowOf.get(l);
      let end = li+1;
      while (row !== undefined && end < s.lines.length) {
        const part = labels.get(s.lines[end]);
        if (!part || part.anchor !== row) break;
        end += part.lines.length;
      }
      out.push(end === li+1 ? {seq, li} : {seq, li, end});
      li = end-1;
    }
  });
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
    const from = us[i].li, to = us[j - 1].end ?? us[j - 1].li + 1;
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
  notation?: Notation;
  project?: (sections: Section[]) => Section[];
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
 * The head of one screen `width` wide: the title above the song's first chunk, and the
 * strip of the chords these chunks use (the strip follows the screen, so the grip you
 * need now is above the lines you play). A wide screen keeps title and facts in the left
 * third and the diagrams in the right two thirds (planHead).
 */
export function head(env: Env, s: Screen, width: number, ranges: Range[], first: boolean): Head {
  const cw = width - 2 * s.m, row = READABLE * s.k * 1.2;
  const title = first ? env.titleRows * row : 0;
  const n = env.diagrams(ranges), w0 = Math.min(width, s.h) / 11 * s.d * (env.gk ?? 1);
  const plan = planHead(n, cw, w0, false, SCREEN_DIA_MIN * (s.d || 1));
  const height = plan.inline ? Math.max(title, plan.height) : title + plan.height;
  return { plan, height: height ? height + s.m / 2 : 0, title };
}
/** The smallest text size the stage accepts at scale k: the floor of the solo page fit (stageFit: ceil(readable * 0.85)). */
export const floorOf = (k: number) => Math.ceil(READABLE * k * 0.85);
export interface Fitted { ok: boolean; font: number; head: Head; pages: number; columns: number }
/**
 * Lay out units [a, b) of consecutive chunks as one page of this screen, exactly as the
 * solo Podium does: its own head, then the stage fit over 1 to 3 columns, the largest
 * text that fits (up to `max`). ok: it fits one screen at the stage's floor or larger.
 */
export function fitScreen(env: Env, s: Screen, ranges: Range[], first: boolean, max = 46): Fitted {
  const r: Range = ranges.length ? [ranges[0][0], ranges[ranges.length - 1][1]] : [0, 0]; // a song without lines: an empty page
  const h = head(env, s, s.w, ranges, first);
  const source = cut(env.secs, env.us, r[0], r[1]).sections;
  const sections = env.project ? env.project(source) : source;
  const frame: Frame = { width: s.w, height: s.h - h.height, margin: s.m, gutter: GUTTER, headRows: 0, ...(hasKant(sections) ? { kant: kantMargin(s.w) } : {}) };
  if (frame.height < 120) return { ok: false, font: 0, head: h, pages: 2, columns: 1 };
  const base = stageOpts(s.k, s.cw, max), o = env.opts ? { ...env.opts(base), charWidth: s.cw, minFont: base.minFont, readable: base.readable, maxFont: base.maxFont } : base;
  const f = stageFit(sections, frame, o, false, env.extra, env.notation);
  return { ok: !f.over && f.pages === 1 && f.font >= floorOf(s.k) - 1e-6, font: f.font, head: h, pages: f.pages, columns: f.columns };
}

/**
 * The chunk breaks for these screens: greedy, the longest run of whole lines that fits
 * every screen as its page. A run is cut back to a section boundary only when one falls
 * in its last 15%, else between lines with at least two lines of a section on each side.
 * overlap: the next chunk starts with the last line of this one (a turn during that line
 * is on time). binding: index of the screen that stopped most chunks (it sets the size).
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
    // The longest run from a: grow by doubling, then bisect (a fit is the costly part).
    let lo = a + 1, hi = a + 1, stop = -1;
    for (let step = 1; ; step *= 2) {
      const e = Math.min(us.length, a + 1 + step);
      const st = fits(a, e);
      if (st >= 0) { hi = e; stop = st; break }
      lo = e;
      if (e >= us.length) { hi = e; break }
    }
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1, st = fits(a, mid);
      if (st >= 0) { hi = mid; stop = st } else lo = mid;
    }
    const e = lo;
    let end = e;
    if (e < us.length) {
      if (stop >= 0) stops[stop]++;
      let lastB = 0;
      for (let i = a + 1; i < e; i++) if (us[i].seq !== us[i - 1].seq) lastB = i;
      if (us[e].seq !== us[e - 1].seq) lastB = e;
      if (lastB && lastB - a >= 0.85 * (e - a)) end = lastB;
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

/**
 * The screens of one device: runs of consecutive chunks [x, y), each laid out as one page
 * by the solo fit (fitScreen). A screen takes the next chunk while the page still fits at
 * the size threshold; the threshold starts near the text size this device's solo Podium
 * picks for the whole song (90%) and steps down to the floor only as far as needed to turn
 * no more often than alone. So a large screen shows about as much per page as alone and
 * a small screen shows one chunk a page. A turn on this device moves one of its screens.
 */
export function screens(env: Env, s: Screen, chunks: Range[]): Range[] {
  const n = chunks.length;
  if (!n) return [[0, 0]];
  const whole = fitScreen(env, s, [[chunks[0][0], chunks[n - 1][1]]], true), floor = floorOf(s.k);
  const memo = new Map<string, Fitted>();
  const fit = (x: number, y: number) => { const k = x + '-' + y; let f = memo.get(k); if (!f) memo.set(k, f = fitScreen(env, s, chunks.slice(x, y), x === 0)); return f };
  const group = (want: number) => {
    const out: Range[] = [];
    for (let x = 0; x < n;) {
      let y = x + 1;
      while (y < n) { const f = fit(x, y + 1); if (!f.ok || f.font < want - 1e-6) break; y++ }
      out.push([x, y]);
      x = y;
    }
    return out;
  };
  let best = group(Math.max(floor, whole.font * 0.9));
  for (let want = Math.floor(Math.max(floor, whole.font * 0.9)) - 1; best.length > whole.pages && want >= floor; want--) {
    const g = group(want);
    if (g.length < best.length) best = g;
  }
  return best;
}
/** The screen (index into screens) that shows chunk cur. */
export function screenAt(ss: Range[], cur: number): number { const j = ss.findIndex(([x, y]) => cur >= x && cur < y); return j < 0 ? Math.max(0, ss.length - 1) : j }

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
