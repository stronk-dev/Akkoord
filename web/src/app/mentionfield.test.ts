import { test } from 'node:test';
import assert from 'node:assert/strict';
import { highlightHtml } from './mentionfield.ts';
import { findMentions } from './convtext.ts';

const people = [{ id: 1, name: 'Anna' }, { id: 2, name: 'Anna de Vries' }, { id: 3, name: 'Bas' }];

test('the field highlight marks each mention, escapes the rest and keeps a trailing break', () => {
  const text = 'Kan @Bas <b> & @anna de vries?\n';
  assert.equal(highlightHtml(text, findMentions(text, people)),
    'Kan <mark class="mfat">@Bas</mark> &lt;b&gt; &amp; <mark class="mfat">@anna de vries</mark>?\n\u200b');
});

test('the field highlight marks nothing for an address or an unknown name', () => {
  const text = 'mail bas@x.nl of @Kees';
  assert.equal(highlightHtml(text, findMentions(text, people)), 'mail bas@x.nl of @Kees\u200b');
});
