import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, readdirSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseSong, tabRows, lineKinds } from './parse.ts';
import { staffGroups, staffSlices, staffRowHtml, parseStaff, STAFF_CSS, type Mark } from './staff.ts';
import { transposeTabLines } from './tabs.ts';

const dir = join(dirname(fileURLToPath(import.meta.url)), '../../../testdata/staff');

const mark = (m: Mark) => {
  switch (m.k) {
    case 'fret': return `${m.text}@${m.col}`;
    case 'bar': return `|${m.len > 1 ? m.len : ''}@${m.col}`;
    case 'slur': return `${m.text}@${m.col}(${m.from}-${m.to})`;
    case 'slide': return `${m.up ? '/' : '\\'}@${m.col}(${m.from}-${m.to})`;
    case 'vib': return `~${m.len}@${m.col}`;
    case 'glyph': return `'${m.text}'@${m.col}`;
    default: return `${m.k}@${m.col}`;
  }
};

/** A plain description of what the sheet draws for every staff of a song. */
function describe(src: string): string {
  let out = '';
  for (const s of parseSong(src).sections)
    for (const g of staffGroups(s.lines)) {
      out += `== ${s.name} lines ${g.from}-${g.to}${g.chord !== undefined ? ' chord ' + g.chord : ''}\n`;
      if (!g.staff) { out += 'text\n'; continue }
      out += `width ${g.staff.width} head ${g.staff.head} cuts ${g.staff.cuts.join(',')}\n`;
      for (const r of g.staff.rows)
        out += `${r.annot ? 'annot' : `[${r.name}]`} ${r.start}-${r.end}${r.tail ? ' tail ' + r.tail.text : ''}: ${r.marks.map(mark).join(' ')}\n`;
    }
  return out;
}

test('golden staves', () => {
  for (const f of readdirSync(dir).filter(f => f.endsWith('.txt') && !f.endsWith('.golden.txt'))) {
    const got = describe(readFileSync(join(dir, f), 'utf8'));
    const gf = join(dir, f.replace(/\.txt$/, '.golden.txt'));
    if (process.env.UPDATE || !existsSync(gf)) writeFileSync(gf, got);
    assert.equal(got, readFileSync(gf, 'utf8'), `${f} differs from golden (UPDATE=1 to accept)`);
  }
});

test('detection: loose forms only in a run of four, a lone line is never a staff', () => {
  assert.deepEqual(tabRows(['|---3---|', '|---3---|', '|---3---|']), [0, 0, 0]);
  assert.deepEqual(tabRows(['|---3---|', '|---3---|', '|---3---|', '|---3---|']), [1, 1, 1, 1]);
  assert.deepEqual(tabRows(['| C . . . | G . . . |', '| C . . . | G . . . |', '| Am | F |', '| Am | F |']), [0, 0, 0, 0]);
  assert.deepEqual(tabRows(['e  --0--', 'Een regel tekst']), [0, 0]);
  const solo = parseSong('[A]\ne|--3--0--|\nwoorden hier\n');
  const g = staffGroups(solo.sections[0].lines);
  assert.equal(g.length, 1);
  assert.equal(g[0].staff, null, 'one named line stays text');
  // The editor's line kinds follow the same rule.
  assert.deepEqual(lineKinds('[A]\n|--3--|\n|--3--|\n|--3--|\n|--3--|\n').map(k => k.kind), ['header', 'tab', 'tab', 'tab', 'tab', 'blank']);
});

test('wrapping cuts at shared bars and repeats the names', () => {
  const st = parseStaff(['e|-0-|-1-|-2-|-3-|', 'B|-0-|-1-|-2-|-3-|'])!;
  assert.deepEqual(st.cuts, [5, 9, 13]);
  assert.deepEqual(staffSlices(st, 10), [{ start: 0, end: 10, width: 10 }, { start: 9, end: 18, width: 10 }]);
  assert.deepEqual(staffSlices(st, 40), [{ start: 0, end: 18, width: 18 }]);
  const piece = staffRowHtml(st, 0, 9, 18);
  assert.match(piece, /class="ak-sn"[^>]*><span>e</, 'a wrapped piece repeats the string name');
  assert.match(piece, /class="ak-sr">e\|-0-\|-1-\|-2-\|-3-\|</, 'the original line is the text alternative');
  assert.doesNotMatch(piece, />0</, 'frets of the first piece stay out');
});

test('drawing: string segments, frets, bars across the staff, techniques', () => {
  const st = parseStaff(['e|-5h7-|', 'B|-8b9-|', 'G|-x---|'])!;
  const top = staffRowHtml(st, 0), mid = staffRowHtml(st, 1), low = staffRowHtml(st, 2);
  assert.match(top, /ak-sl/);
  assert.match(top, /class="ak-sf"[^>]*>5</);
  assert.match(top, /ak-sc/, 'hammer-on arc');
  assert.match(top, /class="ak-sb" style="[^"]*top:50%/, 'top string: bar starts at its line');
  assert.match(mid, /class="ak-sb" style="[^"]*top:0;height:100%/);
  assert.match(low, /class="ak-sb" style="[^"]*top:0;height:50%/);
  assert.match(mid, /M1 7C5/, 'bend arrow');
  assert.match(low, /ak-sx/, 'muted note');
});

test('transposing a nameless staff keeps its form', () => {
  const lines = ['|-----0-----|', '|---1---1---|', '|-2-------2-|', '|-----------|', '|-3---------|', '|-----------|'];
  const r = transposeTabLines(lines, 2);
  assert.equal(r.lines.length, 6);
  assert.equal(r.lines[0], '|-----2-----|');
  assert.equal(r.lines[4], '|-5---------|');
});

test('a repeat count, names and palm mute keep their column at their smaller size', () => {
  // The count sits after the closing bar; positions are ch of the row, so the
  // smaller text goes in an inner span instead of shrinking the ch unit.
  const fixture = readFileSync(join(dir, 'fade.txt'), 'utf8');
  const [g] = staffGroups(parseSong(fixture).sections[0].lines);
  const d = g.staff!.rows.findIndex(r => r.tail);
  assert.equal(g.staff!.rows[d].tail!.col, 76);
  const html = staffRowHtml(g.staff!, d);
  assert.match(html, /<span class="ak-st2" style="left:76ch;width:2ch"><span>×4<\/span><\/span>/);
  for (const cls of ['ak-st2', 'ak-sa', 'ak-sn']) {
    assert.match(STAFF_CSS, new RegExp(`\\.${cls}>span\\{font-size:`), cls);
    assert.doesNotMatch(STAFF_CSS, new RegExp(`\\.${cls}\\{[^}]*font-size`), cls);
  }
  const pm = parseStaff(['  PM----', 'e|--3--|', 'B|--1--|'], [2, 1, 1])!;
  assert.match(staffRowHtml(pm, 0), /class="ak-sa" style="left:2ch;width:2ch"><span>PM</);
});
