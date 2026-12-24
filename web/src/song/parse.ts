// Song source (chords-over-lyrics with [Section] headers) -> structure.
// The text is the source of truth; this output is derived and disposable.

import { parseTuning } from '../music/tuning.ts';
import { drumRow, timingLine, laneSpec, laneRanges, lanePart, type Lane, type LaneWarning } from './lanes.ts';
import { bareToken, isChordLine, parseChord, tokenize } from './chord.ts';
import { partCue, type Voice } from './cues.ts';

export type Line =
  // voice: who sings a sung line, from the vocal cue above it ("> Zang: 2e stem", cues.ts); unset without one
  | { kind: 'pair'; chords: string; lyric: string; voice?: Voice[] } // chord line over lyric line, columns aligned
  | { kind: 'chords'; chords: string } // instrumental / chord-only line
  | { kind: 'lyric'; lyric: string; voice?: Voice[] } // lyric without chords
  | { kind: 'label'; text: string } // "Solo", "Riff x2" inside a section
  | { kind: 'tab'; text: string } // tablature staff line, kept verbatim
  | { kind: 'note'; text: string } // performance note: "> allemaal stil", "{c: phaser aan}" (band-only, like lyrics)
  | { kind: 'blank' };

/**
 * A section. `at` is its start time in a recording ("[Refrein @1:02]"), in
 * seconds; `reps` are the start times of later plays of the same section
 * ("[Refrein @1:02 @2:30]", for an Order: that repeats it).
 */
export interface Section { name: string; lines: Line[]; lanes?: Lane[]; hiddenParts?: string[]; at?: number; reps?: number[]; kant?: string; remark?: string }

/**
 * A kanttekening (margin note) on a run of lines of one section: a brace in
 * the margin spans `from`..`to` (the same line for a single line) and the
 * note stands beside it. `row` is the source row of its ">>" line, `end` the
 * row of a closing ">> }"; `run` marks one written as ">> text {" … ">> }".
 */
export interface Kant { text: string; from: Line; to: Line; row: number; end?: number; run?: boolean }

/**
 * Margin notes (kanttekeningen), DESIGN §4: a ">> text" line right under a
 * section header belongs to the whole section (Section.kant), one right under
 * any other line to that line; ">> text {" opens a run that starts at the next
 * line and ends at a ">> }" line (or the section's end). Every line a note
 * covers maps to it here, so a section split over columns still knows its
 * braces. Band-only, like lyrics and "> notes".
 */
export const kantsOn = new WeakMap<Line, Kant[]>();
/** The kanttekeningen of a section's lines, each once, in order of their first line. */
export function sectionKants(lines: Line[]): Kant[] {
  const out: Kant[] = [];
  for (const l of lines) for (const k of kantsOn.get(l) ?? []) if (!out.includes(k)) out.push(k);
  return out;
}
/** The source row of a section's ">> text" line (its whole-section note), when it has one. */
export const kantRowOf = new WeakMap<Section, number>();

/** A grip from the metadata table, e.g. "C#m  x46654". Frets low E..high e, -1 = muted. */
export interface GripDef { name: string; frets: number[] }
/**
 * A versiering suggested for a chord in this song: an extra note on string
 * `s` (0 = low E .. 5 = high e) at fret `f`, played as a hammer-on or
 * pull-off on top of the chord's grip. Written in the grip table after a
 * "+": "Am  x02210  + B3" or, without frets, "Am  + B3 G0" (DESIGN §4).
 */
export interface OrnNote { s: number; f: number }

/**
 * Source row (0-based, in the text split at newlines) of each line the
 * parser made, for edits that go back to the text (moving a chord on the
 * sheet). Kept out of the Line objects so parsed structures stay comparable.
 */
export const rowOf = new WeakMap<Line, number>();
/** Source row (0-based) of a section's header line, for sections that have one. */
export const headRow = new WeakMap<Section, number>();
/** A copy of a section (other lines, another name) keeps the header row of the one it came from. */
export function sameHead<T extends Section>(from: Section, to: T): T { const r = headRow.get(from); if (r !== undefined) headRow.set(to, r); return to }

