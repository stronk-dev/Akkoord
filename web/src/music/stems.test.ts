import { test } from 'node:test';
import assert from 'node:assert/strict';
import { correct, stemGains, loopJump, SOFT, HARD, NUDGE } from './stems.ts';

test('stem sync clock: followers within the soft window are left alone', () => {
  assert.deepEqual(correct(10, 10, 1), { seek: null, rate: 1 });
  assert.deepEqual(correct(10, 10 + SOFT * 0.9, 0.75), { seek: null, rate: 0.75 });
});

test('stem sync clock: small drift is caught up by nudging the rate', () => {
  const ahead = correct(10, 10.1, 1), behind = correct(10, 9.9, 1);
  assert.equal(ahead.seek, null); assert.equal(behind.seek, null);
  assert.ok(ahead.rate < 1 && ahead.rate >= 1 - NUDGE, 'ahead: slower');
  assert.ok(behind.rate > 1 && behind.rate <= 1 + NUDGE, 'behind: faster');
  // The nudge is relative to the practice rate (slow-down applies to all stems).
  const slow = correct(10, 10.1, 0.5);
  assert.ok(Math.abs(slow.rate - 0.5 * ahead.rate) < 1e-9);
  // Simulate: a follower 0.2 s ahead converges without ever seeking.
  let m = 0, f = 0.2;
  for (let i = 0; i < 100; i++) { const c = correct(m, f, 1); assert.equal(c.seek, null); m += 0.2; f += 0.2 * c.rate }
  assert.ok(Math.abs(f - m) <= SOFT + 1e-9, `converged: ${f - m}`);
});

test('stem sync clock: large drift (a seek, a stall) jumps to the master', () => {
  assert.deepEqual(correct(30, 30 + HARD + 0.01, 1), { seek: 30, rate: 1 });
  assert.deepEqual(correct(30, 2, 0.8), { seek: 30, rate: 0.8 });
});

test('mixer: mute, solo and volume give the gains', () => {
  const s = (label: string, o: Partial<{ mute: boolean; solo: boolean; vol: number }> = {}) => ({ label, mute: false, solo: false, vol: 1, ...o });
  assert.deepEqual(stemGains([s('Bas'), s('Drums', { vol: 0.5 }), s('Zang')]), [1, 0.5, 1]);
  assert.deepEqual(stemGains([s('Bas', { mute: true }), s('Drums'), s('Zang')]), [0, 1, 1]);
  assert.deepEqual(stemGains([s('Bas', { solo: true }), s('Drums'), s('Zang', { solo: true, vol: 0.3 })]), [1, 0, 0.3]);
  assert.deepEqual(stemGains([s('Bas', { solo: true, mute: true }), s('Drums')]), [0, 0]);
  assert.deepEqual(stemGains([s('Bas', { vol: 3 }), s('Drums', { vol: -1 })]), [1, 0]);
});

test('loop: jump back at the end, and when far before the start', () => {
  const l = { a: 10, b: 20 };
  assert.equal(loopJump(l, 15), null);
  assert.equal(loopJump(l, 20), 10);
  assert.equal(loopJump(l, 25), 10);
  assert.equal(loopJump(l, 9.5), null); // a count-in or a tiny seek before it
  assert.equal(loopJump(l, 3), 10);
  assert.equal(loopJump(null, 3), null);
  assert.equal(loopJump({ a: 5, b: 5 }, 9), null);
});
