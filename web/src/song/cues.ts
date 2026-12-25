// Part cues (W79, W80; DESIGN §4 "Part cues"): a performance note addressed
// to a part, "> Zang: 2e stem" or "> Toetsen: orgel". The text stays an
// ordinary note line, so older readers show it as a pencil note and the
// source keeps one format. Shared with internal/scat (testdata/cues).
import { familyOf, instOf, meets } from '../music/instruments.ts';
import { lanePart } from './lanes.ts';

/** Who sings: "lead", "2".."9" (the n-th voice), "all" (samen) or "name:<lower-case name>". */
export type Voice = string;
/** part: 'vocals', or the instrument family a sound cue is for ('keys', 'fretted', 'drums', …; M68: every instrument). */
export interface Cue { part: string; label: string; text: string; voices?: Voice[]; sound?: string }

const LEAD = /^(?:lead|leadzang|lead ?zang|lead ?vocals?|hoofdstem|1e(?: stem)?|1ste stem|eerste stem|stem 1|zang 1)$/;
const NTH: [RegExp, string][] = [
  [/^(?:2(?:e|de|nd)?(?: stem)?|stem 2|zang 2|tweede(?: stem)?|second(?: voice)?|harmonie|harmony)$/, '2'],
  [/^(?:3(?:e|de|rd)?(?: stem)?|stem 3|zang 3|derde(?: stem)?|third(?: voice)?)$/, '3'],
];
const ALL = /^(?:samen|allen|allemaal|iedereen|tutti|unisono|all|together|everyone)$/;
// A singer's name: one or two capitalised words ("Mila", "Anne-Fleur", "Jo de Vries" is too long by design).
const NAME = /^\p{Lu}[\p{L}'’-]{0,23}(?: \p{Lu}[\p{L}'’-]{0,23})?$/u;
const SINGER = /^zanger\s+\d{1,2}$/i;
const SPLIT = /\s*(?:\+|,|&|\/|\s(?:en|and)\s)\s*/i;
// When a part comes in (the Bezetting's Inzet writes "> Bas: valt in", M46): a
// pencil note addressed to the part, never a voice or a sound.
const ENTRY = /^(?:valt in|inzet|komt erbij|komt in|begint|enters?|comes? in|setzt ein|entre)$/i;
/** The words the Bezetting's Inzet writes after the part's label. */
export const ENTRY_WORDS = 'valt in';

/** The voice a role word names, or '' when it names none. */
function role(word: string): Voice {
  const w = word.trim().toLowerCase().replace(/\s+/g, ' ');
  if (LEAD.test(w)) return 'lead';
  for (const [re, n] of NTH) if (re.test(w)) return n;
  if (/^([4-9])(?:e|de|th)?(?: stem)?$/.test(w)) return w[0];
  return ALL.test(w) ? 'all' : '';
}

/** The voice a vocal part's own label names when the cue gives no text: Zang → lead, Zang 2 / Tweede stem → 2. */
function labelVoice(part: string): Voice {
  return role(part) || (instOf(part)?.id === 'backing' ? '2' : /\d/.test(part) ? part.replace(/\D+/g, '') : 'lead');
}

/** Read a note's text as a part cue; null leaves it a plain pencil note. */
export function partCue(note: string): Cue | null {
  const at = note.indexOf(':');
  if (at < 1) return null;
  const label = note.slice(0, at).trim(), text = note.slice(at + 1).trim();
  if (label.length > 30 || ENTRY.test(text)) return null;
  const part = lanePart(label);
  if (!part) return null;
  const family = /^zang \d+$/i.test(part) ? 'vocals' : familyOf(part);
  // A sound for a part (W80 keys; M68 every instrument): "> Toetsen: orgel", "> Gitaar: clean". At most two
  // words with the part's name (leader 25 Dec, "Hooguit twee woorden"): one word after it; a longer line
  // ("> Bas: alleen grondtonen", three words) stays a note. The keys keep W80's rule ("> Keys: warm pad").
  if (family && family !== 'vocals') return text && text.length <= 40 && (family === 'keys' || !/\s/.test(text)) ? { part: family, label: part, text, sound: text } : null;
  if (family !== 'vocals') return null;
  if (!text) return { part: 'vocals', label: part, text, voices: [labelVoice(part)] };
  const voices: Voice[] = [];
  for (const word of text.split(SPLIT)) {
    if (!word) continue;
    // A numbered singer ("zanger 1") is how the scat sheet writes a name back.
    const r = role(word) || (NAME.test(word.trim()) || SINGER.test(word.trim()) ? 'name:' + word.trim().toLowerCase().replace(/\s+/g, ' ') : '');
    if (!r) return null;
    if (!voices.includes(r)) voices.push(r);
  }
  return voices.length ? { part: 'vocals', label: part, text, voices } : null;
}

const NOTE_LINE = /^\s*(?:>(?!>)\s?(.*)|\{(?:c|comment|ci|comment_italic|cb|comment_box)\s*:\s*(.*?)\s*\})\s*$/i;
/** A source line that is a part cue (a note line whose text partCue reads); never a lane label. */
export function cueLine(line: string): Cue | null {
  const m = NOTE_LINE.exec(line);
  return m ? partCue((m[1] ?? m[2] ?? '').trim()) : null;
}

