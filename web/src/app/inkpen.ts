// The pen's state (P58): pure, no DOM, so it is unit tested.
//
// A web page never hears that a stylus was picked up, put back, squeezed or
// double-tapped (iPadOS gives that only to native apps). What it does see is the
// pen hovering over the glass (Apple Pencil hover on an M2 iPad or newer, S Pen,
// Windows pens) and the pen touching it. From those this module keeps:
//   - "a pen is around": the last hover or contact, for 15 minutes;
//   - the palette's life: it shows on hover or contact and fades 4 s after the last;
//   - the dwell: the pen held still while hovering opens the palette at its tip
//     (the stand-in for squeeze);
//   - the tap/stroke split: a still, short pen contact stays a tap, movement makes a stroke;
//   - two- and three-finger taps: undo and redo;
//   - the gum: one tap erases one stroke, a double tap locks it on.

export const AROUND_MS = 15 * 60_000;
export const PALETTE_MS = 4000;
export const DWELL_MS = 600;
export const DWELL_PX = 6;
export const STROKE_PX = 4;

export interface PenState { last: number; x: number; y: number; hover: boolean }
export const penState = (): PenState => ({ last: -Infinity, x: 0, y: 0, hover: false });

/** Note a pen event (hover or contact) at client point (x, y). */
export function penSeen(s: PenState, now: number, x: number, y: number, hover: boolean) {
  s.last = now; s.x = x; s.y = y; s.hover = hover;
}
/** Has a pen been seen recently (hover or contact within 15 minutes)? */
export const penAround = (s: PenState, now: number) => now - s.last < AROUND_MS;
/** Should the palette still show (pen activity within the last 4 s)? */
export const paletteDue = (s: PenState, now: number) => now - s.last < PALETTE_MS;

/** A still hover: feed every hover point; returns true once, when the pen has stayed within 6 px for 600 ms. */
export interface Dwell { x: number; y: number; t: number; fired: boolean }
export const dwell = (): Dwell => ({ x: NaN, y: NaN, t: 0, fired: false });
export function dwellMove(d: Dwell, now: number, x: number, y: number) {
  if (!(Math.hypot(x - d.x, y - d.y) <= DWELL_PX)) { d.x = x; d.y = y; d.t = now; d.fired = false }
}
export function dwellDue(d: Dwell, now: number): boolean {
  if (d.fired || Number.isNaN(d.x) || now - d.t < DWELL_MS) return false;
  d.fired = true;
  return true;
}
export function dwellReset(d: Dwell) { d.x = NaN; d.y = NaN; d.fired = false }

/** Has a pending pen contact moved far enough to be a stroke rather than a tap? */
export const isStroke = (x0: number, y0: number, x: number, y: number) => Math.hypot(x - x0, y - y0) > STROKE_PX;

/** Which tool a pen event asks for: the eraser end (buttons 32 or button 5) and a held barrel button (buttons 2) erase. */
export const penErases = (e: { buttons: number; button?: number }) => !!(e.buttons & 32) || e.button === 5 || !!(e.buttons & 2);

// ---------- two- and three-finger taps ----------
/** Fingers that land within 150 ms of each other, lift within 300 ms of the first and move under 10 px:
 *  two is undo, three is redo. A pinch, a pan or a slow press is none of them. */
