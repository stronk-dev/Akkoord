import test from 'node:test';
import assert from 'node:assert/strict';
import { practiceMix } from './practicemix.ts';
import { stemGains, type StemState } from './stems.ts';

function device() {
  const values=new Map<string,unknown>();
  return {
    values,
    load<T>(key:string,fallback:T):T { return (structuredClone(values.get(key)) ?? fallback) as T },
    store(key:string,value:unknown) { values.set(key,structuredClone(value)); return true },
    removeStored(key:string) { values.delete(key) },
  };
}
const speeds=[.5,.75,.8,1,1.25,1.5];

test('one mix across takes with isolated listeners, bands, songs and loose recordings',()=>{
  const db=device();
  const take=practiceMix(db,'1.2',3,45);
  take.choose('no-bass');
  take.rememberRate('recording',.75);
  const original=practiceMix(db,'1.2',3,44);
  assert.equal(original.preset(),'no-bass');
  assert.equal(original.preset('mix'),'no-bass','an old source shortcut cannot override a newer preset');
  assert.equal(original.rate('song',speeds),.75);
  original.choose('vocals');
  assert.equal(take.preset(),'vocals');
  for(const other of [practiceMix(db,'2.2',3,45),practiceMix(db,'1.1',3,45),practiceMix(db,'1.2',4,45),
    practiceMix(db,'1.2',0,3),practiceMix(db,'1.2'),practiceMix(db,'',3,45)]) {
    assert.equal(other.preset(),'all');
    assert.equal(other.rate('recording',speeds),1);
  }
  assert.deepEqual([...db.values.keys()],['akkoord.mix.1.2.3','akkoord.speed.1.2.3']);
});

test('set and stage start at normal speed and temporary changes leave practice alone',()=>{
  const db=device();
  const p=practiceMix(db,'1.2',3,45);
  p.rememberRate('song',.8);
  assert.equal(p.rate('song',[.75,1,1.25]),.75);
  for(const run of ['podium','setlist'] as const) {
    assert.equal(p.rate(run,speeds),1);
    p.rememberRate(run,.5);
    assert.equal(p.rate('recording',speeds),.8);
  }
});

test('read legacy keys once for this member and preserve independent song choices',()=>{
  const db=device();
  const old='akkoord.play.takepart';
  db.store(old,{'1.2.b3':'no-bass','1.2.b4':'no-drums','1.3.b3':'vocals'});
  db.store('akkoord.rec.parts.1.2.45','no-vocals');
  db.store('akkoord.rec.parts.1.2.46','no-rest');
  assert.equal(practiceMix(db,'1.2',3,45).preset(),'no-bass');
  assert.equal(db.values.has('akkoord.rec.parts.1.2.45'),false);
  assert.deepEqual(db.values.get(old),{'1.2.b4':'no-drums','1.3.b3':'vocals'});
  assert.equal(practiceMix(db,'1.2',0,46).preset(),'no-rest');
  assert.equal(practiceMix(db,'1.2',0,47).preset(),'all');
  db.store('akkoord.rec.parts.1.2.48','vocals');
  assert.equal(practiceMix(db,'1.2',3,48).preset(),'no-bass');
  db.store('akkoord.mix.1.2.3',{preset:'unknown'});
  db.store('akkoord.speed.1.2.3','75');
  const current=practiceMix(db,'1.2',3);
  assert.equal(current.preset(),'all');
  assert.equal(current.rate('song',speeds),1);
});

function mixer() {
  const stems:StemState[]=[0,1].map(i=>({label:'private '+i,mute:false,solo:false,vol:1}));
  return {stems,set(i:number,p:Partial<StemState>) { Object.assign(stems[i],p) }};
}
test('levels follow generated instruments and uploaded track identities without storing labels',()=>{
  const db=device(), main=practiceMix(db,'1.2',3,45);
  const original=mixer(),take=mixer(),stems=mixer(),reordered=mixer();
  main.choose('mix');
  main.bind(original,['bass','vocals']);
  original.set(1,{mute:true});
  original.set(0,{vol:.65});
  const next=practiceMix(db,'1.2',3,49);
  next.bind(take,['bass','vocals']);
  assert.deepEqual(stemGains(take.stems),[.65,0]);
  next.bind(stems,['track.4','track.5']);
  assert.deepEqual(stemGains(stems.stems),[1,1]);
  stems.set(1,{solo:true,vol:.8});
  next.bind(reordered,['track.5','track.4']);
  assert.deepEqual(stemGains(reordered.stems),[.8,0]);
  assert.equal(next.preset(),'mix');
  assert.ok(!JSON.stringify([...db.values.values()]).includes('private'));
});

test('first worklist visit starts at 80% without overwriting an explicit speed or changing ordinary listening',()=>{
  const db=device();
  const p=practiceMix(db,'1.2',3,45);
  assert.equal(p.rate('song',speeds,.8),.8);
  assert.equal(p.rate('song',speeds),1);
  assert.equal(db.values.size,0);
  p.rememberRate('song',1);
  assert.equal(p.rate('song',speeds,.8),1);
  p.rememberRate('song',.75);
  assert.equal(p.rate('song',speeds,.8),.75);
});
