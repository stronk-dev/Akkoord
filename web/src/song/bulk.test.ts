import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fromOnSong, kindOf, readBulk, pdfSong, titleKey, verdicts } from './bulk.ts';
import { parseSong } from './parse.ts';
import { zip, unzip } from '../app/zip.ts';

const fx = (n: string) => readFileSync(new URL('../../../testdata/bulk/' + n, import.meta.url), 'utf8');

test('kinds by file name, the OnSong backup skipped with a reason', () => {
  assert.equal(kindOf('a/b/Song.CHO').kind, 'chordpro');
  assert.equal(kindOf('x.chopro').kind, 'chordpro');
  assert.equal(kindOf('x.crd').kind, 'chordpro');
  assert.equal(kindOf('x.onsong').kind, 'onsong');
  assert.equal(kindOf('x.txt').kind, 'text');
  assert.equal(kindOf('x.pdf').kind, 'pdf');
  const b = kindOf('Library.backup');
  assert.equal(b.kind, 'skip');
  assert.match(b.why!, /OnSong/);
  assert.equal(kindOf('foto.jpg').kind, 'skip');
});

test('OnSong: title and artist from the first lines, metadata, sections, inline and stacked chords', () => {
  const body = fromOnSong(fx('kade.onsong'));
  const s = parseSong(body);
  assert.equal(s.title, 'Langs de Kade');
  assert.equal(s.artist, 'De Testband');
  assert.equal(s.meta.key, 'G');
  assert.equal(s.meta.capo, '2');
  assert.equal(s.meta.tempo, '96');
  assert.equal(s.meta.duration, '3:20');
  assert.deepEqual(s.sections.map(x => x.name), ['Verse 1', 'Chorus']);
  assert.deepEqual(s.chords, ['G', 'C', 'D']);
  // The inline chords sit over their syllables.
  assert.match(body, /^G\s+C\nWij lopen langs de kade$/m);
  assert.match(body, /^> Laatste keer zacht$/m);
});

test('OnSong with metadata tags instead of the first two lines', () => {
  const s = parseSong(fromOnSong('Title: Avondlicht\nArtist: Wij\nKey: E\n\nIntro:\nE A E\n'));
  assert.equal(s.title, 'Avondlicht');
  assert.equal(s.artist, 'Wij');
  assert.deepEqual(s.sections.map(x => x.name), ['Intro']);
});

test('readBulk: ChordPro, OnSong and plain chords-over-lyrics text', () => {
  const c = readBulk('songs/molen.cho', fx('molen.cho'));
  assert.equal(c.title, 'De Oude Molen');
  assert.equal(c.key, 'Am');
  assert.equal(c.format, 'ChordPro');
  assert.ok(c.sections.length >= 2);
  const o = readBulk('kade.onsong', fx('kade.onsong'));
  assert.equal(o.format, 'OnSong');
  assert.equal(o.title, 'Langs de Kade');
  const t = readBulk('fiets.txt', fx('fiets.txt'));
  assert.equal(t.title, 'Fiets in de Regen');
  assert.equal(t.key, 'D');
  assert.deepEqual(t.sections, ['Couplet']);
  assert.throws(() => readBulk('leeg.txt', '   '));
});

test('a PDF becomes a song to type over', () => {
  const p = pdfSong('map/Zomer_Avond.pdf');
  assert.equal(p.title, 'Zomer Avond');
  assert.equal(parseSong(p.body).title, 'Zomer Avond');
  assert.equal(parseSong(p.body).meta.status, 'Uitzoeken');
});

test('duplicates by title: case, accents, punctuation and articles ignored, also within the batch', () => {
  assert.equal(titleKey('De Oude Molen!'), titleKey('oude molen'));
  assert.equal(titleKey('Café'), titleKey('cafe'));
  assert.deepEqual(verdicts(['Oude Molen', 'Nieuw', null, 'nieuw', 'Kade'], ['De oude molen']), ['dubbel', 'nieuw', 'overslaan', 'dubbel', 'nieuw']);
});

test('zip: deflated and stored entries round trip, folders and macOS junk left out', async () => {
  for (const deflate of [true, false]) {
    const z = await zip([{ name: 'map/', data: '' }, { name: 'map/a.cho', data: fx('molen.cho') }, { name: '__MACOSX/map/._a.cho', data: 'x' },
      { name: 'map/.DS_Store', data: 'x' }, { name: 'map/ü.txt', data: 'héllo' }], deflate);
    const r = await unzip(z);
    assert.deepEqual(r.entries.map(e => e.name), ['map/a.cho', 'map/ü.txt']);
    assert.equal(new TextDecoder().decode(r.entries[0].data), fx('molen.cho'));
    assert.equal(new TextDecoder().decode(r.entries[1].data), 'héllo');
  }
  await assert.rejects(unzip(new Uint8Array(100)), /zip/);
});
