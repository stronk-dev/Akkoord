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
// Who reads it comes first (P61 B, E85): a new note starts as Alleen ik, the
// author's own margin (ownmargin.ts, never in the band's text); Band is one
// tap and writes the text as before. An existing note keeps its readers and
// says who they are.

import { bottomTool } from './bottom.ts';
import { addKant, editKant, kantByRow, kantSpans, removeKant, respanKant, sectionRange, sectionSpans, sheetLineCount, kantEnd, type KantSpan } from '../song/kant.ts';
import { esc, toast } from './core.ts';
import { ownAdd, ownEdit, ownNote, ownRemove, type OwnCtx } from './ownmargin.ts';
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
  /** The surface for own notes (ownmargin.ts), null where they cannot be kept (a song on this device only). */
  own?: () => OwnCtx | null;
}

const CSS = `
#kantPlus{position:fixed;z-index:40;display:flex;align-items:center;gap:4px;height:26px;padding:0 9px;border:1px dashed var(--note);border-radius:13px;background:var(--bg,#fff);color:var(--note);font:500 12.5px/1 Inter,system-ui,sans-serif;cursor:pointer;touch-action:none;white-space:nowrap}
#kantPlus:hover,#kantPlus:focus-visible{border-style:solid}
#kantPlus.lone{padding:0;justify-content:center}#kantPlus.lone span{display:none}
#kantPlus svg,#lineFix svg{width:14px;height:14px}
#lineFix,#kantPlus.paired{position:fixed;z-index:40;display:flex;align-items:center;gap:4px;min-height:44px;padding:0 10px;background:var(--card);border:1px solid var(--line);border-radius:22px;box-shadow:0 2px 8px #0002;color:var(--ink);font:600 13px/1 Inter,system-ui,sans-serif;opacity:1}
#pages .ak-ksel{background:color-mix(in srgb,var(--note) 10%,transparent);box-shadow:inset 3px 0 var(--note)}
#pages.ak-kpick .ak-b>div[data-r],#pages.ak-kpick .ak-cl[data-ln],#pages.ak-kpick .ak-ly,#pages.ak-kpick .ak-sh[data-hr]{cursor:pointer}
#kantBar{position:fixed;left:var(--safe-center,50%);transform:translateX(-50%);bottom:calc(var(--safe-end) + var(--below,8px));z-index:62;width:min(560px,calc(100vw - 16px));display:grid;gap:6px;padding:10px 12px;border-radius:14px;background:var(--bg,#fff);color:var(--ink,#141210);border:1px solid color-mix(in srgb,var(--note) 33%,transparent);box-shadow:0 8px 30px rgba(0,0,0,.22)}
#kantBar .kb-h{display:flex;align-items:center;gap:6px;font:600 14px/1.3 Inter,system-ui,sans-serif}
#kantBar .kb-h svg{width:16px;height:16px;color:var(--note);flex:none}
#kantBar .kb-x{margin-left:auto}
#kantBar form{display:flex;gap:6px}
#kantBar input{flex:1;min-width:0;min-height:40px}
#kantBar .small{margin:0}
#kantBar .kb-aud{display:flex;gap:6px;flex-wrap:wrap;align-items:center}
#kantBar .kb-aud button{display:inline-flex;align-items:center;gap:5px;min-height:40px}
#kantBar .kb-aud button[aria-pressed=true]{background:var(--acc,#2f5fa7);color:var(--on-acc,#fff);border-color:transparent}
#kantBar .kb-aud svg{width:15px;height:15px}
#kantBar .kb-who{display:flex;align-items:center;gap:5px;color:var(--mut)}
#kantBar .kb-who svg{width:14px;height:14px}
#kantBar .kb-ask{display:grid;gap:6px;padding:8px;border-radius:10px;background:color-mix(in srgb,var(--acc,#2f5fa7) 8%,transparent)}
#kantBar .kb-ask div{display:flex;gap:6px;flex-wrap:wrap}
@media print{#lineFix,#kantPlus,#kantBar{display:none}}
`;

/** Sheet line elements by their start row: data-r (a line), data-ln (a chord line over its lyric). */
/** Where a section's notes are drawn: the words of a margin note (not its
 *  empty box), a pencil or chip, an own note's words or marker. */
