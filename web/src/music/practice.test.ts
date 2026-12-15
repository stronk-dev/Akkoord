import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dayKey, daysBetween, gigCue, splitWork, moveId, weakDrill, changeNote, type WorkItem } from './practice.ts';

// Local noon on a December day, so tests do not depend on the time zone.
const T = (d: number, h = 12) => new Date(2026, 11, d, h).getTime() / 1000;
const NOW = T(15);

test('days: local keys, DST-proof differences', () => {
  assert.equal(dayKey(NOW), '2026-12-15');
  assert.equal(dayKey(T(15, 0)), '2026-12-15');
  assert.equal(daysBetween('2026-12-15', '2027-01-02'), 18);
  assert.equal(daysBetween('2026-03-28', '2026-03-30'), 2);
});

test('gig cue: only songs on the next setlist, only from today on', () => {
  const gig = { day: '2026-12-20', songs: [2, 3] };
  assert.equal(gigCue(2, gig, NOW), 'optreden over 5 dagen');
  assert.equal(gigCue(1, gig, NOW), '');
  assert.equal(gigCue(2, null, NOW), '');
  assert.equal(gigCue(3, { ...gig, day: '2026-12-16' }, NOW), 'optreden morgen');
  assert.equal(gigCue(3, { ...gig, day: '2026-12-15' }, NOW), 'optreden vandaag');
  assert.equal(gigCue(3, { ...gig, day: '2026-12-14' }, NOW), '');
});

test('work list: open in the member order, done latest first', () => {
  const it = (id: number, pos: number, done?: number): WorkItem => ({ id, song: 1, section: '', note: '', pos, created: 0, done });
  const { open, done } = splitWork([it(1, 3), it(2, 1), it(3, 9, T(10)), it(4, 2), it(5, 1, T(12))]);
  assert.deepEqual(open.map(i => i.id), [2, 4, 1]);
  assert.deepEqual(done.map(i => i.id), [5, 3]);
});

test('move up and down, unchanged at the ends', () => {
  assert.deepEqual(moveId([1, 2, 3], 2, -1), [2, 1, 3]);
  assert.deepEqual(moveId([1, 2, 3], 2, 1), [1, 3, 2]);
  assert.deepEqual(moveId([1, 2, 3], 1, -1), [1, 2, 3]);
  assert.deepEqual(moveId([1, 2, 3], 3, 1), [1, 2, 3]);
  assert.deepEqual(moveId([1, 2, 3], 7, 1), [1, 2, 3]);
});

test('weak drill: well under target, scaled to the drill length', () => {
  assert.equal(weakDrill({ bpm: 80, count: 20, seconds: 60 }), true); // target 40
  assert.equal(weakDrill({ bpm: 80, count: 30, seconds: 60 }), false);
  assert.equal(weakDrill({ count: 15, seconds: 30 }), false); // no click: 40 a minute
  assert.equal(weakDrill({ count: 10, seconds: 30 }), true);
  assert.equal(changeNote('G>Bm'), 'wissel G → Bm');
});
