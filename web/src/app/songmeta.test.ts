import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readMeta,writeMeta,suggestedKey} from './songmeta.ts';
import {mergeRows,mergeText} from './songmerge.ts';

test('Gegevens preserves source, aliases and bare links unless changed',()=>{
  const text='Titel: Morgen\r\nArtiest: De Toren\r\nBPM: 100\r\nOpmerking:  stil  \r\nHulp: eigen\r\nAm  x02210\r\nhttps://example.org/a · Start\r\nLink: https://example.org/b\r\n\r\n[Intro]\r\nAm   G\r\nTempo: hoor je mij?\r\n';
  const data=readMeta(text);
  assert.equal(writeMeta(text,data),text);
  const unfinished='Link:\nTitle: Schets\n[Intro]\nC';
  assert.equal(writeMeta(unfinished,readMeta(unfinished)),unfinished);
  assert.equal(data.artist,'De Toren');
  assert.equal(data.links[0].label,'Start');
  data.links=[{url:'https://example.org/b',label:'Live'}];
  data.tempo='125 triolen';data.capo='0';data.tuning='Drop D';data.time='6/8';data.key='Am';data.duration='3:12';
  const next=writeMeta(text,data);
  assert.match(next,/Tempo: 125 triolen\r\nOpmerking:  stil  \r\nHulp: eigen\r\nAm  x02210\r\nLink: https:\/\/example.org\/b · Live\r\n\r\n\[Intro\]\r\nAm   G\r\nTempo: hoor je mij\?\r\n$/);
  assert.deepEqual(readMeta(next),data);
});
test('removing a duplicated alias, replacing an inferred title and preserving a bare part',()=>{
  const text='De Toren - Morgen\nTempo: 80\nBpm: 120\n\n[Couplet]\nBas:\nG|---0---|\n';
  const data=readMeta(text);
  data.title='Morgenavond';data.tempo='';
  const next=writeMeta(text,data);
  assert.equal(next,'Title: Morgenavond\nDe Toren - Morgen\n\n[Couplet]\nBas:\nG|---0---|\n');
  assert.deepEqual(readMeta(next),data);
  const bare='Bas:\nG|---0---|';
  assert.equal(writeMeta(bare,{...readMeta(bare),key:'C'}),'Key: C\n'+bare);
});
test('merge requires a choice for each difference, preserves blanks and reconstructs either side',()=>{
  const mine='C\n\nvroeg\n[Slot]\nF\nG\n', theirs='D\n\nlaat\nextra\n[Slot]\nG';
  const rows=mergeRows(mine,theirs);
  assert.equal(mergeText(rows,new Map()),null);
  for(const side of ['mine','theirs'] as const){
    const choices=new Map(rows.map((_,i)=>[i,side] as const));
    assert.equal(mergeText(rows,choices),side==='mine'?mine:theirs);
  }
  const mix=new Map(rows.map((_,i)=>[i,i===0?'mine':'theirs'] as const));
  assert.equal(mergeText(rows,mix),'C\n\nlaat\nextra\n[Slot]\nG');
});

test('a saved chart offers only a missing key with enough chord evidence', () => {
  const text='Title: Het pad\r\nLink: https://example.org\r\n\r\n[Intro]\r\nAm Dm E7 Am\r\n';
  assert.equal(suggestedKey(text),'Am');
  assert.equal(suggestedKey(text.replace('Am Dm E7 Am','Am Dm')),'');
  assert.equal(suggestedKey('Key: G\n'+text),'');
  const next=writeMeta(text,{...readMeta(text),key:suggestedKey(text)});
  assert.equal(next,'Key: Am\r\n'+text);
  assert.equal(suggestedKey(next),'');
});
