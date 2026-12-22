import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { useLanguage } from './i18n.ts';
import assert from 'node:assert/strict';
import { placeHits, preferredHit, registerPlaces } from './places.ts';

test('pedaal finds the pedal setting first', () => {
  const h = placeHits('pedaal');
  assert.equal(h[0]?.title, 'Pedaal');
  assert.equal(h[0]?.href, '/ik/instellingen');
});

test('synonyms and accents: bluetooth, uitnodigen, Uitnodiging', () => {
  assert.ok(placeHits('bluetooth').some(p => p.title === 'Pedaal'));
  assert.ok(placeHits('uitnodigen').some(p => p.title === 'Iemand uitnodigen'));
  assert.ok(placeHits('UITNODIGING').some(p => p.title === 'Iemand uitnodigen'));
});

test('contact requests open the inbox while block settings stay in Privacy', () => {
  assert.equal(placeHits('contactverzoeken')[0]?.href, '/overleg/inbox#pvIn');
  assert.equal(placeHits('geblokkeerd')[0]?.href, '/ik/privacy');
});

test('the release search separates my recordings from the band channel', () => {
  assert.equal(placeHits('mijn releases')[0]?.href, '/ik/opnames#releases');
  assert.equal(placeHits('take uitbrengen')[0]?.href, '/band/bandpagina#uitgaven');
  const hits = placeHits('uitbrengen').map(p => p.href);
  assert.ok(hits.includes('/ik/opnames#releases') && hits.includes('/band/bandpagina#uitgaven'));
});

test('settings from Ik register themselves', () => {
  registerPlaces([{ title: 'Podiumlicht', where: 'Ik → Instellingen → Podium en app', href: '/ik/instellingen', at: '[data-field="stageLight"]', words: 'Amber op zwart' }]);
  assert.equal(placeHits('podiumlicht')[0]?.title, 'Podiumlicht');
  assert.ok(placeHits('amber').some(p => p.title === 'Podiumlicht'));
});

test('one letter or nothing finds nothing', () => {
  assert.deepEqual(placeHits('p'), []);
  assert.deepEqual(placeHits('zzqx'), []);
});

test('a topic title outranks a setting keyword, but equal titles keep the choice open', () => {
  const title = 'Snaren voor de bas';
  const setting = { title: 'Instrument' }, topic = { title };
  assert.equal(preferredHit(' SNAREN voor de bas ', [setting, topic]), topic);
  assert.equal(preferredHit(title, [setting, topic, { title }]), undefined);
  assert.equal(preferredHit('snaren', [setting, topic]), undefined);
  assert.equal(preferredHit('snaren', [setting]), setting);
  assert.equal(preferredHit(title, []), undefined);
});

test('returning members can find the account recovery row by its name', () => {
  const [hit] = placeHits('Ik had al een account');
  assert.equal(hit?.href, '/ik/account');
  assert.equal(hit?.at, '[data-row=return]');
});

test('band searches keep both the translated setting path and the original Dutch keyword', () => {
  try {
    for (const lang of ['en', 'de', 'fr'] as const) {
      const c = JSON.parse(readFileSync(new URL('../../i18n/' + lang + '.json', import.meta.url), 'utf8'));
      useLanguage(lang, c);
      const settings = c['rail.band'] + ' → ' + c['menu.settings'];
      for (const [label, dutch, path, where] of [
        ['bandtab.pot', 'Pot', '/band/geld', c['rail.band']],
        ['bandset.plan', 'Plan en gebruik', '/band/instellingen#plan', settings],
        ['bandset.name', 'Bandnaam', '/band/instellingen#bandnaam', settings],
        ['bandset.admit', 'Wie laat iemand toe', '/band/instellingen#nieuweLeden', settings + ' → ' + c['bandset.access']],
        ['bandset.close', 'Band opheffen', '/band/instellingen#opheffen', settings + ' → ' + c['set.gIngrijpend']],
      ]) {
        for (const query of [c[label], dutch]) {
          const hit = placeHits(query).find(h => h.href === path);
          assert.equal(hit?.title, c[label], lang + ' ' + query);
          assert.equal(hit?.where, where);
        }
      }
      assert.ok(c['plans.grace'].includes(settings + ' → ' + c['bandset.plan']));
    }
  } finally { useLanguage('nl', null) }
});

test('Enter at rehearsal recognises a chart among its takes but does not choose between bands', () => {
  const song = {title:'Zomerregen', kind:'song', band:'Een'};
  const take = {...song, kind:'recording'};
  assert.equal(preferredHit('zomerregen', [take, song]), song);
  assert.equal(preferredHit('zomerregen', [take, song, {...song, band:'Twee'}]), undefined);
  assert.equal(preferredHit('zomerregen', [take, {...take}]), undefined);
});
