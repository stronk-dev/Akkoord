// The recording editor's segment model, pure (tested in timeline.test.ts).
//
// The stored edit document has chapters (the songs) and skips (what the band
// does not hear). The editor shows the recording as one timeline of
// **segments** without gaps: a *song* segment is (a part of) a chapter, a
// *pause* segment is the time between chapters (talk, tuning, silence). Each
// segment is either played or skipped ("Overslaan"). Segments are cut at
// chapter edges and wherever the skip state changes; a pause can also be
// split at a session-only point (`bounds`) so its halves can be treated
// differently. Two neighbouring pauses with the same state carry no stored
// difference, so such a point is not saved (it is harmless to lose).
//
// Every operation takes the document and returns a new one; the data stays
// chapters + skips, so listeners, renders and the server are unchanged.

import { takeName, takeLine } from './takename.ts';

export interface Span { start: number; end: number }
export interface Mark { t: number; label: string }
export interface TChapter extends Span { title: string; id?: string; song?: number; version?: number; item?: number; marks?: Mark[]; gain?: number }
export interface Doc<C extends TChapter = TChapter> { chapters: C[]; skips: Span[]; bounds?: number[] }
export type Kind = 'song' | 'pause';
/** ch: the chapter index for a song segment, -1 for a pause. */
export interface Seg { start: number; end: number; kind: Kind; ch: number; skip: boolean }

const EPS = 1e-3;
/** The shortest segment an edit may leave (seconds). */
export const MIN_SEG = 0.5;
const r3 = (v: number) => Math.round(v * 1000) / 1000;
const mid = (s: Span) => (s.start + s.end) / 2;
const within = (t: number, s: Span) => t >= s.start - EPS && t < s.end - EPS;

/** The timeline as segments covering [0, duration] without gaps. */
export function toSegments(doc: Doc, duration: number): Seg[] {
  const d = Math.max(0, duration);
  if (d <= EPS) return [];
  const cuts = new Set<number>([0, r3(d)]);
  const add = (t: number) => { if (t > EPS && t < d - EPS) cuts.add(r3(t)) };
  for (const c of doc.chapters) { add(c.start); add(c.end) }
  for (const k of doc.skips) { add(k.start); add(k.end) }
  const bounds = new Set((doc.bounds ?? []).map(r3));
  for (const b of bounds) add(b);
  const pts = [...cuts].sort((a, b) => a - b);
  const out: Seg[] = [];
  for (let i = 0; i + 1 < pts.length; i++) {
    const a = pts[i], b = pts[i + 1];
    if (b - a <= EPS) continue;
    const m = (a + b) / 2;
    const ch = doc.chapters.findIndex(c => m >= c.start && m < c.end);
    const skip = doc.skips.some(k => m >= k.start && m < k.end);
    const last = out[out.length - 1];
    if (last && last.ch === ch && last.skip === skip && !(ch < 0 && bounds.has(a))) { last.end = b; continue }
    out.push({ start: a, end: b, kind: ch >= 0 ? 'song' : 'pause', ch, skip });
  }
  return out;
}

/**
 * The document for a list of segments. Song segments point at `chapters`
 * (which may hold new chapters at the end); consecutive parts of one chapter
 * make that chapter again with their outer edges. Markers outside a chapter's
 * new span are dropped. Chapters titled "Nummer N" without a song are
 * renumbered in time order.
 */
export function fromSegments<C extends TChapter>(segs: Seg[], chapters: C[]): Doc<C> {
  const outCh: C[] = [], skips: Span[] = [], bounds: number[] = [];
  const used = new Set<number>();
  let i = 0;
  while (i < segs.length) {
    const s = segs[i];
    if (s.kind === 'song' && s.ch >= 0 && chapters[s.ch]) {
      let j = i;
      while (j + 1 < segs.length && segs[j + 1].kind === 'song' && segs[j + 1].ch === s.ch) j++;
      const src = chapters[s.ch], start = r3(s.start), end = r3(segs[j].end);
      const c = { ...src, start, end } as C;
      if (used.has(s.ch)) { delete c.id; delete c.song; delete c.item } // a chapter cannot be in two places
      used.add(s.ch);
      const marks = (src.marks ?? []).filter(m => m.t >= start - EPS && m.t <= end + EPS);
      if (marks.length) c.marks = marks; else delete c.marks;
      outCh.push(c);
      i = j + 1;
    } else i++;
  }
  for (let k = 0; k < segs.length; k++) {
    const s = segs[k];
    if (s.skip) {
      const last = skips[skips.length - 1];
      if (last && Math.abs(last.end - s.start) <= EPS) last.end = r3(s.end);
      else skips.push({ start: r3(s.start), end: r3(s.end) });
    }
    const n = segs[k + 1];
    if (n && s.kind === 'pause' && n.kind === 'pause' && s.skip === n.skip) bounds.push(r3(s.end));
  }
  return { chapters: renumber(outCh), skips, ...(bounds.length ? { bounds } : {}) };
}

