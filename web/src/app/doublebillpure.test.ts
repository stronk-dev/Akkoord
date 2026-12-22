import test from 'node:test';
import assert from 'node:assert/strict';
import { billOrder, billChanges } from './doublebillpure.ts';

const line = (set_min: number) => ({ set_min, brings: [], contact: '', live: 'nee', replay: 'none' });
const card = {
  times: { load_in: '18:00', soundcheck: '18:45', doors: '20:00', start: '20:30', end: '23:00', changeover: 15, first: 'guest' },
  host: { band: 1, name: 'De Wolven', line: line(75), set_start: '21:30', set_end: '22:45' },
  guest: { band: 2, name: 'Zoutwater', line: line(45), set_start: '20:30', set_end: '21:15' },
};

test('the running order of a shared evening, as the mock', () => {
  assert.deepEqual(billOrder(card).map(r => [r.at, r.key, r.params?.band ?? r.params?.n ?? '']),
    [['18:00', 'load', ''], ['18:45', 'sound', ''], ['20:00', 'doors', ''], ['20:30', 'set', 'Zoutwater'], ['21:15', 'changeover', 15], ['21:30', 'set', 'De Wolven'], ['23:00', 'end', '']]);
  assert.equal(billOrder({ ...card, times: { ...card.times, changeover: 0, load_in: '' } }).some(r => r.key === 'changeover' || r.key === 'load'), false);
});

test('change notes: fields, old and new, without repeats; a cost keeps its name whole', () => {
  assert.deepEqual(billChanges('start=20:30>20:45; cost=Zaal > bar; start=20:30>20:45; changeover=15>20'),
    [{ field: 'start', from: '20:30', to: '20:45' }, { field: 'cost', from: '', to: 'Zaal > bar' }, { field: 'changeover', from: '15', to: '20' }]);
  assert.deepEqual(billChanges(''), []);
});
