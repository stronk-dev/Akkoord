import test from 'node:test';
import assert from 'node:assert/strict';
import { nextEvents, keptVersions, setFor, selection, keepPaths, evictions, plannerPath, needsOfSet, needsOfEvent, missing, relPath, reasonText, keptPdfs, type PEvent, type PSet } from './offlineplan.ts';

const E = (id: number, day: string, kind: PEvent['kind'], more: Partial<PEvent> = {}): PEvent => ({ id, day, kind, ...more });
const today = '2026-12-16';
const events = [
  E(1, '2026-12-10', 'optreden', { setlist: 10 }), // past: never kept
  E(2, '2026-12-16', 'repetitie', { start: '20:00' }), // today counts
  E(3, '2026-12-18', 'optreden', { setlist: 11 }),
  E(4, '2026-12-20', 'optreden', { state: 'geschrapt', setlist: 12 }), // cancelled
  E(5, '2027-01-09', 'optreden', { setlist: 12 }),
  E(6, '2027-01-10', 'repetitie'),
  E(7, '2027-02-01', 'optreden', { setlist: 13 }), // third gig
  E(8, '2027-03-01', 'repetitie'), // third rehearsal
];
const sets: PSet[] = [
  { id: 10, items: [{ song: 1 }] },
  { id: 11, date: '2026-12-18', items: [{ song: 2 }, { break: true }, { song: 3, version: 30 }] },
  { id: 12, items: [{ song: 3 }, { song: 4 }] },
  { id: 13, items: [{ song: 5 }] },
  { id: 14, date: '2027-01-10', items: [{ song: 6 }] },
];

test('all upcoming events: today included, past and cancelled left out', () => {
  assert.deepEqual(nextEvents(events, today).map(e => e.id), [2, 3, 5, 6, 7, 8]);
  assert.deepEqual(nextEvents(events, '2027-01-11').map(e => e.id), [7, 8]);
  assert.deepEqual(nextEvents([], today), []);
});

test('same day: by start time, an event without a time last', () => {
  const evs = [E(1, today, 'optreden'), E(2, today, 'optreden', { start: '15:00' }), E(3, today, 'optreden', { start: '21:00' })];
  assert.deepEqual(nextEvents(evs, today).map(e => e.id), [2, 3, 1]);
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

const heads = [1,2,3,4,5,6,7].map(id => ({id, rev: 1}));
test('all songs with no setlists, plus four months across the year boundary', () => {
  const k = selection([], [], today, heads);
  assert.deepEqual(k.months, ['2026-11','2026-12','2027-01','2027-02']);
  assert.deepEqual(k.songs, [1,2,3,4,5,6,7]);
  assert.deepEqual(k.sets, []);
  assert.ok(keepPaths(k).has('/api/ink/7'));
});
test('all sets, live and pinned versions, and distant events', () => {
  const k = selection(events, sets, today, heads);
  assert.deepEqual(k.events.map(e => e.id), [2,3,5,6,7,8]);
  assert.deepEqual(k.sets, [10,11,12,13,14]);
  assert.ok(k.months.includes('2027-03'));
  const versions = [30,31,32].map(id => ({id, rev: 1, parent: 3, old: id !== 31}));
  assert.deepEqual(keptVersions([...heads,...versions],sets),[30,31]);
});

test('planner path is the month grid of whole weeks the planner asks for', () => {
  assert.equal(plannerPath('2026-12'), '/api/planner?from=2026-11-30&to=2027-01-03');
});

test('keep paths: lists, months, setlists, songs and their own views, rehearsal agendas', () => {
  const k = selection(events, sets, today, heads), p = keepPaths(k, [30,31]);
  for (const x of ['/api/songs', '/api/setlists', '/api/sheets', '/api/myviews', '/api/setlists/11', '/api/songs/30', '/api/songs/3/myview', '/api/songs/3/versions', '/api/ink/3', '/api/songs/3/alignments', '/api/songs/30/alignments', '/api/agenda/2', '/api/agenda/6', '/api/songs/31', plannerPath('2027-01'), '/api/mysounds', '/api/songs/3/comments']) assert.ok(p.has(x), x);
  assert.ok(!p.has('/api/songs/30/comments'), 'a version keeps no remark layer of its own');
  for (const path of ['/api/songroles','/api/songroles?set=11','/api/songroles?event=2']) assert.ok(p.has(path));
  assert.ok(!p.has('/api/agenda/3'), 'a gig has no rehearsal agenda');
  assert.ok(p.has('/api/songs/1') && p.has('/api/setlists/10') && p.has('/api/songs/5'), 'all sets and songs stay');
  assert.ok(![...p].some(x => /recordings|tracks|audio/.test(x)), 'never audio');
});

test('eviction drops deleted songs, versions and sets, past agendas and old months', () => {
  const before = keepPaths(selection(events, sets, today, heads), [30]);
  const after = keepPaths(selection(events, sets.slice(2), '2027-01-02', heads.slice(1)));
  const gone = evictions([...before], after);
  for (const path of ['/api/songs/1','/api/ink/1','/api/songs/30','/api/setlists/10','/api/agenda/2',plannerPath('2026-11')]) assert.ok(gone.includes(path),path);
  for (const path of ['/api/songs/2','/api/songs','/api/setlists/13','/api/agenda/6']) assert.ok(!gone.includes(path),path);
});

test('readiness: what is missing, and how many songs', () => {
  const k = selection(events, sets, today);
  const ev = k.events.find(e => e.id === 3)!;
  const needs = needsOfEvent(ev, sets);
  assert.deepEqual(needs, [plannerPath('2026-12'), '/api/songs', '/api/setlists', '/api/setlists/11', '/api/songs/2','/api/songs/2/myview','/api/songs/2/versions','/api/ink/2','/api/songs/3','/api/songs/3/myview','/api/songs/3/versions','/api/ink/3','/api/songs/30']);
  assert.deepEqual(missing(needs, new Set(needs)), { total: 0, songs: 0 });
  assert.deepEqual(missing(needs, new Set(needs.filter(p => p !== '/api/songs/3' && p !== '/api/setlists/11'))), { total: 2, songs: 1 });
  assert.deepEqual(needsOfSet(99, undefined), ['/api/songs', '/api/setlists', '/api/setlists/99']);
  assert.deepEqual(needsOfEvent({ id: 2, day: today, kind: 'repetitie' }, sets), [plannerPath('2026-12'),'/api/agenda/2']);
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

test('reading-view PDFs (M29): kept with their songs, needed by the set, dropped with them', () => {
  const k = { events: [], sets: [11], songs: [100, 101], months: [] };
  const reads = [{ song: 100, file: 7, rev: 2 }, { song: 300, file: 9, rev: 1 }];
  const pdfs = keptPdfs(k, reads);
  assert.deepEqual(pdfs, [{ song: 100, file: 7, rev: 2 }]);
  const keep = keepPaths(k, [], pdfs);
  assert.ok(keep.has('/api/songs/100/files/7'));
  assert.ok(keep.has('/api/readings'));
  assert.ok(!keep.has('/api/songs/300/files/9'));
  assert.deepEqual(evictions(['/api/songs/300/files/9', '/api/songs/100/files/7'], keep), ['/api/songs/300/files/9']);
  const set: PSet = { id: 11, items: [{ song: 100 }, { song: 101 }] };
  assert.ok(needsOfSet(11, set, pdfs).includes('/api/songs/100/files/7'));
  assert.ok(!needsOfSet(11, set).some(p => p.includes('/files/')));
});
