// Chord lists spread over the words as one song (spread.ts). Fictional lines.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spreadSong, unsureChords } from './spread.ts';
import { syllables } from './syllable.ts';

const at = (text: string, cols: number[], en = true) => cols.map(c => { const s = syllables(text, en); const i = s.findIndex(x => x.col === c); return i < 0 ? 'T' : i });

test('a steady pace: chord k of n near k/n of the line, the last syllable held, on a stressed syllable', () => {
  const [a, b] = spreadSong([{ text: 'steam is rising off the kettle', n: 2 }, { text: 'songs about the summer rain', n: 3 }], true);
  // 8 syllables, the last held for 3: the second chord near 5 goes on the stressed "ket", not on the weak "off".
  assert.deepEqual(at('steam is rising off the kettle', a.cols), [0, 6]);
  // Of three, the last on the last beat, the middle near the middle.
  assert.deepEqual(at('songs about the summer rain', b.cols), [0, 4, 6]);
});

test('more chords than room: the last goes after the words', () => {
  const [r] = spreadSong([{ text: 'hey, hey, hold on', n: 4 }], true);
  assert.deepEqual(at('hey, hey, hold on', r.cols), [0, 2, 3, 'T']);
  assert.equal(r.cols[3], 'hey, hey, hold on'.length + 1);
});

test('lines share their pickup: a content word that starts a longer line is a pickup too', () => {
  const song = [
    'In a garden by the river,', 'Walking slowly through the meadow,', 'And the water in the morning,',
    'Oh the summer by the river,', 'And the swallows by the willow,', 'Over the hills and over',
  ].map(text => ({ text, n: 1 }));
  const r = spreadSong(song, true);
  // "In a | GAR-den", "And the | WA-ter", "Oh the | SUM-mer", "And the | SWAL-lows": a pickup of two.
  assert.deepEqual(at(song[0].text, r[0].cols), [2]);
  // "Walk-ing | SLOW-ly" is that much longer: the same pickup; "O-ver the" has a weak third syllable: not.
  assert.deepEqual(at(song[1].text, r[1].cols), [2]);
  assert.deepEqual(at(song[5].text, r[5].cols), [0]);
  // One line alone has no song to agree with.
  assert.deepEqual(at(song[1].text, spreadSong([song[1]], true)[0].cols), [0]);
});

test('unsure: an unstressed first chord, a close second choice, a last chord off the last syllable', () => {
  const [a, b] = spreadSong([{ text: 'er staat een doos met brieven', n: 2 }, { text: 'Onder de lantaarn wacht ik op jou', n: 3 }], false);
  assert.equal(a.unsure[0], true, '"er" is not where a line usually starts');
  assert.equal(b.unsure[0], false);
  assert.equal(b.unsure[2], false, 'the last chord on the rhyme');
});

test('the preview "?" stays with a chord only while it sits where it was spread', () => {
  const lyric = 'er staat een doos met brieven';
  const [s] = spreadSong([{ text: lyric, n: 2 }], false);
  const chords = 'C'.padEnd(s.cols[1]) + 'F';
  assert.deepEqual(unsureChords([{ chords, lyric }], false), [s.unsure]);
  // The member dragged C onto "staat": its "?" goes.
  assert.deepEqual(unsureChords([{ chords: '   C'.padEnd(s.cols[1]) + 'F', lyric }], false)[0][0], false);
  assert.deepEqual(spreadSong([], true), []);
  assert.deepEqual(spreadSong([{ text: '', n: 2 }], true)[0].cols, [0, 2]);
});

test('"Verse: G D Em C" from a chord site: a section progression, spread over its sung lines', async () => {
  const { readImport, planImport, partLines } = await import('./import.ts');
  const { chartFromPaste, chordsIntoText } = await import('./fill.ts');
  assert.equal(partLines('Verse: G D Em C\nChorus 2 - C G D G\n[Bridge] Am F\nVerse: the night is long'),
    '[Verse]\nG D Em C\n[Chorus 2]\nC G D G\n[Bridge]\nAm F\nVerse: the night is long');
  const chart = 'Verse: G D Em C\nChorus: C G D G';
  const chords = (body: string) => body.split('\n').filter(l => /^\s*[A-G]\S*(\s+[A-G]\S*)*\s*$/.test(l)).map(l => l.trim().split(/\s+/).join(' '));
  // As a new song with the words pasted next: two chords per line, not four on the first.
  const merged = planImport(readImport(chart).body, readImport('Waiting at the station\ncounting every light\n\nOh the city hums tonight\nevery window bright')).body;
  assert.deepEqual(chords(merged), ['G D', 'Em C', 'C G', 'D G']);
  // Aanvullen, Akkoorden erbij on a sheet with only words: the same.
  const words = 'Title: Station\n\n[Verse]\nWaiting at the station\ncounting every light\n\n[Chorus]\nOh the city hums tonight\nevery window bright\n';
  assert.deepEqual(chords(chordsIntoText(words, chartFromPaste(chart)).text), ['G D', 'Em C', 'C G', 'D G']);
});
