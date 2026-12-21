import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseSong, kantsOn, type Section } from './parse.ts';
import { stageFit, stageHeader, paperFit } from './stage.ts';
import { pairHtml, renderPages } from './render.ts';
import { lineKeys, a4, fit, PRINT } from './layout.ts';
import { STAFF_CSS, STAFF_READABLE, strokeFloor } from './staff.ts';
import { sheetStrip } from './strip.ts';
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const wide = { width: 1440, height: 900, margin: 18, gutter: 32, headRows: 3.2, headExtra: 108, stripWidth: 450 };
const phone = { ...wide, width: 390, height: 844, stripWidth: 0 };
const opts = { minFont: 12, readable: 20, maxFont: 46, step: 1, columns: [1, 2, 3], charWidth: .608, lineHeight: 1.2 };
const scroll = { ...opts, columns: [1], readable: 24, maxFont: 24, lineHeight: 1.25 };

function verse(n: number): Section {
  return { name: 'Verse', lines: Array.from({ length: n }, () => ({ kind: 'pair', chords: 'C         F', lyric: 'The clock ticks in the pantry' })) };
}

test('wide tab scales as one staff without dictating the width of every verse', () => {
  const tab: Section = { name: 'Solo', lines: [...'eBGDAE'].map((s, i) => ({ kind: 'tab', text: s + '|' + '-'.repeat(78 - i) })) };
  const sections = [...[8, 4, 8, 4, 8, 5].map(verse), tab];
  const f = stageFit(sections, wide, opts, false);
  assert.ok(f.columns > 1 && f.pages <= 2 && f.font >= 17);
  assert.equal(f.blocks.filter(b => b.name === 'Solo').length, 1);
  // One staff: every string wraps or shrinks alike, never below a readable size (staff.ts STAFF_READABLE).
  const parts = tab.lines.map(l => JSON.stringify(f.flow.get(l)));
  assert.equal(new Set(parts).size, 1);
  assert.ok(f.flow.get(tab.lines[0])!.every(p => p.scale >= STAFF_READABLE));
  for (const p of f.placed) {
    const row = f.font * opts.lineHeight, colW = (wide.width - 2 * wide.margin - (f.columns - 1) * wide.gutter) / f.columns, x0 = p.col * (colW + wide.gutter);
    const bottom = wide.margin + (p.page ? 0 : stageHeader(wide, row, x0, x0 + colW)) + (p.y + f.blocks[p.block].rows) * row;
    assert.ok(bottom <= wide.height - 60);
  }
});

test('phone wraps between words, preserving anchors, source offsets and token indices', () => {
  const lyric = 'Every little paper lantern in the window shines until the sun comes up';
  const chords = 'C' + ' '.repeat(39) + 'Fmaj7';
  const song = parseSong('[Verse]\n' + chords + '\n' + lyric);
  const line = song.sections[0].lines[0];
  const f = stageFit(song.sections, phone, scroll, true);
  const slices = f.flow.get(line)!;
  assert.ok(slices.length >= 2);
  const parts = slices.map(slice => pairHtml(chords, lyric, undefined, slice));
  assert.equal(parts.map(p => p.lyric).join(''), lyric);
  assert.equal(parts.map(p => p.chords).join('').match(/data-t=/g)?.length, 2);
  const html = renderPages(song, f, { ...phone, height: f.height }, scroll, 'px', { flow: f.flow });
  assert.match(html, /data-offset="\d+" data-ln="1"/);
  assert.match(html, /data-t="1">Fmaj7</);
  assert.equal(html.match(/ data-k=/g)?.length, 1);
  assert.doesNotMatch(html, /data-unit=/);
  const units = new Map([[0, new Map([[lineKeys([line])[0], 123]])]]);
  const shared = renderPages(song, f, { ...phone, height: f.height }, scroll, 'px', { flow: f.flow, units });
  assert.equal(shared.match(/ data-unit="123"/g)?.length, shared.match(/class="ak-(ly|cl)"/g)?.length);
});

test('a tall repeated section keeps ink keys and times across balanced continuations', () => {
  const v = { ...verse(42), at: 5, reps: [60] };
  const f = stageFit([v, v], wide, opts, false);
  assert.ok(f.split && !f.over && f.placed[0].page === 0);
  assert.deepEqual(f.blocks.filter(b => b.at !== undefined).map(b => b.at), [5, 60]);
  for (const seq of [0, 1]) {
    const parts = f.blocks.filter(b => b.seq === seq);
    assert.deepEqual(parts.flatMap(b => b.keys!), lineKeys(v.lines));
    assert.deepEqual(parts.flatMap(b => b.section.lines), v.lines);
    assert.ok(parts.every(b => b.inkOcc === seq));
  }
});

