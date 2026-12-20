import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { layout, describe, order, share, weight, minDesk, ribbonSide, quickRepeats, type TileIn } from './tiling.ts';

// Golden layouts for the five scenarios of UX §4ag (fictional bands), at 390
// and 1440: gig tomorrow, a quiet week, two bands, aanhang, no band.
const golden: Record<string, { widgets: TileIn[]; 390: string[]; 1440: string[] }> =
  JSON.parse(readFileSync(new URL('../../../testdata/tiling/scenarios.json', import.meta.url), 'utf8'));

for (const [name, s] of Object.entries(golden)) {
  test(`golden layout: ${name} at 390 and 1440`, () => {
    assert.deepEqual(describe(layout(s.widgets, 'phone')), s[390]);
    assert.deepEqual(describe(layout(s.widgets, 'desk')), s[1440]);
  });
}

test('the page leaves no holes: every desk row is filled to 12 columns', () => {
  for (const [name, s] of Object.entries(golden)) {
    const ps = layout(s.widgets, 'desk');
    const rows = Math.max(...ps.map(p => p.r + p.rs - 1));
    for (let r = 1; r <= rows; r++) {
      const cols = ps.filter(p => p.r <= r && r < p.r + p.rs).reduce((n, p) => n + p.cs, 0);
      assert.equal(cols, 12, `${name}: row ${r}`);
    }
  }
});

test('the most urgent widget is the master, whatever the input order', () => {
  const ws: TileIn[] = [
    { id: 'takes', u: 4, b: 4, d: 99 },
    { id: 'todo', u: 3, b: 3, d: 99, fill: 'rows' },
    { id: 'learn', u: 1, b: 1, d: 2, fill: 'checks' },
  ];
  for (const w of ['phone', 'desk'] as const) {
    const m = layout(ws, w)[0];
    assert.equal(m.id, 'learn');
    assert.equal(m.c, 1); assert.equal(m.r, 1);
  }
  assert.deepEqual(order(ws).map(w => w.id), ['learn', 'todo', 'takes']);
  assert.ok(weight(ws[2]) > weight({ id: 'x', u: 2, b: 1, d: 0 }) - 1.21, 'Nu outweighs Binnenkort in practice');
});

test('a single widget takes the whole width; quiet tiles pair up at 390', () => {
  assert.deepEqual(describe(layout([{ id: 'join', u: 2, b: 1, d: 99, fill: 'buttons' }], 'desk')), ['join c1+12 r1+3 xl']);
  const quiet: TileIn[] = ['a', 'b', 'c', 'd'].map(id => ({ id, u: 4, b: 5, d: 99 }));
  assert.deepEqual(describe(layout(quiet, 'phone')), ['a c1+4 r1+2 m', 'b c1+2 r3+2 s', 'c c3+2 r3+2 s', 'd c1+4 r5+1 strip']);
});

test('largest remainder keeps the total and the minimums', () => {
  assert.deepEqual(share(5, [4, 4, 1], [2, 1, 1]), [3, 1, 1]);
  assert.deepEqual(share(4, [1, 1], [0, 0]), [2, 2]);
  assert.deepEqual(share(3, [1, 1], [0, 0]), [2, 1], 'ties go to the first in order');
});

test('the same input gives the same layout (no reshuffle between reloads)', () => {
  const s = golden.two;
  assert.deepEqual(layout(s.widgets, 'desk'), layout(structuredClone(s.widgets), 'desk'));
});

test('a short master with nothing left under it hands its spare rows to Snel (dwindle)', () => {
  const ws: TileIn[] = [
    { id: 'straks', u: 2, b: 2, d: 2 },
    { id: 'decide', u: 2, b: 2, d: 99, fill: 'rows' },
    { id: 'account', u: 3, b: 6, d: 99, fill: 'rows' },
    { id: 'quick', u: 4, b: 8, d: 99, fill: 'buttons', quick: true },
  ];
  assert.deepEqual(describe(layout(ws, 'desk')), ['straks c1+5 r1+3 l', 'decide c6+7 r1+2 l', 'account c6+7 r3+2 l', 'quick c1+5 r4+1 strip']);
});

test('a list is given the rows it fills, and the spare rows under the master go to what fits', () => {
  const ws: TileIn[] = [
    { id: 'straks', u: 2, b: 2, d: 2 },
    { id: 'decide', u: 2, b: 2, d: 99, fill: 'rows', n: { rows: 3, groups: 2 } },
    { id: 'account', u: 3, b: 6, d: 99, fill: 'rows', n: { rows: 2 } },
    { id: 'quick', u: 4, b: 8, d: 99, fill: 'buttons', quick: true },
  ];
  assert.deepEqual(minDesk(ws[1]), [4, 4]);
  assert.deepEqual(minDesk(ws[2]), [4, 3]);
  assert.deepEqual(describe(layout(ws, 'desk')), ['straks c1+6 r1+3 l', 'decide c7+6 r1+4 xl', 'quick c1+6 r4+1 strip', 'account c1+12 r5+3 xl']);
});

