import { t as uiText } from './i18n.ts';
// Direct manipulation on the rendered sheet (mouse, touch, keyboard). The
// sheet is never edited: every change rewrites the song text (anchor.ts,
// bars.ts via the editor), which re-renders the sheet and is saved as a
// normal revision on its base (a stale base shows the conflict).
//
// - Chords: drag to another syllable; snaps to syllable starts (Alt: any
//   letter) and lights up the target syllable.
// - Bar lines ("|" on a chord line, the measure dividers): drag sideways;
//   over a lyric they snap to the gap before a word or a syllable start (Alt:
//   any letter), on a chord-only line to a free column (chords never move).
// - Section headers (the section boundaries): drag up or down; snaps to the
//   boundary between two sheet lines, the line joins the other section.
// Touch: chords drag at once; bars and headers after a long press (a long
// press without moving opens the menu). Esc cancels a drag. A click focuses a
// bar or header: ←/→ (bar) or ↑/↓ (header) nudge it, Delete removes a bar.
// Sheet edits have their own undo (Ctrl/Cmd+Z, Ctrl+Y, and a button).

import { bottomTool } from './bottom.ts';
import { FILL, sourceCol, unfill } from '../song/anchor.ts';
import { snapCol, syllables } from '../song/syllable.ts';
import { tokenize } from '../song/chord.ts';
import { aroundHead, freeCol, insertBarAt, insertBarBefore, moveBarAt, moveBoundary, removeBarAt, snapBar, stepBarAt, isBarAt, type Unit } from '../song/bars.ts';
import { toast, tipHide, type CtxItem } from './core.ts';
import { icon } from './icons.ts';

export interface SheetDragHooks {
  /** Whether the text may be changed now (own text, not a transposed or old version, not drawing). */
  can(): boolean;
  canHeader(): boolean;
  /** Move token `tok` of the chord line at source row `row` to lyric column `to`. */
  move(row: number, tok: number, to: number): void;
  /** The song text (source of truth). */
  text(): string;
  /** Replace the text: one edit, saved like typing. */
  apply(next: string): void;
  /** Open the sheet's context menu for an element (a long press on a bar or header). */
  menu?(t: HTMLElement, x: number, y: number): void;
  /** Whether the last apply/move went into the editor's own undo history (the editor is shown). */
  native?(): boolean;
  /** Undo (or redo) one step of the editor's own history; false when it cannot. */
  history?(redo: boolean): boolean;
  /** The shared undo toast (J11): `what` names the edit ("Akkoord verschoven"); the hook adds for whom. Without it the sheet keeps its own button. */
  toast?(what: string, undo: () => void): void;
}

