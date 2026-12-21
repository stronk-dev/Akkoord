import { test } from 'node:test';
import assert from 'node:assert/strict';
import { roomText, amount, status, andList, sameLine, type NeedLine } from './needstext.ts';

const L = (x: Partial<NeedLine> & Pick<NeedLine, 'key' | 'k' | 'one' | 'many' | 'n'>): NeedLine =>
  ({ for: [], brought: [], brought_n: 0, ask: x.n - (x.brought_n ?? 0), open: 0, ...x });

// The fictional band of the design: four can, Eva maybe, Cas brings his amp,
// Bram his cymbals and snare, Dewi the congas.
const lines: NeedLine[] = [
  L({ key: 'versterker:gitaar', k: 'versterker:gitaar', one: 'gitaarversterker', many: 'gitaarversterkers', n: 1, maybe: 1, for: [{ id: 1, name: 'Anna' }, { id: 5, name: 'Eva', maybe: true }] }),
  L({ key: 'versterker:bas', k: 'versterker:bas', one: 'basversterker', many: 'basversterkers', n: 1, brought_n: 1, brought: [{ id: 3, name: 'Cas' }] }),
  L({ key: 'mic:zang', k: 'mic:zang', one: 'zangmicrofoon op de PA', many: 'zangmicrofoons op de PA', n: 2, maybe: 1 }),
  L({ key: 'di', k: 'di', one: 'kanaal op de PA (DI)', many: 'kanalen op de PA (DI)', n: 2 }),
  L({ key: 'drumstel', k: 'drumstel', one: 'drumstel', many: 'drumstellen', n: 1, without: ['bekkens', 'snare'] }),
  L({ key: 'x:a1', k: 'overig', one: 'congas', many: 'congas', n: 1, brought_n: 1, brought: [{ id: 4, name: 'Dewi' }], extra: 'a1' }),
];

test('a room request without gear still gives the time and head count', () => {
  assert.equal(roomText([], 'do 14 jan', '20:30', 'avond', 3, 1),
    'Repetitie do 14 jan, 20:30, 3 personen.\nMisschien komt er 1 persoon bij.');
  assert.match(roomText([], 'do 14 jan', '', 'middag', 0, 0), /aantal personen volgt/);
});

test('the text for the room matches the fixture byte for byte', () => {
  assert.equal(roomText(lines, 'do 14 jan', '19:00', 'avond', 4, 1),
    'Repetitie do 14 jan, 19:00, 4 personen.\n' +
    'Graag aanwezig: 1 gitaarversterker, 2 zangmicrofoons op de PA, 2 kanalen op de PA (DI), drumstel zonder bekkens en snare.\n' +
    'Nemen we zelf mee: basversterker, bekkens, snare, congas.\n' +
    'Misschien komt er 1 persoon bij: dan ook 1 gitaarversterker en 1 zangmicrofoon op de PA.');
});

test('the text for the room never contains a name', () => {
  const text = roomText(lines, 'do 14 jan', '', 'middag', 1, 0);
  for (const name of ['Anna', 'Eva', 'Cas', 'Dewi', 'Bram']) assert.ok(!text.includes(name), name);
  assert.ok(text.startsWith("Repetitie do 14 jan, 's middags, 1 persoon."));
  assert.ok(!text.includes('Misschien'));
});

test('amounts and status read naturally', () => {
  assert.equal(amount(lines[5], 2), '2× congas');
  assert.equal(amount(lines[2], 1), '1 zangmicrofoon op de PA');
  assert.equal(status(lines[1]), 'Cas neemt mee');
  assert.equal(status({ ...lines[0], room: 'heeft' }), 'Ruimte heeft');
  assert.equal(status({ ...lines[2], room: 'deels', room_has: 1, open: 1 }), 'Ruimte heeft 1, nog 1 regelen');
  assert.equal(status(lines[0]), 'Nog regelen');
  assert.equal(andList(['a', 'b', 'c']), 'a, b en c');
});

test('a stale save is re-applied unless the same line changed', () => {
  const base = { count: { di: 2 }, room: { drumstel: 'heeft' } };
  const other = { count: { di: 2 }, room: { drumstel: 'heeft' }, removed: ['monitor'] };
  assert.ok(sameLine(base, other, { op: 'count', key: 'di', n: 1 }));
  assert.ok(!sameLine(base, { ...other, count: { di: 3 } }, { op: 'count', key: 'di', n: 1 }));
  assert.ok(!sameLine(base, other, { op: 'remove', key: 'monitor' }));
});
