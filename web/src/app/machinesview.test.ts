import { test } from 'node:test';
import assert from 'node:assert/strict';
import { summaryText, cellText, rowStatus, whyText, rowTitle, poolClasses, poolHolds, type OvSummary } from './machinesview.ts';

const base = (): OvSummary => ({only_app: false, problems: [], waiting: [], does: [], reserve: []});

test('only Deze server', () => {
  assert.deepEqual(summaryText({summary: {...base(), only_app: true}}), {level: 'ok', text: 'Alles draait op deze server.'});
});

test('all fine: who does what, and Deze server does the rest', () => {
  const s = {...base(), does: [{machine: 'm1', name: 'kelder', subjects: ['recordings', 'catalogue']}, {machine: 'm2', name: 'gpu-doos', subjects: ['parts', 'video']}], reserve: ['audio']};
  assert.equal(summaryText({summary: s}).text,
    'Alles in orde. kelder bewaart kopieën van opnames en de catalogus; gpu-doos maakt Partijen en videokopieën; Deze server doet de rest en springt in.');
  const idle = {...base(), does: [{machine: 'm1', name: 'schuur', subjects: []}]};
  assert.equal(summaryText({summary: idle}).text, 'Alles in orde. schuur doet nog niets; Deze server doet de rest.');
});

test('a problem comes first, with its consequences merged', () => {
  const since = new Date(2026, 11, 18, 14, 2).getTime() / 1000;
  const s = {...base(), does: [{machine: 'm1', name: 'gpu-doos', subjects: ['audio']}], problems: [{machine: 'm1', name: 'gpu-doos', code: 'unreachable' as const, since,
    consequences: [{subject: 'job:peaks', code: 'app_takes_over' as const, delay_s: 60}, {subject: 'job:proxy', code: 'app_takes_over' as const, delay_s: 60},
      {subject: 'job:parts', code: 'waits' as const, waiting: 3}]}]};
  const r = summaryText({summary: s}, since + 60);
  assert.equal(r.level, 'warn');
  assert.equal(r.text, 'gpu-doos is niet bereikbaar sinds 14:02; Deze server neemt golfvormen en luisterkopieën over na 1 min; Partijen wachten (3): geen andere machine kan het.');
});

test('cells and rows in a few words', () => {
  assert.equal(cellText({mark: 'reserve', delay_s: 600}), 'reserve na 10 min');
  assert.equal(cellText({mark: 'does', running: 2}), '2 bezig');
  assert.equal(cellText({mark: 'no', why: 'no_model'}), 'geen model');
  assert.equal(cellText({mark: 'fixed', why: 'location'}), 'altijd hier');
  assert.equal(rowStatus({subject: 'job:peaks', group: 'make', held: true, can: true, reserve_s: 60}, true), 'reserve na 1 min');
  assert.match(whyText('no_folder', 'class:catalogue', 'kelder'), /kelder heeft geen catalogusmap/);
  assert.match(whyText('upload', 'job:probe', 'Deze server'), /altijd eerst hier binnenkomt/);
  assert.match(whyText('location', 'job:mclean', 'Deze server'), /locatiegegevens uit foto’s en video’s/);
  assert.equal(whyText('song', 'job:align', 'Deze server'), '');
  assert.equal(rowTitle({subject: 'job:mclean'}, true), 'Locatie weghalen');
});

test('media and backups are Bewaren rows; the catalogue without datasets is off', () => {
  const s = {...base(), does: [{machine: 'm1', name: 'kelder', subjects: ['recordings', 'media', 'backups']}]};
  assert.equal(summaryText({summary: s}).text,
    'Alles in orde. kelder bewaart kopieën van opnames, foto’s en back-ups; Deze server doet de rest.');
  assert.equal(rowTitle({subject:'class:video'},true),'Video’s');
  assert.match(summaryText({summary:{...s,does:[{machine:'m1',name:'kelder',subjects:['video_original']}]}}).text,/kelder bewaart video’s/);
  assert.equal(cellText({mark: 'off', why: 'none'}), 'Uit');
  assert.equal(rowStatus({subject: 'class:backups', group: 'keep', held: true, can: true, status: 'sealed'}, false), 'versleuteld');
  assert.match(whyText('backups_elsewhere', 'class:backups', 'Deze server'), /Kies een back-upmap op een andere schijf of S3 bij Bewaken → Back-up, of vink Back-ups aan op een machine/);
  assert.match(whyText('media', 'class:media', 'Deze server'), /gaan mee met Opnames/);
});

