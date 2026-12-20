// Tab invoegen (AANVULLEN.md §7.4, A10): the measures of a chord row, a staff
// fragment empty or from the grips, a pasted staff, the place under a tapped
// row and the insertion. Fictional songs only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { insertFragment, readPasted, rowMeasures, staffGrid, staffLines, tabPlace } from './tabinsert.ts';
import { lineKinds } from './parse.ts';
import { readGrid } from './tabgrid.ts';

const NAMES = ['e', 'B', 'G', 'D', 'A', 'E'];
const SONG = ['Title: Riff', 'Time: 4/4', '', '[Intro]', '| E5 | G5 A5 | E5 | D5 C5 |', '',
  '[Couplet]', 'Am               F', 'De lantaarn knippert in de straat', '',
  '[Solo]', 'e|-----|', 'B|-----|', 'G|-----|', 'D|-----|', 'A|-----|', 'E|-----|', ''].join('\n');
const rows = SONG.split('\n');
const at = (s: string) => rows.findIndex(l => l.startsWith(s));

test('a chord row gives its measures: chords between bars, % repeats, no bars → one per chord', () => {
  assert.deepEqual(rowMeasures('| E5 | G5 A5 | E5 | D5 C5 |').map(m => m.chords), [['E5'], ['G5', 'A5'], ['E5'], ['D5', 'C5']]);
  assert.deepEqual(rowMeasures('|Am|F|%|G|').map(m => m.chords), [['Am'], ['F'], ['F'], ['G']]);
  assert.deepEqual(rowMeasures('|: Am F :| C').map(m => m.chords), [['Am', 'F'], ['C']]);
  assert.deepEqual(rowMeasures('Am F C G').map(m => m.chords), [['Am'], ['F'], ['C'], ['G']]);
});

test('an empty staff: one measure per bar, the chords above their measure, the slots of Maat', () => {
  const lines = staffLines({ names: NAMES, time: '4/4', measures: rowMeasures('| E5 | G5 A5 |') });
  assert.equal(lines.length, 7);
  assert.match(lines[0], /E5\s+G5\s+A5/);
  assert.equal(lines[1], 'e|-----------------|-----------------|');
  const g = readGrid(lines.slice(1), lines[0], 8)!;
  assert.equal(g.measures.length, 2);
  assert.deepEqual(g.measures[1].chords.map(c => [c.name, c.slot]), [['G5', 0], ['A5', 4]]);
  // 3/4 has six eighths a measure.
  assert.equal(staffGrid({ names: NAMES, time: '3/4', measures: [{ chords: [] }] }).slots, 6);
  // No measures: two empty ones, as the editor's own new staff.
  assert.equal(staffGrid({ names: NAMES, measures: [] }).measures.length, 2);
});

test('from the grips: each chord its grip as one column where it starts; muted strings x; a grip for other strings is left out', () => {
  const grip = (c: string) => c === 'E5' ? [0, 2, 2, null, null, null] : c === 'G5' ? [3, 5, 5, -1, -1, -1] : c === 'A5' ? [0, 2, 2, 1] : null;
  const g = staffGrid({ names: NAMES, measures: [{ chords: ['E5'] }, { chords: ['G5', 'A5'] }], grip });
  assert.deepEqual(g.measures[0].cells.map(r => r[0]), ['x', 'x', 'x', '2', '2', '0']);
  assert.deepEqual(g.measures[1].cells.map(r => r[0]), ['x', 'x', 'x', '5', '5', '3']);
  assert.ok(g.measures[1].cells.every(r => r[4] === ''), 'a four-string grip is not written on six strings');
});

test('a pasted staff is read as written, with the chord line above it; text without a staff is refused', () => {
  const p = readPasted('\n  E5      G5\ne|-------|\nB|-------|\nG|-------|\nD|-2---5-|\nA|-2---5-|\nE|-0---3-|\n')!;
  assert.equal(p.lines.length, 6);
  assert.equal(p.chord, '  E5      G5');
  assert.ok(p.kinds.every(k => k === 1));
  assert.equal(readPasted('De lantaarn knippert in de straat'), null);
  assert.equal(readPasted(''), null);
});

test('the place: under a chord row, under the lyric of a sung line, a header takes its first chord row, a staff opens itself', () => {
  const intro = at('| E5');
  assert.deepEqual(tabPlace(SONG, intro), { after: intro, row: intro, measures: rowMeasures(rows[intro]), where: 'Intro' });
  const sung = at('Am     ');
  const p = tabPlace(SONG, sung + 1)!;
  assert.equal(p.row, sung); assert.equal(p.after, sung + 1); assert.equal(p.where, 'Couplet');
  assert.deepEqual(p.measures.map(m => m.chords), [['Am'], ['F']]);
  assert.equal(tabPlace(SONG, at('[Intro]'))!.row, intro);
  const solo = tabPlace(SONG, at('[Solo]'))!;
  assert.equal(solo.row, -1); assert.equal(solo.after, at('[Solo]'));
  assert.equal(tabPlace(SONG, at('G|'))!.staff, at('G|'));
  assert.equal(tabPlace(SONG, at('Title')), null);
  assert.equal(tabPlace(SONG, at('') ), null);
});

test('a staff already under the chord row is named, so it opens instead of a second one', () => {
  const src = ['[Intro]', '| E5 | G5 |', 'e|---|---|', 'B|---|---|', 'G|---|---|', 'D|---|---|', 'A|---|---|', 'E|---|---|'].join('\n');
  assert.equal(tabPlace(src, 1)!.staff, 2);
});

test('insertFragment: on its own lines under the row, a blank line before what follows, nothing else moves', () => {
  const intro = at('| E5');
  const lines = staffLines({ names: NAMES, time: '4/4', measures: rowMeasures(rows[intro]) }).slice(1);
  const r = insertFragment(SONG, intro, lines);
  const out = r.text.split('\n');
  assert.deepEqual(r.rows, [intro + 1, intro + 7]);
  assert.deepEqual(out.slice(0, intro + 1), rows.slice(0, intro + 1));
  assert.deepEqual(out.slice(intro + 7), rows.slice(intro + 1), 'the blank line that followed stays the one blank line');
  assert.deepEqual(lineKinds(r.text).slice(intro + 1, intro + 7).map(k => k.kind), Array(6).fill('tab'));
  // Before a non-blank line a blank one is added.
  const s2 = ['[Couplet]', 'Am  F', 'De lantaarn', 'C  G', 'de fiets'].join('\n');
  const r2 = insertFragment(s2, 2, ['e|---|']);
  assert.deepEqual(r2.text.split('\n'), ['[Couplet]', 'Am  F', 'De lantaarn', 'e|---|', '', 'C  G', 'de fiets']);
  // At the end of the text: nothing after it.
  assert.equal(insertFragment('[Solo]', 0, ['e|---|']).text, '[Solo]\ne|---|');
  // With a gap before (under a header that has text right above is not needed, but a caller may ask).
  assert.deepEqual(insertFragment('a\nb', 0, ['x'], { gapBefore: true }), { text: 'a\n\nx\n\nb', rows: [2, 3] });
});
