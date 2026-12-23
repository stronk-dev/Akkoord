import { test } from 'node:test';
import assert from 'node:assert/strict';
import { INSTS, byId } from '../music/instruments.ts';
import { sheetReading } from './reading.ts';
import { laneView, laneToView, laneToBand, type LaneView } from './ownpitch.ts';

// A player of a transposing instrument writes her own lane as she reads it
// (leader, 23 Dec 2026: "Invoeren zoals ze leest"). The band's text stays in
// concert pitch; the shift is the one the sheet itself shows (J85).
const viewFor = (id: string, key = 'C', t = 0, capo = 0): LaneView => {
  const r = sheetReading('auto', byId(id), key, t, capo);
  return laneView(key, r ? { reading: r.notation } : { semis: t });
};

test('an alto sax types F on her E♭ sheet and the band text gets A♭ (concert), shown back as F', () => {
  const v = viewFor('altosax', 'C');
  assert.equal(v.notes, 9);
  assert.deepEqual(laneToBand(['| F G . A |'], v), ['| Ab Bb . C |']);
  assert.deepEqual(laneToView(['| Ab Bb . C |'], v), ['| F G . A |']);
});

test('every B♭, E♭ and F instrument converts by its own interval, octave instruments by the same pitch class', () => {
  const want: Record<string, number> = { Bb: 2, Eb: 9, F: 7 };
  const covered = INSTS.filter(i => i.written && i.written !== 'ask');
  assert.ok(covered.length >= 6, 'the vocabulary has transposing instruments');
  for (const i of covered) {
    const v = viewFor(i.id, 'C');
    assert.equal(v.notes, want[i.written!], i.id);
    // Written pitch typed on her sheet → concert pitch in the band text → the same written pitch back.
    const written = ['| C D E F | G A B . |'];
    const band = laneToBand(written, v);
    assert.notDeepEqual(band, written, i.id + ' converts');
    assert.deepEqual(laneToView(band, v).map(l => l.replace(/Gb/g, 'F#').replace(/Cb/g, 'B')), written, i.id + ' round trip');
  }
  // Tenor (B♭, an octave lower) writes the same names as soprano (B♭); baritone the same as alto (E♭):
  // a note grid names pitch classes, so the octave never moves a name.
  assert.deepEqual(laneToBand(['| D E |'], viewFor('tenorsax')), laneToBand(['| D E |'], viewFor('sopranosax')));
  assert.deepEqual(laneToBand(['| A B |'], viewFor('barisax')), laneToBand(['| A B |'], viewFor('altosax')));
  assert.deepEqual(laneToBand(['| D E |'], viewFor('tenorsax')), ['| C D |']);
  assert.deepEqual(laneToBand(['| G A |'], viewFor('horn')), ['| C D |']);
});

test('concert and octave-only instruments write as they read: nothing converts', () => {
  for (const id of ['guitar', 'bass', 'upright', 'piano', 'flute']) {
    const i = byId(id);
    if (!i) continue;
    const v = viewFor(id, 'G');
    assert.equal(v.notes, 0, id);
    assert.deepEqual(laneToBand(['| G A B |'], v), ['| G A B |'], id);
  }
  const tab = ['e|--3--5--|', 'B|-------|', 'G|-------|', 'D|-------|', 'A|-------|', 'E|-------|'];
  assert.deepEqual(laneToBand(tab, viewFor('guitar', 'G')), tab);
});

test('the band key spells the concert notes, her written key spells what she sees', () => {
  // Band in F (flats): alto reads in D. Her written F♯ becomes concert A (natural), her C♯ becomes E.
  const v = viewFor('altosax', 'F');
  assert.deepEqual(laneToBand(['| F# C# |'], v), ['| A E |']);
  // Band in E♭: alto reads in C. Concert B♭ shows as G; written D becomes concert F.
  const w = viewFor('altosax', 'Eb');
  assert.deepEqual(laneToView(['| Bb Eb |'], w), ['| G C |']);
  assert.deepEqual(laneToBand(['| D A |'], w), ['| F C |']);
  // Band in A (sharps): a trumpet reads in B; written E♭ is spelled concert C♯.
  assert.deepEqual(laneToBand(['| Eb |'], viewFor('trumpet', 'A')), ['| C# |']);
});

test('a personal transposition and the capo add to the written interval, as on the sheet', () => {
  // Alto with her own view +2: the sheet shows concert + 11.
  const v = viewFor('altosax', 'C', 2);
  assert.equal(v.notes, 11);
  assert.deepEqual(laneToBand(['| B |'], v), ['| C |']);
  // A guitarist with a personal view of +2 (no reading): notes and tab frets both shift.
  const g = laneView('C', { semis: 2 });
  assert.equal(g.notes, 2); assert.equal(g.tabs, 2);
  assert.deepEqual(laneToBand(['| D E |'], g), ['| C D |']);
  const tab = ['e|--5--|', 'B|-----|', 'G|-----|', 'D|-----|', 'A|-----|', 'E|-----|'];
  assert.deepEqual(laneToBand(tab, g)[0], 'e|--3--|');
  assert.deepEqual(laneToView(laneToBand(tab, g), g), tab);
});

test('a chord line over her staff follows the notes; the lane label and remarks stay as typed', () => {
  const v = viewFor('altosax', 'C');
  assert.deepEqual(laneToBand(['D       A', '| D . A . |'], v), ['F       C', '| F . C . |']);
});

test('no view, no change', () => {
  const v = laneView('C', {});
  assert.equal(v.notes, 0); assert.equal(v.tabs, 0);
  const lines = ['| F G |'];
  assert.equal(laneToBand(lines, v), lines);
  assert.equal(laneToView(lines, v), lines);
});
