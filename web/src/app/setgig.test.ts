import test from 'node:test';
import assert from 'node:assert/strict';
import { gigOfSet, whenOfSet, seenItems, setChanges, heldBy, previousSet, groupSets, type SetGig } from './setgig.ts';

const g = (id: number, day: string, place = ''): SetGig => ({ id, day, part: 'avond', kind: 'optreden', place, state: 'bevestigd' });

test('a set shows the appointment it was opened from, else the next, else the last one played', () => {
  const evs = [g(1, '2026-12-01', 'Oud'), g(2, '2026-12-26', 'De Kelder'), g(3, '2027-01-09', 'Zaal')];
  assert.equal(gigOfSet(evs, '2026-12-23')?.id, 2);
  assert.equal(gigOfSet(evs, '2026-12-23', 3)?.id, 3);
  assert.equal(gigOfSet(evs, '2026-12-23', 99)?.id, 2, 'an unknown event falls back to the next');
  assert.equal(gigOfSet(evs, '2027-02-01')?.id, 3, 'all in the past: the latest');
  assert.equal(gigOfSet(evs, '2026-12-26')?.id, 2, 'today counts as coming');
  assert.equal(gigOfSet(undefined, '2026-12-23'), null);
  assert.equal(gigOfSet([], '2026-12-23'), null);
});

test("a set's day and place come from its appointment; an old set keeps its own", () => {
  assert.deepEqual(whenOfSet({ date: '2026-11-01', place: 'Oud', events: [g(2, '2026-12-26', 'De Kelder')] }, '2026-12-23'), { day: '2026-12-26', place: 'De Kelder', gig: true });
  assert.deepEqual(whenOfSet({ date: '2026-11-01', place: 'Oud' }, '2026-12-23'), { day: '2026-11-01', place: 'Oud', gig: false });
  assert.deepEqual(whenOfSet({ date: '', place: '' }, '2026-12-23'), { day: '', place: '', gig: false });
});

test('what changed since the last look: new songs, keys, order and songs taken out', () => {
  const before = seenItems([{ song: 1 }, { song: 2 }, { break: true }, { song: 3 }]);
  assert.deepEqual(setChanges(before, seenItems([{ song: 1 }, { song: 2 }, { break: true }, { song: 3 }])), []);
  // A song added at position 4, song 2 a step up, nothing else.
  const after = seenItems([{ song: 1 }, { song: 2, transpose: 2 }, { break: true }, { song: 3 }, { song: 4 }]);
  assert.deepEqual(setChanges(before, after), [{ kind: 'new', n: 4, song: 4 }, { kind: 'key', n: 2, song: 2 }]);
  // Swapped order and one out.
  assert.deepEqual(setChanges(before, seenItems([{ song: 3 }, { song: 1 }])), [{ kind: 'order' }, { kind: 'gone', song: 2 }]);
  // A break moved or a note changed is no change for the reader.
  assert.deepEqual(setChanges(before, seenItems([{ song: 1 }, { break: true }, { song: 2 }, { song: 3, note: 'langzaam' }])), []);
  // A song twice (a reprise): the second time is new.
  assert.deepEqual(setChanges(before, seenItems([{ song: 1 }, { song: 2 }, { song: 3 }, { song: 1 }])), [{ kind: 'new', n: 4, song: 1 }]);
  // Another version of the song in that slot.
  assert.deepEqual(setChanges(before, seenItems([{ song: 1, version: 9 }, { song: 2 }, { song: 3 }])), [{ kind: 'version', n: 1, song: 1 }]);
});

test('numbers follow the running order: a medley is one slot', () => {
  const before = seenItems([{ song: 1 }, { song: 2 }]);
  const after = seenItems([{ song: 1 }, { song: 5, join: true }, { song: 2 }]);
  assert.deepEqual(setChanges(before, after), [{ kind: 'new', n: 1, song: 5 }]);
});

test('one set per gig: the picker says which date holds a set, and that picking it makes a copy', () => {
  assert.equal(heldBy({ events: [g(2, '2026-12-26')] }, 0)?.id, 2);
  assert.equal(heldBy({ events: [g(2, '2026-12-26')] }, 2), null, 'the date that holds it is not asking');
  assert.equal(heldBy({ events: [] }, 0), null);
  assert.equal(heldBy({}, 0), null);
});

test('Begin met de vorige set: the set of the latest earlier date of the same kind with songs', () => {
  const rep = (id: number, day: string): SetGig => ({ ...g(id, day), kind: 'repetitie' });
  const sets = [
    { id: 10, name: 'Okt', items: [{ song: 1 }], events: [g(1, '2026-10-01')] },
    { id: 11, name: 'Nov', items: [{ song: 1 }], events: [g(2, '2026-11-20')] },
    { id: 12, name: 'Leeg', items: [{ break: true }], events: [g(3, '2026-11-25')] },
    { id: 13, name: 'Rep', items: [{ song: 2 }], events: [rep(4, '2026-11-28')] },
    { id: 14, name: 'Later', items: [{ song: 2 }], events: [g(5, '2027-01-10')] },
  ];
  assert.equal(previousSet(sets, { id: 9, day: '2026-12-26', kind: 'optreden' })?.id, 11, 'skips an empty set and another kind');
  assert.equal(previousSet(sets, { id: 9, day: '2026-12-26', kind: 'repetitie' })?.id, 13);
  assert.equal(previousSet(sets, { id: 9, day: '2026-12-26', kind: 'studio' })?.id, 13, 'no set of that kind: the latest of any kind');
  assert.equal(previousSet(sets, { id: 9, day: '2026-09-01', kind: 'optreden' }), null);
  assert.equal(previousSet(sets, { id: 2, day: '2026-11-20', kind: 'optreden' })?.id, 10, 'not its own set');
});

test('Setlijsten by date: coming first and nearest first, then played, latest first, then sets without a date; search by name', () => {
  const sets = [
    { id: 1, name: 'Zomerset', events: [g(1, '2026-07-12', 'Park')] },
    { id: 2, name: 'Kerst', events: [g(2, '2026-12-26', 'De Kelder')] },
    { id: 3, name: 'Nieuwjaar', events: [g(3, '2027-01-09')] },
    { id: 4, name: 'Oude set', date: '2026-03-01' },
    { id: 5, name: 'Ideeën' },
    { id: 6, name: 'Herfst', events: [g(6, '2026-10-01')] },
  ];
  const gr = groupSets(sets, '2026-12-23', '');
  assert.deepEqual(gr.coming.map(s => s.id), [2, 3]);
  assert.deepEqual(gr.past.map(s => s.id), [6, 1, 4]);
  assert.deepEqual(gr.loose.map(s => s.id), [5]);
  assert.deepEqual(groupSets(sets, '2026-12-23', 'kel').coming.map(s => s.id), [2], 'the place is searched too');
  const z = groupSets(sets, '2026-12-23', 'ZOMER');
  assert.deepEqual([z.coming.length, z.past.map(s => s.id), z.loose.length], [0, [1], 0]);
});
