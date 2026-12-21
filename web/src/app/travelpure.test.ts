import { test } from 'node:test';
import assert from 'node:assert/strict';
import { saveOrder, travelLifetime, usable } from './travelpure.ts';
const copy = {id: 4, version: '2.1.4', account: 5, saved: 100, kept: 1000};
test('offline copy belongs to one account and expires even after successful checks', () => {
  const valid = new Map([[4, copy.version]]);
  assert.ok(usable(copy, 5, 1000));
  assert.ok(!usable(copy, 6, 1000));
  assert.ok(!usable(copy, 5, 999));
  assert.ok(usable(copy, 5, 999 + travelLifetime,valid));
  assert.ok(!usable(copy, 5, 1000 + travelLifetime,valid));
});
test('recuts, withdrawals and removed saves revoke the cached audio', () => {
  assert.ok(!usable(copy, 5, 1001, new Map()));
  assert.ok(!usable(copy, 5, 1001, new Map([[4,'2.2.4']])));
  assert.ok(!usable(copy, 5, 1001, new Map([[4,'2.1.5']])));
});
test('saved releases follow the feed cursor even with identical timestamps', () => {
  const rows = [copy,{...copy,id:5},{...copy,id:6,saved:99}];
  assert.deepEqual(rows.sort(saveOrder).map(x=>x.id), [5,4,6]);
});
