import test from 'node:test';
import assert from 'node:assert/strict';
import { evening, leftOut, notTonight, backTonight, addTonight, suggest, unprepared, type ReserveSong } from './reserve.ts';

const songs: ReserveSong[] = [
  { id: 1, title: 'Zoutwater', status: 'klaar' }, { id: 2, title: 'Avondrood', status: 'klaar' },
  { id: 3, title: 'Kerstnacht', status: 'klaar' }, { id: 4, title: 'Oud zeer', status: 'nietmeer' },
  { id: 5, title: 'Bewaard', status: 'klaar', archived_at: 1 }, { id: 6, title: 'Op de set', status: 'klaar' },
];
const by = new Map(songs.map(s => [s.id, s]));
const song = (id: number) => by.get(id);
const band = [{ song: 1, by: 'Sanne', at: 1 }, { song: 2, by: 'Noor', at: 2 }, { song: 4, at: 3 }, { song: 5, at: 4 }, { song: 6, at: 5 }, { song: 99, at: 6 }];

test('the evening: band list and tonight\'s adds, minus left out, on the set, gone, archived or Niet meer; by title', () => {
  const rows = evening(band, { items: [{ song: 6 }, {}], reserve: { add: [3], skip: [1] } }, song);
  assert.deepEqual(rows.map(r => [r.song, r.only]), [[2, false], [3, true]]);
  assert.equal(rows[0].by, 'Noor', 'who put it there is shown, never a silent vote');
  assert.deepEqual(evening([], { items: [] }, song), [], 'an empty list is empty: nothing is derived in its place');
});

test('left out tonight keeps the band list, and comes back with Terug', () => {
  const set = { items: [{ song: 6 }], reserve: notTonight(undefined, 1) };
  assert.deepEqual(set.reserve, { skip: [1] });
  assert.deepEqual(leftOut(band, set, song), [1]);
  assert.deepEqual(evening(band, set, song).map(r => r.song), [2]);
  assert.deepEqual(backTonight(set.reserve, 1), {});
});

test('a song added for tonight goes again with Niet vanavond; adding a band song left out brings it back', () => {
  const r = addTonight(undefined, 3, false);
  assert.deepEqual(r, { add: [3] });
  assert.deepEqual(notTonight(r, 3), {}, 'an evening add is simply removed');
  assert.deepEqual(addTonight({ skip: [1] }, 1, true), {}, 'a band song left out comes back, not twice');
  assert.deepEqual(addTonight({ add: [3] }, 3, false), { add: [3] });
});

test('Akkoord suggests Klaar songs not played for months, never moves them', () => {
  const all: ReserveSong[] = [...songs, { id: 7, title: 'Nooit', status: 'klaar' }, { id: 8, title: 'Vorige week', status: 'klaar' }, { id: 9, title: 'Leren', status: 'oefenen' }];
  const last = new Map([[3, '2026-02-01'], [8, '2026-12-17'], [2, '2025-01-01']]);
  const got = suggest(all, new Set([2]), new Set([6]), last, '2026-12-24');
  assert.deepEqual(got.map(s => [s.id, s.last]), [[7, null], [1, null], [3, '2026-02-01']]);
  assert.equal(suggest(all, new Set(), new Set(), last, '2026-12-24', 3, 10).some(s => s.id === 8 || s.id === 9 || s.id === 5 || s.id === 4), false);
});

test('a sub night marks the reserve songs an invaller did not prepare, never by guess (M44)', () => {
  const m = unprepared([1, 2, 3], [{ name: 'Vera', songs: [1, 3] }, { name: 'Ruben', songs: [3] }]);
  assert.deepEqual([...m], [[1, ['Ruben']], [2, ['Vera', 'Ruben']]]);
  assert.equal(unprepared([1, 2], []).size, 0, 'no invaller tonight: nothing marked');
});
