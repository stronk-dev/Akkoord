import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { useLanguage } from './i18n.ts';
import { STEP_NAME } from './spoor.ts';
import { STATUSES, statusLabel, statusFromText } from '../song/edit.ts';
import { UNTITLED_IMPORT, readImport } from '../song/import.ts';
import assert from 'node:assert/strict';
import { sheetTempo, playsFrom, songGroups, folded, SONG_GROUPS, studyFirst, STUDY_ACTS } from './songactions.ts';

const ids = (g: ReturnType<typeof songGroups>) => g.map(x => `${x.id}: ${x.acts.map(a => a.id).join(' ')}${x.more.length ? ' | meer: ' + x.more.map(a => a.id).join(' ') : ''}`);

test('the row menu starts with status, then Spelen, the loop steps, share and manage', () => {
  const g = songGroups('row', { lid: true, plays: playsFrom(['gitaar']), status: 'suggestie' });
  assert.deepEqual(ids(g), [
    'status: st:suggestie st:uitzoeken st:oefenen st:klaar st:nietmeer',
    'play: stage setlist reserve print',
    'prepare: edit sources fill roles',
    'practise: along practice learn train tune',
    'share: link otherband',
    'manage: tags merge versions',
  ]);
});

test('Spelen (Podium) always follows the status; the other steps follow the loop', () => {
  const order = (status: string) => songGroups('row', { lid: true, plays: playsFrom([]), status }).map(g => g.id).join(' ');
  assert.equal(order('uitzoeken'), 'status play prepare practise share manage');
  assert.equal(order('oefenen'), 'status play practise prepare share manage');
  assert.equal(order('klaar'), 'status play practise prepare share manage');
});

test('a drummer gets the grips and the tuner under Meer, never hidden', () => {
  const p = playsFrom(['drums']);
  assert.deepEqual(p, { known: true, chords: false, tuning: false });
  const g = songGroups('row', { lid: true, plays: p }).find(g => g.id === 'practise')!;
  assert.deepEqual(g.acts.map(a => a.id), ['along', 'practice', 'learn']);
  assert.deepEqual(g.more.map(a => a.id), ['train', 'tune']);
});

test('a bass player tunes but has no grips; a singer gets neither', () => {
  const bas = songGroups('row', { lid: true, plays: playsFrom(['Basgitaar']) }).find(g => g.id === 'practise')!;
  assert.deepEqual(bas.more.map(a => a.id), ['train']);
  const zang = songGroups('page', { lid: true, plays: playsFrom(['zang']) }).find(g => g.id === 'practise')!;
  assert.deepEqual(zang.more.map(a => a.id), ['train', 'tune']);
});

test('no roles or one we cannot place folds nothing; a guitarist sees all', () => {
  for (const roles of [[], ['theremin'], ['zang', 'theremin'], ['drums', 'slaggitaar']]) {
    const p = playsFrom(roles);
    assert.ok(SONG_GROUPS.every(g => g.acts.every(a => !folded(a, p))), roles.join());
  }
  // Percussion is on the one list now: a singer who plays percussion has no chord instrument.
  assert.deepEqual(playsFrom(['zang', 'percussie']), { known: true, chords: false, tuning: false });
});

test('Liedacties leaves out what the song page shows elsewhere; lid-only items follow the tier', () => {
  const g = songGroups('page', { lid: false, plays: playsFrom([]), status: 'klaar', has: id => id !== 'train' });
  assert.deepEqual(ids(g), [
    'play: setlist reserve print played',
    'prepare: sources mynotes lyrics',
    'practise: practice tune',
    'together: talk',
    'versions: versions',
    'share: link otherband toband scat chordpro',
    'manage: tags merge del',
  ]);
});

test('the click uses the written tempo or the drummer’s practice tempo, with song assignments first', () => {
  assert.equal(sheetTempo(93, ['drums'], []),93);
  assert.equal(sheetTempo(0, ['drums'], ['gitaar']),100);
  assert.equal(sheetTempo(0, ['gitaar'], ['drums']),0);
  assert.equal(sheetTempo(0, [], ['drums']),100);
  assert.equal(sheetTempo(0, [], []),0);
});

test('visible toolbar actions stay out of the song menu', () => {
  for (const phone of [false, true]) {
    const groups = songGroups('page', { lid: true, plays: playsFrom(['zang']), has: id => phone || !['print','talk'].includes(id) });
    const all = groups.flatMap(g => [...g.acts, ...g.more].map(a => a.id));
    assert.equal(all.length, new Set(all).size);
    for (const id of ['edit','along','stage','roles','fill','kant']) assert.equal(all.includes(id), false);
    assert.equal(all.includes('talk'), phone);
    assert.equal(all.includes('print'), phone);
    for (const id of ['train','practice']) assert.ok(all.includes(id));
    assert.equal(all.at(-1), 'del');
  }
});

