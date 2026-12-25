import test from 'node:test';
import assert from 'node:assert/strict';
import { rehearsalRuns, periodFor, upcomingCoverage, type UpcomingPlan } from './upcoming.ts';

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
    now, stale_days: 42, members: [{id:1, name:'Nora', roles:['bas']}, {id:2, name:'Vera', roles:['bas'], tier:'invaller'}, {id:3, name:'Sem', roles:[]}], // two lids: a band of one counts as covered (E95)
    lineup:[{role:'bas', member:1}], availability:[
      { day, part, member:1, answer:'kan', confirmed_at:now / 1000 - 43 * 86400, weekly:true },
      { day, part:'middag', member:2, answer:'kan', confirmed_at:now / 1000 },
    ],
  };
  const date = upcomingCoverage(plan, day, 2);
  assert.equal(date({ day, part }).expected, false);
  assert.equal(date({ day, part }).coverage.slots[0].state, 'misschien');
  // M22: an old answer given for the date itself still counts.
  assert.equal(upcomingCoverage({ ...plan, availability: plan.availability.map(a => ({ ...a, weekly: false })) }, day, 2)({ day, part }).coverage.slots[0].state, 'speelt');
  const asked = date({ day, part: 'middag', asked:[2] });
  assert.equal(asked.expected, true);
  assert.equal(asked.coverage.green, true);
  assert.equal(asked.coverage.slots[0].by, 2);
  const custom = date({ day, part, lineup:[{role:'drums', member:2}] });
  assert.equal(custom.expected, true);
  assert.deepEqual(custom.coverage.missing, ['drums']);
  assert.equal(date({ day, part, subs:['bas'] }).coverage.green, true);
});

test('only consecutive complete rehearsals fold, leaving exceptions, edits and substitutions visible', () => {
  const day = '2027-03-18', part = 'avond';
  const event = {day, part, weekly_series: 1, rev: 1, state:'bevestigd', kind:'repetitie'};
  const dates = Array.from({length: 6}, (_, i) => ({...event, day: new Date(Date.parse(day)+7*i*86400000).toISOString().slice(0,10)}));
  const plan: UpcomingPlan = {
    now: Date.parse(day), stale_days: 42, members: [{id:1, name:'Nora', roles:['bas']}],
    lineup:[{role:'bas', member:1}], availability:dates.map((e,i) => ({
      day:e.day, part, member:1, answer:'kan', exception:i===2, confirmed_at:Date.parse(day)/1000,
    })),
  };
  const status = upcomingCoverage(plan, day, 1);
  assert.deepEqual(rehearsalRuns(dates,e=>status(e).coverage.green && !status(e).exception).map(g=>g.length), [2,1,3]);
  for (const change of [{rev:2},{lineup_own:true},{asked:[1]},{state:'optie'},{weekly_series:2},{kind:'studio'},{subs:['bas']}]) {
    const edited = dates.map((e,i)=>i===1 ? {...e,...change} : e);
    assert.deepEqual(rehearsalRuns(edited,()=>true).map(g=>g.length), [1,1,4]);
  }
  assert.deepEqual(rehearsalRuns(dates.filter((_,i)=>i!==2),()=>true).map(g=>g.length), [2,3]);
});