function noteRects(b: HTMLElement): DOMRect[] {
  return [...inkRects(b, '.ak-kt,.ak-ko'), ...[...b.querySelectorAll<HTMLElement>('.ak-kd,.ak-kc,.ak-kom')].map(e => e.getBoundingClientRect())];
}
function inkRects(b: HTMLElement, sel: string): DOMRect[] {
  const g = document.createRange();
  return [...b.querySelectorAll<HTMLElement>(sel)].flatMap(e => { g.selectNodeContents(e); return [...g.getClientRects()] }).filter(r => r.width > 0 && r.height > 0);
}
const meets = (x: number, y: number, w: number, h: number, r: DOMRect) => x + w > r.left + 1 && x < r.right - 1 && y + h > r.top + 1 && y < r.bottom - 1;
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
  // aud: who reads a new note (me: own margin, band: the song text); own: the id of an own note
  // being changed; placing: Plek kiezen for an own note that waits (no line picked yet: from -1).
  let sel: { from: number; to: number; row?: number; text: string; aud?: 'me' | 'band'; own?: number; placing?: boolean } | null = null;
  let asking = false;
  const bar = document.createElement('div');
  bar.id = 'kantBar'; bar.hidden = true; bar.setAttribute('role', 'dialog'); bar.setAttribute('aria-label', uiText('uiLiedjes.kanttekening'));
  document.body.append(bar);
  bottomTool(bar);

  /** Rows a selection covers on the sheet: from the first line's start to the last line's end (a header: its section). */
  const span = (s: { from: number; to: number }) => {
    if (s.from < 0) return { lo: -1, hi: -1, whole: false, name: '' };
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
    if (s.from < 0) return uiText('ownNotes.tapTheLine');
    const src = h.text(), { lo, hi, whole, name } = span(s);
    if (whole) return `${uiText('uiLiedjes.bij')} ${name || uiText('uiLiedjes.dezeSectie')} (${uiText('ownNotes.wholeSection')})`;
    const n = sheetLineCount(src, lo, hi);
    return n <= 1 ? uiText('uiLiedjes.bijDezeRegel') : `${uiText('uiLiedjes.bij')} ${n} ${uiText('ownNotes.lines')}`;
  };
  /** What the bar writes (W41): the band's Kanttekening in the text, or Mijn notitie for me alone. */
  const word = () => uiText(sel && (sel.own !== undefined || (sel.row === undefined && sel.aud === 'me')) ? 'remark.myNote' : 'uiLiedjes.kanttekening');
  const draw = () => {
    if (!sel) { bar.hidden = true; return }
    const isNew = sel.row === undefined && sel.own === undefined, own = sel.own !== undefined || (isNew && sel.aud === 'me');
    const typed = bar.querySelector<HTMLInputElement>('input[name=t]')?.value;
    const aud = isNew && h.own?.() ? `<div class="kb-aud" role="group" aria-label="${uiAttribute('ownNotes.whoReads')}">
      <button type="button" class="sm" data-aud="me" aria-pressed="${sel.aud === 'me'}">${icon('lock')}${uiText('ownNotes.onlyMe')}</button>
      <button type="button" class="sm" data-aud="band" aria-pressed="${sel.aud === 'band'}">${icon('people')}${uiText('rail.band')}${sameTwice() ? ` · ${uiText('ownNotes.everyTime')}` : ''}</button></div>` : '';
    const who = own ? `${icon('lock')}${uiText('ownNotes.onlyYouSee')}` : `${icon('people')}${isNew ? uiText('ownNotes.substitutesRead') : uiText('ownNotes.bandInText')}`;
    const save = isNew ? (own ? uiText('ownNotes.saveForMe') : uiText('ownNotes.saveForBand')) : uiText('firstcard.save');
    const ask = asking ? `<div class="kb-ask" role="alert"><span>${uiText('ownNotes.stillOnlyYours')}</span><div>
      <button type="button" class="sm pri" data-kb="keepme">${uiText('ownNotes.saveForMe')}</button><button type="button" class="sm" data-kb="drop">${uiText('ownNotes.dropText')}</button></div></div>` : '';
    bar.innerHTML = `<div class="kb-h">${icon('pencil')}<span data-kb-what>${word()} ${esc(lines(sel))}</span>
      <button type="button" class="sm kb-x" data-kb="x" aria-label="${uiAttribute('firstsub.cancel')}">${icon('x')}</button></div>
      ${aud}<p class="small kb-who">${who}</p>${ask}
      <form data-kb-form><input name="t" maxlength="200" autocomplete="off" placeholder="${uiAttribute('uiLiedjes.bvFuzzAanRustigOpbouwen')}" aria-label="${esc(word())}" value="${esc(typed ?? sel.text)}">
      <button class="pri" type="submit">${save}</button>${sel.row !== undefined || (sel.own !== undefined && !sel.placing) ? `<button type="button" class="danger" data-kb="rm">${uiText('firstbook.remove')}</button>` : ''}</form>
      <p class="small">${verb('click')} ${uiText(own ? 'ownNotes.barHint' : 'uiLiedjes.opEenAndereRegelOm')}</p>`;
    bar.hidden = false;
  };
  /** The section of the selection is written out more than once (a reused chorus): band text there counts every time. */
  const sameTwice = () => { if (!sel || sel.from < 0) return false; const n = span(sel).name; return !!n && sectionSpans(h.text()).filter(x => x.name === n).length > 1 };
  const refreshWhat = () => { const w = bar.querySelector('[data-kb-what]'); if (w && sel) w.textContent = `${word()} ${lines(sel)}` };
  const close = () => { sel = null; asking = false; bar.hidden = true; paint() };
  const open = (s: NonNullable<typeof sel>) => {
    const why = h.lock();
    if (why) { toast(why, 6000); return }
    // A new note starts as Alleen ik where own notes can be kept (P61 B).
    if (s.row === undefined && s.own === undefined) s = { ...s, aud: s.aud ?? (h.own?.() ? 'me' : 'band') };
    sel = s; asking = false; bar.innerHTML = ''; draw(); paint(); hidePlus();
    bar.querySelector<HTMLInputElement>('input')?.focus();
  };
  const input = () => bar.querySelector<HTMLInputElement>('input[name=t]')!;
  const setAud = (aud: 'me' | 'band') => { if (!sel) return; sel = { ...sel, aud, text: input().value }; asking = false; draw(); input().focus() };
  bar.addEventListener('click', e => {
    const t = e.target as HTMLElement, a = t.closest<HTMLElement>('[data-kb]')?.dataset.kb, aud = t.closest<HTMLElement>('[data-aud]')?.dataset.aud as 'me' | 'band' | undefined;
    if (aud && sel && aud !== sel.aud) {
      // A typed private text never quietly becomes the band's: keep it for me, or let it go first.
      if (aud === 'band' && input().value.trim()) { sel = { ...sel, text: input().value }; asking = true; draw(); return }
      setAud(aud);
      return;
    }
    if (a === 'keepme') { asking = false; bar.querySelector<HTMLFormElement>('form')!.requestSubmit(); return }
    if (a === 'drop' && sel) { input().value = ''; sel = { ...sel, text: '' }; setAud('band'); return }
    if (a === 'x') close();
    if (a === 'rm' && sel?.row !== undefined) { const next = removeKant(h.text(), sel.row); close(); h.edit(next); toast(uiText('bandEdit.noteRemoved'), 3000) }
    if (a === 'rm' && sel?.own !== undefined) { const c = h.own?.(), id = sel.own; close(); if (c) void ownRemove(c.song, id).then(ok => ok && toast(uiText('ownNotes.removed'), 3000)) }
  });
  bar.addEventListener('submit', e => {
    e.preventDefault();
    if (!sel) return;
    const why = h.lock();
    if (why) { toast(why, 6000); return }
    const t = bar.querySelector<HTMLInputElement>('input')!.value.replace(/\s+/g, ' ').trim(), src = h.text();
    // An own note: kept apart from the text, never an edit of the band's song.
    if (sel.own !== undefined || (sel.row === undefined && sel.aud === 'me')) {
      const c = h.own?.();
      if (!c) return;
      if (!t) { toast(uiText('uiLiedjes.typEerstWatErIn'), 3000); return }
      if (sel.from < 0) { toast(uiText('ownNotes.tapTheLine'), 4000); return }
      const whole = sectionRange(src, sel.from)?.head === sel.from, at = { from: sel.from, to: whole ? sel.from : sel.to, whole };
      const id = sel.own;
      const keep = sel;
      close();
      void (id !== undefined ? ownEdit(c, id, at, t) : ownAdd(c, at, t)).then(ok => { if (!ok) open({ ...keep, text: t }) });
      return;
    }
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
    if (sel.from < 0) { sel = { ...sel, from: row, to: row }; paint(); refreshWhat(); return } // Plek kiezen: the first tap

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
  // A new note starts on Alleen ik where own notes can be kept (P61 B), so there the "+" says Mijn notitie (W41).
  const plusWord = () => uiText(h.own?.() ? 'remark.myNote' : 'uiLiedjes.kanttekening');
  const plusLabel = () => {
    if (plus.dataset.word === plusWord()) return;
    plus.dataset.word = plusWord();
    plus.innerHTML = `${icon('plus')}<span>${esc(plusWord())}</span>`;
    plus.dataset.tip = uiText(h.own?.() ? 'ownNotes.plusTip' : 'uiLiedjes.eenNotitieInDeKantlijn');
  };
  plusLabel();
  const fix=document.createElement('button');
  fix.id='lineFix';fix.type='button';fix.hidden=true;
  fix.innerHTML=icon('pencil')+` ${uiText('setlist.edit')}`;
  fix.setAttribute('aria-haspopup','dialog');
  document.body.append(plus,fix);
  let at: number | null = null, hideT = 0;
  function hidePlus() {
    plus.hidden=fix.hidden=true;at=null;fix.onclick=null;
    plus.classList.remove('paired','lone');plus.removeAttribute('aria-label');plus.style.width='';
  }
  const place = (el: HTMLElement, row: number, tapped=false) => {
    if (sel || h.lock()) return;
    if(!tapped&&!fix.hidden)return;
    plusLabel();
    const pair=tapped&&h.canFix()&&el.matches('.ak-ly,.ak-cl');
    plus.classList.toggle('paired',pair); fix.hidden=!pair;
    plus.classList.remove('lone'); plus.removeAttribute('aria-label'); plus.style.width = '';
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
    const spot = (w: number, hgt: number) => {
      let x = margin ? br.right - w - 2 : br.right + 6;
      if (x + w > pr.right - 2) x = Math.max(br.left, pr.right - w - 4);
      return { x, y: er.top + Math.max(0, (Math.min(er.height, 40) - hgt) / 2) };
    };
    let p = spot(w, hgt);
    // A note already beside the line (its words, its pencil, an own note's
    // marker) stays readable and tappable: the button folds to a round "+" in
    // a free spot level with the line, after the note's words or before its
    // pencil (else just under the note), never over the line's own chords and words (S71).
    // On every line, not only a noted one: a note's brace spanning the line, or
    // the section's words, fold it the same way (S78).
    const notes = noteRects(b), braces = [...b.querySelectorAll<HTMLElement>(':scope>.ak-kb')].map(e => e.getBoundingClientRect());
    const words = inkRects(b, ':scope>.ak-cl,:scope>.ak-ly,:scope>.ak-sh'), marks = [...notes, ...braces];
    if ([...marks, ...words].some(n => meets(p.x, p.y, w, hgt, n))) {
      plus.classList.add('lone'); plus.setAttribute('aria-label', plusWord());
      plus.style.width = ''; const s = plus.offsetHeight; plus.style.width = `${s}px`;
      const free = (x: number, y: number) => x >= pr.left + 2 && x + s <= pr.right - 2 && ![...marks, ...words].some(n => meets(x, y, s, s, n));
      const level = spot(s, s), y = level.y;
      const beside = marks.filter(n => n.bottom > y - 2 && n.top < y + s + 2), near = notes.filter(n => n.bottom > y - 2 && n.top < y + s + 2);
      const tries = [level, ...beside.map(n => ({ x: n.right + 6, y })), ...beside.map(n => ({ x: n.left - s - 6, y })),
        ...(near.length ? [{ x: level.x, y: Math.max(...near.map(n => n.bottom)) + 4 }] : [])];
      const ok = tries.find(t => free(t.x, t.y));
      if (!ok) { hidePlus(); return }
      p = ok;
    }
    plus.style.left = `${Math.round(p.x)}px`;
    plus.style.top = `${Math.round(p.y)}px`;
    if (covered()) { hidePlus(); return }
    clearTimeout(hideT);
  };
  // A panel or sheet over the sheet (Versies en geschiedenis, a bottom sheet,
  // a menu) wins: the button is fixed and drawn last, so it would sit on top
  // of the panel's text. It shows only where the sheet itself is uppermost.
  const covered = () => {
    const r = plus.getBoundingClientRect();
    for (const [px, py] of [[r.left + 2, r.top + 2], [r.right - 2, r.top + 2], [r.left + 2, r.bottom - 2], [r.right - 2, r.bottom - 2]]) {
      const top = document.elementsFromPoint(px, py).find(e => e !== plus && !plus.contains(e) && e !== fix && !fix.contains(e));
      if (!top || !(box.contains(top) || top.contains(box))) return true;
    }
    return false;
  };
  // The inspector opening or the layout moving leaves the fixed button at its
  // old spot, over whatever now lies there: hide it until the next hover.
  new MutationObserver(ms => {
    if (!plus.hidden && fix.hidden && ms.some(m => /\binsp-open\b/.test(m.oldValue ?? '') !== document.body.classList.contains('insp-open'))) hidePlus();
  }).observe(document.body, { attributes: true, attributeFilter: ['class'], attributeOldValue: true });
  // Where the mouse rests over the sheet (null once it left), so the button
  // can come back after a resize without the pointer moving (S67).
  let ptr: { x: number; y: number } | null = null, settleT = 0;
  const hoverAt = (t: HTMLElement) => {
    if (sel || t.closest('.ak-kt,.ak-kd,.ak-kc')) return;
    const el = t.closest<HTMLElement>('.ak-b > div'), r = lineRow(el);
    if (el && r !== undefined) place(el.matches('.ak-ly') ? el.previousElementSibling as HTMLElement ?? el : el, r);
  };
  // A panel closing widens the sheet back and redraws it: once that settles,
  // a pointer still over a line gets the button beside that line again.
  const settle = () => {
    clearTimeout(settleT); settleT = 0;
    if (!ptr) return;
    settleT = window.setTimeout(() => {
      settleT = 0;
      if (!ptr || sel || pressed || !fix.hidden || !plus.hidden) return;
      const t = document.elementFromPoint(ptr.x, ptr.y) as HTMLElement | null;
      if (t && box.contains(t)) hoverAt(t);
    }, 250);
  };
  // A redraw replaces the line the hover button stood beside, and may move it:
  // the button waits for the sheet to settle and comes back under the pointer.
  new MutationObserver(() => {
    if (!plus.hidden && fix.hidden && !pressed && !sel) hidePlus();
    if (settleT || (plus.hidden && ptr)) settle();
  }).observe(box, { childList: true });
  let boxW = 0;
  new ResizeObserver(() => { const w = box.clientWidth; if (w !== boxW) { boxW = w; if (!plus.hidden && fix.hidden) hidePlus(); settle() } }).observe(box);
  const later = (ms: number) => { clearTimeout(hideT); hideT = window.setTimeout(hidePlus, ms) };
  box.addEventListener('pointerover', e => {
    if (e.pointerType !== 'mouse') return;
    ptr = { x: e.clientX, y: e.clientY };
    hoverAt(e.target as HTMLElement);
  });
  box.addEventListener('pointermove', e => { if (e.pointerType === 'mouse') ptr = { x: e.clientX, y: e.clientY } }, { passive: true });
  box.addEventListener('pointerleave', e => { if (e.pointerType === 'mouse') { ptr = null; clearTimeout(settleT); settleT = 0; if (fix.hidden) later(500) } });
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
    start(row: number, o?: { to?: number; aud?: 'me' | 'band' }) {
      // A run of lines stays in one section, as when picking lines by tapping.
      const src = h.text(), to = Math.max(row, o?.to ?? row), same = sectionRange(src, row)?.name === sectionRange(src, to)?.name;
      open({ from: row, to: same ? to : row, text: '', ...(o?.aud ? { aud: o.aud } : {}) });
    },
    /** Open the bar on my own note `id`: at its place (at), or Plek kiezen when it waits (at null). */
    editOwn(song: number, id: number, at: { from: number; to: number } | null) {
      const n = ownNote(song, id);
      if (n) open({ from: at ? at.from : -1, to: at ? at.to : -1, text: n.text, own: id, placing: !at });
    },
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
    /** Can a note be kept for me alone here (Mijn notitie)? */
    ownable(): boolean { return !!h.own?.() },
    get open() { return !!sel },
  };
}

/** The start row of the last sheet line a note covers (its `to` is the last row of that line). */
function lastStart(src: string, k: KantSpan): number {
  if (k.whole) return k.from;
  for (let r = k.to; r >= k.from; r--) if (kantEnd(src, r) === k.to) return r;
  return k.from;
}
