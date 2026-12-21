import { test } from 'node:test';
import assert from 'node:assert/strict';
import { tokenize } from './chord.ts';
import { pairRows } from './edit.ts';
import { lineKinds, parseSong, rowOf, headRow } from './parse.ts';
import { freeCol, moveMark, stepMark, barCols, snapBar, stepBar, moveBarAt, stepBarAt, insertBarAt, insertBarBefore, removeBarAt, isBarAt, sheetLines, movableHeads, aroundHead, moveBoundary } from './bars.ts';

const LINE = '| Am7  | Dmaj7 | Am7 | E7sus4 |  x2';
// Column of every chord (not bar) on a line: what a bar move must leave alone.
const chordCols = (l: string) => tokenize(l).filter(t => t.chord).map(t => `${t.text}@${t.col}`).join(' ');

test('a bar on a chord-only line moves to the nearest free column; the chords keep their columns', () => {
  const cases: [number, number, string][] = [
    // [token, target column, expected line]
    [2, 6, '| Am7 |  Dmaj7 | Am7 | E7sus4 |  x2'],
    [2, 4, '| Am7 |  Dmaj7 | Am7 | E7sus4 |  x2'], // on "7" of Am7: the nearest free column is 6
    [2, 12, '| Am7  | Dmaj7 | Am7 | E7sus4 |  x2'], // inside Dmaj7 with no room behind it: stays
    [0, 40, '  Am7  | Dmaj7 | Am7 | E7sus4 |  x2     |'], // past the end: where it was dropped
  ];
  for (const [tok, to, want] of cases) {
    const m = moveMark(LINE, tok, to)!;
    assert.equal(m.line, want, `tok ${tok} -> ${to}`);
    assert.equal(chordCols(m.line), chordCols(LINE));
    assert.equal(tokenize(m.line)[m.tok].text, '|');
  }
  assert.equal(moveMark(LINE, 0, 40)!.tok, 9, 'the moved bar is now the last token');
});

test('stepping a bar one column never pushes a chord', () => {
  assert.equal(stepMark(LINE, 2, -1)!.line, '| Am7 |  Dmaj7 | Am7 | E7sus4 |  x2');
  assert.equal(stepMark(LINE, 2, 1), null, 'Dmaj7 one space away and no room behind it');
  assert.equal(stepMark('G   |   C', 1, 1)!.line, 'G    |  C');
  assert.equal(stepMark('G |     C', 1, 1)!.line, 'G  |    C');
  assert.equal(stepMark('| G', 0, -1), null, 'start of the line');
  assert.equal(stepMark('|  G   C', 0, 1)!.line, ' | G   C');
  assert.equal(stepMark(' | G   C', 0, 1)!.line, '   G | C', 'jumps over the chord in the way when there is room behind it');
  assert.equal(freeCol('G C', -1, 1, 1), 4, 'no room between packed chords: after them');
});

test('over a lyric a bar snaps to the gap before a word or a syllable start', () => {
  const l = 'Onder de lantaarn';
  assert.deepEqual(barCols(l), [0, 2, 5, 8, 12, 18]); // On|der, " de", " lan", taarn, past the end
  assert.equal(snapBar(l, 7), 8);
  assert.equal(snapBar(l, 6), 5);
  assert.equal(snapBar(l, 30), 30);
  assert.equal(stepBar(l, 5, 1), 8);
  assert.equal(stepBar(l, 5, -1), 2);
  assert.equal(stepBar(l, 0, -1), 0);
});

const SONG = `Title: X

[Couplet 1]
G        C                 G
Onder de lantaarn wacht ik op jou
| Em        | C
regen op de stenen

[Refrein]
Am F
Zomerregen
la la

[Outro]
| G | C |
`;
const row = (s: string, r: number) => s.split('\n')[r];

