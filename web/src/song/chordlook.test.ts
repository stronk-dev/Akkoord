import test from 'node:test';
import assert from 'node:assert/strict';
import { chordTones } from './chordlook.ts';

test('a chord lookup shows the full symbol even when a grip drops a tone', () => {
  assert.deepEqual(chordTones('Bbmaj9'), ['Bb','D','F','A','C']);
  assert.deepEqual(chordTones('F#m7'), ['F#','A','C#','E']);
  assert.deepEqual(chordTones('C#'), ['C#','E#','G#']);
  assert.deepEqual(chordTones('Fdim7'), ['F','Ab','Cb','Ebb']);
  assert.deepEqual(chordTones('Gsusadd'), []);
});
test('a slash bass comes first and the device notation applies to the notes', () => {
  assert.deepEqual(chordTones('G/B'), ['B','G','D']);
  assert.deepEqual(chordTones('C/B', {accidentals:'auto', h:true}), ['H','C','E','G']);
  assert.deepEqual(chordTones('D', {accidentals:'auto', h:false, shift:2}), ['E','G#','B']);
});