export interface Song {
  laneWarnings?: LaneWarning[];
  title: string;
  artist: string;
  meta: Record<string, string>; // lower-cased keys: key, capo, tempo, tuning, order, ...
  grips: GripDef[];
  sections: Section[];
  order: string[]; // from "Order:", section names in play order
  chords: string[]; // distinct chord symbols in order of first use
  warnings: string[];
  /** Versieringen suggested per chord name ("Am  + B3"); only when the song has any. */
  orn?: Record<string, OrnNote[]>;
  /** Labels after a link ("Link: https://… · live"), by URL; only when a link has one. */
  linkLabels?: Record<string, string>;
}

/**
 * Known metadata fields: canonical key, accepted names (lower case; Dutch and
 * English), and what the editor says about them. Unknown keys are kept in meta
 * but get a warning, so nothing typed silently disappears.
 */
export interface Field { key: string; names: string[]; label: string; hint: string; example: string; multi?: boolean }
export const FIELDS: Field[] = [
  { key: 'title', names: ['title', 'titel'], label: 'Titel', hint: 'Bovenaan het blad.', example: 'Zomerregen' },
  { key: 'artist', names: ['artist', 'artiest', 'band', 'uitvoerder'], label: 'Artiest', hint: 'Onder de titel.', example: 'De Testband' },
  { key: 'key', names: ['key', 'toonsoort', 'toon'], label: 'Toonsoort', hint: 'Bepaalt ♯ of ♭ bij transponeren.', example: 'Am' },
  { key: 'capo', names: ['capo'], label: 'Capo', hint: 'Fret van de capo; 0 = geen.', example: '2' },
  { key: 'tuning', names: ['tuning', 'stemming'], label: 'Stemming', hint: 'Bv. Drop D, DADGAD, Open G, Eb, of zes noten (D A D G B E). Grepen passen zich aan.', example: 'Drop D' },
  { key: 'tempo', names: ['tempo', 'bpm'], label: 'Tempo', hint: 'Slagen per minuut, eventueel met onderverdeling (120 achtsten of 120 triolen).', example: '92' },
  { key: 'time', names: ['time', 'maat', 'maatsoort', 'time signature', 'meter'], label: 'Maat', hint: 'Maatsoort, eventueel met accenten (7/8 3+2+2).', example: '4/4' },
  { key: 'duration', names: ['duration', 'duur', 'length', 'lengte', 'tijd'], label: 'Duur', hint: 'm:ss; het podium bladert hiermee automatisch.', example: '3:45' },
  { key: 'vocal parts', names: ['vocal parts'], label: 'Zangsecties', hint: 'Secties met geïmporteerde zangregels.', example: 'A, B, Break' },
  { key: 'word times', names: ['word times'], label: 'Woordtijden', hint: 'Automatische woordposities en milliseconden per zangregel.', example: '-' },
  { key: 'tempo map', names: ['tempo map'], label: 'Tempowissels', hint: 'Geschatte tempi uit de opname, met begintijden.', example: '0:00=92 1:15=115' },
  { key: 'line times', names: ['line times'], label: 'Zangtijden', hint: 'Start in seconden per geïmporteerde zangregel, in speelvolgorde.', example: '4 8.5 12' },
  { key: 'order', names: ['order', 'volgorde'], label: 'Volgorde', hint: 'Secties in speelvolgorde, met komma’s.', example: 'Intro, Couplet 1, Refrein, Couplet 2, Refrein' },
  { key: 'notes', names: ['notes', 'note', 'notities', 'notitie', 'opmerking', 'opmerkingen', 'let op'], label: 'Notities', hint: 'Op het blad onder de titel. Meerdere regels mag.', example: 'Refrein laatste keer a capella', multi: true },
  { key: 'chord source', names: ['chord source'], label: 'Akkoordbron', hint: 'Bron en licentie van het akkoordschema.', example: 'Eigen arrangement' },
  { key: 'credits', names: ['credits', 'writer', 'writers', 'composer', 'componist', 'tekst', 'muziek', 'auteur', 'schrijver'], label: 'Credits', hint: 'Tekst/muziek; klein onder de titel.', example: 'Anna & Bas' },
  { key: 'status', names: ['status', 'stand'], label: 'Status', hint: 'Uitzoeken, Suggestie, Oefenen of Klaar; gelijk aan de status bovenaan (niet op het blad).', example: 'Oefenen' },
  { key: 'cover', names: ['cover','hoes'], label: 'Hoes', hint: 'Link naar de hoes in het Cover Art Archive.', example:'https://coverartarchive.org/release/…/front' },
  { key: 'link', names: ['link', 'links', 'url', 'youtube', 'spotify', 'deezer', 'luister', 'listen'], label: 'Link', hint: 'Opname om mee te spelen of te openen (alleen in de app, niet op papier). Een korte naam mag erachter: “· live”.', example: 'https://music.youtube.com/watch?v=… · live', multi: true },
  { key: 'isrc', names: ['isrc'], label: 'ISRC', hint: 'Code van de opname; zoekt andere diensten zonder op titel te zoeken (niet op papier).', example: 'NLA1X2600001' },
  { key: 'musicbrainz', names: ['musicbrainz', 'mbid'], label: 'MusicBrainz', hint: 'Code van de opname in MusicBrainz (niet op papier).', example: '0f0e…-…' },
  { key: 'layout', names: ['opmaak', 'layout'], label: 'Opmaak', hint: 'Eigen opmaak van het blad: pagina\'s, kolommen, tekst (ook de akkoordnamen) en akkoorden (de greepdiagrammen: grootte of uit). Zonder deze regel past het blad zichzelf in.', example: "1 pagina · akkoorden 70%" },
  { key: 'sources', names: ['bronnen', 'sources'], label: 'Bronnen', hint: '“geen”: nooit opzoeken bij muziekdiensten, bijvoorbeeld voor een eigen nummer.', example: 'geen' },
];
// "https://… · live": a link with a short name after it.
const LABELLED = /^(https?:\/\/\S+)\s+·\s+(\S.{0,39})$/;
/** A Link: value -> URL and optional label. */
export function linkParts(value: string): { url: string; label: string } {
  const v = value.trim(), m = LABELLED.exec(v);
  return m ? { url: m[1], label: m[2].trim() } : { url: v, label: '' };
}
const ALIAS = new Map(FIELDS.flatMap(f => f.names.map(n => [n, f] as const)));

