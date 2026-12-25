// Bulk import ("Verhuizen naar Akkoord"): what each dropped file is, and its
// text turned into an Akkoord song. Pure, no DOM. ChordPro and plain text go
// through readImport (import.ts); OnSong's editor text (.onsong) is turned
// into Akkoord text here first. PDFs become a song with the PDF attached
// (the caller uploads it); its text layer, and the text of a Word or
// OpenDocument file (doctext.ts, pdftext.ts), is read like a text file (M48). The caller unpacks OnSong .backup files and handles tables
// before handing over the individual songs.

import { readImport, checkSize } from './import.ts';
import { parseSong, FIELDS } from './parse.ts';
import { isChordLine } from './chord.ts';
import { splitInline } from './chordpro.ts';
import { withHead } from './doctext.ts';

export type BulkKind = 'chordpro' | 'onsong' | 'text' | 'pdf' | 'doc' | 'skip';

const EXT: [RegExp, BulkKind][] = [
  [/\.(?:cho|chopro|chordpro|crd|pro)$/i, 'chordpro'],
  [/\.onsong$/i, 'onsong'],
  [/\.(?:txt|text)$/i, 'text'],
  [/\.pdf$/i, 'pdf'],
  [/\.(?:docx|odt)$/i, 'doc'],
];

/** What a file is by its name; skip carries a Dutch reason. */
export function kindOf(name: string): { kind: BulkKind; why?: string } {
  for (const [re, k] of EXT) if (re.test(name)) return { kind: k };
  if (isDatabase(name)) return { kind: 'skip', why: 'Projectdatabase overgeslagen. Exporteer eerst als CSV, OnSong-tekst of ChordPro.' };
  if (/\.backup$/i.test(name)) return { kind: 'skip', why: 'OnSong-back-up in zip: kies de .backup apart.' };
  if (/\.(?:doc|pages|rtf)$/i.test(name)) return { kind: 'skip', why: 'Ouder tekstbestand: bewaar het als .docx, .odt, PDF of tekst' };
  return { kind: 'skip', why: 'onbekend bestandstype' };
}

export const isDatabase = (name: string) => /\.(?:sqlite3?|db3?)$/i.test(name);

// Backup documents need consent even if a .txt file happens to be tabular.
export function verifyBackup(name: string, backup = false) {
  return backup && /\.(?:txt|text|pdf)$/i.test(name);
}

export const MAX_FILES = 1000;
export const TOO_MANY = 'Meer dan 1000 bestanden. Kies een kleinere selectie.';
const MB = 1024 * 1024;

// A damaged archive is skippable. A selection limit applies to the whole
// batch, including files nested in archives, so it must stop the review.
export class SelectionLimit extends Error {}
export function bulkSelection() {
  const skipped: { name: string; why: string }[] = [];
  // Check sizes before allocating, including across multiple archives. A
  // forged ZIP entry cannot inflate past its declaration (zip.ts).
  let total = 0, texts = 0, count = 0;
  function accept(name: string, bytes: number) {
    if (++count > MAX_FILES) throw new SelectionLimit(TOO_MANY);
    const kind = kindOf(name);
    const tabular = /\.(csv|tsv|txt|text)$/i.test(name);
    if (kind.kind === 'skip' && !tabular && !/\.(json|plist|setlist)$/i.test(name)) {
      skipped.push({name,why:kind.why!});
      return false;
    }
    const pdf = kind.kind === 'pdf' || kind.kind === 'doc'; // a document: the file itself is kept, its text is small
    const max = pdf ? 25 : tabular ? 8 : 1;
    if (bytes > max * MB) {
      skipped.push({name,why:`groter dan ${max} MB`});
      return false;
    }
    total += bytes;
    if (!pdf) texts += bytes;
    if (total > 400 * MB || texts > 32 * MB) throw new SelectionLimit('Meer dan 400 MB aan bestanden of 32 MB aan tekst. Kies een kleinere selectie.');
    return true;
  }
  return { accept, skipped };
}

const META = new Map<string, string>([
  ...FIELDS.flatMap(f => f.names.map(n => [n, f.key] as [string, string])),
  ['author', 'credits'], ['lyricist', 'credits'], ['copyright', ''], ['ccli', ''], ['book', ''], ['keywords', ''],
  ['topic', ''], ['number', ''], ['flow', 'order'], ['key', 'key'], ['time', 'time'], ['ccli number', ''], ['affiliation', ''],
]);
const OUT_NAME: Record<string, string> = { title: 'Title', artist: 'Artist', key: 'Key', capo: 'Capo', tuning: 'Tuning', tempo: 'Tempo',
  time: 'Time', duration: 'Duration', order: 'Order', credits: 'Credits', notes: 'Notes' };
