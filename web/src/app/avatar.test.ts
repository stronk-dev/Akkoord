import { test } from 'node:test';
import assert from 'node:assert/strict';
import { initials, avatarHue, avatar, avatarStack, rememberAvatars, avatarOf } from './avatar.ts';

test('initials: one or two letters', () => {
  assert.equal(initials('Anna'), 'A');
  assert.equal(initials('anna de vries'), 'AV');
  assert.equal(initials('  Jan  van   Dijk '), 'JD');
  assert.equal(initials('Émile Zola'), 'ÉZ');
  assert.equal(initials('(Bas) "B" 2'), 'B2');
  assert.equal(initials(''), '?');
  assert.equal(initials('!!'), '?');
});

test('colour is deterministic per id and spreads', () => {
  assert.equal(avatarHue(7), avatarHue(7));
  const hues = [1, 2, 3, 4, 5, 6].map(avatarHue);
  assert.ok(hues.every(h => h >= 0 && h < 360));
  assert.equal(new Set(hues).size, hues.length);
  for (let i = 1; i < hues.length; i++) assert.ok(Math.min(Math.abs(hues[i] - hues[i - 1]), 360 - Math.abs(hues[i] - hues[i - 1])) > 30);
});

test('avatar: picture when uploaded, else escaped initials', () => {
  assert.match(avatar({ id: 3, name: 'Anna', avatar: 1700 }, 32), /<img class="av" src="\/api\/members\/3\/avatar\?v=1700" alt="" width="32"/);
  const gen = avatar({ id: 3, name: '<b>x' }, 32);
  assert.match(gen, /^<span class="av"/);
  assert.ok(gen.includes('>B</span>') && !gen.includes('<b>'));
  assert.ok(gen.includes(`hsl(${avatarHue(3)} `));
});

test('avatar versions are remembered by id', () => {
  rememberAvatars([{ id: 9, name: 'Cor', avatar: 55 } as any, { id: 10, name: 'Dee' } as any]);
  assert.equal(avatarOf(9), 55);
  assert.equal(avatarOf(10), 0);
  assert.match(avatar({ id: 9, name: 'Cor' }), /avatar\?v=55/);
});

test('stack: overflow becomes +n', () => {
  const ms = [1, 2, 3, 4, 5, 6].map(id => ({ id, name: 'M' + id }));
  assert.equal(avatarStack([]), '');
  const four = avatarStack(ms.slice(0, 4), 16, 4);
  assert.equal((four.match(/class="av"/g) ?? []).length, 4);
  assert.ok(!four.includes('more'));
  const six = avatarStack(ms, 16, 4);
  assert.equal((six.match(/class="av"/g) ?? []).length, 3);
  assert.ok(six.includes('>+3</span>'));
});
