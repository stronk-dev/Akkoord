import test from 'node:test';
import assert from 'node:assert/strict';
import { prefix, ready, accepted } from './capture.ts';

const pieces = ['abcd', 'efgh', 'ij'].map((s, i) => ({ off: i * 4, blob: new Blob([s]) }));
const draft = { who: '1.2.3', id: 1, name: '', mime: '', saved: 10, sealed: true };

test('a hole cannot move the tail into the middle or complete a partial recording', async () => {
  assert.equal(await prefix([pieces[0], pieces[2]]).text(), 'abcd');
  assert.equal(prefix([pieces[2]], 4).size, 0);
  assert.equal(prefix([pieces[1], pieces[0]]).size, 0);
  assert.equal(await prefix(pieces.slice(1), 4).text(), 'efghij');
  assert.equal(ready(draft, prefix(pieces.slice(0, 2)).size), false);
  assert.equal(ready({ ...draft, sealed: false }, 10), false);
  assert.equal(ready({ ...draft, saved: 0 }, 0), false);
  assert.ok(ready(draft, prefix(pieces).size));
});

test('partial acknowledgement advances, duplicate and impossible replies do not', () => {
  assert.ok(accepted(4, 4, 6));
  assert.ok(accepted(4, 4, 8));
  for (const n of [0, 4, 5.2, 9, NaN]) assert.equal(accepted(4, 4, n), false);
});
