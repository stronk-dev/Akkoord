import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { useLanguage, t, tn, type Dict } from './i18n.ts';
import { eventName, eventState, partName, dayText, todoText } from './firstday.ts';
import { commitmentPath, commitmentLabel } from './destinations.ts';
import { isoLocal } from './quorum.ts';

const today = isoLocal(new Date());
const event = { kind:'repetitie', day:today, state:'voorstel', start:'21:30', part:'avond', band:'Morgen & Co', slug:'morgen', id:34 };
const row = { group:event.slug, band:event.band, icon:'calendar', kind:'begin_planner', details:event,
  href:'/planner?event=34', title:'Repetitie vandaag', hint:'Kom je? · voorstel · 21:30' };

test('a stand-in sees the same rehearsal in the selected language across Today, search and the planner', () => {
  for (const lang of ['en','de','fr','nl'] as const) {
    const cat: Dict = JSON.parse(readFileSync(new URL(`../../i18n/${lang}.json`, import.meta.url), 'utf8'));
    useLanguage(lang, cat);
    const task = todoText(row);
    assert.equal(task.title, cat['agenda.rehearsal'] + ' ' + cat['firstday.today']);
    assert.ok(task.hint?.startsWith(cat['agenda.answerLink']));
    assert.ok(task.hint?.includes('21:30'));
    assert.equal(dayText(today), cat['firstday.today']);
    const crew = todoText({ ...row, kind:'crew', details:{kind:'sound',day:today} });
    assert.equal(crew.title, cat['myCrew.sound'] + ' · ' + cat['firstday.today']);
    assert.equal(crew.hint,cat['myCrew.path']);
    assert.equal(eventName('repetitie'), cat['agenda.rehearsal']);
    assert.equal(eventState('voorstel'), cat['firstday.proposal']);
    assert.equal(partName('avond'), cat['agenda.evening']);
    assert.equal(partName('21:30'), '21:30');
    assert.equal(commitmentLabel(event), lang === 'nl' ? event.kind : cat['agenda.rehearsal']);
    assert.equal(commitmentPath(event), '/b/morgen/afspraak/34');
    if (lang === 'nl') assert.equal(task, row);
    else {
      const confirmed = todoText({ ...row, details:{ ...event, state:'bevestigd' } });
      assert.equal(confirmed.hint, cat['agenda.answerLink'] + ' · 21:30');
      assert.equal(todoText({ ...row, kind:'roles' }).title, t('firstday.roles', { name:event.band }));
      const set = todoText({ ...row, kind:'begin_set', details:{ day:today, n:2, name:'Repetitie van Morgen' } });
      assert.equal(set.hint, 'Repetitie van Morgen · ' + tn('firstday.song', 2));
      assert.equal(todoText({ ...row, kind:'begin_planner', details:undefined }).title, row.title);
    }
  }
  assert.equal(row.details.state, 'voorstel');
  assert.equal(row.href, '/planner?event=34');
});

test('a newcomer in a nearly empty band and an admin with nothing waiting read their rows in their language (E57)', async () => {
  const { roleText } = await import('./firstday.ts');
  for (const lang of ['en','de','fr','nl'] as const) {
    const cat: Dict = JSON.parse(readFileSync(new URL(`../../i18n/${lang}.json`, import.meta.url), 'utf8'));
    useLanguage(lang, cat);
    const add = { group:'b', band:'De Demoband', icon:'note', kind:'begin_add', details:{ n:2 }, href:'/liedjes', title:'Zet er een liedje in', hint:'Nu 2 liedjes · plakken, een bestand of opzoeken' };
    const propose = { ...add, kind:'begin_propose', details:undefined, href:'/liedjes?voorstel=1', title:'Stel een liedje voor', hint:'De band luistert en kiest samen' };
    const calm = { role:'admin' as const, text:'Niets wacht op je · naar Beheer', href:'/beheer', calm:true };
    const busy = { role:'admin' as const, text:'Beheer · 1 bandaanvraag · 2 problemen', href:'/beheer', counts:{ requests:1, problems:2 } };
    assert.equal(todoText(add).title, cat['firstday.addTitle']);
    assert.equal(todoText(add).hint, tn('firstday.addHintN', 2));
    assert.equal(todoText({ ...add, details:{ n:0 } }).hint, lang === 'nl' ? add.hint : cat['firstday.addHint']);
    assert.equal(todoText(propose).title, cat['firstday.proposeTitle']);
    assert.equal(todoText(propose).hint, cat['firstday.proposeHint']);
    assert.equal(roleText(calm), cat['firstday.adminCalm']);
    assert.equal(roleText(busy), lang === 'nl' ? busy.text : [cat['firstday.admin'], tn('firstday.adminWaits.requests', 1), tn('firstday.adminWaits.problems', 2)].join(' · '));
  }
});

test('no message names a place that is gone (E57): Sessies, "only Ik" for someone in no band', () => {
  for (const lang of ['nl','en','de','fr'] as const) {
    const cat: Dict = JSON.parse(readFileSync(new URL(`../../i18n/${lang}.json`, import.meta.url), 'utf8'));
    const word = { nl:'Sessies', en:'Sessions', de:'Sessions', fr:'Sessions' }[lang];
    for (const k of ['uiAgenda.nogNietGespeeldLegDe', 'uiBand.sessiesOfSceneEenNotitie']) assert.ok(!cat[k].includes(word), `${lang} ${k}: ${cat[k]}`);
    assert.ok(cat['wait.noneBody'].includes('href="/"') && cat['wait.noneBody'].includes('href="/ik"'), `${lang} wait.noneBody names Vandaag and Ik`);
    for (const k of ['rail.ikTip', 'menu.ikHint']) assert.ok(cat[k].includes(cat['ik.tabWbw'].toLowerCase()) || cat[k].includes(cat['ik.tabWbw']), `${lang} ${k} names Wie betaalde wat: ${cat[k]}`);
  }
});

test('a chosen band reads Bevestig jullie regel on Vandaag in every language (A1 1D)', () => {
  const regel = { group:'kraaien', band:'De Kraaien', icon:'check', kind:'regel', details:{ day:today }, href:'/afspraak/7', title:'Bevestig jullie regel', hint:'Bemiddeling · vandaag' };
  for (const lang of ['en','de','fr','nl'] as const) {
    const cat: Dict = JSON.parse(readFileSync(new URL(`../../i18n/${lang}.json`, import.meta.url), 'utf8'));
    useLanguage(lang, cat);
    const task = todoText(regel);
    if (lang === 'nl') { assert.equal(task, regel); continue }
    assert.equal(task.title, cat['mediation.confirmLine']);
    assert.equal(task.hint, t('mediation.confirmHint', { day:cat['firstday.today'] }));
  }
});
