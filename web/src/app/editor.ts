import { t as uiText, uiAttribute, uiTable } from './i18n.ts';
// The song text editor: still a plain textarea (the text is the source of
// truth), with a highlighted copy behind it, chord/section popovers on hover
// and click, chord autocomplete, and a small toolbar of helpers.

import { songHelp } from './songpanels.ts';
import { cueLints, type CueLint } from '../song/cues.ts';
import { lineKinds, sectionAt, FIELDS, linkParts, parseSong, tabPrefix, tabRows, type LineKind } from '../song/parse.ts';
import { splitSystems } from '../song/staff.ts';
import { namesFor } from '../song/tabgrid.ts';
import { parseTuning } from '../music/tuning.ts';
import { labelStaves, unlabelledStaves } from '../song/partedit.ts';
import { capital, LEGACY_SHARED_PART } from '../song/lanes.ts';
import { storedInstrument } from './instpick.ts';
import { meets } from '../music/instruments.ts';
import { changeFret, placeTab, tabTargets, usesNotes } from '../song/tabcard.ts';
import { hookKeyboard } from './keyboard.ts';
import { folding } from './lanefold.ts';
import { openTabEditor } from './tabedit.ts';
import { tokenize, isBarMark } from '../song/chord.ts';
import { pairRows, tabOptions } from '../song/edit.ts';
import { laneToBand, laneToView, savedLines, type LaneView } from '../song/ownpitch.ts';
import { moveChord, followEdit, editPair } from '../song/anchor.ts';
import { diffSpan } from '../song/realign.ts';
import { aroundHead, movableHeads, freeCol, moveBarAt, moveBoundary, snapBar, stepBarAt, type Unit } from '../song/bars.ts';
import { $, esc, placePopup, ctxMenu, toast, playing, menu, overlay, type CtxItem } from './core.ts';
import { icon } from './icons.ts';
import { dividerItems, dividerCss, headName, type DivAt } from './sheetdrag.ts';
import { t } from './i18n.ts';
import { verb } from './touch.ts';
import { attachText, textChanged, type RemarkCtx } from './remarkmarks.ts';

export interface EditorHooks {
  parts(): {mine:string[];names:string[]};
  /** Jouw partij (G25 B9): the name my lane carries ('' when no part is known) and the sheet to choose one. */
  ownPart?(): {name:string; open:()=>void} | null;
  /** The pitch the sheet shows when it is not the band's text (S92): a written key or my transposition.
   *  The tab editor shows and takes lines in it; the band's text stays in concert pitch. Null: as written. */
  laneView?(): {view:LaneView; note:string} | null;
  partsReady(): Promise<boolean>;
  tabEdit(next:string): void;
  tabGrip(sym:string, section:string): (number | null)[] | null;
  /** Diagram SVG and a short label for a chord as resolved in a section. */
  grip(sym: string, section: string | null): { svg: string; label: string } | null;
  /** Open the grip picker for a chord; force = only this section. */
  pick(sym: string, section: string | null, force: boolean): void;
  /** Chord symbols used in the song, for autocomplete. */
  chords(): string[];
  /** Song warnings to show under the editor. */
  warnings(): string[];
  /** Part cues (M46): the singers in this song's Bezetting by name, for Aanwijzing → Zang. */
  cueSingers?(): string[];
  /** The band's members by name ([] while unknown): a cue naming nobody of them is pointed out. */
  bandNames?(): string[];
  /** "Vervang in alle liedjes": name someone else instead of `name` in every cue of the band's songs. */
  renameCue?(name: string, anchor: HTMLElement): void;
  /** Right click on a chord over a lyric (row of its chord line, token index): show a menu, with `extra` items (insert a bar). */
  chordMenu?(row: number, tok: number, x: number, y: number, extra: CtxItem[]): void;
  /** "+ Sectie" → "Uit collectie…": a chord-only section from a collectie (reeks.ts). */
  fromCollectie?(): void;
  /** A tool of the Gereedschap is active and a row (or the rows [row, end)) was tapped. */
  toolTap?(row: number, end?: number): void;
  /** A click on a section header: open the section panel (UX §4ai) clear of `rect`, the section's rows on screen. Returns whether the gesture was handled. */
  metadata(): void;
  /** The song as a surface for opmerkingen (G25 B6): the same pen marks drawn in the text; null: none here. */
  remarks?(): RemarkCtx | null;
  sectionMenu(row: number, rect: () => DOMRect | null): boolean;
}

const QUALS = ['', 'm', '7', 'm7', 'maj7', 'sus4', 'sus2', 'add9', '6', 'm6', '9', 'dim', 'aug', '5', '7sus4', 'm7b5'];
const SECTIONS = uiTable(() => (['Intro', uiText('landing.verse'), 'Pre-refrein', uiText('landing.chorus'), 'Brug', 'Solo', 'Tussenspel', 'Outro']));

