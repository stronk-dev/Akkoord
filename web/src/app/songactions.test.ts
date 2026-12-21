import { test } from 'node:test';
import assert from 'node:assert/strict';
import { playsFrom, songGroups, folded, SONG_GROUPS } from './songactions.ts';

const ids = (g: ReturnType<typeof songGroups>) => g.map(x => `${x.id}: ${x.acts.map(a => a.id).join(' ')}${x.more.length ? ' | meer: ' + x.more.map(a => a.id).join(' ') : ''}`);

test('the row menu starts with status, then Spelen, the loop steps, share and manage', () => {
  const g = songGroups('row', { lid: true, plays: playsFrom(['gitaar']), status: 'suggestie' });
  assert.deepEqual(ids(g), [
    'status: st:suggestie st:uitzoeken st:oefenen st:klaar st:nietmeer',
    'play: stage setlist print',
    'prepare: edit sources fill roles',
    'practise: along practice learn train tune',
    'share: link',
    'manage: merge versions',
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
    'play: setlist print played',
    'prepare: sources ink lyrics',
    'practise: practice tune',
    'together: talk merge',
    'versions: versions',
    'share: link copyto scat space toband chordpro',
    'manage: del',
  ]);
});

test('the page menu only offers printing and discussion when their header buttons are absent', () => {
  for (const phone of [false, true]) {
    const groups = songGroups('page', { lid: true, plays: playsFrom(['zang']), has: id => phone || !['print', 'talk'].includes(id) });
    const all = groups.flatMap(g => [...g.acts, ...g.more].map(a => a.id));
    assert.equal(all.length, new Set(all).size);
    for (const id of ['edit','along','stage','roles','fill','kant']) assert.equal(all.includes(id), false);
    for (const id of ['talk','print']) assert.equal(all.includes(id), phone);
    assert.equal(all.at(-1), 'del');
  }
});
