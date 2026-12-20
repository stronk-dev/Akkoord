// Ink: stylus notes on the sheet (docs/UX.md §4c).
//
// Strokes are anchored to a section (name + occurrence) and a line key (see
// lineKeys in song/layout.ts), with points in units of one text row measured
// from the section's left edge and the anchor line's top. So ink follows the
// sheet into every layout: preview, print, stage pages or scroll, any size.
//
// Layers: one per member plus the band layer (0). Each member saves only their
// own layer or the band layer. The pointer tool is never saved: it is relayed
// over the live channel and fades out.

import { $, api, app, esc, toast, on } from './core.ts';
import { avatar } from './avatar.ts';
import { icon } from './icons.ts';
import { onLive, relay } from './live.ts';

export interface Stroke {
  id: string; tool: 'pen' | 'hl'; color?: string; w: number;
  s: string; o: number; k: string; p: number[][]; t?: number;
}
/** part: a former member's kept layer ("Partij van Sanne (drums)", lineup.ts), read-only. */
interface Layer { layer: number; name: string; part?: string; rev: number; strokes: Stroke[]; updated_by?: string }
type Tool = 'pen' | 'hl' | 'eraser' | 'ptr';

const COLORS = ['#1d1a17', '#c0392b', '#2f5fa7', '#2e8b57'];
const HL = '#f5c400';
const PREFS = 'akkoord.ink';
const FADE = 4000;

/** Each song shown has its own ink: its layers, undo and unsaved changes. The song page
 *  and Podium in a gig can show two different songs at once, and a rerender of one must
 *  never clear the other's fresh strokes. */
interface SongInk { layers: Map<number, Layer>; loaded: boolean; loading?: Promise<void>; undo: Undo[]; pending: Map<number, { add: Set<string>; del: Set<string> }>; saveT: Map<number, number> }
type Undo = { layer: number; add?: Stroke; del?: Stroke };
const songs = new Map<number, SongInk>();
function ink(id: number): SongInk {
  let s = songs.get(id);
  if (!s) songs.set(id, s = { layers: new Map(), loaded: false, undo: [], pending: new Map(), saveT: new Map() });
  return s;
}
/** The song the pen bar works on: the surface drawn on last, else the one attached last. */
let songId: number | null = null;
let activeRoot: HTMLElement | null = null; // the surface drawn on last
const rootSong = new Map<HTMLElement, number | null>();
/** The song a rendered page belongs to (through its root). */
function songOf(page: HTMLElement): number | null {
  for (const [r, id] of rootSong) if (r.contains(page)) return id;
  return null;
}
let on_ = false; // pencil mode
let tool: Tool = 'pen', color = COLORS[1], target: 'me' | 'band' = 'me';
const prefs: { hidden: number[]; print: boolean } = (() => { try { return { hidden: [], print: false, ...JSON.parse(localStorage.getItem(PREFS) ?? '{}') } } catch { return { hidden: [], print: false } } })();
const savePrefs = () => { try { localStorage.setItem(PREFS, JSON.stringify(prefs)) } catch { /* full */ } };
const roots = new Set<HTMLElement>(); // containers with rendered pages we draw on
// Live pointer strokes from others and our own: id -> stroke + fade info.
const ghosts = new Map<string, { st: Stroke; by: string; at: number; song: number }>();

const myLayer = () => (target === 'band' ? 0 : app.me?.id ?? -1);
const uid = () => Math.random().toString(36).slice(2, 10);

// ---------- data ----------
function load(id: number): Promise<void> {
  const s = ink(id);
  return s.loading ??= fetchInk(id).finally(() => { if (songs.get(id) === s) s.loading = undefined });
}
async function fetchInk(id: number) {
  const r = await api<Layer[]>('GET', `/api/ink/${id}`, undefined, true);
  const { layers, pending } = ink(id);
  if (!r.ok || !app.me) return;
  // Strokes drawn here but not saved yet (the save waits 700 ms) stay: a reload
  // because someone else saved must never take a fresh stroke off the sheet.
  const old = new Map(layers);
  layers.clear();
  for (const l of r.j) layers.set(l.layer, l);
  for (const [n, p] of pending) {
    const mine = old.get(n);
    if (!mine) continue;
    const cur = layers.get(n);
    if (cur) cur.strokes = keepLocal(cur.strokes, mine.strokes, p); else layers.set(n, mine);
  }
  ink(id).loaded = true;
  redrawAll();
}

