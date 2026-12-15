import { test } from 'node:test';
import assert from 'node:assert/strict';
import { renderBody, findMentions, findLinks, mentionQuery, mentionMatches, insertMention, cardFromHref, mergeMessages, clock, escText } from './convtext.ts';

const people = [{ id: 1, name: 'Anna' }, { id: 2, name: 'Anna de Vries' }, { id: 3, name: 'Bas' }, { id: 4, name: 'Éva' }];

test('mentions: longest name, case-insensitive, word boundaries (same rule as the server)', () => {
  assert.deepEqual(findMentions('@Anna de Vries kom je?', people).map(m => m.id), [2]);
  assert.deepEqual(findMentions('@anna en @BAS', people).map(m => m.id), [1, 3]);
  assert.deepEqual(findMentions('mail anna@bas.nl', people), []);
  assert.deepEqual(findMentions('@Bassist', people), []);
  assert.deepEqual(findMentions('(@éva!)', people).map(m => [m.id, m.name]), [[4, 'éva']]);
});

test('links: http(s) only, trailing punctuation left out', () => {
  assert.deepEqual(findLinks('kijk https://example.com/a?b=1. en http://x.nl!').map(l => l.url), ['https://example.com/a?b=1', 'http://x.nl']);
  assert.deepEqual(findLinks('javascript:alert(1) ftp://x'), []);
  assert.deepEqual(findLinks('(zie https://nl.wikipedia.org/wiki/Jazz_(muziek))').map(l => l.url), ['https://nl.wikipedia.org/wiki/Jazz_(muziek)']);
});

test('renderBody escapes everything and only adds links, mentions and breaks', () => {
  const html = renderBody('<img src=x onerror=alert(1)> @Bas\nhttps://a.nl/"x', people, 3);
  assert.equal(html, '&lt;img src=x onerror=alert(1)&gt; <span class="cvat me">@Bas</span><br><a href="https://a.nl/" target="_blank" rel="noopener noreferrer nofollow">https://a.nl/</a>&quot;x');
  assert.equal(renderBody('a & b'), 'a &amp; b');
  assert.equal(escText(`'"`), '&#39;&quot;');
});

test('mention autocomplete: query, matches, insert', () => {
  assert.deepEqual(mentionQuery('hoi @an', 7), { start: 4, q: 'an' });
  assert.equal(mentionQuery('mail a@b', 8), null);
  assert.equal(mentionQuery('@an\nx', 5), null);
  assert.deepEqual(mentionMatches(people, 'an').map(p => p.id), [1, 2]);
  assert.deepEqual(mentionMatches(people, 'vr').map(p => p.id), [2]);
  assert.deepEqual(insertMention('hoi @an!', { start: 4, q: 'an' }, 'Anna'), { text: 'hoi @Anna !', caret: 10 });
});

test('cardFromHref: app links become card references', () => {
  assert.deepEqual(cardFromHref('/liedjes/12'), { kind: 'song', id: 12 });
  assert.deepEqual(cardFromHref('https://ak.example/setlijsten/3', 'https://ak.example'), { kind: 'setlist', id: 3 });
  assert.deepEqual(cardFromHref('/opnames/5?t=3'), { kind: 'recording', id: 5 });
  assert.equal(cardFromHref('/band'), null);
  assert.equal(cardFromHref('https://evil.example/liedjes/1', 'https://ak.example'), null);
});

test('mergeMessages: replace, append newer, skip unloaded older, drop deleted without replies', () => {
  const list = [{ id: 5 }, { id: 6 }, { id: 8 }];
  const out = mergeMessages(list, [{ id: 2 }, { id: 6, deleted: true }, { id: 8, deleted: true, replies: 1 }, { id: 9 }]);
  assert.deepEqual(out.map(m => m.id), [5, 8, 9]);
});

test('clock', () => {
  assert.equal(clock(62.7), '1:02');
  assert.equal(clock(3723), '1:02:03');
});
