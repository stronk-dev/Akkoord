import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseSong, kantOf, lineKinds } from './parse.ts';
import { kantAt, kantEnd, setKant, isHeadRow } from './kant.ts';
import { toChordPro, fromChordPro } from './chordpro.ts';
import { renderPages } from './render.ts';
import { fit, a4, PRINT, blocks, pack, hasKant, KANT_SIDE, KANT_DOT } from './layout.ts';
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
  assert.match(html, /class="ak-kt ak-ks" data-kr="\d+"[^>]*>Fuzz aan · ingetogen, bouwt op</);
  assert.match(html, /class="ak-kb"/);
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
  assert.match(html, /<span class="ak-kc" data-kr="\d+"[^>]*>.*Fuzz aan/);
  assert.match(html, /<button type="button" class="ak-kd" data-kr="\d+"[^>]*aria-label="Kanttekening: samen stoppen"/);
  assert.doesNotMatch(html, /class="ak-kt/);
});
