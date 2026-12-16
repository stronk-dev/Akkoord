// Bulk import ("Verhuizen naar Akkoord"): what each dropped file is, and its
// text turned into an Akkoord song. Pure, no DOM. ChordPro and plain text go
// through readImport (import.ts); OnSong's editor text (.onsong) is turned
// into Akkoord text here first. PDFs become a song with the PDF attached
// (the caller uploads it). The OnSong .backup is a database archive of the
// whole library: skipped, with a hint to export .onsong or ChordPro instead.

import { readImport, checkSize } from './import.ts';
import { parseSong, FIELDS } from './parse.ts';
import { isChordLine } from './chord.ts';
import { splitInline } from './chordpro.ts';

export type BulkKind = 'chordpro' | 'onsong' | 'text' | 'pdf' | 'skip';

const EXT: [RegExp, BulkKind][] = [
  [/\.(?:cho|chopro|chordpro|crd|pro)$/i, 'chordpro'],
  [/\.onsong$/i, 'onsong'],
  [/\.(?:txt|text)$/i, 'text'],
  [/\.pdf$/i, 'pdf'],
];

/** What a file is by its name; skip carries a Dutch reason. */
export function kindOf(name: string): { kind: BulkKind; why?: string } {
  for (const [re, k] of EXT) if (re.test(name)) return { kind: k };
  if (/\.backup$/i.test(name)) return { kind: 'skip', why: 'OnSong-back-up: exporteer de liedjes als .onsong of ChordPro' };
  if (/\.(?:docx?|pages|rtf)$/i.test(name)) return { kind: 'skip', why: 'Word-bestand: bewaar het als PDF of tekst' };
  return { kind: 'skip', why: 'onbekend bestandstype' };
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
  let i = 0, plain = 0, inBody = false;
  // Header: metadata tags and the first two plain lines (title, artist), up to the first section or blank line after them.
  for (; i < lines.length; i++) {
    const l = lines[i];
    if (!l.trim()) { if (head.size || plain) { i++; break } continue }
    const d = DIRECTIVE.exec(l);
    if (d) { const k = META.get(d[1].toLowerCase()) ?? ({ t: 'title', st: 'artist', subtitle: 'artist' } as Record<string, string>)[d[1].toLowerCase()]; if (k) head.set(k, d[2] ?? ''); continue }
    const s = SECTION.exec(l);
    if (s && !META.has(s[1].toLowerCase())) break;
    const m = META_LINE.exec(l);
    if (m && META.has(m[1].toLowerCase())) { const k = META.get(m[1].toLowerCase())!; if (k && m[2]) head.set(k, m[2]); continue }
    if (/\[[^\]]+\]/.test(l) || isChordLine(l) || plain >= 2) break;
    if (plain === 0 && !head.has('title')) head.set('title', l.trim());
    else if (!head.has('artist')) head.set('artist', l.trim());
    plain++;
  }
  for (; i < lines.length; i++) {
    const l = lines[i];
    const d = DIRECTIVE.exec(l);
    if (d) {
      const k = d[1].toLowerCase();
      if (/^(?:c|comment|ci|cb)$/.test(k) && d[2]) { if (!inBody) { body.push('[Intro]'); inBody = true } body.push('> ' + d[2]) }
      continue;
    }
    const s = SECTION.exec(l);
    if (s && !META.has(s[1].toLowerCase())) {
      if (body.length && body[body.length - 1] !== '') body.push('');
      body.push(`[${s[1].trim()}]`); inBody = true; continue;
    }
    if (!inBody && l.trim()) { body.push('[Couplet]'); inBody = true }
    if (/\[[^\]\n]{1,24}\]/.test(l)) body.push(...splitInline(l));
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

/** The song made for a PDF: its title from the file name, a section to type into. */
export function pdfSong(name: string): BulkSong {
  const title = name.replace(/^.*\//, '').replace(/\.pdf$/i, '').replace(/[_]+/g, ' ').replace(/\s+/g, ' ').trim() || 'Naamloos';
  return { title, artist: '', key: '', sections: [], format: 'PDF', body: `Title: ${title}\nStatus: Uitzoeken\nNotes: Overtypen uit de PDF (bijlage)\n\n[Couplet]\n` };
}

/** Title for matching duplicates: case, accents, punctuation and a leading article don't count. */
export function titleKey(t: string): string {
  return t.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()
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
