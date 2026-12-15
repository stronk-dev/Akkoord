import { test } from 'node:test';
import assert from 'node:assert/strict';
import { amplitudes, stats, normDb, recDb, chapterDb, clipping, peakAfter, meterFill, fmtDb, clampRecGain, dbToGain, gainToDb, LOUD_TARGET } from './levels.ts';

test('fmtDb and clampRecGain', () => {
  assert.equal(fmtDb(3.46), '+3,5 dB'); assert.equal(fmtDb(-2), '−2 dB'); assert.equal(fmtDb(0), '0 dB'); assert.equal(fmtDb(-Infinity), '−∞ dB');
  assert.equal(fmtDb(1.25, false), '+1,3');
  assert.equal(clampRecGain(40), 24); assert.equal(clampRecGain(-99), -24); assert.equal(clampRecGain(NaN), 0); assert.equal(clampRecGain(3.14159), 3.1);
  assert.ok(Math.abs(gainToDb(dbToGain(-7)) + 7) < 1e-9);
});

test('amplitudes use the measured reference of the stored overview', () => {
  const pairs = [-127, 127, -64, 32, 0, 0];
  const rel = amplitudes(pairs);
  assert.equal(rel[0], 1); assert.ok(Math.abs(rel[1] - 64 / 127) < 1e-6);
  const abs = amplitudes(pairs, -20); // the loudest point was at -20 dBFS
  assert.ok(Math.abs(abs[0] - 0.1) < 1e-6);
});

test('stats and normDb: a quiet recording is brought up to the target, a loud one barely moves', () => {
  // 100 bins at -30 dBFS with a few at -24 dBFS
  const amp = new Float32Array(100).fill(dbToGain(-30)); amp[3] = amp[50] = dbToGain(-24);
  const s = stats(amp);
  assert.ok(Math.abs(s.peak + 24) < 1e-4); assert.ok(Math.abs(s.loud + 30) < 1e-4);
  assert.equal(normDb(s), LOUD_TARGET + 30);
  assert.equal(normDb(stats(new Float32Array(10).fill(dbToGain(-2)))), -1);
  assert.equal(normDb(stats(new Float32Array(10))), 0, 'silence: no gain');
  assert.equal(normDb({ peak: -80, loud: -80 }), 30, 'capped');
  assert.equal(normDb(stats([])), 0);
});

test('recDb, chapterDb', () => {
  assert.equal(recDb({ norm: true, normDb: 12, gain: -2 }), 10);
  assert.equal(recDb({ norm: false, normDb: 12, gain: -2 }), -2);
  const chs = [{ start: 0, end: 10, gain: 4 }, { start: 10, end: 20 }];
  assert.equal(chapterDb(5, chs), 4); assert.equal(chapterDb(15, chs), 0); assert.equal(chapterDb(25, chs), 0);
});

test('clipping and the peak after the gains', () => {
  const amp = Float32Array.from([0.1, 0.51, 0.6, 0.1, 0.1, 0.1, 0.7, 0.1]);
  const none = clipping(amp, 1, () => 0);
  assert.equal(none.bins, 0);
  const boosted = clipping(amp, 1, () => 6); // x2: 0.51, 0.6 and 0.7 clip
  assert.equal(boosted.bins, 3);
  assert.deepEqual(boosted.spans, [{ start: 1, end: 3 }, { start: 6, end: 7 }]);
  const joined = clipping(amp, 1, () => 6, 5);
  assert.deepEqual(joined.spans, [{ start: 1, end: 7 }]);
  // only the second half is boosted
  assert.equal(clipping(amp, 1, t => t > 5 ? 6 : 0).bins, 1);
  assert.ok(Math.abs(peakAfter(amp, 1, () => 0) - gainToDb(0.7)) < 1e-6);
  assert.equal(meterFill(-60), 0); assert.equal(meterFill(0), 1); assert.equal(meterFill(-30), 0.5); assert.equal(meterFill(-Infinity), 0); assert.equal(meterFill(6), 1);
});