/** Chapters named "Nummer N" (no song linked) get their number in time order. */
export function renumber<C extends TChapter>(chs: C[]): C[] {
  return chs.map((c, i) => !c.song && /^Nummer( \d+)?$/.test(c.title) && c.title !== `Nummer ${i + 1}` ? { ...c, title: `Nummer ${i + 1}` } : c);
}

/** The segment at t (the last one for t at the very end), or -1. */
export function segAt(segs: Seg[], t: number): number {
  const i = segs.findIndex(s => within(t, s));
  if (i >= 0) return i;
  return segs.length && t >= segs[segs.length - 1].end - EPS && t <= segs[segs.length - 1].end + EPS ? segs.length - 1 : -1;
}

/** Same segment again after an edit: the one containing the middle of `was`. */
export function findSeg(segs: Seg[], was: Span | null): number {
  return was ? segAt(segs, mid(was)) : -1;
}

/** A pause or song the user would call it: "Nummer 2", "Mr Magic · warmup", "Pauze" (titleOf: band song titles, takename.ts). */
export function segName(doc: Doc, s: Seg, titleOf: (song: number) => string | undefined = () => ''): string {
  return s.kind === 'song' ? takeLine(takeName(doc.chapters[s.ch] ?? {}, titleOf, 'Naamloos liedje')) : 'Pauze';
}

const apply = <C extends TChapter>(doc: Doc<C>, duration: number, f: (segs: Seg[], chs: C[]) => Seg[] | null): Doc<C> | null => {
  const segs = toSegments(doc, duration), chs = [...doc.chapters];
  const next = f(segs.map(s => ({ ...s })), chs);
  return next ? fromSegments(next, chs) : null;
};

// ---------- the verbs ----------

/**
 * Splitsen: cut the segment at t in two. A song becomes two chapters (the
 * second is new: it gets `title2`, no song, and the markers after t); a pause
 * gets a split point. Null when t is too close to an edge.
 */
export function split<C extends TChapter>(doc: Doc<C>, duration: number, t: number, title2 = 'Nummer'): Doc<C> | null {
  return apply(doc, duration, (segs, chs) => {
    const i = segAt(segs, t), s = segs[i];
    if (!s || t - s.start < MIN_SEG / 2 || s.end - t < MIN_SEG / 2) return null;
    const a = { ...s, end: r3(t) }, b = { ...s, start: r3(t) };
    if (s.kind === 'song') {
      const src = chs[s.ch];
      const { id: _i, song: _s, version: _v, item: _it, ...rest } = src;
      chs.push({ ...(rest as C), title: title2, marks: (src.marks ?? []).filter(m => m.t >= t) });
      chs[s.ch] = { ...src, marks: (src.marks ?? []).filter(m => m.t < t) };
      const nc = chs.length - 1;
      // the rest of this chapter (after t) moves to the new one
      for (let k = i + 1; k < segs.length && segs[k].ch === s.ch; k++) segs[k].ch = nc;
      b.ch = nc;
    }
    segs.splice(i, 1, a, b);
    return segs;
  });
}

/**
 * Samenvoegen: segment i and the next become one. The result keeps the song
 * (its name, link and Overslaan setting) when one of the two is a song, else
 * the first's setting; two songs become the first song (markers of both).
 */
