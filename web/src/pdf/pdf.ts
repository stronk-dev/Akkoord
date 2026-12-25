// Akkoord's own PDF reader: pages drawn on a canvas in the browser, with no
// external service, CDN or dependency (the M29 reading view and the M48
// import). docs/DESIGN.md §13 explains the choice.
import { PdfDoc, PdfError, type Page } from './doc.ts';
import { pageMatrix, Renderer, type Gfx, type TextRun } from './render.ts';

export { PdfDoc, PdfError };
export type { TextRun };

export function openPdf(bytes: Uint8Array): PdfDoc { return new PdfDoc(bytes) }

/** A page's size in points as shown (rotation applied). */
export function pageSize(doc: PdfDoc, i: number) { return doc.size(doc.pages[i]) }

/** Draw page i onto gfx at scale device pixels per point. Returns what it left out. */
export async function drawPage(doc: PdfDoc, i: number, gfx: Gfx, scale: number, cancelled?: () => boolean): Promise<string[]> {
  const page: Page = doc.pages[i];
  doc.gaps.clear();
  const r = new Renderer(doc, gfx, { scale, cancelled });
  await r.page(page);
  return [...doc.gaps];
}

/** The text on page i, as runs in page points (x right, y down from the top left). */
export async function pageText(doc: PdfDoc, i: number): Promise<TextRun[]> {
  const out: TextRun[] = [];
  const nop = () => {};
  const gfx: Gfx = { save: nop, restore: nop, fill: nop, stroke: nop, clip: nop, image: nop, text: nop, paint: nop };
  const r = new Renderer(doc, gfx, { scale: 1, noDraw: true, onText: t => out.push(t) });
  await r.page(doc.pages[i]);
  return out;
}

export { pageMatrix };
