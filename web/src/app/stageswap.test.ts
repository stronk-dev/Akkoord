import test from 'node:test';
import assert from 'node:assert/strict';
import { applyOp, keySteps, suggestions, findSongs } from './stageswap.ts';

type It = { song?: number; break?: boolean; join?: boolean; medley?: string; transpose?: number; capo?: number; note?: string };
const ids = (xs: It[] | null) => xs?.map(x => (x.break ? 'P' : String(x.song)) + (x.join ? '+' : '') + (x.medley ? '=' + x.medley : ''));

test('swap: the new song takes the next song\'s place, without its gig key, capo or note', () => {
  const items: It[] = [{ song: 1 }, { song: 2, transpose: 2, capo: 3, note: 'langzaam' }, { break: true }, { song: 3 }];
  const out = applyOp(items, 1, { kind: 'swap', song: 9 })!;
  assert.deepEqual(ids(out), ['1', '9', 'P', '3']);
  assert.deepEqual(out[1], { song: 9 });
  assert.equal(applyOp(items, 2, { kind: 'swap', song: 9 }), null, 'a break is never swapped');
  assert.equal(applyOp(items, 1, { kind: 'swap', song: 2 }), null, 'the same song changes nothing');
});

test('swap inside a medley keeps the medley\'s shape and name', () => {
  const items: It[] = [{ song: 1 }, { song: 2, medley: 'Hollands' }, { song: 3, join: true }, { song: 4 }];
  assert.deepEqual(ids(applyOp(items, 1, { kind: 'swap', song: 9 })), ['1', '9=Hollands', '3+', '4']);
  assert.deepEqual(ids(applyOp(items, 2, { kind: 'swap', song: 9 })), ['1', '2=Hollands', '9+', '4']);
});

test('later: the next slot moves one slot on (a medley whole, past a break too); inside a medley one place', () => {
  const items: It[] = [{ song: 1 }, { song: 2 }, { song: 3 }, { break: true }, { song: 4 }];
  assert.deepEqual(ids(applyOp(items, 1, { kind: 'later' })), ['1', '3', '2', 'P', '4']);
  assert.deepEqual(ids(applyOp(items, 2, { kind: 'later' })), ['1', '2', 'P', '3', '4']);
  assert.equal(applyOp(items, 4, { kind: 'later' }), null, 'the last song cannot go later');
  const med: It[] = [{ song: 1 }, { song: 2 }, { song: 3, join: true }, { song: 4 }];
  assert.deepEqual(ids(applyOp(med, 1, { kind: 'later' })), ['1', '4', '2', '3+']);
  assert.equal(applyOp(med, 2, { kind: 'later' }), null, 'the last song of a medley stays inside it');
});

test('keys apart on the circle of fifths, a minor key with its relative major', () => {
  assert.equal(keySteps('G', 'G'), 0);
  assert.equal(keySteps('G', 'D'), 1);
  assert.equal(keySteps('Em', 'G'), 0);
  assert.equal(keySteps('C', 'F#'), 6);
  assert.equal(keySteps('Bb', 'E'), 6);
  assert.equal(keySteps('', 'G'), null);
});

test('suggestions: near the next song\'s key and tempo, ready first, never on the set or retired', () => {
  const all = [
    { id: 1, title: 'Al in de set', key: 'D', tempo: 104, status: 'klaar' },
    { id: 2, title: 'Zelfde toon', key: 'D', tempo: 100, status: 'klaar' },
    { id: 3, title: 'Kwint', key: 'A', tempo: 104, status: 'klaar' },
    { id: 4, title: 'Ver weg', key: 'Ab', tempo: 104, status: 'klaar' },
    { id: 5, title: 'Oefenen', key: 'D', tempo: 104, status: 'oefenen' },
    { id: 6, title: 'Niet meer', key: 'D', tempo: 104, status: 'nietmeer' },
    { id: 7, title: 'Zonder toon', tempo: 104, status: 'klaar' },
    { id: 8, title: 'Uitzoeken', key: 'D', tempo: 104, status: 'uitzoeken' },
    { id: 9, title: 'Snel in D', key: 'D', tempo: 180, status: 'klaar' },
  ];
  assert.deepEqual(suggestions(all, { key: 'D', tempo: 104 }, new Set([1])).map(c => c.id), [2, 3, 9, 5]);
  assert.deepEqual(suggestions(all, {}, new Set()).length, 4, 'with nothing known still four');
});

test('find: every word in title or artist, not on the set, not retired', () => {
  const all = [{ id: 1, title: 'Nachtbus', artist: 'Kade', status: 'klaar' }, { id: 2, title: 'Nacht', status: 'nietmeer' }, { id: 3, title: 'Café', status: 'oefenen' }];
  assert.deepEqual(findSongs(all, 'nacht', new Set()).map(c => c.id), [1]);
  assert.deepEqual(findSongs(all, 'cafe', new Set()).map(c => c.id), [3]);
  assert.deepEqual(findSongs(all, 'nacht kade', new Set([1])).map(c => c.id), []);
  assert.deepEqual(findSongs(all, ' ', new Set()), []);
});

test('insert (W74): a song from Achter de hand goes in before the next song, never inside a medley; at the end it is last', () => {
  const items: It[] = [{ song: 1 }, { song: 2, medley: 'M' }, { song: 3, join: true }, { song: 4 }];
  assert.deepEqual(ids(applyOp(items, 1, { kind: 'insert', song: 9 })), ['1', '9', '2=M', '3+', '4']);
  assert.deepEqual(ids(applyOp(items, 2, { kind: 'insert', song: 9 })), ['1', '2=M', '3+', '9', '4'], 'not between the songs of a medley');
  assert.deepEqual(ids(applyOp(items, 4, { kind: 'insert', song: 9 })), ['1', '2=M', '3+', '4', '9']);
});

test('suggestions put the evening\'s Achter de hand songs first (W74)', () => {
  const all = [{ id: 1, title: 'A', key: 'G', tempo: 120, status: 'klaar' }, { id: 2, title: 'B', key: 'Eb', tempo: 70, status: 'klaar' }];
  assert.deepEqual(suggestions(all, { key: 'G', tempo: 120 }, new Set()).map(c => c.id), [1, 2]);
  assert.deepEqual(suggestions(all, { key: 'G', tempo: 120 }, new Set(), 4, new Set([2])).map(c => c.id), [2, 1]);
});
