import test from 'node:test';
import assert from 'node:assert/strict';
import { workOwners, staleWorkKeys, localOverlay, replaceLocal, changeFor, type PendingWork } from './workedits.ts';
import { assignedTo, datedRows, datedParts, sectionWork, plan, resolveEntry, visibleWork, reorderWork, type PracticeParts } from './workplan.ts';
const base={song:7,id:1,section:'Refrein',pos:1,note:'',created:300};
const bass={...base,id:2,part:'b',part_label:'Bas',instrument:'Bas',pos:2};
const second={...base,id:3,part:'v',part_label:'Tweede stem',instrument:'Zang',pos:3};

test('the section tile opens the same note for a named part or the member’s usual part',()=>{
  const roles=[{key:'b',label:'Bas',instrument:'Bas',players:[{id:1}]}];
  const items=[base,bass,second];
  assert.equal(sectionWork(items,7,'Refrein',roles,1),bass);
  assert.equal(sectionWork(items,7,'Refrein',roles,1,'v'),second);
  assert.equal(sectionWork(items,7,'Refrein',roles,1,''),base);
  assert.equal(sectionWork(items,7,'Refrein',roles,1,'no-match'),undefined);
  assert.equal(sectionWork(items,7,'Refrein',roles,2),base);
  assert.equal(sectionWork([second,bass],7,'Refrein',[],1),bass);
  assert.equal(sectionWork([{...base,done:1},{...base,change:'A>B'},{...base,song:8},
    {...base,section:'Brug'},{...base,section:''}],7,'Refrein',roles,1),undefined);
});

test('the tile reads a pending note and clearing it keeps the original item and stale check',()=>{
  const source={...bass,note:'Tellen'};
  const edit=changeFor([source],'PATCH','/2',{note:''},'edit')!;
  assert.deepEqual(edit,{action:'note',id:2,before_note:'Tellen',note:'',token:'edit'});
  const work=localOverlay([source],[{edit,local:-1,created:123}]);
  assert.deepEqual(sectionWork(work,7,'Refrein',[],1),bass);
});

test('a practice session preserves repeats and never advances a changed set entry',()=>{
  const gig={id:1,name:'Set',items:[{song:1,capo:4},{},{song:1,transpose:-2}]};
  const s=plan([base,bass,{...second,done:11}],gig);
  assert.equal(s.entries.length,4);
  assert.equal(resolveEntry(s.entries[1],[bass],gig)?.work?.id,2);
  assert.equal(resolveEntry(s.entries[1],[second],gig),null);
  assert.equal(resolveEntry(s.entries[2],[],gig)?.item?.capo,4);
  assert.equal(resolveEntry(s.entries[3],[],gig)?.item?.transpose,-2);
  assert.equal(resolveEntry(s.entries[3],[],{...gig,id:3}),null);
});
test('roles filter my own work, retaining custom labels after reassignment',()=>{
  const parts:PracticeParts=new Map([[7,[{key:'b',label:'Bas',instrument:'Bas',players:[{id:1}]}]]]);
  assert.ok(visibleWork(bass,parts,'mine',1));
  assert.ok(visibleWork(base,parts,'i:Bas',2));
  assert.ok(!visibleWork(second,parts,'mine',1));
  assert.ok(visibleWork(second,parts,'p:Tweede stem',1));
  assert.deepEqual(reorderWork([base,bass,second],[base,second],3,-1),[3,2,1]);
});
test('edits made before a server ID arrives survive reordering and completion',()=>{
  const queue:PendingWork[]=[];
  let list=[base];
  function queueEdit(method:string,path:string,body:any) {
    const edit=changeFor(list,method,path,body,'token')!;
    queue.push({local:-30,created:305,edit});
    list=localOverlay([base],queue);
  }
  queueEdit('POST','',{sheet:4,song:0,section:'',note:''});
  queueEdit('PATCH','/-30',{note:'bridge'});
  queueEdit('PUT','/order',{ids:[-30,1]});
  queueEdit('PATCH','/-30',{done:true});
  assert.equal(list[1].note,'bridge');
  assert.equal(list[1].done,305);
  assert.equal(list[1].pos,1);
  replaceLocal(queue,-30,42);
  assert.equal(queue[1].edit.id,42);
  assert.deepEqual(queue[2].edit.ids,[42,1]);
  assert.deepEqual(queue[2].edit.before_ids,[1,42]);
  assert.equal(queue[3].edit.id,42);
});

