import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseTunes, knowsText } from './reppure.ts';

test('a pasted list: title - artist, with separators, numbering and bullets', () => {
  const r = parseTunes(`1. Hey Jude - The Beatles
02) Zoutelande – BLØF
• Jolene — Dolly Parton
Creep\tRadiohead
Valerie; Amy Winehouse
Africa door Toto

Wonderwall by Oasis
Alleen een titel
 - Kapot
Hotel California -`);
  assert.deepEqual(r.songs, [
    { title: 'Hey Jude', artist: 'The Beatles' }, { title: 'Zoutelande', artist: 'BLØF' }, { title: 'Jolene', artist: 'Dolly Parton' },
    { title: 'Creep', artist: 'Radiohead' }, { title: 'Valerie', artist: 'Amy Winehouse' }, { title: 'Africa', artist: 'Toto' },
    { title: 'Wonderwall', artist: 'Oasis' },
  ]);
  assert.deepEqual(r.bad, ['Alleen een titel', 'Kapot', 'Hotel California -']);
});

test('a hyphen inside a title is not a separator', () => {
  assert.deepEqual(parseTunes('Ob-La-Di, Ob-La-Da - The Beatles').songs, [{ title: 'Ob-La-Di, Ob-La-Da', artist: 'The Beatles' }]);
});

test('the words of a fraction', () => {
  assert.equal(knowsText({ known: 9, of: 14 }), 'kent 9 van de 14');
  assert.equal(knowsText({ known: 9, of: 40 }, true), 'kent 9 van jullie 40');
});
