// The song text editor: still a plain textarea (the text is the source of
// truth), with a highlighted copy behind it, chord/section popovers on hover
// and click, chord autocomplete, and a small toolbar of helpers.

import { lineKinds, sectionAt, headerName, fmtClock, FIELDS, linkParts, parseSong, tabRows, type LineKind } from '../song/parse.ts';
import { splitSystems } from '../song/staff.ts';
import { namesFor } from '../song/tabgrid.ts';
import { parseTuning } from '../music/tuning.ts';
import { INSTRUMENTS } from '../music/instrument.ts';
import { folding } from './lanefold.ts';
import { openTabEditor } from './tabedit.ts';
import { tokenize, isBarMark } from '../song/chord.ts';
import { transposeTabLines } from '../song/tabs.ts';
import { tabOptions, pairRows, transposeRows } from '../song/edit.ts';
import { moveChord, followEdit, editPair } from '../song/anchor.ts';
import { diffSpan } from '../song/realign.ts';
import { aroundHead, freeCol, moveBarAt, moveBoundary, snapBar, stepBarAt, type Unit } from '../song/bars.ts';
import { $, esc, placePopup, ctxMenu, toast, settings, type CtxItem } from './core.ts';
import { icon } from './icons.ts';
import { dividerItems, dividerCss, headName, type DivAt } from './sheetdrag.ts';
import { verb } from './touch.ts';

export interface EditorHooks {
  parts(): {mine:string[];names:string[]};
  /** Diagram SVG and a short label for a chord as resolved in a section. */
  grip(sym: string, section: string | null): { svg: string; label: string } | null;
  /** Open the grip picker for a chord; force = only this section. */
  pick(sym: string, section: string | null, force: boolean): void;
  /** Show the grips of one section (switches to the Grepen view). */
  sectionGrips(section: string): void;
  /** Chord symbols used in the song, for autocomplete. */
  chords(): string[];
  /** Song warnings to show under the editor. */
  warnings(): string[];
  /** Right click on a chord over a lyric (row of its chord line, token index): show a menu, with `extra` items (insert a bar). */
  chordMenu?(row: number, tok: number, x: number, y: number, extra: CtxItem[]): void;
  /** "+ Sectie" → "Uit collectie…": a chord-only section from a collectie (reeks.ts). */
  fromCollectie?(): void;
  /** A section header's "Aanvullen in …": the Aanvullen proposal narrowed to the section at this header row. */
  fillIn?(row: number): void;
  /** A tool of the Gereedschap is active and a row (or the rows [row, end)) was tapped. */
  toolTap?(row: number, end?: number): void;
  /** A click on a section header: open the section panel (UX §4ai) clear of `rect`, the section's rows on screen. False: the small popover. */
  sectionMenu?(row: number, rect: () => DOMRect | null): boolean;
}

const QUALS = ['', 'm', '7', 'm7', 'maj7', 'sus4', 'sus2', 'add9', '6', 'm6', '9', 'dim', 'aug', '5', '7sus4', 'm7b5'];
const SECTIONS = ['Intro', 'Couplet', 'Pre-refrein', 'Refrein', 'Brug', 'Solo', 'Tussenspel', 'Outro'];

let ta: HTMLTextAreaElement, hl: HTMLElement, hooks: EditorHooks;
let folds: ReturnType<typeof folding>;
export function refreshFolds() { folds?.redraw() }
let kinds: LineKind[] = [];
let pairs = new Set<number>(); // rows of chord lines that sit over a lyric (anchor.ts)
const LS_FOLLOW = 'akkoord.ed.follow';
let follow = localStorage.getItem(LS_FOLLOW) !== '0'; // drift protection: chords follow lyric edits
let active = ''; // chord highlighted everywhere (hovered or clicked)
let pop: HTMLElement | null = null, popKind: '' | 'hover' | 'click' | 'ac' = '';
let ac: { items: string[]; i: number; moved: boolean; from: number; to: number } | null = null;
let hoverT = 0, hoverKey = '';
// Gereedschap (aanvullen tools): while a tool is active a tap names a spot; nothing is dragged or typed.
let toolOn = false;
/** Switch the editor to tool taps (a tool of the Gereedschap is active) or back to typing. */
export function setToolMode(on: boolean) {
  toolOn = on;
  if (!ta) return;
  closePop();
  ta.classList.toggle('tooling', on);
  // No keyboard on a phone while a tap only names a spot.
  if (on) ta.setAttribute('inputmode', 'none'); else ta.removeAttribute('inputmode');
}
/** The source rows [from, to) of the editor's selection, or null without one. */
export function selectedRows(): [number, number] | null {
  if (!ta || ta.selectionStart === ta.selectionEnd) return null;
  const v = ta.value, a = v.slice(0, ta.selectionStart).split('\n').length - 1, b = v.slice(0, ta.selectionEnd).split('\n').length;
  return [a, b];
}

// ---------- highlight ----------
// Proberen (docs/UX.md §4b3 (edit model)): the text before a tried change. Changed chords
// (and other changed lines) are marked against it until it is cleared.
let diffBase: string[] | null = null;
export function setDiff(before: string | null) { diffBase = before === null ? null : before.split('\n'); highlight() }
export function highlight() {
  if (!ta) return;
  const lines = ta.value.split('\n');
  kinds = lineKinds(ta.value);
  pairs = pairRows(ta.value);
  const changed = (l: string, i: number) => !!diffBase && diffBase[i] !== l && kinds[i]?.kind !== 'chord';
  hl.innerHTML = lines.map((l, i) => {
    const folded = folds?.paint(i);
    if(folded!==null&&folded!==undefined)return folded||null;
    const h = pairs.has(i - 1) ? lyricHtml(l, lines[i - 1]) : lineHtml(l, kinds[i] ?? { kind: 'text' }, i);
    return changed(l, i) ? `<span class="h-dif">${h}</span>` : h;
  }).filter(l=>l!==null).join('\n') + '\n ';
  hl.scrollTop = ta.scrollTop; hl.scrollLeft = ta.scrollLeft;
  const w = hooks.warnings();
  $('edWarn').hidden = !w.length;
  $('edWarn').innerHTML = w.map(x => `${icon('warn')} ${esc(x)}`).join('<br>') + (w.some(x => /Onbekend veld/.test(x)) ? ` <button data-a="fields">Welke velden?</button>` : '');
}
/** A lyric under a chord line, with a tick on the character each chord belongs to. */
function lyricHtml(l: string, chords: string): string {
  const at = new Map(tokenize(chords).filter(t => t.chord).map(t => [t.col, t.text.replace(/^\|+|\|+$/g, '').replace(/\*+$/, '')] as const));
  let out = '';
  for (let i = 0; i < l.length; i++) {
    const sym = at.get(i);
    out += sym === undefined ? esc(l[i]) : `<span class="h-a${sym === active ? ' h-on' : ''}">${esc(l[i])}</span>`;
  }
  return out;
}
// A bar line or a section header that is hovered, under the caret or being dragged: tok -1 is the header.
type Hot = { row: number; tok: number } | null;
let hoverHot: Hot = null, caretHot: Hot = null, dragHot: Hot = null;
const hotCls = (row: number, tok: number) => (dragHot?.row === row && dragHot.tok === tok ? ' h-hot h-drag' : [hoverHot, caretHot].some(h => h?.row === row && h.tok === tok) ? ' h-hot' : '');
function setHot(which: 'hover' | 'caret' | 'drag', h: Hot) {
  const was = which === 'hover' ? hoverHot : which === 'caret' ? caretHot : dragHot;
  if (was?.row === h?.row && was?.tok === h?.tok) return;
  if (which === 'hover') hoverHot = h; else if (which === 'caret') caretHot = h; else dragHot = h;
  highlight();
}
function lineHtml(l: string, k: LineKind, row = -1): string {
  switch (k.kind) {
    case 'header': return `<span class="h-s${hotCls(row, -1)}">${esc(l)}</span>`;
    case 'tab': return `<span class="h-t">${esc(l)}</span>`;
    case 'note': return `<span class="h-n">${esc(l)}</span>`;
    case 'grip': return `<span class="h-g">${esc(l)}</span>`;
    case 'link': return `<span class="h-k">${esc(l)}</span>`;
    case 'kv': {
      const c = l.indexOf(':') + 1;
      return `<span class="h-k${k.known ? '' : ' h-x'}">${esc(l.slice(0, c))}</span><span class="h-v">${esc(l.slice(c))}</span>`;
    }
    case 'chord': {
      let out = '', at = 0, ci = 0;
      const old = diffBase && row >= 0 && diffBase[row] !== l ? tokenize(diffBase[row] ?? '').filter(t => t.chord).map(t => t.text) : null;
      for (const [i, t] of tokenize(l).entries()) {
        out += esc(l.slice(at, t.col));
        const dif = t.chord && old && old[ci++] !== t.text ? ' h-dif' : '';
        out += t.chord ? `<span class="h-c${t.text.replace(/^\|+|\|+$/g, '') === active ? ' h-on' : ''}${dif}">${esc(t.text)}</span>`
          : isBarMark(t.text) ? `<span class="h-b${hotCls(row, i)}">${esc(t.text)}</span>` : esc(t.text);
        at = t.col + t.text.length;
      }
      return out + esc(l.slice(at));
    }
    default: return esc(l);
  }
}

