import { test } from 'node:test';
import assert from 'node:assert/strict';
import { placeHits, registerPlaces } from './places.ts';

test('pedaal finds the pedal setting first', () => {
  const h = placeHits('pedaal');
  assert.equal(h[0]?.title, 'Pedaal');
  assert.equal(h[0]?.href, '/ik/instellingen');
});

test('synonyms and accents: bluetooth, uitnodigen, Uitnodiging', () => {
  assert.ok(placeHits('bluetooth').some(p => p.title === 'Pedaal'));
  assert.ok(placeHits('uitnodigen').some(p => p.title === 'Iemand uitnodigen'));
  assert.ok(placeHits('UITNODIGING').some(p => p.title === 'Iemand uitnodigen'));
});

test('contact requests open the inbox while block settings stay in Privacy', () => {
  assert.equal(placeHits('contactverzoeken')[0]?.href, '/overleg/inbox#pvIn');
  assert.equal(placeHits('geblokkeerd')[0]?.href, '/ik/privacy');
});

test('settings from Ik register themselves', () => {
  registerPlaces([{ title: 'Podiumlicht', where: 'Ik → Instellingen → Podium en app', href: '/ik/instellingen', at: '[data-field="stageLight"]', words: 'Amber op zwart' }]);
  assert.equal(placeHits('podiumlicht')[0]?.title, 'Podiumlicht');
  assert.ok(placeHits('amber').some(p => p.title === 'Podiumlicht'));
});

test('one letter or nothing finds nothing', () => {
  assert.deepEqual(placeHits('p'), []);
  assert.deepEqual(placeHits('zzqx'), []);
});