/**
 * The voices a member sings in a song: their parts (the Bezetting labels and
 * instruments, sheetParts().mine) and their name. Zang or Zang 1 is the lead,
 * Zang 2 or Tweede stem the second voice; any vocal part sings "samen".
 */
export function myVoices(parts: readonly string[], name = '', backing: readonly string[] = []): Set<Voice> {
  const out = new Set<Voice>();
  for (const p of parts) {
    const vocal = /^zang \d+$/i.test(p.trim()) || familyOf(p) === 'vocals';
    if (!vocal) continue;
    out.add('all');
    // A singer marked Backing in the Bezetting sings the second voice (leader 25 Dec, R2-13), whatever the label says.
    out.add(backing.includes(p) ? '2' : labelVoice(p.trim()));
  }
  const n = name.trim().toLowerCase();
  if (n) { out.add('name:' + n); out.add('name:' + n.split(/\s+/)[0]) }
  return out;
}

/** Is a line with these voices one the member sings? */
export const sings = (voices: readonly Voice[] | undefined, mine: ReadonlySet<Voice>) => !!voices?.some(v => mine.has(v));

/** Does the member play keys in this song (their parts, or their instrument when the song has none)? */
export const playsKeys = (parts: readonly string[], inst?: string) => parts.some(p => familyOf(p) === 'keys') || (!!inst && familyOf(inst) === 'keys');
/** Is a sound cue for one of the parts or instruments I play ("> Bas: clean" is the bassist's, not the guitarist's)? */
export const cueForMe = (cue: Cue, plays: readonly string[]) => cue.part !== 'vocals' && plays.some(p => !!p && meets(cue.label, p));
/** A cue line that stands for a whole part (a voice or the keys) and so is never a lane label above notation.
 *  "> Gitaar: riff A" or "> Bas: clean" above a staff stays the lane it always was. */
export const laneCue = (line: string) => { const c = cueLine(line); return !!c && (c.part === 'vocals' || c.part === 'keys') };

/** The key a personal sound is kept under: the band's word, case and spacing aside. */
export const soundKey = (sound: string) => sound.trim().toLowerCase().replace(/\s+/g, ' ');

/** A line the editor points out (M46): a cue written without its '>', or a cue naming nobody in the band. */
export interface CueLint { row: number; kind: 'marker' | 'name'; name?: string }

/**
 * Cue lines worth a hint: "Zang: 2e stem" without '>' reads as a sung line
 * (it gets scat syllables), and a name in a cue that is no member of the band
 * marks nobody's lines after a change of singer. laneRows: rows that are lane
 * labels (above a staff or grid; "Bas:" there is the lane, not a cue).
 * names: the band's members as they are called; empty skips the name check.
 */
export function cueLints(text: string, laneRows: ReadonlySet<number>, names: readonly string[]): CueLint[] {
  const known = new Set(names.flatMap(n => { const w = n.trim().toLowerCase().replace(/\s+/g, ' '); return w ? [w, w.split(' ')[0]] : [] }));
  const out: CueLint[] = [];
  text.split('\n').forEach((line, row) => {
    const t = line.trim();
    if (!t || laneRows.has(row)) return;
    const cue = cueLine(line);
    if (cue) {
      if (!known.size) return;
      for (const v of cue.voices ?? []) if (v.startsWith('name:') && !known.has(v.slice(5)) && !SINGER.test(v.slice(5))) {
        const typed = cue.text.split(SPLIT).find(w => w.trim().toLowerCase().replace(/\s+/g, ' ') === v.slice(5))?.trim() ?? v.slice(5);
        out.push({ row, kind: 'name', name: typed });
      }
      return;
    }
    if (/^(?:>|\{)/.test(t)) return;
    const bare = partCue(t);
    if (bare && bare.text) out.push({ row, kind: 'marker' });
  });
  return out;
}

/** Every cue line naming `from` names `to` instead (a role word or another name); other text is untouched. */
export function renameCueName(text: string, from: string, to: string): { text: string; lines: number } {
  const key = from.trim().toLowerCase().replace(/\s+/g, ' ');
  let lines = 0;
  const out = text.split('\n').map(line => {
    const cue = cueLine(line);
    if (!cue?.voices?.includes('name:' + key)) return line;
    const m = /^(\s*(?:>\s?|\{[a-z_]+\s*:\s*)[^:]*:\s*)(.*?)(\s*\}?\s*)$/i.exec(line);
    if (!m) return line;
    lines++;
    const words = m[2].split(/(\s*(?:\+|,|&|\/|\s(?:en|and)\s)\s*)/i);
    return m[1] + words.map((w, i) => i % 2 === 0 && w.trim().toLowerCase().replace(/\s+/g, ' ') === key ? to.trim() : w).join('') + m[3];
  });
  return { text: out.join('\n'), lines };
}
