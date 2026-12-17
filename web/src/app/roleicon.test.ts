import { test } from 'node:test';
import assert from 'node:assert/strict';
import { roleIcon } from './roleicon.ts';
import { icon } from './icons.ts';
import { SUGGESTED_ROLES } from './quorum.ts';

test('suggested roles have distinct decorative marks',()=>{
  const marks=SUGGESTED_ROLES.map(roleIcon);
  assert.equal(new Set(marks).size,marks.length);
  for(const mark of marks)assert.match(mark,/aria-hidden="true"/);
  assert.equal(roleIcon('Lead vocals'),roleIcon('zang'));
  assert.equal(roleIcon('Tweede stem hoog'),roleIcon('zang'));
  assert.equal(roleIcon('Basgitaar'),roleIcon('bas'));
  assert.equal(roleIcon('Solo GITAAR'),roleIcon('gitaar'));
});
test('unknown instruments use a constant safe mark',()=>{
  assert.equal(roleIcon('eigen partij'),icon('note'));
  assert.equal(roleIcon('<img src=x onerror=alert()>'),icon('note'));
});
