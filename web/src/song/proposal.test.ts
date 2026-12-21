// The Aanvullen proposal (AANVULLEN.md §5.2, A2 and A4): defaults, choices,
// the field row, narrowing and the label. Fictional songs from testdata/bars.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { applyProposal, buildProposal, counts, dropping, editedRows, proposalLabel, reviewOrder, taken, toolProposal, unsure, type Sources } from './proposal.ts';
import { chartFromPaste, chartFromProgression } from './fill.ts';
import type { Progression } from './discovery.ts';
import { parseSong } from './parse.ts';
import { sourceHere, spotAt } from './tools.ts';

const dir = join(dirname(fileURLToPath(import.meta.url)), '../../../testdata/bars');
const song = (name: string) => readFileSync(join(dir, name + '.txt'), 'utf8');

test('timed bars are taken by default, Nakijken rows and a guessed Time: are not', () => {
  const src = song('zangtijden'), p = buildProposal(src);
  assert.equal(p.source, 'tempo');
  assert.deepEqual(p.used, ['Tempo', 'regeltijden']);
  assert.deepEqual(p.changes.map(c => [c.id, c.level, c.take]), [
    ['field:time', 'Nakijken', false], ['bars:8', 'Waarschijnlijk', true], ['bars:17', 'Nakijken', false]]);
  const out = applyProposal(p).split('\n');
  assert.equal(out[8], '| Am7 | Dmaj7 | Am7 | E7sus4 |');
  assert.equal(out[17], 'Am7 Dmaj7 Am7 E7sus4 Am7 Dmaj7 E7sus4');
  assert.ok(!out.some(l => l.startsWith('Time:')));
  assert.equal(proposalLabel(p), 'Aangevuld: maatstrepen · Intro');
  // Every bar of the Nakijken row carries the "?".
  assert.equal(unsure(p.changes[2]).get(0)?.size, 8);
  assert.equal(unsure(p.changes[1]).size, 0);
});

test('the person takes and leaves changes; a field goes after Tempo:', () => {
  const src = song('zangtijden'), p = buildProposal(src);
  const chosen = new Map([['bars:17', true], ['bars:8', false], ['field:time', true]]);
  assert.equal(taken(p.changes[1], chosen), false);
  const out = applyProposal(p, chosen).split('\n');
  assert.equal(out[2], 'Tempo: 92');
  assert.equal(out[3], 'Time: 4/4');
  assert.equal(out[9], 'Am7 Dmaj7 Am7 E7sus4');
  assert.equal(out[18], '| Am7 | Dmaj7 | Am7 | E7sus4 | Am7 | Dmaj7 | E7sus4 | % |');
  assert.equal(proposalLabel(p, chosen), 'Aangevuld: maatstrepen · Solo · Time: 4/4');
  // The sung lines are untouched.
  const sung = (t: string) => parseSong(t).sections.flatMap(s => s.lines.filter(l => l.kind === 'pair'));
  assert.deepEqual(sung(out.join('\n')), sung(src));
  // Leaving everything gives the text back byte for byte.
  assert.equal(applyProposal(p, new Map(p.changes.map(c => [c.id, false]))), src);
});

test('counted bars (no times) are all Nakijken: nothing is taken silently', () => {
  for (const name of ['gewoon', 'geteld']) {
    const p = buildProposal(song(name));
    assert.equal(p.source, 'count', name);
    assert.ok(p.changes.length >= 2, name);
    assert.ok(p.changes.every(c => !c.take && c.level === 'Nakijken'), name);
    assert.equal(applyProposal(p), song(name), name);
    assert.equal(proposalLabel(p), '', name);
  }
  assert.deepEqual(buildProposal(song('geteld')).used, ['geteld uit Tempo, Maat en Duur']);
  // Taken by hand, the counted bars are written.
  const p = buildProposal(song('gewoon'));
  const all = new Map(p.changes.map(c => [c.id, true]));
  const out = applyProposal(p, all).split('\n');
  assert.equal(out[0], 'Tempo: 92');
  assert.equal(out[1], 'Time: 4/4');
  assert.equal(out[4], '| Am7 | Dmaj7 | Am7 | E7sus4 |');
});

