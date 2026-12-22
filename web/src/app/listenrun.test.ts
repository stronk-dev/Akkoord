import { test } from 'node:test';
import assert from 'node:assert/strict';
import { listenOrder, listenOptions } from './listenrun.ts';

// Four songs: a take only, a take and a track, a track only, neither.
const take = [true, true, false, false], track = [false, true, true, false];

test('listenOrder: takes only leaves Spotify-only songs as gaps', () => {
  assert.deepEqual(listenOrder(take, track, 'takes'), ['take', 'take', '', '']);
});

test('listenOrder: takes first fills a song without a take from Spotify', () => {
  assert.deepEqual(listenOrder(take, track, 'fill'), ['take', 'take', 'spotify', '']);
});

test('listenOrder: Spotify first plays the take where there is no track', () => {
  assert.deepEqual(listenOrder(take, track, 'spotify'), ['take', 'spotify', 'spotify', '']);
});

test('listenOptions: three distinct ways, with what each plays', () => {
  const o = listenOptions(take, track);
  assert.deepEqual(o.map(x => [x.way, x.takes, x.spotify, x.gaps]), [['fill', 2, 1, 1], ['spotify', 1, 2, 1], ['takes', 2, 0, 2]]);
});

test('listenOptions: no Spotify track, nothing to choose (Luisteren plays the takes at once)', () => {
  assert.deepEqual(listenOptions([true, false], [false, false]), []);
});

test('listenOptions: no takes at all, one way: every track through Spotify', () => {
  const o = listenOptions([false, false, false], [true, false, true]);
  assert.deepEqual(o.map(x => [x.way, x.order]), [['fill', ['spotify', '', 'spotify']]]);
});

test('listenOptions: a track only where there is a take too: Spotify first or takes only', () => {
  const o = listenOptions([true, true], [true, false]);
  assert.deepEqual(o.map(x => x.way), ['fill', 'spotify']);
  assert.deepEqual(o[0].order, ['take', 'take']);
});
