import test from 'node:test';
import assert from 'node:assert/strict';
import { tapTempo } from './beat.ts';
import { pulseRange, schedulePulse, type Pulse, type Window } from './clickgrid.ts';

const sampleRate = 48000;
const pulse: Pulse = { bpm: 120, meter: { beats: 4, unit: 4 }, anchor: 0.25, offsetMs: 80, accent: false };

// Pump in overlapping 100 ms windows, every 25 ms. The output clock
// continues even when we wrap from the end of one loop to its start.
function run(p: Pulse, start: number, end: number, rate: number, passes = 1) {
  let prev: Window | undefined;
  const beats = [];
  for (let pass = 0; pass < passes; pass++) {
    for (let step = 0; start + step * rate / 40 < end; step++) {
      const clock = pass * (end - start) / rate + step / 40;
      const slot = schedulePulse(p, { start, end, rate, clock, position: start + step * rate / 40 }, prev)!;
      assert.equal(slot.jump, step === 0);
      prev = slot.cursor;
      beats.push(...slot.beats);
    }
  }
  return beats;
}
function compare(actual: number[], expected: number[]) {
  assert.equal(actual.length, expected.length);
  expected.forEach((v, i) => assert.ok(Math.abs((v - actual[i]) * sampleRate) <= 128, `beat ${i}: ${actual[i]} vs ${v}`));
}

test('48 kHz stereo impulses: shift the click ±80 ms in playable time, then slow the player', () => {
  const pcm = new Float32Array(2 * 2 * sampleRate);
  for (let t = 0.25; t < 2; t += 0.5) pcm.fill(1, t * sampleRate * 2, t * sampleRate * 2 + 2);
  const reference = [];
  for (let i = 0; i < pcm.length; i += 2) if (pcm[i] && pcm[i+1]) reference.push(i / 2 / sampleRate);
  for (const offsetMs of [-80, 80]) for (const rate of [1, 0.75]) {
    const beats = run({ ...pulse, anchor: reference[0], offsetMs }, 0, 2, rate);
    assert.ok(beats.every(b => !b.accent));
    compare(beats.map(b => b.at), reference.map(t => (t + offsetMs / 1000) / rate));
  }
});

test('half-open A–B loop at 0.75×, no trailing note, accents only on request', () => {
  const beats = run({ ...pulse, accent: true, anchor: 0.75 }, 0.83, 1.83, 0.75, 3);
  compare(beats.map(b => b.at), [0, 0.5, 1, 1.5, 2, 2.5].map(t => t / 0.75));
  assert.deepEqual(beats.map(b => b.accent), [true, false, true, false, true, false]);
  assert.equal(run(pulse, 0.84, 1.33, 1).length, 0, 'grace does not reach beyond the loop');
});

test('cancel lookahead across seeks and rate changes, retain the cursor for same-clock mixes', () => {
  const first = { position: 0.25, end: 4, rate: 1, clock: 10 };
  const slot = schedulePulse(pulse, first)!;
  compare(slot.beats.map(b => b.at), [10.08]);
  const mix = schedulePulse(pulse, { ...first, position: 0.275, clock: 10.025 }, slot.cursor)!;
  assert.equal(mix.jump, false);
  assert.equal(mix.beats.length, 0);
  const seek = schedulePulse(pulse, { ...first, position: 1.28, clock: 10.05 }, mix.cursor)!;
  assert.equal(seek.jump, true);
  compare(seek.beats.map(b => b.at), [10.1]);
  const slow = schedulePulse(pulse, { ...first, position: 1.3, clock: 10.07, rate: 0.75 }, seek.cursor)!;
  assert.equal(slow.jump, true);
  compare(slow.beats.map(b => b.at), [10.11]);
  assert.equal(schedulePulse(pulse, { ...first, rate: 0 }), null);
});

test('cut ends the pulse. Retap at 90 bpm after an eight-bar solo and a deliberate pause', () => {
  const soloEnd = 1.33 + 8 * 4 * (60 / 120), resume = soloEnd + 4;
  const edges = [1.33, soloEnd, resume];
  const zone = pulseRange(pulse.anchor, edges);
  compare(run(pulse, zone.start, zone.end, 1).map(b => b.at), [0.33, 0.83]);
  assert.deepEqual(pulseRange(resume, edges), { start: resume, end: Infinity });
  const taps = [0.25, 0.75, 1.25, resume, resume + 2 / 3, resume + 4 / 3];
  const bpm = tapTempo(taps)!;
  assert.equal(bpm, 90);
  const next = { ...pulse, bpm, anchor: taps.at(-1)!, offsetMs: 0 };
  compare(run(next, resume, resume + 2, 1).map(b => b.at), [0, 2/3, 4/3]);
});

test('a slowed triplet loop keeps the downbeat phase and group accents across repeats', () => {
  const notes=run({ ...pulse, accent:true, anchor:0, offsetMs:0, meter:{beats:6,unit:8,subdivision:3} },0,3,0.75,2);
  compare(notes.map(b=>b.at),Array.from({length:36},(_,i)=>i/6/0.75));
  assert.deepEqual(notes.filter(b=>b.accent).map(b=>b.beat),[0,3,0,3]);
  assert.equal(notes.filter(b=>b.sub).length,24);
});
