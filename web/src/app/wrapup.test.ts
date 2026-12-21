import { test } from 'node:test';
import assert from 'node:assert/strict';
import { wrapItems, wrapOpen, type WrapRow } from './wrapup.ts';

const night = (o: Partial<WrapRow> = {}): WrapRow => ({ played: 0, photos: 0, videos: 0, costs: 0, costs_open: false, open: [], ...o });

test('a rehearsal without photos is wrapped up', () => {
  const r = night({ kind: 'repetitie', played: 4 });
  assert.deepEqual(wrapOpen(r,{reviewed:true}), []);
  assert.deepEqual(wrapItems(r).map(i => i.text), ['Mijn werklijst bijwerken', 'Zaal en kosten · niets ingevoerd']);
  assert.deepEqual(wrapOpen(r).map(i=>i.task),['werklijst']);
});

test('a gig invites photos without keeping the night open', () => {
  const r = night({ kind: 'optreden', played: 9 });
  assert.deepEqual(wrapOpen(r), []);
  assert.deepEqual(wrapItems({...r,judge:3,open:['takes','notities','opnames']},{ledger:true}).map(i=>i.task), ['gespeeld','gage','kosten','media']);
  assert.equal(wrapItems({...r,fee:true},{ledger:true})[1].text,'Gage in de pot');
  assert.equal(wrapItems({...r,fee:true}).some(i=>i.task==='gage'),false);
  const media = wrapItems(r).find(i => i.task === 'media');
  assert.equal(media?.optional, true);
  assert.equal(media?.done, false);
  assert.equal(wrapItems(night({ kind: 'optreden', photos: 2, videos: 1 })).find(i => i.task === 'media')?.text, 'Foto’s en video’s · 3');
});

test('one list: the open items, in order, are what Vandaag shows', () => {
  const r = night({ kind: 'repetitie', judge: 5, rated: 2, costs: 1, costs_open: true, open: ['takes', 'gespeeld', 'opnames', 'notities', 'kosten'] });
  assert.deepEqual(wrapOpen(r).map(i=>i.task),['takes','opnames','werklijst','notities','kosten']);
  const rows=wrapItems({...r,agenda_open:2,pot_costs:1},{reviewed:true});
  assert.equal(rows.find(i=>i.task==='notities')?.text,'Agenda · 2 open punten');
  assert.equal(rows.find(i=>i.task==='kosten')?.text,'Zaal en kosten · open saldo · 1 post in de pot');
  assert.equal(wrapItems(r)[0].text, 'Takes beoordeeld · 2 van 5');
  const done = night({ judge: 3, rated: 3, costs: 2, played: 1 });
  assert.deepEqual(wrapItems(done).map(i => [i.task, i.done]), [['takes', true], ['gespeeld', true], ['kosten', true]]);
});
