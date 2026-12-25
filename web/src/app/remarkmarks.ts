import { t as uiText, tn } from './i18n.ts';
// Opmerkingen on the render (G25 B5, DESIGN §4f, UX §4bc): every open remark
// with a place on the sheet is drawn at its words as a pen mark (a ring round
// one word or chord, a wavy line under several, a caret for a point, a
// bracket over tab bars, an underline under a section's name), generated from
// its anchor on every render (song/remarkanchor.ts placeOf) and never stored
// as strokes or written into the text (AGENTS rule 3). Beside the mark, in the
// same ink, the written line: the writer's initial in a circle, the remark's
// first words and the reply count, or only the initial when nothing fits.
// It never covers words, chords or a kanttekening, and it never prints.
//
// The layer is GET /api/songs/{id}/comments (store/songremarks.go), places on
// the song's head revision; while the page holds unsaved typing the anchors
// are moved onto the typed text (reanchor), and a remark whose place is not
// certain there waits, never drawn at a guess. Podium draws the same marks,
// read only: Hele band and my own part, open only (leader 23 Dec, Q3).
//
// Bewerken (Tekst) draws the same marks at the same source columns (G25 B6):
// the ring, line, caret or bracket in a layer between the highlight copy and
// the transparent textarea, so a tap on a marked word still places the caret;
// the written lines in a thin layer above the textarea, where only they take
// taps. While the words of a mark are being typed it stays where it was,
// dashed; after the save the server's re-anchoring decides (Plek kwijt).
//
// Pure placement is in ../song/remarkanchor.ts; the popover, the selection
// bar and the head list are remarkpop.ts.

import { api, app, on, settings, toast } from './core.ts';
import { onLive } from './live.ts';
import { inkPaint, PEN_COLORS } from './inkpen.ts';
import { failGate } from './failgate.ts';
import { normWord } from '../music/instruments.ts';
import { tokenize } from '../song/chord.ts';
import { placeOf, reanchor, type Place, type RemarkAnchor } from '../song/remarkanchor.ts';

/** One top-level remark of the song's layer, as the server sends it. */
export interface Remark {
  id: number; conv: number; author: number; author_name: string; body: string; mine?: boolean;
  replies?: number; at?: number; end?: number; rec?: number; role?: string; anchor?: RemarkAnchor;
  state: 'open' | 'noplace' | 'done' | 'talk'; lost?: boolean; place?: Place; done_at?: number; done_by?: string;
  promoted?: number; created_at: number; deleted?: boolean; hidden?: boolean;
}
export interface Layer { rev: number; items: Remark[] }
/** A rendered surface: the song, the revision its text was saved as, that text, whether
 *  the text shown is that revision unchanged, and whether it may be talked on (Podium: no). */
export interface RemarkCtx { song: number; rev: number; text: string; saved: boolean; savedText: string; stage?: boolean }
/** A remark as placed on the text shown now. */
export interface Placed { r: Remark; place: Place }

const layers = new Map<number, { layer: Layer | null; loading?: Promise<void> }>();
const surfaces = new Map<HTMLElement, RemarkCtx>();
const revTexts = new Map<string, string>(); // `${song}:${rev}` → that revision's text, as a page showed it saved
const refetched = new Map<number, number>(); // song → the revision its layer was last read again for
const changed: (() => void)[] = [];
const loadFailed = failGate();
let gen = 0;
/** The remark being written: its anchor and place on the text shown, drawn dashed. */
let draft: { song: number; anchor: RemarkAnchor; place: Place } | null = null;
/** My parts (the Bezetting and my roles), for Hele band + my own part. */
let mineParts: () => string[] = () => [];

export const setMineParts = (f: () => string[]) => { mineParts = f };
export const layerOf = (song: number) => layers.get(song)?.layer ?? null;
export const onRemarks = (f: () => void) => { changed.push(f) };
export const remarkDraft = () => draft;
/** The remark whose popover is open: its written line is drawn lit (remarkpop.ts). */
let litRemark = 0;
export const setLitRemark = (id: number) => { litRemark = id };

export function loadRemarks(song: number, force = false): Promise<void> {
  let s = layers.get(song);
  if (!s) layers.set(song, s = { layer: null });
  if (s.loading) return s.loading;
  if (s.layer && !force) return Promise.resolve();
  // ROB-0: a failed read (offline, the song deleted, a restart) is remembered for a while and
  // nothing is redrawn, so drawText → loadRemarks → redraw → drawText cannot loop. A forced
  // read (after a save, a live change) still asks.
  if (!force && !loadFailed.mayTry(String(song))) return Promise.resolve();
  const g = gen;
  let got = false;
  return s.loading = api<Layer>('GET', `/api/songs/${song}/comments`, undefined, true).then(r => {
    if (g !== gen) return;
    if (r.ok && r.j && Array.isArray(r.j.items)) { s!.layer = r.j; got = true; loadFailed.ok(String(song)) }
    else loadFailed.fail(String(song));
  }, () => { loadFailed.fail(String(song)) }).finally(() => { if (layers.get(song) === s) s!.loading = undefined; if (got) redraw() });
}
/** Change one remark in place (a reply count, Klaar), or add a new one; redraws. */
export function settleRemark(song: number, r: Remark) {
  const l = layerOf(song);
  if (!l) return;
  const i = l.items.findIndex(x => x.id === r.id);
  if (i < 0) l.items.push(r); else l.items[i] = r;
  redraw();
}
export function setDraft(d: typeof draft) { draft = d; redraw() }

/** Does this remark show for me: Hele band, my own part, or every part with Andere partijen on. */
export function forMe(r: Remark): boolean {
  if (!r.role || settings.otherParts === 'show') return true;
  const w = normWord(r.role);
  return mineParts().some(p => normWord(p) === w);
}

