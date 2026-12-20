import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { keySignature, parseKey, keyLabel } from './keysig.ts';

const KEYS = ['C', 'G', 'D', 'A', 'E', 'B', 'F#', 'C#', 'F', 'Bb', 'Eb', 'Ab', 'Db', 'Gb', 'Cb',
  'Am', 'Em', 'Bm', 'F#m', 'C#m', 'G#m', 'D#m', 'A#m', 'Dm', 'Gm', 'Cm', 'Fm', 'Bbm', 'Ebm', 'Abm',
  'G#', 'D#', 'A#', 'E#', 'Fb', 'B#', 'Dbm', 'Gbm', 'Cbm', 'E#m'];

test('golden key signatures: every key, its accidentals and staff steps', () => {
  const got = KEYS.map(k => { const s = keySignature(k)!; return `${k.padEnd(4)} ${String(s.count).padStart(2)}  ${s.accidentals.join(' ') || '-'}  [${s.steps.join(',')}]  ${s.words}` }).join('\n') + '\n';
  const gf = 'testdata/keysig/keys.golden.txt';
  if (process.env.UPDATE || !existsSync(gf)) writeFileSync(gf, got);
  assert.equal(got, readFileSync(gf, 'utf8'), 'differs from golden (UPDATE=1 to accept)');
});

test('the circle: majors and their relative minors share a signature', () => {
  for (const [maj, min] of [['C', 'Am'], ['G', 'Em'], ['D', 'Bm'], ['Bb', 'Gm'], ['Eb', 'Cm'], ['F#', 'D#m'], ['Gb', 'Ebm']])
    assert.equal(keySignature(maj)!.count, keySignature(min)!.count, `${maj} / ${min}`);
  assert.deepEqual(keySignature('Bm')!.accidentals, ['F♯', 'C♯']);
  assert.deepEqual(keySignature('Bb')!.accidentals, ['B♭', 'E♭']);
  assert.deepEqual(keySignature('C')!.accidentals, []);
});

test('spellings off the circle take the twin with fewer accidentals', () => {
  assert.equal(keySignature('G#')!.count, -4, 'G♯ major is written as A♭');
  assert.equal(keySignature('D#')!.count, -3);
  assert.equal(keySignature('Dbm')!.count, 4, 'D♭ minor is written as C♯ minor');
  assert.equal(keySignature('Gb')!.count, -6, 'six either way: the spelling decides');
  assert.equal(keySignature('F#')!.count, 6);
});

test('names: symbols, words, and what is not a key', () => {
  assert.deepEqual(parseKey('F♯m'), { root: 'F#', minor: true });
  assert.deepEqual(parseKey('a mineur'), { root: 'A', minor: true });
  assert.deepEqual(parseKey('E♭ major'), { root: 'Eb', minor: false });
  assert.deepEqual(parseKey('Cmaj'), { root: 'C', minor: false });
  assert.equal(keySignature('B♭m')!.words, '5 mollen');
  assert.equal(keySignature('E')!.words, '4 kruisen');
  assert.equal(keySignature('G')!.words, '1 kruis');
  assert.equal(keySignature('F')!.words, '1 mol');
  assert.equal(keySignature('C')!.words, 'geen voortekens');
  for (const bad of ['', 'H', 'snel', 'C7sus', '120']) assert.equal(keySignature(bad), null, bad);
  assert.equal(keyLabel('F#m'), 'F♯m');
  assert.equal(keyLabel('Bb'), 'B♭');
});
