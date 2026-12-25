import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rangeDays, rangePreview, sixWeeks, type DateAnswer } from './availabilitypure.ts';

test('Six Tuesdays span a month and a daylight-saving change', () => {
  const end = sixWeeks('2027-03-01');
  assert.equal(end, '2027-04-11');
  assert.deepEqual(rangeDays('2027-03-01', end, new Set([2])),
    ['2027-03-02', '2027-03-09', '2027-03-16', '2027-03-23', '2027-03-30', '2027-04-06']);
  assert.equal(rangeDays('2027-03-01', end, new Set([0, 6])).length, 12);
  assert.equal(rangeDays('2027-03-01', end, new Set()).length, 42);
  for (const bad of ['', '2027-03-00', '2027-02-29', '2027-01-02', '2028-12-31'])
    assert.deepEqual(rangeDays('2027-03-01', bad, new Set()), []);
});

test('A range preserves other bands, existing answers and weekly defaults unless explicitly replaced', () => {
  const days = ['2027-03-01', '2027-03-02', '2027-03-03'];
  const a: DateAnswer = { day: days[0], part: 'middag', answer: 'niet', weekly: true, member: 1, updated_at: 4, confirmed_at: 9 };
  const rows: DateAnswer[] = [a, { ...a, member: 2, part: 'avond' }, { ...a, day: days[1], auto: true },
    { ...a, day: days[1], part: 'avond', override: true }, { ...a, day: days[2], answer: 'kan' }];
  const preview = (replace: boolean) => rangePreview(days, 'dag', 'kan', 1, rows, replace);
  assert.deepEqual(preview(false).map(x => x.skip), ['keep', '', 'busy', 'busy', 'same', '']);
  assert.deepEqual(preview(true).map(x => x.skip), ['', '', 'busy', 'busy', 'same', '']);
  assert.deepEqual(preview(true)[0].base, { day: days[0], part: 'middag', answer: 'niet', updated_at: 4, confirmed_at: 9, weekly: true });
  assert.equal(rangePreview(days, 'avond', 'niet', 1, rows, false).length, 3);
});

test('A range leaves a personal afwezig day alone and names it as afwezig (M27)', () => {
  const day = '2027-03-01';
  const away: DateAnswer = { day, part: 'avond', answer: 'niet', member: 1, updated_at: 4, confirmed_at: 9, auto: true, busy: [{ state: 'afwezig' }] };
  const elsewhere: DateAnswer = { ...away, part: 'middag', busy: [{ state: 'bevestigd' }] };
  assert.deepEqual(rangePreview([day], 'dag', 'kan', 1, [away, elsewhere], true).map(x => x.skip), ['busy', 'away']);
});
