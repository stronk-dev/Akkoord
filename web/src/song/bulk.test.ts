import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { bulkSelection, SelectionLimit, verifyBackup, fromOnSong, kindOf, readBulk, pdfSong, titleKey, verdicts } from './bulk.ts';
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
  assert.equal(kindOf('Map/Havenlicht.DOCX').kind, 'doc');
  assert.equal(kindOf('x.odt').kind, 'doc');
  assert.equal(kindOf('oud.doc').kind, 'skip');
  assert.match(kindOf('oud.doc').why!, /\.docx/);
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

test('OnSong tagged headers retain the first unlabelled lyric, bracketed sections and performance notes', () => {
  const song = readBulk('kaart.onsong', '\uFEFF{t: Vlot}\r{st: Atelier}\rWater onder mijn voeten\r[Chorus]\r[G]Anker los');
  assert.equal(song.title, 'Vlot');
  assert.equal(song.artist, 'Atelier');
  assert.deepEqual(song.sections, ['Couplet','Chorus']);
  assert.match(song.body, /\[Couplet\]\nWater onder mijn voeten\n\[Chorus\]\nG\nAnker los/);
  const anonymous = readBulk('naam.onsong', 'Title: Daglicht\nKey: Am\nHet spoor begint hier');
  assert.equal(anonymous.artist, '');
  assert.match(anonymous.body, /\[Couplet\]\nHet spoor begint hier/);
  const comment = readBulk('sein.onsong', 'Sein\nCollectief\n{c: Twee tikken}\nVerse:\n[D]Schuif de luiken open');
  assert.match(comment.body, /\[Intro\]\n> Twee tikken/);
  const aside = readBulk('sein.onsong', 'Sein\nCollectief\n[Eigen woorden hier]');
  assert.deepEqual(aside.sections,['Couplet']);
  assert.match(aside.body,/\(Eigen woorden hier\)/);
});

test('database-only backup has no importable content and binary OnSong impostors are rejected', async () => {
  const backup = await zip([{name:'Project/Library.SQLite3',data:'db'}, {name:'Project/cache.db',data:'db'}]);
  const {accept, skipped} = bulkSelection();
  const result = await unzip(backup,accept);
  assert.deepEqual(result.entries, []);
  assert.equal(skipped.length, 2);
  assert.ok(skipped.every(row=>row.why.includes('Projectdatabase')));
  assert.throws(()=>readBulk('project.onsong','SQLite format 3\0Title: Geen liedje'), /tekstbestand/);
  assert.throws(()=>readBulk('empty.onsong','  \n'), /tekstbestand/);
});

test('only backup documents and plain text tables require per-file approval by default', () => {
  for (const name of ['Notes.TXT','Other/About.text','Other/Score.pdf']) {
    assert.equal(verifyBackup(name,true),true);
    assert.equal(verifyBackup(name),false);
  }
  for (const name of ['Songs.csv','Songs.tsv','Songs/a.onsong','Songs/b.cho']) {
    assert.equal(verifyBackup(name,true),false);
  }
});

test('one expansion budget spans archives and standalone files before decompression', async () => {
  const mb = 1024*1024;
  const text = bulkSelection();
  for (let n=0;n<4;n++) assert.equal(text.accept('songs.csv',8*mb), true);
  const extra = await zip([{name:'one.onsong',data:'Titeltje'}]);
  await assert.rejects(unzip(extra,text.accept), SelectionLimit);
  const pdf = bulkSelection();
  for (let n=0;n<16;n++) assert.equal(pdf.accept('sheet.pdf',25*mb), true);
  assert.throws(()=>pdf.accept('one.pdf',1), SelectionLimit);
  const many = bulkSelection();
  assert.equal(many.accept('huge.tsv',8*mb+1), false);
  assert.equal(many.accept('huge.onsong',mb+1), false);
  assert.equal(many.accept('huge.pdf',25*mb+1), false);
  for (let n=3;n<1000;n++) assert.equal(many.accept('one.txt',5), true);
  assert.throws(()=>many.accept('one.txt',5), SelectionLimit);
});
