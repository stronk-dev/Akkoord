// The server's multi-resolution peaks (DESIGN §9), for zooming into long
// recordings: levels of 256/1024/4096 samples per pair at the peak rate,
// fetched in blocks as the view needs them and kept for the session. Without
// server peaks the waveform uses the stored overview (4000 pairs).

import { failGate } from './failgate.ts';
import { api } from './core.ts';
import type { WaveSource } from './recplayer.ts';
import { pickLevel, envelopeOf, type Envelope, type PeakLevel } from '../music/recedit.ts';

const BLOCK = 4096; // pairs per request
interface Info { rate: number; levels: PeakLevel[] }
const infos = new Map<number, Promise<Info | null>>();
const known = new Map<number, Info | null>();
const blocks = new Map<string, Int8Array | 'loading'>();
const subs: (() => void)[] = [];
const onLoad = () => { for (const f of subs) f() };

/** Redraw when a level index or block arrives. */
export function onPeaks(f: () => void) {
  subs.push(f);
  return () => { const i = subs.indexOf(f); if (i >= 0) subs.splice(i, 1) };
}

/** The levels of recording id (once per session; null when the server has none). */
export function levelsOf(id: number): Promise<Info | null> {
  let p = infos.get(id);
  if (!p) {
    p = fetch(`/api/recordings/${id}/peaks`, { credentials: 'same-origin' })
      .then(r => r.ok ? r.json() as Promise<Info> : null).catch(() => null)
      .then(i => {
        if (infos.get(id) !== p) return null;
        const info = i?.levels.length ? i : null;
        known.set(id, info);
        if (info) onLoad(); // a static waveform can now request its first block
        return info;
      });
    infos.set(id, p);
  }
  return p;
}

// Nu speelt and Timing can open together. Share only the selected source's
// request, never a cache keyed by recording ID across playback sessions.
interface Overview { peaks?: number[]; duration: number }
const overviews = new WeakMap<WaveSource, Promise<Overview | null>>();
export async function loadOverview(source: WaveSource, current: () => boolean): Promise<boolean> {
  if (source.peaks?.length || await levelsOf(source.id) || !current()) return false;
  let request = overviews.get(source);
  if (!request) {
    request = api<Overview>('GET', `/api/recordings/${source.id}`, undefined, true).then(r => {
      if (r.ok) return { peaks: r.j.peaks, duration: r.j.duration };
      overviews.delete(source);
      return null;
    });
    overviews.set(source, request);
  }
  const data = await request;
  if (!data?.peaks?.length || !current()) return false;
  source.peaks = data.peaks;
  if ((source.line || !source.duration) && data.duration > 0) source.duration = data.duration;
  return true;
}

/** Forget a recording's peaks (they were made or changed). */
export function forgetPeaks(id: number) {
  infos.delete(id); known.delete(id); blockFailed.clear();
  for (const k of [...blocks.keys()]) if (k.startsWith(id + ':')) blocks.delete(k);
}

// A block can be missing while its peaks are still being made: wait briefly, never per repaint.
const blockFailed = failGate(2000);
function block(id: number, spp: number, b: number): Int8Array | null {
  const key = `${id}:${spp}:${b}`, have = blocks.get(key);
  if (have instanceof Int8Array) return have;
  if (!have && blockFailed.mayTry(key)) {
    blocks.set(key, 'loading');
    fetch(`/api/recordings/${id}/peaks?spp=${spp}&start=${b * BLOCK}&count=${BLOCK}`, { credentials: 'same-origin' })
      .then(r => r.ok ? r.arrayBuffer() : Promise.reject())
      .then(buf => { blocks.set(key, new Int8Array(buf)); blockFailed.ok(key); onLoad() })
      .catch(() => { blocks.delete(key); blockFailed.fail(key) }); // ROB-0: offline, each repaint does not ask again
  }
  return null;
}

/**
 * The level to draw `seconds` over `px` pixels with, or null when the stored
 * overview is enough (or there are no server peaks).
 */
export function levelFor(id: number, seconds: number, px: number, overview: number, duration: number): { spp: number; perSec: number } | null {
  const info = known.get(id);
  if (!info) { if (!infos.has(id)) levelsOf(id); return null }
  const spp = pickLevel(info.levels, info.rate, seconds, px, overview, duration);
  return spp ? { spp, perSec: info.rate / spp } : null;
}

