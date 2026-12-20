import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseSong } from './parse.ts';
import { parseMeter } from '../music/beat.ts';
import { patternText, tempoKey, tempoText } from './tempo.ts';
import { facts, transitions } from '../app/sethints.ts';

test('a tempo revision edits only the existing header', () => {
  const song = 'Title: Steiger\r\nBPM:  ca. 96 \r\nTempo map: 0:00=93 0:12=99\r\n\r\n[Deel @0:01]\r\nG D\r\n';
  assert.equal(tempoText(song,110),song.replace('ca. 96','110'));
  assert.equal(tempoText('Title: Boot\n\n[Deel]\nG\n',95),'Tempo: 95\nTitle: Boot\n\n[Deel]\nG\n');
  assert.equal(tempoText('Tempo: 90\n'+song,98),null);
  for (const n of [0,29,301,100.5]) assert.equal(tempoText(song,n),null);
});
test('a temporary tempo identifies the exact occurrence and version', () => {
  const a = {song:2,version:4,key:'boot',occurrence:'8:5:0'};
  assert.equal(tempoKey(a),tempoKey({...a,key:'hernoemd'}));
  for (const delta of [{version:7},{occurrence:'8:5:1'},{occurrence:'8:6:0'},{occurrence:undefined}])
    assert.notEqual(tempoKey(a),tempoKey({...a,...delta}));
});
test('tempo hints use the selected version unless overridden and never invent a fallback', () => {
  const docs = ['','Tempo: ca. 92','BPM: ♩=84','Tempo: 1000'].map(facts);
  assert.equal(docs[3].tempo,null);
  assert.deepEqual(transitions([{song:1},{song:1,bpm:124},{song:1,version:2},{break:true},{song:1,bpm:140},{song:3},{song:1}],id=>docs[id]),
    [[],[],['Tempo 124 → 84 BPM'],[],[],[],[]]);
});

test('save the pattern and tempo independently without touching parts, lyrics, timing or the original line endings', () => {
  const song='Title: Veer\r\nBPM:  ca. 96,5 \r\nTime signature: 4/4\r\nTempo map: 0:00=93\r\n\r\n[Deel]\r\nG D\r\nTempo: 48\r\n';
  const m=parseMeter('7/8 3+2+2','120 triolen');
  const next=patternText(song,m)!;
  assert.equal(next,song.replace('4/4','7/8 3+2+2').replace('96,5','96,5 triolen'));
  const faster=tempoText(next,115)!;
  assert.equal(faster,next.replace('ca. 96,5','115'));
  const {meta}=parseSong(faster);
  assert.deepEqual(parseMeter(meta.time,meta.tempo),m);
  assert.equal(patternText(next,parseMeter('4/4')),song);
  assert.equal(patternText('Maat: 5/4\n'+song,m),null);
  assert.equal(patternText('Tempo: 104\n'+song,m),null);
});
test('setting the click on an untimed chart leaves the starting tempo unset', () => {
  const song='Title: Veer\n\n[Deel]\nG D\n';
  assert.equal(patternText(song,parseMeter('6/8')),'Maat: 6/8\n'+song);
  const next=patternText(song,parseMeter('4/4','achtsten'))!;
  assert.equal(next,'Tempo: achtsten\nMaat: 4/4\n'+song);
  assert.equal(tempoText(next,111),'Tempo: 111 achtsten\nMaat: 4/4\n'+song);
});
