import test from 'node:test';
import assert from 'node:assert/strict';
import { ChordEstimator } from '../music/estimate.ts';
import { SR } from '../music/segment.ts';
import { readImport } from './import.ts';
import { recordingDraft } from './recording.ts';
import { parseSong } from './parse.ts';

test('local chord detector follows major, minor and silence across uneven blocks',()=>{
  const detector=new ChordEstimator();
  for (const chord of [[220,261.63,329.63],[196,247,293.66],[],[164.81,196,247]]) {
    const samples=Float32Array.from({length:SR*2},(_,i)=>chord.reduce((s,f)=>s+Math.sin(2*Math.PI*f*i/SR)*.2,0));
    for (let i=0;i<samples.length;i+=527) detector.push(samples.subarray(i,i+527));
  }
  const changes=detector.finish();
  assert.deepEqual(changes,[{at:0,chord:'Am'},{at:2,chord:'G'},{at:6,chord:'Em'}]);
  const body=recordingDraft(changes,8,'Test.wav');
  const song=parseSong(body);
  assert.deepEqual(song.chords,['Am','G','Em']);
  assert.equal(song.title,'Test');
  assert.equal(song.meta.duration,'0:08');
});

test('audio drafts honour enhanced word anchors, line repeats and instrumental gaps',()=>{
  const data=readImport('[ti:Blauw]\n[00:02.00][00:14.00]<00:02.00>Wolken <00:02.50>zingen');
  const changes=[{at:0,chord:'C'},{at:2,chord:'Am'},{at:2.5,chord:'G'},{at:11,chord:'Fm'},{at:14.5,chord:'G'}];
  const body=recordingDraft(changes,20,'name',data);
  assert.match(body,/\[Spel 1 @0:00\]\nC/);
  assert.match(body,/\[Zang 1 @0:02\]\nAm     G\nWolken zingen/);
  assert.match(body,/\[Spel 2 @0:11\]\nFm/);
  assert.match(body,/\[Zang 2 @0:14\]\n       G\nWolken zingen/);
  assert.throws(()=>recordingDraft(changes,10,'name',data),/tijden/);
  assert.throws(()=>recordingDraft([],10,'name'),/Geen akkoorden/);
});

