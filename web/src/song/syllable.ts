// Syllables of a lyric line, for placing chords (dragging snaps to them, the
// importer spreads chords over them). A port of the Dutch + English heuristic
// in internal/scat/syllable.go; here the columns matter, not only the count.
// Pure, no DOM.

const VOWELS = new Set('aeiouyáàâãåéèêíìîóòôõúùûýäëïöüÿ');
const DIAERESIS = new Set('äëïöüÿ');

const EN = new Set("the and you your i i'm me my it's is are to of on that this with what don't can't so but for be was we're they're oh baby love just like know when all".split(' '));
const NL = new Set('de het een en ik je jij niet van wat op met naar ook maar dat die zijn mijn jouw nog als er te wij jou mij hoe waar heb ben bent zo'.split(' '));

/** English only when its function words clearly outnumber Dutch ones (same rule as scat). */
export function english(lines: string[]): boolean {
  let en = 0, nl = 0;
  for (const l of lines) for (const raw of l.toLowerCase().split(/\s+/)) {
    const w = raw.replace(/^[.,!?;:"()]+|[.,!?;:"()]+$/g, '');
    if (EN.has(w)) en++;
    if (NL.has(w)) nl++;
  }
  return en > nl;
}

const isVowel = (w: string[], i: number) => VOWELS.has(w[i]) && !(w[i] === 'y' && i === 0 && w.length > 1 && VOWELS.has(w[1]));

/** Index of each syllable start in a word of lower-case letters. */
export function syllableStarts(w: string[], en = false): number[] {
  const gs: { s: number; e: number }[] = [];
  for (let i = 0; i < w.length; i++) {
    if (!isVowel(w, i)) continue;
    const last = gs[gs.length - 1];
    if (last && last.e === i && !DIAERESIS.has(w[i])) { last.e = i + 1; continue }
    gs.push({ s: i, e: i + 1 });
  }
  // Hiatus inside a vowel run: pi-a-no, ra-di-o (but English -tion, -cial: one).
  for (let i = 0; i < gs.length; i++) {
    const g = gs[i];
    for (let j = g.s; j + 1 < g.e; j++) {
      if ((w[j] !== 'i' && w[j] !== 'u') || !'aou'.includes(w[j + 1])) continue;
      if (w[j] === 'u' && j > 0 && (w[j - 1] === 'q' || w[j - 1] === 'g')) continue;
      if (w[j] === 'i' && en && j > 0 && 'tscx'.includes(w[j - 1])) continue;
      if (j > g.s && 'eoa'.includes(w[j - 1])) continue;
      gs.splice(i + 1, 0, { s: j + 1, e: g.e });
      g.e = j + 1;
      break;
    }
  }
  if (en && gs.length > 1) {
    const n = w.length, last = gs[gs.length - 1];
    const cons = (i: number) => i >= 0 && i < n && !VOWELS.has(w[i]);
    if (last.s === n - 1 && last.e === n && w[n - 1] === 'e' && cons(n - 2) && !(w[n - 2] === 'l' && cons(n - 3))) gs.pop();
    else if (last.s === n - 2 && last.e === n - 1 && w[n - 2] === 'e' && w[n - 1] === 's' && cons(n - 3) && !'sxzcg'.includes(w[n - 3]) && !(n >= 4 && w[n - 3] === 'h' && 'cs'.includes(w[n - 4]))) gs.pop();
    else if (last.s === n - 2 && last.e === n - 1 && w[n - 2] === 'e' && w[n - 1] === 'd' && cons(n - 3) && !'td'.includes(w[n - 3])) gs.pop();
  }
  if (!gs.length) return w.length ? [0] : [];
  const starts = [0];
  for (let i = 1; i < gs.length; i++) {
    const prev = gs[i - 1].e, cur = gs[i].s, c = cur - prev;
    starts.push(c === 0 ? cur : c === 1 ? cur - 1 : prev + 1);
  }
  return starts;
}

/** One syllable of a lyric line: [col, end) in the line, its word and index in that word. */
export interface Syl { col: number; end: number; word: number; idx: number; n: number }

/**
 * The syllables of a lyric line, in order. A syllable's col is where a chord
 * on it belongs: the word start for the first one (so a chord over "(oh" or
 * "'t" sits on the word), the split point for the others. n: running index.
 */
export function syllables(lyric: string, en = false): Syl[] {
  const out: Syl[] = [];
  let word = 0;
  for (const m of lyric.matchAll(/\S+/g)) {
    const text = m[0], start = m.index!;
    const letters: string[] = [], at: number[] = [];
    for (let i = 0; i < text.length; i++) if (/[\p{L}]/u.test(text[i])) { letters.push(text[i].toLowerCase()); at.push(start + i) }
    let cols: number[];
    if (letters.length) cols = syllableStarts(letters, en).map(s => at[s]);
    else {
      cols = [];
      for (let i = 0; i < text.length; i++) if (/\d/.test(text[i]) && !/\d/.test(text[i - 1] ?? '')) cols.push(start + i);
      if (!cols.length) cols = [start]; // "&", "-": still a place a chord can sit
    }
    cols[0] = start;
    cols.forEach((c, i) => out.push({ col: c, end: i + 1 < cols.length ? cols[i + 1] : start + text.length, word, idx: i, n: out.length }));
    word++;
  }
  return out;
}

/** The syllable containing (or, in a gap, following) lyric column col; -1 past the end. */
export function sylAt(syls: Syl[], col: number): number {
  for (let i = 0; i < syls.length; i++) if (col < syls[i].end) return i;
  return -1;
}

/**
 * Nearest syllable start to col (what a drag snaps to). Past the end of the
 * lyric the column is kept (a chord after the last word); before the first
 * word it snaps to the first syllable.
 */
export function snapCol(lyric: string, col: number, en = false): number {
  const syls = syllables(lyric, en);
  if (!syls.length || col >= syls[syls.length - 1].end + 1) return Math.max(0, col);
  let best = syls[0].col;
  for (const s of syls) if (Math.abs(s.col - col) < Math.abs(best - col) || (Math.abs(s.col - col) === Math.abs(best - col) && s.col <= col)) best = s.col;
  return best;
}

/**
 * The next (dir 1) or previous (dir -1) syllable start from col. Past the last
 * syllable a step right goes one column past the end of the lyric (a chord
 * after the words); before the first it stays at 0.
 */
export function stepCol(lyric: string, col: number, dir: 1 | -1, en = false): number {
  const syls = syllables(lyric, en);
  const tail = lyric.replace(/\s+$/, '').length + 1;
  if (dir > 0) {
    const s = syls.find(s => s.col > col);
    return s ? s.col : Math.max(col + 1, tail);
  }
  if (col > tail) return tail;
  for (let i = syls.length - 1; i >= 0; i--) if (syls[i].col < col) return syls[i].col;
  return Math.max(0, col - 1);
}
