import test from 'node:test';
import assert from 'node:assert/strict';
import { periodFor, upcomingCoverage, type UpcomingPlan } from './upcoming.ts';

test('calendar weeks end on Sunday even across a year change and daylight saving time', () => {
  const today = '2026-12-27';
  assert.deepEqual([today, '2026-12-28', '2027-01-03', '2027-01-04', '2027-02-01'].map(day => periodFor(day, today)),
    ['this', 'next', 'next', '2027-01', '2027-02']);
  assert.equal(periodFor('2027-03-29', '2027-03-28'), 'next');
});

test('upcoming dates follow the day sheet for stale answers, overrides and invited stand-ins', () => {
  const day = '2027-01-04', part = 'avond';
  const now = Date.parse(day);
  const plan: UpcomingPlan = {
    now, stale_days: 42, members: [{id:1, name:'Nora', roles:['bas']}, {id:2, name:'Vera', roles:['bas'], tier:'invaller'}],
    lineup:[{role:'bas', member:1}], availability:[
      { day, part, member:1, answer:'kan', confirmed_at:now / 1000 - 43 * 86400 },
      { day, part:'middag', member:2, answer:'kan', confirmed_at:now / 1000 },
    ],
  };
  const date = upcomingCoverage(plan, day, 2);
  assert.equal(date({ day, part }).expected, false);
  assert.equal(date({ day, part }).coverage.slots[0].state, 'misschien');
  const asked = date({ day, part: 'middag', asked:[2] });
  assert.equal(asked.expected, true);
  assert.equal(asked.coverage.green, true);
  assert.equal(asked.coverage.slots[0].by, 2);
  const custom = date({ day, part, lineup:[{role:'drums', member:2}] });
  assert.equal(custom.expected, true);
  assert.deepEqual(custom.coverage.missing, ['drums']);
  assert.equal(date({ day, part, subs:['bas'] }).coverage.green, true);
});
