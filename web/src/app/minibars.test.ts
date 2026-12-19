import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sparkBars, balanceBars, moneyByMonth, monthName } from './minibars.ts';

test('month names in Dutch', () => {
  assert.equal(monthName('2026-03'), 'mrt');
  assert.equal(monthName('2026-12'), 'dec');
});

test('sparkline: one bar per month, the counts in words', () => {
  const svg = sparkBars(['2026-01', '2026-02', '2026-03'], [0, 2, 4], 'Optredens');
  assert.equal((svg.match(/<rect/g) ?? []).length, 3);
  assert.equal((svg.match(/class="z"/g) ?? []).length, 1);
  assert.match(svg, /aria-label="Optredens per maand: jan 0, feb 2, mrt 4"/);
});

test('money per month: income and costs of the year, settlements left out', () => {
  const rows = moneyByMonth('2026', [
    { day: '2026-02-10', kind: 'inkomst', amount: 30000 },
    { day: '2026-02-11', kind: 'kosten', amount: 5000 },
    { day: '2026-05-01', kind: 'verrekend', amount: 1000 },
    { day: '2025-12-31', kind: 'inkomst', amount: 999 },
  ]);
  assert.equal(rows.length, 12);
  assert.deepEqual(rows[1], { month: '2026-02', income: 30000, costs: 5000 });
  assert.deepEqual(rows[4], { month: '2026-05', income: 0, costs: 0 });
  const svg = balanceBars(rows, c => '€ ' + (c / 100).toFixed(2));
  assert.equal((svg.match(/class="in"/g) ?? []).length, 1);
  assert.equal((svg.match(/class="out"/g) ?? []).length, 1);
  assert.match(svg, /aria-label="Per maand: feb in € 300\.00, uit € 50\.00"/);
});
