// The song text editor: still a plain textarea (the text is the source of
// truth), with a highlighted copy behind it, chord/section popovers on hover
// and click, chord autocomplete, and a small toolbar of helpers.

import { lineKinds, sectionAt, headerName, fmtClock, FIELDS, type LineKind } from '../song/parse.ts';
import { stampHeader, unstampHeader } from '../song/timeline.ts';
import { transportTime } from './follow.ts';
import { tokenize } from '../song/chord.ts';
import { transposeTabLines } from '../song/tabs.ts';
import { tabOptions, pairRows, transposeRows } from '../song/edit.ts';
import { moveChord, followEdit, editPair } from '../song/anchor.ts';
import { diffSpan } from '../song/realign.ts';
import { $, esc, placePopup } from './core.ts';
import { icon } from './icons.ts';

export interface EditorHooks {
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
  /** Right click on a chord over a lyric (row of its chord line, token index): show a menu. */
  chordMenu?(row: number, tok: number, x: number, y: number): void;
  /** "+ Sectie" → "Uit collectie…": a chord-only section from a collectie (reeks.ts). */
  fromCollectie?(): void;
}

const QUALS = ['', 'm', '7', 'm7', 'maj7', 'sus4', 'sus2', 'add9', '6', 'm6', '9', 'dim', 'aug', '5', '7sus4', 'm7b5'];
const SECTIONS = ['Intro', 'Couplet', 'Pre-refrein', 'Refrein', 'Brug', 'Solo', 'Tussenspel', 'Outro'];

let ta: HTMLTextAreaElement, hl: HTMLElement, hooks: EditorHooks;
let kinds: LineKind[] = [];
let pairs = new Set<number>(); // rows of chord lines that sit over a lyric (anchor.ts)
const LS_FOLLOW = 'akkoord.ed.follow';
let follow = localStorage.getItem(LS_FOLLOW) !== '0'; // drift protection: chords follow lyric edits
let active = ''; // chord highlighted everywhere (hovered or clicked)
let pop: HTMLElement | null = null, popKind: '' | 'hover' | 'click' | 'ac' = '';
let ac: { items: string[]; i: number; moved: boolean; from: number; to: number } | null = null;
let hoverT = 0;

