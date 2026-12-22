// Pasted notation is a preview. Only the editor writes the chosen text.
// Keep lyrics and instructions in their original order, outside the staves.
import { isChordLine, parseChord } from './chord.ts';
import { fromChordPro, looksLikeChordPro, splitInline } from './chordpro.ts';
import { LEGACY_SHARED_PART, drumRow, lanePart, laneSpec, laneStrings, timingLine } from './lanes.ts';
import { isTabLine, tabPrefix, tabRows } from './parse.ts';
import { splitSystems } from './staff.ts';
import { readGrid } from './tabgrid.ts';

export type PasteKind = 'tab' | 'chordpro' | 'ug' | 'chords-lyrics' | 'plain';
export interface PasteOptions {
  part?: string; // absent: infer the part, empty: share the staff without a label
  warnings?: {
    invalid(first:number,last:number):string;
    strings(part:string,expected:number,actual:number):string;
    none():string;
  };
  strings?: readonly string[]; // names from high to low for a bare staff
}
export interface PastedSystem {
  lines: string[];
  kinds: number[]; // 1 string, 2 annotation
  chord: string | null;
}
export interface PastedPart { part: string; strings: string[]; systems: PastedSystem[] }
export interface TabPaste {
  text: string; // canonical preview in source order
  parts: PastedPart[];
  shared: string[]; // non-blank lines outside the parts
  warnings: string[];
}

const rowsOf = (text: string) => text.replace(/\r\n?/g, '\n').split('\n');
const ugTags = /\[\/?(?:tab|ch)\]/i;
const ugSection = /^\s*\[(?:verse|pre[- ]?chorus|chorus|bridge|intro|outro|solo)(?:\s+\d+)?\]\s*$/im;

export function classifyPaste(text: string): PasteKind {
  if (ugTags.test(text)) return 'ug';
  if (looksLikeChordPro(text)) return 'chordpro';
  if (ugSection.test(text)) return 'ug';
  const lines = rowsOf(text);
  // A single line of inline chords is enough in the editor. A section
  // name alone (or an isolated bracketed chord) is not.
  for (const line of lines) {
    if (line.replace(/\[[^\]]+\]/g, '').trim() &&
        [...line.matchAll(/\[([^\]]+)\]/g)].some(m => parseChord(m[1].trim()))) return 'chordpro';
  }
  const normalized = lines.map(staffLine);
  if (normalized.some((s, i) => s && normalized[i + 1])) return 'tab';
  if (lines.some((line, i) => isChordLine(line) && lines[i + 1]?.trim() && !isChordLine(lines[i + 1]))) return 'chords-lyrics';
  return 'plain';
}

