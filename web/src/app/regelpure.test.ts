import { test } from 'node:test';
import assert from 'node:assert/strict';
import { regelAction, regelRows, regelStanding, REGEL_MAX, type Regel } from './regelpure.ts';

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

test('at most three lines, the rest counted; the W55 gig is always one of them', () => {
  const rows = [1, 2, 3, 4, 5].map(event => row({ event, n: 1, remind: true }));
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
