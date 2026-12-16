import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parsePct, fmtPct, evenSplit, roleSums, checkLines, roleLine, bumaDeadline, type Line } from './splits.ts';

test('parsePct reads Dutch and English notation', () => {
  assert.equal(parsePct('33,33'), 33.33);
  assert.equal(parsePct('33.33'), 33.33);
  assert.equal(parsePct('50 %'), 50);
  assert.ok(Number.isNaN(parsePct('33,333')));
  assert.ok(Number.isNaN(parsePct('abc')));
  assert.equal(fmtPct(33.33), '33,33');
  assert.equal(fmtPct(50), '50');
});

test('evenSplit sums to exactly 100', () => {
  for (const n of [1, 2, 3, 6, 7]) {
    const s = evenSplit(n);
    assert.equal(s.length, n);
    assert.equal(s.reduce((a, b) => a + Math.round(b * 100), 0), 10000);
  }
  assert.deepEqual(evenSplit(3), [33.34, 33.33, 33.33]);
});

test('checkLines: every role with lines sums to 100', () => {
  const l = (role: Line['role'], name: string, share: number, member?: number): Line => ({ role, name, share, member });
  assert.equal(checkLines([l('componist', 'A', 50), l('componist', 'B', 50), l('tekst', 'A', 100)]), '');
  assert.equal(checkLines([l('componist', 'A', 33.34), l('componist', 'B', 33.33), l('componist', 'C', 33.33)]), '');
  assert.match(checkLines([l('componist', 'A', 60), l('componist', 'B', 30)]), /Muziek telt op tot 90%/);
  assert.match(checkLines([l('tekst', 'A', 100), l('tekst', 'a', 100)]), /twee keer/);
  assert.match(checkLines([l('tekst', ' ', 100)]), /naam/);
  assert.match(checkLines([]), /minstens/);
  assert.equal(roleSums([l('componist', 'A', 33.33), l('componist', 'B', 66.67)]).componist, 10000);
  assert.equal(roleLine([l('componist', 'A', 50), l('tekst', 'B', 100), l('componist', 'C', 50)], 'componist'), 'A 50%, C 50%');
});

test('bumaDeadline: a week after the gig', () => {
  assert.equal(bumaDeadline('2026-12-12'), '2026-12-19');
  assert.equal(bumaDeadline('2026-12-28'), '2027-01-04');
});
