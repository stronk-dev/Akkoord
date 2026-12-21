import { test } from 'node:test';
import assert from 'node:assert/strict';
import { wrapItems, wrapOpen, type WrapRow } from './wrapup.ts';

const night = (o: Partial<WrapRow> = {}): WrapRow => ({ played: 0, photos: 0, videos: 0, costs: 0, costs_open: false, open: [], ...o });

test('a rehearsal without photos is wrapped up', () => {
  const r = night({ kind: 'repetitie', played: 4 });
  assert.deepEqual(wrapOpen(r), []);
  assert.deepEqual(wrapItems(r).map(i => i.text), ['Gespeeld · 4 liedjes', 'Geen kosten ingevoerd']);
});

test('a gig invites photos without keeping the night open', () => {
  const r = night({ kind: 'optreden', played: 9 });
  assert.deepEqual(wrapOpen(r), []);
  const media = wrapItems(r).find(i => i.task === 'media');
  assert.equal(media?.optional, true);
  assert.equal(media?.done, false);
  assert.equal(wrapItems(night({ kind: 'optreden', photos: 2, videos: 1 })).find(i => i.task === 'media')?.text, 'Foto’s en video’s · 3');
});

test('one list: the open items, in order, are what Vandaag shows', () => {
  const r = night({ kind: 'repetitie', judge: 5, rated: 2, costs: 1, costs_open: true, open: ['takes', 'gespeeld', 'opnames', 'notities', 'kosten'] });
  assert.deepEqual(wrapOpen(r).map(i => [i.task, i.part]), [['takes', 'opnames'], ['gespeeld', 'gespeeld'], ['opnames', 'opnames'], ['notities', 'notities'], ['kosten', 'kosten']]);
  assert.equal(wrapItems(r)[0].text, 'Takes beoordeeld · 2 van 5');
  const done = night({ judge: 3, rated: 3, costs: 2, played: 1 });
  assert.deepEqual(wrapItems(done).map(i => [i.task, i.done]), [['takes', true], ['gespeeld', true], ['kosten', true]]);
});