export function merge<C extends TChapter>(doc: Doc<C>, duration: number, i: number): Doc<C> | null {
  return apply(doc, duration, (segs, chs) => {
    const a = segs[i], b = segs[i + 1];
    if (!a || !b) return null;
    const keep = a.kind === 'song' ? a : b.kind === 'song' ? b : a;
    if (a.kind === 'song' && b.kind === 'song' && a.ch !== b.ch) {
      const x = chs[a.ch], y = chs[b.ch], marks = [...(x.marks ?? []), ...(y.marks ?? [])];
      chs[a.ch] = { ...x, ...(marks.length ? { marks } : {}) };
      for (const s of segs) if (s.ch === b.ch) s.ch = a.ch; // the rest of the second chapter joins too
    }
    segs.splice(i, 2, { start: a.start, end: b.end, kind: keep.kind, ch: keep.kind === 'song' ? (a.kind === 'song' ? a.ch : b.ch) : -1, skip: keep.skip });
    return segs;
  });
}

/** Overslaan aan/uit: whether the band's playback skips segment i. */
export function setSkip<C extends TChapter>(doc: Doc<C>, duration: number, i: number, on: boolean): Doc<C> | null {
  return apply(doc, duration, segs => { if (!segs[i] || segs[i].skip === on) return null; segs[i].skip = on; return segs });
}

/**
 * Koppelen aan liedje: link segment i to a band song (0: no song). A pause
 * becomes a song segment (a new chapter, played). A linked chapter is named
 * by its song (live) and its own title becomes the subtitle (takename.ts):
 * an automatic title ("Nummer N", empty or the old song's title) becomes
 * empty, one given by hand ("eerste poging") stays. Unlinking gives an
 * automatic title back "Nummer".
 */
export function link<C extends TChapter>(doc: Doc<C>, duration: number, i: number, song: number, titleOf: (song: number) => string): Doc<C> | null {
  return apply(doc, duration, (segs, chs) => {
    const s = segs[i];
    if (!s) return null;
    const named = (c: TChapter) => fresh(c, titleOf) ? (song && titleOf(song) ? '' : 'Nummer') : c.title;
    if (s.kind === 'song') {
      const c = chs[s.ch], n = { ...c, title: named(c) } as C;
      if (c.song !== song || !song) delete n.version;
      if (song) n.song = song; else delete n.song;
      delete n.item;
      chs[s.ch] = n;
      return segs;
    }
    chs.push({ start: s.start, end: s.end, title: song && titleOf(song) ? '' : 'Nummer', ...(song ? { song } : {}) } as C);
    segs[i] = { ...s, kind: 'song', ch: chs.length - 1, skip: false };
    return segs;
  });
}
/** A chapter whose name was not given by hand. */
const fresh = (c: TChapter, titleOf: (song: number) => string) => !c.title.trim() || /^Nummer( \d+)?$/.test(c.title) || (!!c.song && c.title === titleOf(c.song));

/** Make pause i a song segment (a new chapter called `title`, played). */
export function toSong<C extends TChapter>(doc: Doc<C>, duration: number, i: number, title = 'Nummer'): Doc<C> | null {
  return apply(doc, duration, (segs, chs) => {
    const s = segs[i];
    if (!s || s.kind !== 'pause') return null;
    chs.push({ start: s.start, end: s.end, title } as C);
    segs[i] = { ...s, kind: 'song', ch: chs.length - 1, skip: false };
    return segs;
  });
}

/** Verwijderen: the song of segment i (all its parts) becomes pause; the audio stays. */
export function remove<C extends TChapter>(doc: Doc<C>, duration: number, i: number): Doc<C> | null {
  return apply(doc, duration, segs => {
    const s = segs[i];
    if (!s || s.kind !== 'song') return null;
    const ch = s.ch;
    for (const x of segs) if (x.ch === ch) { x.kind = 'pause'; x.ch = -1 }
    return segs;
  });
}

/** Bounds a boundary (between segment i and i+1) may move in. */
export function boundaryRange(segs: Seg[], i: number, min = MIN_SEG): [number, number] {
  return [segs[i].start + min, segs[i + 1].end - min];
}

/** Move the boundary between segment i and i+1 to t (clamped so both stay at least `min` long). */
export function moveBoundary<C extends TChapter>(doc: Doc<C>, duration: number, i: number, t: number, min = MIN_SEG): Doc<C> | null {
  return apply(doc, duration, segs => {
    if (!segs[i] || !segs[i + 1]) return null;
    const [lo, hi] = boundaryRange(segs, i, min);
    if (hi < lo) return null;
    const x = r3(Math.max(lo, Math.min(hi, t)));
    if (Math.abs(x - segs[i].end) < EPS) return null;
    segs[i].end = x; segs[i + 1].start = x;
    return segs;
  });
}

