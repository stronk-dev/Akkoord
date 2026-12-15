// Offline metronome and count-in: Web Audio clicks scheduled a little ahead
// of time (a timer wakes up often, the audio clock does the timing). The
// grid math lives in music/beat.ts.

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

/** One click at audio time t: short, high on beat 1. */
function click(t: number, accent: boolean) {
  const a = audio(), o = a.createOscillator(), g = a.createGain();
  o.type = 'square'; o.frequency.value = accent ? 1760 : 1175;
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(accent ? 0.5 : 0.3, t + 0.002);
  g.gain.exponentialRampToValueAtTime(0.0001, t + 0.05);
  o.connect(g).connect(out!);
  o.start(t); o.stop(t + 0.06);
}

/**
 * A running click track. Song time `pos` plays at audio time `at`; clicks
 * follow the song's beat grid (beat 0 at song time 0). With countIn, one bar
 * of clicks comes first and the song starts a bar later.
 */
export interface Run { stop(): void; time(): number; startsAt: number }
export function run(pos: number, bpm: number, m: Meter, opts: { countIn?: boolean; clicks?: boolean } = {}): Run {
  const a = audio(), lead = opts.countIn ? barLen(bpm, m) : 0;
  const t0 = a.currentTime + 0.08 + lead - pos; // audio time of song time 0
  let done = pos - lead, timer = 0;
  const pump = () => {
    const until = a.currentTime + LOOKAHEAD - t0;
    // Count-in clicks before pos; after that the grid only when the metronome is on.
    const cs = clicks(done, until, bpm, m).filter(c => c.t < pos - 1e-6 ? opts.countIn : opts.clicks);
    for (const c of cs) click(t0 + c.t, c.accent);
    done = Math.max(done, until);
  };
  pump(); timer = window.setInterval(pump, TICK);
  return { stop() { clearInterval(timer) }, time: () => a.currentTime - t0, startsAt: t0 + pos };
}

/** Just a count-in bar; resolves when the song should start (audio clock). */
export function countInOnly(bpm: number, m: Meter): Promise<void> {
  const a = audio(), start = a.currentTime + 0.08 + barLen(bpm, m);
  for (const c of countIn(start - a.currentTime, bpm, m)) click(a.currentTime + c.t, c.accent);
  return new Promise(res => {
    const wait = () => (a.currentTime >= start - 0.01 || a.state !== 'running' ? res() : setTimeout(wait, 5));
    // A suspended context would never get there: give up after the bar's length in wall time.
    setTimeout(res, (barLen(bpm, m) + 0.3) * 1000);
    wait();
  });
}
