import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { NOTES, TUN } from './theory.ts';
import { findChord } from './find.ts';
import { grips } from './grips.ts';
import { parseQuality, nearKey, tableKey } from './chordname.ts';
import { useInstrument } from './instrument.ts';
import { libraryGrip, resolve, chordStrip } from '../song/resolve.ts';
import { sheetStrip } from '../song/strip.ts';
import { parseSong } from '../song/parse.ts';
import { isChordToken } from '../song/chord.ts';

const gold = join(dirname(fileURLToPath(import.meta.url)), '../../../testdata/music');
function golden(name: string, value: unknown) {
  const f = join(gold, name), got = JSON.stringify(value, null, 1) + '\n';
  if (process.env.UPDATE || !existsSync(f)) writeFileSync(f, got);
  assert.equal(got, readFileSync(f, 'utf8'), `${name} differs (UPDATE=1 to accept a deliberate change)`);
}
const ivs = (suf: string) => parseQuality(suf)!.tones.map(t => t.iv).sort((a, b) => a - b).join(' ');
const sounding = (f: number[]) => new Set(f.map((x, s) => x >= 0 ? (TUN[s] + x) % 12 : -1).filter(p => p >= 0));

// 1. Parsing: Cm7add4 is C Eb G Bb + F (Cm11 without the 9).
test('Cm7add4 parses to C Eb F G Bb and is found by name', () => {
  assert.ok(isChordToken('Cm7add4'), 'the chord line keeps it as a chord');
  assert.equal(ivs('m7add4'), '0 3 5 7 10');
  assert.equal(ivs('m7add11'), '0 3 5 7 10');
  assert.equal(nearKey(parseQuality('m7add4')!), 'm11');
  assert.deepEqual(findChord('Cm7add4'), { r: 0, k: 'm7add4' });
  assert.deepEqual(findChord('Cm7add4/G'), { r: 0, k: 'm7add4', bass: 7 });
});

test('neighbours and alternative spellings', () => {
  const cases: [string, string][] = [
    ['add2', '0 2 4 7'], ['add4', '0 4 5 7'], ['add9', '0 2 4 7'], ['add11', '0 4 5 7'], ['add13', '0 4 7 9'],
    ['6/9', '0 2 4 7 9'], ['69', '0 2 4 7 9'], ['m7add11', '0 3 5 7 10'], ['maj7#11', '0 4 6 7 11'],
    ['7sus4add9', '0 2 5 7 10'], ['min7', '0 3 7 10'], ['-7', '0 3 7 10'], ['Δ', '0 4 7 11'], ['Δ#11', '0 4 6 7 11'],
    ['ø', '0 3 6 10'], ['°', '0 3 6'], ['°7', '0 3 6 9'], ['m(maj7)', '0 3 7 11'], ['13', '0 2 4 7 9 10'],
    ['m13', '0 2 3 5 7 9 10'], ['7alt', '0 1 3 4 7 8 10'], ['9b5', '0 2 4 6 10'], ['dim(maj7)', '0 3 6 11'],
    ['sus', '0 5 7'], ['sus2', '0 2 7'], ['5', '0 7'], ['add9(no3)', '0 2 7'],
  ];
  for (const [suf, want] of cases) assert.equal(ivs(suf), want, suf);
  for (const word of ['xyz', 'aj', 'major7add', 'sus5', 'add3']) assert.equal(parseQuality(word), null, word);
  // Spellings of table chords land on the table key.
  assert.equal(findChord('C-7(b5)')!.k, 'm7b5');
  assert.equal(findChord('Cadd13')!.k, '6');
  assert.equal(tableKey(parseQuality('mi7')!), 'm7');
  assert.equal(findChord('Cxyz'), null);
});

// 2. The generator: complete shapes first; never the power chord of an unknown key.
test('Cm7add4 gets complete grips, then the m11 shapes marked vereenvoudigd', () => {
  const g = grips(0, 'm7add4');
  assert.ok(g.length >= 3);
  assert.notEqual(g[0].c.n, 'C5', 'no silent power chord');
  assert.equal(g[0].c.n, 'Cm7add4');
  assert.deepEqual([...sounding(g[0].c.f)].sort((a, b) => a - b), [0, 3, 5, 7, 10]);
  assert.equal(g[0].c.dropped, undefined);
  const simple = g.filter(x => x.c.dropped);
  assert.ok(simple.length, 'the m11 shapes follow');
  assert.ok(simple.every(x => x.cap.startsWith('vereenvoudigd') && x.c.dropped.includes('kwint')));
  for (const x of g) { const p = sounding(x.c.f); assert.ok(p.has(0) && p.has(3) && p.has(10), 'root, third, seventh stay') }
  assert.deepEqual(grips(0, 'nonsense'), []);
});

