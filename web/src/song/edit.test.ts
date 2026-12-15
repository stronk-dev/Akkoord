import { test } from 'node:test';
import assert from 'node:assert/strict';
import { transposeSource } from './edit.ts';
import { parseSong } from './parse.ts';

test('transposes chords and key, keeps lyrics and alignment', () => {
  const src = 'Title: T\nKey: C\n\n[V]\nC        G/B      Am\nZomerregen, zomerregen\nla C la\n';
  const out = transposeSource(src, 3);
  assert.equal(out, 'Title: T\nKey: Eb\n\n[V]\nEb       Bb/D     Cm\nZomerregen, zomerregen\nla C la\n');
});

test('round trip up and down restores chords', () => {
  const src = '[V]\nAm7   D7   Gmaj7\nla la la\n';
  assert.equal(transposeSource(transposeSource(src, 5), -5), src);
});

test('keeps CRLF', () => {
  assert.equal(transposeSource('[V]\r\nC\r\n', 2), '[V]\r\nD\r\n');
});

test('result still parses to the same structure', () => {
  const src = '[V]\nC    F\nla la\n| C | G |\n';
  const a = parseSong(src), b = parseSong(transposeSource(src, 1));
  assert.deepEqual(a.sections[0].lines.map(l => l.kind), b.sections[0].lines.map(l => l.kind));
});
