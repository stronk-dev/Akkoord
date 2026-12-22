import test from 'node:test';
import assert from 'node:assert/strict';
import { replayWork, type PendingWork, type SyncReply, type WorkEdit } from './workedits.ts';

// The offline werklijst queue replays in order. A song (or a sheet of shapes)
// that left the band meanwhile answers 404 without band:false: that edit can
// never succeed, so it is dropped with the edits that depend on it, the rest
// still replays, and the member is told once.
const op=(local:number,edit:Partial<WorkEdit>&{action:WorkEdit['action']}):PendingWork=>
  ({local,created:100,edit:{token:'t'+Math.abs(local)+edit.action,...edit}});

function server(replies:Record<string,SyncReply>) {
  const sent:WorkEdit[]=[];
  let next=50;
  const send=async(e:WorkEdit):Promise<SyncReply>=>{
    sent.push(structuredClone(e));
    if(replies[e.token])return replies[e.token];
    return {ok:true,status:200,j:{item:e.action==='add'?{id:next++,song:e.source?.song??0}:{id:e.id}}};
  };
  return {sent,send};
}
const gone:SyncReply={ok:false,status:404,j:{error:'not found'}};

test('a 404 for an item drops that edit and its dependants, keeps the rest in order and reports it once',async()=>{
  const q=[
    op(-1,{action:'add',source:{song:7,sheet:0,section:''},note:''}),
    op(-2,{action:'add',source:{song:9,sheet:0,section:''},note:''}),   // song 9 left the band
    op(-3,{action:'note',id:-2,note:'bridge',before_note:''}),         // depends on the gone add
    op(-4,{action:'tick',id:-2,done:true,before_done:false}),          // so does this
    op(-5,{action:'order',ids:[-2,-1,3],before_ids:[3,-1,-2]}),
    op(-6,{action:'add',source:{song:0,sheet:4,section:''},note:''}),  // a sheet that is gone
    op(-7,{action:'tick',id:3,done:true,before_done:false}),
  ];
  const {sent,send}=server({[q[1].edit.token]:gone,[q[5].edit.token]:gone});
  let saves=0;
  const r=await replayWork(q,send,()=>true,()=>{saves++;return true});
  assert.equal(r.stop,'done');
  assert.equal(q.length,0);
  assert.deepEqual(sent.map(e=>e.token),['t1add','t2add','t5order','t6add','t7tick']);
  assert.deepEqual(sent[2].ids,[50,3]);
  assert.deepEqual(sent[2].before_ids,[3,50]);
  assert.deepEqual(r.gone.map(g=>g.kind),['song','sheet']);
  assert.deepEqual(r.gone.map(g=>g.token),['t2add','t6add']);
  assert.ok(saves>=5);
});

test('other refusals keep their meaning',async()=>{
  const q=()=>[op(-1,{action:'tick',id:3,done:true,before_done:false}),op(-2,{action:'tick',id:4,done:true,before_done:false})];
  for(const [reply,stop,left] of [
    [{ok:false,status:409,j:{error:'work changed'}},'conflict',2],
    [{ok:false,status:0},'retry',2],
    [{ok:false,status:503},'retry',2],
    [{ok:false,status:404,j:{error:'not a member of this band',band:false}},'forget',2],
    [{ok:false,status:403,j:{}},'forget',2],
  ] as [SyncReply,string,number][]) {
    const list=q();
    const {send}=server({[list[0].edit.token]:reply});
    const r=await replayWork(list,send,()=>true,()=>true);
    assert.equal(r.stop,stop,String(reply.status));
    assert.equal(list.length,left);
    assert.deepEqual(r.gone,[]);
  }
});

test('a full store stops the replay after a gone edit too',async()=>{
  const list=[op(-1,{action:'add',source:{song:9,sheet:0,section:''},note:''}),op(-2,{action:'tick',id:3,done:true,before_done:false})];
  const {sent,send}=server({[list[0].edit.token]:gone});
  const r=await replayWork(list,send,()=>true,()=>false);
  assert.equal(r.stop,'full');
  assert.equal(sent.length,1);
  assert.equal(r.gone.length,1);
});
