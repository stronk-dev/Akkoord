import { test } from 'node:test';
import assert from 'node:assert/strict';
import { transposeSource, STATUSES, statusLabel, statusFromText } from './edit.ts';
import { parseSong } from './parse.ts';

test('the song status round-trips independently of the visible rehearsal label', () => {
  for (const [id] of STATUSES) assert.equal(statusFromText(statusLabel(id)), id);
  assert.equal(statusLabel('oefenen'), 'Oefenen');
  assert.equal(statusFromText('Instuderen'), 'oefenen');
});

test('transposes chords and key, keeps lyrics and alignment', () => {
  const src = 'Title: T\nKey: C\n\n[V]\nC        G/B      Am\nZomerregen, zomerregen\nla C la\n';
  const out = transposeSource(src, 3);
  assert.equal(out, 'Title: T\nKey: Eb\n\n[V]\nEb       Bb/D     Cm\nZomerregen, zomerregen\nla C la\n');
});

test('round trip up and down restores chords', () => {
  const src = '[V]\nAm7   D7   Gmaj7\nla la la\n';
  assert.equal(transposeSource(transposeSource(src, 5), -5), src);
});

test('keeps CRLF', () => {
  assert.equal(transposeSource('[V]\r\nC\r\n', 2), '[V]\r\nD\r\n');
});

test('result still parses to the same structure', () => {
  const src = '[V]\nC    F\nla la\n| C | G |\n';
  const a = parseSong(src), b = parseSong(transposeSource(src, 1));
  assert.deepEqual(a.sections[0].lines.map(l => l.kind), b.sections[0].lines.map(l => l.kind));
});

test('a chord that grows keeps the next one on its syllable', () => {
  // Before: transposeLine pushed C# right, onto the space after "I" -> "cry" lost its chord.
  const src = 'Key: E\n\n[V]\nG C\nI cry\nG C\n';
  const out = transposeSource(src, 1);
  assert.equal(out, 'Key: F\n\n[V]\nAb Db\nI  cry\nAb Db\n', 'lyric widened between the words');
  const up = transposeSource('Key: A\n\n[V]\nG C\nI cry\n', 1);
  assert.equal(up, 'Key: Bb\n\n[V]\nAb Db\nI  cry\n');
  // Back down: chords on the same syllables again, the extra space stays.
  assert.equal(transposeSource(up, -1), 'Key: A\n\n[V]\nG  C\nI  cry\n');
});

test('view transposition may split a word with view-only fill', () => {
  const v = transposeSource('[V]\nG B\nHa-lo\n', 1, [], { fill: '~' });
  assert.equal(v, '[V]\nAb C\nHa~-lo\n');
  // Saved text never splits a word: the chord slides instead.
  assert.equal(transposeSource('[V]\nG B\nHa-lo\n', 1), '[V]\nAb C\nHa-lo\n');
});
