import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseSong, kantsOn, lineKinds, headerLine, headerName, arranged, type Line } from './parse.ts';
const kantOf = { get: (l: Line) => (kantsOn.get(l) ?? []).map(k => k.text).join(' · ') || undefined };
import { kantAt, kantEnd, setKant, isHeadRow, kantSpans, addKant, editKant, removeKant, respanKant } from './kant.ts';
import { toChordPro, fromChordPro } from './chordpro.ts';
import { renderPages } from './render.ts';
import { fit, a4, PRINT, blocks, pack, hasKant, KANT_SIDE, KANT_DOT, KANT_MID, kantMargin } from './layout.ts';
import { transposeSource } from './edit.ts';

const SONG = `Title: Zomerregen
Key: Am

[Couplet 1]
Am        F
Regen op het dak
C         G
valt zacht

[Refrein]
>> Fuzz aan · ingetogen, bouwt op
F    G
Laat maar komen
>> samen stoppen
e|--0--3--|
B|--1--3--|
G|--2--0--|
D|--2--0--|
A|--0--2--|
E|-----3--|
>> laat ringen
`;

test('a ">>" line under a header is the section\'s kanttekening, under a line that line\'s', () => {
  const s = parseSong(SONG);
  const ref = s.sections.find(x => x.name === 'Refrein')!;
  assert.equal(ref.kant, 'Fuzz aan · ingetogen, bouwt op');
  const pair = ref.lines.find(l => l.kind === 'pair')!;
  assert.equal(kantOf.get(pair), 'samen stoppen');
  const tabs = ref.lines.filter(l => l.kind === 'tab');
  assert.equal(tabs.length, 6, 'the staff stays whole');
  assert.equal(kantOf.get(tabs[5]), 'laat ringen');
  // Nothing of it reaches the lines themselves (no lyric, no note).
  assert.ok(!ref.lines.some(l => l.kind === 'note' || (l.kind === 'lyric' && l.lyric.includes('>'))));
  assert.equal(s.sections[0].kant, undefined);
  assert.equal(lineKinds(SONG)[SONG.split('\n').indexOf('>> samen stoppen')].kind, 'note', 'highlighted as a note in the editor');
});

test('a chord line above a ">>" line stays a chord line, and the note is not transposed', () => {
  const t = transposeSource('[A]\nAm   F\n>> naar Am terug\n', 2);
  assert.ok(t.includes('Bm   G'));
  assert.ok(t.includes('>> naar Am terug'));
});

test('setKant writes, replaces and removes one ">>" line under the header or line', () => {
  const lines = SONG.split('\n'), head = lines.indexOf('[Couplet 1]'), chordRow = head + 1;
  assert.ok(isHeadRow(SONG, head) && !isHeadRow(SONG, chordRow));
  const a = setKant(SONG, head, '  Clean,\n zacht ');
  assert.ok(a.includes('[Couplet 1]\n>> Clean, zacht\nAm'));
  assert.equal(kantAt(a, head), 'Clean, zacht');
  // A pair: under its lyric.
  assert.equal(kantEnd(a, chordRow + 1), chordRow + 2);
  const b = setKant(a, chordRow + 1, 'stop op 4');
  assert.ok(b.includes('Regen op het dak\n>> stop op 4\nC'));
  assert.equal(kantAt(b, chordRow + 1), 'stop op 4');
  // Replace, then remove.
  const ref = SONG.split('\n').indexOf('[Refrein]');
  const c = setKant(SONG, ref, 'Fuzz uit');
  assert.equal(parseSong(c).sections[1].kant, 'Fuzz uit');
  assert.equal(c.split('\n').filter(l => l.startsWith('>>')).length, 3);
  const d = setKant(SONG, ref, '');
  assert.equal(parseSong(d).sections[1].kant, undefined);
  // A tab staff: under its last string, whichever string was picked.
  const e = SONG.split('\n'), eRow = e.findIndex(l => l.startsWith('e|'));
  assert.equal(kantAt(SONG, eRow), 'laat ringen');
  assert.ok(setKant(SONG, eRow, 'palm mute').includes('E|-----3--|\n>> palm mute'));
  // Nothing to note on an empty row.
  assert.equal(setKant(SONG, 2, 'x'), SONG);
});

test('kanttekeningen survive a ChordPro round trip', () => {
  const cp = toChordPro(SONG);
  assert.ok(cp.includes('{comment: >> Fuzz aan · ingetogen, bouwt op}'));
  const back = parseSong(fromChordPro(cp));
  const ref = back.sections.find(x => x.name === 'Refrein')!;
  assert.equal(ref.kant, 'Fuzz aan · ingetogen, bouwt op');
  assert.equal(kantOf.get(ref.lines.find(l => l.kind === 'pair')!), 'samen stoppen');
  // A plain comment stays a note.
  assert.ok(fromChordPro('{start_of_verse}\n{c: stil}\nla\n{end_of_verse}').includes('> stil'));
});

