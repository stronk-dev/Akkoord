import { test } from 'node:test';
import assert from 'node:assert/strict';
import { instrumentFor, sheetParts, profileInstruments, ownInstrument, gripPlace, type PartLite } from './instrumentfor.ts';
import { byId } from '../music/instruments.ts';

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

test('asked once (P0-30): the grips follow the fixed role, then the card, unless chosen for this band', () => {
  const own = (p: Parameters<typeof ownInstrument>[0]) => { const o = ownInstrument(p); return [o.inst?.id, o.source] };
  assert.deepEqual(own({}), [undefined, 'none'], 'nothing answered: no guitar presented as a fact');
  assert.deepEqual(own({ usual: ['bas'], account: 'guitar' }), ['bass', 'roles'], 'Vast: bas beats an older account choice');
  assert.deepEqual(own({ usual: ['zang', 'basgitaar'] }), ['bass', 'roles']);
  assert.deepEqual(own({ card: ['ukelele', 'zang'] }), ['ukulele', 'card'], 'no band: the card is the answer');
  assert.deepEqual(own({ usual: ['bas'], card: ['gitaar'] }), ['bass', 'roles'], 'the band role first, the card after');
  assert.deepEqual(own({ band: 'guitar7', usual: ['bas'] }), ['guitar7', 'chosen'], 'a choice for this band overrides');
  assert.deepEqual(own({ usual: ['zang'], account: 'guitar' }), ['guitar', 'account'], 'a singer keeps an own earlier choice');
  // The sheet uses the same answer: a card-only bassist gets bass grips.
  assert.deepEqual(pick(instrumentFor(BRAM, null, { card: ['bas'], account: 'guitar' })), ['bass', 'band']);
  assert.deepEqual(profileInstruments({ card: ['contrabas'] }), ['contrabas']);
});

test('grip placement follows the part (P59 B5): bass reads none unless the member chose a place', () => {
  assert.equal(gripPlace(byId('guitar'), undefined, 'top'), 'top', 'gitaar keeps the default');
  assert.equal(gripPlace(byId('ukulele'), undefined, 'sections'), 'sections');
  assert.equal(gripPlace(byId('bass'), undefined, 'top'), 'off', 'bas: none by default');
  assert.equal(gripPlace(byId('bass5'), undefined, 'top'), 'off');
  assert.equal(gripPlace(byId('bass'), 'top', 'top'), 'top', 'an explicit Blad → Scherm choice wins');
  assert.equal(gripPlace(byId('bass'), 'sections', 'top'), 'sections');
  assert.equal(gripPlace(byId('guitar'), 'off', 'top'), 'off');
  assert.equal(gripPlace(byId('altosax'), 'top', 'top'), 'off', 'an instrument without grips never shows any');
  assert.equal(gripPlace(byId('vocals'), undefined, 'top'), 'off');
  assert.equal(gripPlace(undefined, undefined, 'top'), 'top', 'nothing known: the account\'s grips');
});

// M46 (A2 BC-16): a singer without a part is never read as the default guitar for line marks.
import { cueParts } from './instrumentfor.ts';
import { myVoices } from '../song/cues.ts';
test('line marks without a part in this song follow the band roles, not the default guitar', () => {
  const profile = { band: 'guitar', usual: ['zang'], account: 'guitar' };
  const who = instrumentFor(7, [], profile), mine = sheetParts(7, [], profile).mine;
  assert.deepEqual(mine, ['gitaar']);
  const voices = myVoices(cueParts(who, mine, profile));
  assert.ok(voices.has('lead') && voices.has('all'));
  // A singing role that is no vaste rol counts too.
  const loose = { band: 'guitar', roles: ['gitaar', 'zang'], account: 'guitar' };
  assert.ok(myVoices(cueParts(instrumentFor(7, [], loose), sheetParts(7, [], loose).mine, loose)).has('lead'));
  // Nothing known at all: no voice, and no guitar either.
  const none = instrumentFor(7, [], { account: 'guitar' });
  assert.equal(myVoices(cueParts(none, sheetParts(7, [], {}).mine, {})).size, 0);
});

test('a singer marked Backing in the Bezetting sings the 2e stem and samen (R2-13)', () => {
  const parts: PartLite[] = [{ label: 'Zang', instrument: 'zang', state: 'assigned', own_part: false, players: [{ id: 7 }] }];
  const who = instrumentFor(7, parts, {});
  assert.deepEqual(who.backing, ['Zang']);
  const v = myVoices(cueParts(who, [], {}), '', who.backing);
  assert.ok(v.has('2') && v.has('all') && !v.has('lead'));
});
