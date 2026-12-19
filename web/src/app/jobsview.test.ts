import { test } from 'node:test';
import assert from 'node:assert/strict';
import { firstView, jobTimes, duration, classLabels } from './jobsview.ts';

test('Taken opens on what needs attention, then what moves', () => {
  assert.equal(firstView({failed: 2, running: 1}), 'failed');
  assert.equal(firstView({running: 1, queued: 4}), 'running');
  assert.equal(firstView({queued: 4}), 'queued');
  assert.equal(firstView({}), 'today');
});

test('a row says how long, which attempt and when the retry starts', () => {
  const now = 1_000_000;
  assert.deepEqual(jobTimes({state: 'leased', since: 0, started: now - 125_000, attempt: 2}, now), {took: 'bezig sinds 2 min', tries: 'Poging 2', next: ''});
  assert.deepEqual(jobTimes({state: 'queued', since: 0, updated: now - 30_000, next: now + 8_000, attempt: 1}, now), {took: 'wacht 30 s', tries: '', next: 'volgende poging over 8 s'});
  assert.equal(jobTimes({state: 'queued', since: 0, next: now + 3600_000, attempt: 0}, now).next, 'begint over 60 min');
  assert.equal(jobTimes({state: 'done', since: 0, ran_ms: 4000, attempt: 1}, now).took, 'duurde 4 s');
  assert.equal(jobTimes({state: 'failed', since: 0, ran_ms: 600_000, attempt: 3}, now).took, 'stopte na 10 min');
  assert.equal(jobTimes({state: 'failed', since: 0, attempt: 1}, now).took, '');
  assert.equal(duration(2 * 3600_000), '2 uur');
});

test('a subject is named by its kind only', () => {
  assert.deepEqual(Object.values(classLabels), ['opname', 'foto', 'video']);
});
