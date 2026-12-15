import { test } from 'node:test';
import assert from 'node:assert/strict';
import { keepSpans, lengthOf, cutsOf, toShort, toLong, gainAt, Condenser, mixTo, toPCM16, wavHeader, wavBytes, exportName } from './export.ts';
import { parseWav } from './segment.ts';

const skips = [{ start: 0, end: 15 }, { start: 65, end: 80 }, { start: 128, end: 130 }];

test('keepSpans: the range minus the skips', () => {
  assert.deepEqual(keepSpans(skips, 0, 130), [{ start: 15, end: 65 }, { start: 80, end: 128 }]);
  // one chapter, with a skip inside it
  assert.deepEqual(keepSpans(skips, 50, 100), [{ start: 50, end: 65 }, { start: 80, end: 100 }]);
  assert.deepEqual(keepSpans([], 10, 20), [{ start: 10, end: 20 }]);
  assert.deepEqual(keepSpans([{ start: 0, end: 30 }], 10, 20), []);
  // slivers shorter than minKeep are dropped
  assert.deepEqual(keepSpans([{ start: 0, end: 10 }, { start: 10.01, end: 20 }], 0, 20), []);
  assert.equal(lengthOf(keepSpans(skips, 0, 130)), 98);
});

test('cutsOf: the complement within the duration', () => {
  const keeps = keepSpans(skips, 0, 130);
  assert.deepEqual(cutsOf(keeps, 130), skips);
  assert.deepEqual(cutsOf([{ start: 0, end: 130 }], 130), []);
});

test('toShort / toLong: time maps between the whole and the condensed file', () => {
  const cuts = skips;
  assert.equal(toShort(15, cuts), 0);
  assert.equal(toShort(40, cuts), 25);
  assert.equal(toShort(70, cuts), 50); // inside a cut: where the next audio starts
  assert.equal(toShort(80, cuts), 50);
  assert.equal(toShort(100, cuts), 70);
  assert.equal(toShort(130, cuts), 98);
  assert.equal(toLong(0, cuts), 15);
  assert.equal(toLong(25, cuts), 40);
  assert.equal(toLong(50, cuts), 80);
  assert.equal(toLong(70, cuts), 100);
  for (const t of [15, 20, 64.5, 80, 99, 127.9]) assert.ok(Math.abs(toLong(toShort(t, cuts), cuts) - t) < 1e-9, `round trip ${t}`);
  assert.equal(toShort(42, []), 42);
});

test('gainAt: fades only at the cut ends', () => {
  const s = { start: 10, end: 20 };
  assert.equal(gainAt(10, s, true, true), 0);
  assert.equal(gainAt(10.01, s, true, true).toFixed(2), '0.50');
  assert.equal(gainAt(15, s, true, true), 1);
  assert.equal(gainAt(19.99, s, true, true).toFixed(2), '0.50');
  assert.equal(gainAt(10, s, false, true), 1);
  assert.equal(gainAt(20, s, true, false), 1);
  // a span shorter than two fades: they meet in the middle
  assert.ok(Math.abs(gainAt(10.005, { start: 10, end: 10.01 }, true, true) - 1) < 1e-9);
});

test('Condenser: exact length, blocks straddling cuts, fades at the cuts', () => {
  const rate = 1000, dur = 10;
  const keeps = keepSpans([{ start: 0, end: 1 }, { start: 4, end: 6 }], 0, dur); // 1..4, 6..10
  const c = new Condenser(keeps, rate, 1, dur, 0.02);
  assert.equal(c.total, 7000);
  assert.equal(c.from, 1);
  c.seek(0);
  const got: number[] = [];
  // ones in odd blocks of 333 samples
  for (let t = 0; t < dur * rate; t += 333) {
    const n = Math.min(333, dur * rate - t);
    for (const piece of c.push([new Float32Array(n).fill(1)])) got.push(...piece[0]);
  }
  assert.equal(got.length, 7000);
  assert.equal(c.done, true);
  assert.equal(got[0], 0); // fade in after the first cut
  assert.ok(got[10] > 0.4 && got[10] < 0.6);
  assert.equal(got[100], 1);
  const seam = 3000; // 4 s mark: fade out, then fade in from 6 s
  assert.ok(got[seam - 1] < 0.1 && got[seam] === 0 && got[seam + 30] === 1);
  assert.equal(got[6999], 1); // the end of the recording is not a cut: no fade
});

test('Condenser: pads a decoder that lost the last samples, but not more than a second', () => {
  const c = new Condenser([{ start: 0, end: 2 }], 100, 2, 2);
  c.seek(0);
  c.push([new Float32Array(190), new Float32Array(190)]);
  const pad = c.finish();
  assert.equal(pad?.length, 2);
  assert.equal(pad?.[0].length, 10);
  assert.equal(c.done, true);
  const d = new Condenser([{ start: 0, end: 5 }], 100, 1, 5);
  d.push([new Float32Array(100)]);
  assert.equal(d.finish(), null);
});

test('Condenser: starting at a later point (seek) counts from there', () => {
  const c = new Condenser([{ start: 50, end: 51 }], 100, 1, 100);
  c.seek(49.5);
  const out = c.push([new Float32Array(200).fill(0.5)]);
  assert.equal(out.length, 1);
  assert.equal(out[0][0].length, 100);
});

test('mixTo, toPCM16 and wavHeader make a WAV parseWav reads back', () => {
  const l = Float32Array.from([0, 0.5, -1, 2]), r = Float32Array.from([0, -0.5, 1, -2]);
  assert.deepEqual([...mixTo([l, r], 1)[0]], [0, 0, 0, 0]);
  assert.equal(mixTo([l], 2).length, 2);
  const pcm = toPCM16([l, r]), v = new DataView(pcm.buffer);
  assert.deepEqual([0, 1, 2, 3, 4, 5, 6, 7].map(i => v.getInt16(i * 2, true)), [0, 0, 16384, -16384, -32768, 32767, 32767, -32768]);
  const h = wavHeader(4, 22050, 2), all = new Uint8Array(h.length + pcm.length);
  all.set(h); all.set(pcm, h.length);
  const f = parseWav(all, all.length);
  assert.deepEqual(f && { rate: f.rate, ch: f.channels, bits: f.bits, off: f.dataOffset, size: f.dataSize }, { rate: 22050, ch: 2, bits: 16, off: 44, size: 16 });
  assert.equal(wavBytes(98, 22050, 1), 44 + 98 * 22050 * 2);
});

test('exportName: safe file names', () => {
  assert.equal(exportName(['Repetitie 12/12', 'Één nummer', 'ingekort'], 'wav'), 'Repetitie-12-12-Een-nummer-ingekort.wav');
  assert.equal(exportName(['', '***'], 'webm'), 'opname.webm');
});

test('Condenser: overlapping blocks are trimmed, a small gap becomes silence', () => {
  const c = new Condenser([{ start: 0, end: 3 }], 100, 1, 3);
  const len = (ps: Float32Array[][]) => ps.reduce((n, p) => n + p[0].length, 0);
  assert.equal(len(c.push([new Float32Array(100).fill(1)], 0)), 100);
  assert.equal(len(c.push([new Float32Array(100).fill(1)], 0.9)), 90); // 10 samples overlap
  const g = c.push([new Float32Array(50).fill(1)], 2.05); // 15 samples missing (1.90..2.05)
  assert.equal(len(g), 65);
  assert.equal(g[0][0][0], 0);
  assert.equal(c.emitted, 255);
  assert.equal(c.finish()?.[0].length, 45);
});
