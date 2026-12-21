import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { plausibility, powerChart, sheetChords, shiftCause, signedShift, songFlats, structureCheck, tabRoots, transposeChart, VERDICT_RANK } from './plausible.ts';
import { placeProgression } from './progression.ts';
import { parseSong } from './parse.ts';
import type { Progression } from './discovery.ts';

// Invented charts and sheets: chord structure only, no song text worth the name.
const chart = (chords: string[][], over: Partial<Progression> = {}): Progression => ({
  id: 'c1', source: 'Chordonomicon', license: 'CC BY-NC 4.0', artist: 'Voorbeeld', title: 'Proef', via: 'spotify', match: 'zeker',
  chords: chords.flat(), parts: chords.map((c, i) => ({ kind: i % 2 ? 'chorus' : 'verse', n: Math.floor(i / 2) + 1, chords: c })), ...over,
});
const sheet = (key: string, sections: string[][]) =>
  `Title: Proef\nArtist: Voorbeeld\n${key ? 'Key: ' + key + '\n' : ''}\n` + sections.map((c, i) => `[${i % 2 ? 'Refrein' : 'Couplet'} ${Math.floor(i / 2) + 1}]\n${c.join('   ')}\nla la la\n`).join('\n');

// The production case, mirrored without text: a sheet in Abm with power
// chords, and a user chart for the same Spotify track in D/E.
const POWER_SHEET = sheet('Abm', [['Ab5', 'Gb5', 'G5', 'Ab5'], ['Ab5', 'Gb5', 'G5'], ['Ab5', 'Gb5', 'G5', 'Ab5'], ['B5', 'Gb5', 'Ab5']]);
const DE_CHART = chart([['D', 'Em', 'D', 'E'], ['D', 'E', 'D', 'A'], ['D', 'Em', 'D', 'E'], ['G', 'A', 'D']]);

test('the production shape: an Abm power-chord sheet against a D/E chart is never a plain fit', () => {
  const p = plausibility(DE_CHART, POWER_SHEET);
  assert.notEqual(p.verdict, 'past');
  assert.ok(p.verdict === 'past niet' || p.verdict === 'twijfelachtig', p.verdict + ' ' + p.score);
  assert.equal(p.own, 'Abm');
  assert.equal(p.chartKey, 'D');
  assert.ok(p.power, 'the sheet uses power chords');
  if (p.verdict === 'past niet') assert.equal(p.text, 'Past niet bij dit liedje (Abm; de akkoorden staan in D).');
});

test('the same order at a constant shift fits after transposing, and names the tuning', () => {
  // A chart in E with standard shapes, for a band in B standard: everything a fourth (5 semitones) lower.
  const shapes = [['E', 'C', 'G', 'D'], ['A', 'C', 'G', 'D'], ['E', 'C', 'G', 'D'], ['A', 'B', 'E']];
  const sounding = shapes.map(s => s.map(c => ({ E: 'B5', C: 'G5', G: 'D5', D: 'A5', A: 'E5', B: 'F#5' } as Record<string, string>)[c]));
  const p = plausibility(chart(shapes), sheet('Bm', sounding));
  assert.equal(p.verdict, 'getransponeerd');
  assert.equal(p.shift, -5);
  assert.equal(p.cause, 'B-standaard of Drop A');
  assert.match(p.text, /^Past na transponeren met −5 halve tonen \(andere stemming\?\)\. Waarschijnlijk geschreven voor een andere stemming \(bijv\. B-standaard of Drop A\) of met capo; omgezet met −5 halve tonen naar Bm\.$/);
  // The transposed preview spells as the band does and places the band's chords.
  const moved = transposeChart(chart(shapes), p.shift, songFlats(sheet('Bm', sounding)));
  assert.deepEqual(moved.parts![0].chords, ['B', 'G', 'D', 'A']);
  assert.deepEqual(powerChart(moved).parts![3].chords, ['E5', 'F#5', 'B5']);
  assert.match(placeProgression('Title: X\n\n[Couplet]\nla\n', moved).body, /Chord source: Chordonomicon · c1 · CC BY-NC 4\.0 · omgezet −5/);
});

test('a chart that sounds higher than the shapes suggests tuning before capo', () => {
  const shapes = [['G', 'D', 'Em', 'C'], ['C', 'D', 'G'], ['G', 'D', 'Em', 'C'], ['C', 'D', 'G']];
  const up = (c: string) => ({ G: 'Bb', D: 'F', Em: 'Gm', C: 'Eb' } as Record<string, string>)[c];
  const p = plausibility(chart(shapes), sheet('', shapes.map(s => s.map(up))));
  assert.equal(p.verdict, 'getransponeerd');
  assert.equal(p.shift, 3);
  assert.equal(p.cause, 'een lagere stemming (G-standaard of Drop F, 9 halve tonen lager) of een capo op fret 3');
  assert.match(p.text, /Waarschijnlijk geschreven met een lagere stemming \(G-standaard of Drop F, 9 halve tonen lager\) of een capo op fret 3; omgezet met \+3 halve tonen naar Bb\./);
});

