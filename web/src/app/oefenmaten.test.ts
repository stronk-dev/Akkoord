import { test } from 'node:test';
import assert from 'node:assert/strict';
import { practiceBars, practiceStaff } from './oefenmaten.ts';

const tick = (date: string) => ({ done: Date.parse(date) / 1000 });

test('Monday bars include the current week, even on a Sunday in the new year', () => {
  const full = practiceBars([], '2027-01-03', '2027-01-04', 5);
  assert.deepEqual(full.bars.map(w => w[0].day), ['2026-11-30', '2026-12-07', '2026-12-14', '2026-12-21', '2026-12-28']);
  assert.ok(full.bars.every(w => w.length === 7));
  assert.ok(full.bars.at(-1)![6].today);
  assert.ok(full.bars.flat().every(d => !d.ticks && !d.future && !d.gig));
  assert.equal(full.gig, '2027-01-04');
  assert.deepEqual(practiceBars([], '2027-01-03', undefined, 3).bars, full.bars.slice(-3));
});

test('local dates across a clock change, reopened items, visible totals and a three-head limit', () => {
  const work = [
    tick('2026-03-15T23:59'), tick('2026-03-16T00:01'), {},
    tick('2026-03-28T23:59'), tick('2026-03-29T00:01'), tick('2026-03-29T03:01'),
    tick('2026-03-29T12:00'), tick('2026-03-29T23:59'), tick('2026-03-31T12:00'),
  ];
  const m = practiceBars(work, '2026-03-30', '2026-04-03', 3);
  assert.deepEqual(m.bars.flat().filter(d => d.ticks).map(d => [d.day, d.ticks, d.heads]), [
    ['2026-03-16', 1, 1], ['2026-03-28', 1, 1], ['2026-03-29', 4, 3],
  ]);
  assert.equal(m.played, 3);
  assert.equal(m.count, 6);
  assert.equal(m.bars[2].filter(d => d.future).length, 6);
  assert.deepEqual(m.bars.flat().filter(d => d.gig).map(d => d.day), ['2026-04-03']);
  const html = practiceStaff(work, '2026-03-30', '2026-04-03', 3, 'Start sessie');
  assert.match(html, /role="img" aria-label="Oefenmaten van 3 weken\. Op 3 dagen geoefend, 6 keer afgevinkt/);
  assert.match(html, /data-om-log="2026-03-29" aria-label="[^"]*4 keer afgevinkt/);
  assert.match(html, /data-om-gig aria-label="Optreden [^"]*Bekijk voorbereiding/);
});

test('the longer Sunday at the end of summer time is still one beat', () => {
  const {bars,played,count} = practiceBars([tick('2026-10-25T00:01'), tick('2026-10-25T23:59')], '2026-10-26', undefined, 3);
  assert.deepEqual([played, count, bars[1][6].ticks, bars[2][0].day], [1, 2, 2, '2026-10-26']);
});

test('today has separate destinations for a session, its ticks and a gig', () => {
  const today = '2026-12-21';
  for (const gig of [today, '2027-01-30']) {
    const html = practiceStaff([tick(today+'T11:00')], today, gig, 5, 'Verder met je sessie');
    assert.match(html, /class="omTarget upper" data-om-start aria-label="Vandaag · Verder met je sessie"/);
    assert.match(html, /class="omTarget lower" data-om-log="2026-12-21"/);
    assert.match(html, /<header>.*data-om-gig.*Optreden.*<\/header>/);
    assert.equal(html.match(/data-om-gig/g)?.length, 1);
  }
  const empty = practiceStaff([], today, '2026-12-20', 3, '');
  assert.match(empty, /aria-current="date"/);
  assert.match(empty, /class="st-now"/);
  assert.doesNotMatch(empty, /<button|gemist|reeks/i);
});
