import { t as uiText, uiAttribute } from './i18n.ts';
// Kanttekeningen on the sheet (DESIGN §4, UX §4ai): pick the lines, type the
// note, and a brace in the margin spans them. The text is the source of truth:
// every change is one edit of the song text (kant.ts), undoable like any
// sheet edit, saved as a revision.
//
// - "+ Kanttekening" sits in the margin beside the line or section header
//   under the mouse (on touch: beside a line after a tap on it). Pressing it
//   starts a note on that line (a header: the whole section); dragging it
//   down takes more lines.
// - While the bar is open, a tap on another line takes the lines up to it (or
//   from it, above the first); a press and drag on the first or last line
//   moves that end. Enter saves, Esc cancels.
// - A tap on a note opens the same bar on it: change the text, the lines, or
//   remove it.
// It writes the band's text, so it works in a transposed, capo or notation
// view too (a kanttekening never touches chords or lyrics); an old version
// or a gig sheet is read-only and the bar says why.

import { bottomTool } from './bottom.ts';
import { addKant, editKant, kantByRow, kantSpans, removeKant, respanKant, sectionRange, sheetLineCount, kantEnd, type KantSpan } from '../song/kant.ts';
import { esc, toast } from './core.ts';
import { icon } from './icons.ts';
import { verb } from './touch.ts';

export interface KantHost {
  /** The band's song text (source of truth). */
  text(): string;
  /** One sheet edit (undoable, saved like typing). */
  edit(next: string): void;
  /** '' when the band text may get a kanttekening now, else why not (plain Dutch). */
  lock(): string;
  /** Quick corrections use the same source, but are unavailable on a
   * transposed or otherwise locked sheet. Notes remain independent. */
  canFix(): boolean;
  documentKey(): string;
  fix(line:HTMLElement): void;
  /** The rendered sheet. */
  box: HTMLElement;
}

const CSS = `
#kantPlus{position:fixed;z-index:40;display:flex;align-items:center;gap:4px;height:26px;padding:0 9px;border:1px dashed #2f5fa7aa;border-radius:13px;background:var(--bg,#fff);color:#2f5fa7;font:500 12.5px/1 Inter,system-ui,sans-serif;cursor:pointer;opacity:.85;touch-action:none;white-space:nowrap}
#kantPlus:hover,#kantPlus:focus-visible{opacity:1;border-style:solid}
#kantPlus svg,#lineFix svg{width:14px;height:14px}
#lineFix,#kantPlus.paired{position:fixed;z-index:40;display:flex;align-items:center;gap:4px;min-height:44px;padding:0 10px;background:var(--card);border:1px solid var(--line);border-radius:22px;box-shadow:0 2px 8px #0002;color:var(--ink);font:600 13px/1 Inter,system-ui,sans-serif;opacity:1}
#pages .ak-ksel{background:#2f5fa71a;box-shadow:inset 3px 0 #2f5fa7}
#pages.ak-kpick .ak-b>div[data-r],#pages.ak-kpick .ak-cl[data-ln],#pages.ak-kpick .ak-ly,#pages.ak-kpick .ak-sh[data-hr]{cursor:pointer}
#kantBar{position:fixed;left:var(--safe-center,50%);transform:translateX(-50%);bottom:calc(var(--safe-end) + var(--below,8px));z-index:62;width:min(560px,calc(100vw - 16px));display:grid;gap:6px;padding:10px 12px;border-radius:14px;background:var(--bg,#fff);color:var(--ink,#141210);border:1px solid #2f5fa755;box-shadow:0 8px 30px rgba(0,0,0,.22)}
#kantBar .kb-h{display:flex;align-items:center;gap:6px;font:600 14px/1.3 Inter,system-ui,sans-serif}
#kantBar .kb-h svg{width:16px;height:16px;color:#2f5fa7;flex:none}
#kantBar .kb-x{margin-left:auto}
#kantBar form{display:flex;gap:6px}
#kantBar input{flex:1;min-width:0;min-height:40px}
#kantBar .small{margin:0}
@media print{#lineFix,#kantPlus,#kantBar{display:none}}
`;

