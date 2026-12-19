import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseSong, type Section } from './parse.ts';
import { fit, contentWidth, pageLeft, isFront, PRINT, PAPER } from './layout.ts';
import { renderPages } from './render.ts';
import { paperFrame, bindingGutter, holes, setSheets, pageRule, MARGINS, PUNCH } from './paper.ts';

const dir = join(dirname(fileURLToPath(import.meta.url)), '../../../testdata/songs');
const MM = 72 / 25.4;
const wide = (name: string, n: number, w: number): Section =>
  ({ name, lines: Array.from({ length: n }, () => ({ kind: 'pair' as const, chords: 'C', lyric: 'x'.repeat(w) })) });

test('the binding gutter is what the holes need beyond the margin', () => {
  assert.equal(bindingGutter('normal', 'none'), 0);
  // 2 and 4 holes (ISO 838): text starts 22 mm from the punched edge.
  assert.equal(bindingGutter('normal', '2'), Math.round(22 * MM - 36));
  assert.equal(bindingGutter('narrow', '4'), Math.round(22 * MM - 24));
  // 23 rings need less; a wide margin already clears them.
  assert.equal(bindingGutter('normal', '23'), Math.round(18 * MM - 36));
  assert.equal(bindingGutter('wide', '23'), 0);
  for (const p of Object.values(PUNCH)) assert.ok(p.clear * MM > (p.inset + p.d / 2) * MM, 'clearance is past the hole');
});

test('paper frame: size, margins and binding; single-sided the holes are always left', () => {
  const f = paperFrame({ paper: 'letter', margin: 'normal', punch: '2', duplex: false });
  assert.deepEqual([f.width, f.height], [...PAPER.letter]);
  assert.equal(f.margin, MARGINS.normal);
  const g = bindingGutter('normal', '2');
  assert.equal(f.binding, g);
  assert.equal(contentWidth(f), f.width - 2 * f.margin - g);
  for (const i of [0, 1, 2, 3]) assert.equal(pageLeft(f, i), f.margin + g);
  // No punching: symmetric, as before.
  const plain = paperFrame({ paper: 'a4', margin: 'wide', punch: 'none', duplex: true });
  assert.equal(plain.binding, undefined);
  assert.equal(contentWidth(plain), PAPER.a4[0] - 2 * 54);
  assert.equal(pageLeft(plain, 1), 54);
});

test('double-sided: binding left on fronts (odd pages), right on backs, following the print', () => {
  const f = paperFrame({ paper: 'a4', margin: 'normal', punch: '4', duplex: true });
  const g = f.binding!;
  assert.ok(g > 0);
  assert.equal(pageLeft(f, 0), 36 + g); // page 1: front
  assert.equal(pageLeft(f, 1), 36); // page 2: back, binding on the right
  assert.equal(pageLeft(f, 1) + contentWidth(f) + g + 36, f.width);
  // A song starting on page 4 of a set (pageBase 3) starts on a back.
  const later = paperFrame({ paper: 'a4', margin: 'normal', punch: '4', duplex: true }, 3.2, 3);
  assert.equal(isFront(later, 0), false);
  assert.equal(pageLeft(later, 0), 36);
  assert.equal(pageLeft(later, 1), 36 + g);
});

test('fit-to-page counts the binding gutter: narrower columns, same or smaller text', () => {
  const secs = Array.from({ length: 6 }, (_, i) => wide('S' + i, 6, 70));
  const plain = paperFrame({ paper: 'a4', margin: 'normal', punch: 'none', duplex: false });
  const bound = paperFrame({ paper: 'a4', margin: 'normal', punch: '2', duplex: false });
  const o = { ...PRINT, charWidth: 0.6, maxPages: 2, columns: [1] };
  const a = fit(secs, plain, o), b = fit(secs, bound, o);
  assert.ok(b.font < a.font, `binding leaves less width: ${b.font} < ${a.font}`);
  // Every line still fits between the margins and the gutter at the chosen size.
  assert.ok(70 * o.charWidth * b.font <= contentWidth(bound) + 1e-6);
});

test('rendered pages sit inside the margins and binding, alternating double-sided', () => {
  const song = parseSong(readFileSync(join(dir, 'amazing-grace.txt'), 'utf8'));
  const secs = [...song.sections, ...song.sections, ...song.sections, ...song.sections];
  const f = paperFrame({ paper: 'a4', margin: 'normal', punch: '23', duplex: true }, 3.2);
  const o = { ...PRINT, charWidth: 0.6, maxFont: 30, readable: 28, minFont: 26, columns: [1] };
  const r = fit(secs, f, o);
  assert.ok(r.pages >= 2, 'needs two pages');
  const html = renderPages(song, r, f, o, 'pt', { foot: { title: song.title }, holes: holes('23', f.height) });
  const pages = html.split('<div class="ak-page').slice(1);
  const lefts = (p: string) => [...p.matchAll(/<section class="ak-b[^"]*"[^>]*style="left:([\d.]+)pt/g)].map(m => +m[1]);
  assert.ok(lefts(pages[0]).every(x => Math.abs(x - (36 + f.binding!)) < 0.01), 'front: content right of the binding');
  assert.ok(lefts(pages[1]).every(x => Math.abs(x - 36) < 0.01), 'back: content at the outer margin');
  // The footer goes in the outer corner: right on a front, left on a back; the title from page 2.
  assert.match(pages[0], /class="ak-pn" style="right:36\.00pt[^"]*">1\/\d</);
  assert.match(pages[1], new RegExp(`class="ak-pn" style="left:36\\.00pt[^"]*">${song.title} · 2/`));
  // Holes in the preview: 23, on the punched side.
  assert.equal((pages[0].match(/<i style="left:/g) ?? []).length, 23);
  assert.equal((pages[1].match(/<i style="right:/g) ?? []).length, 23);
  // Footer off: no page numbers.
  assert.doesNotMatch(renderPages(song, r, f, o, 'pt', { foot: false }), /ak-pn/);
});

test('holes: ISO 838 spacing centred on the page', () => {
  const h = holes('2', 841.89)!;
  assert.equal(h.at.length, 2);
  assert.ok(Math.abs(h.at[1] - h.at[0] - 80 * MM) < 1e-6);
  assert.ok(Math.abs((h.at[0] + h.at[1]) / 2 - 841.89 / 2) < 1e-6);
  assert.equal(holes('4', 841.89)!.at.length, 4);
  assert.equal(holes('none', 841.89), null);
});

test('a set double-sided: every part starts on a new sheet', () => {
  // Index page (1), songs of 1, 2 and 3 pages.
  assert.deepEqual(setSheets([1, 1, 2, 3], true), { base: [0, 2, 4, 6], blankAfter: [true, true, false, false], total: 9 });
  // Single-sided: no blanks, pages follow each other.
  assert.deepEqual(setSheets([1, 1, 2, 3], false), { base: [0, 1, 2, 4], blankAfter: [false, false, false, false], total: 7 });
  // No blank back after the last song.
  assert.deepEqual(setSheets([2, 1], true), { base: [0, 2], blankAfter: [false, false], total: 3 });
});

test('the @page rule follows the paper and leaves the margins to the pages', () => {
  assert.equal(pageRule('a4'), '@page{size:A4 portrait;margin:0}');
  assert.equal(pageRule('letter'), '@page{size:letter portrait;margin:0}');
});