const META_LINE = /^\s*([A-Za-z][A-Za-z ]{0,20}):\s*(.*?)\s*$/;
const SECTION = /^\s*([A-Za-z][\w '#&.-]{0,30}?)\s*:\s*$/;
const DIRECTIVE = /^\s*\{\s*([a-z_]+)\s*(?::\s*(.*?))?\s*\}\s*$/i;

// Scat preserves section names. A bracketed vocal aside must stay in the
// private text, even when it is on a line by itself.
const SECTION_NAME = /^(?:intro|verse|couplet|pre[- ]?chorus|chorus|refrein|bridge|brug|outro|solo|instrumental|interlude|break|coda|tussenspel|ending)(?:\s+\d+)?$/i;
export function bracketedLine(line: string): string | null {
  const m = /^\s*\[([^\]]+)\]\s*$/.exec(line);
  if (!m || isChordLine(m[1])) return null;
  return SECTION_NAME.test(m[1].trim()) ? line.trim() : '(' + m[1] + ')';
}

/**
 * OnSong editor text → Akkoord text. The first line is the title and the
 * second the artist unless metadata tags say otherwise; "Key: G" and the like
 * are metadata; a short line ending in a colon ("Verse 1:", "Chorus:") is a
 * section; [C]hords inline become a chord line over the lyric; chords over
 * lyrics stay as they are. {c: …} comments become notes in the section.
 */
export function fromOnSong(text: string): string {
  const lines = text.replace(/^﻿/, '').replace(/\r\n?/g, '\n').split('\n');
  const head = new Map<string, string>();
  const body: string[] = [];
  let i = 0, plainTitle = false, inBody = false;
  // Header: metadata tags and the first two plain lines (title, artist), up to the first section or blank line after them.
  for (; i < lines.length; i++) {
    const l = lines[i];
    if (!l.trim()) { if (head.size) { i++; break } continue }
    const d = DIRECTIVE.exec(l);
    if (d && /^(?:c|comment|ci|cb)$/i.test(d[1])) break;
    if (d) { const k = META.get(d[1].toLowerCase()) ?? ({ t: 'title', st: 'artist', subtitle: 'artist' } as Record<string, string>)[d[1].toLowerCase()]; if (k) head.set(k, d[2] ?? ''); continue }
    const s = SECTION.exec(l);
    if (s && !META.has(s[1].toLowerCase())) break;
    const m = META_LINE.exec(l);
    if (m && META.has(m[1].toLowerCase())) { const k = META.get(m[1].toLowerCase())!; if (k && m[2]) head.set(k, m[2]); continue }
    // Only the second plain line after an untagged title can be an
    // implicit artist. After tagged metadata the next line is song text.
    if (l.includes('[') || isChordLine(l)) break;
    if (!head.size) { head.set('title', l.trim()); plainTitle = true }
    else if (plainTitle && head.size === 1) head.set('artist', l.trim());
    else break;
  }
  for (; i < lines.length; i++) {
    const l = lines[i];
    const d = DIRECTIVE.exec(l);
    if (d) {
      const k = d[1].toLowerCase();
      if (/^(?:c|comment|ci|cb)$/.test(k) && d[2]) { if (!inBody) { body.push('[Intro]'); inBody = true } body.push(/^>>/.test(d[2]) ? d[2] : '> ' + d[2]) }
      continue;
    }
    const s = SECTION.exec(l);
    if (s && !META.has(s[1].toLowerCase())) {
      if (body.length && body[body.length - 1] !== '') body.push('');
      body.push(`[${s[1].trim()}]`); inBody = true; continue;
    }
    const bracketed = bracketedLine(l);
    if (bracketed?.startsWith('[')) { body.push(bracketed); inBody = true; continue }
    if (!inBody && l.trim()) { body.push('[Couplet]'); inBody = true }
    if (bracketed) body.push(bracketed);
    else if (/\[[^\]\n]{1,24}\]/.test(l)) body.push(...splitInline(l));
    else body.push(l.replace(/\s+$/, ''));
  }
  const out: string[] = [];
  for (const k of ['title', 'artist', 'key', 'capo', 'tuning', 'tempo', 'time', 'duration', 'order', 'credits', 'notes'])
    if (head.get(k)) out.push(`${OUT_NAME[k]}: ${head.get(k)}`);
  if (!head.get('title')) out.unshift('Title: Naamloos');
  while (body.length && !body[body.length - 1].trim()) body.pop();
  return out.join('\n') + '\n\n' + body.join('\n') + '\n';
}

