import { test } from 'node:test';
import assert from 'node:assert/strict';
import { toB64u, fromB64u, deviceName } from './passkey.ts';

test('base64url round trip, no padding', () => {
  for (let n = 0; n < 40; n++) {
    const b = new Uint8Array(n).map((_, i) => (i * 37 + n) & 255);
    const s = toB64u(b);
    assert.ok(!/[+/=]/.test(s), s);
    assert.deepEqual([...fromB64u(s)], [...b]);
  }
  assert.equal(toB64u(new Uint8Array([251, 255])), '-_8');
  assert.deepEqual([...fromB64u('-_8')], [251, 255]);
});

test('device name for a new passkey', () => {
  assert.equal(deviceName('Mozilla/5.0 (iPhone; CPU iPhone OS 17_0) AppleWebKit Version/17.0 Mobile Safari/604.1'), 'Safari op iPhone');
  assert.equal(deviceName('Mozilla/5.0 (Macintosh) Chrome/120 Safari/537'), 'Chrome op Mac');
  assert.equal(deviceName('curl'), 'Browser');
});