/** Where the remark is on the text shown, or null (no place, or not certain on unsaved typing). */
export function placeOn(r: Remark, c: RemarkCtx, l: Layer): Place | null {
  if (!r.anchor) return null;
  const k = r.anchor.kind;
  if (c.saved && c.rev === l.rev) return r.place ?? null;
  if (k === 'take' || k === 'ref') return r.place ?? null; // a time: its place only follows an alignment
  // The layer's places are on its revision: move them onto the text shown (typing, or a newer save
  // before the layer is read again). A text the layer's revision is not known for: not drawn here.
  const base = c.rev === l.rev ? c.savedText : revTexts.get(`${c.song}:${l.rev}`);
  if (base === undefined) return null;
  const moved = reanchor(base, c.text, r.anchor);
  return moved ? placeOf(moved, c.text) : null;
}
/** The open remarks drawn on this surface, in sheet order. */
export function placedOn(c: RemarkCtx): Placed[] {
  const l = layerOf(c.song);
  if (!l) return [];
  if (c.rev === l.rev && !c.stage) revTexts.set(`${c.song}:${l.rev}`, c.savedText);
  const out: Placed[] = [];
  for (const r of l.items) {
    if (r.state !== 'open' || r.deleted || r.hidden || !forMe(r)) continue;
    const place = placeOn(r, c, l);
    if (place?.spans.length) out.push({ r, place });
  }
  return out;
}

// ---------- the sheet's rows, source columns ↔ the rendered text ----------
/** One rendered piece of a source row: its element and the source column of its first mapped char. */
interface Seg { el: HTMLElement; kind: 'text' | 'chord' | 'head' | 'staff'; chars: { node: Text; off: number; len: number }[]; base: number }
const isSp = (c: string | undefined) => c === ' ' || c === '\t' || c === '\u00a0';

/** Source code points of the text nodes of el in order, skipping spread fill (.ak-f) and own overlays. */
function charsOf(el: HTMLElement, skipLead: boolean): Seg['chars'] {
  const out: Seg['chars'] = [];
  const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  let lead = skipLead;
  for (let n = w.nextNode() as Text | null; n; n = w.nextNode() as Text | null) {
    if (n.parentElement?.closest('.ak-f,.ak-at,.ak-rm,.ak-kc,.ak-showparts,.ak-rmk,svg')) continue;
    let off = 0;
    for (const ch of n.data) {
      if (lead && isSp(ch)) { off += ch.length; continue }
      lead = false;
      out.push({ node: n, off, len: ch.length });
      off += ch.length;
    }
  }
  return out;
}
const rowSel = (r: number) => `.ak-sh[data-hr="${r}"],[data-r="${r}"],.ak-cl[data-ln="${r}"],.ak-cl[data-ln="${r - 1}"]+.ak-ly`;

/** Every rendered piece of source row r on these pages (a wrapped line has several). */
function segsOf(pages: HTMLElement[], r: number, lines: string[]): Seg[] {
  const out: Seg[] = [];
  const line = Array.from(lines[r] ?? '');
  for (const pg of pages) for (const el of pg.querySelectorAll<HTMLElement>(rowSel(r))) {
    if (el.matches('.ak-sh')) {
      const name = el.firstChild?.nodeType === 3 ? el.firstChild as Text : null;
      const lead = line.findIndex(c => c === '[') + 1;
      out.push({ el, kind: 'head', chars: name ? charsOf(el, false).filter(c => c.node === name) : [], base: Math.max(0, lead) });
      continue;
    }
    if (el.matches('.ak-cl')) { out.push({ el, kind: 'chord', chars: [], base: +(el.dataset.offset ?? 0) }); continue }
    if (el.matches('.ak-st')) { out.push({ el, kind: 'staff', chars: [], base: 0 }); continue }
    // A lyric (alone, or under its chords), a tab or a label: its text is the source line.
    const own = !el.matches('.ak-cl+.ak-ly') || !(el.previousElementSibling as HTMLElement).dataset.offset;
    const lyric = el.matches('.ak-ly');
    let base = own ? 0 : +((el.previousElementSibling as HTMLElement).dataset.offset ?? 0);
    if (lyric) while (base < line.length && isSp(line[base])) base++;
    const chars = charsOf(el, lyric);
    out.push({ el, kind: 'text', chars, base });
    // A plain lyric wrapped onto more pieces: the following unmarked lyric rows continue it.
    let next = el.nextElementSibling as HTMLElement | null, at = base + chars.length;
    while (own && next && next.matches('.ak-ly:not([data-r])') && !next.previousElementSibling?.matches('.ak-cl')) {
      while (at < line.length && isSp(line[at])) at++;
      const cs = charsOf(next, true);
      out.push({ el: next, kind: 'text', chars: cs, base: at });
      at += cs.length; next = next.nextElementSibling as HTMLElement | null;
    }
  }
  return out;
}

