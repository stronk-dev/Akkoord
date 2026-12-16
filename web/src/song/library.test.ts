import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { zip, unzip } from '../app/zip.ts';
import { matches, readTable, textSet, readSets, table } from './library.ts';

const fx = (n: string) => readFileSync(new URL('../../../testdata/bulk/' + n, import.meta.url), 'utf8');

test('BandHelper spreadsheet preserves quoted multiline lyrics and metadata', () => {
  const b = readTable('BandHelper.csv', fx('bandhelper.csv'))!;
  assert.equal(b.songs.length, 2);
  assert.deepEqual(b.errors, []);
  assert.equal(b.songs[0].body, `Title: Over het water, heen
Artist: Studiohaven
Key: D
Tempo: 112
Notes: Tweemaal "zacht"

[Couplet]
D              G
Zeilen naar de kade
A              D
Kleur de lucht rood`);
  assert.match(b.songs[1].body,/\[Akkoorden\]\nG D C$/);
});
test('TSV setlists preserve repeats and reference existing songs without creating any', () => {
  const b = readTable('Set Lists.tsv', fx('setlists.tsv'))!;
  assert.deepEqual(b.songs,[]);
  assert.deepEqual(b.lists,[{name:'Havenfeest',items:[
    {title:'Over het water, heen', artist:'Studiohaven'},
    {title:'Fietspad', artist:'Voorbeeld'},
    {title:'Over het water, heen', artist:'Studiohaven'}]}]);
});
test('tabular text and localized fields, malformed inputs and plain text fallback', () => {
  const b = readTable('Liedjes.txt','\uFEFFTitel;Artiest;Toonsoort;BPM;Tekst;Akkoorden\r\nWit;Zwart;F;84;Zacht;F G\r\n;;G;;;')!;
  assert.equal(b.errors.length,1);
  assert.equal(b.songs[0].body,'Title: Wit\nArtist: Zwart\nKey: F\nTempo: 84\n\n[Akkoorden]\nF G\n\n[Couplet]\nZacht');
  assert.equal(readTable('Land.txt','Land, water\n\nC G\nzee'),null);
  assert.throws(()=>table('Title,Lyrics\nTest,"bad'),/aanhaling/);
  assert.throws(()=>readTable('bad.csv','Number,Key\n1,F'),/Title/);
  assert.throws(()=>readTable('contacts.csv','Name,Email\nPrivate,Address'),/Title/);
  assert.throws(()=>textSet('Sets.txt','Song\n'.repeat(1001)),/1000/);
});
test('readable backup sidecars use titles and artists, never opaque ids', () => {
  const lists = readSets('sets.json',JSON.parse(fx('sets.json')));
  assert.deepEqual(lists,[{name:'Kadeconcert',items:[{title:'Langs de Kade',artist:''},{title:'Fietspad',artist:'Voorbeeld'}]}]);
  assert.deepEqual(textSet('Sets/Optreden.txt','1. Eerste\n2. Volgende'),{name:'Optreden',items:[{title:'Eerste'},{title:'Volgende'}]});
  assert.equal(textSet('Songs/Optreden.txt','1. Eerste\n2. Volgende'),null);
  assert.deepEqual(readSets('preferences.json',{colour:'blue'}),[]);
  assert.equal(readSets('sets.json',{sets:[{title:'Live',items:[{id:2}]}]})[0].items[0].title,'');
});
test('no arbitrary links for ambiguous or absent matches',()=>{
  const existing = [{id:1,title:'Tijd',artist:'Anna'},{id:2,title:'Tijd',artist:'Ella'}];
  assert.equal(matches({title:'Tijd'},existing),null);
  assert.equal(matches({title:'Tijd', artist:'Andere'},existing),null);
  assert.equal(matches({title:'Tijd', artist:'ELLA'},existing)?.id,2);
});

test('zip reads only requested files, detects corrupt bytes and bounds inflation',async()=>{
  for (const deflate of [true,false]) {
    const z = await zip([{name:'file.txt',data:'Hello'}],deflate);
    assert.deepEqual((await unzip(z,(_,bytes)=>bytes<5)).entries,[]);
    const view = new DataView(z.buffer);
    const dir = view.getUint32(z.length-6,true);
    view.setUint32(dir+16,42,true);
    assert.equal((await unzip(z)).skipped[0].why,'beschadigd');
    view.setUint32(dir+24,1,true);
    assert.equal((await unzip(z)).skipped[0].why,'beschadigd');
  }
});