test('scrolling is one continuous sheet with room below the final line', () => {
  const sections = [10, 30, 18].map(verse);
  const f = stageFit(sections, phone, scroll, true);
  assert.equal(f.pages, 1);
  assert.equal(f.columns, 1);
  assert.equal(f.blocks.length, sections.length);
  assert.ok(f.height > phone.height);
  const last = f.placed.at(-1)!;
  const row = f.font * scroll.lineHeight;
  const end = phone.margin + stageHeader(phone, row) + (last.y + f.blocks[last.block].rows) * row;
  assert.ok(f.height - end >= 60);
});

test('an oversized header falls back to scrolling instead of an empty opening page', () => {
  const f = stageFit([verse(2)], { ...phone, height: 210, headExtra: 230 }, opts, false);
  assert.ok(f.over && f.pages === 1 && f.height > 230);
});

test('two-column paper can wrap an isolated wide pair without a page per section', () => {
  const sections = [5, 6, 8, 3, 5, 4, 8, 2].map(verse);
  sections[1].lines[0] = { kind: 'pair', chords: 'Am                                    D',
    lyric: 'A new row of silver buttons lines the pocket of my old green coat' };
  const options = { ...PRINT, columns: [2] };
  const original = fit(sections, a4(), options);
  assert.ok(original.over);
  const f = paperFit(sections, a4(), options);
  assert.equal(f.columns, 2);
  assert.ok(f.pages <= 2 && f.font >= PRINT.readable && !f.over && !f.split);
  assert.deepEqual(f.blocks.flatMap(b => b.section.lines), sections.flatMap(s => s.lines));
  assert.ok(f.flow!.get(sections[1].lines[0])!.length > 1);
});

test('a short sheet keeps the original unwrapped print layout', () => {
  const sections = [verse(4)];
  assert.deepEqual(paperFit(sections, a4(), PRINT), fit(sections, a4(), PRINT));
});

test('Scherm shares the opening column with two of four cycles even when the verse fits alone', () => {
  const song = parseSong('[Intro]\nC F G\n[Couplet @0:12]\n' +
    Array.from({length: 4}, (_, i) => 'C' + ' '.repeat(2 + i) + 'G\nDe trein gaat naar huis\nF   C\nDe klok staat stil\n').join('') +
    '[Refrein]\n' + 'G   F\nZing nog eens mee\n'.repeat(3) + '[Solo]\n' + 'F G C\n'.repeat(7));
  const f = stageFit(song.sections, wide, opts, false);
  assert.deepEqual([f.pages, f.columns, f.font], [1, 3, 30]);
  const parts = f.blocks.filter(b => b.seq === 1);
  assert.deepEqual(parts.map(b => b.section.lines.length), [4, 4]);
  assert.deepEqual(parts.map(b => b.at), [12, undefined]);
  assert.deepEqual(parts.flatMap(b => b.keys!), lineKeys(song.sections[1].lines));
  assert.deepEqual(f.placed.slice(0, 3).map(p => p.col), [0, 0, 1]);
  assert.deepEqual(parts.flatMap(b => b.section.lines), song.sections[1].lines);
  assert.equal(stageFit(song.sections, wide, opts, true).blocks.length, 4);
  // The same chord cycles can be spread across uneven numbers of lyric lines.
  const uneven = structuredClone(song.sections);
  uneven[1].lines.splice(3, 0, {kind: 'lyric', lyric: 'Nog even'});
  const g = stageFit(uneven, {...wide, height: 946}, {...opts, columns: [3], minFont: 30, maxFont: 30, readable: 35}, false);
  assert.deepEqual(g.blocks.filter(b => b.seq === 1).map(b => b.section.lines.length), [5, 4]);
  // A different second half gives no authority to split.
  const changed = structuredClone(song.sections);
  changed[1].lines[6] = {kind: 'pair', chords: 'G7 C', lyric: 'De trein gaat naar huis'};
  assert.equal(stageFit(changed, wide, opts, false).blocks.filter(b => b.seq === 1).length, 1);
});