// ---------- geometry ----------
let cw = 8, lh = 19, padL = 14, padT = 12;
function measure() {
  const cs = getComputedStyle(ta);
  lh = parseFloat(cs.lineHeight) || 19; padL = parseFloat(cs.paddingLeft); padT = parseFloat(cs.paddingTop);
  const s = document.createElement('span'); s.textContent = 'M'.repeat(100); s.style.cssText = 'position:absolute;visibility:hidden;white-space:pre;font:' + cs.font;
  document.body.append(s); cw = s.getBoundingClientRect().width / 100 || 8; s.remove();
}
function cellAt(x: number, y: number) {
  const r = ta.getBoundingClientRect();
  return { row: folds.sourceRow(Math.floor((y - r.top - padT + ta.scrollTop) / lh)), col: Math.floor((x - r.left - padL + ta.scrollLeft) / cw) };
}
function pointOf(row: number, col: number) {
  const r = ta.getBoundingClientRect();
  return { x: r.left + padL + col * cw - ta.scrollLeft, y: r.top + padT + folds.screenRow(row) * lh - ta.scrollTop };
}
function rowColOf(pos: number) {
  const before = ta.value.slice(0, pos), row = before.split('\n').length - 1;
  return { row, col: pos - before.lastIndexOf('\n') - 1 };
}
const lineAt = (row: number) => ta.value.split('\n')[row] ?? '';
function chordAt(row: number, col: number) {
  if (kinds[row]?.kind !== 'chord') return null;
  const t = tokenize(lineAt(row)).find(t => t.chord && col >= t.col && col < t.col + t.text.length);
  return t ? { sym: t.text.replace(/^\|+|\|+$/g, '').replace(/\*+$/, ''), col: t.col } : null;
}
const secOf = (row: number) => sectionAt(ta.value, row) || null;

// ---------- popovers ----------
function closePop() { pop?.remove(); pop = null; popKind = ''; ac = null; hoverKey = ''; if (active) { active = ''; highlight() } }
function openPop(html: string, x: number, y: number, kind: typeof popKind) {
  pop?.remove();
  pop = document.createElement('div'); pop.className = 'pop'; pop.innerHTML = html; popKind = kind;
  document.body.append(pop);
  place(x, y);
  pop.addEventListener('mousedown', e => e.preventDefault()); // keep the caret in the text
  pop.addEventListener('click', onPopClick);
  return pop;
}
function place(x: number, y: number) {
  if (!pop) return;
  const h = pop.offsetHeight;
  placePopup(pop, x, y + h + 8 < innerHeight ? y : y - h - lh - 8);
}
function chordPop(sym: string, row: number, col: number, kind: 'hover' | 'click') {
  const sec = secOf(row), g = hooks.grip(sym, sec);
  const p = pointOf(row + 1, col);
  active = sym; highlight();
  openPop(`<b>${esc(sym)}${sec ? ` <span class="small">· ${esc(sec)}</span>` : ''}</b>` + (g ? g.svg + `<span class="small">${esc(g.label)}</span>` : '<span class="small">Geen greep gevonden</span>') +
    (g ? `<span class="small">${verb('click')} om de greep te kiezen</span>` : `<span class="small">${verb('click')} om zelf een greep te maken</span>`),
    p.x, p.y + 4, kind);
}
function headerPop(row: number) {
  const { name, times } = headerName((/\[([^\]]+)\]/.exec(lineAt(row)) ?? [])[1] ?? '');
  const p = pointOf(row + 1, 0);
  openPop(`<b>[${esc(name)}]${times.length ? ` <span class="small">${times.map(fmtClock).join(' · ')}</span>` : ''}</b><div class="row">
    <button data-a="secGrips" data-sec="${esc(name)}" data-tip="Welke grepen deze sectie gebruikt, en waar ze afwijken">Grepen van deze sectie</button>
    <button data-a="dup" data-row="${row}" data-tip="Kopie van de hele sectie eronder">Dupliceren</button>${hooks.fillIn && !ta.readOnly ? `<button data-a="fillIn" data-row="${row}" data-tip="Een voorstel voor alleen deze sectie: maatstrepen en wat verder ontbreekt">${icon('fill')} Aanvullen in ${esc(name)}…</button>` : ''}
    <button data-a="up" data-row="${row}" data-tip="Wissel met de sectie erboven" aria-label="Omhoog">${icon('up')}</button><button data-a="down" data-row="${row}" data-tip="Wissel met de sectie eronder" aria-label="Omlaag">${icon('down')}</button></div>`, p.x, p.y + 4, 'click');
}
function onPopClick(e: MouseEvent) {
  const b = (e.target as HTMLElement).closest<HTMLElement>('[data-a],[data-ac]');
  if (!b) return;
  if (b.dataset.ac !== undefined) { acceptAc(+b.dataset.ac); return }
  const a = b.dataset.a;
  if (a === 'pick') { closePop(); hooks.pick(b.dataset.sym!, null, false) }
  if (a === 'pickSec') { closePop(); hooks.pick(b.dataset.sym!, b.dataset.sec!, true) }
  if (a === 'secGrips') { closePop(); hooks.sectionGrips(b.dataset.sec!) }
  if (a === 'dup' || a === 'up' || a === 'down') { moveSection(+b.dataset.row!, a); closePop() }
  if (a === 'field') { insertField(b.dataset.k!); closePop() }
  if (a === 'tabEdit') { closePop(); editTabAt(+b.dataset.row!) }
  if (a === 'fillIn') { closePop(); hooks.fillIn?.(+b.dataset.row!) }
}

// ---------- tab staves (the tab editor, tabedit.ts) ----------
/** The staff (one system) a tab row belongs to: its source rows [from, to) and the chord line above. */
function staffAt(row: number): { from: number; to: number; chord: number | null; kinds: number[] } | null {
  if (kinds[row]?.kind !== 'tab') return null;
  let a = row, b = row + 1;
  while (a > 0 && kinds[a - 1]?.kind === 'tab') a--;
  while (b < kinds.length && kinds[b]?.kind === 'tab') b++;
  const lines = ta.value.split('\n'), texts = lines.slice(a, b), ks = tabRows(texts).map(k => k || 1);
  const idx = texts.flatMap((_, k) => (ks[k] === 1 ? [k] : []));
  const ends: number[] = [];
  let n = 0;
  for (const sys of splitSystems(idx.map(k => texts[k]))) { n += sys.length; ends.push(idx[n - 1] + 1) }
  for (const [si, end] of ends.entries()) {
    const from = a + (si ? ends[si - 1] : 0), to = si === ends.length - 1 ? b : a + end;
    if (row >= from && row < to) {
      const chord = !si && a > 0 && kinds[a - 1]?.kind === 'chord' && !pairs.has(a - 1) ? a - 1 : null;
      return { from, to, chord, kinds: ks.slice(from - a, to - a) };
    }
  }
  return null;
}
const offsetOf = (row: number) => ta.value.split('\n').slice(0, row).join('\n').length + (row ? 1 : 0);
function tabPop(row: number) {
  const p = pointOf(row + 1, 0);
  openPop(`<b>Tab</b><span class="small">Noten in een raster per maat; het blijft netjes uitgelijnd.</span><div class="row"><button data-a="tabEdit" data-row="${row}">${icon('hash')} Tab bewerken</button></div>`, p.x, p.y + 4, 'click');
}
/** Open the tab editor on the staff at a row; its edit replaces the staff (and the chord line above) as one undoable edit. */
/** Put the caret at (row, col) of the text and bring that line into view, a third from the top
 *  (the editor does not wrap lines). From the sheet: Akkoord/Regel aanpassen (P58 B12). */
