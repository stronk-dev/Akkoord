import { test } from 'node:test';
import assert from 'node:assert/strict';
import { byId } from '../music/instruments.ts';
import { resolvePlay } from '../music/playsettings.ts';
import { instrumentFor } from '../app/instrumentfor.ts';
import { PLAIN, showChord } from './display.ts';
import { parseSong, rowOf } from './parse.ts';
import { sheetReading, lyricsOnly, type Reading } from './reading.ts';
import { chordLineHtml } from './render.ts';

const notation = (r: Reading) => ({ ...PLAIN, ...r.notation });
const read = (r: Reading, sym: string) => showChord(sym, notation(r));

test('a wind player reads a written key and slash chords from the assigned part without moving the audio', () => {
  const part = (instrument: string) => ({ instrument, label: instrument, state: 'assigned', players: [{ id: 2 }] });
  const pick = (name: string, band: string) => instrumentFor(2, [part(name)], { band }).inst;
  const audio = resolvePlay({ base: 'C', context: 'podium', source: 'audio', entry: { transpose: 0 }, member: { semis: 3, capo: 5 } });
  for (const [inst, key, chord] of [
    [pick('sax', 'altosax'), 'A', 'F#m/C#'],
    [pick('tenorsax', 'sax'), 'D', 'Bm/F#'],
    [byId('horn'), 'G', 'Em/B'],
  ] as const) {
    const r = sheetReading('auto', inst, 'C', audio.sheet.steps, 0)!;
    assert.equal(r.key, key);
    assert.equal(read(r, 'Am/E'), chord);
    assert.equal(read(r, 'N.C.'), 'N.C.');
    assert.match(chordLineHtml('Am/E', notation(r)), /data-c="Am\/E"/);
    assert.equal(audio.audio.cents, 0);
    assert.equal(audio.sheet.key, 'C');
  }
  assert.equal(sheetReading('chords', byId('altosax'), 'C', 0, 0), undefined);
  assert.equal(sheetReading('auto', byId('guitar'), 'C', 0, 0), undefined);
});

test('source capo and temporary sounding transpose combine before written-key spelling', () => {
  const r = sheetReading('auto', byId('altosax'), 'C', -1, 2)!;
  assert.equal(r.key, 'Bb');
  assert.equal(read(r, '(F/C)'), '(Eb/Bb)');
  assert.equal(read(r, 'C'), 'Bb');
  assert.equal(sheetReading('auto', byId('sax'), 'C', 0, 0)?.key, 'C');
});

// E74: the sheet notes are catalogue keys, translated where they are shown.
test('the sheet note is a translation key with its values, never Dutch text', () => {
  assert.deepEqual(sheetReading('auto', byId('altosax'), 'C', 0, 0)?.note, { key: 'chart.written', vars: { label: 'E♭', key: 'C' } });
  assert.deepEqual(sheetReading('auto', byId('altosax'), '', 0, 0)?.note, { text: 'E♭' });
  assert.deepEqual(sheetReading('auto', byId('sax'), 'C', 0, 0)?.note, { key: 'chart.pickSax' });
  assert.deepEqual(sheetReading('lyrics', byId('guitar'), 'C', 0, 0)?.note, { key: 'set.readingLyrics' });
  assert.deepEqual(sheetReading('roman', undefined, 'C', 0, 0)?.note, { key: 'set.readingRoman' });
  assert.deepEqual(sheetReading('nashville', undefined, 'C', 0, 0)?.note, { text: 'Nashville' });
});

test('degrees follow the source tonic, including minor keys, inversions and borrowed chords', () => {
  const nums = sheetReading('nashville', byId('altosax'), 'C', 3, 2)!;
  assert.equal(nums.key, 'F');
  assert.deepEqual(['C', 'Am', 'G7/B', 'Bb', 'F#dim'].map(s => read(nums, s)), ['1', '6m', '5⁷/7', '♭7', '♯4dim']);
  const roman = sheetReading('roman', undefined, 'Am', 0, 0)!;
  assert.deepEqual(['Am', 'C', '(E7/G#)', 'Bdim', 'Fmaj7', 'N.C.'].map(s => read(roman, s)), ['i', 'III', '(V7/♯VII)', 'ii°', 'VImaj7', 'N.C.']);
  const fallback = sheetReading('roman', undefined, '', 2, 0)!;
  assert.deepEqual(fallback.note, { key: 'chart.needKey' });
  assert.equal(read(fallback, 'C'), 'D');
});

test('lyrics keep form, cues and source rows, even around instrumental passages', () => {
  const song = parseSong('[Intro]\nC G Am F\n[Couplet]\nC  F\nLa la la\n> Stop');
  assert.equal(sheetReading('auto', byId('vocals'), '', 0, 0)?.lyrics, true);
  assert.equal(sheetReading('lyrics', byId('guitar'), '', 0, 0)?.lyrics, true);
  const projected = lyricsOnly(song.sections);
  assert.deepEqual(projected.map(s => s.name), ['Intro', 'Couplet']);
  assert.deepEqual(projected[0].lines, []);
  assert.deepEqual(projected[1].lines, [{ kind: 'lyric', lyric: 'La la la' }, { kind: 'note', text: 'Stop' }]);
  assert.equal(rowOf.get(projected[1].lines[0]), rowOf.get(song.sections[1].lines[0])! + 1);
  assert.equal(song.sections[1].lines[0].kind, 'pair');
});