/** The server's strokes minus what we erased, plus what we drew that it lacks. */
function keepLocal(server: Stroke[], local: Stroke[], p: { add: Set<string>; del: Set<string> } | undefined): Stroke[] {
  const out = server.filter(s => !p?.del.has(s.id));
  for (const s of local) if (p?.add.has(s.id) && !out.some(x => x.id === s.id)) out.push(s);
  return out;
}
function touched(id: number, layer: number) { const { pending } = ink(id); if (!pending.has(layer)) pending.set(layer, { add: new Set(), del: new Set() }); return pending.get(layer)! }
function queueSave(id: number, layer: number) {
  const { saveT } = ink(id);
  clearTimeout(saveT.get(layer));
  saveT.set(layer, window.setTimeout(() => save(id, layer), 700));
}
async function save(id: number, layer: number, tries = 0) {
  const { layers, pending } = ink(id), l = layers.get(layer);
  if (!l) return;
  const sent = new Set(l.strokes.map(s => s.id));
  const r = await api<Layer>('PUT', `/api/ink/${id}/${layer}`, { base: l.rev, strokes: l.strokes }, true);
  if (songs.get(id)?.layers !== layers) return; // signed out meanwhile
  const now = layers.get(layer) ?? l; // a reload meanwhile replaced the layer object
  if (r.ok) {
    now.rev = r.j.rev;
    // Only what this save carried is settled; a stroke drawn while it was on its way stays pending.
    const p = pending.get(layer);
    if (p) { for (const sid of [...p.add]) if (sent.has(sid)) p.add.delete(sid); for (const sid of [...p.del]) if (!sent.has(sid)) p.del.delete(sid); if (!p.add.size && !p.del.size) pending.delete(layer) }
    return;
  }
  if (r.status === 409 && tries < 3) {
    // Someone else drew on the band layer meanwhile: keep both, minus what we erased.
    const cur: Layer = r.j.current ?? r.j;
    now.rev = cur.rev; now.strokes = keepLocal(cur.strokes ?? [], now.strokes, pending.get(layer));
    redrawAll();
    return save(id, layer, tries + 1);
  }
  if (!r.status) { queueSave(id, layer); return } // offline: try again later
  toast('Tekening opslaan lukte niet.', 5000, 'shake');
}

function addStroke(id: number, layer: number, st: Stroke, record = true) {
  const { layers, undo } = ink(id);
  let l = layers.get(layer);
  if (!l) { l = { layer, name: layer ? app.me?.name ?? '' : '', rev: 0, strokes: [] }; layers.set(layer, l) }
  l.strokes.push(st);
  touched(id, layer).add.add(st.id);
  if (record) undo.push({ layer, add: st });
  queueSave(id, layer);
}
function delStroke(id: number, layer: number, sid: string, record = true) {
  const { layers, undo } = ink(id), l = layers.get(layer);
  const i = l?.strokes.findIndex(s => s.id === sid) ?? -1;
  if (!l || i < 0) return;
  const [st] = l.strokes.splice(i, 1);
  const p = touched(id, layer); p.del.add(sid); p.add.delete(sid);
  if (record) undo.push({ layer, del: st });
  queueSave(id, layer);
}

