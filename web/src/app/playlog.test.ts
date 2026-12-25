import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  rhythm, rhythms, monthsBetween, durationOf, songHistory, lastPlayed, staleSongs, playSummary, longAgo, mostPlayed, leastPlayed, neverLive,
  performanceText, changedTransitions, unplayed, playedProposal, gigsPerMonth, averageSet, repertoire, yearSummary, achievements, type Played,
} from './playlog.ts';
import { facts, transitions, fillTo, type SongFacts } from './sethints.ts';

const it = (song: number, title = 'S' + song, extra = {}) => ({ song, title, ...extra });
const log: Played[] = [
  { id: 1, day: '2026-03-14', kind: 'optreden', place: 'Café de Zon', note: '', setlist_name: 'Zon', rev: 1, items: [it(1, 'Oud'), it(2), it(3)] },
  { id: 2, day: '2026-05-02', kind: 'repetitie', place: 'Oefenruimte', note: '', rev: 1, items: [it(1), it(2)] },
  { id: 3, day: '2026-11-20', kind: 'optreden', place: 'Paradiso', note: '', rev: 1, items: [it(1, 'Nieuw'), it(2), it(1, 'Nieuw'), it(0, 'Superstition')] },
  { id: 4, day: '2025-06-01', kind: 'optreden', place: 'café de zon', note: '', rev: 1, items: [it(4)] },
];
const songs = [
  { id: 1, title: 'Nieuw', status: 'klaar' }, { id: 2, title: 'Twee', status: 'klaar' },
  { id: 3, title: 'Drie', status: 'oefenen' }, { id: 5, title: 'Vijf', status: 'klaar' }, { id: 6, title: 'Zes', status: 'uitzoeken' },
];

test('months between days count whole calendar months', () => {
  assert.equal(monthsBetween('2026-03-14', '2026-09-14'), 6);
  assert.equal(monthsBetween('2026-03-14', '2026-09-13'), 5);
  assert.equal(monthsBetween('2025-12-31', '2026-01-01'), 0);
});

test('song history counts entries, not repeats, and splits gig and rehearsal', () => {
  const h = songHistory(log, 1);
  assert.equal(h.gigs, 2);
  assert.equal(h.rehearsals, 1);
  assert.equal(h.last?.day, '2026-11-20');
  assert.deepEqual(h.occurrences.map(o => o.id), [3, 2, 1]);
  assert.equal(songHistory(log, 99).last, null);
  assert.equal(lastPlayed(log).get(2), '2026-11-20');
});

test('played details follow repeats while a segue needs the same two neighbours', () => {
  const first = it(1, 'Eerste', { version: 9, performance: { segue:'door', note:'Met orgel' } });
  const second = it(1, 'Tweede', { version: 8, performance: { note:'Strak' } });
  const rest = it(2);
  assert.deepEqual(unplayed([first,second,rest],[second,rest]), [first]);
  assert.deepEqual(unplayed([first,second],[first]), [second]);
  assert.deepEqual(changedTransitions([first,second,rest],[rest,first,second]), []);
  assert.deepEqual(changedTransitions([first,second,rest],[first,rest,second]), [first]);
  assert.deepEqual(changedTransitions([first,second,rest],[first]), [first]);
  assert.equal(performanceText(first,second), 'Door naar Tweede · Met orgel');
  const h = songHistory([{...log[0],items:[first,second]}],1);
  assert.deepEqual(h.last?.details,['1. Door naar Tweede · Met orgel','2. Strak']);
  assert.equal(h.gigs,1);
});

test('stale songs: long unplayed plus never-played Klaar, oldest first', () => {
  const s = staleSongs(songs, log, '2026-12-15', 6);
  assert.deepEqual(s.map(x => [x.song.id, x.last]), [[5, null], [3, '2026-03-14']]);
});

test('play summary: nights per song and the last day; long ago after the threshold', () => {
  const m = playSummary(log);
  // Song 1 twice at Paradiso counts as one night there; a los nummer (song 0) has no row.
  assert.deepEqual([...m].sort((a, b) => a[0] - b[0]), [[1, { n: 3, last: '2026-11-20' }], [2, { n: 3, last: '2026-11-20' }], [3, { n: 1, last: '2026-03-14' }], [4, { n: 1, last: '2025-06-01' }]]);
  assert.equal(longAgo('2026-09-15', '2026-12-15', 3), true);
  assert.equal(longAgo('2026-09-16', '2026-12-15', 3), false);
});