const CSS = `
.ak-movable .ak-cl[data-ln] .ak-c[data-t]{cursor:grab;border-radius:.15em}
.ak-movable .ak-cl[data-ln] .ak-c[data-t]:hover{background:var(--ak-now-bg,#e2462c1a);box-shadow:inset 0 -.1em 0 currentColor;text-decoration:none}
.ak-movable .ak-cl[data-ln] .ak-c[data-t]:hover::before{content:"";position:absolute;margin:-.05em 0 0 -.32em;width:.2em;height:1.1em;background:radial-gradient(currentColor 30%,transparent 35%) 0 0/.1em .2em;opacity:.6}
.ak-c.ak-drag{cursor:grabbing}
.ak-tgt{position:absolute;pointer-events:none;border-radius:.15em;background:color-mix(in srgb,var(--ak-chord,#e2462c) 22%,transparent);box-shadow:inset 0 -.12em 0 var(--ak-chord,#e2462c)}
.ak-bar{position:relative;-webkit-touch-callout:none;-webkit-user-select:none;user-select:none}
.ak-movable .ak-bar{cursor:ew-resize}
.ak-movable .ak-bar:hover,.ak-bar.ak-armed,.ak-bar.ak-drag{color:var(--ak-chord,#e2462c);background:var(--ak-now-bg,#e2462c1a);border-radius:.15em}
.ak-movable .ak-bar:hover::after,.ak-bar.ak-armed::after,.ak-bar.ak-drag::after{content:"";position:absolute;left:50%;top:-.35em;width:.5em;height:.3em;margin-left:-.25em;border-radius:.15em;background:radial-gradient(currentColor 35%,transparent 40%) 0 0/.17em .15em}
.ak-bar.ak-drag{z-index:2;cursor:grabbing}
.ak-bar:focus,.ak-sh:focus{outline:.12em solid var(--ak-chord,#e2462c);outline-offset:.08em;border-radius:.15em}
.ak-sh[data-hr]{position:relative;-webkit-touch-callout:none;-webkit-user-select:none;user-select:none}
#pages.ak-movable .ak-sh[data-hr],.ak-movable .ak-sh[data-hr]{cursor:ns-resize}
.ak-movable .ak-sh[data-hr]:hover,.ak-sh.ak-armed,.ak-sh.ak-drag{color:var(--ak-chord,#e2462c);background:var(--ak-now-bg,#e2462c0d);border-radius:.2em}
.ak-movable .ak-sh[data-hr]:hover::before,.ak-sh.ak-armed::before,.ak-sh.ak-drag::before{content:"";position:absolute;left:-.75em;top:50%;width:.45em;height:.8em;margin-top:-.4em;background:radial-gradient(currentColor 35%,transparent 40%) 0 0/.22em .2em;opacity:.8}
.ak-sh.ak-drag{opacity:.45}
.ak-tbar{position:absolute;pointer-events:none;width:.14em;border-radius:.07em;background:var(--ak-chord,#e2462c);opacity:.7}
#akSecGo{position:fixed;z-index:59;pointer-events:none;height:0;border-top:.16em dashed var(--ak-chord,#e2462c)}
#akSecGo span{position:absolute;left:0;bottom:.25em;font:700 12px/1.2 Archivo,Inter,system-ui,sans-serif;color:#fff;background:var(--ak-chord,#e2462c);border-radius:.6em;padding:.15em .55em;white-space:nowrap}
#sheetUndo{position:fixed;left:var(--safe-center,50%);transform:translateX(-50%);z-index:61;display:flex;gap:6px;align-items:center;background:var(--ink);color:var(--bg);border:0;border-radius:12px;padding:8px 14px;font-size:14px;box-shadow:0 6px 24px rgba(0,0,0,.25);cursor:pointer}
#sheetUndo svg{width:16px;height:16px}
@media print{.ak-bar::after,.ak-sh::before,#akSecGo,#sheetUndo{display:none}}
`;
const HINT = 'akkoord.hint.align', HINT_BAR = 'akkoord.hint.bars';
const LONG = 380; // ms before a held finger picks up a bar or header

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
const exp = (s: string) => s.replace(/\r$/, '').replace(/\t/g, '    ');
export const headName = (line: string) => (/\[([^\]@]+)/.exec(line)?.[1] ?? line).trim();
const rowAttr = (row: HTMLElement) => row.dataset.ln ?? row.dataset.r;

/** What a pointer is moving: a chord, a bar (over a lyric or on a chord-only line) or a section header. */
type Drag = {
  kind: 'chord' | 'bar' | 'sec'; el: HTMLElement; pid: number; x0: number; y0: number; on: boolean; touch: boolean; armed: boolean;
  row: number; tok: number; col0: number; cell: number; local: number; to: number;
  ly: HTMLElement | null; shown: string; lyric: string; line: string; tgt: HTMLElement | null; tip?: string;
  units?: { k: number; els: HTMLElement[] }[]; k0?: number; lo?: number; hi?: number; name?: string;
};

/** The drag styles (sheet and editor share the section-boundary line). */
export function dividerCss() {
  if (!document.getElementById('sheetDragCss')) { const s = document.createElement('style'); s.id = 'sheetDragCss'; s.textContent = CSS; document.head.append(s) }
}