// ---------- geometry ----------
/** Row height (px, unscaled) of the text on a page. */
function rowOf(page: HTMLElement): number {
  const el = page.querySelector<HTMLElement>('.ak-cl,.ak-ly,.ak-lb,.ak-tb');
  return el?.offsetHeight || parseFloat(getComputedStyle(page).fontSize) * 1.2 || 16;
}
interface Anchor { sec: HTMLElement; x0: number; y0: number }
/** Where a stroke's origin sits on this page, or null if its anchor isn't here. */
function anchorOn(page: HTMLElement, st: Stroke): Anchor | null {
  const secs = [...page.querySelectorAll<HTMLElement>(`.ak-b`)].filter(s => s.dataset.s === st.s);
  // Only the stroke's own occurrence: a mark on the second chorus never shows
  // on the first one, also when a stage shows only some pages. A mark whose
  // section was removed is not drawn.
  for (const sec of secs.filter(s => +(s.dataset.o ?? 0) === st.o)) {
    if (!st.k) { if (sec.querySelector('.ak-sh') || !+(sec.dataset.o ?? 0)) return { sec, x0: sec.offsetLeft, y0: sec.offsetTop }; continue }
    const ln = [...sec.querySelectorAll<HTMLElement>('[data-k]')].find(e => e.dataset.k === st.k);
    if (ln) return { sec, x0: sec.offsetLeft, y0: sec.offsetTop + ln.offsetTop };
  }
  return null;
}
/** Page-local (unscaled) coordinates of a client point. */
function local(page: HTMLElement, cx: number, cy: number) {
  const r = page.getBoundingClientRect(), s = r.width / page.offsetWidth || 1;
  return { x: (cx - r.left) / s, y: (cy - r.top) / s };
}
/** The section a page point belongs to (under it, or the nearest), and its anchor line. */
function anchorAt(page: HTMLElement, x: number, y: number): { s: string; o: number; k: string; x0: number; y0: number } | null {
  let best: HTMLElement | null = null, bd = Infinity;
  for (const sec of page.querySelectorAll<HTMLElement>('.ak-b')) {
    const dx = Math.max(sec.offsetLeft - x, 0, x - sec.offsetLeft - sec.offsetWidth);
    const dy = Math.max(sec.offsetTop - y, 0, y - sec.offsetTop - sec.offsetHeight);
    const d = Math.hypot(dx, dy);
    if (d < bd) { bd = d; best = sec }
  }
  if (!best) return null;
  let k = '', y0 = best.offsetTop, ld = Infinity;
  // A chord+lyric pair is one anchor (key on the chord row); its lyric row counts too.
  for (const ln of best.querySelectorAll<HTMLElement>('[data-k],[data-k2]')) {
    const mid = best.offsetTop + ln.offsetTop + ln.offsetHeight / 2, d = Math.abs(y - mid);
    if (d >= ld) continue;
    const head = ln.dataset.k ? ln : ln.nextElementSibling as HTMLElement;
    ld = d; k = ln.dataset.k ?? ln.dataset.k2!; y0 = best.offsetTop + head.offsetTop;
  }
  return { s: best.dataset.s ?? '', o: +(best.dataset.o ?? 0), k, x0: best.offsetLeft, y0 };
}

// Ramer–Douglas–Peucker, in row units.
function simplify(p: number[][], eps = 0.03): number[][] {
  if (p.length < 3) return p;
  const [a, b] = [p[0], p[p.length - 1]];
  let idx = 0, dmax = 0;
  const L = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1e-9;
  for (let i = 1; i < p.length - 1; i++) {
    const d = Math.abs((b[0] - a[0]) * (a[1] - p[i][1]) - (a[0] - p[i][0]) * (b[1] - a[1])) / L;
    if (d > dmax) { dmax = d; idx = i }
  }
  if (dmax <= eps) return [a, b];
  return [...simplify(p.slice(0, idx + 1), eps).slice(0, -1), ...simplify(p.slice(idx), eps)];
}
const r2 = (n: number) => Math.round(n * 100) / 100;

function pathD(pts: number[][], ox: number, oy: number, row: number): string {
  const P = pts.map(p => [ox + p[0] * row, oy + p[1] * row]);
  if (P.length === 1) return `M${P[0][0]} ${P[0][1]}l0.01 0`;
  let d = `M${P[0][0].toFixed(1)} ${P[0][1].toFixed(1)}`;
  for (let i = 1; i < P.length - 1; i++) {
    const mx = (P[i][0] + P[i + 1][0]) / 2, my = (P[i][1] + P[i + 1][1]) / 2;
    d += `Q${P[i][0].toFixed(1)} ${P[i][1].toFixed(1)} ${mx.toFixed(1)} ${my.toFixed(1)}`;
  }
  const z = P[P.length - 1];
  return d + `L${z[0].toFixed(1)} ${z[1].toFixed(1)}`;
}
function strokeSvg(st: Stroke, a: Anchor, row: number, extra = ''): string {
  const hl = st.tool === 'hl';
  return `<path d="${pathD(st.p, a.x0, a.y0, row)}" fill="none" stroke="${esc(st.color ?? (hl ? HL : COLORS[1]))}" stroke-width="${(st.w * row).toFixed(1)}" stroke-linecap="round" stroke-linejoin="round"${hl ? ' opacity=".38" style="mix-blend-mode:multiply"' : ''}${extra}/>`;
}

