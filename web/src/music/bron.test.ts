import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseSong } from '../song/parse.ts';
import { resolve, type Grip } from '../song/resolve.ts';
import { vormKey, pairKey, loopKey } from './vorm.ts';
import { songBron, collectieBron, mergeBronnen, gigSong, mixWalk, rememberedTempo, oldShapes, coverage, shapesOf, wisselKey } from './bron.ts';

const F: Grip = { n: 'F', b: 1, f: [1, 3, 3, 2, 1, 1], g: [1, 3, 4, 2, 1, 1] };
const Em: Grip = { n: 'Em', b: 1, f: [0, 2, 2, 0, 0, 0], g: [0, 2, 3, 0, 0, 0] };
const C: Grip = { n: 'C', b: 1, f: [-1, 3, 2, 0, 1, 0], g: [0, 3, 2, 0, 1, 0] };

const ONE = `Title: Een
Order: Couplet, Brug, Couplet

[Couplet]
C    Em   F    F
la la

[Brug]
F    Em
la
`;
const TWO = `Title: Twee

[Refrein]
Em   F    Em   F
la
`;
const res = (src: string, sheet: Grip[] = [F, Em, C]) => { const s = parseSong(src); return { s, r: (sym: string, sec: string) => resolve(sym, sec || null, sheet, s).grip } };

test('vorm keys: instrument and frets, not the name; pairs are unordered', () => {
  assert.equal(vormKey(F), 'guitar:1.3.3.2.1.1');
  assert.equal(vormKey({ ...F, n: 'Fmaj', g: [0, 0, 0, 0, 0, 0] }), vormKey(F));
  assert.equal(vormKey(C), 'guitar:x.3.2.0.1.0');
  assert.equal(vormKey({ f: [0, 0, 0, 3], i: 'ukulele' }), 'ukulele:0.0.0.3');
  assert.equal(vormKey(null), '');
  assert.equal(pairKey('b', 'a'), pairKey('a', 'b'));
  assert.equal(loopKey(['b', 'a']), 'b>a');
  assert.match(pairKey(vormKey(F), vormKey(C)), /^[a-z0-9:.x|>-]+$/); // what the server accepts
});

test('song bron: reeksen per section in play order, wissels unordered and merged', () => {
  const { s, r } = res(ONE);
  const b = songBron(s, r, { id: 1, title: 'Een' });
  assert.deepEqual(b.reeksen.map(x => [x.name, x.steps.map(t => t.sym).join(' ')]), [['Couplet', 'C Em F'], ['Brug', 'F Em']]);
  // C>Em, Em>F (couplet ×2), F>F no, F|Em via the brug and couplet→brug boundary, Em>C (brug→couplet).
  const byKey = Object.fromEntries(b.wissels.map(w => [[w.a.sym, w.b.sym].sort().join('-'), w.count]));
  assert.deepEqual(byKey, { 'C-Em': 3, 'Em-F': 3 });
  assert.equal(b.grips.map(g => g.sym).join(' '), 'C Em F');
  assert.ok(b.wissels.every(w => w.cost.score >= 0));
});

test('section bron: only that section, with its loop back to the start', () => {
  const { s, r } = res(ONE);
  const b = songBron(s, r, { id: 1, title: 'Een' }, 'Couplet');
  assert.equal(b.title, 'Een · Couplet');
  assert.equal(b.reeksen.length, 1);
  const pairs = b.wissels.map(w => [w.a.sym, w.b.sym].sort().join('-')).sort();
  assert.deepEqual(pairs, ['C-Em', 'C-F', 'Em-F']);
});

test('collectie bron: the order is the loop; two grips are one wissel', () => {
  const b = collectieBron('Barré', [F, Em, C]);
  assert.equal(b.reeksen[0].steps.map(s => s.sym).join(' '), 'F Em C');
  assert.equal(b.wissels.length, 3);
  assert.equal(collectieBron('Twee', [F, C]).wissels.length, 1);
  assert.equal(collectieBron('Een', [F]).reeksen.length, 0);
  assert.equal(shapesOf(b.reeksen[0].steps, true), [F, Em, C].map(vormKey).join('>'));
  assert.equal(shapesOf([b.reeksen[0].steps[0], b.reeksen[0].steps[1]], false), pairKey(vormKey(F), vormKey(Em)));
});