export const TAP_GATHER_MS = 150, TAP_MAX_MS = 300, TAP_MOVE_PX = 10;
interface Finger { x0: number; y0: number; up: boolean; moved: boolean }
export class FingerTaps {
  private f = new Map<number, Finger>();
  private t0 = 0;
  private bad = false;
  private max = 0;
  /** True while two or more fingers of one tap are down (callers then leave the touches alone). */
  get multi() { return this.max >= 2 && !this.bad }
  down(id: number, x: number, y: number, now: number) {
    if (!this.f.size || [...this.f.values()].every(v => v.up)) { this.f.clear(); this.t0 = now; this.bad = false; this.max = 0 }
    else if (now - this.t0 > TAP_GATHER_MS) this.bad = true;
    this.f.set(id, { x0: x, y0: y, up: false, moved: false });
    this.max = Math.max(this.max, [...this.f.values()].filter(v => !v.up).length);
    if (this.max > 3) this.bad = true;
  }
  move(id: number, x: number, y: number) {
    const v = this.f.get(id);
    if (v && !v.up && Math.hypot(x - v.x0, y - v.y0) >= TAP_MOVE_PX) { v.moved = true; this.bad = true }
  }
  /** The browser took a finger (a pinch or a pan began): this is no tap. */
  cancel(id: number): 'undo' | 'redo' | null { this.bad = true; return this.up(id, this.t0) }
  /** A finger lifts. Returns the gesture once the last finger is up. */
  up(id: number, now: number): 'undo' | 'redo' | null {
    const v = this.f.get(id);
    if (!v) return null;
    v.up = true;
    if (now - this.t0 > TAP_MAX_MS) this.bad = true;
    if (![...this.f.values()].every(x => x.up)) return null;
    const n = this.max, ok = !this.bad;
    this.f.clear(); this.max = 0;
    if (!ok) return null;
    return n === 2 ? 'undo' : n === 3 ? 'redo' : null;
  }
}

// ---------- the gum ----------
/** The gum button: one tap arms it for one stroke, a second tap within 350 ms locks it,
 *  a tap on a locked gum (or on any other tool) goes back to drawing. */
export const GUM_DOUBLE_MS = 350;
export type GumMode = 'off' | 'once' | 'locked';
export interface Gum { mode: GumMode; at: number }
export const gum = (): Gum => ({ mode: 'off', at: -Infinity });
export function gumTap(g: Gum, now: number): GumMode {
  if (g.mode === 'once' && now - g.at < GUM_DOUBLE_MS) g.mode = 'locked';
  else if (g.mode === 'off') g.mode = 'once';
  else g.mode = 'off';
  g.at = now;
  return g.mode;
}
/** A stroke was erased: a one-shot gum is spent. Returns true when the tool goes back to the pen. */
export function gumUsed(g: Gum): boolean {
  if (g.mode !== 'once') return false;
  g.mode = 'off';
  return true;
}

// ---------- where the palette goes ----------
/** Place a w×h palette beside the pen tip (x, y) in a W×H viewport, never under the tip or the
 *  writing hand: left of the tip first, then above, then right, then below, kept on screen. */
export function palettePlace(x: number, y: number, w: number, h: number, W: number, H: number, gap = 28): { left: number; top: number } {
  const clampY = (t: number) => Math.max(8, Math.min(H - h - 8, t));
  const clampX = (l: number) => Math.max(8, Math.min(W - w - 8, l));
  if (x - gap - w >= 8) return { left: x - gap - w, top: clampY(y - h / 2) };
  if (y - gap - h >= 8) return { left: clampX(x - w / 2), top: y - gap - h };
  if (x + gap + w <= W - 8) return { left: x + gap, top: clampY(y - h / 2) };
  return { left: clampX(x - w / 2), top: Math.min(H - h - 8, y + gap) };
}
/** Does a rect (with a margin) contain the point? The palette steps aside when the pen writes into it. */
export const near = (r: { left: number; top: number; right: number; bottom: number }, x: number, y: number, m = 24) =>
  x >= r.left - m && x <= r.right + m && y >= r.top - m && y <= r.bottom + m;

// A live update is a self-contained snapshot. If one POST is late or lost
// the next one still describes the whole stroke. Leave the local line alone.
export function previewPoints(points: readonly number[][]) {
  const size = Math.min(points.length, 256);
  return Array.from({ length: size }, (_, i) => {
    const [x,y] = points[Math.round(i * (points.length - 1) / Math.max(1,size - 1))];
    return [x,y];
  });
}