test('a narrowed proposal leaves the rest byte-identical', () => {
  const src = song('zangtijden');
  const p = buildProposal(src, { sections: [2] });
  assert.deepEqual(p.changes.filter(c => c.kind === 'bars').map(c => c.where), ['Solo']);
  const out = applyProposal(p, new Map(p.changes.map(c => [c.id, true])));
  const a = src.split('\n'), b = out.split('\n').filter(l => !l.startsWith('Time:'));
  assert.equal(b.length, a.length);
  a.forEach((l, i) => { if (i !== 17) assert.equal(b[i], l, `row ${i}`) });
});

test('rows left alone are listed with their reason', () => {
  const p = buildProposal(song('bestaand'));
  assert.deepEqual(p.kept.map(k => [k.where, k.why]), [
    ['Intro', 'heeft al maatstrepen'],
    ['Brug', 'bestaande maatstrepen wijken af van de tellen'],
    ['Tussenspel', 'opmerking op de regel: zelf indelen']]);
  assert.ok(!p.changes.some(c => c.kind === 'field'), 'Time: is there already');
});

test('Volgende walks Nakijken first, then top to bottom, skipping decided changes', () => {
  const p = buildProposal(song('zangtijden'));
  assert.deepEqual(reviewOrder(p, new Map()).map(c => c.id), ['field:time', 'bars:17', 'bars:8']);
  assert.deepEqual(reviewOrder(p, new Map([['field:time', true]])).map(c => c.id), ['bars:17', 'bars:8']);
  assert.deepEqual(counts(p), { all: 3, bars: 2, field: 1, chords: 0, lyrics: 0, check: 2 });
});

test('carriage returns survive', () => {
  const src = song('gewoon').replace(/\n/g, '\r\n'), p = buildProposal(src);
  const out = applyProposal(p, new Map(p.changes.map(c => [c.id, true])));
  assert.ok(out.split('\n').slice(0, -1).every(l => l.endsWith('\r')));
});

// ---------- sources: chords and words the person brought in (A8, A9) ----------

const fill = join(dirname(fileURLToPath(import.meta.url)), '../../../testdata/fill');
const fillSong = (name: string) => readFileSync(join(fill, name + '.txt'), 'utf8');
const catalogue = (name: string): Progression => JSON.parse(readFileSync(join(fill, name + '.json'), 'utf8')).catalogue;
const chordSrc = (id: string, label: string, p: Progression | string) => ({ id, label, chart: typeof p === 'string' ? chartFromPaste(p) : chartFromProgression(p) });

test('source cards are offered only for what is missing', () => {
  assert.deepEqual(buildProposal(fillSong('capo')).cards, ['chords']);
  assert.deepEqual(buildProposal(fillSong('lrclib')).cards, ['lyrics']);
  assert.deepEqual(buildProposal(song('zangtijden')).cards, []);
  // A card is not listed as "later" too.
  assert.ok(!buildProposal(fillSong('capo')).later.includes('akkoorden'));
});

test('a catalogue chart gives chord changes, its verdict, and the capo shapes as one switch', () => {
  const src = fillSong('capo');
  const sources: Sources = { chords: { list: [chordSrc('c', 'Chordonomicon · 9002', catalogue('capo'))], pick: 'c' } };
  const p = buildProposal(src, {}, sources);
  assert.deepEqual(p.changes.map(c => [c.id, c.kind, c.take, c.source]), [
    ['chords:4', 'chords', true, 'Chordonomicon'], ['chords:5', 'chords', true, 'Chordonomicon'],
    // The chorus chords sit on a guess with a "?" (spread.ts): shown, and taken all the same (20 Dec 2026).
    ['chords:8', 'chords', true, 'Chordonomicon'], ['chords:9', 'chords', true, 'Chordonomicon']]);
  assert.equal(p.chords?.checks[0].verdict, 'getransponeerd');
  assert.deepEqual(p.chords?.shapes, { capo: 2, label: 'Vormen met Capo: 2', on: false });
  assert.deepEqual(p.used, ['Chordonomicon']);
  assert.equal(counts(p).chords, 4);
  // Their "?" stays visible on the chord.
  assert.ok(p.changes.filter(c => c.id === 'chords:8' || c.id === 'chords:9').every(c => c.level === 'Nakijken' && unsure(c).size > 0));
  const out = applyProposal(p).split('\n');
  assert.equal(out[4].trim(), 'A                D');
  assert.equal(proposalLabel(p), 'Aangevuld: akkoorden · Couplet, Refrein · uit Chordonomicon');
  // The shapes: the chart as written plus Capo: 2, one revision.
  const q = buildProposal(src, {}, { chords: { ...sources.chords!, shapes: true } });
  const shaped = applyProposal(q).split('\n');
  assert.equal(shaped[2], 'Capo: 2');
  assert.equal(shaped[5].trim(), 'G                C');
  assert.equal(proposalLabel(q), 'Aangevuld: akkoorden · Couplet, Refrein · Capo: 2 · uit Chordonomicon');
  // Words stay as they were.
  assert.deepEqual(shaped.filter(l => /[a-z]{4}/.test(l) && !l.includes(':')), src.split('\n').filter(l => /[a-z]{4}/.test(l) && !l.includes(':')));
});

