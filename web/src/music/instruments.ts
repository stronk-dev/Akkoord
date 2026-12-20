// The one list of instruments (J57, Instruments I1; notes on the families in
// docs/UX.md §4aw). Every place that names an instrument reads it from
// instruments.json: the grip instrument (instrument.ts), the song Bezetting,
// the line-up roles, the Muzikantkaart, the prikbord, the invallerlijst, the
// jam, the needs, the role icons, the stage plot and Partijen "Zonder mij".
// internal/instruments applies the same rules on the server; both run
// testdata/instruments/cases.json, so they cannot drift.
//
// Words are matched, never guessed from letters: an exact word (the word,
// part word, Dutch name or a synonym), then the longest run of words in a
// phrase ("Tweede stem hoog"), then a known word at the end of a compound
// ("jazzgitaar"). A word that matches nothing stays as it was typed.
import data from './instruments.json' with { type: 'json' };

export type Family = 'vocals' | 'fretted' | 'keys' | 'drums' | 'wind' | 'bowed' | 'electronic';
export interface Inst {
  id: string; word: string; part?: string; name: string; family: Family;
  pitched: boolean; chordal: boolean; written?: 'Bb' | 'Eb' | 'F' | 'ask'; octave?: number;
  strings?: number[]; grip?: boolean; covers?: string; synonyms: string[]; also?: string[];
}
export const INSTS: readonly Inst[] = data.instruments as Inst[];
export const FAMILIES: readonly Family[] = data.families.map(f => f.id as Family);
/** A word that names a whole family ("blazers", "strijkers"). */
export const FAMILY_WORDS: Readonly<Record<Family, readonly string[]>> = Object.fromEntries(data.families.map(f => [f.id, f.words])) as any;

