import { test } from 'node:test';
import assert from 'node:assert/strict';
import { gridLine, lineBarCount } from './gridline.ts';
import { grid, weight, align } from './alignment.ts';
import { parseSong } from './parse.ts';
import { sectionBars } from './timeline.ts';
import { lineTimeline } from './linetime.ts';

test('a held bar and beat dots are measures of a grid line', () => {
  assert.deepEqual(gridLine('| G | % |')?.measures, [{ tokens: ['G'], held: false }, { tokens: ['%'], held: true }]);
  assert.deepEqual(gridLine('| Am . . F |')?.measures, [{ tokens: ['Am', '.', '.', 'F'], held: false }]);
  assert.equal(gridLine('Am F C G'), null);
  // A pickup before the first bar of a closed line is no bar of its own.
  const p = gridLine('E7 | Am7 | Dmaj7 |')!;
  assert.deepEqual([p.pickup, p.lead, p.measures.length], [true, ['E7'], 2]);
  // An open line ("Am | F | C") counts its first chord as a bar.
  assert.equal(gridLine('Am | F | C')!.measures.length, 3);
  assert.equal(gridLine('|: Am | F :| x2')!.times, 2);
  assert.equal(gridLine('|Am|F|')!.measures.length, 2);
});

test('bars a chord line takes', () => {
  assert.equal(lineBarCount('| G | % | % | C |'), 4);
  assert.equal(lineBarCount('| Am . . F | G |'), 2);
  assert.equal(lineBarCount('| Am F | G | x2'), 4);
  assert.equal(lineBarCount('E7 | Am7 | Dmaj7 |'), 2);
  assert.equal(lineBarCount('Am F C G'), 4);
  assert.equal(lineBarCount('G % C %'), 4);
});

test('sectionBars and line shares count held bars and dotted bars', () => {
  const s = parseSong('[Intro]\n| G | % | Am . . F | % |\n\n[Solo]\n| Am F | x2\n');
  assert.equal(sectionBars(s.sections[0]), 4);
  assert.equal(sectionBars(s.sections[1]), 2);
  // A sung line under a grid with a held bar takes two bars, the line under one chord one.
  const song = parseSong('Tempo: 120\n\n[Couplet]\n| G | % |\nlang gehouden\nC\nkort\n');
  const lt = lineTimeline(song, { bpm: 120, beats: 4 });
  assert.deepEqual(lt.map(l => [l.start, l.end]), [[0, 4], [4, 6]]);
});

test('alignment reads held bars and beat dots in a grid', () => {
  assert.deepEqual(grid('| G | % | Am . . F |'), ['G', '%', 'Am . . F']);
  assert.deepEqual(grid('| G | % | x2'), ['G', '%', 'G', '%']);
  assert.equal(grid('| . . |'), null);
  assert.equal(grid('| G | la |'), null);
  assert.equal(weight(['| G | % | Am . . F |', 'tekst']), 3);
  // Reflowed onto words the held bar stays, the dots do not.
  const out = align(['| G | % | Am . . F |'], [{ at: 0, end: 6, text: 'een twee drie vier vijf zes' }]);
  assert.equal(out.length, 2);
  assert.match(out[0], /^\|\s+G \|\s+% \|\s+Am\s+F \|$/);
  assert.ok(!out[0].includes('.'));
});
