// Offline metronome and count-in: Web Audio clicks scheduled a little ahead
// of time (a timer wakes up often, the audio clock does the timing). The
// grid math lives in music/beat.ts.

import { cueMeter, markedClick, type CueAt } from '../song/rhythm.ts';
import type { RhythmMark } from '../song/chord.ts';
import { clicks, countIn, barLen, type Meter } from '../music/beat.ts';

const LOOKAHEAD = 0.15, TICK = 25; // seconds scheduled ahead, ms between wake-ups

let ctx: AudioContext | null = null, out: GainNode | null = null;
let volume = 0.7;

/** The audio context, created on first use (it needs a user gesture to start). */
export function audio(): AudioContext {
  if (!ctx) {
    ctx = new AudioContext({ latencyHint: 'interactive' });
    out = ctx.createGain(); out.gain.value = volume; out.connect(ctx.destination);
  }
  if (ctx.state === 'suspended') ctx.resume().catch(() => {});
  return ctx;
}
export function setVolume(v: number) { volume = Math.max(0, Math.min(1, v)); if (out) out.gain.value = volume }
export const getVolume = () => volume;

/** Browser estimate for this output route. Never start an audio context for it. */
export function outputDelay(): number | null {
  if (!ctx || ctx.state !== 'running' || !Number.isFinite(ctx.outputLatency)) return null;
  return Math.round(1000 * (ctx.outputLatency + (ctx.baseLatency || 0)));
}

type Beat = { beat: number; meter: Meter; accent: boolean; mark?: RhythmMark };
let show: ((beat?: Beat) => void) | undefined;
export function onBeat(f: typeof show) { show = f }

/** Visual events use the same time and beat as their notes. Cancel both on
 * seek/stop, even when a delayed output has already consumed the oscillator. */
export function visualTrack() {
  const timers = new Set<number>();
  let hide = 0;
  return {
    add(t: number, note: Beat) {
      if (!ctx || !show) return;
      const delay = (t - ctx.currentTime) * 1000 + (outputDelay() ?? 0);
      const id = window.setTimeout(() => {
        timers.delete(id);
        if (!ctx || ctx.state !== 'running' || document.hidden) return;
        show?.(note);
        clearTimeout(hide);
        hide = window.setTimeout(() => show?.(), 2100);
      }, Math.max(0, delay));
      timers.add(id);
    },
    stop() {
      for (const id of timers) clearTimeout(id);
      timers.clear();
      if (hide) { clearTimeout(hide); hide = 0; show?.() }
    },
  };
}

/** One click at audio time t. Subdivisions are softer and lower. */
export function click(t: number, accent: boolean, sub = 0) {
  const a = audio(), o = a.createOscillator(), g = a.createGain();
  o.type = 'square'; o.frequency.value = accent ? 1760 : sub ? 880 : 1175;
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(accent ? 0.5 : sub ? 0.13 : 0.3, t + 0.002);
  g.gain.exponentialRampToValueAtTime(0.0001, t + 0.05);
  o.connect(g).connect(out!);
  o.start(t); o.stop(t + 0.06);
  return o;
}

/**
 * A running click track. Song time `pos` plays at audio time `at`; clicks
 * follow the song's beat grid (beat 0 at song time 0). With countIn, one bar
 * of clicks comes first and the song starts a bar later.
 */
export interface Run { stop(): void; time(): number; startsAt: number }
export function run(pos: number, bpm: number, m: Meter, opts: { countIn?: boolean; clicks?: boolean; cue?: CueAt } = {}): Run {
  const a = audio(), lead = opts.countIn ? barLen(bpm, m) : 0;
  const t0 = a.currentTime + 0.08 + lead - pos; // audio time of song time 0
  let done = pos - lead, timer = 0;
  const visuals = visualTrack();
  const scheduled = new Set<OscillatorNode>();
  const pump = () => {
    const until = a.currentTime + LOOKAHEAD - t0;
    done = Math.max(done, a.currentTime - t0 - 0.01); // skip missed clicks after a stalled tab
    // Count-in clicks before pos; after that the grid only when the metronome is on.
    const cs = clicks(done, until, bpm, cueMeter(m, opts.cue)).filter(c => c.t < pos - 1e-6 ? opts.countIn : opts.clicks);
    for (const c of cs) {
      const {mark, visible, strike, silent} = markedClick(c.t >= pos - 1e-6 ? opts.cue : undefined, c.t, c.sub, m, bpm);
      if (silent) continue;
      const o = click(t0 + c.t, c.accent || strike, c.sub);
      if (visible) visuals.add(t0 + c.t, { beat: c.beat, accent: c.accent, meter: m, mark });
      scheduled.add(o); o.onended = () => scheduled.delete(o);
    }
    done = Math.max(done, until);
  };
  pump(); timer = window.setInterval(pump, TICK);
  return { stop() { clearInterval(timer); visuals.stop(); for (const o of scheduled) o.disconnect() }, time: () => a.currentTime - t0, startsAt: t0 + pos };
}

/** Just a count-in bar; resolves when the song should start (audio clock). */
export function countInOnly(bpm: number, m: Meter, signal?: AbortSignal): Promise<void> {
  const a = audio(), start = a.currentTime + 0.08 + barLen(bpm, m);
  const visuals = visualTrack();
  const notes = countIn(start, bpm, m).map(c => {
    if (!c.sub) visuals.add(c.t, { beat: c.beat, accent: c.accent, meter: m });
    return click(c.t, c.accent, c.sub);
  });
  return new Promise(res => {
    const until = performance.now() + (barLen(bpm, m) + 0.3) * 1000;
    const wait = () => {
      if (signal?.aborted || a.state !== 'running' || performance.now() >= until) {
        visuals.stop();
        for (const o of notes) o.disconnect();
        res();
      } else if (a.currentTime >= start - 0.01) { visuals.stop(); res() }
      else setTimeout(wait, 5);
    };
    wait();
  });
}
