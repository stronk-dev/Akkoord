import {test} from 'node:test';
import assert from 'node:assert/strict';
import {archivePath,performances,type Performance} from './scenelivepure.ts';

const band:Performance={id:1,title:'Tij',band:7,event:30,followed:false};
const card:Performance={id:2,title:'Noor',card:7,followed:true};
const replay={...band,path:'/kijken/'+'a'.repeat(32),until:22};
test('followed performers stay separate from the rest of the server',()=>{
  const feed=performances({live:[band,card],upcoming:[band,{...band,event:33}]},10);
  assert.deepEqual(feed.followed,[card]);
  assert.deepEqual(feed.others,[band]);
  assert.deepEqual(feed.upcoming.map(x=>x.event),[33]);
  assert.deepEqual(performances({},10),{followed:[],others:[],earlier:[],upcoming:[]});
});
test('replays expire at their server deadline and are never guessed from a stream id',()=>{
  assert.equal(archivePath(replay,21),replay.path);
  assert.equal(archivePath(replay,22),'');
  assert.equal(archivePath({...replay,path:'//other.test/kijken/'},1),'');
  assert.equal(archivePath({...replay,audio:true},1),'');
  assert.equal(archivePath(band,1),'');
});
test('audio fallback needs the authorized release of that band or musician',()=>{
  const p={...card,audio:true,release:39,path:'/scene/muzikanten/7/r/39'};
  assert.equal(archivePath(p,1),p.path);
  assert.equal(archivePath({...p,release:30},1),'');
  assert.equal(archivePath({...p,path:'/scene/bands/7/r/39'},1),'');
  assert.equal(archivePath({...p,path:'/api/me/opnames/39/audio'},1),'');
  assert.equal(archivePath({...band,...{audio:true,release:20,path:'/scene/bands/7/r/20'}},10),'/scene/bands/7/r/20');
});
