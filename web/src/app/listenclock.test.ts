import { test } from 'node:test';
import assert from 'node:assert/strict';
import { listenClock, listenNeed, listenStep, releaseOf } from './listenclock.ts';

const play = (c = listenClock(), from = 0, to = 40, step = 0.25, rate = 1) => {
  for (let t = from; t <= to + 1e-9; t += step * rate) listenStep(c, t, true, rate);
  return c;
};

test('30 seconds, or the whole release when it is shorter (E83)', () => {
  assert.equal(listenNeed(240), 30);
  assert.equal(listenNeed(31), 30);
  assert.equal(listenNeed(20), 19);
  assert.equal(listenNeed(0.5), 1);
  assert.equal(listenNeed(NaN), 30);
  assert.equal(listenNeed(Infinity), 30);
});

test('only forward playback counts: a seek, a pause and preloading add nothing', () => {
  assert.ok(play(listenClock(), 0, 30).heard >= 29.9);
  const seek = listenClock();
  listenStep(seek, 0, true); listenStep(seek, 0.25, true);
  listenStep(seek, 180, true); // dragged ahead
  listenStep(seek, 180.25, true);
  assert.ok(seek.heard < 1, `a seek counted ${seek.heard}`);
  const paused = listenClock();
  listenStep(paused, 0, false); listenStep(paused, 50, false);
  assert.equal(paused.heard, 0);
  const back = play(listenClock(), 0, 10);
  listenStep(back, 2, true); // a jump back starts again from there
  play(back, 2, 10);
  assert.ok(back.heard >= 17.9 && back.heard <= 18.1, `${back.heard}`);
});

test('double speed still needs 30 seconds of the release', () => {
  const c = play(listenClock(), 0, 29, 0.25, 2);
  assert.ok(c.heard < 30);
  play(c, 29, 31, 0.25, 2);
  assert.ok(c.heard >= 30);
});

test('the release an element plays: its URL, or the name on an offline copy', () => {
  assert.equal(releaseOf('https://x.test/api/releases/12/audio'), 12);
  assert.equal(releaseOf('https://x.test/api/releases/12/audio?v=rlow'), 12);
  assert.equal(releaseOf('https://x.test/api/b/de-band/releases/7/audio'), 7);
  assert.equal(releaseOf('https://x.test/api/recordings/12/audio'), 0);
  assert.equal(releaseOf('blob:https://x.test/abc', '5'), 5);
  assert.equal(releaseOf('https://x.test/api/me/opnames/5/audio', '5'), 0);
  assert.equal(releaseOf('https://x.test/media/v.mp4', '', '/api/releases/9/play'), 9);
});
