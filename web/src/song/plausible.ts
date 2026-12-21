// Is a catalogue chord chart plausible for this song? Chordonomicon is
// crowd-sourced: one chart per Spotify track, no key, no tuning, no capo and
// no alternatives. A chart that is "wrong" is most often the right song
// written for another tuning or with capo shapes, so a constant shift is the
// first explanation tried, and only when no shift fits is a chart called
// "past niet". Pure logic: no DOM, no requests.
//
// Method (DESIGN §7.0 chord search, P29):
// - A chord counts by its root only: D, D5, Dm and D7 are the same evidence,
//   so power chords (X5, root plus fifth) fit both major and minor.
// - A profile is a weighted root histogram (every chord 1, the first chord
//   +2, the last +1.5, every section start +1) plus the root transitions
//   (bigrams of the sequence with repeats collapsed), which keep the order.
// - Evidence is the song's Key: field and the chords already in the band's
//   sheet (unless they came from this very chart), plus the roots read from
//   its tab staves (the lowest note of every power-chord shape or low-string
//   note), which weigh half a written chord. A key alone caps the match at
//   "waarschijnlijk": nearly any chart reaches a key by some shift.
// - Every shift 0..11 is scored: with the band's chords, the cosine of the
//   histograms (half) and of the transitions (half); with a key, the share
//   of chart weight inside the key's scale and whether the chart's
//   centre lands on the key's tonic (1), its relative (0.9, the same chords)
//   or its dominant (0.3): in-scale share × (0.6 + 0.4 × tonic). Both
//   together weigh chords 0.75, key 0.25.
// - The best shift wins; a shift within 0.03 of it that is smaller wins the
//   tie, so an untransposed fit stays "past". A doubtful best shift that
//   leads every other by 0.1 is still offered as the likely transposition.
import { parseChord, prefersFlats, spell, tokenize, transposeChord, bareToken } from './chord.ts';
import { parseSong, type Song } from './parse.ts';
import { chartParts } from './progression.ts';
import { stringPitches } from './tabs.ts';
import { parseTuning } from '../music/tuning.ts';
import type { Progression } from './discovery.ts';

// Stable protocol values. UI labels for these results use the active language.
export const MISMATCH = 'past niet';
export const UNCHECKABLE = 'niet te controleren';
export type Verdict = 'past' | 'getransponeerd' | 'twijfelachtig' | 'past niet' | 'niet te controleren';

export interface Plausibility {
  verdict: Verdict;
  /** Best score, 0..1. */
  score: number;
  /** Semitones from the chart to the song, −5..+6; 0 when it fits as written. */
  shift: number;
  /** The likely cause of a shift, in Dutch ("B-standaard of Drop A", "een andere stemming of een capo op fret 1"), or ''. */
  cause: string;
  /** The chart's tonal centre as written ("D", "Em"). */
  chartKey: string;
  /** The song's key: its Key: field, else estimated from the band's chords. */
  own: string;
  /** Where own came from. */
  from: 'key' | 'chords' | '';
  /** The band's sheet uses power chords (X5). */
  power: boolean;
  /** The match label after the structure check: one step lower when the part count is far off. */
  match: 'zeker' | 'waarschijnlijk' | 'twijfel' | '';
  /** A warning about the structure, or ''. */
  structure: string;
  /** One Dutch line for the result list and the preview. */
  text: string;
  /** The best shift leads every other by 0.1: worth previewing transposed, also when doubtful. */
  lean: boolean;
}

const FIT = 0.7, DOUBT = 0.5;
/** Order in the result list: fits first, then what fits after a shift, then the unknown, then doubt, then misfits. */
export const VERDICT_RANK: Record<Verdict, number> = { past: 0, getransponeerd: 1, 'niet te controleren': 2, twijfelachtig: 3, 'past niet': 4 };

interface Profile { hist: number[]; bigrams: Map<string, number>; centre: number; centreMinor: boolean; total: number; n: number }

const isMinor = (q: string) => /^(m(?!aj)|mi(?!n)|min|-)/.test(q);

