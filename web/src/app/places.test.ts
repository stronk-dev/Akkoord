import { test } from 'node:test';
import assert from 'node:assert/strict';
import { placeHits, preferredHit, registerPlaces } from './places.ts';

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

test('a topic title outranks a setting keyword, but equal titles keep the choice open', () => {
  const title = 'Snaren voor de bas';
  const setting = { title: 'Instrument' }, topic = { title };
  assert.equal(preferredHit(' SNAREN voor de bas ', [setting, topic]), topic);
  assert.equal(preferredHit(title, [setting, topic, { title }]), undefined);
  assert.equal(preferredHit('snaren', [setting, topic]), undefined);
  assert.equal(preferredHit('snaren', [setting]), setting);
  assert.equal(preferredHit(title, []), undefined);
});

test('returning members can find the account recovery row by its name', () => {
  const [hit] = placeHits('Ik had al een account');
  assert.equal(hit?.href, '/ik/account');
  assert.equal(hit?.at, '[data-row=return]');
});
