import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseSong } from '../song/parse.ts';
import { resolve, type Grip } from '../song/resolve.ts';
import { chordSequence, changesOf, changeCost, barreOf, suggestBpm, drillTarget, changeId } from './changes.ts';

const SONG = `Title: Wissel
Order: Couplet, Refrein, Couplet, Refrein

[Couplet]
G       D       Em      C
la la la la

[Refrein]
C       G       D
la la
G       Bm      C
la la
`;
const song = parseSong(SONG);
const G = (f: number[], g: number[]): Grip => ({ n: '', b: 1, f, g });

test('sequence follows Order: repeats and keeps sections', () => {
  const seq = chordSequence(song);
  assert.equal(seq.length, 2 * (4 + 6));
  assert.deepEqual(seq.slice(0, 5).map(x => x.sym + '@' + x.section), ['G@Couplet', 'D@Couplet', 'Em@Couplet', 'C@Couplet', 'C@Refrein']);
});

test('changes: section boundaries count, repeats count, no A->A', () => {
  const cs = changesOf(song, (sym, sec) => resolve(sym, sec, [], song).grip);
  assert.ok(!cs.some(c => c.from === c.to));
  const cg = cs.find(c => c.from === 'C' && c.to === 'G')!;
  assert.equal(cg.count, 3); // twice in the Refrein, once from the Refrein back into the Couplet
  assert.deepEqual(cg.sections, ['Refrein', 'Couplet']);
  assert.equal(cs.find(c => c.from === 'G' && c.to === 'D')!.count, 4);
  // The barre chord makes G -> Bm the hardest change of the song.
  assert.equal(changeId(cs[0]), 'G>Bm');
  assert.equal(cs[0].cost.level, 'lastig');
  assert.ok(cs[0].cost.hints.includes('barré erbij'));
});

test('per-section grips make separate changes', () => {
  const sheet: Grip[] = [{ n: 'Bm', b: 1, f: [-1, -1, 0, 4, 3, 2], g: [0, 0, 0, 3, 2, 1], s: 'Refrein' }];
  const cs = changesOf(song, (sym, sec) => resolve(sym, sec, sheet, song).grip);
  const gb = cs.find(c => c.from === 'G' && c.to === 'Bm')!;
  assert.deepEqual(gb.b!.f, [-1, -1, 0, 4, 3, 2]);
  assert.ok(!gb.cost.hints.includes('barré erbij'));
});

test('cost: staying fingers are free, slides cheaper than jumps', () => {
  const am = G([-1, 0, 2, 2, 1, 0], [0, 0, 2, 3, 1, 0]);
  const c = G([-1, 3, 2, 0, 1, 0], [0, 3, 2, 0, 1, 0]);
  const x = changeCost(am, c);
  assert.deepEqual(x.stays, [1, 2]); // the classic Am -> C: index and middle stay
  assert.equal(x.moved, 1);
  assert.equal(x.level, 'makkelijk');
  assert.ok(x.hints.includes('wijsvinger blijft staan'));
  // Same shape, two frets up: every finger slides.
  const d = G([-1, -1, 0, 2, 3, 2], [0, 0, 0, 1, 3, 2]);
  const e = G([-1, -1, 0, 4, 5, 4], [0, 0, 0, 1, 3, 2]);
  const s = changeCost(d, e);
  assert.deepEqual(s.slides, [1, 2, 3]);
  assert.equal(s.shift, 2);
  // Barre in costs more than barre out.
  const f = G([1, 3, 3, 2, 1, 1], [1, 3, 4, 2, 1, 1]);
  assert.equal(barreOf(f), 1);
  assert.equal(barreOf(c), 0);
  assert.ok(changeCost(c, f).score > changeCost(f, c).score);
  // A wide stretch adds cost.
  const wide = G([-1, 3, 5, 7, -1, -1], [0, 1, 2, 4, 0, 0]);
  assert.equal(changeCost(c, wide).stretch, 1);
  // Unknown grips: medium.
  assert.equal(changeCost(null, c).level, 'gemiddeld');
  assert.equal(changeCost(c, null).unknown, true);
  // No fingering given: one finger per fretted string.
  const bare = G([-1, 3, 2, 0, 1, 0], [0, 0, 0, 0, 0, 0]);
  assert.equal(changeCost(bare, bare).moved, 0);
  assert.deepEqual(changeCost(bare, bare).stays, [1, 2, 3]);
});

test('raise the tempo only when it went well twice', () => {
  assert.equal(drillTarget(60), 30);
  assert.equal(suggestBpm([{ bpm: 60, count: 28 }], 60), null);
  assert.equal(suggestBpm([{ bpm: 60, count: 28 }, { bpm: 60, count: 29 }], 60), 68);
  assert.equal(suggestBpm([{ bpm: 60, count: 28 }, { bpm: 60, count: 20 }], 60), null);
  assert.equal(suggestBpm([{ bpm: 52, count: 40 }, { bpm: 60, count: 29 }], 60), null);
  assert.equal(suggestBpm([{ bpm: 120, count: 55 }, { bpm: 120, count: 56 }], 120), 125);
  assert.equal(suggestBpm([{ bpm: 300, count: 150 }, { bpm: 300, count: 150 }], 300), null);
  // Half-minute drills count per minute.
  assert.equal(suggestBpm([{ bpm: 60, count: 14, seconds: 30 }, { bpm: 60, count: 14, seconds: 30 }], 60), 68);
});