function unpack(text: string, format: PasteKind, part?: string): string[] {
  if (format === 'chordpro') {
    const source = fromChordPro(text, part ? [part] : []);
    return rowsOf(text.endsWith('\n') ? source : source.replace(/\n$/, ''));
  }
  if (format !== 'ug') return rowsOf(text);
  return rowsOf(text).flatMap(raw => {
    if (/^\s*\[\/?tab\]\s*$/i.test(raw)) return [];
    const line = raw.replace(/\[\/?tab\]/gi, '');
    if (!/\[ch\]/i.test(line)) return [line];
    const chords = line.replace(/\[ch\]([^\[]+)\[\/ch\]/gi, '[$1]');
    return splitInline(chords);
  });
}

// Interpret loose syntax here only. In particular "E:" in a saved song
// remains plain text. A lone line cannot make a staff on its own.
function staffLine(raw: string): string {
  const s = raw.trim().replace(/\t/g, '    ').replace(/[—–]/g, '-')
    .replace(/([|])\s*[x×]\s*(\d+)$/i, '$1 x$2');
  if (drumRow.test(s)) return s;
  const m = /^(?:([a-gA-G][#b]?)\s*(?::\s*)?)?([|-].*)$/.exec(s);
  if (!m) return '';
  const name = m[1] || '', body = m[2];
  if (!name && !/[-=].*[-=]/.test(body)) return '';
  const bars = (body.startsWith('|') ? '' : '|') + body + (/\|(?: x\d+)?$/.test(body) ? '' : '|');
  return isTabLine((name || 'E') + bars) ? name + bars : '';
}

function systems(rows: string[], count?: number): string[][] {
  if (rows.every(l => !tabPrefix(l).name)) {
    // Eight bare rows may be an eight-string guitar. Do not silently
    // split them into two bass systems without a count from the editor.
    const n = count && rows.length % count === 0 ? count :
      rows.length <= 8 ? rows.length : [6, 4, 5, 7, 8].find(k => rows.length % k === 0);
    if (n && rows.length % n === 0) return Array.from({length: rows.length / n}, (_, i) => rows.slice(i*n, (i+1)*n));
  }
  return splitSystems(rows);
}

function canonical(staff: string[], strings: string[]): string[] | null {
  // Keep the original rhythm columns, including bends, repeat bars, and
  // per-string tails. Quantising to a grid here would move hand-timed notes.
  if (staff.length < 2 || staff.length > 8) return null;
  const width = Math.max(...strings.map(n => n.length));
  const bodies = staff.map(row => row.slice(tabPrefix(row).body));
  const bars = (body: string) => [...body.matchAll(/\|/g)].map(m => m.index).join(',');
  const pattern = bars(bodies[0]);
  if (bodies.some(body => bars(body) !== pattern)) return null;
  const lines = bodies.map((body, i) => strings[i].padEnd(width) + body);
  return readGrid(lines, null, 8) ? lines : null;
}

export function normalizeTab(text: string, opts: PasteOptions = {}): TabPaste {
  const format = classifyPaste(text);
  const chosen = opts.part === LEGACY_SHARED_PART ? '' : opts.part;
  const raw = unpack(text, format, chosen);
  const rows = raw.map(staffLine);
  const kinds = tabRows(raw.map((s, i) => rows[i] || s));
  // One damaged string must not split a four-string staff into a lone
  // fallback line and an apparently valid two-string instrument.
  const damaged = raw.map((s, i) => !rows[i] && /^\s*[A-Ga-g][#b]?\s*[|:]\s*[-–—]/.test(s));
  const parts: PastedPart[] = [], shared: string[] = [], warnings: string[] = [], output: string[] = [];
  let cursor = 0, previous: PastedPart | undefined;
  const keep = (end: number) => {
    while (cursor < end) {
      const line = raw[cursor++];
      output.push(line);
      if (line.trim()) shared.push(line);
    }
  };
  for (let i = 0; i < rows.length;) {
    if (!rows[i] && !damaged[i]) { i++; continue }
    const first = i, drums = drumRow.test(rows[i]);
    while (i < rows.length && (rows[i] || damaged[i]) && drumRow.test(rows[i]) === drums) i++;
    const last = i;
    const fallback = () => warnings.push(opts.warnings?.invalid(first + 1,last) ?? (first + 1 === last
      ? `Regel ${last} leest niet als tab`
      : `Regels ${first + 1} tot ${last} lezen niet als tab`));
    if (damaged.slice(first, last).some(Boolean)) { fallback(); continue }
    let start = first;
    const before: string[] = [], after: string[] = [];
    let chord: string | null = null;
    while (start > cursor) {
      const line = raw[start - 1];
      if (kinds[start - 1] === 2 || timingLine(line)) before.unshift(line);
      else if (!chord && isChordLine(line)) chord = line;
      else break;
      start--;
    }
    while (i < rows.length && kinds[i] === 2) {
      // Timing belongs above the strings. Between two systems it cues
      // the second one. A palm-mute mark can also stay below the staff.
      if (timingLine(raw[i])) {
        if (rows[i+1]) break;
        before.push(raw[i++]);
      } else after.push(raw[i++]);
    }
    const label = start > cursor && /^\s*([^:]{1,60}):\s*(.*)$/.exec(raw[start - 1]);
    const named = label && lanePart(label[1], chosen ? [chosen] : []);
    const spec = named && label ? laneSpec(label[1]) : undefined;
    const remark = named && label ? label[2] : '';
    if (named) start--;
    const count = spec?.count || (!drums ? opts.strings?.length : undefined);
    const blocks = systems(rows.slice(first, last), count);
    // Validate the entire run before replacing any of it. One broken
    // system in a run must never cause its original rows to disappear.
    const normalized = blocks.map(staff => {
      const part = named === LEGACY_SHARED_PART ? '' : named ||
        (chosen === '' ? '' : drums ? 'Drums' : chosen ?? (staff.length <= 5 ? 'Bas' : 'Gitaar'));
      const names = laneStrings(part, spec?.spec, staff);
      const strings = names.map((n, k) => tabPrefix(staff[k]).name ||
        (!spec && opts.strings?.length === staff.length ? opts.strings[k] : n));
      if (strings[0] === 'E' && strings.length >= 6) strings[0] = 'e';
      const bare = staff.every(l => !tabPrefix(l).name);
      const lines = bare && staff.length < 4 && count !== staff.length ? null : canonical(staff, strings);
      return {part, strings, lines};
    });
    if (normalized.some(b => !b.lines)) {
      fallback();
      continue;
    }
    for (const [j, block] of normalized.entries()) {
      const {part, strings} = block, lines = block.lines!;
      if (count && count !== strings.length) warnings.push(opts.warnings?.strings(part, count, strings.length) ?? `${part} (${count}) maar ${strings.length} snaren`);
      let group = parts.find(p => p.part === part && p.strings.join(' ') === strings.join(' '));
      if (!group) {
        group = {part, strings, systems: []};
        parts.push(group);
      }
      const top = j === 0 ? before : [], bottom = j === blocks.length - 1 ? after : [];
      const body = [...top, ...lines, ...bottom];
      const system = {
        lines: body,
        kinds: body.map((_, k) => k >= top.length && k < top.length + lines.length ? 1 : 2),
        chord: j === 0 ? chord : null,
      };
      group.systems.push(system);
      const join = previous === group && (j > 0 || (!named && raw.slice(cursor, start).every(l => !l.trim())));
      if (join) output.push('');
      else {
        keep(start);
        if (part) output.push(part + ':' + (remark ? ' ' + remark : ''));
      }
      if (system.chord) output.push(system.chord);
      output.push(...body);
      previous = group;
      cursor = i;
    }
  }
  keep(raw.length);
  if (!parts.length && !warnings.length && text.trim() && format === 'plain') warnings.push(opts.warnings?.none() ?? 'Geen tab herkend. De tekst blijft staan.');
  return {text: output.join('\n'), parts, shared, warnings};
}
