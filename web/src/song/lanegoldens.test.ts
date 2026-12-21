import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { test } from 'node:test';
import { fromChordPro, toChordPro } from './chordpro.ts';
import { mergeLanes } from './laneops.ts';
import { visibleParts } from './lanes.ts';
import { parseSong, rowOf, tabRows } from './parse.ts';
import { readGrid, writeGrid } from './tabgrid.ts';

// Shared with internal/scat. All rows are zero-based in the original text,
// including headers. A lane ends just before "end". Check the shared rows on
// a singer's sheet so a line lost by filtering cannot pass as shared.
const dir = new URL('../../../testdata/lanes/', import.meta.url);
const read = (file: string) => readFileSync(new URL(file, dir), 'utf8');
const cases = readdirSync(dir).filter(f => /^\d\d-.*\.golden\.json$/.test(f)).sort();

test('the numbered part examples are complete', () => {
  assert.deepEqual(cases.slice(0, 23).map(f => Number(f.slice(0, 2))), Array.from({length: 23}, (_, i) => i + 1));
});

for (const file of cases) {
  const name = file.replace('.golden.json', '');
  test(`song parts • ${name}`, () => {
    const src = read(name + '.txt'), song = parseSong(src);
    const sections = song.sections.map(s => ({
      title: s.name,
      lanes: (s.lanes ?? []).map(({part, row, end, n, anchor, spec, strings, ref, times}) =>
        ({part, row, end, n, anchor, spec, strings, ref, times})),
      shared: visibleParts(s, ['Zang']).lines.flatMap(line => {
        if (line.kind === 'blank') return [];
        const row = rowOf.get(line)!;
        return line.kind === 'pair' ? [row, row + 1] : [row];
      }),
    }));
    const warnings = [...new Set((song.laneWarnings ?? []).map(w => {
      assert.ok(w.message.trim(), 'explain the warning on the source row');
      return w.row;
    }))].sort((a,b) => a - b);
    // JSON leaves out optional fields that are undefined.
    assert.deepEqual(JSON.parse(JSON.stringify({sections, warnings})), JSON.parse(read(file)));
  });
}

test('the line after a bass staff is sung, with its own chords', () => {
  const song = parseSong(read('01-lyric-after-part.txt'));
  assert.deepEqual(visibleParts(song.sections[0], ['Zang']).lines, [
    {kind: 'pair', chords: 'C          G', lyric: 'De stoep is net geveegd'},
  ]);
  const colon = parseSong(read('14-colon-lyric.txt'));
  assert.deepEqual(colon.sections[0].lines[0], {kind: 'lyric', lyric: 'Bas: dat ben ik'});
});

test('two bass passages in one section can be revised independently', () => {
  const base = read('11-two-bass-one-section.txt');
  const intro = base.replace('A|-3---|', 'A|-7---|');
  const verse = base.replace('D|---5-|', 'D|---2-|');
  const both = intro.replace('D|---5-|', 'D|---2-|');
  for (const [a, b] of [[intro, verse], [verse, intro]]) {
    const result = mergeLanes(base, a, b);
    assert.ok(result);
    assert.deepEqual(result.conflicts, []);
    assert.equal(result.mine, both);
    assert.equal(result.theirs, both);
  }
  const other = verse.replace('A|-3---|', 'A|-8---|');
  const clash = mergeLanes(base, intro, other);
  assert.equal(clash?.conflicts.length, 1);
  assert.equal(clash?.mine, both);
  assert.equal(clash?.theirs, other);
});

test('revising a later lyric keeps a newly added part under the original pair', () => {
  const added = read('20-chordpro-roundtrip.txt');
  const base = added.split('\n').filter((_, row) => row < 3 || row >= 8).join('\n');
  const revised = base.replace('Ik wacht hier wel', 'Ik blijf nog even');
  const expected = added.replace('Ik wacht hier wel', 'Ik blijf nog even');
  for (const [a, b] of [[added, revised], [revised, added]]) {
    const result = mergeLanes(base, a, b);
    assert.equal(result?.mine, expected);
    assert.equal(result?.theirs, expected);
  }
});

test('timing and palm mute marks remain annotations beside the staff', () => {
  for (const [name, row] of [['16-timing-line', 2], ['17-palm-mute', 8]] as const) {
    const src = read(name + '.txt'), rows = src.split('\n');
    assert.equal(tabRows(rows)[row], 2);
    const lane = parseSong(src).sections[0].lanes![0];
    assert.deepEqual(lane.lines.find(l => rowOf.get(l) === row), {kind: 'tab', text: rows[row]});
  }
});

test('ChordPro closes and resumes the same verse around the anchored part', () => {
  const src = read('20-chordpro-roundtrip.txt'), cho = read('20-chordpro-roundtrip.cho');
  assert.equal(toChordPro(src), cho);
  assert.equal(fromChordPro(cho), src);
});

test('the ragged staff is still available verbatim', () => {
  const src = read('22-ragged-fallback.txt');
  const lane = parseSong(src).sections[0].lanes![0];
  assert.deepEqual(lane.lines.slice(1), src.split('\n').slice(2, 6).map(text => ({kind: 'tab', text})));
});

test('opening and writing an unchanged grid preserves both repeat bars and the last string count', () => {
  const src = read('23-repeats.txt');
  const lane = parseSong(src).sections[0].lanes![0];
  const lines = src.split('\n').slice(lane.row + 1, lane.end);
  const grid = readGrid(lines, null, 4);
  assert.ok(grid);
  assert.deepEqual(writeGrid(grid), lines);
});