// ---------- drawing on rendered pages ----------
function overlay(page: HTMLElement): SVGSVGElement {
  let svg = page.querySelector<SVGSVGElement>(':scope>svg.ak-ink');
  if (!svg) {
    svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.classList.add('ak-ink');
    page.append(svg);
  }
  svg.setAttribute('viewBox', `0 0 ${page.offsetWidth} ${page.offsetHeight}`);
  return svg;
}
function drawPage(page: HTMLElement, id = songOf(page)) {
  const svg = overlay(page), row = rowOf(page);
  let h = '';
  for (const l of id == null ? [] : ink(id).layers.values()) {
    if (prefs.hidden.includes(l.layer)) continue;
    for (const st of l.strokes) { const a = anchorOn(page, st); if (a) h += strokeSvg(st, a, row, ` data-id="${esc(st.id)}" data-l="${l.layer}"`) }
  }
  const now = performance.now();
  for (const [gid, g] of ghosts) {
    if (g.song !== id) continue;
    const a = anchorOn(page, g.st);
    if (!a) continue;
    const op = Math.max(0, 1 - (now - g.at) / FADE);
    h += `<g opacity="${op.toFixed(2)}" data-g="${esc(gid)}">${strokeSvg(g.st, a, row)}`;
    const last = g.st.p[g.st.p.length - 1];
    if (g.by) h += `<text x="${(a.x0 + last[0] * row + 6).toFixed(1)}" y="${(a.y0 + last[1] * row - 6).toFixed(1)}" font-size="${(row * 0.6).toFixed(1)}" fill="${esc(g.st.color ?? COLORS[1])}" font-family="system-ui,sans-serif" font-weight="700">${esc(g.by)}</text>`;
    h += `</g>`;
  }
  svg.innerHTML = h;
}
// A Podium screen of chunks (.ak-screen) holds a page per chunk: ink goes on those.
function pagesIn(root: HTMLElement) { return [...root.querySelectorAll<HTMLElement>('.ak-page')].filter(p => !p.classList.contains('ak-cover') && !p.classList.contains('ak-screen')) }
function redrawAll() {
  for (const r of [...roots]) { if (!r.isConnected) { roots.delete(r); rootSong.delete(r); continue } for (const p of pagesIn(r)) drawPage(p, rootSong.get(r) ?? null) }
  drawBar();
}

/** Call after (re)rendering pages into root. id: the band song shown, or null. */
export function inkAttach(root: HTMLElement, id: number | null) {
  roots.add(root); rootSong.set(root, id);
  // A rerender of the other surface (the song page behind Podium) leaves the pen bar on the one in use.
  if (!activeRoot || activeRoot === root || !activeRoot.isConnected || !activeRoot.getClientRects().length) { activeRoot = root; songId = id }
  if (id != null && app.me && !ink(id).loaded) load(id);
  for (const p of pagesIn(root)) { drawPage(p, id); bindPage(p) }
  root.classList.toggle('inking', on_);
  $('pInk').hidden = $('stageInk').hidden = id == null || !app.me;
}

/** Print: draw ink into the print container if the user asked for it. */
export function inkPrint(root: HTMLElement, id: number | null) {
  if (!prefs.print || id == null || !songs.get(id)?.loaded) return;
  // #print is display:none on screen: lay it out off-screen just to measure.
  const old = root.style.cssText;
  root.style.cssText = 'display:block;position:absolute;left:-100000px;top:0';
  for (const p of pagesIn(root)) drawPage(p, id); // pt-sized pages: offsets stay consistent within a page
  root.style.cssText = old;
}

// ---------- input ----------
let drawing: { song: number; page: HTMLElement; pid: number; pen: boolean; a: { s: string; o: number; k: string; x0: number; y0: number }; row: number; pts: number[][]; st: Stroke; el: SVGPathElement | null; lastSend: number } | null = null;
let reloadAfter: number | null = null; // someone saved this song's ink while we drew: reload once the stroke is in

// Replacing a page while it owns pointer capture detaches the stroke
// from its coordinate system. Refit once after release, including cancel.
const refits = new WeakSet<HTMLElement>();
export function refitAfterInk(root: HTMLElement, fit: () => void) {
  const page = drawing?.page;
  if (!page || !root.contains(page) || !page.hasPointerCapture(drawing!.pid)) {
    fit();
    return;
  }
  if (refits.has(page)) return;
  refits.add(page);
  page.addEventListener('lostpointercapture', () => {
    refits.delete(page);
    if (page.isConnected) fit();
  }, { once: true });
}

