import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { instOf, familyOf, wordOf, partWord, meets, wordsFor, rank, INSTS, FAMILIES, byId, gripId, writtenSemis, grouped } from './instruments.ts';
import { INSTRUMENTS } from './instrument.ts';

const cases = JSON.parse(readFileSync(new URL('../../../testdata/instruments/cases.json', import.meta.url), 'utf8'));

// The same cases as internal/instruments: both sides answer alike.
test('shared cases', () => {
  for (const [s, id] of cases.of) assert.equal(instOf(s)?.id ?? '', id, `of ${s}`);
  for (const [s, f] of cases.family) assert.equal(familyOf(s) ?? '', f, `family ${s}`);
  for (const [s, w] of cases.word) assert.equal(wordOf(s), w, `word ${s}`);
  for (const [s, w] of cases.part) assert.equal(partWord(s), w, `part ${s}`);
  for (const [a, b, want] of cases.meets) assert.equal(meets(a, b), want, `meets ${a} ${b}`);
  for (const [s, want] of cases.wordsFor) assert.deepEqual(wordsFor(s), want, `wordsFor ${s}`);
  for (const [s, want] of cases.rank) assert.equal(rank(s), want, `rank ${s}`);
});

test('the grip instruments come from the list, in their old order and tuning', () => {
  assert.deepEqual(INSTRUMENTS.map(i => i.id), ['guitar', 'guitar7', 'bass', 'bass5', 'ukulele', 'bariuke']);
  assert.deepEqual(INSTRUMENTS.find(i => i.id === 'ukulele')!.midi, [67, 60, 64, 69]);
  assert.deepEqual(INSTRUMENTS.map(i => i.kind), ['chords', 'chords', 'bass', 'bass', 'chords', 'chords']);
  assert.equal(gripId(byId('altosax')), undefined);
  assert.equal(gripId(byId('bass5')), 'bass5');
});

test('every family has instruments; transposing instruments read in their own key', () => {
  for (const f of FAMILIES) assert.ok(INSTS.some(i => i.family === f), f);
  assert.equal(writtenSemis(byId('altosax')!), 9);
  assert.equal(writtenSemis(byId('trumpet')!), 2);
  assert.equal(writtenSemis(byId('horn')!), 7);
  assert.equal(writtenSemis(byId('piano')!), 0);
  assert.equal(byId('tenorsax')!.octave, 1);
  assert.deepEqual(grouped(['piano', 'bass']).map(([f, l]) => [f, l.map(i => i.id)]), [['fretted', ['bass']], ['keys', ['piano']]]);
});

test('the Dutch names are nl.json instrument.<id>; en, de and fr have every one', () => {
  const nl = JSON.parse(readFileSync(new URL('../../i18n/nl.json', import.meta.url), 'utf8'));
  for (const i of INSTS) assert.equal(nl['instrument.' + i.id], i.name, i.id);
  for (const lang of ['en', 'de', 'fr']) {
    const cat = JSON.parse(readFileSync(new URL(`../../i18n/${lang}.json`, import.meta.url), 'utf8'));
    for (const i of INSTS) assert.ok(cat['instrument.' + i.id], `${lang} instrument.${i.id}`);
    for (const f of FAMILIES) assert.ok(cat['family.' + f], `${lang} family.${f}`);
  }
});