test('switches preserve queues and bookmarks but sign-out and access loss drop them',()=>{
  const jazz={slug:'jazz',id:10,member:1,tier:'lid'};
  const rock={slug:'rock',id:20,member:7,tier:'invaller'};
  for(const area of ['work','practise'] as const) {
    const prefix='akkoord.'+area+'.';
    const a=prefix+'jazz.10.1',b=prefix+'rock.20.7';
    const keys=[a,b,'akkoord.band'];
    for(const here of ['jazz.10.1','rock.20.7'])
      assert.deepEqual(staleWorkKeys(keys,area,workOwners([jazz,rock],here)),[]);
    assert.deepEqual(staleWorkKeys(keys,area,workOwners([jazz,{...rock,tier:'aanhang'}])),[b]);
    assert.deepEqual(staleWorkKeys(keys,area,workOwners([{...jazz,member:9},rock])),[a]);
    assert.deepEqual(staleWorkKeys(keys,area,undefined,'rock'),[b]);
    assert.deepEqual(staleWorkKeys(keys,area),[a,b]);
  }
});

test('volunteering does not preselect or claim a part on the work list',()=>{
  const offer={key:'b',label:'Bas',instrument:'bas',state:'assigned',players:[{id:1,offer:true},{id:2}]};
  assert.ok(!assignedTo(offer,1));
  assert.ok(assignedTo(offer,2));
  assert.ok(!assignedTo({...offer,state:'skip'},2));
  assert.ok(!visibleWork(bass,new Map([[7,[offer]]]),'mine',1));
  assert.equal(sectionWork([base,bass],7,'Refrein',[offer],1),base);
});

test('one rehearsal follows the ordered set and scopes, including both repeated parts',()=>{
  const role=(label:string,instrument:string)=>({key:label,label,instrument,state:'assigned',players:[{id:1},{id:2}]});
  const first={song:7,title:'Light',set:5,event:12,parts:[role('Bas','basgitaar')],set_rev:8};
  const singers={...first,version:21,version_name:'Duet',parts:[role('Tweede stem','tweede stem')]};
  const guitars={...first,song:9,parts:[role('Lead','lead gitaar'),role('Ritme','slaggitaar')]};
  const set={id:5,name:'Night',rev:8,items:[{song:7},{},{song:7,version:21,bpm:96},{song:9},{song:7,version:21,bpm:122}]};
  const roles=[guitars,singers,first,{...first,event:13,parts:[]}];
  const rows=datedRows(set,12,roles,1)!;
  const positions=(filter:string)=>rows.filter(r=>datedParts(r,filter).length).map(r=>r.position);
  assert.deepEqual(positions('i:bas'),[1]);
  assert.deepEqual(positions('i:zang'),[3,5]);
  assert.deepEqual(positions('p:Tweede stem'),[3,5]);
  assert.deepEqual(positions('i:gitaar'),[4]);
  assert.deepEqual(datedParts(rows[2],'p:Ritme').map(p=>p.label),['Ritme']);
  assert.equal(rows[3].item.bpm,122);
  assert.equal(rows[1].item.bpm,96);
  assert.equal(datedRows(set,12,roles,2)![1].mine.length,1);
  assert.ok(datedRows(set,12,roles,3)!.every(r=>!r.mine.length));
  assert.equal(datedRows(set,13,roles,1),null);
  assert.equal(datedRows({...set,rev:9},12,roles,1),null);
  assert.equal(datedRows(set,12,[first,guitars,{...singers,version_missing:true}],1),null);
});

test('a rehearsal without a set follows its programme, each item with its section (M23)',()=>{
  const role=(label:string,instrument:string)=>({key:label,label,instrument,state:'assigned',players:[{id:1}]});
  // The programme's roles come from the date alone: no set id, no set revision.
  const roles=[{song:7,title:'Light',event:12,parts:[role('Bas','basgitaar')]},{song:9,title:'Haven',event:12,parts:[]}];
  const prog={id:0,name:'',items:[{song:9,section:'Intro'},{song:7,section:'Refrein'},{song:7,section:'Brug'}]};
  const rows=datedRows(prog,12,roles,1)!;
  assert.deepEqual(rows.map(r=>[r.position,r.song,r.item.section]),[[1,9,'Intro'],[2,7,'Refrein'],[3,7,'Brug']]);
  assert.deepEqual(rows[1].mine.map(p=>p.label),['Bas']);
});