function bindPage(page: HTMLElement) {
  if (page.dataset.inkBound) return;
  page.dataset.inkBound = '1';
  page.addEventListener('pointerdown', e => {
    const sid = songOf(page);
    // A pen outside Tekenen taps and long-presses as a finger (P55); a pen that moves
    // across the song page's sheet draws at once, as it does in forScore or GoodNotes:
    // the first stroke turns Tekenen on (penArm, pointermove). Podium keeps its pen swipe.
    if (!on_ && e.pointerType === 'pen' && sid != null && app.me && e.button <= 0 && !page.closest('#stage')) {
      penHint();
      const { x, y } = local(page, e.clientX, e.clientY);
      penArm = { pid: e.pointerId, x, y, cx: e.clientX, cy: e.clientY, t: performance.now() };
    }
    if (!on_ || sid == null) return;
    begin(page, sid, e);
  });
  page.addEventListener('pointermove', e => {
    const arm = penArm;
    if (arm && arm.pid === e.pointerId && !on_ && !drawing) {
      // Held still first: a long press (its menu, or dragging a header) owns the pen now.
      if (performance.now() - arm.t > ARM_MS) { penArm = null; return }
      if (Math.hypot(e.clientX - arm.cx, e.clientY - arm.cy) < ARM_PX) return;
      penArm = null;
      const sid = songOf(page);
      if (sid == null || !app.me) return;
      setOn(true);
      // The lift that ends this stroke is no tap on a chord or a header.
      addEventListener('click', eatClick, { capture: true, once: true });
      begin(page, sid, e, { x: arm.x, y: arm.y });
    }
  });
  const disarm = (e: PointerEvent) => { if (penArm?.pid === e.pointerId) penArm = null };
  page.addEventListener('pointerup', disarm);
  page.addEventListener('pointercancel', disarm);
  bindStroke(page);
}

/** Start a stroke (or erase) at the pointer, or at `from` (page-local) where a pen that moved began. */
function begin(page: HTMLElement, sid: number, e: PointerEvent, from?: { x: number; y: number }) {
    // In Tekenen a finger draws, the same as the pen and the mouse.
    // Palm rejection: while the pen draws, a resting hand does nothing at all,
    // and a second finger never takes over a stroke in progress.
    if (e.pointerType === 'touch' && drawing) { e.preventDefault(); return }
    // A hand that landed first and the pen comes down: the pen wins, the hand's stroke goes.
    if (e.pointerType === 'pen' && drawing && !drawing.pen) { drawing.el?.remove(); drawing = null }
    if (e.button > 0 && e.pointerType === 'mouse') return;
    activeRoot = [...rootSong.keys()].find(r => r.contains(page)) ?? null;
    if (sid !== songId) { songId = sid; drawBar() } // the pen bar follows the surface drawn on
    e.preventDefault(); e.stopPropagation();
    page.setPointerCapture(e.pointerId);
    const { x, y } = from ?? local(page, e.clientX, e.clientY);
    const t = (e.pointerType === 'pen' && (e.buttons & 32)) ? 'eraser' : tool; // pen's eraser end
    if (t === 'eraser') { erase(page, x, y); drawing = null; page.dataset.erasing = String(e.pointerId); return }
    const a = anchorAt(page, x, y);
    if (!a) return;
    const row = rowOf(page);
    const st: Stroke = { id: uid(), tool: t === 'hl' ? 'hl' : 'pen', color: t === 'hl' ? HL : color, w: t === 'hl' ? 0.8 : 0.09, s: a.s, o: a.o, k: a.k, p: [], t: Math.floor(Date.now() / 1000) };
    drawing = { song: sid, page, pid: e.pointerId, pen: e.pointerType === 'pen', a, row, pts: [], st, el: null, lastSend: 0 };
    if (from) { const r = page.getBoundingClientRect(), sc = r.width / page.offsetWidth || 1;
      addPoint(new PointerEvent('pointermove', { clientX: r.left + from.x * sc, clientY: r.top + from.y * sc, pointerType: e.pointerType, pressure: e.pressure })) }
    addPoint(e);
}
function bindStroke(page: HTMLElement) {
  page.addEventListener('pointermove', e => {
    if (page.dataset.erasing === String(e.pointerId)) { const { x, y } = local(page, e.clientX, e.clientY); erase(page, x, y); return }
    if (!drawing || e.pointerId !== drawing.pid) return;
    for (const c of (e.getCoalescedEvents?.() ?? [e])) addPoint(c);
  });
  const end = (e: PointerEvent) => {
    if (page.dataset.erasing === String(e.pointerId)) { delete page.dataset.erasing; redrawAll(); return }
    if (!drawing || e.pointerId !== drawing.pid) return;
    finish();
    setTimeout(() => removeEventListener('click', eatClick, true), 300); // no click came: the next one is a real tap
  };
  page.addEventListener('pointerup', end);
  page.addEventListener('pointercancel', end);
  page.addEventListener('lostpointercapture', end);
  // iPadOS Scribble reads an Apple Pencil on the page as handwriting and swallows its
  // pointer events (WebKit bug 217430), so a stroke drew nothing. A non-passive touch
  // listener that claims the touches while drawing keeps them with the page.
  const claim = (e: TouchEvent) => { if (on_ && songOf(page) != null && e.cancelable) e.preventDefault() };
  page.addEventListener('touchstart', e => { if ([...e.touches].some(t => (t as Touch & { touchType?: string }).touchType === 'stylus')) claim(e) }, { passive: false });
  // A pencil moving on the song page outside Tekenen is about to draw (penArm): it never scrolls the sheet.
  const stylus = (e: TouchEvent) => [...e.touches].some(t => (t as Touch & { touchType?: string }).touchType === 'stylus');
  page.addEventListener('touchmove', e => { if (!on_ && penArm && e.cancelable && stylus(e)) e.preventDefault(); else claim(e) }, { passive: false });
}