test('most, least and never played', () => {
  const m = mostPlayed(log);
  // Every time it was played counts (song 1 twice at Paradiso), and on how many nights.
  assert.deepEqual(m.map(c => [c.song, c.n, c.nights]), [[1, 4, 3], [2, 3, 3], [0, 1, 1], [3, 1, 1], [4, 1, 1]]);
  assert.equal(m[0].title, 'Nieuw', 'latest snapshot title');
  assert.deepEqual(mostPlayed(log, 10, 'optreden').map(c => [c.song, c.n]).slice(0, 2), [[1, 3], [2, 2]]);
  assert.deepEqual(leastPlayed(log, songs).map(c => c.song), [3, 2, 1], 'live: song 1 was played three times (twice at Paradiso)');
  assert.deepEqual(neverLive(songs, log).map(s => s.id), [5, 6]);
});

test('a los nummer (song 0) counts as a one-off by its title, case aside', () => {
  const l: Played[] = [...log, { id: 5, day: '2026-12-01', kind: 'repetitie', place: '', note: '', rev: 1, items: [it(0, 'superstition '), it(0, 'Valerie')] }];
  const m = mostPlayed(l, 10);
  assert.deepEqual(m.filter(c => !c.song).map(c => [c.title, c.n]), [['superstition ', 2], ['Valerie', 1]]);
  assert.equal(lastPlayed(l).has(0), false, 'no song id for a los nummer');
  assert.equal(yearSummary(l, 2026).songs, 5, 'Nieuw, Twee, Drie, Superstition, Valerie');
  assert.equal(neverLive(songs, l).length, 2);
});

test('gigs per month covers the last n months', () => {
  const g = gigsPerMonth(log, '2026-12-15', 12);
  assert.equal(g.length, 12);
  assert.equal(g[0].month, '2026-01');
  assert.equal(g.find(x => x.month === '2026-03')!.n, 1);
  assert.equal(g.find(x => x.month === '2026-05')!.n, 0, 'rehearsals are not gigs');
  assert.equal(gigsPerMonth([], '2026-02-01', 3)[0].month, '2025-12');
});

test('average set length uses only fully timed gigs for minutes', () => {
  const d = (id: number) => ({ 1: 180, 2: 240, 3: 0, 4: 300 } as Record<number, number>)[id] ?? 0;
  const a = averageSet(log, d);
  assert.equal(a.gigs, 3);
  assert.equal(a.songs, (3 + 4 + 1) / 3);
  assert.equal(a.minutes, 300 / 60, 'Paradiso had a los nummer (no Duur:), the first gig an untimed song');
  assert.equal(averageSet([], d).minutes, null);
});

test('repertoire tallies keys and chords per song', () => {
  const r = repertoire(['Key: Am\n[V]\nAm  C  Am\nla la\n', 'Key: G\n[V]\nG  C\nla\n', '[V]\nC\nla\n']);
  assert.deepEqual(r.keys, [{ name: 'Am', n: 1 }, { name: 'G', n: 1 }]);
  assert.equal(r.noKey, 1);
  assert.deepEqual(r.chords[0], { name: 'C', n: 3 });
  assert.equal(durationOf('Duur: 3:45\n'), 225);
  assert.equal(durationOf('Title: x\n'), 0);
});

test('year summary and achievements', () => {
  const y = yearSummary(log, 2026);
  assert.deepEqual([y.gigs, y.rehearsals, y.songs, y.plays, y.places, y.firstGig], [2, 1, 4, 9, 2, '2026-03-14']);
  assert.equal(y.top?.song, 1);
  assert.equal(yearSummary(log, 2030).top, null);
  const a = achievements(log, 12);
  assert.deepEqual(a.map(x => x.done), [true, false, false]);
  assert.equal(a[0].day, '2025-06-01');
  assert.equal(achievements([], 50)[2].done, true);
});

