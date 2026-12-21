import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { LANGS, useLanguage, type Dict } from './i18n.ts';
import { blockLabel, layout, legend } from './setcurve.ts';
import { clockText, dayLines } from './settimes.ts';
import { practiceStaff } from './oefenmaten.ts';
import { changeHint } from './practicecopy.ts';

const source = (file:string) => readFileSync(new URL(file,import.meta.url),'utf8');
const catalogs = Object.fromEntries(LANGS.map(lang => [lang, JSON.parse(source(`../../i18n/${lang}.json`)) as Dict]));
const shell = source('../../app.html');
const panel = (id:string, end:string) => shell.slice(shell.indexOf(`id="${id}"`),shell.indexOf(`id="${end}"`));
const shared = existsSync(new URL('firstday.ts',import.meta.url)) ? ['firstday'] : [];
const areas: Record<string,string[]> = {
  today: ['today','tiles',...shared],
  day: ['afspraak','settimes','repetitie','needs','moments','potrooms',...shared],
  planner: ['planner',...shared],
  search: ['search','destinations',...shared],
  core: ['core'],
  songs: ['songs','stagepack'],
  setlists: ['setlists','setcurve','sethints','settimes'],
  practice: ['practice','practicecopy','oefenmaten','workparts'],
  musician: ['muzikant'],
  standIn: ['invaller','scenevoorjou','scenemaat'],
};
const markup: Record<string,string> = {
  songs: panel('vSongs','vSets') + panel('stage','inkBar'),
  setlists: panel('vSets','vPrac'),
};

// This measures untranslated catalogue entries at each point of use.
// A literal left outside the catalogue needs a separate UI check below.
test('first-week pages have every referenced message in each language without fallback', t => {
  const namespaces = new Set(Object.keys(catalogs.nl).map(key => key.split('.')[0]));
  for (const [area,files] of Object.entries(areas)) {
    const text = files.map(f => source(f+'.ts')).join('\n') + (markup[area] ?? '');
    const keys = new Set<string>();
    for (const [,ns,key] of text.matchAll(/'(\w+)\.(\w+)'/g)) {
      if (namespaces.has(ns)) keys.add(ns+'.'+key);
    }
    for (const [,key] of text.matchAll(/\b(?:t|tn|tr|tx|translate|msg)\(\s*'(\w+\.\w+)'/g)) keys.add(key);
    for (const [,key] of text.matchAll(/\bdata-i18n(?:-\w+)?="(\w+\.\w+)"/g)) keys.add(key);
    const plural = new Set(Array.from(text.matchAll(/\btn\('(\w+\.\w+)'/g), m => m[1]));
    if (!keys.size) { t.diagnostic(area+' has no catalogue references'); continue }
    for (const lang of LANGS) {
      const categories = new Intl.PluralRules(lang).resolvedOptions().pluralCategories;
      const required = [...keys].flatMap(k => plural.has(k)
        ? [...(k in catalogs.nl ? [k] : []), ...categories.map(c => k+'_'+c)] : [k]);
      const missing = required.filter(k => !catalogs[lang][k]?.trim());
      t.diagnostic(`${area} ${lang}: ${required.length} references, ${missing.length} missing`);
      assert.deepEqual(missing, [], area+' '+lang);
    }
  }
});

test('set and practice templates keep labels, control hints and toast messages in the catalogue', () => {
  for (const file of ['practice','workparts','oefenmaten','setlists','setcurve','stagepack']) {
    const ui = source(file+'.ts').split('\n').filter(line => !line.trim().startsWith('//')).join('\n');
    const leaks = [...ui.matchAll(/\b(?:aria-label|placeholder|data-tip)="([A-Za-z][^"]*)"|>([A-Z][a-zà-ÿ][^<>$`]{1,60})<|\btoast\('([A-Za-z][^']*)'/g)];
    assert.deepEqual(leaks.map(m => m[0]), [], file);
  }
});

test('set and practice render in the chosen language even after switching back to Dutch', () => {
  for (const lang of ['fr','de','en','nl'] as const) {
    const c = catalogs[lang];
    useLanguage(lang, c);
    const curve = layout([
      {pos:0,song:1,title:'Twee zeeën',key:'A#m7',sec:150,bpm:95},
      {pos:1,song:2,title:'Zomerwind',key:'G',sec:120,bpm:140},
    ], 900);
    assert.ok(curve.words.includes(c['setlist.curveName']));
    assert.ok(legend(curve).includes(c['setlist.legend']));
    const label = blockLabel(curve.blocks[0]);
    assert.ok(label.includes('Twee zeeën') && label.includes('A♯m7') && label.includes(c['setlist.openSong']),label);
    assert.equal(dayLines({doors:'19:30'},null)[0].what,c['chart.doors']);
    assert.ok(clockText({breakLeft:null,toBreak:null,toEnd:240,delta:0}).includes(c['chart.onTime']));
    const meter = practiceStaff([], '2026-12-01', '2026-12-15', 3, c['learn.start']);
    assert.ok(meter.includes(c['learn.meter']) && meter.includes(c['learn.repeat']));
    assert.equal(changeHint('barré erbij'), c['learn.barOn']);
    assert.ok(changeHint('pink schuift over de snaar').includes(c['learn.little']));
    assert.equal(changeHint('2 vingers verplaatsen'),c['learn.move_other'].replace('{n}','2'));
  }
});
