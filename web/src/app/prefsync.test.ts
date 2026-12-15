import { test } from 'node:test';
import assert from 'node:assert/strict';
import { merge3, effective, receive, saved, fresh, type SyncState } from './prefsync.ts';

test('merge3: my changed keys win, the rest is theirs', () => {
  const base = { lefty: false, theme: 'auto', lab: 'g' };
  const mine = { lefty: true, theme: 'auto', lab: 'g' }; // I switched to left-handed
  const theirs = { lefty: false, theme: 'dark', lab: 'g' }; // another device picked dark
  assert.deepEqual(merge3(base, mine, theirs), { lefty: true, theme: 'dark', lab: 'g' });
});

test('merge3: both changed the same key: mine wins', () => {
  assert.deepEqual(merge3({ theme: 'auto' }, { theme: 'light' }, { theme: 'dark' }), { theme: 'light' });
});

test('merge3: deletions and new keys', () => {
  // A key they removed stays removed unless I changed it; a key only I added is kept.
  assert.deepEqual(merge3({ a: 1, b: 2 }, { a: 1, b: 2, c: 3 }, { b: 2 }), { b: 2, c: 3 });
  assert.deepEqual(merge3({ a: 1 }, { a: 5 }, {}), { a: 5 });
  // Unknown keys from a newer client survive an older client's merge.
  assert.deepEqual(merge3({ x: 1 }, { x: 1 }, { x: 1, future: 'y' }), { x: 1, future: 'y' });
});

test('merge3: without a base, theirs wins over mine', () => {
  assert.deepEqual(merge3(null, { a: 1, b: 1 }, { a: 2 }), { a: 2, b: 1 });
});

test('effective: defaults, then account, then device; wrong types ignored', () => {
  const d = { lefty: false, theme: 'auto', stageScale: 1 };
  assert.deepEqual(effective(d, { lefty: true, theme: 'dark', stageScale: 'big', junk: 1 }, { theme: 'light' }),
    { lefty: true, theme: 'light', stageScale: 1 });
  assert.deepEqual(effective(d, { stageScale: null }, {}), d);
});

const st = (o: Partial<SyncState>): SyncState => ({ ...fresh(7), ...o });

test('receive: first contact seeds an empty account with this device', () => {
  const r = receive(fresh(7), { lefty: true }, { rev: 0, settings: {} });
  assert.equal(r.push, true);
  assert.deepEqual(r.account, { lefty: true });
  assert.equal(r.state.dirty, true);
  // Nothing on this device either: nothing to send.
  assert.equal(receive(fresh(7), {}, { rev: 0, settings: {} }).push, false);
});

test('receive: first contact with an account that has settings adopts them', () => {
  const r = receive(fresh(7), { lefty: true, theme: 'light' }, { rev: 4, settings: { theme: 'dark' } });
  assert.equal(r.push, false);
  assert.deepEqual(r.account, { theme: 'dark' });
  assert.deepEqual(r.state, { member: 7, rev: 4, base: { theme: 'dark' }, dirty: false });
});

test('receive: clean device follows the server', () => {
  const r = receive(st({ rev: 2, base: { a: 1 } }), { a: 1 }, { rev: 3, settings: { a: 2 } });
  assert.deepEqual([r.account, r.push, r.state.rev], [{ a: 2 }, false, 3]);
});

test('receive: an older (offline cached) copy is ignored', () => {
  const s = st({ rev: 5, base: { a: 5 }, dirty: true });
  const r = receive(s, { a: 6 }, { rev: 3, settings: { a: 3 } });
  assert.deepEqual([r.account, r.state, r.push], [{ a: 6 }, s, true]);
});

test('receive: offline edits merge with a newer server document (the 409 path)', () => {
  // Edited lefty offline at rev 2; meanwhile another device saved theme as rev 3.
  const s = st({ rev: 2, base: { lefty: false, theme: 'auto' }, dirty: true });
  const r = receive(s, { lefty: true, theme: 'auto' }, { rev: 3, settings: { lefty: false, theme: 'dark' } });
  assert.deepEqual(r.account, { lefty: true, theme: 'dark' });
  assert.equal(r.push, true);
  assert.deepEqual(r.state, { member: 7, rev: 3, base: { lefty: false, theme: 'dark' }, dirty: true });
  // Then the save goes through as rev 4: clean.
  assert.deepEqual(saved(r.state, r.account, r.account, 4), { member: 7, rev: 4, base: r.account, dirty: false });
});

test('receive: a dirty device whose change already arrived needs no save', () => {
  const r = receive(st({ rev: 1, base: { a: 1 }, dirty: true }), { a: 2 }, { rev: 2, settings: { a: 2 } });
  assert.deepEqual([r.push, r.state.dirty], [false, false]);
});

test('saved: a change made while the save was in flight stays dirty', () => {
  const s = saved(st({ rev: 1, base: {}, dirty: true }), { a: 2 }, { a: 1 }, 2);
  assert.deepEqual(s, { member: 7, rev: 2, base: { a: 1 }, dirty: true });
});