export function caretAt(row: number, col = 0) {
  const lines = ta.value.split('\n');
  row = Math.max(0, Math.min(row, lines.length - 1));
  const pos = offsetOf(row) + Math.max(0, Math.min(col, lines[row].length));
  ta.focus({ preventScroll: true });
  ta.setSelectionRange(pos, pos);
  const cs = getComputedStyle(ta), lh = parseFloat(cs.lineHeight) || 20, pad = parseFloat(cs.paddingTop) || 0;
  ta.scrollTop = Math.max(0, pad + folds.screenRow(row) * lh - ta.clientHeight / 3);
  ta.scrollLeft = 0;
}
export function editTabAt(row: number) {
  if (ta.readOnly) { toast('De tekst staat nu op slot: je bekijkt een oude versie, een andere toonsoort of een probeersel.', 5000); return }
  const st = staffAt(row);
  if (!st) return;
  const parts=hooks.parts(), parsed=parseSong(ta.value,parts.names);
  const lines = ta.value.split('\n'), meta = parsed.meta;
  const lane=parsed.sections.flatMap(s=>s.lanes??[]).find(l=>row>=l.row&&row<l.end);
  openTabEditor({
    parts, part:lane?.part??'',
    lines: lines.slice(st.from, st.to), kinds: st.kinds, chord: st.chord !== null ? lines[st.chord] : null,
    time: meta.time, names: [],
    done: (out,part) => {
      const first = st.chord ?? st.from;
      const from = offsetOf(lane?.row??first), to = offsetOf(st.to - 1) + lines[st.to - 1].length;
      const label=part ? [part+':'+(lane?.remark?' '+lane.remark:'')] : lane?.remark?['> '+lane.remark]:[];
      const prefix=lane?lines.slice(lane.row+1,first):[];
      const text = [...label,...prefix,...out].join('\n');
      if(lane && folds.paint(lane.row)) folds.toggle(lane.row);
      replaceRange(from, to, text, from);
    },
  });
}
/** String names of a new staff: the player's bass strings, else the song's Tuning:, else standard guitar. Top string first. */
export function tabNames(src: string): string[] {
  const meta = parseSong(src).meta;
  const inst = INSTRUMENTS.find(i => i.id === settings.instrument);
  return namesFor(inst?.kind === 'bass' ? inst.midi : meta.tuning ? parseTuning(meta.tuning).midi : [40, 45, 50, 55, 59, 64]);
}
/**
 * Tab invoegen at a spot (Gereedschap, song/tabinsert.ts): the tab editor on a
 * staff fragment; Klaar puts its strings on their own lines after row `after`
 * as one undoable edit. Under a chord row the row keeps its chords: the
 * fragment's chord line only guides the editor and is left out.
 */
function appendLane(after:number,part:string,rows:string[]){
  const lines=ta.value.split('\n');
  let i=Math.max(after,kinds.findIndex(k=>k.kind==='header'))+1;
  while(i<lines.length && kinds[i]?.kind!=='header')i++;
  while(i>0 && !lines[i-1].trim())i--;
  const at=i===0?0:offsetOf(i-1)+lines[i-1].length;
  const text=(at?'\n\n':'')+part+':\n'+rows.join('\n')+(i<lines.length?'\n':'');
  const was=toolOn;
  toolOn=false;
  try { replaceRange(at,at,text,at+text.length) } finally { toolOn=was }
}
export function insertTabAt(after: number, frag: { lines: string[]; kinds: number[]; chord: string | null }, o: { underChords: boolean; where?: string }) {
  if (ta.readOnly) { toast('De tekst staat nu op slot: je bekijkt een oude versie, een andere toonsoort of een probeersel.', 5000); return }
  const meta = parseSong(ta.value).meta;
  openTabEditor({
    parts: hooks.parts(), lines: frag.lines, kinds: frag.kinds, chord: frag.chord, time: meta.time, names: tabNames(ta.value), fresh: true, ...(o.where ? { where: o.where } : {}),
    done: (out,part) => {
      const rows = ta.value.split('\n');
      if (after >= rows.length) return;
      const strings = o.underChords && out.length > 1 && tabRows(out)[0] === 0 ? out.slice(1) : out;
      if (part) {appendLane(after,part,strings);return}
      const at = offsetOf(after) + rows[after].length, next = rows[after + 1];
      const text = '\n' + strings.join('\n') + (next !== undefined && next.trim() ? '\n' : '');
      // The tool's tap mode refuses typed input; this edit goes through the native undo stack like any other.
      const was = toolOn;
      toolOn = false;
      try { replaceRange(at, at, text, at + 1 + strings.join('\n').length) } finally { toolOn = was }
    },
  });
}
/** "Tab invoegen": a new staff for the song's tuning (or the bass's strings) after the caret's line. */
export function insertTab() {
  if (ta.readOnly) { toast('De tekst staat nu op slot: je bekijkt een oude versie, een andere toonsoort of een probeersel.', 5000); return }
  const meta = parseSong(ta.value).meta;
  const pos = ta.selectionEnd, end = ta.value.indexOf('\n', pos);
  openTabEditor({
    parts: hooks.parts(), lines: [], kinds: [], chord: null, time: meta.time, names: tabNames(ta.value),
    done: (out,part) => {
      if(part){appendLane(rowColOf(pos).row,part,out);return}
      // On its own lines, a blank line apart from what comes before and after it.
      const at = end < 0 ? ta.value.length : end, before = ta.value.slice(0, at), after = ta.value.slice(at);
      const lead = !before.trim() ? '' : before.endsWith('\n\n') ? '' : before.endsWith('\n') ? '\n' : '\n\n';
      const text = lead + out.join('\n') + (after.replace(/^\n/, '').trim() && !/^\n\s*\n/.test(after) ? '\n' : '');
      replaceRange(at, at, text, at + text.length);
    },
  });
}