const HEADER_RE = /^\s*\[([^\]]{1,60})\](?:\s+([^[\]]*?))?\s*$/;
/**
 * A section header line: "[Refrein]", or with a short comment after it
 * ("[Refrein] fuzz aan", Section.remark). Not a header: "[Am] words" (an
 * inline ChordPro chord) or a header followed by chords ("[Intro] Am G").
 */
export function headerLine(l: string): { raw: string; remark: string } | null {
  const m = HEADER_RE.exec(l);
  if (!m) return null;
  const remark = (m[2] ?? '').trim();
  if (remark && (parseChord(m[1].trim()) || isChordLine(remark))) return null;
  return { raw: m[1], remark };
}
/** Whether a line is a bracketed section header (with or without a comment). */
export const isHeaderLine = (l: string) => !!headerLine(l);
const HEADER = { test: isHeaderLine, exec: (l: string): [string, string, string] | null => { const h = headerLine(l); return h ? [l, h.raw, h.remark] : null } };
// Start times on a header: "Refrein @1:02", "Solo @62s", "Intro @0:00.5 @2:10".
const TIMES = /^(.*?)\s*((?:@\s*\d{1,4}(?::\d{1,2}){0,2}(?:\.\d+)?s?\s*)+)$/;

/** "1:02" / "1:02.5" / "62s" / "62" / "1:02:03" -> seconds, or null. */
export function parseClock(s: string): number | null {
  const m = /^\s*(\d{1,4}(?::\d{1,2}){0,2}(?:\.\d+)?)s?\s*$/.exec(s);
  if (!m) return null;
  const parts = m[1].split(':'), last = parseFloat(parts.pop()!);
  if (parts.length && last >= 60) return null;
  return parts.reduce((a, p) => (a + +p) * 60, 0) + last;
}
/** Seconds -> "1:02" (tenths only when they matter: "1:02.5"). */
export function fmtClock(t: number): string {
  const d = Math.round(Math.max(0, t) * 10), m = Math.floor(d / 600), s = (d % 600) / 10;
  return `${m}:${s < 10 ? '0' : ''}${s % 1 ? s.toFixed(1) : s}`;
}
/** Header text -> section name and start times: "Refrein @1:02" -> ["Refrein", [62]]. */
export function headerName(raw: string): { name: string; times: number[] } {
  const m = TIMES.exec(raw);
  if (!m || !m[1].trim()) return { name: raw.trim(), times: [] };
  const times = m[2].split('@').slice(1).map(x => parseClock(x));
  return times.every(t => t !== null) ? { name: m[1].trim(), times: times as number[] } : { name: raw.trim(), times: [] };
}
const KV = /^\s*([A-Za-z][A-Za-z ]{0,19}?)\s*:\s*(.*?)\s*$/;
// A grip table line: "C#m  x46654", optionally followed by versieringen ("+ B3 G0");
// or versieringen alone, on whatever grip the song uses ("Am  + B3").
const ORN_NOTES = '\\+\\s*[EADGBe]\\d{1,2}(?:[\\s,]+[EADGBe]\\d{1,2})*';
export const GRIP = new RegExp(`^\\s*(\\S+)\\s*[=:]?\\s+([x\\dX]{6}|(?:(?:x|X|\\d{1,2})[\\s-]){5}(?:x|X|\\d{1,2}))(?:\\s+(${ORN_NOTES}))?\\s*$`);
export const ORN_LINE = new RegExp(`^\\s*(\\S+)\\s*[=:]?\\s+(${ORN_NOTES})\\s*$`);
/** The most versieringen one chord carries in a song; more in the text are ignored. */
export const ORN_MAX = 2;
/** Guitar strings as the versiering notes name them, low to high. */
export const ORN_STRINGS = ['E', 'A', 'D', 'G', 'B', 'e'];
/** "+ B3, G0" -> [{s:4,f:3},{s:3,f:0}] */
export function ornNotes(s: string): OrnNote[] {
  const out: OrnNote[] = [];
  for (const m of s.matchAll(/([EADGBe])(\d{1,2})/g)) {
    const n = { s: ORN_STRINGS.indexOf(m[1]), f: +m[2] };
    if (n.f <= 22 && !out.some(o => o.s === n.s && o.f === n.f)) out.push(n);
  }
  return out;
}
/** [{s:4,f:3}] -> "B3" */
export const ornToken = (n: OrnNote) => ORN_STRINGS[n.s] + n.f;
// Section headers without brackets ("Verse 1:", "Chorus"), only used when a file has no [headers].
const BARE_HEADER = /^\s*((?:intro|verse|couplet|pre-?chorus|chorus|refrein|bridge|brug|outro|solo|instrumental|interlude|break|coda|end(?:ing)?)(?:\s+\d+)?)\s*:?\s*$/i;
// Staff line body: dashes (also typed as em or en dashes), frets, techniques,
// bars and repeat marks.
const BODY = "[-\u2014\u2013\\dhpbrstxX\\/\\\\~|().=*^<>: ]";
const TAB = new RegExp(`^\\s*[a-gA-G][#b]?\\s*\\|${BODY}{3,}$`);
// Looser forms count only in a run of at least four staff-like lines (a lone
// line that only looks like a tab is never a staff): a name and spaces before
// the dashes ("e  --3--"), or no name at all ("|---3---|", "||--3--").
const TAB_LOOSE = new RegExp(`^\\s*[a-gA-G][#b]?\\s+[-\u2014\u2013]${BODY}{2,}$`);
const TAB_BARE = new RegExp(`^\\s*(?:\\|{1,2}:?|[-\u2014\u2013])${BODY}{2,}$`);
// Palm mute marks directly above or below a staff: "PM----  P.M.---|".
const TAB_ANNOT = /^\s*(?:(?:P\.?\s?M\.?|let ring)[-.\s|]*)+$/i;
/** A tablature staff line ("e|--3--0--|"), on its own. */
export const isTabLine = (l: string) => TAB.test(l) || drumRow.test(l);
const dashy = (l: string) => {
  const b = l.replace(/^\s*[a-gA-G]?[#b]?\s*/, '').replace(/\s/g, '');
  const d = (b.match(/[-\u2014\u2013=]/g) || []).length;
  return d >= 3 && d >= b.length * 0.4;
};
/**
 * Which source lines are tablature: 1 a staff line, 2 a palm-mute line beside
 * a staff, 0 anything else. Named lines ("e|--3--") always count, as before;
 * nameless and spaced forms only in a run of four or more.
 */
export function tabRows(lines: string[]): number[] {
  const loose = (l: string) => (TAB_LOOSE.test(l) || TAB_BARE.test(l)) && dashy(l);
  const out = lines.map(l => (isTabLine(l) ? 1 : 0));
  for (let i = 0; i < lines.length;) {
    if (!TAB.test(lines[i]) && !loose(lines[i])) { i++; continue }
    let j = i;
    while (j < lines.length && (TAB.test(lines[j]) || loose(lines[j]))) j++;
    const prev=lines[i-1]?.split(':')[0];
    const short=prev && lines[i-1].includes(':') && lanePart(prev) && laneSpec(prev)?.count===j-i;
    if (j - i >= 4 || short) for (let k = i; k < j; k++) out[k] = 1;
    i = j;
  }
  for (let i = 0; i < lines.length; i++)
    if (!out[i] && (TAB_ANNOT.test(lines[i]) || timingLine(lines[i])) && lines[i].trim() && (out[i - 1] === 1 || out[i + 1] === 1)) out[i] = 2;
  return out;
}
/** Leading string name of a staff line and where its body starts ("e |--" -> e, 2). */
export function tabPrefix(l: string): { name: string; body: number } {
  const drum = drumRow.exec(l);
  if (drum) return { name: drum[1], body: l.indexOf("|") };
  const m = /^\s*([a-gA-G][#b]?)\s*(?=[|\-\u2014\u2013])/.exec(l);
  if (m) return { name: m[1], body: m[0].length };
  return { name: '', body: /^\s*/.exec(l)![0].length };
}
// Performance notes, the things a band pencils in: "> ..." or ChordPro {c: ...} / {comment: ...}.
const NOTE = /^\s*(?:>\s?(.*)|\{(?:c|comment|ci|comment_italic|cb|comment_box)\s*:\s*(.*?)\s*\})\s*$/i;
// A margin note: ">> ..." (or ChordPro {c: >> ...}), anchored to the line above it;
// ">> text {" opens a run of lines, ">> }" closes it.
export const KANT = /^\s*(?:>>\s?(.*?)|\{(?:c|comment|ci|comment_italic|cb|comment_box)\s*:\s*>>\s?(.*?)\s*\})\s*$/i;
const RULE = /^[\s\-=_*~#.]+$/;
const LABEL = /^\s*(?:solo|intro|outro|riff|bridge|instrumental|interlude|break|coda|fill|tag|ending|refrein|couplet|tussenspel|herhaal|repeat)\b[^a-z]*$/i;

function addOrn(song: Song, name: string, notes: string) {
  const add = ornNotes(notes);
  if (!add.length) return;
  const have = ((song.orn ??= {})[name] ??= []);
  // A chord carries at most ORN_MAX versieringen: "this is the chord, and you can play with it this way".
  for (const n of add) if (have.length < ORN_MAX && !have.some(o => o.s === n.s && o.f === n.f)) have.push(n);
}

function gripFrets(s: string): number[] | null {
  const parts = /\s|-/.test(s.trim()) ? s.trim().split(/[\s-]+/) : [...s];
  if (parts.length !== 6) return null;
  const f = parts.map(p => (/^x$/i.test(p) ? -1 : Number(p)));
  return f.every(n => n === -1 || (n >= 0 && n <= 24)) ? f : null;
}

/** "Hotel California chords by Eagles" / "Eagles - Hotel California" -> [title, artist] */
function splitTitle(line: string): [string, string] {
  const t = line.trim();
  let m = /^(.*?)\s+(?:chords|tab|tabs|akkoorden)?\s*(?:by|door|van)\s+(.+)$/i.exec(t);
  if (m) return [m[1].trim(), m[2].trim()];
  m = /^(.*?)\s+[-–—]\s+(.+)$/.exec(t); // chord-site exports and our filenames: Artist - Title
  if (m) return [m[2].trim(), m[1].trim()];
  return [t, ''];
}

/** Index of the first line after the metadata block (before the first section header). */
export function metaEnd(lines: string[], parts: readonly string[] = []): number {
  const bracketed = lines.some(l => HEADER.test(l));
  let first = lines.findIndex(l => (bracketed ? HEADER : BARE_HEADER).test(l));
  if (first < 0) {
    first = 0;
    while (first < lines.length && (lines[first].trim() === '' || KV.test(lines[first]) || ORN_LINE.test(lines[first]))) first++;
  }
  if (first && !bracketed && first < lines.length && (isTabLine(lines[first]) || (lines[first].includes('|') && isChordLine(lines[first])))) {
    let i = first-1;
    while (i >= 0 && !lines[i].trim()) i--;
    if (i>=0 && lines[i].includes(':') && lanePart(lines[i].split(':')[0],parts)) return i;
  }
  return first;
}

export function parseSong(src: string, parts: readonly string[]=[]): Song {
  const lines = src.replace(/\r\n?/g, '\n').replace(/\t/g, '    ').split('\n').map(l => l.replace(/\s+$/, ''));
  const song: Song = { title: '', artist: '', meta: {}, grips: [], sections: [], order: [], chords: [], warnings: [] };

  // Metadata: everything before the first [Section]. Without headers, only
  // leading "Key: value" lines are metadata and the rest is one section.
  const bracketed = lines.some(l => HEADER.test(l));
  const isHeader = (l: string) => (bracketed ? HEADER : BARE_HEADER).exec(l);
  const first = metaEnd(lines,parts);
  const free: string[] = [];
  // meta.link holds the URLs only; a label goes to linkLabels.
  const link = (raw: string) => {
    const { url, label } = linkParts(raw);
    if (label) (song.linkLabels ??= {})[url] = label;
    return url;
  };
  for (const l of lines.slice(0, first)) {
    if (!l.trim() || RULE.test(l)) continue;
    const g = GRIP.exec(l);
    if (g && parseChord(g[1])) {
      const frets = gripFrets(g[2]);
      if (frets) { song.grips.push({ name: g[1], frets }); if (g[3]) addOrn(song, g[1], g[3]); continue }
    }
    const o = ORN_LINE.exec(l);
    if (o && parseChord(o[1])) { addOrn(song, o[1], o[2]); continue }
    const kv = KV.exec(l);
    if (kv && !/^https?$/i.test(kv[1])) {
      const name = kv[1].trim().toLowerCase().replace(/\s+/g, ' '), f = ALIAS.get(name), k = f?.key ?? name;
      if (!f) song.warnings.push(`Onbekend veld “${kv[1].trim()}” (staat niet op het blad)`);
      const v = k === 'link' ? link(kv[2]) : kv[2];
      song.meta[k] = f?.multi && song.meta[k] ? song.meta[k] + '\n' + v : v;
      continue;
    }
    if (/^\s*https?:\/\/\S+\s*$/.test(l) || LABELLED.test(l.trim())) { const v = link(l); song.meta.link = song.meta.link ? song.meta.link + '\n' + v : v; continue }
    free.push(l.trim());
  }
  const [t, a] = free.length ? splitTitle(free[0]) : ['', ''];
  song.title = song.meta.title ?? t;
  song.artist = song.meta.artist ?? a;
  if (song.meta.order) song.order = song.meta.order.split(',').map(s => s.trim()).filter(Boolean);

  // Sections.
  let cur: Section | null = null;
  const open: Kant[] = []; // runs of kanttekeningen still open ("{" without its "}")
  const body = lines.slice(first), tabs = tabRows(body);
  const warnings:LaneWarning[]=[];
  const ranges = laneRanges(body,tabs,l=>!!isHeader(l),parts,warnings,song.meta.tuning?parseTuning(song.meta.tuning):null);
  if(warnings.length)song.laneWarnings=warnings.map(w=>({...w,row:w.row+first}));
  const labels = new Map(ranges.map(l=>[l.row,l]));
  let lane: Lane | undefined;
  let voice: Voice[] | undefined; // the last vocal cue of this section
  for (let i = 0; i < body.length; i++) {
    const l = body[i];
    const h = isHeader(l);
    if (lane && i+first>=lane.end) lane=undefined;
    if (h) {
      const { name, times } = headerName(h[1]);
      cur = { name, lines: [] };
      if (h[2]) cur.remark = h[2];
      open.length = 0;
      voice = undefined;
      headRow.set(cur, first + i);
      if (times.length) { cur.at = times[0]; if (times.length > 1) cur.reps = times.slice(1) }
      song.sections.push(cur); continue;
    }
    if (!cur) { cur = { name: '', lines: [] }; song.sections.push(cur) }
    if (!l.trim()) {
      const blank:Line={kind:'blank'};
      cur.lines.push(blank);lane?.lines.push(blank);continue;
    }
    const kt = KANT.exec(l);
    if (kt) {
      const text = (kt[1] ?? kt[2] ?? '').trim();
      if (text === '}') { // closes the last open run
        const k = open.pop();
        if (k) k.end = first + i;
        continue;
      }
      if (/\{$/.test(text)) { // opens a run from the next line
        const t = text.slice(0, -1).trim();
        if (t) open.push({ text: t, row: first + i, run: true } as Kant);
        continue;
      }
      let anchor: Line | undefined;
      for (let j = cur.lines.length - 1; j >= 0 && !anchor; j--) if (cur.lines[j].kind !== 'blank') anchor = cur.lines[j];
      if (!text) continue;
      if (anchor) {
        const on = kantsOn.get(anchor) ?? [], same = on.find(k => k.from === anchor && k.to === anchor && k.end === undefined);
        if (same) same.text += ' · ' + text; else kantsOn.set(anchor, [...on, { text, from: anchor, to: anchor, row: first + i }]);
      } else {
        cur.kant = (cur.kant ? cur.kant + ' · ' : '') + text;
        if (!kantRowOf.has(cur)) kantRowOf.set(cur, first + i);
      }
      continue;
    }
    const nt = NOTE.exec(l);
    // Every line a run covers points to it (the first line it meets is its start).
    const cover = (ln: Line) => { for (const k of open) { if (!k.from) k.from = ln; k.to = ln; kantsOn.set(ln, [...(kantsOn.get(ln) ?? []), k]) } };
    const at = (ln: Line) => { rowOf.set(ln, first + i); cover(ln); cur!.lines.push(ln); lane?.lines.push(ln) };
    const label = labels.get(i);
    if (label) {
      const previous=cur.lines.at(-1), stacked=cur.lanes?.at(-1);
      const anchor=stacked?.end===first+i ? stacked.anchor :
        previous&&(previous.kind==='chords'||previous.kind==='pair') ? rowOf.get(previous) : undefined;
      lane = {...label,row:first+i,end:first+label.end,lines:[]};
      if(anchor!==undefined)lane.anchor=anchor;
      if(label.definitionRow!==undefined)lane.definitionRow=first+label.definitionRow;
      (cur.lanes ??= []).push(lane);
      at({kind:'label',text:l.trim()}); continue;
    }
    if (nt) {
      const text = (nt[1] ?? nt[2] ?? '').trim(), cue = partCue(text);
      if (cue?.voices) voice = cue.voices;
      at({ kind: 'note', text }); continue;
    }
    if (tabs[i]) { at({ kind: 'tab', text: l }); continue }
    if (isChordLine(l)) {
      const next = body[i + 1];
      if (!lane && !labels.has(i+1) && next !== undefined && next.trim() && !isHeader(next) && !isChordLine(next) && !LABEL.test(next) && !tabs[i + 1] && !NOTE.test(next)) {
        const ln: Line = { kind: 'pair', chords: l, lyric: next, ...(voice ? { voice } : {}) };
        rowOf.set(ln, first + i); cover(ln);
        cur.lines.push(ln);
        i++;
      } else at({kind:'chords', chords:l});
      continue;
    }
    if (lane) { at({ kind:'note', text:l }); continue }
    at(LABEL.test(l) ? { kind: 'label', text: l.trim() } : { kind: 'lyric', lyric: l, ...(voice ? { voice } : {}) });
  }

  // Tidy blanks: none at section edges, at most one in a row.
  for (const s of song.sections) {
    const out: Line[] = [];
    for (const ln of s.lines) {
      if (ln.kind === 'blank' && (!out.length || out[out.length - 1].kind === 'blank')) continue;
      out.push(ln);
    }
    while (out.length && out[out.length - 1].kind === 'blank') out.pop();
    s.lines = out;
  }
  song.sections = song.sections.filter(s => s.lines.length || s.name || s.kant);

  // Distinct chords, in order of first use.
  const seen = new Set<string>();
  for (const s of song.sections)
    for (const ln of s.lines)
      if (ln.kind === 'pair' || ln.kind === 'chords')
        for (const tk of tokenize(ln.chords)) {
          const sym = bareToken(tk.text).replace(/^\((.*)\)$/, '$1');
          if (tk.chord && !seen.has(sym)) { seen.add(sym); song.chords.push(sym) }
        }

  for (const name of song.order)
    if (!song.sections.some(s => s.name.toLowerCase() === name.toLowerCase()))
      song.warnings.push(`Order: onbekende sectie “${name}”`);
  if (song.order.length) {
    const inOrder = new Set(song.order.map(n => n.toLowerCase()));
    const left = song.sections.filter(s => s.name && !inOrder.has(s.name.toLowerCase())).map(s => s.name);
    if (left.length) song.warnings.push(`Niet in Order (wordt niet getoond): ${[...new Set(left)].join(', ')}`);
  }
  if (!song.sections.length) song.warnings.push('Geen secties gevonden');
  return song;
}

/** Sections in play order: "Order:" when given, else as written. */
export function arranged(song: Song): Section[] {
  if (!song.order.length) return song.sections;
  const byName = new Map(song.sections.map(s => [s.name.toLowerCase(), s]));
  return song.order.map(n => byName.get(n.toLowerCase())).filter((s): s is Section => !!s);
}

/** What each source line is, for editor highlighting. Mirrors parseSong's rules. */
export type LineKind = { kind: 'kv'; key: string; known: boolean } | { kind: 'grip' | 'header' | 'chord' | 'tab' | 'text' | 'blank' | 'link' | 'note'; key?: undefined; known?: undefined };
export function lineKinds(src: string): LineKind[] {
  const lines = src.replace(/\r\n?/g, '\n').split('\n');
  const bracketed = lines.some(l => HEADER.test(l));
  const isHeader = (l: string) => (bracketed ? HEADER : BARE_HEADER).test(l);
  const first = metaEnd(lines);
  const tabs = tabRows(lines.map(l => l.replace(/\t/g, '    ').replace(/\s+$/, '')));
  return lines.map((l, i): LineKind => {
    if (!l.trim()) return { kind: 'blank' };
    if (i < first) {
      const g = GRIP.exec(l);
      if (g && parseChord(g[1]) && gripFrets(g[2])) return { kind: 'grip' };
      const o = ORN_LINE.exec(l);
      if (o && parseChord(o[1])) return { kind: 'grip' };
      if (/^\s*https?:\/\/\S+\s*$/.test(l) || LABELLED.test(l.trim())) return { kind: 'link' };
      const kv = KV.exec(l);
      if (kv && !/^https?$/i.test(kv[1])) { const k = kv[1].trim().toLowerCase().replace(/\s+/g, ' '); return { kind: 'kv', key: kv[1], known: ALIAS.has(k) } }
      return { kind: 'text' };
    }
    if (isHeader(l)) return { kind: 'header' };
    if (NOTE.test(l)) return { kind: 'note' };
    if (tabs[i]) return { kind: 'tab' };
    if (isChordLine(l)) return { kind: 'chord' };
    return { kind: 'text' };
  });
}
/** Name of the section a line belongs to ("" before the first header). */
export function sectionAt(src: string, line: number): string {
  const lines = src.split('\n');
  for (let i = Math.min(line, lines.length - 1); i >= 0; i--) { const h = HEADER.exec(lines[i]); if (h) return headerName(h[1]).name }
  return '';
}
