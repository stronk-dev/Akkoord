import { test } from 'node:test';
import assert from 'node:assert/strict';
import { roleKind, lineupFill } from './stagefill.ts';

test('roles map to plot kinds, anything else is Overig', () => {
  assert.equal(roleKind('Slaggitaar'), 'gitaar');
  assert.equal(roleKind('basgitaar'), 'bas');
  assert.equal(roleKind('backings'), 'zang');
  assert.equal(roleKind('piano'), 'toetsen');
  assert.equal(roleKind('viool'), 'overig');
});

test('one position per member and kind, from fixed roles, named', () => {
  const items = lineupFill([
    { id: 1, name: 'Anna de Vries', roles: ['zang', 'gitaar', 'viool'], usual: ['zang', 'gitaar'] },
    { id: 2, name: 'Bram', roles: ['drums'] },
    { id: 3, name: 'Cas', roles: ['zang', 'backings', 'viool'], tier: 'invaller' },
    { id: 4, name: 'Fan', roles: ['zang'], tier: 'aanhang' },
    { id: 5, name: 'Oud', roles: ['bas'], memoriam: true },
  ]);
  assert.deepEqual(items.map(i => [i.k, i.l]), [['drums', 'Bram'], ['gitaar', 'Anna'], ['overig', 'Cas (viool)'], ['zang', 'Anna'], ['zang', 'Cas']]);
  const singers = items.filter(i => i.k === 'zang');
  assert.ok(singers[0].x < 50 && singers[1].x > 50 && singers.every(i => i.y === 80), 'two singers side by side at the front');
  assert.ok(items.every(i => i.x >= 4 && i.x <= 96));
});
