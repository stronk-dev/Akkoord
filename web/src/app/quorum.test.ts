import { test } from 'node:test';
import assert from 'node:assert/strict';
import { nextAnswer, prevAnswer, coverage, countLabel, monthGrid, addMonths, parseMonth, isStale, effective, ageLabel, ago, type Answer, type QMember } from './quorum.ts';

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

test('stale answers: future only, stale kan counts as misschien', () => {
  const now = 1_800_000_000, week = 7 * 86400;
  assert.equal(isStale('2026-12-20', now - 7 * week, '2026-12-15', now, 42), true);
  assert.equal(isStale('2026-12-20', now - 5 * week, '2026-12-15', now, 42), false);
  assert.equal(isStale('2026-12-01', now - 9 * week, '2026-12-15', now, 42), false); // past: does not matter
  assert.equal(effective('kan', true), 'misschien');
  assert.equal(effective('niet', true), 'niet');
  assert.equal(effective('kan', false), 'kan');
  // Quorum with a stale "kan": not green, counted as a maybe.
  const stale = new Set([1]);
  const c = coverage(band, id => effective(({ 1: 'kan', 2: 'kan', 3: 'kan' } as Record<number, Answer>)[id], stale.has(id)), ['zang', 'bas', 'drums']);
  assert.equal(c.green, false);
  assert.deepEqual(c.maybeCovers, ['zang']);
  assert.equal(countLabel(c), '2/5 + 1?');
});

test('age labels', () => {
  assert.equal(ageLabel(86400), '1 dag');
  assert.equal(ageLabel(10 * 86400), '10 dagen');
  assert.equal(ageLabel(45 * 86400), '6 weken');
  assert.equal(ageLabel(65 * 86400), '2 maanden');
  assert.equal(ago(20_000), 'net');
  assert.equal(ago(3 * 3600_000), '3 uur geleden');
  assert.equal(ago(30 * 3600_000), 'gisteren');
});

test('right-click cycles backwards, undoing a tap', () => {
  for (const a of [undefined, 'kan', 'misschien', 'niet'] as (Answer | undefined)[]) {
    assert.equal(prevAnswer(nextAnswer(a)), a);
    assert.equal(nextAnswer(prevAnswer(a)), a);
  }
  assert.equal(prevAnswer(undefined), 'niet');
});

// Compleet answers the leader's question for one date: does the band have
// every part covered? Invallers are not expected unless asked (asked.go).
const withSub: QMember[] = [
  { id: 1, name: 'Anna', roles: ['zang'] },
  { id: 2, name: 'Bas', roles: ['bas'] },
  { id: 3, name: 'Cor', roles: ['drums'] },
  { id: 8, name: 'Vera', roles: ['bas'], tier: 'invaller' },
  { id: 9, name: 'Wim', roles: ['toetsen'], tier: 'invaller' },
];

test('no required roles: an invaller nobody asked never keeps a date open', () => {
  const c = coverage(withSub, ans({ 1: 'kan', 2: 'kan', 3: 'kan' }), []);
  assert.equal(c.green, true);
  assert.equal(countLabel(c), '3/3');
  assert.deepEqual(c.by.geen, []);
  // Asked for this date and still silent: the date waits for that answer.
  const asked = coverage(withSub, ans({ 1: 'kan', 2: 'kan', 3: 'kan' }), [], { asked: [9] });
  assert.equal(asked.green, false);
  assert.deepEqual(asked.absent.map(m => m.name), ['Wim']);
  assert.deepEqual(asked.by.geen.map(m => m.name), ['Wim']);
  assert.equal(coverage(withSub, ans({ 1: 'kan', 2: 'kan', 3: 'kan', 9: 'niet' }), [], { asked: [9] }).green, true);
});

test('no required roles: an invaller who can replaces the lid who cannot, one for one', () => {
  const c = coverage(withSub, ans({ 1: 'kan', 2: 'niet', 3: 'kan', 8: 'kan' }), []);
  assert.equal(c.green, true);
  assert.deepEqual(c.replaced.map(m => m.name), ['Bas']);
  assert.equal(countLabel(c), '3/4'); // Vera answered herself, so she is counted
  // The wrong instrument does not replace anyone.
  const d = coverage(withSub, ans({ 1: 'kan', 2: 'kan', 3: 'niet', 9: 'kan' }), []);
  assert.equal(d.green, false);
  assert.deepEqual(d.absent.map(m => m.name), ['Cor']);
  // Another lid who plays the same never stands in for a missing lid.
  const two: QMember[] = [{ id: 1, name: 'Anna', roles: ['gitaar'] }, { id: 2, name: 'Bo', roles: ['gitaar'] }];
  assert.equal(coverage(two, ans({ 1: 'kan', 2: 'niet' }), []).green, false);
});

test('a substitute found through Invaller zoeken covers their instrument', () => {
  const c = coverage(withSub, ans({ 1: 'kan', 2: 'niet', 3: 'kan' }), [], { subs: ['basgitaar'] });
  assert.equal(c.green, true);
  assert.deepEqual(c.replaced.map(m => m.name), ['Bas']);
  const r = coverage(withSub, ans({ 1: 'kan', 3: 'kan' }), ['zang', 'bas', 'drums'], { subs: ['Basgitaar'] });
  assert.equal(r.green, true);
  assert.deepEqual(r.covered, ['zang', 'bas', 'drums']);
});

test('required roles: an unasked invaller who can still covers a role', () => {
  const c = coverage(withSub, ans({ 1: 'kan', 3: 'kan', 8: 'kan' }), ['zang', 'bas', 'drums']);
  assert.equal(c.green, true);
  assert.deepEqual(c.by.geen.map(m => m.name), ['Bas']); // Wim was not asked, so he is not waited for
});
