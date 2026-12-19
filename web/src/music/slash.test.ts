import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { NOTES, TUN } from './theory.ts';
import { findChord } from './find.ts';
import { parseQuality, toneName } from './chordname.ts';
import { useInstrument } from './instrument.ts';
import { libraryGrip } from '../song/resolve.ts';
import { SLASH, slashGrips, grips } from './grips.ts';

const gold = join(dirname(fileURLToPath(import.meta.url)), '../../../testdata/music');
function golden(name: string, value: unknown) {
  const f = join(gold, name), got = JSON.stringify(value, null, 1) + '\n';
  if (process.env.UPDATE || !existsSync(f)) writeFileSync(f, got);
  assert.equal(got, readFileSync(f, 'utf8'), `${name} differs (UPDATE=1 to accept a deliberate change)`);
}
const shape = (f: number[]) => f.map(x => x < 0 ? 'x' : x).join(f.some(x => x > 9) ? ' ' : '');
const lowest = (f: number[]) => { const s = f.findIndex(x => x >= 0); return (TUN[s] + f[s]) % 12 };

test('slash chords put their bass note lowest on guitar', () => {
  const want: Record<string, string> = { 'C/E': '032010', 'C/G': '332010', 'D/F#': '200232', 'G/B': 'x20033', 'Am/G': '3x2210' };
  for (const [sym, f] of Object.entries(want)) {
    const g = libraryGrip(sym)!;
    assert.equal(shape(g.f), f, sym);
    assert.equal(g.n, sym, 'the written name stays');
    assert.equal(g.nobass, undefined);
  }
  // Any slash chord: the slash note is the lowest sounding note, the chord's tones above it.
  for (const sym of ['C/D', 'F/G', 'Bb/D', 'E/B', 'Cm7/Bb', 'Cm7add4/G', 'G/F', 'Am7/G', 'D/C#', 'C/Bb', 'Fmaj7/E', 'Gsus4/C', 'Eb/Bb', 'F#m/C#']) {
    const g = libraryGrip(sym)!, bass = findChord(sym)!.bass!;
    assert.equal(lowest(g.f), bass, `${sym}: ${shape(g.f)}`);
  }
});

test('every open slash shape in the chart table is valid and comes first', () => {
  for (const [r, q, b, f] of SLASH as [number, string, number, string][])
    assert.equal(shape(slashGrips(r, q, b)[0].c.f), f, `${NOTES[r]}${q}/${NOTES[b]}`);
});

test('ukulele and bass keep their slash behaviour', () => {
  try {
    useInstrument('ukulele');
    const u = libraryGrip('C/E')!;
    assert.equal(shape(u.f), shape(libraryGrip('C')!.f), 'ukulele plays the plain chord');
    assert.equal(u.nobass, undefined);
    useInstrument('bass');
    assert.deepEqual(libraryGrip('C/E')!.f, [0, -1, -1, -1], 'bass plays the slash note');
  } finally { useInstrument('guitar') }
});

test('without a playable bass note, the plain grip says so', () => {
  // Every bass note under ten common qualities: the bass lowest, or the plain grip marked nobass.
  const none: string[] = []; let total = 0;
  for (let r = 0; r < 12; r++) for (let b = 0; b < 12; b++) for (const q of ['', 'm', '7', 'm7', 'maj7', 'sus4', 'add9', 'dim7', '7#9', 'm7add4']) {
    if (b === r) continue;
    const sym = NOTES[r] + q + '/' + NOTES[b], g = libraryGrip(sym)!;
    total++;
    assert.ok(g, sym);
    if (g.nobass) { none.push(sym); assert.equal(g.nobass, NOTES[b]) } else assert.equal(lowest(g.f), b, `${sym}: ${shape(g.f)}`);
  }
  golden('slash.golden.json', { total, withoutBass: none });
  assert.ok(none.length <= 12, 'nearly every slash chord gets its bass note lowest');
});

// Exotic names a chart may use: each gets a grip on guitar. Alterations always stay;
// what a grip leaves out is the fifth first (the table chords play without it by design).
test('exotic chords get a sensible grip', () => {
  const names = ['E7#9', 'C7#9', 'G7b9', 'A7#5', 'Bb7#11', 'D7alt', 'C7#9b13', 'F13#11', 'Am9b5', 'Am7b5add9', 'Cmaj7#11', 'Cmaj7#5',
    'C+7', 'Cdim7', 'Cø9', 'C6/9', 'Cm6/9', 'C9sus4', 'C7sus4b9', 'Cadd#11', 'Cm(maj9)', 'C5add9', 'Csus2sus4', 'Bb13b9'];
  const fixed: Record<string, string> = { 'E7#9': '076780', 'C7#9': 'x3234x', 'Cdim7': 'x3424x', 'C6/9': 'x32233' };
  const out: Record<string, string> = {};
  for (const sym of names) {
    const f = findChord(sym)!, g = libraryGrip(sym)!;
    assert.ok(g, sym);
    if (fixed[sym]) assert.equal(shape(g.f), fixed[sym], sym);
    const p = parseQuality(sym.replace(/^[A-G][b#]?/, '').replace(/^\+7$/, '7#5'))!;
    const pcs = new Set(g.f.map((x, s) => x >= 0 ? (TUN[s] + x) % 12 : -1));
    assert.equal(lowest(g.f), f.r, `${sym}: root lowest`);
    const miss = p.tones.filter(t => !pcs.has((f.r + t.iv) % 12));
    // No alteration, third or seventh is ever missing (an alt chord may leave out its b9).
    assert.deepEqual(miss.filter(t => t.role !== 'fifth' && t.role !== 'ext'), [], `${sym} keeps its alterations`);
    out[sym] = `${shape(g.f)} · ${miss.length ? 'zonder ' + miss.map(toneName).join(', ') : 'volledig'}`;
  }
  golden('exotic.golden.json', out);
});

test('an altered dominant is voiced with b9, #9 and b13, the 7#9 grip second', () => {
  for (const sym of ['D7alt', 'A7alt']) {
    const f = findChord(sym)!;
    assert.equal(f.k, '7alt');
    const g = grips(f.r, f.k), pcs = new Set(g[0].c.f.map((x, s) => x >= 0 ? (TUN[s] + x) % 12 : -1));
    for (const iv of [0, 4, 10, 1, 3, 8]) assert.ok(pcs.has((f.r + iv) % 12), `${sym} ${shape(g[0].c.f)} holds ${iv}`);
    assert.match(g[1].cap, /alternatief 7#9/);
    assert.equal(shape(g[1].c.f), shape(grips(f.r, '7#9').find(x => lowest(x.c.f) === f.r)!.c.f));
  }
  try {
    useInstrument('bass');
    assert.deepEqual(libraryGrip('D7alt')!.f, libraryGrip('D7')!.f, 'bass plays it as a dominant');
    useInstrument('ukulele');
    assert.ok(libraryGrip('D7alt'), 'ukulele gets a grip');
  } finally { useInstrument('guitar') }
});
