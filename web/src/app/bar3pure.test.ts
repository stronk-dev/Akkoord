import {test} from 'node:test';
import assert from 'node:assert/strict';
import {derive,slot,suggest,note,counted,dayKey,WINDOW} from './bar3pure.ts';

const today = new Date(2027, 0, 20, 14, 0);
const ago = (n: number) => { const d = new Date(today); d.setDate(d.getDate() - n); return dayKey(d) };
const range = (from: number, to: number) => Array.from({length: to - from + 1}, (_, i) => ago(from + i));

test('a member of a band starts with Oefenen', () => {
  assert.equal(derive(undefined, today), 'oefenen');
  assert.equal(derive({}, today), 'oefenen');
  assert.equal(slot('', ''), 'oefenen');
});
test('someone who mostly opens the Scene gets the Scene', () => {
  assert.equal(derive({scene: range(1, 4)}, today), 'scene');
  assert.equal(derive({scene: range(1, 6), oefenen: range(1, 3)}, today), 'scene');
});
test('a few Scene days, or about as many practice days, keep Oefenen', () => {
  assert.equal(derive({scene: range(1, 3)}, today), 'oefenen');
  assert.equal(derive({scene: range(1, 6), oefenen: range(1, 4)}, today), 'oefenen');
});
test('only the last four weeks count, and today never does', () => {
  assert.equal(counted([ago(0), ago(1), ago(WINDOW), ago(WINDOW + 1)], today), 2);
  assert.equal(derive({scene: [ago(0), ...range(WINDOW + 1, WINDOW + 8)]}, today), 'oefenen');
  assert.equal(counted([ago(2), ago(2)], today), 1);
});
test('a choice the person made wins', () => {
  assert.equal(slot('oefenen', 'scene'), 'oefenen');
  assert.equal(slot('scene', ''), 'scene');
  assert.equal(suggest('oefenen', 'oefenen', {scene: range(1, 20)}, today), null);
});
test('Automatisch never moves the slot by itself: it keeps what the bar showed and suggests (S97 V1)', () => {
  assert.equal(slot('', 'scene'), 'scene');
  assert.equal(slot('', 'oefenen'), 'oefenen');
  assert.equal(suggest('', 'oefenen', {scene: range(1, 6)}, today), 'scene');
  assert.equal(suggest('', 'scene', {scene: range(1, 6)}, today), null);
  assert.equal(suggest('', 'scene', {oefenen: range(1, 6)}, today), 'oefenen');
  assert.equal(suggest('', 'oefenen', {scene: range(1, 3)}, today), null);
});
test('noting a day: once per day, old days drop out', () => {
  const a = note(undefined, 'scene', today);
  assert.deepEqual(a, {scene: [ago(0)], oefenen: []});
  assert.equal(note(a!, 'scene', today), null);
  const b = note({scene: [ago(WINDOW + 3), ago(5)], oefenen: [ago(40)]}, 'oefenen', today);
  assert.deepEqual(b, {scene: [ago(5)], oefenen: [ago(0)]});
});