// A pencil on the sheet outside Tekenen taps, scrolls and long-presses like a finger.
// Say once where drawing starts, so the pen does not seem to do nothing.
const PEN_HINT = 'akkoord.penHint';
/** A pen that moves this far (CSS px) within ARM_MS of touching the sheet draws instead of tapping. */
const ARM_PX = 6, ARM_MS = 450;
let penArm: { pid: number; x: number; y: number; cx: number; cy: number; t: number } | null = null;
const eatClick = (e: MouseEvent) => { e.preventDefault(); e.stopPropagation() };
function penHint() {
  try { if (localStorage.getItem(PEN_HINT)) return; localStorage.setItem(PEN_HINT, '1') } catch { return }
  toast('Tekenen met je pen? Trek gewoon een lijn op het blad: Tekenen gaat dan aan. Tikken en vasthouden werken zoals met je vinger.', 7000);
}

function addPoint(e: PointerEvent) {
  const d = drawing!;
  const { x, y } = local(d.page, e.clientX, e.clientY);
  const p = [r2((x - d.a.x0) / d.row), r2((y - d.a.y0) / d.row)];
  if (e.pointerType === 'pen' && e.pressure > 0) p.push(r2(e.pressure));
  d.pts.push(p);
  d.st.p = d.pts;
  const svg = overlay(d.page);
  if (!d.el) { svg.insertAdjacentHTML('beforeend', strokeSvg(d.st, { sec: d.page, x0: d.a.x0, y0: d.a.y0 }, d.row, ' data-live="1"')); d.el = svg.lastElementChild as SVGPathElement }
  else d.el.setAttribute('d', pathD(d.pts, d.a.x0, d.a.y0, d.row));
  if (tool === 'ptr' && performance.now() - d.lastSend > 90) { d.lastSend = performance.now(); relay({ kind: 'ink-ptr', song: d.song, st: { ...d.st, p: simplify(d.pts, 0.05) } }) }
}

function finish() {
  const d = drawing!; drawing = null;
  const pressures = d.pts.map(p => p[2]).filter(Boolean) as number[];
  const avg = pressures.length ? pressures.reduce((a, b) => a + b, 0) / pressures.length : 0.5;
  const st: Stroke = { ...d.st, p: simplify(d.pts).map(p => [p[0], p[1]]) };
  if (st.tool === 'pen') st.w = r2(0.05 + 0.09 * avg * 2) || 0.09;
  if (tool === 'ptr') {
    ghosts.set(st.id, { st, by: '', at: performance.now(), song: d.song });
    relay({ kind: 'ink-ptr', song: d.song, st });
    fadeLoop();
    return;
  }
  if (myLayer() >= 0) { addStroke(d.song, myLayer(), st); redrawAll() }
  else d.el?.remove();
  if (reloadAfter != null) { const id = reloadAfter; reloadAfter = null; load(id) }
}