/** Client rects of source columns [from, to) on row r (a point: a zero-width rect at from). */
export function spanRects(pages: HTMLElement[], lines: string[], r: number, from: number, to: number): { r: DOMRect; pg: HTMLElement }[] {
  const out: { r: DOMRect; pg: HTMLElement }[] = [];
  const point = from === to;
  for (const s of segsOf(pages, r, lines)) {
    const pg = s.el.closest<HTMLElement>('.ak-page')!, push = (b: DOMRect) => out.push({ r: b, pg });
    if (s.kind === 'chord') {
      const toks = tokenize(lines[r] ?? '');
      const hit = toks.map((t, i) => ({ t, i })).filter(({ t }) => point ? t.col >= from : t.col < to && t.col + t.text.length > from);
      const els = (point ? hit.slice(0, 1) : hit).map(({ i }) => s.el.querySelector<HTMLElement>(`[data-t="${i}"]`)).filter((e): e is HTMLElement => !!e);
      for (const e of els) { const b = e.getBoundingClientRect(); push(point ? new DOMRect(b.left, b.top, 0, b.height) : b) }
      if (point && !els.length) { const b = s.el.getBoundingClientRect(); push(new DOMRect(b.right, b.top, 0, b.height)) }
      continue;
    }
    if (s.kind === 'staff') {
      const b = s.el.getBoundingClientRect(), n = Math.max(1, Array.from(lines[r] ?? '').length);
      push(new DOMRect(b.left + b.width * from / n, b.top, point ? 0 : b.width * (to - from) / n, b.height));
      continue;
    }
    const a = Math.max(from, s.base) - s.base, z = Math.min(to, s.base + s.chars.length) - s.base;
    if (point) {
      if (from < s.base || from > s.base + s.chars.length) continue;
      const c = s.chars[a] ?? s.chars[a - 1];
      if (!c) { const b = s.el.getBoundingClientRect(); push(new DOMRect(b.left, b.top, 0, b.height)); continue }
      const rg = document.createRange(); rg.setStart(c.node, c.off); rg.setEnd(c.node, c.off + c.len);
      const b = rg.getBoundingClientRect();
      push(new DOMRect(s.chars[a] ? b.left : b.right, b.top, 0, b.height));
      continue;
    }
    if (z <= a) continue;
    const c0 = s.chars[a], c1 = s.chars[z - 1];
    const rg = document.createRange(); rg.setStart(c0.node, c0.off); rg.setEnd(c1.node, c1.off + c1.len);
    for (const b of rg.getClientRects()) if (b.width > 0) push(b);
  }
  return out;
}

/** The source row and column of a point in the rendered text, or null (not on a row of the sheet). */
export function colAt(lines: string[], node: Node, off: number, end: boolean): { row: number; col: number } | null {
  const el = (node.nodeType === 3 ? node.parentElement : node as HTMLElement)?.closest<HTMLElement>('.ak-b > div');
  if (!el || el.closest('.ak-rmk')) return null;
  let row: number | undefined, probe: HTMLElement | null = el;
  while (probe && row === undefined) {
    if (probe.matches('.ak-sh[data-hr]')) row = +probe.dataset.hr!;
    else if (probe.dataset.r !== undefined) row = +probe.dataset.r;
    else if (probe.matches('.ak-cl[data-ln]')) row = +probe.dataset.ln! + (probe === el ? 0 : 1);
    else if (probe.matches('.ak-ly')) { probe = probe.previousElementSibling as HTMLElement | null; continue }
    else return null;
  }
  if (row === undefined) return null;
  const pages = [el.closest<HTMLElement>('.ak-page')!];
  const line = Array.from(lines[row] ?? '');
  for (const s of segsOf(pages, row, lines)) {
    if (s.el !== el) continue;
    if (s.kind === 'chord') {
      const toks = tokenize(lines[row] ?? '');
      const t = (node.nodeType === 3 ? node.parentElement : node as HTMLElement)?.closest<HTMLElement>('[data-t]');
      if (t && toks[+t.dataset.t!]) { const k = toks[+t.dataset.t!]; return { row, col: end ? k.col + k.text.length : k.col } }
      // Between chords: the next chord for a start, the one before for an end.
      const all = [...el.querySelectorAll<HTMLElement>('[data-t]')];
      const pos = (e: HTMLElement) => node.compareDocumentPosition(e) & Node.DOCUMENT_POSITION_FOLLOWING;
      const pick = end ? all.filter(e => !pos(e)).at(-1) : all.find(e => pos(e));
      const k = pick ? toks[+pick.dataset.t!] : undefined;
      return k ? { row, col: end ? k.col + k.text.length : k.col } : { row, col: end ? line.length : 0 };
    }
    if (s.kind === 'staff') return { row, col: end ? line.length : 0 };
    // The first mapped char at or after the point; a point inside spread fill falls to the next char.
    const pt = document.createRange(); pt.setStart(node, off); pt.collapse(true);
    let i = 0;
    while (i < s.chars.length && pt.comparePoint(s.chars[i].node, s.chars[i].off) < 0) i++;
    return { row, col: Math.min(line.length, s.base + i) };
  }
  return null;
}

/** Widen [col, col2) on its rows to whole words of the source (a point stays a point). */
export function wholeWords(lines: string[], row: number, col: number, row2: number, col2: number) {
  const a = Array.from(lines[row] ?? ''), b = Array.from(lines[row2] ?? '');
  if (row === row2 && col === col2) return { row, col, row2, col2 };
  while (col < a.length && isSp(a[col])) col++;
  while (col > 0 && !isSp(a[col - 1])) col--;
  while (col2 > 0 && isSp(b[col2 - 1])) col2--;
  while (col2 < b.length && !isSp(b[col2])) col2++;
  if (row === row2 && col2 < col) col2 = col;
  return { row, col, row2, col2 };
}

// ---------- drawing ----------
const CSS = `
.ak-page>.ak-rmk{position:absolute;inset:0;pointer-events:none;z-index:3;overflow:visible}
.ak-rmk svg{position:absolute;left:0;top:0;width:100%;height:100%;overflow:visible}
.ak-rmk path{fill:none;stroke-linecap:round;stroke-linejoin:round}
.ak-rmk path.draft{stroke-dasharray:4 4}
.ak-rmk .ak-rmn{position:absolute;pointer-events:auto;display:flex;align-items:center;gap:.25em;padding:0 .2em 0 0;margin:0;border:0;background:none;cursor:pointer;white-space:nowrap;font-family:Inter,system-ui,sans-serif;font-style:italic;font-weight:600;transform:rotate(-1.5deg);transform-origin:left center;color:var(--rmc);text-align:left;min-height:0;line-height:1.2}
.ak-rmk .ak-rmn::before{content:"";position:absolute;inset:-10px -4px}
.ak-rmk .ak-rmn.only{transform:none}
.ak-rmk .ak-rmn .ini{flex:none;display:inline-grid;place-items:center;width:1.45em;height:1.45em;border:1.5px solid currentColor;border-radius:50%;font-style:normal;font-weight:700;font-size:.8em}
.ak-rmk .ak-rmn .rt{overflow:hidden;text-overflow:ellipsis;min-width:0;padding-right:.15em}
.ak-rmk .ak-rmn .rc{font-style:normal;opacity:.8;flex:none}
.ak-rmk .ak-rmn.lit .rt{text-decoration:underline;text-underline-offset:3px}
.ak-rmk .ak-rmn:focus-visible{outline:2px solid var(--rmc);outline-offset:2px;border-radius:4px}
@media print{.ak-rmk{display:none!important}}
`;
function css() { if (!document.getElementById('rmCss')) { const s = document.createElement('style'); s.id = 'rmCss'; s.textContent = CSS; document.head.append(s) } }

