import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseMeter, parseTempo, clicks, countIn, position, tapTempo, barLen } from './beat.ts';

test('meter and tempo from song fields', () => {
  assert.deepEqual(parseMeter('3/4'), { beats: 3, unit: 4 });
  assert.deepEqual(parseMeter(' 6 / 8 '), { beats: 6, unit: 8 });
  assert.deepEqual(parseMeter(''), { beats: 4, unit: 4 });
  assert.deepEqual(parseMeter('walsje'), { beats: 4, unit: 4 });
  assert.deepEqual(parseMeter('4/5'), { beats: 4, unit: 4 });
  assert.equal(parseTempo('92'), 92);
  assert.equal(parseTempo('ca. 120 bpm'), 120);
  assert.equal(parseTempo('snel'), null);
  assert.equal(parseTempo('5'), null);
  assert.equal(barLen(120, parseMeter('3/4')), 1.5);
});

test('click grid: accents on beat 1, half-open interval', () => {
  const c = clicks(0, 2, 120, parseMeter('4/4'));
  assert.deepEqual(c.map(x => x.t), [0, 0.5, 1, 1.5]);
  assert.deepEqual(c.map(x => x.accent), [true, false, false, false]);
  const d = clicks(1.9, 2.6, 120, parseMeter('3/4'));
  assert.deepEqual(d.map(x => [x.t, x.beat]), [[2, 1], [2.5, 2]]);
  // a grid that starts before its origin keeps its bar phase
  const e = clicks(-1, 0, 120, parseMeter('2/4'));
  assert.deepEqual(e.map(x => [x.t, x.accent]), [[-1, true], [-0.5, false]]);
});

test('count-in: one bar ending at the start', () => {
  const c = countIn(10, 60, parseMeter('3/4'));
  assert.deepEqual(c.map(x => [x.t, x.accent]), [[7, true], [8, false], [9, false]]);
});

test('position in bars and beats', () => {
  assert.deepEqual(position(0, 120, parseMeter('4/4')), { bar: 1, beat: 1 });
  assert.deepEqual(position(2.6, 120, parseMeter('4/4')), { bar: 2, beat: 2 });
  assert.deepEqual(position(-0.4, 120, parseMeter('4/4')), { bar: 0, beat: 4 });
});

test('tap tempo: median of the last run, pauses reset', () => {
  assert.equal(tapTempo([0, 0.5]), null);
  assert.equal(tapTempo([0, 0.5, 1, 1.5]), 120);
  assert.equal(tapTempo([0, 0.5, 1.1, 1.5, 2]), 120); // one sloppy tap
  assert.equal(tapTempo([0, 0.6, 1.2, 10, 10.5, 11]), 120); // only after the pause
});
