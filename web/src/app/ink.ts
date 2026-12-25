import { localizeLabel, t as uiText, tn, uiAttribute } from './i18n.ts';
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
// The private layer (PRIV, P61 C): only its author ever receives it. It is saved
// on its own route, never relayed as a live preview, and the pen starts on it
// (Alleen ik); Band is one tap.

import { t as labelText } from './i18n.ts';
import { bottomTool } from './bottom.ts';
import { $, api, app, esc, toast, actToast, on, settings, band as bandSlug, owner, load as loadStored, store, removeStored } from './core.ts';
import { avatar } from './avatar.ts';
import { bandReadonly } from './bandgate.ts';
import { icon } from './icons.ts';
import { onLive, relay } from './live.ts';
import * as P from './inkpen.ts';

export interface Stroke {
  id: string; tool: 'pen' | 'hl'; color?: string; w: number;
  s: string; o: number; k: string; p: number[][]; t?: number;
  /** Who drew it, on the band layer (stamped by the server, S59). */
  a?: number;
}
/** One save's gummed band strokes of one drawer (store/inkerased.go). */
export interface InkErased { author?: number; name: string; by?: string; n: number; ids: string[]; at: number }
/** part: a former member's kept layer ("Partij van Sanne (drums)", lineup.ts), read-only.
 *  private: the reader's own private layer (layer PRIV), in no one else's response. */
interface Layer { layer: number; name: string; part?: string; private?: boolean; rev: number; strokes: Stroke[]; updated_by?: string; erased?: InkErased[] }
/** The private layer's number on this page (never a member id, never the band). */
export const PRIV = -1;
type Target = 'priv' | 'me' | 'band';
type Tool = 'pen' | 'hl' | 'eraser' | 'ptr';

const COLORS = P.PEN_COLORS;
const HL = P.HL_COLOR;
const PREFS = 'akkoord.ink';
const FADE = 4000;

/** Each song shown has its own ink: its layers, undo and unsaved changes. The song page
 *  and Podium in a gig can show two different songs at once, and a rerender of one must
 *  never clear the other's fresh strokes. */
