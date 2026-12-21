import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseSong, type Section } from './parse.ts';
import { fit, a4, PRINT } from './layout.ts';
import { paperFit } from './stage.ts';
import { renderPages } from './render.ts';
import { parseLayout, fmtLayout, setLayoutLine, withLayout, stepLayout, gripScale, pickLayout } from './sheetlayout.ts';
import { sheetStrip } from './strip.ts';

const dir = join(dirname(fileURLToPath(import.meta.url)), '../../../testdata/songs');

function sec(name: string, n: number, w = 30): Section {
  const lyric = 'x'.repeat(w);
  return { name, lines: Array.from({ length: n }, () => ({ kind: 'pair' as const, chords: 'C       Am      F', lyric })) };
}

test('layout line: Dutch and English parts, clamped, unknown parts reported', () => {
  assert.deepEqual(parseLayout("2 pagina's · akkoorden 120%"), { layout: { pages: 2, chords: 120 }, bad: [] });
  assert.deepEqual(parseLayout('1 page, text 90%, chords 150, 2 columns'), { layout: { pages: 1, text: 90, chords: 150, columns: 2 }, bad: [] });
  assert.deepEqual(parseLayout('tekst 500% · 9 kolommen · groot'), { layout: { text: 200, columns: 3 }, bad: ['groot'] });
  assert.deepEqual(parseLayout('Automatisch'), { layout: {}, bad: [] });
  assert.deepEqual(parseLayout(undefined), { layout: {}, bad: [] });
});

test('layout line: format round-trips in a fixed order', () => {
  const l = { columns: 2, chords: 120, text: 110, pages: 2 };
  assert.equal(fmtLayout(l), "2 pagina's · tekst 110% · akkoorden 120% · 2 kolommen");
  assert.deepEqual(parseLayout(fmtLayout(l)).layout, { pages: 2, text: 110, chords: 120, columns: 2 });
  assert.equal(fmtLayout({ pages: 1, columns: 1, text: 100 }), '1 pagina · 1 kolom');
  assert.equal(fmtLayout({}), '');
});

test('the song text: the line is added after the metadata, replaced in place, removed for automatic', () => {
  const body = 'Title: Zomerregen\nKey: Am\n\n[Couplet]\nAm   F\nla la\n';
  const one = setLayoutLine(body, { pages: 2, chords: 120 });
  assert.equal(one, "Title: Zomerregen\nKey: Am\nOpmaak: 2 pagina's · akkoorden 120%\n\n[Couplet]\nAm   F\nla la\n");
  assert.equal(parseSong(one).meta.layout, "2 pagina's · akkoorden 120%");
  assert.deepEqual(parseSong(one).warnings, []);
  const two = setLayoutLine(one, { text: 90 });
  assert.equal(two, 'Title: Zomerregen\nKey: Am\nOpmaak: tekst 90%\n\n[Couplet]\nAm   F\nla la\n');
  assert.equal(setLayoutLine(two, {}), body);
  assert.equal(setLayoutLine(body, {}), body);
  // An English name keeps its name; a later duplicate goes.
  assert.equal(setLayoutLine('Layout: 3 pages\nKey: C\nopmaak: 1 pagina\n[A]\nC\n', { pages: 2 }), "Layout: 2 pagina's\nKey: C\n[A]\nC\n");
  // No metadata: the line goes on top, sections stay as they were.
  assert.equal(setLayoutLine('[A]\nC\nla\n', { columns: 1 }), 'Opmaak: 1 kolom\n[A]\nC\nla\n');
  // CRLF stays CRLF.
  assert.equal(setLayoutLine('Key: C\r\n[A]\r\nC\r\n', { pages: 1 }), 'Key: C\r\nOpmaak: 1 pagina\r\n[A]\r\nC\r\n');
});

test('bar steps start from what the sheet shows and stay within limits', () => {
  assert.deepEqual(stepLayout({}, 'pages', 1, { pages: 1, columns: 2 }), { pages: 2 });
  assert.deepEqual(stepLayout({}, 'columns', -1, { pages: 1, columns: 2 }), { columns: 1 });
  assert.deepEqual(stepLayout({ chords: 110 }, 'chords', -1, { pages: 1, columns: 1 }), {});
  assert.deepEqual(stepLayout({ text: 200 }, 'text', 1, { pages: 1, columns: 1 }), { text: 200 });
  assert.deepEqual(stepLayout({ pages: 1 }, 'pages', -1, { pages: 1, columns: 1 }), { pages: 1 });
});

test('fit options: pages only on paper, text scales the range, columns pass through; chords size the diagrams, not the names', () => {
  const o = withLayout(PRINT, { pages: 3, text: 120, chords: 130, columns: 1 }, true);
  assert.equal(o.maxPages, 3); assert.equal(o.fill, true);
  assert.equal(o.readable, PRINT.readable * 1.2); assert.equal(o.maxFont, PRINT.maxFont * 1.2);
  assert.equal(o.chordScale, undefined); assert.deepEqual(o.columns, [1]);
  const screen = withLayout(PRINT, { pages: 3 }, false);
  assert.equal(screen.maxPages, PRINT.maxPages); assert.equal(screen.fill, undefined);
  assert.deepEqual(withLayout(PRINT, {}, true), PRINT);
});

