import test from 'node:test';
import assert from 'node:assert/strict';
import { prikDates, roundTitle, ranking, answeredRows, stillMissing } from './prikpure.ts';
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
  const r = ranking(opts, cells);
  assert.deepEqual(r.map(x => x.letter), ['B', 'A', 'C']);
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
