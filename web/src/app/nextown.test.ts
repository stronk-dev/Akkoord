import test from 'node:test';
import assert from 'node:assert/strict';
import { nextOwn } from './nextown.ts';

const part = (label: string, instrument: string, ...ids: number[]) => ({ label, instrument, state: 'assigned', players: ids.map(id => ({ id })) });
const body = 'Title: Kade\nTempo: 112\n\n[Intro]\n> Toetsen: orgel\nG C\n\n[Couplet]\n> Toetsen: piano\nG C\n';

test('the Volgende card names the reader\'s own part in the next song, or that they sit it out', () => {
  const parts = [part('Zang', 'zang', 1), part('Toetsen', 'toetsen', 2), part('Bas', 'bas', 3)];
  assert.deepEqual(nextOwn({ me: 2, parts, mine: ['Toetsen'], keys: true, body, sounds: {} }), { part: 'Toetsen', sitOut: false, sound: 'orgel', patch: '', bpm: 112 });
  assert.equal(nextOwn({ me: 4, parts, mine: [], keys: false, body, sounds: {} }).sitOut, true, 'a Bezetting without me: I sit out');
  assert.equal(nextOwn({ me: 4, parts: [], mine: [], keys: false, body, sounds: {} }).sitOut, false, 'no Bezetting: nothing known, nothing said');
  assert.equal(nextOwn({ me: 4, parts: [{ ...part('Gitaar', 'gitaar'), state: 'open' }], mine: [], keys: false, body, sounds: {} }).sitOut, false, 'only open parts: nothing known');
  assert.equal(nextOwn({ me: 4, parts: [part('Bas', 'bas', 3), { ...part('Gitaar', 'gitaar'), players: [{ id: 4, offer: true }] }], mine: [], keys: false, body, sounds: {} }).sitOut, true, 'an offer is not a part yet');
});

test('the first sound: the band\'s first keys cue for a keys player, with their own patch', () => {
  assert.deepEqual(nextOwn({ me: 2, parts: [], mine: [], keys: true, body, sounds: { orgel: 'A12' } }), { part: '', sitOut: false, sound: 'orgel', patch: 'A12', bpm: 112 });
  assert.equal(nextOwn({ me: 1, parts: [], mine: [], keys: false, body, sounds: { orgel: 'A12' } }).sound, '', 'not for who does not play keys');
  assert.equal(nextOwn({ me: 2, parts: [], mine: [], keys: true, body: 'Title: X\n\n[V]\nG\n', sounds: {} }).sound, '', 'no cue: no sound');
  assert.equal(nextOwn({ me: 2, parts: [], mine: [], keys: true, body: 'Title: X\n\n[V]\n> Toetsen:  Warm Pad \nG\n', sounds: { 'warm pad': '7' } }).patch, '7', 'the patch is kept under the band\'s word, case and spacing aside');
});

test('the bpm: the set\'s own tempo first, else the song\'s', () => {
  assert.equal(nextOwn({ me: 1, parts: [], mine: [], keys: false, body, sounds: {}, bpm: 98 }).bpm, 98);
  assert.equal(nextOwn({ me: 1, parts: [], mine: [], keys: false, body: 'Title: X\n\n[V]\nG\n', sounds: {} }).bpm, 0);
});