interface SongInk { layers: Map<number, Layer>; loaded: boolean; loading?: Promise<void>; undo: Undo[]; redo: Undo[]; pending: Map<number, { add: Set<string>; del: Set<string> }>; saveT: Map<number, number> }
type Undo = { layer: number; add?: Stroke; del?: Stroke };
const songs = new Map<number, SongInk>();
function ink(id: number): SongInk {
  let s = songs.get(id);
  if (!s) songs.set(id, s = { layers: new Map(), loaded: false, undo: [], redo: [], pending: new Map(), saveT: new Map() });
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
let tool: Tool = 'pen', color = COLORS[1], target: Target = 'priv';
const prefs: { hidden: number[]; print: boolean } = (() => { try { return { hidden: [], print: false, ...JSON.parse(localStorage.getItem(PREFS) ?? '{}') } } catch { return { hidden: [], print: false } } })();
const savePrefs = () => { try { localStorage.setItem(PREFS, JSON.stringify(prefs)) } catch { /* full */ } };
const roots = new Set<HTMLElement>(); // containers with rendered pages we draw on
// Live points have no layer. A pen preview lasts until the saved layer arrives or the sender disappears.
const ghosts = new Map<string, { st: Stroke; by: string; at: number; song: number; layer?: number; count?: number }>();

const myLayer = () => (target === 'band' ? 0 : !app.me ? -2 : target === 'priv' ? PRIV : app.me.id);
// A PDF reading view (M29/M30) is the member's own: its pages take only the private layer.
const pdfOf = (el: Element | null | undefined) => el?.closest<HTMLElement>('.ak-pdf[data-pdf]')?.dataset.pdf ?? (el as HTMLElement | null)?.querySelector?.<HTMLElement>('.ak-pdf[data-pdf]')?.dataset.pdf;
const layerOn = (page: Element) => pdfOf(page) ? (app.me ? PRIV : -2) : myLayer();
/** The surface the pen works on shows a PDF: the file id, else undefined. */
const pdfSurface = () => {
  const st = document.getElementById('stage'), r = st && !st.hidden && roots.has(st) ? st : activeRoot; // Podium covers the song page
  return r?.isConnected ? pdfOf(r) : undefined;
};
/** The layer the pen bar works on: the private one on a PDF. */
const barLayer = () => pdfSurface() ? (app.me ? PRIV : -2) : myLayer();
/** Is the stroke one this surface could show? A PDF's strokes belong to its pages, the rest to the sheet. */
const ofSurface = (st: Stroke) => { const f = pdfSurface(); return f ? st.s === 'pdf:' + f : !st.s.startsWith('pdf:') };
const savable = (layer: number) => layer >= 0 || layer === PRIV;
const uid = () => Math.random().toString(36).slice(2, 10);

// ---------- data ----------
function load(id: number): Promise<void> {
  const s = ink(id);
  return s.loading ??= fetchInk(id).finally(() => { if (songs.get(id) === s) s.loading = undefined });
}
async function fetchInk(id: number) {
  restoreWaiting(id);
  const r = await api<Layer[]>('GET', `/api/ink/${id}`, undefined, true);
  const { layers, pending } = ink(id);
  if (!app.me) return;
  if (!r.ok) { if (pending.size) redrawAll(); return } // offline: what waits here is still drawn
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
  for (const [key, g] of ghosts) {
    if (g.song === id && g.layer != null && layers.get(g.layer)?.strokes.some(s => s.id === g.st.id)) ghosts.delete(key);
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
// ---------- ink that waits for the network (J11 §6) ----------
// Strokes and gum strokes not yet saved stay on this device per band and member,
// akkoord.ink.wait.{band}.{owner}.{song}, like song drafts: a reload in a basement
// without signal keeps them, and they go when the network returns (merged with
// what others drew, as a stale save is: never overwriting their strokes).
// Written while a save cannot reach the server, and when the page goes away.
interface Waiting { rev: number; strokes: Stroke[]; add: string[]; del: string[] }
const WAIT = 'akkoord.ink.wait.';
const waitKey = (id: number) => `${WAIT}${bandSlug()}.${owner()}.${id}`;
/** Songs whose ink could not reach the server: their changes are kept on this device. */
const waiting = new Set<number>();
const restored = new Set<string>();
function writeWaiting(id: number) {
  const s = songs.get(id);
  if (!s || !app.me) return;
  const out: Record<number, Waiting> = {};
  for (const [n, p] of s.pending) {
    const l = s.layers.get(n);
    const del = l ? [...p.del].filter(x => !l.strokes.some(st => st.id === x)) : [];
    if (l && (p.add.size || del.length)) out[n] = { rev: l.rev, strokes: l.strokes, add: [...p.add], del };
  }
  if (Object.keys(out).length) store(waitKey(id), out); else removeStored(waitKey(id));
}
/** Keep the song's unsaved ink on the device while it waits for the network (or clear it once sent). */
function keepWaiting(id: number) { if (waiting.has(id) || loadStored(waitKey(id), null)) writeWaiting(id) }
/** Put back what waited on this device for this song, once per page load. */
function restoreWaiting(id: number) {
  if (!app.me) return;
  const key = waitKey(id);
  if (restored.has(key)) return;
  restored.add(key);
  const kept = loadStored<Record<string, Waiting> | null>(key, null);
  if (!kept) return;
  const s = ink(id);
  for (const [k, w] of Object.entries(kept)) {
    const n = +k;
    if (!savable(n) || !w?.strokes) continue;
    const l = s.layers.get(n);
    const p = touched(id, n);
    for (const x of w.add ?? []) p.add.add(x);
    for (const x of w.del ?? []) p.del.add(x);
    if (l) l.strokes = keepLocal(l.strokes, w.strokes, p);
    else s.layers.set(n, { layer: n, name: n > 0 ? app.me.name : '', rev: w.rev, strokes: w.strokes.filter(x => !p.del.has(x.id)), ...(n === PRIV ? { private: true } : {}) });
    queueSave(id, n);
  }
  waiting.add(id);
}
/** Send everything that waits on this device for this band (at sign-in and when the network returns). */
function sendWaiting() {
  if (!app.me) return;
  const pre = `${WAIT}${bandSlug()}.${owner()}.`;
  for (const k of Object.keys(localStorage)) {
    if (!k.startsWith(pre)) continue;
    const id = +k.slice(pre.length);
    if (!(id > 0)) continue;
    const s = songs.get(id);
    if (s?.loaded) { for (const n of s.pending.keys()) queueSave(id, n) }
    else void load(id);
  }
}
/** Leaving (or removed from) a band: its waiting ink goes, like its song drafts. */
export function dropInkWaiting(slug: string) {
  for (const k of Object.keys(localStorage)) if (k.startsWith(WAIT + slug + '.')) removeStored(k);
}

async function save(id: number, layer: number, tries = 0) {
  const { layers, pending } = ink(id), l = layers.get(layer);
  if (!l) return;
  const sent = new Set(l.strokes.map(s => s.id));
  const r = await api<Layer>('PUT', `/api/ink/${id}/${layer === PRIV ? 'private' : layer}`, { base: l.rev, strokes: l.strokes }, true);
  if (songs.get(id)?.layers !== layers) return; // signed out meanwhile
  const now = layers.get(layer) ?? l; // a reload meanwhile replaced the layer object
  if (r.ok) {
    now.rev = r.j.rev;
    if (layer === 0 && r.j.erased?.length) erasedToast(id, r.j.erased);
    // Only what this save carried is settled; a stroke drawn while it was on its way stays pending.
    const p = pending.get(layer);
    if (p) { for (const sid of [...p.add]) if (sent.has(sid)) p.add.delete(sid); for (const sid of [...p.del]) if (!sent.has(sid)) p.del.delete(sid); if (!p.add.size && !p.del.size) pending.delete(layer) }
    if (!pending.size) waiting.delete(id);
    keepWaiting(id);
    return;
  }
  if (r.status === 409 && tries < 3) {
    // Someone else drew on the band layer meanwhile: keep both, minus what we erased.
    const cur: Layer = r.j.current ?? r.j;
    now.rev = cur.rev; now.strokes = keepLocal(cur.strokes ?? [], now.strokes, pending.get(layer));
    keepWaiting(id);
    redrawAll();
    return save(id, layer, tries + 1);
  }
  if (!r.status || r.status >= 502) { waiting.add(id); keepWaiting(id); queueSave(id, layer); return } // offline: kept on this device, tried again
  toast(uiText('uiLiedjes.tekeningOpslaanLukteNiet'), 5000, 'shake');
}

function addStroke(id: number, layer: number, st: Stroke, record = true) {
  const { layers, undo, redo } = ink(id);
  let l = layers.get(layer);
  if (!l) { l = { layer, name: layer > 0 ? app.me?.name ?? '' : '', rev: 0, strokes: [], ...(layer === PRIV ? { private: true } : {}) }; layers.set(layer, l) }
  if (l.strokes.some(x => x.id === st.id)) return; // back already (Ongedaan maken, Geschiedenis)
  l.strokes.push(st);
  const t = touched(id, layer); t.add.add(st.id); t.del.delete(st.id); // a redo after an undo is no longer a deletion
  keepWaiting(id);
  if (record) { undo.push({ layer, add: st }); redo.length = 0; inkAt = performance.now() }
  queueSave(id, layer);
}
function delStroke(id: number, layer: number, sid: string, record = true) {
  const { layers, undo, redo } = ink(id), l = layers.get(layer);
  const i = l?.strokes.findIndex(s => s.id === sid) ?? -1;
  if (!l || i < 0) return;
  const [st] = l.strokes.splice(i, 1);
  const p = touched(id, layer); p.del.add(sid); p.add.delete(sid);
  keepWaiting(id);
  if (record) { undo.push({ layer, del: st }); redo.length = 0; inkAt = performance.now() }
  queueSave(id, layer);
}
/** When ink last changed here (Cmd/Ctrl+Z goes to the ink for a minute after). */
let inkAt = -Infinity;
/** Take back the song's last ink change; false when there is none. */
function undoInk(id: number): boolean {
  const s = ink(id), u = s.undo.pop();
  if (!u) return false;
  if (u.add) delStroke(id, u.layer, u.add.id, false);
  if (u.del) addStroke(id, u.layer, u.del, false);
  s.redo.push(u); inkAt = performance.now();
  redrawAll();
  return true;
}
/** Put back the change undoInk took back last. */
function redoInk(id: number): boolean {
  const s = ink(id), u = s.redo.pop();
  if (!u) return false;
  if (u.add) addStroke(id, u.layer, u.add, false);
  if (u.del) delStroke(id, u.layer, u.del.id, false);
  s.undo.push(u); inkAt = performance.now();
  redrawAll();
  return true;
}

// ---------- the band layer's history (S59) ----------
/** "3 krabbels van Bram weggegumd op de bandlaag." for one save's gummed strokes of others. */
export function erasedText(gs: InkErased[]): string {
  const n = gs.reduce((t, g) => t + g.n, 0);
  return gs.length === 1 && gs[0].name ? tn('inkErase.bandOf', n, { name: gs[0].name }) : tn('inkErase.band', n);
}
/** The toast's strokes so far: gumming three marks in a row (one save each) reads as one toast. */
let lastErased: { song: number; gs: InkErased[]; at: number } | null = null;
/** The saver's toast after gumming someone else's band strokes: Ongedaan maken puts them back. */
function erasedToast(id: number, fresh: InkErased[]) {
  const now = performance.now(), gs = lastErased && lastErased.song === id && now - lastErased.at < 8000 ? lastErased.gs.map(g => ({ ...g, ids: [...g.ids] })) : [];
  for (const f of fresh) {
    const g = gs.find(x => (x.author ?? 0) === (f.author ?? 0));
    if (g) { g.n += f.n; g.ids.push(...f.ids) } else gs.push({ ...f, ids: [...f.ids] });
  }
  lastErased = { song: id, gs, at: now };
  const ids = gs.flatMap(g => g.ids);
  actToast(erasedText(gs), [{ label: uiText('inkErase.undo'), icon: 'undo', run: () => { lastErased = null; return restoreErased(id, ids) } }], 8000, undefined, true); // on Podium too: the gum was the musician's own act
}
/** Gummed band strokes of the song, kept 30 days (Geschiedenis). */
export async function erasedList(id: number): Promise<InkErased[]> {
  const r = await api<InkErased[]>('GET', `/api/ink/${id}/erased`, undefined, true);
  return r.ok ? r.j : [];
}
/** Put gummed band strokes back on the band layer, each with its drawer. */
export async function restoreErased(id: number, ids: string[]): Promise<boolean> {
  const r = await api<Layer>('POST', `/api/ink/${id}/erased/restore`, { ids }, true);
  if (!r.ok) { toast(uiText('inkErase.undoFailed'), 5000, 'shake'); return false }
  // The local undo no longer needs to put them back.
  const s = songs.get(id), back = new Set(ids);
  if (s) s.undo = s.undo.filter(u => !(u.layer === 0 && u.del && back.has(u.del.id)));
  if (s) await load(id);
  return true;
}

// ---------- geometry ----------
/** Row height (px, unscaled) of the text on a page. */
function rowOf(page: HTMLElement): number {
  if (page.dataset.pdf) return page.offsetWidth / 40 || 16; // a PDF page (M30): rows scale with its width, never with a font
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
function anchorAt(page: HTMLElement, x: number, y: number): { s: string; o: number; k: string; x0: number; y0: number; unit?: number } | null {
  let best: HTMLElement | null = null, bd = Infinity;
  for (const sec of page.querySelectorAll<HTMLElement>('.ak-b')) {
    const dx = Math.max(sec.offsetLeft - x, 0, x - sec.offsetLeft - sec.offsetWidth);
    const dy = Math.max(sec.offsetTop - y, 0, y - sec.offsetTop - sec.offsetHeight);
    const d = Math.hypot(dx, dy);
    if (d < bd) { bd = d; best = sec }
  }
  if (!best) return null;
  let k = '', y0 = best.offsetTop, ld = Infinity, unit: number | undefined;
  // A chord+lyric pair is one anchor (key on the chord row); its lyric row counts too.
  for (const ln of best.querySelectorAll<HTMLElement>('[data-k],[data-k2]')) {
    const mid = best.offsetTop + ln.offsetTop + ln.offsetHeight / 2, d = Math.abs(y - mid);
    if (d >= ld) continue;
    const head = ln.dataset.k ? ln : ln.nextElementSibling as HTMLElement;
    unit = ln.dataset.unit == null ? undefined : Number(ln.dataset.unit);
    ld = d; k = ln.dataset.k ?? ln.dataset.k2!; y0 = best.offsetTop + head.offsetTop;
  }
  return { s: best.dataset.s ?? '', o: +(best.dataset.o ?? 0), k, x0: best.offsetLeft, y0, unit };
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
  // The stroke attribute is the stored colour (print, light pages); the style draws the page's counterpart (E31).
  // --ak-dash: the pen's own pattern, drawn only in amber and red stage light (M59).
  const dash = P.inkDash(st.tool, st.color, st.w * row);
  const paint = `stroke:${P.inkPaint(st.tool, st.color)}${hl ? ';opacity:var(--ak-ink-hlo,.38);mix-blend-mode:var(--ak-ink-blend,multiply)' : ''}${dash ? `;--ak-dash:${dash}` : ''}`;
  return `<path d="${pathD(st.p, a.x0, a.y0, row)}" fill="none" stroke="${esc(st.color ?? (hl ? HL : COLORS[1]))}" stroke-width="${(st.w * row).toFixed(1)}" stroke-linecap="round" stroke-linejoin="round"${hl ? ' opacity=".38"' : ''} style="${esc(paint)}"${extra}/>`;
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
/**
 * Who a surface or a print is for (E33). 'me': the layers shown on this device.
 * A member id (printing for that bandmate): the band layer and their own layer
 * (Mijn laag is theirs, and the band reads it), never the printing person's
 * layer or anyone else's. A private layer (E85) plugs in here: it is for its
 * owner's eyes only, so it never reaches a print for someone else.
 */
export type InkAudience = 'me' | number;
const rootAudience = new WeakMap<HTMLElement, InkAudience>();
/** Does layer l show on a surface for aud? */
export function layerFor(l: Pick<Layer, 'layer'>, aud: InkAudience): boolean {
  if (aud !== 'me') return l.layer === 0 || l.layer === aud;
  return !prefs.hidden.includes(l.layer);
}
function audienceOf(page: HTMLElement): InkAudience {
  for (const r of roots) if (r.contains(page)) return rootAudience.get(r) ?? 'me';
  return 'me';
}
function drawPage(page: HTMLElement, id = songOf(page), aud = audienceOf(page)) {
  const svg = overlay(page), row = rowOf(page);
  let h = '';
  for (const l of id == null ? [] : ink(id).layers.values()) {
    if (!layerFor(l, aud)) continue;
    for (const st of l.strokes) { const a = anchorOn(page, st); if (a) h += strokeSvg(st, a, row, ` data-id="${esc(st.id)}" data-l="${l.layer}"`) }
  }
  const now = performance.now();
  for (const [gid, g] of ghosts) {
    if (g.song !== id || songOf(page) !== id || (g.layer != null && !layerFor({ layer: g.layer }, aud)) || (g.layer == null && aud !== 'me')) continue;
    const a = anchorOn(page, g.st);
    if (!a) continue;
    const op = g.layer == null ? Math.max(0, 1 - (now - g.at) / FADE) : 1;
    h += `<g opacity="${op.toFixed(2)}" data-g="${esc(gid)}"${g.layer == null ? '' : ' data-preview="1"'}>${strokeSvg(g.st, a, row)}`;
    const last = g.st.p[g.st.p.length - 1];
    if (g.by) h += `<text x="${(a.x0 + last[0] * row + 6).toFixed(1)}" y="${(a.y0 + last[1] * row - 6).toFixed(1)}" font-size="${(row * 0.6).toFixed(1)}" fill="${esc(g.st.color ?? COLORS[1])}" style="fill:${esc(P.inkPaint('pen', g.st.color ?? COLORS[1]))}" font-family="system-ui,sans-serif" font-weight="700">${esc(g.by)}</text>`;
    h += `</g>`;
  }
  svg.innerHTML = h;
  if (page.dataset.pdf) asideLine(page, id, aud);
}
/** After Vervangen with another page count (M30): the strokes of this PDF that no page
 *  can place stay in the layer, set aside, and one line on the page says so. */
function asideLine(page: HTMLElement, id: number | null, aud: InkAudience) {
  const k = page.querySelector<HTMLElement>('.ak-pdfanchor [data-k]')?.dataset.k, s = 'pdf:' + page.dataset.pdf;
  let n = 0;
  for (const l of id == null ? [] : ink(id).layers.values()) if (layerFor(l, aud)) for (const st of l.strokes) if (st.s === s && st.k !== k) n++;
  let p = page.querySelector<HTMLElement>(':scope>.ak-pdfaside');
  if (!n) { p?.remove(); return }
  if (!p) { p = document.createElement('p'); p.className = 'ak-pdfaside'; page.append(p) }
  p.textContent = tn('pdfInk.aside', n);
}
// A Podium screen of chunks (.ak-screen) holds a page per chunk: ink goes on those.
function pagesIn(root: HTMLElement) { return [...root.querySelectorAll<HTMLElement>('.ak-page')].filter(p => !p.classList.contains('ak-cover') && !p.classList.contains('ak-screen')) }
function redrawPages() {
  for (const r of [...roots]) { if (!r.isConnected) { roots.delete(r); rootSong.delete(r); continue } for (const p of pagesIn(r)) drawPage(p, rootSong.get(r) ?? null) }
}
function redrawAll() {
  redrawPages();
  drawBar();
}

/** Call after (re)rendering pages into root. id: the band song shown, or null. aud: who the surface is for (the paper preview for a bandmate: their member id). */
export function inkAttach(root: HTMLElement, id: number | null, aud: InkAudience = 'me') {
  roots.add(root); rootSong.set(root, id); rootAudience.set(root, aud);
  // A rerender of the other surface (the song page behind Podium) leaves the pen bar on the one in use.
  if (!activeRoot || activeRoot === root || !activeRoot.isConnected || !activeRoot.getClientRects().length) { activeRoot = root; songId = id }
  if (id != null && app.me && !ink(id).loaded) load(id);
  for (const p of pagesIn(root)) { drawPage(p, id); bindPage(p) }
  root.classList.toggle('inking', on_);
  $('pInk').hidden = $('stageInk').hidden = id == null || !app.me;
}

/** Print: draw ink into the print container if the user asked for it. */
export function inkPrint(root: HTMLElement, id: number | null, aud: InkAudience = 'me') {
  if (!prefs.print || id == null || !songs.get(id)?.loaded) return;
  drawPrinted(root, new Map([[id, pagesIn(root)]]), aud);
}
/** Meeprinten: the member's choice to print ink (Lagen in the pen bar, Papier, the set print dialog). */
export const inkPrintOn = () => prefs.print;
export function setInkPrint(v: boolean) { prefs.print = v; savePrefs(); drawBar() }
/** Print a set (E32): each song's pages get that song's ink, the same layers as on its sheet.
 *  A song not opened on this device yet loads its ink first; one that fails prints without. */
export async function inkPrintSongs(root: HTMLElement, pages: Map<number, HTMLElement[]>, aud: InkAudience = 'me') {
  if (!prefs.print || !app.me || !pages.size) return;
  await Promise.all([...pages.keys()].map(id => ink(id).loaded ? null : load(id).catch(() => null)));
  drawPrinted(root, new Map([...pages].filter(([id]) => ink(id).loaded)), aud);
}
function drawPrinted(root: HTMLElement, pages: Map<number, HTMLElement[]>, aud: InkAudience) {
  // #print is display:none on screen: lay it out off-screen just to measure.
  const old = root.style.cssText;
  root.style.cssText = 'display:block;position:absolute;left:-100000px;top:0';
  for (const [id, ps] of pages) for (const p of ps) drawPage(p, id, aud); // pt-sized pages: offsets stay consistent within a page
  root.style.cssText = old;
}

// ---------- input ----------
// Two ways in. Tekenen (on_): every pointer draws at once, finger, mouse and pen alike
// (bindPage). Outside Tekenen the pen draws without a mode (P58, everywhere, Podium too):
// a still, short pen contact stays a tap (grips, the section panel, an edge turn), a still
// hold opens the menu, and once the pen moves the contact becomes a stroke that keeps its
// first points. A finger turns pages and scrolls. That path listens on the window in the
// capture phase, so it sees the pen before the sheet's own press handlers.
type Drawing = { song: number; page: HTMLElement; pid: number; pen: boolean; a: { s: string; o: number; k: string; x0: number; y0: number }; row: number; pts: number[][];
  /** the same points in page pixels, for the live layer */ lp: number[][]; st: Stroke; live: Live | null; lastSend: number; layer: number | null; unit?: number;
  /** pen without a mode: not a stroke yet (a tap or a hold until it moves) */ pending?: boolean; free?: boolean; x0?: number; y0?: number; t0?: number; tgt?: Element };
let drawing: Drawing | null = null;
let reloadAfter: number | null = null; // someone saved this song's ink while we drew: reload once the stroke is in
let cancelling = false; // our own pointercancel to the sheet's press handlers, when a pen contact becomes a stroke
let penDown = false; // a pen is on a page: its touches are claimed (browsers without Touch.touchType)
let stylusClaim = 0; // when a stylus touch was last claimed (iPadOS then sends no click: a pen tap clicks itself)
let sawTouchType = false; // this browser tells a stylus touch apart (iPadOS): no hover touch-action trick needed
const pen = P.penState(), dw = P.dwell(), taps = new P.FingerTaps(), gum = P.gum();
let gumBack: Tool = 'pen'; // the tool a one-shot gum goes back to
let tookUntil = 0; // a pen stroke or a finger tap gesture just ended: its click and turn are ink's
const took = new Set<number>(); // pointers ink owns (a pen stroke, a gum, fingers of a two-finger tap)
const tookRecent = new Map<number, number>(); // pointer id -> until when its click is still ink's
/** A pointer ink owned is done: its click, within ms, is ink's too. */
function released(id: number, ms = 400) {
  const until = performance.now() + ms;
  tookRecent.set(id, until); tookUntil = Math.max(tookUntil, until);
}

/** Is this pointer (or the click that ends it) ink's? Podium's swipe and edge taps leave it alone.
 *  A click that names its pointer counts only for that pointer, so the next tap of another one is free. */
export function inkTook(e?: { pointerId?: number }): boolean {
  const id = e?.pointerId, now = performance.now();
  if (id != null && id >= 0) return took.has(id) || (tookRecent.get(id) ?? 0) > now;
  return now < tookUntil;
}

// Replacing a page while it owns pointer capture detaches the stroke
// from its coordinate system. Refit once after release, including cancel.
const refits = new WeakSet<HTMLElement>();
export function refitAfterInk(root: HTMLElement, fit: () => void) {
  const page = drawing?.page;
  if (!page || drawing!.pending || !root.contains(page) || !page.hasPointerCapture(drawing!.pid)) {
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

/** The root a page is drawn in, when it is one of ours (and not a cover or a Podium screen of chunks). */
function rootOf(page: HTMLElement): HTMLElement | null {
  for (const r of roots) if (r.contains(page)) return pagesIn(r).includes(page) ? r : null;
  return null;
}
/** May the pen draw on this page without a mode? Signed in, a band song, the setting on, Podium not locked. */
function penFree(page: HTMLElement, t?: Element | null): boolean {
  if (on_ || !settings.penDraw || !app.me || bandReadonly() || !rootOf(page) || songOf(page) == null) return false; // read-only band: ink is refused (S47)
  if (page.closest('#stage') && document.body.classList.contains('stage-locked')) return false;
  return !t?.closest('button,a,input,textarea,select,[contenteditable]');
}

/** A new stroke from page point (x, y) with the current tool; null when no section is near. */
function startStroke(page: HTMLElement, sid: number, e: PointerEvent, t: Tool, pending: boolean): Drawing | null {
  if (t === 'ptr' && pdfOf(page)) t = 'pen'; // nobody else sees a PDF page: pointing there means writing
  const { x, y } = local(page, e.clientX, e.clientY);
  const a = anchorAt(page, x, y);
  if (!a) return null;
  const row = rowOf(page);
  const st: Stroke = { id: uid(), tool: t === 'hl' ? 'hl' : 'pen', color: t === 'hl' ? HL : color, w: t === 'hl' ? 0.8 : 0.09, s: a.s, o: a.o, k: a.k, p: [], t: Math.floor(Date.now() / 1000) };
  return { song: sid, page, pid: e.pointerId, pen: e.pointerType === 'pen', a, row, pts: [], lp: [], st, live: null, lastSend: -Infinity, layer: t === 'ptr' ? null : layerOn(page),
    unit: a.unit,
    ...(pending ? { pending: true, free: true, x0: e.clientX, y0: e.clientY, t0: performance.now(), tgt: e.target as Element } : {}) };
}
function surface(page: HTMLElement, sid: number) {
  activeRoot = [...rootSong.keys()].find(r => r.contains(page)) ?? null;
  if (sid !== songId) { songId = sid; drawBar() } // the pen bar follows the surface drawn on
}
/** Erase from here on with this pointer (the gum, the pen's eraser end, a held barrel button). */
function startErase(page: HTMLElement, e: PointerEvent, hw: boolean) {
  const { x, y } = local(page, e.clientX, e.clientY);
  page.dataset.erasing = String(e.pointerId);
  page.dataset.eraseHw = hw ? '1' : '';
  erase(page, x, y, hw);
}

function bindPage(page: HTMLElement) {
  if (page.dataset.inkBound) return;
  page.dataset.inkBound = '1';
  page.addEventListener('pointerdown', e => {
    const sid = songOf(page);
    if (!on_ || sid == null) return;
    // In Tekenen a finger draws, the same as the pen and the mouse.
    // Palm rejection: while the pen draws, a resting hand does nothing at all,
    // and a second finger never takes over a stroke in progress.
    if (e.pointerType === 'touch' && drawing) { e.preventDefault(); return }
    // A hand that landed first and the pen comes down: the pen wins, the hand's stroke goes.
    if (e.pointerType === 'pen' && drawing && !drawing.pen) { liveEnd(drawing); drawing = null }
    if (e.button > 0 && e.pointerType === 'mouse') return;
    surface(page, sid);
    e.preventDefault(); e.stopPropagation();
    page.setPointerCapture(e.pointerId);
    const hw = e.pointerType === 'pen' && P.penErases(e); // the pen's eraser end or barrel button
    if (hw || tool === 'eraser') { drawing = null; startErase(page, e, hw); return }
    drawing = startStroke(page, sid, e, tool, false);
    if (drawing) addPoint(e);
  });
  page.addEventListener('pointermove', e => {
    if (cancelling) return;
    if (page.dataset.erasing === String(e.pointerId)) { const { x, y } = local(page, e.clientX, e.clientY); erase(page, x, y, !!page.dataset.eraseHw); return }
    if (!drawing || e.pointerId !== drawing.pid) return;
    if (drawing.pen && P.penErases(e)) { finish(); startErase(page, e, true); return } // the eraser end or barrel pressed mid-stroke
    moved(e);
  });
  const end = (e: PointerEvent) => {
    if (cancelling) return;
    if (page.dataset.erasing === String(e.pointerId)) { delete page.dataset.erasing; redrawAll(); return }
    if (!drawing || e.pointerId !== drawing.pid || drawing.pending) return;
    finish();
  };
  page.addEventListener('pointerup', end);
  page.addEventListener('pointercancel', end);
  page.addEventListener('lostpointercapture', end);
  // iPadOS Scribble reads an Apple Pencil on the page as handwriting and swallows its
  // pointer events (WebKit bug 217430), and a pen drag would scroll. A non-passive touch
  // listener that claims the pen's touches keeps them with the page: in Tekenen every
  // touch, outside it the stylus's (touchType, or the pen that just came down).
  const claim = (e: TouchEvent) => { if (songOf(page) != null && e.cancelable) { e.preventDefault(); return true } return false };
  page.addEventListener('touchstart', e => {
    const stylus = [...e.touches].some(t => (t as Touch & { touchType?: string }).touchType === 'stylus');
    if (stylus) { sawTouchType = true; document.body.classList.remove('pen-near') }
    if (!stylus && !penDown) return;
    if (on_ ? claim(e) : penFree(page, e.target as Element) && claim(e)) stylusClaim = performance.now();
  }, { passive: false });
  page.addEventListener('touchmove', e => { if (on_ || penDown) claim(e) }, { passive: false });
}

/** Window-level pen and finger input outside Tekenen (installed once by initInk). */
function bindPen() {
  const pageAt = (t: EventTarget | null) => (t as Element | null)?.closest?.<HTMLElement>('.ak-page') ?? null;
  addEventListener('pointerdown', e => {
    // A stylus can reuse its pointer ID. This is a new contact, even
    // inside the previous stroke's delayed-click window.
    tookRecent.delete(e.pointerId);
    if (e.pointerType === 'touch') return fingerDown(e);
    if (e.pointerType !== 'pen') return;
    P.penSeen(pen, performance.now(), e.clientX, e.clientY, false);
    P.dwellReset(dw); dot(null);
    if (pal()?.contains(e.target as Node)) { palAlive(); return }
    const page = pageAt(e.target);
    if (!page || !penFree(page, e.target as Element)) { if (on_ && page && rootOf(page)) palAlive(); return }
    const sid = songOf(page)!;
    surface(page, sid);
    penDown = true;
    palShow(e.clientX, e.clientY, false); // first contact, also without hover: the palette comes, the stroke counts
    if (P.penErases(e) || tool === 'eraser') {
      // The gum takes the contact at once: nothing else hears it.
      e.preventDefault(); e.stopPropagation();
      took.add(e.pointerId);
      try { page.setPointerCapture(e.pointerId) } catch { /* the pointer is gone */ }
      drawing = null;
      startErase(page, e, P.penErases(e));
      return;
    }
    drawing = startStroke(page, sid, e, tool, true);
    if (drawing) addPoint(e);
  }, true);
  addEventListener('pointermove', e => {
    if (e.pointerType === 'touch') { taps.move(e.pointerId, e.clientX, e.clientY); return }
    if (e.pointerType !== 'pen' || cancelling) return;
    const now = performance.now();
    if (!e.buttons) return penHover(e, now);
    P.penSeen(pen, now, e.clientX, e.clientY, false);
    palAlive();
    const owned = took.has(e.pointerId);
    if (!owned && !(drawing?.pending && drawing.pid === e.pointerId)) return;
    if (owned) e.stopPropagation(); // nobody else hears a pointer that is ink's (Podium's swipe, the sheet's presses)
    const page = drawing?.page ?? pageAt(e.target);
    if (page?.dataset.erasing === String(e.pointerId)) {
      const { x, y } = local(page, e.clientX, e.clientY);
      erase(page, x, y, !!page.dataset.eraseHw);
      return;
    }
    const d = drawing;
    if (!d || d.pid !== e.pointerId) return;
    if (P.penErases(e)) { // the eraser end or barrel pressed during the contact
      e.stopPropagation();
      if (d.pending) { commit(d); liveEnd(d); drawing = null } // claim the contact; a few still points are no stroke
      else finishStroke(d);
      took.add(e.pointerId);
      startErase(d.page, e, true);
      return;
    }
    moved(e);
    if (d.pending) {
      if (!P.isStroke(d.x0!, d.y0!, e.clientX, e.clientY)) return;
      // A long press already opened a menu, or picked up a header or a bar: no stroke.
      if (document.querySelector('.ctx,.ak-armed')) { drawing = null; afterPending(); return }
      commit(d);
      liveTail(d, predicted(d, e));
    }
    e.stopPropagation();
    palDodge(e.clientX, e.clientY);
  }, true);
  const up = (e: PointerEvent) => {
    if (e.pointerType === 'touch') return fingerUp(e);
    if (e.pointerType !== 'pen' || cancelling) return;
    penDown = false;
    const mine = took.has(e.pointerId);
    took.delete(e.pointerId);
    const page = drawing?.page ?? pageAt(e.target);
    if (mine && (!drawing || drawing.pid !== e.pointerId)) { // a gum contact (or one a one-shot gum ended)
      e.stopPropagation();
      if (page) delete page.dataset.erasing;
      released(e.pointerId);
      redrawAll();
      return;
    }
    const d = drawing;
    if (!d || d.pid !== e.pointerId || !d.free) return;
    drawing = null;
    if (d.pending) {
      // A tap or a hold: the sheet's own handlers have it. Where iPadOS sent no click
      // (its touch was claimed), the tap clicks itself.
      afterPending();
      if (e.type === 'pointerup' && stylusClaim >= d.t0! - 100 && !document.querySelector('.ctx')) {
        stylusClaim = 0;
        const t = d.tgt!;
        setTimeout(() => { if (t.isConnected) { eatNative = performance.now() + 500; t.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, clientX: e.clientX, clientY: e.clientY, detail: 1, view: window })) } });
      }
      return;
    }
    e.stopPropagation();
    released(e.pointerId);
    finishStroke(d);
  };
  addEventListener('pointerup', up, true);
  addEventListener('pointercancel', up, true);
  // The click that ends a pen stroke is the stroke's: no grips, no section panel, no page turn.
  // A pen tap that clicked itself (above) is the only click of that tap.
  addEventListener('click', e => {
    // Only a pointer click on the sheet could finish a stroke. A keyboard
    // activation or a tap on Samen, its menu or the palette belongs to that control.
    if (!pageAt(e.target) || (e.detail === 0 && ((e as PointerEvent).pointerId ?? -1) < 0)) return;
    if (inkTook(e as PointerEvent) || (e.isTrusted && performance.now() < eatNative)) { e.stopImmediatePropagation(); e.preventDefault() }
  }, true);
  // A pen's barrel button is a right click on Windows: on the sheet it erases, never a browser menu.
  addEventListener('contextmenu', e => {
    const page = pageAt(e.target);
    if (page && rootOf(page) && settings.penDraw && ((e as PointerEvent).pointerType === 'pen' || took.size || inkTook(e as PointerEvent))) { e.preventDefault(); e.stopImmediatePropagation() }
  }, true);
  addEventListener('pointerout', e => {
    if (e.pointerType !== 'pen' || e.relatedTarget) return;
    pen.hover = false; P.dwellReset(dw); dot(null);
    document.body.classList.remove('pen-near');
  }, true);
}
let eatNative = 0;

/** A pen contact becomes a stroke: the sheet's press handlers hear a cancel, the stroke is drawn from its first point. */
function commit(d: Drawing) {
  d.pending = false;
  took.add(d.pid);
  cancelling = true;
  try { d.tgt?.dispatchEvent(new PointerEvent('pointercancel', { bubbles: true, pointerId: d.pid, pointerType: 'pen', isPrimary: true })) } finally { cancelling = false }
  try { d.page.setPointerCapture(d.pid) } catch { /* the pointer is gone */ }
  getSelection()?.removeAllRanges(); // a pen drag over text selects nothing
  liveBegin(d); // the stroke so far, from its first point
  sendLine(d);
}
function afterPending() {
  if (reloadAfter != null && !drawing) { const id = reloadAfter; reloadAfter = null; load(id) }
}
function finishStroke(d: Drawing) { drawing = d; finish() }

/** The pen hovers (no contact): the palette and the tool dot come, a still hover brings the palette to the tip. */
let dwellT = 0;
function penHover(e: PointerEvent, now: number) {
  P.penSeen(pen, now, e.clientX, e.clientY, true);
  const over = pal()?.contains(e.target as Node);
  if (over) { palAlive(); dot(null); return }
  const page = (e.target as Element | null)?.closest?.<HTMLElement>('.ak-page');
  const free = !!page && (penFree(page) || (on_ && !!rootOf(page) && songOf(page) != null));
  if (!free) { dot(null); return }
  if (!sawTouchType && !on_) document.body.classList.add('pen-near'); // no pan for the pen (Windows, Android): set before it touches
  dot(e.clientX, e.clientY);
  if (!on_) palShow(e.clientX, e.clientY, false);
  P.dwellMove(dw, now, e.clientX, e.clientY);
  clearTimeout(dwellT);
  dwellT = window.setTimeout(() => { if (pen.hover && !on_ && P.dwellDue(dw, performance.now())) palShow(pen.x, pen.y, true) }, P.DWELL_MS + 20);
}

// ---------- two- and three-finger taps: undo and redo ----------
const fingers = new Map<number, HTMLElement>();
function fingerDown(e: PointerEvent) {
  const page = (e.target as Element | null)?.closest?.<HTMLElement>('.ak-page');
  if (!page || !rootOf(page) || songOf(page) == null || !app.me || !settings.penTaps) return;
  if (page.closest('#stage') && document.body.classList.contains('stage-locked')) return;
  document.body.classList.remove('pen-near');
  fingers.set(e.pointerId, page);
  taps.down(e.pointerId, e.clientX, e.clientY, performance.now());
  if (taps.multi) {
    for (const id of fingers.keys()) { took.add(id); released(id, 600) }
    // In Tekenen the first finger began a dot: a tap with two fingers is not a stroke.
    if (drawing && !drawing.pen && !drawing.pending) { liveEnd(drawing); drawing = null }
  }
}
function fingerUp(e: PointerEvent) {
  const page = fingers.get(e.pointerId);
  if (!page) return;
  fingers.delete(e.pointerId);
  if (took.has(e.pointerId)) released(e.pointerId);
  // A cancel (the browser took the touches for a pinch or a pan) is never a tap.
  const g = e.type === 'pointercancel' ? taps.cancel(e.pointerId) : taps.up(e.pointerId, performance.now());
  if (!fingers.size) { for (const id of [...took]) if (!drawing || drawing.pid !== id) took.delete(id) }
  if (!g) return;
  const id = songOf(page);
  if (id == null) return;
  if (g === 'undo' ? undoInk(id) : redoInk(id)) {
    navigator.vibrate?.(10);
    if (g === 'undo') actToast(uiText('uiLiedjes.streepWeg'), [{ label: uiText('uiLiedjes.terugzetten'), icon: 'redo', run: () => redoInk(id) }], 4000);
    else toast(uiText('uiLiedjes.streepTerug'), 2000);
  }
}

function sendLine(d: Drawing, last?: Stroke) {
  const now = performance.now();
  if (!last && now - d.lastSend < 90) return;
  d.lastSend = now;
  // A private stroke has no live preview: nobody else may see it (P61 C).
  if (d.layer === PRIV) return;
  const st = { ...(last ?? d.st), p: P.previewPoints(last?.p ?? d.pts) };
  relay({ kind: d.layer == null ? 'ink-ptr' : 'ink-live', song: d.song, st, band: d.layer === 0, count: d.pts.length * 2 + Number(!!last) });
}

function addPoint(e: PointerEvent) {
  const d = drawing!;
  const { x, y } = local(d.page, e.clientX, e.clientY);
  const p = [r2((x - d.a.x0) / d.row), r2((y - d.a.y0) / d.row)];
  if (e.pointerType === 'pen' && e.pressure > 0) p.push(r2(e.pressure));
  d.pts.push(p); d.lp.push([x, y]);
  d.st.p = d.pts;
  if (d.pending) return; // not a stroke yet: its points wait
  if (!d.live) liveBegin(d); else liveSeg(d.live, d.lp, d.lp.length - 1);
  sendLine(d);
}
/** A move of the drawing pointer: every point the browser coalesced is part of the stroke;
 *  its predicted points only extend the live tail and are never kept. */
function moved(e: PointerEvent) {
  const cs = e.getCoalescedEvents?.();
  for (const c of cs?.length ? cs : [e]) addPoint(c);
  const d = drawing;
  if (d && !d.pending && d.pid === e.pointerId) liveTail(d, predicted(d, e));
}
/** The browser's predicted points (page pixels), a short way ahead of the tip only. */
function predicted(d: Drawing, e: PointerEvent): number[][] {
  const out: number[][] = [], last = d.lp[d.lp.length - 1];
  if (!last) return out;
  for (const q of e.getPredictedEvents?.() ?? []) {
    const { x, y } = local(d.page, q.clientX, q.clientY);
    if (Math.hypot(x - last[0], y - last[1]) > d.row * 1.5 || out.length >= 4) break;
    out.push([x, y]);
  }
  return out;
}

// ---------- the live layer (B10) ----------
// While the pen is down the stroke is drawn on a canvas over the page, one segment per new
// point, so a long stroke costs no more per move than a short one (an SVG path's d would be
// rewritten whole each move). The last half segment and the predicted points go on a second
// canvas that is cleared each move: the line reaches the tip, and a wrong guess leaves nothing.
// On the lift the stroke goes into the SVG overlay (saved, simplified) and both canvases go.
interface Live { c: HTMLCanvasElement; t: HTMLCanvasElement; cx: CanvasRenderingContext2D; tx: CanvasRenderingContext2D; k: number; len: number }
// The two canvases stay on their page between strokes (hidden and cleared): no allocation when the pen comes down.
const lives = new WeakMap<HTMLElement, Live>();
function liveBegin(d: Drawing) {
  const page = d.page, W = page.offsetWidth, H = page.offsetHeight;
  const r = page.getBoundingClientRect(), scale = r.width / (W || 1) || 1;
  const k = Math.min(scale * (devicePixelRatio || 1), Math.sqrt(16e6 / Math.max(1, W * H))); // within what Safari allows
  let l = lives.get(page);
  if (!l || !l.c.isConnected) {
    const mk = (cls: string) => { const c = document.createElement('canvas'); c.className = cls; page.append(c); return c };
    const c = mk('ak-ink-live'), t = mk('ak-ink-tail');
    l = { c, t, cx: c.getContext('2d')!, tx: t.getContext('2d')!, k, len: 0 };
    lives.set(page, l);
  }
  const hl = d.st.tool === 'hl';
  // The live stroke in the page's light (E31): the counterpart the saved stroke will get.
  const cs = getComputedStyle(page), key = P.inkKey(d.st.tool, d.st.color), v = (n: string) => cs.getPropertyValue(n).trim();
  const paint = (key && v('--ak-ink-' + key)) || (d.st.color ?? (hl ? HL : COLORS[1]));
  const look = hl ? `;opacity:${v('--ak-ink-hlo') || '.38'};mix-blend-mode:${v('--ak-ink-blend') || 'multiply'}` : '';
  // In amber and red light the live stroke has the pattern the saved one gets (M59).
  const mono = /^(amber|red)$/.test(page.closest<HTMLElement>('#stage')?.dataset.light ?? '');
  const dash = mono ? P.inkDash(d.st.tool, d.st.color, d.st.w * d.row).split(' ').filter(Boolean).map(Number) : [];
  for (const [c, x] of [[l.c, l.cx], [l.t, l.tx]] as const) {
    const w = Math.ceil(W * k), h = Math.ceil(H * k);
    if (c.width !== w || c.height !== h) { c.width = w; c.height = h } else { x.setTransform(1, 0, 0, 1, 0, 0); x.clearRect(0, 0, w, h) }
    c.style.cssText = `position:absolute;left:0;top:0;width:${W}px;height:${H}px;pointer-events:none${look}`;
    c.hidden = false;
    x.setTransform(k, 0, 0, k, 0, 0);
    x.lineWidth = d.st.w * d.row; x.lineCap = 'round'; x.lineJoin = 'round';
    x.strokeStyle = paint; x.setLineDash(dash);
    delete c.dataset.n; delete c.dataset.pred; delete c.dataset.predAll;
  }
  l.k = k; l.len = 0;
  d.live = l;
  for (let i = 1; i < d.lp.length; i++) liveSeg(l, d.lp, i);
  liveTail(d, []);
}
const mid = (a: number[], b: number[]) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
/** The smoothed segment up to the middle of point i-1 and i (the same curve as pathD). */
function liveSeg(l: Live, P: number[][], i: number) {
  if (i < 1) return;
  const from = i === 1 ? P[0] : mid(P[i - 2], P[i - 1]), to = mid(P[i - 1], P[i]);
  const x = l.cx;
  // The pattern runs on across segments (M59): each starts where the last one ended.
  x.lineDashOffset = l.len; l.len += Math.hypot(to[0] - from[0], to[1] - from[1]);
  x.beginPath(); x.moveTo(from[0], from[1]); x.quadraticCurveTo(P[i - 1][0], P[i - 1][1], to[0], to[1]); x.stroke();
  l.c.dataset.n = String(P.length);
}
/** The tip: from the last middle to the last point, then the predicted points. */
function liveTail(d: Drawing, pred: number[][]) {
  const l = d.live, P = d.lp, n = P.length;
  if (!l || !n) return;
  const x = l.tx;
  x.setTransform(1, 0, 0, 1, 0, 0); x.clearRect(0, 0, l.t.width, l.t.height); x.setTransform(l.k, 0, 0, l.k, 0, 0);
  const from = n > 1 ? mid(P[n - 2], P[n - 1]) : P[0];
  x.lineDashOffset = l.len;
  x.beginPath(); x.moveTo(from[0], from[1]); x.lineTo(P[n - 1][0] + (n > 1 ? 0 : 0.01), P[n - 1][1]);
  for (const q of pred) x.lineTo(q[0], q[1]);
  x.stroke();
  l.t.dataset.pred = String(pred.length);
  l.t.dataset.predAll = String(+(l.t.dataset.predAll ?? 0) + pred.length);
}
function liveEnd(d: Drawing) {
  const l = d.live;
  if (!l) return;
  d.live = null;
  for (const [c, x] of [[l.c, l.cx], [l.t, l.tx]] as const) { x.setTransform(1, 0, 0, 1, 0, 0); x.clearRect(0, 0, c.width, c.height); c.hidden = true }
}

function finish() {
  const d = drawing!; drawing = null;
  took.delete(d.pid);
  const pressures = d.pts.map(p => p[2]).filter(Boolean) as number[];
  const avg = pressures.length ? pressures.reduce((a, b) => a + b, 0) / pressures.length : 0.5;
  const st: Stroke = { ...d.st, p: simplify(d.pts).map(p => [p[0], p[1]]) };
  if (st.tool === 'pen') st.w = r2(0.05 + 0.09 * avg * 2) || 0.09;
  if (d.unit != null) lastMark = { song: d.song, unit: d.unit };
  sendLine(d, st);
  if (d.layer == null) {
    ghosts.set(st.id, { st, by: '', at: performance.now(), song: d.song });
    fadeLoop();
    liveEnd(d);
    return;
  }
  if (savable(d.layer)) { addStroke(d.song, d.layer, st); redrawAll() }
  liveEnd(d); // the SVG has it now
  if (reloadAfter != null) { const id = reloadAfter; reloadAfter = null; load(id) }
}

/** Erase what is under page point (x, y) on my layer. A one-shot gum (not the pen's own
 *  eraser end, hw) erases one stroke, then the pen draws again. */
function erase(page: HTMLElement, x: number, y: number, hw = false) {
  const id = songOf(page);
  if (id == null) return;
  const row = rowOf(page), layer = layerOn(page), l = ink(id).layers.get(layer);
  if (!l) return;
  const R = row * 0.5;
  for (const st of [...l.strokes]) {
    const a = anchorOn(page, st);
    if (!a) continue;
    if (st.p.some(p => Math.hypot(a.x0 + p[0] * row - x, a.y0 + p[1] * row - y) < R + st.w * row / 2)) {
      delStroke(id, layer, st.id);
      page.querySelector(`svg.ak-ink [data-id="${CSS.escape(st.id)}"]`)?.remove();
      if (!hw && P.gumUsed(gum)) { tool = gumBack; delete page.dataset.erasing; drawBar(); drawPal(); return }
    }
  }
}

// ---------- the pen palette (P58): beside the tip on hover or first contact, gone 4 s after the pen ----------
const PAL_CSS = `#penPal{position:fixed;z-index:70;display:grid;grid-template-columns:repeat(7,auto);gap:4px;align-items:center;background:var(--card);color:var(--ink);border:1px solid var(--line);border-radius:14px;padding:6px;box-shadow:0 8px 28px #0003;transition:opacity .35s;touch-action:none;width:max-content;max-width:calc(100vw - 16px)}
#penPal[hidden]{display:none}#penPal.fade{opacity:0;pointer-events:none}
#penPal button{min-width:34px;min-height:34px;padding:0;display:grid;place-items:center}
#penPal button.on{background:var(--action);color:#fff}
#penPal .sw{background:var(--c);border:2px solid transparent;border-radius:50%;width:28px;height:28px;min-width:28px;min-height:28px;justify-self:center}
#penPal .sw.on{outline:3px solid var(--acc);outline-offset:2px;background:var(--c)}
#penPal .seg{grid-column:span 3;display:flex}
#penPal .ptr1{grid-column:1/-1;display:flex}#penPal button.ptr1,#inkBar button.ptr1{flex:1;display:flex;gap:6px;align-items:center;justify-content:center;padding:0 12px;font-weight:600}#penPal .seg button{flex:1 0 auto;padding:0 8px;font-size:13px;white-space:nowrap}
#penPal [data-gum=locked]{box-shadow:inset 0 0 0 2px #fff}
#penPal [data-target]{position:relative}#penPal [data-target] .tl{position:absolute;left:0;top:0;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0)}#penPal [data-target] svg{width:18px;height:18px}
#inkBar [data-target]{display:inline-flex;align-items:center;gap:4px}#inkBar [data-target] svg{width:15px;height:15px;flex:none}
#penPal details{position:relative}#penPal summary{list-style:none;cursor:pointer;display:grid;place-items:center;min-width:34px;min-height:34px}#penPal summary::-webkit-details-marker{display:none}
#penPal details>div{position:absolute;right:0;top:calc(100% + 8px);background:var(--card);border:1px solid var(--line);border-radius:10px;padding:10px;display:flex;flex-direction:column;gap:6px;min-width:200px;box-shadow:0 8px 28px #0003}
#penPal label{display:flex;gap:6px;align-items:center;white-space:nowrap}
#penDot{position:fixed;z-index:71;width:10px;height:10px;margin:-5px 0 0 -5px;border-radius:50%;pointer-events:none;box-shadow:0 0 0 1.5px #fff8}
#penDot[hidden]{display:none}
.pen-near .ak-page{touch-action:pinch-zoom}`;
let palEl: HTMLElement | null = null, dotEl: HTMLElement | null = null, palT = 0;
function pal(): HTMLElement | null { return palEl }
function palCss() { if (!document.getElementById('penPalCss')) { const s = document.createElement('style'); s.id = 'penPalCss'; s.textContent = PAL_CSS; document.head.append(s) } }
function ensurePal(): HTMLElement {
  if (palEl) return palEl;
  palCss();
  palEl = document.createElement('div');
  palEl.id = 'penPal'; palEl.hidden = true;
  palEl.setAttribute('role', 'toolbar'); palEl.setAttribute('aria-label', uiText('set.pen'));
  document.body.append(palEl);
  bottomTool(palEl, 'floating');
  palEl.addEventListener('click', e => { barClick(e); palAlive() });
  palEl.addEventListener('change', e => { barChange(e, palEl!); palAlive() });
  return palEl;
}
/** Show the palette beside (x, y). at: move it there even when it is already up (the dwell). */
function palShow(x: number, y: number, at: boolean) {
  const el = ensurePal(), was = !el.hidden && !el.classList.contains('fade');
  el.hidden = false; el.classList.remove('fade');
  if (!was) drawPal();
  if (!was || at) palPlace(x, y);
  palAlive();
}
function palPlace(x: number, y: number) {
  const el = palEl!, r = el.getBoundingClientRect();
  const p = P.palettePlace(x, y, r.width, r.height, innerWidth, innerHeight);
  el.style.left = p.left + 'px'; el.style.top = p.top + 'px';
}
/** The pen wrote close to the palette: it steps aside. */
function palDodge(x: number, y: number) {
  if (!palEl || palEl.hidden) return;
  const r = palEl.getBoundingClientRect();
  if (P.near(r, x, y)) palPlace(x, y);
}
function palAlive() {
  if (!palEl || palEl.hidden) return;
  clearTimeout(palT);
  palT = window.setTimeout(palFade, P.PALETTE_MS);
}
function palFade() {
  if (!palEl) return;
  if (palEl.querySelector('details[open]') && P.paletteDue(pen, performance.now() - P.PALETTE_MS)) { palAlive(); return }
  palEl.classList.add('fade');
  if (!pen.hover) document.body.classList.remove('pen-near');
  palT = window.setTimeout(() => { if (palEl?.classList.contains('fade')) { palEl.hidden = true; palEl.querySelector('details')?.removeAttribute('open') } }, 400);
}
function palHide() { if (palEl) { clearTimeout(palT); palEl.hidden = true } dot(null); document.body.classList.remove('pen-near') }
function dot(x: number | null, y = 0) {
  if (x == null) { if (dotEl) dotEl.hidden = true; return }
  if (!dotEl) { ensurePal(); dotEl = document.createElement('div'); dotEl.id = 'penDot'; document.body.append(dotEl) }
  dotEl.hidden = false;
  dotEl.style.left = x + 'px'; dotEl.style.top = y + 'px';
  dotEl.style.background = tool === 'eraser' ? 'transparent' : tool === 'hl' ? P.inkPaint('hl') : tool === 'ptr' ? '#e2462c' : P.inkPaint('pen', color);
  dotEl.style.border = tool === 'eraser' ? '2px solid var(--ink)' : '0';
}

let fading = 0, fadeT = 0;
function fadeLoop() {
  // A screen in the background runs no animation frames: a timer still takes the pointer away.
  clearTimeout(fadeT);
  fadeT = window.setTimeout(() => {
    const now = performance.now();
    let gone = false;
    for (const [id, g] of ghosts) if (now - g.at > FADE) { ghosts.delete(id); gone = true }
    if (gone) redrawPages();
    if (ghosts.size) fadeLoop();
  }, FADE + 100);
  if (fading) { redrawPages(); return }
  const tick = () => {
    const now = performance.now();
    for (const [id, g] of ghosts) if (now - g.at > FADE) ghosts.delete(id);
    for (const r of roots) for (const p of pagesIn(r)) {
      const svg = p.querySelector('svg.ak-ink');
      if (!svg) continue;
      for (const g of svg.querySelectorAll<SVGGElement>('[data-g]')) {
        const gh = ghosts.get(g.dataset.g!);
        if (!gh) g.remove(); else if (gh.layer == null) g.setAttribute('opacity', Math.max(0, 1 - (now - gh.at) / FADE).toFixed(2));
      }
    }
    fading = ghosts.size ? requestAnimationFrame(tick) : 0;
  };
  redrawPages();
  fading = requestAnimationFrame(tick);
}

// ---------- toolbar ----------
let GUM_TIP: string;
localizeLabel(() => { GUM_TIP = uiText('uiLiedjes.gumEenTikGumtEen') });
let PTR_TIP: string;
localizeLabel(() => { PTR_TIP = uiText('uiLiedjes.aanwijzenVerdwijntNaEenPaar') });
/** Is this device in a Samen session (bandsession.ts tells us)? Then Aanwijzen comes first. */
let inSession: () => boolean = () => false;
let canPoint = () => false;
let point: (song: number, unit: number) => void = () => {};
let lastMark: { song: number; unit: number } | undefined;
export function inkSession(f: () => boolean, leading: () => boolean, cue: typeof point) {
  inSession = f; canPoint = leading; point = cue;
}
export function inkDrawing() { return !!drawing }
export function showsInkSong(song: number) {
  return rootSong.get($('stage').hidden ? $('pages') : $('stage')) === song;
}
/** The pen's line across its swatch, shown only in amber and red stage light (M59), where the colours look alike. */
function swatchLine(c: string): string {
  const dash = P.inkDash('pen', c, 3);
  return `<svg class="swl" viewBox="0 0 30 30" aria-hidden="true"><path d="M5 15H25"${dash ? ` stroke-dasharray="${dash}"` : ''}/></svg>`;
}
/** Colours, markeerstift, gum, aanwijzen and the layer: the same in the pen bar and the palette.
 *  In a Samen session Aanwijzen leads, with its name: pointing at a bar on everyone's screen is
 *  what the pen is for then (P58 B9). */
function toolsHtml(): string {
  const btn = (t: Tool, ic: string, tip: string) => `<button data-tool="${t}" class="${tool === t ? 'on' : ''}" data-tip="${tip}" aria-label="${tip.split(':')[0]}"${t === 'eraser' && tool === 'eraser' ? ` data-gum="${gum.mode === 'locked' ? 'locked' : 'once'}"` : ''}>${icon(ic)}</button>`;
  const samen = inSession();
  const lead = samen ? `<span class="grp ptr1"><button data-tool="ptr" class="ptr1${tool === 'ptr' ? ' on' : ''}" data-tip="${uiAttribute('uiLiedjes.liveBijIedereenInDe')}">${icon('pointer')}<span>${uiText('uiLiedjes.aanwijzen')}</span></button></span>` : '';
  const look = canPoint() ? `<button data-a="look" class="ptr1" data-tip="${uiAttribute('uiLiedjes.brengVolgersNaarJeLaatst')}">${icon('eye')} ${uiText('uiLiedjes.kijkHier')}</button>` : '';
  return lead + look + `<span class="grp">${COLORS.map(c => `<button data-color="${c}" class="sw${tool === 'pen' && color === c ? ' on' : ''}" style="--c:${P.inkPaint('pen', c)}" data-tip="${uiAttribute('set.pen')}" aria-label="${uiAttribute('set.pen')}">${swatchLine(c)}</button>`).join('')}</span>` +
    `<span class="grp">${btn('hl', 'marker', uiText('uiLiedjes.markeerstift'))}${btn('eraser', 'eraser', GUM_TIP)}${samen ? '' : btn('ptr', 'pointer', PTR_TIP)}</span>` +
    targetsHtml();
}
/** Who reads what the pen draws (P61 C): Alleen ik first and the start, Band one tap. Mijn laag
 *  (the band reads along, kept as a part when someone leaves) stays for the layers people have. */
function targetsHtml(): string {
  // The floating palette shows the icons only (its width is what keeps it beside the pen); the bar has the words.
  const b = (t: Target, label: string, tip: string, ic: string) => `<button data-target="${t}" class="${target === t ? 'on' : ''}" aria-pressed="${target === t}" aria-label="${esc(label)}. ${esc(tip)}" data-tip="${esc(label)}: ${esc(tip)}">${ic}<span class="tl">${esc(label)}</span></button>`;
  // On a PDF reading view only Alleen ik: nobody else reads that page (M30).
  if (pdfSurface()) return `<span class="seg grp" role="group" aria-label="${uiAttribute('ownNotes.whoReads')}"><button data-target="priv" class="on" aria-pressed="true" disabled aria-label="${uiAttribute('ownNotes.onlyMe')}. ${uiAttribute('pdfInk.privTip')}" data-tip="${uiAttribute('ownNotes.onlyMe')}: ${uiAttribute('pdfInk.privTip')}">${icon('lock')}<span class="tl">${esc(uiText('ownNotes.onlyMe'))}</span></button></span>`;
  return `<span class="seg grp" role="group" aria-label="${uiAttribute('ownNotes.whoReads')}">` +
    b('priv', uiText('ownNotes.onlyMe'), uiText('ownNotes.penPrivTip'), icon('lock')) +
    b('me', uiText('uiLiedjes.mijnLaag'), uiText('uiLiedjes.tekenOpJeEigenLaag'), icon('user')) +
    b('band', uiText('rail.band'), uiText('uiLiedjes.tekenOpDeGedeeldeBandlaag'), icon('users')) + `</span>`;
}
function undoHtml(): string {
  const cur = songId == null ? null : ink(songId);
  return `<button data-a="undo" data-tip="${uiAttribute('uiLiedjes.ongedaanMakenOfTikMet')}" aria-label="${uiAttribute('uiAgenda.ongedaanMaken')}"${cur?.undo.length ? '' : ' disabled'}>${icon('undo')}</button>` +
    `<button data-a="redo" data-tip="${uiAttribute('uiLiedjes.opnieuwOfTikMetDrie')}" aria-label="${uiAttribute('uiOpnames.opnieuw')}"${cur?.redo.length ? '' : ' disabled'}>${icon('redo')}</button>`;
}
function drawnIds(id: number | null): Set<string> {
  const drawn = new Set<string>();
  for (const r of roots) if (rootSong.get(r) === id) for (const p of pagesIn(r)) for (const el of p.querySelectorAll<SVGElement>('svg.ak-ink [data-id]')) drawn.add(el.dataset.id!);
  return drawn;
}
function layersHtml(): string {
  const cur = songId == null ? null : ink(songId);
  const all = cur ? [...cur.layers.values()].filter(l => l.strokes.length) : [];
  const mine = cur?.layers.get(barLayer());
  const drawn = drawnIds(songId);
  const loose = mine ? mine.strokes.filter(s => !drawn.has(s.id) && ofSurface(s)) : [];
  return `<details class="layers"><summary data-tip="${uiAttribute('uiLiedjes.lagenTonenOfVerbergenAfdrukken')}" aria-label="${uiAttribute('uiLiedjes.lagen')}">${icon('layers')}</summary><div>` +
    `<span class="small" style="max-width:28ch;white-space:normal">${uiText('uiLiedjes.zichtbaarheidLagen')}</span>` +
    (all.length ? all.map(l => `<label><input type="checkbox" data-layer="${l.layer}"${prefs.hidden.includes(l.layer) ? '' : ' checked'}> ${layerName(l)} <span class="small">${l.strokes.length}</span></label>`).join('') : `<span class="small">${uiText('uiLiedjes.nogNietsGetekend')}</span>`) +
    `<label><input type="checkbox" data-print${prefs.print ? ' checked' : ''}> ${uiText('uiLiedjes.meeprinten')}</label>` +
    (loose.length ? `<button data-a="loose" class="sm">${tn('uiLiedjes.losseKrabbelsWissen', loose.length)}</button><span class="small">${uiText('uiLiedjes.hunRegelStaatNietMeer')}</span>` : '') +
    `</div></details>`;
}
/** A layer in the Lagen list: who drew it and, for the reader's own, who reads it. */
function layerName(l: Layer): string {
  if (l.layer === PRIV) return `${icon('lock')} ${uiText('ownNotes.onlyMe')} <span class="small">${uiText('ownNotes.onlyYouSee')}</span>`;
  if (!l.layer) return uiText('rail.band');
  const me = l.layer === app.me?.id;
  return avatar({ id: l.layer, name: me ? app.me!.name : l.name }, 18) + ' ' + (me ? `${uiText('uiLiedjes.mijnLaag')} <span class="small">${uiText('ownNotes.bandReads')}</span>` : esc(l.part || l.name || uiText('uiLiedjes.bandlid')));
}
function drawBar() {
  const bar = $('inkBar');
  bar.hidden = !on_;
  drawPal();
  if (!on_) return;
  bar.innerHTML = toolsHtml() + undoHtml() + layersHtml() + `<button data-a="close" data-tip="${labelText('runband.finishInk')}">${labelText('runband.finish')}</button>`;
}
function drawPal() {
  if (!palEl || palEl.hidden) return;
  const open = !!palEl.querySelector('details[open]');
  palEl.innerHTML = toolsHtml() + undoHtml() + layersHtml();
  if (open) palEl.querySelector('details')?.setAttribute('open', '');
}

/** A tap in the pen bar or the palette. */
function barClick(e: Event) {
  const b = (e.target as HTMLElement).closest<HTMLElement>('button');
  if (!b) return;
  if (b.dataset.color) { tool = 'pen'; color = b.dataset.color; gum.mode = 'off' }
  if (b.dataset.tool === 'eraser') {
    // One tap: the gum for one stroke, then the pen again. A double tap locks it.
    const was = tool, m = P.gumTap(gum, performance.now());
    if (m === 'off') tool = gumBack;
    else { if (was !== 'eraser') gumBack = was; tool = 'eraser' }
  } else if (b.dataset.tool) { tool = b.dataset.tool as Tool; gum.mode = 'off' }
  if (b.dataset.target) target = b.dataset.target as Target;
  if (b.dataset.a === 'look') {
    if (canPoint() && lastMark && lastMark.song === songId) point(lastMark.song, lastMark.unit);
    else toast(uiText('uiLiedjes.wijsEerstEenRegelAan'));
    return;
  }
  if (b.dataset.a === 'close') return setOn(false);
  const id = songId;
  if (b.dataset.a === 'undo' && id != null) undoInk(id);
  if (b.dataset.a === 'redo' && id != null) redoInk(id);
  if (b.dataset.a === 'loose' && id != null) {
    const drawn = drawnIds(id);
    const layer = barLayer(), l = ink(id).layers.get(layer);
    for (const s of [...(l?.strokes ?? [])]) if (!drawn.has(s.id) && ofSurface(s)) delStroke(id, layer, s.id);
    redrawPages(); // the set-aside line on a PDF page goes with them
  }
  drawBar();
}
function barChange(e: Event, root: HTMLElement) {
  const i = e.target as HTMLInputElement;
  if (i.dataset.layer != null) {
    const id = +i.dataset.layer;
    prefs.hidden = i.checked ? prefs.hidden.filter(x => x !== id) : [...prefs.hidden, id];
  }
  if (i.dataset.print != null) prefs.print = i.checked;
  savePrefs(); redrawAll();
  root.querySelector('details')?.setAttribute('open', '');
}

function setOn(v: boolean) {
  on_ = v;
  document.body.classList.toggle('inking', v);
  for (const r of roots) r.classList.toggle('inking', v);
  $('pInk').classList.toggle('on', v); $('stageInk').classList.toggle('on', v);
  if (v && songId != null && app.me && !ink(songId).loaded) load(songId);
  if (v) palHide(); // the pen bar is up: no second palette
  drawBar();
}

/** Leave drawing mode (e.g. when the stage closes): hides the pen bar and the palette. */
export function inkStop() { if (on_) setOn(false); palHide() }

export function initInk() {
  $('pInk').addEventListener('click', () => setOn(!on_));
  $('stageInk').addEventListener('click', () => setOn(!on_));
  const bar = $('inkBar');
  bar.addEventListener('click', barClick);
  bar.addEventListener('change', e => barChange(e, bar));
  bindPen();
  palCss();
  // Cmd/Ctrl+Z takes back ink in Tekenen, while the palette is up, or right after drawing;
  // Shift+Cmd/Ctrl+Z and Ctrl+Y put it back.
  addEventListener('keydown', e => {
    if (!(e.metaKey || e.ctrlKey) || songId == null || bandReadonly()) return;
    const k = e.key.toLowerCase();
    if (k !== 'z' && k !== 'y') return;
    if ((e.target as HTMLElement)?.closest?.('input,textarea,select,[contenteditable]')) return;
    const palUp = !!palEl && !palEl.hidden && !palEl.classList.contains('fade');
    if (!on_ && !palUp && performance.now() - inkAt > 30_000) return;
    const again = k === 'y' || e.shiftKey;
    if (!(again ? ink(songId).redo : ink(songId).undo).length) return;
    e.preventDefault(); e.stopImmediatePropagation();
    if (again) redoInk(songId); else undoInk(songId);
  }, true);
  onLive(e => {
    const changed = e.type === 'changed' && e.topic === 'ink' ? /^\/api\/ink\/(\d+)\//.exec(e.path ?? '') : null;
    if (changed && songs.has(+changed[1])) {
      const id = +changed[1];
      if (drawing?.song === id) reloadAfter = id;
      else if ([...rootSong.values()].includes(id)) load(id);
      else ink(id).loaded = false; // not on screen: reload when it shows again
    }
    if (e.type !== 'relay' || !e.member) return;
    const { kind, song, st, count, band } = e.data ?? {};
    if ((kind !== 'ink-ptr' && kind !== 'ink-live') || ![...rootSong.values()].includes(song) || !songs.has(song) || !P.validPreview(st)) return;
    const layer = kind === 'ink-ptr' ? undefined : band ? 0 : e.member;
    if (layer != null && (prefs.hidden.includes(layer) || ink(song).layers.get(layer)?.strokes.some(s => s.id === st.id))) return;
    const key = e.member + ':' + st.id, old = ghosts.get(key);
    if (old && old.count != null && (!Number.isSafeInteger(count) || count <= old.count)) return;
    if (!old && ghosts.size >= 100) return;
    ghosts.set(key, { st, by: e.by ?? '', at: performance.now(), song, layer, count });
    fadeLoop();
  });
  on('me', () => { for (const s of songs.values()) for (const t of s.saveT.values()) clearTimeout(t); songs.clear(); ghosts.clear(); lastMark = undefined; songId = null; setOn(false); palHide(); waiting.clear(); restored.clear(); sendWaiting() });
  // The network is back: what waited on this device goes to the band.
  addEventListener('online', sendWaiting);
  // A reload or a closed tab within the save's 700 ms keeps the stroke on this device.
  addEventListener('pagehide', () => { for (const [id, s] of songs) if (s.pending.size) { waiting.add(id); writeWaiting(id) } });
}
