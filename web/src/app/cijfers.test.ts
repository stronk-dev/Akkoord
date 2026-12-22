import { test } from 'node:test';
import assert from 'node:assert/strict';
import { followersLine, listensLine } from './cijfers.ts';

test('the follower total in plain Dutch', () => {
  assert.equal(followersLine({ followers: 1 }), '1 volger');
  assert.equal(followersLine({ followers: 0 }), '0 volgers');
  assert.equal(followersLine({ followers: 23 }), '23 volgers');
});

test('people who listened: the label says what it counts, nothing for a viewer without the count (E83)', () => {
  assert.equal(listensLine({}), '');
  assert.equal(listensLine({ listened: 0 }), 'Nog niemand luisterde 30 s of langer');
  assert.equal(listensLine({ listened: 1 }), '1 persoon luisterde 30 s of langer');
  assert.equal(listensLine({ listened: 12 }), '12 mensen luisterden 30 s of langer');
  assert.match(listensLine({ listened: 3, listen_since: new Date(2026, 11, 23, 12).getTime() }), /^3 mensen luisterden 30 s of langer \(geteld vanaf 23 december 2026\)$/);
});
