import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dateWords } from './datewords.ts';

test('a date field value reads in words in the member language (Dutch by default)', () => {
  assert.equal(dateWords('2027-02-06'), 'zaterdag 6 februari 2027');
  assert.equal(dateWords('2027-02-06T20:30'), 'zaterdag 6 februari 2027 om 20:30');
  assert.equal(dateWords('2027-02-06T20:30:00'), 'zaterdag 6 februari 2027 om 20:30');
});

test('an empty or impossible value says nothing', () => {
  for (const v of ['', '2027-02-30', '06/02/2027', '2027-13-01T10:00']) assert.equal(dateWords(v), '', v);
});