function erase(page: HTMLElement, x: number, y: number) {
  const id = songOf(page);
  if (id == null) return;
  const row = rowOf(page), layer = myLayer(), l = ink(id).layers.get(layer);
  if (!l) return;
  const R = row * 0.5;
  for (const st of [...l.strokes]) {
    const a = anchorOn(page, st);
    if (!a) continue;
    if (st.p.some(p => Math.hypot(a.x0 + p[0] * row - x, a.y0 + p[1] * row - y) < R + st.w * row / 2)) {
      delStroke(id, layer, st.id);
      page.querySelector(`svg.ak-ink [data-id="${CSS.escape(st.id)}"]`)?.remove();
    }
  }
}

let fading = 0;
function fadeLoop() {
  if (fading) return;
  const tick = () => {
    const now = performance.now();
    for (const [id, g] of ghosts) if (now - g.at > FADE) ghosts.delete(id);
    for (const r of roots) for (const p of pagesIn(r)) {
      const svg = p.querySelector('svg.ak-ink');
      if (!svg) continue;
      for (const g of svg.querySelectorAll<SVGGElement>('[data-g]')) {
        const gh = ghosts.get(g.dataset.g!);
        if (!gh) g.remove(); else g.setAttribute('opacity', Math.max(0, 1 - (now - gh.at) / FADE).toFixed(2));
      }
    }
    fading = ghosts.size ? requestAnimationFrame(tick) : 0;
  };
  redrawAll();
  fading = requestAnimationFrame(tick);
}

// ---------- toolbar ----------
function drawBar() {
  const bar = $('inkBar');
  bar.hidden = !on_;
  if (!on_) return;
  const cur = songId == null ? null : ink(songId);
  const all = cur ? [...cur.layers.values()].filter(l => l.strokes.length) : [];
  const mine = cur?.layers.get(myLayer());
  const undo = cur?.undo ?? [];
  const drawn = new Set<string>();
  for (const r of roots) if (rootSong.get(r) === songId) for (const p of pagesIn(r)) for (const el of p.querySelectorAll<SVGElement>('svg.ak-ink [data-id]')) drawn.add(el.dataset.id!);
  const loose = mine ? mine.strokes.filter(s => !drawn.has(s.id)) : [];
  const btn = (t: Tool, ic: string, tip: string) => `<button data-tool="${t}" class="${tool === t ? 'on' : ''}" data-tip="${tip}">${icon(ic)}</button>`;
  bar.innerHTML =
    `<span class="grp">${COLORS.map(c => `<button data-color="${c}" class="sw${tool === 'pen' && color === c ? ' on' : ''}" style="--c:${c}" data-tip="Pen"></button>`).join('')}</span>` +
    `<span class="grp">${btn('hl', 'marker', 'Markeerstift')}${btn('eraser', 'eraser', 'Gum (ook de achterkant van je stylus)')}${btn('ptr', 'pointer', 'Aanwijzen: verdwijnt na een paar seconden en is live te zien bij de rest van de band')}</span>` +
    `<span class="seg grp"><button data-target="me" class="${target === 'me' ? 'on' : ''}" data-tip="Teken op je eigen laag">Mijn laag</button><button data-target="band" class="${target === 'band' ? 'on' : ''}" data-tip="Teken op de gedeelde bandlaag">Band</button></span>` +
    `<button data-a="undo" data-tip="Ongedaan maken"${undo.length ? '' : ' disabled'}>${icon('undo')}</button>` +
    `<details class="layers"><summary data-tip="Lagen tonen of verbergen, afdrukken">${icon('layers')}</summary><div>` +
    (all.length ? all.map(l => `<label><input type="checkbox" data-layer="${l.layer}"${prefs.hidden.includes(l.layer) ? '' : ' checked'}> ${l.layer ? avatar({ id: l.layer, name: l.layer === app.me?.id ? app.me.name : l.name }, 18) + ' ' : ''}${l.layer ? esc(l.layer === app.me?.id ? 'Mijn laag' : l.part || l.name || 'Bandlid') : 'Band'} <span class="small">${l.strokes.length}</span></label>`).join('') : '<span class="small">Nog niets getekend.</span>') +
    `<label><input type="checkbox" data-print${prefs.print ? ' checked' : ''}> Meeprinten</label>` +
    (loose.length ? `<button data-a="loose" class="sm">${loose.length} losse krabbel${loose.length > 1 ? 's' : ''} wissen</button><span class="small">Hun regel staat niet meer in de tekst.</span>` : '') +
    `</div></details>` +
    `<button data-a="close" data-tip="Klaar met tekenen">Klaar</button>`;
}