test('a song with kanttekeningen gets a margin; the text column is narrower and nothing overlaps', () => {
  const s = parseSong(SONG);
  assert.ok(hasKant(s.sections));
  assert.ok(!hasKant(parseSong('[A]\nAm\nla\n> gewone notitie').sections));
  const plain = a4(), side = { ...a4(), kant: KANT_SIDE };
  const f = fit(s.sections, side, PRINT);
  const html = renderPages(s, f, side, PRINT, 'pt');
  assert.match(html, /class="ak-kt ak-ks" data-kh="\d+"[^>]*>Fuzz aan · ingetogen, bouwt op</);
  assert.match(html, /class="ak-kb ak-kbs"/);
  assert.match(html, /class="ak-kt" data-kr="\d+"[^>]*>samen stoppen</);
  assert.match(html, /padding-right:/);
  // Without kanttekeningen no margin at all.
  const p = parseSong('[A]\nAm\nla');
  assert.doesNotMatch(renderPages(p, fit(p.sections, plain, PRINT), plain, PRINT, 'pt'), /padding-right|ak-kt/);
  // Stacked notes: each starts at or below the one before.
  const tops = [...html.matchAll(/class="ak-kt"[^>]*style="top:([\d.]+)pt/g)].map(m => +m[1]);
  for (let i = 1; i < tops.length; i++) assert.ok(tops[i] >= tops[i - 1]);
  // The margin narrows the text: a line that fits a plain column does not fit beside a margin at the same size.
  const wide = parseSong('[A]\n' + 'x'.repeat(70) + '\n>> cue');
  const bs = blocks(wide.sections);
  assert.ok(pack(bs, plain, 12, 1, PRINT));
  assert.equal(pack(bs, { ...plain, kant: KANT_SIDE }, 12, 1, PRINT), null);
});

test('on a phone the margin is a marker: the line gets a button, the section a chip on its header', () => {
  const s = parseSong(SONG), fr = { ...a4(), kant: KANT_DOT };
  const html = renderPages(s, fit(s.sections, fr, PRINT), fr, PRINT, 'px');
  assert.match(html, /<span class="ak-kc" data-kh="\d+"[^>]*>.*Fuzz aan/);
  assert.match(html, /<button type="button" class="ak-kd" data-kr="\d+"[^>]*aria-label="Kanttekening: samen stoppen"/);
  assert.doesNotMatch(html, /class="ak-kt/);
});

const RUN = `Title: Rondje
[Couplet]
Am        F
Regen op het dak
>> fuzz aan {
C         G
valt zacht op straat
Am        F
alles wat er komt
>> }
G
laatste regel
`;

test('">> text {" … ">> }" covers the lines in between; every covered line knows its note', () => {
  const s = parseSong(RUN), sec = s.sections[0], pairs = sec.lines.filter(l => l.kind === 'pair');
  assert.equal(pairs.length, 4);
  assert.equal(kantsOn.get(pairs[0]), undefined);
  const k = kantsOn.get(pairs[1])![0];
  assert.equal(k.text, 'fuzz aan');
  assert.equal(k.from, pairs[1]); assert.equal(k.to, pairs[2]); assert.ok(k.run);
  assert.equal(kantsOn.get(pairs[2])![0], k);
  assert.ok(!sec.lines.some(l => l.kind === 'note' || (l.kind === 'lyric' && l.lyric.includes('}'))), 'markers are not lines');
  // An unclosed run ends with its section.
  const open = parseSong('[A]\nla\n>> stil {\nlo\nli\n[B]\nlu');
  const a = open.sections[0].lines, ka = kantsOn.get(a[1])![0];
  assert.equal(ka.to, a[2]); assert.equal(kantsOn.get(open.sections[1].lines[0]), undefined);
});

test('kantSpans, addKant, editKant, removeKant and respanKant edit the text', () => {
  const rows = RUN.split('\n'), first = rows.indexOf('Am        F'), second = rows.indexOf('C         G'), last = rows.indexOf('G');
  const spans = kantSpans(RUN);
  assert.equal(spans.length, 1);
  assert.deepEqual({ ...spans[0] }, { text: 'fuzz aan', row: rows.indexOf('>> fuzz aan {'), end: rows.indexOf('>> }'), from: second, to: second + 3, anchor: undefined, section: 'Couplet', whole: false });
  // Two lines: a run before the first and its end after the last.
  const plain = RUN.replace('>> fuzz aan {\n', '').replace('>> }\n', ''), pr = plain.split('\n');
  const add = addKant(plain, pr.indexOf('Am        F'), pr.indexOf('C         G'), 'rustig opbouwen')!;
  assert.ok(add.text.includes('[Couplet]\n>> rustig opbouwen {\nAm        F\nRegen op het dak\nC         G\nvalt zacht op straat\n>> }'), add.text);
  assert.equal(add.text.split('\n')[add.row], '>> rustig opbouwen {');
  // One line: a single note under it. The whole section: under the header.
  assert.ok(addKant(plain, pr.indexOf('G'), pr.indexOf('G'), 'stop')!.text.includes('laatste regel\n>> stop'));
  assert.ok(addKant(plain, pr.indexOf('[Couplet]'), pr.indexOf('[Couplet]'), 'zacht')!.text.includes('[Couplet]\n>> zacht\nAm'));
  assert.ok(addKant(plain, pr.indexOf('Am        F'), pr.indexOf('G'), 'alles')!.text.includes('[Couplet]\n>> alles\nAm'), 'first to last line is the whole section');
  // Edit keeps the run, removing takes both markers.
  const ed = editKant(RUN, spans[0].row, 'fuzz uit');
  assert.ok(ed.includes('>> fuzz uit {') && ed.includes('>> }'));
  assert.equal(removeKant(RUN, spans[0].row), plain);
  // Respan: same note, other lines.
  const re = respanKant(RUN, spans[0].row, first, second)!;
  assert.ok(re.text.includes('>> fuzz aan {\nAm        F\nRegen op het dak\nC         G\nvalt zacht op straat\n>> }'), re.text);
  assert.equal(kantSpans(re.text).length, 1);
  void last;
});

test('a run survives ChordPro, and the scat never shows it', () => {
  const back = parseSong(fromChordPro(toChordPro(RUN)));
  const pairs = back.sections[0].lines.filter(l => l.kind === 'pair');
  const k = kantsOn.get(pairs[1])![0];
  assert.equal(k.text, 'fuzz aan'); assert.equal(k.to, pairs[2]);
  assert.equal(kantsOn.get(pairs[0]), undefined);
});

test('a brace spans exactly the covered lines, also across a column break', () => {
  const s = parseSong(RUN), fr = { ...a4(), kant: KANT_SIDE };
  const html = renderPages(s, fit(s.sections, fr, PRINT), fr, PRINT, 'pt');
  const m = /class="ak-kb" data-kr="(\d+)" style="right:[^;]+;top:([\d.]+)pt;height:([\d.]+)pt"/.exec(html)!;
  assert.ok(m, html);
  const row = PRINT.lineHeight * fit(s.sections, fr, PRINT).font;
  // Header (1.15) + first pair (2): the brace starts at the second pair and is two pairs (4 rows) high, less its insets.
  assert.ok(Math.abs(+m[2] - (3.15 + 0.12) * row) < 0.5, `top ${m[2]}`);
  assert.ok(Math.abs(+m[3] - (4 - 0.24) * row) < 0.5, `height ${m[3]}`);
  assert.match(html, /class="ak-kt" data-kr="\d+"[^>]*>fuzz aan</);
});

test('a narrow pane keeps the note written out; only a phone gets the marker strip', () => {
  assert.equal(kantMargin(1000), KANT_SIDE);
  assert.equal(kantMargin(520), KANT_MID);
  assert.equal(kantMargin(360), KANT_DOT);
  const s = parseSong(SONG), fr = { ...a4(), width: 520, kant: KANT_MID };
  assert.match(renderPages(s, fit(s.sections, fr, PRINT), fr, PRINT, 'px'), /class="ak-kt"[^>]*>samen stoppen</);
});

test('a comment after a section header: the name stays, the comment shows quietly', () => {
  assert.deepEqual(headerLine('[Refrein] fuzz aan'), { raw: 'Refrein', remark: 'fuzz aan' });
  assert.deepEqual(headerLine('[Refrein @1:02]  rustig'), { raw: 'Refrein @1:02', remark: 'rustig' });
  assert.equal(headerName(headerLine('[Refrein @1:02]  rustig')!.raw).name, 'Refrein');
  assert.equal(headerLine('[Am] la la la'), null, 'an inline ChordPro chord is not a header');
  assert.equal(headerLine('[Intro] Am  G  C'), null, 'chords after a header are not a comment');
  const src = 'Title: X\nOrder: Couplet, Refrein\n[Couplet]\nla\n[Refrein] fuzz aan\nAm\nlo\n';
  const s = parseSong(src), ref = s.sections[1];
  assert.equal(ref.name, 'Refrein'); assert.equal(ref.remark, 'fuzz aan');
  assert.equal(arranged(s).length, 2, 'Order: still finds it by name');
  assert.deepEqual(s.warnings, []);
  const html = renderPages(s, fit(s.sections, a4(), PRINT), a4(), PRINT, 'pt');
  assert.match(html, />Refrein <span class="ak-rm">fuzz aan<\/span>/);
  assert.ok(toChordPro(src).includes('{start_of_chorus: Refrein}\n{comment: fuzz aan}'));
  // The scat (Go, internal/scat TestDropsRunsAndHeaderComments) keeps the name only.
});
