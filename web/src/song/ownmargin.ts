// Own margin notes (P61 A, DESIGN §4d): a member's private kanttekening is
// stored apart from the song text as rows in one revision (no line text: a
// line can hold lyrics). When the band saves a new revision, the author's
// page places the note again only when that is unambiguous: the same
// appearance of the section and both bounds found unchanged. A unique section
// that moved may come along. A rewritten bound, a gone section, or a repeat
// that was added or removed asks the author (Nog te plaatsen). Pure.

import { sectionSpans } from './kant.ts';
import { lineKinds } from './parse.ts';

/** Rows of a revision: the first and last sheet line (start rows), or a header row with whole. */
export interface OwnAnchor { from: number; to: number; whole: boolean }

/** For every line of a, the index of the same line in b by a longest common subsequence, or -1. */
export function lineMap(a: string[], b: string[]): Int32Array {
  const out = new Int32Array(a.length).fill(-1);
  let lo = 0;
  while (lo < a.length && lo < b.length && a[lo] === b[lo]) { out[lo] = lo; lo++ }
  let ea = a.length, eb = b.length;
  while (ea > lo && eb > lo && a[ea - 1] === b[eb - 1]) { ea--; eb--; out[ea] = eb }
  const n = ea - lo, m = eb - lo;
  if (!n || !m || n * m > 4_000_000) return out; // a huge rewrite: the middle stays unplaced
  const w = m + 1, L = new Uint16Array((n + 1) * w);
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--)
    L[i * w + j] = a[lo + i] === b[lo + j] ? L[(i + 1) * w + j + 1] + 1 : Math.max(L[(i + 1) * w + j], L[i * w + j + 1]);
  for (let i = 0, j = 0; i < n && j < m;) {
    if (a[lo + i] === b[lo + j]) { out[lo + i] = lo + j; i++; j++ }
    else if (L[(i + 1) * w + j] >= L[i * w + j + 1]) i++;
    else j++;
  }
  return out;
}

type Span = ReturnType<typeof sectionSpans>[number];
const startOf = (s: Span) => s.head ?? s.first ?? -1;
const inSpan = (s: Span, row: number) => row === s.head || (s.first !== undefined && s.last !== undefined && row >= s.first && row <= s.last);
const block = (lines: string[], s: Span) => lines.slice(startOf(s), (s.last ?? startOf(s)) + 1).join('\n');

/** Where the anchor lands in the new text, or null when that is not certain (Nog te plaatsen). */
export function moveAnchor(oldSrc: string, newSrc: string, a: OwnAnchor): OwnAnchor | null {
  if (oldSrc === newSrc) return a;
  const A = oldSrc.split('\n'), B = newSrc.split('\n');
  // A chord line compares as one: a band transpose or a changed chord keeps the place; the
  // lyric under it and the other lines decide which line it is.
  // A chord line over a lyric is known by that lyric.
  const keys = (src: string, L: string[]) => { const k = lineKinds(src); return L.map((l, i) => k[i]?.kind !== 'chord' ? l : '\u0000chords' + (k[i + 1]?.kind === 'text' ? '|' + L[i + 1] : '')) };
  const KA = keys(oldSrc, A), KB = keys(newSrc, B);
  const so = sectionSpans(oldSrc), sn = sectionSpans(newSrc);
  const sec = so.find(s => inSpan(s, a.from));
  if (!sec || !inSpan(sec, a.to) || (a.whole && sec.head !== a.from)) return null;
  // A repeat added or removed: which appearance is meant is no longer certain.
  const text = block(A, sec);
  const same = (ss: Span[], L: string[]) => ss.filter(s => block(L, s) === text).length;
  const before = same(so, A), after = same(sn, B);
  if ((before > 1 || after > 1) && before !== after) return null;
  const map = lineMap(KA, KB);
  const place = (target: Span, from: number, to: number): OwnAnchor | null => {
    if (!inSpan(target, from) || !inSpan(target, to) || to < from) return null;
    return a.whole ? { from: target.head!, to: target.head!, whole: true } : { from, to, whole: false };
  };
  // The same lines found unchanged, in one section that is the same appearance (its header came along).
  const f = map[a.from], t = map[a.to];
  if (f >= 0 && t >= 0) {
    const target = sn.find(s => inSpan(s, f));
    const headOk = sec.head === undefined || (target?.head !== undefined && map[sec.head] === target.head);
    if (target && headOk) { const p = place(target, f, t); if (p) return p }
  }
  // A unique section that moved whole: the same name once on both sides, the bounds unchanged at the same offsets.
  const named = (ss: Span[]) => ss.filter(s => s.name === sec.name);
  const no = named(so), nn = named(sn);
  if (sec.name && no.length === 1 && nn.length === 1) {
    const target = nn[0], d = startOf(target) - startOf(sec);
    if (KA[a.from] === KB[a.from + d] && KA[a.to] === KB[a.to + d]) return place(target, a.from + d, a.to + d);
  }
  return null;
}
