import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  addMeasure, copyMeasure, fullness, namesFor, newGrid, readGrid, removeMeasure, setCell, setChords, shiftCell, slotsFor, typeInto, writeGrid,
} from './tabgrid.ts';
import { parseSong } from './parse.ts';
import { staffGroups } from './staff.ts';

const SIX = ['e', 'B', 'G', 'D', 'A', 'E'];

test('slots per measure follow the time signature and the resolution', () => {
  assert.equal(slotsFor('4/4', 8), 8);
  assert.equal(slotsFor('4/4', 16), 16);
  assert.equal(slotsFor('4/4', 3), 12);
  assert.equal(slotsFor('3/4', 8), 6);
  assert.equal(slotsFor('6/8', 8), 6);
  assert.equal(slotsFor(undefined, 8), 8);
});

test('names for a tuning, top string first', () => {
  assert.deepEqual(namesFor([40, 45, 50, 55, 59, 64]), SIX);
  assert.deepEqual(namesFor([38, 45, 50, 55, 59, 64]), ['E', 'B', 'G', 'D', 'A', 'D']);
  assert.deepEqual(namesFor([28, 33, 38, 43]), ['G', 'D', 'A', 'E']);
});

test('insert: a new staff and notes in slots write the canonical text', () => {
  let g = newGrid(SIX, 4, 1);
  assert.deepEqual(writeGrid(g), ['e|---------|', 'B|---------|', 'G|---------|', 'D|---------|', 'A|---------|', 'E|---------|']);
  g = setCell(g, 0, 3, 0, '5');
  g = setCell(g, 0, 4, 2, '3');
  g = addMeasure(g);
  g = setCell(g, 1, 0, 3, '0');
  assert.deepEqual(writeGrid(g), [
    'e|---------|-------0-|',
    'B|---------|---------|',
    'G|---------|---------|',
    'D|-5-------|---------|',
    'A|-----3---|---------|',
    'E|---------|---------|',
  ]);
});

test('widen: a two-digit fret widens its column on every string', () => {
  let g = newGrid(SIX, 4, 1);
  g = setCell(g, 0, 0, 1, '12');
  g = setCell(g, 0, 1, 1, '3');
  const out = writeGrid(g);
  assert.deepEqual(out.slice(0, 2), ['e|---12-----|', 'B|---3------|']);
  assert.ok(out.every(l => l.length === out[0].length), 'every string as long');
  // The bar stays in one column on every string.
  assert.ok(out.every(l => l.lastIndexOf('|') === out[0].lastIndexOf('|')));
});

test('copy a measure, chords included; remove keeps at least one', () => {
  let g = newGrid(SIX, 4, 1);
  g = setCell(g, 0, 3, 0, '7');
  g = setChords(g, 0, 'D5');
  g = copyMeasure(g, 0);
  assert.equal(g.measures.length, 2);
  assert.deepEqual(writeGrid(g)[0], '   D5        D5');
  assert.equal(writeGrid(g)[4], 'D|-7-------|-7-------|');
  g = removeMeasure(removeMeasure(g, 1), 0);
  assert.equal(g.measures.length, 1);
  assert.equal(writeGrid(g).length, 6, 'no chords left, no chord line');
});

test('shift: a note moves a slot; past the end the measure grows and says so', () => {
  let g = setCell(newGrid(SIX, 4, 1), 0, 0, 3, '5');
  assert.deepEqual(fullness(g, 0), { over: 0, full: false });
  const r = shiftCell(g, 0, 0, 3, 1);
  g = r.grid;
  assert.equal(r.slot, 4);
  assert.deepEqual(fullness(g, 0), { over: 1, full: false });
  assert.equal(writeGrid(g)[0], 'e|---------5-|');
  const back = shiftCell(g, 0, 0, 4, -1);
  assert.equal(writeGrid(back.grid)[0], 'e|-------5-|', 'empty again: the extra slot goes');
  assert.equal(shiftCell(g, 0, 0, 0, -1).grid, g, 'nothing left of the first slot');
});

test('typing: digits build a fret up to 24, x mutes, marks after a fret', () => {
  assert.equal(typeInto('', '1', true), '1');
  assert.equal(typeInto('1', '2', false), '12');
  assert.equal(typeInto('3', '5', false), '5', '35 is no fret');
  assert.equal(typeInto('12', '3', true), '3', 'a fresh tap starts over');
  assert.equal(typeInto('5', 'h', false), '5h');
  assert.equal(typeInto('', 'h', false), '', 'no mark without a fret');
  assert.equal(typeInto('7', 'x', false), 'x');
});

test('round trip: canonical text reads and writes back unchanged', () => {
  const text = [
    '     D5                C5',
    'e|-----------------|-----------------|',
    'B|-----------------|-----------------|',
    'G|-----------------|-----------------|',
    'D|---7---------7---|---5---------5---|',
    'A|---5-----x---5---|---3-----x---3---|',
    'E|-----------------|-----------------|',
  ];
  const g = readGrid(text.slice(1), text[0], 8)!;
  assert.deepEqual(writeGrid(g), text);
  // Its drawing reads the same staff.
  const sec = parseSong('[Riff]\n' + text.join('\n')).sections[0];
  assert.ok(staffGroups(sec.lines)[0].staff);
});

test('a hand-typed staff keeps its notes, order, repeats and repeat count', () => {
  const hand = ['e|:-5h7p5-----|', 'B|:-----8b10r8|', 'G|:-7~~~-(7)--|  x2', 'D|------------|'];
  const g = readGrid(hand, null, 8)!;
  const out = writeGrid(g);
  assert.ok(out[0].startsWith('e|:'));
  assert.ok(out[2].endsWith('| x2'));
  const notes = (l: string) => l.replace(/^\S\|:?/, '').replace(/\|.*$/, '').split(/-+/).filter(Boolean);
  assert.deepEqual(notes(out[0]), ['5h', '7p', '5']);
  assert.deepEqual(notes(out[1]), ['8b', '10r', '8']);
  assert.deepEqual(notes(out[2]), ['7~~~', '(7)']);
});

test('a measure with more notes than slots keeps them all and is over', () => {
  const g = readGrid(['e|-1-2-3-4-5-6-|', 'B|-------------|'], null, 4)!;
  assert.equal(g.measures[0].cells[0].filter(Boolean).length, 6);
  assert.equal(fullness(g, 0).over, 2);
});
