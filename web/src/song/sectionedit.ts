// Section edits from the sheet's section bar (UX §4ai, P53): rename a section
// (and its comment), play it again, move it up or down. Pure text edits on the
// song source (DESIGN §4); the parser reads them back. Each returns the new
// text, or null when the edit does not apply.

import { parseSong, headRow, headerLine, headerName, metaEnd, type Section } from './parse.ts';

const ORDER = /^(\s*(?:order|volgorde)\s*:\s*)(.*?)\s*$/i;

/** A header line with a new name and comment, keeping its start times. */
function header(raw: string, name: string, remark: string): string {
  const times = headerName(raw).times.length ? raw.slice(raw.search(/\s*@/)) : '';
  return `[${name}${times}]${remark ? ' ' + remark : ''}`;
}

const clean = (s: string) => s.replace(/[[\]\n]/g, '').replace(/\s+/g, ' ').trim();

/**
 * Rename the section whose header is at `row` and set its comment. Every
 * header with the old name (a repeat) and every Order: entry follows, so the
 * song keeps playing the same; the comment changes on this header only.
 */
export function renameSection(src: string, row: number, name: string, remark: string): string | null {
  const lines = src.split('\n'), h = headerLine(lines[row] ?? '');
  if (!h) return null;
  const to = clean(name).slice(0, 50), rm = clean(remark).slice(0, 80);
  if (!to) return null;
  const from = headerName(h.raw).name;
  const same = (n: string) => n.toLowerCase() === from.toLowerCase();
  const out = lines.map((l, i) => {
    if (i === row) return header(h.raw, to, rm);
    const o = headerLine(l);
    if (o && same(headerName(o.raw).name)) return header(o.raw, to, o.remark);
    return l;
  });
  if (to !== from) {
    const first = metaEnd(lines);
    for (let i = 0; i < first; i++) {
      const m = ORDER.exec(out[i]);
      if (m) out[i] = m[1] + m[2].split(',').map(s => same(s.trim()) ? to : s.trim()).join(', ');
    }
  }
  const next = out.join('\n');
  return next === src ? null : next;
}

/** Source rows of each section with a header: [header row, last row before the next header]. */
function blocks(src: string): { s: Section; lo: number; hi: number }[] {
  const lines = src.split('\n'), song = parseSong(src);
  const heads = song.sections.map(s => ({ s, lo: headRow.get(s) })).filter((b): b is { s: Section; lo: number } => b.lo !== undefined);
  return heads.map((b, i) => ({ ...b, hi: (heads[i + 1]?.lo ?? lines.length) - 1 }));
}
/** A block's lines without its trailing blank lines. */
function trimmed(lines: string[], lo: number, hi: number): string[] {
  const out = lines.slice(lo, hi + 1);
  while (out.length > 1 && !out[out.length - 1].trim()) out.pop();
  return out;
}

/**
 * Play the section at `row` again right after itself. Without Order: an empty
 * header with its name (a repeat, like ChordPro's {chorus}) goes in after the
 * section; with Order: the name is added after its first entry there.
 */
export function repeatSection(src: string, row: number): string | null {
  const lines = src.split('\n'), song = parseSong(src);
  const b = blocks(src).find(x => x.lo === row);
  if (!b || !b.s.name) return null;
  const first = metaEnd(lines);
  for (let i = 0; i < first; i++) {
    const m = ORDER.exec(lines[i]);
    if (!m) continue;
    const names = m[2].split(',').map(s => s.trim()).filter(Boolean);
    const at = names.findIndex(n => n.toLowerCase() === b.s.name.toLowerCase());
    if (at < 0 || !song.order.length) return null;
    names.splice(at + 1, 0, names[at]);
    lines[i] = m[1] + names.join(', ');
    return lines.join('\n');
  }
  const body = trimmed(lines, b.lo, b.hi);
  const end = b.lo + body.length; // first row after the section's last line
  lines.splice(end, 0, '', `[${b.s.name}]`);
  return lines.join('\n');
}

/** Move the section at `row` one place up (-1) or down (+1) in the text. */
export function moveSection(src: string, row: number, dir: -1 | 1): string | null {
  const lines = src.split('\n'), bs = blocks(src);
  const i = bs.findIndex(x => x.lo === row), j = i + dir;
  if (i < 0 || j < 0 || j >= bs.length) return null;
  const [a, b] = dir < 0 ? [bs[j], bs[i]] : [bs[i], bs[j]];
  const tb = trimmed(lines, b.lo, b.hi), ta = trimmed(lines, a.lo, a.hi);
  // The second block's trailing blank lines keep separating what comes after.
  const gap = Array<string>(b.hi - b.lo + 1 - tb.length).fill('');
  const out = [...lines.slice(0, a.lo), ...tb, '', ...ta, ...gap, ...lines.slice(b.hi + 1)];
  return out.join('\n');
}

/** A copy of the whole section at `row` (header and lines) right after it. */
export function duplicateSection(src: string, row: number): string | null {
  const lines = src.split('\n'), b = blocks(src).find(x => x.lo === row);
  if (!b) return null;
  const body = trimmed(lines, b.lo, b.hi);
  lines.splice(b.lo + body.length, 0, '', ...body);
  return lines.join('\n');
}
