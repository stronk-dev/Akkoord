import { test } from 'node:test';
import assert from 'node:assert/strict';
import { lineMap, moveAnchor } from './ownmargin.ts';

const SONG = `Title: Tegenstroom
Key: D

[Couplet]
D         A
De rivier draait om
G         A
terug naar de bron

[Refrein]
D         A
Iedereen stil
G         A
op vier`;
const rows = (src: string, line: string) => src.split('\n').indexOf(line);
const at = (src: string, from: string, to = from, whole = false) => ({ from: rows(src, from), to: rows(src, to), whole });

test('lineMap pairs unchanged lines around an insert', () => {
  const m = lineMap(['a', 'b', 'c'], ['a', 'x', 'b', 'c']);
  assert.deepEqual([...m], [0, 2, 3]);
});

test('a line inserted above keeps the note at its line', () => {
  const next = SONG.replace('[Couplet]', '[Intro]\nD\n\n[Couplet]');
  const a = at(SONG, 'G         A', 'G         A');
  const moved = moveAnchor(SONG, next, { from: rows(SONG, 'D         A'), to: rows(SONG, 'D         A'), whole: false });
  assert.equal(next.split('\n')[moved!.from], 'D         A');
  assert.equal(moved!.from, rows(SONG, 'D         A') + 3);
  assert.ok(a.from > 0);
});

test('a whole-section note follows its header', () => {
  const next = SONG.replace('[Couplet]', '[Intro]\nD\n\n[Couplet]');
  const r = rows(SONG, '[Refrein]');
  assert.deepEqual(moveAnchor(SONG, next, { from: r, to: r, whole: true }), { from: r + 3, to: r + 3, whole: true });
});

test('a line inserted inside the run lengthens it', () => {
  const src = SONG.split('\n'), from = src.indexOf('[Refrein]') + 1, to = from + 2;
  const next = SONG.replace('Iedereen stil\n', 'Iedereen stil\nA\nnog een keer\n');
  assert.deepEqual(moveAnchor(SONG, next, { from, to, whole: false }), { from, to: to + 2, whole: false });
});

test('a rewritten bound is not guessed', () => {
  const src = SONG.split('\n'), r = src.indexOf('Iedereen stil') - 1;
  const next = SONG.replace('Iedereen stil', 'Allemaal stil');
  assert.equal(moveAnchor(SONG, next, { from: r, to: r, whole: false }), null);
});

test('a band transpose keeps the place: chords change, the lyric stays', () => {
  const src = SONG.split('\n'), r = src.indexOf('Iedereen stil') - 1;
  const next = SONG.replace(/D         A/g, 'E         B').replace(/G         A/g, 'A         B');
  assert.deepEqual(moveAnchor(SONG, next, { from: r, to: r, whole: false }), { from: r, to: r, whole: false });
});

test('a unique section that moved comes along', () => {
  const next = `Title: Tegenstroom
Key: D

[Refrein]
D         A
Iedereen stil
G         A
op vier

[Couplet]
D         A
De rivier draait om
G         A
terug naar de bron`;
  const r = rows(SONG, '[Couplet]') + 3; // "G  A" of the verse
  const moved = moveAnchor(SONG, next, { from: r, to: r, whole: false });
  assert.ok(moved);
  assert.equal(next.split('\n')[moved!.from + 1], 'terug naar de bron');
});

test('a repeat added makes the appearance uncertain', () => {
  const twice = SONG + '\n\n[Refrein]\nD         A\nIedereen stil\nG         A\nop vier';
  const thrice = twice + '\n\n[Refrein]\nD         A\nIedereen stil\nG         A\nop vier';
  const second = twice.split('\n').lastIndexOf('[Refrein]');
  assert.equal(moveAnchor(twice, thrice, { from: second, to: second, whole: true }), null);
});

test('a gone section is not placed', () => {
  const next = SONG.slice(0, SONG.indexOf('\n\n[Refrein]'));
  const r = rows(SONG, '[Refrein]');
  assert.equal(moveAnchor(SONG, next, { from: r, to: r, whole: true }), null);
});

test('unchanged text keeps the anchor', () => {
  const a = { from: 4, to: 6, whole: false };
  assert.equal(moveAnchor(SONG, SONG, a), a);
});
