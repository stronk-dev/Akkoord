import { test } from 'node:test';
import assert from 'node:assert/strict';
import { roleKind, lineupFill } from './stagefill.ts';

const people=[['Anna','gitaar','zang'],['Bram','bas','zang'],['Lies','altsaxofoon','toetsen'],['Jules','drums','backings']]
  .map(([l,...roles],i)=>({k:'persoon',l,roles,m:i+1,x:0,y:0}));

test('one place by main role, even for a drummer with backing vocals', () => {
  const items = lineupFill(people);
  assert.equal(items.length,4);
  assert.deepEqual(items[1].roles,['bas','zang']);
  assert.ok(items[1].x<40 && items[3].y<25 && items[2].x>60);
  assert.equal(roleKind('basgitaar'),'bas');
  assert.equal(roleKind('slaggitaar'),'gitaar');
  assert.equal(roleKind('backings'),'zang');
  assert.equal(roleKind('viool'),'overig');
});

test('preview merges legacy spots by unambiguous name, retaining the main position and loose gear',()=>{
  const old=[{k:'zang',l:'Bram',x:60,y:70},{k:'bas',l:'Bram',x:24,y:30},{k:'monitor',l:'Bram',x:70,y:20}];
  const items=lineupFill([people[1]],old);
  assert.equal(items.length,2);
  assert.deepEqual(items[0],old[2]);
  assert.equal(items[1].x,24);
  assert.equal(lineupFill([people[1],{...people[1],m:8}],old).length,5);
});

test('four singers side by side or on separate rows',()=>{
  const items=lineupFill(people.map(it=>({...it,roles:['zang']})));
  for (const a of items) for (const b of items) if (a!==b)
    assert.ok(Math.abs(a.x-b.x)>=30 || Math.abs(a.y-b.y)>=23);
});
