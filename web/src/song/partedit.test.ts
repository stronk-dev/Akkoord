import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sourceHistory, unlabelledStaves, labelStaves } from './partedit.ts';
import { parseSong } from './parse.ts';

const bass=['G|-----|','D|-----|','A|-3---|','E|-----|'];
const guitar=['e|-----|','B|-----|',...bass];
const drums=['HH|x-x-x-|','SD|--o---|','BD|o---o-|'];
const intro=['Title: Sporen','','[Intro]','| C |'];
const src=[...intro,...bass,'','[Vers]',...guitar,'','Bas:',...bass,'D','Langs de kade','','[Brug]',...drums].join('\n');

test('only unlabelled systems enter the proposal, in order, and ambiguous strings ask',()=>{
  const proposals=unlabelledStaves(src);
  assert.deepEqual(proposals.map(p=>[p.section,p.count,p.suggested]),[['Intro',4,'Bas'],['Vers',6,''],['Brug',3,'Drums']]);
  assert.equal(proposals[0].row,4);
  const five=unlabelledStaves([...intro,...bass,'B|-----|'].join('\n'));
  assert.equal(five[0].suggested,'Bas');
  const result=labelStaves(src,proposals,['Bas','Gitaar','Drums']);
  assert.equal(unlabelledStaves(result).length,0);
  assert.match(result,/\| C \|\nBas:\nG\|/);
  assert.equal(result.split('Bas:').length,3);
  assert.equal(parseSong(result).sections[1].lines.at(-1)?.kind,'pair');
  assert.equal(labelStaves(src,proposals,['Iedereen','', 'Iedereen']),src);
});

const snap=(value:string,end=value.length)=>({value,start:end,end,scroll:12});
test('folding does not become an edit, rewrite the source or reset undo and redo',()=>{
  const history=sourceHistory(snap(src));
  const next=src.replace('Langs de kade','Over de kade');
  history.record(snap(next));
  history.breakGroup();
  history.record(snap(next,2));
  assert.deepEqual(history.move(false),snap(src));
  history.breakGroup();
  assert.deepEqual(history.move(true),snap(next));
  history.reset(snap('another song'));
  assert.equal(history.move(false),undefined);
  assert.equal(history.move(true),undefined);
});

test('one continuous typing run undoes together, caret changes, discrete inserts and pastes stay separate',()=>{
  const h=sourceHistory(snap(''));
  h.record(snap('a'),'insertText',1);
  h.record(snap('ab'),'insertText',100);
  h.before({start:0,end:0,scroll:5});
  h.record(snap('cab',1),'insertText',150);
  h.record(snap(src),'insertFromPaste',200);
  h.record(snap(src+'\n'+bass.join('\n')));
  assert.equal(h.move(false)?.value,src);
  assert.equal(h.move(false)?.value,'cab');
  assert.equal(h.move(false)?.value,'ab');
  assert.equal(h.move(false)?.value,'');
  assert.equal(h.move(true)?.value,'ab');
  h.record(snap('new'));
  assert.equal(h.move(true),undefined);
});
