import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spotOf, presenceLine, stateLine, goTarget, placeLabel } from './presencepure.ts';

test('presence: paths name their area and item', () => {
  assert.deepEqual(spotOf('/liedjes/12'), { area: 'Liedjes', item: 'Liedjes', kind: 'song', id: 12, root: '/liedjes' });
  assert.equal(spotOf('/liedjes')?.kind, undefined);
  assert.equal(spotOf('/setlijsten/3')?.kind, 'set');
  assert.equal(spotOf('/planner/2026-12')?.area, 'Planner');
  assert.equal(spotOf('/opnames/5/bewerken')?.id, 5);
  assert.equal(spotOf('/opnames/sessie/n2026-12-12_x_1')?.kind, undefined);
  assert.equal(spotOf('/overleg/plein/4')?.kind, 'plein');
  assert.equal(spotOf('/overleg/9')?.kind, 'conv');
  assert.equal(spotOf('/overleg/onderwerpen')?.area, 'Overleg');
  assert.ok(spotOf('/ik/privacy')?.own);
  assert.equal(spotOf('/onbekend'), null);
  assert.equal(spotOf('https://x.example/'), null);
  assert.equal(spotOf(undefined), null);
});

test('presence: the line in the top bar', () => {
  assert.equal(presenceLine('Anna', '/liedjes/12', '', 'Maybe in Time'), 'Anna · Liedjes: Maybe in Time');
  assert.equal(presenceLine('Anna', '/liedjes/12', 'edit', 'Maybe in Time'), 'Anna bewerkt Maybe in Time');
  assert.equal(presenceLine('Anna', '/setlijsten/2', '', 'Paaspop'), 'Anna · Setlijst: Paaspop');
  assert.equal(presenceLine('Anna', '/overleg/3', '', 'algemeen'), 'Anna · Overleg: #algemeen');
  assert.equal(presenceLine('Anna', '/overleg/plein/3', '', 'Gear'), 'Anna · Plein: Gear');
  assert.equal(presenceLine('Anna', '/planner', '', undefined), 'Anna · Planner');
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
