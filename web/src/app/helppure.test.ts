import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { placeOf, helpIds } from './helppure.ts';

const nl = JSON.parse(readFileSync(new URL('../../i18n/nl.json', import.meta.url), 'utf8')) as Record<string, string>;

test('each address names the explanation of its place (I20 design §7.3)', () => {
  const cases: [string, string, string, string, string | null, number | undefined][] = [
    ['/vandaag', '', '', 'lid', 'vandaag', 1],
    ['/liedjes', '', '', 'lid', 'liedjes', 2],
    ['/liedjes/12', '', '', 'lid', 'liedje', 3],
    ['/oefenen', '', '', 'lid', 'oefenen', 4],
    ['/setlijsten/4', '', '', 'lid', 'setlijsten', 6],
    ['/agenda', '', '', 'lid', 'agenda', 8],
    ['/planner/2027-01', '', '', 'lid', 'agenda', 8],
    ['/agenda', '', '', 'aanhang', null, undefined],
    ['/afspraak/7', '', 'repetitie', 'lid', 'afspraak', 8],
    ['/afspraak/7', '', 'optreden', 'invaller', 'optreden', 9],
    ['/afspraak/7', '', 'studio', 'lid', null, undefined],
    ['/opnames', '', '', 'lid', 'opnames', 7],
    ['/opnames', '', '', 'aanhang', 'opnamesAanhang', 17],
    ['/opnames/3', '', '', 'lid', null, undefined],
    ['/overleg/inbox', '', '', 'lid', 'overleg', 12],
    ['/band', '', '', 'lid', 'bandOverzicht', 11],
    ['/band/pot', '', '', 'lid', 'bandPot', 10],
    // I09: Band → Pot became Band → Geld, Ik → Wie betaalde wat became Ik → Geld (the address the app shows).
    ['/band/geld', '', '', 'lid', 'bandPot', 10],
    ['/ik/geld', '', '', 'lid', 'ikWbw', 10],
    ['/band/podiumplan', '', '', 'lid', 'bandPodiumplan', 9],
    ['/band/statistiek', '', '', 'lid', 'bandStatistiek', undefined],
    ['/band/videos', '', '', 'lid', null, undefined],
    ['/ik', '', '', 'lid', 'ikOverzicht', 14],
    ['/ik/wiebetaaldwat', '', '', 'lid', 'ikWbw', 10],
    // E92: Ik → Invalwerk, its own explanation; Laat het zien is Invallen (15).
    ['/ik/invalwerk', '', '', 'invaller', 'ikInvalwerk', 15],
    ['/ik/privacy', '', '', 'lid', null, undefined],
    ['/scene', '', '', 'lid', 'sceneVoorJou', 20],
    ['/scene/spelen', '', '', 'lid', 'sceneUitagenda', 18],
    ['/scene/bands', '', '', 'lid', 'sceneGids', 20],
    ['/scene/42', '', '', 'lid', 'avond', 18],
    ['/scene/luisteren', '', '', 'lid', null, undefined],
    ['/beheer', '', '', 'lid', 'beheerOverzicht', 21],
    ['/beheer', '?tab=bewaken', '', 'lid', 'beheerBackup', 21],
    ['/beheer', '?tab=bewaken&view=taken', '', 'lid', null, undefined],
    ['/beheer', '?tab=machines', '', 'lid', null, undefined],
    ['/kijken/agenda/1', '', '', 'lid', null, undefined],
  ];
  for (const [path, search, kind, tier, id, chapter] of cases) {
    const p = placeOf(path, search, kind, tier);
    assert.equal(p?.id ?? null, id, path + search + ' ' + kind + ' ' + tier);
    if (id) assert.equal(p!.chapter, chapter, path + ' chapter');
  }
});

test('every place has Waarvoor, Wanneer, two to five points and Daarna in Dutch', () => {
  const ids = helpIds();
  assert.ok(ids.length >= 38, `${ids.length} places`);
  for (const id of ids) {
    for (const part of ['w', 'wn', 'd']) assert.ok(nl[`help.${id}.${part}`], `help.${id}.${part}`);
    let n = 0;
    while (nl[`help.${id}.z${n + 1}`]) n++;
    assert.ok(n >= 2 && n <= 5, `${id}: ${n} points`);
  }
  // No place's words exist without a place that shows them.
  const shown = new Set(ids);
  for (const k of Object.keys(nl)) {
    const m = /^help\.(\w+)\.(w|wn|z\d|d)$/.exec(k);
    if (m) assert.ok(shown.has(m[1]), `${k} belongs to no place`);
  }
});

test('the thin empty states are gone (I20 §7.1)', () => {
  for (const v of Object.values(nl)) assert.ok(!/Begin maar\./.test(v), v);
});
