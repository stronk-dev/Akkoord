import test from 'node:test';
import assert from 'node:assert/strict';
import {switchPath} from './bandswitch.ts';

test('a calendar date travels, the old appointment and its actions do not',()=>{
  assert.equal(switchPath('/planner/2028-02','?dag=2028-02-29&event=43&antwoord=avond&plannen=avond'),'/planner/2028-02?dag=2028-02-29');
  for(const date of ['2028-02-30','2028-01-03','bad'])assert.equal(switchPath('/planner/2028-02','?dag='+date),'/planner/2028-02');
  assert.equal(switchPath('/planner','?event=2'),'/planner');
  assert.equal(switchPath('/planner/2028-13',''),'/vandaag');
});
test('menu switching keeps stable tabs and respects the destination role',()=>{
  for(const p of ['/liedjes','/opnames','/ik/agenda','/band/leden','/setlijsten','/scene/pleinen','/agenda/geweest','/overleg'])
    assert.equal(switchPath(p+'/','?event=42&edit=1','lid'),p);
  assert.equal(switchPath('/planner/2027-04','','invaller'),'/planner/2027-04');
  assert.equal(switchPath('/agenda','','aanhang'),'/agenda');
  assert.equal(switchPath('/opnames','','aanhang'),'/opnames');
  assert.equal(switchPath('/scene/pleinen','','aanhang',true),'/scene/pleinen');
  assert.equal(switchPath('/scene/pleinen','','aanhang',false),'/vandaag');
  assert.equal(switchPath('/scene/prikbord','','oud-lid'),'/scene/prikbord');
  for(const tier of ['aanhang','oud-lid','wacht'] as const)assert.equal(switchPath('/planner/2027-04','',tier),'/vandaag');
});
test('band objects, bearer links and unknown pages fall back to Vandaag',()=>{
  for(const p of ['/liedjes/4','/overleg/9','/setlijsten/2','/opnames/13','/afspraak/8','/scene/plein/7','/i/secret','/not-found','//other/site'])
    assert.equal(switchPath(p,'?event=13'),'/vandaag');
});
test('Geld, Hulp and Beheer stay where they are on a switch',()=>{
  for(const p of ['/band/geld','/band/pot','/ik/geld','/ik/wiebetaaldwat','/hulp','/beheer'])
    assert.equal(switchPath(p,'','lid'),p);
  assert.equal(switchPath('/ik/geld','','aanhang'),'/ik/geld');
  assert.equal(switchPath('/hulp','','wacht'),'/hulp');
  assert.equal(switchPath('/band/geld','','aanhang'),'/vandaag');
  assert.equal(switchPath('/band/geld','','invaller',false,true),'/vandaag'); // a coach sees no money
  assert.equal(switchPath('/band/geld','','invaller'),'/band/geld');
});