export function bindSheetDrag(box: HTMLElement, h: SheetDragHooks) {
  dividerCss();
  let d: Drag | null = null, lp = 0, touchMenuUntil = 0;
  const can = () => h.can() && !document.body.classList.contains('inking');

  // ---------- history ----------
  // With the editor shown, a sheet edit goes into the editor's own undo history (one stack for
  // the sheet, the editor's chord and bar drags and typing): Ctrl+Z here or in the text undoes it.
  // With the editor hidden, the sheet keeps the steps itself.
  type Step = { before: string; after: string; focus?: string; native?: boolean; what?: string };
  const undo: Step[] = [], redo: Step[] = [];
  let undoT = 0;
  const undoBtn = document.createElement('button');
  undoBtn.id = 'sheetUndo'; undoBtn.type = 'button'; undoBtn.hidden = true;
  undoBtn.innerHTML = `${icon('undo')} ${uiText('uiAgenda.ongedaanMaken')}`;
  undoBtn.onclick = () => back();
  document.body.append(undoBtn);
  bottomTool(undoBtn);
  const showUndo = (what = uiText('bandEdit.chordMoved')) => {
    if (h.toast) { h.toast(what, back); return }
    undoBtn.hidden = false;
    clearTimeout(undoT); undoT = window.setTimeout(() => { undoBtn.hidden = true }, 8000);
  };
  /** One sheet edit: apply it, remember it, keep the focus on what moved. */
  const edit = (next: string | null | undefined, focus?: string, quiet = false, what?: string) => {
    const before = h.text();
    if (next == null || next === before) return false;
    editing = true;
    try { h.apply(next) } finally { editing = false }
    const after = h.text();
    if (after === before) return false;
    undo.push({ before, after, focus, native: h.native?.(), what }); redo.length = 0;
    if (undo.length > 50) undo.shift();
    if (focus) refocus(focus);
    if (!quiet) showUndo(what);
    return true;
  };
  /** Undo (or redo) one step: through the editor's history when it went there, else by text. The focus stays put. */
  const stepBack = (s: Step, re: boolean) => {
    const was = document.activeElement as HTMLElement | null, want = re ? s.after : s.before;
    editing = true;
    try { if (!(s.native && h.history?.(re) && h.text() === want)) h.apply(want) } finally { editing = false }
    if (was && was !== document.activeElement && was.isConnected && was !== document.body) was.focus({ preventScroll: true });
  };
  const back = () => {
    const s = undo.pop();
    undoBtn.hidden = true;
    if (!s) return;
    if (h.text() !== s.after) { undo.length = redo.length = 0; toast(uiText('uiLiedjes.hetBladIsIntussenVeranderd')); return }
    stepBack(s, false);
    redo.push(s);
    toast(uiText('setlist.undone'), 2500);
  };
  const forward = () => {
    const s = redo.pop();
    if (!s || h.text() !== s.before) { redo.length = 0; return }
    stepBack(s, true);
    undo.push(s); showUndo(s.what);
    if (s.focus) refocus(s.focus);
  };
  // Keyboard focus on a bar or header survives re-renders (after an edit, a save, a resize): kf
  // is what has it, as a selector; a re-render puts the focus on the new node.
  let kf: string | null = null, editing = false; // editing: an edit focuses the editor's text for a moment
  const focusEl = (el: HTMLElement) => { el.tabIndex = -1; el.focus({ preventScroll: true }) };
  const keyOf = (el: HTMLElement): string | null => {
    if (el.matches('.ak-sh[data-hr]')) return headSel(+el.dataset.hr!);
    const row = el.closest<HTMLElement>('.ak-cl'), r = row && rowAttr(row);
    return el.matches('.ak-bar[data-t]') && r != null ? barSel(+r, +el.dataset.t!) : null;
  };
  const grab = (el: HTMLElement) => { focusEl(el); kf = keyOf(el) };
  // Focus that leaves for somewhere else (not a node going away in a re-render) ends it.
  box.addEventListener('focusout', e => {
    const t = e.target as HTMLElement;
    if (editing) return;
    // Decide after the fact: a node taken out by a re-render may blur on its way out.
    setTimeout(() => { if (t.isConnected && !box.contains(document.activeElement)) kf = null }, 0);
  });
  new MutationObserver(() => {
    if (!kf) return;
    const a = document.activeElement as HTMLElement | null;
    if (a && a !== document.body && a.id !== 'src' && (!box.contains(a) || a.matches(kf))) return;
    const el = box.querySelector<HTMLElement>(kf);
    if (el && el !== a) focusEl(el);
  }).observe(box, { childList: true, subtree: true });
  /** After the re-render, focus the element `sel` points at. */
  const refocus = (sel: string) => {
    const el = box.querySelector<HTMLElement>(sel);
    if (el) focusEl(el); // the observer moves it to the new node once the sheet is drawn again
    kf = sel;
  };
  const barSel = (row: number, tok: number) => `.ak-cl[data-ln="${row}"] .ak-bar[data-t="${tok}"],.ak-cl[data-r="${row}"] .ak-bar[data-t="${tok}"]`;
  const headSel = (row: number) => `.ak-sh[data-hr="${row}"]`;

  // ---------- hover: what can move looks grabbable; the first time, say how ----------
  box.addEventListener('pointerover', e => {
    const t = e.target as HTMLElement;
    const chord = t.closest<HTMLElement>('.ak-cl[data-ln] .ak-c[data-t]'), bar = t.closest<HTMLElement>('.ak-bar[data-t]'), sec = t.closest<HTMLElement>('.ak-sh[data-hr]');
    if (!chord && !bar && !sec) return;
    const ok = can() && (!sec || h.canHeader());
    box.classList.toggle('ak-movable', ok);
    if (!ok) return;
    const mouse = e.pointerType === 'mouse';
    if (chord) {
      if (mouse) chord.dataset.tip ||= uiText('uiLiedjes.klikGrepenSlepenNaarEen');
      if (!localStorage.getItem(HINT)) {
        localStorage.setItem(HINT, '1');
        toast(mouse ? uiText('uiLiedjes.tipSleepEenAkkoordNaar') : uiText('uiLiedjes.tipSleepEenAkkoordOpzij'), 7000);
      }
      return;
    }
    const el = (bar ?? sec)!;
    if (mouse) el.dataset.tip ||= bar ? uiText('uiLiedjes.maatstreepSlepenVerplaatsenKlikEn')
      : uiText('uiLiedjes.sectiegrensSlepenOmhoogOfOmlaag');
    if (!localStorage.getItem(HINT_BAR)) {
      localStorage.setItem(HINT_BAR, '1');
      toast(mouse ? uiText('uiLiedjes.tipMaatstrepenEnSectiekoppenKun') : uiText('uiLiedjes.tipHoudEenMaatstreepOf'), 7000);
    }
  });

  // ---------- start ----------
  const begin = (e: PointerEvent, el: HTMLElement): Drag | null => {
    const base = { el, pid: e.pointerId, x0: e.clientX, y0: e.clientY, on: false, touch: e.pointerType !== 'mouse', armed: e.pointerType === 'mouse', tgt: null,
      ly: null, shown: '', lyric: '', line: '', col0: 0, cell: 1, local: 1, to: 0, row: 0, tok: 0 };
    if (el.classList.contains('ak-sh')) {
      const hr = +el.dataset.hr!, a = aroundHead(h.text(), hr);
      if (!a) return null;
      const all: Unit[] = [...a.prev, ...a.own];
      // The element of each line nearest the header (a section can show more than once).
      const hb = el.getBoundingClientRect();
      const units = all.map((u, k) => {
        const cands = [...box.querySelectorAll<HTMLElement>(`[data-ln="${u.start}"],[data-r="${u.start}"]`)];
        let best: HTMLElement | null = null, bd = Infinity;
        for (const c of cands) { const r = c.getBoundingClientRect(), dd = Math.hypot(r.left - hb.left, r.top - hb.top); if (dd < bd) { bd = dd; best = c } }
        const els = best ? [best] : [];
        if (best?.dataset.ln && best.nextElementSibling instanceof HTMLElement) els.push(best.nextElementSibling);
        return { k, els };
      });
      const k0 = a.prev.length;
      return { ...base, kind: 'sec', row: hr, units, k0, to: k0, lo: a.prevHead < 0 ? k0 : Math.min(k0, 1), hi: a.prevHead < 0 ? k0 : Math.max(k0, all.length - 1), name: headName(h.text().split('\n')[hr] ?? '') };
    }
    const row = el.closest<HTMLElement>('.ak-cl'), r = row && rowAttr(row);
    if (!row || r === undefined) return null;
    // A chord drawn larger than the text (Opmaak) sits in a box of data-w chars.
    const len = +(el.dataset.w || 0) || el.textContent!.length || 1, kind = el.classList.contains('ak-bar') ? 'bar' as const : 'chord' as const;
    const cell = el.getBoundingClientRect().width / len, local = el.offsetWidth / len;
    if (row.dataset.ln !== undefined) {
      const ly = row.nextElementSibling as HTMLElement | null;
      if (!ly?.classList.contains('ak-ly')) return null;
      const shown = shownLyric(ly), col0 = colOf(row, el);
      return { ...base, kind, row: +r, tok: +el.dataset.t!, col0, ly, shown, lyric: unfill(shown), cell, local, to: sourceCol(shown, col0) };
    }
    if (kind !== 'bar') return null; // a chord on a chord-only line: no syllable to go to
    const line = exp(h.text().split('\n')[+r] ?? ''), t = tokenize(line)[+el.dataset.t!];
    if (!t) return null;
    return { ...base, kind, row: +r, tok: +el.dataset.t!, col0: t.col, line, cell, local, to: t.col };
  };

  const lift = (x: Drag) => {
    x.on = true;
    try { x.el.setPointerCapture(x.pid) } catch { /* gone */ }
    x.el.classList.add('ak-drag'); x.el.classList.remove('ak-armed');
    x.tip = x.el.dataset.tip; delete x.el.dataset.tip; tipHide(); // the bubble would cover the lyric
    if (x.kind === 'sec') {
      const g = document.createElement('div'); g.id = 'akSecGo'; g.innerHTML = '<span></span>'; g.querySelector('span')!.textContent = `${x.name} ${uiText('uiLiedjes.begintHier')}`;
      document.getElementById('akSecGo')?.remove(); document.body.append(g); x.tgt = g;
    } else {
      x.tgt = document.createElement('div'); x.tgt.className = x.kind === 'bar' ? 'ak-tbar' : 'ak-tgt';
      x.el.closest('.ak-b')!.append(x.tgt);
    }
  };
  const reset = () => {
    clearTimeout(lp);
    if (d) {
      d.el.classList.remove('ak-drag', 'ak-armed'); d.el.style.left = ''; d.tgt?.remove(); if (d.tip) d.el.dataset.tip = d.tip;
      try { d.el.releasePointerCapture(d.pid) } catch { /* gone */ }
    }
    d = null;
  };
  // The click that follows a drag must not open grips or focus anything.
  const eatClick = () => {
    const stop = (ev: Event) => { ev.stopImmediatePropagation(); ev.preventDefault() };
    box.addEventListener('click', stop, true);
    setTimeout(() => box.removeEventListener('click', stop, true), 400);
  };

  // Touch on a bar or header: a long press picks it up (the sheet's own long-press menu must not fire).
  box.addEventListener('pointerdown', e => {
    if (e.pointerType === 'mouse' || !can()) return;
    const el = (e.target as HTMLElement).closest<HTMLElement>('.ak-bar[data-t],.ak-sh[data-hr]');
    if (!el || (el.matches(".ak-sh") && !h.canHeader())) return;
    e.stopPropagation();
    reset();
    d = begin(e, el);
    if (!d) return;
    touchMenuUntil = Date.now() + 2000;
    lp = window.setTimeout(() => { if (d && !d.on) { d.armed = true; d.el.classList.add('ak-armed'); navigator.vibrate?.(10); tipHide() } }, LONG);
  }, true);
  box.addEventListener('contextmenu', e => {
    if (Date.now() < touchMenuUntil && (e.target as HTMLElement).closest('.ak-bar[data-t],.ak-sh[data-hr]')) { e.preventDefault(); e.stopPropagation() }
  }, true);

  box.addEventListener('pointerdown', e => {
    if (e.button !== 0 || !can() || e.pointerType !== 'mouse' && !(e.target as HTMLElement).closest('.ak-c[data-t]')) return;
    const el = (e.target as HTMLElement).closest<HTMLElement>('.ak-cl[data-ln] .ak-c[data-t],.ak-bar[data-t],.ak-sh[data-hr]');
    if (!el || (el.matches('.ak-sh') && !h.canHeader())) return;
    if (e.pointerType === 'mouse') e.preventDefault(); // no text selection while dragging
    reset();
    d = begin(e, el);
    if (d) d.armed = true; // a chord drags at once, by mouse or finger
  });

  box.addEventListener('pointermove', e => {
    if (!d || e.pointerId !== d.pid) return;
    const x = d, dx = e.clientX - x.x0, dy = e.clientY - x.y0;
    if (!x.on) {
      if (!x.armed) { if (Math.hypot(dx, dy) > 8) reset(); return } // a finger that moves before the long press scrolls
      if (x.kind === 'sec') { if (Math.abs(dy) < (x.touch ? 4 : 6)) return }
      else {
        if (Math.abs(dx) < (x.touch && x.kind === 'bar' ? 4 : Math.max(6, x.cell * 0.6))) return;
        if (!(x.touch && x.kind === 'bar') && Math.abs(dy) > Math.abs(dx)) { reset(); return } // a vertical swipe scrolls
      }
      lift(x);
    }
    e.preventDefault();
    if (x.kind === 'sec') return dragSec(x, e);
    if (x.ly) {
      // Snap to the nearest syllable start (a bar: the gap before a word too); Alt: any letter. Then show it where it is drawn.
      const raw = Math.max(0, sourceCol(x.shown, Math.max(0, x.col0 + Math.round(dx / x.cell))));
      x.to = e.altKey ? raw : x.kind === 'bar' ? snapBar(x.lyric, raw) : snapCol(x.lyric, raw);
      const at = shownCol(x.shown, x.to);
      x.el.style.left = `${(at - x.col0) * x.local}px`; // local units: the page itself may be scaled
      if (x.kind === 'bar') {
        Object.assign(x.tgt!.style, { left: `${x.ly.offsetLeft + (at + 0.45) * x.local}px`, top: `${x.ly.offsetTop - x.ly.offsetHeight}px`, height: `${x.ly.offsetHeight * 2}px` });
        return;
      }
      const syl = syllables(x.lyric).find(s => s.col === x.to);
      const w = syl ? shownCol(x.shown, syl.end) - at : 1;
      Object.assign(x.tgt!.style, { left: `${x.ly.offsetLeft + at * x.local}px`, top: `${x.ly.offsetTop}px`, width: `${Math.max(1, w) * x.local}px`, height: `${x.ly.offsetHeight}px` });
      return;
    }
    // A bar on a chord-only line: the free column nearest the pointer; chords keep their columns.
    x.to = freeCol(x.line, x.tok, Math.max(0, x.col0 + Math.round(dx / x.cell)), x.el.textContent!.length);
    x.el.style.left = `${(x.to - x.col0) * x.local}px`;
    const row = x.el.parentElement!;
    Object.assign(x.tgt!.style, { left: `${row.offsetLeft + (x.to + 0.45) * x.local}px`, top: `${row.offsetTop}px`, height: `${row.offsetHeight}px` });
  });

  /** Section header: the boundary between two sheet lines nearest the pointer. */
  const dragSec = (x: Drag, e: PointerEvent) => {
    const us = x.units!, rect = (k: number) => {
      const rs = us[k].els.map(el => el.getBoundingClientRect());
      if (!rs.length) return null;
      return { left: Math.min(...rs.map(r => r.left)), right: Math.max(...rs.map(r => r.right)), top: Math.min(...rs.map(r => r.top)), bottom: Math.max(...rs.map(r => r.bottom)) };
    };
    let best = x.to, bd = Infinity, at = { left: 0, width: 0, top: 0 };
    for (let k = x.lo!; k <= x.hi!; k++) {
      const r = k < us.length ? rect(k) : null, p = k > 0 ? rect(k - 1) : null;
      const y = r ? r.top : p ? p.bottom : null;
      if (y === null) continue;
      const b = (r ?? p)!, ox = Math.max(0, b.left - e.clientX, e.clientX - b.right);
      const dd = Math.abs(e.clientY - y) + ox * 2;
      if (dd < bd) { bd = dd; best = k; at = { left: b.left, width: b.right - b.left, top: y } }
    }
    x.to = best;
    Object.assign(x.tgt!.style, { left: `${at.left}px`, width: `${Math.max(40, at.width)}px`, top: `${at.top}px` });
    x.tgt!.classList.toggle('same', best === x.k0);
  };

  box.addEventListener('pointerup', e => {
    if (!d || e.pointerId !== d.pid) return;
    const x = d; reset();
    if (!can()) { eatClick(); return } // The editor may have closed during the drag.
    if (!x.on) {
      if (x.touch && x.armed && x.kind !== 'chord') { eatClick(); h.menu?.(x.el, e.clientX, e.clientY); return } // a long press without moving
      if (x.kind !== 'chord') grab(x.el); // a click: the keyboard can nudge it now
      return;
    }
    eatClick();
    if (x.kind === 'sec') {
      if (x.to === x.k0) return;
      const m = moveBoundary(h.text(), x.row, x.to - x.k0!);
      if (m) edit(m.text, headSel(m.row), false, uiText('bandEdit.boundaryMoved'));
      return;
    }
    if (x.ly) {
      if (x.to === sourceCol(x.shown, x.col0)) return;
      const offset = Number(x.ly.previousElementSibling?.getAttribute('data-offset') || 0); // a wrapped lyric row starts later in the line
      if (x.kind === 'chord') { const before = h.text(); h.move(x.row, x.tok, offset + x.to); const after = h.text(); if (after !== before) { const what = uiText('bandEdit.chordMoved'); undo.push({ before, after, native: h.native?.(), what }); redo.length = 0; showUndo(what) } return }
      const m = moveBarAt(h.text(), x.row, x.tok, offset + x.to);
      if (m) edit(m.text, barSel(m.row, m.tok), false, uiText('bandEdit.barMoved')); else toast(uiText('uiLiedjes.daarPastDeMaatstreepNiet'), 4000);
      return;
    }
    if (x.to === x.col0) return;
    const m = moveBarAt(h.text(), x.row, x.tok, x.to);
    if (m) edit(m.text, barSel(m.row, m.tok), false, uiText('bandEdit.barMoved'));
  });
  box.addEventListener('pointercancel', e => { if (d && e.pointerId === d.pid) reset() });
  // Once something is being dragged (or a finger has picked it up) the browser must not take the gesture over.
  box.addEventListener('touchmove', e => { if (d?.on || (d?.touch && d.armed)) e.preventDefault() }, { passive: false });

  // ---------- keyboard ----------
  addEventListener('keydown', e => {
    if (e.key === 'Escape' && d) { const on = d.on; reset(); if (on) { eatClick(); e.preventDefault(); e.stopPropagation() } }
  }, true);
  box.addEventListener('keydown', e => {
    const el = document.activeElement as HTMLElement | null;
    if (!el || !box.contains(el) || !can()) return;
    if (el.matches('.ak-bar[data-t]')) {
      const row = el.closest<HTMLElement>('.ak-cl'), r = row && rowAttr(row);
      if (r === undefined || r === null) return;
      const tok = +el.dataset.t!;
      if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
        e.preventDefault();
        const m = stepBarAt(h.text(), +r, tok, e.key === 'ArrowLeft' ? -1 : 1, e.altKey ? 'char' : 'syl');
        if (!m || !edit(m.text, barSel(m.row, m.tok), true)) toast(e.key === 'ArrowLeft' ? uiText('uiLiedjes.verderNaarLinksKanNiet') : uiText('uiLiedjes.hierIsGeenPlekDe'), 2500);
      } else if (e.key === 'Delete' || e.key === 'Backspace') {
        e.preventDefault(); edit(removeBarAt(h.text(), +r, tok), undefined, false, uiText('bandEdit.barChanged'));
      } else if (e.key === 'Escape') el.blur();
      return;
    }
    if (h.canHeader() && el.matches('.ak-sh[data-hr]') && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
      e.preventDefault();
      const m = moveBoundary(h.text(), +el.dataset.hr!, e.key === 'ArrowUp' ? -1 : 1);
      if (!m || !edit(m.text, headSel(m.row), true)) toast(uiText('uiLiedjes.verderKanNietEenSectie'), 2500);
    } else if (el.matches('.ak-sh[data-hr]') && e.key === 'Escape') el.blur();
  });
  // Ctrl/Cmd+Z, Ctrl+Y, Ctrl+Shift+Z for sheet edits, when the typing focus is not in a field.
  addEventListener('keydown', e => {
    if (e.defaultPrevented || !(e.ctrlKey || e.metaKey) || e.altKey) return;
    const k = e.key.toLowerCase();
    if (k !== 'z' && k !== 'y') return;
    const t = e.target as HTMLElement;
    if (t.isContentEditable || t.closest('input, textarea, select')) return;
    const onSheet = box.contains(t) || t.id === 'sheetUndo';
    if (!onSheet && (t !== document.body || !box.offsetParent || document.querySelector('dialog[open]'))) return;
    // Chromium can send a native undo to the last textarea even after focus
    // moved to a bar. A sheet shortcut must never undo unrelated typing.
    const re = k === 'y' || e.shiftKey;
    if (onSheet || (re ? redo : undo).length) e.preventDefault();
    if (re && redo.length) forward();
    else if (!re && undo.length) back();
  });

  // ---------- context-menu items (songs.ts adds them to the sheet's menu) ----------
  const toSel = (at: DivAt) => 'bar' in at ? barSel(at.bar[0], at.bar[1]) : headSel(at.head);
  /** Bar and section-boundary actions for what was right-clicked (or long-pressed); [] when none apply. */
  function items(t: HTMLElement, at: { x: number; y: number }): CtxItem[] {
    if (!can()) return [];
    const go = (target: DivTarget) => dividerItems(h.text, target, (next, a) => edit(next, a && toSel(a), false, uiText(target.kind === 'head' ? 'bandEdit.boundaryMoved' : 'bandEdit.barChanged')));
    const sec = t.closest<HTMLElement>('.ak-sh[data-hr]');
    if (sec) return go({ kind: 'head', row: +sec.dataset.hr! });
    const row = t.closest<HTMLElement>('.ak-cl'), r = row && rowAttr(row);
    if (!row || r === undefined) return [];
    const tokEl = t.closest<HTMLElement>('[data-t]');
    if (tokEl?.classList.contains('ak-bar')) return go({ kind: 'bar', row: +r, tok: +tokEl.dataset.t! });
    if (tokEl?.classList.contains('ak-c')) return go({ kind: 'chord', row: +r, tok: +tokEl.dataset.t! });
    if (tokEl) return [];
    // An empty spot on a chord line: a bar right there (the nearest free column).
    const probe = row.querySelector<HTMLElement>('[data-t]'), cw = probe ? probe.getBoundingClientRect().width / (+(probe.dataset.w || 0) || probe.textContent!.length || 1) : 0;
    if (!cw) return [];
    let col = Math.max(0, Math.round((at.x - row.getBoundingClientRect().left) / cw));
    const ly = row.dataset.ln !== undefined ? row.nextElementSibling as HTMLElement | null : null;
    if (ly?.classList.contains('ak-ly')) col = sourceCol(shownLyric(ly), col) + Number(row.dataset.offset || 0);
    return go({ kind: 'spot', row: +r, col });
  }
  /**
   * One sheet edit from elsewhere (a kanttekening): applied, undoable with Ongedaan maken.
   * `quiet`: the caller shows its own undo toast, so the sheet's undo button stays hidden.
   */
  return { items, edit: (next: string, quiet = false, what?: string) => edit(next, undefined, quiet, what) };
}