test('a doubtful chart makes every change Nakijken: nothing is taken', () => {
  const src = 'Title: Twijfel\n\n[Couplet]\nC       F\nde fietsen staan te glimmen\nG       C\nde goot zingt met ons mee\n\n[Refrein]\nrijden, rijden\ntot het ochtend wordt\n';
  for (const [chords, verdict] of [[['C', 'F', 'G', 'C', 'Ab', 'Bb', 'Eb', 'Ab'], 'twijfelachtig'], [['C#', 'F#m', 'Bb', 'Eb', 'A', 'D', 'B', 'E'], 'past niet']] as const) {
    const chart: Progression = { id: 'x', source: 'ChoCo', artist: '', title: '', license: 'CC BY 4.0', chords: [...chords],
      parts: [{ kind: 'verse', n: 1, chords: chords.slice(0, 4) }, { kind: 'chorus', n: 1, chords: chords.slice(4) }] };
    const p = buildProposal(src, {}, { chords: { list: [chordSrc('x', 'ChoCo · x', chart)], pick: 'x' } });
    assert.equal(p.chords?.checks[0].verdict, verdict);
    assert.ok(p.chords?.checks[0].doubt);
    assert.ok(p.changes.length >= 2 && p.changes.every(c => c.level === 'Nakijken' && !c.take), verdict);
    assert.ok(p.changes.every(c => c.bars?.every(b => b.level === 'Nakijken')), verdict);
    assert.equal(applyProposal(p), src);
  }
});

test('words under a chord grid keep written bar marks unless explicitly removed', () => {
  const src = fillSong('lrclib');
  const before = buildProposal(src);
  assert.ok(before.changes.some(c => c.id === 'bars:9'));
  const lyrics = readFileSync(join(fill, 'lrclib.bron.json'), 'utf8');
  const p = buildProposal(src, {}, { text: { list: [{ id: 'l', label: 'LRCLIB', lyrics }], pick: 'l' } });
  assert.ok(!p.changes.some(c => c.kind === 'bars' || c.id === 'field:time'), 'no bar lines where words go');
  const drops = p.changes.filter(c => c.dropsBars);
  assert.deepEqual(drops.map(c => c.id), ['lyrics:5', 'lyrics:6', 'lyrics:13', 'lyrics:14']);
  assert.ok(drops.every(c => !dropping(c, new Map())));
  const out = applyProposal(p).split('\n');
  const grids = (lines: string[]) => lines.filter(l => l.includes('|')).map(l => l.replace(/\s+/g, ' '));
  assert.deepEqual(grids(out), grids(src.split('\n')));
  assert.equal(out[5].indexOf('Am'), out[6].indexOf('stoep'));
  const one = new Map([['drop:lyrics:5', true]]);
  assert.ok(dropping(drops[0], one));
  const removed = applyProposal(p, one).split('\n');
  assert.ok(!removed[5].includes('|') && removed[7].includes('|'));
  assert.equal(removed[5].indexOf('Am'), removed[6].indexOf('stoep'));
  const all = new Map(drops.map(c => ['drop:' + c.id, true] as const));
  assert.ok(!applyProposal(p, all).includes('|'));
  const keep = new Map(drops.map(c => ['drop:' + c.id, false] as const));
  assert.equal(applyProposal(p, keep), applyProposal(p));
  assert.equal(proposalLabel(p), 'Aangevuld: tekst · Couplet 1, Refrein, Couplet 2 · uit LRCLIB');
});

