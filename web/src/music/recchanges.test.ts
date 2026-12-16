import { test } from 'node:test';
import assert from 'node:assert/strict';
import { diff, review, audibleSpans, previewSpan, type Edit } from './recchanges.ts';

const orig: Edit={duration:30,chapters:[
  {id:'a',start:0,end:10,title:'A',song:1,version:3},
  {id:'b',start:10,end:20,title:'B'},
  {id:'c',start:20,end:30,title:'C'}
],skips:[],gain:0,norm:true};

test('inserting a cut, moving a shared edge and renaming produce exactly three reversible changes',()=>{
  const edited=structuredClone(orig);
  edited.skips=[{start:2,end:4}];
  edited.chapters[0].end=edited.chapters[1].start=12.4;
  edited.chapters[2].title='Outro';
  const changes=diff(orig,edited);
  assert.deepEqual(changes.map(c=>c.kind),['skip','edge','rename']);
  assert.equal(changes[1].delta,2.4);
  for(const [i,c] of changes.entries()){
    const keep=changes.filter((_,k)=>k!==i).map(x=>x.key);
    assert.deepEqual(diff(orig,c.restore()).map(x=>x.key),keep);
  }
  assert.equal(edited.chapters[0].end,12.4);
});
test('split and merge preserve later spans and rejoin markers',()=>{
  const a=structuredClone(orig), b=structuredClone(orig);
  a.chapters[0].marks=[{t:8,label:'x'}];
  b.chapters[0].end=6;
  b.chapters.splice(1,0,{id:'d',start:6,end:10,title:'D',marks:[{t:8,label:'x'}]});
  for(const [x,y,kind] of [[a,b,'split'],[b,a,'merged']] as const){
    const changes=diff(x,y);
    assert.deepEqual(changes.map(c=>c.kind),[kind]);
    assert.deepEqual(diff(x,changes[0].restore()),[]);
  }
});
test('link restores the exact version, each marker and level can be restored separately',()=>{
  const b=structuredClone(orig);
  b.chapters[0].version=4;
  b.chapters[1].gain=2;
  b.norm=false; b.gain=1.5;
  b.chapters[2].marks=[{t:23,label:'cue'},{t:27,label:'solo'}];
  const changes=diff(orig,b);
  assert.equal(changes.length,6);
  assert.equal(changes.find(c=>c.kind==='link')?.restore().chapters[0].version,3);
  assert.equal(changes.find(c=>c.kind==='marks')?.restore().chapters[2].marks?.[0].label,'solo');
  for(const c of changes)assert.equal(diff(orig,c.restore()).length,5);
});
test('removed and added chapters match by source position even if client ids change',()=>{
  const b=structuredClone(orig);
  b.chapters.splice(1,1);
  b.chapters[1].id='newid';
  assert.deepEqual(diff(orig,b).map(c=>c.kind),['removed']);
  assert.deepEqual(diff(b,orig).map(c=>c.kind),['added']);
});
test('a shifted skip that shares a boundary is one inverse, not two',()=>{
  const a=structuredClone(orig),b=structuredClone(orig);
  a.skips=[{start:10,end:14}];
  b.skips=[{start:12,end:14}];
  b.chapters[0].end=b.chapters[1].start=12;
  const changes=diff(a,b);
  assert.deepEqual(changes.map(c=>c.kind),['edge']);
  assert.deepEqual(changes[0].restore(),a);
});
test('a preview uses source time with three seconds of context and skips omitted',()=>{
  assert.deepEqual(previewSpan({kind:'skip',start:10,end:50},60),{start:7,end:53});
  const range=previewSpan({start:10,end:12},30);
  assert.deepEqual(range,{start:7,end:15});
  assert.deepEqual(audibleSpans(range,[{start:2,end:8},{start:10,end:12}]),[{start:8,end:10},{start:12,end:15}]);
});
test('repeated nudges collapse to one net shift attributed to the last editor',()=>{
  const versions=[10,10.1,10.3,10.6].map((t,k)=>{
    const edit=structuredClone(orig);
    edit.chapters[0].end=edit.chapters[1].start=t;
    return {rev:k+1,edit,author:k,name:String(k),at:100+k};
  });
  const changes=review(versions);
  assert.equal(changes.length,1);
  assert.equal(changes[0].delta,.6);
  assert.equal(changes[0].by.author,3);
});
