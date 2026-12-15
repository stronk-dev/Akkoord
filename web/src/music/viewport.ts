// Zoom and pan of the recording editor's waveform, pure (viewport.test.ts).
// A view is the time range on screen: `start` seconds, `span` seconds wide.
// Every function returns a view clamped to the recording, so the editor can
// never get stuck outside it or zoomed past what can be shown.

export interface View { start: number; span: number }
export interface Range { start: number; end: number }

/** The narrowest view (seconds across the screen). */
export const MIN_SPAN = 2;

/** The view inside [0, duration]: span between MIN_SPAN (or the duration) and the duration. */
export function clampView(v: View, duration: number, minSpan = MIN_SPAN): View {
  const d = Math.max(0, duration);
  if (!(d > 0)) return { start: 0, span: 0 };
  const span = Math.min(d, Math.max(Math.min(minSpan, d), Number.isFinite(v.span) ? v.span : d));
  const start = Math.max(0, Math.min(d - span, Number.isFinite(v.start) ? v.start : 0));
  return { start, span };
}

export const all = (duration: number): View => ({ start: 0, span: Math.max(0, duration) });
export const zoomedIn = (v: View, duration: number) => v.span < duration - 1e-6;

export const xOf = (t: number, v: View, w: number) => v.span > 0 ? ((t - v.start) / v.span) * w : 0;
export const tOf = (x: number, v: View, w: number) => v.start + (w > 0 ? (x / w) * v.span : 0);

/** Zoom by factor (>1: in) keeping time t at the same place on screen. */
export function zoomAt(v: View, factor: number, t: number, duration: number, minSpan = MIN_SPAN): View {
  if (!(factor > 0) || !(v.span > 0)) return clampView(v, duration, minSpan);
  const frac = (t - v.start) / v.span;
  const span = Math.min(duration, Math.max(Math.min(minSpan, duration), v.span / factor));
  return clampView({ start: t - frac * span, span }, duration, minSpan);
}

/** Pan by dt seconds. */
export const panBy = (v: View, dt: number, duration: number): View => clampView({ start: v.start + dt, span: v.span }, duration);

/** Show a range with a margin on both sides (a fraction of the range). */
export function fit(r: Range, duration: number, margin = 0.04, minSpan = MIN_SPAN): View {
  const len = Math.max(0, r.end - r.start), pad = len * margin;
  return clampView({ start: r.start - pad, span: len + 2 * pad }, duration, minSpan);
}

/** Center the view on t (same span). */
export const centerOn = (v: View, t: number, duration: number): View => clampView({ start: t - v.span / 2, span: v.span }, duration);

/** While playing: when t leaves the view, turn the page so t is near the left (10%). */
export function follow(v: View, t: number, duration: number): View {
  if (t >= v.start && t <= v.start + v.span) return v;
  return clampView({ start: t - v.span * 0.1, span: v.span }, duration);
}

export interface Wheel { dx: number; dy: number; zoom: boolean; shift: boolean; lines?: boolean }

/**
 * What a wheel or trackpad does over the waveform: with Ctrl/Cmd (and a
 * trackpad pinch, which browsers send as Ctrl + wheel) it zooms at the
 * pointer; otherwise both directions pan sideways (a mouse wheel has only
 * dy; Shift turns it sideways too). Null when nothing would change, so the
 * page may scroll instead (zoomed out completely).
 */
export function wheel(v: View, e: Wheel, x: number, w: number, duration: number, minSpan = MIN_SPAN): View | null {
  const unit = e.lines ? 16 : 1;
  if (e.zoom) {
    const n = zoomAt(v, Math.exp(-e.dy * unit * 0.01), tOf(x, v, w), duration, minSpan);
    return n.span === v.span && n.start === v.start ? v : n;
  }
  if (!zoomedIn(v, duration)) return null;
  const px = (Math.abs(e.dx) > Math.abs(e.dy) ? e.dx : e.dy) * unit;
  if (!px) return v;
  return panBy(v, (px / Math.max(1, w)) * v.span, duration);
}

/** Pinch: two pointers went from distance d0 to d1, around screen x. */
export const pinch = (v: View, d0: number, d1: number, x: number, w: number, duration: number, minSpan = MIN_SPAN): View =>
  d0 > 0 && d1 > 0 ? zoomAt(v, d1 / d0, tOf(x, v, w), duration, minSpan) : v;

/** The view window on the overview strip (whole recording over w px), at least minPx wide. */
export function windowRect(v: View, duration: number, w: number, minPx = 8): { x: number; w: number } {
  if (!(duration > 0)) return { x: 0, w };
  const x = (v.start / duration) * w, ww = Math.max(minPx, (v.span / duration) * w);
  return { x: Math.min(x, Math.max(0, w - ww)), w: Math.min(w, ww) };
}

/** Dragging the overview: the view whose window starts where the pointer minus the grab offset is. */
export const fromOverview = (v: View, x: number, grab: number, w: number, duration: number): View =>
  clampView({ start: ((x - grab) / Math.max(1, w)) * duration, span: v.span }, duration);

const STEPS = [0.1, 0.2, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 900, 1800, 3600];

/** Ruler ticks: the step (seconds) that leaves at least minPx between labels, and the tick times. */
export function ticks(v: View, w: number, minPx = 70): { step: number; at: number[] } {
  if (!(v.span > 0) || !(w > 0)) return { step: 1, at: [] };
  const step = STEPS.find(s => (s / v.span) * w >= minPx) ?? 7200;
  const at: number[] = [];
  for (let t = Math.ceil(v.start / step) * step; t <= v.start + v.span + 1e-9 && at.length < 500; t += step) at.push(Math.round(t * 1000) / 1000);
  return { step, at };
}

/** A ruler label: m:ss, h:mm:ss, with tenths when the step is under a second. */
export function tickLabel(t: number, step: number): string {
  const neg = t < 0; t = Math.abs(t);
  const h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60), s = t % 60;
  const ss = step < 1 ? s.toFixed(1).padStart(4, '0') : String(Math.floor(s + 1e-6)).padStart(2, '0');
  return (neg ? '-' : '') + (h ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`);
}

/** A time typed by a person: "83", "1:23", "1:23,4", "1:02:03.5" → seconds, or null. */
export function parseTime(s: string): number | null {
  const m = /^\s*(?:(\d+):)?(?:(\d+):)?(\d+(?:[.,]\d+)?)\s*$/.exec(s);
  if (!m) return null;
  const parts = [m[1], m[2]].filter(x => x !== undefined).map(Number), sec = Number(m[3].replace(',', '.'));
  if (parts.length && sec >= 60) return null;
  return parts.reduce((a, p) => a * 60 + p, 0) * 60 ** (parts.length ? 1 : 0) + sec;
}

/** A precise clock for the editor: m:ss,t (h:mm:ss,t past an hour). */
export function clockT(t: number): string {
  t = Math.max(0, Math.round(t * 10) / 10);
  const h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60), s = t % 60;
  const ss = s.toFixed(1).padStart(4, '0').replace('.', ',');
  return h ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`;
}
