import { test } from 'node:test';
import assert from 'node:assert/strict';
import { destination, readPath } from './sessionroute.ts';

test('band destinations round-trip through a closed read vocabulary',()=>{
  for(const path of ['/agenda/geweest','/vandaag','/liedjes','/liedjes/3?versie=7','/setlijsten','/setlijsten/2','/planner',
    '/planner/2026-12?event=2','/afspraak/25','/afspraak/25?fase=erna','/grepen?collectie=3','/oefenen','/opnames',
    '/opnames/3?t=12.5','/opnames/sessie/n2026-12-17_avond_0?deel=kosten','/opnames/sessie/n2026-12-17_avond_0','/opnames/album/n2026-12-17_avond_9',
    '/band','/band/leden','/band/podiumplan','/band/pot','/scene','/scene/2','/scene/prikbord',
    '/scene/prikbord/1','/scene/muzikanten','/scene/bands','/scene/bands/6','/over','/afspraken','/nieuw']){
    const u=new URL(path,'https://example.invalid');
    const d=destination(u.pathname,u.search);
    assert.ok(d,path);
    assert.equal(readPath(d),path);
  }
  assert.equal(readPath(destination('/opnames/sessie/n2026-12-17_avond_0','?rec=3&t=5')!),'/opnames/3?t=5');
  assert.equal(readPath(destination('/opnames/sessie/n2026-12-17_avond_9','?deel=notities')!),'/afspraak/9?fase=erna');
  assert.equal(readPath(destination('/repetitie/9','?deel=secret')!),'/afspraak/9');
  assert.equal(readPath(destination('/repetitie/9','?deel=kosten')!),'/afspraak/9?fase=erna');
  assert.equal(readPath(destination('/liedjes/1','?invite=secret&sectie=Secret')!),'/liedjes/1');
  assert.equal(readPath(destination('/band/podium','')!),'/band/podiumplan');
  for(const key of ['afronden','gespeeld']){
    assert.equal(readPath(destination('/opnames/sessie/n2026-12-17_avond_9','?deel='+key)!),'/afspraak/9?fase=erna#afronden');
    assert.equal(readPath(destination('/opnames/sessie/n2026-12-17_avond_0','?deel='+key)!),'/opnames/sessie/n2026-12-17_avond_0?deel=afronden');
  }
  // The old Sessies page and Opnames' Momenten tab are Agenda → Geweest: an old leader's cue lands there too.
  assert.equal(readPath(destination('/sessies','')!),'/agenda/geweest');
  assert.equal(readPath(destination('/opnames','?tab=momenten')!),'/agenda/geweest');
});
test('private detours, input forms, action links and open-ended routes stay local',()=>{
  for(const path of ['/ik','/ik/agenda','/band/instellingen','/overleg','/overleg/9','/beheer',
    '/afscheid','/aanvragen','/agenda','/opnames/1/bewerken','/opnames?microfoon=1',
    '/opnames?dag=2026-12-17','/opnames?nieuw=home','/liedjes/3?bronnen=1','/setlijsten/1?delen=1',
    '/scene/prikbord/mijn','/scene/prikbord/zoekopdrachten','/scene/prikbord/5/bewerken',
    '/i/secret','/unknown','/constructor']){
    const u=new URL(path,'https://example.invalid');
    assert.equal(destination(u.pathname,u.search),undefined,path);
  }
});