test('a verse shares a column at a complete cycle, with its annotation and source keys', () => {
  const verse = 'C    G\nKijk over de brug\nF    C\nHet water zakt\n';
  const frame = {width:1440, height:720, margin:18, gutter:32, headRows:3.2};
  const fixed = {...opts, minFont:30, readable:35, maxFont:30, columns:[2,3]};
  for (const [cycles, intro, expected] of [[3,1,[2,4]], [4,5,[2,6]], [5,3,[4,6]]] as const) {
    const song = parseSong('[Intro]\n'+'F G C\n'.repeat(intro)+'[Couplet @0:12]\n'+
      verse.repeat(cycles)+'>> zacht eindigen\n[Refrein]\n'+'Am   F\nBlijf even hier\n'.repeat(3)+'[Solo]\n'+'F G C\n'.repeat(5));
    const fit = stageFit(song.sections, frame, fixed, false);
    const parts = fit.blocks.filter(b=>b.seq===1);
    assert.deepEqual([fit.pages, fit.columns, fit.font], [1,3,30]);
    assert.deepEqual(parts.map(b=>b.section.lines.length), expected);
    assert.deepEqual(parts.map(b=>b.section.name), ['Couplet','Couplet (vervolg)']);
    assert.deepEqual(parts.map(b=>b.at), [12,undefined]);
    assert.deepEqual(parts.flatMap(b=>b.keys!), lineKeys(song.sections[1].lines));
    assert.equal(kantsOn.get(parts[1].section.lines.at(-1)!)?.[0].text, 'zacht eindigen');
    const html = renderPages(song,fit,frame,fixed,'px',{flow:fit.flow});
    assert.equal((html.match(/data-seq="1"/g) ?? []).length, 2);
    assert.match(html,/Couplet \(vervolg\)/);
  }
});

test('print continues an oversized unbroken verse without blank or clipped pages', () => {
  for (const lines of [45, 60, 92]) {
    const s = { ...verse(lines), at: 7 };
    const f = paperFit([s], a4(), PRINT);
    assert.equal(f.placed[0].page, 0, 'put music under the title');
    assert.equal(f.over, f.pages > PRINT.maxPages!);
    assert.deepEqual(f.blocks.flatMap(b => b.keys!), lineKeys(s.lines));
    assert.deepEqual(f.blocks.flatMap(b => b.section.lines), s.lines);
    assert.deepEqual(f.blocks.filter(b => b.at !== undefined).map(b => b.at), [7]);
    for (const p of f.placed) {
      const row = f.font * PRINT.lineHeight;
      const bottom = a4().margin + (p.page ? 0 : stageHeader(a4(), row)) + (p.y + f.blocks[p.block].rows) * row;
      assert.ok(bottom <= a4().height - a4().margin + .01, 'last line fits above the footer');
    }
  }
});

test('a run of adjacent tab staves breaks only between complete tunings', () => {
  const song = parseSong('[Solo]\n' + Array.from('eBGDAE'.repeat(16), s => s + '|' + '--3--5----7-'.repeat(6) + '|').join('\n'));
  const paper = paperFit(song.sections, a4(), PRINT);
  const stage = stageFit(song.sections, wide, opts, false);
  assert.ok(paper.flow && [...paper.flow.values()].flat().every(p => p.scale * paper.font >= PRINT.minFont),
    'use the second sheet before shrinking tab digits below the print minimum');
  for (const f of [paper, stage]) {
    assert.ok(!f.over && f.split);
    assert.equal(f.blocks.flatMap(b => b.section.lines).length, 96);
    for (const b of f.blocks) assert.equal(b.section.lines.length % 6, 0);
  }
});

const fixture = () => readFileSync(join(dirname(fileURLToPath(import.meta.url)), '../../../testdata/staff/fade.txt'), 'utf8');