test('as written: past, and a power chord counts as its triad', () => {
  const p = plausibility(chart([['G', 'D', 'Em', 'C'], ['C', 'D', 'G']]), sheet('G', [['G5', 'D5', 'E5', 'C5'], ['C5', 'D5', 'G5']]));
  assert.equal(p.verdict, 'past');
  assert.equal(p.shift, 0);
  assert.equal(p.text, 'Past bij dit liedje (G).');
});

test('a key alone: the tonic and the scale decide, the relative key counts, and the match is never zeker', () => {
  const g = chart([['G', 'D', 'Em', 'C'], ['C', 'D', 'G']]);
  const only = plausibility(g, sheet('G', []));
  assert.equal(only.verdict, 'past');
  assert.equal(only.match, 'waarschijnlijk');
  assert.equal(only.text, 'Past bij dit liedje (G) (op basis van alleen de toonsoort).');
  assert.equal(plausibility(g, sheet('G', [['G', 'D', 'Em', 'C']])).match, 'zeker');
  assert.equal(plausibility(g, sheet('Em', [])).verdict, 'past');
  const a = plausibility(g, sheet('A', []));
  assert.equal(a.verdict, 'getransponeerd');
  assert.equal(a.shift, 2);
});

test('a chart that fits under no shift: past niet, with both keys named', () => {
  const band = sheet('Bm', [['B5', 'G5', 'D5', 'A5'], ['E5', 'F#5', 'B5'], ['B5', 'G5', 'D5', 'A5'], ['E5', 'F#5', 'B5']]);
  const p = plausibility(chart([['C', 'C#', 'D', 'Eb'], ['E', 'F', 'F#', 'G']]), band);
  assert.equal(p.verdict, 'past niet');
  assert.equal(p.shift, 0);
  assert.equal(p.text, 'Past niet bij dit liedje (Bm; de akkoorden staan in C).');
});

test('a chromatic chart against a key does not fit under any shift', () => {
  const p = plausibility(chart([['C', 'C#', 'D', 'Eb', 'E', 'F'], ['F#', 'G', 'Ab', 'A', 'Bb', 'B']]), sheet('Am', []));
  assert.ok(p.verdict === 'past niet' || p.verdict === 'twijfelachtig', p.verdict + ' ' + p.score);
});

test('no key and no chords: niet te controleren; chords from this very chart are no evidence', () => {
  const g = chart([['G', 'D', 'Em', 'C']]);
  assert.equal(plausibility(g, 'Title: X\n\n[Couplet]\nla\n').verdict, 'niet te controleren');
  const placed = placeProgression('Title: X\n\n[Couplet]\nla la\n', g).body;
  assert.equal(plausibility(g, placed).verdict, 'niet te controleren');
});

test('the shift names list tuning first for small and large shifts', () => {
  assert.deepEqual([-1, -2, -3, -4, -5, 1, 2, 4, 5, 6].map(shiftCause),
    ['Eb-standaard (een halve toon lager)', 'D-standaard of Drop C', 'C#-standaard of Drop B', 'C-standaard of Drop Bb', 'B-standaard of Drop A', 'een andere stemming of een capo op fret 1', 'een andere stemming of een capo op fret 2',
      'een lagere stemming (Ab-standaard of Drop Gb, 8 halve tonen lager) of een capo op fret 4', 'een lagere stemming (A-standaard of Drop G, 7 halve tonen lager) of een capo op fret 5', 'een lagere stemming (Bb-standaard of Drop Ab, 6 halve tonen lager) of een capo op fret 6']);
  assert.deepEqual([0, 1, 6, 7, 11, -1].map(signedShift), [0, 1, 6, -5, -1, -1]);
});

test('a chart with three times the song\'s parts lowers the match one step', () => {
  const many = chart(Array.from({ length: 12 }, () => ['G', 'D']));
  const song = parseSong(sheet('G', [['G'], ['D'], ['G']]));
  assert.deepEqual(structureCheck(many, song), { match: 'waarschijnlijk', structure: 'Het schema heeft 12 delen, dit liedje 3: mogelijk een andere versie.' });
  assert.equal(structureCheck(chart([['G'], ['D']]), song).structure, '');
});

test('ranking: fits, then shifted, then unknown, then doubt, then misfits', () => {
  assert.deepEqual(Object.entries(VERDICT_RANK).sort((a, b) => a[1] - b[1]).map(e => e[0]), ['past', 'getransponeerd', 'niet te controleren', 'twijfelachtig', 'past niet']);
});

// The production shape with its riffs in tab: one chord line in Abm and a
// staff of power-chord shapes (fictional notes) under standard string names.
const TAB_SHEET = `Title: Proef\nArtist: Voorbeeld\nKey: Abm\n\n[Intro]\nAb5   Gb5   G5   Ab5\n\n[Couplet 1]\n` +
  ['e|-----------------------|', 'B|-----------------------|', 'G|-----------------------|', 'D|-----------------------|',
    'A|--6-6---4-4---6-6---4---|', 'E|--4-4---2-2---4-4---2---|'].join('\n') + '\nla la la\n';
