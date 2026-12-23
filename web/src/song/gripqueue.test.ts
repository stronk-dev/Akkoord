import { test } from 'node:test';
import assert from 'node:assert/strict';
import { queueGrips, rebaseGrips, keepTheirs, touched, sameGrips } from './gripqueue.ts';
import type { Grip } from './resolve.ts';

const g = (n: string, f: number[], s?: string): Grip => ({ n, b: 1, f, g: f.map(() => 0), ...(s ? { s } : {}) });
const C1 = g('C', [-1, 3, 2, 0, 1, 0]), C3 = g('C', [-1, 3, 5, 5, 5, 3]), C8 = g('C', [8, 10, 10, 9, 8, 8]);
const G1 = g('G', [3, 2, 0, 0, 0, 3]), G3 = g('G', [3, 5, 5, 4, 3, 3]);
const Am = g('Am', [-1, 0, 2, 2, 1, 0]);

test('the base stays the first pick of a queue', () => {
  const q1 = queueGrips(null, [C1], [C3], { id: 4, rev: 2 }, 1);
  const q2 = queueGrips(q1, [C3], [C3, G3], { id: 4, rev: 2 }, 2);
  assert.deepEqual(q2.before, [C1]);
  assert.deepEqual(q2.after, [C3, G3]);
  assert.deepEqual(q2.sheet, { id: 4, rev: 2 });
  assert.equal(q2.t, 2);
  assert.deepEqual(touched(q2.before, q2.after).sort(), ['C', 'G']);
});

test('unchanged band: the queued grips as they are', () => {
  const r = rebaseGrips([C1, G1], { before: [C1, G1], after: [C3, G1] });
  assert.deepEqual(r.clash, []);
  assert.ok(sameGrips(r.chords, [C3, G1]));
});

test('someone changed another chord: both changes are kept', () => {
  const r = rebaseGrips([C1, G3, Am], { before: [C1, G1], after: [C3, G1] });
  assert.deepEqual(r.clash, []);
  assert.ok(sameGrips(r.chords, [C3, G3, Am]));
});

test('someone changed the same chord: a clash, never silently mine', () => {
  const q = { before: [C1], after: [C3] };
  const r = rebaseGrips([C8], q);
  assert.deepEqual(r.clash, ['C']);
  assert.ok(sameGrips(keepTheirs([C8], q, r.clash), [C8]));
  assert.ok(sameGrips(r.chords, [C3]), 'mine only when chosen');
});

test('the same pick on both sides is no clash', () => {
  assert.deepEqual(rebaseGrips([C3], { before: [C1], after: [C3] }).clash, []);
});

test('a section pick and a cleared pick are changes too', () => {
  const q = { before: [C1, g('C', [-1, 3, 2, 0, 1, 0], 'Refrein')], after: [C1] };
  assert.deepEqual(touched(q.before, q.after), ['C']);
  const r = rebaseGrips([C1, g('C', [-1, 3, 2, 0, 1, 0], 'Refrein'), G3], q);
  assert.deepEqual(r.clash, []);
  assert.ok(sameGrips(r.chords, [C1, G3]));
  const mixed = keepTheirs([C8, G3], { before: [C1, G1], after: [C3, G1] }, ['C']);
  assert.ok(sameGrips(mixed, [C8, G3]));
});
