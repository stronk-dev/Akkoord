import { test } from 'node:test';
import assert from 'node:assert/strict';
import { emojis, searchEmoji, fromCode, replaceCodes, shortcodeQuery, addRecent, QUICK, categories } from './emoji.ts';

test('the set: every line parses, shortcodes are unique, quick reactions are in it', () => {
  const all = emojis();
  assert.ok(all.length > 400, String(all.length));
  const codes = all.map(e => e.code);
  assert.deepEqual(codes.filter((c, i) => codes.indexOf(c) !== i), []);
  for (const e of all) assert.ok(e.e && !/[a-z]/i.test(e.e.replace(/[#*0-9]/g, '')), e.code);
  for (const q of QUICK) assert.ok(all.some(e => e.e === q), q);
  assert.ok(categories().length >= 8);
});

test('search: Dutch and English keywords, accents ignored, prefix first', () => {
  assert.equal(searchEmoji('gitaar')[0].e, '🎸');
  assert.equal(searchEmoji('guitar')[0].e, '🎸');
  assert.ok(searchEmoji('duim').some(e => e.e === '👍'));
  assert.ok(searchEmoji('belgie').some(e => e.e === '🇧🇪'));
  assert.ok(searchEmoji('bier').slice(0, 3).some(e => e.e === '🍺'));
  assert.equal(searchEmoji('tada')[0].e, '🎉');
  assert.equal(searchEmoji(':heart:')[0].e, '❤️');
  assert.deepEqual(searchEmoji('qqqzz'), []);
});

test('shortcodes: lookup, replace, the autocomplete query', () => {
  assert.equal(fromCode('+1'), '👍');
  assert.equal(fromCode('THUMBSUP'), undefined); // first word only is the code
  assert.equal(fromCode('guitar'), '🎸');
  assert.equal(replaceCodes(':guitar: om 20:30:00 :onbekend:'), '🎸 om 20:30:00 :onbekend:');
  assert.deepEqual(shortcodeQuery('hoi :gi', 7), { start: 4, q: 'gi' });
  assert.equal(shortcodeQuery('om 20:30', 8), null);
  assert.equal(shortcodeQuery('hoi :g', 6), null);
});

test('recently used: newest first, unique, capped', () => {
  assert.deepEqual(addRecent(['👍', '🎸'], '🎸'), ['🎸', '👍']);
  assert.equal(addRecent(Array.from({ length: 30 }, (_, i) => String(i)), 'x').length, 24);
});
