import test from 'node:test';
import assert from 'node:assert/strict';
import { prikDates, roundTitle, ranking, answeredRows, stillMissing, byMost, rankDates, tallyOf, countsSaid } from './prikpure.ts';
import type { Answer, Part } from './quorum.ts';

const members = [{ id: 1, roles: ['zang'] }, { id: 2, roles: ['drums'] }, { id: 3, roles: ['bas'] }];
const ans: Record<string, Answer> = { '1 2027-01-08 avond': 'kan', '2 2027-01-08 avond': 'kan', '3 2027-01-08 avond': 'niet', '1 2027-01-09 middag': 'kan', '2 2027-01-09 middag': 'misschien' };
const answerOf = (m: number, d: string, p: Part) => ans[`${m} ${d} ${p}`];
const base = { from: '2027-01-08', to: '2027-01-10', parts: ['middag', 'avond'] as Part[], min: 0, roles: [] as string[] };

test('without filters every day part in the range goes out; nothing drops by itself', () => {
  assert.equal(prikDates(base, members, answerOf).length, 6);
  // A kan niet alone removes nothing: no automatic dropping.
  assert.ok(prikDates(base, members, answerOf).some(x => x.day === '2027-01-08' && x.part === 'avond'));
});

test('day parts, at least X can, and these roles can filter over the planner answers', () => {
  assert.deepEqual(prikDates({ ...base, parts: ['avond'] }, members, answerOf).map(x => x.day), ['2027-01-08', '2027-01-09', '2027-01-10']);
  assert.deepEqual(prikDates({ ...base, min: 2 }, members, answerOf), [{ day: '2027-01-08', part: 'avond' }]);
  // misschien and no answer never count as kan.
  assert.deepEqual(prikDates({ ...base, min: 1, roles: ['Drums'] }, members, answerOf), [{ day: '2027-01-08', part: 'avond' }]);
  assert.deepEqual(prikDates({ ...base, roles: ['bas'] }, members, answerOf), []);
});

test('a day part that already has an appointment and days before today are not asked', () => {
  const r = prikDates(base, members, answerOf, (d, p) => d === '2027-01-09' && p === 'middag', '2027-01-09');
  assert.deepEqual(r.map(x => `${x.day} ${x.part}`), ['2027-01-09 avond', '2027-01-10 middag', '2027-01-10 avond']);
});

test('the title names the kind and the month(s)', () => {
  assert.equal(roundTitle('Repetitie', ['2027-01-10', '2027-01-24'], 'nl-NL'), 'Repetitie januari');
  assert.equal(roundTitle('Repetitie', ['2027-01-03', '2026-12-28'], 'nl-NL'), 'Repetitie dec – jan');
});

test('the ranking counts only given answers; silence counts nothing', () => {
  const opts = [{ id: 1, day: '2027-01-10', part: 'middag' as Part, letter: 'A' }, { id: 2, day: '2027-01-11', part: 'avond' as Part, letter: 'B' }, { id: 3, day: '2027-01-16', part: 'avond' as Part, letter: 'C' }];
  const cells = [{ member: 1, option: 2, answer: 'kan' as Answer }, { member: 2, option: 2, answer: 'kan' as Answer }, { member: 1, option: 1, answer: 'kan' as Answer }, { member: 2, option: 1, answer: 'kan' as Answer }, { member: 3, option: 1, answer: 'niet' as Answer }];
  const r = ranking(opts, cells, 3);
  assert.deepEqual(r.map(x => x.letter), ['B', 'A', 'C']);
  // Who has not answered is nog niet: never kan niet.
  assert.deepEqual([r[0].kan, r[0].niet, r[0].open], [2, 0, 1]);
  assert.deepEqual([r[2].open, r[2].niet], [3, 0]);
  assert.deepEqual([r[2].kan, r[2].misschien, r[2].niet], [0, 0, 0]);
  assert.equal(answeredRows([{ id: 1 }, { id: 2 }, { id: 3 }, { id: 4 }], cells), 3);
});

test('Opnieuw delen: still missing is who has no answer on any date still shared; silence never counts as one', () => {
  const people = [{ id: 1, name: 'Jo' }, { id: 2, name: 'Noor' }, { id: 3, name: 'Finn' }];
  const cells = [{ member: 1, option: 10 }, { member: 2, option: 11 }];
  assert.deepEqual(stillMissing(people, cells, [10, 11]).map(m => m.name), ['Finn']);
  // Noor answered only a date that left the round: she is missing again.
  assert.deepEqual(stillMissing(people, cells, [10]).map(m => m.name), ['Noor', 'Finn']);
  assert.deepEqual(stillMissing(people, [...cells, { member: 3, option: 10 }], [10, 11]), []);
});

test('candidate dates rank by most kan, then most misschien, then fewest kan niet, then the earlier date', () => {
  const t = (day: string, kan: number, misschien: number, niet: number) => ({ day, kan, misschien, niet });
  // Given in date order; the sort is stable, so a full tie keeps the earlier date first.
  const xs = [t('2027-01-01', 1, 3, 0), t('2027-01-02', 3, 0, 2), t('2027-01-03', 3, 1, 2), t('2027-01-04', 3, 1, 0), t('2027-01-05', 3, 1, 0), t('2027-01-06', 0, 0, 0)];
  assert.deepEqual(rankDates(xs, x => x).map(x => x.day), ['2027-01-04', '2027-01-05', '2027-01-03', '2027-01-02', '2027-01-01', '2027-01-06']);
  // misschien breaks a kan tie before kan niet does.
  assert.ok(byMost(t('a', 2, 1, 3), t('b', 2, 0, 0)) < 0);
  assert.equal(byMost(t('a', 2, 1, 0), t('b', 2, 1, 0)), 0);
  // The input stays as it was (a list read by date elsewhere).
  assert.equal(xs[0].day, '2027-01-01');
});

test('a day part tallies kan, misschien, kan niet and nog niet over the members', () => {
  assert.deepEqual(tallyOf(members, answerOf, '2027-01-08', 'avond'), { kan: 2, misschien: 0, niet: 1, open: 0 });
  assert.deepEqual(tallyOf(members, answerOf, '2027-01-09', 'middag'), { kan: 1, misschien: 1, niet: 0, open: 1 });
  assert.deepEqual(tallyOf(members, answerOf, '2027-01-10', 'avond'), { kan: 0, misschien: 0, niet: 0, open: 3 });
});

test('the counts line names kan always and the rest only when there is some', () => {
  assert.deepEqual(countsSaid({ kan: 4, misschien: 1, niet: 0, open: 2 }), [['prik.nKan', { n: 4 }], ['prik.nMaybe', { n: 1 }], ['prik.nOpen', { n: 2 }]]);
  assert.deepEqual(countsSaid({ kan: 0, misschien: 0, niet: 2, open: 0 }), [['prik.nKan', { n: 0 }], ['prik.nNo', { n: 2 }]]);
});
