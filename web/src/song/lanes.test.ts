import { sectionBars } from './timeline.ts';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { parseSong, tabPrefix, tabRows, headRow } from './parse.ts';
import { visibleParts, namesForPart, laneStrings } from './lanes.ts';
import { mergeLanes } from './laneops.ts';
import { fromChordPro, toChordPro } from './chordpro.ts';
import { transposeTabLines } from './tabs.ts';
import { readGrid, writeGrid } from './tabgrid.ts';

const bass = 'Bas: op de tel\nG|-----|\nD|-----|\nA|-3---|\nE|---3-|';
const drum = 'Drums:\nHH|x-x-x-x-|\nSD|--o---o-|\nBD|o---o---| x4';
const horns = 'Blazers:\n| F#  A B . | G . . . |';
const shared = '[Intro]\nC\nKom erbij\nE|--4--|';
const src = [shared,bass,drum,horns].join('\n');
test('the legacy shared label stays visible to any musician',()=>{
  const section=parseSong('[Intro]\nIedereen:\nG|-----|\nD|-----|\nA|-3---|\nE|---3-|').sections[0];
  assert.equal(section.lanes?.[0]?.part,'Iedereen');
  assert.equal(visibleParts(section,['Drums']),section);
});
test('lanes require notation, keep the shared riff and the chord above a label unpaired',()=>{
  const s=parseSong(src).sections[0];
  assert.deepEqual(s.lanes?.map(l=>[l.part,l.row,l.end]),[['Bas',4,9],['Drums',9,13],['Blazers',13,15]]);
  assert.equal(s.lanes![0].remark,'op de tel');
  assert.equal(parseSong('[Intro]\nBas:\nIk kom eraan').sections[0].lanes,undefined);
  assert.equal(parseSong('[Intro]\nC\n'+drum).sections[0].lines[0].kind,'chords');
  assert.equal(parseSong(bass).sections[0].lanes?.[0].part,'Bas');
  assert.equal(parseSong('[Intro]\nDuet:\nG|---|',['Duet']).sections[0].lanes?.[0].part,'Duet');
  assert.deepEqual(parseSong(src,['bas','drums']).sections[0].lanes?.map(l=>l.part),['Bas','Drums','Blazers']);
  assert.equal(visibleParts(s,[]),s);
  assert.equal(sectionBars(s),sectionBars(parseSong(shared).sections[0]));
  assert.deepEqual(namesForPart('5-snarige bas',[]),['G','D','A','E','B']);
  const own=visibleParts(s,['sax']);
  assert.deepEqual(own.hiddenParts,['Bas','Drums']);
  assert.equal(headRow.get(own),0);
  assert.deepEqual(own.lines.map(l=>l.kind),['pair','tab','label','chords']);
  assert.equal(visibleParts(s,['sax'],true),s);
  assert.deepEqual(visibleParts(s,['Bas','Drums']).hiddenParts,['Blazers']);
});
test('drum staff names, hits and repeats survive the editor and never transpose',()=>{
  const rows=drum.split('\n').slice(1);
  assert.deepEqual(tabRows(rows),[1,1,1]);
  assert.deepEqual(transposeTabLines(rows,5).lines,rows);
  for(const name of ['HH','SD','BD','T1','T2','FT','CR','RD','HHf','CB'])assert.equal(tabPrefix(name+'|x--o|').name,name);
  assert.equal(tabRows(['HH|x--singer'])[0],0);
  assert.deepEqual(namesForPart('Drums',[]),['HH','SD','BD']);
  const g=readGrid(rows,null,8)!;
  assert.deepEqual(g.names,['HH','SD','BD']);
  assert.match(writeGrid(g)[2],/^BD\|.*o.*o/);
});
test('ChordPro instrument selectors import into the previous section and survive round trip',()=>{
  for(const label of [': Bass','-bass',': Bass riff']) {
    const s=fromChordPro('{start_of_verse: Couplet}\n[C]Hoi\n{end_of_verse}\n{start_of_tab'+label+'}\nG|----|\n{end_of_tab}');
    assert.match(s,/\[Couplet\][\s\S]*Bas:\nG\|----\|/);
    assert.equal(parseSong(s).sections.length,1);
  }
  const cp=toChordPro(src);
  assert.match(cp,/\{start_of_tab-bass: Bas: op de tel\}/);
  assert.match(cp,/\{start_of_tab-drums: Drums\}/);
  assert.match(cp,/\{start_of_grid-wind: Blazers\}/);
  assert.deepEqual(parseSong(fromChordPro(cp)).sections[0].lanes?.map(l=>[l.part,l.remark]),[['Bas','op de tel'],['Drums',''],['Blazers','']]);
});
test('custom line-up names and a leading note grid round-trip with the song',()=>{
  const text='[Intro]\n'+bass.replace('Bas:','Laag:');
  const cp=toChordPro(text,['Laag']);
  assert.match(cp,/\{start_of_tab-part: Laag: op de tel\}/);
  const back=fromChordPro(cp,['Laag']);
  assert.equal(parseSong(back,['Laag']).sections[0].lanes?.[0].remark,'op de tel');
  assert.equal(parseSong(horns).sections[0].lanes?.[0].part,'Blazers');
});
test('stale saves combine either order, named part edits and a matching section rename',()=>{
  const mine=src.replace('3---','5---'), lyrics=src.replace('erbij','erbij!'), both=mine.replace('erbij','erbij!');
  assert.equal(mergeLanes(src,mine,lyrics)?.mine,both);
  assert.equal(mergeLanes(src,lyrics,mine)?.mine,both);
  assert.equal(mergeLanes(src,mine,src.replace('Intro','Brug'))?.mine,mine.replace('Intro','Brug'));
  assert.equal(mergeLanes(src,mine,src.replace('x-x','x--'))?.mine,mine.replace('x-x','x--'));
  assert.equal(mergeLanes(shared,shared+'\n\n'+bass,shared.replace('erbij','erbij!'))?.mine,shared.replace('erbij','erbij!')+'\n\n'+bass);
  assert.equal(mergeLanes(src,lyrics,src.replace('Kom','Loop')),null);
  assert.equal(mergeLanes(src,mine,src+'\n[Intro]\n'+bass),null);
});
test('deleting a part or changing final newlines does not erase the other edit',()=>{
  const mine=src.replace('3---','6---');
  assert.equal(mergeLanes(src,src+'\n',mine)?.mine,mine+'\n');
  const remove=src.replace(bass+'\n','');
  assert.equal(mergeLanes(src,remove,src.replace('erbij','erbij!'))?.mine,remove.replace('erbij','erbij!'));
  assert.deepEqual(mergeLanes(src,remove,mine)?.conflicts,['Bas · Intro']);
  assert.equal(mergeLanes(src+'\n'+bass,mine+'\n'+bass,src)?.mine,undefined);
});
test('a same-part conflict chooses that lane only, keeping unrelated newer edits either way',()=>{
  const mine=src.replace('3---','5---'), other=src.replace('3---','2---').replace('Kom','Loop');
  const op=mergeLanes(src,mine,other)!;
  assert.deepEqual(op.conflicts,['Bas · Intro']);
  assert.equal(op.mine,mine.replace('Kom','Loop'));
  assert.equal(op.theirs,other);
});