/** A profile of a chord sequence; starts holds the indices that open a section. */
export function profile(seq: string[], starts: Set<number> = new Set(), weights: number[] = []): Profile | null {
  const ws = seq.map((_, i) => weights[i] ?? 1).filter((_, i) => parseChord(seq[i]));
  const cs = seq.map(c => parseChord(c)).filter(c => !!c);
  if (!cs.length) return null;
  const hist = new Array(12).fill(0), minorVotes = new Array(12).fill(0);
  cs.forEach((c, i) => {
    let w = ws[i];
    if (i === 0) w += 2;
    if (i === cs.length - 1) w += 1.5;
    if (starts.has(i) && i !== 0) w += 1;
    hist[c.root] += w;
    if (!/^5/.test(c.quality)) minorVotes[c.root] += isMinor(c.quality) ? 1 : -1;
  });
  const runs: number[] = [];
  for (const c of cs) if (runs.at(-1) !== c.root) runs.push(c.root);
  const bigrams = new Map<string, number>();
  for (let i = 1; i < runs.length; i++) { const k = runs[i - 1] + '-' + runs[i]; bigrams.set(k, (bigrams.get(k) || 0) + 1) }
  let centre = 0;
  for (let r = 1; r < 12; r++) if (hist[r] > hist[centre]) centre = r;
  return { hist, bigrams, centre, centreMinor: minorVotes[centre] > 0, total: hist.reduce((a, b) => a + b, 0), n: cs.length };
}

const rot = (h: number[], s: number) => h.map((_, i) => h[(i - s + 12) % 12]);
function cosine(a: number[], b: number[]) {
  let ab = 0, aa = 0, bb = 0;
  for (let i = 0; i < a.length; i++) { ab += a[i] * b[i]; aa += a[i] * a[i]; bb += b[i] * b[i] }
  return aa && bb ? ab / Math.sqrt(aa * bb) : 0;
}
function bigramCosine(a: Map<string, number>, b: Map<string, number>, s: number) {
  if (!a.size || !b.size) return 0;
  let ab = 0, aa = 0, bb = 0;
  for (const [k, v] of a) {
    const [x, y] = k.split('-').map(Number);
    ab += v * (b.get((x + s) % 12 + '-' + (y + s) % 12) || 0); aa += v * v;
  }
  for (const v of b.values()) bb += v * v;
  return ab / Math.sqrt(aa * bb);
}

const MAJOR = [0, 2, 4, 5, 7, 9, 10, 11]; // with bVII, common in rock
const MINOR = [0, 2, 3, 5, 7, 8, 10, 11]; // natural minor plus the raised seventh (V)
function keyScore(p: Profile, s: number, key: { root: number; minor: boolean }) {
  const scale = (key.minor ? MINOR : MAJOR).map(x => (x + key.root) % 12);
  const h = rot(p.hist, s);
  const inScale = scale.reduce((a, r) => a + h[r], 0) / p.total;
  const c = (p.centre + s) % 12, rel = (key.root + (key.minor ? 3 : 9)) % 12;
  const tonic = c === key.root ? 1 : c === rel ? 0.9 : c === (key.root + 7) % 12 ? 0.3 : 0;
  return inScale * (0.6 + 0.4 * tonic);
}

/** The shift from chart to song as musicians would play it: −5..+6. */
export const signedShift = (s: number) => { const x = ((s % 12) + 12) % 12; return x > 6 ? x - 12 : x };

/** Standard shapes tuned down n semitones: the tuning's names (a drop tuning sits a whole tone under its standard). */
const DOWN: Record<number, string> = {
  1: 'Eb-standaard', 2: 'D-standaard of Drop C', 3: 'C#-standaard of Drop B', 4: 'C-standaard of Drop Bb', 5: 'B-standaard of Drop A',
  6: 'Bb-standaard of Drop Ab', 7: 'A-standaard of Drop G', 8: 'Ab-standaard of Drop Gb', 9: 'G-standaard of Drop F',
};
/** A positive shift can also mean the shapes were played lower, an
 * octave apart. Only suggest a specific tuning when we know one. */
export function shiftCause(shift: number): string {
  if (!shift) return '';
  if (shift < 0) return DOWN[-shift] + (shift === -1 ? ' (een halve toon lager)' : '');
  const tuning = shift < 3 ? 'een andere stemming' : `een lagere stemming (${DOWN[12 - shift]}, ${12 - shift} halve tonen lager)`;
  return `${tuning} of een capo op fret ${shift}`;
}
export const signed = (n: number) => (n > 0 ? '+' : n < 0 ? '−' : '') + Math.abs(n);

/** Tab evidence weighs half a written chord. */
export const TAB_WEIGHT = 0.5;
/**
 * Roots read from one tab staff (top line the highest string): every column
 * with two or more notes (a power-chord or chord shape) or a note on the
 * lowest string gives the pitch class of its lowest note; repeats collapse.
 */
