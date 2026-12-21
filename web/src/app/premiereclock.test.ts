import test from 'node:test';
import assert from 'node:assert/strict';
import { premiereAt, serverOffset } from './premiereclock.ts';

test('different clocks and round trips arrive at the same spot', () => {
  const start = 1_800_000_000_000;
  const a = serverOffset(100, 160, start + 130);
  const b = serverOffset(7640, 7800, start + 720);
  const expected = { phase: 'live', seconds: 8.25 };
  assert.deepEqual(premiereAt(start, start + 10000, 8250 + a), expected);
  assert.deepEqual(premiereAt(start, start + 10000, 15250 + b), expected);
});

test('a clock never grants access before promotion or beyond the last sample', () => {
  assert.deepEqual(premiereAt(5000, 0, 4999), { phase:'early', seconds:1 });
  assert.equal(premiereAt(5000, 0, 5010).phase, 'waiting');
  assert.deepEqual(premiereAt(5000, 6000, 5000), {phase:'live', seconds:0});
  assert.equal(premiereAt(5000, 6000, 5999).phase, 'live');
  assert.equal(premiereAt(5000, 6000, 6000).phase, 'ended');
});
