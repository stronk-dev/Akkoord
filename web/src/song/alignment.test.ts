import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { combine, planImport, readImport, savedVocals } from './import.ts';
import { editDraft } from './draft.ts';
import { parseSong } from './parse.ts';
import { renamedPicks, resolve, type Grip } from './resolve.ts';
import { ChordEstimator } from '../music/estimate.ts';
import { chartDraft, readChanges, type Chart } from './schemes.ts';
import { PulseDetector } from '../music/pulse.ts';

const lrc=Array.from({length:12},(_,i)=>'[00:'+String(i*4).padStart(2,'0')+'.00]Regel '+(i+1)).join('\n');
const chart='Title: Proefrit\nOrder: Couplet, Refrein, Couplet, Refrein\n[Couplet @0:00 @0:24]\n| C | F | G | C |\n[Refrein @0:16 @0:40]\n| Am | G |';
test('unequal stamped verses and choruses honour real boundaries and carry line times',()=>{
  const data=readImport(lrc), plan=planImport(chart,data);
  assert.equal(plan.body,readFileSync(new URL('../../../testdata/import/proefrit.txt',import.meta.url),'utf8').trimEnd());
  assert.deepEqual(plan.mapping.map(p=>p.start),[0,4,6,10]);
  assert.deepEqual(savedVocals(plan.body).cues.map(c=>c.at),data.cues.map(c=>c.at));
  const song=parseSong(plan.body);
  assert.deepEqual(song.warnings,[]);
  for (const section of song.sections) for (const l of section.lines) {
    assert.equal(l.kind,'pair');
    if (l.kind==='pair') assert.equal(l.lyric.indexOf('Regel'),l.chords.search(/[A-G]/));
  }
  const reworked=planImport(plan.body,data,{replace:true,starts:{1:3}});
  assert.equal(reworked.mapping[1].reason,'Handmatig');
  assert.match(reworked.body,/\[Refrein @0:12\]/);
  assert.throws(()=>planImport(plan.body,data,{replace:true,starts:{1:6}}),/minstens/);
});

test('repeated phrases, custom section choices, note, grip and tab retention',()=>{
  const data=readImport('Schemering\nHet plein\nGele maan\nNaar huis\nNaar zee\nOp reis\nZonsopgang\nNaar huis\nNaar zee');
  const src='Title: Pad\nC  x32010\nOrder: A, Hook, A, Hook, Solo\n[A]\n| C | D |  x2\n> zacht\n[Hook]\nG D\n[Solo]\ne|--3--5--|';
  const plan=planImport(src,data,{voices:['A','Hook']});
  assert.deepEqual(plan.mapping.map(p=>p.start),[0,3,5,7]);
  assert.match(plan.body,/C  x32010/);
  assert.match(plan.body,/e\|--3--5--\|/);
  assert.equal(plan.body.match(/> zacht/g)?.length,2);
  assert.deepEqual(parseSong(plan.body).warnings,[]);
  assert.deepEqual(savedVocals(plan.body).cues.map(c=>c.text),data.cues.map(c=>c.text));
  const grip:Grip={n:'G',s:'Hook',b:1,f:[3,2,0,0,0,3],g:[2,1,0,0,0,3]};
  assert.equal(resolve('G','Hook 2',[grip],parseSong(plan.body)).grip,grip);
  const own={...grip,s:'Hook 2'};
  assert.equal(resolve('G','Hook 2',[grip,own],parseSong(plan.body)).grip,own);
});

test('Lyricsfile word anchors improve placement and unsupported YAML falls back to LRC',()=>{
  const syncedLyrics='[00:02.00]Op het plein vandaag\n[00:06.00]Zon';
  const lyricsfile='version: "1.0"\nlines:\n  - text: "Op het plein vandaag"\n    words:\n      - text: "Op "\n        start_ms: 2000\n      - text: "het "\n        start_ms: 4000\n      - text: "plein "\n        start_ms: 5150\n    start_ms: 2000\n    end_ms: 6000';
  const data=readImport(JSON.stringify({syncedLyrics,lyricsfile}));
  assert.equal(data.cues[0].words?.[1].col,3);
  assert.equal(data.cues[0].end,6);
  assert.match(combine('[Couplet]\nG D\nG',data),/G  D\nOp het plein vandaag/);
  assert.deepEqual(readImport(JSON.stringify({syncedLyrics,lyricsfile:'lines: *bad'})).cues,readImport(syncedLyrics).cues);
});

