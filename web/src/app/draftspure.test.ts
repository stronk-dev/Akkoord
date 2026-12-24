import { test } from 'node:test';
import assert from 'node:assert/strict';
import { draftKey, readDraft, writeDraft, ownersOf, ownedBy, staleKeys, MAX_AGE } from './draftspure.ts';

test('a draft key names its band and member, its kind and its object', () => {
  assert.equal(draftKey('4.17', 'take', 32), 'akkoord.draft.4.17.take.32');
  assert.equal(draftKey('4.17', 'take', '32:edit5'), 'akkoord.draft.4.17.take.32:edit5');
  assert.equal(draftKey('scene.9', 'prikbord', 'reply7'), 'akkoord.draft.scene.9.prikbord.reply7');
});
test('the Overleg and song keys keep their old formats', () => {
  assert.equal(draftKey('4.17', 'conv', 12), 'akkoord.draft.4.17.12');
  assert.equal(draftKey('4.17', 'song', 3, 'wolven'), 'akkoord.songs.draft.wolven.4.17.3');
});
test('a stored draft reads back; plain Overleg text too', () => {
  assert.deepEqual(readDraft(writeDraft('de brug', 1000, { at: 12.5 })), { v: 'de brug', t: 1000, m: { at: 12.5 } });
  assert.deepEqual(readDraft(writeDraft('kort', 5)), { v: 'kort', t: 5 });
  assert.deepEqual(readDraft('gewoon tekst'), { v: 'gewoon tekst', t: 0 });
  assert.deepEqual(readDraft('{niet json'), { v: '{niet json', t: 0 });
  assert.equal(readDraft(null), null);
  assert.equal(readDraft(''), null);
});
test('the owners of an account: each band membership and the account scope', () => {
  assert.deepEqual(ownersOf({ id: 17, workspace: { id: 4 }, account: 9, bands: [{ id: 4, member: 17 }, { id: 6, member: 30 }] }), ['4.17', '6.30', 'scene.9']);
  assert.deepEqual(ownersOf(null), []);
});
test('ownedBy matches whole owners, in both formats, never a longer id', () => {
  const mine = ['4.17', 'scene.9'];
  assert.ok(ownedBy('akkoord.draft.4.17.take.3', mine));
  assert.ok(ownedBy('akkoord.draft.4.17.12', mine));
  assert.ok(ownedBy('akkoord.draft.scene.9.plein.2', mine));
  assert.ok(ownedBy('akkoord.songs.draft.wolven.4.17.3', mine));
  assert.ok(ownedBy('akkoord.songs.draft.4.17.3', mine));
  assert.ok(!ownedBy('akkoord.draft.4.170.take.3', mine));
  assert.ok(!ownedBy('akkoord.draft.14.17.take.3', mine));
  assert.ok(!ownedBy('akkoord.songs.draft.wolven.14.17.3', mine));
  assert.ok(!ownedBy('akkoord.draft.scene.90.plein.2', mine));
  assert.ok(!ownedBy('akkoord.band', mine));
});
test('the sweep drops only timed drafts older than 30 days', () => {
  const now = 100 * 864e5;
  const old = writeDraft('oud', now - MAX_AGE - 1), fresh = writeDraft('nieuw', now - 864e5);
  assert.deepEqual(staleKeys([['akkoord.draft.4.17.take.1', old], ['akkoord.draft.4.17.take.2', fresh], ['akkoord.draft.4.17.12', 'overleg'], ['akkoord.other', old]], now), ['akkoord.draft.4.17.take.1']);
});
