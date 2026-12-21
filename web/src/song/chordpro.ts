// ChordPro <-> Akkoord text. Pure, no DOM.
//
// Import turns directives into the Akkoord header and [Section] headers and
// inline [C]hords into a chord line above the lyric. Export reads the parsed
// song (parseSong) and writes environments, inline chords and {define}s.
// Fields ChordPro has no directive for (notes, order, tuning, ...) travel as
// {meta: name value}, so a round trip keeps them.

import { FIELDS, parseSong, isHeaderLine, type Line, type Section } from './parse.ts';
import { lanePart, laneSpec, type Lane } from './lanes.ts';
import { instOf, familyOf } from '../music/instruments.ts';
import { kantMarks } from './kant.ts';
import { hasRhythm, isChordLine, parseChord, tokenize } from './chord.ts';
import { layoutPair } from './anchor.ts';

const ALIAS = new Map(FIELDS.flatMap(f => f.names.map(n => [n, f.key] as const)));
// Akkoord header name for each field key, in the order they are written.
const OUT: [string, string][] = [
  ['title', 'Title'], ['artist', 'Artist'], ['key', 'Key'], ['capo', 'Capo'], ['tuning', 'Tuning'], ['tempo', 'Tempo'],
  ['time', 'Time'], ['duration', 'Duration'], ['order', 'Order'], ['credits', 'Credits'], ['status', 'Status'],
  ['isrc', 'ISRC'], ['musicbrainz', 'MusicBrainz'], ['sources', 'Bronnen'],
  ['layout', 'Opmaak'],
];
const MULTI: [string, string][] = [['notes', 'Notes'], ['link', 'Link']];
// ChordPro directive -> field key.
const DIRECTIVE: Record<string, string> = {
  title: 'title', t: 'title', subtitle: 'artist', st: 'artist', artist: 'artist',
  key: 'key', capo: 'capo', tempo: 'tempo', time: 'time', duration: 'duration',
  composer: 'credits', lyricist: 'credits',
};
const COMMENT = new Set(['comment', 'c', 'comment_italic', 'ci', 'comment_box', 'cb', 'highlight']);
const ENV: Record<string, string> = {
  soc: 'chorus', sov: 'verse', sob: 'bridge', sot: 'tab', sog: 'grid',
  eoc: 'chorus', eov: 'verse', eob: 'bridge', eot: 'tab', eog: 'grid',
};
const DEFAULT_NAME: Record<string, string> = { chorus: 'Refrein', bridge: 'Brug', tab: 'Tab', grid: 'Grid' };
// A comment that names a section ("{c: Chorus}") outside any environment starts one.
const SECTION_WORD = /^(?:intro|verse|couplet|pre-?chorus|chorus|refrein|bridge|brug|outro|solo|instrumental|interlude|break|coda|tussenspel)(?:\s+\d+)?:?$/i;
const DIR = /^\s*\{\s*([A-Za-z_]+)(?:-[A-Za-z0-9_]+)?\s*(?:[:\s]\s*(.*?))?\s*\}\s*$/;
const INLINE = /\[([^\]\n]{1,24})\]/g;

/** Duration as m:ss; ChordPro also allows plain seconds. */
function duration(v: string): string {
  return /^\d+$/.test(v) ? `${Math.floor(+v / 60)}:${String(+v % 60).padStart(2, '0')}` : v;
}

/** "{define: Am base-fret 1 frets x 0 2 2 1 0}" -> "Am  x02210" (absolute frets), or null. */
function defineToGrip(v: string): string | null {
  const m = /^(\S+)\s+(?:base-fret\s+(\d+)\s+)?frets\s+((?:\S+\s*){6})/i.exec(v) ?? /^(\S+)\s+(\d+)\s+((?:\S+\s*){6})$/.exec(v);
  if (!m || !parseChord(m[1])) return null;
  const base = m[2] ? +m[2] : 1;
  const parts = m[3].trim().split(/\s+/).slice(0, 6);
  const frets = parts.map(p => (/^(?:x|n|-1)$/i.test(p) ? -1 : /^\d+$/.test(p) ? (+p === 0 ? 0 : +p + base - 1) : NaN));
  if (frets.some(f => Number.isNaN(f) || f > 24)) return null;
  const cells = frets.map(f => (f < 0 ? 'x' : String(f)));
  return `${m[1]}  ${frets.every(f => f < 10) ? cells.join('') : cells.join(' ')}`;
}

