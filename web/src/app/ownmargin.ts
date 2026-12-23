import { t as uiText } from './i18n.ts';
// Own kanttekeningen on the sheet (P61 A/B, DESIGN §4d, UX §4ai): a member's
// private note at one place in one version of a song. Kept apart from the
// band's text (GET/POST/PUT/DELETE /api/margin/{song}); only the author's
// pages ever receive one. Drawn as an overlay after each render, so a note
// never moves the shared layout (page breaks, Samen's strips): in the margin
// beside its lines when the sheet has one and there is room, else a small
// marker with a lock beside its first line. A band revision keeps the anchor:
// the page places the note again when that is certain (song/ownmargin.ts) and
// saves the new place; otherwise it waits under Nog te plaatsen.
// Paper (leader, 22 Dec): with Meeprinten on, my own notes print on my own
// paper, written out in full beside their lines; a print for someone else
// (Voor wie, core.ts standIn) never carries them.

import { api, esc, on, standIn, toast } from './core.ts';
import { bandReadonly } from './bandgate.ts';
import { icon } from './icons.ts';
import { onLive } from './live.ts';
import { moveAnchor, type OwnAnchor } from '../song/ownmargin.ts';
import { sectionSpans } from '../song/kant.ts';

export interface OwnNote { id: number; row: number; band: boolean; rev_id: number; from: number; to: number; whole: boolean; text: string; rev: number; updated_at: number }
/** What a rendered surface shows: the song, its version row (the song itself: the Bandversie),
 *  the revision its text was saved as, that text, and whether it is that revision unchanged. */
export interface OwnCtx { song: number; row: number; rev: number; text: string; saved: boolean }
/** A note as placed on the text shown now; at null: Nog te plaatsen (was: its former section). */
export interface Placed { note: OwnNote; at: OwnAnchor | null; was: string }

const HIDE = 'akkoord.ownmargin.hidden';
const notes = new Map<number, { list: OwnNote[]; loading?: Promise<void> }>();
const bodies = new Map<string, Promise<string | null>>(); // `${row}:${rev}` → the revision's text
const placed = new Map<string, Placed[]>(); // ctx key → placement
const surfaces = new Map<HTMLElement, OwnCtx>();
let gen = 0; // a sign-out or band switch: late answers are dropped
let hidden = (() => { try { return localStorage.getItem(HIDE) === '1' } catch { return false } })();
const changed: (() => void)[] = [];

const ctxKey = (c: OwnCtx) => `${c.song}:${c.row}:${c.rev}:${c.text.length}:${hash(c.text)}`;
function hash(s: string) { let h = 0; for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0; return h }
/** Is this note on the version shown? The song row itself stands for its Bandversie. */
const onRow = (n: OwnNote, c: OwnCtx) => n.row === c.row || (c.row === c.song && n.band);

function load(song: number): Promise<void> {
  let s = notes.get(song);
  if (!s) notes.set(song, s = { list: [] });
  if (s.loading) return s.loading;
  const g = gen;
  return s.loading = api<OwnNote[]>('GET', `/api/margin/${song}`, undefined, true).then(r => {
    if (g !== gen) return;
    if (r.ok && Array.isArray(r.j)) s!.list = r.j;
    for (const k of [...placed.keys()]) if (k.startsWith(song + ':')) placed.delete(k);
  }).finally(() => { if (notes.get(song) === s) s!.loading = undefined; redraw() });
}
function revBody(row: number, rev: number): Promise<string | null> {
  const k = `${row}:${rev}`;
  let p = bodies.get(k);
  if (!p) bodies.set(k, p = api<{ body: string }>('GET', `/api/songs/${row}/revisions/${rev}`, undefined, true).then(r => r.ok ? r.j.body : null));
  return p;
}
const sectionAt = (src: string, row: number) => sectionSpans(src).find(s => s.head === row || (s.first !== undefined && s.last !== undefined && row >= s.first && row <= s.last))?.name ?? '';