test('setlist transitions: retune, capo, tempo; a break resets', () => {
  const F: Record<number, SongFacts> = {
    1: facts('Tuning: standard\nCapo: 0\nTempo: 90\n'),
    2: facts('Stemming: Drop D\nTempo: 140\n'),
    3: facts('Tuning: Drop D\nCapo: 2\nBPM: 130\n'),
    4: facts('Tuning: Eb\n'),
  };
  const h = transitions([{ song: 1 }, { song: 2 }, { song: 3 }, { break: true }, { song: 4 }, { song: 1, capo: 3 }], id => F[id] ?? null);
  assert.deepEqual(h[0], []);
  assert.deepEqual(h[1], ['Omstemmen: standaard → Drop D (D A D G B E)', 'Tempo 90 → 140 BPM']);
  assert.deepEqual(h[2], ['Capo op 2']);
  assert.deepEqual(h[4], [], 'after a break');
  assert.deepEqual(h[5], ['Omstemmen: Halve toon omlaag (E♭) → standaard', 'Capo op 3']);
  assert.deepEqual(transitions([{ song: 3 }, { song: 3, capo: 0 }], id => F[id]), [[], ['Capo eraf']]);
});

test('fill to N minutes favours songs not played for a while', () => {
  const c = [
    { id: 1, title: 'A', status: 'klaar', duration: 200, last: '2026-11-01' },
    { id: 2, title: 'B', status: 'klaar', duration: 240, last: null },
    { id: 3, title: 'C', status: 'klaar', duration: 180, last: '2025-01-01' },
    { id: 4, title: 'D', status: 'oefenen', duration: 180, last: null },
    { id: 5, title: 'E', status: 'klaar', duration: 0, last: null },
    { id: 6, title: 'F', status: 'klaar', duration: 300, last: '2024-01-01' },
  ];
  assert.deepEqual(fillTo(c, new Set([6]), 600).map(x => x.id), [2, 3, 1]);
  assert.deepEqual(fillTo(c, new Set(), 300).map(x => x.id), [2]);
  assert.deepEqual(fillTo(c, new Set(), 30), []);
});

test('Vul aan takes the longest not played and leaves Achter de hand alone (M44, leader R2-11)', () => {
  const c = [
    { id: 1, title: 'A', status: 'klaar', duration: 200, last: '2026-11-01' },
    { id: 2, title: 'B', status: 'klaar', duration: 240, last: null },
    { id: 3, title: 'C', status: 'klaar', duration: 180, last: '2025-01-01' },
  ];
  // The evening's reserve (2) is never pulled onto the set; the rest goes longest ago first.
  assert.deepEqual(fillTo(c, new Set(), 400, new Set([2])).map(x => x.id), [3, 1]);
  assert.deepEqual(fillTo(c, new Set(), 240, new Set([2, 3])).map(x => x.id), [1]);
});

test('play rhythm reads the last eight evenings in order, counting repeats and same-day entries once', () => {
  const evenings = Array.from({length: 9}, (_,i) => ({
    ...log[1], id: i+1, day: '2026-03-0'+(i+1), items: [it([0,2,5,6].includes(i) ? 1 : 2)],
  }));
  const gig = {...log[0], day: evenings[5].day, items:[it(1),it(1)]};
  const source = [...evenings,gig].reverse();
  assert.deepEqual(rhythm(source, 1), [
    {kind:'rest',count:1}, {kind:'note'}, {kind:'rest',count:1}, {kind:'rest',count:1},
    {kind:'gig'}, {kind:'note'}, {kind:'rest',count:1}, {kind:'rest',count:1},
  ]);
  assert.equal(rhythms(source).get(2)?.some(b=>b.kind==='gig'), false);
  assert.deepEqual(rhythm(log,4), [{kind:'gig'}, {kind:'rest',count:3}]);
  assert.deepEqual(rhythm(source,77), [{kind:'rest',count:8}]);
  assert.deepEqual(rhythm(source,1,1), [{kind:'rest',count:1}]);
  assert.deepEqual(rhythm([],1), []);
});

test('the proposal of a night leaves out the songs skipped tonight (S55)', () => {
  const plan = [it(1, 'Opener'), it(2, 'Overslag'), it(3, 'Afsluiter'), it(2, 'Overslag')];
  assert.deepEqual(playedProposal(plan, [2]).map(p => p.title), ['Opener', 'Afsluiter']);
  assert.deepEqual(playedProposal(plan, []), plan);
  // Skipped but still under not played, so one tap adds it back.
  assert.deepEqual(unplayed(plan, playedProposal(plan, [2])).map(p => p.title), ['Overslag', 'Overslag']);
});
