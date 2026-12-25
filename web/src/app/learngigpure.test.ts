import test from 'node:test';
import assert from 'node:assert/strict';
import { learnCandidates, learnPick, gigLists, learnAction } from './learngigpure.ts';

const members = [
  { id: 1, name: 'Sanne', tier: 'lid' }, { id: 2, name: 'Jules', tier: 'lid' }, { id: 3, name: 'Vera', tier: 'invaller' },
  { id: 4, name: 'Joris', tier: 'aanhang' }, { id: 5, name: 'Kees', tier: 'oud-lid' }, { id: 6, name: 'Mila', tier: 'invaller' },
];

test('lids and invallers can get a list, invallers first, never aanhang or oud-lid, not oneself', () => {
  const c = learnCandidates(members, [], 1);
  assert.deepEqual(c.map(x => x.name), ['Vera', 'Mila', 'Jules']);
  assert.deepEqual(learnCandidates([{ id: 1, name: 'Sanne', tier: 'lid' }], [], 1).map(x => x.id), [1]);
});

test('the invaller without a list for this gig is picked first', () => {
  const lists = [{ member: 3, name: 'Vera', event: 9, share: false, total: 40 }];
  const c = learnCandidates(members, lists, 1);
  assert.equal(learnPick(c, 9), 6);
  assert.equal(learnPick(c, 8), 3);
  assert.equal(learnPick(learnCandidates(members.filter(m => m.tier !== 'invaller'), [], 1), 9), 2);
  assert.equal(learnPick([], 9), 0);
});

test('making it is new, an update of this gig, or replaces another date', () => {
  const c = learnCandidates(members, [{ member: 3, name: 'Vera', event: 9, share: false, total: 40 }, { member: 6, name: 'Mila', event: 7, event_day: '2027-01-02', share: true, total: 3, done: 1 }], 1);
  assert.equal(learnAction(c.find(x => x.id === 3), 9), 'update');
  assert.equal(learnAction(c.find(x => x.id === 6), 9), 'replace');
  assert.equal(learnAction(c.find(x => x.id === 2), 9), 'make');
  assert.equal(learnAction(undefined, 9), 'make');
});

test('the gig shows only the lists made for it', () => {
  const l = [{ member: 3, name: 'Vera', event: 9, share: false, total: 40 }, { member: 6, name: 'Mila', event: 7, share: true, total: 3 }, { member: 2, name: 'Jules', share: true, total: 2 }];
  assert.deepEqual(gigLists(l, 9).map(x => x.name), ['Vera']);
});

import { songListRows } from './learngigpure.ts';
test('Op de werklijst van… (M54): mij first, then the other players in band order; aanhang never', () => {
  const rows = songListRows([{ id: 1, name: 'Anna', tier: 'lid' }, { id: 2, name: 'Bas', tier: 'lid', roles: ['Bas'] }, { id: 3, name: 'Fan', tier: 'aanhang' }, { id: 4, name: 'Vera', tier: 'invaller' }], 2, 'Mij');
  assert.deepEqual(rows.map(r => [r.id, r.name]), [[2, 'Mij'], [1, 'Anna'], [4, 'Vera']]);
  assert.equal(rows[0].detail, 'Bas');
  assert.deepEqual(songListRows([{ id: 1, name: 'Anna' }], 9, 'Mij').map(r => r.name), ['Anna']);
});