/** Where each of my notes on this version lands in the text shown (async: an older revision is fetched once). */
async function place(c: OwnCtx): Promise<Placed[]> {
  const k = ctxKey(c), have = placed.get(k);
  if (have) return have;
  const g = gen, out: Placed[] = [];
  for (const n of notes.get(c.song)?.list ?? []) {
    if (!onRow(n, c)) continue;
    const a: OwnAnchor = { from: n.from, to: n.to, whole: n.whole };
    const base = n.rev_id === c.rev && c.saved ? c.text : await revBody(n.row, n.rev_id);
    if (g !== gen) return [];
    if (base == null) { out.push({ note: n, at: null, was: '' }); continue }
    const at = moveAnchor(base, c.text, a), was = sectionAt(base, n.from);
    out.push({ note: n, at, was });
    // A certain new place on the saved revision is kept: the note follows the band's text.
    if (at && c.saved && !bandReadonly() && (n.rev_id !== c.rev || at.from !== n.from || at.to !== n.to)) void keepPlace(c, n, at);
  }
  placed.set(k, out);
  return out;
}
async function keepPlace(c: OwnCtx, n: OwnNote, at: OwnAnchor) {
  const g = gen;
  const r = await api<OwnNote>('PUT', `/api/margin/${c.song}/${n.id}`, { base: n.rev, rev_id: c.rev, ...at, text: n.text }, true);
  if (g !== gen || !r.ok) return;
  Object.assign(n, r.j);
}

// ---------- drawing ----------
const CSS = `
.ak-own{--ak-own:#7a4b9e}
:is(#pages.screen,#stage:is([data-light=dark],[data-light=amber],[data-light=red])) .ak-own{--ak-own:var(--st-note,#d9b8f2)}
.ak-page .ak-b>.ak-own{position:absolute;pointer-events:none;z-index:2}
.ak-own .ak-ob{position:absolute;border-left:1.5px dotted var(--ak-own);opacity:.8}
.ak-own .ak-ko{position:absolute;right:0;pointer-events:auto;cursor:pointer;color:var(--ak-own);font-family:"Segoe Print","Bradley Hand","Comic Sans MS",cursive,sans-serif;white-space:normal;overflow:hidden;overflow-wrap:anywhere;padding-left:.2em;border:0;background:none;text-align:left}
.ak-own .ak-ko svg,.ak-own .ak-kom svg{width:.85em;height:.85em;vertical-align:-.1em;margin-right:.2em;fill:none;stroke:currentColor;stroke-width:2.2}
.ak-own .ak-kom{position:absolute;pointer-events:auto;cursor:pointer;display:flex;align-items:center;justify-content:center;padding:0;border:0;border-radius:.35em;background:color-mix(in srgb,var(--ak-own) 14%,transparent);color:var(--ak-own);font:inherit}
.ak-own .ak-kom svg{margin:0}
@media print{.ak-own:not(.ak-own-p){display:none}}
.ak-own-p .ak-ko{pointer-events:none}
.ak-own-p .ak-ko svg{stroke:currentColor}
#ownNotes .ownList{list-style:none;margin:0 0 12px;padding:0;display:grid;gap:8px}
#ownNotes .ownList li{display:grid;gap:4px;padding:8px 10px;border:1px solid var(--line);border-radius:10px}
#ownNotes .on-t{display:flex;align-items:flex-start;gap:6px;overflow-wrap:anywhere}
#ownNotes .on-t svg,#ownNotes>p svg{width:15px;height:15px;flex:none;color:var(--ak-own,#7a4b9e)}
#ownNotes .on-a{display:flex;gap:6px;flex-wrap:wrap}
#ownNotes h4{margin:12px 0 6px}
#ownNotes .chk{display:flex;align-items:center;gap:8px;min-height:44px}
`;
export function css() { if (!document.getElementById('ownCss')) { const s = document.createElement('style'); s.id = 'ownCss'; s.textContent = CSS; document.head.append(s) } }