/** Lower case, one space between words, without punctuation other than - and '. */
export function normWord(s: string): string {
  return s.toLowerCase().replace(/[^\p{L}\p{N}\-'’ ]+/gu, ' ').replace(/’/g, "'").split(/\s+/).filter(Boolean).join(' ');
}

type Hit = { inst: Inst; family?: undefined } | { inst?: undefined; family: Family };
/** CANON: the words that are the instrument (a role typed so becomes its word); INDEX adds the kinds of it ("also"). */
const CANON = new Map<string, Hit>(), INDEX = new Map<string, Hit>();
for (const f of data.families) for (const w of f.words) CANON.set(normWord(w), { family: f.id as Family });
for (const i of INSTS) for (const w of [i.word, i.part, i.name, i.id, ...i.synonyms]) if (w && !CANON.has(normWord(w))) CANON.set(normWord(w), { inst: i });
for (const [k, h] of CANON) INDEX.set(k, h);
for (const i of INSTS) for (const w of i.also ?? []) if (!INDEX.has(normWord(w))) INDEX.set(normWord(w), { inst: i });
const SUFFIXES = [...INDEX.keys()].filter(k => k.length >= 4 && !k.includes(' ')).sort((a, b) => b.length - a.length);

export const byId = (id?: string | null): Inst | undefined => INSTS.find(i => i.id === id);

/** The exact word: the word, part word, name, id or a synonym (any case). */
export function exact(s: string): Hit | undefined {
  return CANON.get(normWord(s));
}
/** What a role, part label or typed instrument names: an exact word, the longest run of words, else a compound's ending. */
export function classify(s: string): Hit | undefined {
  const n = normWord(s);
  if (!n) return undefined;
  const hit = INDEX.get(n);
  if (hit) return hit;
  const w = n.split(' ');
  for (let len = w.length - 1; len >= 1; len--)
    for (let i = 0; i + len <= w.length; i++) {
      const h = INDEX.get(w.slice(i, i + len).join(' '));
      if (h) return h;
    }
  for (const t of w) {
    const k = SUFFIXES.find(k => t.length > k.length && t.endsWith(k));
    if (k) return INDEX.get(k);
  }
  return undefined;
}
/** The instrument a text names (classify), or undefined for a family word or nothing. */
export const instOf = (s: string): Inst | undefined => classify(s)?.inst;
/** The family a text names: its instrument's, or the family word's. */
export function familyOf(s: string): Family | undefined {
  const h = classify(s);
  return h?.inst?.family ?? h?.family;
}

/** The word a stored instrument is kept as ("Bassist" → basgitaar); a word that matches nothing comes back in lower case, one space between words. */
export function wordOf(s: string): string {
  const h = exact(s);
  return h?.inst ? h.inst.word : lowerFields(s);
}
const lowerFields = (s: string) => s.toLowerCase().split(/\s+/).filter(Boolean).join(' ');
/** The word a role (a part of the line-up) is kept as: the part word ("Bassist" → bas); a family word or unknown word in lower case. */
export function partWord(s: string): string {
  const h = exact(s);
  return h?.inst ? (h.inst.part ?? h.inst.word) : lowerFields(s);
}
/** Is the text a word of the list (an instrument, a kind of one or a family)? */
export const known = (s: string) => INDEX.has(normWord(s));

/** The instruments a is part of (its covers chain, itself first). */
function chain(i: Inst): Inst[] {
  const out = [i];
  for (let c = byId(i.covers); c && !out.includes(c); c = byId(c.covers)) out.push(c);
  return out;
}
/** Does a player of one meet the other (a part and an instrument, either way round)?
 *  The same instrument, one that also plays the other (contrabas plays bas,
 *  piano plays toetsen, tweede stem plays zang), or a family word and an
 *  instrument of that family ("blazers" and trompet). */
export function meets(a: string, b: string): boolean {
  const x = classify(a), y = classify(b);
  if (!x || !y) return !!normWord(a) && normWord(a) === normWord(b);
  if (x.inst && y.inst) return chain(x.inst).includes(y.inst) || chain(y.inst).includes(x.inst);
  const fx = x.inst?.family ?? x.family, fy = y.inst?.family ?? y.family;
  return fx === fy;
}
/** The words of the list a part asks for ("bas": basgitaar, 5-snarige bas, 6-snarige bas, contrabas). */
export function wordsFor(part: string): string[] {
  return classify(part) ? INSTS.filter(i => meets(part, i.word)).map(i => i.word) : [];
}

/** Semitones from the sound to what the player reads (B♭ +2, E♭ +9, F +7); 0 for concert or not known. */
export const writtenSemis = (i: Inst) => ({ Bb: 2, Eb: 9, F: 7 } as Record<string, number>)[i.written ?? ''] ?? 0;
/** The grip-library instrument for it (music/instrument.ts ids), when there are grips. */
export const gripId = (i?: Inst) => i?.grip ? i.id : undefined;
/** Where a part sits in the band (icons, the stage plot, Partijen): the bass
 *  apart from the other fretted instruments, percussion apart from the kit. */
export type Section = 'vocals' | 'bass' | 'guitar' | 'drums' | 'percussion' | 'keys' | 'wind' | 'bowed' | 'electronic';
export function sectionOf(s: string): Section | undefined {
  const h = classify(s);
  if (!h) return undefined;
  if (!h.inst) return h.family === 'fretted' ? 'guitar' : h.family;
  if (chain(h.inst).some(c => c.id === 'bass')) return 'bass';
  if (h.inst.id === 'percussion') return 'percussion';
  return h.inst.family === 'fretted' ? 'guitar' : h.inst.family;
}
/** The usual band order (jam sheets, the line-up): drums, bass, guitar, keys, vocals, wind, strings, electronics. */
const RANK: Family[] = ['drums', 'fretted', 'keys', 'vocals', 'wind', 'bowed', 'electronic'];
export function rank(s: string): number {
  const h = classify(s);
  if (!h) return RANK.length + 1;
  if (h.inst && chain(h.inst).some(c => c.id === 'bass')) return 1; // the bass before the guitar
  const f = h.inst?.family ?? h.family!;
  const r = RANK.indexOf(f);
  return r <= 0 ? r : r + 1;
}
/** Lists by family, in list order: what the grouped selects show. */
export function grouped(ids?: readonly string[]): [Family, Inst[]][] {
  return FAMILIES.map(f => [f, INSTS.filter(i => i.family === f && (!ids || ids.includes(i.id)))] as [Family, Inst[]]).filter(([, l]) => l.length);
}
