import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Answer } from './quorum.ts';
import { staffKind } from './roleicon.ts';
import { groupByMember, lineupScore, type ScorePlan, resolveLineup, lineupCoverage, expectedIds, cleanSlots, sameLineup, autoLineup, lineupLine, meets, dayAfter, normRole, wordOf, addRole, playersFor, usualFor, type RoleWord, type LMember, type Slot } from './lineuppure.ts';

// De Wolven (fictional): Noor zang, Bram bas, Jules drums, Sanne gitaar; Vera an invaller on bass.
const band: LMember[] = [
  { id: 1, name: 'Noor', roles: ['zang', 'toetsen'] },
  { id: 2, name: 'Bram', roles: ['bas'] },
  { id: 3, name: 'Jules', roles: ['drums'] },
  { id: 4, name: 'Sanne', roles: ['gitaar'] },
  { id: 5, name: 'Vera', roles: ['basgitaar'], tier: 'invaller' },
];
const lineup: Slot[] = [{ role: 'zang', member: 1 }, { role: 'bas', member: 2 }, { role: 'drums', member: 3 }, { role: 'gitaar', member: 4 }];
const ans = (m: Record<number, Answer>) => (id: number) => m[id];
const states = (r: ReturnType<typeof resolveLineup>) => r.slots.map(s => s.state);

test('every part played is Compleet', () => {
  const r = resolveLineup(lineup, band, ans({ 1: 'kan', 2: 'kan', 3: 'kan', 4: 'kan' }));
  assert.deepEqual(states(r), ['speelt', 'speelt', 'speelt', 'speelt']);
  assert.equal(r.complete, true);
});

test('kan niet makes that part open; no answer waits; misschien is half', () => {
  const r = resolveLineup(lineup, band, ans({ 1: 'misschien', 2: 'niet', 4: 'kan' }));
  assert.deepEqual(states(r), ['misschien', 'open', 'wacht', 'speelt']);
  assert.equal(r.complete, false);
  assert.deepEqual(r.missing, ['zang', 'bas', 'drums']);
  assert.deepEqual(r.maybeCovers, ['zang']);
});

test('an invaller of the band who can takes over a part they play', () => {
  const r = resolveLineup(lineup, band, ans({ 1: 'kan', 2: 'niet', 3: 'kan', 4: 'kan', 5: 'kan' }));
  assert.equal(r.slots[1].state, 'over');
  assert.equal(r.slots[1].by, 5);
  assert.equal(r.complete, true);
});

test('a substitute found through Invaller zoeken fills one part of their instrument', () => {
  const r = resolveLineup(lineup, band, ans({ 1: 'kan', 2: 'niet', 3: 'kan', 4: 'kan' }), ['basgitaar']);
  assert.equal(r.slots[1].state, 'invaller');
  assert.equal(r.slots[1].sub, 'basgitaar');
  assert.equal(r.complete, true);
  const two = resolveLineup([{ role: 'gitaar' }, { role: 'gitaar' }], band, ans({}), ['gitaar']);
  assert.deepEqual(states(two), ['invaller', 'open']);
});

test('a filled part knows which substitute fills it, for the name next to it (A2 BC-19)', () => {
  const r = resolveLineup([{ role: 'drums' }, { role: 'basgitaar' }], band, ans({}), ['basgitaar', 'drums']);
  assert.deepEqual(r.slots.map(x => [x.sub, x.subAt]), [['drums', 1], ['basgitaar', 0]]);
});

test('a date that leaves a part out can be Compleet without it (an acoustic set without drums)', () => {
  const acoustic = lineup.filter(s => s.role !== 'drums');
  assert.equal(resolveLineup(acoustic, band, ans({ 1: 'kan', 2: 'kan', 4: 'kan', 3: 'niet' })).complete, true);
});

test('a guitarist does not cover the bass; a player who left leaves the part open', () => {
  assert.equal(resolveLineup(lineup, band, ans({ 1: 'kan', 2: 'niet', 3: 'kan', 4: 'kan' })).slots[1].state, 'open');
  const gone = resolveLineup([{ role: 'bas', member: 9 }], band, ans({}));
  assert.equal(gone.slots[0].state, 'open');
  assert.equal(resolveLineup([], band, ans({ 1: 'kan' })).complete, false, 'an empty line-up is never complete');
});