/**
 * One ChordPro lyric line with inline chords -> Akkoord lines. Chords sit at the
 * column of the lyric character they precede; where a chord name is too long
 * for the next one, the lyric is widened before the next word so both stay on
 * their characters. Only chords on the same word slide right.
 */
export function splitInline(line: string): string[] {
  let lyric = '', last = 0;
  const marks: { col: number; sym: string }[] = [];
  for (const m of line.matchAll(INLINE)) {
    lyric += line.slice(last, m.index);
    last = m.index! + m[0].length;
    const sym = m[1].trim().replace(/^\*/, '');
    if (sym) marks.push({ col: lyric.length, sym });
  }
  lyric += line.slice(last);
  if (!marks.length) return [line];
  // Only bar marks and the like besides the chords ("[C] / / / [G] / / /"): one
  // chord line. Each chord goes over its own column, made room for if it would
  // touch the marks.
  if (lyric.trim() && (!/[^\s|/%.\-:x×\d()]/i.test(lyric) || lyric.includes('|') && hasRhythm(lyric))) {
    let flat = lyric, shift = 0;
    for (const k of marks) {
      const at = k.col + shift, room = flat.slice(at, at + k.sym.length + 1);
      if (room.trim() || (at > 0 && flat[at - 1] && flat[at - 1] !== ' ')) {
        const pad = (at > 0 && flat[at - 1] && flat[at - 1] !== ' ' ? 1 : 0);
        flat = flat.slice(0, at) + ' '.repeat(pad + k.sym.length + 1) + flat.slice(at);
        shift += pad + k.sym.length + 1;
        flat = flat.slice(0, at + pad) + k.sym + flat.slice(at + pad + k.sym.length);
        continue;
      }
      if (flat.length < at) flat += ' '.repeat(at - flat.length);
      flat = flat.slice(0, at) + k.sym + flat.slice(at + k.sym.length);
    }
    flat = flat.replace(/\s+$/, '');
    if (isChordLine(flat)) return [flat];
  }
  if (lyric.trim()) {
    // Keep every chord on its character: a long name widens the lyric before the next word (anchor.ts).
    const r = layoutPair(lyric, marks.map(k => ({ at: k.col, text: k.sym })));
    return [r.chords, r.lyric.replace(/\s+$/, '')];
  }
  let chords = '';
  for (const k of marks) {
    const at = chords.length ? Math.max(k.col, chords.length + 1) : k.col;
    chords += ' '.repeat(at - chords.length) + k.sym;
  }
  return [chords];
}

interface Out { name: string; lines: string[] }