test('a staff shrunk to fit a phone keeps the stroke weight of the page text', () => {
  // Every column carries a note on some string: no rest to wrap at, so the stage shrinks it.
  const dense = [...'eBGDAE'].map((n, i) => n + '|' + Array.from({ length: 72 }, (_, c) => (c % 6 === i ? '3' : '-')).join('') + '|').join('\n');
  const song = parseSong('[Riff]\n' + dense + '\n');
  const f = stageFit(song.sections, phone, scroll, true);
  const tab = song.sections[0].lines.find(l => l.kind === 'tab')!;
  const [slice] = f.flow.get(tab)!;
  assert.ok(slice.scale < 0.6, `the staff is shrunk (${slice.scale})`);
  const html = renderPages(song, f, phone, scroll, 'px', { flow: f.flow });
  const rows = html.match(/<div class="ak-tb ak-st"[^>]*>/g) ?? [];
  assert.equal(rows.length, 6);
  for (const r of rows) {
    const size = /font-size:([\d.]+)%/.exec(r), sw = /--ak-sw:([\d.]+)/.exec(r);
    assert.ok(size && sw, r);
    assert.ok(Math.abs(+size[1] / 100 * +sw[1] - 1) < 0.01, 'strokes scale back to the page font: ' + r);
  }
  assert.equal((html.match(/--ak-sw/g) ?? []).length, 6);
  // Strings, bars and the palm-mute line read the factor; SVG signs keep the size of the frets.
  for (const cls of ['ak-sl', 'ak-sb', 'ak-sbh', 'ak-sm']) assert.match(STAFF_CSS, new RegExp(`\\.${cls}[^}]*max\\(var\\(--ak-px,0px\\),calc\\(var\\(--ak-sw,1\\)`), cls);
  // A page drawn smaller on screen keeps its staff lines a whole screen pixel.
  assert.equal(strokeFloor(0.5), '2px');
  assert.equal(strokeFloor(0.746), '2px');
  assert.equal(strokeFloor(0.357), '3px');
  assert.equal(strokeFloor(1.25), '1px');
});

test('golden: a staff with bars only at its ends wraps at rests on a phone and stays full size', () => {
  const song = parseSong(fixture());
  const tabs = song.sections[0].lines.filter(l => l.kind === 'tab') as { kind: 'tab'; text: string }[];
  let out = '';
  for (const [name, frame, o, sc] of [['phone', phone, scroll, true], ['wide', wide, opts, false]] as const) {
    const f = stageFit(song.sections, frame, o, sc);
    const parts = f.flow.get(tabs[0])!;
    out += `== ${name} font ${f.font}\n`;
    for (const p of parts) {
      out += `-- ${p.start}-${p.end} scale ${+p.scale.toFixed(3)}\n`;
      for (const t of tabs) out += (p.start ? t.text.slice(0, 1) : '') + t.text.slice(p.start, p.end) + '\n';
    }
    // Frets at the page's size or a readable share of it; all strings in every piece; the count with the last piece.
    assert.ok(parts.every(p => p.scale >= STAFF_READABLE), name);
    const html = renderPages(song, f, frame, o, 'px', { flow: f.flow });
    assert.equal((html.match(/class="ak-tb ak-st"/g) ?? []).length, 6 * parts.length, name);
    assert.equal((html.match(/class="ak-st2"/g) ?? []).length, 1, name);
    if (parts.length > 1) {
      assert.equal((html.match(/class="ak-sn"/g) ?? []).length, 6 * parts.length, 'names repeat on every piece');
      // A piece cut at a rest opens with a system line; a chord name over the staff is never cut in two.
      assert.ok(parts.slice(1).every(p => tabs.every(t => /[-]/.test(t.text[p.start]))));
    }
  }
  const gf = join(dirname(fileURLToPath(import.meta.url)), '../../../testdata/staff/fade.phone.golden.txt');
  if (process.env.UPDATE || !existsSync(gf)) writeFileSync(gf, out);
  assert.equal(out, readFileSync(gf, 'utf8'), 'fade.phone.golden.txt differs (UPDATE=1 to accept)');
});

// P51. A short chart with a drawn staff under a big grip strip (testdata/stage/vamp.txt).
const vamp = () => parseSong(readFileSync(join(dirname(fileURLToPath(import.meta.url)), '../../../testdata/stage/vamp.txt'), 'utf8'));
// The strip as songs.ts builds it for six diagrams at 160% (sheetStrip's sizes), beside the title when there is room.
function stripFrame(width: number, height: number) {
  const w = Math.min(width, height) / 11 * 1.6, gap = w * 0.12, room = width - 36;
  const per = Math.max(1, Math.floor((room + gap) / (w + gap))), rows = Math.ceil(6 / per);
  const span = Math.ceil(6 * (w + gap)) + 1, inline = room - span >= Math.max(360, width * 0.4);
  return { width, height, margin: 18, gutter: 32, headRows: 3.2, headExtra: rows * w * 182 / 148 + rows * gap, stripWidth: inline ? span : 0, stripSpan: span };
}

