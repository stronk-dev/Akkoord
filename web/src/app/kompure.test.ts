import test from 'node:test';
import assert from 'node:assert/strict';
import { begunAt, mayRemind } from './kompure.ts';

const gig = { id: 7, day: '2027-03-12', part: 'avond', start: '21:00', state: 'bevestigd' };
const base = { manage: true, today: '2027-03-10', clock: '12:00', firstLive: 7, othersOpen: 2 };

test('a date has begun from its start, else its day part', () => {
  assert.equal(begunAt(gig, '2027-03-12', '20:59'), false);
  assert.equal(begunAt(gig, '2027-03-12', '21:00'), true);
  assert.equal(begunAt(gig, '2027-03-11', '23:00'), false);
  assert.equal(begunAt({ day: '2027-03-12', part: 'middag' }, '2027-03-12', '14:00'), true);
  assert.equal(begunAt({ day: '2027-03-12', part: 'avond' }, '2027-03-12', '19:59'), false);
});

test('Herinner is for whoever manages a coming date that still waits for somebody else', () => {
  assert.equal(mayRemind(gig, base), true);
  assert.equal(mayRemind(gig, { ...base, manage: false }), false);
  assert.equal(mayRemind(gig, { ...base, othersOpen: 0 }), false);
  assert.equal(mayRemind({ ...gig, state: 'geschrapt' }, base), false);
  assert.equal(mayRemind(gig, { ...base, today: '2027-03-13' }), false);
  assert.equal(mayRemind(gig, { ...base, today: '2027-03-12', clock: '21:30' }), false);
  assert.equal(mayRemind(gig, { ...base, today: '2027-03-12', clock: '18:00' }), true);
  // A second appointment on the same day part: the question belongs to the first.
  assert.equal(mayRemind(gig, { ...base, firstLive: 6 }), false);
  assert.equal(mayRemind({ ...gig, state: 'voorstel' }, base), true);
});
