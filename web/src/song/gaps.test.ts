import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { sheetGaps } from './gaps.ts';

const state = (g: ReturnType<typeof sheetGaps>, name: string) =>
  Object.fromEntries(Object.entries(g.sections.find(s => s.name === name)!.pieces).map(([k, v]) => [k, v.state]));

// The common case (AANVULLEN.md J3): words and chords, no bar lines on the chord rows.
const J3 = `Tempo: 92

[Intro]
Am7 Dmaj7 Am7 E7sus4

[Couplet 1]
Am7               Dmaj7
De stoep is warm, de lucht is grijs
   Am7             E7sus4
ik tel de druppels op de ruit

[Solo]
Am7 Dmaj7 Am7 E7sus4 Am7 Dmaj7 E7sus4
`;

test('the common case lacks bar lines on the chord rows only', () => {
  const g = sheetGaps(J3);
  assert.deepEqual(state(g, 'Intro'), { lyrics: 'none', chords: 'have', positions: 'none', bars: 'missing', lineTimes: 'none', wordTimes: 'none', tab: 'none' });
  assert.deepEqual(state(g, 'Couplet 1'), { lyrics: 'have', chords: 'have', positions: 'have', bars: 'none', lineTimes: 'missing', wordTimes: 'missing', tab: 'none' });
  assert.deepEqual(g.sections.find(s => s.name === 'Solo')!.pieces.bars, { state: 'missing', rows: [12] });
  assert.deepEqual(g.song.tempo, { state: 'partial', fields: ['Time'] });
  assert.equal(g.song.key.state, 'missing');
  assert.equal(g.song.sections.state, 'have');
  assert.deepEqual(g.open, ['bars', 'key', 'tempo', 'lineTimes', 'wordTimes']);
});

test('words only, chords only, a chart without positions', () => {
  const g = sheetGaps(`Key: G\nTempo: 100\nTime: 4/4\n\n[Couplet 1]\nalleen woorden hier\nen nog een regel\n\n[Refrein]\n| G | % | C | D |\n\n[Couplet 2]\nG C D\n\nde akkoorden staan erboven\nmaar niet op de lettergrepen\n`);
  assert.deepEqual([state(g, 'Couplet 1').lyrics, state(g, 'Couplet 1').chords, state(g, 'Couplet 1').positions], ['have', 'missing', 'none']);
  // A chorus with a grid and no words: lyrics missing, the grid has bars.
  assert.deepEqual([state(g, 'Refrein').lyrics, state(g, 'Refrein').chords, state(g, 'Refrein').bars], ['missing', 'have', 'have']);
  // Chords as a row and words without them: the chords are there, their places are not.
  assert.deepEqual([state(g, 'Couplet 2').chords, state(g, 'Couplet 2').positions, state(g, 'Couplet 2').bars], ['have', 'missing', 'missing']);
  assert.equal(g.song.tempo.state, 'have');
});

test('chords on part of the lines, partial bars, staves', () => {
  const src = `[Couplet]\nAm      F\neen regel met akkoorden\nzonder\nook zonder\n\n[Intro]\n| Am | F |\nC G\n\n[Riff]\ne|-----0-----|-----3-----|\nB|---1---1---|---0---0---|\nG|-2-------2-|-0-------0-|\n\n[Lick]\ne|--3--0--5--|\nB|--------3--|\n\n[Riff 2]\nE5 G5\n`;
  const g = sheetGaps(src);
  assert.deepEqual(g.sections[0].pieces.chords, { state: 'partial', rows: [3, 4] });
  assert.deepEqual(g.sections[1].pieces.bars, { state: 'partial', rows: [8] });
  assert.deepEqual([state(g, 'Riff').bars, state(g, 'Riff').tab], ['have', 'have']);
  // A staff without inner bar lines lacks them.
  assert.deepEqual(g.sections.find(s => s.name === 'Lick')!.pieces.bars, { state: 'missing', rows: [16] });
  // A riff written as chords only has no tab.
  assert.equal(state(g, 'Riff 2').tab, 'missing');
});

test('line and word times per section, stale times, sections and order', () => {
  const src = `Order: Couplet, Refrein, Couplet\nLine times: 1 3 5 7 9\nWord times: - a:1:0@0 - - -\n\n[Couplet]\nla la\nla la la\n\n[Refrein]\nG\nhoi\n`;
  const g = sheetGaps(src);
  assert.deepEqual([state(g, 'Couplet').lineTimes, state(g, 'Couplet').wordTimes], ['have', 'partial']);
  assert.deepEqual([state(g, 'Refrein').lineTimes, state(g, 'Refrein').wordTimes], ['have', 'missing']);
  assert.equal(g.song.wordTimes.state, 'partial');
  // One sung line more: the saved times no longer match.
  const stale = sheetGaps(src.replace('hoi\n', 'hoi\nnieuw\n'));
  assert.equal(stale.song.lineTimes.state, 'partial');
  assert.equal(state(stale, 'Couplet').lineTimes, 'partial');
  assert.equal(sheetGaps('alleen tekst\nzonder kopjes\n').song.sections.state, 'missing');
  assert.equal(sheetGaps('Order: A, B\n\n[A]\nC\n').song.sections.state, 'partial');
});

test('a narrowed scope reports only its sections', () => {
  const g = sheetGaps(J3, { rows: [11, 13] });
  assert.deepEqual(g.sections.map(s => s.name), ['Solo']);
  assert.deepEqual([g.sections[0].from, g.sections[0].to], [11, 14]);
  assert.deepEqual(sheetGaps(J3, { sections: [1] }).sections.map(s => s.name), ['Couplet 1']);
  // The fictional test song: the solo row inside Couplet 2 has no bar lines.
  const z = sheetGaps(readFileSync(new URL('../../../testdata/songs/zomerregen.txt', import.meta.url), 'utf8'));
  assert.equal(state(z, 'Intro').bars, 'have');
  assert.equal(state(z, 'Couplet 2').bars, 'missing');
});