test('with a storage machine, Deze server’s originals say where they are', () => {
  assert.equal(whyText('storage_choice', 'class:recordings', 'Deze server'), 'Originelen staan hier.');
  assert.match(whyText('storage_choice', 'class:media', 'Deze server'), /gaan ze mee met Opnames/);
  assert.match(whyText('originals', 'class:recordings', 'Deze server'), /kies dat bij Opnames op de kaart/);
  assert.match(whyText('storage_off', 'class:recordings', 'kelder'), /AKKOORD_MACHINES_LISTEN/);
  assert.equal(rowStatus({subject: 'class:recordings', group: 'keep', held: true, can: true, status: 'returning'}, false), 'wordt teruggehaald');
  assert.match(whyText('on_machine', 'class:recordings', 'Deze server'), /alleen op de machine/i);
  assert.equal(cellText({mark: 'fixed', why: 'storage_choice'}), 'hier');
  assert.equal(cellText({mark: 'no', why: 'on_machine'}), 'op de machine');
  assert.equal(rowStatus({subject: 'class:recordings', group: 'keep', held: true, can: true, status: 'original'}, false), 'origineel');
});

test('worker failures keep machine names and installation flags while translating status and jobs', async () => {
  const { readFileSync } = await import('node:fs');
  const { useLanguage } = await import('./i18n.ts');
  const { reasonLabels, jobTimes } = await import('./jobsview.ts');
  try {
    for (const language of ['en', 'de', 'fr'] as const) {
      const dict = JSON.parse(readFileSync(new URL(`../../i18n/${language}.json`, import.meta.url), 'utf8'));
      useLanguage(language, dict);
      const summary = base();
      summary.problems.push({machine:'m1', name:'Zolder', code:'paused', consequences:[{subject:'job:peaks',code:'app_takes_over',delay_s:60}]});
      const result = summaryText({summary});
      assert.equal(result.level, 'warn');
      assert.ok(result.text.startsWith('Zolder ' + dict['journeyAdmin.workerPaused']));
      assert.ok(result.text.includes(dict['journeyAdmin.workerWaves']));
      assert.match(whyText('no_folder', 'class:catalogue', 'Zolder'), /Zolder.*CATALOGUE=…/);
      assert.match(whyText('no_folder', 'class:recordings', 'Zolder'), /Zolder.*STORE=…/);
      assert.equal(reasonLabels.disk, dict['journeyAdmin.workerDisk']);
      assert.equal(reasonLabels.timeout, dict['journeyAdmin.workerTimeout']);
      assert.equal(jobTimes({state:'failed', ran_ms:3000, since:0, attempt:2},5000).took,dict['journeyAdmin.workerStop'].replace('{time}','3 s'));
    }
  } finally { useLanguage('nl', null) }
});

test('summaryText: machines not yet pointed at a moved listener come first', () => {
  const summary = {...base(), does:[{machine:'m1',name:'kluis',subjects:['backups']}]};
  const repoint = {code:'AKP1-X', from:['127.0.0.1:1'], at:1, waiting:[{id:'m1',name:'kluis',seen:0}]};
  assert.deepEqual(summaryText({summary, repoint}), {level:'warn', text:'Nog niet naar het nieuwe adres van deze server verwezen: kluis.'});
  assert.equal(summaryText({summary, repoint:{...repoint, waiting:[]}}).level, 'ok');
});

test('a machine folder offered without classes holds nothing and breaks nothing', () => {
  assert.deepEqual(poolClasses({}), []);
  assert.deepEqual(poolClasses({classes: null}), []);
  assert.deepEqual(poolClasses({classes: ['recordings']}), ['recordings']);
  assert.equal(poolHolds([{id: 'p1'}, {classes: ['catalogue']}], 'catalogue'), true);
  assert.equal(poolHolds([{id: 'p1'}], 'recordings'), false);
  assert.equal(poolHolds(undefined, 'recordings'), false);
});
