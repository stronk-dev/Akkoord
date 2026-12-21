import test from 'node:test';
import assert from 'node:assert/strict';
import { lessonFrom, lessonHref, lessonSpan, practicePart } from './workplay.ts';

test('a practice part selects the corresponding minus-one track without guessing unknown instruments', () => {
  for (const [instrument, preset] of Object.entries({
    drums:'no-drums', percussie:'no-drums', zang:'no-vocals', bas:'no-bass',
    gitaar:'no-rest', toetsen:'no-rest', saxofoon:'no-rest', onbekend:'all',
  })) assert.equal(practicePart(instrument), preset, instrument);
  assert.equal(practicePart(undefined, 'Zang'), 'no-vocals');
  assert.equal(practicePart('drums', 'Zang'), 'no-drums');
  assert.equal(practicePart(), 'all');
});

test('practice links carry the selected set version and tempo while leaving key and recording to the listener', () => {
  const item = {song:91, version:32, bpm:112, transpose:4, capo:2, note:'Private', recording:8};
  const link = lessonHref(91, 'A & B', 'no-drums', item);
  assert.equal(link, '/liedjes/91?oefenmix=no-drums&sectie=A+%26+B&settempo=112&versie=32');
  assert.deepEqual(lessonFrom(new URLSearchParams(link.split('?')[1])), {section:'A & B', part:'no-drums', bpm:112});
  assert.equal(lessonHref(56, '', 'all', item), '/liedjes/56?oefenmix=all');
  assert.equal(lessonFrom(new URLSearchParams('oefenmix=ref')), undefined);
  for (const value of ['1','1.5','400','400a','']) {
    assert.equal(lessonFrom(new URLSearchParams('oefenmix=all&settempo=' + value))?.bpm, undefined);
  }
});

test('loop the performed section and never substitute an unrelated one', () => {
  const spans = [{name:'Solo'}, {name:'B'}, {name:'Solo'}], order = [{seq:2},{seq:1},{seq:2}];
  const target = {section:'B', part:'all' as const};
  assert.equal(lessonSpan(target,spans,order), 1);
  assert.equal(lessonSpan({...target, section:'Solo'},spans,order), 0);
  assert.equal(lessonSpan({...target, section:'Intro'},spans,order), -1);
  assert.equal(lessonSpan({...target, section:''},spans,order), 0);
  assert.equal(lessonSpan({...target, seq:0},spans,order), -1);
});
