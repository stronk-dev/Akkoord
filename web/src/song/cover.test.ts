import test from 'node:test';
import assert from 'node:assert/strict';
import {coverQuery,silentCover} from './cover.ts';
import {readImport} from './import.ts';
import {parseSong} from './parse.ts';
import {applySource} from './slots.ts';
import {placeProgression} from './progression.ts';

const record=readImport(JSON.stringify({trackName:'Zon op de kade',artistName:'Dwaallicht',
  duration:20,syncedLyrics:'[00:02.00]Zon op de kade\n[00:07.00]De veerpont zwaait terug\n[00:12.00]Nog een rondje varen'}));
const chart={artist:record.artist,title:record.title,source:'Chordonomicon',id:'kade',license:'CC BY-NC 4.0',
  via:'musicbrainz',match:'zeker' as const,chords:['Am','D','G','Em','C','F']};
test('only an explicit pair in the list offers a cover lookup',()=>{
  for(const dash of ['-','–','—'])assert.deepEqual(coverQuery('  De-Kade '+dash+' Langs het water - live '),{artist:'De-Kade',title:'Langs het water - live'});
  for(const raw of ['Een titel','Een-naam','Naam - ','https://example.test/ - Nummer','Naam - Titel\nEigen woorden','Naam - '+'x'.repeat(161)])assert.equal(coverQuery(raw),undefined);
});
test('one proposed recording can supply links, words and chords without losing the source credits',()=>{
  const link='https://www.youtube.com/watch?v=abcdefghijk';
  const body=applySource(placeProgression(record.body,chart).body,{slot:'youtube',url:link});
  const song=parseSong(body);
  assert.equal(song.meta.link,link);
  assert.equal(song.title,chart.title);
  assert.match(song.meta['chord source'],/Chordonomicon · kade/);
  assert.ok(song.sections.some(s=>s.lines.some(l=>l.kind==='pair')));
  assert.match(body,/De veerpont/);
  assert.match(body,/Line times:/);
});
test('deselecting the lyrics removes words and their timings from each kind of proposal',()=>{
  const timed={...chart,match:true,changes:'0:Am 400:D 1000:G',centiseconds:2000};
  for(const body of [silentCover(record),silentCover(record,undefined,chart),silentCover(record,timed)]){
    assert.doesNotMatch(body,/veerpont|rondje varen|Line times|Word times/);
    const song=parseSong(body);
    assert.equal(song.artist,chart.artist);
    assert.equal(song.title,chart.title);
    if(body.includes('Chord source:'))assert.ok(song.chords.includes('Am'));
  }
  assert.match(record.body,/De veerpont/);
});
