import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { NOTES, BASE } from './theory.ts';
import { grips } from './grips.ts';
import { embell } from './embellish.ts';
import { dia } from './diagram.ts';
import { enc2, dec2, dec, clean, pack, unpack } from './share.ts';
import { useInstrument, instrument, blankGrip, stringNames, tuningOf, INSTRUMENTS } from './instrument.ts';
import { useTuning, byId, TUNINGS } from './tuning.ts';

const gold = join(dirname(fileURLToPath(import.meta.url)), '../../../testdata/music');
function golden(name: string, value: unknown) {
  const f = join(gold, name), got = JSON.stringify(value, null, 1) + '\n';
  if (process.env.UPDATE || !existsSync(f)) writeFileSync(f, got);
  assert.equal(got, readFileSync(f, 'utf8'), `${name} differs (UPDATE=1 to accept a deliberate change)`);
}
const fs = (f: number[]) => f.map(x => (x < 0 ? 'x' : x)).join(' ');
const first = (r: number, q: string) => fs(grips(r, q)[0].c.f);
const pcs = (f: number[]) => new Set(f.map((x, s) => (x < 0 ? -1 : (BASE[s] + x) % 12)).filter(x => x >= 0));
const CHORDS: [number, string][] = [[0, 'maj'], [7, 'maj'], [5, 'maj'], [9, 'm'], [2, 'm'], [4, 'm'], [0, '7'], [7, '7'], [9, 'm7'], [0, 'maj7'], [10, 'maj'], [7, 'dim']];

test('ukulele (re-entrant G C E A): the chart shapes come first, every grip holds the chord', () => {
  useInstrument('ukulele');
  assert.equal(BASE.length, 4);
  assert.deepEqual([first(0, 'maj'), first(7, 'maj'), first(5, 'maj'), first(9, 'm'), first(4, 'm'), first(0, '7'), first(7, '7'), first(9, 'm7')],
    ['0 0 0 3', '0 2 3 2', '2 0 1 0', '2 0 0 0', '0 4 3 2', '0 0 0 1', '0 2 1 2', '0 0 0 0']);
  for (const [r, q] of CHORDS) for (const g of grips(r, q)) {
    assert.equal(g.c.f.length, 4);
    assert.equal(g.c.i, 'ukulele');
    assert.ok(g.c.f.every(x => x >= 0), 'all strings ring');
    assert.ok(pcs(g.c.f).has(r), `${NOTES[r]}${q} ${fs(g.c.f)} has the root`);
  }
  // Bass note is the lowest pitch, not the first string: C 0003 has C (the C string) below the high G.
  assert.match(grips(0, 'maj')[0].cap, /R in bas/);
  assert.match(grips(9, 'm7')[0].cap, /b3 in bas/); // 0000: C4 is the lowest note of Am7
  assert.deepEqual(grips(0, 'maj')[0].c.g, [0, 0, 0, 3], 'C with the ring finger');
  assert.ok(embell(grips(0, 'maj')[0].c).length > 0, 'embellishments on 4 strings');
  assert.ok(embell(grips(0, 'maj')[0].c).every(e => e.s < 4 && /[GCEA]-snaar/.test(e.txt)));
  useInstrument('guitar');
});

test('bass: root positions and root–fifth–octave shapes, no full chords', () => {
  useInstrument('bass');
  const g = grips(7, 'maj');
  assert.deepEqual([...new Set(g.map(x => x.fam))], ['Grondtoon', 'Kwint', 'Octaaf', 'R–5–8']);
  assert.equal(fs(g[0].c.f), '3 x x x', 'low G on the E string first');
  assert.equal(g[0].cap, 'grondtoon op E-snaar · fret 3');
  assert.equal(fs(g.find(x => x.fam === 'Kwint')!.c.f), '3 5 x x');
  assert.equal(fs(g.find(x => x.fam === 'R–5–8')!.c.f), '3 5 5 x');
  for (const x of g) assert.ok(x.c.f.filter(f => f >= 0).length <= 3);
  assert.equal(fs(grips(7, 'dim').find(x => x.fam === 'Kwint')!.c.f), '3 4 x x', 'dim: flat fifth');
  assert.deepEqual(embell(g[0].c), [], 'no embellishments on bass');
  useInstrument('bass5');
  assert.equal(BASE.length, 5);
  assert.equal(fs(grips(0, 'maj')[0].c.f), 'x x 3 x x', 'the low B string comes after the usual low notes');
  assert.ok(grips(0, 'maj').some(x => fs(x.c.f) === '1 x x x x'));
  useInstrument('guitar');
});