test('preview nudge can apply to identical pairs and split or join keeps order',()=>{
  const body='Order: A, B\n[A]\nG    C\nRode maan\nAm\nDe weg\n[B]\nG    C\nRode maan';
  const moved=editDraft(body,body.indexOf('C'),'right',true);
  assert.equal(moved.count,2);
  assert.equal(moved.body.match(/G     C/g)?.length,2);
  const split=editDraft(body,body.indexOf('De weg'),'split');
  assert.match(split.body,/Order: A, A 2, B/);
  assert.match(split.body,/\[A 2\]\nAm\nDe weg/);
  const joined=editDraft(split.body,split.caret,'join');
  assert.deepEqual(parseSong(joined.body).order,['A','B']);
  assert.throws(()=>editDraft(body,body.indexOf('Order'),'left'),/cursor/);
});

test('constant pulse, chord colours and silence',()=>{
  const pulse=new PulseDetector();
  pulse.push(Float32Array.from({length:8192*12},(_,i)=>i%4096<100?.7:0));
  assert.equal(pulse.finish()?.bpm,120);
  for(const [chord,freq] of Object.entries({C7:[130.81,164.81,196,233.08],Cmaj7:[130.81,164.81,196,246.94],C5:[130.81,196],Csus4:[130.81,174.61,196],Csus2:[130.81,146.83,196]})) {
    const d=new ChordEstimator();
    d.push(Float32Array.from({length:16384},(_,i)=>freq.reduce((s,f)=>s+Math.sin(2*Math.PI*f*i/8192)*.2,0)));
    assert.deepEqual(d.finish(),[{at:0,chord}]);
  }
  const quiet=new ChordEstimator();
  quiet.push(new Float32Array(8192*7));
  assert.deepEqual(quiet.finish(),[]);
  assert.equal(quiet.hints.bpm,undefined);
});

test('splitting a custom vocal section uses the time in play order and keeps the cues after joining',()=>{
  const src='Order: Hook, Break\nVocal parts: Hook, Break\nLine times: 2 4 7.5\n[Break @0:04]\nC\nOp pad\nD\nNaar huis\n[Hook]\nOnze boot';
  const split=editDraft(src,src.indexOf('Naar huis'),'split');
  assert.match(split.body,/\[Break 2 @0:07.5\]\nD\nNaar huis/);
  assert.match(split.body,/Vocal parts: Hook, Break, Break 2\n/);
  assert.deepEqual(savedVocals(split.body).cues,savedVocals(src).cues);
  const joined=editDraft(split.body,split.caret,'join');
  assert.deepEqual(savedVocals(joined.body).cues,savedVocals(src).cues);
  assert.equal(parseSong(joined.body).meta['vocal parts'],'Hook, Break');
});

test('pulse distinguishes fast clicks from half tempo and avoids imposing one grid across a tempo change',()=>{
  function tempo(bpm:number, offbeat=false, later=bpm) {
    const signal=new Float32Array(30*8192);
    for(let t=.11;t<30;t+=60/(t<15?bpm:later)) {
      const i=Math.round(t*8192);
      signal.fill(.9,i,i+92);
      if (offbeat) {
        const j=i+Math.round(40/bpm*8192);
        signal.fill(.5,j,j+92);
      }
    }
    const p=new PulseDetector();
    for(let i=0;i<signal.length;i+=739) p.push(signal.subarray(i,i+739));
    return p.finish()?.bpm;
  }
  for(const bpm of [65,92,115,130,140,150,170,180,190]) {
    assert.equal(tempo(bpm),bpm);
    assert.equal(tempo(bpm,true),bpm);
  }
  assert.equal(tempo(90,false,120),undefined);
  const held=new PulseDetector();
  held.push(Float32Array.from({length:8192*12},(_,i)=>Math.sin(2*Math.PI*110*i/8192)*.2));
  assert.equal(held.finish(),undefined);
});