/** The rendered element of a source row on these pages: a header, a line, or a chord line over its lyric. */
function rowEl(pages: HTMLElement[], r: number): HTMLElement | null {
  for (const pg of pages) { const e = pg.querySelector<HTMLElement>(`.ak-sh[data-hr="${r}"],[data-r="${r}"],[data-ln="${r}"]`); if (e) return e }
  return null;
}
const pagesOf = (root: HTMLElement) => [...root.querySelectorAll<HTMLElement>('.ak-page')];
/** The bottom of a line in its block: a chord line includes the lyric under it. */
function bottomOf(el: HTMLElement): number {
  const ly = el.matches('.ak-cl') && el.nextElementSibling?.matches('.ak-ly') ? el.nextElementSibling as HTMLElement : el;
  return ly.offsetTop + ly.offsetHeight;
}
/** The right edge (in block px) of what is written on a line and its lyric. */
function inkRight(el: HTMLElement): number {
  let right = 0;
  for (const e of [el, el.nextElementSibling?.matches('.ak-ly') && el.matches('.ak-cl') ? el.nextElementSibling as HTMLElement : null]) {
    if (!e) continue;
    const rg = document.createRange(); rg.selectNodeContents(e);
    const b = e.closest<HTMLElement>('.ak-b')!.getBoundingClientRect(), s = b.width / (e.closest<HTMLElement>('.ak-b')!.offsetWidth || 1) || 1;
    for (const r of rg.getClientRects()) right = Math.max(right, (r.right - b.left) / s);
  }
  return right;
}
const lockSvg = () => icon('lock');

type Box = { l: number; t: number; r: number; b: number };
/** What is written on a page, in the block's px: every word, chord and mark (not my own ink layer). */
function written(sec: HTMLElement): { boxes: Box[]; page: Box } {
  const pg = sec.closest<HTMLElement>('.ak-page')!, sb = sec.getBoundingClientRect(), s = sb.width / (sec.offsetWidth || 1) || 1;
  const to = (r: DOMRect | DOMRectReadOnly): Box => ({ l: (r.left - sb.left) / s, t: (r.top - sb.top) / s, r: (r.right - sb.left) / s, b: (r.bottom - sb.top) / s });
  const boxes: Box[] = [];
  const w = document.createTreeWalker(pg, NodeFilter.SHOW_TEXT);
  for (let n = w.nextNode() as Text | null; n; n = w.nextNode() as Text | null) {
    const t = n.data, a = t.search(/\S/);
    if (a < 0 || n.parentElement?.closest('.ak-own:not(.ak-own-p),.ak-own-p .ak-ko[style*="visibility:hidden"]')) continue;
    const rg = document.createRange(); rg.setStart(n, a); rg.setEnd(n, t.trimEnd().length);
    for (const r of rg.getClientRects()) if (r.width || r.height) boxes.push(to(r));
  }
  for (const e of pg.querySelectorAll<HTMLElement>('.ak-kd,.ak-kb,.ak-holes i,svg:not(.ak-ink)')) {
    if (e.closest('.ak-ko[style*="visibility:hidden"]')) continue;
    const r = e.getBoundingClientRect(); if (r.width || r.height) boxes.push(to(r));
  }
  return { boxes, page: to(pg.getBoundingClientRect()) };
}
/**
 * Where an own note goes on paper when the margin is not free: beside its lines past their
 * words, else right below the line, else the nearest free space below it (above it only
 * when the page has none below).
 * The note is measured at each width; a spot must cover nothing written and stay on the page.
 * null: no room anywhere near (the note is then left off this sheet, never laid over text).
 */
