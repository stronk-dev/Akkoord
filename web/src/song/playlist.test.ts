import test from 'node:test';
import assert from 'node:assert/strict';
import { playlistPlan, playlistDiff, diffText } from './playlist.ts';

const s = (song: number, track = '') => ({ song, title: 'Liedje ' + song, track });

test('plan keeps list order and lists songs without a track once', () => {
  const p = playlistPlan([s(1, 'aaa'), s(2), s(3, 'bbb'), s(2), s(1, 'aaa')]);
  assert.deepEqual(p.tracks, ['aaa', 'bbb', 'aaa']);
  assert.deepEqual(p.missing.map(m => m.song), [2]);
  assert.deepEqual(playlistPlan([]), { tracks: [], missing: [] });
});

// Golden cases: what the update sheet says before Bijwerken in Spotify.
const golden: [string[], string[], string][] = [
  [['a', 'b', 'c'], ['a', 'b', 'c'], 'geen wijzigingen'],
  [['a', 'b', 'c'], ['a', 'b', 'c', 'd', 'e'], '2 nieuw'],
  [['a', 'b', 'c'], ['a', 'c'], '1 weg'],
  [['a', 'b', 'c'], ['c', 'b', 'a'], 'volgorde aangepast'],
  [['a', 'b', 'c'], ['d', 'c', 'a', 'e'], '2 nieuw, 1 weg, volgorde aangepast'],
  [['a', 'a', 'b'], ['a', 'b'], '1 weg'],
  [['a', 'b'], ['a', 'b', 'a'], '1 nieuw'],
  [[], ['a'], '1 nieuw'],
];
for (const [before, after, want] of golden) {
  test(`diff ${before.join('')} → ${after.join('')}`, () => assert.equal(diffText(playlistDiff(before, after)), want));
}
