import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { LANGS, t, useLanguage } from './i18n.ts';
import { editShapesHint, pairPath, pairRow } from './settingsui.ts';

const source = (file: string) => readFileSync(new URL(file, import.meta.url), 'utf8');

test('each device instruction follows the row or control label on the signed-in device', () => {
  for (const language of LANGS) {
    useLanguage(language, JSON.parse(source(`../../i18n/${language}.json`)));
    const root = [t('rail.ik'), t('menu.settings'), t('set.gApparaten')].join(' → ');
    for (const [message, action] of [
      ['login.otherDevice', 'dev'], ['login.pairHint', 'approve'],
      ['device.linkSignedOut', 'approve'], ['invite.waitDevice', undefined],
    ] as const) {
      const shown = t(message, { path: pairPath(action), code: 'ABCD' });
      assert.ok(shown.includes(root + ' → ' + (action ? pairRow.action(action) : pairRow.label())), shown);
    }
  }
  useLanguage('nl', null);
});

test('removed sheet controls and promises do not return through markup, scripts or translations', () => {
  const ui = ['../../app.html', 'songs.ts', 'editor.ts', 'beheer.ts', '../../i18n/nl.json'].map(source).join('\n');
  for (const retired of ['⋯ → Blad', 'sAnon', 'songs.anon', 'sActions', 'headerPop', 'Live uitzenden komt later'])
    assert.ok(!ui.includes(retired), retired);
  assert.match(source('ik.ts'), /'sheetReading', t\('set\.reading'\)/);
  assert.ok(source('songs.ts').includes('toast(editShapesHint())'));
  assert.ok(editShapesHint().includes(t('set.readingChords') + ' bij ' + t('set.reading')));
});

test('the chord shape instruction names the exact reading mode in every language', () => {
  try {
    for (const language of LANGS) {
      useLanguage(language, JSON.parse(source(`../../i18n/${language}.json`)));
      const hint = editShapesHint();
      assert.ok(hint.includes(t('set.readingChords')), hint);
      assert.ok(hint.includes(t('set.reading')), hint);
    }
  } finally { useLanguage('nl', null) }
});