/** The ink of a remark: Hele band in the red pen, each part its own fixed pen colour. */
export function remarkInk(role?: string): { paint: string; stored: string } {
  if (!role) return { paint: inkPaint('pen', PEN_COLORS[1]), stored: PEN_COLORS[1] };
  let h = 0;
  for (const c of normWord(role)) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  const c = [PEN_COLORS[2], PEN_COLORS[3], PEN_COLORS[0]][h % 3];
  return { paint: inkPaint('pen', c), stored: c };
}
function seed(id: number) { let h = (id * 2654435761) >>> 0 || 7; return () => ((h = (h * 1103515245 + 12345) >>> 0) / 2 ** 32) }
const f1 = (n: number) => n.toFixed(1);
function ringD(x: number, y: number, w: number, h: number, rnd: () => number, maxX = Infinity) {
  const cx = x + w / 2, cy = y + h / 2, rx = w / 2 + Math.max(3, h * 0.18), ry = h / 2 + Math.max(2, h * 0.14), a0 = -2.4 + rnd() * 0.3, pts: string[] = [];
  for (let i = 0; i <= 30; i++) { const a = a0 + i / 30 * (Math.PI * 2 + 0.45), j = 1 + (rnd() - 0.5) * 0.06; pts.push(`${f1(Math.max(1, Math.min(maxX - 1, cx + Math.cos(a) * rx * j)))} ${f1(cy + Math.sin(a) * ry * j)}`) }
  return 'M' + pts.join(' L');
}
function underD(x: number, y: number, w: number, rnd: () => number, amp: number) {
  let d = `M${f1(x - 2)} ${f1(y)}`; const n = Math.max(2, Math.round(w / (amp * 6)));
  for (let i = 1; i <= n; i++) d += ` Q${f1(x + (i - 0.5) * w / n)} ${f1(y + (i % 2 ? amp : -amp * 0.55) + (rnd() - 0.5))} ${f1(x + i * w / n + (i === n ? 3 : 0))} ${f1(y + (rnd() - 0.5))}`;
  return d;
}
const bracketD = (x: number, y: number, w: number, h: number) => `M${f1(x + 1)} ${f1(y + h)} L${f1(x)} ${f1(y)} L${f1(x + w)} ${f1(y - 1)} L${f1(x + w + 1)} ${f1(y + h - 1)}`;
const caretD = (x: number, y: number, s: number) => `M${f1(x - s)} ${f1(y + s * 1.4)} L${f1(x)} ${f1(y)} L${f1(x + s)} ${f1(y + s * 1.4)}`;

type Box = { l: number; t: number; r: number; b: number };
/** The pen mark of one drawn line (the i-th box of a place) as an SVG path; '' when that box has none. */
function markPath(shape: Place['shape'], b: Box, i: number, rnd: () => number, maxX: number, attrs: string, stroke: string, style: string): string {
  const h = b.b - b.t, w = b.r - b.l;
  const p = (dd: string, dash = '') => `<path${attrs} d="${dd}" stroke="${stroke}" stroke-width="${f1(Math.max(1.4, h * 0.09))}" style="${style}"${dash}/>`;
  if (shape === 'ring') return p(ringD(b.l, b.t, w, h, rnd, maxX));
  if (shape === 'wavy' || shape === 'section') return p(underD(b.l, b.b - h * 0.08, w, rnd, Math.max(1.6, h * 0.12)));
  if (shape === 'dotted') return p(underD(b.l, b.b - h * 0.08, w, rnd, Math.max(1.6, h * 0.12)), ' stroke-dasharray="1 4"');
  if (shape === 'caret') return p(caretD(b.l, b.b - h * 0.12, Math.max(3, h * 0.22)));
  if (shape === 'bracket' && i === 0) return p(bracketD(b.l, b.t - h * 0.1, w, Math.max(4, h * 0.35)));
  return '';
}
/** What is written on a page in its own px: every word, chord, mark and kanttekening. */
function writtenOn(pg: HTMLElement, s: number, pr: DOMRect): Box[] {
  const to = (r: DOMRect | DOMRectReadOnly): Box => ({ l: (r.left - pr.left) / s, t: (r.top - pr.top) / s, r: (r.right - pr.left) / s, b: (r.bottom - pr.top) / s });
  const boxes: Box[] = [];
  const w = document.createTreeWalker(pg, NodeFilter.SHOW_TEXT);
  for (let n = w.nextNode() as Text | null; n; n = w.nextNode() as Text | null) {
    const a = n.data.search(/\S/);
    if (a < 0 || n.parentElement?.closest('.ak-rmk')) continue;
    const rg = document.createRange(); rg.setStart(n, a); rg.setEnd(n, n.data.trimEnd().length);
    for (const r of rg.getClientRects()) if (r.width || r.height) boxes.push(to(r));
  }
  for (const e of pg.querySelectorAll<HTMLElement>('.ak-kt,.ak-kd,.ak-kb,.ak-kc,.ak-ko,.ak-kom,.ak-holes i,svg:not(.ak-ink)')) {
    if (e.closest('.ak-rmk')) continue;
    const r = e.getBoundingClientRect(); if (r.width || r.height) boxes.push(to(r));
  }
  return boxes;
}

