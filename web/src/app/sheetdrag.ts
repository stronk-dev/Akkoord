// Drag a chord on the rendered sheet to another syllable (mouse and touch).
// The sheet is never edited: the drop rewrites the song text (anchor.ts via the
// editor), which re-renders the sheet and is saved as a normal revision.
// While dragging, the chord snaps to syllable starts (hold Alt for single
// letters) and the target syllable lights up in the lyric.

import { FILL, sourceCol, unfill } from '../song/anchor.ts';
import { snapCol, syllables } from '../song/syllable.ts';
import { toast, tipHide } from './core.ts';

export interface SheetDragHooks {
  /** Whether chords may be moved now (own text, not a transposed or old version, not drawing). */
  can(): boolean;
  /** Move token `tok` of the chord line at source row `row` to lyric column `to`. */
  move(row: number, tok: number, to: number): void;
}

const CSS = `
.ak-movable .ak-cl .ak-c[data-t]{cursor:grab;border-radius:.15em}
.ak-movable .ak-cl .ak-c[data-t]:hover{background:var(--ak-now-bg,#e2462c1a);box-shadow:inset 0 -.1em 0 currentColor;text-decoration:none}
.ak-movable .ak-cl .ak-c[data-t]:hover::before{content:"";position:absolute;margin:-.05em 0 0 -.32em;width:.2em;height:1.1em;background:radial-gradient(currentColor 30%,transparent 35%) 0 0/.1em .2em;opacity:.6}
.ak-c.ak-drag{cursor:grabbing}
.ak-tgt{position:absolute;pointer-events:none;border-radius:.15em;background:color-mix(in srgb,var(--ak-chord,#e2462c) 22%,transparent);box-shadow:inset 0 -.12em 0 var(--ak-chord,#e2462c)}
`;
const HINT = 'akkoord.hint.align';

/** The displayed lyric with its spread-apart runs as FILL, so columns map back to the text. */
function shownLyric(ly: HTMLElement): string {
  let s = '';
  for (const n of ly.childNodes) s += n instanceof HTMLElement && n.classList.contains('ak-f') ? FILL.repeat(n.textContent!.length) : n.textContent;
  return s.replace(/ /g, ' ');
}
/** Column of an element inside a pre-formatted row. */
function colOf(row: HTMLElement, el: HTMLElement): number {
  let n = 0;
  for (const c of row.childNodes) { if (c === el) return n; n += c.textContent!.length }
  return n;
}
/** Displayed column of source lyric index `src` (the inverse of sourceCol). */
function shownCol(shown: string, src: number): number {
  let n = 0;
  for (let i = 0; i < shown.length; i++) if (shown[i] !== FILL) { if (n === src) return i; n++ }
  return shown.length + (src - n);
}

export function bindSheetDrag(box: HTMLElement, h: SheetDragHooks) {
  if (!document.getElementById('sheetDragCss')) { const s = document.createElement('style'); s.id = 'sheetDragCss'; s.textContent = CSS; document.head.append(s) }
  let d: { el: HTMLElement; row: number; tok: number; col0: number; ly: HTMLElement; shown: string; lyric: string; x0: number; y0: number; cell: number; local: number; pid: number; on: boolean; to: number; tgt: HTMLElement | null; tip?: string } | null = null;
  const reset = () => { if (d) { d.el.classList.remove('ak-drag'); d.el.style.left = ''; d.tgt?.remove(); if (d.tip) d.el.dataset.tip = d.tip } d = null };

  // Hover: movable chords look grabbable; the first time, say how.
  box.addEventListener('pointerover', e => {
    const el = (e.target as HTMLElement).closest<HTMLElement>('.ak-cl .ak-c[data-t]');
    if (!el) return;
    const can = h.can() && !document.body.classList.contains('inking');
    box.classList.toggle('ak-movable', can);
    if (!can) return;
    if (e.pointerType === 'mouse') el.dataset.tip ||= 'Klik: grepen · Slepen: naar een andere lettergreep · Rechtsklik: meer';
    if (!localStorage.getItem(HINT)) {
      localStorage.setItem(HINT, '1');
      toast(e.pointerType === 'mouse' ? 'Tip: sleep een akkoord naar een andere lettergreep. Rechtsklik voor meer, zoals Uitlijnen.' : 'Tip: sleep een akkoord opzij naar een andere lettergreep. Lang drukken voor meer, zoals Uitlijnen.', 7000);
    }
  });

  box.addEventListener('pointerdown', e => {
    if (e.button !== 0 || document.body.classList.contains('inking') || !h.can()) return;
    const el = (e.target as HTMLElement).closest<HTMLElement>('.ak-c[data-t]');
    const row = el?.closest<HTMLElement>('.ak-cl[data-ln]'), ly = row?.nextElementSibling as HTMLElement | null;
    if (!el || !row || !ly?.classList.contains('ak-ly')) return;
    if (e.pointerType === 'mouse') e.preventDefault(); // no text selection while dragging
    const len = el.textContent!.length || 1, shown = shownLyric(ly), col0 = colOf(row, el);
    d = { el, row: +row.dataset.ln!, tok: +el.dataset.t!, col0, ly, shown, lyric: unfill(shown), x0: e.clientX, y0: e.clientY,
      cell: el.getBoundingClientRect().width / len, local: el.offsetWidth / len, pid: e.pointerId, on: false, to: sourceCol(shown, col0), tgt: null };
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
      d.tip = d.el.dataset.tip; delete d.el.dataset.tip; tipHide(); // the bubble would cover the lyric
      d.tgt = document.createElement('div'); d.tgt.className = 'ak-tgt';
      d.ly.parentElement!.append(d.tgt);
    }
    e.preventDefault();
    // Snap to the nearest syllable start in the text (Alt: any letter), then show it where it is drawn.
    const raw = Math.max(0, sourceCol(d.shown, Math.max(0, d.col0 + Math.round(dx / d.cell))));
    d.to = e.altKey ? raw : snapCol(d.lyric, raw);
    const at = shownCol(d.shown, d.to);
    d.el.style.left = `${(at - d.col0) * d.local}px`; // local units: the page itself may be scaled
    const syl = syllables(d.lyric).find(s => s.col === d!.to);
    const w = syl ? shownCol(d.shown, syl.end) - at : 1;
    Object.assign(d.tgt!.style, { left: `${d.ly.offsetLeft + at * d.local}px`, top: `${d.ly.offsetTop}px`, width: `${Math.max(1, w) * d.local}px`, height: `${d.ly.offsetHeight}px` });
  });
  box.addEventListener('pointerup', e => {
    if (!d || e.pointerId !== d.pid) return;
    const x = d; reset();
    if (!x.on) return;
    // The click that follows a drag must not open the chord's grips.
    const stop = (ev: Event) => { ev.stopImmediatePropagation(); ev.preventDefault() };
    box.addEventListener('click', stop, true);
    setTimeout(() => box.removeEventListener('click', stop, true), 400);
    if (x.to === sourceCol(x.shown, x.col0)) return;
    const offset = Number(x.ly.previousElementSibling?.getAttribute('data-offset') || 0); // a wrapped lyric row starts later in the line
    h.move(x.row, x.tok, offset + x.to);
  });
  box.addEventListener('pointercancel', reset);
  // Once a chord is being dragged the browser must not take the gesture over
  // (it cancels the pointer as soon as it starts panning or zooming).
  box.addEventListener('touchmove', e => { if (d?.on) e.preventDefault() }, { passive: false });
}
