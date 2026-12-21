import test from 'node:test';
import assert from 'node:assert/strict';
import { catalogue } from './reach-plan.mjs';
import { checkMoment, countStep, overMoment } from './reach-journeys.mjs';

test('every journey declares its moment even if there is no path yet', () => {
  const all = catalogue();
  assert.ok(all.some(j => j.noPath));
  for (const j of all) checkMoment(j.id, j);
  for (const key of ['hands', 'eyes', 'noise', 'momentBudget']) {
    assert.throws(() => checkMoment('missing', { ...all[0], [key]: undefined }), /missing/);
  }
});

test('returning to a topic still checks the quoted question and the forum discovery route', () => {
  const reply = catalogue().find(j => j.id === 'lid-topic-reply');
  assert.ok(reply.steps.some(s => s.op === 'nav' && s.name === 'scene'));
  assert.ok(reply.alts.some(route => route.some(s => s.op === 'type' && s.enter)));
  assert.match(reply.goal.sel, /cvchip/);
  assert.match(reply.goal.t, /snaren/);
  assert.equal(reply.trigger.steps.length, 1);
});

test('from the open set, both playing and leading still require the pedal turn after setup', () => {
  for (const id of ['lid-stage-turn', 'leider-lead-section']) {
    const j = catalogue().find(j => j.id === id);
    assert.match(j.trigger.path, /^\/setlijsten\//);
    for (const route of [j.steps, ...j.alts, j.trigger.steps]) {
      assert.ok(route.slice(0, -1).every(s => s.pre));
      assert.equal(route.at(-1).input, 'pedal');
      assert.ok(route.at(-1).until);
    }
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
