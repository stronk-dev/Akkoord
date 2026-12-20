import test from 'node:test';
import assert from 'node:assert/strict';
import { afspraakPath, phaseOf, blocksFor, agendaTitle } from './afspraakpure.ts';

test('the page opens on the phase of the date, or the one asked for', () => {
  assert.equal(phaseOf('2027-03-12', '2027-03-10'), 'voor');
  assert.equal(phaseOf('2027-03-12', '2027-03-12'), 'dag');
  assert.equal(phaseOf('2027-03-12', '2027-03-13'), 'erna');
  assert.equal(phaseOf('2027-03-12', '2027-03-13', 'voor'), 'voor');
  assert.equal(phaseOf('2027-03-12', '2027-03-10', 'onzin'), 'voor');
  assert.equal(phaseOf('2027-03-12', '2027-03-13', null), 'erna');
});

test('one path per appointment, the phase optional', () => {
  assert.equal(afspraakPath(7), '/afspraak/7');
  assert.equal(afspraakPath(7, 'erna'), '/afspraak/7?fase=erna');
});

test('before a rehearsal: Kom je? first, then the programme and what we need', () => {
  assert.deepEqual(blocksFor('repetitie', 'voor'), ['kom', 'agenda', 'needs', 'set', 'overleg']);
  assert.deepEqual(blocksFor('optreden', 'voor'), ['kom', 'set', 'draaiboek', 'overleg']);
});

test('on the day of a gig the Draaiboek comes first; a rehearsal keeps its agenda', () => {
  assert.equal(blocksFor('optreden', 'dag')[0], 'draaiboek');
  assert.equal(blocksFor('repetitie', 'dag')[0], 'agenda');
  assert.ok(blocksFor('optreden', 'dag').includes('opnemen'));
});

test('afterwards: the avondstrook, the takes, one Afronden and the thread; never Kom je?', () => {
  for (const kind of ['repetitie', 'optreden']) {
    const b = blocksFor(kind, 'erna');
    assert.deepEqual(b.slice(0, 2), ['strook', 'takes'], 'K27: the evening as a strip on top, then its takes');
    assert.equal(b.filter(x => x === 'afronden').length, 1);
    assert.ok(b.includes('afronden') && b.includes('overleg'));
    assert.ok(!b.includes('kom'));
  }
  assert.ok(blocksFor('repetitie', 'erna').includes('agenda'), 'the summary and Doorschuiven live in the agenda');
});

test('every phase ends with the thread', () => {
  for (const kind of ['repetitie', 'optreden']) for (const p of ['voor', 'dag', 'erna'] as const) assert.equal(blocksFor(kind, p).at(-1), 'overleg');
});

test('a cancelled appointment asks nothing', () => {
  assert.deepEqual(blocksFor('repetitie', 'voor', 'geschrapt'), ['overleg']);
  assert.deepEqual(blocksFor('optreden', 'erna', 'geschrapt'), ['takes', 'overleg']);
});

test('the agenda heading follows the phase', () => {
  assert.equal(agendaTitle('voor'), 'Programma');
  assert.match(agendaTitle('dag'), /nu bezig/);
});

test('a studio day is planned like a rehearsal and afterwards shows its mixes and stems (K27)', () => {
  assert.deepEqual(blocksFor('studio', 'voor'), ['kom', 'agenda', 'set', 'overleg']);
  const b = blocksFor('studio', 'erna');
  assert.deepEqual(b.slice(0, 3), ['strook', 'studio', 'takes']);
  assert.equal(b.filter(x => x === 'afronden').length, 1);
  assert.ok(!blocksFor('repetitie', 'erna').includes('studio'));
});
