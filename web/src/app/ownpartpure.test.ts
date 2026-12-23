import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chipParts, laneName, isMine, ownLanes, inBezetting, joinEdit, myRows, type PartRow } from './ownpartpure.ts';

// De Kraaien (fictional): Lies (id 7) is new on alto sax; the band never had a sax.
const parts: PartRow[] = [
  { key: 'zang', label: 'zang', instrument: 'zang', state: 'assigned', players: [{ id: 1 }] },
  { key: 'bas', label: 'bas', instrument: 'basgitaar', state: 'assigned', players: [{ id: 2 }] },
  { key: 'blazers', label: 'Blazers', instrument: 'altsaxofoon', state: 'open', players: [] },
];

test('the chip names my parts, else the role the band knows, else nothing', () => {
  assert.deepEqual(chipParts(myRows(parts, 2)), ['Bas']);
  assert.deepEqual(chipParts(myRows(parts, 7), 'altsaxofoon'), ['Altsaxofoon']);
  assert.deepEqual(chipParts(myRows(parts, 7)), []);
  // An offer is not a part yet.
  assert.deepEqual(myRows([{ ...parts[1], players: [{ id: 7, offer: true }] }], 7), []);
});

test('a lane of mine carries the Bezetting label for that instrument, else the part word', () => {
  const mine: PartRow[] = [{ key: 'a', label: 'Altsax', instrument: 'altsaxofoon', state: 'assigned', players: [{ id: 7 }] }];
  assert.equal(laneName('altsaxofoon', mine), 'Altsax');
  assert.equal(laneName('altsaxofoon', []), 'Altsaxofoon');
  assert.equal(laneName('basgitaar', []), 'Bas');
  // A tenor sax part is not my alto line.
  assert.equal(laneName('tenorsaxofoon', mine), 'Tenorsaxofoon');
});

test('my lanes: the label, or another name for the same instrument', () => {
  assert.ok(isMine('Altsax', 'Altsax', 'altsaxofoon'));
  assert.ok(isMine('Altsaxofoon', 'Altsax', 'altsaxofoon'));
  assert.ok(!isMine('Tenorsaxofoon', 'Altsax', 'altsaxofoon'));
  assert.ok(!isMine('Bas', 'Altsax', 'altsaxofoon'));
  const sections = [
    { name: 'Couplet 1', lanes: [{ row: 4, end: 6, part: 'Bas' }] },
    { name: 'Brug', lanes: [{ row: 12, end: 14, part: 'Altsaxofoon' }] },
    { name: 'Refrein' },
  ];
  assert.deepEqual(ownLanes(sections, 'Altsax', 'altsaxofoon'), [{ section: 'Brug', row: 12, end: 14 }]);
});

test('joining takes an open part of that instrument, else adds a new part with me on it', () => {
  assert.ok(!inBezetting(myRows(parts, 7), 'altsaxofoon'));
  const take = joinEdit(parts, 'altsaxofoon', 'Altsaxofoon', 7);
  assert.equal(take.key, 'blazers');
  assert.deepEqual(take.part.players, [{ id: 7 }]);
  assert.equal(take.part.state, 'assigned');
  const fresh = joinEdit(parts, 'tenorsaxofoon', 'Tenorsaxofoon', 7);
  assert.equal(fresh.key, '');
  assert.deepEqual(fresh.part, { key: '', label: 'Tenorsaxofoon', instrument: 'tenorsaxofoon', state: 'assigned', players: [{ id: 7 }] });
  assert.ok(inBezetting(myRows([take.part], 7), 'altsaxofoon'));
});
