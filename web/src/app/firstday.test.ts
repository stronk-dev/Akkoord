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