/** The written line's words: the remark's first words, ▸ and its time for a take or the reference. */
function clock(t: number) { const m = Math.floor(t / 60), s = Math.round(t % 60); return `${m}:${String(s).padStart(2, '0')}` }
export function lineText(r: Remark): string {
  const a = r.anchor;
  const pre = a && (a.kind === 'take' || a.kind === 'ref') && typeof a.at === 'number' ? `▸ ${clock(a.at)} · ` : '';
  return pre + r.body.replace(/\s+/g, ' ').trim();
}
const initial = (name: string) => (Array.from(name.trim())[0] ?? '?').toUpperCase();

/** The written line of a remark (or the draft's initial alone) at x, y in its layer's px. */
function noteButton(r: Remark | null, paint: string, x: number, y: number, fs: number): HTMLButtonElement {
  const n = r?.replies ?? 0;
  const btn = document.createElement('button');
  btn.type = 'button'; btn.className = 'ak-rmn' + (r && r.id === litRemark ? ' lit' : '');
  btn.style.cssText = `left:${f1(x)}px;top:${f1(y)}px;font-size:${f1(fs)}px;--rmc:${paint}`;
  if (r) {
    btn.dataset.remark = String(r.id);
    btn.setAttribute('aria-label', uiText('remark.markLabel', { name: r.author_name, text: r.body }) + (n ? ' · ' + tn('remark.replies', n) : ''));
  } else btn.dataset.remark = 'draft';
  const ini = `<span class="ini" aria-hidden="true">${initial(r?.author_name ?? app.me?.name ?? '?')}</span>`;
  // The draft has no words yet: its initial alone, the field in the popover holds the text.
  if (r) {
    btn.innerHTML = `${ini}<span class="rt"></span>${n ? `<span class="rc">· ${n}</span>` : ''}`;
    btn.querySelector('.rt')!.textContent = lineText(r);
  } else { btn.innerHTML = ini; btn.classList.add('only') }
  return btn;
}
/** Fit a connected written line into room: as much as it holds ending in …, or the initial alone. */
function fitNote(btn: HTMLButtonElement, r: Remark | null, room: number, fs: number) {
  const n = r?.replies ?? 0;
  if (btn.scrollWidth <= room) return;
  const minWords = fs * 4;
  if (room - fs * 1.8 - (n ? fs * 1.5 : 0) < minWords || !r) { btn.classList.add('only'); btn.innerHTML = btn.querySelector('.ini')!.outerHTML; btn.title = r?.body ?? '' }
  else btn.style.maxWidth = `${f1(room)}px`;
}

/** Draw the placed remarks on the pages of a surface. */
function drawPages(root: HTMLElement, c: RemarkCtx, list: Placed[]) {
  const pages = [...root.querySelectorAll<HTMLElement>('.ak-page')];
  for (const pg of pages) pg.querySelectorAll(':scope>.ak-rmk').forEach(e => e.remove());
  const d = draft && draft.song === c.song && !c.stage ? draft : null;
  if (!list.length && !d) return;
  css();
  const lines = c.text.replace(/\r\n?/g, '\n').split('\n');
  const per = new Map<HTMLElement, { svg: string; notes: HTMLElement[]; taken: Box[]; boxes: Box[]; s: number; pr: DOMRect; box: HTMLElement }>();
  const items: { r: Remark | null; place: Place; draft: boolean }[] = list.map(p => ({ r: p.r, place: p.place, draft: false }));
  if (d) items.push({ r: null, place: d.place, draft: true });
  for (const it of items) {
    // Rects of every span, grouped by page.
    const rects: { pg: HTMLElement; b: Box; row: number }[] = [];
    for (const sp of it.place.spans) for (const { r: rc, pg } of spanRects(pages, lines, sp.row, sp.from, sp.to)) {
      let o = per.get(pg);
      if (!o) {
        const pr = pg.getBoundingClientRect(), s = pr.width / (pg.offsetWidth || 1) || 1;
        const box = document.createElement('div'); box.className = 'ak-rmk';
        o = { svg: '', notes: [], taken: [], boxes: writtenOn(pg, s, pr), s, pr, box };
        per.set(pg, o);
      }
      rects.push({ pg, row: sp.row, b: { l: (rc.left - o.pr.left) / o.s, t: (rc.top - o.pr.top) / o.s, r: (rc.right - o.pr.left) / o.s, b: (rc.bottom - o.pr.top) / o.s } });
    }
    if (!rects.length) continue;
    // One box per drawn line: a word split by spread fill or chord spacing is one word.
    for (let i = rects.length - 1; i > 0; i--) {
      const a = rects[i - 1], b = rects[i];
      if (a.pg === b.pg && Math.abs(a.b.t - b.b.t) < 2 && Math.abs(a.b.b - b.b.b) < 2) {
        a.b = { l: Math.min(a.b.l, b.b.l), t: Math.min(a.b.t, b.b.t), r: Math.max(a.b.r, b.b.r), b: Math.max(a.b.b, b.b.b) };
        rects.splice(i, 1);
      }
    }
    const ink = remarkInk(it.r?.role), rnd = seed(it.r?.id ?? 1), cls = it.draft ? ' class="draft"' : '', id = it.r ? ` data-remark="${it.r.id}"` : ' data-remark="draft"';
    const style = `stroke:${ink.paint}`;
    const shape = it.place.shape;
    for (const [i, { pg, b }] of rects.entries()) per.get(pg)!.svg += markPath(shape, b, i, rnd, pg.offsetWidth, `${cls}${id}`, ink.stored, style);
    // The written line: beside the last mark, past the words of its line; else only the initial.
    const last = rects[rects.length - 1], o = per.get(last.pg)!, row = last.b.b - last.b.t;
    // About 0.8 of a row, at most 18 px on screen: a sheet scaled up to fill a desk keeps a handwriting size.
    const fs = Math.max(9, Math.min(row * 0.8, 18 / o.s)), y = last.b.t + (row - fs * 1.3) / 2;
    const band = (bx: Box) => bx.b > last.b.t + 1 && bx.t < last.b.b - 1;
    const pageW = last.pg.offsetWidth;
    // The free run right of the line's words, up to the next thing written on the row (a margin note) or the page edge.
    const ink0 = Math.max(last.b.r + (shape === 'ring' ? row * 0.45 : 2), ...o.boxes.filter(bx => band(bx) && bx.l < last.b.r + row * 0.6).map(bx => bx.r));
    let x = ink0 + row * 0.3;
    for (const t of o.taken) if (band(t) && x < t.r + 4) x = t.r + row * 0.4;
    const wall = Math.min(pageW - 4, ...o.boxes.filter(bx => band(bx) && bx.l > x - 1).map(bx => bx.l - 4));
    const room = wall - x;
    const btn = noteButton(it.r, ink.paint, x, y, fs);
    o.box.append(btn);
    if (!o.box.isConnected) last.pg.append(o.box);
    fitNote(btn, it.r, room, fs);
    const bw = Math.min(btn.offsetWidth, btn.classList.contains('only') ? btn.offsetWidth : room);
    o.taken.push({ l: x, t: last.b.t, r: x + bw, b: last.b.b });
    o.notes.push(btn);
  }
  for (const [pg, o] of per) {
    if (!o.box.isConnected) pg.append(o.box);
    o.box.insertAdjacentHTML('afterbegin', `<svg aria-hidden="true">${o.svg}</svg>`);
  }
}

