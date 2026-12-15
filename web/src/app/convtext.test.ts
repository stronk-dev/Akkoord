import { test } from 'node:test';
import assert from 'node:assert/strict';
import { renderBody, findMentions, findLinks, mentionQuery, mentionMatches, insertMention, cardFromHref, mergeMessages, clock, escText, wrapSel, prefixLines, codeBlock, linkSel, plainBody, dayLabel, continues, firstUnread } from './convtext.ts';
import { replaceCodes } from './emoji.ts';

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
  assert.equal(html, '<span class="ln">&lt;img src=x onerror=alert(1)&gt; <span class="cvat me">@Bas</span><br><a href="https://a.nl/" target="_blank" rel="noopener noreferrer nofollow">https://a.nl/</a>&quot;x</span>');
  assert.equal(renderBody('a & b'), '<span class="ln">a &amp; b</span>');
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

const ln = (h: string) => `<span class="ln">${h}</span>`;

test('markdown-lite: bold, italic, strike, code', () => {
  assert.equal(renderBody('**vet** en *schuin* en _ook_ en ~~weg~~ en `x<y`'), ln('<strong>vet</strong> en <em>schuin</em> en <em>ook</em> en <del>weg</del> en <code>x&lt;y</code>'));
  assert.equal(renderBody('snake_case_name en 2*3*4 en a * b * c'), ln('snake_case_name en 2*3*4 en a * b * c'));
  assert.equal(renderBody('`**niet vet**`'), ln('<code>**niet vet**</code>'));
  assert.equal(renderBody('**@Bas kom**', people, 3), ln('<strong><span class="cvat me">@Bas</span> kom</strong>'));
});

test('markdown-lite: blocks (code, quote, lists)', () => {
  assert.equal(renderBody('```\n<b>\n  x\n```\nna'), '<pre><code>&lt;b&gt;\n  x</code></pre>' + ln('na'));
  assert.equal(renderBody('```inline```'), '<pre><code>inline</code></pre>');
  assert.equal(renderBody('> citaat\n> *twee*\nantwoord'), '<blockquote>citaat<br><em>twee</em></blockquote>' + ln('antwoord'));
  assert.equal(renderBody('- een\n- twee'), '<ul><li>een</li><li>twee</li></ul>');
  assert.equal(renderBody('3. drie\n4. vier'), '<ol start="3"><li>drie</li><li>vier</li></ol>');
});

test('markdown-lite links: http(s) only, label escaped, never javascript:', () => {
  assert.equal(renderBody('[plan](https://x.nl/a_b)'), ln('<a href="https://x.nl/a_b" target="_blank" rel="noopener noreferrer nofollow">plan</a>'));
  assert.equal(renderBody('[klik](javascript:alert(1))'), ln('[klik](javascript:alert(1))'));
  assert.equal(renderBody('[<img src=x>](https://x.nl)'), ln('<a href="https://x.nl" target="_blank" rel="noopener noreferrer nofollow">&lt;img src=x&gt;</a>'));
  assert.equal(renderBody('https://x.nl/**a**'), ln('<a href="https://x.nl/**a**" target="_blank" rel="noopener noreferrer nofollow">https://x.nl/**a**</a>'));
  // No raw HTML gets through any construct.
  for (const evil of ['<script>alert(1)</script>', '**<img onerror=x>**', '> <iframe>', '- <a href=x>', '`</code><b>`', '\uE0000\uE001<b>']) assert.ok(!/<(script|img|iframe|a href=x|b>)/.test(renderBody(evil)), evil);
});

test('shortcodes render as emoji (outside code)', () => {
  assert.equal(renderBody('top :+1: :tada: :nope: 20:30:00 `:tada:`', [], 0, replaceCodes), ln('top 👍 🎉 :nope: 20:30:00 <code>:tada:</code>'));
});

test('plainBody drops the markers', () => {
  assert.equal(plainBody('**vet** [plan](https://x.nl) `c` > q'), 'vet plan c > q');
});

test('toolbar edits: wrap, unwrap, lines, code block, link', () => {
  assert.deepEqual(wrapSel('hoi daar', 4, 8, '**'), { text: 'hoi **daar**', start: 6, end: 10 });
  assert.deepEqual(wrapSel('hoi **daar**', 6, 10, '**'), { text: 'hoi daar', start: 4, end: 8 });
  assert.deepEqual(wrapSel('ab', 1, 1, '_'), { text: 'a__b', start: 2, end: 2 });
  assert.deepEqual(wrapSel('a woord b', 1, 8, '*'), { text: 'a *woord* b', start: 3, end: 8 });
  assert.equal(prefixLines('een\ntwee', 0, 7, 'ul').text, '- een\n- twee');
  assert.equal(prefixLines('- een\n- twee', 0, 12, 'ul').text, 'een\ntwee');
  assert.equal(prefixLines('a\nb', 2, 2, 'quote').text, 'a\n> b');
  assert.equal(prefixLines('x\ny', 0, 3, 'ol').text, '1. x\n2. y');
  assert.equal(codeBlock('zie x', 4, 5).text, 'zie \n```\nx\n```');
  assert.deepEqual(linkSel('lees dit', 5, 8, 'https://x.nl'), { text: 'lees [dit](https://x.nl)', start: 6, end: 9 });
  assert.equal(linkSel('x', 0, 1, 'javascript:alert(1)'), null);
});

test('message list: day labels, groups, the unread line', () => {
  const now = new Date(2026, 11, 15, 12).getTime();
  assert.equal(dayLabel(now - 3600e3, now), 'Vandaag');
  assert.equal(dayLabel(now - 864e5, now), 'Gisteren');
  assert.match(dayLabel(new Date(2026, 11, 10, 9).getTime(), now), /donderdag 10 december/);
  const a = { author: 1, created_at: now }, b = { author: 1, created_at: now + 60e3 };
  assert.equal(continues(a, b), true);
  assert.equal(continues(a, { ...b, author: 2 }), false);
  assert.equal(continues(a, { ...b, created_at: now + 6 * 60e3 }), false);
  assert.equal(continues(a, { ...b, parent: 4 }), false);
  assert.equal(firstUnread([a, b, { author: 2, created_at: now + 2 }], now + 1, 1), 2);
  assert.equal(firstUnread([a], 0, 1), -1);
});
