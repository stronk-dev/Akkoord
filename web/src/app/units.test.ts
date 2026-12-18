import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bytes, freeOnDisk, leftInBudget } from './units.ts';

test('decimal units with a Dutch comma, one decimal below 10', () => {
  assert.equal(bytes(412e9), '412 GB');
  assert.equal(bytes(4.94e12), '4,9 TB');
  assert.equal(bytes(41e12), '41 TB');
  assert.equal(bytes(6.1e9), '6,1 GB');
  assert.equal(bytes(2 ** 40), '1,1 TB');
  assert.equal(bytes(16044), '16 kB');
  assert.equal(bytes(512), '512 B');
  assert.equal(bytes(0), '0 B');
  assert.equal(bytes(NaN), '0 B');
});

test('free space always says which measure it is', () => {
  assert.equal(freeOnDisk(41e12), '41 TB vrij op schijf');
  assert.equal(leftInBudget(54e9), '54 GB nog binnen budget');
});