// Golden fits: the numbers a band sees in the sheet info.
test('golden: a long song set to 2 pages fills them with larger text than the fewest-pages fit', () => {
  const secs = Array.from({ length: 8 }, (_, i) => sec('S' + i, 6, 40));
  const at = (pages?: number) => {
    const o = pages ? withLayout(PRINT, { pages }, true) : PRINT;
    const f = fit(secs, a4(), o), p = paperFit(secs, a4(), o);
    return [f.pages, f.columns, f.font, p.pages, p.columns, p.font];
  };
  // fit: pages, columns, font | paperFit (what print uses): pages, columns, font
  assert.deepEqual(at(), [1, 2, 10.25, 1, 2, 10.25]);
  assert.deepEqual(at(2), [2, 1, 11, 2, 1, 11]);
  assert.deepEqual(at(3), [3, 1, 15.5, 3, 1, 15.5]);
});

test('golden: a short song keeps one page; text 80% lowers the largest size', () => {
  const secs = parseSong(readFileSync(join(dir, 'amazing-grace.txt'), 'utf8')).sections;
  const big = { ...PRINT, readable: 10, maxFont: 26 };
  const f = (t: number) => fit(secs, a4(), withLayout(big, { text: t }, true));
  assert.deepEqual([f(100).pages, f(100).font], [1, 21.25]); // the longest line sets it
  assert.deepEqual([f(80).pages, f(80).font], [1, 20.8]); // capped at 80% of the largest size
  assert.deepEqual([f(150).pages, f(150).font], [1, 21.25]); // never wider than the page
});

test('golden: the engine draws bigger chord names in taller rows and wider room, never overlapping', () => {
  // No song layout sets this any more (chord names follow Tekst); the engine keeps it for drawn staffs.
  const scaled = (o: typeof PRINT) => ({ ...o, chordScale: 1.5 });
  const secs = Array.from({ length: 6 }, (_, i) => sec('S' + i, 5, 36));
  const plain = fit(secs, a4(), PRINT), big = fit(secs, a4(), scaled(PRINT));
  assert.equal(plain.blocks[0].rows, 1.15 + 5 * 2);
  assert.equal(big.blocks[0].rows, 1.15 + 5 * 2.5);
  assert.ok(big.font <= plain.font);
  // The rendered chord row is 1.5 rows high and every chord sits in a box as wide as its room.
  const o = scaled(PRINT);
  const html = renderPages({ title: '', artist: '', meta: {}, grips: [], sections: secs, order: [], chords: [], warnings: [] }, big, a4(0), o, 'pt', {});
  assert.match(html, /class="ak-page ak-ck"[^>]*--ak-ck:1\.5/);
  const row = (PRINT.lineHeight * big.font * 1.5).toFixed(2);
  assert.match(html, new RegExp(`class="ak-cl"[^>]*style="height:${row}pt`), 'chord row height');
  // "Am" (2 chars) gets one more char of room at 150%: a 3-char box.
  assert.match(html, /data-c="Am" data-t="1" data-w="3" style="width:1\.2em">Am<\/b>/); // 3 × 0.6 / 1.5
  const unchanged = renderPages({ title: '', artist: '', meta: {}, grips: [], sections: secs, order: [], chords: [], warnings: [] }, plain, a4(0), PRINT, 'pt', {});
  assert.ok(!unchanged.includes('ak-ck') && !unchanged.includes('em">'));
});

test('golden: the chord size scales the grip strip, and the fit gives the text the room it frees', () => {
  // Twelve chords without grips: placeholders the size of a diagram.
  const items = Array.from({ length: 12 }, (_, i) => ({ sym: 'X' + i, grip: null, source: 'none' as const, section: null }));
  const look = { lefty: false, lab: 'g' }, width = a4().width - 2 * a4().margin;
  const strip = (chords?: number) => sheetStrip(items, look, width, 40 * gripScale({ chords }), 'pt');
  assert.equal(gripScale({}), 1); assert.equal(gripScale({ chords: 60 }), 0.6);
  const full = strip(), small = strip(60);
  assert.ok(small.height < full.height * 0.6, `one row at 60% instead of two at 100% (${small.height} < ${full.height})`);
  assert.match(small.html, /width:24pt/);
  assert.deepEqual(parseLayout('akkoorden 60%').layout, { chords: 60 });
  assert.deepEqual(parseLayout('akkoorden uit').layout, { chords: 0 });
  assert.deepEqual(parseLayout('geen grepen · grepen 70%').layout, { chords: 70 });
  assert.equal(fmtLayout({ chords: 0, pages: 1 }), '1 pagina · akkoorden uit');
  assert.equal(gripScale({ chords: 0 }), 0);
  assert.deepEqual(stepLayout({ chords: 50 }, 'chords', -1, { pages: 1, columns: 1 }), { chords: 50 }, 'the diagram stepper stops at the minimum');
  assert.deepEqual(stepLayout({ chords: 0 }, 'chords', 1, { pages: 1, columns: 1 }), { chords: 50 });
  assert.deepEqual(stepLayout({ chords: 0 }, 'chords', -1, { pages: 1, columns: 1 }), { chords: 0 });
  assert.deepEqual(pickLayout({ pages: 2, columns: 1 }, 'pages', undefined), { columns: 1 });
  assert.deepEqual(pickLayout({}, 'columns', 9), { columns: 3 });
  // The strip height is fixed space under the title: 24 chords at 100% push this
  // song to a second page; at 60% it fits on one, as the band sees in the sheet info.
  const many = Array.from({ length: 24 }, (_, i) => ({ sym: 'X' + i, grip: null, source: 'none' as const, section: null }));
  const h = (k: number) => sheetStrip(many, look, width, 40 * k, 'pt').height;
  const secs = Array.from({ length: 8 }, (_, i) => sec('S' + i, 6, 40));
  const at = (k: number) => { const f = paperFit(secs, { ...a4(), headExtra: h(k) }, { ...PRINT, readable: 10, maxFont: 26, maxPages: 2 }); return [f.pages, f.columns, f.font] };
  assert.deepEqual(at(1), [2, 2, 10.25]);
  assert.deepEqual(at(0.6), [1, 2, 10]);
});

