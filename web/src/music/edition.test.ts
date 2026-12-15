import { test } from 'node:test';
import assert from 'node:assert/strict';
import { selection, chapterLengths, PeakBins } from './edition.ts';

test('selection: selected chapters minus their skips, in order (as the server plans it)', () => {
  // The same case as TestEditionPlan in internal/server/editions_test.go.
  const chapters = [{ start: 0.5, end: 2 }, { start: 2, end: 3, omit: true }, { start: 3, end: 4 }, { start: 5, end: 6 }];
  const skips = [{ start: 1, end: 1.5 }, { start: 2.9, end: 4.3 }, { start: 5.5, end: 6 }];
  const s = selection(chapters, skips, 6);
  assert.deepEqual(s.all, [{ start: 0.5, end: 1 }, { start: 1.5, end: 2 }, { start: 5, end: 5.5 }]);
  assert.equal(s.length, 1.5);
  assert.deepEqual(s.per[1], []); // omitted
  assert.deepEqual(s.per[2], []); // entirely skipped
  assert.deepEqual(chapterLengths(chapters, skips, 6), [1, 0.9, 0, 0.5]);
  // a chapter running past the duration is cut at it
  assert.equal(selection([{ start: 0, end: 10 }], [], 4).length, 4);
});

test('chapterLengths: the last song after a trailing pause is selectable whatever the stored duration', () => {
  const chapters = [{ start: 1.5, end: 62.5 }, { start: 71.5, end: 132.5 }];
  const skips = [{ start: 62.5, end: 71.5 }, { start: 132.5, end: 144 }];
  assert.deepEqual(chapterLengths(chapters, skips, 144.6), [61, 61]); // an uncovered tail after the trailing skip
  assert.deepEqual(chapterLengths(chapters, skips.slice(0, 1), 133), [61, 61]); // a played trailing pause
  assert.deepEqual(chapterLengths(chapters, skips, 71), [61, 61]); // a duration that came out short
  assert.deepEqual(chapterLengths(chapters, skips, 0), [61, 61]); // or unknown
});

test('PeakBins: min/max pairs over the whole stream', () => {
  const p = new PeakBins(8, 4);
  p.add([new Float32Array([0, 1, -1, 0.5]), new Float32Array([0, 0, 0, -0.5])]);
  p.add([new Float32Array([0, 0, 0.25, 0]), new Float32Array([0, 0, 0, 0])]);
  assert.deepEqual(p.pairs(), [0, 127, -127, 64, 0, 0, 0, 32]);
  assert.equal(new PeakBins(3, 4000).bins, 3);
});
