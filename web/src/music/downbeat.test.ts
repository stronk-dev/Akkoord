import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chooseLevel, fitMeter, fitOrigin, levelOf, meterOver, slowing, spanBeats, stepLevel, tapBars, tempoBeats } from './downbeat.ts';

const close = (a: number, b: number, tol = 1e-6) => assert.ok(Math.abs(a - b) <= tol, `${a} ≉ ${b}`);

test('tempo spans expand to beats, each on its own grid', () => {
  const g = spanBeats([{ start: 0, end: 2, bpm: 120, phase: 0.25 }, { start: 2, end: 3, bpm: 60, phase: 0 }]);
  assert.deepEqual(g.beats.map(b => [b.t, b.span]), [[0.25, 0], [0.75, 0], [1.25, 0], [1.75, 0], [2, 1]]);
  assert.deepEqual(g.changes, [2]);
  close(g.conf, 0.9);
  assert.equal(tempoBeats(120, 0.1, 0, 1).beats.length, 2);
});

test('half or double tempo follows the chord changes', () => {
  // Detected at 184 with changes every 8 detected beats and at 92 every 4: a tie keeps ×1.
  const every = (gap: number) => Array.from({ length: 8 }, (_, i) => i * gap);
  const tie = chooseLevel([{ start: 0, end: 30, bpm: 184, phase: 0 }], every(60 / 92 * 4));
  assert.deepEqual([tie.factor, tie.tie], [[1], true]);
  // Detected at 240 (double): above 200, so the changes every 4 beats at 120 decide ×½.
  const slow = chooseLevel([{ start: 0, end: 30, bpm: 240, phase: 0 }], every(60 / 120 * 4));
  assert.deepEqual(slow.factor, [0.5]);
  assert.equal(slow.spans[0].bpm, 120);
});

test('the origin of a steady grid fits the events', () => {
  close(fitOrigin(120, [{ t: 1.1, w: 1 }, { t: 2.1, w: 1 }, { t: 3.6, w: 1 }]), 0.1, 1e-9);
  close(fitOrigin(60, []), 0);
});

test('meter and first beat from chord changes and section starts', () => {
  const beats = tempoBeats(120, 0, 0, 40).beats; // beat k at k/2 s
  // 3/4: changes on every third beat from beat 1.
  const ev = { changes: Array.from({ length: 12 }, (_, i) => (1 + 3 * i) / 2), sections: [0.5] };
  const f = fitMeter(beats, ev);
  assert.deepEqual([f.m, f.p], [3, 1]);
  assert.ok(f.conf > 0.8, String(f.conf));
  // 4/4 with two chords per bar stays 4/4, not 2/4.
  const two = fitMeter(beats, { changes: Array.from({ length: 16 }, (_, i) => i), sections: [0, 16] });
  assert.deepEqual([two.m, two.p], [4, 0]);
  // With Time: only the phase is searched.
  assert.equal(fitMeter(beats, ev, 4).m, 4);
  // Without chord or section evidence the first beat is never sure.
  assert.ok(fitMeter(beats, { stresses: [{ t: 0, w: 1 }, { t: 2, w: 1 }, { t: 4, w: 1 }] }).conf <= 0.5);
  assert.equal(fitMeter(beats, {}).conf, 0);
  // A phase shift between passages does not hide the meter.
  const shifted = { changes: [...[0, 2, 4, 6].map(t => t), ...[9, 11, 13, 15].map(t => t)] };
  assert.equal(meterOver(beats, shifted, [[0, 17], [18, 32]]).m, 4);
});

test('taps: a missed tap is filled, an extra one dropped', () => {
  const t = tapBars([0, 2, 6, 7, 8, 10], 4);
  assert.deepEqual(t.starts, [0, 2, 4, 6, 8, 10]);
  assert.deepEqual(t.filled, [2]);
  assert.deepEqual(t.dropped, [7]);
  assert.equal(t.beats.length, 24);
  close(t.beats[1].t, 0.5);
});

test('slowing at the end, levels', () => {
  assert.deepEqual(slowing([0, 2, 4, 6, 8, 10, 12.3, 14.8]), [5, 6]);
  assert.deepEqual(slowing([0, 2, 4, 6, 8]), []);
  assert.deepEqual([levelOf(0.8), levelOf(0.5), levelOf(0.49)], ['Zeker', 'Waarschijnlijk', 'Nakijken']);
  assert.deepEqual([stepLevel(0.6, 1), stepLevel(0.6, -1), stepLevel(0.3, 1), stepLevel(0.9, -1)], [0.8, 0.49, 0.5, 0.79]);
});