export interface BulkSong { title: string; artist: string; key: string; sections: string[]; body: string; format: string }

/** A text file → an Akkoord song (throws a Dutch message when it can't). */
export function readBulk(name: string, text: string): BulkSong {
  // Reject binary data before conversion removes unknown header fields.
  if (isDatabase(name) || text.includes('\0') || !text.trim()) throw new Error('Kies een tekstbestand met inhoud.');
  const k = kindOf(name).kind;
  let body: string, format: string;
  if (k === 'onsong') {
    body = fromOnSong(text); format = 'OnSong';
    checkSize(body);
  } else {
    const r = readImport(text, k === 'chordpro' ? name : name.replace(/\.[^.]+$/, '') + '.txt');
    body = r.body; format = r.format;
  }
  const s = parseSong(body);
  return { title: s.title || name.replace(/\.[^.]+$/, ''), artist: s.artist || '', key: s.meta.key || '', sections: s.sections.map(x => x.name), body, format };
}

/**
 * A document's text (a Word, OpenDocument or text-layer PDF, M48) → a song,
 * through the chords-over-lyrics reader like a text file; its first lines
 * become title and artist when they stand apart, else the file name is the title.
 */
export function readDocument(name: string, text: string, format: string): BulkSong {
  const base = name.replace(/^.*\//, '').replace(/\.[^.]+$/, '');
  const s = readBulk(base + '.txt', headFields(withHead(text, isChordLine)));
  return { ...s, format };
}

const FIELD_NAMES = new Set(FIELDS.flatMap(f => f.names));
/**
 * Lines of known fields before the first section ("Toonsoort: G   Tempo: 96",
 * one or several per line as a typed sheet has them) join the head, one per line.
 */
function headFields(text: string): string {
  const lines = text.split('\n');
  const head: string[] = [], rest: string[] = [];
  let i = 0;
  for (; i < lines.length && lines[i].trim(); i++) head.push(lines[i]);
  for (; i < lines.length; i++) {
    const l = lines[i];
    if (/^\s*\[[^\]]+\]\s*$/.test(l)) { rest.push(...lines.slice(i)); break }
    const parts = l.trim().split(/\s{2,}|\s*[|·]\s*/);
    const pairs = parts.map(p => /^(\p{L}[\p{L} ]{0,20}?)\s*:\s*(\S.*)$/u.exec(p));
    if (l.trim() && pairs.every(m => m && FIELD_NAMES.has(m[1].toLowerCase()))) head.push(...pairs.map(m => `${m![1]}: ${m![2]}`));
    else rest.push(l);
  }
  if (!head.some(l => /:/.test(l))) return text;
  while (rest.length && !rest[0].trim()) rest.shift();
  return head.join('\n') + '\n\n' + rest.join('\n');
}

/** The song made for a PDF: its title from the file name, a section to type into. */
export function pdfSong(name: string): BulkSong {
  const title = name.replace(/^.*\//, '').replace(/\.pdf$/i, '').replace(/[_]+/g, ' ').replace(/\s+/g, ' ').trim() || 'Naamloos';
  return { title, artist: '', key: '', sections: [], format: 'PDF', body: `Title: ${title}\nStatus: Uitzoeken\nNotes: Overtypen uit de PDF (bijlage)\n\n[Couplet]\n` };
}

/** Title for matching duplicates: case, accents, punctuation and a leading article don't count. */
export function titleKey(t: string): string {
  return t.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^\p{L}\p{N}\p{M}]+/gu, ' ').trim()
    .replace(/^(?:the|de|het|een|a|an) /, '');
}

export type Verdict = 'nieuw' | 'dubbel' | 'overslaan';
/** Nieuw, or dubbel when the band (or an earlier file in this batch) has that title. */
export function verdicts(titles: (string | null)[], existing: string[]): Verdict[] {
  const seen = new Set(existing.map(titleKey));
  return titles.map(t => {
    if (t === null) return 'overslaan';
    const k = titleKey(t);
    if (k && seen.has(k)) return 'dubbel';
    seen.add(k);
    return 'nieuw';
  });
}
