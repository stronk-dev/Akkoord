// The Aanvullen proposal (AANVULLEN.md §5.2, A2 and A4): defaults, choices,
// the field row, narrowing and the label. Fictional songs from testdata/bars.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { applyProposal, buildProposal, counts, proposalLabel, reviewOrder, taken, unsure } from './proposal.ts';
import { parseSong } from './parse.ts';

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
  assert.deepEqual(counts(p), { all: 3, bars: 2, field: 1, check: 2 });
});

test('carriage returns survive', () => {
  const src = song('gewoon').replace(/\n/g, '\r\n'), p = buildProposal(src);
  const out = applyProposal(p, new Map(p.changes.map(c => [c.id, true])));
  assert.ok(out.split('\n').slice(0, -1).every(l => l.endsWith('\r')));
});
