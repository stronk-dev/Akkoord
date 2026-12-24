import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rangeOf, vanTot, setEdge, nudge, spanPct, MIN_RANGE } from './lanes.ts';

test('a drag makes a stretch in either direction, inside the take, to a tenth', () => {
  assert.deepEqual(rangeOf(48.04, 64.27, 221), { at: 48, end: 64.3 });
  assert.deepEqual(rangeOf(64.27, 48.04, 221), { at: 48, end: 64.3 });
  assert.deepEqual(rangeOf(-3, 10, 221), { at: 0, end: 10 });
  assert.deepEqual(rangeOf(210, 260, 221), { at: 210, end: 221 });
});

test('anything shorter than half a second is a moment, not a stretch', () => {
  assert.equal(rangeOf(12, 12.3, 221), null);
  assert.deepEqual(rangeOf(12, 12 + MIN_RANGE, 221), { at: 12, end: 12.5 });
});

test('Van then Tot: the stretch between them; Tot too soon still gives half a second', () => {
  assert.deepEqual(vanTot(72, 80.04, 221), { at: 72, end: 80 });
  assert.deepEqual(vanTot(72, 72.1, 221), { at: 72, end: 72.5 });
  assert.deepEqual(vanTot(220.9, 221, 221), { at: 220.5, end: 221 });
  assert.deepEqual(vanTot(80, 72, 221), { at: 72, end: 80 }, 'scrubbed back before Tot');
});

test('a grip moves its own end and never crosses the other', () => {
  const r = { at: 48, end: 64 };
  assert.deepEqual(setEdge(r, 'at', 50.04, 221), { at: 50, end: 64 });
  assert.deepEqual(setEdge(r, 'at', 70, 221), { at: 63.5, end: 64 });
  assert.deepEqual(setEdge(r, 'end', 40, 221), { at: 48, end: 48.5 });
  assert.deepEqual(setEdge(r, 'end', 300, 221), { at: 48, end: 221 });
  assert.deepEqual(setEdge(r, 'at', -2, 221), { at: 0, end: 64 });
});

test('± moves an end by half a second', () => {
  const r = { at: 48, end: 64 };
  assert.deepEqual(nudge(r, 'at', -1, 221), { at: 47.5, end: 64 });
  assert.deepEqual(nudge(r, 'end', 1, 221), { at: 48, end: 64.5 });
  assert.deepEqual(nudge({ at: 0, end: 4 }, 'at', -1, 221), { at: 0, end: 4 });
  assert.deepEqual(nudge({ at: 10, end: 10.5 }, 'end', -1, 221), { at: 10, end: 10.5 });
});

test('a stretch is drawn clipped to the zoomed window', () => {
  assert.deepEqual(spanPct(50, 60, 0, 100), { left: 50, width: 10 });
  assert.deepEqual(spanPct(40, 60, 50, 100), { left: 0, width: 20 });
  assert.equal(spanPct(10, 20, 50, 100), null);
});
