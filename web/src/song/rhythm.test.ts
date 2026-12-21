import { test } from 'node:test';
import assert from 'node:assert/strict';
import cases from '../../../testdata/rhythm.json' with { type: 'json' };
import { isChordLine, rhythmMark, tokenize, transposeLine } from './chord.ts';
import { fromChordPro, toChordPro } from './chordpro.ts';
import { parseSong } from './parse.ts';
import { parseMeter, clicks } from '../music/beat.ts';
import { visibleParts } from './lanes.ts';
import { timeline, sectionBars } from './timeline.ts';
import { cueMeter, rhythmAt, rhythmTrack, markedClick } from './rhythm.ts';
import { lyricsOnly } from './reading.ts';
import { renderPages } from './render.ts';
import { a4, PRINT } from './layout.ts';
import { stageFit, paperFit } from './stage.ts';

test('rhythm notation and sung words have the same boundaries as scat', () => {
  for (const {line,music,marks} of cases) {
    assert.equal(isChordLine(line), music, line);
    if (!music) continue;
    const tokens = tokenize(transposeLine(line,2));
    assert.deepEqual(tokens.map(t=>rhythmMark(t.text)).filter(Boolean),marks);
    assert.ok(tokens.every(t=>!rhythmMark(t.text) || !t.chord));
  }
});

test('the shared stop after a staff survives every part, vocal view, stage and paper', () => {
  const song = parseSong('[Couplet]\nBas: kort\nG|-----|\nD|-----|\nA|-3---|\nE|-----|\n| C . . STOP |\nDe haven slaapt\n| HIT | PUSH | N.C. | TACET | FERMATE |');
  const section = visibleParts(song.sections[0],['drums']);
  assert.ok(!section.lines.some(l=>l.kind==='tab'));
  assert.equal(sectionBars(section),6);
  for (const secs of [[section], lyricsOnly([section])]) {
    for (const width of [390,1440,0]) {
      const frame = width ? {...a4(),width,height:844} : a4();
      const f = width ? stageFit(secs,frame,PRINT,false) : paperFit(secs,frame,PRINT);
      const html = renderPages(song,f,frame,PRINT,width?'px':'pt',{flow:f.flow});
      assert.deepEqual([...html.matchAll(/data-rhythm="([^"]+)"/g)].map(m=>m[1]),['STOP','HIT','PUSH','N.C.','TACET','FERMATE']);
      assert.match(html,/De haven slaapt/);
      assert.equal(html.includes('data-c="C"'),secs[0]===section);
    }
  }
});

test('the pulse counts through a break, pushes on the last triplet and keeps the grouped meter', () => {
  const song = parseSong('[Intro]\n| HIT . . STOP . . . | PUSH . . . . . . | x2\n[Brug]\n| TACET |');
  const meter = parseMeter('7/8 3+2+2','120 triolen');
  const track = rhythmTrack(song,meter,timeline(song,{bpm:120,beats:7}));
  const cue = (t:number) => rhythmAt(track,t);
  const grid = clicks(0,17.5,120,meter);
  const visual = grid.map(c=>({...c,...markedClick(cue,c.t,c.sub,meter,120)})).filter(c=>c.visible);
  assert.deepEqual(visual.filter(c=>c.mark==='STOP').map(c=>[c.t,c.beat,c.accent]),[[1.5,3,true],[8.5,3,true]]);
  assert.deepEqual(visual.filter(c=>c.strike).map(c=>[c.beat,c.sub]),[[0,undefined],[6,2],[0,undefined],[6,2]]);
  assert.equal(visual.filter(c=>c.mark==='TACET').length,7);
  assert.equal(cue(17.5),undefined);
  assert.equal(cue(0),'HIT','seek back to the first bar');
});

test('a take with a count-in and repeated sections uses the active pass', () => {
  const song = parseSong('[Intro]\n| N.C. |\n[Outro]\n| FERMATE |');
  const spans = [0,2,4,6].map(start=>({name:'',occ:0,timed:true,start,end:start+2}));
  const track = rhythmTrack(song,parseMeter('4/4'),spans,[{seq:-1},{seq:1},{seq:0},{seq:1}]);
  assert.deepEqual([1,3,5,7].map(t=>rhythmAt(track,t)),[undefined,'FERMATE','N.C.','FERMATE']);
});

test('a straight click adds only the written offbeat, leaving other half beats silent', () => {
  const song = parseSong('[Intro]\n| C . . PUSH |');
  const meter = parseMeter('4/4');
  const track = rhythmTrack(song,meter,timeline(song,{bpm:120}));
  const cue = (t:number) => rhythmAt(track,t);
  const grid = clicks(0,2,120,cueMeter(meter,cue));
  assert.deepEqual(grid.filter(c=>!markedClick(cue,c.t,c.sub,meter,120).silent).map(c=>c.t),[0,.5,1,1.25,1.5]);
  assert.equal(markedClick(cue,1.25,1,meter,120).strike,true);
  assert.equal(markedClick(cue,1.5,undefined,meter,120).strike,false);
});

test('ChordPro keeps rhythm in mixed bars with and without words', () => {
  for (const body of ['| C . . STOP |','| C . . STOP |\nEen rode fiets','| N.C. | PUSH . C . |']) {
    const source = '[Intro]\n' + body;
    assert.deepEqual(parseSong(fromChordPro(toChordPro(source))).sections,parseSong(source).sections);
  }
});
