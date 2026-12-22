import test from 'node:test';
import assert from 'node:assert/strict';
import { runBoard, balance, type BoardInput } from './jamboard.ts';

// The jam board (hostnight.ts, DESIGN §7.0.3): per instrument, the place
// set by hand wins; else whoever played least, then who waited longest,
// then sign-up order (walk-ins after). Without places it is the plain
// rotation the night list always had.

const rounds = (patch: Partial<BoardInput> = {}): BoardInput => ({
  instruments: ['gitaar', 'drums', 'keys'],
  players: new Map([
    ['gitaar', [{ id: 1, name: 'Sanne' }, { id: 2, name: 'Kees' }, { id: -7, name: 'Femke' }]],
    ['drums', [{ id: 3, name: 'Pim' }]],
  ]),
  songs: [],
  places: [],
  ...patch,
});
const names = (b: ReturnType<typeof runBoard>, inst: string) => b.map(step => step.get(inst)!.name);

test('without places the rounds rotate in sign-up order, walk-ins after', () => {
  const b = runBoard(rounds(), 4);
  assert.deepEqual(names(b, 'gitaar'), ['Sanne', 'Kees', 'Femke', 'Sanne', 'Kees']);
  assert.deepEqual(names(b, 'drums'), ['Pim', 'Pim', 'Pim', 'Pim', 'Pim']);
  assert.equal(b[0].get('keys')!.player, null, 'nobody on keys: the place is open');
  assert.equal(b[0].get('gitaar')!.manual, false);
});

test('a walk-in moved into round 1 goes first, and the rest shifts fairly', () => {
  const b = runBoard(rounds({ places: [{ step: 'r0', instrument: 'gitaar', player: -7 }] }), 3);
  assert.deepEqual(names(b, 'gitaar'), ['Femke', 'Sanne', 'Kees', 'Femke']);
  assert.equal(b[0].get('gitaar')!.manual, true);
  assert.equal(b[1].get('gitaar')!.manual, false);
});

test('Open laten leaves the place to the house band and nobody loses a turn', () => {
  const b = runBoard(rounds({ places: [{ step: 'r1', instrument: 'drums', player: 0 }] }), 2);
  assert.deepEqual(b.map(s => s.get('drums')!.player), [3, 0, 3]);
  assert.equal(b[1].get('drums')!.manual, true);
});

test('turns so far count what the board shows before a step', () => {
  const b = runBoard(rounds({ places: [{ step: 'r1', instrument: 'gitaar', player: 1 }] }), 2);
  assert.deepEqual(names(b, 'gitaar'), ['Sanne', 'Sanne', 'Kees']);
  assert.equal(b[2].turns.get(1), 2);
  assert.equal(b[2].turns.get(2) ?? 0, 0);
});

test('a place for someone no longer on the night is ignored', () => {
  const b = runBoard(rounds({ places: [{ step: 'r0', instrument: 'gitaar', player: 99 }] }), 0);
  assert.equal(b[0].get('gitaar')!.name, 'Sanne');
});

test('songs: the suggested line-up, with the host’s place winning', () => {
  const b = runBoard(rounds({
    songs: [{ song: 11, title: 'Waterweg', slots: [{ instrument: 'gitaar', player: 1, name: 'Sanne · De Zon' }] },
      { song: 12, title: 'Stormy', slots: [{ instrument: 'gitaar', player: 2, name: 'Kees · De Ster' }] }],
    places: [{ step: 's12', instrument: 'gitaar', player: -7 }],
  }), 1);
  assert.deepEqual(names(b, 'gitaar'), ['Sanne', 'Femke']);
  assert.equal(b[0].key, 's11');
  assert.equal(b[1].get('drums')!.player, null, 'no drummer suggested on a song: open');
});

test('balance per instrument: players, places, and who has nobody', () => {
  const bal = balance(rounds(), new Map([['gitaar', 4], ['keys', 1]]));
  assert.deepEqual(bal, [
    { instrument: 'gitaar', players: 3, cap: 4 },
    { instrument: 'drums', players: 1, cap: 0 },
    { instrument: 'keys', players: 0, cap: 1 },
  ]);
});