/** The boundary (index i: between segment i and i+1) nearest to t within tol seconds, or -1. */
export function boundaryNear(segs: Seg[], t: number, tol: number): number {
  let best = -1, bd = tol;
  for (let i = 0; i + 1 < segs.length; i++) { const d = Math.abs(segs[i].end - t); if (d <= bd) { bd = d; best = i } }
  return best;
}

/** Paint [span] as one segment of a kind (an accepted suggestion). A song reuses chapter `ch` when given. */
export function paint<C extends TChapter>(doc: Doc<C>, duration: number, span: Span, kind: Kind, skip: boolean, title = 'Nummer', ch = -1): Doc<C> | null {
  const a = r3(Math.max(0, span.start)), b = r3(Math.min(duration, span.end));
  if (b - a < EPS) return null;
  return apply(doc, duration, (segs, chs) => {
    let c = ch;
    if (kind === 'song' && (c < 0 || !chs[c])) { chs.push({ start: a, end: b, title } as C); c = chs.length - 1 }
    const before: Seg[] = [], after: Seg[] = [];
    for (const s of segs) {
      if (s.end <= a + EPS) before.push(s);
      else if (s.start >= b - EPS) after.push(s);
      else {
        if (s.start < a - EPS) before.push({ ...s, end: a });
        if (s.end > b + EPS) after.push({ ...s, start: b });
      }
    }
    const out = [...before, { start: a, end: b, kind, ch: kind === 'song' ? c : -1, skip }, ...after];
    // a reused chapter: its old parts outside the span become pause
    if (kind === 'song') for (const s of out) if (s.ch === c && (s.end <= a + EPS || s.start >= b - EPS)) { s.kind = 'pause'; s.ch = -1 }
    return out;
  });
}

// ---------- detection suggestions ("Voorstel") ----------

/** How much of span a lies in span b. */
const overlap = (a: Span, b: Span) => Math.max(0, Math.min(a.end, b.end) - Math.max(a.start, b.start));

export interface Suggestion extends Span { kind: Kind; skip: boolean; ch: number /* the current chapter it would reuse, -1: new */ }

/**
 * What the detection proposes that differs from the current timeline: each
 * proposed segment whose kind or Overslaan setting is not what is there now
 * (over most of it), or whose edges are more than `tol` seconds off.
 */
export function suggestions(cur: Doc, prop: Doc, duration: number, tol = 1.5): Suggestion[] {
  const now = toSegments(cur, duration), want = toSegments({ chapters: prop.chapters, skips: prop.skips }, duration), out: Suggestion[] = [];
  for (const p of want) {
    // the current segment that covers most of it
    let best = -1, bo = 0;
    now.forEach((s, i) => { const o = overlap(s, p); if (o > bo) { bo = o; best = i } });
    const s = now[best];
    const same = s && s.kind === p.kind && s.skip === p.skip && Math.abs(s.start - p.start) <= tol && Math.abs(s.end - p.end) <= tol;
    if (same) continue;
    // a song suggestion reuses the current chapter it overlaps most (keeps its name and link)
    let ch = -1;
    if (p.kind === 'song') {
      let co = 0;
      cur.chapters.forEach((c, k) => { const o = overlap(c, p); if (o > co && o >= 0.5 * Math.min(c.end - c.start, p.end - p.start)) { co = o; ch = k } });
    }
    out.push({ start: p.start, end: p.end, kind: p.kind, skip: p.skip, ch });
  }
  return out;
}

/** Accept one suggestion. */
export function accept<C extends TChapter>(doc: Doc<C>, duration: number, s: Suggestion, title = 'Nummer'): Doc<C> | null {
  return paint(doc, duration, s, s.kind, s.skip, title, s.ch);
}

/**
 * Accept the whole proposal: its chapters and skips, but chapters that
 * overlap a current one by at least half keep that one's id, name, song,
 * gain and markers (each current chapter is reused once).
 */