/** ChordPro text -> Akkoord plain text. */
export function fromChordPro(text: string, parts: readonly string[] = []): string {
  const meta: Record<string, string[]> = {};
  const add = (k: string, v: string) => { if (v) (meta[k] ??= []).push(v) };
  const grips: string[] = [];
  const sections: Out[] = [];
  let cur: Out | null = null; // section receiving lines
  let env = ''; // open environment kind ('' = none)
  let continuation: Out | null = null; // adjacent environments can resume this section
  let verses = 0, lastChorus = '';
  const open = (name: string) => { continuation = null; cur = { name, lines: [] }; sections.push(cur); return cur };
  const verse = () => `Couplet ${++verses}`;

  for (const raw of text.replace(/^﻿/, '').replace(/\r\n?/g, '\n').replace(/\t/g, '    ').split('\n')) {
    const line = raw.replace(/\s+$/, '');
    const verbatim = env === 'tab' || env === 'grid';
    if (/^\s*#/.test(line) && !verbatim) continue; // ChordPro comment line
    const d = DIR.exec(line);
    if (d && (!verbatim || /^(?:eot|eog|end_of_(?:tab|grid))$/i.test(d[1]))) {
      const name = d[1].toLowerCase(), v = (d[2] ?? '').trim();
      const field = DIRECTIVE[name];
      if (field) { add(field, field === 'duration' ? duration(v) : v); continue }
      if (name === 'meta') {
        const m = /^(\S+)\s+(.*)$/.exec(v), k = m && ALIAS.get(m[1].toLowerCase().replace(/_/g, ' '));
        if (m && k) add(k, k === 'duration' ? duration(m[2].trim()) : m[2].trim());
        continue;
      }
      if (name === 'define') { const g = defineToGrip(v); if (g) grips.push(g); continue }
      if (COMMENT.has(name)) {
        if (!env && !cur && SECTION_WORD.test(v)) { open(v.replace(/:$/, '')); continue }
        // "{c: >> …}" is a kanttekening (a margin note on the line above); others are notes.
        (cur ?? open(verse())).lines.push(/^>>/.test(v) ? v : `> ${v}`);
        continue;
      }
      if (name === 'chorus') { open(lastChorus || DEFAULT_NAME.chorus); cur = null; continue }
      const start = /^start_of_([a-z_]+)$/.exec(name), end = /^end_of_([a-z_]+)$/.exec(name);
      const kind = start?.[1] ?? end?.[1] ?? ENV[name];
      if (kind) {
        if (start || /^so/.test(name)) {
          const label = v.replace(/^label\s*=\s*"?(.*?)"?$/i, '$1');
          if (kind === 'tab' || kind === 'grid') {
            const selector = /^\s*\{\s*(?:start_of_tab|start_of_grid|sot|sog)-(\w+)/i.exec(line)?.[1];
            // Only the first colon belongs to the part. A remark can contain
            // more, and the optional string count or tuning stays on the label.
            const [head, ...rest] = label.split(':');
            const part = lanePart(head, parts), lane = part || lanePart(selector ?? '', parts);
            if (lane) {
              const spec = part && laneSpec(head)?.spec;
              const remark = part ? rest.join(':').trim() : label;
              cur = sections.at(-1) ?? open(verse());
              cur.lines.push(`${lane}${spec ? ` (${spec})` : ''}:${remark ? ' ' + remark : ''}`);
              env = kind;
              continue;
            }
          }
          // A blank line outside the environments separates two real
          // occurrences, even if they have the same section name.
          const sec: Out = label && continuation?.name === label ? continuation :
            open(label || (kind === 'verse' ? verse() : DEFAULT_NAME[kind] ?? kind[0].toUpperCase() + kind.slice(1)));
          cur = sec;
          if (kind === 'chorus') lastChorus = sec.name;
          env = kind;
        } else { continuation = cur; env = ''; cur = null }
        continue;
      }
      continue; // unknown directive: dropped
    }
    if (verbatim) {
      const prev = cur!.lines.at(-1) ?? '';
      if (/^> /.test(line) && prev.endsWith(':') && lanePart(prev.slice(0,-1),parts)) cur!.lines[cur!.lines.length-1] += ' '+line.slice(2);
      else cur!.lines.push(line);
      continue;
    }
    if (!line.trim()) {
      if (cur) cur.lines.push('');
      if (!env) {
        // A tab after a stanza break still belongs to the last section,
        // but the blank must prevent it from anchoring to the last lyric.
        continuation?.lines.push('');
        cur = null; continuation = null;
      }
      continue;
    }
    (cur ?? open(verse())).lines.push(...splitInline(line));
  }

  const head: string[] = [];
  for (const [k, label] of OUT) if (meta[k]) head.push(`${label}: ${k === 'credits' ? meta[k].join(', ') : meta[k][meta[k].length - 1]}`);
  for (const [k, label] of MULTI) for (const v of meta[k] ?? []) head.push(`${label}: ${v}`);
  head.push(...grips);
  const body = sections.map(s => {
    const lines: string[] = [];
    for (const l of s.lines) if (l.trim() || (lines.length && lines[lines.length - 1] !== '')) lines.push(l);
    while (lines.length && lines[lines.length - 1] === '') lines.pop();
    return [`[${s.name}]`, ...lines].join('\n');
  });
  return [head.join('\n'), ...body].filter(Boolean).join('\n\n') + '\n';
}

/** Akkoord chord line + lyric -> one ChordPro line with inline chords at the same columns. */
function inline(chords: string, lyric: string): string {
  const toks = tokenize(chords);
  let out = lyric;
  const end = toks.length ? toks[toks.length - 1].col : 0;
  if (out.length < end) out += ' '.repeat(end - out.length);
  for (let i = toks.length - 1; i >= 0; i--) out = out.slice(0, toks[i].col) + `[${toks[i].text}]` + out.slice(toks[i].col);
  return out.replace(/\s+$/, '');
}

/**
 * A chord-only line. With bar marks or repeats on it ("| Am  | G  |  x2"), the
 * marks stay plain text and each chord name is replaced by [name] plus as many
 * spaces, so every column survives the trip back.
 */
function chordsOnly(line: string): string {
  const toks = tokenize(line);
  if (toks.every(t => t.chord && t.text === t.text.trim())) return inline(line, '');
  let out = line;
  for (let i = toks.length - 1; i >= 0; i--) {
    const t = toks[i];
    if (t.chord) out = out.slice(0, t.col) + `[${t.text}]` + ' '.repeat(t.text.length) + out.slice(t.col + t.text.length);
  }
  return out.replace(/\s+$/, '');
}

function envOf(s: Section): string {
  if (s.lines.length && s.lines.every(l => l.kind === 'tab' || l.kind === 'blank')) return 'tab';
  if (/^(?:chorus|refrein|ref)\b/i.test(s.name)) return 'chorus';
  if (/^(?:bridge|brug)\b/i.test(s.name)) return 'bridge';
  return 'verse';
}

function lineOut(l: Line): string {
  switch (l.kind) {
    case 'pair': return inline(l.chords, l.lyric);
    case 'chords': return chordsOnly(l.chords);
    case 'lyric': return l.lyric;
    case 'label': case 'tab': return l.text;
    case 'note': return `{comment: ${l.text}}`;
    default: return '';
  }
}

/** Akkoord text -> ChordPro, from the parsed song. */
export function toChordPro(text: string, parts: readonly string[] = []): string {
  const song = parseSong(text,parts), raw = text.replace(/\r\n?/g, "\n").split("\n");
  const out: string[] = [];
  if (song.title) out.push(`{title: ${song.title}}`);
  if (song.artist) out.push(`{artist: ${song.artist}}`);
  for (const k of ['key', 'capo', 'tempo', 'time', 'duration']) if (song.meta[k]) out.push(`{${k}: ${song.meta[k]}}`);
  if (song.meta.credits) out.push(`{composer: ${song.meta.credits}}`);
  const skip = new Set(['title', 'artist', 'key', 'capo', 'tempo', 'time', 'duration', 'credits']);
  for (const [k, v] of Object.entries(song.meta))
    if (!skip.has(k) && ALIAS.has(k)) for (const one of v.split('\n')) if (one.trim()) {
      const label = k === 'link' ? song.linkLabels?.[one.trim()] : '';
      out.push(`{meta: ${k} ${one.trim()}${label ? ' · ' + label : ''}}`);
    }
  for (const g of song.grips) {
    const fretted = g.frets.filter(f => f > 0), lo = fretted.length ? Math.min(...fretted) : 1, hi = Math.max(0, ...fretted);
    const base = hi > 5 ? lo : 1;
    out.push(`{define: ${g.name} base-fret ${base} frets ${g.frets.map(f => (f < 0 ? 'x' : f === 0 ? '0' : String(f - base + 1))).join(' ')}}`);
  }
  const seen = new Set<string>();
  const definitions = new Map<number, Lane>();
  for (const s of song.sections) {
    const kind = envOf(s);
    out.push('');
    if (!s.lines.length && kind === 'chorus' && seen.has(s.name.toLowerCase())) { out.push(`{chorus: ${s.name}}`); continue }
    seen.add(s.name.toLowerCase());
    // Tabs and grids are peer environments in ChordPro. Keep the section
    // name even if a part is its first (or only) content. Reopen lazily so
    // stacked parts stay together, without a blank that breaks the anchor.
    const start = s.name ? `{start_of_${kind}: ${s.name}}` : `{start_of_${kind}}`;
    let open = true;
    out.push(start);
    const write = (line: string) => {
      if (!open) { out.push(start); open = true }
      out.push(line);
    };
    const close = () => { if (open) out.push(`{end_of_${kind}}`); open = false };
    if (s.remark) write(`{comment: ${s.remark}}`);
    if (s.kant) write(`{comment: >> ${s.kant}}`);
    const labels = new Map(s.lanes?.map(lane => [lane.lines[0], lane]));
    const km = kantMarks(s.lines);
    for (let i = 0; i < s.lines.length; i++) {
      const l = s.lines[i], lane = labels.get(l);
      for (const k of km.before.get(l) ?? []) write(`{comment: >> ${k}}`);
      if (!lane) write(lineOut(l));
      else {
        close();
        if (lane.definitionRow === undefined) definitions.set(lane.row, lane);
        // Other readers need the actual notes at a reference. Keep xN in
        // the label and copy the definition once, including bare tuning.
        const body = lane.definitionRow === undefined ? lane : definitions.get(lane.definitionRow) ?? lane;
        const mode = body.lines.some(line => line.kind === 'tab') ? 'tab' : 'grid';
        const selector = instOf(lane.part)?.id ?? familyOf(lane.part) ?? 'part';
        const spec = lane.spec ?? body.spec;
        const label = lane.part + (spec ? ` (${spec})` : '') + (lane.remark ? ': ' + lane.remark : '');
        out.push(`{start_of_${mode}-${selector}: ${label}}`, ...raw.slice(body.row + 1, body.end), `{end_of_${mode}}`);
        // The raw block already includes any blank between systems.
        const last = lane.lines.at(-1)!;
        i = Math.max(i, s.lines.indexOf(last, i));
      }
      for (const k of km.after.get(s.lines[i]) ?? []) write(`{comment: >> ${k}}`);
    }
    close();
  }
  return out.join('\n').replace(/^\n+/, '') + '\n';
}

/**
 * Whether pasted text is ChordPro rather than Akkoord text: a ChordPro
 * directive other than a comment (Akkoord reads {c: ...} itself), or at least
 * two lines with inline [C]hords between words.
 */
export function looksLikeChordPro(text: string): boolean {
  let inl = 0;
  for (const l of text.split(/\r?\n/)) {
    const d = DIR.exec(l);
    if (d) {
      const n = d[1].toLowerCase();
      if (DIRECTIVE[n] || ENV[n] || /^(?:start|end)_of_/.test(n) || n === 'chorus' || n === 'define' || n === 'meta') return true;
      continue;
    }
    if (isHeaderLine(l)) continue; // an Akkoord [Section] header
    let chord = false;
    for (const m of l.matchAll(INLINE)) if (parseChord(m[1].trim())) chord = true;
    if (chord && /[A-Za-z]{2}/.test(l.replace(INLINE, ''))) inl++;
    if (inl >= 2) return true;
  }
  return false;
}
