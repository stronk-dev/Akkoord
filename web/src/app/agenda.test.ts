import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  type AgendaDoc, type Poll, addItem, removeItem, patchItem, moveItem, setCurrent, setDone, nextOpen, carryOver, summary, timeLeft, clock,
  insertNote, sectionNames, tally, votesNeeded, statusResult, statusPoll, optionsFrom,
} from './agenda.ts';
import { parseSong } from '../song/parse.ts';

const doc = (): AgendaDoc => ({
  rev: 3, current: '', started: 0,
  items: [{ id: 'a', song: 1, minutes: 10 }, { id: 'b', topic: 'Covers kiezen', minutes: 5 }, { id: 'c', song: 2, section: 'Brug' }],
});

test('agenda edits are pure and say when nothing changes', () => {
  const a = doc();
  const b = addItem({ id: 'd', topic: 'Pauze' })(a)!;
  assert.equal(a.items.length, 3);
  assert.deepEqual(b.items.map(i => i.id), ['a', 'b', 'c', 'd']);
  assert.equal(addItem({ id: 'a', topic: 'x' })(a), null);
  assert.deepEqual(moveItem('c', 0)(a)!.items.map(i => i.id), ['c', 'a', 'b']);
  assert.deepEqual(moveItem('a', 99)(a)!.items.map(i => i.id), ['b', 'c', 'a']);
  assert.equal(removeItem('zz')(a), null);
  const p = patchItem('b', { minutes: 0 as any, topic: 'Covers' })(a)!;
  assert.deepEqual(p.items[1], { id: 'b', topic: 'Covers', minutes: 0 });
  assert.deepEqual(patchItem('a', { done: true })(a)!.items[0], { id: 'a', song: 1, minutes: 10, done: true });
  assert.deepEqual(patchItem('a', { done: false })(patchItem('a', { done: true })(a)!)!.items[0], { id: 'a', song: 1, minutes: 10 });
});

test('a 409 re-applies my edit on top of theirs', () => {
  const mine = setDone('b', true, 0);
  const theirs = addItem({ id: 'x', topic: 'Setlijst zaterdag' })(doc())!;
  const merged = mine(theirs)!;
  assert.deepEqual(merged.items.map(i => [i.id, !!i.done]), [['a', false], ['b', true], ['c', false], ['x', false]]);
});

test('now playing: start, check off moves on, removing clears', () => {
  let a = setCurrent('a', 1000)(doc())!;
  assert.equal(a.current, 'a'); assert.equal(a.started, 1000);
  assert.equal(setCurrent('a', 2000)(a), null);
  assert.equal(timeLeft(a, 1000 + 61_000), 539);
  assert.equal(clock(539), '8:59'); assert.equal(clock(-30), '-0:30');
  a = setDone('a', true, 5000)(a)!;
  assert.equal(a.current, 'b'); assert.equal(a.started, 5000);
  a = setDone('b', true, 6000)(a)!;
  assert.equal(a.current, 'c');
  assert.equal(timeLeft(a, 7000), null); // no time box
  a = setDone('c', true, 7000)(a)!;
  assert.equal(a.current, ''); assert.equal(a.started, 0);
  const b = removeItem('a')(setCurrent('a', 1)(doc())!)!;
  assert.equal(b.current, ''); assert.equal(b.started, 0);
  assert.equal(nextOpen(doc(), 'c'), 'a'); // wraps
});

test('carry open items to the next rehearsal, once', () => {
  const a = patchItem('a', { done: true })(doc())!;
  const c = carryOver(7, 9, (() => { let n = 0; return () => 'n' + ++n })());
  const from = c.from(setCurrent('b', 1)(a)!)!;
  assert.equal(from.current, ''); // the current item went to the next rehearsal
  assert.deepEqual(from.items.map(i => [i.id, i.done ?? false, i.moved ?? 0]), [['a', true, 0], ['b', false, 9], ['c', false, 9]]);
  assert.equal(c.from(from), null);
  const open = a.items.filter(i => !i.done);
  const next: AgendaDoc = { rev: 1, current: '', started: 0, items: [{ id: 'q', song: 2, section: 'Brug' }] };
  const to = c.to(open)(next)!;
  assert.deepEqual(to.items, [{ id: 'q', song: 2, section: 'Brug' }, { id: 'n1', topic: 'Covers kiezen', minutes: 5, from: 7 }]);
  assert.equal(c.to(open)(to), null); // already there
  const s = summary(from);
  assert.deepEqual([s.done.length, s.open.length, s.moved.length, s.planned, s.doneMinutes], [1, 0, 2, 15, 10]);
});