/** Ink is relayed as opaque data. Never put an unvalidated path or paint
 *  value into an SVG. In particular, paints cannot reference remote URLs. */
export function validPreview(st: any): boolean {
  return !!st && typeof st.id === 'string' && /^[a-z0-9]{1,32}$/.test(st.id) &&
    (st.tool === 'pen' || st.tool === 'hl') && typeof st.color === 'string' && /^#[a-f0-9]{6}$/i.test(st.color) &&
    Number.isFinite(st.w) && st.w > 0 && st.w <= 1 &&
    typeof st.s === 'string' && st.s.length < 512 && typeof st.k === 'string' && st.k.length < 512 &&
    Number.isSafeInteger(st.o) && st.o >= 0 && Array.isArray(st.p) && st.p.length > 0 && st.p.length <= 512 &&
    st.p.every((p: unknown) => Array.isArray(p) && p.length === 2 && p.every(n => Number.isFinite(n) && Math.abs(n) < 10000));
}

// ---------- colours (E31) ----------
// A stroke keeps the colour it was drawn in. A dark stage and the dark screen sheet draw it
// in their own counterpart (app.html, --ak-ink-N), so the key says which one: the pen's index
// in PEN_COLORS, 'hl' for the highlighter, or '' for a light colour that reads as it is.
// A dark colour from outside the palette takes the counterpart of the nearest pen.
export const PEN_COLORS = ['#1d1a17', '#c0392b', '#2f5fa7', '#2e8b57'];
export const HL_COLOR = '#f5c400';
const rgbOf = (c: string) => [1, 3, 5].map(i => parseInt(c.slice(i, i + 2), 16));
function luminance(c: string) {
  return rgbOf(c).reduce((sum, v, i) => { const x = v / 255; return sum + [0.2126, 0.7152, 0.0722][i] * (x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4) }, 0);
}
export function inkKey(tool: 'pen' | 'hl', color?: string): string {
  if (tool === 'hl') return 'hl';
  const c = (color ?? PEN_COLORS[1]).toLowerCase();
  const i = PEN_COLORS.indexOf(c);
  if (i >= 0) return String(i);
  if (!/^#[0-9a-f]{6}$/.test(c) || luminance(c) >= 0.18) return '';
  const v = rgbOf(c), dist = (p: string) => rgbOf(p).reduce((s, x, j) => s + (x - v[j]) ** 2, 0);
  let best = 0;
  PEN_COLORS.forEach((p, j) => { if (dist(p) < dist(PEN_COLORS[best])) best = j });
  return String(best);
}
/** The colour a stroke is drawn in: its counterpart where the page defines one, else as stored. */
export function inkPaint(tool: 'pen' | 'hl', color?: string): string {
  const stored = color ?? (tool === 'hl' ? HL_COLOR : PEN_COLORS[1]);
  const k = inkKey(tool, color);
  return k ? `var(--ak-ink-${k},${stored})` : stored;
}

// ---------- patterns in a one-hue light (M59) ----------
// Amber and red stage light turn the four pens into shades of one hue, so there each pen also
// draws its own line: the default pen stays solid, blue dashed, green dotted, black dash-dot.
// Multiples of the stroke width, so a thick and a thin stroke read alike; a gap is wider than
// the two round caps around it. app.html applies the pattern only in those two lights.
const PEN_PATTERNS: Record<string, number[]> = { '0': [3, 3.2, 0.01, 3.2], '1': [], '2': [3.5, 3.2], '3': [0.01, 2.6] };
/** The dash pattern of a stroke `w` wide in a one-hue light: SVG dasharray numbers, '' for a solid line. */
export function inkDash(tool: 'pen' | 'hl', color: string | undefined, w: number): string {
  const p = PEN_PATTERNS[inkKey(tool, color)];
  return p?.length ? p.map(n => +(n * w).toFixed(2)).join(' ') : '';
}
