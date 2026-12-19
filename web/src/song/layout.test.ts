import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseSong, type Section } from './parse.ts';
import { fit, pack, blocks, a4, PRINT, ROWS } from './layout.ts';

const dir = join(dirname(fileURLToPath(import.meta.url)), '../../../testdata/songs');

// A section of n chord/lyric pairs, `w` chars wide.
function sec(name: string, n: number, w = 30): Section {
  const lyric = 'x'.repeat(w);
  return { name, lines: Array.from({ length: n }, () => ({ kind: 'pair' as const, chords: 'C', lyric })) };
}

test('short song: one page, one column, big font', () => {
  const r = fit(parseSong(readFileSync(join(dir, 'amazing-grace.txt'), 'utf8')).sections, a4());
  assert.equal(r.pages, 1);
  assert.equal(r.columns, 1);
  assert.equal(r.font, PRINT.maxFont);
  assert.equal(r.split, false);
});

test('sections are never split across columns or pages', () => {
  const secs = Array.from({ length: 12 }, (_, i) => sec('S' + i, 6));
  const r = fit(secs, a4());
  const bs = r.blocks;
  for (const p of r.placed) assert.equal(bs[p.block].part, 0);
  assert.equal(r.split, false);
  // every block fits inside its column
  const colRows = (a4().height - 2 * a4().margin) / (PRINT.lineHeight * r.font);
  for (const p of r.placed) assert.ok(p.y + bs[p.block].rows <= colRows - (p.page === 0 ? a4().headRows : 0) + 1e-9);
});

test('long narrow song: two columns on one page when limited to one page', () => {
  const secs = Array.from({ length: 7 }, (_, i) => sec("S" + i, 8, 28));
  const r = fit(secs, a4(), { ...PRINT, maxPages: 1 });
  assert.equal(r.pages, 1);
  assert.equal(r.columns, 2);
});

test('wide lines force one column', () => {
  const secs = Array.from({ length: 4 }, (_, i) => sec('S' + i, 4, 90));
  const r = fit(secs, a4());
  assert.equal(r.columns, 1);
  assert.ok(90 * PRINT.charWidth * r.font <= a4().width - 2 * a4().margin);
});

test('grows font to fill: one more step would need another page', () => {
  const secs = Array.from({ length: 6 }, (_, i) => sec('S' + i, 5));
  const r = fit(secs, a4());
  const bigger = pack(r.blocks, a4(), r.font + PRINT.step, r.columns, PRINT);
  assert.ok(r.font === PRINT.maxFont || !bigger || bigger[bigger.length - 1].page + 1 > r.pages);
});

test('a section too tall for any column is split at stanzas only', () => {
  const lines: Section['lines'] = [];
  for (let s = 0; s < 8; s++) {
    for (let i = 0; i < 12; i++) lines.push({ kind: 'pair', chords: 'C', lyric: 'la la la' });
    lines.push({ kind: 'blank' });
  }
  const r = fit([{ name: 'Huge', lines }], a4());
  assert.equal(r.split, true);
  assert.ok(r.blocks.length === 8);
  assert.ok(r.blocks[1].section.name.includes('vervolg'));
});

test('blocks() measures rows', () => {
  const [b] = blocks([{ name: 'V', lines: [{ kind: 'pair', chords: 'C', lyric: 'a' }, { kind: 'blank' }, { kind: 'lyric', lyric: 'b' }] }]);
  assert.equal(b.rows, ROWS.header + ROWS.pair + ROWS.blank + ROWS.line);
});

test('prefers a readable font over saving a page, unless maxPages forces it', () => {
  // ~1.3 pages of content at 10pt in two columns
  const secs = Array.from({ length: 12 }, (_, i) => sec('S' + i, 6, 28));
  const relaxed = fit(secs, a4(), { ...PRINT, maxPages: 3 });
  assert.ok(relaxed.font >= PRINT.readable, `font ${relaxed.font}`);
  assert.equal(relaxed.pages, 2);
  const strict = fit(secs, a4(), { ...PRINT, maxPages: 1 });
  assert.equal(strict.pages, 1);
  assert.ok(strict.font < PRINT.readable);
});

test('lineKeys: stable anchors for ink', async () => {
  const { lineKeys } = await import('./layout.ts');
  const lines = [
    { kind: 'pair', chords: 'C   G', lyric: 'La  la' },
    { kind: 'chords', chords: 'Am F' },
    { kind: 'blank' },
    { kind: 'pair', chords: 'D   A', lyric: 'la la' }, // same words after transpose/case: counted
    { kind: 'note', text: 'allemaal stil' },
    { kind: 'chords', chords: 'Bb' },
    { kind: 'tab', text: 'e|-3-|' }, // frets change on transpose: keyed by position
    { kind: 'tab', text: 'B|---|' },
  ] as any;
  assert.deepEqual(lineKeys(lines), ['l:la la', 'c:0', '', 'l:la la#1', 'n:allemaal stil', 'c:1', 't:0', 't:1']);
});