test('the date waits for every lid and the invallers its line-up names', () => {
  assert.deepEqual([...expectedIds(band, lineup)], [1, 2, 3, 4]);
  assert.deepEqual([...expectedIds(band, [...lineup, { role: 'bas', member: 5 }])], [1, 2, 3, 4, 5]);
  assert.deepEqual([...expectedIds(band, lineup, [5])], [1, 2, 3, 4, 5], 'asked otherwise (a leerlijst for the date)');
  const c = lineupCoverage(band, ans({ 1: 'kan' }), lineup);
  assert.equal(c.total, 4, 'Vera, not asked and silent, is not counted');
  assert.equal(c.open, 3);
  const v = lineupCoverage(band, ans({ 1: 'kan', 5: 'kan' }), lineup);
  assert.equal(v.total, 5, 'her answer still counts');
});

test('a part without a role says who plays it', () => {
  const c = lineupCoverage(band, ans({}), [{ role: '', member: 1 }]);
  assert.deepEqual(c.missing, ['Noor']);
});

test('editing helpers', () => {
  assert.deepEqual(cleanSlots([{ role: ' bas ', member: 2 }, { role: '' }, { role: 'drums', member: 0 }]), [{ role: 'bas', member: 2 }, { role: 'drums' }]);
  assert.equal(sameLineup([{ role: 'Bas', member: 2 }], [{ role: 'bas', member: 2 }]), true);
  assert.equal(sameLineup([{ role: 'bas', member: 2 }], [{ role: 'bas' }]), false);
  assert.deepEqual(autoLineup(band), [{ role: 'toetsen', member: 1 }, { role: 'zang', member: 1 }, { role: 'bas', member: 2 }, { role: 'drums', member: 3 }, { role: 'gitaar', member: 4 }]);
  assert.equal(lineupLine([{ role: 'zang', member: 1 }, { role: 'drums' }], band), 'zang Noor · drums open');
  assert.equal(meets('bas', 'basgitaar'), true);
  assert.equal(meets('gitaar', 'basgitaar'), false);
});

test('an invaller for one date keeps access through the day after it (K47 step 3)', () => {
  assert.equal(dayAfter('2030-07-12'), '2030-07-13');
  assert.equal(dayAfter('2030-12-31'), '2031-01-01');
  assert.equal(dayAfter('2032-02-28'), '2032-02-29');
  assert.equal(dayAfter('2030-03-30'), '2030-03-31'); // across the clock change
});

// J49: a part is chosen from the band's roles; "Andere rol…" adds a normalised one.
test('the role vocabulary: normalising, matching and who plays a part', () => {
  assert.equal(normRole('  Zanger '), 'zang');
  assert.equal(normRole('BASSIST'), 'bas');
  assert.equal(normRole('Bas  Gitaar'), 'bas');
  assert.equal(normRole('Slide   Gitaar'), 'slide gitaar');
  assert.equal(normRole('contrabas'), 'contrabas');
  const vocab: RoleWord[] = [
    { role: 'zang', usual: [1], plays: [1, 2], source: 'leden' },
    { role: 'bas', usual: [2], plays: [2], source: 'leden' },
    { role: 'trompet', usual: [], plays: [], songs: 2, source: 'liedjes' },
  ];
  assert.equal(wordOf('Zangeres', vocab)?.role, 'zang');
  assert.equal(wordOf('Leadgitaar', vocab), undefined, 'a role typed before stays itself');
  assert.deepEqual(addRole('Basgitaar', vocab), { role: 'bas', added: false }, 'the band already has it');
  assert.deepEqual(addRole('  Slide Gitaar ', vocab), { role: 'slide gitaar', added: true });
  assert.equal(vocab.at(-1)?.source, 'nieuw');
  assert.deepEqual(addRole('   ', vocab), { role: '', added: false });
  const players = [
    { id: 1, name: 'Noor', roles: ['gitaar', 'zang'], usual: ['gitaar', 'zang'] },
    { id: 2, name: 'Bram', roles: ['bas', 'zang'], usual: ['bas'] },
    { id: 3, name: 'Jules', roles: ['drums'], usual: ['drums'] },
    { id: 5, name: 'Vera', roles: ['basgitaar'], tier: 'invaller' },
  ];
  const z = playersFor('zang', vocab, players);
  assert.deepEqual(z.plays.map(p => p.name), ['Noor', 'Bram'], 'Noor sings usually, Bram sometimes');
  assert.deepEqual(z.others.map(p => p.name), ['Jules', 'Vera']);
  assert.deepEqual(playersFor('bas', vocab, players).plays.map(p => p.name), ['Bram', 'Vera'], 'basgitaar plays bas');
  assert.equal(usualFor('zang', vocab, players[1]), false);
  assert.equal(usualFor('gitaar', vocab, players[0]), true, 'from the player when the vocabulary has no word');
  assert.deepEqual(playersFor('', vocab, players).plays, []);
});

