import { test } from 'node:test';
import assert from 'node:assert/strict';
import { draftSaved } from './setdraftpure.ts';

const server = { id: 4, rev: 7, name: 'Kroeg zaterdag', date: '2026-12-31', place: 'De Kade', updated_at: 99,
  items: [{ song: 1, transpose: 0 }, { break: true }], targets: [45, 60], events: [{ id: 3 }] };

test('a draft whose save reached the band before the page went away is already saved, whatever its rev', () => {
  // The device kept the draft of rev 6; the band holds rev 7 with the same content.
  const draft = { id: 4, rev: 6, name: 'Kroeg zaterdag', date: '2026-12-31', place: 'De Kade', updated_at: 80,
    targets: [45, 60], items: [{ transpose: 0, song: 1 }, { break: true }] };
  assert.equal(draftSaved(draft, server), true);
});
test('a draft that changes anything the save sends is not saved', () => {
  assert.equal(draftSaved({ ...server, rev: 6, targets: [45, 45] }, server), false);
  assert.equal(draftSaved({ ...server, name: 'Kroeg vrijdag' }, server), false);
  assert.equal(draftSaved({ ...server, items: [{ song: 1, transpose: 2 }, { break: true }] }, server), false);
  assert.equal(draftSaved({ ...server, reserve: { add: [5] } }, server), false);
});
test('missing and empty fields read the same as the server leaving them out', () => {
  assert.equal(draftSaved({ ...server, targets: undefined }, { ...server, targets: [] }), true);
  assert.equal(draftSaved({ ...server, reserve: {} }, server), true);
  assert.equal(draftSaved({ ...server, place: '' }, { ...server, place: undefined }), true);
  assert.equal(draftSaved({ ...server, items: [{ song: 1, transpose: 0, note: undefined }, { break: true }] }, server), true);
});
