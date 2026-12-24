import test from 'node:test';
import assert from 'node:assert/strict';
import { dayLines } from './settimes.ts';
import { setPracticePath, setSongPath, cueLayout, afspraakPath, phaseOf, blocksFor, agendaTitle, sideBlocks, sideOrder } from './afspraakpure.ts';

test('the page opens on the phase of the date, or the one asked for', () => {
  assert.equal(phaseOf('2027-03-12', '2027-03-10'), 'voor');
  assert.equal(phaseOf('2027-03-12', '2027-03-12'), 'dag');
  assert.equal(phaseOf('2027-03-12', '2027-03-13'), 'erna');
  assert.equal(phaseOf('2027-03-12', '2027-03-13', 'voor'), 'voor');
  assert.equal(phaseOf('2027-03-12', '2027-03-10', 'onzin'), 'voor');
  assert.equal(phaseOf('2027-03-12', '2027-03-13', null), 'erna');
});

test('a set entry opens its exact chart, with the date only for a dated set', () => {
  assert.equal(setSongPath(2, 8), '/liedjes/2?versie=8');
  assert.equal(setSongPath(2, undefined, 5), '/liedjes/2');
  // A deleted pin (W69) opens the Bandversie with weg=, never as if nothing happened; a live pin wins.
  assert.equal(setSongPath(2, undefined, 5, 9, 8), '/liedjes/2?weg=8&set=5&event=9');
  assert.equal(setSongPath(2, 7, 5, 9, 8), '/liedjes/2?versie=7&set=5&event=9');
  assert.equal(setSongPath(2, 8, 5, 6), '/liedjes/2?versie=8&set=5&event=6');
  assert.equal(setSongPath(2, undefined, 5, 6), '/liedjes/2?set=5&event=6');
  assert.equal(setPracticePath(5), '/oefenen?voor=setlist:5');
  assert.equal(setPracticePath(5, 6), '/oefenen?voor=setlist:5&event=6');
});

test('one path per appointment, the phase optional', () => {
  assert.equal(afspraakPath(7), '/afspraak/7');
  assert.equal(afspraakPath(7, 'erna'), '/afspraak/7?fase=erna');
});

test('before a rehearsal: Kom je? first, then the programme and what we need', () => {
  assert.deepEqual(blocksFor('repetitie', 'voor'), ['kom', 'agenda', 'needs', 'set', 'overleg']);
  assert.deepEqual(blocksFor('optreden', 'voor'), ['klaar', 'kom', 'set', 'draaiboek', 'podium', 'crew', 'needs', 'overleg']);
});

test('on the day of a gig the Draaiboek comes first; a rehearsal keeps its agenda', () => {
  assert.equal(blocksFor('optreden', 'dag')[0], 'draaiboek');
  assert.equal(blocksFor('repetitie', 'dag')[0], 'agenda');
  assert.ok(blocksFor('repetitie', 'dag').includes('needs'));
  assert.ok(blocksFor('optreden', 'dag').includes('needs'));
  assert.ok(blocksFor('optreden', 'dag').includes('opnemen'));
});

test('on the day a rehearsal and a studio day show their set (W33); a gig keeps it in the Draaiboek with the set times', () => {
  for (const kind of ['repetitie', 'studio']) {
    const b = blocksFor(kind, 'dag');
    assert.ok(b.includes('set'), kind);
    assert.ok(b.indexOf('set') < b.indexOf('opnemen'), `${kind}: the set before Opnemen`);
  }
  assert.deepEqual(blocksFor('repetitie', 'dag').slice(0, 3), ['agenda', 'prik', 'set']);
  assert.ok(!blocksFor('optreden', 'dag').includes('set'));
  assert.ok(!blocksFor('repetitie', 'dag', 'geschrapt').includes('set'));
});

