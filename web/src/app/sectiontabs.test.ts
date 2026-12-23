import { test } from 'node:test';
import assert from 'node:assert/strict';
import { tabKey, tabPath, type Section } from './sectiontabs.ts';
import type { Me } from './core.ts';

const lid: Me = { id: 8, account: 42, name: 'Remi', tier: 'lid', workspace:{ id: 7, name:'Zomerwind' } };

test('tab choices are isolated by account, membership, band and section, also without a band', () => {
  const keys = [lid, {...lid, id:3}, {...lid, account:19}, {...lid, workspace:{ id:8, name:'Zomerwind' }}]
    .map(me => tabKey(me, 'agenda'));
  assert.equal(new Set([...keys, tabKey(lid, 'ik')]).size, 5);
  assert.equal(tabKey(null, 'ik'), undefined);
  assert.equal(tabKey({...lid, account:undefined}, 'ik'), undefined);
  const none: Me = {...lid, tier:'geen', id:0, workspace:{ id:0, name:'' }};
  assert.ok(tabKey(none, 'ik'));
  assert.notEqual(tabKey(none, 'ik'), tabKey({...none, account:55}, 'ik'));
});

test('the mobile setlist tab never displaces the desktop Agenda or follows another role', () => {
  assert.equal(tabPath(lid, 'agenda', 'sets', true), '/setlijsten');
  assert.equal(tabPath(lid, 'agenda', 'sets', false), undefined);
  for (const phone of [false, true]) {
    assert.equal(tabPath(lid, 'agenda', 'maand', phone), '/planner');
    assert.equal(tabPath(lid, 'agenda', 'week', phone), '/planner/week');
    assert.equal(tabPath(lid, 'agenda', 'geweest', phone), '/agenda/geweest');
    assert.equal(tabPath(lid, 'agenda', 'komend', phone), undefined);
    for (const tier of ['aanhang', 'geen', 'oud-lid', 'wacht'] as const) {
      for (const tab of ['week', 'maand', 'geweest', 'sets']) assert.equal(tabPath({...lid,tier}, 'agenda', tab, phone), undefined);
    }
  }
});

test('lost access and non-navigation data do not reopen from the rail', () => {
  const visitor: Me = {...lid, tier:'aanhang'};
  const invaller: Me = {...lid, tier:'invaller'};
  assert.equal(tabPath(visitor,'scene','pleinen',false), undefined);
  assert.equal(tabPath({...visitor,musician:true},'scene','pleinen',false), '/scene/pleinen');
  assert.equal(tabPath(visitor,'scene','bands',false), undefined);
  assert.equal(tabPath(visitor,'opnames','whole',true), undefined);
  assert.equal(tabPath(lid,'opnames','whole',true), '/opnames?scope=whole');
  assert.equal(tabPath(lid,'oefenen','wissels',false), '/oefenen?tab=wissels');
  assert.equal(tabPath(invaller,'band','spullen',false), undefined);
  assert.equal(tabPath(invaller,'band','pot',false), '/band/geld');
  assert.equal(tabPath({...lid,tier:'geen'},'ik','muzikantkaart',true), undefined);
  assert.equal(tabPath(lid,'beheer','inrichten.video',false), undefined);
  const admin={...lid,admin:true};
  assert.equal(tabPath(admin,'beheer','inrichten.video',false), '/beheer?tab=inrichten&view=video');
  for (const area of ['ik','scene','agenda','band','beheer','opnames','oefenen'] as Section[]) {
    for (const v of ['__proto__','constructor','/ik/account','/geheim/x','../leden','maand?event=2','leden#links','inrichten.video.admin','mensen.accounts&q=ana','whole&q=x', ['sets'], 7, null])
      assert.equal(tabPath(admin,area,v,true), undefined);
  }
});
