import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PRESETS, singleFile, withoutMe } from './parts.ts';
import { stemGains } from './stems.ts';

test('Zonder mij honours band roles and instrument, and names the entire residual', () => {
  assert.equal(withoutMe([' Basgitaar '], 'guitar'), 'no-bass');
  assert.equal(withoutMe(['zang', 'gitaar'], 'guitar'), 'no-vocals');
  assert.equal(withoutMe(['percussie'], 'bass'), 'no-drums');
  assert.equal(withoutMe([], 'bass5'), 'no-bass');
  assert.equal(withoutMe(['toetsen'], 'bass'), 'no-rest');
  assert.match(PRESETS[withoutMe([], 'guitar7')], /gitaar, toetsen en de rest/);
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
