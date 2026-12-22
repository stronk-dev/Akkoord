import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addDays, mondayOf, parseWeek, weekDays } from './weekpure.ts';

test('mondayOf finds the Monday, across months and years', () => {
  assert.equal(mondayOf('2027-01-06'), '2027-01-04'); // Wednesday
  assert.equal(mondayOf('2027-01-04'), '2027-01-04'); // Monday itself
  assert.equal(mondayOf('2027-01-03'), '2026-12-28'); // Sunday belongs to the week before
  assert.equal(mondayOf('2027-03-01'), '2027-03-01');
});

test('weekDays gives seven days, Monday to Sunday, over a month end', () => {
  assert.deepEqual(weekDays('2027-03-29'), ['2027-03-29', '2027-03-30', '2027-03-31', '2027-04-01', '2027-04-02', '2027-04-03', '2027-04-04']);
});

test('addDays steps whole days, also over the clock change', () => {
  assert.equal(addDays('2027-03-28', 1), '2027-03-29');
  assert.equal(addDays('2027-01-04', -7), '2026-12-28');
});

test('parseWeek accepts only real dates', () => {
  assert.equal(parseWeek('2027-01-07'), '2027-01-04');
  assert.equal(parseWeek('2027-02-30'), null);
  assert.equal(parseWeek('week'), null);
  assert.equal(parseWeek(undefined), null);
});
