import test from 'node:test';
import assert from 'node:assert/strict';
import { nextEvents, setFor, selection, keepPaths, evictions, plannerPath, needsOfSet, needsOfEvent, missing, relPath, reasonText, type PEvent, type PSet } from './offlineplan.ts';

const E = (id: number, day: string, kind: PEvent['kind'], more: Partial<PEvent> = {}): PEvent => ({ id, day, kind, ...more });
const today = '2026-12-16';
const events = [
  E(1, '2026-12-10', 'optreden', { setlist: 10 }), // past: never kept
  E(2, '2026-12-16', 'repetitie', { start: '20:00' }), // today counts
  E(3, '2026-12-18', 'optreden', { setlist: 11 }),
  E(4, '2026-12-20', 'optreden', { state: 'geschrapt', setlist: 12 }), // cancelled
  E(5, '2027-01-09', 'optreden', { setlist: 12 }),
  E(6, '2027-01-10', 'repetitie'),
  E(7, '2027-02-01', 'optreden', { setlist: 13 }), // third gig: not next
  E(8, '2027-03-01', 'repetitie'), // third rehearsal
];
const sets: PSet[] = [
  { id: 10, items: [{ song: 1 }] },
  { id: 11, date: '2026-12-18', items: [{ song: 2 }, { break: true }, { song: 3, version: 30 }] },
  { id: 12, items: [{ song: 3 }, { song: 4 }] },
  { id: 13, items: [{ song: 5 }] },
  { id: 14, date: '2027-01-10', items: [{ song: 6 }] },
];

test('next 2 gigs and 2 rehearsals: today included, past and cancelled left out', () => {
  assert.deepEqual(nextEvents(events, today).map(e => e.id), [2, 3, 5, 6]);
  assert.deepEqual(nextEvents(events, '2027-01-11').map(e => e.id), [7, 8]);
  assert.deepEqual(nextEvents(events, today, 1).map(e => e.id), [2, 3]);
  assert.deepEqual(nextEvents([], today), []);
});

test('same day: by start time, an event without a time last', () => {
  const evs = [E(1, today, 'optreden'), E(2, today, 'optreden', { start: '15:00' }), E(3, today, 'optreden', { start: '21:00' })];
  assert.deepEqual(nextEvents(evs, today).map(e => e.id), [2, 3]);
});

test('setlist of an event: the linked one, else the one dated that day', () => {
  assert.equal(setFor(E(1, '2026-12-18', 'optreden', { setlist: 12 }), sets), 12);
  assert.equal(setFor(E(1, '2026-12-18', 'optreden'), sets), 11);
  assert.equal(setFor(E(1, '2027-01-10', 'repetitie'), sets), 14);
  assert.equal(setFor(E(1, '2026-12-25', 'optreden'), sets), undefined);
  assert.equal(setFor(E(1, '2026-12-18', 'optreden', { setlist: 99 }), sets), undefined, 'a deleted setlist');
  const two = [...sets, { id: 15, date: '2026-12-18', items: [] }];
  assert.equal(setFor(E(1, '2026-12-18', 'optreden'), two), undefined, 'two that day: no guess');
});

test('selection: events, their setlists, songs with pinned versions, planner months', () => {
  const k = selection(events, sets, today);
  assert.deepEqual(k.events, [{ id: 2, day: '2026-12-16', kind: 'repetitie' }, { id: 3, day: '2026-12-18', kind: 'optreden', set: 11 }, { id: 5, day: '2027-01-09', kind: 'optreden', set: 12 }, { id: 6, day: '2027-01-10', kind: 'repetitie', set: 14 }]);
  assert.deepEqual(k.sets, [11, 12, 14]);
  assert.deepEqual(k.songs, [2, 3, 30, 4, 6]);
  assert.deepEqual(k.months, ['2026-12', '2027-01']);
});

test('planner path is the month grid of whole weeks the planner asks for', () => {
  assert.equal(plannerPath('2026-12'), '/api/planner?from=2026-11-30&to=2027-01-03');
});

