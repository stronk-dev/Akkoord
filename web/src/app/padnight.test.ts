import test from 'node:test';
import assert from 'node:assert/strict';
import { clientId, headerShows, isRunning, looseKey, minutesInto, pickNight, sendOutcome, startMinutes, type PadEvent } from './padnight.ts';

const at = (d: string, h: number, m = 0) => { const [y, mo, day] = d.split('-').map(Number); return new Date(y, mo - 1, day, h, m) };
const ev = (id: number, start: string, extra: Partial<PadEvent> = {}): PadEvent =>
  ({ key: `n2026-12-22_avond_${id}`, day: '2026-12-22', part: 'avond', event: id, kind: 'repetitie', start, ...extra });

test('an evening starts at its time, else at its day part', () => {
  assert.equal(startMinutes({ start: '19:45' }), 19 * 60 + 45);
  assert.equal(startMinutes({ part: 'middag' }), 13 * 60);
  assert.equal(startMinutes({ part: 'avond' }), 20 * 60);
  assert.equal(startMinutes({ start: '25:00', part: 'middag' }), 13 * 60);
  assert.equal(minutesInto('2026-12-22', at('2026-12-23', 1, 30)), 25 * 60 + 30);
});

test('an evening runs from an hour before its start until three hours after', () => {
  const e = ev(5, '20:00');
  assert.equal(isRunning(e, at('2026-12-22', 18, 59)), false);
  assert.equal(isRunning(e, at('2026-12-22', 19, 0)), true);
  assert.equal(isRunning(e, at('2026-12-22', 23, 0)), true);
  assert.equal(isRunning(e, at('2026-12-22', 23, 1)), false);
  // A late gig runs past midnight: the session day is still the evening before.
  assert.equal(isRunning(ev(6, '22:30'), at('2026-12-23', 1, 0)), true);
  assert.equal(isRunning({ ...e, state: 'geschrapt' }, at('2026-12-22', 20, 0)), false);
  assert.equal(isRunning({ ...e, day: '2026-12-21' }, at('2026-12-22', 20, 0)), false);
});

test('the kladblok picks the running evening, a chosen one, or a loose evening', () => {
  const early = ev(1, '14:00', { part: 'middag', key: 'n2026-12-22_middag_1' }), late = ev(2, '20:00');
  let p = pickNight([late, early], at('2026-12-22', 20, 30));
  assert.equal(p.night.key, late.key);
  assert.equal(p.running, true);
  assert.deepEqual(p.choices.map(c => c.key), [early.key, late.key, looseKey(at('2026-12-22', 20))]);
  // Overlapping: the latest that started.
  p = pickNight([ev(3, '19:00'), ev(4, '20:15')], at('2026-12-22', 20, 20));
  assert.equal(p.night.event, 4);
  // The chip's choice holds while it is one of today's.
  assert.equal(pickNight([late, early], at('2026-12-22', 20, 30), early.key).night.key, early.key);
  assert.equal(pickNight([late], at('2026-12-22', 20, 30), 'n2026-12-01_avond_9').night.key, late.key);
  // Nothing in the agenda: a loose evening of today, no chip.
  p = pickNight([], at('2026-12-22', 21));
  assert.equal(p.night.key, 'n2026-12-22__0');
  assert.equal(p.running, false);
  assert.equal(p.choices.length, 0);
  // An appointment later today does not run yet; the loose evening stays reachable.
  p = pickNight([late], at('2026-12-22', 11));
  assert.equal(p.running, false);
  assert.equal(p.night.key, 'n2026-12-22__0');
  assert.equal(pickNight([late], at('2026-12-22', 11), 'n2026-12-22__0').night.key, 'n2026-12-22__0');
});

test('the header button shows during an evening, Samen or Podium, and while it is open', () => {
  const off = { running: false, samen: false, podium: false, open: false };
  assert.equal(headerShows(off), false);
  for (const k of ['running', 'samen', 'podium', 'open'] as const) assert.equal(headerShows({ ...off, [k]: true }), true);
});

test('a line id is random and only uses what the server accepts', () => {
  let n = 0;
  const id = clientId(() => (n++ % 36) / 36);
  assert.match(id, /^p-[a-z0-9]{16}$/);
  assert.notEqual(clientId(), clientId());
});

test('a queued line leaves the queue only when the server confirms or refuses it for good', () => {
  for (const s of [200, 201]) assert.equal(sendOutcome(s), 'sent');
  for (const s of [0, 401, 408, 409, 425, 429, 500, 502, 503, 504, 302]) assert.equal(sendOutcome(s), 'keep', String(s));
  assert.equal(sendOutcome(403, { readonly: true }), 'keep');
  for (const s of [400, 403, 404, 410, 413, 422]) assert.equal(sendOutcome(s, {}), 'drop', String(s));
  assert.equal(sendOutcome(403, null), 'drop');
});
