import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildQueue, streak, calendar, dayKey, daysBetween, addDays, dueLabel, gigBoost, weakChanges, DAY, type PSong, type PItem, type PEntry } from './practice.ts';

// Local noon on a December day, so tests do not depend on the time zone.
const T = (d: number, h = 12) => new Date(2026, 11, d, h).getTime() / 1000;
const NOW = T(15);
const songs: PSong[] = [
  { id: 1, title: 'Avond', status: 'klaar' },
  { id: 2, title: 'Brug', status: 'oefenen' },
  { id: 3, title: 'Cirkel', status: 'klaar' },
  { id: 4, title: 'Dans', status: 'klaar' },
  { id: 5, title: 'Eiland', status: 'uitzoeken' },
  { id: 6, title: 'Fanfare', status: 'klaar' },
];
const item = (song: number, section: string, due: number, o: Partial<PItem> = {}): PItem =>
  ({ song, section, due, interval: 4, ease: 2.5, reps: 2, lapses: 0, last_at: due - 4 * DAY, last_rating: 3, ...o });
const rated = (song: number, section: string, at: number, rating = 3): PEntry => ({ song, section, kind: 'rating', rating, at });

test('days: local keys, DST-proof differences', () => {
  assert.equal(dayKey(NOW), '2026-12-15');
  assert.equal(daysBetween('2026-12-15', '2027-01-02'), 18);
  assert.equal(daysBetween('2026-03-28', '2026-03-30'), 2);
  assert.equal(addDays('2026-12-31', 1), '2027-01-01');
  assert.equal(dueLabel(T(16, 9), NOW), 'morgen');
  assert.equal(dueLabel(T(20), NOW), 'over 5 dagen');
  assert.equal(dueLabel(T(15, 23), NOW), 'vandaag');
});

test('due items come in, not-yet-due stay out, uitzoeken is ignored', () => {
  const items = [item(1, '', T(14)), item(3, '', T(19)), item(4, '', T(15, 22)), item(5, '', T(1))];
  const log = items.map(i => rated(i.song, '', i.last_at));
  const q = buildQueue(songs.filter(s => s.id !== 6), items, log, null, { now: NOW, newPerDay: 0 });
  const ids = q.items.map(e => e.song);
  assert.ok(ids.includes(1) && ids.includes(4), 'due yesterday and due tonight');
  assert.ok(!ids.includes(3), 'due in 4 days');
  assert.ok(ids.includes(5), 'practised before: stays in, whatever the status');
  assert.equal(q.items.find(e => e.song === 1)!.reasons[0], 'weer aan de beurt');
});

test('long overdue says so and ranks above just-due', () => {
  const items = [item(1, '', T(14)), item(3, '', T(1), { interval: 3, last_at: T(1) - 3 * DAY })];
  const q = buildQueue(songs, items, [], null, { now: NOW, newPerDay: 0 });
  assert.equal(q.items[0].song, 3);
  assert.match(q.items[0].reasons.join(), /lang niet geoefend/);
});

test('a poorly rated section comes back on its own, before the rest', () => {
  const items = [item(1, '', T(14)), item(1, 'Refrein', T(15, 8), { interval: 1, last_rating: 1, last_at: T(14, 8) })];
  const q = buildQueue(songs, items, [], null, { now: NOW, newPerDay: 0 });
  assert.deepEqual(q.items.map(e => `${e.song}:${e.section}`).slice(0, 2), ['1:Refrein', '1:']);
  assert.ok(q.items[0].reasons.includes('vorige keer: opnieuw'));
});

test('rated today: gone from today, even if due', () => {
  const items = [item(1, 'Refrein', T(15, 8), { last_rating: 2 })];
  const q = buildQueue(songs, items, [rated(1, 'Refrein', T(15, 10), 2)], null, { now: NOW, newPerDay: 0 });
  assert.ok(!q.items.some(e => e.section === 'Refrein'));
});

