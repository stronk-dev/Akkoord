import test from 'node:test';
import assert from 'node:assert/strict';
import { countdown, waitBars } from './aftellen.ts';

const due = 1800000000;
const left = (hours: number) => countdown(due, due - hours * 3600);

test('the three-day wait rounds up and stays inside the staff', () => {
  assert.deepEqual(left(80), left(72));
  assert.equal(left(72).days, 3);
  assert.equal(left(72).elapsed, 0);
  assert.deepEqual(left(53), { elapsed: 1 - 53/72, passed: 0, days: 2, hours: 5, minutes: 3180 });
  assert.equal(left(47.9).hours, 0);
  assert.equal(left(48).passed, 1);
  assert.equal(left(24).passed, 2);
  assert.equal(left(3).hours, 3);
  assert.equal(countdown(due, due - 1).minutes, 1);
  assert.deepEqual(left(-1), { elapsed: 1, passed: 3, days: 0, hours: 0, minutes: 0 });
});

test('each full day fades one rest and the playhead sits at now', () => {
  const svg = waitBars(left(36), 'A & B', ['a','b','c']);
  assert.match(svg, /aria-label="A &amp; B"/);
  assert.equal(svg.match(/<rect /g)?.length, 3);
  assert.equal(svg.match(/fill="var\(--st-line\)"/g)?.length, 1);
  assert.match(svg, /class="st-now"><line x1="160"/);
});
