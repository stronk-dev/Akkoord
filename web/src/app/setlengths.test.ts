import test from 'node:test';
import assert from 'node:assert/strict';
import { evening, verdict, targetOf, withTarget, hm, TARGET } from './setlengths.ts';
import { GUESS } from './settimes.ts';

type It = { song?: number; break?: boolean; join?: boolean; medley?: string; note?: string; s?: number };
const S = (song: number, s: number, join = false): It => ({ song, s, ...(join ? { join } : {}) });
const B = (note?: string): It => ({ break: true, ...(note ? { note } : {}) });
const sec = (it: It) => it.s ?? 0;

test('an evening of three sets split by breaks, each with its own sum and target', () => {
  const items = [S(1, 300), S(2, 240), B('15 min'), S(3, 600), B('pauze 20 min'), S(4, 180), S(5, 200)];
  const e = evening(items, sec, [0, 0, 60]);
  assert.deepEqual(e.sets.map(s => [s.n, s.start, s.end, s.songs, s.sec, s.target]), [[1, 0, 2, 2, 540, 45], [2, 3, 4, 1, 600, 45], [3, 5, 7, 2, 380, 60]]);
  assert.equal(e.music, 540 + 600 + 380);
  assert.equal(e.breaks, 900 + 1200);
  assert.equal(e.total, e.music + e.breaks);
  assert.equal(e.songs, 5);
  assert.equal(e.guessed, 0);
});

test('a medley counts as one slot and the sum of its songs, inside its set', () => {
  const items = [S(1, 200), S(2, 180), S(3, 160, true), S(4, 150, true), B(), S(5, 240)];
  const e = evening(items, sec);
  assert.deepEqual(e.sets.map(s => [s.slots, s.songs, s.sec]), [[2, 4, 690], [1, 1, 240]]);
  // A join right after a break does not glue two sets together.
  const f = evening([S(1, 60), B(), S(2, 60, true)], sec);
  assert.equal(f.sets.length, 2);
});

test('a song without a length counts as the estimate and says so', () => {
  const e = evening([S(1, 0), S(2, 200), B(), S(3, 0), S(4, 0)], sec);
  assert.deepEqual(e.sets.map(s => [s.sec, s.guessed]), [[GUESS + 200, 1], [2 * GUESS, 2]]);
  assert.equal(e.guessed, 3);
});

test('leading, trailing and repeated breaks make no empty set; repeated breaks between sets add up', () => {
  const e = evening([B(), S(1, 60), B('10 min'), B('5 min'), S(2, 60), B()], sec);
  assert.deepEqual(e.sets.map(s => [s.n, s.start]), [[1, 1], [2, 4]]);
  assert.equal(e.breaks, 900);
  assert.equal(e.total, 120 + 900);
  assert.deepEqual(evening([], sec), { sets: [], music: 0, breaks: 0, total: 0, songs: 0, guessed: 0 });
  // A break without minutes counts 15.
  assert.equal(evening([S(1, 60), B(), S(2, 60)], sec).breaks, 900);
});

test('targets: 45 by default, kept per set number, the default stored as nothing', () => {
  assert.equal(targetOf(undefined, 1), TARGET);
  assert.equal(targetOf([0, 60], 2), 60);
  assert.equal(targetOf([0, 60], 3), TARGET);
  assert.equal(targetOf([2, 999], 1), TARGET);
  assert.deepEqual(withTarget(undefined, 3, 60), [0, 0, 60]);
  assert.deepEqual(withTarget([0, 0, 60], 3, 45), []);
  assert.deepEqual(withTarget([50], 2, 4), [50]);
  assert.deepEqual(withTarget([50, 30], 1, 45), [0, 30]);
  assert.deepEqual(withTarget([], 21, 60), []);
});

test('a set against its target: within three minutes is on target', () => {
  const s = (sec: number, target = 45) => ({ n: 1, start: 0, end: 1, slots: 1, songs: 1, sec, guessed: 0, target });
  assert.deepEqual(verdict(s(45 * 60 + 170)), { state: 'ok', diff: 170 });
  assert.deepEqual(verdict(s(52 * 60)), { state: 'long', diff: 420 });
  assert.deepEqual(verdict(s(37 * 60)), { state: 'short', diff: 480 });
  assert.deepEqual(verdict(s(58 * 60, 60)), { state: 'ok', diff: -120 });
});

test('hours and minutes', () => {
  assert.deepEqual(hm(8040), { h: 2, m: 14, total: 134 });
  assert.deepEqual(hm(2690), { h: 0, m: 45, total: 45 });
});
