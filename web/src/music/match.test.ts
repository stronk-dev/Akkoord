import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseSong } from '../song/parse.ts';
import { resolve, type Grip } from '../song/resolve.ts';
import { chordId, sectionSeq, matchSection, findReeks, applyMatch, matchBefore, untouched, undoMatch, seedLines, seedSong, seedPicks, freeName, enough } from './match.ts';

// Barre shapes move; Em is open and does not.
const G: Grip = { n: 'G', b: 1, f: [3, 5, 5, 4, 3, 3], g: [1, 3, 4, 2, 1, 1] };
const D: Grip = { n: 'D', b: 1, f: [-1, 5, 7, 7, 7, 5], g: [0, 1, 2, 3, 4, 1] };
const Em: Grip = { n: 'Em', b: 1, f: [0, 2, 2, 0, 0, 0], g: [0, 2, 3, 0, 0, 0] };
const C: Grip = { n: 'C', b: 1, f: [-1, 3, 5, 5, 5, 3], g: [0, 1, 2, 3, 4, 1] };
const REEKS = [G, D, Em, C];

const SONG = `Titel: Proef
Order: Couplet, Refrein, Couplet

[Couplet]
G       D       Em      C
la la la lie, la la la lo

[Refrein]
A    E    F#m  D
la   la   la   la
A    E    F#m  D
la   la   la   la

[Brug]
G    D    Am   C
la

[Outro]
Em   C    G    D
la
`;

test('chordId ignores spelling', () => {
  assert.equal(chordId('Bb'), chordId('A#'));
  assert.equal(chordId('Am'), chordId('Amin'));
  assert.equal(chordId('CM7'), chordId('Cmaj7'));
  assert.notEqual(chordId('C'), chordId('Cm'));
  assert.notEqual(chordId('C/E'), chordId('C'));
});

test('a section reads as its chords, repeats collapsed', () => {
  const s = parseSong(SONG);
  assert.deepEqual(sectionSeq(s, 'Refrein'), ['A', 'E', 'F#m', 'D', 'A', 'E', 'F#m', 'D']);
  assert.deepEqual(sectionSeq(parseSong('[X]\nG G D D G\nla\n'), 'X'), ['G', 'D', 'G']);
  assert.equal(enough(4), 3); assert.equal(enough(2), 2); assert.equal(enough(8), 6);
});

test('exact match writes every grip as a section pick', () => {
  const s = parseSong(SONG), m = findReeks(s, REEKS);
  const c = m.find(x => x.section === 'Couplet')!;
  assert.equal(c.kind, 'exact'); assert.equal(c.semis, 0); assert.equal(c.hits, 4);
  assert.deepEqual(c.writes.map(w => w.sym), ['G', 'D', 'Em', 'C']);
  assert.deepEqual(c.skipped, []);
  const sheet = applyMatch([], c);
  assert.equal(sheet.length, 4);
  assert.ok(sheet.every(g => g.s === 'Couplet'));
  assert.deepEqual(resolve('D', 'Couplet', sheet, s).grip!.f, D.f);
  assert.equal(resolve('D', 'Refrein', sheet, s).source, 'library'); // other sections untouched
});

test('a loop may start anywhere: Em C G D is the same reeks', () => {
  const c = findReeks(parseSong(SONG), REEKS).find(x => x.section === 'Outro')!;
  assert.equal(c.kind, 'exact'); assert.equal(c.rotate, 2);
  assert.deepEqual(c.cells.map(x => x.have), ['Em', 'C', 'G', 'D']);
});

test('transposed match moves barre grips and leaves open shapes alone', () => {
  const c = findReeks(parseSong(SONG), REEKS).find(x => x.section === 'Refrein')!;
  assert.equal(c.kind, 'transposed'); assert.equal(c.semis, 2);
  assert.deepEqual(c.cells.map(x => x.have), ['A', 'E', 'F#m', 'D']);
  assert.deepEqual(c.writes.map(w => w.sym), ['A', 'E', 'D']);
  assert.deepEqual(c.writes[0].grip.f, [5, 7, 7, 6, 5, 5]); // G barre up two frets = A
  assert.deepEqual(c.skipped, [{ sym: 'F#m', why: 'open' }]); // open Em can't move to F#m
});

test('partial match: 3 of 4, and the chord that differs is never written', () => {
  const s = parseSong(SONG), c = findReeks(s, REEKS).find(x => x.section === 'Brug')!;
  assert.equal(c.kind, 'partial'); assert.equal(c.hits, 3); assert.equal(c.total, 4);
  assert.deepEqual(c.cells.map(x => x.ok), [true, true, false, true]);
  assert.deepEqual(c.writes.map(w => w.sym), ['G', 'D', 'C']);
  assert.deepEqual(c.skipped, [{ sym: 'Am', why: 'differs' }]);
  const sheet = applyMatch([], c);
  assert.ok(!sheet.some(g => g.n === 'Am' || g.n === 'Em'));
  // A chord that differs at one step but matched at another is written once, from the step that matched.
  const twice = matchSection(['G', 'D', 'G', 'C'], REEKS, 'X')!;
  assert.equal(twice.kind, 'partial');
  assert.deepEqual(twice.writes.map(w => w.sym), ['G', 'D', 'C']);
  assert.deepEqual(twice.writes[0].grip.f, G.f);
});

