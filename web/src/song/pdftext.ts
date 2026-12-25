// The text layer of a PDF as plain lines, for the importer (M48). Pure: the
// caller reads each page's glyphs with the PDF reader (web/src/pdf pageText).
// Glyphs on one baseline form a line; their x positions become columns of
// one typical character width, so chords set over lyrics stay over the right
// syllable; a wide gap between baselines becomes a blank line (a new section).

export interface Glyph { text: string; x: number; y: number; size: number; w: number }

const median = (xs: number[]) => { if (!xs.length) return 0; const s = [...xs].sort((a, b) => a - b); return s[(s.length - 1) >> 1] };

/** One page's glyphs as lines of text, columns kept. */
export function pageLines(glyphs: Glyph[]): string[] {
  const gs = glyphs.filter(g => g.text && g.size > 0 && Number.isFinite(g.x) && Number.isFinite(g.y));
  if (!gs.length) return [];
  // One character width per type size: a title set larger keeps single spaces, chords and lyrics of one size share columns.
  const widths = new Map<number, number[]>();
  for (const g of gs) if (g.text.trim() && g.w > 0) { const k = Math.round(g.size * 4); (widths.get(k) ?? widths.set(k, []).get(k)!).push(g.w / [...g.text].length) }
  const cwOf = (size: number) => median(widths.get(Math.round(size * 4)) ?? []) || size * 0.5;
  const left = Math.min(...gs.filter(g => g.text.trim()).map(g => g.x));
  // Lines: by baseline, within a third of the type size (superscripts and kerning jitter stay on it).
  const sorted = [...gs].sort((a, b) => a.y - b.y || a.x - b.x);
  const lines: { y: number; size: number; gs: Glyph[] }[] = [];
  for (const g of sorted) {
    const l = lines[lines.length - 1];
    if (l && Math.abs(g.y - l.y) <= Math.max(l.size, g.size) * 0.35) { l.gs.push(g); continue }
    lines.push({ y: g.y, size: g.size, gs: [g] });
  }
  const gaps = lines.slice(1).map((l, i) => l.y - lines[i].y);
  const step = median(gaps) || 12;
  const out: string[] = [];
  lines.forEach((l, i) => {
    if (i && gaps[i - 1] > step * 1.7) out.push('');
    const cw = cwOf(median(l.gs.map(g => g.size)));
    let s = '', end = -Infinity, space = false;
    for (const g of l.gs.sort((a, b) => a.x - b.x)) {
      if (!g.text.trim()) { space = true; end = Math.max(end, g.x + g.w); continue } // a space glyph: at least one space before the next
      const col = Math.round((g.x - left) / cw);
      // A space glyph or a real gap (more than a third of a character) becomes spaces up to the
      // glyph's column; touching glyphs of a proportional font follow on directly.
      if (space || g.x - end > cw * 0.33 || end === -Infinity) s += ' '.repeat(Math.max(s ? 1 : 0, col - s.length));
      space = false;
      s += g.text;
      end = g.x + g.w;
    }
    out.push(s.replace(/\s+$/, ''));
  });
  return out;
}

/** All pages as one text (pages apart by a blank line); empty when there is no text layer. */
export function pdfText(pages: Glyph[][]): string {
  const parts = pages.map(pageLines).filter(p => p.some(l => l.trim()));
  const text = parts.map(p => p.join('\n')).join('\n\n').replace(/\n{3,}/g, '\n\n').trim();
  return text ? text + '\n' : '';
}

/** Enough text to be a song's source (a scan, or a page with only a title, is not). */
export const hasTextLayer = (text: string) => text.split('\n').filter(l => l.trim()).length >= 3 && text.replace(/\s/g, '').length >= 20;
