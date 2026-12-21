import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spotOf, presenceLine, stateLine, goTarget, placeLabel } from './presencepure.ts';

test('presence: paths name their area and item', () => {
  assert.deepEqual(spotOf('/liedjes/12'), { area: 'Liedjes', item: 'Liedjes', kind: 'song', id: 12, root: '/liedjes' });
  assert.equal(spotOf('/liedjes')?.kind, undefined);
  assert.equal(spotOf('/setlijsten/3')?.kind, 'set');
  assert.equal(spotOf('/planner/2026-12')?.area, 'Agenda');
  assert.equal(spotOf('/opnames/5/bewerken')?.id, 5);
  assert.equal(spotOf('/opnames/sessie/n2026-12-12_x_1')?.kind, undefined);
  assert.equal(spotOf('/scene/plein/4')?.kind, 'plein');
  assert.equal(spotOf('/overleg/9')?.kind, 'conv');
  assert.equal(spotOf('/overleg/onderwerpen')?.area, 'Overleg');
  assert.ok(spotOf('/ik/privacy')?.own);
  assert.equal(spotOf('/onbekend'), null);
  assert.equal(spotOf('https://x.example/'), null);
  assert.equal(spotOf(undefined), null);
});

test('presence: singing, playing along and timed drills name only a visible song', () => {
  assert.equal(presenceLine('Anna', '/liedjes/12', 'play', 'Zomer'), 'Anna speelt mee met Zomer');
  assert.equal(presenceLine('Anna', '/liedjes/12', 'sing', 'Zomer'), 'Anna zingt mee met Zomer');
  assert.equal(presenceLine('Anna', '/liedjes/12', 'sing', null), 'Anna zingt mee · Liedjes');
  assert.equal(presenceLine('Anna', '/oefenen', 'practice'), 'Anna oefent');
  assert.equal(presenceLine('Anna', '/ik/account', 'sing', 'Zomer'), 'Anna · eigen instellingen');
  assert.equal(presenceLine('Anna', '/liedjes/12', 'constructor', null), 'Anna · Liedjes');
});

test('presence: the line in the top bar', () => {
  assert.equal(presenceLine('Anna', '/liedjes/12', '', 'Maybe in Time'), 'Anna · Liedjes: Maybe in Time');
  assert.equal(presenceLine('Anna', '/liedjes/12', 'edit', 'Maybe in Time'), 'Anna bewerkt Maybe in Time');
  assert.equal(presenceLine('Anna', '/setlijsten/2', '', 'Paaspop'), 'Anna · Setlijst: Paaspop');
  assert.equal(presenceLine('Anna', '/overleg/3', '', 'algemeen'), 'Anna · Overleg: #algemeen');
  assert.equal(presenceLine('Anna', '/scene/plein/3', '', 'Gear'), 'Anna · Plein: Gear');
  assert.equal(presenceLine('Anna', '/planner', '', undefined), 'Anna · Agenda');
  assert.equal(presenceLine('Anna', '/grepen', '', undefined), 'Anna · Grepen');
  // Not visible to the viewer: the area only.
  assert.equal(presenceLine('Anna', '/opnames/7', '', null), 'Anna · Opnames');
  assert.equal(presenceLine('Anna', '/opnames/7', 'listen', null), 'Anna luistert · Opnames');
  assert.equal(presenceLine('Anna', '/overleg/3', '', null), 'Anna · Overleg');
  assert.equal(presenceLine('Anna', '/ik/account', 'edit', 'x'), 'Anna · eigen instellingen');
  assert.equal(presenceLine('Anna', undefined, undefined), 'Anna heeft Akkoord open');
  assert.equal(placeLabel(spotOf('/liedjes/1')!, ''), 'Liedjes');
});

test('presence: Ga erheen only where the viewer may go', () => {
  assert.equal(goTarget('/liedjes/12', 'X'), '/liedjes/12');
  assert.equal(goTarget('/opnames/7', null), '/opnames');
  assert.equal(goTarget('/planner/2026-12'), '/planner/2026-12');
  assert.equal(goTarget('/ik/privacy'), '');
  assert.equal(goTarget('/beheer'), '');
  assert.equal(goTarget(undefined), '');
});

test('a hidden page and one that just left say so, never where', () => {
  assert.equal(stateLine('Anna', 'away'), 'Anna · op de achtergrond');
  assert.equal(stateLine('Anna', 'left'), 'Anna · net nog hier');
});

test('device: tabs share one view of where the device is', async () => {
  const { deviceView, streamMode, retryDelay } = await import('./presencepure.ts');
  const tab = (id: string, o: Partial<import('./presencepure.ts').TabState>) => ({ id, vis: false, since: 0, bg: false, where: '', doing: '', seen: 0, at: 1000, ...o });
  // A hidden leader and a visible follower: the device is visible, where the follower is.
  let d = deviceView([tab('a', { since: 500, where: '/planner' }), tab('b', { vis: true, where: '/liedjes', seen: 900 })], 1000);
  assert.deepEqual(d, { vis: true, since: 0, bg: false, where: '/liedjes', doing: '' });
  assert.equal(streamMode(d, false), 'vis');
  // Two visible tabs: the busiest wins, then the one looked at last.
  d = deviceView([tab('a', { vis: true, where: '/planner', seen: 990 }), tab('b', { vis: true, where: '/liedjes/3', doing: 'edit', seen: 10 })], 1000);
  assert.equal(d.where, '/liedjes/3'); assert.equal(d.doing, 'edit');
  d = deviceView([tab('a', { vis: true, where: '/planner', seen: 10 }), tab('b', { vis: true, where: '/liedjes', seen: 990 })], 1000);
  assert.equal(d.where, '/liedjes');
  // All hidden: away since the last tab went to the background; withheld places stay empty.
  d = deviceView([tab('a', { since: 300 }), tab('b', { since: 700, bg: true })], 1000);
  assert.deepEqual(d, { vis: false, since: 700, bg: true, where: '', doing: '' });
  assert.equal(streamMode(d, false), 'away:700');
  assert.equal(streamMode(d, true), 'bg');
  assert.equal(streamMode({ ...d, bg: false }, true), '');
  // A tab not heard from in a while no longer counts; the leader's own state always does.
  d = deviceView([tab('a', { since: 300, at: 0 }), tab('b', { vis: true, where: '/x', at: 0 })], 500_000);
  assert.equal(d.vis, false);
  // Retries double up to a minute, spread around the nominal delay.
  assert.equal(retryDelay(0, 0.5), 2000);
  assert.equal(retryDelay(1, 0), 2000);
  assert.equal(retryDelay(10, 0.5), 60_000);
  assert.ok(retryDelay(3, 0) < retryDelay(3, 0.99));
});
