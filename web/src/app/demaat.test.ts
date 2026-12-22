import test from 'node:test';
import assert from 'node:assert/strict';
import { deMaat, maatRange } from './demaat.ts';

const today = '2026-12-30';
const o = { today, past:false, me:1, canPlan:true, asking:new Set(['2027-01-08 avond']) };
const date = { id:1, kind:'repetitie', day:today, start:'20:00', state:'bevestigd', part:'avond', place:'Hal' };
const plan = {
  members:[{ id:1, name:'Eva', roles:['bas'] }, { id:2, name:'Sem', roles:[] }], lineup:[{ role:'bas', member:1 }], // two lids: a band of one counts as covered (E95)
  now:Date.parse(today), stale_days:42,
  availability:[{ member:1, day:today, part:'avond', answer:'kan' as const, confirmed_at:Date.parse(today)/1000 }],
  events:[date,
    { ...date, id:2, kind:'optreden', setlist_name:'<Haven> & Markt', day:'2027-01-08', state:'optie' },
    { ...date, id:3, day:'2026-12-24', recorded:true },
    { ...date, id:4, state:'geschrapt', day:'2027-01-18' },
    { ...date, id:5, state:'voorstel', part:'middag', start:'14:00' },
  ],
};

test('Monday windows mirror across the year and DST change, 8 compact and 16 full bars', () => {
  assert.deepEqual(maatRange(today,false),{before:4,from:'2026-11-30',to:'2027-03-21'});
  assert.deepEqual(maatRange('2027-03-28',true),{before:12,from:'2026-12-28',to:'2027-04-18'});
  for (const past of [false,true]) {
    const html = deMaat(plan,{...o,past});
    const weeks = html.split('<li ').slice(1);
    assert.equal(weeks.length,16);
    const small = weeks.filter(s=>!s.includes('dmWide'));
    assert.equal(small.length,8);
    assert.match(small[past ? 6 : 2], /dmNow.*2026-12-28/);
  }
});

test('each slot links to the right appointment and reads out status and recorded nights', () => {
  const html = deMaat(plan,o);
  const links = html.match(/<a class="dmNote.*?<\/a>/gs)!;
  assert.equal(links.length,4);
  assert.match(links[0], /\/afspraak\/3\?fase=erna.*Met opname/);
  assert.match(links[1], /\/afspraak\/5.*14:00.*voorstel.*Mist: bas/);
  assert.match(links[2], /\/afspraak\/1.*20:00.*Compleet/);
  assert.match(links[2], /fill="var\(--st-kl\)"/);
  assert.match(links[3], /dmWait.*\/afspraak\/2.*optie.*Nog jouw antwoord/);
  assert.match(links[3], /<ellipse.*fill="none" stroke="var\(--st-missing\)"/);
  assert.match(links[3], /<b>&lt;Haven&gt; &amp; Markt<\/b>/);
  assert.ok(!html.includes('<Haven>'));
});

test('an empty week plans on Monday, never in the past or without the planning shortcut', () => {
  const html = deMaat({...plan,events:[]},o);
  assert.match(html,/dag=2026-12-30&amp;plannen=avond/);
  assert.match(html,/dag=2027-01-04&amp;plannen=avond/);
  assert.doesNotMatch(html,/dag=2026-12-21/);
  assert.doesNotMatch(deMaat(plan,{...o,canPlan:false}),/plannen=avond/);
  assert.match(deMaat({...plan,events:[plan.events[1]]},o),/Rust voor een optreden/);
});