function paperSpot(sec: HTMLElement, ko: HTMLElement, top: number, bottom: number, row: number): { x: number; y: number; h: number } | null {
  const { boxes, page } = written(sec), W = sec.offsetWidth, MIN = 60, pad = 4;
  const need = (w: number) => { ko.style.width = `${w}px`; ko.style.maxHeight = 'none'; return ko.scrollHeight };
  const clear = (x: number, y: number, h: number) => y >= page.t && y + h <= page.b && x >= page.l &&
    !boxes.some(b => b.r > x - 2 && b.l < W && b.b > y + 1 && b.t < y + h - 1);
  /** Past the words of the rows y..y+h covers, growing as the note wraps. */
  const beside = (y: number, h0: number) => {
    let h = h0, x = 0;
    for (let i = 0; i < 6; i++) {
      const ink = Math.max(0, ...boxes.filter(b => b.l < W && b.r > 0 && b.b > y + 1 && b.t < y + h - 1).map(b => b.r));
      x = ink ? ink + 6 : 0;
      if (W - x < MIN) return null;
      const n = need(W - x);
      if (n <= h) break;
      h = n;
    }
    return clear(x, y, h) ? { x, y, h } : null;
  };
  const near = beside(top, Math.max(row, bottom - top));
  if (near) return near;
  const below = need(W);
  if (clear(0, bottom + pad / 2, below)) return { x: 0, y: bottom + pad / 2, h: below };
  // The nearest free space below the line, row by row; only when the page has none, above it.
  const ys = new Set<number>([bottom + pad / 2]);
  for (const b of boxes) if (b.l < W && b.r > 0) { ys.add(Math.round(b.t)); ys.add(Math.round(b.b) + 1) }
  const all = [...ys].filter(y => y >= page.t && y < page.b);
  for (const y of [...all.filter(y => y >= bottom).sort((a, b) => a - b), ...all.filter(y => y < bottom && y + row <= top).sort((a, b) => b - a)]) {
    const s = beside(y, row);
    if (s) return s;
  }
  return null;
}

/** Draw my placed notes on pages. paper: a print on my own paper, every note written out
 *  (no buttons, no markers: a sheet cannot be tapped). */
function drawPages(pages: HTMLElement[], list: Placed[], paper = false) {
  for (const pg of pages) pg.querySelectorAll('.ak-own').forEach(e => e.remove());
  if (hidden) return;
  css();
  for (const p of list) {
    if (!p.at) continue;
    const first = rowEl(pages, p.at.from), last = p.at.whole ? first : rowEl(pages, p.at.to);
    const sec = first?.closest<HTMLElement>('.ak-b');
    if (!first || !sec) continue;
    const top = first.offsetTop, bottom = p.at.whole ? sec.offsetHeight : last?.closest('.ak-b') === sec ? bottomOf(last!) : sec.offsetHeight;
    const row = first.offsetHeight || 16;
    const box = document.createElement('div');
    box.className = 'ak-own'; box.style.cssText = 'left:0;top:0;width:100%;height:100%';
    // The margin of the band's notes, when the sheet has one wide enough to write in.
    const band = [...sec.querySelectorAll<HTMLElement>(':scope>.ak-kt')];
    const width = sec.classList.contains('ak-km') ? Math.max(0, ...pages.flatMap(pg => [...pg.querySelectorAll<HTMLElement>('.ak-b>.ak-kt')]).map(k => k.offsetWidth)) : 0;
    const free = width >= 60 && !band.some(k => k.offsetTop < bottom && k.offsetTop + k.offsetHeight > top);
    const label = `${uiText('ownNotes.ownNote')}: ${p.note.text}`;
    if (paper) {
      // On paper: in the margin when it is free; else beside the line past its words, below
      // the line, or in the nearest free space; never over chords or words. No room: left off.
      box.classList.add('ak-own-p');
      const fs = `line-height:${row}px;font-size:${(row * 0.62).toFixed(1)}px`;
      box.innerHTML = `<span class="ak-ko" data-own="${p.note.id}" style="top:0;left:0;right:auto;visibility:hidden;${fs}">${lockSvg()}${esc(p.note.text)}</span>`;
      sec.append(box);
      const ko = box.firstElementChild as HTMLElement;
      const spot = free ? { x: sec.offsetWidth - width, y: top, h: Math.max(row, bottom - top) } : paperSpot(sec, ko, top, bottom, row);
      if (!spot) { box.remove(); continue }
      ko.style.cssText = `top:${spot.y}px;left:${spot.x}px;right:auto;width:${sec.offsetWidth - spot.x}px;max-height:${spot.h}px;${fs}`;
      if (spot.y < bottom && spot.y + spot.h > top) ko.insertAdjacentHTML('beforebegin', `<span class="ak-ob" style="left:${spot.x - 3}px;top:${top}px;height:${bottom - top}px"></span>`);
      continue;
    } else if (free) {
      const x = sec.offsetWidth - width;
      box.innerHTML = `<span class="ak-ob" style="left:${x - 3}px;top:${top}px;height:${bottom - top}px"></span>` +
        `<button type="button" class="ak-ko" data-own="${p.note.id}" aria-label="${esc(label)}" title="${esc(uiText('ownNotes.onlyYouSee'))}" style="top:${top}px;width:${width}px;max-height:${Math.max(row, bottom - top)}px;line-height:${row}px;font-size:${(row * 0.62).toFixed(1)}px">${lockSvg()}${esc(p.note.text)}</button>`;
    } else {
      // A marker beside the first line: in the margin when there is one, else just past the line's text.
      const size = Math.round(row * 0.9);
      const taken = [...sec.querySelectorAll<HTMLElement>(':scope>.ak-kd')].some(k => Math.abs(k.offsetTop - top) < row / 2);
      let x = sec.classList.contains('ak-km') ? sec.offsetWidth - size - (taken ? size + 4 : 0) : inkRight(first) + 6;
      x = Math.max(0, Math.min(x, sec.offsetWidth - size));
      box.innerHTML = `<span class="ak-ob" style="left:${x - 3}px;top:${top}px;height:${bottom - top}px"></span>` +
        `<button type="button" class="ak-kom" data-own="${p.note.id}" aria-label="${esc(label)}" title="${esc(p.note.text)}" style="left:${x}px;top:${top + (row - size) / 2}px;width:${size}px;height:${size}px">${lockSvg()}</button>`;
    }
    sec.append(box);
  }
}
function drawRoot(root: HTMLElement, list: Placed[]) { drawPages(pagesOf(root), list) }
function redraw() {
  for (const [root, c] of [...surfaces]) {
    if (!root.isConnected) { surfaces.delete(root); continue }
    void place(c).then(list => { if (surfaces.get(root) === c) drawRoot(root, list) });
  }
  for (const f of changed) f();
}