// ---------- edits (through the undo stack where possible) ----------
let nativeLast = false; // the last edit went into the textarea's own undo history
function replaceRange(from: number, to: number, text: string, caret = from + text.length) {
  // Paused (an old version, another key just for you, or a try-out): no edits from the toolbar either.
  if (ta.readOnly) { toast('De tekst staat nu op slot: je bekijkt een oude versie, een andere toonsoort of een probeersel.', 5000); return }
  folds.revealRange(from,to);
  ta.focus(); ta.setSelectionRange(from, to);
  // execCommand types into whatever has focus: only use it when the textarea really has it (it may be hidden).
  nativeLast = document.activeElement === ta && !!document.execCommand?.('insertText', false, text);
  if (!nativeLast) { // fallback: no native undo
    ta.setRangeText(text, from, to, 'end');
    ta.dispatchEvent(new Event('input'));
  }
  ta.setSelectionRange(caret, caret);
}
function sectionSpan(row: number) {
  const lines = ta.value.split('\n');
  let end = row + 1;
  while (end < lines.length && kinds[end]?.kind !== 'header') end++;
  return { lines, start: row, end };
}
/** Where the section at a header row is on screen (its written rows, clipped to the editor), or null when scrolled away. */
function sectionRect(row: number): DOMRect | null {
  if (!ta.isConnected || !ta.getClientRects().length) return null;
  const { lines, start, end } = sectionSpan(row);
  let last = end - 1; while (last > start && !lines[last].trim()) last--;
  const box = ta.getBoundingClientRect(), a = pointOf(start, 0), z = pointOf(last + 1, 0);
  const wide = Math.max(...lines.slice(start, last + 1).map(l => l.length));
  const top = Math.max(box.top, a.y), bottom = Math.min(box.bottom, z.y), right = Math.min(box.right, a.x + wide * cw + 4);
  return bottom <= top ? null : new DOMRect(box.left, top, right - box.left, bottom - top);
}
function moveSection(row: number, how: 'dup' | 'up' | 'down') {
  const { lines, start, end } = sectionSpan(row);
  const off = (r: number) => lines.slice(0, r).join('\n').length + (r ? 1 : 0);
  const block = lines.slice(start, end);
  const body = (b: string[]) => { const c = b.slice(); while (c.length && !c[c.length - 1].trim()) c.pop(); return c };
  if (how === 'dup') {
    const at = off(end), ins = body(block).join('\n') + '\n\n';
    replaceRange(at, at, end < lines.length ? ins : '\n' + ins.trimEnd() + '\n', at);
    return;
  }
  if (how === 'up') {
    let prev = start - 1; while (prev >= 0 && kinds[prev]?.kind !== 'header') prev--;
    if (prev < 0) return;
    const a = lines.slice(prev, start), from = off(prev), to = off(end) - (end < lines.length ? 1 : 0);
    const mine = body(block), theirs = body(a);
    replaceRange(from, to, [...mine, '', ...theirs, ...(end < lines.length ? [''] : [])].join('\n'), from);
  } else {
    if (end >= lines.length) return;
    const { end: end2 } = sectionSpan(end);
    const from = off(start), to = off(end2) - (end2 < lines.length ? 1 : 0);
    const mine = body(block), theirs = body(lines.slice(end, end2));
    replaceRange(from, to, [...theirs, '', ...mine, ...(end2 < lines.length ? [''] : [])].join('\n'), from + theirs.join('\n').length + 2);
  }
}
function metaEnd(): number {
  const lines = ta.value.split('\n');
  let h = kinds.findIndex(k => k.kind === 'header'); if (h < 0) h = lines.length;
  let last = -1;
  for (let i = 0; i < h; i++) if (kinds[i].kind !== 'blank') last = i;
  return lines.slice(0, last + 1).join('\n').length;
}
function insertField(key: string) {
  const f = FIELDS.find(f => f.key === key)!;
  const at = metaEnd(), name = f.names[0][0].toUpperCase() + f.names[0].slice(1);
  const ins = (at ? '\n' : '') + `${name}: `;
  replaceRange(at, at, ins);
}
/** Adds a "Key: value" line at the end of the metadata block (undoable, saves like typing). */
export function addMeta(name: string, value: string) {
  // Right after the last "Key: value" line above the first section; else at the end of the head.
  const lines = ta.value.split('\n');
  let h = kinds.findIndex(k => k.kind === 'header'); if (h < 0) h = lines.length;
  let last = -1;
  for (let i = 0; i < h; i++) if (/^[\p{L}][\p{L} ]*:\s*\S/u.test(lines[i]) && !/^https?:/.test(lines[i])) last = i;
  const at = last >= 0 ? lines.slice(0, last + 1).join('\n').length : metaEnd();
  replaceRange(at, at, (at ? '\n' : '') + `${name}: ${value}`);
}
/** Removes the first metadata line whose value is exactly value. */
export function removeMetaValue(value: string) {
  // A link may carry a label after it ("… · live"); the line goes with it.
  const lines = ta.value.split('\n'), i = lines.findIndex(l => /^[\p{L} ]+:\s*/u.test(l) && [l.replace(/^[^:]+:\s*/, '').trim()].some(v => v === value || linkParts(v).url === value));
  if (i < 0) return false;
  const from = lines.slice(0, i).join('\n').length + (i ? 1 : 0);
  replaceRange(i ? from - 1 : from, from + lines[i].length + (i ? 0 : 1), '');
  return true;
}
function insertSection(name: string) {
  const used = kinds.map((k, i) => k.kind === 'header' ? (/\[([^\]]+)\]/.exec(lineAt(i)) ?? [])[1] : '').filter(Boolean) as string[];
  let label = name;
  if (name === 'Couplet') { let n = 1; while (used.includes(`Couplet ${n}`)) n++; label = `Couplet ${n}` }
  const pos = ta.selectionStart, ls = ta.value.lastIndexOf('\n', pos - 1) + 1;
  const before = ta.value.slice(0, ls), prefix = before && !before.endsWith('\n\n') ? '\n' : '';
  replaceRange(ls, ls, `${prefix}[${label}]\n\n`, ls + prefix.length + label.length + 3);
}
/**
 * A whole section block as one undoable edit that saves like typing. It goes
 * before the header the caret is on, else after the caret's section, so no
 * existing line changes section.
 */
export function insertBlock(text: string) {
  const lines = ta.value.split('\n'), row = rowColOf(ta.selectionStart).row;
  let at = row;
  if (kinds[at]?.kind !== 'header') { at = row + 1; while (at < lines.length && kinds[at]?.kind !== 'header') at++ }
  if (at >= lines.length) { // at the end
    const body = ta.value.replace(/\s+$/, ''), from = body.length;
    replaceRange(from, ta.value.length, (body ? '\n\n' : '') + text + '\n', from + (body ? 2 : 0) + text.length);
    return;
  }
  const ls = lines.slice(0, at).join('\n').length + (at ? 1 : 0), before = ta.value.slice(0, ls);
  const prefix = before && !before.endsWith('\n\n') ? '\n' : '';
  replaceRange(ls, ls, prefix + text + '\n\n', ls + prefix.length + text.length);
}
export function transposeSelection(d: number) {
  const { selectionStart: a, selectionEnd: b } = ta;
  if (a === b) return;
  const from = ta.value.lastIndexOf('\n', a - 1) + 1;
  let to = ta.value.indexOf('\n', b - (b > a && ta.value[b - 1] === '\n' ? 1 : 0)); if (to < 0) to = ta.value.length;
  const r0 = rowColOf(from).row, all = ta.value.split('\n'), pairs = pairRows(ta.value);
  let r1 = rowColOf(to).row + 1;
  if (pairs.has(r1 - 1) && r1 < all.length) { r1++; to = from + all.slice(r0, r1).join('\n').length } // its lyric may widen
  const lines = all.slice(r0, r1);
  transposeRows(lines, 0, lines.length, d, null, new Set([...pairs].map(r => r - r0)));
  const out = transposeTabLines(lines, d, tabOptions(ta.value)).lines.join('\n');
  replaceRange(from, to, out); ta.setSelectionRange(from, from + out.length);
}

// ---------- moving chords (docs/ANCHORING.md) ----------
/** The chord at the caret: on a chord line over a lyric, or the lyric character it belongs to. */
function chordAtCaret(): { row: number; tok: number; onLyric: boolean } | null {
  const pos = ta.selectionStart;
  if (pos !== ta.selectionEnd) return null;
  const { row, col } = rowColOf(pos);
  if (pairs.has(row)) {
    const toks = tokenize(lineAt(row)), i = toks.findIndex(t => t.chord && col >= t.col && col <= t.col + t.text.length);
    return i < 0 ? null : { row, tok: i, onLyric: false };
  }
  if (pairs.has(row - 1)) {
    const i = tokenize(lineAt(row - 1)).findIndex(t => t.chord && t.col === col);
    return i < 0 ? null : { row: row - 1, tok: i, onLyric: true };
  }
  return null;
}
/**
 * Move chord `tok` of the chord line at `row` to lyric column `to`, as one
 * text edit (undoable; saved as a normal revision). The others keep their
 * syllables; the lyric widens if needed. Returns where it landed.
 */