test('golden: a short chart under a big grip strip flows without blank bands on screen', () => {
  const song = vamp();
  let out = '';
  for (const [w, h] of [[1440, 844], [1024, 712], [1512, 926]] as const) {
    const frame = stripFrame(w, h), f = stageFit(song.sections, frame, opts, false), row = f.font * opts.lineHeight;
    const colW = (frame.width - 2 * frame.margin - (f.columns - 1) * frame.gutter) / f.columns;
    out += `== ${w}x${h} font ${f.font} columns ${f.columns} pages ${f.pages}\n`;
    for (const p of f.placed) out += `p${p.page} c${p.col} y ${p.y.toFixed(2)} rows ${f.blocks[p.block].rows.toFixed(2)} ${f.blocks[p.block].section.name}\n`;
    assert.equal(f.pages, 1, `one screen at ${w}`);
    for (let c = 0; c < f.columns; c++) {
      const x0 = c * (colW + frame.gutter), mine = f.placed.filter(p => p.col === c && p.page === 0);
      // A column clear of the diagrams starts right under the title.
      const clear = frame.stripWidth ? x0 + colW <= frame.width - 2 * frame.margin - frame.stripWidth : x0 >= frame.stripSpan;
      assert.equal(stageHeader(frame, row, x0, x0 + colW), frame.headRows * row + (clear ? 0 : frame.stripWidth ? Math.max(0, frame.headExtra - frame.headRows * row) : frame.headExtra));
      // Blocks follow each other at the usual gap: no blank band inside a column.
      for (let i = 1; i < mine.length; i++) {
        const prev = mine[i - 1], gap = mine[i].y - prev.y - f.blocks[prev.block].rows;
        assert.ok(gap <= 0.7 + 1e-6, `gap ${gap} at ${w} column ${c}`);
      }
      // Every block fits under the head of its own column.
      for (const p of mine) assert.ok((stageHeader(frame, row, x0, x0 + colW) / row + p.y + f.blocks[p.block].rows) * row <= h - 2 * frame.margin - 46 + 1e-6);
    }
    // The staff never splits: whole six-string systems in every block.
    for (const b of f.blocks) assert.equal(b.section.lines.filter(l => l.kind === 'tab').length % 6, 0);
    const html = renderPages(song, f, frame, opts, 'px', { flow: f.flow });
    assert.equal((html.match(/class="ak-b /g) ?? []).length + (html.match(/class="ak-b"/g) ?? []).length, f.placed.length);
  }
  const gf = join(dirname(fileURLToPath(import.meta.url)), '../../../testdata/stage/vamp.golden.txt');
  if (process.env.UPDATE || !existsSync(gf)) writeFileSync(gf, out);
  assert.equal(out, readFileSync(gf, 'utf8'), 'vamp.golden.txt differs (UPDATE=1 to accept)');
});

test('a section that does not fit what is left of a column continues in the next one, on the same screen', () => {
  // The strip leaves a short first screen: the staff and its verse cannot sit whole under the intro.
  const f = stageFit(vamp().sections, stripFrame(1024, 712), opts, false);
  const a = f.blocks.findIndex(b => b.section.name === 'A'), next = f.blocks[a + 1];
  assert.equal(next.section.name, 'A (vervolg)');
  const pa = f.placed.find(p => p.block === a)!, pn = f.placed.find(p => p.block === a + 1)!;
  assert.deepEqual([pa.page, pa.col + 1, pn.y], [pn.page, pn.col, 0], 'the continuation opens the next column of the same screen');
  assert.ok(f.blocks[a].section.lines.slice(0, 6).every(l => l.kind === 'tab'), 'the staff stays with the heading');
  // A song that fits whole keeps its sections whole.
  const whole = stageFit(vamp().sections, { ...wide, headExtra: 0, stripWidth: 0 }, opts, false);
  assert.ok(!whole.blocks.some(b => /vervolg/.test(b.section.name)));
});

test('the grip strip wraps exactly where it counts: the gap sits only between diagrams', () => {
  const items = Array.from({ length: 6 }, (_, i) => ({ sym: 'X' + i, grip: null, source: 'none' as const, section: null }));
  // Six diagrams of 100 with a gap of 12 need 6 * 100 + 5 * 12 = 660: one row in 660, two in 659.
  const one = sheetStrip(items, { lefty: false, lab: 'g' }, 660, 100, 'px'), two = sheetStrip(items, { lefty: false, lab: 'g' }, 659, 100, 'px');
  const cell = 100 * 182 / 148;
  assert.ok(Math.abs(one.height - (cell + 12)) < 1e-6 && Math.abs(two.height - (2 * cell + 24)) < 1e-6, `${one.height} ${two.height}`);
  assert.match(one.html, /^<div class="ak-gw" style="display:flex;flex-wrap:wrap;align-content:flex-start;gap:12px/);
  assert.doesNotMatch(one.html, /margin-right/);
});
