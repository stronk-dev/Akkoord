import test from 'node:test';
import assert from 'node:assert/strict';
import { outline, ranges, together } from './sight.ts';

test('report complete units once, including overlap and gaps in a part', () => {
  assert.equal(ranges([2,0,1,1,8,7]), '0-3,7-9');
  assert.equal(ranges([]), '');
});
test('one visible intersection for all followers, never their union', () => {
  const here = [0,1,2,3,4,5,6,7,8,9];
  assert.deepEqual([...together(here, ['0-8','2-4,5-9','1-6'])],[2,3,5]);
  assert.deepEqual([...together(here, ['0-9','8-12'])],[8]);
  assert.deepEqual([...together(here, ['0-4','4-10'])],[]);
  assert.deepEqual([...together(here, ['0-4',''])],[]);
});
test('one contour follows multiple columns in reading order', () => {
  assert.equal(outline([]), '');
  const rows = [{ left:100, right:160, top:10, bottom:20 }, { left:10, right:70, top:85, bottom:95 }, { left:10, right:70, top:75, bottom:85 }];
  assert.equal(outline(rows),'M6,75 L74,75 L96,10 L164,10 L164,20 L96,20 L74,95 L6,95 Z');
});