test('merged bronnen: the same shapes in two songs are one wissel', () => {
  const a = res(ONE), b = res(TWO);
  const m = mergeBronnen('Setlijst', [songBron(a.s, a.r, { id: 1, title: 'Een' }), songBron(b.s, b.r, { id: 2, title: 'Twee' })]);
  const emf = m.wissels.find(w => w.key === wisselKey({ sym: 'Em', grip: Em, key: vormKey(Em) }, { sym: 'F', grip: F, key: vormKey(F) }))!;
  assert.equal(emf.count, 3 + 3);
  assert.deepEqual([...new Set(emf.where.map(w => w.song))], [1, 2]);
  assert.deepEqual(m.reeksen.map(r => r.name), ['Een · Couplet', 'Een · Brug', 'Twee · Refrein']);
});

test('a different grip for the same name is a different wissel', () => {
  const Fsmall: Grip = { n: 'F', b: 1, f: [-1, -1, 3, 2, 1, 1], g: [0, 0, 3, 2, 1, 1] };
  const a = res(TWO, [F, Em]), b = res(TWO, [Fsmall, Em]);
  const m = mergeBronnen('x', [songBron(a.s, a.r, { id: 1 }), songBron(b.s, b.r, { id: 2 })]);
  assert.equal(m.wissels.length, 2);
});

test('gig: transpose and capo move the text and the movable picks', () => {
  const src = `Title: Gig\nCapo: 0\n\n[A]\nF   C\nla\n`;
  const Fb = { n: 'F', b: 1, f: [1, 3, 3, 2, 1, 1], g: [1, 3, 4, 2, 1, 1] };
  const up = gigSong(src, [Fb], 2);
  assert.deepEqual(up.song.chords, ['G', 'D']);
  assert.deepEqual(up.sheet.find(g => g.n === 'G')!.f, [3, 5, 5, 4, 3, 3]);
  // Capo 2 for the same sounding key: the shapes are the original ones.
  const capo = gigSong(src, [Fb], 2, 2);
  assert.deepEqual(capo.song.chords, ['F', 'C']);
  assert.deepEqual(capo.sheet, [Fb]);
  // Capo 3 at the original pitch: shapes three semitones down.
  assert.deepEqual(gigSong(src, [], 0, 3).song.chords, ['D', 'A']);
});

test('door elkaar: every change is one of the wissels', () => {
  const b = collectieBron('x', [F, Em, C]);
  let seed = 7;
  const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const walk = mixWalk(b.wissels, 40, rand);
  assert.equal(walk.length, 40);
  const keys = new Set(b.wissels.map(w => w.key));
  for (let i = 1; i < walk.length; i++) assert.ok(keys.has(wisselKey(walk[i - 1], walk[i])), `${walk[i - 1].sym}>${walk[i].sym}`);
  assert.deepEqual(mixWalk([], 5), []);
});

test('remembered tempo follows the shapes across songs; old rows by label', () => {
  const k = pairKey(vormKey(Em), vormKey(F));
  const drills = [
    { song: 1, section: '', change: 'Em>F', shapes: k, bpm: 70, at: 10 },
    { song: 2, section: '', change: 'F>Em', shapes: k, bpm: 84, at: 20 },
    { song: 3, section: '', change: 'Am>D', shapes: '', bpm: 60, at: 30 },
  ];
  assert.equal(rememberedTempo(drills, k), 84);
  assert.equal(rememberedTempo(drills, 'nope'), null);
  assert.equal(rememberedTempo(drills, '', 'Am>D', 3), 60);
  assert.equal(rememberedTempo(drills, '', 'Am>D', 4), null);
  const { r } = res(TWO);
  assert.equal(oldShapes('Em>F', 'Refrein', r), k);
  assert.equal(oldShapes('garbage', '', r), '');
});

test('coverage: occurrences of the song in the set, missing chords named once', () => {
  const { s, r } = res(ONE);
  const c = coverage(new Set([vormKey(Em), vormKey(F)]), s, r);
  assert.equal(c.total, 4 + 2 + 4);
  assert.equal(c.covered, 10 - 2);
  assert.deepEqual(c.missing.map(m => m.sym), ['C']);
  assert.equal(coverage(new Set([vormKey(Em), vormKey(F), vormKey(C)]), s, r).missing.length, 0);
});