test('simplifying drops the fifth first and never the third or seventh', () => {
  const g = grips(0, 'm13');
  assert.ok(g.length);
  for (const x of g) {
    const p = sounding(x.c.f);
    for (const pc of [0, 3, 10]) assert.ok(p.has(pc), `${x.c.f} keeps ${pc}`);
    if (x.c.dropped) assert.ok(x.c.dropped.includes('kwint') || p.has(7));
  }
});

// 3. Where it disappeared: the sheet strip skipped chords without a grip.
test('a sheet with Cm7add4 shows it with a grip, and an unknown chord as a placeholder', () => {
  // Gsusadd reads as a chord on the chord line but names no notes.
  const song = parseSong('[Couplet]\nCm7add4   Gsusadd  G\nla la la\n');
  assert.equal(resolve('Cm7add4', 'Couplet', [], song).source, 'library');
  assert.equal(libraryGrip('Cm7add4')!.n, 'Cm7add4', 'the written name stays');
  const items = chordStrip(song, []);
  const st = sheetStrip(items, { lefty: false, lab: 'g' }, 600, 40, 'px', { make: true });
  assert.match(st.html, /data-sym="Cm7add4"[^>]*><svg/);
  assert.deepEqual(items.map(i => [i.sym, i.source]), [['Cm7add4', 'library'], ['Gsusadd', 'none'], ['G', 'library']]);
  assert.match(st.html, /data-sym="Gsusadd".*Geen greep gevonden.*Zelf een greep maken/);
  assert.doesNotMatch(sheetStrip(items, { lefty: false, lab: 'g' }, 600, 40, 'pt').html, /Zelf een greep maken/, 'paper has no link');
  const unk = sheetStrip([{ sym: 'Hmm', grip: null, source: 'none', section: null }], { lefty: false, lab: 'g' }, 600, 40, 'pt');
  assert.ok(unk.height > 0 && /Geen greep gevonden/.test(unk.html));
});

// Coverage: every root x quality, with and without a slash bass, has a grip on guitar and bass.
const QUALS = ['', 'm', '5', 'sus2', 'sus4', 'sus', 'sus24', '2', '4', 'dim', '°', 'aug', '+', 'add2', 'add4', 'add9', 'add11', 'add13',
  'madd9', 'madd4', 'madd11', 'm(add9)', '6', 'm6', '6/9', '69', 'm6/9', '6add9', '7', 'maj7', 'M7', 'Δ', 'Δ7', 'm7', 'min7', '-7', 'mi7',
  'm(maj7)', 'mM7', 'm7b5', 'ø', 'ø7', 'dim7', '°7', '9', 'maj9', 'm9', '11', 'm11', '13', 'm13', 'maj13', '7sus4', '7sus2', '9sus4',
  '7sus4add9', '7b9', '7#9', '7#11', '7#5', '7b5', '7b13', '7alt', '9b5', '9#11', '13#11', '13b9', 'maj7#11', 'maj7#5', 'maj9#11', 'Δ#11',
  'm7add11', 'm7add4', 'm7(11)', 'mmaj9', '7add13', '7(b9)', 'add9(no3)', 'm11b5', 'dim(maj7)'];
test('coverage: all roots x qualities, with and without a slash bass', () => {
  const missing: Record<string, string[]> = {}, counts: Record<string, number> = {};
  try {
    for (const inst of ['guitar', 'bass', 'ukulele']) {
      useInstrument(inst); missing[inst] = []; counts[inst] = 0;
      for (let r = 0; r < 12; r++) for (const q of QUALS) for (const slash of [false, true]) {
        const sym = NOTES[r] + q + (slash ? '/' + NOTES[(r + 7) % 12] : '');
        const g = libraryGrip(sym);
        counts[inst]++;
        if (!g || g.n !== sym) missing[inst].push(sym);
      }
    }
  } finally { useInstrument('guitar') }
  assert.equal(QUALS.length, 80);
  assert.deepEqual(counts, { guitar: 1920, bass: 1920, ukulele: 1920 });
  // Accepted unplayables, per instrument. Guitar and bass must stay empty.
  golden('unplayable.golden.json', missing);
  assert.deepEqual(missing.guitar, []);
  assert.deepEqual(missing.bass, []);
});

test('readable snapshot of grips for parsed names', () => {
  const out: Record<string, string[]> = {};
  for (const sym of ['Cm7add4', 'Cadd4', 'G7sus4add9', 'FΔ#11', 'Am13', 'E7alt', 'Bbdim(maj7)']) {
    const f = findChord(sym)!;
    out[sym] = grips(f.r, f.k).slice(0, 6).map(x => `${x.c.f.join(' ')} · ${x.cap}${x.c.dropped ? ' · zonder ' + x.c.dropped.join(', ') : ''}`);
  }
  golden('names.golden.json', out);
});