export function moveChordAt(row: number, tok: number, to: number, caretOnLyric = false): number | null {
  let col = -1;
  const e = editPair(ta.value, row, (c, l) => { const m = moveChord(c, l, tok, to); col = m.col; return [m.chords, m.lyric] });
  if (!e || col < 0 || ta.value.slice(e.from, e.to) === e.text) return null;
  const nl = e.text.indexOf('\n');
  replaceRange(e.from, e.to, e.text, e.from + (caretOnLyric ? nl + 1 : 0) + col);
  return col;
}
function nudge(d: number): boolean {
  const c = chordAtCaret();
  if (!c) return false;
  const t = tokenize(lineAt(c.row))[c.tok];
  moveChordAt(c.row, c.tok, t.col + d, c.onLyric);
  return true;
}
/** Drift protection: an edit inside a lyric line under chords moves the chords along. */
function followInput(e: InputEvent): void {
  if (toolOn) { e.preventDefault(); return }
  if (!follow || applying || e.isComposing || ta.readOnly) return;
  const type = e.inputType;
  let data = '';
  if (type === 'insertText' || type === 'insertReplacementText') data = e.data ?? '';
  else if (type === 'insertFromPaste' || type === 'insertFromDrop') data = e.data ?? e.dataTransfer?.getData('text/plain') ?? '';
  else if (type !== 'deleteContentBackward' && type !== 'deleteContentForward') return;
  if (data.includes('\n')) return;
  let a = ta.selectionStart, b = ta.selectionEnd;
  const { row, col } = rowColOf(a), ls = a - col, line = lineAt(row);
  if (!pairs.has(row - 1) || line.includes('\t') || rowColOf(b).row !== row) return;
  if (a === b && type === 'deleteContentBackward') { if (!col) return; a--; }
  else if (a === b && type === 'deleteContentForward') { if (b - ls >= line.length) return; b++ }
  const p = a - ls, d = b - a, chords = lineAt(row - 1).replace(/\t/g, '    ');
  const next = followEdit(chords, line.length, p, d, data.length);
  if (next === chords.replace(/\s+$/, '') || next === lineAt(row - 1)) return;
  e.preventDefault();
  const cs = ls - lineAt(row - 1).length - 1, lyric = line.slice(0, p) + data + line.slice(p + d);
  applying = true;
  try { replaceRange(cs, ls + line.length, next + '\n' + lyric, cs + next.length + 1 + p + data.length) } finally { applying = false }
}
let applying = false;

// ---------- direct manipulation: chords, bar lines and section headers ----------
// The same moves as on the sheet (sheetdrag.ts), through the same text transforms (anchor.ts,
// bars.ts): a chord drags to another column, a bar line ("|", "||", "|:", ":|") sideways (over a
// lyric it snaps to the gap before a word or a syllable start, Alt: any letter; on a chord-only
// line to the nearest free column, the chords keep theirs), a [Section] header up or down by
// whole sheet lines. Mouse: at once. Touch: after a long press (a long press without moving
// opens the menu). Esc cancels. Every move is one edit in the textarea's own undo history.
const LONG = 380; // ms before a held finger picks something up
const exp = (s: string) => s.replace(/\r$/, '').replace(/\t/g, '    ');

/** The bar line of a chord line covering `col` (end inclusive for a caret): its token index, else -1. */
function barAt(row: number, col: number, caret = false): number {
  if (kinds[row]?.kind !== 'chord') return -1;
  return tokenize(lineAt(row)).findIndex(t => !t.chord && isBarMark(t.text) && col >= t.col && (caret ? col <= t.col + t.text.length : col < t.col + t.text.length));
}
/** A [Section] header at a cell whose boundary can move (the first section has none above it). */
function headAt(row: number, col: number): boolean {
  if (kinds[row]?.kind !== 'header' || col < -2 || col >= lineAt(row).trimEnd().length) return false;
  return (aroundHead(ta.value, row)?.prevHead ?? -1) >= 0;
}
const chordTokAt = (row: number, col: number) => kinds[row]?.kind === 'chord' ? tokenize(lineAt(row)).findIndex(t => t.chord && col >= t.col && col < t.col + t.text.length) : -1;

/**
 * Replace the text with next as one edit (undoable; saved like typing), the
 * caret on the bar or header that moved, so Alt+arrow can go on.
 */
function applyAt(next: string, at?: DivAt) {
  if (!ta || ta.value === next) return;
  const d = diffSpan(ta.value, next);
  let caret = d.from + d.text.length;
  if (at) {
    const L = next.split('\n'), r = 'bar' in at ? at.bar[0] : at.head;
    caret = L.slice(0, r).join('\n').length + (r ? 1 : 0) + ('bar' in at ? tokenize(L[r] ?? '')[at.bar[1]]?.col ?? 0 : 0);
  }
  replaceRange(d.from, d.to, d.text, caret);
  caretMoved();
}

type EdDrag = {
  kind: 'chord' | 'bar' | 'sec'; row: number; tok: number; col0: number; to: number;
  x0: number; y0: number; pid: number; touch: boolean; armed: boolean; on: boolean; ghost: HTMLElement | null;
  pair?: boolean; line?: string; lyric?: string; units?: Unit[]; k0?: number; lo?: number; hi?: number; name?: string;
};
let drag: EdDrag | null = null, dragged = false, eatUntil = 0, lpT = 0, touchMenuUntil = 0;

/** What can be picked up at a point: a chord over a lyric, a bar line, a movable section header. */
function grabAt(x: number, y: number): Pick<EdDrag, 'kind' | 'row' | 'tok' | 'col0' | 'to' | 'pair' | 'line' | 'lyric' | 'units' | 'k0' | 'lo' | 'hi' | 'name'> | null {
  const { row, col } = cellAt(x, y);
  if (pairs.has(row)) {
    const tok = chordTokAt(row, col);
    if (tok >= 0) { const c = tokenize(lineAt(row))[tok].col; return { kind: 'chord', row, tok, col0: c, to: c } }
  }
  const b = barAt(row, col);
  if (b >= 0) {
    const line = exp(lineAt(row)), c = tokenize(line)[b].col, pair = pairs.has(row);
    return { kind: 'bar', row, tok: b, col0: c, to: c, pair, line, lyric: pair ? exp(lineAt(row + 1)) : '' };
  }
  if (headAt(row, col)) {
    const a = aroundHead(ta.value, row)!, units = [...a.prev, ...a.own], k0 = a.prev.length;
    return { kind: 'sec', row, tok: -1, col0: 0, to: k0, units, k0, lo: Math.min(k0, 1), hi: Math.max(k0, units.length - 1), name: headName(lineAt(row)) };
  }
  return null;
}

