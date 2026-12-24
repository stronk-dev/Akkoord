// Chord symbols: parse, spell, transpose. Pure, no DOM.

export interface Chord {
  root: number; // pitch class 0..11
  rootName: string; // as written, e.g. "Bb"
  quality: string; // everything between root and bass, e.g. "m7b5"
  bass: number | null;
  bassName: string | null;
}

const LETTER: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
const SHARPS = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const FLATS = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'];
// What guitar charts usually write when nothing else decides.
const COMMON = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];

// Quality grammar: building blocks only, so ordinary words don't pass as chords.
// Bare 'o' (dim) only before a digit, so "Go"/"Do" stay words; '/' only as in 6/9.
const QUALITY = /^(?:maj|min|mi|ma|m|M|dim|aug|sus|add|alt|no|omit|°|o(?=\d)|ø|Δ|\+|-|\d{1,2}|\/\d{1,2}|[#b♯♭]|\(|\)|,)*$/;

export function noteValue(name: string): number | null {
  const m = /^([A-G])([#b♯♭]?)$/.exec(name);
  if (!m) return null;
  let v = LETTER[m[1]];
  if (m[2] === '#' || m[2] === '♯') v++;
  if (m[2] === 'b' || m[2] === '♭') v--;
  return (v + 12) % 12;
}

export function parseChord(sym: string): Chord | null {
  const s = sym.replace(/^\((.*)\)$/, '$1'); // "(Am)" -> "Am"
  const m = /^([A-G][#b♯♭]?)(.*?)(?:\/([A-G][#b♯♭]?))?$/.exec(s);
  if (!m) return null;
  const quality = m[2];
  if (quality.length > 12 || !QUALITY.test(quality)) return null;
  // "Bb" root vs "B" + "b" quality: the regex prefers the accidental, which is what people mean.
  return {
    root: noteValue(m[1])!,
    rootName: m[1],
    quality,
    bass: m[3] ? noteValue(m[3]) : null,
    bassName: m[3] ?? null,
  };
}

// Tokens that may sit on a chord line without making it a lyric line.
const BAR = /^(?:\|+:?|:?\|+|\/+|-+|%|\.{1,3}|\*+|N\.?C\.?|[x×]|\d{1,2}|[x×]\d+\.?|\d+[x×]\.?|\([x×]?\d+[x×]?\)|\(|\)|=|,)$/i;
// Parenthesised remarks like "(mute)" are allowed on a line with more chords than remarks.
const REMARK = /^\([^()]{1,16}\)$/;

/** A bar line on a chord line: "|", "||", "|:" or ":|" (a measure divider, never a chord). */
export const isBarMark = (tok: string) => /^(?:\|+:?|:?\|+)$/.test(tok);

/** Strip bar marks around a token and tab footnote stars ("Am*", "|G|"). */
export function bareToken(tok: string): string {
  return tok.replace(/^\|+|\|+$/g, '').replace(/\*+$/, '');
}

export function isChordToken(tok: string): boolean {
  return parseChord(bareToken(tok)) !== null;
}

export interface Token { col: number; text: string; chord: Chord | null }

export function tokenize(line: string): Token[] {
  const out: Token[] = [];
  const re = /\S+/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(line))) {
    const bare = bareToken(m[0]);
    out.push({ col: m.index, text: m[0], chord: bare ? parseChord(bare) : null });
  }
  return out;
}

/** Reserved directions within written bars. A sung "stop" or "A hit"
 * outside a grid remains a lyric. Mirrored by internal/scat/classify.go. */
export type RhythmMark = 'HIT' | 'STOP' | 'PUSH' | 'N.C.' | 'TACET' | 'FERMATE' | 'VAMP';
export function rhythmMark(text: string): RhythmMark | undefined {
  const word = text.replace(/^\|+|\|+$/g, '');
  if (/^(?:hit|stop|push|n\.c\.|tacet|fermate|vamp)$/i.test(word)) return word.toUpperCase() as RhythmMark;
}
export const hasRhythm = (line: string) => tokenize(line).some(t => rhythmMark(t.text));

/** A chord line needs a chord or explicit rhythmic notation. */
export function isChordLine(line: string): boolean {
  const first = line.indexOf('|'), last = line.lastIndexOf('|');
  let chords = 0, remarks = 0;
  for (const t of tokenize(line)) {
    if (t.chord) { chords++; continue }
    const mark = rhythmMark(t.text);
    if (mark && (mark === 'N.C.' || first >= 0 && first <= t.col && last >= t.col + t.text.length - 1)) chords++;
    else if (REMARK.test(t.text)) remarks++;
    else if (!BAR.test(t.text.replace(/,$/, ''))) return false;
  }
  return chords > 0 && remarks < chords;
}

// Keys whose conventional spelling uses flats (F#/Gb, C#m, G#m stay sharp).
const FLAT_KEYS = new Set(['F', 'Bb', 'Eb', 'Ab', 'Db', 'Dm', 'Gm', 'Cm', 'Fm', 'Bbm', 'Ebm']);

/** Whether to spell notes with flats in a key like "Bm" or "Eb"; null if unknown. */
export function prefersFlats(key: string | null | undefined): boolean | null {
  const c = key ? parseChord(key.trim()) : null;
  if (!c) return null;
  const minor = /^(m(?!aj)|mi|min|-)/.test(c.quality);
  return FLAT_KEYS.has(FLATS[c.root] + (minor ? 'm' : ''));
}

export function spell(pc: number, flats: boolean | null): string {
  return (flats === null ? COMMON : flats ? FLATS : SHARPS)[((pc % 12) + 12) % 12];
}

/** Transpose one chord symbol. flats=null keeps the symbol's own accidental style. */
export function transposeChord(sym: string, semis: number, flats: boolean | null = null): string {
  const lead = /^\(/.test(sym) && /\)$/.test(sym);
  const c = parseChord(sym);
  if (!c) return sym;
  const own = /[b♭]/.test(c.rootName) ? true : /[#♯]/.test(c.rootName) ? false : null;
  const f = flats ?? own; // null: common spelling
  const root = spell(c.root + semis, f);
  let out = root + c.quality;
  if (c.bass !== null) {
    // Bass follows the root's side: E/G#, Bb/D, F/A.
    const fb = f ?? (/b$/.test(root) || root === 'F' ? true : /#$/.test(root) ? false : false);
    out += '/' + spell(c.bass + semis, fb);
  }
  return lead ? `(${out})` : out;
}

/**
 * Transpose every chord on a chord line, keeping columns aligned with the lyric
 * below: a longer name eats following spaces (keeping at least one), a shorter
 * one is padded.
 */
export function transposeLine(line: string, semis: number, flats: boolean | null = null): string {
  let out = '';
  for (const t of tokenize(line)) {
    if (out.length < t.col) out += ' '.repeat(t.col - out.length);
    else if (out.length > 0 && !out.endsWith(' ')) out += ' ';
    if (!t.chord) { out += t.text; continue }
    const bare = bareToken(t.text);
    const pre = t.text.slice(0, t.text.indexOf(bare));
    out += pre + transposeChord(bare, semis, flats) + t.text.slice(pre.length + bare.length);
  }
  return out;
}

/** Transpose a key name like "Bm" or "Eb". */
/**
 * A transposition in tones, as musicians say it and as the −½/+½ buttons are
 * labelled: −1 semitone is "−½", −2 is "−1", +3 is "+1½". Zero is "".
 */
export function fmtSteps(semis: number): string {
  if (!semis) return '';
  const a = Math.abs(semis), whole = Math.floor(a / 2), half = a % 2 ? '½' : '';
  return (semis < 0 ? '−' : '+') + (whole ? String(whole) : '') + half;
}
export function transposeKey(key: string, semis: number): string {
  const c = parseChord(key.trim());
  if (!c) return key;
  const target = spell(c.root + semis, true) + c.quality;
  return transposeChord(key.trim(), semis, prefersFlats(target));
}
