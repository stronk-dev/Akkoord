import { test } from 'node:test';
import assert from 'node:assert/strict';
import { lessonGrips, lessonFlats } from './lessongrips.ts';
import { instrument } from '../music/instrument.ts';

test('a movable shape moves, an open shape gets the library grip, per instrument', () => {
  const barre = { n: 'F', b: 1, f: [1, 3, 3, 2, 1, 1], g: [1, 3, 4, 2, 1, 1] };
  const openC = { n: 'C', b: 1, f: [-1, 3, 2, 0, 1, 0], g: [0, 3, 2, 0, 1, 0], s: 'Refrein' };
  const ukeC = { n: 'C', b: 1, f: [0, 0, 0, 3], g: [0, 0, 0, 3], i: 'ukulele' };
  const before = instrument().id;
  const out = lessonGrips([barre, openC, ukeC], 'C', 2);
  assert.equal(instrument().id, before, 'the player instrument is restored');
  assert.deepEqual(out.map(g => [g.n, g.i ?? 'guitar', g.s ?? '']), [['G', 'guitar', ''], ['D', 'guitar', 'Refrein'], ['D', 'ukulele', '']]);
  assert.deepEqual(out[0].f, [3, 5, 5, 4, 3, 3]);
  assert.equal(out[1].f.length, 6);
  assert.equal(out[2].f.length, 4);
  assert.deepEqual(lessonGrips([barre], 'C', 0), []);
});

test('spelling follows the lesson key like the server chart', () => {
  assert.equal(lessonFlats('C', 3), true);  // Eb
  assert.equal(lessonFlats('C', 2), false); // D
  assert.equal(lessonFlats('', 3), false);
  assert.equal(lessonGrips([{ n: 'C', b: 1, f: [3, 3, 5, 5, 5, 3], g: [1, 1, 3, 3, 3, 1] }], 'C', 3)[0].n, 'Eb');
});
