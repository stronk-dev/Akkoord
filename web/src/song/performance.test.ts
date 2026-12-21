import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseSong } from './parse.ts';
import { sungAt } from './linetime.ts';
import { spanAt } from './timeline.ts';
import { estimated, legacy, moveBlock, performanceLines, performanceSpans, validBlocks, corrected, freshProposal, adjustEntrance, entranceAt, matchingEntrance } from './performance.ts';

const song=parseSong('[Verse @0:02]\nBlue light\n[Chorus @0:13]\nTake a seat\nCatch a train\n[Bridge]\nNew station\n[End]\nLast stop');
const blocks=[{seq:0,start:8},{seq:1,start:24,lines:[24,33]},{seq:-1,start:40},{seq:1,start:64,lines:[65,74]},{seq:3,start:80}];
test('two choruses point to one written section and loop independently',()=>{
  const tl=performanceSpans(song,blocks,92,true);
  assert.equal(spanAt(tl,4),-1);
  assert.equal(spanAt(tl,68),3);
  assert.equal(tl[3].name,tl[1].name);
  assert.equal(tl[3].occ,1);
  assert.equal(tl[3].end,80);
  const lines=performanceLines(song,blocks,92);
  for(const t of [3,42,60,64])assert.equal(sungAt(lines,t).active,-1);
  assert.equal(lines[sungAt(lines,76).active].text,'Catch a train');
  assert.equal(lines[sungAt(lines,76).active].seq,3);
  assert.ok(!lines.some(l=>l.sec==='Bridge'));
  assert.ok(validBlocks(corrected(blocks,lines,92),4,92));
});
test('copy keeps line offsets and does not change the original',()=>{
  assert.deepEqual(moveBlock(blocks[1],3).lines,[27,36]);
  assert.equal(blocks[1].start,24);
  assert.ok(validBlocks(blocks,4,92));
  assert.ok(!validBlocks(blocks,4,76));
  assert.ok(!validBlocks([{seq:0,start:1,lines:[3,2]}],1,5));
  assert.ok(!validBlocks([{seq:0,start:1,lines:[2],ends:[6]}],1,5));
});
test('the original owns old stamps and a fresh estimate ignores them',()=>{
  assert.equal(legacy(song,{})[0].start,2);
  assert.equal(estimated(song,{},92)[0].start,0);
  assert.equal(legacy(song,{})[1].start,13);
});

test('only an untouched compatible take can audition a proposal automatically',()=>{
  const a={source:'take:11:x',signature:'v1',writable:true,song_rev:2,rev:0,blocks:[],proposal:{blocks}};
  assert.equal(freshProposal(a,4,92),blocks);
  for(const delta of [{source:'spotify:s'},{source:'t1'},{rev:1},{stale:true},{blocks},{proposal:undefined}]){
    assert.equal(freshProposal({...a,...delta},4,92),undefined);
  }
  assert.equal(freshProposal(a,3,92),undefined);
  assert.equal(freshProposal(a,4,70),undefined);
});
test('switch at a repeated chorus across a longer solo, matching explicit cues only',()=>{
  const other=[{seq:1,start:13},{seq:2,start:40},{seq:1,start:76,lines:[81,-1]}];
  assert.equal(entranceAt(blocks,5),undefined);
  assert.equal(entranceAt(blocks,60),undefined);
  const point=entranceAt(blocks,66)!;
  assert.deepEqual(point,{section:1,occurrence:1,row:0});
  assert.equal(matchingEntrance(point,other),81);
  assert.equal(matchingEntrance(entranceAt(blocks,75)!,other),undefined);
  assert.equal(matchingEntrance(point,other.slice(0,2)),undefined);
  assert.equal(matchingEntrance(entranceAt(blocks,64)!,other),76);
  const adjusted=adjustEntrance(other,2,0,80.5,4,92)!;
  assert.equal(matchingEntrance(point,adjusted),80.5);
  assert.equal(other[2].lines![0],81);
  assert.equal(matchingEntrance(entranceAt(adjusted,82)!,blocks),65);
});
test('correcting one entrance respects cuts, explicit ends and neighbouring lines',()=>{
  const take=[{seq:1,start:0,lines:[1,6,9,-1],ends:[5,8,12,-1]}];
  assert.equal(entranceAt(take,5)?.row,undefined);
  for(const t of [-1,0,4.9,8,9,13,NaN])assert.equal(adjustEntrance(take,0,1,t,4,12),undefined);
  assert.equal(adjustEntrance(take,0,3,11,4,12),undefined);
  assert.deepEqual(adjustEntrance(take,0,1,5.1,4,12),[{...take[0],lines:[1,5.1,9,-1]}]);
});

test('a late first line can pull its own detected boundary back, never a neighbour',()=>{
  const take=[{seq:0,start:1,lines:[1],ends:[8]},{seq:1,start:10,lines:[10,13]}];
  assert.deepEqual(adjustEntrance(take,1,0,9.5,2,20),[take[0],{seq:1,start:9.5,lines:[9.5,13]}]);
  assert.equal(adjustEntrance(take,1,0,7.99,2,20),undefined);
});