function drawRoot(root: HTMLElement, c: RemarkCtx) { drawPages(root, c, placedOn(c)) }
export function redraw() {
  for (const [root, c] of [...surfaces]) {
    if (!root.isConnected) { surfaces.delete(root); continue }
    drawRoot(root, c);
  }
  drawText();
  for (const f of changed) f();
}

/** Call after each render of a surface (the song page, Podium). null: nothing to draw here. */
export function attachRemarks(root: HTMLElement, c: RemarkCtx | null) {
  if (!c) { surfaces.delete(root); root.querySelectorAll('.ak-rmk').forEach(e => e.remove()); return }
  surfaces.set(root, c);
  const l = layers.get(c.song)?.layer;
  if (!l) { void loadRemarks(c.song); return }
  freshen(c, l);
  drawRoot(root, c);
}
/** A newer revision was saved here: the places are read again once for it (drawn moved meanwhile). */
function freshen(c: RemarkCtx, l: Layer) {
  if (c.saved && c.rev > l.rev && refetched.get(c.song) !== c.rev) { refetched.set(c.song, c.rev); void loadRemarks(c.song, true) }
}
export const surfaceOf = (root: HTMLElement) => surfaces.get(root) ?? null;

// ---------- the text view: Bewerken (Tekst), G25 B6 ----------
/** The song text editor as a surface: its box, the highlight copy, the textarea, the painted
 *  line of a source row (null while folded away), and the page's context. */
export interface TextHost { wrap: HTMLElement; hl: HTMLElement; ta: HTMLTextAreaElement; lineEl(row: number): HTMLElement | null; ctx(): RemarkCtx | null }
let tv: TextHost | null = null;
/** The marks (between the highlight copy and the textarea) and the written lines (above it). */
let tvMarks: HTMLElement, tvNotes: HTMLElement;
/** Each remark's last certain place in the text and the text it was on: where it stays, dashed, while its words are typed. */
const tvLast = new Map<number, { song: number; place: Place; text: string }>();
/** Remarks drawn dashed since the last save: after it, those that lost their place are named once. */
const tvDashed = new Set<number>();
let tvFrame = 0, tvAgain = 0;

const TCSS = `
.edwrap>.ak-rmt{position:absolute;inset:0;overflow:hidden;pointer-events:none}
.edwrap>.ak-rmt.n{z-index:2}
.ak-rmt>.in{position:absolute;left:0;top:0;width:0;height:0}
.ak-rmt .ak-rmn.edit{opacity:.75}
`;
function tcss() { css(); if (!document.getElementById('rmtCss')) { const s = document.createElement('style'); s.id = 'rmtCss'; s.textContent = TCSS; document.head.append(s) } }

/** Bind the editor once (editor.ts); it calls textChanged after each paint and on scroll. */
export function attachText(h: TextHost) {
  tv = h; tcss();
  const layer = (cls: string) => { const d = document.createElement('div'); d.className = `ak-rmk ak-rmt ${cls}`; if (cls === 'm') d.setAttribute('aria-hidden', 'true'); d.innerHTML = '<div class="in"></div>'; return d };
  tvMarks = layer('m'); tvNotes = layer('n');
  h.hl.after(tvMarks); h.ta.after(tvNotes);
  h.ta.addEventListener('scroll', scrollText, { passive: true });
  new ResizeObserver(() => textChanged()).observe(h.wrap);
}
export const textHost = () => tv;
/** The editor repainted (typing, folding, a resize): redraw on the next frame. */
export function textChanged() { if (!tvFrame) tvFrame = requestAnimationFrame(() => { tvFrame = 0; drawText() }) }
function scrollText() {
  if (!tv) return;
  const tr = `translate(${-tv.ta.scrollLeft}px,${-tv.ta.scrollTop}px)`;
  for (const l of [tvMarks, tvNotes]) (l.firstElementChild as HTMLElement).style.transform = tr;
}