/** Sheet line elements by their start row: data-r (a line), data-ln (a chord line over its lyric). */
function lineRow(el: Element | null): number | undefined {
  const d = el?.closest<HTMLElement>('.ak-b > div');
  if (!d) return undefined;
  if (d.matches('.ak-sh[data-hr]')) return +d.dataset.hr!;
  const own = d.dataset.r ?? d.dataset.ln ?? (d.classList.contains('ak-ly') ? (d.previousElementSibling as HTMLElement | null)?.dataset.ln : undefined);
  return own !== undefined ? +own : undefined;
}

export function bindKant(h: KantHost) {
  if (!document.getElementById('kantCss')) { const s = document.createElement('style'); s.id = 'kantCss'; s.textContent = CSS; document.head.append(s) }
  const box = h.box;
  // ---------- the bar ----------
  let sel: { from: number; to: number; row?: number; text: string } | null = null;
  const bar = document.createElement('div');
  bar.id = 'kantBar'; bar.hidden = true; bar.setAttribute('role', 'dialog'); bar.setAttribute('aria-label', 'Kanttekening');
  document.body.append(bar);
  bottomTool(bar);

  /** Rows a selection covers on the sheet: from the first line's start to the last line's end (a header: its section). */
  const span = (s: { from: number; to: number }) => {
    const src = h.text(), sec = sectionRange(src, s.from);
    if (sec && sec.head === s.from) return { lo: s.from, hi: sec.last ?? s.from, whole: true, name: sec.name };
    return { lo: s.from, hi: kantEnd(src, s.to) ?? s.to, whole: !!sec && s.from === sec.first && (kantEnd(src, s.to) ?? s.to) === sec.last, name: sec?.name ?? '' };
  };
  const paint = () => {
    box.querySelectorAll('.ak-ksel').forEach(e => e.classList.remove('ak-ksel'));
    box.classList.toggle('ak-kpick', !!sel);
    if (!sel) return;
    const { lo, hi } = span(sel);
    box.querySelectorAll<HTMLElement>('.ak-b > div').forEach(d => {
      if (d.matches('.ak-sh')) { if (+d.dataset.hr! === lo) d.classList.add('ak-ksel'); return }
      const r = lineRow(d);
      if (r !== undefined && r >= lo && r <= hi) d.classList.add('ak-ksel');
    });
  };
  // A re-render (every edit, a resize) draws the sheet anew: keep the selection lit.
  new MutationObserver(() => { if (sel) paint() }).observe(box, { childList: true });

  const lines = (s: { from: number; to: number }) => {
    const src = h.text(), { lo, hi, whole, name } = span(s);
    if (whole) return `${uiText('uiLiedjes.bij')} ${name || uiText('uiLiedjes.dezeSectie')} (hele sectie)`;
    const n = sheetLineCount(src, lo, hi);
    return n <= 1 ? uiText('uiLiedjes.bijDezeRegel') : `${uiText('uiLiedjes.bij')} ${n} regels`;
  };
  const draw = () => {
    if (!sel) { bar.hidden = true; return }
    bar.innerHTML = `<div class="kb-h">${icon('pencil')}<span data-kb-what>${uiText('uiLiedjes.kanttekening')} ${esc(lines(sel))}</span>
      <button type="button" class="sm kb-x" data-kb="x" aria-label="${uiAttribute('firstsub.cancel')}">${icon('x')}</button></div>
      <form data-kb-form><input name="t" maxlength="200" autocomplete="off" placeholder="${uiAttribute('uiLiedjes.bvFuzzAanRustigOpbouwen')}" aria-label="${uiAttribute('uiLiedjes.kanttekening')}" value="${esc(sel.text)}">
      <button class="pri" type="submit">${uiText('firstcard.save')}</button>${sel.row !== undefined ? `<button type="button" class="danger" data-kb="rm">${uiText('firstbook.remove')}</button>` : ''}</form>
      <p class="small">${verb('click')} ${uiText('uiLiedjes.opEenAndereRegelOm')}</p>`;
    bar.hidden = false;
  };
  const refreshWhat = () => { const w = bar.querySelector('[data-kb-what]'); if (w && sel) w.textContent = 'Kanttekening ' + lines(sel) };
  const close = () => { sel = null; bar.hidden = true; paint() };
  const open = (s: NonNullable<typeof sel>) => {
    const why = h.lock();
    if (why) { toast(why, 6000); return }
    sel = s; draw(); paint(); hidePlus();
    bar.querySelector<HTMLInputElement>('input')?.focus();
  };
  bar.addEventListener('click', e => {
    const a = (e.target as HTMLElement).closest<HTMLElement>('[data-kb]')?.dataset.kb;
    if (a === 'x') close();
    if (a === 'rm' && sel?.row !== undefined) { const next = removeKant(h.text(), sel.row); close(); h.edit(next); toast('Kanttekening weggehaald.', 3000) }
  });
  bar.addEventListener('submit', e => {
    e.preventDefault();
    if (!sel) return;
    const why = h.lock();
    if (why) { toast(why, 6000); return }
    const t = bar.querySelector<HTMLInputElement>('input')!.value.replace(/\s+/g, ' ').trim(), src = h.text();
    let next = src;
    if (sel.row === undefined) next = t ? addKant(src, sel.from, sel.to, t)?.text ?? src : src;
    else if (!t) next = removeKant(src, sel.row);
    else {
      const k = kantByRow(src, sel.row), sp = span(sel);
      if (k && (k.from !== sp.lo || k.to !== sp.hi)) {
        const moved = respanKant(src, sel.row, sel.from, sel.to);
        next = moved ? editKant(moved.text, moved.row, t) : src;
      } else next = editKant(src, sel.row, t);
    }
    close();
    if (next !== src) h.edit(next);
    else if (!t) toast(uiText('uiLiedjes.typEerstWatErIn'), 3000);
  });
  addEventListener('keydown', e => { if (e.key === 'Escape' && sel && !document.querySelector('dialog[open],.ctx')) { e.preventDefault(); close() } });

  // ---------- picking lines while the bar is open ----------
  const take = (row: number) => {
    if (!sel) return;
    const sec = sectionRange(h.text(), row);
    if (sec?.head === row) { sel = { ...sel, from: row, to: row }; }
    else if (sectionRange(h.text(), sel.from)?.head === sel.from) sel = { ...sel, from: row, to: row };
    else if (row < sel.from) sel = { ...sel, from: row };
    else sel = { ...sel, to: row };
    // A run stays in one section: past its end, start again at the tapped line.
    if (sectionRange(h.text(), sel.from)?.name !== sectionRange(h.text(), sel.to)?.name) sel = { ...sel, from: row, to: row };
    paint(); refreshWhat();
  };
  let drag: { end: 'from' | 'to'; moved: boolean } | null = null, skipClick = false;
  box.addEventListener('pointerdown', e => {
    if (!sel || e.button > 0) return;
    const r = lineRow(e.target as Element);
    if (r === undefined) return;
    const { lo } = span(sel);
    if (r === lo || r === sel.to) { drag = { end: r === lo && r !== sel.to ? 'from' : 'to', moved: false }; e.preventDefault(); e.stopPropagation() }
  }, true);
  addEventListener('pointermove', e => {
    if (!sel || !drag) return;
    const r = lineRow(document.elementFromPoint(e.clientX, e.clientY));
    if (r === undefined || sectionRange(h.text(), r)?.head === r) return;
    drag.moved = true;
    if (drag.end === 'from' && r <= sel.to) sel = { ...sel, from: r };
    else if (drag.end === 'to' && r >= sel.from) sel = { ...sel, to: r };
    paint(); refreshWhat();
  });
  addEventListener('pointerup', () => { skipClick = !!drag?.moved; drag = null });
  box.addEventListener('click', e => {
    if (!sel) return;
    const r = lineRow(e.target as Element);
    e.preventDefault(); e.stopImmediatePropagation(); // no grips, no menus while picking
    if (skipClick) { skipClick = false; return } // the click that ends a drag
    if (r !== undefined) take(r);
  }, true);

  // ---------- "+ Kanttekening" in the margin ----------
  const plus = document.createElement('button');
  plus.id = 'kantPlus'; plus.type = 'button'; plus.hidden = true;
  plus.innerHTML = `${icon('plus')}<span>${uiText('uiLiedjes.kanttekening')}</span>`;
  plus.dataset.tip = uiText('uiLiedjes.eenNotitieInDeKantlijn');
  const fix=document.createElement('button');
  fix.id='lineFix';fix.type='button';fix.hidden=true;
  fix.innerHTML=icon('pencil')+` ${uiText('setlist.edit')}`;
  fix.setAttribute('aria-haspopup','dialog');
  document.body.append(plus,fix);
  let at: number | null = null, hideT = 0;
  function hidePlus() {
    plus.hidden=fix.hidden=true;at=null;fix.onclick=null;
    plus.classList.remove('paired');
  }
  const place = (el: HTMLElement, row: number, tapped=false) => {
    if (sel || h.lock()) return;
    if(!tapped&&!fix.hidden)return;
    const pair=tapped&&h.canFix()&&el.matches('.ak-ly,.ak-cl');
    plus.classList.toggle('paired',pair); fix.hidden=!pair;
    const b = el.closest<HTMLElement>('.ak-b'), page = el.closest<HTMLElement>('.ak-page');
    if (!b || !page) return;
    const br = b.getBoundingClientRect(), er = el.getBoundingClientRect(), pr = page.getBoundingClientRect();
    plus.hidden = false; at = row;
    const w = plus.offsetWidth, hgt = plus.offsetHeight;
    if(pair){
      // Stay inside the visible pane and leave the chosen line uncovered.
      const bounds=box.getBoundingClientRect(), left=Math.max(4,bounds.left+4);
      const right=Math.min(innerWidth-4,bounds.right-4);
      const y=er.bottom+hgt+6<bounds.bottom?er.bottom+4:er.top-hgt-4;
      const x=Math.max(left,right-w-6-fix.offsetWidth);
      plus.style.left=`${x}px`;fix.style.left=`${x+w+6}px`;
      plus.style.top=fix.style.top=`${Math.max(4,Math.min(innerHeight-hgt-4,y))}px`;
      // Reflow can replace a line element before the second tap. Its
      // source location is still valid for the same unmodified song.
      const before=h.text(), key=h.documentKey();
      fix.onclick=()=>{
        hidePlus();
        if(key===h.documentKey()&&before===h.text()&&h.canFix())h.fix(el);
      };
      clearTimeout(hideT);
      return;
    }
    // In the margin when there is one, else just past the column (inside the page).
    const margin = b.classList.contains('ak-km');
    let x = margin ? br.right - w - 2 : br.right + 6;
    if (x + w > pr.right - 2) x = Math.max(br.left, pr.right - w - 4);
    plus.style.left = `${Math.round(x)}px`;
    plus.style.top = `${Math.round(er.top + Math.max(0, (Math.min(er.height, 40) - hgt) / 2))}px`;
    clearTimeout(hideT);
  };
  const later = (ms: number) => { clearTimeout(hideT); hideT = window.setTimeout(hidePlus, ms) };
  box.addEventListener('pointerover', e => {
    if (e.pointerType !== 'mouse' || sel) return;
    const t = e.target as HTMLElement;
    if (t.closest('.ak-kt,.ak-kd,.ak-kc')) return;
    const el = t.closest<HTMLElement>('.ak-b > div'), r = lineRow(el);
    if (el && r !== undefined) place(el.matches('.ak-ly') ? el.previousElementSibling as HTMLElement ?? el : el, r);
  });
  box.addEventListener('pointerleave', e => { if (e.pointerType === 'mouse'&&fix.hidden) later(500) });
  plus.addEventListener('pointerenter', () => clearTimeout(hideT));
  plus.addEventListener('pointerleave', e => { if (e.pointerType === 'mouse' && !pressed) later(500) });
  fix.addEventListener('pointerenter',()=>clearTimeout(hideT));
  fix.addEventListener('pointerleave',()=>later(3000));
  document.addEventListener('pointerdown',e=>{
    if(!fix.hidden&&!fix.contains(e.target as Node)&&!plus.contains(e.target as Node))hidePlus();
  },true);
  document.addEventListener('keydown',e=>{if(e.key==='Escape'&&!fix.hidden)hidePlus()});
  addEventListener('resize',hidePlus);
  // A chord symbol still owns its grip action. The rest of a line opens
  // both actions, also with a pen or on a hybrid tablet.
  box.addEventListener('click', e => {
    if (sel || e.defaultPrevented || document.body.matches('.inking,.tooling')) return;
    const t = e.target as HTMLElement;
    if (t.closest('.ak-c,[data-sym],.ak-sh,.ak-kt,.ak-kd,.ak-kc,.ak-bar')) return;
    const el = t.closest<HTMLElement>('.ak-b > div'), r = lineRow(el);
    if (el && r !== undefined) { place(el,r,true); later(8000) }
  });
  addEventListener('scroll', e => {
    if (!pressed && (e.target===box || e.target===document || fix.hidden)) hidePlus();
  }, true);
  // Press: a note on that line (a header: its section); drag down to take more lines.
  let pressed: { row: number; moved: boolean; y: number } | null = null;
  plus.addEventListener('pointerdown', e => {
    if (at === null) return;
    fix.hidden=true;
    e.preventDefault();
    pressed = { row: at, moved: false, y: e.clientY };
    try { plus.setPointerCapture(e.pointerId) } catch { /* gone */ }
    if (sectionRange(h.text(), at)?.head !== at) { sel = { from: at, to: at, text: '' }; paint() }
  });
  plus.addEventListener('pointermove', e => {
    if (!pressed || !sel) return;
    if (Math.abs(e.clientY - pressed.y) > 6) pressed.moved = true;
    if (!pressed.moved) return;
    // The line at that height in the same column as the start.
    const r = lineRowAt(e.clientY);
    if (r !== undefined && r >= pressed.row && sectionRange(h.text(), r)?.head !== r && sectionRange(h.text(), r)?.name === sectionRange(h.text(), pressed.row)?.name) { sel = { ...sel, to: r }; paint() }
    plus.style.top = `${e.clientY - plus.offsetHeight / 2}px`;
  });
  const lineRowAt = (y: number): number | undefined => {
    const start = [...box.querySelectorAll<HTMLElement>('.ak-b > div')].find(d => lineRow(d) === pressed?.row);
    const b = start?.closest<HTMLElement>('.ak-b');
    if (!b) return undefined;
    for (const d of b.querySelectorAll<HTMLElement>(':scope > div')) { const r = d.getBoundingClientRect(); if (y >= r.top && y < r.bottom) return lineRow(d) }
    return undefined;
  };
  const release = () => {
    if (!pressed) return;
    const row = pressed.row; pressed = null;
    const s = sel ?? { from: row, to: row, text: '' };
    sel = null;
    open({ ...s, text: '' });
  };
  plus.addEventListener('pointerup', release);
  plus.addEventListener('pointercancel', () => { pressed = null; if (sel && bar.hidden) close() });
  plus.addEventListener('click', () => { if (!sel && at !== null) open({ from: at, to: at, text: '' }) }); // keyboard, or a click without a press
  plus.addEventListener('keydown', e => { if ((e.key === 'Enter' || e.key === ' ') && at !== null) { e.preventDefault(); open({ from: at, to: at, text: '' }) } });

  return {
    /** Start a new note on the line or header at `row` (a header: its section). */
    start(row: number) { open({ from: row, to: row, text: '' }) },
    /** Open the bar on the note whose ">>" line is at `row`. */
    edit(row: number) {
      const k = kantByRow(h.text(), row);
      if (k) open({ from: k.from, to: lastStart(h.text(), k), row: k.row, text: k.text });
    },
    /** The section note of the header at `hr`, if any. */
    ofHead(hr: number): KantSpan | undefined { return kantSpans(h.text()).find(k => k.whole && k.anchor === hr) },
    /** The single note of the line at `row`, if any (a run is not counted). */
    ofLine(row: number): KantSpan | undefined { return kantSpans(h.text()).find(k => !k.whole && k.anchor === row) },
    close,
    get open() { return !!sel },
  };
}

/** The start row of the last sheet line a note covers (its `to` is the last row of that line). */
function lastStart(src: string, k: KantSpan): number {
  if (k.whole) return k.from;
  for (let r = k.to; r >= k.from; r--) if (kantEnd(src, r) === k.to) return r;
  return k.from;
}
