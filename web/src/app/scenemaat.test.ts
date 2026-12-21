import test from 'node:test';
import assert from 'node:assert/strict';
import { sceneBars, sceneMusic, type Evening } from './scenemaat.ts';

const evening = (day: string, patch: Partial<Evening> = {}): Evening => ({
  title: 'Avond', hint: '', path: '/scene/1', day, kind: 'jam', ...patch,
});

test('two weeks across daylight saving time, skipping posts and dates outside the window', () => {
  const bars = sceneBars([evening('2026-03-26'), evening('2026-04-02'), evening('2026-04-09'),
    {title:'Post', path:'/scene/prikbord',hint:''}], '2026-03-26');
  assert.equal(bars.length, 14);
  assert.equal(bars[0].day,'2026-03-23');
  assert.equal(bars[7].day,'2026-03-30');
  assert.equal(bars.flatMap(b=>b.events).length,2);
  assert.equal(bars[13].day,'2026-04-05');
});

test('a busy day keeps my RSVP and my instrument match in view', () => {
  const day = '2026-12-29';
  const events = Array.from({length:20}, (_,i)=>evening(day, {spot:i===18,going:i===19}));
  const bar = sceneBars(events,day)[1];
  assert.equal(bar.events.length,3);
  assert.ok(bar.events[0].going && bar.events[1].spot);
  assert.equal(bar.more,17);
});

test('Sunday belongs to the old ISO year and the host has no invitation ring', () => {
  const day = '2027-01-03';
  const event = evening(day,{host:true,spot:true,going:true});
  const bars = sceneBars([evening(day), evening(day), evening(day), event],day);
  assert.equal(bars[0].day,'2026-12-28');
  assert.equal(bars[6].events[0].host,true);
  assert.equal(bars[7].day,'2027-01-04');
  const html = sceneMusic([event],day);
  assert.match(html,/open podium/);
  assert.match(html,/var\(--st-ink\)/);
  assert.doesNotMatch(html,/data-(spot|going)|<circle/);
});

test('empty weeks show rests and the event link carries the place without markup', () => {
  const day = '2026-10-25';
  assert.equal(sceneMusic([],day).match(/Geen avond/g)?.length,14);
  const html = sceneMusic([evening(day,{place:'<stad>', spot:true, title:'A & B'})], day);
  assert.match(html,/&lt;stad&gt;/);
  assert.match(html,/A &amp; B/);
  assert.match(html,/data-spot/);
});
