import test from 'node:test';
import assert from 'node:assert/strict';
import { chordSign, openChords } from './akkoorden.ts';
import type { Thread, Decision } from './threads.ts';

const day = 86400000, now = 100 * day;
const item = (id: number, patch: Partial<Thread> = {}): Thread => ({
  id, kind: 'add', title: 'Regen', creator: 'A', created_by: 1, created_at: 1, last_at: now, messages: 0, unread: 0, ...patch,
});
const decision = (deadline: number): Decision => ({ state:'pending', muted:false, target:{song:3}, deadline,
  names:{}, after:{key:'', label:'Zang', instrument:'zang', players:[], state:'open'} });

test('my missing votes come before answered ones, then the earliest deadline', () => {
  const vote = { member: 2, name: 'B', choice: 'neutraal' as const };
  const threads = [item(1), item(2, {decision: decision(now + 2 * day)}),
    item(3, {decision: decision(now + 1), votes: [vote]}), item(4, {decision: decision(now + day)})];
  const { open } = openChords(threads, 2, now);
  assert.deepEqual(open.map(c => c.thread.id), [4,2,1,3]);
  assert.match(chordSign(open[0]), /accent-text/);
  assert.doesNotMatch(chordSign(open[3]), /accent-text/);
  assert.equal(openChords([threads[2]], 1, now).open[0].waiting, true);
});

test('ordinary topics, muted decisions and expired results do not reappear', () => {
  const {open, recent} = openChords([item(1, {kind:'topic'}), item(2, {decision:{...decision(now), muted:true}}),
    item(3, {closed_at: now - 14 * day - 1, outcome:'applied'})], 1, now);
  assert.deepEqual([open,recent],[[],[]]);
});

test('the decision timestamp takes precedence over new replies', () => {
  const {recent} = openChords([item(1, {closed_at:now - 14 * day}), item(2, {closed_at:now - 2 * day, outcome:'applied', result:'aangenomen'}),
    item(3, {decision:{...decision(now), decided_at: now - 15*day, state:'applied'}}),
    item(4, {decision:{...decision(now), decided_at: now - day, state:'blocked'}})], 2, now);
  assert.deepEqual(recent.map(c => [c.thread.id, c.status]), [[4,'no'], [2,'yes'], [1,'no']]);
  assert.match(chordSign(recent[1]), /ellipse/);
  assert.doesNotMatch(chordSign(recent[0]), /ellipse/);
});

test('silence counts nothing: a song proposal whose standing turned still asks who has not voted', () => {
  const {open, recent} = openChords([item(1, {result:'aangenomen', votes:[{member:2,name:'B',choice:'ja'}]}),
    item(2, {result:'verworpen', votes:[{member:2,name:'B',choice:'nee'}]})], 1, now);
  assert.deepEqual(open.map(c => [c.thread.id, c.waiting]), [[1,true],[2,true]]);
  assert.deepEqual(recent, []);
  assert.equal(openChords([item(1, {result:'aangenomen', votes:[{member:2,name:'B',choice:'ja'}]})], 2, now).open[0].waiting, false);
});

test('an expired or ineligible vote is not requested', () => {
  const {open} = openChords([item(1, {decision:decision(now)}),item(2, {waiting:[{member:1,name:'A'}]})], 2, now);
  assert.ok(open.every(c => !c.waiting));
});
