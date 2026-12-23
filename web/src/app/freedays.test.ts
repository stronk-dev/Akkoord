import { test } from 'node:test';
import assert from 'node:assert/strict';
import { freeRuns, runLabel, freeLine } from './freedays.ts';

test('consecutive days become runs, across a month end', () => {
  assert.deepEqual(freeRuns(['2027-01-30', '2027-01-31', '2027-02-01', '2027-02-03']),
    [{ from: '2027-01-30', to: '2027-02-01' }, { from: '2027-02-03', to: '2027-02-03' }]);
  assert.deepEqual(freeRuns([]), []);
});

test('a booked day in the middle splits the run (it never shows as bezet)', () => {
  assert.deepEqual(freeRuns(['2027-01-09', '2027-01-11']).length, 2);
});

test('labels in the locale, the rest counted', () => {
  assert.equal(runLabel({ from: '2027-01-09', to: '2027-01-09' }, 'nl'), 'za 9 jan');
  assert.match(runLabel({ from: '2027-01-15', to: '2027-01-17' }, 'nl'), /^vr 15 jan – zo 17 jan$/);
  const l = freeLine(['2027-01-01', '2027-01-03', '2027-01-05', '2027-01-07', '2027-01-09', '2027-01-11'], 'en', 4);
  assert.equal(l.more, 2);
  assert.equal(l.text.split(' · ').length, 4);
});
