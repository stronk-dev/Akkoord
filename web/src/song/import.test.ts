import test from 'node:test';
import assert from 'node:assert/strict';
import { combine, readImport } from './import.ts';
import { parseSong, arranged } from './parse.ts';

const lrc = '[ti:Hemel]\n[ar:De testen]\n[length:3:16]\n[offset:100]\n[00:04.10][00:24.10]<00:04.10>Rood <00:05.00>licht\n[00:12.10]De maanfiets rijdt\n[00:33.10]Vleugels van papier';
const chart = 'Title: Hemel\nArtist: De testen\nKey: Am\nOrder: Intro, Couplet, Refrein, Couplet, Refrein, Solo\n\n[Intro]\nG\n[Couplet]\nAm C\n[Refrein]\nG D\n[Solo]\nC\ne|--0-3--|';

test('timed imports handle offsets, repeated stamps and grouping', () => {
  const d = readImport(lrc);
  assert.deepEqual(d.cues.map(c=>c.at),[4,12,24,33]);
  assert.equal(d.duration,'3:16');
  assert.equal(d.cues[0].text,'Rood licht');
  assert.equal(d.artist,'De testen');
  assert.match(d.body,/\[Zang 1 @0:04\]/);
  assert.equal(readImport(JSON.stringify({syncedLyrics:lrc,trackName:'Hemel',duration:196})).body,d.body);
});

test('each sung occurrence receives its own lines while instrumental parts survive', () => {
  const body = combine(chart,readImport(lrc)), song = parseSong(body);
  assert.deepEqual(song.warnings,[]);
  assert.deepEqual(arranged(song).map(x=>x.name),['Intro','Couplet','Refrein','Couplet 2','Refrein 2','Solo']);
  assert.deepEqual(arranged(song).map(x=>x.at),[undefined,4,12,24,33,undefined]);
  assert.equal(song.meta.key,'Am');
  assert.match(body,/Am   C\nRood licht/);
  assert.match(body,/\[Solo\]\nC\ne\|--0-3--\|/);
  assert.throws(()=>combine(body,readImport(lrc)),/al tekst/);
});

test('chord sheets, plain lyrics, malformed data and bracketed vocal text',()=>{
  assert.equal(readImport(chart).body,chart);
  assert.equal(readImport('{title: Hemel}\n[Am]Zilver [C]licht').format,'ChordPro');
  assert.match(readImport('Rood licht\nDe maanfiets rijdt\n\nWolken boven ons','Test.txt').body,/Title: Test[\s\S]*\[Zang 2\]/);
  assert.throws(()=>readImport('{"id":2}'),/Geen liedtekst/);
  assert.throws(()=>readImport('invalid','test.lrc'),/tijdcodes/);
  assert.throws(()=>readImport('[0:04.00]Zang\nRest'),/tijdcode/);
  assert.throws(()=>readImport('x'.repeat(205000)),/200 kB/);
  const out=readImport('[00:02.30][een particuliere regel]\n[00:08.1]De fiets');
  assert.ok(!out.body.includes('[een particuliere regel]'));
  assert.ok(!out.title.includes('particuliere'));
  assert.throws(()=>combine(chart,readImport('Eén regel')),/Onvoldoende/);
});

test('repeat markers expand across vocal lines without dropping bars', () => {
  const song = combine('Title: Hemel\n[Couplet]\n| Am | G D | x2', readImport(lrc));
  const lines = parseSong(song).sections[0].lines;
  assert.deepEqual(lines.map(l=>l.kind==='pair' && l.chords.trim()), ['| Am |','| G  D |','| Am |','| G        D |']);
  assert.doesNotMatch(song,/x2/);
});

test('early lyrics stay inside the song and expansion is bounded', () => {
  const parsed = parseSong(readImport('Rood - licht\n[Refrein]\nG C\nWielen draaien').body);
  assert.equal(parsed.artist,'');
  assert.equal(parsed.title,'Nieuw liedje');
  assert.equal(parsed.sections[0].lines[0].kind,'lyric');
  assert.throws(()=>readImport('[0:04]'.repeat(20)+'a'.repeat(12000)),/te groot/);
});
