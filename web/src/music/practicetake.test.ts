import { test } from 'node:test';
import assert from 'node:assert/strict';
import { practiceKey, runTake, takeFor, takeLine, specific, sameTake, type PracticeTake } from './practicetake.ts';
import { toR, toV } from './playline.ts';

const t: PracticeTake = { kind:'session', recording: 11, chapter: 'b', day:'2026-10-12', title:'Intro', name:'Eerste', start:4, end:17, skips:[{start:8,end:12}], audio_rev:1 };
test('a set run pins the right chapter and never substitutes after access is lost', () => {
  const personal = {...t, recording:12, private:true};
  const fresh = {...t, kind:'take' as const, recording:13};
  const ref = {...t, chapter:'c', reference:true};
  assert.equal(runTake([personal,t]),undefined);
  assert.equal(runTake([personal,t,fresh]),fresh);
  assert.equal(runTake([fresh,t,ref]),ref);
  assert.equal(runTake([fresh,t,ref],{id:11,chapter:'b'}),t);
  assert.equal(runTake([fresh,t],{id:11,chapter:'c'}),undefined);
  assert.equal(runTake([fresh,personal],{id:12,chapter:'b'}),undefined);
});

test('a changing shortcut and a pinned run-through are different choices', () => {
  const earlier = { ...t, chapter:'a', reference:true, good:true };
  const helper = { ...t, recording:12, private:true, helping:true };
  const all = [helper,t,earlier];
  assert.equal(takeFor(all,'ref'),earlier);
  assert.equal(takeFor(all,'newest'),t);
  assert.equal(takeFor(all,'favourite'),earlier);
  assert.equal(takeFor([helper],'newest'),undefined);
  assert.equal(takeFor([t],'favourite'),undefined);
  assert.equal(takeFor(all,specific(helper)),helper);
  assert.equal(takeFor([earlier],specific(t)),undefined);
  assert.equal(sameTake(t,earlier),false);
  assert.equal(sameTake(t,{ ...t, audio_rev:2 }),false);
  assert.equal(sameTake(t,{ ...t, skips:[] }),false);
  assert.equal(sameTake(t,{ ...t, parts_ready:true }),true);
});
test('take clock starts at its first audible frame and seeks past skips', () => {
  const l = takeLine(t);
  assert.equal(l.length,9);
  assert.equal(toR(l,-1),4);
  assert.equal(toR(l,4),12);
  assert.equal(toR(l,20),17);
  assert.equal(toV(l,13),5);
  assert.equal(toR(takeLine({ ...t, skips:[{start:4,end:7}] }),0),7);
});
test('the device pick follows the song between sheet and stage, never a title or a different member', () => {
  const song = practiceKey('1.2',3,'b3');
  assert.equal(song,practiceKey('1.2',3,'qIdentical'));
  assert.notEqual(song,practiceKey('1.2',4,'qIdentical'));
  assert.notEqual(song,practiceKey('1.8',3,'b3'));
  assert.notEqual(song,practiceKey('4.2',3,'b3'));
});
