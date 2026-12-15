import test from 'node:test';
import assert from 'node:assert/strict';
import { readImport } from './import.ts';
import { parseSong } from './parse.ts';
import { readChanges, chartDraft, closestChart, loopDraft, type Chart } from './schemes.ts';

const chart:Chart={artist:'Test',title:'Wind',id:'example',match:true,centiseconds:1200,
  changes:'0:Am 190:E7 201:Am 400:C 600:F 800:G'};
const lyrics=readImport('[ti:Wind]\n[ar:Test]\n[length:0:12]\n[00:04]<00:04>De <00:06>wind\n[00:08]Draait om');

test('catalog imports keep instrumental leads, align to timed words and retain source attribution',()=>{
  const text=chartDraft(lyrics,chart).body;
  assert.match(text,/Chord source: Oliver Holloway.*CC BY-SA/);
  assert.match(text,/Am\n/);
  assert.match(text,/C  F\nDe wind/);
  assert.match(text,/Line times: 4 8/);
  assert.match(text,/Word times:/);
  assert.deepEqual(parseSong(text).chords,['Am','C','F','G']);
  assert.ok(!chartDraft(lyrics,chart).mismatch);
  assert.ok(chartDraft(lyrics,{...chart,centiseconds:30000}).mismatch);
  assert.notEqual(chartDraft(lyrics,chart,2).body,text);
  assert.equal(readChanges(chart,false).length,6);
  assert.equal(closestChart([{...chart,match:false}],'0:12'),undefined);
  assert.equal(closestChart([{...chart,centiseconds:23000},chart],'0:12'),chart);
});

test('plain lyrics stay untimed, instrumental selections need no cues',()=>{
  const plain=readImport('De wind\nDraait om');
  const draft=chartDraft(plain,chart);
  assert.doesNotMatch(draft.body,/Line times:| @/);
  assert.deepEqual(parseSong(draft.body).chords,['Am','C','F','G']);
  const meta=readImport('{"trackName":"Wind","instrumental":true}');
  assert.match(chartDraft(meta,chart).body,/\[Spel 1 @0:00\]/);
  assert.match(loopDraft(meta,'Am G','',2),/Am   G/);
});

test('one progression can fill a whole chart with a separate hook',()=>{
  const d=readImport('[00:00][Verse]\n[00:01]In de haven\n[00:04]bij de kade\n[00:07][Chorus]\n[00:08]Overal licht');
  const draft=loopDraft(d,'Dm F G C','G7 Am',2);
  assert.deepEqual(parseSong(draft).chords,['Dm','F','G','C','G7','Am']);
  assert.match(draft,/Line times: 1 4 8/);
  assert.throws(()=>loopDraft(d,'C bad G','',1));
});