function dragStart(e: MouseEvent) {
  if (toolOn) return;
  if (e.button !== 0 || e.detail > 1 || e.shiftKey || e.altKey || e.metaKey || e.ctrlKey || ta.readOnly) return;
  const g = grabAt(e.clientX, e.clientY);
  if (!g) return;
  e.preventDefault(); ta.focus();
  drag = { ...g, x0: e.clientX, y0: e.clientY, pid: -1, touch: false, armed: true, on: false, ghost: null };
  dragged = false;
}
/** Follow the pointer: snap, and show where it lands (a ghost token, or the new boundary line). */
function dragTo(x: number, y: number, alt: boolean) {
  const d = drag;
  if (!d || !d.armed) return;
  if (d.kind === 'sec') {
    if (!d.on && Math.abs(y - d.y0) < lh / 2) return;
    const us = d.units!, yOf = (k: number) => pointOf(us[k].start, 0).y;
    let best = d.to, bd = Infinity;
    for (let k = d.lo!; k <= d.hi!; k++) { const dd = Math.abs(y - yOf(k)); if (dd < bd) { bd = dd; best = k } }
    d.to = best;
    if (!d.on) {
      lift(d);
      d.ghost = document.createElement('div'); d.ghost.id = 'akSecGo'; d.ghost.className = 'ed'; d.ghost.innerHTML = '<span></span>';
      d.ghost.querySelector('span')!.textContent = `${d.name} begint hier`;
      document.getElementById('akSecGo')?.remove(); document.body.append(d.ghost);
    }
    const r = ta.getBoundingClientRect();
    Object.assign(d.ghost!.style, { left: r.left + padL + 'px', width: Math.max(40, r.width - 2 * padL) + 'px', top: yOf(best) + 'px' });
    d.ghost!.classList.toggle('same', best === d.k0);
    return;
  }
  const raw = Math.max(0, d.col0 + Math.round((x - d.x0) / cw));
  const to = d.kind === 'chord' ? raw : d.pair ? (alt ? raw : snapBar(d.lyric!, raw)) : freeCol(d.line!, d.tok, raw, tokenize(d.line!)[d.tok].text.length);
  if (to === d.to && d.ghost) return;
  d.to = to;
  if (!d.on && raw === d.col0) return;
  if (!d.on) {
    lift(d);
    d.ghost = document.createElement('div'); d.ghost.className = 'ed-ghost' + (d.kind === 'bar' ? ' ed-gbar' : '');
    d.ghost.textContent = tokenize(lineAt(d.row))[d.tok].text;
    d.ghost.style.font = getComputedStyle(ta).font;
    document.body.append(d.ghost);
  }
  const pt = pointOf(d.row, to), tall = d.kind === 'chord' || d.pair ? 2 : 1;
  Object.assign(d.ghost!.style, { left: pt.x + 'px', top: pt.y + 'px', height: tall * lh + 'px', lineHeight: lh + 'px' });
}
function lift(d: EdDrag) {
  d.on = true;
  clearTimeout(hoverT); closePop();
  document.body.classList.add('ed-dragging');
  if (d.kind !== 'chord') setHot('drag', { row: d.row, tok: d.tok });
}
function dragReset() {
  clearTimeout(lpT);
  if (drag) { drag.ghost?.remove(); document.body.classList.remove('ed-dragging'); try { if (drag.pid >= 0) ta.releasePointerCapture(drag.pid) } catch { /* gone */ } }
  drag = null;
  setHot('drag', null);
}
/** The drop: one text edit through the shared transforms. */
function commit(d: EdDrag) {
  if (d.kind === 'chord') { if (d.to !== d.col0) moveChordAt(d.row, d.tok, d.to); return }
  if (d.kind === 'sec') {
    if (d.to === d.k0) return;
    const m = moveBoundary(ta.value, d.row, d.to - d.k0!);
    if (m) applyAt(m.text, { head: m.row });
    return;
  }
  if (d.to === d.col0) return;
  const m = moveBarAt(ta.value, d.row, d.tok, d.to);
  if (m) applyAt(m.text, { bar: [m.row, m.tok] });
  else toast('Daar past de maatstreep niet zonder een akkoord van zijn lettergreep te duwen.', 4000);
}
function dragMove(e: MouseEvent) { if (drag && !drag.touch) dragTo(e.clientX, e.clientY, e.altKey) }
function dragEnd(e: MouseEvent) {
  if (!drag || drag.touch) return;
  const d = drag; dragReset();
  if (d.on) { dragged = true; commit(d); return }
  // A click: put the caret where it was clicked; the click handler opens the chord (or the header).
  const { row, col } = cellAt(e.clientX, e.clientY), lines = ta.value.split('\n');
  const pos = lines.slice(0, row).reduce((a, l) => a + l.length + 1, 0) + Math.max(0, Math.min(col, (lines[row] ?? '').length));
  ta.setSelectionRange(pos, pos);
}

// Touch: a long press picks a chord, bar or header up; a short tap stays a tap (caret, chord panel).
function touchStart(e: PointerEvent) {
  if (toolOn) return;
  if (e.pointerType === 'mouse' || ta.readOnly) return;
  const g = grabAt(e.clientX, e.clientY);
  if (!g) return;
  dragReset();
  const d: EdDrag = { ...g, x0: e.clientX, y0: e.clientY, pid: e.pointerId, touch: true, armed: false, on: false, ghost: null };
  drag = d;
  touchMenuUntil = Date.now() + 2000;
  lpT = window.setTimeout(() => {
    if (drag !== d || d.on) return;
    d.armed = true; navigator.vibrate?.(10);
    try { ta.setPointerCapture(d.pid) } catch { /* gone */ }
    setHot('drag', { row: d.row, tok: d.tok });
  }, LONG);
}
function touchMove(e: PointerEvent) {
  const d = drag;
  if (!d?.touch || e.pointerId !== d.pid) return;
  if (!d.armed) { if (Math.hypot(e.clientX - d.x0, e.clientY - d.y0) > 8) dragReset(); return } // a finger that moves first scrolls
  e.preventDefault();
  dragTo(e.clientX, e.clientY, e.altKey);
}
function touchEnd(e: PointerEvent) {
  const d = drag;
  if (!d?.touch || e.pointerId !== d.pid) return;
  dragReset();
  if (!d.armed) return; // a tap
  eatUntil = Date.now() + 500;
  if (d.on) { commit(d); return }
  menuAt(e.clientX, e.clientY); // a long press without moving
}

/** The menu for what is at a point (right click, or a long press): chord, bar, header, empty spot on a chord line. */
function menuAt(x: number, y: number): boolean {
  if (ta.readOnly) return false;
  const { row, col } = cellAt(x, y), line = lineAt(row);
  const text = () => ta.value, edit = (next: string, at?: DivAt) => applyAt(next, at);
  if (kinds[row]?.kind === 'chord') {
    const ch = chordTokAt(row, col);
    if (ch >= 0) {
      const extra = dividerItems(text, { kind: 'chord', row, tok: ch }, edit);
      if (pairs.has(row) && hooks.chordMenu) hooks.chordMenu(row, ch, x, y, extra);
      else ctxMenu(x, y, [{ label: tokenize(line)[ch].text }, ...extra]);
      return true;
    }
    const b = barAt(row, col);
    if (b >= 0) { ctxMenu(x, y, dividerItems(text, { kind: 'bar', row, tok: b }, edit)); return true }
    if (col < 0 || col > line.trimEnd().length + 6) return false;
    ctxMenu(x, y, [{ label: 'Maatstreep' }, ...dividerItems(text, { kind: 'spot', row, col }, edit)]);
    return true;
  }
  if (kinds[row]?.kind === 'header' && col < line.trimEnd().length) {
    const items = dividerItems(text, { kind: 'head', row }, edit);
    if (!items.length) return false;
    ctxMenu(x, y, [{ label: headName(line) }, ...items]);
    return true;
  }
  return false;
}

// Keyboard, with the caret on a bar line (Alt+←/→) or on a [Section] header line (Alt+↑/↓).
function caretRowCol() { return ta.selectionStart === ta.selectionEnd ? rowColOf(ta.selectionStart) : null }
function nudgeBar(dir: 1 | -1, unit: 'syl' | 'char'): boolean {
  const c = caretRowCol(), tok = c ? barAt(c.row, c.col, true) : -1;
  if (!c || tok < 0) return false;
  const m = stepBarAt(ta.value, c.row, tok, dir, unit);
  if (m) applyAt(m.text, { bar: [m.row, m.tok] });
  else toast(dir < 0 ? 'Verder naar links kan niet.' : 'Hier is geen plek: de akkoorden schuiven niet opzij.', 2500);
  return true;
}
function nudgeHead(dir: 1 | -1): boolean {
  const c = caretRowCol();
  if (!c || kinds[c.row]?.kind !== 'header') return false;
  const m = moveBoundary(ta.value, c.row, dir);
  if (m) applyAt(m.text, { head: m.row });
  else toast((aroundHead(ta.value, c.row)?.prevHead ?? -1) < 0 ? 'De eerste sectie heeft geen grens erboven.' : 'Verder kan niet: een sectie houdt minstens één regel.', 2500);
  return true;
}
/** The bar or header under the caret shows its handle (what Alt+arrow moves). */
function caretMoved() {
  const c = document.activeElement === ta ? caretRowCol() : null;
  if (!c) return setHot('caret', null);
  const b = barAt(c.row, c.col, true);
  setHot('caret', b >= 0 ? { row: c.row, tok: b } : kinds[c.row]?.kind === 'header' && (aroundHead(ta.value, c.row)?.prevHead ?? -1) >= 0 ? { row: c.row, tok: -1 } : null);
}

/** Undo (or redo) one step of the textarea's own history (the sheet's undo uses it too). */
export function editorHistory(redo: boolean): boolean {
  if (!ta) return false;
  ta.focus();
  if (document.activeElement !== ta) return false;
  const before = ta.value;
  return !!document.execCommand?.(redo ? 'redo' : 'undo') && ta.value !== before;
}
/** Whether the last edit went into the textarea's own undo history (it is shown). */
export const editorNative = () => nativeLast;

