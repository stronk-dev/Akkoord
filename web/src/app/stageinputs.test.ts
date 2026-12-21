import { test } from 'node:test';
import assert from 'node:assert/strict';
import { channelsFor,stageInputs } from './stageinputs.ts';

test('place labels follow channel edits and omit inactive parts',()=>{
  const lines=stageInputs(['bas','zang','toetsen'].map((role,i)=>({src_ref:{m:4,role,n:1},ch:i+1})),[{ch:1,mic:'Eigen microfoon'}]);
  assert.equal(lines[0].mic,'Eigen microfoon');
  assert.equal(channelsFor(lines,4,['bas','zang']),'2, 3');
  lines[1].ch=9;
  lines[2].out=true;
  assert.equal(channelsFor(lines,4,['bas','zang']),'9');
  assert.equal(channelsFor(lines,5,['bas','zang']),'');
});
