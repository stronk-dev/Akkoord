import { test } from 'node:test';
import assert from 'node:assert/strict';
import { instrumentFor, sheetParts, profileInstruments, type PartLite } from './instrumentfor.ts';

const part = (label: string, instrument: string, ids: number[], offer = false): PartLite =>
  ({ label, instrument, state: ids.length ? 'assigned' : 'open', players: ids.map(id => ({ id, offer })) });
const BRAM = 7;

test('the song Bezetting decides first: the bassist who sings on two songs', () => {
  const set = [
    [part('bas', 'bas', [BRAM]), part('zang', 'zang', [3])],          // song 1: bass
    [part('Zang', 'zang', [BRAM]), part('bas', 'bas', [4])],          // song 2: only sings
    [part('bas', 'bas', [BRAM]), part('Tweede stem', 'tweede stem', [BRAM])], // song 3: both
  ];
  const got = set.map(parts => instrumentFor(BRAM, parts, { account: 'guitar' }));
  assert.deepEqual(got.map(p => [p.inst?.id, p.source, p.parts.join('+')]), [
    ['bass', 'song', 'bas'], ['vocals', 'song', 'Zang'], ['bass', 'song', 'bas+Tweede stem'],
  ]);
  assert.equal(got[1].inst?.grip, undefined, 'singing: no grips on that song');
});

test('a part is played on the player\'s own kind of it; an offer is not a part', () => {
  assert.equal(instrumentFor(BRAM, [part('bas', 'bas', [BRAM])], { band: 'bass5' }).inst?.id, 'bass5');
  assert.equal(instrumentFor(BRAM, [part('Slaggitaar', '', [BRAM])], { usual: ['7-snarige gitaar'] }).inst?.id, 'guitar7');
  assert.equal(instrumentFor(BRAM, [part('bas', 'bas', [BRAM])], { band: 'upright' }).inst?.id, 'bass', 'contrabas on a bas part reads bass grips');
  const offered = instrumentFor(BRAM, [part('bas', 'bas', [BRAM], true)], { band: 'altosax' });
  assert.deepEqual([offered.inst?.id, offered.source], ['altosax', 'band']);
});

test('then the band profile (the instrument set in Ik, then the usual roles), then the account', () => {
  assert.deepEqual(pick(instrumentFor(BRAM, [], { band: 'altosax', usual: ['bas'], account: 'guitar' })), ['altosax', 'band']);
  assert.deepEqual(pick(instrumentFor(BRAM, null, { usual: ['zang', 'basgitaar'], account: 'guitar' })), ['bass', 'band']);
  assert.deepEqual(pick(instrumentFor(BRAM, null, { usual: ['zang'], account: 'guitar' })), ['guitar', 'account'], 'a role alone hides no grips');
  assert.deepEqual(pick(instrumentFor(BRAM, [part('eigen partij', '', [BRAM])], { account: 'ukulele' })), ['ukulele', 'account']);
  assert.deepEqual(pick(instrumentFor(BRAM, [], {})), [undefined, 'account']);
});
const pick = (p: ReturnType<typeof instrumentFor>) => [p.inst?.id, p.source];

test('card and stand-in suggestions keep the fixed roles and never assume guitar', () => {
  assert.deepEqual(profileInstruments({}), []);
  assert.deepEqual(profileInstruments({ usual: ['bas', 'basgitaar', 'zang'], account: 'guitar' }), ['bas', 'zang']);
  assert.deepEqual(profileInstruments({ band: 'bass', usual: ['drums'], account: 'guitar' }), ['bas', 'drums']);
  assert.deepEqual(profileInstruments({ account: 'bass' }), ['bas']);
});

test('a stand-in sees their own instrument even if only drums have an assignment', () => {
  const lineup = [part('Slagwerk', 'drums', [8])];
  assert.deepEqual(sheetParts(BRAM, lineup, {band: 'bass'}, 'gitaar').mine, ['bas']);
  assert.deepEqual(sheetParts(BRAM, lineup, {account: 'bass'}).mine, ['bas']);
  assert.deepEqual(sheetParts(8, lineup, {band: 'bass'}).mine, ['Slagwerk','drums']);
  assert.deepEqual(sheetParts(BRAM, lineup, {usual:['zang']}).mine, ['zang']);
  assert.deepEqual(sheetParts(BRAM, lineup, {}, 'toetsen').mine, ['toetsen']);
  assert.deepEqual(sheetParts(BRAM, lineup, {}, 'all').mine, []);
  assert.equal(sheetParts(BRAM, lineup, {}).fallback, true);
});