function insertNote() {
  const pos = ta.selectionStart, ls = ta.value.lastIndexOf('\n', pos - 1) + 1;
  // A note goes above the cursor's line (above its chord line, if the cursor is on the lyric).
  const row = rowColOf(ls).row, at = row > 0 && kinds[row - 1]?.kind === 'chord' && kinds[row]?.kind === 'text' ? ta.value.lastIndexOf('\n', ls - 2) + 1 : ls;
  const marker = '> ';
  replaceRange(at, at, marker.concat('\n'), at + marker.length);
}

// ---------- autocomplete ----------
function suggest() {
  const pos = ta.selectionStart;
  if (pos !== ta.selectionEnd) return closeAc();
  const { row, col } = rowColOf(pos), line = lineAt(row);
  const ls = pos - col, left = line.slice(0, col), m = /(\S+)$/.exec(left);
  const k = lineKinds(line)[0];
  if (!m || !/^[A-G][#b]?/.test(m[1]) || (k.kind !== 'chord' && !/^\s*[A-G][#b]?\S*$/.test(line)) || /[^\s]/.test(line[col] ?? '')) return closeAc();
  if (kinds[row]?.kind === 'header' || kinds.slice(0, row).every(k => k.kind !== 'header')) return closeAc();
  const tok = m[1], root = /^[A-G][#b]?/.exec(tok)![0];
  const pool = [...new Set([...hooks.chords(), ...QUALS.map(q => root + q)])];
  const items = pool.filter(c => c.startsWith(tok) && c !== tok).slice(0, 8);
  if (!items.length) return closeAc();
  ac = { items, i: 0, moved: false, from: ls + col - tok.length, to: pos };
  const p = pointOf(row + 1, col - tok.length);
  openPop(`<div class="acl">${items.map((c, i) => `<button data-ac="${i}" class="${i === 0 ? 'on' : ''}">${esc(c)}</button>`).join('')}</div><span class="small">Tab = invullen</span>`, p.x, p.y + 2, 'ac');
  ac.items = items;
}
function closeAc() { if (popKind === 'ac') { pop?.remove(); pop = null; popKind = '' } ac = null }
function acceptAc(i: number) {
  if (!ac) return;
  const { from, to, items } = ac; closeAc();
  replaceRange(from, to, items[i]);
}

// ---------- help ----------
export function fieldsHelp(x: number, y: number) {
  // (a wide list; place() keeps it on screen)
  const have = new Set(kinds.filter(k => k.kind === 'kv').map(k => k.key!.trim().toLowerCase()));
  openPop(`<b>Velden bovenaan</b><span class="small">${verb('click')} om toe te voegen. Nederlandse en Engelse namen werken allebei.</span><div class="plist">` +
    FIELDS.map(f => `<button data-a="field" data-k="${f.key}"><b>${esc(f.label)}${f.names.some(n => have.has(n)) ? ' ' + icon('check', 'staat er al') : ''}</b><span class="small">${esc(f.hint)} Bv. <code>${esc(f.example)}</code></span></button>`).join('') + `</div>`,
    x, y, 'click').classList.add('wide');
}

// ---------- wiring ----------
export function initEditor(h: EditorHooks) {
  hooks = h; ta = $('src') as HTMLTextAreaElement; hl = $('srcHl');
  dividerCss();
  measure(); document.fonts?.ready.then(measure);
  $('edTools').innerHTML =
    `<select id="edSec" data-tip="Nieuwe sectie op de regel van de cursor" aria-label="Sectie invoegen"><option value="">+ Sectie</option>${SECTIONS.map(s => `<option>${s}</option>`).join('')}${h.fromCollectie ? '<option value="@coll">Uit collectie…</option>' : ''}</select>` +
    `<button id="edNote" data-tip="Een potloodnotitie op de regel van de cursor: ‘allemaal stil’, ‘phaser aan’, ‘opbouwen’… Staat op het blad, nooit openbaar.">${icon('pencil')} Notitie</button>` +
    `<button id="edFold" hidden>Partijen uitklappen</button>` +
    `<button id="edTab" data-tip="Een tabbalk invoegen onder de cursor: noten per maat in een raster, netjes uitgelijnd">${icon('hash')} Tab</button>` +
    `<button id="edField" data-tip="Titel, toonsoort, stemming, notities, link… bovenaan het liedje">${icon('plus')} Veld</button>` +
    `<button id="edFollow" aria-pressed="${follow}" data-tip="Akkoorden volgen de tekst: typ of wis je iets in een tekstregel, dan schuiven de akkoorden erboven mee en blijven ze op hun lettergreep. Een akkoord verplaatsen: slepen, of Alt+pijltje.">${icon('link')} Volgen</button>` +
    `<button id="edMore" aria-label="Meer tekstgereedschap" aria-expanded="false">${icon('dots')}</button>`;
  $('edSec').onchange = e => { const s = e.target as HTMLSelectElement; if (s.value === '@coll') hooks.fromCollectie?.(); else if (s.value) insertSection(s.value); s.value = '' };
  $('edFollow').onmousedown = e => e.preventDefault();
  $('edFollow').onclick = () => { follow = !follow; localStorage.setItem(LS_FOLLOW, follow ? '1' : '0'); $('edFollow').setAttribute('aria-pressed', String(follow)) };
  $('edNote').onmousedown = e => e.preventDefault();
  $('edNote').onclick = () => insertNote();
  folds=folding(ta,()=>hooks.parts().names,highlight);
  $('edTab').onclick = () => insertTab();
  $('edField').onclick = e => { const r = (e.target as HTMLElement).getBoundingClientRect(); fieldsHelp(r.left, r.bottom + 4) };
  $('edHelp').onclick = e => {
    const r = (e.target as HTMLElement).getBoundingClientRect();
    openPop(`<b>Zo schrijf je een liedje</b><span class="small">Bovenaan velden (<code>Titel: …</code>). Dan secties tussen haken: <code>[Refrein]</code>. Akkoorden op een eigen regel, precies boven de lettergreep. Greep vastleggen in de tekst: <code>F  133211</code> bovenaan. Tabregels (<code>e|--3--</code>) mogen ook. Zet <code>Bas:</code> of <code>Drums:</code> op een eigen regel boven een partij. Sluit af met een lege regel. Notities voor de band: een regel met <code>&gt; allemaal stil</code>. Een kanttekening in de kantlijn: <code>&gt;&gt; fuzz aan</code> direct onder een [sectie] of een regel (of tik op het blad op een sectiekop).</span><span class="small">${verb('click')} op een akkoord voor zijn greep, op een [sectie] voor dupliceren en verplaatsen. Typ een akkoord en kies met Tab.</span><span class="small">Een streepje in de tekst wijst de lettergreep van elk akkoord aan. Akkoord verschuiven: slepen (ook op het blad), of Alt+pijltje. Met Volgen aan schuiven akkoorden mee als je de tekst eronder aanpast.</span><span class="small">Maatstrepen (<code>|</code>, <code>||</code>, <code>|:</code>, <code>:|</code>) en [secties] verplaats je ook zo: sleep een maatstreep opzij of een sectiekop omhoog of omlaag (Esc breekt af; op een tablet eerst even vasthouden). Toetsen, met de cursor erop: Alt+←/→ zet een maatstreep een plek verder (Alt+Shift: een letter), de akkoorden blijven staan; Alt+↑/↓ op een sectiekop laat de sectie een regel eerder of later beginnen. ${verb('context')}: maatstreep invoegen of weghalen. Ctrl+Z maakt het ongedaan, net als typen.</span>`, r.left - 180, r.bottom + 4, 'click');
  };
  $('edWarn').addEventListener('click', e => { if ((e.target as HTMLElement).closest('[data-a=fields]')) { const r = $('edWarn').getBoundingClientRect(); fieldsHelp(r.left + 10, r.top - 8) } });

  ta.addEventListener('scroll', () => { hl.scrollTop = ta.scrollTop; hl.scrollLeft = ta.scrollLeft; if (popKind === 'hover') closePop() });
  ta.addEventListener('input', () => { if (popKind !== 'ac') closePop(); highlight(); suggest() });
  ta.addEventListener('keydown', e => {
    if (toolOn && e.key === 'Enter' && !e.ctrlKey && !e.metaKey && !e.altKey) {
      e.preventDefault();
      const sel = selectedRows();
      if (sel && sel[1] - sel[0] > 1) hooks.toolTap?.(sel[0], sel[1]); else hooks.toolTap?.(ta.value.slice(0, ta.selectionStart).split('\n').length - 1);
      return;
    }
    if (ac && pop && popKind === 'ac') {
      const n = ac.items.length;
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); ac.i = (ac.i + (e.key === 'ArrowDown' ? 1 : n - 1)) % n; ac.moved = true; pop.querySelectorAll('.acl button').forEach((b, i) => b.classList.toggle('on', i === ac!.i)); return }
      if (e.key === 'Tab' || (e.key === 'Enter' && ac.moved)) { e.preventDefault(); acceptAc(ac.i); return }
      if (e.key === 'Escape') { e.preventDefault(); closeAc(); return }
    }
    if (e.key === 'Escape' && pop) { e.preventDefault(); closePop() }
    // Alt+arrow on a chord (or the lyric character it belongs to): one character left or right.
    // On a bar line: the next bar place (Alt+Shift: a letter), the chords stay. On a header: Alt+↑/↓ a line.
    if (e.altKey && !e.ctrlKey && !e.metaKey && !ta.readOnly) {
      const lr = e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowRight' ? 1 : 0, ud = e.key === 'ArrowUp' ? -1 : e.key === 'ArrowDown' ? 1 : 0;
      if (lr && ((!e.shiftKey && nudge(lr)) || nudgeBar(lr as 1 | -1, e.shiftKey ? 'char' : 'syl'))) e.preventDefault();
      else if (ud && !e.shiftKey && nudgeHead(ud as 1 | -1)) e.preventDefault();
    }
  });
  document.addEventListener('selectionchange', () => { if (document.activeElement === ta) caretMoved() });
  ta.addEventListener('blur', () => setHot('caret', null));
  // Esc while dragging: nothing changes (the click that ends it does nothing either).
  addEventListener('keydown', e => {
    if (e.key !== 'Escape' || !drag) return;
    const on = drag.on || drag.armed, mouse = !drag.touch;
    dragReset();
    if (on) { if (mouse) dragged = true; else eatUntil = Date.now() + 500; e.preventDefault(); e.stopPropagation() }
  }, true);
  ta.addEventListener('pointerdown', touchStart);
  ta.addEventListener('pointermove', touchMove);
  ta.addEventListener('pointerup', touchEnd);
  ta.addEventListener('pointercancel', e => { if (drag?.touch && e.pointerId === drag.pid) dragReset() });
  ta.addEventListener('touchmove', e => { if (drag?.touch && drag.armed) e.preventDefault() }, { passive: false });
  ta.addEventListener('beforeinput', e => followInput(e as InputEvent));
  ta.addEventListener('mousedown', dragStart);
  addEventListener('mousemove', dragMove);
  addEventListener('mouseup', dragEnd);
  ta.addEventListener('mousemove', e => {
    if (e.buttons || toolOn) return;
    const { row, col } = cellAt(e.clientX, e.clientY), c = chordAt(row, col);
    // A chord is a control: show it (click opens the grip panel, drag moves it). So are bars and headers (drag moves them).
    const b = c || ta.readOnly ? -1 : barAt(row, col), hd = !c && b < 0 && !ta.readOnly && headAt(row, col);
    ta.classList.toggle('on-chord', !!c);
    ta.classList.toggle('on-bar', b >= 0);
    ta.classList.toggle('on-head', hd);
    setHot('hover', b >= 0 ? { row, tok: b } : hd ? { row, tok: -1 } : null);
    if (popKind === 'click' || popKind === 'ac') return;
    clearTimeout(hoverT);
    if (b >= 0 || hd) {
      const key = `${row}:${b}`;
      if (popKind === 'hover' && hoverKey === key) return;
      hoverT = window.setTimeout(() => {
        const p = pointOf(row + 1, Math.max(0, col));
        openPop(b >= 0 ? `<b>Maatstreep</b><span class="small">Slepen: verplaatsen, de akkoorden blijven staan. Cursor erop + Alt+←/→: per plek. Rechtsklik: invoegen of weghalen.</span>`
          : `<b>Sectiegrens · ${esc(headName(lineAt(row)))}</b><span class="small">Omhoog of omlaag slepen: de sectie begint een regel eerder of later. Cursor erop + Alt+↑/↓. Klik: meer.</span>`, p.x, p.y + 4, 'hover');
        hoverKey = key;
        if (!localStorage.getItem('akkoord.hint.bars')) { localStorage.setItem('akkoord.hint.bars', '1'); toast('Tip: maatstrepen en sectiekoppen kun je slepen, net als akkoorden. Esc breekt af, Ctrl+Z maakt ongedaan.', 7000) }
      }, 280);
      return;
    }
    if (!c) { if (popKind === 'hover') closePop(); return }
    if (popKind === 'hover' && active === c.sym) return;
    hoverT = window.setTimeout(() => chordPop(c.sym, row, c.col, 'hover'), 280);
  });
  ta.addEventListener('mouseleave', () => { clearTimeout(hoverT); ta.classList.remove('on-chord', 'on-bar', 'on-head'); setHot('hover', null); if (popKind === 'hover') closePop() });
  ta.addEventListener('click', e => {
    if (toolOn) {
      // A tool names the spot: a drag over lines selects them, a tap takes the row under the finger.
      const sel = selectedRows();
      if (sel) hooks.toolTap?.(sel[0], sel[1] - sel[0] > 1 ? sel[1] : undefined);
      else hooks.toolTap?.(cellAt(e.clientX, e.clientY).row);
      return;
    }
    if (dragged || Date.now() < eatUntil) { dragged = false; return }
    if (ta.selectionStart !== ta.selectionEnd) return;
    const { row, col } = cellAt(e.clientX, e.clientY);
    if ((folds.paint(row) || col<=2) && folds.toggle(row)) { closePop(); return }
    const c = chordAt(row, col);
    if (c) { closePop(); hooks.pick(c.sym, secOf(row), false); return } // straight to the grip panel
    if (kinds[row]?.kind === 'header' && col < lineAt(row).trimEnd().length) { closePop(); if (!hooks.sectionMenu?.(row, () => sectionRect(row))) headerPop(row); return }
    if (kinds[row]?.kind === 'tab' && !ta.readOnly) { tabPop(row); return }
    if (popKind) closePop();
  });
  // Right click on a chord over a lyric: move, rename, remove, Uitlijnen (songs.ts builds the menu), insert a bar.
  // On a bar: move or remove it; on a header: start a line earlier or later; on an empty spot of a chord line: a bar there.
  ta.addEventListener('contextmenu', e => {
    if (ta.selectionStart !== ta.selectionEnd) return; // the native menu owns a selection
    // A finger held on a chord, bar or header picks it up; its release opens the menu (sheetdrag.ts does the same).
    if (Date.now() < touchMenuUntil && drag?.touch) { e.preventDefault(); return }
    closePop();
    if (menuAt(e.clientX, e.clientY)) e.preventDefault();
  });
  ta.addEventListener('blur', () => setTimeout(() => { if (popKind === 'ac' || popKind === 'hover') closePop() }, 150));
  document.addEventListener('mousedown', e => { if (pop && !pop.contains(e.target as Node) && e.target !== ta) closePop() });
  addEventListener('resize', measure);
}
export const closeEditorPop = closePop;
/** Replace the text with next as one edit (undoable while the editor has focus; saved like typing). */
export function applySource(next: string) {
  if (!ta || ta.value === next) return;
  const d = diffSpan(ta.value, next);
  replaceRange(d.from, d.to, d.text, d.from + d.text.length);
}
/** A change of kanttekeningen only, also while the editor is paused for my own key or
 *  capo view: it never touches chords or words, so it stays the band's text (DESIGN §4). */
export function applyNotes(next: string) {
  if (!ta) return;
  const ro = ta.readOnly;
  ta.readOnly = false;
  try { applySource(next) } finally { ta.readOnly = ro }
}
