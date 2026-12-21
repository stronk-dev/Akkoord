// Scheduled directions use the same section passes and audible seconds
// as the player. The click keeps time during a rest and never pauses audio.
import type { Meter } from '../music/beat.ts';
import { rhythmMark, hasRhythm, type RhythmMark } from './chord.ts';
import { gridLine, lineBarCount, isBeatDot } from './gridline.ts';
import { arranged, type Song, type Section } from './parse.ts';
import { sectionBars, type Span } from './timeline.ts';

export interface RhythmCue { at: number; until: number; mark: RhythmMark }

/** Directions count one beat, like a chord. Dots spell the beats between
 * them. A push anticipates the written beat by the final subdivision. */
function sectionCues(section: Section, meter: Meter): RhythmCue[] {
  const events: RhythmCue[] = [];
  const parallel = new Set(section.lanes?.flatMap(l => l.lines));
  const beats = meter.beats;
  let start = 0;
  for (const l of section.lines) {
    if (parallel.has(l)) continue;
    if (l.kind === 'lyric') start += beats;
    if (!('chords' in l)) continue;
    const bars = lineBarCount(l.chords);
    if (hasRhythm(l.chords)) {
      const grid = gridLine(l.chords);
      const measures = grid?.measures ?? [{tokens:l.chords.trim().split(/\s+/)}];
      for (let b = 0; b < bars; b++) {
        const tokens = measures[b % measures.length]?.tokens ?? [];
        let beat = 0;
        for (const t of tokens) {
          if (beat >= beats) break;
          const mark = rhythmMark(t);
          if (mark) {
            const written = start + b * beats + beat;
            const at = mark === 'PUSH' ? written - 1 / (meter.subdivision ?? 2) : written;
            const rest = mark === 'TACET' || mark === 'N.C.' || mark === 'FERMATE';
            events.push({at, until: rest ? start + (b+1)*beats : written + 1, mark});
          }
          if (!t.startsWith('(')) beat += isBeatDot(t) ? t.length : 1;
        }
      }
    }
    start += beats * bars;
  }
  return events;
}

/** Absolute playback times for the visible pulse. A take may omit or
 * repeat a section. Unwritten passages have no directions. */
export function rhythmTrack(song: Song, meter: Meter, spans: Span[], passes: {seq:number}[] = []) {
  const sections = arranged(song);
  const compiled = new Map<Section, RhythmCue[]>();
  const cues: RhythmCue[] = [];
  for (const [i, span] of spans.entries()) {
    const section = sections[passes[i]?.seq ?? i];
    if (!section || span.end <= span.start) continue;
    let events = compiled.get(section);
    if (!events) {
      events = sectionCues(section, meter);
      compiled.set(section, events);
    }
    if (!events.length) continue;
    const d = (span.end - span.start) / (sectionBars(section) * meter.beats);
    for (const e of events) cues.push({at: Math.max(0, span.start + e.at*d), until: span.start + e.until*d, mark:e.mark});
  }
  return cues.sort((a,b) => a.at - b.at);
}

/** Stateless lookup also works after seeking or restarting a loop. */
export function rhythmAt(cues: RhythmCue[], time: number): RhythmMark | undefined {
  let lo = 0, hi = cues.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (cues[mid].at <= time + 1e-6) lo = mid + 1; else hi = mid;
  }
  const cue = cues[lo - 1];
  if (cue && time < cue.until - 1e-6) return cue.mark;
}

// On a straight click, consider half-beats for pushes only. Leave
// every other half-beat silent unless the player asked for subdivision.
export const cueMeter = (meter: Meter, cue?: CueAt) =>
  cue && !meter.subdivision ? {...meter, subdivision: 2 as const} : meter;

export type CueAt = (time: number) => RhythmMark | undefined;
/** Only the first subdivision carrying a push makes an extra visible
 * pulse. A rest leaves the regular counting grid audible. */
export function markedClick(cue: CueAt | undefined, time: number, sub: number | undefined, meter: Meter, bpm: number) {
  const mark = cue?.(time);
  const step = 60 / bpm / (meter.subdivision ?? 2);
  const push = mark === 'PUSH' && cue?.(time - step) !== 'PUSH';
  return {mark, silent: !!sub && !meter.subdivision && !push, visible: !sub || push, strike: push || !sub && mark === 'HIT'};
}
