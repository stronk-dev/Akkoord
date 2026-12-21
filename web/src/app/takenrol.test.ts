import test from 'node:test';
import assert from 'node:assert/strict';
import { rollWave, takeRoll, type RollTake } from './takenrol.ts';

const row = (n: number): RollTake => ({
  recording: n, key: n + ':a', day: '2026-04-04', duration: 120, start: 0,
  rating: 1, rated: false, gig: false, favourite: false, ref: false,
});

test('one take is centred, with no newer version to compare', () => {
  assert.deepEqual(takeRoll([], 320).marks, []);
  const one = takeRoll([{ ...row(1), ref: true }], 320);
  assert.equal(one.marks[0].x, 160);
  assert.deepEqual(one.since, []);
});

test('a narrow screen keeps the latest five but compares with an earlier reference', () => {
  const takes = Array.from({ length: 10 }, (_, n) => row(n)).reverse();
  takes[8].ref = true;
  const { marks, ref, since } = takeRoll(takes, 309);
  assert.equal(ref?.recording, 1);
  assert.equal(since.length, 8);
  assert.deepEqual(marks.map(m => m.recording), [5, 6, 7, 8, 9]);
  assert.ok(marks[4].latest);
  assert.equal(takes[0].recording, 9);
});

test('dense dates keep distinct targets and labels, also with a hundred takes', () => {
  const takes = Array.from({ length: 100 }, (_, n) => row(n));
  takes[0].day = '2024-01-01';
  const { marks, span } = takeRoll(takes, 1000);
  assert.equal(marks.length, 100);
  assert.ok(marks.every((m, i) => m.x >= 29 && m.x <= span - 29 && (!i || m.x - marks[i-1].x >= 58)));
});

test('spacing reflects dates, width duration, height votes and flags stay independent', () => {
  const { marks: [a, b, c] } = takeRoll([row(1), { ...row(2), day: '2026-04-08', duration: 240, gig: true },
    { ...row(3), day: '2026-04-20', rated: true, rating: 3, favourite: true }], 760);
  assert.ok(c.x - b.x > b.x - a.x);
  assert.ok(b.w > a.w && b.h === a.h && b.gig);
  assert.ok(c.h > a.h && c.favourite);
});

test('use the peak envelope and distinguish a gig from a band reference', () => {
  const shape = { w: 30, h: 20, gig: false, ref: false };
  assert.equal(rollWave(shape, []).match(/<rect /g)?.length, 7);
  const gig = rollWave({ ...shape, gig: true }, [1, .5]);
  assert.match(gig, /height="20"/);
  assert.match(gig, /height="10"/);
  assert.match(gig, /<path /);
  assert.doesNotMatch(gig, /<circle /);
  assert.match(rollWave({ ...shape, ref: true }, []), /<circle /);
});
