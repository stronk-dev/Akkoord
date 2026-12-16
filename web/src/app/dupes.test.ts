import { test } from 'node:test';
import assert from 'node:assert/strict';
import { norm, dupeGroups, dupeKey } from './dupes.ts';

test('normalising ignores case, accents, punctuation and spacing', () => {
  assert.equal(norm('Maybe in Time'), 'maybe in time');
  assert.equal(norm('  Maybe In  Time! '), 'maybe in time');
  assert.equal(norm('Maybe-in-Time (?)'), 'maybe in time');
  assert.equal(norm('Café Olé'), 'cafe ole');
  assert.equal(norm('Rock & Roll'), 'rock en roll');
  assert.equal(norm(''), '');
  assert.notEqual(norm('Maybe in Time'), norm('Maybe in Times'));
});

test('two Maybe in Time by Penelope Road are one group by title and artist', () => {
  const g = dupeGroups([
    { id: 7, title: 'Maybe in Time', artist: 'Penelope Road' },
    { id: 3, title: 'maybe in time!', artist: 'penelope road' },
    { id: 4, title: 'Iets anders', artist: 'Penelope Road' },
  ]);
  assert.deepEqual(g, [{ ids: [3, 7], title: 'Maybe in Time', how: 'title+artist' }]);
});

test('an unknown artist still counts as the same; different artists only by title', () => {
  assert.equal(dupeGroups([{ id: 1, title: 'Zomer', artist: '' }, { id: 2, title: 'ZOMER', artist: 'De Band' }])[0].how, 'title+artist');
  const g = dupeGroups([{ id: 1, title: 'Hallelujah', artist: 'Leonard Cohen' }, { id: 2, title: 'Hallelujah', artist: 'Jeff Buckley' }]);
  assert.equal(g[0].how, 'title');
  // Title and artist first, then title only.
  const all = dupeGroups([{ id: 1, title: 'B', artist: 'x' }, { id: 2, title: 'b', artist: 'y' }, { id: 3, title: 'A', artist: 'z' }, { id: 4, title: 'a', artist: 'z' }]);
  assert.deepEqual(all.map(x => x.how), ['title+artist', 'title']);
});

test('untitled songs never group, nor does a song alone', () => {
  assert.deepEqual(dupeGroups([{ id: 1, title: '', artist: '' }, { id: 2, title: ' ', artist: '' }, { id: 3, title: 'Een', artist: '' }]), []);
});

test('a dismissal key does not depend on order', () => {
  assert.equal(dupeKey([9, 2]), dupeKey([2, 9]));
});