test('bar edits on the whole text: move, step, insert, remove (golden)', () => {
  assert.ok(isBarAt(SONG, 5, 0) && isBarAt(SONG, 5, 2) && !isBarAt(SONG, 5, 1) && isBarAt(SONG, 14, 2));
  // Over a lyric: the bar goes to the gap before "op"; Em and C stay on their syllables.
  let m = moveBarAt(SONG, 5, 2, 5)!;
  assert.equal(row(m.text, 5), '| Em |        C');
  assert.equal(row(m.text, 6), 'regen op de stenen');
  assert.equal(m.tok, 2);
  // Step right: "nen" of stenen has no room next to C on "ste" (C would be pushed off it), so past the words.
  m = stepBarAt(SONG, 5, 2, 1)!;
  assert.equal(row(m.text, 5), '| Em          C    |');
  assert.equal(moveBarAt(SONG, 5, 2, 15), null, 'a bar never pushes a chord off its syllable');
  // A chord-only line keeps its chords' columns.
  m = moveBarAt(SONG, 14, 2, 12)!;
  assert.equal(row(m.text, 14), '| G   C |   |');
  assert.equal(chordCols(row(m.text, 14)), chordCols(row(SONG, 14)));
  // Insert before a chord with room: right in the gap, nothing else changes.
  m = insertBarBefore(SONG, 3, 1)!;
  assert.equal(row(m.text, 3), 'G      | C                 G');
  assert.equal(row(m.text, 4), row(SONG, 4));
  assert.equal(m.tok, 1);
  // No room before a chord on a word: two spaces go in before the word, the words stay.
  const tight = SONG.replace('Zomerregen', 'Zo regen');
  m = insertBarBefore(tight, 9, 1)!;
  assert.equal(row(m.text, 9), 'Am | F');
  assert.equal(row(m.text, 10), 'Zo   regen');
  // In the same word as the chord before: no.
  assert.equal(insertBarBefore(SONG, 9, 1), null);
  // A chord-only line without room shifts the rest right.
  m = insertBarBefore(SONG, 14, 1)!;
  assert.equal(row(m.text, 14), '| | G | C |');
  // At a spot: the nearest free column.
  m = insertBarAt(SONG, 5, 7)!;
  assert.equal(row(m.text, 5), '| Em   |    | C');
  // Remove: the rest keeps its columns.
  assert.equal(row(removeBarAt(SONG, 5, 2), 5), '| Em          C');
  assert.equal(row(removeBarAt(SONG, 14, 0), 14), '  G | C |');
});

test('section boundaries: a header moves by whole sheet lines (golden)', () => {
  const { heads, units } = sheetLines(SONG);
  assert.deepEqual(heads, [2, 8, 13]);
  assert.deepEqual(units.map(u => [u.start, u.end]), [[3, 5], [5, 7], [9, 11], [11, 12], [14, 15]]);
  assert.deepEqual(aroundHead(SONG, 8), { prevHead: 2, prev: [{ start: 3, end: 5 }, { start: 5, end: 7 }], own: [{ start: 9, end: 11 }, { start: 11, end: 12 }] });
  // Later: the first line of Refrein (chords + lyric, together) joins Couplet 1.
  let m = moveBoundary(SONG, 8, 1)!;
  assert.equal(m.text, SONG.replace('regen op de stenen\n\n[Refrein]\nAm F\nZomerregen\n', 'regen op de stenen\nAm F\nZomerregen\n\n[Refrein]\n'));
  assert.equal(m.row, 10);
  assert.equal(row(m.text, m.row), '[Refrein]');
  // Earlier: the last line of Couplet 1 joins Refrein.
  m = moveBoundary(SONG, 8, -1)!;
  assert.equal(m.text, SONG.replace('Onder de lantaarn wacht ik op jou\n| Em        | C\nregen op de stenen\n\n[Refrein]\n', 'Onder de lantaarn wacht ik op jou\n\n[Refrein]\n| Em        | C\nregen op de stenen\n'));
  assert.equal(row(m.text, m.row), '[Refrein]');
  // A section keeps at least one line; the first section has no boundary above it.
  assert.equal(moveBoundary(SONG, 8, -5)!.text, moveBoundary(SONG, 8, -1)!.text);
  assert.equal(moveBoundary(SONG, 13, 1), null);
  assert.equal(moveBoundary(SONG, 2, -1), null);
  // Down then up is the same text again.
  const d = moveBoundary(SONG, 8, 1)!;
  assert.equal(moveBoundary(d.text, d.row, -1)!.text, SONG);
  // The parse follows: Refrein's first line is now in Couplet 1.
  const secs = parseSong(m.text).sections;
  assert.equal(secs.find(s => s.name === 'Refrein')!.lines.length, 3);
});

test('the parser records header and line rows for the sheet', () => {
  const s = parseSong(SONG);
  assert.deepEqual(s.sections.map(x => headRow.get(x)), [2, 8, 13]);
  assert.deepEqual(s.sections[2].lines.map(l => rowOf.get(l)), [14]);
  assert.deepEqual(s.sections[1].lines.map(l => rowOf.get(l)), [9, 11]);
});

test('boundary handles appear only where an adjacent section can spare a whole line', () => {
  const src = '[Couplet]\nC     G\nOnder de brug\n\n[Brug]\nF  C\n\n[Refrein]\nC  F\nG  C\n[Outro]\nAm';
  const movable = movableHeads(lineKinds(src), pairRows(src));
  for (const head of sheetLines(src).heads) {
    assert.equal(movable.has(head), !!(moveBoundary(src, head, -1) || moveBoundary(src, head, 1)));
  }
  assert.deepEqual([...movable], [7, 10]);
});
