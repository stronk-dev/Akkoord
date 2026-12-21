// A personal click over a recording. All times except the scheduling clock
// and its lookahead are on the player's audible (cuts removed) timeline.
import { clicks, MAX_BPM, MIN_BPM, type Meter } from './beat.ts';

export interface Pulse {
  anchor: number;
  offsetMs: number;
  bpm: number;
  meter: Meter;
  accent: boolean;
}
interface Sample {
  position: number;
  clock: number;
  rate: number;
  start?: number;
  end: number;
}
export interface Window extends Sample { through: number }

/** Schedule each beat once in half-open ranges. Compare to the measured
 * position on every pass. A clock jump retires queued nodes. Explicit
 * seeks and pauses reset the cursor in the caller, even for tiny moves. */
export function schedulePulse(p: Pulse, s: Sample, previous?: Window) {
  const { position, clock, rate, start = 0, end } = s;
  if (![position, clock, rate, start, end, p.anchor, p.offsetMs, p.bpm].every(Number.isFinite)
    || rate <= 0 || p.bpm < MIN_BPM || p.bpm > MAX_BPM) return null;
  const jump = !previous || previous.start !== s.start || previous.rate !== rate || previous.end !== end ||
    position < previous.position - 0.001 ||
    Math.abs(position - previous.position - (clock - previous.clock) * rate) > 0.045 * rate;
  // At a loop boundary the first measured position may be one frame
  // past beat one. Allow a short grace only on restart, never a burst.
  const from = Math.max(start, jump ? position - 0.025 * rate : Math.max(previous.through, position));
  const through = Math.min(end, position + 0.100 * rate);
  const beats = clicks(from, through, p.bpm, p.meter, p.anchor + p.offsetMs / 1000)
    .map(c => ({ beat: c.beat, sub: c.sub, at: clock + Math.max(0, c.t - position) / rate, accent: p.accent && c.accent }));
  return { cursor: { ...s, through }, beats, jump };
}

/** A cut joins unrelated passages at one playable instant. The pulse
 * only holds between the boundaries surrounding the last tap. */
export function pulseRange(at: number, edges: number[]) {
  let start = 0, end = Infinity;
  for (const edge of edges) {
    if (edge <= at) start = Math.max(start, edge);
    else end = Math.min(end, edge);
  }
  return { start, end };
}