test('adding words preserves beat dots, holds, pickups and written repeats, including uneven sections', () => {
  const lyrics = 'De eerste keer op reis naar huis';
  for (const grid of ['| C . . D | % | x2', '|: C | D :|', 'G | C | D |', '| C | D |\n| E | F |']) {
    const src = `Title: Samen\n\n[Couplet]\n${grid}\n`;
    const p = buildProposal(src, {}, { text: { list: [{ id: 'a', label: 'Geplakt', lyrics }], pick: 'a' } });
    const row = p.changes.find(c => c.kind === 'lyrics');
    assert.ok(row?.dropsBars, grid);
    const out = applyProposal(p, new Map([[row.id, true]]));
    assert.deepEqual(out.split('\n').filter(l => l.includes('|')).map(l => l.replace(/\s+/g, ' ')), grid.split('\n'));
    assert.ok(out.replace(/\s+/g, ' ').includes(lyrics));
  }
});

test('Tekst hier ophalen keeps the selected grid and its line endings until removal is chosen', () => {
  const src = ['Title: Voorbeeld', '', '[Couplet]', '| C . . D | % | x2', 'Hier danst de maan', ''].join('\r\n');
  const lyrics = 'Een nieuwe dag, de maan verdwijnt';
  const { changes } = sourceHere(src, spotAt(src, 3)!, { id: 'paste', label: 'Geplakt', lyrics });
  const p = toolProposal(src, changes);
  const out = applyProposal(p).split('\r\n');
  assert.equal(out[3].replace(/\s+/g, ' '), '| C . . D | % | x2');
  assert.equal(out[4].trim(), lyrics);
  assert.ok(!applyProposal(p, new Map([['drop:' + changes[0].id, true]])).includes('|'));
});

test('Bron per section: one section from another source, the rest from the group\'s', () => {
  const src = fillSong('capo');
  const other = '[Refrein]\nF#m D\nrijden, rijden\nB E\ntot het ochtend wordt\n';
  const list = [chordSrc('c', 'Chordonomicon · 9002', catalogue('capo')), chordSrc('p', 'Geplakt', other)];
  const all = buildProposal(src, {}, { chords: { list, pick: 'c' } });
  const swapped = buildProposal(src, {}, { chords: { list, pick: 'c', bySection: { 1: 'p' } } });
  assert.deepEqual(swapped.changes.map(c => [c.id, c.source]), [['chords:4', 'Chordonomicon'], ['chords:5', 'Chordonomicon'], ['chords:8', 'Geplakt'], ['chords:9', 'Geplakt']]);
  assert.deepEqual(swapped.changes.slice(0, 2).map(c => c.after), all.changes.slice(0, 2).map(c => c.after));
  assert.ok(applyProposal(swapped).split('\n')[12].trim().startsWith('B'));
  assert.equal(proposalLabel(swapped), 'Aangevuld: akkoorden · Couplet, Refrein · uit Chordonomicon, Geplakt');
  // Shapes are one switch only while every chart in use offers the same capo.
  assert.equal(swapped.chords?.shapes, undefined);
});

test('Aanpassen: a typed edit replaces the change and keeps its line ends', () => {
  const src = fillSong('capo').replace(/\n/g, '\r\n');
  const p = buildProposal(src, {}, { chords: { list: [chordSrc('c', 'Chordonomicon · 9002', catalogue('capo'))], pick: 'c' } });
  const c = p.changes[0];
  const rows = editedRows(c, 'Bm               D\nde fietsen staan te glimmen\n');
  assert.deepEqual(rows, ['Bm               D\r', 'de fietsen staan te glimmen\r']);
  const out = applyProposal(p, new Map(), new Map([[c.id, rows]])).split('\r\n');
  assert.equal(out[4], 'Bm               D');
  assert.equal(out[5], 'de fietsen staan te glimmen');
});

test('bar lines from Meetikken (or a take): their inputs, their words on the plan line', () => {
  const src = song('getikt'), j = JSON.parse(readFileSync(join(dir, 'getikt.json'), 'utf8')).inputs;
  const p = buildProposal(src, {}, { bars: { inputs: { taps: j.taps, ...(j.sections ? { sections: j.sections } : {}) }, used: ['getikte maten'], label: 'Meetikken' } });
  assert.equal(p.source, 'taps');
  assert.deepEqual(p.used, ['Meetikken', 'getikte maten']);
  assert.ok(p.changes.some(c => c.kind === 'bars'));
  // Without the source the same text gives its own bars.
  assert.notEqual(buildProposal(src).source, 'taps');
});
