import test from 'node:test';
import assert from 'node:assert/strict';
import { midiKey, parseMidiKey, programOf, soundAt, pcMessage, noteName } from './midimap.ts';

test('a note on, a controller pressed or a program change becomes a pedal key; releases do nothing', () => {
  const held = new Set<string>();
  assert.equal(midiKey([0x99, 36, 100], held), 'midi:10:n36', 'a drum pad on channel 10');
  assert.equal(midiKey([0x99, 36, 0], held), null, 'note on with velocity 0 is a release');
  assert.equal(midiKey([0x89, 36, 64], held), null, 'note off');
  assert.equal(midiKey([0xB0, 64, 127], held), 'midi:1:cc64', 'a foot switch pressed');
  assert.equal(midiKey([0xB0, 64, 127], held), null, 'still held: no second turn');
  assert.equal(midiKey([0xB0, 64, 0], held), null, 'released');
  assert.equal(midiKey([0xB0, 64, 100], held), 'midi:1:cc64', 'pressed again');
  assert.equal(midiKey([0xC3, 5], held), 'midi:4:pc5', 'a foot controller that sends program changes');
  assert.equal(midiKey([0xF8], held), null, 'clock');
  assert.equal(midiKey([0xE0, 0, 64], held), null, 'pitch bend');
  assert.equal(midiKey([0xA0, 60, 10], held), null, 'aftertouch');
  assert.equal(midiKey([], held), null);
});

test('a pedal key reads back as kind, number and channel; keyboard keys are not MIDI', () => {
  assert.deepEqual(parseMidiKey('midi:10:n36'), { kind: 'n', num: 36, ch: 10 });
  assert.deepEqual(parseMidiKey('midi:1:cc64'), { kind: 'cc', num: 64, ch: 1 });
  assert.deepEqual(parseMidiKey('midi:4:pc5'), { kind: 'pc', num: 5, ch: 4 });
  assert.equal(parseMidiKey('ArrowRight'), null);
  assert.equal(parseMidiKey('midi:17:n36'), null);
  assert.equal(noteName(36), 'C2');
  assert.equal(noteName(61), 'C#4');
});

test('the program is the first number in my own sound, counted from 1 or from 0', () => {
  assert.equal(programOf('A12 Hammond', true), 11);
  assert.equal(programOf('A12 Hammond', false), 12);
  assert.equal(programOf('12', true), 11);
  assert.equal(programOf('PC 1', true), 0);
  assert.equal(programOf('128 pad', true), 127);
  assert.equal(programOf('0 piano', true), null, 'no program 0 when counting from 1');
  assert.equal(programOf('0 piano', false), 0);
  assert.equal(programOf('128', false), null);
  assert.equal(programOf('Hammond', true), null, 'no number, nothing to send');
  assert.equal(programOf('', true), null);
});

test('the sound at a section: a cue in that section, else the last one before it', () => {
  // Document order on the stage: section blocks (seq) and keys cues inside them (own patch, or '' without one).
  const items = [{ seq: -1 }, { patch: 'A1' }, { seq: 0 }, { seq: 1 }, { patch: 'A12' }, { seq: 2 }, { seq: 3 }, { patch: '' }, { seq: 4 }, { seq: 1 }];
  assert.equal(soundAt(items, 0), 'A1', 'the song notes lead with a sound');
  assert.equal(soundAt(items, 1), 'A12', 'its own cue');
  assert.equal(soundAt(items, 2), 'A12', 'carried on');
  assert.equal(soundAt(items, 3), '', 'a band word without my own sound: nothing known');
  assert.equal(soundAt(items, 4), '');
  assert.equal(soundAt([{ seq: 0 }, { seq: 1 }], 1), null, 'no keys cue at all');
  assert.equal(soundAt([{ seq: 0 }, { patch: 'B3' }, { patch: 'B4' }], 0), 'B3', 'the first cue of the section counts from its start');
  assert.equal(soundAt([{ seq: 0 }, { patch: 'B3' }, { patch: 'B4' }, { seq: 1 }], 1), 'B4', 'the last one carries on');
  assert.equal(soundAt([{ seq: 2 }, { seq: 3 }], 3), null, 'earlier sections not on this device (a Samen chunk): unknown');
});

test('a program change on a channel', () => {
  assert.deepEqual(pcMessage(1, 11), [0xC0, 11]);
  assert.deepEqual(pcMessage(16, 127), [0xCF, 127]);
});