test('song and recording labels refresh on language changes while source values remain stable', () => {
  const values = ['Suggestie', 'Uitzoeken', 'Oefenen', 'Klaar', 'Niet meer'];
  try {
    for (const lang of ['en', 'fr', 'de', 'nl'] as const) {
      const cat = JSON.parse(readFileSync(new URL(`../../i18n/${lang}.json`, import.meta.url), 'utf8'));
      useLanguage(lang, cat);
      assert.equal(STEP_NAME.oefenen, cat['songs.stOefenen']);
      const items = SONG_GROUPS.find(g => g.id === 'status')!.acts;
      assert.deepEqual(items.map(item => item.label), ['Suggestie','Uitzoeken','Oefenen','Klaar','Nietmeer'].map(key => cat['songs.st'+key]));
      assert.deepEqual(STATUSES.map(([key]) => statusLabel(key)), values);
      for (const [key,label] of STATUSES) assert.equal(statusFromText(label), key);
      assert.equal(statusFromText('Instuderen'), 'oefenen');
      assert.equal(readImport('Am G F C').title, UNTITLED_IMPORT);
    }
  } finally { useLanguage('nl', null) }
});

test('a read-only band (S38): the row and page menus keep reading, playing and sharing, never a change', () => {
  const row = songGroups('row', { lid: true, plays: playsFrom(['gitaar']), status: 'suggestie', readonly: true });
  assert.deepEqual(ids(row), [
    'play: stage print',
    'prepare: sources roles',
    'practise: along train tune',
    'share: link',
    'manage: versions',
  ]);
  const page = songGroups('page', { lid: true, plays: playsFrom(['zang']), readonly: true }).flatMap(g => [...g.acts, ...g.more].map(a => a.id));
  for (const id of page) assert.ok(!['ink', 'lyrics', 'del', 'setlist', 'tags', 'learn', 'practice', 'scat', 'copyto'].includes(id), id);
  assert.ok(page.includes('print') && page.includes('link'));
});

test('S53: one way to another band, Samenvoegen under Beheren', () => {
  const page = songGroups('page', { lid: true, plays: playsFrom(['gitaar']), has: id => id !== 'toband' });
  const all = page.flatMap(g => [...g.acts, ...g.more].map(a => a.id));
  assert.equal(all.filter(id => ['otherband', 'copyto', 'space', 'toband'].includes(id)).join(), 'otherband');
  assert.equal(page.find(g => g.id === 'together')!.acts.map(a => a.id).join(), 'talk');
  assert.deepEqual(page.find(g => g.id === 'manage')!.acts.map(a => a.id), ['tags', 'merge', 'del']);
  // A song only on this device: Naar de band, nothing else to another band.
  const local = songGroups('page', { lid: false, plays: playsFrom([]), has: id => id === 'toband' || id === 'print' });
  assert.deepEqual(local.flatMap(g => g.acts.map(a => a.id)), ['print', 'toband']);
});

test('on a phone the study verbs head the song ⋯ sheet, in the row order (integ-93)', () => {
  const groups = songGroups('page', { lid: true, plays: playsFrom(['gitaar']) });
  const phone = studyFirst(groups);
  assert.equal(phone[0].id, 'study');
  assert.deepEqual(phone[0].acts.map(a => a.id), ['sources', 'practice', 'train', 'learn']);
  const rest = phone.slice(1).flatMap(g => [...g.acts, ...g.more].map(a => a.id));
  for (const a of STUDY_ACTS) assert.ok(!rest.includes(a), `${a} only once`);
  assert.equal(phone.slice(1).flatMap(g => g.acts).length + 4, groups.flatMap(g => g.acts).length, 'nothing else moves or goes');
  // A singer: Oefen grepen stays folded under Meer, the other three still lead.
  const zang = studyFirst(songGroups('page', { lid: false, plays: playsFrom(['zang']) }));
  assert.deepEqual(zang[0].acts.map(a => a.id), ['sources', 'practice']);
  assert.ok(zang.some(g => g.more.some(a => a.id === 'train')));
  // Nothing to study (the verbs are on screen): the groups stay as they are.
  const none = songGroups('page', { lid: true, plays: playsFrom(['gitaar']), has: a => !STUDY_ACTS.includes(a) });
  assert.deepEqual(studyFirst(none), none);
});