/** A dashed place kept while its words are typed: the rows followed through line inserts above, columns kept inside the line. */
function heldPlace(last: { place: Place; text: string }, text: string): Place | null {
  const lines = text.replace(/\r\n?/g, '\n').split('\n'), spans: Place['spans'] = [];
  for (const sp of last.place.spans) {
    const at = reanchor(last.text, text, { kind: 'text', rev: 0, row: sp.row, col: 0, row2: sp.row, col2: 0 });
    const row = at ? at.row : sp.row;
    if (row >= lines.length) continue;
    const n = Array.from(lines[row]).length, to = Math.min(sp.to, n);
    spans.push({ row, from: Math.min(sp.from, to), to });
  }
  return spans.length ? { shape: last.place.shape, spans } : null;
}
/** The open remarks for me in the text shown, in sheet order; editing: its words are being typed. */
function placedInText(c: RemarkCtx, l: Layer): (Placed & { editing: boolean })[] {
  const out: (Placed & { editing: boolean })[] = [];
  const pending = !c.saved || c.rev !== l.rev;
  for (const r of l.items) {
    if (r.state !== 'open' || r.deleted || r.hidden || !forMe(r)) continue;
    const place = placeOn(r, c, l);
    if (place?.spans.length) { tvLast.set(r.id, { song: c.song, place, text: c.text }); out.push({ r, place, editing: false }); continue }
    const k = r.anchor?.kind;
    if (!pending || (k !== 'text' && k !== 'bars' && k !== 'section')) continue;
    const last = tvLast.get(r.id);
    const held = last && last.song === c.song ? heldPlace(last, c.text) : null;
    if (held) { tvDashed.add(r.id); out.push({ r, place: held, editing: true }) }
  }
  return out;
}

/** Client rects of source columns [from, to) on row r of the editor (a point: zero width at from). */
function textRects(row: number, from: number, to: number): DOMRect[] {
  const el = tv?.lineEl(row);
  if (!el) return [];
  const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT), pts: { node: Text; off: number; len: number }[] = [];
  for (let n = w.nextNode() as Text | null; n; n = w.nextNode() as Text | null) {
    if (n.parentElement?.closest('.h-summary')) return [];
    let off = 0;
    for (const ch of n.data) { if (ch !== '\u200b') pts.push({ node: n, off, len: ch.length }); off += ch.length }
  }
  const rg = document.createRange();
  if (from === to || !pts.length) {
    const c = pts[from] ?? pts[from - 1];
    if (!c) { const b = el.getBoundingClientRect(); return [new DOMRect(b.left, b.top, 0, b.height)] }
    rg.setStart(c.node, c.off); rg.setEnd(c.node, c.off + c.len);
    const b = rg.getBoundingClientRect();
    return [new DOMRect(pts[from] ? b.left : b.right, b.top, 0, b.height)];
  }
  const a = pts[Math.min(from, pts.length - 1)], z = pts[Math.min(to, pts.length) - 1];
  if (!a || !z) return [];
  rg.setStart(a.node, a.off); rg.setEnd(z.node, z.off + z.len);
  return [...rg.getClientRects()].filter(b => b.width > 0);
}