test('too little in common is no match; sections come out best first', () => {
  assert.equal(matchSection(['G', 'Bb', 'F', 'C'], REEKS), null); // 2 of 4
  assert.equal(matchSection(['G', 'Am', 'F', 'C'], REEKS)!.kind, 'transposed'); // D Em C G up a fourth
  assert.equal(matchSection(['G'], REEKS), null);
  assert.equal(matchSection(['G', 'D'], [G]), null); // a reeks needs two steps
  assert.deepEqual(findReeks(parseSong(SONG), REEKS).map(m => m.kind), ['exact', 'exact', 'transposed', 'partial']);
  // A section shorter than the reeks can still be partial.
  const short = matchSection(['G', 'D', 'Em'], REEKS, 'K')!;
  assert.equal(short.kind, 'partial'); assert.deepEqual(short.cells.map(c => c.have), ['G', 'D', 'Em', null]);
});

test('apply keeps other picks; undo restores only what is still ours', () => {
  const c = findReeks(parseSong(SONG), REEKS).find(x => x.section === 'Brug')!;
  const mine: Grip = { n: 'G', b: 1, f: [3, 2, 0, 0, 0, 3], g: [2, 1, 0, 0, 0, 3], s: 'Brug' };
  const other: Grip = { n: 'Am', b: 1, f: [-1, 0, 2, 2, 1, 0], g: [0, 0, 2, 3, 1, 0], s: 'Brug' };
  const start = [mine, other, { ...C, s: undefined } as Grip];
  const before = matchBefore(start, c);
  assert.deepEqual(before.map(b => [b.sym, !!b.was]), [['G', true], ['D', false], ['C', false]]);
  const after = applyMatch(start, c);
  assert.ok(after.some(g => g.n === 'Am' && g.s === 'Brug')); // the differing chord's own pick stays
  assert.deepEqual(after.find(g => g.n === 'G' && g.s === 'Brug')!.f, G.f);
  assert.ok(untouched(start, 'Brug', before));
  assert.ok(!untouched(after, 'Brug', before));
  // Someone changes the D pick after us: undo leaves theirs.
  const theirs = after.map(g => g.n === 'D' && g.s === 'Brug' ? { ...g, f: [-1, -1, 0, 2, 3, 2] } : g);
  const u = undoMatch(theirs, c, before);
  assert.deepEqual(u.kept, ['D']);
  assert.deepEqual(u.sheet.find(g => g.n === 'G' && g.s === 'Brug')!.f, mine.f);
  assert.ok(!u.sheet.some(g => g.n === 'C' && g.s === 'Brug'));
  assert.deepEqual(u.sheet.find(g => g.n === 'D' && g.s === 'Brug')!.f, [-1, -1, 0, 2, 3, 2]);
});

test('seeding: chord-only lines, bars per chord, grips as section picks', () => {
  assert.deepEqual(seedLines(['G', 'D', 'Em', 'C'], { section: 'Intro', bars: 1, beats: 4 }), ['| G . . . | D . . . | Em . . . | C . . . |']);
  assert.deepEqual(seedLines(['G', 'D'], { section: 'Intro', bars: 2, beats: 3 }), ['| G . . | % | D . . | % |']);
  const s = seedSong('Nieuw\nding', [...REEKS, { ...G, n: '' }], { section: 'Couplet', bars: 1, beats: 4 });
  assert.equal(s.skipped, 1);
  const song = parseSong(s.body);
  assert.equal(song.title, 'Nieuw ding');
  assert.deepEqual(sectionSeq(song, 'Couplet'), ['G', 'D', 'Em', 'C']);
  assert.ok(song.sections[0].lines.every(l => l.kind !== 'pair' && l.kind !== 'lyric'));
  assert.equal(s.picks.length, 4);
  assert.deepEqual(resolve('Em', 'Couplet', s.picks, song).source, 'section');
  // The seeded song finds its own reeks again.
  assert.equal(findReeks(song, REEKS)[0].kind, 'exact');
  assert.equal(seedPicks([], [G, { ...G, f: [3, 2, 0, 0, 0, 3] }], 'X').length, 1);
  assert.equal(freeName('Intro', ['Intro', 'Intro 2']), 'Intro 3');
  assert.equal(freeName(' ', []), 'Intro');
});
