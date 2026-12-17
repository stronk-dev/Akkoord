import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseSong } from './parse.ts';
import { sungAt } from './linetime.ts';
import { spanAt } from './timeline.ts';
import { estimated, legacy, moveBlock, performanceLines, performanceSpans, validBlocks, corrected } from './performance.ts';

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
