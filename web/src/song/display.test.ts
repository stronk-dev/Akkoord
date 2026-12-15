import { test } from 'node:test';
import assert from 'node:assert/strict';
import { showChord } from './display.ts';

test('accidentals and H notation are display-only rewrites', () => {
  assert.equal(showChord('F#m7'), 'F#m7');
  assert.equal(showChord('F#m7', { accidentals: 'flat', h: false }), 'Gbm7');
  assert.equal(showChord('Bb/D', { accidentals: 'sharp', h: false }), 'A#/D');
  assert.equal(showChord('Bm7', { accidentals: 'auto', h: true }), 'Hm7');
  assert.equal(showChord('Bbmaj7', { accidentals: 'auto', h: true }), 'Bmaj7');
  assert.equal(showChord('G/B', { accidentals: 'auto', h: true }), 'G/H');
  assert.equal(showChord('A#', { accidentals: 'flat', h: true }), 'B');
  assert.equal(showChord('(Bm)', { accidentals: 'auto', h: true }), '(Hm)');
});
