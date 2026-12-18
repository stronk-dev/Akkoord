import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { phraseWords } from './recoverywords.ts';

const invite = new URL('../../../internal/invite/', import.meta.url);
const list = (l: string) => readFileSync(new URL('words_' + l + '.txt', invite), 'utf8').split(/\s+/).filter(Boolean);
const LANGS = ['nl', 'en', 'de', 'fr'];

test('the shared fixture: the app reads a typed phrase exactly as the server does', () => {
  const f = JSON.parse(readFileSync(new URL('testdata/phrases.json', invite), 'utf8'));
  for (const [input, want] of f.cases) assert.equal(phraseWords(input).join(' '), want, JSON.stringify(input));
});

test('recovery words round-trip in all four languages, however they are typed', () => {
  for (const l of LANGS) {
    const words = list(l);
    assert.equal(words.length, 2048, l);
    for (let i = 0; i < 40; i++) {
      const phrase = Array.from({ length: 12 }, (_, j) => words[(i * 131 + j * 977) % words.length]);
      const typed = [
        phrase.join(' '),
        phrase.join('-'),
        phrase.map((w, j) => `${j + 1}. ${w.toUpperCase()}`).join('\n'),
        '  ' + phrase.join(' ,  ') + '\t',
      ];
      for (const t of typed) assert.deepEqual(phraseWords(t), phrase, `${l}: ${t}`);
      assert.ok(phrase.every(w => words.includes(w)));
    }
  }
});

test('Dutch phrases stay accepted: the Dutch list is unchanged and reads as before', () => {
  const nl = list('nl');
  for (const w of ['gitaar', 'disco', 'banaan', 'kroket', 'sok', 'plof', 'blub']) assert.ok(nl.includes(w), w);
  const old = (p: string) => p.toLowerCase().replaceAll('-', ' ').split(/\s+/).filter(Boolean); // the reading before other languages
  const p = 'gitaar-disco banaan KROKET sok plof blub gitaar disco banaan kroket sok';
  assert.deepEqual(phraseWords(p), old(p));
});

test('the lists are disjoint, so a phrase tells its language', () => {
  const seen = new Map<string, string>();
  for (const l of LANGS) for (const w of list(l)) { assert.ok(!seen.has(w), `${w} in ${seen.get(w)} and ${l}`); seen.set(w, l) }
});
