import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { zip, unzip } from '../app/zip.ts';
import { referenceResolver, matches, readTable, textSet, readSets, table } from './library.ts';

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

test('spreadsheet variants preserve exported song fields, shared sheets and repeated positions', () => {
  const raw = '\uFEFFsep=;\r\nName;Set List;Position;Song Title;Song Artist;Lyrics;Capo;Time Signature;Duration\r\n'+
    'Odd;Avond;2;Lamp;Studio;"[C]Knip het licht aan";2;3/4;2:10\r\n'+
    'Odd;Avond;1;Zon;Studio;;;;\r\n'+
    'Odd;Avond;3;Lamp;Studio;"[C]Knip het licht aan";2;3/4;2:10';
  const lib = readTable('BandHelper.csv',raw)!;
  assert.equal(lib.songs.length,1);
  assert.match(lib.songs[0].body,/Title: Lamp\nArtist: Studio\nTime: 3\/4\nCapo: 2\nDuration: 2:10/);
  assert.deepEqual(lib.lists[0].items.map(r=>r.title),['Zon','Lamp','Lamp']);
  const tsv = readTable('Songs.txt','Song_Title\tSong_Artist\r\nKleur\tVerf')!;
  assert.equal(tsv.songs[0].artist,'Verf');
  assert.deepEqual(textSet('Set Lists/Laat.txt','1. A\r2. B\r3. A')?.items.map(r=>r.title),['A','B','A']);
});

test('missing titles retain an unresolved slot instead of shortening a set', () => {
  const b = readTable('show.csv','Set List,Position,Song Title\nLive,1,Dag\nLive,2,\nLive,3,Dag')!;
  const find = referenceResolver([{title:'Dag',id:10}]);
  assert.equal(b.errors.length,1);
  assert.deepEqual(b.lists[0].items.map(find).map(t=>t?.id),[10,undefined,10]);
  assert.equal(b.lists[0].items.map(find).every(Boolean),false);
});

test('a bracketed lyric in a spreadsheet never becomes a public section title', () => {
  const song = readTable('songs.csv','Title,Lyrics\nWolk,"[Eigen woorden hier]\n[Verse 2]\n[C]Druppels"')!.songs[0];
  assert.deepEqual(song.sections,['Couplet','Verse 2']);
  assert.match(song.body,/\(Eigen woorden hier\)/);
});

test('set review resolves only unique targets across the band and selected imports', () => {
  const band = {title:'Rond',artist:'Delta',id:14};
  const added = {title:'Rond',artist:'東京',id:28};
  const find = referenceResolver([band,added]);
  const [list] = readSets('tonight.json',{sets:[{name:'Show',songs:[
    'Rond',{'Song Name':'Rond','Song Artist':'東京'},{title:'Rond',artist:'Delta'},
    {title:'Rond',artist:'大阪'},{id:14},{title:'Rond',artist:'東京'}
  ]}]});
  assert.deepEqual(list.items.map(find).map(t=>t?.id),[undefined,28,14,undefined,undefined,28]);
  assert.equal(referenceResolver([band])(list.items[1]),null);
  assert.equal(referenceResolver([band,{...band,id:55}])(list.items[2]),null);
});

test('bounded table and list variants reject oversized fields, item totals and extra columns', () => {
  assert.throws(()=>table('Title,Lyrics\nA,'+'x'.repeat(204801)),/veld/);
  assert.throws(()=>table('Title\n'+'X\n'.repeat(1001)),/1000/);
  assert.throws(()=>table('Title,Lyrics\n'+','.repeat(256)),/kolommen/);
  const items = Array(501).fill('Test');
  assert.throws(()=>readSets('sets.json',{sets:[{items},{items}]}),/1000/);
});