/** Call after each render of a surface (the song page, Podium). null: nothing of mine here
 *  (an old revision, someone else's sheet, a song on this device only). */
export function ownAttach(root: HTMLElement, c: OwnCtx | null) {
  if (!c) { surfaces.delete(root); root.querySelectorAll('.ak-own').forEach(e => e.remove()); return }
  surfaces.set(root, c);
  if (!notes.has(c.song)) { void load(c.song); return }
  void place(c).then(list => { if (surfaces.get(root) === c) drawRoot(root, list) });
}

/**
 * Print on my own paper (Meeprinten on): each song's pages in the print box get my
 * notes on the version printed. Never while a print renders for someone else
 * (standIn) or when the caller says it is for someone else; never for a song I
 * have no notes on. A song whose notes fail to load prints without them.
 */
export async function ownPrint(box: HTMLElement, songs: { ctx: OwnCtx; pages: HTMLElement[] }[], forOther: boolean) {
  for (const pg of pagesOf(box)) pg.querySelectorAll('.ak-own').forEach(e => e.remove());
  if (forOther || standIn() || hidden || !songs.length) return;
  const g = gen;
  const placedAll = await Promise.all(songs.map(async s => {
    if (!notes.has(s.ctx.song)) await load(s.ctx.song).catch(() => null);
    return (notes.get(s.ctx.song)?.list.length ?? 0) ? place(s.ctx).catch(() => [] as Placed[]) : [] as Placed[];
  }));
  if (g !== gen || standIn()) return;
  // The print box is display:none on screen: lay it out off-screen just to measure.
  const old = box.style.cssText;
  box.style.cssText = 'display:block;position:absolute;left:-100000px;top:0';
  songs.forEach((s, i) => { if (placedAll[i].length) drawPages(s.pages, placedAll[i], true) });
  box.style.cssText = old;
}

