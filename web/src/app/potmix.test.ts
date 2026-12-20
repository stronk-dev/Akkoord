import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mixLayout, faderSvg, vuSvg, knobY, MID, TOP, BOT, SEGS } from './potmix.ts';

// Fictional band De Wolven after a gig: Noor holds the cash, Bram and Sanne still get money, Vera is square.
const BAL = [
  { member: 0, name: 'De pot', balance: 1500 },
  { member: 3, name: 'Noor', balance: -22240 },
  { member: 4, name: 'Bram', balance: 10080 },
  { member: 5, name: 'Sanne', balance: 6080 },
  { member: 6, name: 'Vera', balance: 0 },
];

test('one channel per member, the pot is the master; the largest balance is full travel', () => {
  const m = mixLayout(BAL, 31240, 124000, false, '2026');
  assert.deepEqual(m.channels.map(c => c.member), [3, 4, 5, 6], 'the pot is never a channel');
  assert.deepEqual(m.channels.map(c => c.side), ['neg', 'pos', 'pos', 'zero']);
  assert.equal(m.channels[0].frac, -1, 'the largest absolute balance: full travel down');
  assert.equal(m.channels[1].frac, 0.453);
  assert.equal(m.channels[3].frac, 0);
  assert.equal(m.channels[0].words, 'Noor moet nog € 222,40 afdragen');
  assert.equal(m.channels[1].words, 'Bram krijgt nog € 100,80');
  assert.equal(m.channels[3].words, 'Vera quitte');
});

test('the knob: up for gets money, down for still has to pay out, on 0 for square, inside the travel', () => {
  const m = mixLayout(BAL, 0, 0, false, '2026');
  const [noor, bram, , vera] = m.channels.map(c => knobY(c.frac));
  assert.ok(noor > MID && noor <= BOT - 6, 'down');
  assert.ok(bram < MID && bram >= TOP + 6, 'up');
  assert.equal(vera, MID);
  assert.equal(knobY(1), TOP + 6);
  assert.equal(knobY(-1), BOT - 6);
});

test('the master VU meter: the kas against the year income, clamped, at least one segment when there is money', () => {
  assert.deepEqual([mixLayout(BAL, 31240, 124000, false, '2026').master!.frac, mixLayout(BAL, 31240, 124000, false, '2026').master!.lit], [0.252, 3]);
  assert.equal(mixLayout(BAL, 200000, 124000, false, '2026').master!.lit, SEGS, 'more in kas than came in this year: full');
  assert.equal(mixLayout(BAL, 100, 124000, false, '2026').master!.lit, 1, 'a little: one segment');
  assert.equal(mixLayout(BAL, 0, 124000, false, '2026').master!.lit, 0);
  assert.equal(mixLayout(BAL, -500, 124000, false, '2026').master!.lit, 0, 'a negative kas lights nothing');
  const none = mixLayout(BAL, 31240, 0, false, '2026').master!;
  assert.deepEqual([none.lit, none.words], [0, 'De pot: in kas € 312,40'], 'no income this year: no share to show');
  assert.equal(mixLayout(BAL, 31240, 124000, false, '2026').master!.words, 'De pot: in kas € 312,40, 25 % van € 1.240,00 binnengekomen in 2026');
});

test('the name in words says every channel and the master', () => {
  const m = mixLayout(BAL, 31240, 124000, false, '2026');
  assert.equal(m.words, 'Wie krijgt wat, als mengtafel: Noor moet nog € 222,40 afdragen; Bram krijgt nog € 100,80; Sanne krijgt nog € 60,80; Vera quitte; de pot in kas € 312,40 · 25 % van € 1.240,00 binnengekomen in 2026');
});

test('an invaller (limited Pot): only their own channel, no master, nothing of the others', () => {
  const m = mixLayout([{ member: 7, name: 'Kees', balance: 2500 }], 0, 0, true, '2026');
  assert.equal(m.master, null);
  assert.equal(m.channels.length, 1);
  assert.equal(m.words, 'Jouw saldo: krijgt nog € 25,00');
  assert.equal(mixLayout([], 0, 0, true, '2026').channels.length, 0);
});

test('the SVGs: a named image, the bar only off 0, the knob carries its recall distance', () => {
  const m = mixLayout(BAL, 31240, 124000, false, '2026');
  const noor = faderSvg(m.channels[0]), vera = faderSvg(m.channels[3]);
  assert.match(noor, /role="img" aria-label="Noor moet nog € 222,40 afdragen"/);
  assert.match(noor, /class="pmfader neg"/);
  assert.match(noor, /class="pmbar"/);
  assert.match(noor, /--d:-44px/, 'full travel down: the knob comes from 0');
  assert.doesNotMatch(vera, /pmbar/, 'square: no bar');
  assert.equal((noor.match(/class="pmtick/g) ?? []).length, 9);
  const vu = vuSvg(m.master!);
  assert.equal((vu.match(/class="pmseg/g) ?? []).length, SEGS);
  assert.equal((vu.match(/class="pmseg on"/g) ?? []).length, 3);
  assert.match(vu, /aria-label="De pot: in kas € 312,40, 25 %/);
  assert.doesNotMatch(noor + vu, /<script|on\w+=/);
});

test('names are escaped', () => {
  const m = mixLayout([{ member: 1, name: '<b>"x"</b>', balance: 5 }], 0, 0, false, '2026');
  assert.doesNotMatch(faderSvg(m.channels[0]), /<b>/);
});
