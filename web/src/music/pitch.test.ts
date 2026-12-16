import test from 'node:test';
import assert from 'node:assert/strict';
import { detectPitch, noteOf, nearestString, midiOf, noteName } from './pitch.ts';

const RATE = 48000;
function tone(hz: number, n = 4096, harmonics: number[] = [1], noise = 0, seed = 1) {
  const b = new Float32Array(n);
  let s = seed;
  const rnd = () => { s = (s * 16807) % 2147483647; return s / 2147483647 - 0.5 };
  for (let i = 0; i < n; i++) {
    let v = 0;
    harmonics.forEach((a, k) => { v += a * Math.sin(2 * Math.PI * hz * (k + 1) * i / RATE) });
    b[i] = 0.4 * v + noise * rnd();
  }
  return b;
}
const cents = (a: number, b: number) => 1200 * Math.log2(a / b);

test('sine waves across the range, within 2 cents', () => {
  for (const hz of [41.2, 82.41, 110, 146.83, 196, 246.94, 329.63, 440, 880, 1318.5]) {
    const p = detectPitch(tone(hz, hz < 60 ? 8192 : 4096), RATE);
    assert.ok(p, `no pitch at ${hz}`);
    assert.ok(Math.abs(cents(p!.hz, hz)) < 2, `${hz} → ${p!.hz}`);
  }
});

test('a string-like tone with strong harmonics and a little noise gives the fundamental', () => {
  const p = detectPitch(tone(110, 4096, [1, 0.8, 0.6, 0.4, 0.3], 0.05), RATE);
  assert.ok(p && Math.abs(cents(p.hz, 110)) < 3, String(p?.hz));
});

test('silence and noise give nothing', () => {
  assert.equal(detectPitch(new Float32Array(4096), RATE), null);
  assert.equal(detectPitch(tone(0, 4096, [0], 0.8, 7), RATE), null);
});

test('notes, cents and the nearest string against a reference pitch', () => {
  assert.deepEqual(noteOf(440), { midi: 69, name: 'A', octave: 4, cents: 0 });
  assert.equal(noteOf(445).cents, 20);
  assert.deepEqual(noteOf(442, 442), { midi: 69, name: 'A', octave: 4, cents: 0 });
  assert.equal(noteOf(82.41).name + noteOf(82.41).octave, 'E2');
  assert.equal(Math.round(midiOf(432, 432)), 69);
  const std = [40, 45, 50, 55, 59, 64];
  assert.deepEqual(nearestString(111, std), { i: 1, midi: 45, cents: 16 });
  assert.equal(nearestString(73.42, [38, 45, 50, 55, 59, 64])!.i, 0); // drop D
  assert.equal(noteName(38), 'D2');
});