test('golden: fixed columns are kept', () => {
  const secs = Array.from({ length: 7 }, (_, i) => sec('S' + i, 8, 28));
  const one = fit(secs, a4(), withLayout({ ...PRINT, maxPages: 1 }, { columns: 1 }, true));
  assert.equal(one.columns, 1);
  const two = fit(secs, a4(), withLayout(PRINT, { columns: 2 }, true));
  assert.equal(two.columns, 2);
});

test('golden: a long song of many verses fills its own page count with whole lines', () => {
  const verse = (n: number) => Array.from({ length: 4 }, (_, i) => 'Am          F           C          G\nWe lopen langs de haven en het water is nog stil ' + n + i + '\n').join('');
  const secs = parseSong('Title: Lange avond\n\n' + Array.from({ length: 8 }, (_, i) => '[Couplet ' + (i + 1) + ']\n' + verse(i)).join('\n')).sections;
  const base = { ...PRINT, readable: 10, maxFont: 26 };
  const at = (l: object) => {
    const f = paperFit(secs, a4(), withLayout(base, l, true));
    return [f.pages, f.columns, f.font, [...(f.flow?.values() ?? [])].some(parts => parts.length > 1)];
  };
  assert.deepEqual(at({}), [1, 2, 11, true]); // automatic: the fewest pages, lines wrapped
  assert.deepEqual(at({ pages: 2 }), [2, 1, 15.25, false]);
  assert.deepEqual(at({ pages: 3 }), [3, 1, 17, false]);
});

test('golden: a song with an Opmaak line and a drawn staff: bigger chord names, the staff stays aligned', () => {
  const bar = '-0---2---3---2--|';
  const strings = ['e', 'B', 'G', 'D', 'A', 'E'].map(s => s + '|' + bar.repeat(12)).join('\n');
  const verse = Array.from({ length: 4 }, (_, i) => 'Am          F           C          G\nWe lopen langs de haven en het water is nog stil ' + i + '\n').join('');
  const src = "Title: Haventab\nOpmaak: 1 pagina · akkoorden 150%\n\n[Intro]\nAm              F               C               G\n" + strings + '\n\n' +
    Array.from({ length: 4 }, (_, i) => '[Couplet ' + (i + 1) + ']\n' + verse).join('\n');
  const song = parseSong(src);
  assert.deepEqual(song.warnings, []);
  const { layout } = parseLayout(song.meta.layout);
  assert.deepEqual(layout, { pages: 1, chords: 150 });
  const o = { ...withLayout({ ...PRINT, readable: 10, maxFont: 26 }, layout, true), chordScale: 1.5 };
  const f = paperFit(song.sections, a4(), o);
  assert.equal(f.pages, 1);
  const html = renderPages(song, f, a4(0), o, 'pt', { flow: f.flow });
  assert.match(html, /class="ak-page ak-ck"/);
  // Every string of the staff is drawn, in every piece the staff wraps into.
  const pieces = [...(f.flow?.get(song.sections[0].lines.find(l => l.kind === 'tab')!) ?? [undefined])].length;
  assert.ok(pieces > 1, `the long staff wraps (${pieces})`);
  assert.equal((html.match(/class="ak-tb ak-st"/g) ?? []).length, 6 * pieces);
  // The chord line over the staff keeps the text size (no boxes), in the rows the layout counted for it.
  const over = html.match(/<div class="ak-cl ak-sc"[^>]*>(.*?)<\/div>/g) ?? [];
  assert.equal(over.length, pieces);
  for (const d of over) assert.doesNotMatch(d, /data-w=/);
  const row = (PRINT.lineHeight * f.font * 1.5).toFixed(2);
  assert.match(over[0], new RegExp(`height:${row}pt`));
  // Chords over the lyrics get their boxes at 150%.
  assert.match(html, /class="ak-cl"[^>]*>.*data-w="\d+" style="width:/);
});