export function adopt<C extends TChapter>(cur: Doc<C>, prop: Doc, duration: number): Doc<C> {
  const used = new Set<number>();
  const chapters = prop.chapters.map(p => {
    let best = -1, bo = 0;
    cur.chapters.forEach((c, k) => { const o = overlap(c, p); if (!used.has(k) && o > bo && o >= 0.5 * Math.min(c.end - c.start, p.end - p.start)) { bo = o; best = k } });
    if (best < 0) return { start: r3(p.start), end: r3(p.end), title: p.title } as C;
    used.add(best);
    const c = cur.chapters[best];
    const marks = (c.marks ?? []).filter(m => m.t >= p.start && m.t <= p.end);
    const n = { ...c, start: r3(p.start), end: r3(p.end) } as C;
    if (marks.length) n.marks = marks; else delete n.marks;
    return n;
  });
  return fromSegments(toSegments({ chapters, skips: prop.skips }, duration), chapters);
}

/** Total time the band skips. */
export const skippedTime = (doc: Doc) => doc.skips.reduce((a, s) => a + s.end - s.start, 0);

// ---------- the ends of the recording ----------

/** How far the analysed length and the length the server settles on may differ (decoder priming and padding, estimates). */
export const endTol = (duration: number) => Math.max(2, duration * 0.003);

/**
 * The document on a new duration: spans past it are dropped or clipped, and
 * a chapter or skip that reached the old end (`from`) is stretched to the new
 * one when the two differ by at most `tol` seconds, so trailing silence stays
 * one skip reaching the true end (and a song played to the end stays whole).
 * Null when nothing changes.
 */
export function reanchor<C extends TChapter>(doc: Doc<C>, from: number, to: number, tol = endTol(to)): Doc<C> | null {
  if (!(to > 0) || Math.abs(to - from) < EPS) return null;
  const near = Math.abs(to - from) <= tol;
  const move = <S extends Span>(spans: S[]): S[] => spans.filter(s => s.start < to - EPS).map(s => {
    const end = near && s.end >= from - EPS ? to : Math.min(s.end, to);
    return end === s.end ? s : { ...s, end: r3(end) };
  });
  const chapters = move(doc.chapters).map(c => c.marks?.some(m => m.t > c.end + EPS) ? { ...c, marks: c.marks.filter(m => m.t <= c.end + EPS) } : c);
  const skips = move(doc.skips);
  const same = chapters.length === doc.chapters.length && skips.length === doc.skips.length &&
    chapters.every((c, i) => c === doc.chapters[i]) && skips.every((s, i) => s === doc.skips[i]);
  return same ? null : { ...doc, chapters, skips };
}

/**
 * The silence before the first song and after the last one, skipped. A
 * played pause at either end becomes skipped when it is
 * - next to a skipped pause and at most `tol` seconds long (what a duration
 *   mismatch leaves after the analysis' trailing skip), or
 * - next to a song, at most `sliver` seconds long (what the analysis left
 *   played when the gap was shorter than its shortest skip) and `quiet`.
 * Only skips change; chapters never do. Null when nothing changes.
 */
export function closeEdges<C extends TChapter>(doc: Doc<C>, duration: number, quiet: (s: Span) => boolean = () => true, tol = endTol(duration), sliver = 2.5): Doc<C> | null {
  const segs = toSegments(doc, duration);
  if (segs.length < 2 || !doc.chapters.length) return null;
  const add: Span[] = [];
  for (const [s, n] of [[segs[0], segs[1]], [segs[segs.length - 1], segs[segs.length - 2]]] as const) {
    if (s.kind !== 'pause' || s.skip) continue;
    const len = s.end - s.start;
    if (n.kind === 'pause' && n.skip ? len <= tol : len <= sliver && quiet(s)) add.push({ start: s.start, end: s.end });
  }
  if (!add.length) return null;
  const out: Span[] = [];
  for (const k of [...doc.skips, ...add].sort((x, y) => x.start - y.start)) {
    const last = out[out.length - 1];
    if (last && k.start <= last.end + EPS) last.end = r3(Math.max(last.end, k.end));
    else out.push({ start: r3(k.start), end: r3(k.end) });
  }
  return { ...doc, skips: out };
}

/**
 * What each chapter adds to a published selection, from the segments the
 * editor shows: the played time of its song segments. The duration is at
 * least the chapters' end, so a stored duration that came out short never
 * hides a song.
 */
export function audible(doc: Doc, duration: number): number[] {
  const end = Math.max(duration || 0, ...doc.chapters.map(c => c.end));
  const out = doc.chapters.map(() => 0);
  for (const s of toSegments({ chapters: doc.chapters, skips: doc.skips }, end)) if (s.kind === 'song' && !s.skip && s.ch >= 0) out[s.ch] += s.end - s.start;
  return out.map(r3);
}
