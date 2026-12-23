import { test } from 'node:test';
import assert from 'node:assert/strict';
import { NONE, normKey, matches, activeCount, facets, cleanFilters, tempoBucket, lenBucket, toggle, tagMatch, normTag, type Filters } from './songfilter.ts';

const f = (o: Partial<Filters>): Filters => ({ ...NONE, ...o });
const songs = [
  { id: 1, key: 'E', tempo: 128, duration: 221, tags: ['vloervuller', 'jaren 80'] },
  { id: 2, key: 'e minor', tempo: 72, duration: 302, tags: ['rustig'] },
  { id: 3, key: 'E', tempo: 0, duration: 0, tags: [] },
  { id: 4, key: 'F#m', tempo: 140, duration: 175, tags: ['Vloervuller'] },
  { id: 5, key: '', tempo: 100, duration: 240 },
];
const ids = (x: Filters) => songs.filter(s => matches(s, x)).map(s => s.id);

test('keys are normalised to one spelling per key', () => {
  assert.equal(normKey('e'), 'E');
  assert.equal(normKey(' E minor'), 'Em');
  assert.equal(normKey('em'), 'Em');
  assert.equal(normKey('F#m'), 'F#m');
  assert.equal(normKey('Bb'), 'Bb');
  assert.equal(normKey('b♭'), 'Bb');
  assert.equal(normKey('A mineur'), 'Am');
  assert.equal(normKey('C majeur'), 'C');
  assert.equal(normKey(''), '');
  assert.equal(normKey('onbekend'), '');
});

test('labels are trimmed, single-spaced and compared without case', () => {
  assert.equal(normTag('  jaren   80 '), 'jaren 80');
  assert.ok(tagMatch('Vloervuller', 'vloervuller'));
  assert.ok(!tagMatch('vloer', 'vloervuller'));
});

test('tempo and length buckets', () => {
  assert.equal(tempoBucket(0), '');
  assert.equal(tempoBucket(89), 'slow');
  assert.equal(tempoBucket(90), 'mid');
  assert.equal(tempoBucket(119), 'mid');
  assert.equal(tempoBucket(120), 'fast');
  assert.equal(lenBucket(0), '');
  assert.equal(lenBucket(179), 'short');
  assert.equal(lenBucket(180), 'mid');
  assert.equal(lenBucket(300), 'long');
});

test('one facet: OR inside, a song without the fact never matches', () => {
  assert.deepEqual(ids(f({ keys: ['E'] })), [1, 3]);
  assert.deepEqual(ids(f({ keys: ['E', 'Em'] })), [1, 2, 3]);
  assert.deepEqual(ids(f({ tempo: ['fast'] })), [1, 4]);
  assert.deepEqual(ids(f({ tempo: ['slow', 'fast'] })), [1, 2, 4]);
  assert.deepEqual(ids(f({ bpm: [100, 130] })), [1, 5]);
  assert.deepEqual(ids(f({ bpm: [130, 0] })), [4]);
  assert.deepEqual(ids(f({ len: ['long'] })), [2]);
  assert.deepEqual(ids(f({ tags: ['vloervuller'] })), [1, 4]);
});

test('facets combine with AND: up-tempo in E that fills the floor', () => {
  assert.deepEqual(ids(f({ keys: ['E'], tempo: ['fast'], tags: ['vloervuller'] })), [1]);
  assert.deepEqual(ids(f({ keys: ['E'], bpm: [120, 0], tags: ['rustig'] })), []);
  assert.deepEqual(ids(NONE), [1, 2, 3, 4, 5]);
});

test('active count and the facets the panel offers', () => {
  assert.equal(activeCount(NONE), 0);
  assert.equal(activeCount(f({ keys: ['E', 'Em'], bpm: [100, 0], tags: ['x'] })), 4);
  const fx = facets(songs);
  assert.deepEqual(fx.keys, [['E', 2], ['Em', 1], ['F#m', 1]]);
  assert.deepEqual(fx.tags, [['jaren 80', 1], ['rustig', 1], ['vloervuller', 2]]);
  assert.equal(fx.noTempo, 1);
  assert.equal(fx.noLen, 1);
  assert.equal(fx.noKey, 1);
});

test('stored filters are cleaned; unknown values go', () => {
  assert.deepEqual(cleanFilters(null), NONE);
  assert.deepEqual(cleanFilters({ keys: ['e', 3, 'nope'], tags: ['  a '], tempo: ['fast', 'warp'], bpm: [300, 'x'], len: ['long'] }),
    { keys: ['E'], tags: ['a'], tempo: ['fast'], bpm: [300, 0], len: ['long'] });
  assert.deepEqual(cleanFilters({ bpm: [0, 0] }).bpm, null);
});

test('toggle adds and removes one value', () => {
  assert.deepEqual(toggle(['a'], 'b'), ['a', 'b']);
  assert.deepEqual(toggle(['a', 'b'], 'a'), ['b']);
});