test('7-string guitar: standard shapes on the top six, low B in triads and as an open bass', () => {
  useInstrument('guitar7');
  const g = grips(0, 'maj');
  assert.ok(g.every(x => x.c.f.length === 7 && x.c.i === 'guitar7'));
  assert.equal(fs(g[0].c.f), 'x x 3 2 0 1 0', 'open C, the 6-string shape one string up');
  assert.ok(g.some(x => x.cap.startsWith('snaren 7-6-5')));
  assert.ok(grips(11, 'maj').some(x => x.c.f[0] === 0), 'B chords ring the open low B');
  useInstrument('guitar');
});

test('a song tuning applies to guitar only, and guitar comes back unchanged', () => {
  const std = JSON.stringify(grips(2, 'maj'));
  useInstrument('ukulele');
  useTuning(byId('dropd'));
  assert.deepEqual(BASE, [67, 60, 64, 69]);
  useInstrument('guitar');
  assert.deepEqual(BASE, [38, 45, 50, 55, 59, 64]);
  useTuning(TUNINGS[0]);
  assert.equal(JSON.stringify(grips(2, 'maj')), std);
  assert.equal(grips(2, 'maj')[0].c.i, undefined, 'guitar grips stay untagged');
});

test('diagrams and blank grips follow the string count; a grip keeps its own instrument', () => {
  useInstrument('ukulele');
  const c = grips(0, 'maj')[0].c, o = { lefty: false, lab: 'n', ink: '#000', bg: '#fff', acc: 'red' };
  const svg = dia(c, o);
  assert.match(svg, /viewBox="0 0 108 /);
  assert.equal((svg.match(/<line /g) || []).length, 4 + 6);
  assert.deepEqual(blankGrip('X'), { n: 'X', b: 1, f: [0, 0, 0, 0], g: [0, 0, 0, 0], i: 'ukulele' });
  useInstrument('guitar');
  // A ukulele grip seen by a guitarist is still read in G C E A.
  assert.deepEqual(tuningOf(c).tun, [7, 0, 4, 9]);
  assert.equal(dia(c, o), svg);
  assert.deepEqual(blankGrip(), { n: '', b: 1, f: [0, 0, 0, 0, 0, 0], g: [0, 0, 0, 0, 0, 0] });
  assert.deepEqual(stringNames(INSTRUMENTS[0].midi), ['lage E', 'A', 'D', 'G', 'B', 'hoge e']);
  assert.equal(instrument().id, 'guitar');
});

test('share codes: instrument travels along, old guitar codes decode unchanged', async () => {
  // A code made before instruments existed (pack format without the 5th field).
  const old = { name: 'oud', chords: [{ n: 'C', b: 1, f: [-1, 3, 2, 0, 1, 0], g: [0, 3, 2, 0, 1, 0] }] };
  const legacy = 'oud\u0002C\u00011\u0001x32010\u0001032010';
  assert.equal(pack(old), legacy);
  assert.deepEqual(unpack(legacy), old);
  assert.deepEqual(clean(await dec2('ak2-' + Buffer.from(legacy).toString('hex'))), old);
  assert.deepEqual(clean(dec('AK1:' + Buffer.from(JSON.stringify(old)).toString('base64'))), old);
  // Mixed set round-trips with its instruments.
  useInstrument('ukulele'); const u = grips(0, 'maj')[0].c;
  useInstrument('bass'); const b = grips(7, 'maj')[0].c;
  useInstrument('guitar');
  const set = { name: 'mix', chords: [old.chords[0], u, b] };
  const back = clean(await dec2(await enc2(set)));
  assert.deepEqual(back.chords.map((c: any) => [c.i, c.f.length]), [[undefined, 6], ['ukulele', 4], ['bass', 4]]);
  assert.deepEqual(back, clean(set));
  // Unknown instruments fall back to guitar.
  assert.deepEqual(clean({ chords: [{ n: 'C', f: [0, 0, 0, 3], i: 'theremin' }] }).chords[0].f, [0, 0, 0, 3, -1, -1]);
});

test('golden: a few chords per instrument', () => {
  const out: Record<string, Record<string, string[]>> = {};
  for (const id of ['guitar7', 'bass', 'bass5', 'ukulele', 'bariuke']) {
    useInstrument(id);
    out[id] = {};
    for (const [r, q] of CHORDS) out[id][NOTES[r] + q] = grips(r, q).map(x => `${x.fam}: ${fs(x.c.f)} / ${x.c.g.join('')} · ${x.cap}`);
  }
  useInstrument('guitar');
  golden('instruments.golden.json', out);
});