// ---------- highlight ----------
export function highlight() {
  if (!ta) return;
  const lines = ta.value.split('\n');
  kinds = lineKinds(ta.value);
  pairs = pairRows(ta.value);
  hl.innerHTML = lines.map((l, i) => pairs.has(i - 1) ? lyricHtml(l, lines[i - 1]) : lineHtml(l, kinds[i] ?? { kind: 'text' })).join('\n') + '\n ';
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
function lineHtml(l: string, k: LineKind): string {
  switch (k.kind) {
    case 'header': return `<span class="h-s">${esc(l)}</span>`;
    case 'tab': return `<span class="h-t">${esc(l)}</span>`;
    case 'note': return `<span class="h-n">${esc(l)}</span>`;
    case 'grip': return `<span class="h-g">${esc(l)}</span>`;
    case 'link': return `<span class="h-k">${esc(l)}</span>`;
    case 'kv': {
      const c = l.indexOf(':') + 1;
      return `<span class="h-k${k.known ? '' : ' h-x'}">${esc(l.slice(0, c))}</span><span class="h-v">${esc(l.slice(c))}</span>`;
    }
    case 'chord': {
      let out = '', at = 0;
      for (const t of tokenize(l)) {
        out += esc(l.slice(at, t.col));
        out += t.chord ? `<span class="h-c${t.text.replace(/^\|+|\|+$/g, '') === active ? ' h-on' : ''}">${esc(t.text)}</span>` : esc(t.text);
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
  return { row: Math.floor((y - r.top - padT + ta.scrollTop) / lh), col: Math.floor((x - r.left - padL + ta.scrollLeft) / cw) };
}
function pointOf(row: number, col: number) {
  const r = ta.getBoundingClientRect();
  return { x: r.left + padL + col * cw - ta.scrollLeft, y: r.top + padT + row * lh - ta.scrollTop };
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
function closePop() { pop?.remove(); pop = null; popKind = ''; ac = null; if (active) { active = ''; highlight() } }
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
  openPop(`<b>${esc(sym)}${sec ? ` <span class="small">· ${esc(sec)}</span>` : ''}</b>` + (g ? g.svg + `<span class="small">${esc(g.label)}</span>` : '<span class="small">Onbekend akkoord</span>') +
    '<span class="small">Klik om de greep te kiezen</span>',
    p.x, p.y + 4, kind);
}
function headerPop(row: number) {
  const { name, times } = headerName((/\[([^\]]+)\]/.exec(lineAt(row)) ?? [])[1] ?? '');
  const p = pointOf(row + 1, 0), t = transportTime();
  // Start times while playing along: [Refrein @1:02], or @… @… for each repeat.
  const now = t === null ? '' : fmtClock(t);
  const timeRow = `<div class="row">` + (t === null
    ? `<button disabled data-tip="Start eerst Meespelen (opname, bestand of metronoom)">${icon('flag')} Tijd vastleggen</button>`
    : `<button data-a="stamp" data-row="${row}" data-tip="Deze sectie begint op ${now} in de opname">${icon('flag')} Tijd vastleggen (${now})</button>` +
      (times.length ? `<button data-a="stampRep" data-row="${row}" data-tip="De sectie komt nog eens (Volgorde:) en begint dan op ${now}">Herhaling op ${now}</button>` : '')) +
    (times.length ? `<button data-a="unstamp" data-row="${row}" data-tip="Tijden van deze sectie weghalen">Tijden wissen</button>` : '') + `</div>`;
  openPop(`<b>[${esc(name)}]${times.length ? ` <span class="small">${times.map(fmtClock).join(' · ')}</span>` : ''}</b>${timeRow}<div class="row">
    <button data-a="secGrips" data-sec="${esc(name)}" data-tip="Welke grepen deze sectie gebruikt, en waar ze afwijken">Grepen van deze sectie</button>
    <button data-a="dup" data-row="${row}" data-tip="Kopie van de hele sectie eronder">Dupliceren</button>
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
  if (a === 'stamp' || a === 'stampRep' || a === 'unstamp') { stampRow(+b.dataset.row!, a); closePop() }
  if (a === 'field') { insertField(b.dataset.k!); closePop() }
}

// ---------- edits (through the undo stack where possible) ----------
function replaceRange(from: number, to: number, text: string, caret = from + text.length) {
  ta.focus(); ta.setSelectionRange(from, to);
  // execCommand types into whatever has focus: only use it when the textarea really has it (it may be hidden).
  if (document.activeElement !== ta || !document.execCommand?.('insertText', false, text)) { // fallback: no native undo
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
  const lines = ta.value.split('\n'), i = lines.findIndex(l => /^[\p{L} ]+:\s*/u.test(l) && l.replace(/^[^:]+:\s*/, '').trim() === value);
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
function transposeSel(d: number) {
  let { selectionStart: a, selectionEnd: b } = ta;
  if (a === b) { a = 0; b = ta.value.length }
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

// Dragging a chord in the editor (mouse): it snaps to columns; a click without moving is a click.
let drag: { row: number; tok: number; x0: number; col0: number; to: number; ghost: HTMLElement | null } | null = null;
let dragged = false;
function dragStart(e: MouseEvent) {
  if (e.button !== 0 || e.detail > 1 || e.shiftKey || e.altKey || e.metaKey || e.ctrlKey || ta.readOnly) return;
  const { row, col } = cellAt(e.clientX, e.clientY);
  if (!pairs.has(row)) return;
  const toks = tokenize(lineAt(row)), tok = toks.findIndex(t => t.chord && col >= t.col && col < t.col + t.text.length);
  if (tok < 0) return;
  e.preventDefault(); ta.focus();
  drag = { row, tok, x0: e.clientX, col0: toks[tok].col, to: toks[tok].col, ghost: null };
  dragged = false;
}
function dragMove(e: MouseEvent) {
  if (!drag) return;
  const to = Math.max(0, drag.col0 + Math.round((e.clientX - drag.x0) / cw));
  if (to === drag.to && drag.ghost) return;
  drag.to = to;
  if (to === drag.col0 && !drag.ghost) return;
  if (!drag.ghost) {
    closePop();
    drag.ghost = document.createElement('div'); drag.ghost.className = 'ed-ghost';
    drag.ghost.textContent = tokenize(lineAt(drag.row))[drag.tok].text;
    drag.ghost.style.font = getComputedStyle(ta).font;
    document.body.append(drag.ghost); document.body.classList.add('ed-dragging');
  }
  const pt = pointOf(drag.row, to);
  Object.assign(drag.ghost.style, { left: pt.x + 'px', top: pt.y + 'px', height: 2 * lh + 'px', lineHeight: lh + 'px' });
}
function dragEnd(e: MouseEvent) {
  if (!drag) return;
  const d = drag; drag = null;
  d.ghost?.remove(); document.body.classList.remove('ed-dragging');
  if (d.ghost && d.to !== d.col0) { dragged = true; moveChordAt(d.row, d.tok, d.to); return }
  // A click: put the caret where it was clicked; the click handler opens the chord.
  const { row, col } = cellAt(e.clientX, e.clientY), lines = ta.value.split('\n');
  const pos = lines.slice(0, row).reduce((a, l) => a + l.length + 1, 0) + Math.min(col, (lines[row] ?? '').length);
  ta.setSelectionRange(pos, pos);
}

/** Set, add or clear the start time(s) on a [Section] header line. */
function stampRow(row: number, how: 'stamp' | 'stampRep' | 'unstamp') {
  const line = lineAt(row), t = transportTime();
  const next = how === 'unstamp' ? unstampHeader(line) : t === null ? line : stampHeader(line, t, how === 'stamp' ? 0 : headerName((/\[([^\]]+)\]/.exec(line) ?? [])[1] ?? '').times.length);
  if (next === line) return;
  const from = ta.value.split('\n').slice(0, row).join('\n').length + (row ? 1 : 0);
  replaceRange(from, from + line.length, next, from + next.length);
}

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
  openPop(`<b>Velden bovenaan</b><span class="small">Klik om toe te voegen. Nederlandse en Engelse namen werken allebei.</span><div class="plist">` +
    FIELDS.map(f => `<button data-a="field" data-k="${f.key}"><b>${esc(f.label)}${f.names.some(n => have.has(n)) ? ' ' + icon('check', 'staat er al') : ''}</b><span class="small">${esc(f.hint)} Bv. <code>${esc(f.example)}</code></span></button>`).join('') + `</div>`,
    x, y, 'click').classList.add('wide');
}

// ---------- wiring ----------
export function initEditor(h: EditorHooks) {
  hooks = h; ta = $('src') as HTMLTextAreaElement; hl = $('srcHl');
  measure(); document.fonts?.ready.then(measure);
  $('edTools').innerHTML =
    `<select id="edSec" data-tip="Nieuwe sectie op de regel van de cursor" aria-label="Sectie invoegen"><option value="">+ Sectie</option>${SECTIONS.map(s => `<option>${s}</option>`).join('')}${h.fromCollectie ? '<option value="@coll">Uit collectie…</option>' : ''}</select>` +
    `<button id="edNote" data-tip="Een potloodnotitie op de regel van de cursor: ‘allemaal stil’, ‘phaser aan’, ‘opbouwen’… Staat op het blad, nooit openbaar.">${icon('pencil')} Notitie</button>` +
    `<button id="edField" data-tip="Titel, toonsoort, stemming, notities, link… bovenaan het liedje">${icon('plus')} Veld</button>` +
    `<button id="edFollow" aria-pressed="${follow}" data-tip="Akkoorden volgen de tekst: typ of wis je iets in een tekstregel, dan schuiven de akkoorden erboven mee en blijven ze op hun lettergreep. Een akkoord verplaatsen: slepen, of Alt+pijltje.">${icon('link')} Volgen</button>` +
    `<span class="sp"></span><button id="edDn" data-tip="Selecteer regels en zet de akkoorden een halve toon lager (zonder selectie: alles)">−½</button><button id="edUp" data-tip="Selecteer regels en zet de akkoorden een halve toon hoger (zonder selectie: alles)">+½</button>` +
    `<button id="edHelp" aria-label="Hoe schrijf je een liedje?" data-tip="Hoe schrijf je een liedje?">?</button>` +
    `<button id="edMore" aria-label="Meer tekstgereedschap" aria-expanded="false">${icon('dots')}</button>`;
  $('edSec').onchange = e => { const s = e.target as HTMLSelectElement; if (s.value === '@coll') hooks.fromCollectie?.(); else if (s.value) insertSection(s.value); s.value = '' };
  $('edFollow').onmousedown = e => e.preventDefault();
  $('edFollow').onclick = () => { follow = !follow; localStorage.setItem(LS_FOLLOW, follow ? '1' : '0'); $('edFollow').setAttribute('aria-pressed', String(follow)) };
  $('edNote').onmousedown = e => e.preventDefault();
  $('edNote').onclick = () => insertNote();
  $('edField').onclick = e => { const r = (e.target as HTMLElement).getBoundingClientRect(); fieldsHelp(r.left, r.bottom + 4) };
  $('edDn').onmousedown = $('edUp').onmousedown = e => e.preventDefault();
  $('edDn').onclick = () => transposeSel(-1);
  $('edUp').onclick = () => transposeSel(1);
  $('edHelp').onclick = e => {
    const r = (e.target as HTMLElement).getBoundingClientRect();
    openPop(`<b>Zo schrijf je een liedje</b><span class="small">Bovenaan velden (<code>Titel: …</code>). Dan secties tussen haken: <code>[Refrein]</code>. Akkoorden op een eigen regel, precies boven de lettergreep. Greep vastleggen in de tekst: <code>F  133211</code> bovenaan. Tabregels (<code>e|--3--</code>) mogen ook. Notities voor de band: een regel met <code>&gt; allemaal stil</code>.</span><span class="small">Klik op een akkoord voor zijn greep, op een [sectie] voor dupliceren en verplaatsen. Typ een akkoord en kies met Tab.</span><span class="small">Een streepje in de tekst wijst de lettergreep van elk akkoord aan. Akkoord verschuiven: slepen (ook op het blad), of Alt+pijltje. Met Volgen aan schuiven akkoorden mee als je de tekst eronder aanpast.</span>`, r.left - 180, r.bottom + 4, 'click');
  };
  $('edWarn').addEventListener('click', e => { if ((e.target as HTMLElement).closest('[data-a=fields]')) { const r = $('edWarn').getBoundingClientRect(); fieldsHelp(r.left + 10, r.top - 8) } });

  ta.addEventListener('scroll', () => { hl.scrollTop = ta.scrollTop; hl.scrollLeft = ta.scrollLeft; if (popKind === 'hover') closePop() });
  ta.addEventListener('input', () => { if (popKind !== 'ac') closePop(); highlight(); suggest() });
  ta.addEventListener('keydown', e => {
    if (ac && pop && popKind === 'ac') {
      const n = ac.items.length;
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); ac.i = (ac.i + (e.key === 'ArrowDown' ? 1 : n - 1)) % n; ac.moved = true; pop.querySelectorAll('.acl button').forEach((b, i) => b.classList.toggle('on', i === ac!.i)); return }
      if (e.key === 'Tab' || (e.key === 'Enter' && ac.moved)) { e.preventDefault(); acceptAc(ac.i); return }
      if (e.key === 'Escape') { e.preventDefault(); closeAc(); return }
    }
    if (e.key === 'Escape' && pop) { e.preventDefault(); closePop() }
    // Alt+arrow on a chord (or the lyric character it belongs to): one character left or right.
    if (e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey && (e.key === 'ArrowLeft' || e.key === 'ArrowRight') && !ta.readOnly && nudge(e.key === 'ArrowLeft' ? -1 : 1)) e.preventDefault();
  });
  ta.addEventListener('beforeinput', e => followInput(e as InputEvent));
  ta.addEventListener('mousedown', dragStart);
  addEventListener('mousemove', dragMove);
  addEventListener('mouseup', dragEnd);
  ta.addEventListener('mousemove', e => {
    if (e.buttons) return;
    const { row, col } = cellAt(e.clientX, e.clientY), c = chordAt(row, col);
    // A chord is a control: show it (click opens the grip panel, drag moves it).
    ta.classList.toggle('on-chord', !!c);
    if (popKind === 'click' || popKind === 'ac') return;
    clearTimeout(hoverT);
    if (!c) { if (popKind === 'hover') closePop(); return }
    if (popKind === 'hover' && active === c.sym) return;
    hoverT = window.setTimeout(() => chordPop(c.sym, row, c.col, 'hover'), 280);
  });
  ta.addEventListener('mouseleave', () => { clearTimeout(hoverT); ta.classList.remove('on-chord'); if (popKind === 'hover') closePop() });
  ta.addEventListener('click', e => {
    if (dragged) { dragged = false; return }
    if (ta.selectionStart !== ta.selectionEnd) return;
    const { row, col } = cellAt(e.clientX, e.clientY);
    const c = chordAt(row, col);
    if (c) { closePop(); hooks.pick(c.sym, secOf(row), false); return } // straight to the grip panel
    if (kinds[row]?.kind === 'header' && col < lineAt(row).trimEnd().length) { headerPop(row); return }
    if (popKind) closePop();
  });
  // Right click on a chord over a lyric: move, rename, remove, Uitlijnen (songs.ts builds the menu).
  ta.addEventListener('contextmenu', e => {
    const { row, col } = cellAt(e.clientX, e.clientY);
    const tok = pairs.has(row) ? tokenize(lineAt(row)).findIndex(t => t.chord && col >= t.col && col < t.col + t.text.length) : -1;
    if (tok < 0 || !hooks.chordMenu) return;
    e.preventDefault(); closePop(); hooks.chordMenu(row, tok, e.clientX, e.clientY);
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
