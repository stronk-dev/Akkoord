import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseSong } from './parse.ts';
import { renamedPicks, resolve, chordStrip, pick, libraryGrip, transposeSheet, type Grip } from './resolve.ts';

const song = parseSong('C#m  x46654\n[Verse]\nF#m   C#m\nla la\n[Chorus]\nF#m  E/G#\nla la\n');
const barre: Grip = { n: 'F#m', b: 2, f: [2, 4, 4, 2, 2, 2], g: [1, 3, 4, 1, 1, 1] };
const open: Grip = { n: 'F#m', b: 1, f: [-1, -1, 4, 2, 2, 2], g: [0, 0, 3, 1, 1, 1] };

test('falls back: text grip table, then library', () => {
  const c = resolve('C#m', 'Verse', [], song);
  assert.equal(c.source, 'text');
  assert.deepEqual(c.grip!.f, [-1, 4, 6, 6, 5, 4]);
  const f = resolve('F#m', 'Verse', [], song);
  assert.equal(f.source, 'library');
  assert.ok(f.grip);
  assert.equal(resolve('Hmm', null, [], song).source, 'none');
});

test('slash chords use the base shape', () => {
  assert.ok(libraryGrip('E/G#'));
  assert.equal(libraryGrip('E/G#')!.n, 'E/G#');
});

test('song-wide pick, then a section override', () => {
  let sheet = pick([], 'F#m', open);
  assert.equal(resolve('F#m', 'Chorus', sheet, song).source, 'song');
  sheet = pick(sheet, 'F#m', barre, 'Chorus');
  assert.equal(resolve('F#m', 'Chorus', sheet, song).source, 'section');
  assert.deepEqual(resolve('F#m', 'Chorus', sheet, song).grip!.f, barre.f);
  assert.deepEqual(resolve('F#m', 'Verse', sheet, song).grip!.f, open.f);
  // re-picking replaces, clearing removes
  sheet = pick(sheet, 'F#m', null, 'Chorus');
  assert.equal(sheet.length, 1);
});

test('chord strip lists each chord once plus section overrides', () => {
  const sheet = pick(pick([], 'F#m', open), 'F#m', barre, 'Chorus');
  const s = chordStrip(song, sheet);
  assert.deepEqual(s.map(x => [x.sym, x.section, x.source]), [
    ['F#m', null, 'song'], ['C#m', null, 'text'], ['E/G#', null, 'library'], ['F#m', 'Chorus', 'section'],
  ]);
});

test('transposing carries movable picks, drops open shapes', () => {
  const sheet = [barre, open, { n: 'C#m', b: 1, f: [-1, 4, 6, 6, 5, 4], g: [0, 1, 3, 4, 2, 1], s: 'Verse' }];
  const out = transposeSheet(sheet, ['F#m', 'C#m'], ['Gm', 'Dm'], 1);
  assert.deepEqual(out.map(g => [g.n, g.f.join(' '), g.s ?? '']), [
    ['Gm', '3 5 5 3 3 3', ''], ['Gm', '-1 -1 5 3 3 3', ''], ['Dm', '-1 5 7 7 6 5', 'Verse'],
  ]);
  const open0: Grip = { n: 'Am', b: 1, f: [-1, 0, 2, 2, 1, 0], g: [0, 0, 2, 3, 1, 0] };
  assert.equal(transposeSheet([open0], ['Am'], ['Bbm'], 1).length, 0);
});

test('grips are per instrument: a ukulele pick never shows for guitar, and the other way round', async () => {
  const { useInstrument } = await import('../music/instrument.ts');
  const uke: Grip = { n: 'F#m', b: 1, f: [2, 1, 2, 0], g: [2, 1, 3, 0], i: 'ukulele' };
  let sheet = pick([], 'F#m', open);
  sheet = pick(sheet, 'F#m', uke);
  assert.equal(sheet.length, 2, 'both instruments keep their pick');
  assert.deepEqual(resolve('F#m', null, sheet, song).grip!.f, open.f);
  useInstrument('ukulele');
  try {
    assert.deepEqual(resolve('F#m', null, sheet, song).grip!.f, uke.f);
    assert.equal(resolve('C#m', null, [], song).source, 'library', 'the text grip table is guitar');
    assert.equal(resolve('C#m', null, [], song).grip!.f.length, 4);
    assert.equal(pick(sheet, 'F#m', null).length, 1, 'clearing clears only my instrument');
    assert.equal(pick(sheet, 'F#m', null)[0].i, undefined);
    useInstrument('bass');
    const b = libraryGrip('E/G#')!;
    assert.deepEqual(b.f, [4, -1, -1, -1], 'on bass a slash chord is its bass note');
    assert.equal(b.n, 'E/G#');
    assert.equal(resolve('F#m', null, sheet, song).source, 'library');
  } finally { useInstrument('guitar') }
  assert.equal(transposeSheet([{ ...uke, f: [2, 1, 2, 4] }], ['F#m'], ['Gm'], 1)[0].i, 'ukulele');
});

test('a section rename moves only unambiguous picks across instruments', () => {
  const picks = [{ ...barre, s: 'Verse' }, open, { ...open, s: 'Verse', i: 'ukulele' }];
  const renamed = parseSong('[Couplet]\nF#m  C#m\n\n[Chorus]\nF#m E/G#');
  const moved = renamedPicks(song, renamed, picks);
  assert.deepEqual(moved.map(g => g.s), ['Couplet', undefined, 'Couplet']);
  assert.equal(picks[0].s, 'Verse');
  for (const body of ['[Couplet]\nC#m F#m\n[Chorus]\nG', '[Couplet]\nF#m C#m\n[Couplet]\nG', '[Couplet]\nF#m C#m'])
    assert.equal(renamedPicks(song, parseSong(body), picks), picks);
  const existing = [...picks, { ...open, s: 'Couplet' }];
  assert.equal(renamedPicks(song, renamed, existing), existing);
});
