import { test } from 'node:test';
import assert from 'node:assert/strict';
import { combine, planImport, readImport, savedVocals, timingDraft } from './import.ts';
import { parseSong } from './parse.ts';
import { wordColumn } from './alignment.ts';
import { placements } from './review.ts';
import { recordingDraft } from './recording.ts';
import { progressions } from '../music/progressions.ts';
import { PulseDetector } from '../music/pulse.ts';
import { ChordEstimator } from '../music/estimate.ts';

const timed='[0:02.30]<0:02.30> De <0:03.45> maan <0:05.00>staat hoog<0:06.00>\n[0:08]<0:08>Boven <0:09>zee';
test('word cue offsets and end tags survive spacing, reflow, standalone, timing-only and audio drafts',()=>{
  const data=readImport(timed);
  assert.equal(data.cues[0].end,6);
  assert.deepEqual(data.cues[0].words?.map(w=>data.cues[0].text.slice(w.col).split(' ')[0]),['De','maan','staat']);
  const chart='Title: Proef\n[Couplet]\nFmaj7 G C\nG C';
  const imported=combine(chart,data);
  assert.match(imported,/De +maan/);
  const reopened=savedVocals(imported);
  const reflow=planImport(imported,reopened,{replace:true}).body;
  const audio=recordingDraft([{at:2.3,chord:'G'},{at:3.45,chord:'Am'}],12,'Test.wav',reopened);
  const transfer=timingDraft(imported.replace(/^(Line|Word) times: .*\n/gm,''),data)!;
  for (const body of [data.body,imported,reflow,audio,transfer]) {
    const saved=savedVocals(body);
    assert.deepEqual(saved.cues[0].words,[{col:0,offset:0},{col:3,offset:1.15},{col:8,offset:2.7}]);
    assert.equal(saved.cues[0].end,6);
    assert.deepEqual(saved.cues[1].words,[{col:0,offset:0},{col:6,offset:1}]);
    assert.deepEqual(parseSong(body).warnings,[]);
  }
  assert.equal(timingDraft(imported,readImport('[0:02.3]De maan staat hoog\n[0:08]Boven zee')),undefined);
});

test('wrong word slots, edited words and incomplete timings never silently move a later line',()=>{
  const body=readImport(timed).body;
  for(const broken of [body.replace('maan','baan'),body.replace('0@0','0@99999'),body.replace('0@0','bad')]) {
    const cues=savedVocals(broken).cues;
    assert.equal(cues[0].words,undefined);
    assert.equal(cues[1].words?.length,2);
  }
  assert.equal(savedVocals(body+'\nMeer woorden').cues[0].words,undefined);
  assert.doesNotMatch(readImport('Alleen tekst').body,/Word times/);
});

test('review reports displaced and estimated chord positions with real source coordinates',()=>{
  const body='[Couplet]\nG     D\nRode wolk\nC         Am\nEen dag\nG    D\nLangeweg';
  const found=placements(body);
  assert.deepEqual(found.map(p=>[p.severity,p.chord,p.row,p.col]),[
    ['check','Am',3,10],['check','D',5,5],['estimated','D',1,6]]);
  const song=combine('[Couplet]\nC G\nAm G',readImport('[0:02]<0:02>Een <0:03>dag\n[0:04]<0:04>De <0:05>maan<0:06>'));
  assert.deepEqual(placements(song),[]);
  assert.equal(placements(song.replace('dag','zon'))[0].severity,'estimated');
});

test('recurring progressions become named passages without dropping chords or inventing a chorus',()=>{
  const symbols='D C G Am F Em C G Am F'.split(' ');
  const changes=symbols.map((chord,i)=>({chord,at:i*2}));
  const groups=progressions(changes);
  assert.deepEqual(groups,[{name:'Schema A',chords:['C','G','Am','F'],starts:[1,6]}]);
  const body=recordingDraft(changes,20,'Zomer.wav');
  const sections=parseSong(body).sections;
  assert.deepEqual(sections.map(s=>s.name),['Spel 1','Schema A','Spel 2','Schema A 2']);
  assert.deepEqual(sections.map(s=>s.at),[0,2,10,12]);
  assert.deepEqual(sections.flatMap(s=>s.lines.flatMap(l=>l.kind==='chords'?l.chords.split(/\s+/):[])),symbols);
  assert.deepEqual(progressions(changes.map((c,i)=>({...c,chord:i%2?'A':'G'}))),[]);
  assert.deepEqual(progressions('G C D G C D'.split(' ').map((chord,i)=>({chord,at:[0,1,6,7,12,13][i]}))),[]);
});

test('local beat spans carry independent absolute phase and reach the saved recording draft',()=>{
  const signal=new Float32Array(8192*30);
  for(let t=.11;t<30;t+=60/(t<15?90:120)) {
    const i=Math.round(t*8192);
    signal.fill(.9,i,i+92);
  }
  const pulse=new PulseDetector();
  pulse.push(signal);
  assert.equal(pulse.finish(),undefined);
  assert.deepEqual(pulse.spans.map(s=>[s.start,s.end,s.bpm]),[[0,15,90],[15,30,120]]);
  const estimator=new ChordEstimator();
  estimator.push(signal);
  estimator.finish();
  assert.deepEqual(estimator.hints.tempos,pulse.spans);
  const draft=recordingDraft([{chord:'Am',at:0}],30,'Tempo',undefined,estimator.hints);
  assert.equal(parseSong(draft).meta['tempo map'],'0:00=90 0:15=120');
  assert.equal(parseSong(draft).meta.tempo,undefined);
  assert.deepEqual(parseSong(draft).warnings,[]);
});

test('one mark cannot crowd all chords onto the first word and a final line can use its word offsets',()=>{
  const text='Op de grote brug';
  const first={offset:0,col:0};
  assert.equal(wordColumn({text,words:[first]},.5,4),6);
  assert.equal(wordColumn({text,words:[first,{offset:1,col:3},{offset:4,col:6},{offset:5,col:12}]},.25,0),3);
});
