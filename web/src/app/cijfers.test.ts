import { test } from 'node:test';
import assert from 'node:assert/strict';
import { followersLine } from './cijfers.ts';

test('the follower total in plain Dutch, and nothing about plays', () => {
  assert.equal(followersLine({ followers: 1 }), '1 volger');
  assert.equal(followersLine({ followers: 0 }), '0 volgers');
  assert.equal(followersLine({ followers: 23 }), '23 volgers');
});
