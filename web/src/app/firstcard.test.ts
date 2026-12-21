import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { LANGS, t, useLanguage, type Dict } from './i18n.ts';
import { invalReason } from './invalreason.ts';

const catalog = (lang: string): Dict => JSON.parse(readFileSync(new URL('../../i18n/' + lang + '.json', import.meta.url), 'utf8'));

test('musician card, stand-in and related privacy choices have no fallback in any supported language', () => {
  const keys = Object.keys(catalog('nl')).filter(key => /^first(card|sub|guide|book|channel|movie)\./.test(key));
  for (const lang of LANGS) {
    const dict = catalog(lang);
    useLanguage(lang, dict);
    for (const key of keys) assert.ok(dict[key]?.trim(), lang + ': ' + key);
    assert.ok(t('firstcard.tagOn', { tag: '#invaller' }).includes('#invaller'));
    assert.ok(t('firstcard.tagOff', { tag: '#invaller' }).includes('#invaller'));
    assert.ok(t('firstcard.tag').includes('#invaller'));
    const name = 'Río {day}';
    assert.ok(t('firstcard.consent', { name }).includes(name));
    assert.ok(t('firstsub.greeting', { name, day: '12/5' }).includes(name));
  }
  useLanguage('nl', null);
});

test('stand-in refusals follow account language, keep Dutch details and do not disclose blocks', () => {
  const detailed = { code: 'young', message: 'Vanaf 30 januari.' };
  for (const lang of LANGS) {
    useLanguage(lang, catalog(lang));
    assert.equal(invalReason(detailed, 'fallback'), lang === 'nl' ? detailed.message : t('firstsub.young'));
    assert.equal(invalReason({ closed: true }, 'fallback'), t('firstsub.closed'));
    assert.equal(invalReason({ code: 'region' }, 'fallback'), t('firstsub.regionFirst'));
    assert.equal(invalReason({ error: 'weekly limit' }, 'fallback'), t('firstsub.week'));
    assert.equal(invalReason({ code: 'unknown' }, 'fallback'), 'fallback');
    assert.equal(invalReason(null, 'fallback'), 'fallback');
    for (const reply of [{ reach: 'blocked' }, { band_blocked: true }]) {
      const reason = invalReason(reply, 'fallback');
      assert.notEqual(reason, 'fallback');
      assert.doesNotMatch(reason, /blok|block|bloqu|sperr/i);
    }
  }
  useLanguage('nl', null);
});
