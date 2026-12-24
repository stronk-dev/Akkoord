import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PRESETS, singleFile, withoutMe, meNote } from './parts.ts';
import { stemGains } from './stems.ts';

test('Zonder mij mutes only the member\'s own stem: bass, drums or vocals', () => {
  assert.equal(withoutMe([' Basgitaar '], 'guitar'), 'no-bass');
  assert.equal(withoutMe(['zang', 'gitaar'], 'guitar'), 'no-vocals');
  assert.equal(withoutMe(['percussie'], 'bass'), 'no-drums');
  assert.equal(withoutMe([], 'bass5'), 'no-bass');
  assert.equal(withoutMe(['tweede stem'], 'guitar'), 'no-vocals');
});

test('Zonder mij never mutes others: guitar, keys, horns and strings share Rest, so there is none (W82)', () => {
  assert.equal(withoutMe(['saxofoon'], 'guitar'), null, 'a sax player keeps guitar and keys');
  assert.equal(withoutMe(['toetsen'], 'bass'), null);
  assert.equal(withoutMe([], 'guitar7'), null);
  assert.equal(withoutMe(['viool'], ''), null);
  assert.equal(withoutMe([], 'trumpet'), null);
  assert.equal(withoutMe(['onbekend'], ''), null);
  assert.equal(meNote(null), 'shared', 'say plainly that the own part shares Rest');
  assert.equal(meNote('no-vocals'), 'vocals', 'lead and backing vocals are one stem');
  assert.equal(meNote('no-bass'), '');
  assert.equal(meNote('no-drums'), '');
});

test('only downloadable parts are remembered, never the temporary mixer', () => {
  assert.deepEqual(Object.keys(PRESETS).filter(singleFile), ['no-vocals', 'vocals', 'no-drums', 'no-bass', 'no-rest']);
  assert.ok(!singleFile('constructor') && !singleFile('../vocals') && !singleFile(null));
});

test('four-part rehearsal: mute wins over solo and faders survive changing solo', () => {
  const parts = ['Zang', 'Drums', 'Bas', 'Rest'].map(label => ({ label, mute: false, solo: false, vol: 1 }));
  parts[1].vol = 0.35;
  parts[2].mute = true;
  parts[1].solo = parts[2].solo = true;
  assert.deepEqual(stemGains(parts), [0, 0.35, 0, 0]);
  parts[1].solo = parts[2].solo = false;
  assert.deepEqual(stemGains(parts), [1, 0.35, 0, 1]);
});
