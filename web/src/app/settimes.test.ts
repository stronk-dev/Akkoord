import test from 'node:test';
import assert from 'node:assert/strict';
import { plan, breakSeconds, clockAt, dayLines, clock, clockText, overCurfew, localClock, GUESS } from './settimes.ts';

const S = (title: string, seconds: number) => ({ song: true as const, title, seconds });
const B = (note?: string) => ({ song: false as const, note });

test('break minutes from the note', () => {
  assert.equal(breakSeconds('15 min'), 900);
  assert.equal(breakSeconds('Pauze 20 minuten'), 1200);
  assert.equal(breakSeconds("10'"), 600);
  assert.equal(breakSeconds('half uur'), 1800);
  assert.equal(breakSeconds('1 uur'), 3600);
  assert.equal(breakSeconds(''), 900);
  assert.equal(breakSeconds('25'), 1500);
});

test('sets and breaks from the setlist; unknown durations guessed and counted', () => {
  const p = plan([S('Een', 240), S('Twee', 180), B('15 min'), S('Drie', 300), S('Vier', 0)]);
  assert.deepEqual(p.sets.map(s => [s.n, s.at, s.dur, s.songs, s.guessed]), [[1, 0, 420, 2, 0], [2, 1320, 300 + GUESS, 2, 1]]);
  assert.deepEqual(p.breaks, [{ at: 420, dur: 900 }]);
  assert.deepEqual(p.items.map(i => i.at), [0, 240, 420, 1320, 1620]);
  assert.equal(p.total, 1320 + 300 + GUESS);
  // A gap between songs, not across a break.
  assert.deepEqual(plan([S('a', 60), S('b', 60), B('5 min'), S('c', 60)], 30).items.map(i => i.at), [0, 90, 150, 450]);
  // A trailing break is no break.
  assert.equal(plan([S('a', 60), B()]).breaks.length, 0);
});

test('clock times and the day sheet timeline', () => {
  assert.equal(clockAt('20:30', 2880), '21:18');
  assert.equal(clockAt('23:50', 1200), '00:10');
  const p = plan([S('Een', 1440), S('Twee', 1440), B('15 min'), S('Drie', 2400)]);
  assert.deepEqual(dayLines({ set_start: '22:15', set_end: '00:15', curfew: '01:00' }, null).map(l => [l.at, l.what]),
    [['22:15', 'Aanvang'], ['00:15', 'Einde afgesproken set'], ['01:00', 'Uiterlijk klaar']]);
  const lines = dayLines({ load_in: '17:30', soundcheck: '18:15', doors: '20:00', set_start: '20:30', curfew: '23:00' }, p);
  assert.deepEqual(lines.map(l => `${l.at} ${l.what}`), ['17:30 Laden', '18:15 Soundcheck', '20:00 Deuren open', '20:30 Set 1', '21:18 Pauze', '21:33 Set 2', '22:13 Einde', '23:00 Uiterlijk klaar']);
  assert.equal(lines[3].sub, '48 min, 2 liedjes');
  assert.equal(overCurfew('20:30', '23:00', p), (22 * 60 + 13 - 23 * 60) * 60);
  assert.equal(overCurfew('20:30', '00:30', p)! < 0, true); // past midnight
  // Past midnight sorts after the evening.
  assert.deepEqual(dayLines({ load_in: '22:00', set_start: '23:30' }, plan([S('x', 3600)])).map(l => l.at), ['22:00', '23:30', '00:30']);
});

test('the set clock: time to the break, over and under the plan', () => {
  const p = plan([S('Een', 240), S('Twee', 180), B('15 min'), S('Drie', 300)]);
  const t0 = 1_000_000;
  let c = clock(p, 0, t0, t0, t0);
  assert.equal(c.toBreak, 420); assert.equal(c.delta, 0);
  assert.equal(clockText(c), 'nog 7 min tot pauze · op schema');
  // Five minutes into song 1 (planned 4): one minute over.
  c = clock(p, 0, t0, t0 + 300_000, t0);
  assert.equal(c.toBreak, 180); assert.equal(c.delta, 60);
  assert.equal(clockText(c), 'nog 3 min tot pauze · 1 min uitloop');
  // Song 2 entered after 3 minutes: one minute ahead.
  c = clock(p, 1, t0 + 180_000, t0 + 180_000, t0);
  assert.equal(c.delta, -60);
  assert.equal(clockText(c), 'nog 3 min tot pauze · 1 min voor');
  // In the break.
  c = clock(p, 2, t0 + 420_000, t0 + 480_000, t0);
  assert.equal(c.breakLeft, 840);
  assert.equal(clockText(c), 'pauze: nog 14 min · op schema');
  // After the break: to the end.
  c = clock(p, 3, t0 + 1_320_000, t0 + 1_320_000, t0);
  assert.equal(clockText(c), 'nog 5 min tot het einde · op schema');
});

test('the gig\'s clock times in the reader\'s locale', () => {
  assert.equal(localClock('18:00', 'nl-NL'), '18:00');
  assert.equal(localClock('9:05', 'de-DE'), '09:05');
  assert.match(localClock('18:00', 'en-US'), /^06:00\s?PM$/i);
  assert.equal(localClock('', 'nl-NL'), '');
  assert.equal(localClock('25:00', 'nl-NL'), '');
});

test('a shared evening: the other band sorts into the timeline (E80)', () => {
  assert.deepEqual(dayLines({ load_in: '18:00', doors: '20:00', set_start: '21:30', curfew: '23:00' }, null, { name: 'Zoutwater', set: '20:30–21:15' }).map(l => [l.at, l.what, l.sub ?? '']),
    [['18:00', 'Laden', ''], ['20:00', 'Deuren open', ''], ['20:30', 'Zoutwater', '20:30–21:15'], ['21:30', 'Aanvang', ''], ['23:00', 'Uiterlijk klaar', '']]);
});

test('a song skipped tonight keeps its place but takes no time (E90)', () => {
  const p = plan([S('Een', 240), { ...S('Twee', 180), skip: true }, S('Drie', 300), S('Vier', 0)]);
  assert.equal(p.items.length, 4);
  assert.deepEqual(p.items.map(i => [i.at, i.dur]), [[0, 240], [240, 0], [240, 300], [540, GUESS]]);
  assert.deepEqual(p.sets.map(s => [s.songs, s.dur]), [[3, 540 + GUESS]]);
});