const SONG = `Title: Zon
Key: Am

[Couplet 1]
Am       G
la la la la

[Refrein @1:02]
> al bestaand
C        G
la la la

[Brug]
F
la
`;

test('a note goes in as "> note" after the section header', () => {
  const r = insertNote(SONG, 'Refrein', 'samen stoppen\nop 4 ');
  assert.ok(r.includes('[Refrein @1:02]\n> al bestaand\n> samen stoppen op 4\nC'));
  assert.equal(r.split('\n').length, SONG.split('\n').length + 1);
  assert.deepEqual(parseSong(r).sections.find(s => s.name === 'Refrein')!.lines.filter(l => l.kind === 'note').map(l => (l as any).text), ['al bestaand', 'samen stoppen op 4']);
  assert.ok(insertNote(SONG, 'brug', 'zacht').includes('[Brug]\n> zacht\nF'));
  // Unknown or no section: the first section; never in the metadata.
  assert.ok(insertNote(SONG, 'Solo', 'x').includes('[Couplet 1]\n> x\nAm'));
  assert.ok(insertNote(SONG, '', 'x').includes('[Couplet 1]\n> x\nAm'));
  assert.equal(insertNote('Title: Leeg\n', '', 'eerst tekst'), 'Title: Leeg\n\n> eerst tekst\n');
  assert.equal(insertNote(SONG, 'Brug', '   '), SONG);
  assert.deepEqual(sectionNames(SONG), ['Couplet 1', 'Refrein', 'Brug']);
});

const poll = (p: Partial<Poll>): Poll => ({
  id: 1, question: '?', options: [{ label: 'Ja', status: 'oefenen' }, { label: 'Nee' }], quorum: 'meerderheid', created_by: 1, creator: 'A', created_at: 0,
  result: null, votes: [], members: 4, song: 3, ...p,
});

test('poll tallies and what the quorum still needs', () => {
  const v = (...cs: number[]) => cs.map((choice, i) => ({ member: i + 1, name: 'm' + i, choice }));
  assert.deepEqual(tally(poll({ votes: v(0, 1, 0) })), [2, 1]);
  assert.equal(votesNeeded(poll({ votes: [] })), 3); // majority of 4
  assert.equal(votesNeeded(poll({ votes: v(0, 0) })), 1);
  assert.equal(votesNeeded(poll({ votes: v(0, 1, 1) })), 1);
  assert.equal(votesNeeded(poll({ quorum: 'iedereen', votes: v(0, 0) })), 2);
  assert.equal(statusResult(poll({ closed_at: 1, result: 0 })), 'oefenen');
  assert.equal(statusResult(poll({ closed_at: 1, result: 1 })), null);
  assert.equal(statusResult(poll({ result: 0 })), null); // still open
  const S: [string, string][] = [['uitzoeken', 'Uitzoeken'], ['suggestie', 'Suggestie'], ['oefenen', 'Oefenen'], ['klaar', 'Klaar']];
  assert.deepEqual(statusPoll('suggestie', S), { question: 'Dit nummer naar Oefenen?', options: [{ label: 'Ja, naar Oefenen', status: 'oefenen' }, { label: 'Nee, nog niet' }] });
  assert.equal(statusPoll('klaar', S), null);
  assert.deepEqual(optionsFrom('Take 1\n\n take 1\nTake 2\n'), [{ label: 'Take 1' }, { label: 'Take 2' }]);
});