test('keep paths: lists, months, setlists, songs and their own views, rehearsal agendas', () => {
  const k = selection(events, sets, today), p = keepPaths(k, [31]);
  for (const x of ['/api/songs', '/api/setlists', '/api/sheets', '/api/myviews', '/api/setlists/11', '/api/songs/30', '/api/songs/3/myview', '/api/songs/3/versions', '/api/ink/3', '/api/agenda/2', '/api/agenda/6', '/api/songs/31', plannerPath('2027-01')]) assert.ok(p.has(x), x);
  assert.ok(!p.has('/api/agenda/3'), 'a gig has no rehearsal agenda');
  assert.ok(!p.has('/api/songs/1') && !p.has('/api/setlists/10') && !p.has('/api/songs/5'), 'past and later events are not kept');
  assert.ok(![...p].some(x => /recordings|tracks|audio/.test(x)), 'never audio');
});

test('eviction: after the event its songs and month go; all songs on keeps the library', () => {
  const before = keepPaths(selection(events, sets, '2026-12-17'));
  const after = keepPaths(selection(events, sets, '2026-12-19'));
  const cached = [...before];
  const gone = evictions(cached, after, false);
  assert.ok(gone.includes('/api/songs/2') && gone.includes('/api/setlists/11') && gone.includes('/api/songs/30'), 'the gig of the 18th is over');
  assert.ok(!gone.includes('/api/songs/3'), 'still on the next gig');
  assert.ok(!gone.includes('/api/songs'), 'lists stay');
  // Browsed but never planned: gone too.
  assert.deepEqual(evictions(['/api/songs/77', '/api/planner?from=2026-01-01&to=2026-02-01'], after, false), ['/api/songs/77', '/api/planner?from=2026-01-01&to=2026-02-01']);
  // Ook alle liedjes offline: the library stays, an old month and agenda go.
  assert.deepEqual(evictions(['/api/songs/77', '/api/songs/77/myview', '/api/setlists/10', '/api/agenda/1', '/api/planner?from=2026-01-01&to=2026-02-01'], after, true), ['/api/agenda/1', '/api/planner?from=2026-01-01&to=2026-02-01']);
});

test('readiness: what is missing, and how many songs', () => {
  const k = selection(events, sets, today);
  const ev = k.events.find(e => e.id === 3)!;
  const needs = needsOfEvent(ev, sets);
  assert.deepEqual(needs, [plannerPath('2026-12'), '/api/songs', '/api/setlists', '/api/setlists/11', '/api/songs/2', '/api/songs/3', '/api/songs/30']);
  assert.deepEqual(missing(needs, new Set(needs)), { total: 0, songs: 0 });
  assert.deepEqual(missing(needs, new Set(needs.filter(p => p !== '/api/songs/3' && p !== '/api/setlists/11'))), { total: 2, songs: 1 });
  assert.deepEqual(needsOfSet(99, undefined), ['/api/songs', '/api/setlists', '/api/setlists/99']);
  assert.deepEqual(needsOfEvent({ id: 2, day: today, kind: 'repetitie' }, sets), [plannerPath('2026-12')]);
});

test('cache keys to band-relative paths', () => {
  assert.equal(relPath('https://a.b/api/b/de-wolven/songs/3'), '/api/songs/3');
  assert.equal(relPath('https://a.b/api/b/x/planner?from=2026-11-30&to=2027-01-03'), '/api/planner?from=2026-11-30&to=2027-01-03');
});

test('reasons in Dutch', () => {
  assert.equal(reasonText({ total: 3, songs: 1 }, ''), '1 liedje nog niet bewaard');
  assert.equal(reasonText({ total: 3, songs: 2 }, 'network'), '2 liedjes nog niet bewaard (geen verbinding)');
  assert.equal(reasonText({ total: 1, songs: 0 }, 'network'), 'Nog niet bewaard: geen verbinding');
  assert.equal(reasonText({ total: 1, songs: 0 }, 'storage'), 'Geen ruimte om te bewaren op dit apparaat');
});
