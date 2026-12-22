import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normIban, groupIban, plainAmount, payBoxHtml, noIbanHtml, askIbanHtml } from './ibanpure.ts';
import { settleHtml, type Money, type SettleView } from './potsettle.ts';

const text = (h: string) => h.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();

test('the account number: mod 97, the country length, grouped', () => {
  assert.equal(normIban('nl91 abna 0417 1643 00'), 'NL91ABNA0417164300');
  assert.equal(normIban('BE68-5390-0754-7034'), 'BE68539007547034');
  assert.equal(normIban('FR14 2004 1010 0505 0001 3M02 606'), 'FR1420041010050500013M02606');
  assert.equal(normIban('NL91ABNA0417164301'), null, 'one digit off');
  assert.equal(normIban('NL91ABNA0417163400'), null, 'two digits swapped');
  assert.equal(normIban('NL91ABNA04171643'), null, 'too short for NL');
  assert.equal(normIban('https://pay.example/NL91ABNA0417164300'), null, 'no link');
  assert.equal(groupIban('NL91ABNA0417164300'), 'NL91 ABNA 0417 1643 00');
  assert.equal(plainAmount(5280), '52,80');
  assert.equal(plainAmount(123456, '.'), '1234.56');
});

test('the payer’s block: number, holder, amount and description, each copyable', () => {
  const h = payBoxHtml({ iban: 'NL91 ABNA 0417 1643 00', name: 'V. de Vries' }, 'Vera', 6000, 'Verrekening De Wolven');
  assert.match(text(h), /Maak het over aan Vera in je eigen bankapp/);
  assert.match(h, /NL91 ABNA 0417 1643 00/);
  assert.match(h, /data-copy="NL91ABNA0417164300"/, 'copied without spaces');
  assert.match(h, /data-copy="60,00"/);
  assert.match(h, /data-copy="Verrekening De Wolven"/);
  assert.match(text(h), /Ten name van V\. de Vries/);
  assert.doesNotMatch(h, /href=|https?:|tikkie/i, 'no payment link');
  assert.doesNotMatch(payBoxHtml({ iban: 'BE68539007547034' }, 'Bram', 100, 'x'), /Ten name van/);
  assert.match(text(noIbanHtml('Sanne')), /Sanne heeft geen rekeningnummer ingevuld/);
  assert.match(askIbanHtml(), /href="\/ik\/profiel#prIban"/);
});

const names: Record<number, string> = { 0: 'De pot', 1: 'Noor', 2: 'Bram', 3: 'Vera' };
const view = (over: Partial<SettleView> = {}): SettleView => ({ lid: true, me: 1, name: id => names[id], showing: false, fmtDate: () => '12 jan 2026', band: 'De Wolven', ...over });

test('Verrekenen: the number only on the transfer the viewer pays', () => {
  const m: Money = { suggestion: [], paid: [], open: [
    { id: 1, from: 1, to: 3, from_name: 'Noor', to_name: 'Vera', amount: 6000, state: 'open', created_at: 0, pay_to: { iban: 'NL91 ABNA 0417 1643 00' } },
    { id: 2, from: 1, to: 2, from_name: 'Noor', to_name: 'Bram', amount: 500, state: 'open', created_at: 0, no_iban: true },
  ] };
  const h = settleHtml(m, view());
  assert.match(h, /NL91 ABNA 0417 1643 00/);
  assert.match(h, /data-copy="Verrekening De Wolven"/);
  assert.match(text(h), /Bram heeft geen rekeningnummer ingevuld/);
  // Vera receives: no number shown to her, and the ask when she has none.
  const v = settleHtml({ suggestion: [], paid: [], ask_iban: true, open: [
    { id: 1, from: 1, to: 3, from_name: 'Noor', to_name: 'Vera', amount: 6000, state: 'open', created_at: 0, can_pay: true }] }, view({ lid: false, me: 3 }));
  assert.doesNotMatch(v, /paybox/);
  assert.match(text(v), /Zet je rekeningnummer erbij/);
});
