import { test } from 'node:test';
import assert from 'node:assert/strict';
import { row, group, jumpList, matches, fold, setOpen, isOpen, rowScope, scopeTagHtml, isScopeTerm } from './settingsui.ts';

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

test('a device row carries the dit apparaat scope; a danger row its class', () => {
  assert.match(row({ id: 'd', label: 'Breedtes', device: true }), /class="srow local"[^>]*data-scope="device"/);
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

// M58 (COH-8): every setting says where it applies, read off the row.
test('a row says its own scope; a group gives the rest of its rows theirs', () => {
  assert.match(row({ id: 's1', label: 'Instrument', scope: 'band', scopeLabel: 'De Wolven' }), /data-scope="band" data-scope-label="De Wolven"/);
  assert.doesNotMatch(row({ id: 's2', label: 'Taal' }), /data-scope=/);
  assert.match(group({ id: 'weergave', title: 'Weergave', scope: 'account' }, ''), /data-scope="account"/);
  assert.match(group({ id: 'jij', title: 'Jij', scope: 'band', scopeLabel: 'De Wolven' }, ''), /data-scope="band" data-scope-label="De Wolven"/);
});

test("scope: the row's own first, then this device when set only here, then the group's", () => {
  assert.equal(rowScope('band', true, 'account'), 'band');
  assert.equal(rowScope(undefined, true, 'account'), 'device');
  assert.equal(rowScope(undefined, false, 'account'), 'account');
  assert.equal(rowScope(undefined, false, undefined), 'none');
  assert.equal(rowScope('none', false, 'account'), 'none');
});

test('the scope tag: an icon and the words; nothing for none', () => {
  assert.match(scopeTagHtml('device', 'dit apparaat'), /^<b class="scopetag" data-s="device"><svg[\s\S]*<\/svg> dit apparaat<\/b>$/);
  assert.match(scopeTagHtml('band', 'De <Wolven>'), /De &lt;Wolven>/);
  assert.equal(scopeTagHtml('none', 'x'), '');
});

test("typing the device tag's words filters by scope, not by text", () => {
  assert.ok(isScopeTerm(' Dit  Apparaat ', 'dit apparaat'));
  assert.ok(!isScopeTerm('dit', 'dit apparaat'));
  assert.ok(!isScopeTerm('', 'dit apparaat'));
});