export function drawText() {
  if (!tv || !tvMarks) return;
  const mIn = tvMarks.firstElementChild as HTMLElement, nIn = tvNotes.firstElementChild as HTMLElement;
  mIn.innerHTML = ''; nIn.innerHTML = '';
  const c = tv.ctx();
  if (!c || !tv.wrap.clientWidth || !tv.ta.clientWidth) return;
  const l = layerOf(c.song);
  if (!l) { void loadRemarks(c.song); return }
  freshen(c, l);
  // After a save the layer is read again: remarks that were dashed and lost their place are named once.
  if (c.saved && c.rev === l.rev && tvDashed.size) {
    const lost = [...tvDashed].filter(id => { const r = l.items.find(x => x.id === id); return !!r && r.state !== 'done' && (r.state === 'noplace' || r.lost || !placeOn(r, c, l)) });
    tvDashed.clear();
    for (const id of lost) tvLast.delete(id);
    if (lost.length) toast(tn('remark.lostAfterSave', lost.length), 6000);
  }
  const list = placedInText(c, l);
  // Unsaved typing, or a save whose places are not read yet: look again shortly (the save itself does not repaint the editor).
  if ((!c.saved || c.rev !== l.rev) && !tvAgain) tvAgain = window.setTimeout(() => { tvAgain = 0; textChanged() }, 1500);
  const d = draft && draft.song === c.song ? draft : null;
  if (!list.length && !d) return;
  scrollText();
  const { hl, ta, wrap } = tv;
  const wr = wrap.getBoundingClientRect(), sx = ta.scrollLeft, sy = ta.scrollTop;
  const to = (r: DOMRect): Box => ({ l: r.left - wr.left + sx, t: r.top - wr.top + sy, r: r.right - wr.left + sx, b: r.bottom - wr.top + sy });
  const cs = getComputedStyle(hl), wall = Math.max(hl.clientWidth, hl.scrollWidth) - 6; // content px: the right edge a written line may reach
  // What a written line must not cover beside the text: the header's boundary handle and a staff's fold buttons.
  const obstacles = [...wrap.querySelectorAll<HTMLElement>('#srcHl .h-boundary, .edPartActions [data-staff]')].map(e => e.getBoundingClientRect()).filter(r => r.width || r.height).map(to);
  const taken: Box[] = [];
  let svg = '';
  const items: { r: Remark | null; place: Place; dashed: boolean; editing: boolean }[] = list.map(p => ({ r: p.r, place: p.place, dashed: p.editing, editing: p.editing }));
  if (d) items.push({ r: null, place: d.place, dashed: true, editing: false });
  for (const it of items) {
    const rects: { b: Box; row: number }[] = [];
    for (const sp of it.place.spans) for (const rc of textRects(sp.row, sp.from, sp.to)) rects.push({ row: sp.row, b: to(rc) });
    if (!rects.length) continue;
    // One box per painted row: a word split by a chord tick's span is one word.
    for (let i = rects.length - 1; i > 0; i--) {
      const x = rects[i - 1].b, y = rects[i].b;
      if (Math.abs(x.t - y.t) < 2 && Math.abs(x.b - y.b) < 2) { rects[i - 1].b = { l: Math.min(x.l, y.l), t: Math.min(x.t, y.t), r: Math.max(x.r, y.r), b: Math.max(x.b, y.b) }; rects.splice(i, 1) }
    }
    const ink = remarkInk(it.r?.role), rnd = seed(it.r?.id ?? 1);
    const attrs = `${it.dashed ? ' class="draft"' : ''} data-remark="${it.r ? it.r.id : 'draft'}"`;
    for (const [i, { b }] of rects.entries()) svg += markPath(it.place.shape, b, i, rnd, wall + 6, attrs, ink.stored, `stroke:${ink.paint}`);
    // The written line: right of its source line's end, in that line's last painted row.
    const lastRow = rects[rects.length - 1].row, el = tv.lineEl(lastRow)!;
    const lineRg = document.createRange(); lineRg.selectNodeContents(el);
    const lr = [...lineRg.getClientRects()].filter(b => b.width > 0), end = lr.length ? to(lr[lr.length - 1]) : rects[rects.length - 1].b;
    const lastMark = rects[rects.length - 1].b, h = end.b - end.t || parseFloat(cs.lineHeight) || 19;
    const band = (bx: Box) => bx.b > end.t + 1 && bx.t < end.b - 1;
    let x = Math.max(end.r, band(lastMark) ? lastMark.r + (it.place.shape === 'ring' ? h * 0.45 : 0) : 0) + h * 0.5;
    for (const o of obstacles) if (band(o) && o.l < x + h && o.r > end.r - 1) x = Math.max(x, o.r + 4);
    for (const t of taken) if (band(t) && x < t.r + 4) x = t.r + h * 0.4;
    const fs = Math.max(10, Math.min(h * 0.8, 14)), y = end.t + (h - fs * 1.3) / 2;
    const right = Math.min(wall, ...obstacles.filter(o => band(o) && o.l > x - 1).map(o => o.l - 4));
    const btn = noteButton(it.r, ink.paint, x, y, fs);
    if (it.editing) { btn.classList.add('edit'); btn.setAttribute('aria-label', `${btn.getAttribute('aria-label')} · ${uiText('remark.editing')}`); btn.title = uiText('remark.editing') }
    nIn.append(btn);
    fitNote(btn, it.r, right - x, fs);
    // A line that runs to the edge: the initial at the edge, over the end of the line's own row.
    if (btn.offsetWidth > right - x + 1) btn.style.left = `${f1(Math.max(0, right - btn.offsetWidth))}px`;
    const bl = parseFloat(btn.style.left);
    taken.push({ l: bl, t: end.t, r: bl + btn.offsetWidth, b: end.b });
  }
  if (svg) mIn.insertAdjacentHTML('afterbegin', `<svg aria-hidden="true" style="width:${f1(wall + 8)}px;height:${f1(Math.max(hl.scrollHeight, ta.scrollHeight))}px">${svg}</svg>`);
}
/** The written line of a remark in the editor, when drawn there and the editor is shown. */
export function textNote(id: number | 'draft'): HTMLElement | null {
  if (!tv || !tv.wrap.clientWidth) return null;
  return tvNotes.querySelector<HTMLElement>(`.ak-rmn[data-remark="${id}"]`);
}
/** Scroll the editor so source row `row` is in view (a third from the top), without moving the caret. */
export function textReveal(row: number) {
  const el = tv?.lineEl(row);
  if (!tv || !el) return;
  const r = el.getBoundingClientRect(), w = tv.ta.getBoundingClientRect();
  if (r.top >= w.top && r.bottom <= w.bottom) return;
  tv.ta.scrollTop += r.top - w.top - tv.ta.clientHeight / 3;
  tv.hl.scrollTop = tv.ta.scrollTop;
  drawText();
}
/** The editor's selection as source rows and columns, or null (none, empty, or the editor not focused). */
export function textSelection(): { row: number; col: number; row2: number; col2: number; rect: DOMRect } | null {
  if (!tv || document.activeElement !== tv.ta || !tv.wrap.clientWidth || !tv.ta.clientWidth || tv.ta.selectionStart === tv.ta.selectionEnd || tv.ta.readOnly) return null;
  const v = tv.ta.value, rc = (pos: number) => { const before = v.slice(0, pos), row = before.split('\n').length - 1; return { row, col: Array.from(before.slice(before.lastIndexOf('\n') + 1)).length } };
  const a = rc(tv.ta.selectionStart), b = rc(tv.ta.selectionEnd);
  const rects = [...textRects(a.row, a.col, a.row === b.row ? b.col : Infinity), ...(b.row !== a.row ? textRects(b.row, 0, b.col) : [])];
  if (!rects.some(x => x.width > 0)) return null;
  let l = Infinity, t = Infinity, r = -Infinity, bt = -Infinity;
  for (const x of rects) { l = Math.min(l, x.left); t = Math.min(t, x.top); r = Math.max(r, x.right); bt = Math.max(bt, x.bottom) }
  return { row: a.row, col: a.col, row2: b.row, col2: b.col, rect: new DOMRect(l, t, r - l, bt - t) };
}

export function initRemarkMarks() {
  // Someone else talked on a song in view: its layer is read again (a reply, a new remark, Klaar).
  let t = 0;
  onLive(e => {
    if (e.type !== 'changed' || (e.topic !== 'talk' && e.topic !== 'songs')) return;
    clearTimeout(t);
    t = window.setTimeout(() => { for (const song of new Set([...surfaces.values()].map(c => c.song).concat(tv?.ctx()?.song ?? []))) void loadRemarks(song, true) }, 400);
  });
  on('me', () => { gen++; layers.clear(); loadFailed.clear(); revTexts.clear(); refetched.clear(); draft = null; for (const r of surfaces.keys()) r.querySelectorAll('.ak-rmk').forEach(e => e.remove()); surfaces.clear(); tvLast.clear(); tvDashed.clear(); drawText() });
}
