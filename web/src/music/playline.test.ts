import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeLine, toV, toR, nudge, onLine, clampLoop, markAt, stepMarkV, mergeSpans } from './playline.ts';

// A 60 s session: three songs with talk between them (skipped), and a skip inside the second song.
const chapters = [{ start: 2, end: 18, title: 'Een' }, { start: 22, end: 38, title: 'Twee' }, { start: 42, end: 58, title: 'Drie' }];
const skips = [{ start: 0, end: 2 }, { start: 18, end: 22 }, { start: 28, end: 30 }, { start: 38, end: 42 }, { start: 58, end: 60 }];
const session = (o = {}) => makeLine({ duration: 60, chapters, skips, skipping: true, ...o });
const near = (a: number, b: number, msg?: string) => assert.ok(Math.abs(a - b) < 1e-6, `${msg ?? ''} ${a} ≠ ${b}`);

test('mergeSpans: sorted, merged, clipped', () => {
  assert.deepEqual(mergeSpans([{ start: 5, end: 8 }, { start: 1, end: 3 }, { start: 7, end: 9 }, { start: 20, end: 30 }], 2, 25), [{ start: 2, end: 3 }, { start: 5, end: 9 }, { start: 20, end: 25 }]);
  assert.deepEqual(mergeSpans([{ start: 1, end: 1 }], 0, 10), []);
});

test('whole session: skips collapse out of the line', () => {
  const l = session();
  near(l.length, 60 - 2 - 4 - 2 - 4 - 2);
  assert.equal(l.gaps.length, 5);
  near(toV(l, 2), 0, 'the first song starts the line');
  near(toV(l, 18), 16);
  near(toV(l, 20), 16, 'inside a skip: where it was taken out');
  near(toV(l, 22), 16);
  near(toR(l, 16), 22, 'a cut point maps to the music after it');
  near(toR(l, 0), 2, 'never into the leading skip');
  // round trip on the line
  for (const t of [3, 10, 25, 31, 45, 57]) near(toR(l, toV(l, t)), t, `t=${t}`);
  // the marks: chapter starts in line time
  assert.deepEqual(l.marks.map(m => [m.v, m.t, m.title]), [[0, 2, 'Een'], [16, 22, 'Twee'], [30, 42, 'Drie']]);
  // every line point is on the line (never in a skip)
  for (let v = 0; v <= l.length; v += 0.25) assert.ok(onLine(l, toR(l, v)), `v=${v} -> ${toR(l, v)}`);
});

test('whole session: ±s crosses chapter edges smoothly, never into a skip', () => {
  const l = session();
  near(nudge(l, 15, 5), 24, '+5 from 15: 3 s of Een, the talk is not there, 2 s of Twee');
  near(nudge(l, 24, -5), 15);
  near(nudge(l, 36, 15), 42 + 13, '+15 near the end of Twee: 2 s of it, then 13 s into Drie');
  assert.ok(onLine(l, nudge(l, 17, 1)), 'one second on from the end of a song: the next song');
  near(nudge(l, 17, 1), 22);
  near(nudge(l, 27, 2), 31, 'a skip inside a song is crossed too');
});

test('seeking past the end or before the start clamps', () => {
  const l = session();
  near(nudge(l, 57, 15), 60, 'past the end: the end of the recording');
  near(toR(l, 999), 60);
  near(nudge(l, 3, -15), 2, 'before the start: the first music');
  near(toR(l, -5), 2);
  near(toV(l, 999), l.length);
});

test('one chapter: the line is only that chapter, ±s clamps at its edges', () => {
  const l = session({ bound: { start: 22, end: 38 } });
  near(l.lo, 22); near(l.hi, 38);
  near(l.length, 16 - 2, 'the skip inside the song is out');
  near(nudge(l, 36, 15), 38, '+15 near the end stops at the end of the chapter');
  near(nudge(l, 24, -15), 22, '−15 near the start stops at its start');
  near(nudge(l, 26, 3), 31, 'the inner skip is crossed');
  assert.deepEqual(l.marks.map(m => m.title), ['Twee']);
  near(toV(l, 10), 0, 'a time before the chapter is its start');
  near(toV(l, 50), l.length, 'after it, its end');
});

test('one chapter with everything played: its whole span', () => {
  const l = session({ bound: { start: 22, end: 38 }, skipping: false });
  near(l.length, 16);
  near(nudge(l, 27, 2), 29, 'no skip taken out');
});

test('everything ("Alles afspelen"): the full recording', () => {
  const l = session({ skipping: false });
  near(l.length, 60);
  assert.equal(l.gaps.length, 0);
  near(nudge(l, 17, 3), 20, 'lands in the talk: it is played');
  assert.deepEqual(l.marks.map(m => m.v), [2, 22, 42]);
});

test('the condensed version: its cuts and later skips are out', () => {
  // The condensed version cut the talk; a skip made later (28–30) is also jumped over.
  const cuts = [{ start: 0, end: 2 }, { start: 18, end: 22 }, { start: 38, end: 42 }];
  const l = makeLine({ duration: 60, chapters, skips: [{ start: 28, end: 30 }], cuts, skipping: true });
  near(l.length, 60 - 2 - 4 - 4 - 2);
  near(nudge(l, 17, 3), 24);
  near(toV(l, 42), 30, 'Drie starts after Een (16) and Twee without its skip (14)');
  near(toR(l, 30), 42);
  near(toR(l, 28), 36, 'line 28: 12 s into Twee, past its skip');
});

test('a loop inside the context', () => {
  const l = session({ bound: { start: 22, end: 38 } });
  assert.deepEqual(clampLoop(l, { start: 25, end: 35 }), { start: 25, end: 35 }, 'a loop inside stays');
  assert.deepEqual(clampLoop(l, { start: 10, end: 30 }), { start: 22, end: 30 }, 'clipped to the chapter');
  assert.equal(clampLoop(l, { start: 40, end: 50 }), null, 'outside the chapter: no loop');
  assert.equal(clampLoop(l, { start: 28.1, end: 29.9 }), null, 'only inside a skip: nothing to loop');
  assert.equal(clampLoop(l, null), null);
});

test('chapters on the line: which one, next and previous', () => {
  const l = session();
  assert.equal(markAt(l, 0), 0);
  assert.equal(markAt(l, 20), 1);
  assert.equal(markAt(l, l.length), 2);
  assert.equal(stepMarkV(l, 5, 1), 16);
  assert.equal(stepMarkV(l, 20, -1), 16, 'more than 2 s in: back to its start');
  assert.equal(stepMarkV(l, 17, -1), 0, 'just started: the previous one');
  assert.equal(stepMarkV(l, 35, 1), null, 'no next after the last');
  // a chapter that is entirely skipped is not on the line
  const gone = makeLine({ duration: 60, chapters, skips: [{ start: 22, end: 38 }], skipping: true });
  assert.deepEqual(gone.marks.map(m => m.title), ['Een', 'Drie']);
});

test('a take: its own timeline, without duration yet', () => {
  const l = makeLine({ duration: 0, chapters: [], skips: [], skipping: true });
  near(l.length, 0);
  near(toR(l, 5), 0);
  const t = makeLine({ duration: 200, chapters: [{ start: 0, end: 200, title: 'Valerie' }], skips: [], skipping: true });
  near(t.length, 200);
  near(nudge(t, 198, 5), 200);
  near(nudge(t, 3, -5), 0);
});
