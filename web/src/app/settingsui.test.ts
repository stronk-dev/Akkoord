import { test } from 'node:test';
import assert from 'node:assert/strict';
import { row, group, jumpList, matches, fold, setOpen, isOpen } from './settingsui.ts';

test('a row: label, value, then Wijzigen that unfolds a folded editor', () => {
  const h = row({ id: 'r1', label: 'Thema', value: 'Donker', editor: '<div class="seg"></div>' });
  assert.match(h, /data-row="r1"/);
  assert.match(h, /<span class="srv">Donker<\/span>/);
  assert.match(h, /data-unfold="r1" aria-expanded="false"/);
  assert.match(h, /<div class="sred" id="sre-r1" hidden>/);
  assert.match(h, /data-words="Thema Donker /);
});

test('a row with an inline control has no editor and no unfold button', () => {
  const h = row({ id: 'r2', label: 'Tips', action: '<button data-x>Ja</button>' });
  assert.doesNotMatch(h, /data-unfold/);
  assert.doesNotMatch(h, /class="sred"/);
  assert.match(h, /<button data-x>Ja<\/button>/);
});

test('the fold state outlives a redraw; open rows start unfolded until folded', () => {
  assert.equal(isOpen({ id: 'r3' }), false);
  setOpen('r3', true);
  assert.match(row({ id: 'r3', label: 'x', editor: 'e' }), /aria-expanded="true"/);
  assert.equal(isOpen({ id: 'r4', open: true }), true);
  setOpen('r4', false);
  assert.equal(isOpen({ id: 'r4', open: true }), false);
});

test('a device row carries the dit apparaat tag; a danger row its class', () => {
  assert.match(row({ id: 'd', label: 'Breedtes', device: true }), /class="srow local"/);
  assert.match(row({ id: 'x', label: 'Weg', danger: true }), /srdanger/);
});

test('groups and the jump list share the group ids (the URL hash)', () => {
  assert.match(group({ id: 'meldingen', title: 'Meldingen', intro: 'Wat je hoort.' }, '<p>rows</p>'), /data-group="meldingen"[\s\S]*Wat je hoort\.[\s\S]*<p>rows<\/p>/);
  const j = jumpList([{ id: 'account', title: 'Account' }, { id: 'ingrijpend', title: 'Ingrijpend', danger: true }]);
  assert.match(j, /href="\/ik\/instellingen#account" data-jump="account"/);
  assert.match(j, /data-jump="ingrijpend" class="jdanger"/);
});

test('the filter: every typed word, without case or accents', () => {
  assert.equal(fold('Café  Één'), 'cafe een');
  assert.ok(matches('Inloggen zonder dit apparaat passkey wachtwoord', 'wacht'));
  assert.ok(matches('Meldingen op dit apparaat', 'MELDING apparaat'));
  assert.ok(!matches('Thema Donker', 'melding'));
  assert.ok(matches('anything', '   '));
});

test('an always-shown editor is the one control: no Wijzigen beside it (persona audit 23 Dec)', () => {
  const h = row({ id: 'r9', label: 'Thema', value: 'Licht', editor: '<div class="seg"></div>', always: true });
  assert.doesNotMatch(h, /data-unfold/);
  assert.match(h, /<div class="sred" id="sre-r9">/);
});
