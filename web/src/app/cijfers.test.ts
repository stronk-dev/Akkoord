import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isoWeek, lastWeeks, playsLine, summary, weekTileLine } from './cijfers.ts';

test('ISO weeks as the server writes them, across a year boundary', () => {
  assert.equal(isoWeek(new Date(2026, 11, 19)), '2026-W51');
  assert.equal(isoWeek(new Date(2026, 11, 28)), '2026-W53');
  assert.equal(isoWeek(new Date(2027, 0, 3)), '2026-W53');
  assert.equal(isoWeek(new Date(2027, 0, 4)), '2027-W01');
  assert.equal(isoWeek(new Date(2024, 11, 30)), '2025-W01');
});

test('the last weeks fill quiet weeks with zero, oldest first', () => {
  const got = lastWeeks([{ week: '2026-W51', plays: 4 }, { week: '2026-W49', plays: 2 }, { week: '2025-W10', plays: 9 }], new Date(2026, 11, 19), 4);
  assert.deepEqual(got, [{ week: '2026-W48', plays: 0 }, { week: '2026-W49', plays: 2 }, { week: '2026-W50', plays: 0 }, { week: '2026-W51', plays: 4 }]);
});

test('lines in plain Dutch, counts only', () => {
  assert.equal(playsLine(undefined, '2026-W51'), 'Nog niet afgespeeld of gedownload');
  assert.equal(playsLine({ id: 1, total: 30, weeks: [{ week: '2026-W51', plays: 12 }] }, '2026-W51'), '30 keer afgespeeld of gedownload · 12 deze week');
  assert.equal(playsLine({ id: 1, total: 1, weeks: [{ week: '2026-W40', plays: 1 }] }, '2026-W51'), '1 keer afgespeeld of gedownload');
  assert.deepEqual(summary({ followers: 1, week: '2026-W51', releases: [{ id: 1, total: 5, weeks: [{ week: '2026-W51', plays: 3 }] }, { id: 2, total: 2, weeks: [{ week: '2026-W51', plays: 2 }] }] }),
    { followers: '1 volger', week: 'Deze week 5 keer afgespeeld of gedownload' });
  assert.deepEqual(summary({ followers: 0, week: '2026-W51', releases: [] }), { followers: '0 volgers', week: 'Deze week nog niet afgespeeld of gedownload' });
  assert.equal(weekTileLine(0), '');
  assert.equal(weekTileLine(7), 'nieuw');
});