/** min/max over pairs [i0, i1) of a level, or null while a block is still loading. */
export function range(id: number, spp: number, i0: number, i1: number): [number, number] | null {
  let lo = 0, hi = 0;
  for (let b = Math.floor(i0 / BLOCK); b * BLOCK < i1; b++) {
    const blk = block(id, spp, b);
    if (!blk) return null;
    const a = Math.max(i0, b * BLOCK) - b * BLOCK, z = Math.min(i1, (b + 1) * BLOCK) - b * BLOCK;
    for (let i = a; i < z && 2 * i + 1 < blk.length; i++) { if (blk[2 * i] < lo) lo = blk[2 * i]; if (blk[2 * i + 1] > hi) hi = blk[2 * i + 1] }
  }
  return [lo, hi];
}

/** The finest envelope around [t0, t1] (for snapping a cut), or null without server peaks. */
export async function envelope(id: number, t0: number, t1: number): Promise<Envelope | null> {
  const info = await levelsOf(id);
  if (!info) return null;
  const spp = Math.min(...info.levels.map(l => l.spp)), perSec = info.rate / spp;
  const i0 = Math.max(0, Math.floor(t0 * perSec)), i1 = Math.ceil(t1 * perSec);
  const r = await fetch(`/api/recordings/${id}/peaks?spp=${spp}&start=${i0}&count=${Math.min(65536, Math.max(1, i1 - i0))}`, { credentials: 'same-origin' }).catch(() => null);
  if (!r?.ok) return null;
  return envelopeOf(new Int8Array(await r.arrayBuffer()), i0 / perSec, perSec);
}

/**
 * The coarsest server level over the whole recording, as absolute amplitudes
 * (0..1, one per pair) and seconds per value; null without server peaks. For
 * measuring levels (the server's peaks are not rescaled like the overview).
 */
export async function coarse(id: number): Promise<{ amp: Float32Array; step: number } | null> {
  const info = await levelsOf(id);
  if (!info) return null;
  const l = [...info.levels].sort((a, b) => b.spp - a.spp)[0];
  const parts: Int8Array[] = [];
  for (let i = 0; i < l.count; i += 65536) {
    const r = await fetch(`/api/recordings/${id}/peaks?spp=${l.spp}&start=${i}&count=${Math.min(65536, l.count - i)}`, { credentials: 'same-origin' }).catch(() => null);
    if (!r?.ok) return null;
    parts.push(new Int8Array(await r.arrayBuffer()));
  }
  const n = parts.reduce((a, p) => a + p.length / 2, 0), amp = new Float32Array(n);
  let k = 0;
  for (const p of parts) for (let i = 0; i + 1 < p.length; i += 2) amp[k++] = Math.min(1, Math.max(Math.abs(p[i]), Math.abs(p[i + 1])) / 128);
  return { amp, step: l.spp / info.rate };
}

/** What drawPeaks draws: recording id, its stored overview (pairs) and duration, the canvas columns. */
export interface PeakDraw {
  id: number; peaks?: ArrayLike<number> | null; duration: number;
  W: number; mid: number; amp: number;
  /** Seconds shown across W (picks the server level). */
  seconds: number;
  /** The recording span [t0, t1) of column x. */
  at: (x: number) => [number, number];
  /** Set the fill and alpha for a column (at its middle time); default: ink at 0.85. */
  paint?: (t: number) => void;
}

/**
 * The waveform, one 1-px column at a time: a finer server level when zoomed in
 * (blocks load on demand; onPeaks redraws), else the stored overview. Used by
 * the Opnames waveform and the Nu speelt scrubber.
 */
export function drawPeaks(g: CanvasRenderingContext2D, o: PeakDraw) {
  const pk = o.peaks, Pn = pk ? pk.length / 2 : 0, d = o.duration;
  if (!d) return;
  const lv = levelFor(o.id, o.seconds, o.W, Pn, d);
  for (let x = 0; x < o.W; x++) {
    const [t0, t1] = o.at(x);
    let lo = 0, hi = 0;
    const fine = lv ? range(o.id, lv.spp, Math.max(0, Math.floor(t0 * lv.perSec)), Math.max(Math.floor(t0 * lv.perSec) + 1, Math.ceil(t1 * lv.perSec))) : null;
    if (fine) [lo, hi] = fine;
    else if (Pn) {
      const i0 = Math.max(0, Math.floor((t0 / d) * Pn)), i1 = Math.min(Pn, Math.max(i0 + 1, Math.ceil((t1 / d) * Pn)));
      for (let i = i0; i < i1; i++) { lo = Math.min(lo, pk![2 * i]); hi = Math.max(hi, pk![2 * i + 1]) }
    }
    if (o.paint) o.paint((t0 + t1) / 2); else g.globalAlpha = 0.85;
    const y0 = o.mid - (hi / 128) * o.amp, y1 = o.mid - (lo / 128) * o.amp;
    g.fillRect(x, y0, 1, Math.max(1, y1 - y0));
  }
  g.globalAlpha = 1;
}
