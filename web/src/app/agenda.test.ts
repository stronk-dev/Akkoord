import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  type AgendaDoc, addItem, removeItem, patchItem, moveItem, setCurrent, setDone, nextOpen, carryOver, summary, timeLeft, clock,
  insertNote, sectionNames, suggestions, insertSuggestions, moveBeside, revive, nextWeekDay,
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

test('suggestions count gig repeats once each and never copy private fields',()=>{
  const existing=[{id:'one',song:1}];
  const work=[
    {song:1,section:'',note:'secret',id:71},
    {song:1,section:'Brug',part:'bas',note:'tell nobody',id:72},
    {song:1,section:'Brug',part:'stem',id:73},
    {song:3,done:7},{song:0,sheet:4},
  ];
  const rows=suggestions(existing,[1,2,1],work);
  assert.deepEqual(rows,[{song:1,gig:1,present:true,practice:true},{song:2,gig:2},{song:1,gig:3},{song:1,section:'Brug',practice:true}]);
  let n=0;
  const op=insertSuggestions(existing,[rows[2],rows[3]],()=>String(++n));
  const result=op({...doc(),items:existing})!;
  assert.deepEqual(result.items,[...existing,{id:'1',song:1},{id:'2',song:1,section:'Brug'}]);
  assert.equal(op(result),null);
  const peer={id:'peer',song:1};
  const merged=op({...doc(),items:[...existing,peer]})!;
  assert.deepEqual(merged.items,[...existing,peer,{id:'2',song:1,section:'Brug'}]);
  assert.equal(op(merged),null);
  assert.equal(suggestions([],[],work).length,2);
  assert.deepEqual(suggestions([],[],[]),[]);
});

test('reordering follows item identities through a stale save and preserves live focus',()=>{
  const other=setCurrent('c',120)(doc())!;
  other.items.unshift({id:'another',song:1});
  const move=moveBeside('c','a',false);
  const merged=move(other)!;
  assert.deepEqual(merged.items.map(it=>it.id),['another','c','a','b']);
  assert.deepEqual([merged.current,merged.started],['c',120]);
  assert.equal(move(merged),null);
  assert.equal(move(removeItem('a')(other)!),null);
  assert.equal(move(removeItem('c')(other)!),null);
  assert.deepEqual(moveBeside('another','a',true)(merged)!.items.map(it=>it.id),['c','a','another','b']);
});

test('carry matches repeats one for one, marks only the copied snapshot',()=>{
  const open=[{id:'x',song:1},{id:'y',song:1}];
  const c=carryOver(1,2,()=>'fresh');
  const next=c.to(open)(doc())!;
  assert.deepEqual(next.items.at(-1),{id:'fresh',song:1,from:1});
  assert.equal(c.to(open)(next),null);
  const changed=c.from({...doc(),items:[open[0],{...open[1],section:'Brug'},{id:'new',song:1}]},open)!;
  assert.deepEqual(changed.items.map(i=>i.moved),[2,undefined,undefined]);
});

test('items carried to a cancelled rehearsal are open again', () => {
  const a: AgendaDoc = { rev: 2, current: '', started: 0, items: [
    { id: 'a', topic: 'Setlijst', moved: 9 }, { id: 'b', topic: 'Kabels', moved: 9, done: true }, { id: 'c', topic: 'Pauze', moved: 4 }, { id: 'd', topic: 'Bas' }] };
  const r = revive(a, [9]);
  assert.deepEqual(r.ids, ['a']);
  assert.deepEqual(r.doc.items.map(i => [i.id, i.moved ?? 0]), [['a', 0], ['b', 9], ['c', 4], ['d', 0]]);
  assert.equal(a.items[0].moved, 9); // pure
  assert.equal(revive(a, undefined).doc, a);
  assert.deepEqual(summary(r.doc).open.map(i => i.id), ['a', 'd']);
});

test('the day offered for the next rehearsal', () => {
  assert.equal(nextWeekDay('2027-02-02', '2027-02-02'), '2027-02-09');
  assert.equal(nextWeekDay('2027-01-26', '2027-02-20'), '2027-02-23');
  assert.equal(nextWeekDay('2027-03-26', '2027-01-01'), '2027-04-02'); // across DST
});
