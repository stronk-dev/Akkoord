import { test } from 'node:test';
import assert from 'node:assert/strict';
import { settleHtml, transferText, type Money, type SettleView } from './potsettle.ts';

const names: Record<number, string> = { 0: 'De pot', 1: 'Noor', 2: 'Bram', 3: 'Vera' };
const view = (over: Partial<SettleView> = {}): SettleView => ({ lid: true, me: 1, name: id => names[id], showing: false, fmtDate: () => '12 jan 2026', ...over });
const text = (h: string) => h.replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
const open = (id: number, from: number, to: number, amount: number, can_pay = false) =>
  ({ id, from, to, from_name: names[from], to_name: names[to], amount, state: 'open' as const, created_at: 0, can_pay });

test('transfers in words from the viewer’s side', () => {
  assert.equal(text(transferText(1, 2, 8800, view())), 'Jij maakt € 88,00 over aan Bram');
  assert.equal(text(transferText(2, 1, 500, view())), 'Bram maakt € 5,00 aan je over');
  assert.equal(text(transferText(2, 3, 6000, view())), 'Bram maakt € 60,00 over aan Vera');
});

test('a lid: Verrekenen, then the fewest transfers with send or run on', () => {
  const m: Money = { suggestion: [{ from: 1, to: 2, amount: 8800 }, { from: 1, to: 3, amount: 6000 }], open: [], paid: [] };
  const closed = settleHtml(m, view());
  assert.match(closed, /data-p="stgo"/);
  assert.match(text(closed), /met 2 overboekingen/);
  assert.doesNotMatch(closed, /data-p="stsend"/);
  const shown = settleHtml(m, view({ showing: true }));
  assert.match(shown, /data-p="stsend"/);
  assert.match(shown, /data-p="strun"/);
  assert.match(text(shown), /Jij maakt € 88,00 over aan Bram/);
  assert.doesNotMatch(shown, /https?:|tikkie|iban/i, 'no payment link');
  assert.equal(settleHtml({ suggestion: [], open: [], paid: [] }, view()), '', 'square: nothing to settle');
});

test('sent transfers wait for their receiver, who marks Betaald; stale ones ask again', () => {
  const m: Money = { suggestion: [], open: [open(5, 1, 3, 6000), open(6, 2, 1, 500, true)], paid: [], stale: true };
  const h = settleHtml(m, view());
  assert.match(text(h), /wacht tot Vera Betaald zet/);
  assert.match(h, /data-st="6"[^]*data-p="stpaid"/);
  assert.doesNotMatch(h.split('data-st="6"')[0], /data-p="stpaid"/, 'not the payer’s to mark');
  assert.match(h, /data-p="stgo"/, 'stale: settle up again');
  assert.match(h, /data-p="stdel"/);
  // Opnieuw verrekenen: the new suggestion replaces the open ones.
  const again = settleHtml({ ...m, suggestion: [{ from: 1, to: 3, amount: 6500 }] }, view({ showing: true }));
  assert.match(text(again), /Jij maakt € 65,00 over aan Vera/);
  assert.match(text(again), /vervangt/i);
  assert.match(again, /data-p="stsend"/);
  assert.doesNotMatch(again, /id="potOpen"/);
  // An invaller: no withdraw, no stale prompt, and her own Betaald.
  const inv = settleHtml({ suggestion: [], open: [open(5, 1, 3, 6000, true)], paid: [], stale: true }, view({ lid: false, me: 3 }));
  assert.match(text(inv), /Noor maakt € 60,00 aan je over/);
  assert.match(inv, /data-p="stpaid"/);
  assert.doesNotMatch(inv, /data-p="stdel"|data-p="stgo"/);
  // The pot receives: any lid marks it.
  assert.match(text(settleHtml({ suggestion: [], open: [open(7, 2, 0, 100)], paid: [] }, view({ lid: false, me: 2 }))), /wacht tot een lid Betaald zet/);
});

test('earlier payments are listed with who marked them', () => {
  const paid = [{ ...open(9, 1, 3, 6000), state: 'betaald' as const, paid_at: 1, paid_by: 'Vera' }];
  assert.match(text(settleHtml({ suggestion: [], open: [], paid }, view())), /Eerder betaald ?12 jan 2026 · Noor → Vera € 60,00 · op Betaald gezet door Vera/);
});
