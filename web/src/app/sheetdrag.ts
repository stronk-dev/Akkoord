// Drag a chord on the rendered sheet to another syllable (mouse and touch).
// The sheet is never edited: the drop rewrites the song text (anchor.ts via the
// editor), which re-renders the sheet and is saved as a normal revision.

import { FILL, sourceCol } from '../song/anchor.ts';

export interface SheetDragHooks {
  /** Whether chords may be moved now (own text, not a transposed or old version, not drawing). */
  can(): boolean;
  /** Move token `tok` of the chord line at source row `row` to lyric column `to`. */
  move(row: number, tok: number, to: number): void;
}

/** The displayed lyric with its spread-apart runs as FILL, so columns map back to the text. */
function shownLyric(ly: HTMLElement): string {
  let s = '';
  for (const n of ly.childNodes) s += n instanceof HTMLElement && n.classList.contains('ak-f') ? FILL.repeat(n.textContent!.length) : n.textContent;
  return s.replace(/ /g, ' ');
}
/** Column of an element inside a pre-formatted row. */
function colOf(row: HTMLElement, el: HTMLElement): number {
  let n = 0;
  for (const c of row.childNodes) { if (c === el) return n; n += c.textContent!.length }
  return n;
}

export function bindSheetDrag(box: HTMLElement, h: SheetDragHooks) {
  let d: { el: HTMLElement; row: number; tok: number; col0: number; ly: HTMLElement; x0: number; y0: number; cell: number; local: number; pid: number; on: boolean; k: number } | null = null;
  const reset = () => { if (d) { d.el.classList.remove('ak-drag'); d.el.style.left = '' } d = null };

  box.addEventListener('pointerdown', e => {
    if (e.button !== 0 || document.body.classList.contains('inking') || !h.can()) return;
    const el = (e.target as HTMLElement).closest<HTMLElement>('.ak-c[data-t]');
    const row = el?.closest<HTMLElement>('.ak-cl[data-ln]'), ly = row?.nextElementSibling as HTMLElement | null;
    if (!el || !row || !ly?.classList.contains('ak-ly')) return;
    if (e.pointerType === 'mouse') e.preventDefault(); // no text selection while dragging
    const len = el.textContent!.length || 1;
    d = { el, row: +row.dataset.ln!, tok: +el.dataset.t!, col0: colOf(row, el), ly, x0: e.clientX, y0: e.clientY,
      cell: el.getBoundingClientRect().width / len, local: el.offsetWidth / len, pid: e.pointerId, on: false, k: 0 };
  });
  box.addEventListener('pointermove', e => {
    if (!d || e.pointerId !== d.pid) return;
    const dx = e.clientX - d.x0;
    if (!d.on) {
      if (Math.abs(dx) < Math.max(6, d.cell * 0.6)) return;
      if (Math.abs(e.clientY - d.y0) > Math.abs(dx)) { d = null; return } // a vertical swipe scrolls
      d.on = true;
      try { d.el.setPointerCapture(d.pid) } catch { /* gone */ }
      d.el.classList.add('ak-drag');
    }
    e.preventDefault();
    d.k = Math.max(-d.col0, Math.round(dx / d.cell));
    d.el.style.left = `${d.k * d.local}px`; // local units: the page itself may be scaled
  });
  box.addEventListener('pointerup', e => {
    if (!d || e.pointerId !== d.pid) return;
    const x = d; reset();
    if (!x.on) return;
    // The click that follows a drag must not open the chord's grips.
    const stop = (ev: Event) => { ev.stopImmediatePropagation(); ev.preventDefault() };
    box.addEventListener('click', stop, true);
    setTimeout(() => box.removeEventListener('click', stop, true), 400);
    if (!x.k) return;
    const offset = Number(x.ly.previousElementSibling?.getAttribute('data-offset') || 0);
    h.move(x.row, x.tok, offset + sourceCol(shownLyric(x.ly), x.col0 + x.k));
  });
  box.addEventListener('pointercancel', reset);
}