test('a master with an estimated height keeps only the rows it fills', () => {
  const ws: TileIn[] = [
    { id: 'straks', u: 2, b: 2, d: 2, px: 150 },
    { id: 'mediation', u: 3, b: 2, d: 99, fill: 'rows' },
    { id: 'account', u: 3, b: 6, d: 99, fill: 'rows', n: { rows: 2 } },
    { id: 'quick', u: 4, b: 8, d: 99, fill: 'buttons', quick: true },
  ];
  // Straks needs 2 rows: the hero is 2 rows with Bemiddeling beside it, and
  // Voor jou (3 rows) goes to the flow rather than stretch the hero to 5.
  assert.deepEqual(describe(layout(ws, 'desk')), ['straks c1+8 r1+2 l', 'mediation c9+4 r1+2 m', 'account c1+12 r3+3 xl', 'quick c1+12 r6+1 strip']);
  // The estimate is for 1440 only; the phone places the same tiles as before.
  assert.deepEqual(describe(layout(ws, 'phone')), ['straks c1+4 r1+3 l', 'mediation c1+4 r4+2 m', 'account c1+4 r6+2 m', 'quick c1+4 r8+1 strip']);
});

test('the ribbon owns the coming days: Daarna repeats none of them', () => {
  const now = new Date('2026-12-19T10:00'), at = (n: number) => { const d = new Date('2026-12-19T12:00'); d.setDate(d.getDate() + n); return d.toISOString().slice(0, 10) };
  assert.deepEqual([0, 6, 7, 13, 14, 40].map(n => ribbonSide(at(n), now)), ['ribbon', 'ribbon', 'phone', 'phone', 'both', 'both']);
});

test('Snel keeps actions and drops places the bar or a tile already shows', () => {
  const buttons = ['/opnames?microfoon=1', '/planner', '/oefenen'];
  // A phone bar with Planner: Beschikbaarheid goes, Oefenen stays.
  assert.deepEqual(quickRepeats(buttons, ['/vandaag', '/liedjes', '/b/de-wolven/planner', '/overleg']), [false, true, false]);
  // A bar with Oefenen, or the Oefenen tile on the page: Oefenen goes; Opnemen never.
  // The phone bar's Agenda holds the Planner as its Maand tab: same answer.
  assert.deepEqual(quickRepeats(buttons, ['/vandaag', '/liedjes', '/oefenen', '/b/de-wolven/agenda', '/overleg']), [false, true, true]);
  assert.deepEqual(quickRepeats(buttons, ['/vandaag', '/oefenen', '/opnames']), [false, false, true]);
  assert.deepEqual(quickRepeats(buttons, ['/oefenen?lijst=1']), [false, false, true]);
  assert.deepEqual(quickRepeats(buttons, []), [false, false, false]);
});

test('Muziek maken (track) always gets the full width, never the narrow stack or a strip', () => {
  const quiet: TileIn[] = [
    { id: 'straks', u: 4, b: 2, d: 99, px: 150 },
    { id: 'loop', u: 4, b: 4, d: 99, fill: 'track' },
    { id: 'practise', u: 4, b: 3, d: 99 },
    { id: 'takes', u: 4, b: 4, d: 99 },
  ];
  const waits: TileIn[] = [
    { id: 'straks', u: 2, b: 2, d: 3, px: 150 },
    { id: 'loop', u: 3, b: 4, d: 99, fill: 'track' },
    { id: 'todo', u: 3, b: 3, d: 99, fill: 'rows', n: { rows: 1 } },
  ];
  const alone: TileIn[] = [{ id: 'loop', u: 4, b: 4, d: 99, fill: 'track' }, { id: 'begin', u: 2, b: 1, d: 99, fill: 'rows', n: { rows: 3 } }];
  for (const ws of [quiet, waits, alone]) {
    const d = layout(ws, 'desk').find(p => p.id === 'loop')!, p = layout(ws, 'phone').find(p => p.id === 'loop')!;
    assert.equal(d.cs, 12, describe(layout(ws, 'desk')).join(' | '));
    assert.ok(d.rs >= 3);
    assert.equal(p.cs, 4, describe(layout(ws, 'phone')).join(' | '));
    assert.ok(p.rs >= 6);
    // No overlaps at either width.
    for (const w of ['desk', 'phone'] as const) {
      const ps = layout(ws, w);
      for (const a of ps) for (const b of ps) if (a !== b) assert.ok(a.c + a.cs <= b.c || b.c + b.cs <= a.c || a.r + a.rs <= b.r || b.r + b.rs <= a.r, `${w}: ${a.id} overlaps ${b.id}`);
    }
  }
  assert.deepEqual(minDesk({ id: 'loop', u: 4, b: 4, d: 99, fill: 'track' }), [12, 3]);
});
