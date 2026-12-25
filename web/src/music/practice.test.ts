import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dayKey, daysBetween, gigCue, splitWork, moveId, changeNote, type WorkItem } from './practice.ts';

// Local noon on a December day, so tests do not depend on the time zone.
const T = (d: number, h = 12) => new Date(2026, 11, d, h).getTime() / 1000;
const NOW = T(15);

test('days: local keys, DST-proof differences', () => {
  assert.equal(dayKey(NOW), '2026-12-15');
  assert.equal(dayKey(T(15, 0)), '2026-12-15');
  assert.equal(daysBetween('2026-12-15', '2027-01-02'), 18);
  assert.equal(daysBetween('2026-03-28', '2026-03-30'), 2);
});

test('gig cue: only songs on the next setlist, only from today on', () => {
  const gig = { day: '2026-12-20', songs: [2, 3] };
  assert.equal(gigCue(2, gig, NOW), 'optreden over 5 dagen');
  assert.equal(gigCue(1, gig, NOW), '');
  assert.equal(gigCue(2, null, NOW), '');
  assert.equal(gigCue(3, { ...gig, day: '2026-12-16' }, NOW), 'optreden morgen');
  assert.equal(gigCue(3, { ...gig, day: '2026-12-15' }, NOW), 'optreden vandaag');
  assert.equal(gigCue(3, { ...gig, day: '2026-12-14' }, NOW), '');
});

test('work list: open in the member order, done latest first', () => {
  const it = (id: number, pos: number, done?: number): WorkItem => ({ id, song: 1, section: '', note: '', pos, created: 0, done });
  const { open, done } = splitWork([it(1, 3), it(2, 1), it(3, 9, T(10)), it(4, 2), it(5, 1, T(12))]);
  assert.deepEqual(open.map(i => i.id), [2, 4, 1]);
  assert.deepEqual(done.map(i => i.id), [5, 3]);
});

test('move up and down, unchanged at the ends', () => {
  assert.deepEqual(moveId([1, 2, 3], 2, -1), [2, 1, 3]);
  assert.deepEqual(moveId([1, 2, 3], 2, 1), [1, 3, 2]);
  assert.deepEqual(moveId([1, 2, 3], 1, -1), [1, 2, 3]);
  assert.deepEqual(moveId([1, 2, 3], 3, 1), [1, 2, 3]);
  assert.deepEqual(moveId([1, 2, 3], 7, 1), [1, 2, 3]);
});

test('a change put on the list from the trainer', () => {
  assert.equal(changeNote('G>Bm'), 'wissel G → Bm');
});

test('readiness: only the member\'s own ticks count, all from the one list', async () => {
  const { readiness } = await import('./practice.ts');
  const w = (id: number, song: number, done?: number, learn?: number) => ({ id, song, section: '', note: '', pos: id, created: 0, done, learn }) as WorkItem;
  // Song 1 and 4 are on the Leerlijst (open); song 4 also has a done own item: the Leerlijst tick decides.
  const r = readiness([1, 2, 3, 4, 5, 2], [w(1, 2, 9), w(2, 3), w(3, 3, 9), w(4, 4, 9), w(5, 1, undefined, 7), w(6, 4, undefined, 7)]);
  assert.deepEqual(r, [{ song: 1, state: 'leren' }, { song: 2, state: 'klaar' }, { song: 3, state: 'werk' }, { song: 4, state: 'leren' }, { song: 5, state: 'open' }]);
  assert.equal(readiness([1], [w(1, 1, 9, 7), w(2, 1)])[0].state, 'klaar');
});

// M45: the take moment that goes on the werklijst.
import { takeMoment, momentSpan } from './practice.ts';
import { sameSource } from './workedits.ts';
test('a take moment: the loop, else the section under the playhead, else a window around it', () => {
  const spans = [{ start: 0, end: 30, name: 'Couplet' }, { start: 30, end: 60, name: 'Brug' }, { start: 60, end: 400, name: 'Solo' }];
  assert.deepEqual(takeMoment(7, 40, 300, { start: 35.04, end: 44.96 }, spans), { take: 7, start: 35, end: 45, section: 'Brug' });
  assert.deepEqual(takeMoment(7, 42, 300, null, spans), { take: 7, start: 30, end: 60, section: 'Brug' });
  assert.deepEqual(takeMoment(7, 102, 300, null, spans), { take: 7, start: 97, end: 117, section: 'Solo' }, 'a long section: a window');
  assert.deepEqual(takeMoment(7, 3, 10, null, []), { take: 7, start: 0, end: 10, section: '' });
  assert.equal(takeMoment(7, 0, 300, null, spans), null, 'nothing played: the song only');
  assert.equal(takeMoment(7, 0, 300, { start: 5, end: 5.5 }, spans), null, 'a loop shorter than a second is no moment');
});
test('two moments of one take are two items; the same moment is found', () => {
  const w = { id: 1, song: 3, section: 'Brug', note: '', pos: 1, created: 0, take: 7, start: 30, end: 60 };
  assert.ok(sameSource(w, { song: 3, section: 'Brug', take: 7, start: 30, end: 60 } as never));
  assert.ok(!sameSource(w, { song: 3, section: 'Brug', take: 7, start: 90, end: 99 } as never));
  assert.ok(!sameSource(w, { song: 3, section: 'Brug' } as never), 'the song without a moment is its own item');
});
test('a moment reads in whole seconds', () => {
  assert.equal(momentSpan(4.5, 19), '0:04–0:19');
  assert.equal(momentSpan(97.2, 117.1), '1:37–1:58');
});
