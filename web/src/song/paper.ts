// Paper: how a member prints songs (the Papier group of the sheet's Opmaak
// panel, UX §4b4). Pure: the page frame for a paper size, margin and binder
// punching, the holes to draw in the preview, and how a set's pages line up
// on sheets for double-sided printing.
//
// The punched side needs room beyond the normal margin: the text must clear
// the holes and the rings. That room is the binding gutter. Single-sided, the
// holes are always on the left. Double-sided, page 1 is a front (holes on the
// left) and page 2 its back (holes on the right), and so on.

import { PAPER, type Frame } from './layout.ts';

export type PaperSize = keyof typeof PAPER;
export type Margin = 'narrow' | 'normal' | 'wide';
export type Punch = 'none' | '2' | '4' | '23';

/** The normal margin on every side, in pt. */
export const MARGINS: Record<Margin, number> = { narrow: 24, normal: 36, wide: 54 };
const MM = 72 / 25.4;
/**
 * Punching: hole centres from the edge and hole diameter (mm), the spacing
 * between holes and how many. ISO 838 for 2 and 4 holes (12 mm in, 80 mm
 * apart); the 23-ring binder common in the Netherlands (9.5 mm apart).
 * `clear`: how far from the edge the text must start so holes and rings stay free.
 */
export const PUNCH: Record<Exclude<Punch, 'none'>, { inset: number; d: number; pitch: number; n: number; clear: number }> = {
  '2': { inset: 12, d: 6, pitch: 80, n: 2, clear: 22 },
  '4': { inset: 12, d: 6, pitch: 80, n: 4, clear: 22 },
  '23': { inset: 7.5, d: 5, pitch: 9.5, n: 23, clear: 18 },
};

export interface PaperPrefs { paper: PaperSize; margin: Margin; punch: Punch; duplex: boolean }

/** Extra room on the punched side beyond the margin (pt; 0 without punching or when the margin already clears it). */
export function bindingGutter(margin: Margin, punch: Punch): number {
  if (punch === 'none') return 0;
  return Math.max(0, Math.round(PUNCH[punch].clear * MM - MARGINS[margin]));
}

/** The page frame for printing: paper size, margins, binding gutter and duplex. */
export function paperFrame(p: PaperPrefs, headRows = 3.2, pageBase = 0): Frame {
  const [width, height] = PAPER[p.paper] ?? PAPER.a4, margin = MARGINS[p.margin] ?? MARGINS.normal;
  const binding = bindingGutter(p.margin, p.punch);
  return { width, height, margin, gutter: Math.max(14, margin * 0.6), headRows, ...(binding ? { binding, duplex: p.duplex } : p.duplex ? { duplex: true } : {}), pageBase };
}

/** Hole centres for the preview: distance from the punched edge and the y of each centre (pt). */
export function holes(punch: Punch, height: number): { inset: number; r: number; at: number[] } | null {
  if (punch === 'none') return null;
  const h = PUNCH[punch], span = (h.n - 1) * h.pitch * MM;
  return { inset: h.inset * MM, r: (h.d / 2) * MM, at: Array.from({ length: h.n }, (_, i) => height / 2 - span / 2 + i * h.pitch * MM) };
}

/**
 * Where each part of a set starts when printed: double-sided, every song (and
 * the song after the index page) starts on a new sheet, so a song can be taken
 * out or moved in the binder; a blank back fills in where needed. Single-sided
 * every page is its own sheet. Returns the page base for each part and the
 * blanks to insert after each part.
 */
export function setSheets(pages: number[], duplex: boolean): { base: number[]; blankAfter: boolean[]; total: number } {
  const base: number[] = [], blankAfter: boolean[] = [];
  let at = 0;
  for (const n of pages) {
    base.push(at);
    at += n;
    const blank = duplex && at % 2 === 1;
    blankAfter.push(blank);
    if (blank) at++;
  }
  // No blank back after the last part: the printer leaves it empty anyway.
  if (blankAfter.length && blankAfter[blankAfter.length - 1]) { blankAfter[blankAfter.length - 1] = false; at-- }
  return { base, blankAfter, total: at };
}

/** The @page rule for printing on this paper (content pages carry their own margins). */
export const pageRule = (p: PaperSize) => `@page{size:${p === 'letter' ? 'letter' : 'A4'} portrait;margin:0}`;