test('next gig pulls its songs forward, more when it is close', () => {
  assert.ok(gigBoost(2) > gigBoost(10) && gigBoost(10) > gigBoost(25) && gigBoost(40) === 0);
  // Song 3 is not due (practised 2 days ago) but the gig is in 5 days.
  const items = [item(1, '', T(14)), item(3, '', T(25), { last_at: T(13) })];
  const gig = { day: '2026-12-20', songs: [3] };
  const q = buildQueue(songs, items, [], gig, { now: NOW, newPerDay: 0 });
  assert.equal(q.items[0].song, 3);
  assert.equal(q.items[0].reasons[0], 'optreden over 5 dagen');
  // Far away and recently practised: no need yet.
  const far = buildQueue(songs, items, [], { day: '2027-01-10', songs: [3] }, { now: NOW, newPerDay: 0 });
  assert.ok(!far.items.some(e => e.song === 3));
  // A never-practised gig song within a week skips the new-song limit.
  const fresh = buildQueue(songs, [], [], { day: '2026-12-16', songs: [6] }, { now: NOW, newPerDay: 0 });
  assert.deepEqual(fresh.items.map(e => e.song), [6]);
  assert.deepEqual(fresh.items[0].reasons, ['optreden morgen', 'nieuw']);
});

test('oefenen songs get practised every few days', () => {
  const items = [item(2, '', T(30), { last_at: T(11) })];
  const q = buildQueue(songs, items, [], null, { now: NOW, newPerDay: 0 });
  assert.ok(q.items.some(e => e.song === 2 && e.reasons.includes('status: oefenen')));
  const recent = buildQueue(songs, [item(2, '', T(30), { last_at: T(14) })], [], null, { now: NOW, newPerDay: 0 });
  assert.ok(!recent.items.some(e => e.song === 2));
});

test('new songs: a few per day, oefenen first', () => {
  const q = buildQueue(songs, [], [], null, { now: NOW, newPerDay: 2 });
  assert.deepEqual(q.items.map(e => e.song), [2, 1]); // Brug (oefenen), then the first klaar song by title
  assert.ok(q.items.every(e => e.reasons.includes('nieuw')));
  // One was introduced today already: one more.
  const one = buildQueue(songs, [item(3, '', T(17), { last_at: T(15, 9) })], [rated(3, '', T(15, 9))], null, { now: NOW, newPerDay: 2 });
  assert.equal(one.items.filter(e => e.reasons.includes('nieuw')).length, 1);
});

test('time cap: "ik heb 10 minuten"', () => {
  const items = [1, 3, 4].map(id => item(id, '', T(14)));
  const all = buildQueue(songs, items, [], null, { now: NOW, newPerDay: 0 });
  const q = buildQueue(songs, items, [], null, { now: NOW, newPerDay: 0, minutes: 10 });
  assert.equal(all.items.length, 3);
  assert.equal(q.items.length, 1);
  assert.equal(q.more, 2);
  assert.equal(q.minutes, 6);
  // Never empty: at least one item even if it takes longer.
  assert.equal(buildQueue(songs, items, [], null, { now: NOW, newPerDay: 0, minutes: 2 }).items.length, 1);
});

test('hard changes from the drill surface their section', () => {
  const drill = (count: number, at = T(14)): PEntry => ({ song: 4, section: 'Brug', kind: 'drill', change: 'G>Bm', bpm: 60, count, seconds: 60, at });
  assert.deepEqual(weakChanges([drill(12)], NOW).get('4|Brug'), ['G>Bm']);
  assert.equal(weakChanges([drill(12), drill(29, T(14, 18))], NOW).size, 0, 'the latest score counts');
  assert.equal(weakChanges([drill(12, T(1) - 30 * DAY)], NOW).size, 0, 'old drills fade');
  const q = buildQueue(songs, [item(4, '', T(25), { last_at: T(13) })], [drill(12)], null, { now: NOW, newPerDay: 0 });
  const e = q.items.find(x => x.song === 4)!;
  assert.equal(e.section, 'Brug');
  assert.deepEqual(e.reasons, ['wissel G → Bm nog lastig']);
});

test('streak and calendar: light, today may still be open', () => {
  const log = [rated(1, '', T(12)), rated(1, '', T(13)), rated(2, '', T(14)), rated(2, '', T(14, 20))];
  assert.equal(streak(log, NOW), 3);
  assert.equal(streak([...log, rated(3, '', T(15, 9))], NOW), 4);
  assert.equal(streak(log, T(17)), 0);
  const cal = calendar(log, NOW, 2);
  assert.equal(cal.length, 2);
  assert.equal(cal[0][0].day, '2026-12-07'); // a Monday
  const d14 = cal.flat().find(d => d.day === '2026-12-14')!;
  assert.equal(d14.ratings, 2);
  assert.ok(cal[1][6].future);
});