function setOn(v: boolean) {
  on_ = v;
  document.body.classList.toggle('inking', v);
  for (const r of roots) r.classList.toggle('inking', v);
  $('pInk').classList.toggle('on', v); $('stageInk').classList.toggle('on', v);
  if (v && songId != null && app.me && !ink(songId).loaded) load(songId);
  drawBar();
}

/** Leave drawing mode (e.g. when the stage closes): hides the pen bar. */
export function inkStop() { if (on_) setOn(false) }

export function initInk() {
  $('pInk').addEventListener('click', () => setOn(!on_));
  $('stageInk').addEventListener('click', () => setOn(!on_));
  const bar = $('inkBar');
  bar.addEventListener('click', e => {
    const b = (e.target as HTMLElement).closest<HTMLElement>('button');
    if (!b) return;
    if (b.dataset.color) { tool = 'pen'; color = b.dataset.color }
    if (b.dataset.tool) tool = b.dataset.tool as Tool;
    if (b.dataset.target) target = b.dataset.target as 'me' | 'band';
    if (b.dataset.a === 'close') return setOn(false);
    const id = songId;
    if (b.dataset.a === 'undo' && id != null) {
      const u = ink(id).undo.pop();
      if (u?.add) delStroke(id, u.layer, u.add.id, false);
      if (u?.del) addStroke(id, u.layer, u.del, false);
      redrawAll();
    }
    if (b.dataset.a === 'loose' && id != null) {
      const drawn = new Set<string>();
      for (const r of roots) if (rootSong.get(r) === id) for (const p of pagesIn(r)) for (const el of p.querySelectorAll<SVGElement>('svg.ak-ink [data-id]')) drawn.add(el.dataset.id!);
      const l = ink(id).layers.get(myLayer());
      for (const s of [...(l?.strokes ?? [])]) if (!drawn.has(s.id)) delStroke(id, myLayer(), s.id);
    }
    drawBar();
  });
  bar.addEventListener('change', e => {
    const i = e.target as HTMLInputElement;
    if (i.dataset.layer != null) {
      const id = +i.dataset.layer;
      prefs.hidden = i.checked ? prefs.hidden.filter(x => x !== id) : [...prefs.hidden, id];
    }
    if (i.dataset.print != null) prefs.print = i.checked;
    savePrefs(); redrawAll();
    bar.querySelector('details')?.setAttribute('open', '');
  });
  addEventListener('keydown', e => {
    if (!on_) return;
    if ((e.metaKey || e.ctrlKey) && e.key === 'z') { e.preventDefault(); bar.querySelector<HTMLButtonElement>('[data-a=undo]')?.click() }
  });
  onLive(e => {
    const changed = e.type === 'changed' && e.topic === 'ink' ? /^\/api\/ink\/(\d+)\//.exec(e.path ?? '') : null;
    if (changed && songs.has(+changed[1])) {
      const id = +changed[1];
      if (drawing?.song === id) reloadAfter = id;
      else if ([...rootSong.values()].includes(id)) load(id);
      else ink(id).loaded = false; // not on screen: reload when it shows again
    }
    if (e.type === 'relay' && e.data?.kind === 'ink-ptr' && songs.has(e.data.song) && e.data.st?.p?.length) {
      ghosts.set(e.data.st.id, { st: e.data.st, by: e.by ?? '', at: performance.now(), song: e.data.song });
      fadeLoop();
    }
  });
  on('me', () => { for (const s of songs.values()) for (const t of s.saveT.values()) clearTimeout(t); songs.clear(); songId = null; setOn(false) });
}
