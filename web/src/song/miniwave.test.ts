import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseSong } from './parse.ts';
import { waveBars, sectionBands } from './miniwave.ts';

test('wave bars: the slice of the overview, scaled to its loudest bar', () => {
  // 10 s in 10 pairs: silence, then louder each second.
  const peaks = Array.from({ length: 10 }, (_, i) => [-i * 10, i * 10]).flat();
  assert.deepEqual(waveBars(peaks, 10, 5, 10, 5), [0.56, 0.67, 0.78, 0.89, 1]);
  assert.deepEqual(waveBars([], 10, 0, 10, 4), []);
  assert.deepEqual(waveBars(peaks, 10, 4, 4, 4), []);
  // Silence stays flat instead of blowing noise up.
  assert.deepEqual(waveBars([0, 1, 0, 1], 2, 0, 2, 2), [0.16, 0.16]);
});

test('section bands: own timing when it fits, else an estimate over the take', () => {
  const song = parseSong('Duration: 1:00\n[Couplet]\nC G\nla la\n[Refrein]\nF C\nna na');
  const est = sectionBands(song, 60);
  assert.deepEqual(est.map(b => [b.name, b.timed]), [['Couplet', false], ['Refrein', false]]);
  assert.equal(est[0].start, 0); assert.equal(est.at(-1)!.end, 60);
  const own = sectionBands(song, 60, { source: 'take:1:a', signature: '', rev: 1, song_rev: 1, writable: true, blocks: [{ seq: 0, start: 2 }, { seq: 1, start: 40 }] });
  assert.deepEqual(own.map(b => [b.name, b.start, b.end, b.timed]), [['Couplet', 2, 40, true], ['Refrein', 40, 60, true]]);
  // Timing for another arrangement (a section that is not there) falls back to the estimate.
  assert.equal(sectionBands(song, 60, { source: 'x', signature: '', rev: 1, song_rev: 1, writable: false, blocks: [{ seq: 5, start: 0 }] })[0].timed, false);
  assert.deepEqual(sectionBands(song, 0), []);
});
