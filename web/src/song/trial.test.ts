import { test } from 'node:test';
import assert from 'node:assert/strict';
import { barState, gripChanges, oneGripEverywhere, readTrial, textChanges, trialChanges, type StoredTrial } from './trial.ts';
import type { Grip } from './resolve.ts';

const g = (n: string, f: number[], s?: string): Grip => ({ n, b: 1, f, g: f.map(() => 0), ...(s ? { s } : {}) });

test('a changed line counts once, added and removed lines each once', () => {
  assert.equal(textChanges('a\nb\nc', 'a\nb\nc'), 0);
  assert.equal(textChanges('[Couplet]\nla la\nlo lo', '[Couplet]\nAm    F\nla la\nlo lo'), 1);
  assert.equal(textChanges('Am F\nla la\nC G\nlo lo', 'Dm F\nla la\nC E\nlo lo'), 2);
  assert.equal(textChanges('a\nb', 'a'), 1);
});

test('grip changes count chord and section', () => {
  const am = g('Am', [-1, 0, 2, 2, 1, 0]), amRef = g('Am', [5, 7, 7, 5, 5, 5], 'Refrein'), amBrug = g('Am', [5, 7, 7, 5, 5, 5], 'Brug');
  assert.equal(gripChanges([am], [am]), 0);
  assert.equal(gripChanges([am, amRef, amBrug], oneGripEverywhere([am, amRef, amBrug], 'Am')), 2);
  assert.equal(trialChanges({ before: 'x', after: 'y', chordsBefore: [am], chordsAfter: [] }), 2);
});

test('one grip everywhere keeps other chords and the whole-song grip', () => {
  const c = g('C', [-1, 3, 2, 0, 1, 0], 'Brug'), am = g('Am', [-1, 0, 2, 2, 1, 0]), amRef = g('Am', [5, 7, 7, 5, 5, 5], 'Refrein');
  assert.deepEqual(oneGripEverywhere([c, am, amRef], 'Am'), [c, am]);
});

test('the bar: offline keeps, online asks, a stale base wins', () => {
  assert.equal(barState({ stored: false, offline: false, stale: false }), 'try');
  assert.equal(barState({ stored: false, offline: true, stale: false }), 'offline');
  assert.equal(barState({ stored: true, offline: true, stale: false }), 'queued');
  assert.equal(barState({ stored: true, offline: false, stale: false }), 'ask');
  assert.equal(barState({ stored: true, offline: false, stale: true }), 'stale');
});

test('a stored trial reads back, anything else is null', () => {
  const t: StoredTrial = { v: 1, doc: 3, base: 7, kind: 'grips', wat: 'Greep Am in alle secties', label: 'Am overal dezelfde greep', before: 'x', after: 'x', chordsBefore: [], chordsAfter: [], t: 1 };
  assert.deepEqual(readTrial(JSON.parse(JSON.stringify(t))), t);
  assert.equal(readTrial(null), null);
  assert.equal(readTrial({ ...t, kind: 'other' }), null);
  assert.equal(readTrial({ ...t, v: 2 }), null);
  assert.deepEqual(readTrial({ ...t, chordsAfter: undefined })?.chordsAfter, []);
});
