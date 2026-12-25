import { test } from 'node:test';
import assert from 'node:assert/strict';
import { regelAction, regelActions, regelRows, regelStanding, REGEL_MAX, type Regel } from './regelpure.ts';

const row = (o: Partial<Regel> = {}): Regel => ({ slug: 'wolven', event: 1, day: '2026-12-31', part: 'avond', kind: 'repetitie', state: 'bevestigd', rev: 3, n: 0, kan: 0, maybe: 0, niet: 0, ...o });

test('a date with open answers offers Herinner, once a day', () => {
  assert.equal(regelAction(row({ n: 2, remind: true })), 'remind');
  assert.equal(regelAction(row({ n: 2, remind: true, reminded: true })), 'reminded');
  // The second date of the same day part shares the question: no second Herinner.
  assert.equal(regelAction(row({ n: 2 })), '');
});

test('a proposal everyone answered offers Bevestigen', () => {
  assert.equal(regelAction(row({ state: 'voorstel', confirm: true, kan: 3 })), 'confirm');
  // Open answers come first: Herinner, not Bevestigen.
  assert.equal(regelAction(row({ state: 'voorstel', n: 1, remind: true, confirm: false })), 'remind');
});

test('an old standing answer is asked again through the group link, never by Herinner (M22)', () => {
  assert.equal(regelAction(row({ reask: ['Bram'] })), 'reask');
  // Somebody still owes a first answer: Herinner stays the line's act.
  assert.equal(regelAction(row({ n: 1, remind: true, reask: ['Bram'] })), 'remind');
  // A voorstel whose standing answers are old asks again before Bevestigen.
  assert.equal(regelAction(row({ state: 'voorstel', confirm: true, reask: ['Bram'] })), 'reask');
});

test('at most three lines, the rest counted; the W55 gig is always one of them', () => {
  // One date per evening (dates sharing a dagdeel fold into one line, S96 B5).
  const rows = [1, 2, 3, 4, 5].map(event => row({ event, day: `2026-12-2${event}`, n: 1, remind: true }));
  const r = regelRows(rows, { slug: 'wolven', event: 5 });
  assert.equal(r.shown.length, REGEL_MAX);
  assert.deepEqual(r.shown.map(x => x.event), [1, 2, 5]);
  assert.equal(r.more, 2);
  assert.equal(r.waitingIn?.event, 5);
  assert.deepEqual(regelRows(rows, { slug: 'wolven', event: 2 }).shown.map(x => x.event), [1, 2, 3]);
  assert.equal(regelRows(rows, { slug: 'wolven', event: 9 }).waitingIn, undefined);
  assert.equal(regelRows(rows, { slug: 'anders', event: 1 }).waitingIn, undefined);
  assert.deepEqual(regelRows(undefined), { shown: [], more: 0, waitingIn: undefined });
});

test('how a proposal stands', () => {
  assert.deepEqual(regelStanding(row({ kan: 3 })), { all: true, kan: 3, total: 3 });
  assert.deepEqual(regelStanding(row({ kan: 2, niet: 1 })), { all: false, kan: 2, total: 3 });
});

// S96 B5 (leader 23 Dec, Q2): availability is per dagdeel, so the people who still owe an answer owe one for
// the evening, and the regelaar sees the evening once: one line, one Herinner, naming every date it covers.
test('two dates on one evening that wait for answers fold into one line with one Herinner', () => {
  const reh = row({ event: 1, start: '19:00', n: 2, names: ['Anna', 'Pim'], remind: true });
  const gig = row({ event: 2, kind: 'optreden', state: 'voorstel', start: '21:30', n: 2, names: ['Pim', 'Anna'] });
  const other = row({ event: 3, day: '2027-01-02', n: 1, names: ['Pim'], remind: true });
  const r = regelRows([reh, gig, other], { slug: 'wolven', event: 2 });
  assert.deepEqual(r.shown.map(x => x.event), [1, 3]);
  assert.deepEqual(r.shown[0].also?.map(x => x.event), [2]);
  assert.equal(r.shown[0].n, 2, 'the same two people, counted once');
  assert.equal(regelAction(r.shown[0]), 'remind');
  assert.equal(r.waitingIn, r.shown[0], 'W55 keeps its line when its gig is the second date of the evening');
  // Someone only the try-out asks (its own line-up) joins the count.
  const wider = regelRows([reh, row({ ...gig, n: 3, names: ['Pim', 'Anna', 'Vera'] })]).shown[0];
  assert.equal(wider.n, 3); assert.deepEqual(wider.names, ['Anna', 'Pim', 'Vera']);
  // Bevestigen stays per date (a voorstel nobody owes an answer); another band's evening stays its own.
  const conf = row({ event: 4, state: 'voorstel', confirm: true, kan: 2 });
  assert.deepEqual(regelRows([reh, conf]).shown.map(x => x.event), [1, 4]);
  assert.deepEqual(regelRows([reh, row({ ...gig, slug: 'kraaien' })]).shown.map(x => x.event), [1, 2]);
});

// M38 (A2 BC-5, I21: silence never counts): a voorstel whose line-up is complete offers Bevestigen while someone is
// silent, with Herinner and Delen (the date's group link) beside it; any line waiting for answers offers Delen.
test('Bevestigen once the line-up is complete; Delen beside Herinner (M38)', () => {
  assert.deepEqual(regelActions(row({ n: 2, remind: true })), ['remind', 'share']);
  assert.deepEqual(regelActions(row({ n: 2, remind: true, reminded: true })), ['reminded', 'share']);
  assert.deepEqual(regelActions(row({ n: 2 })), ['share'], 'the second date of a dagdeel: no second Herinner, Delen still');
  assert.deepEqual(regelActions(row({ state: 'voorstel', n: 1, names: ['Bram'], remind: true, confirm: true, complete: true })), ['confirm', 'remind', 'share']);
  assert.deepEqual(regelActions(row({ state: 'voorstel', confirm: true, kan: 3 })), ['confirm']);
  assert.deepEqual(regelActions(row({ reask: ['Bram'] })), ['reask']);
  assert.deepEqual(regelActions(row()), []);
  // A folded evening is one line for several dates: Bevestigen stays on each date's own page.
  assert.deepEqual(regelActions(row({ state: 'voorstel', n: 1, remind: true, confirm: true, complete: true, also: [row({ event: 2 })] })), ['remind', 'share']);
});
