import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { test } from 'node:test';
import { classifyPaste, normalizeTab } from './tabpaste.ts';
import { readPasted } from './tabinsert.ts';
import { parseSong } from './parse.ts';
import { readGrid } from './tabgrid.ts';

const dir = new URL('../../../testdata/tabpaste/', import.meta.url);
const read = (file: string) => readFileSync(new URL(file, dir), 'utf8');
for (const file of readdirSync(dir).filter(f => f.endsWith('.txt')).sort()) {
  test(`tab paste • ${file}`, () => {
    const source = read(file);
    const expected = JSON.parse(read(file.replace('.txt', '.golden.json')));
    const result = normalizeTab(source);
    const {text, shared, warnings} = result;
    const parts = result.parts.map(p => [p.part, p.strings.join(' '), p.systems.length]);
    assert.deepEqual({kind: classifyPaste(source), text, parts, shared, warnings}, expected);
    assert.deepEqual(normalizeTab(text), result, 'pasting a canonical preview is idempotent');
    for (const p of result.parts) for (const {lines, chord, kinds} of p.systems) {
      const grid = readGrid(lines, chord, 8, kinds);
      assert.deepEqual(grid?.names, p.strings, 'the editor can open this system');
    }
  });
}

test('the editor can distinguish an inline chord, a site tag, a chord pair and plain text', () => {
  for (const src of ['{title: De brug}', '{start_of_verse}', 'Nu [Am]over het water']) assert.equal(classifyPaste(src), 'chordpro');
  for (const src of ['[Verse 2]', '[ch]G[/ch]', '[tab]G|----|[/tab]']) assert.equal(classifyPaste(src), 'ug');
  assert.equal(classifyPaste('Am   G\nDe brug schommelt'), 'chords-lyrics');
  for (const src of ['', '[Couplet]', 'Bas: dat ben ik', 'E: geen snaar', 'In de haven']) assert.equal(classifyPaste(src), 'plain');
});

test('a bare staff uses the chosen tuning and an explicitly shared staff stays unlabelled', () => {
  const bare = Array(6).fill('|---0---|').join('\n'), strings = ['e','B','G','D','A','D'];
  const named = strings.map(n => n + '|---0---|').join('\n');
  const source = normalizeTab(bare, {part: 'Slaggitaar', strings});
  assert.equal(source.text, 'Slaggitaar:\n' + named);
  assert.deepEqual(normalizeTab(source.text, {part: 'Slaggitaar', strings}), source);
  assert.equal(normalizeTab(bare, {part: '', strings}).text, named);
  assert.equal(normalizeTab(bare, {part: 'Iedereen', strings}).text, named);
  assert.equal(normalizeTab('Iedereen:\n'+named).text,named);
  assert.equal(normalizeTab('Gitaar (drop D):\n' + bare).text, 'Gitaar:\n' + named);
});

test('the source keeps the sung line between systems and both bars of the riff', () => {
  const src = normalizeTab(read('07-shared-lyric.txt'));
  const verse = parseSong('[Couplet]\n' + src.text).sections[0];
  assert.deepEqual(verse.lanes?.map(l => l.n), [0, 1]);
  assert.ok(verse.lines.some(l => l.kind === 'lyric' && l.lyric === src.shared[0]));
  assert.equal(readPasted(src.text), null, 'the old one-staff tool must not discard the shared line');
  const staff = readPasted(read('08-colon-and-dash.txt'))!;
  assert.equal(staff.lines[3], 'E|---3-|');
  const timing = readPasted(read('11-timing.txt'))!;
  assert.deepEqual(timing.kinds, [2,1,1,1,1]);
});

test('a failed system in a run never consumes a good neighbour or the original text', () => {
  const run = read('01-bass-four.txt') + read('18-ragged.txt');
  assert.equal(normalizeTab(run).text, run);
  assert.equal(readPasted(run), null);
  const broken = read('01-bass-four.txt').replace('D|-----|', 'D|---?--|');
  const fallback = normalizeTab(broken);
  assert.equal(fallback.text, broken);
  assert.equal(fallback.parts.length, 0);
  assert.deepEqual(fallback.warnings, ['Regels 1 tot 4 lezen niet als tab']);
  const mixed = normalizeTab(read('18-ragged.txt') + '\n' + read('03-guitar-chords.txt'));
  assert.equal(mixed.parts.length, 1);
  assert.ok(mixed.text.startsWith(read('18-ragged.txt')));
  assert.equal(mixed.warnings.length, 1);
});

test('a pasted solo keeps both measures and the low string note under its chords', () => {
  const clip = ['  E5      G5', 'e|-------|-------|', 'B|-------|-------|', 'G|-------|-------|',
    'D|-2-----|-5-----|', 'A|-2-----|-5-----|', 'E|-0-----|-3-----|'].join('\n');
  const p = readPasted(clip)!;
  const grid = readGrid(p.lines, p.chord, 8, p.kinds)!;
  assert.equal(grid.measures.length, 2);
  assert.deepEqual(grid.measures.flatMap(m => m.chords.map(c => c.name)), ['E5', 'G5']);
  assert.equal(grid.measures[0].cells[5].join(''), '0');
});

test('one part can have two systems without repeating a label, and named strings override the picker', () => {
  const bass = read('01-bass-four.txt');
  const clip = 'Bas: Riff A\n' + bass + '\n' + bass;
  const preview = normalizeTab(clip, {strings: ['G', 'D', 'A', 'D']});
  assert.equal(preview.text, clip);
  assert.deepEqual(preview.parts[0].strings, ['G', 'D', 'A', 'E']);
  assert.equal(preview.parts[0].systems.length, 2);
  const two = normalizeTab(Array(8).fill('|--3--|').join('\n'), {part:'Bas', strings:['G','D','A','E']});
  assert.equal(two.parts[0].systems.length, 2);
  const drums = read('16-drums.txt');
  assert.equal(normalizeTab(drums, {part: 'Iedereen'}).text, drums);
  assert.equal(normalizeTab(drums, {part: ''}).text, drums);
});