let ta: HTMLTextAreaElement, hl: HTMLElement, hooks: EditorHooks;
let folds: ReturnType<typeof folding>;
export function refreshFolds() { folds?.redraw() }
let kinds: LineKind[] = [];
let handles = new Set<number>();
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
  highlight();
  // No keyboard on a phone while a tap only names a spot.
  if (on) ta.setAttribute('inputmode', 'none'); else ta.removeAttribute('inputmode');
}
/** The source rows [from, to) of the editor's selection, or null without one. */
export function selectedRows(): [number, number] | null {
  if (!ta || ta.selectionStart === ta.selectionEnd) return null;
  // A line selected through its newline ends before the next row.
  const v = ta.value, a = v.slice(0, ta.selectionStart).split('\n').length - 1;
  return [a, v.slice(0, ta.selectionEnd - 1).split('\n').length];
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
  handles = movableHeads(kinds, pairs);
  const changed = (l: string, i: number) => !!diffBase && diffBase[i] !== l && kinds[i]?.kind !== 'chord';
  hl.innerHTML = lines.map((l, i) => {
    const folded = folds?.paint(i);
    if(folded!==null&&folded!==undefined)return folded||null;
    const h = pairs.has(i - 1) ? lyricHtml(l, lines[i - 1]) : lineHtml(l, kinds[i] ?? { kind: 'text' }, i);
    return changed(l, i) ? `<span class="h-dif">${h}</span>` : h;
  }).filter(l=>l!==null).map(l=>`<span class="h-line">${l || '&#8203;'}</span>`).join('\n') + '\n ';
  hl.scrollTop = ta.scrollTop; hl.scrollLeft = ta.scrollLeft;
  alignFoldButtons();
  textChanged();
  const w = hooks.warnings(), cl = cueHints(lines);
  $('edWarn').hidden = !w.length && !cl.length;
  $('edWarn').innerHTML = [w.map(x => `${icon('warn')} ${esc(x)}`).join('<br>') + (w.some(x => /Onbekend veld/.test(x)) ? ` <button data-a="fields">${uiText('uiLiedjes.welkeVelden')}</button>` : ''),
    ...cl.map(c => `<span class="edCue">${icon('info')}${c.kind === 'marker'
      ? `<span>${esc(uiText('cues.lintMarker', { line: lines[c.row].trim() }))}</span><button type="button" class="sm" data-a="cuefix" data-row="${c.row}">${uiText('cues.makeCue')}</button>`
      : `<span>${esc(uiText('cues.lintName', { name: c.name ?? '' }))}</span>${hooks.renameCue && !ta.readOnly ? `<button type="button" class="sm" data-a="cuename" data-name="${esc(c.name ?? '')}">${uiText('cues.renameAll')}</button>` : ''}`}</span>`)].filter(Boolean).join(''); // each hint is its own row
}
/** Cue hints (M46): a cue written without '>' and a cue naming nobody in the band, at most a few at a time. */
function cueHints(lines: string[]): CueLint[] {
  if (!lines.some(l => l.includes(':'))) return [];
  const laneRows = new Set(parseSong(ta.value, hooks.parts().names).sections.flatMap(s => s.lanes ?? []).map(l => l.row));
  const seen = new Set<string>();
  return cueLints(ta.value, laneRows, hooks.bandNames?.() ?? []).filter(c => c.kind === 'marker' || !seen.has(c.name!.toLowerCase()) && !!seen.add(c.name!.toLowerCase())).slice(0, 4);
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
    case 'header': return `<span class="h-s${hotCls(row, -1)}">${esc(l)}${handles.has(row) && !ta.readOnly && !toolOn ? '<i class="h-boundary"></i>' : ''}</span>`;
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
// The source and its highlight layer both wrap. A wide viewport can
// still have a narrow editor next to the preview. Keep the monospace
// fast path only if the painted rows fit on their logical lines.
function wraps() {
  const first = hl.firstElementChild, last = hl.lastElementChild;
  return !!first && !!last && last.getBoundingClientRect().bottom - first.getBoundingClientRect().top > lh * (hl.childElementCount + .25);
}
function glyph(line: Element, col: number) {
  const walk = document.createTreeWalker(line, NodeFilter.SHOW_TEXT);
  const range = document.createRange();
  for (let node = walk.nextNode(); node; node = walk.nextNode()) {
    const n = node.textContent!.length;
    if (col < n) {
      range.setStart(node, Math.max(0, col));
      range.setEnd(node, Math.max(0, col) + 1);
      return range.getBoundingClientRect();
    }
    col -= n;
  }
  return null;
}
function alignFoldButtons() {
  if (!ta || !hl) return;
  const buttons = ta.parentElement!.querySelectorAll<HTMLElement>('[data-staff]');
  if (!buttons.length) return;
  const top = hl.getBoundingClientRect().top + padT - hl.scrollTop;
  const wrapped = wraps();
  for (const b of buttons) {
    const at = folds.screenRow(Number(b.dataset.staff)), line = hl.children[at];
    b.style.top = (wrapped && line ? line.getBoundingClientRect().top - top : at * lh) + 'px';
  }
}
function cellAt(x: number, y: number) {
  if (wraps() && hl.children.length) {
    const lines = hl.children;
    let lo = 0, hi = lines.length - 1;
    while (lo < hi) {
      const m = (lo + hi) >> 1;
      if (lines[m].getBoundingClientRect().bottom < y) lo = m + 1;
      else hi = m;
    }
    const row = folds.sourceRow(lo), line = lines[lo];
    lo = 0; hi = line.textContent!.length;
    while (lo < hi) {
      const m = (lo + hi) >> 1, box = glyph(line, m);
      if (box && (box.bottom < y || (box.top <= y && box.right <= x))) lo = m + 1;
      else hi = m;
    }
    return { row, col: lo };
  }
  const r = ta.getBoundingClientRect();
  return { row: folds.sourceRow(Math.floor((y - r.top - padT + ta.scrollTop) / lh)), col: Math.floor((x - r.left - padL + ta.scrollLeft) / cw) };
}
function pointOf(row: number, col: number) {
  const r = ta.getBoundingClientRect();
  if (wraps()) {
    const line = hl.children[folds.screenRow(row)];
    if (!line) return { x:r.left+padL, y:(hl.lastElementChild?.getBoundingClientRect().bottom ?? r.top) };
    const box = glyph(line,col);
    if (box) return { x:box.left, y:box.top };
    const last = glyph(line,line.textContent!.length-1) ?? line.getBoundingClientRect();
    return { x:last.right, y:last.top };
  }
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
  openPop(`<b>${esc(sym)}${sec ? ` <span class="small">· ${esc(sec)}</span>` : ''}</b>` + (g ? g.svg + `<span class="small">${esc(g.label)}</span>` : `<span class="small">${uiText('learn.noGrip')}</span>`) +
    `<button data-a="pick" data-sym="${esc(sym)}" data-sec="${esc(sec)}">${g?uiText('uiLiedjes.greepKiezen'):uiText('uiLiedjes.greepMaken')}</button>`,
    p.x, p.y + 4, kind);
}
function onPopClick(e: MouseEvent) {
  const b = (e.target as HTMLElement).closest<HTMLElement>('[data-a],[data-ac]');
  if (!b) return;
  if (b.dataset.ac !== undefined) { acceptAc(+b.dataset.ac); return }
  const a = b.dataset.a;
  if (a === 'pick') { closePop(); hooks.pick(b.dataset.sym!, b.dataset.sec||null, false) }
  if (a === 'pickSec') { closePop(); hooks.pick(b.dataset.sym!, b.dataset.sec!, true) }
  if (a === 'field') { insertField(b.dataset.k!); closePop() }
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
/** Put the caret at (row, col) of the text and bring that line into view, a third from the top
 *  when coming from Akkoord/Regel aanpassen on the sheet. */
export function caretAt(row: number, col = 0) {
  const lines = ta.value.split('\n');
  row = Math.max(0, Math.min(row, lines.length - 1));
  const pos = offsetOf(row) + Math.max(0, Math.min(col, lines[row].length));
  ta.focus({ preventScroll: true });
  ta.setSelectionRange(pos, pos);
  hl.scrollTop = ta.scrollTop;
  ta.scrollTop = Math.max(0, ta.scrollTop + pointOf(row,col).y - ta.getBoundingClientRect().top - ta.clientHeight / 3);
  ta.scrollLeft = 0;
}
function tabContext() {
  const base = ta.value, choices = hooks.parts(), inst = playing().inst;
  const mine = [...choices.mine];
  if (inst) {
    const picked = mine.findIndex(p=>meets(inst.word,p));
    if (picked > 0) mine.unshift(...mine.splice(picked,1));
    else if (picked < 0 && !mine.length) mine.push(inst.part ?? inst.word);
  }
  const parts = {...choices,mine};
  const parsed = parseSong(base, parts.names), { time, tuning } = parsed.meta;
  const names = namesFor(inst?.strings && inst.id !== 'guitar' ? inst.strings :
    tuning ? parseTuning(tuning).midi : [40,45,50,55,59,64]);
  const apply = (next: string) => {
    if (ta.value !== base) { toast(t('tabsheet.textChanged')); return }
    hooks.tabEdit(next);
    folds.redraw();
  };
  // Invoeren zoals je leest (S92): in a written key or my own transposition the
  // editor speaks the sheet's pitch, and what is typed goes back in concert pitch.
  const pitch = hooks.laneView?.() ?? null, opts = tabOptions(base);
  return {base,parts,parsed,time,names,apply,pitch,opts};
}

/** The sheet can address a single fret. Change its digits only, keeping
 * hand spacing, other systems, labels and annotations exactly as typed. */
export function editTabAt(row: number, column?: number): boolean {
  if (ta.readOnly) return false;
  const { base, parts, parsed, time, names, apply, pitch: viewPitch, opts } = tabContext();
  const lines = base.split('\n'), line = lines[row];
  const lane = parsed.sections.flatMap(s=>s.lanes??[]).find(l=>row>=l.row&&row<l.end);
  const st = staffAt(row) ?? (lane && row > lane.row && usesNotes(lane.part) && /^\s*\|/.test(line)
    ? {from:row,to:row+1,chord:null,kinds:[1]} : null);
  if (!st) return false;
  const value = column !== undefined && /^\d{1,2}/.exec(line.slice(column))?.[0];
  if (column !== undefined && !value) return false;
  closePop();
  // A single fret keeps the band's digits; a whole lane opens in the sheet's pitch (S92).
  const pitch = column === undefined ? viewPitch : null;
  const band = [...(st.chord !== null ? [lines[st.chord]] : []), ...lines.slice(st.from, st.to)];
  const shown = pitch ? laneToView(band, pitch.view, opts) : band;
  openTabEditor({
    parts, part:lane?.part??'', time, names:lane?.strings ?? names, ...(pitch ? {note:pitch.note} : {}),
    lines:st.chord !== null ? shown.slice(1) : shown, kinds:st.kinds, chord:st.chord !== null ? shown[0] : null,
    fret:column !== undefined && value ? {
      value, name:tabPrefix(line).name || lane?.strings?.[row-st.from] || uiText('tabsheet.string'),
      measure:line.slice(0,column).match(/\|+/g)?.length || 1,
    } : undefined,
    done: (out,part) => {
      if (pitch) out = savedLines(out, shown, band, pitch.view, opts);
      if (column !== undefined) {
        lines[row] = changeFret(line,column,out[0]);
        if (lines[row] === line) { toast(uiText('uiLiedjes.geenRuimteVoorDitNummer')); return }
      } else {
        const first = st.chord ?? st.from, from = lane?.row ?? first;
        const label = part ? [part+':'+(lane?.remark?' '+lane.remark:'')] : lane?.remark ? ['> '+lane.remark] : [];
        const prefix = lane ? lines.slice(lane.row+1,first) : [];
        lines.splice(from,st.to-from,...label,...prefix,...out);
      }
      apply(lines.join('\n'));
    },
  });
  return true;
}

/** The chords over each insertion point as the sheet shows them (S92): the preview reads like her sheet. */
function viewTargets<T extends {targets:{chord?:string}[]}>(t: T, pitch: {view:LaneView} | null): T {
  if (!pitch) return t;
  return {...t, targets:t.targets.map(x => x.chord ? {...x, chord:laneToView([x.chord], pitch.view)[0]} : x)};
}
/** All insertion points resolve to a row of the same original source. */
let tabRequest = 0;
export async function insertTab(row = rowColOf(ta.selectionStart).row, paste?:string, part?:string) {
  const request = ++tabRequest, source = ta.value;
  if (!await hooks.partsReady() || request !== tabRequest) return;
  if (source !== ta.value) { toast(uiText('tabsheet.textChanged')); return }
  if (ta.readOnly) { toast(uiText('uiLiedjes.deTekstStaatNuOp')); return }
  closePop();
  const {base,parts,time,names,apply,pitch,opts} = tabContext();
  openTabEditor({
    parts, names, time, lines:[], kinds:[], chord:null, grip:hooks.tabGrip, paste, ...(part ? {part} : {}),
    ...viewTargets(tabTargets(base,row,parts.names), pitch), ...(pitch ? {note:pitch.note} : {}),
    done:(out,part,target) => {
      if (pitch) out = laneToBand(out, pitch.view, opts);
      if (target) apply(placeTab(base,target,part ? [part+':',...out] : out));
    },
  });
}

// ---------- edits (through the undo stack where possible) ----------
let tracked = false;
function replaceRange(from: number, to: number, text: string, caret = from + text.length) {
  // Paused (an old version, another key just for you, or a try-out): no edits from the toolbar either.
  if (ta.readOnly) { toast(uiText('uiLiedjes.deTekstStaatNuOp2'), 5000); return }
  folds.beginEdit();
  try {
    folds.revealRange(from,to);
    ta.focus(); ta.setSelectionRange(from,to);
    // Retain native editing commands when possible. The expanded source
    // history also captures programmatic edits while the sheet is showing.
    if (document.activeElement!==ta || !document.execCommand?.('insertText',false,text)) {
      ta.setRangeText(text,from,to,'end');
      ta.dispatchEvent(new Event('input',{bubbles:true}));
    }
    ta.setSelectionRange(caret,caret);
    tracked=true;
  } finally { folds.endEdit() }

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
  if (name === 'Couplet') { let n = 1; while (used.includes(`${uiText('landing.verse')} ${n}`)) n++; label = `${uiText('landing.verse')} ${n}` }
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
  if (e.defaultPrevented) return;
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
  // The six cells following the heading are the visible drag handle.
  return handles.has(row) && col >= -2 && col < lineAt(row).length + 6;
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
  // Focusing a scrolled editor must not reveal the old caret between
  // pointer-down and release, or the click lands on a different row.
  e.preventDefault(); ta.focus({ preventScroll: true });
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
      d.ghost.querySelector('span')!.textContent = `${d.name} ${uiText('uiLiedjes.begintHier')}`;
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
  else toast(uiText('uiLiedjes.daarPastDeMaatstreepNiet'), 4000);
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
  if (kinds[row]?.kind==='kv'||kinds[row]?.kind==='link') { fieldsHelp(x,y); return true }
  if (kinds[row]?.kind === 'chord') {
    const ch = chordTokAt(row, col);
    if (ch >= 0) {
      const extra = dividerItems(text, { kind: 'chord', row, tok: ch }, edit);
      extra.unshift({label:uiText('uiLiedjes.greepBekijken'),run:()=>chordPop(tokenize(line)[ch].text,row,col,'click')});
      if (pairs.has(row) && hooks.chordMenu) hooks.chordMenu(row, ch, x, y, extra);
      else ctxMenu(x, y, [{ label: tokenize(line)[ch].text }, ...extra]);
      return true;
    }
    const b = barAt(row, col);
    if (b >= 0) { ctxMenu(x, y, dividerItems(text, { kind: 'bar', row, tok: b }, edit)); return true }
    if (col < 0 || col > line.trimEnd().length + 6) return false;
    ctxMenu(x, y, [{ label: uiText('uiLiedjes.maatstreep') }, ...dividerItems(text, { kind: 'spot', row, col }, edit)]);
    return true;
  }
  if (kinds[row]?.kind === 'header' && (col < line.trimEnd().length || headAt(row, col))) {
    return hooks.sectionMenu(row, () => sectionRect(row));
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
  else toast(dir < 0 ? uiText('uiLiedjes.verderNaarLinksKanNiet') : uiText('uiLiedjes.hierIsGeenPlekDe'), 2500);
  return true;
}
function nudgeHead(dir: 1 | -1): boolean {
  const c = caretRowCol();
  if (!c || kinds[c.row]?.kind !== 'header') return false;
  const m = moveBoundary(ta.value, c.row, dir);
  if (m) applyAt(m.text, { head: m.row });
  else toast((aroundHead(ta.value, c.row)?.prevHead ?? -1) < 0 ? uiText('uiLiedjes.deEersteSectieHeeftGeen') : uiText('uiLiedjes.verderKanNietEenSectie'), 2500);
  return true;
}
/** The bar or header under the caret shows its handle (what Alt+arrow moves). */
function caretMoved() {
  const c = document.activeElement === ta ? caretRowCol() : null;
  if (!c) return setHot('caret', null);
  const b = barAt(c.row, c.col, true);
  setHot('caret', b >= 0 ? { row: c.row, tok: b } : kinds[c.row]?.kind === 'header' && (aroundHead(ta.value, c.row)?.prevHead ?? -1) >= 0 ? { row: c.row, tok: -1 } : null);
}

// Sheet edits use the same history as typing, even when the editor was
// hidden or a projection change replaced the native editing buffer.
export const editorHistory = (redo:boolean) => !!folds?.move(redo);
export const editorNative = () => tracked;

function insertNote(marker = '> ') {
  const pos = ta.selectionStart, ls = ta.value.lastIndexOf('\n', pos - 1) + 1;
  // A note goes above the cursor's line (above its chord line, if the cursor is on the lyric).
  const row = rowColOf(ls).row, at = row > 0 && kinds[row - 1]?.kind === 'chord' && kinds[row]?.kind === 'text' ? ta.value.lastIndexOf('\n', ls - 2) + 1 : ls;
  replaceRange(at, at, marker.concat('\n'), at + marker.length);
}
/**
 * Aanwijzing voor … (M46): who a note is for. The band (a plain note), a
 * voice (lead, 2e stem, samen or a singer of this song's Bezetting by name:
 * those lines stand out for whoever sings them) or the keys' sound (the
 * player's own patch shows beside it). Writes the same text a person would type.
 */
function noteItems(): CtxItem[] {
  // The words the parser reads (cues.ts) in the writer's language: Zang/Toetsen in Dutch, Vocals/Keys otherwise.
  const off = ta.readOnly, cue = (text: string) => () => insertNote('> ' + text), voice = uiText('cues.wordVocals') + ': ';
  const names = (hooks.cueSingers?.() ?? []).slice(0, 6);
  return [
    { label: uiText('cues.forBand'), icon: 'pencil', hint: uiText('cues.forBandHint'), off, run: cue('') },
    { label: uiText('cues.forVoice'), icon: 'mic', hint: uiText('cues.forVoiceHint'), off, sub: [
      { label: uiText('cues.lead'), off, run: cue(voice + uiText('cues.wordLead')) },
      { label: uiText('cues.second'), off, run: cue(voice + uiText('cues.wordSecond')) },
      { label: uiText('cues.together'), off, run: cue(voice + uiText('cues.wordTogether')) },
      ...(names.length ? ['-' as const, ...names.map(n => ({ label: n, off, run: cue(voice + n) }))] : []),
    ] },
    { label: uiText('cues.forKeys'), icon: 'sliders', hint: uiText('cues.forKeysHint'), off, run: cue(uiText('cues.wordKeys') + ': ') },
  ];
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
  openPop(`<div class="acl">${items.map((c, i) => `<button data-ac="${i}" class="${i === 0 ? 'on' : ''}">${esc(c)}</button>`).join('')}</div><span class="small">${uiText('uiLiedjes.tabInvullen')}</span>`, p.x, p.y + 2, 'ac');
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
  openPop(`<b>${uiText('uiLiedjes.veldenBovenaan')}</b><span class="small">${verb('click')} ${uiText('uiLiedjes.omToeTeVoegenNederlandse')}</span><div class="plist">` +
    FIELDS.map(f => `<button data-a="field" data-k="${f.key}"><b>${esc(f.label)}${f.names.some(n => have.has(n)) ? ' ' + icon('check', uiText('uiLiedjes.staatErAl')) : ''}</b><span class="small">${esc(f.hint)} Bv. <code>${esc(f.example)}</code></span></button>`).join('') + `</div>`,
    x, y, 'click').classList.add('wide');
}

/** A single review of the unlabelled staves. Never guess guitar from
 * six rows, or write a partial choice into the autosaving source. */
function labelParts() {
  if (ta.readOnly) { toast(uiText('uiLiedjes.deTekstStaatNuOp')); return }
  const base=ta.value, {names}=hooks.parts(), proposals=unlabelledStaves(base,names);
  if (!proposals.length) {toast(uiText('uiLiedjes.erZijnGeenTabsZonder'));return}
  const choices=[...new Set(['Bas','Gitaar','Drums',...names.map(capital)])].filter(c=>c!==LEGACY_SHARED_PART);
  // A blank, trimmed by labelStaves, is the explicit shared choice. The
  // empty value is reserved for a player who has yet to decide.
  const shared=' ';
  const d=document.createElement('dialog');
  d.id='edLabels'; d.className='dlg';
  d.innerHTML=`<h2>${uiText('uiLiedjes.tabsZonderPartijLabelen')}</h2><div class="ovBody">
    ${proposals.map(p=>`<label>${esc(p.section||uiText('uiLiedjes.liedje'))} · ${esc(uiText('tabsheet.line',{n:p.row+1}))}
      <select required><option value="">${uiText('uiLiedjes.kiesEenPartij')}</option>${choices.map(c=>`<option value="${esc(c)}"${c===p.suggested?' selected':''}>${esc(names.includes(c)?c:storedInstrument(c))}</option>`).join('')}<option value="${shared}">${uiText('tabsheet.everyone')}</option></select>
    </label><pre>${esc(p.preview)}</pre>`).join('')}</div>
    <div class="ovFoot"><button class="pri" disabled>${uiText('songKey.use')}</button></div>`;
  const apply=d.querySelector<HTMLButtonElement>('.pri')!;
  const selections=()=>[...d.querySelectorAll('select')].map(e=>e.value);
  const review=()=>{
    const choices=selections();
    apply.disabled=choices.includes('') || choices.every(c=>c===shared);
  };
  d.addEventListener('change',review);review();
  apply.onclick=()=>{
    d.close();
    if (base!==ta.value || ta.readOnly) {toast(uiText('uiLiedjes.deTekstIsIntussenVeranderd'));return}
    hooks.tabEdit(labelStaves(base,proposals,selections()));
    folds.redraw();
  };
  d.onclose=()=>d.remove();
  overlay({kind:'panel',root:d,focusHeading:true,dirty:()=>selections().some((c,i)=>c!==proposals[i].suggested)});
}

function partItems():CtxItem[] {
  // Jouw partij first (G25 B9): a line for my part at the caret's section, or the sheet to choose a part.
  const own=hooks.ownPart?.();
  const mine:CtxItem[]=own?[own.name
    ?{label:uiText('own.lineFor',{part:own.name}),icon:'plus',off:ta.readOnly,run:()=>insertTab(undefined,undefined,own.name)}
    :{label:uiText('own.lineForPick'),icon:'plus',run:own.open},'-']:[];
  return [...mine,...folds.menuItems(),'-',{label:uiText('uiLiedjes.tabsZonderPartijLabelen2'),icon:'pencil',off:ta.readOnly,run:labelParts}];
}

// Assignment data can arrive after the text, even when there are no parts
// written yet. Keep the toolbar current without resetting edits or folds.
export function refreshPartLabel() {
  const b = document.getElementById('edParts');
  if (!b) return;
  const mine = hooks.parts().mine[0];
  const name = uiText('uiLiedjes.partijen2') + (mine ? ' · ' + capital(mine) : '');
  b.textContent = name + ' ▾';
  b.dataset.tip = name;
  fitEditorBar();
}

// Volgen in the tools menu (M78): the desktop bar keeps + Sectie, + Tab and + Aanwijzing with their
// carets in one row; when Volgen no longer fits beside them, it moves into Gereedschap.
function followItem(): CtxItem {
  return {label:uiText('uiLiedjes.volgen'),icon:'link',on:follow,badge:uiText(follow?'editorBar.on':'editorBar.off'),
    hint:uiText('uiLiedjes.akkoordenVolgenDeTekstEn'),run:toggleFollow};
}

/** The Gereedschap menu's first items: Volgen, while the desktop bar has no room for it (on top, never below the fold). */
export function toolMenuExtras(): CtxItem[] {
  const bar = document.getElementById('edTools');
  return bar?.dataset.follow === 'menu' ? [followItem(), '-'] : [];
}

/** Volgen stays on the bar when every control still fits one row; otherwise Gereedschap holds it. */
export function fitEditorBar() {
  const bar = document.getElementById('edTools'), btn = document.getElementById('edFollow');
  if (!bar || !btn || !bar.offsetWidth || document.getElementById('textPane')?.classList.contains('filling')) return;
  if (bar.dataset.follow) delete bar.dataset.follow;
  if (!btn.offsetWidth) return;
  const tight = bar.scrollWidth > bar.clientWidth + 1 ||
    [...bar.children].some(n => (n as HTMLElement).offsetWidth && n.scrollWidth > n.clientWidth + 1);
  if (tight) bar.dataset.follow = 'menu';
}

function toggleFollow() {
  follow = !follow;
  $('edFollow').setAttribute('aria-pressed',String(follow));
  localStorage.setItem(LS_FOLLOW,follow?'1':'0');
  toast(uiText(follow?'editorBar.move':'editorBar.stay'),3000);
}

// ---------- wiring ----------
export function initEditor(h: EditorHooks) {
  hooks = h; ta = $('src') as HTMLTextAreaElement; hl = $('srcHl');
  dividerCss();
  // Cue hints (M46): the line and its one action side by side; room for two hints before the bar scrolls.
  if (!document.getElementById('edCueCss')) { const st = document.createElement('style'); st.id = 'edCueCss'; st.textContent = '#edWarn:has(.edCue){max-height:8.5em}#edWarn .edCue{display:flex;align-items:center;gap:8px;margin:2px 0}#edWarn .edCue>span{flex:1;min-width:0}#edWarn .edCue>button{flex:none}#edWarn .edCue button{min-height:36px;padding:4px 10px}'; document.head.append(st) }
  hookKeyboard();
  measure(); document.fonts?.ready.then(measure);
  new ResizeObserver(() => { if (ta.clientWidth) { measure(); alignFoldButtons() } }).observe(ta);
  $('edTools').innerHTML =
    `<button type="button" id="edAdd" aria-haspopup="menu"><span class="edCompact">${icon('plus')}<span>${uiText('uiAgenda.invoegen')}</span><i class="edMark" aria-hidden="true">${icon('down')}</i></span><span class="edDesk">+ ${uiText('uiLiedjes.sectie')} ▾</span></button>` +
    `<button type="button" id="edTab" class="edDesk pri" aria-keyshortcuts="B" data-tip="${uiAttribute('uiLiedjes.tabOnderDeRegelInvoegen')} (B)">+ ${uiText('uiLiedjes.tab')}</button>` +
    `<button type="button" id="edNote" class="edDesk" aria-haspopup="menu" data-tip="${uiAttribute('uiLiedjes.eenNotitieVoorDeBand')}">+ ${uiText('uiLiedjes.notitie')} ▾</button>` +
    `<button type="button" id="edField" class="edDesk" aria-haspopup="dialog" data-tip="${uiAttribute('uiLiedjes.titelToonsoortStemmingNotitiesLink')}">${uiText('editorBar.field')}</button>` +
    `<button type="button" id="edParts" class="edDesk" aria-haspopup="menu"></button>` +
    `<button type="button" id="edFollow" class="edDesk" aria-pressed="${follow}" aria-label="${uiAttribute('uiLiedjes.volgen')}" data-tip="${uiAttribute('uiLiedjes.akkoordenVolgenDeTekstEn')}">${uiText('editorBar.follow')}</button>` +
    `<button type="button" id="edMore" class="edCompact" aria-label="${uiAttribute('uiLiedjes.meerTekstgereedschap')}" aria-haspopup="menu">${icon('dots')}</button>`;
  $('edTools').append($('edHelp'));
  refreshPartLabel();
  // The bar and its controls: a control that appears, hides or gets a longer label re-measures (next frame, once).
  let fitFrame = 0;
  // Measure at once (observer callbacks run before paint), and once more next frame for late layout.
  const fitSoon = () => { fitEditorBar(); if (!fitFrame) fitFrame = requestAnimationFrame(() => { fitFrame = 0; fitEditorBar() }) };
  const fitWatch = new ResizeObserver(fitSoon);
  for (const id of ['edTools', 'edAdd', 'edTab', 'edNote', 'edField', 'edParts', 'edFollow', 'edHelp']) fitWatch.observe($(id));
  document.fonts?.ready.then(fitSoon);
  // Controls added later (Gereedschap, Aanvullen) and labels that change inside a shrunk button resize nothing: watch the content too.
  new MutationObserver(fitSoon).observe($('edTools'), { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['class', 'hidden', 'style'] });
  $('edAdd').onclick=()=>{
    const sections=SECTIONS.map(s=>({label:s,run:()=>insertSection(s)}));
    const collection=h.fromCollectie?[{label:uiText('uiLiedjes.uitCollectie'),icon:'list',run:h.fromCollectie}]:[];
    if ($('edTab').offsetWidth) {
      menu($('edAdd'),[...sections,...collection],uiText('uiLiedjes.sectie'));
      return;
    }
    menu($('edAdd'),[
      {label:uiText('uiLiedjes.sectie'),icon:'plus',hint:uiText('uiLiedjes.nieuweSectieOpDeRegel'),sub:sections},
      {label:uiText('uiLiedjes.tab'),icon:'plus',hint:uiText('uiLiedjes.tabOnderDeRegelInvoegen'),kbd:'B',run:()=>insertTab()},
      {label:uiText('uiLiedjes.notitie'),icon:'pencil',hint:uiText('uiLiedjes.eenNotitieVoorDeBand'),sub:noteItems()},
      ...collection,
    ],uiText('uiAgenda.invoegen'));
  };
  $('edTab').onclick=()=>insertTab();
  $('edNote').onclick=()=>menu($('edNote'),noteItems(),uiText('cues.menu'));
  $('edField').onclick=hooks.metadata;
  $('edFollow').onclick=toggleFollow;
  $('edParts').onclick=()=>{
    const mine=hooks.parts().mine[0];
    const label=mine ? uiText('firstday.yourPart')+' · '+capital(mine) : folds.heading();
    menu($('edParts'),[{label},...partItems()],uiText('uiLiedjes.partijen2'),'end');
  };
  $('edMore').onclick=()=>menu($('edMore'),[
    followItem(),
    {label:uiText('uiLiedjes.gegevens'),icon:'list',hint:uiText('uiLiedjes.titelToonsoortStemmingNotitiesLink'),run:hooks.metadata},
    ...(!$('edHelp').offsetWidth?[{label:uiText('copy.help'),icon:'info',run:()=>$('edHelp').click()}]:[]),
    '-', {label:folds.heading()}, ...partItems(),
  ],uiText('uiLiedjes.meerTekstgereedschap'),'end');
  folds=folding(ta,()=>hooks.parts(),highlight,row=>{
    const lane=parseSong(ta.value,hooks.parts().names).sections.flatMap(s=>s.lanes??[]).find(l=>l.row===row);
    if (!lane) return;
    for(let i=lane.row+1;i<lane.end;i++) if (kinds[i]?.kind==='tab' && editTabAt(i)) return;
    for(let i=lane.row+1;i<lane.end;i++) if (kinds[i]?.kind==='chord' && editTabAt(i)) return;
    folds.toggle(row);caretAt(row);
  });
  // Opmerkingen in the text (G25 B6): the same pen marks at the same source columns; a folded row draws none.
  attachText({ wrap: ta.parentElement!, hl, ta, ctx: () => hooks.remarks?.() ?? null,
    lineEl: row => folds.paint(row) === null ? (hl.children[folds.screenRow(row)] as HTMLElement | undefined) ?? null : null });
  document.addEventListener('keydown', e => {
    if (e.key.toLowerCase() !== 'b' || e.ctrlKey || e.metaKey || e.altKey || e.defaultPrevented ||
        !ta.offsetWidth || ta.closest('[inert]') || !$('stage').hidden || document.querySelector('dialog[open]') ||
        (e.target as Element).matches('input,textarea,select,[contenteditable=true]')) return;
    e.preventDefault(); insertTab();
  });
  $('edHelp').onclick = () => { closePop(); songHelp() };
  document.addEventListener('keydown', e => {
    if(!pop||popKind==='ac'||e.defaultPrevented)return;
    if(e.key==='Escape'){
      e.preventDefault(); e.stopPropagation();
      const back=pop.contains(document.activeElement);
      closePop();
      if(back)ta.focus({preventScroll:true});
    }
  },true);
  document.addEventListener('focusin', e => {
    if(pop&&e.target!==ta&&!pop.contains(e.target as Node))closePop();
  });
  $('edWarn').addEventListener('click', e => {
    const t = e.target as HTMLElement;
    if (t.closest('[data-a=fields]')) { const r = $('edWarn').getBoundingClientRect(); fieldsHelp(r.left + 10, r.top - 8) }
    const fix = t.closest<HTMLElement>('[data-a=cuefix]');
    if (fix && !ta.readOnly) {
      // "Zang: 2e stem" → "> Zang: 2e stem": the line becomes the cue it was meant to be.
      const row = +fix.dataset.row!, start = ta.value.split('\n').slice(0, row).reduce((n, l) => n + l.length + 1, 0);
      const lead = /^\s*/.exec(ta.value.slice(start))![0].length;
      replaceRange(start + lead, start + lead, '> ', start + lead + 2);
    }
    const nm = t.closest<HTMLElement>('[data-a=cuename]');
    if (nm && hooks.renameCue) hooks.renameCue(nm.dataset.name ?? '', nm);
  });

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
    if (!ta.readOnly && ((e.key==='Tab'&&!e.shiftKey&&!e.ctrlKey&&!e.altKey&&!e.metaKey)||(e.key==='F10'&&e.shiftKey))) {
      const spot=caretRowCol();
      if(spot){
        const {row,col}=spot, kind=kinds[row]?.kind, chord=chordAt(row,col);
        clearTimeout(hoverT);
        if(chord) chordPop(chord.sym,row,chord.col,'click');
        else if(kind==='header'){
          if(hooks.sectionMenu(row,()=>sectionRect(row))){
            e.preventDefault();
            document.querySelector<HTMLElement>('#secBar:not([hidden]) button:not(:disabled)')?.focus({preventScroll:true});
          }
          return;
        }else if(kind==='kv'||kind==='link'){
          const p=pointOf(row+1,col); fieldsHelp(p.x,p.y+4);
        }else return;
        e.preventDefault();
        pop?.querySelector('button')?.focus({preventScroll:true});
        return;
      }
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
  // Restoring focus at the previous range need not fire selectionchange.
  ta.addEventListener('focus', () => requestAnimationFrame(caretMoved));
  ta.addEventListener('selectionchange', caretMoved);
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
        openPop(b >= 0 ? `<b>${uiText('uiLiedjes.maatstreep')}</b><span class="small">${uiText('uiLiedjes.slepenVerplaatsenDeAkkoordenBlijven')}</span>`
          : `<b>${uiText('uiLiedjes.sectiegrens')} ${esc(headName(lineAt(row)))}</b><span class="small">${uiText('uiLiedjes.omhoogOfOmlaagSlepenDe')}</span>`, p.x, p.y + 4, 'hover');
        hoverKey = key;
        if (!localStorage.getItem('akkoord.hint.bars')) { localStorage.setItem('akkoord.hint.bars', '1'); toast(uiText('uiLiedjes.tipMaatstrepenEnSectiekoppenKun'), 7000) }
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
    if ((kinds[row]?.kind === 'tab' || kinds[row]?.kind === 'chord' && /^\s*\|/.test(lineAt(row))) && editTabAt(row)) return;
    const c = chordAt(row, col);
    if (c) { closePop(); hooks.pick(c.sym, secOf(row), false); return } // straight to the grip panel
    if (kinds[row]?.kind === 'header' && (col < lineAt(row).trimEnd().length || headAt(row, col))) { closePop(); hooks.sectionMenu(row, () => sectionRect(row)); return }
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
  ta.addEventListener('blur', () => setTimeout(() => { if (!pop?.contains(document.activeElement) && (popKind === 'ac' || popKind === 'hover')) closePop() }, 150));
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