// testdata/lanes/cases.json is shared with internal/scat/lanes_test.go.
const laneCases = JSON.parse(readFileSync(new URL('../../../testdata/lanes/cases.json', import.meta.url), 'utf8')).cases as {name:string; text:string[]; lanes:[string,number,number][]; sung:string[]}[];
for (const c of laneCases) test('lane end rule: '+c.name, () => {
  const song = parseSong(c.text.join('\n'));
  assert.deepEqual(song.sections.flatMap(s => (s.lanes ?? []).map(l => [l.part, l.row, l.end])), c.lanes);
  for (const sung of c.sung) {
    const sungIn = (lines: readonly {kind:string; lyric?:string}[]) => lines.some(l => (l.kind === 'pair' || l.kind === 'lyric') && l.lyric === sung);
    assert.ok(song.sections.some(s => sungIn(s.lines)), `${sung} is not a sung line`);
    assert.ok(song.sections.some(s => sungIn(visibleParts(s, ['sax']).lines)), `${sung} is hidden for another part`);
    assert.ok(!song.sections.some(s => s.lanes?.some(l => l.lines.some(x => 'lyric' in x && x.lyric === sung || 'text' in x && x.text === sung))), `${sung} is inside a lane`);
  }
});

test('rhythm needs a staff and whole words stay outside the part',()=>{
  for(const text of ['THE SHEET', 'W H']){
    assert.equal(parseSong('[Intro]\nBas:\n'+text+'\nZing mee').sections[0].lanes,undefined);
  }
  assert.equal(parseSong('[Intro]\nBas:\nTHE SHEET\nG|--1--|').sections[0].lanes,undefined);
  assert.equal(parseSong('[Intro]\nBas:\nW H\nC\nG|--1--|').sections[0].lanes?.[0].end,5);
});
test('a named string takes precedence over drop tuning for bare rows',()=>{
  const bare = Array(4).fill('|--3--|');
  assert.deepEqual(laneStrings('Bas','4 drop D',bare),['G','D','A','D']);
  bare[3]='E|--3--|';
  assert.deepEqual(laneStrings('Bas','4 drop D',bare),['G','D','A','E']);
});
