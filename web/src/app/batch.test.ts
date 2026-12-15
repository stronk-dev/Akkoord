import test from 'node:test';
import assert from 'node:assert/strict';
import { batch } from './batch.ts';

for (const size of [1, 10, 100, 500]) test(`bounded reads in order (${size})`, async () => {
  const items = Array.from({ length: size }, (_, i) => i);
  let live = 0, peak = 0;
  const result = await batch(items, async i => {
    peak = Math.max(peak, ++live);
    await new Promise<void>(resolve => setImmediate(resolve));
    --live;
    return i;
  }, () => true);
  assert.deepEqual(result, items);
  assert.equal(peak, Math.min(4, size));
});

test('obsolete view stops scheduling reads and drops its results', async () => {
  let active = true, count = 0;
  const result = await batch(Array(500), async () => {
    count++;
    await Promise.resolve();
    active = false;
  }, () => active);
  assert.equal(result, null);
  assert.equal(count, 4);
});
