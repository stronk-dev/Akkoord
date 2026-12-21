import test from 'node:test';
import assert from 'node:assert/strict';
import { catalogue } from './reach-plan.mjs';
import { checkMoment, countStep, overMoment } from './reach-journeys.mjs';

test('every journey declares its moment even if there is no path yet', () => {
  const all = catalogue();
  assert.ok(all.some(j => j.none));
  for (const j of all) checkMoment(j.id, j);
  for (const key of ['hands', 'eyes', 'noise', 'momentBudget']) {
    assert.throws(() => checkMoment('missing', { ...all[0], [key]: undefined }), /missing/);
  }
});

test('playing allows no hand action even on an otherwise short route', () => {
  const j = catalogue().find(j => j.id === 'lid-stage-turn');
  assert.equal(j.hands, 'none');
  assert.throws(() => checkMoment(j.id, { ...j, momentBudget: 1 }), /zero/);
  const counts = { taps: 0, momentTaps: 0 };
  countStep(counts, { op: 'tap', pre: true }, { taps: 3 });
  countStep(counts, { op: 'press', input: 'pedal' }, { taps: 1 });
  assert.deepEqual(counts, { taps: 4, pedal: 1, momentTaps: 0 });
  assert.equal(overMoment(j, counts), false);
  countStep(counts, { op: 'press', key: 'PageDown' }, { taps: 1 });
  assert.equal(overMoment(j, counts), true);
  assert.equal(overMoment(j, { taps: 1, momentTaps: 1 }), true);
});
