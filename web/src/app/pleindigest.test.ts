import { test } from 'node:test';
import assert from 'node:assert/strict';
import { digestLine, digestGroups, weekBlock, weekFailed, type Digest } from './pleindigest.ts';

const d: Digest = { weekly: '', pleinen: [
  { id: 3, title: 'Gitaar', lines: [
    { topic: 9, title: 'Versterker', by: 'Rik · De Bogen', text: '**Welke** amp?' },
    { by: 'Kees · Koperkapel', text: 'Welkom <allemaal>' },
  ] },
  { id: 4, title: 'Utrecht', lines: [{ topic: 12, title: 'Oefenruimte', by: 'De Wolven', text: 'Wie weet er een?' }] },
] };

test('a line names the topic and links into it; markers stripped, text escaped', () => {
  const html = digestLine(d.pleinen[0].lines[0], 3);
  assert.match(html, /<a href="\/scene\/onderwerp\/9">Versterker<\/a>/);
  assert.match(html, /Rik · De Bogen: Welke amp\?/);
  const plain = digestLine(d.pleinen[0].lines[1], 3);
  assert.match(plain, /<a href="\/scene\/plein\/3">In het plein<\/a>/, 'a post in the plein\'s own conversation links to the plein');
  assert.match(plain, /Welkom &lt;allemaal&gt;/);
});

test('groups per plein under its title; no numbers', () => {
  const html = digestGroups(d.pleinen, 'h3');
  assert.match(html, /<h3><a href="\/scene\/plein\/3">Gitaar<\/a><\/h3><ul class="plwlines">/);
  assert.match(html, /<h3><a href="\/scene\/plein\/4">Utrecht<\/a><\/h3>/);
  assert.doesNotMatch(html.replace(/<[^>]*>/g, ''), /\d/);
});

test('the Pleinen block: folded, names the pleinen that moved, says where else it lives', () => {
  const html = weekBlock(d);
  assert.match(html, /<details id="plWeek" class="plweek" data-state="news">/);
  assert.doesNotMatch(html, /<details[^>]* open/);
  assert.match(html, /<summary><b>Deze week in je pleinen<\/b> <span class="small">Gitaar, Utrecht<\/span><\/summary>/);
  assert.match(html, /<a href="\/ik\/instellingen#plRustH">/, 'tick off: the line points to the one existing switch');
  const on = weekBlock({ ...d, weekly: 'app' });
  assert.match(on, /<a href="\/ik#week">Staat ook in je weekoverzicht<\/a>/);
  assert.doesNotMatch(on, /plRustH/);
  const mail = weekBlock({ ...d, weekly: 'mail' });
  assert.match(mail, /data-weekly="mail"><a href="\/ik\/instellingen#plRustH">Je weekoverzicht per e-mail meldt het op maandag<\/a>/, 'by mail the week in Ik is empty: no link there');
  assert.doesNotMatch(mail, /\/ik#week/);
});

test('the quiet week and the failure are states of their own', () => {
  const quiet = weekBlock({ weekly: '', pleinen: [] });
  assert.match(quiet, /data-state="quiet"/);
  assert.match(quiet, /Het is stil in je pleinen/);
  assert.doesNotMatch(quiet, /<h4>/);
  const failed = weekFailed();
  assert.match(failed, /data-state="failed"/);
  assert.match(failed, /data-pa="weekretry"/);
});