test('a rehearsal evening has the open date round (G21) under its agenda; a gig, a studio day and other phases do not', () => {
  assert.deepEqual(blocksFor('repetitie', 'dag').slice(0, 2), ['agenda', 'prik']);
  for (const [kind, phase] of [['optreden', 'dag'], ['studio', 'dag'], ['repetitie', 'voor'], ['repetitie', 'erna']] as const)
    assert.ok(!blocksFor(kind, phase).includes('prik'), `${kind} ${phase}`);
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

test('the kladblok is at the evening on the day and afterwards, never before or when cancelled', () => {
  for (const kind of ['repetitie', 'optreden', 'studio']) {
    assert.ok(blocksFor(kind, 'dag').includes('kladblok'));
    assert.deepEqual(blocksFor(kind, 'erna').filter(b => b === 'afronden' || b === 'kladblok'), ['afronden', 'kladblok'], 'right after Afronden');
    assert.ok(!blocksFor(kind, 'voor').includes('kladblok'));
    assert.ok(!blocksFor(kind, 'erna', 'geschrapt').includes('kladblok'));
  }
});

test('every phase ends with the thread', () => {
  for (const kind of ['repetitie', 'optreden']) for (const p of ['voor', 'dag', 'erna'] as const) assert.equal(blocksFor(kind, p).at(-1), 'overleg');
});

test('a cancelled appointment asks nothing', () => {
  assert.deepEqual(blocksFor('repetitie', 'voor', 'geschrapt'), ['overleg']);
  assert.deepEqual(blocksFor('optreden', 'erna', 'geschrapt'), ['takes', 'overleg']);
});

test('the agenda heading follows the phase', () => {
  assert.equal(agendaTitle('voor'), 'Repetitieplan');
  assert.match(agendaTitle('dag'), /nu bezig/);
});

test('a studio day is planned like a rehearsal and afterwards shows its mixes and stems (K27)', () => {
  assert.deepEqual(blocksFor('studio', 'voor'), ['kom', 'agenda', 'set', 'overleg']);
  const b = blocksFor('studio', 'erna');
  assert.deepEqual(b.slice(0, 3), ['strook', 'studio', 'takes']);
  assert.equal(b.filter(x => x === 'afronden').length, 1);
  assert.ok(!blocksFor('repetitie', 'erna').includes('studio'));
});

test('the Draaiboek drives ordinal marks, a wide set and the cursor across midnight', () => {
  const cues = dayLines({load_in:'18:30', soundcheck:'19:00', doors:'20:45', set_start:'21:00', curfew:'01:00'},null)
    .flatMap(row => row.cue ? [{...row,cue:row.cue}] : []);
  for (const width of [370,1120]) {
    const {marks, next, cursor, from, to} = cueLayout(cues,width,0,20*60+50,true);
    assert.deepEqual(marks.map(m=>m.cue), ['A','B','C','D','E']);
    assert.equal(next,3);
    assert.equal(marks[4].atMin,25*60);
    assert.ok(Math.abs((marks[1].x-marks[0].x)-(marks[2].x-marks[1].x)) < 0.001);
    assert.ok(cursor! > marks[2].x && cursor! < marks[3].x);
    assert.ok(from > marks[3].x && to < marks[4].x && to-from>=44);
    assert.equal(cueLayout(cues,width,-1,30,true).next,4);
    assert.equal(cueLayout(cues,width,-1,61,true).next,-1);
    const before = cueLayout(cues,width,5,0,true);
    assert.ok(before.marks[0].x > marks[0].x && before.to-before.from>=44);
  }
  assert.equal(cueLayout([],370,0,600,false).cursor,null);
  const tie = cueLayout([{cue:'B',at:'16:00',what:'Check'},{cue:'C',at:'16:00',what:'Deuren'}],370,0,960,false);
  assert.equal(tie.cursor,tie.marks[1].x);
});

test('at a desk the rehearsal day\'s side column asks Kom je? before the set (integ-90 on W33)', () => {
  const side = sideBlocks('repetitie'), dag = blocksFor('repetitie', 'dag');
  const o = sideOrder(dag, side);
  assert.ok(o.indexOf('kom') < o.indexOf('set'), o.join(' '));
  assert.ok(dag.indexOf('set') < dag.indexOf('kom'), 'the phone keeps the set first, under the agenda');
  assert.deepEqual(sideOrder(blocksFor('repetitie', 'voor'), side), blocksFor('repetitie', 'voor').filter(b => side.includes(b)));
  assert.deepEqual(sideOrder(blocksFor('optreden', 'dag'), sideBlocks('optreden')), blocksFor('optreden', 'dag').filter(b => sideBlocks('optreden').includes(b)));
});
