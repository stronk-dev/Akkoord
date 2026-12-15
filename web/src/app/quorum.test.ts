import { test } from 'node:test';
import assert from 'node:assert/strict';
import { nextAnswer, coverage, countLabel, monthGrid, addMonths, parseMonth, type Answer, type QMember } from './quorum.ts';

const band: QMember[] = [
  { id: 1, name: 'Anna', roles: ['zang', 'gitaar'] },
  { id: 2, name: 'Bas', roles: ['Bas'] },
  { id: 3, name: 'Cor', roles: ['drums'] },
  { id: 4, name: 'Dee', roles: ['toetsen', 'zang'] },
  { id: 5, name: 'Eef', roles: [] },
];
const ans = (m: Record<number, Answer>) => (id: number) => m[id];

test('tapping cycles through four states', () => {
  const seen: (Answer | undefined)[] = [];
  let a: Answer | undefined;
  for (let i = 0; i < 4; i++) { a = nextAnswer(a); seen.push(a) }
  assert.deepEqual(seen, ['kan', 'misschien', 'niet', undefined]);
});

test('no required roles: green only when everyone can', () => {
  const c = coverage(band, ans({ 1: 'kan', 2: 'kan', 3: 'kan', 4: 'misschien', 5: 'niet' }), []);
  assert.equal(c.green, false);
  assert.equal(countLabel(c), '3/5 + 1?');
  assert.equal(c.level, 3.5 / 5);
  assert.deepEqual([c.can, c.maybe, c.no, c.open], [3, 1, 1, 0]);
  const all = coverage(band, () => 'kan', []);
  assert.equal(all.green, true);
  assert.equal(coverage([], () => 'kan', []).green, false);
});

test('required roles: green when each is covered by someone who can', () => {
  const req = ['zang', 'bas', 'drums'];
  const c = coverage(band, ans({ 1: 'kan', 2: 'kan', 3: 'kan' }), req);
  assert.equal(c.green, true);
  assert.deepEqual(c.missing, []);
  assert.equal(c.by.geen.length, 2);
  const d = coverage(band, ans({ 1: 'kan', 2: 'kan', 3: 'misschien', 5: 'kan' }), [...req, ' Drums ']);
  assert.equal(d.green, false);
  assert.deepEqual(d.missing, ['drums']);
  assert.deepEqual(d.maybeCovers, ['drums']);
  assert.deepEqual(d.covered, ['zang', 'bas']);
  // A required role nobody plays can never be covered.
  assert.equal(coverage(band, () => 'kan', ['trompet']).green, false);
});

test('"kan niet" is not the same as no answer', () => {
  const c = coverage(band, ans({ 1: 'niet' }), []);
  assert.equal(c.no, 1);
  assert.equal(c.open, 4);
  assert.deepEqual(c.by.niet.map(m => m.name), ['Anna']);
});

test('month grid: whole weeks from Monday', () => {
  const dec = monthGrid('2026-12'); // 1 Dec 2026 is a Tuesday
  assert.equal(dec[0], '2026-11-30');
  assert.equal(dec.at(-1), '2027-01-03');
  assert.equal(dec.length, 35);
  const feb = monthGrid('2027-02'); // starts on a Monday, 28 days
  assert.equal(feb[0], '2027-02-01');
  assert.equal(feb.length, 28);
  assert.equal(monthGrid('2026-03').length, 42); // 1 Mar 2026 is a Sunday: 6 weeks
  assert.equal(addMonths('2026-12', 1), '2027-01');
  assert.equal(addMonths('2026-01', -1), '2025-12');
  assert.equal(parseMonth('2026-13'), null);
  assert.equal(parseMonth('2026-07'), '2026-07');
});
