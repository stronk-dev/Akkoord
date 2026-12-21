import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseSong } from './parse.ts';
import { parseStaff, staffRowHtml } from './staff.ts';
import { changeFret, placeTab, stringsFor, tabTargets, usesNotes } from './tabcard.ts';
import { normalizeTab } from './tabpaste.ts';

const source = ['Title: Over het water','','[Intro]','| Em | D |','','[Vers]','C','Op het water','G','In de avond','Am','Langs de kade','','[Solo]',''].join('\n');
const bass = ['Bas:','G|-------|','D|-------|','A|-3---3-|','E|-------|'];
const where = (src:string,row:number) => {
  const {targets,selected} = tabTargets(src,row);
  return targets[selected];
};
test('insert under the second sung line from the lyric or its chords, and keep the following sung line',()=>{
  const t = where(source,9);
  assert.deepEqual(t,where(source,8));
  assert.equal(t.after,9);
  const withBass = placeTab(source,t,bass);
  const withHorns = placeTab(withBass,where(withBass,9),['Blazers:','| F# A B . |']);
  const verse = parseSong(withHorns).sections[1];
  assert.deepEqual(verse.lanes!.map(l=>[l.part,l.anchor]),[['Bas',8],['Blazers',8]]);
  assert.deepEqual(verse.lines.at(-1),{kind:'pair',chords:'Am',lyric:'Langs de kade'});
});
test('choose the first bar row from a header, or stand alone without a following section taking the part',()=>{
  assert.equal(where(source,2).chord,'| Em | D |');
  assert.equal(where(source,13).after,13);
  const loose = where(source,12);
  assert.ok(loose.loose);
  const result = parseSong(placeTab(source,loose,bass));
  assert.equal(result.sections[1].lanes![0].anchor,undefined);
  assert.equal(result.sections[2].name,'Solo');
  const after = placeTab(source,where(source,13),bass);
  assert.ok(after.includes('[Solo]\nBas:\nG|'));
});
test('the picked role supplies strings, drum names or notes',()=>{
  assert.deepEqual(stringsFor('Bas',[]),['G','D','A','E']);
  assert.deepEqual(stringsFor('5-snarige bas',[]),['G','D','A','E','B']);
  assert.deepEqual(stringsFor('Drums',[]),['HH','SD','BD']);
  assert.deepEqual(['Blazers','Altsax','Toetsen','Bas','Drums'].map(usesNotes),[true,true,true,false,false]);
});
test('only the clicked fret changes, even when the note repeats in a wrapped staff',()=>{
  const row = bass[3], staff = parseStaff(bass.slice(1))!;
  const html = staffRowHtml(staff,2,4,staff.width,13);
  assert.match(html,/data-fret-row="13" data-col="7"/);
  assert.doesNotMatch(html,/data-col="3"/);
  assert.equal(changeFret(row,7,'7'),'A|-3---7-|');
  assert.equal(changeFret(row,7,'12'),'A|-3---12|');
  assert.equal(changeFret(row,7,''),'A|-3-----|');
  assert.equal(changeFret('A|3h5|',2,'12'),'A|3h5|');
  assert.equal(changeFret(row,7,'25'),row);
});
test('the whole-editor preview preserves the sung line between two systems',()=>{
  const staff = bass.slice(1).join('\n'), paste = normalizeTab(staff+'\nOnder de brug\n'+staff);
  const next = placeTab(source,where(source,9),paste.text.split('\n'));
  const verse = parseSong(next).sections[1];
  assert.equal(verse.lanes!.length,2);
  assert.ok(verse.lines.some(l=>l.kind==='lyric'&&l.lyric==='Onder de brug'));
  assert.equal(verse.lines.at(-1)?.kind,'pair');
});
