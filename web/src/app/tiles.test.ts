import { test } from 'node:test';
import assert from 'node:assert/strict';
import { tile, tiles, row, list, kop, dateBlock, foot } from './tiles.ts';

test('a tile without data is left out, never an empty shell', () => {
  assert.equal(tile({ id: 'x', title: 'Gemist' }), '');
  assert.equal(tiles([{ id: 'x', title: 'Gemist', lines: [] }]), '');
  const t = tile({ id: 'tStraks', title: 'Straks', value: 'morgen · 21:30', href: '/planner', wide: true, accent: true });
  assert.match(t, /class="tile wide accent"/);
  assert.match(t, /<a class="tmain" href="\/planner">/);
});

test('rows: a link with a chevron, or inline buttons without a link', () => {
  assert.match(row({ icon: 'key', title: 'Bewaar je herstelcode', href: '/ik/account' }), /^<a class="jdrow trow" href="\/ik\/account"/);
  const r = row({ icon: 'check', title: 'Stem: <Winter>', inline: '<button>Ja</button>', data: { vote: 3 } });
  assert.match(r, /^<div class="jdrow trow" data-vote="3">/);
  assert.ok(r.includes('Stem: &lt;Winter&gt;'), 'titles are escaped');
});

test('a list shows at most max rows, then Alles tonen; empty groups vanish', () => {
  const rows = Array.from({ length: 10 }, (_, i) => row({ icon: 'check', title: 'R' + i, href: '/x' }));
  const html = list('jdTodo', 'Te doen', [{ name: 'Voor jou', rows: rows.slice(0, 3) }, { name: 'Leeg', rows: [] }, { name: 'De Wolven', rows: rows.slice(3) }]);
  assert.equal((html.match(/ hidden class="jdrow trow"/g) ?? []).length, 2);
  assert.ok(html.includes('data-all') && !html.includes('Leeg') && html.includes('· 10'));
  assert.equal(list('x', 'Te doen', [{ rows: [] }]), '');
});

test('the Kop and the foot', () => {
  const k = kop({ pic: dateBlock(new Date(2026, 11, 19)), title: 'Vandaag', context: 'do 19 dec · De Wolven', summary: 'Niets dat op je wacht.', kind: 'calm' });
  assert.match(k, /<b>19<\/b>/);
  assert.match(k, /data-mood="nod"/);
  assert.equal(foot([]), '');
  assert.match(foot([{ href: '/b/k/vandaag', label: 'Koperkapel · 4 nieuw' }]), /Koperkapel · 4 nieuw/);
});
