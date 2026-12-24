import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeup, MAX, clampVol, snapVol, stepVol, pct, gainOf, volDb, boosts, level, volText, youtubeVol, youtubeOwn } from './volume.ts';

test('clampVol keeps 0..200 % on a 1 % grid, junk is 100 %', () => {
  assert.equal(MAX, 2);
  assert.equal(clampVol(-1), 0); assert.equal(clampVol(3), 2); assert.equal(clampVol(1.234), 1.23);
  assert.equal(clampVol(NaN), 1); assert.equal(clampVol('x'), 1); assert.equal(clampVol(undefined), 1); assert.equal(clampVol(Infinity), 1);
});

test('snapVol snaps to 100 % within 3 %, nowhere else', () => {
  assert.equal(snapVol(0.97), 1); assert.equal(snapVol(1.03), 1); assert.equal(snapVol(1.04), 1.04); assert.equal(snapVol(0.96), 0.96);
  assert.equal(snapVol(5), 2); assert.equal(snapVol(-2), 0);
});

test('stepVol: 5 % steps on the grid, off-grid values go to the next grid point, clamped', () => {
  assert.equal(stepVol(1, 1), 1.05); assert.equal(stepVol(1, -1), 0.95);
  assert.equal(stepVol(0.37, 1), 0.4); assert.equal(stepVol(0.37, -1), 0.35);
  assert.equal(stepVol(2, 1), 2); assert.equal(stepVol(0, -1), 0); assert.equal(stepVol(1.95, 1), 2);
  let v = 0; for (let i = 0; i < 20; i++) v = stepVol(v, 1);
  assert.equal(v, 1, 'twenty steps from silence is 100 %');
});

test('gain, dB and the limiter', () => {
  assert.equal(pct(1.5), 150); assert.equal(gainOf(1.5, false), 1.5); assert.equal(gainOf(1.5, true), 0);
  assert.ok(Math.abs(volDb(2) - 6.0206) < 1e-3, '200 % is +6 dB'); assert.equal(volDb(1), 0); assert.equal(volDb(0), -Infinity);
  assert.equal(boosts(1, false), false); assert.equal(boosts(0.5, false), false); assert.equal(boosts(1.05, false), true); assert.equal(boosts(2, true), false);
});

test('level, text and YouTube', () => {
  assert.equal(level(1, true), 'off'); assert.equal(level(0, false), 'off'); assert.equal(level(0.3, false), 'low'); assert.equal(level(1, false), 'mid'); assert.equal(level(1.4, false), 'high');
  assert.equal(volText(1, false), '100 %'); assert.equal(volText(1.2, false), '120 % (+1,6 dB)'); assert.equal(volText(0.5, false), '50 % (−6,0 dB)');
  assert.equal(volText(0.8, true), 'Uit (80 %)'); assert.equal(volText(0, false), '0 % (stil)');
  assert.deepEqual(youtubeVol(1.6, false), { volume: 100, mute: false }, 'YouTube cannot boost: capped');
  assert.deepEqual(youtubeVol(0.42, false), { volume: 42, mute: false });
  assert.deepEqual(youtubeVol(0.8, true), { volume: 80, mute: true });
  assert.deepEqual(youtubeVol(0, false), { volume: 0, mute: true });
  // W65: a change in YouTube's own control, back into the listening volume.
  assert.deepEqual(youtubeOwn(30, false, 1), { volume: 0.3, mute: false });
  assert.deepEqual(youtubeOwn(30, true, 1), { volume: 0.3, mute: true });
  assert.deepEqual(youtubeOwn(100, true, 1.5), { volume: 1.5, mute: true }, 'a boost YouTube shows as 100 stays');
  assert.deepEqual(youtubeOwn(100, false, 0.4), { volume: 1, mute: false });
  assert.deepEqual(youtubeOwn(130, false, 1), { volume: 1, mute: false }, 'clamped to 0..100');
});

test('makeup: the compressor\'s automatic gain, divided out of the boost', () => {
  assert.ok(Math.abs(makeup(-1, 20) - Math.pow(10, 0.95 * 0.6 / 20)) < 1e-12);
  assert.ok(Math.abs(makeup(0, 20) - 1) < 1e-12, 'a threshold at full scale adds nothing');
  assert.ok(makeup() > 1.06 && makeup() < 1.07, 'about +0,57 dB at -1 dB, ratio 20');
});