/** Where a bar or section edit leaves the focus: a bar (chord-line row, token) or a header row. */
export type DivAt = { bar: [number, number] } | { head: number };
/** What a menu is for: a header, a bar, a chord (insert a bar before it) or an empty spot on a chord line (column). */
export type DivTarget = { kind: 'head'; row: number } | { kind: 'bar' | 'chord'; row: number; tok: number } | { kind: 'spot'; row: number; col: number };

/**
 * The bar and section-boundary menu items, shared by the sheet and the song
 * editor: each runs on the text as it is then and hands the new text to
 * `edit` (one edit, saved like typing). [] when none apply.
 */
export function dividerItems(text: () => string, t: DivTarget, edit: (next: string, at?: DivAt) => void): CtxItem[] {
  const src = text();
  if (t.kind === 'head') {
    const hr = t.row, a = aroundHead(src, hr);
    if (!a || a.prevHead < 0) return [];
    const lines = src.split('\n'), prev = headName(lines[a.prevHead]), me = headName(lines[hr]);
    const up = moveBoundary(src, hr, -1), down = moveBoundary(src, hr, 1);
    const run = (dir: 1 | -1) => () => { const m = moveBoundary(text(), hr, dir); if (m) edit(m.text, { head: m.row }); else toast(uiText('uiLiedjes.verderKanNietEenSectie'), 2500) };
    return [
      { label: uiText('uiLiedjes.sectieEenRegelEerderLaten'), icon: 'up', hint: `${uiText('uiLiedjes.deLaatsteRegelVan')} ${prev} ${uiText('uiLiedjes.hoortDanBij')} ${me}`, off: !up, run: run(-1) },
      { label: uiText('uiLiedjes.sectieEenRegelLaterLaten'), icon: 'down', hint: `${uiText('uiLiedjes.deEersteRegelVan')} ${me} ${uiText('uiLiedjes.hoortDanBij')} ${prev}`, off: !down, run: run(1) },
    ];
  }
  const done = (m: { text: string; row: number; tok: number } | null, fail: string) => { if (m) edit(m.text, { bar: [m.row, m.tok] }); else toast(fail, 4000) };
  if (t.kind === 'bar') {
    if (!isBarAt(src, t.row, t.tok)) return [];
    const { row, tok } = t;
    const go = (dir: 1 | -1) => () => done(stepBarAt(text(), row, tok, dir), dir < 0 ? uiText('uiLiedjes.verderNaarLinksKanNiet') : uiText('uiLiedjes.hierIsGeenPlekDe'));
    return [
      { label: uiText('uiLiedjes.maatstreep') },
      { label: uiText('uiLiedjes.naarLinks'), icon: 'left', run: go(-1) },
      { label: uiText('uiLiedjes.naarRechts'), icon: 'right', run: go(1) },
      { label: uiText('uiLiedjes.maatstreepVerwijderen'), icon: 'x', danger: true, run: () => { const next = removeBarAt(text(), row, tok); if (next !== text()) edit(next) } },
    ];
  }
  if (t.kind === 'chord') {
    const { row, tok } = t;
    return [{ label: uiText('uiLiedjes.maatstreepErvoorInvoegen'), icon: 'plus', hint: uiText('uiLiedjes.eenNieuweMaatBegintBij'), run: () => done(insertBarBefore(text(), row, tok), uiText('uiLiedjes.hierPastGeenMaatstreepZonder')) }];
  }
  const { row, col } = t;
  return [{ label: uiText('uiLiedjes.maatstreepHierInvoegen'), icon: 'plus', run: () => done(insertBarAt(text(), row, col), uiText('uiLiedjes.hierPastGeenMaatstreep')) }];
}