// ---------- the author's actions ----------
/** My notes on the song with where they are now on the shown text. */
export async function ownList(c: OwnCtx): Promise<Placed[]> {
  if (!notes.has(c.song)) await load(c.song);
  return place(c);
}
export const ownCount = (song: number) => notes.get(song)?.list.length ?? 0;
export const ownNote = (song: number, id: number) => notes.get(song)?.list.find(n => n.id === id);
/** Where a note is now on the surface (its rows on the text shown), if placed. */
export function ownPlacedAt(c: OwnCtx, id: number): OwnAnchor | null {
  return placed.get(ctxKey(c))?.find(p => p.note.id === id)?.at ?? null;
}
function settle(song: number, n?: OwnNote, gone?: number) {
  const s = notes.get(song) ?? { list: [] };
  notes.set(song, s);
  if (gone != null) s.list = s.list.filter(x => x.id !== gone);
  if (n) { const i = s.list.findIndex(x => x.id === n.id); if (i < 0) s.list.push(n); else s.list[i] = n }
  for (const k of [...placed.keys()]) if (k.startsWith(song + ':')) placed.delete(k);
  redraw();
}
/** Save a new own note on the shown revision; false when it did not save (the reason was said). */
export async function ownAdd(c: OwnCtx, at: OwnAnchor, text: string): Promise<boolean> {
  if (!c.saved) { toast(uiText('ownNotes.saveSongFirst'), 6000, 'shake'); return false }
  const r = await api<OwnNote>('POST', `/api/margin/${c.song}`, { rev_id: c.rev, ...at, text }, true);
  if (!r.ok) { toast(r.status ? uiText('ownNotes.notSaved') : uiText('ownNotes.notSavedOffline'), 6000, 'shake'); return false }
  settle(c.song, r.j);
  return true;
}
/** Change a note's text or place (on the shown revision). A stale base keeps what was typed. */
export async function ownEdit(c: OwnCtx, id: number, at: OwnAnchor, text: string): Promise<boolean> {
  const n = ownNote(c.song, id);
  if (!n) return false;
  if (!c.saved) { toast(uiText('ownNotes.saveSongFirst'), 6000, 'shake'); return false }
  const r = await api<OwnNote>('PUT', `/api/margin/${c.song}/${id}`, { base: n.rev, rev_id: c.rev, ...at, text }, true);
  if (r.status === 409) { settle(c.song, r.j.current); toast(uiText('ownNotes.changedElsewhere'), 6000, 'shake'); return false }
  if (!r.ok) { toast(r.status ? uiText('ownNotes.notSaved') : uiText('ownNotes.notSavedOffline'), 6000, 'shake'); return false }
  settle(c.song, r.j);
  return true;
}
export async function ownRemove(song: number, id: number): Promise<boolean> {
  const r = await api('DELETE', `/api/margin/${song}/${id}`, undefined, true);
  if (!r.ok && r.status !== 404) { toast(uiText('ownNotes.notSaved'), 5000, 'shake'); return false }
  settle(song, undefined, id);
  return true;
}
export const ownHidden = () => hidden;
/** Eigen kanttekeningen tonen, for this screen (device). */
export function setOwnHidden(v: boolean) { hidden = v; try { localStorage.setItem(HIDE, v ? '1' : '0') } catch { /* full */ } redraw() }
/** Run f when my notes or their places change (the Mijn kanttekeningen panel). */
export function onOwnChange(f: () => void) { changed.push(f) }

export function initOwnMargin() {
  // Only my own pages hear of my notes changing (the server sends it to nobody else).
  onLive(e => {
    if (e.type !== 'changed' || e.topic !== 'margin') return;
    const m = /^\/api\/margin\/(\d+)/.exec(e.path ?? '');
    if (m && notes.has(+m[1])) { notes.delete(+m[1]); void load(+m[1]) }
  });
  on('me', () => { gen++; notes.clear(); bodies.clear(); placed.clear(); for (const r of surfaces.keys()) r.querySelectorAll('.ak-own').forEach(e => e.remove()); surfaces.clear() });
}