const DEB_CHART = chart([['D', 'Em', 'D', 'E'], ['D', 'E', 'D', 'B'], ['E', 'D', 'E', 'B']]);

test('tab staves count: power-chord shapes give their lowest note as root, at half weight', () => {
  const staff = ['e|------|', 'B|------|', 'G|------|', 'D|------|', 'A|-6-4--|', 'E|-4-2-0|'];
  assert.deepEqual(tabRoots(staff), [8, 6, 4]);
  // A single note above the lowest string is a riff, not a root.
  assert.deepEqual(tabRoots(['e|-5-|', 'B|---|', 'G|---|', 'D|---|', 'A|---|', 'E|---|']), []);
  // A named tuning moves the pitches: Drop D puts the low string on D.
  assert.deepEqual(tabRoots(['e|---|', 'B|---|', 'G|---|', 'D|---|', 'A|---|', 'E|-0-|'], 'Drop D'), [2]);
  const sh = sheetChords(parseSong(TAB_SHEET));
  assert.deepEqual(sh.seq, ['Ab5', 'Gb5', 'G5', 'Ab5', 'Ab5', 'F#5', 'Ab5', 'F#5']);
  assert.deepEqual(sh.weights, [1, 1, 1, 1, 0.5, 0.5, 0.5, 0.5]);
});

test('the production shape with tabs: the D/E/B chart moves up 4 to Abm', () => {
  const p = plausibility(DEB_CHART, TAB_SHEET);
  assert.ok(p.verdict === 'getransponeerd' || (p.verdict === 'twijfelachtig' && p.lean), p.verdict + ' ' + p.score);
  assert.equal(p.shift, 4);
  assert.match(p.cause, /^een lagere stemming .* of een capo op fret 4$/);
  const moved = transposeChart(DEB_CHART, p.shift, songFlats(TAB_SHEET));
  assert.deepEqual(moved.parts![0].chords, ['Gb', 'Abm', 'Gb', 'Ab']);
});

test('a doubtful but clear best shift says it is likely, and why it doubts', () => {
  // One short chord line against a longer chart: +4 leads every other shift, but the fit stays below 0.7.
  const p = plausibility(DEB_CHART, sheet('', [['Ab', 'Gb', 'Eb', 'Ab']]));
  assert.equal(p.verdict, 'twijfelachtig');
  assert.ok(p.lean);
  assert.equal(p.shift, 4);
  assert.match(p.text, /^Waarschijnlijk omgezet met \+4 \(twijfel: weinig akkoorden om mee te vergelijken\)\. Waarschijnlijk geschreven met een lagere stemming \(Ab-standaard of Drop Gb, 8 halve tonen lager\) of een capo op fret 4; omgezet met \+4 halve tonen naar Ab\.$/);
});

// Pinned: every verdict on the fixtures, so a change to the weights shows here.
const gold = join(dirname(fileURLToPath(import.meta.url)), '../../../testdata/songs/plausible.golden.json');
test('golden: verdicts, shifts and scores on the fixtures', () => {
  const order = [['C', 'G', 'Am', 'F'], ['F', 'G', 'C'], ['C', 'G', 'Am', 'F'], ['Dm', 'G', 'C']];
  const cases: Record<string, [Progression, string]> = {
    'production shape: Abm power chords vs D/E chart': [DE_CHART, POWER_SHEET],
    'production shape, key only': [DE_CHART, sheet('Abm', [])],
    'production shape with tabs: Abm chord line and power-chord staff vs D/E/B chart': [DEB_CHART, TAB_SHEET],
    'few chords, clear best shift': [DEB_CHART, sheet('', [['Ab', 'Gb', 'Eb', 'Ab']])],
  };
  const out: Record<string, unknown> = {};
  for (const [name, [c, body]] of Object.entries(cases)) out[name] = pick(plausibility(c, body));
  // Order-preserving sequences: the sheet is the chart moved by n semitones, as power chords.
  for (let n = -5; n <= 6; n++) {
    const flats = n === -2 || n === 1 || n === 3 || n === 5 || n === -4;
    const moved = transposeChart(chart(order), n, flats);
    const body = sheet('', powerChart(moved).parts!.map(p => p.chords));
    const p = plausibility(chart(order), body);
    assert.equal(p.verdict, n ? 'getransponeerd' : 'past', 'shift ' + n);
    assert.equal(p.shift, n, 'shift ' + n);
    out['same order, shift ' + n] = pick(p);
  }
  const got = JSON.stringify(out, null, 1) + '\n';
  if (process.env.UPDATE || !existsSync(gold)) writeFileSync(gold, got);
  assert.equal(got, readFileSync(gold, 'utf8'), 'plausible.golden.json differs (UPDATE=1 to accept a deliberate change)');
});
const pick = (p: ReturnType<typeof plausibility>) => ({ verdict: p.verdict, shift: p.shift, cause: p.cause, score: p.score, lean: p.lean, match: p.match, own: p.own, chartKey: p.chartKey, text: p.text });
