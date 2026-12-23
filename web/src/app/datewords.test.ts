import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dateWords, spanWords, timeWords, whenWords } from './datewords.ts';

test('a date field value reads in words in the member language (Dutch by default)', () => {
  assert.equal(dateWords('2027-02-06'), 'zaterdag 6 februari 2027');
  assert.equal(dateWords('2027-02-06T20:30'), 'zaterdag 6 februari 2027 om 20:30');
  assert.equal(dateWords('2027-02-06T20:30:00'), 'zaterdag 6 februari 2027 om 20:30');
});

test('an empty or impossible value says nothing', () => {
  for (const v of ['', '2027-02-30', '06/02/2027', '2027-13-01T10:00']) assert.equal(dateWords(v), '', v);
});

test('a day with its begin and end reads as one line; the times only when both are set', () => {
  assert.equal(timeWords('09:05'), '09:05');
  assert.equal(timeWords('25:00'), '');
  assert.equal(whenWords('2027-02-06', '14:00', '18:00'), 'zaterdag 6 februari 2027 · 14:00–18:00');
  assert.equal(whenWords('2027-02-06', '14:00', ''), 'zaterdag 6 februari 2027');
  assert.equal(whenWords('', '14:00', '18:00'), '');
});

test('a row on a fixed day reads its day and times, or the one time set (W57)', () => {
  assert.equal(spanWords('2027-02-06', '15:32', '16:24'), 'zaterdag 6 februari 2027 · 15:32–16:24');
  assert.equal(spanWords('2027-02-06', '15:32', ''), 'zaterdag 6 februari 2027 · 15:32');
  assert.equal(spanWords('2027-02-06', '', ''), 'zaterdag 6 februari 2027');
  assert.equal(spanWords('', '14:00', '16:00'), '14:00–16:00');
});
