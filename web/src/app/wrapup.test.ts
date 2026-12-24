import { test } from 'node:test';
import assert from 'node:assert/strict';
import { wrapSummary, wrapRecent, type WrapRow } from './wrapup.ts';

const night = (o: Partial<WrapRow> = {}): WrapRow => ({ played: 0, takes: 0, photos: 0, videos: 0, costs: 0, costs_open: false, open: [], ...o });
const lines = (r: WrapRow, o = {}) => wrapSummary(r, o).map(l => [l.task, l.text]);

// C16 (P0-24): Afronden is a quiet summary of what came out, never a checklist.
test('a rehearsal says what came out, without ticks or a werklijst chore', () => {
  const r = night({ kind: 'repetitie', takes: 12, played: 4, photos: 1, judge: 5, rated: 0, open: ['takes', 'notities'] });
  assert.deepEqual(lines(r), [['takes', '12 takes'], ['gespeeld', 'Gespeeld · 4 liedjes'], ['media', '1 foto of video']]);
  for (const l of wrapSummary(r)) assert.equal('done' in l || 'optional' in l, false);
  assert.deepEqual(wrapSummary(night({ kind: 'repetitie' })), [], 'nothing came out: nothing to list, nothing to do');
  assert.deepEqual(lines(night({ kind: 'repetitie', judge: 2 })), [['takes', '2 takes']], 'takes waiting to be rated count as takes');
});

test('open agenda points are carried, not ticked', () => {
  const r = night({ kind: 'repetitie', agenda_open: 2 });
  assert.deepEqual(lines(r), [['notities', '2 programmapunten open']]);
  assert.deepEqual(lines(r, { carried: 2, nextDay: 'di 24 dec' }), [['notities', '2 programmapunten mee naar di 24 dec']]);
  assert.deepEqual(lines(night({ kind: 'repetitie', agenda_open: 0 }), { carried: 1, nextDay: 'di 24 dec' }), [['notities', '1 programmapunt mee naar di 24 dec']]);
});

test('rehearsal costs show only when someone entered them', () => {
  assert.deepEqual(lines(night({ kind: 'repetitie', costs: 1, costs_open: true, pot_costs: 1 })), [['kosten', 'Zaal en kosten · open saldo · 1 post in de pot']]);
  assert.deepEqual(lines(night({ kind: 'repetitie', costs: 2 })), [['kosten', 'Zaal en kosten · verrekend']]);
});

test('after a gig the only action is to settle', () => {
  const r = night({ kind: 'optreden', played: 9, takes: 3, photos: 2, videos: 1 });
  assert.deepEqual(lines(r), [['takes', '3 takes'], ['gespeeld', 'Gespeeld · 9 liedjes'], ['media', '3 foto’s en video’s'], ['kosten', 'Gage en kosten · niets ingevoerd']]);
  assert.deepEqual(wrapSummary(r).filter(l => l.settle).map(l => l.task), ['kosten']);
  assert.equal(wrapSummary(night({ kind: 'optreden', fee: true, costs: 1, costs_open: true }), { ledger: true }).at(-1)?.text, 'Gage en kosten · gage in de pot · open saldo');
  assert.deepEqual(lines(night({ kind: 'optreden' })), [['kosten', 'Gage en kosten · niets ingevoerd']]);
});

test('Vandaag keeps the summary for three days', () => {
  assert.equal(wrapRecent('2026-12-19', '2026-12-22'), true);
  assert.equal(wrapRecent('2026-12-18', '2026-12-22'), false);
  assert.equal(wrapRecent('2026-12-22', '2026-12-22'), true);
});