export function tabRoots(staff: string[], tuning: string = ''): number[] {
  const names = staff.map(l => /^\s*([a-gA-G][#b]?)\s*\|/.exec(l)?.[1] || '');
  if (staff.length < 4 || names.some(n => !n)) return [];
  const open = stringPitches(names, tuning ? parseTuning(tuning) : null);
  const cols = new Map<number, { pitch: number; low: boolean }[]>();
  staff.forEach((l, i) => {
    const from = l.indexOf('|') + 1, re = /\d{1,2}/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(l))) {
      if (m.index < from || +m[0] > 24) continue;
      const at = cols.get(m.index) || [];
      at.push({ pitch: open[i] + +m[0], low: i === staff.length - 1 });
      cols.set(m.index, at);
    }
  });
  const out: number[] = [];
  for (const col of [...cols.keys()].sort((a, b) => a - b)) {
    const notes = cols.get(col)!;
    if (notes.length < 2 && !notes[0].low) continue;
    const pc = Math.min(...notes.map(n => n.pitch)) % 12;
    if (out.at(-1) !== pc) out.push(pc);
  }
  return out;
}

/** The chord sequence of a sheet in play order as written, with tab roots as power chords, their weights and where each section starts. */
export function sheetChords(song: Song): { seq: string[]; starts: Set<number>; weights: number[]; written: number } {
  const seq: string[] = [], starts = new Set<number>(), weights: number[] = [];
  let written = 0;
  const tuning = (song.meta.tuning || '').trim();
  for (const sec of song.sections) {
    let first = true, staff: string[] = [];
    const push = (c: string, w: number) => { if (first) { starts.add(seq.length); first = false } seq.push(c); weights.push(w) };
    const flush = () => { for (const pc of tabRoots(staff, tuning)) push(spell(pc, null) + '5', TAB_WEIGHT); staff = [] };
    for (const l of sec.lines) {
      if (l.kind === 'tab') { staff.push(l.text); continue }
      flush();
      if (l.kind !== 'pair' && l.kind !== 'chords') continue;
      for (const t of tokenize(l.chords)) if (t.chord) { push(bareToken(t.text), 1); written++ }
    }
    flush();
  }
  return { seq, starts, weights, written };
}

/** The chart's flat sequence and its section starts. */
function chartSeq(chart: Progression) {
  const seq: string[] = [], starts = new Set<number>();
  for (const p of chartParts(chart)) { starts.add(seq.length); seq.push(...p.chords) }
  return { seq, starts };
}

const keyName = (root: number, minor: boolean, flats: boolean | null) => spell(root, flats) + (minor ? 'm' : '');

/** Flats or sharps for the transposed chart: the band's own spelling first, then its key. */
function flatsFor(seq: string[], key: string): boolean | null {
  let f = 0, s = 0;
  for (const c of seq) { const p = parseChord(c); if (p) { if (/[b♭]/.test(p.rootName)) f++; else if (/[#♯]/.test(p.rootName)) s++ } }
  if (f !== s) return f > s;
  const k = parseChord(key);
  if (k && /[b♭]/.test(k.rootName)) return true;
  if (k && /[#♯]/.test(k.rootName)) return false;
  return prefersFlats(key);
}

/**
 * Score a chart against the song (its Key: field and the band's own chords).
 * The song body is read locally only: nothing leaves the browser.
 */
export function plausibility(chart: Progression, body: string): Plausibility {
  const song = parseSong(body);
  const cs = chartSeq(chart), cp = profile(cs.seq, cs.starts);
  // Chords that came from this very chart are no evidence for it.
  const fromThis = (song.meta['chord source'] || '').split(' · ')[1]?.trim() === chart.id;
  const sheet = sheetChords(song);
  const bp = !fromThis && sheet.weights.reduce((a, b) => a + b, 0) >= 3 ? profile(sheet.seq, sheet.starts, sheet.weights) : null;
  const kc = parseChord((song.meta.key || '').trim());
  const key = kc ? { root: kc.root, minor: isMinor(kc.quality) } : null;
  const written = sheet.seq.filter((_, i) => sheet.weights[i] === 1);
  const power = written.some(c => /^5/.test(parseChord(c)?.quality || ''));
  const flats = flatsFor(written, (song.meta.key || '').trim());
  const own = kc ? (song.meta.key || '').trim() : bp ? keyName(bp.centre, bp.centreMinor, flats) : '';
  const from: Plausibility['from'] = kc ? 'key' : bp ? 'chords' : '';
  const chartKey = cp ? keyName(cp.centre, cp.centreMinor, null) : '';
  const st = structureCheck(chart, song), keyOnly = !bp && !!key;
  // A key alone is weak evidence: the match is never zeker on it.
  const match = keyOnly && st.match === 'zeker' ? 'waarschijnlijk' : st.match, structure = st.structure;
  const base = { chartKey, own, from, power, match, structure, lean: false };
  const only = keyOnly ? ' (op basis van alleen de toonsoort)' : '';
  if (!cp || (!bp && !key)) {
    return { ...base, match: st.match, verdict: 'niet te controleren', score: 0, shift: 0, cause: '',
      text: cp ? 'Niet te controleren: dit liedje heeft nog geen toonsoort of akkoorden.' : 'Niet te controleren: het schema heeft geen bruikbare akkoorden.' };
  }
  const scores: number[] = [];
  for (let s = 0; s < 12; s++) {
    const chords = bp ? 0.5 * cosine(rot(cp.hist, s), bp.hist) + 0.5 * bigramCosine(cp.bigrams, bp.bigrams, s) : 0;
    const k = key ? keyScore(cp, s, key) : 0;
    scores.push(bp && key ? 0.75 * chords + 0.25 * k : bp ? chords : k);
  }
  const top = Math.max(...scores);
  let best = 0;
  for (let s = 0; s < 12; s++) {
    if (scores[s] < top - 0.03) continue;
    if (scores[best] < top - 0.03 || Math.abs(signedShift(s)) < Math.abs(signedShift(best))) best = s;
  }
  const score = Math.round(scores[best] * 1000) / 1000, shift = signedShift(best);
  const lean = scores.every((x, s) => s === best || x <= scores[best] - 0.1);
  const target = own || keyName((cp.centre + best) % 12, cp.centreMinor, flats);
  if (score >= FIT && shift === 0) return { ...base, lean, verdict: 'past', score, shift, cause: '', text: `Past bij ${from === 'key' ? 'dit liedje' : 'de akkoorden in je tekst'} (${own})${only}.` };
  const cause = shiftCause(shift);
  const why = shift < 0 ? `Waarschijnlijk geschreven voor een andere stemming (bijv. ${cause}) of met capo; omgezet met ${signed(shift)} halve tonen naar ${target}.`
    : `Waarschijnlijk geschreven met ${cause}; omgezet met ${signed(shift)} halve tonen naar ${target}.`;
  if (score >= FIT) return { ...base, lean, verdict: 'getransponeerd', score, shift, cause, text: `Past na transponeren met ${signed(shift)} halve tonen (andere stemming?)${only}. ${why}` };
  if (score >= DOUBT && shift && lean) return { ...base, lean, verdict: 'twijfelachtig', score, shift, cause,
    text: `Waarschijnlijk omgezet met ${signed(shift)} (twijfel: weinig akkoorden om mee te vergelijken). ${why}` };
  if (score >= DOUBT) return { ...base, lean, verdict: 'twijfelachtig', score, shift, cause,
    text: `Twijfelachtig: het schema (in ${chartKey}) lijkt maar deels op ${from === 'key' ? 'dit liedje' : 'de akkoorden in je tekst'} (${own})${shift ? `, ook na transponeren met ${signed(shift)} halve tonen` : ''}. Luister het na.` };
  return { ...base, lean, verdict: 'past niet', score, shift: 0, cause: '', text: `Past niet bij dit liedje (${own}; de akkoorden staan in ${chartKey}).` };
}

/**
 * The chart's part count against the song's sections. A chart matched by
 * the song's own Spotify track can still be for another version: when one
 * has three times the parts of the other (both at least two), the match
 * drops one step. The dataset has no duration to compare.
 */
export function structureCheck(chart: Progression, song: Song): { match: Plausibility['match']; structure: string } {
  const parts = (chart.parts || []).filter(p => p.chords?.length).length, secs = song.sections.length;
  const match = chart.match || '';
  if (parts < 2 || secs < 2 || Math.max(parts, secs) < 3 * Math.min(parts, secs)) return { match, structure: '' };
  return {
    match: match === 'zeker' ? 'waarschijnlijk' : match ? 'twijfel' : '',
    structure: `Het schema heeft ${parts} delen, dit liedje ${secs}: mogelijk een andere versie.`,
  };
}

/** The chart moved by a shift, spelled as the band spells; the shift goes into the credit. */
export function transposeChart(chart: Progression, shift: number, flats: boolean | null): Progression {
  if (!shift) return chart;
  const t = (c: string) => transposeChord(c, shift, flats);
  return { ...chart, chords: chart.chords.map(t), parts: chart.parts?.map(p => ({ ...p, chords: p.chords.map(t) })), shift: (chart.shift || 0) + shift };
}

/** The chart as power chords (root plus fifth), for a band that writes X5. */
export function powerChart(chart: Progression): Progression {
  const p = (c: string) => { const x = parseChord(c); return x ? x.rootName + '5' : c };
  return { ...chart, chords: chart.chords.map(p), parts: chart.parts?.map(q => ({ ...q, chords: q.chords.map(p) })) };
}

/** The spelling a transposed chart takes for this song. */
export function songFlats(body: string): boolean | null {
  const song = parseSong(body);
  const sheet = sheetChords(song);
  return flatsFor(sheet.seq.filter((_, i) => sheet.weights[i] === 1), (song.meta.key || '').trim());
}
