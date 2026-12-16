import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pins,point } from './regionpoints.ts';
import { provinces } from './netherlands.ts';

test('all Dutch city regions have an anchor on the 480 × 560 map', () => {
  const source = readFileSync(new URL('../../../internal/server/regions.go', import.meta.url),'utf8').split('var regions =')[1].split('\n}')[0];
  const areas = [...source.matchAll(/\{"([\w-]+)",/g)].map(([,id])=>({id,name:id,count:1}));
  assert.ok(areas.length>=37);
  assert.equal(provinces.length,12);
  for(const a of areas) {
    const p = point(a.id);
    assert.ok(p && p.x>0 && p.x<480 && p.y>0 && p.y<560,a.id);
  }
  for(const spacing of [70,40,20]){
    const groups=pins(areas,spacing);
    assert.equal(groups.reduce((n,g)=>n+g.count,0),areas.length);
    assert.ok(groups.every((a,i)=>groups.slice(i+1).every(b=>Math.hypot(a.x-b.x,a.y-b.y)>=spacing)));
  }
  for(const s of ['','Straat 1','toString','__proto__']) assert.equal(point(s),null);
});
