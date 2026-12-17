import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseChord, isChordLine, transposeChord, transposeLine, transposeKey, prefersFlats, fmtSteps } from './chord.ts';

test('parses common chord symbols', () => {
  for (const s of ['C', 'Am', 'F#m7b5', 'Abmaj7', 'C/G', 'Dsus4', 'Bdim', 'Gaug', 'E7#9', 'Cadd9', 'A-7', 'BbΔ7', 'Bø', 'C°7', 'G6/9', '(Am)', 'Bm7/F#', 'C7(b9)'])
    assert.ok(parseChord(s), s);
});

test('rejects ordinary words', () => {
  for (const s of ['And', 'Be', 'Bad', 'Can', 'Day', 'Every', 'Go', 'Ah', 'Ado', 'Cool', 'Em-hmm'])
    assert.equal(parseChord(s), null, s);
});

test('classifies chord lines', () => {
  assert.ok(isChordLine('Am7          D7'));
  assert.ok(isChordLine('A B / C#m'));
  assert.ok(isChordLine('| G  | D/F# | Em  | C  |  x2'));
  assert.ok(isChordLine('Csus4   Bdim   Gaug'), 'old classifier missed these');
  assert.ok(isChordLine('N.C.   E'));
  assert.ok(isChordLine('    Am*     F*        Am*     F*'), 'tab footnote stars');
  assert.ok(isChordLine('Bm, E, G, Bm x 2'), 'comma lists and "x 2"');
  assert.ok(isChordLine('Am  F  (mute)  C'), 'one remark among chords');
  assert.ok(!isChordLine('(oh) (yeah)'));
  assert.ok(!isChordLine('A day in the life'));
  assert.ok(!isChordLine('Solo'));
  assert.ok(!isChordLine(''));
  assert.ok(!isChordLine('Tuning: E A D G B E'));
});

test('transposes chords', () => {
  assert.equal(transposeChord('Am', 2), 'Bm');
  assert.equal(transposeChord('Bb7', 2), 'C7');
  assert.equal(transposeChord('Bb', 1), 'B');
  assert.equal(transposeChord('Eb', 1), 'E');
  assert.equal(transposeChord('Eb', -1), 'D');
  assert.equal(transposeChord('Db', 1), 'D');
  assert.equal(transposeChord('C#m', 1), 'Dm');
  assert.equal(transposeChord('A', 1), 'Bb'); // common chart spelling when nothing decides
  assert.equal(transposeChord('G#', 1), 'A');
  assert.equal(transposeChord('C', 1), 'C#');
  assert.equal(transposeChord('C/E', 3), 'Eb/G');
  assert.equal(transposeChord('A', 1, true), 'Bb');
  assert.equal(transposeChord('D/F#', 2), 'E/G#');
  assert.equal(transposeChord('(G)', 2), '(A)');
  assert.equal(transposeChord('Am', 12), 'Am');
  assert.equal(transposeChord('Am', -14), 'Gm');
});

test('transposeLine keeps alignment', () => {
  // longer name eats a space
  assert.equal(transposeLine('E    A', 1, true), 'F    Bb');
  assert.equal(transposeLine('E  A  B', -1, true), 'Eb Ab Bb');
  // shorter name pads
  assert.equal(transposeLine('Eb   Ab', 1), 'E    A');
  // always one space between chords
  assert.equal(transposeLine('E A', 1, true), 'F Bb');
  // bar marks untouched
  assert.equal(transposeLine('| G  | D/F# |  x2', 2), '| A  | E/G# |  x2');
  assert.equal(transposeLine('  Am', 0), '  Am');
});

test('key spelling', () => {
  assert.equal(prefersFlats('F'), true);
  assert.equal(prefersFlats('Dm'), true);
  assert.equal(prefersFlats('E'), false);
  assert.equal(prefersFlats('C#m'), false);
  assert.equal(transposeKey('C', 3), 'Eb');
  assert.equal(transposeKey('Bm', 1), 'Cm');
  assert.equal(transposeKey('Am', 1), 'Bbm');
  assert.equal(transposeKey('E', 2), 'F#');
});

test('fmtSteps: semitones as tones, like the −½/+½ buttons', () => {
  assert.equal(fmtSteps(0), '');
  assert.equal(fmtSteps(-1), '−½');
  assert.equal(fmtSteps(-2), '−1');
  assert.equal(fmtSteps(3), '+1½');
  assert.equal(fmtSteps(11), '+5½');
});