// Original stress fixture. The vocal begins after a tab intro, crosses a
// tempo change, and repeats a hook. The encore is deliberately off the set.
const sluis=(ext:string)=>readFileSync(new URL('../../../testdata/import/sluis.'+ext,import.meta.url),'utf8').trimEnd();

test('late vocals retain word timing, renamed hook grips and an unplayed encore across reflow',()=>{
  const original=sluis('txt'), renamed=original.replaceAll('Hoek','Boei'), lyrics=readImport(sluis('lrc'));
  const grip:Grip={n:'G',s:'Hoek',b:1,f:[3,2,0,0,0,3],g:[2,1,0,0,0,3]};
  const picks=renamedPicks(parseSong(original),parseSong(renamed),[grip]);
  assert.deepEqual(picks,[{...grip,s:'Boei'}]);
  const first=planImport(renamed,lyrics,{voices:['Kade','Boei']});
  const again=planImport(first.body,savedVocals(first.body),{replace:true});
  for (const {body,order} of [first,again]) {
    const song=parseSong(body);
    assert.deepEqual(song.warnings,parseSong(original).warnings);
    assert.deepEqual(order,['Intro','Kade','Boei','Kade 2','Boei 2']);
    assert.equal(song.meta['tempo map'],'0:00=90 0:15=120');
    const {cues}=savedVocals(body);
    assert.deepEqual(cues.map(c=>[c.text,c.at]),lyrics.cues.map(c=>[c.text,c.at]));
    assert.deepEqual(cues.map(c=>c.words?.map(w=>[w.col,w.offset])??[]),[
      [[0,0],[8,.44]],[],[[0,0],[8,.33]],[],
    ]);
    assert.ok(body.includes('[Intro @0:00]\nC\ne|--0-1--|'));
    assert.ok(body.endsWith(original.slice(original.indexOf('[Reservestuk]'))));
    assert.equal(body.match(/> samen/g)?.length,2);
    assert.equal(resolve('C','Kade',picks,song).source,'text');
    assert.equal(resolve('G','Boei 2',picks,song).grip,picks[0]);
  }
});

test('missing vocals cannot overwrite a chart and the short passing chord is recoverable',()=>{
  const empty=readImport(JSON.stringify({trackName:'Sluis',plainLyrics:null,duration:24}));
  assert.throws(()=>planImport(sluis('txt'),empty,{replace:true}),/nieuw liedje/);
  const chart:Chart={artist:'Akkoord testset',title:'Sluis',id:'swing',match:true,centiseconds:2400,
    changes:'0:C 800:F 1180:F#dim 1200:G 1600:C 2000:G'};
  assert.deepEqual(readChanges(chart).map(c=>c.chord),['C','F','G','C','G']);
  assert.deepEqual(readChanges(chart,false)[2],{at:11.8,chord:'F#dim'});
  const instrumental=chartDraft(empty,chart,0,false).body;
  assert.ok(parseSong(instrumental).chords.includes('F#dim'));
  assert.doesNotMatch(instrumental,/Line times:|Word times:|\[Zang/);
  const lyrics=readImport(sluis('lrc'));
  for (const clean of [true,false]) {
    const body=chartDraft(lyrics,chart,0,clean).body;
    assert.equal(parseSong(body).chords.includes('F#dim'),!clean);
    assert.deepEqual(savedVocals(body).cues.map(c=>[c.text,c.at]),lyrics.cues.map(c=>[c.text,c.at]));
  }
});

test('swung eighth notes follow the two local tempi without becoming extra beats',()=>{
  const signal=new Float32Array(30*8192);
  for (let t=.11;t<30;) {
    const beat=60/(t<15?90:120);
    const down=Math.round(t*8192), off=Math.round((t+beat*2/3)*8192);
    signal.fill(.9,down,down+92);
    signal.fill(.5,off,off+92);
    t+=beat;
  }
  const pulse=new PulseDetector();
  pulse.push(signal);
  assert.equal(pulse.finish(),undefined);
  assert.deepEqual(pulse.spans.map(s=>[s.start,s.end,s.bpm]),[[0,15,90],[15,30,120]]);
});
