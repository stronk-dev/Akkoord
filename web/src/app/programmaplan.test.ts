import test from 'node:test';
import assert from 'node:assert/strict';
import { inOrder, overlaps, stateText, dmText, openText, rowName, uitloopOpen, nowRow, shifted, tasksInOrder, type Slot, type Task } from './programmaplan.ts';

const tr = (k: string, p: Record<string, string | number> = {}) => k + (Object.keys(p).length ? ' ' + JSON.stringify(p) : '');
const row = (o: Partial<Slot>): Slot => ({ id: 0, kind: 'optreden', label: '', start: '', end: '', state: '', ...o });

test('rows sort by time from the programme start, after midnight last, untimed rows at the end in their order', () => {
  const rows = [row({ id: 1, start: '00:30', end: '01:00' }), row({ id: 2 }), row({ id: 3, start: '21:00', end: '22:00' }), row({ id: 4, kind: 'soundcheck', start: '19:40', end: '20:00' }), row({ id: 5, start: '22:00', removed_at: 9 }), row({ id: 6 })];
  assert.deepEqual(inOrder(rows, '20:00').map(r => r.id), [4, 3, 1, 2, 6]);
});

test('an overlap is reported both ways; touching rows do not overlap', () => {
  const rows = [row({ id: 1, start: '14:00', end: '15:00' }), row({ id: 2, start: '14:45', end: '15:30' }), row({ id: 3, start: '15:30', end: '16:00' }), row({ id: 4, start: '' })];
  const o = overlaps(rows, '14:00');
  assert.deepEqual(o.get(1), [2]);
  assert.deepEqual(o.get(2), [1]);
  assert.equal(o.get(3), undefined);
});

test('state words: a link yes names who answered and is never confirmed; a lid yes names band and member', () => {
  assert.equal(stateText(row({ state: 'ja', by: 'Henk', band: "Henk's Hoeve" }), tr).word, 'prog.stYesLink {"name":"Henk"}');
  assert.deepEqual(stateText(row({ state: 'ja', by: 'Bram', band: 'De Wolven', line: 3 }), tr), { word: 'prog.stYes', detail: 'De Wolven, Bram', tone: 'ok' });
  assert.equal(stateText(row({ state: 'naam', band: 'X' }), tr).word, 'prog.stSelf');
  assert.equal(stateText(row({ state: 'geenantwoord' }), tr).tone, 'warn');
  assert.equal(stateText(row({ state: '' }), tr).word, 'prog.stOpen');
});

test('a soundcheck row is named after its set; an empty set is "Optreden n"', () => {
  const rows = [row({ id: 1, order: 2 }), row({ id: 2, kind: 'soundcheck', for_slot: 1 }), row({ id: 3, order: 1, band: 'De Wolven' })];
  assert.equal(rowName(rows[1], rows, tr), 'prog.soundFor {"name":"prog.set {\\"n\\":2}"}');
  assert.equal(rowName(rows[2], rows, tr), 'De Wolven');
});

test('the DM carries the slot time only when there is one', () => {
  assert.match(dmText({ title: 'Buurtfeest' }, { start: '15:30', end: '16:15' }, 'za 13 juni', 'https://x/avond/plek/t', tr), /^prog\.dm .*"start":"15:30"/);
  assert.match(dmText({ title: 'Buurtfeest' }, { start: '', end: '' }, 'za 13 juni', 'L', tr), /^prog\.dmNoTime/);
});

test('the group text lists only open tasks by time with places left, and nothing when all are full', () => {
  const n = (id: number, reserve = false) => ({ id, name: 'x', via: 'link' as const, created_at: 0, reserve });
  const tasks: Task[] = [
    { id: 1, label: 'Munten', start: '14:00', end: '16:00', places: 2, info: '', names: [n(1)] },
    { id: 2, label: 'Afbouw', start: '18:00', end: '19:00', places: 2, info: '', names: [] },
    { id: 3, label: 'Bar', start: '12:00', end: '14:00', places: 1, info: '', names: [n(2), n(3, true)] },
    { id: 4, label: 'Weg', start: '10:00', end: '11:00', places: 3, info: '', names: [], removed_at: 1 },
  ];
  assert.equal(openText(tasks, 'L', tr), 'prog.openText {"list":"Munten 14:00–16:00 (1), Afbouw 18:00–19:00 (2)","link":"L"}');
  assert.equal(openText([tasks[2]], 'L', tr), '');
  assert.deepEqual(tasksInOrder(tasks).map(t => t.id), [3, 1, 2]);
});

test('Uitloop is offered on the day from two hours before Begin; Nu and the shift follow it', () => {
  const p = { day: '2027-06-13', start: '14:00', uitloop: 10 };
  assert.equal(uitloopOpen(p, '2027-06-12', '13:00'), false);
  assert.equal(uitloopOpen(p, '2027-06-13', '11:59'), false);
  assert.equal(uitloopOpen(p, '2027-06-13', '12:00'), true);
  const rows = [row({ id: 1, start: '14:00', end: '15:00' }), row({ id: 2, start: '15:15', end: '16:15' })];
  assert.equal(nowRow(rows, p, '2027-06-13', '15:05'), 1);
  assert.equal(nowRow(rows, p, '2027-06-13', '15:20'), 0);
  assert.deepEqual(shifted(rows[1], p, '2027-06-13', '15:05'), { start: '15:25', end: '16:25', moved: true });
  assert.deepEqual(shifted(rows[0], p, '2027-06-13', '15:05'), { start: '14:00', end: '15:00', moved: false });
  assert.equal(shifted(rows[1], p, '2027-06-14', '15:05').moved, false);
});
