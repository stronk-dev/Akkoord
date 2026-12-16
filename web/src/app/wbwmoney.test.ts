import { test } from 'node:test';
import assert from 'node:assert/strict';
import { splitWeights, exactLeft, weightText, step, STEPS } from './wbwmoney.ts';

test('splitWeights matches the server: pizza € 48 by 2, 2, 1, 1', () => {
  assert.deepEqual(splitWeights(4800, [4, 4, 2, 2]), [1600, 1600, 800, 800]);
});

test('splitWeights gives remainder cents to the largest fractions, ties to the first', () => {
  assert.deepEqual(splitWeights(1000, [2, 2, 2]), [334, 333, 333]);
  assert.deepEqual(splitWeights(100, [6, 4, 4]), [43, 29, 28]);
  assert.deepEqual(splitWeights(999, [1, 2, 0]), [333, 666, 0]);
  for (const [t, w] of [[4799, [4, 4, 2, 2]], [1, [1, 1, 1]], [123457, [6, 1, 2, 4, 0, 2]]] as const) {
    const s = splitWeights(t, [...w])!;
    assert.equal(s.reduce((a, b) => a + b, 0), t, `${t} adds up`);
  }
});

test('splitWeights refuses what cannot be split', () => {
  assert.equal(splitWeights(100, [0, 0]), null);
  assert.equal(splitWeights(0, [2]), null);
  assert.equal(splitWeights(100, []), null);
});

test('exactLeft says what is still to divide', () => {
  assert.equal(exactLeft(4800, [2000, 1500, 1300]), 0);
  assert.equal(exactLeft(4800, [2000]), 2800);
  assert.equal(exactLeft(4800, [5000]), -200);
});

test('weights read as 0, ½, 1, 2, 3 and step through them', () => {
  assert.deepEqual(STEPS.map(weightText), ['0', '½', '1', '2', '3']);
  assert.equal(step(2, 1), 4);
  assert.equal(step(2, -1), 1);
  assert.equal(step(0, -1), 0);
  assert.equal(step(6, 1), 6);
  assert.equal(step(1, 1), 2);
});
