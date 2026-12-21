import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { useLanguage, t, LANGS, type Dict } from './i18n.ts';
import { serverProblem, saveProblem } from './serverproblem.ts';

const sample = { error:'an internal diagnostic', message:'A message someone typed' };

test('only recognised machine codes become advice, scoped to the endpoint', () => {
  for (const raw of [null, '', {}, sample, {error:'stale'}, {code:'constructor'}, {code:'uiError.gig_daily'}]) {
    assert.equal(serverProblem(raw), undefined);
  }
  assert.equal(serverProblem({...sample, code:'busy'}), undefined);
  assert.equal(serverProblem({...sample, code:'busy'}, 'booking'), t('uiError.busy'));
  assert.equal(serverProblem({error:'blocked'}), undefined);
  assert.equal(serverProblem({error:'blocked'}, 'pair'), t('uiError.own_block'));
  assert.equal(serverProblem({error:'blocked', reach:'blocked'}, 'pair'), t('firstsub.blocked'));
  assert.equal(serverProblem({...sample, invites_paused:true}, 'invites'), t('uiError.invites_paused'));
  assert.equal(serverProblem(sample, 'admin'), t('uiError.admin_fields'));
  assert.equal(serverProblem({error:'unknown badge'}, 'admin'), t('uiError.badge'));
  assert.equal(serverProblem({slow:30, wait:7}, 'forum'), t('uiError.forum_wait', { seconds:7 }));
  assert.equal(serverProblem({slow:30, wait:'<unsafe>'}, 'forum'), t('uiError.gig_slow'));
});

test('server advice is translated on demand, including date-only eligibility and identical HTTP statuses', () => {
  const cases: Record<string, string> = {nl:'maart', en:'March', de:'März', fr:'mars'};
  const codes = ['gigannounce', 'topics'].flatMap(file => {
    const source = readFileSync(new URL(`../../../internal/server/${file}.go`, import.meta.url), 'utf8');
    return [...source.matchAll(/writeProblem\(w, [^,]+, "([^"]+)"/g)].map(m => m[1]);
  });
  assert.ok(codes.includes('gig_promo') && codes.includes('pin_limit'));
  const board = Object.freeze({ ...sample, code:'probation', available_from:'2027-03-12' });
  const translations = new Set<string>();
  for (const language of LANGS) {
    const dictionary: Dict = JSON.parse(readFileSync(new URL(`../../i18n/${language}.json`, import.meta.url), 'utf8'));
    useLanguage(language, dictionary);
    for (const code of codes) {
      assert.ok(dictionary['uiError.' + code], code);
      assert.equal(serverProblem({...sample, code}), dictionary['uiError.' + code]);
    }
    assert.notEqual(serverProblem({code:'gig_promo'}), serverProblem({code:'gig_daily'}));
    assert.notEqual(serverProblem({code:'gig_stale'}), serverProblem({code:'gig_open'}));
    const text = serverProblem(board, 'board')!;
    assert.ok(text.includes(cases[language]) && text.includes('12'), text);
    translations.add(text);
    assert.equal(serverProblem({...board,available_from:'not a date'},'board'), t('firstsub.probation'));
    assert.equal(serverProblem({code:'young'},'board'), t('uiError.board_later'));
    assert.equal(serverProblem({...board, reach:'probation'}), t('uiError.probation'));
    assert.equal(saveProblem(0), t('uiError.offline'));
    assert.equal(saveProblem(400), t('uiError.invalid'));
    assert.equal(saveProblem(404), t('uiError.absent'));
    assert.equal(saveProblem(500), t('uiError.save'));
  }
  useLanguage('nl', null);
  assert.equal(translations.size,4);
});
