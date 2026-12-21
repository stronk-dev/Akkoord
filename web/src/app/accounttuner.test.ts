import { test } from 'node:test';
import assert from 'node:assert/strict';
import { accountHref, accountTuning, gauge, tuner, type AccountState } from './accounttuner.ts';

test('each missing string moves the needle one tick towards flat and the first one gets the link', () => {
  for (const mail of [undefined, '', 'none', 'unconfirmed', 'confirmed'] as const) {
    for (const recovery of [false, true]) for (const second_way of [false, true]) for (const devices of [1, 2, 4]) {
      // The Vandaag count does not include an unset address or a second device.
      const a = { recovery, second_way, devices, mail, missing: 0 };
      const state = accountTuning(a);
      const pending = [
        !recovery && '/ik/instellingen#personal',
        !second_way && '/ik/account?tweede=1',
        mail && mail !== 'confirmed' && '/ik/instellingen#aMail',
        devices < 2 && '/ik/instellingen#devices',
      ].filter(Boolean);
      assert.equal(state.strings.length, mail ? 4 : 3);
      assert.deepEqual(state.strings.filter(s => !s.ok).map(s => s.href), pending);
      assert.equal(state.missing, pending.length);
      assert.equal(state.angle, pending.length ? -15 * pending.length : 0);
      assert.equal(accountHref(a), pending[0] ?? '/ik/instellingen#account');
      assert.ok(gauge(state, 'Test').includes(`<g transform="rotate(${state.angle} 95 94)"><path class="tuneNeedle"`));
    }
  }
});

test('the tuner names the reading in words and links all settings, including finished ones', () => {
  const full: AccountState = { recovery: true, second_way: true, devices: 2, mail: 'confirmed' };
  const ready = tuner(full, 'off');
  assert.match(ready, /data-motion="off" data-missing="0"/);
  assert.match(ready, /role="img" aria-label="Stemapparaat voor je account · Zuiver"/);
  assert.match(ready, /tuneNeedle"[^>]+stroke="var\(--st-kl\)"/);
  assert.equal(ready.match(/data-tuned="true"/g)?.length, 4);
  for (const target of ['personal', 'aSignin', 'aMail', 'devices']) assert.ok(ready.includes(`href="/ik/instellingen#${target}"`));
  const pending = tuner({ ...full, mail: 'none' }, 'on');
  assert.match(pending, /class="tuneGauge" href="\/ik\/instellingen#aMail"/);
  assert.match(pending, /Nog 1 snaar te stemmen/);
  assert.doesNotMatch(pending, /E-mail bevestigd/);
});

test('a server without mail leaves no trace of it or of any account details in the tuner', () => {
  const a = { recovery: false, devices: 1, address: 'secret@example.org', label: 'private device', username: 'test-secret' };
  const html = tuner(a, 'off');
  assert.match(html, /Nog 3 snaren te stemmen/);
  assert.equal(html.match(/data-tuned="false"/g)?.length, 3);
  assert.doesNotMatch(html, /mail|secret|private device/i);
});
