import test from 'node:test';
import assert from 'node:assert/strict';
import { askLabels, askLine, nextAsk } from './askline.ts';

test('the day labels name the month only where it changes and at the end', () => {
  assert.deepEqual(askLabels(['2026-12-24', '2026-12-26', '2027-01-06']), ['do 24', 'za 26 dec', 'wo 6 jan']);
});

test('the line only points: links to the day sheet, or buttons the Planner handles', () => {
  const html = askLine([{ day: '2026-12-24', what: 'Repetitie, avond', href: '/planner/2026-12?event=7' }, { day: '2026-12-26', what: 'Optreden (optie), avond', href: '/planner/2026-12?event=8' }]);
  assert.match(html, /^<b>Nog jouw antwoord:<\/b> /);
  assert.match(html, /<a class="btn sm" href="\/planner\/2026-12\?event=7" data-askday="2026-12-24"[^>]*>do 24<\/a>/);
  assert.match(html, /data-tip="Optreden \(optie\), avond">za 26 dec<\/a>/);
  assert.doesNotMatch(html, /data-ans|Kan niet/, 'no answer in place');
  assert.match(askLine([{ day: '2026-12-24', what: 'x' }]), /<button class="sm" data-askday="2026-12-24"/);
  assert.equal(askLine([]), '');
});

test('more than six days: "en nog n", in the words given', () => {
  const days = Array.from({ length: 8 }, (_, i) => ({ day: `2026-12-${String(20 + i)}`, what: 'Repetitie' }));
  assert.match(askLine(days), /<span class="small">en nog 2<\/span>$/);
  assert.match(askLine(days, { head: 'Still to answer:', more: n => `and ${n} more`, locale: 'en-GB' }), /^<b>Still to answer:<\/b>.*and 2 more/);
});

test('Volgende: the first day after this one', () => {
  const asks = [{ day: '2026-12-24' }, { day: '2026-12-26' }, { day: '2027-01-06' }];
  assert.equal(nextAsk(asks, '2026-12-24')?.day, '2026-12-26');
  assert.equal(nextAsk(asks, '2026-12-26')?.day, '2027-01-06');
  assert.equal(nextAsk(asks, '2027-01-06'), undefined);
});