test('the score skips cancelled dates, omitted parts and stale answers when counting repeated gaps', () => {
  const events = [7,6,5,4,3,2,1].map(id=>({id,day:`2026-12-0${id}`,part:'avond',state:id===3?'geschrapt':'bevestigd'}));
  const p: ScorePlan = {members:band, lineup, events, now:10*86400000, stale_days:5,
    availability:[2,4,5,6].map(id=>({member:3,day:`2026-12-0${id}`,part:'avond',answer:id===5?'kan':'niet',confirmed_at:1,weekly:true}))};
  p.events.find(e=>e.id===4)!.lineup = lineup.filter(s=>s.role!=='drums');
  const {bars,gaps} = lineupScore(p,'2026-12-02');
  assert.deepEqual(bars.map(b=>b.event.id),[2,4,5,6]);
  assert.deepEqual(bars.map(b=>b.cells[2]?.state),['open',undefined,'misschien','open']);
  assert.deepEqual(gaps,[{slot:lineup[2],count:2}]);
  // M22: the same old kan given for the date itself keeps counting.
  p.availability.forEach(a=>a.weekly=false);
  assert.equal(lineupScore(p,'2026-12-02').bars[2].cells[2]?.state,'speelt');
  p.availability.forEach(a=>a.weekly=true);
  p.events.find(e=>e.id===6)!.subs = ['drums'];
  assert.deepEqual(lineupScore(p,'2026-12-02').gaps,[]);
});

test('same-role players keep their own rows if one sits out', () => {
  const {bars} = lineupScore({members:band, lineup:[{role:'bas',member:2},{role:'bas',member:5}],
    events:[{id:1,day:'2026-12-24',part:'avond',state:'bevestigd',lineup:[{role:'basgitaar',member:5}]}],
    availability:[], now:0, stale_days:30},'2026-12-23');
  assert.deepEqual(bars[0].cells.map(s=>s?.member),[undefined,5]);
  assert.deepEqual(['Drums','percussie','piano','toetsen','gitaar','onbekend'].map(staffKind),['one','one','grand','grand','five','five']);
});

test('one person with two roles has one absence and backing does not create another gap',()=>{
  const slots=[{member:1,role:'zang',own_part:true},{member:2,role:'tweede stem',own_part:false},{member:2,role:'bas',lead:true}];
  const groups=groupByMember([...slots,{role:'drums'}]);
  assert.deepEqual(groups.map(p=>p.member),[1,2,0]);
  assert.equal(groups[1].slots[0].role,'bas');
  const absent=ans({1:'kan',2:'niet'});
  const c=lineupCoverage(band,absent,slots);
  assert.deepEqual(c.missing,['bas']);
  assert.deepEqual(c.absent.map(p=>p.id),[2]);
  assert.ok(resolveLineup(slots,band,absent,['bas']).complete);
  slots[1].own_part=true;
  const full=lineupCoverage(band,absent,slots);
  assert.deepEqual(full.missing,['tweede stem','bas']);
  assert.deepEqual(full.absent.map(p=>p.id),[2]);
});

test('a seat without an account counts once answered for; until then it is "nog niet binnen" (A2 M39)', () => {
  const withSeat: LMember[] = [...band, { id: 6, name: 'Henk', roles: ['toetsen'], seat: true }];
  const none = lineupCoverage(withSeat, ans({ 1: 'kan', 2: 'kan' }), []);
  assert.equal(none.notIn, 1);
  assert.ok(!none.by.geen.some(m => m.id === 6), 'not an open answer the band waits for');
  const via = lineupCoverage(withSeat, ans({ 1: 'kan', 2: 'kan', 6: 'kan' }), []);
  assert.equal(via.notIn, 0);
  assert.ok(via.by.kan.some(m => m.id === 6), 'answered for: counts');
});
