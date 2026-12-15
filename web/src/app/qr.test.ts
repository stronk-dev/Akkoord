import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { qr, qrSvg } from './qr.ts';

// Golden symbols from qrencode (-l M -8 -m 0): ours must equal one of the
// eight masked forms bit for bit (the mask choice may differ, both are valid).
const dir = new URL('../../../testdata/qr/', import.meta.url);
for (const f of readdirSync(dir).filter(f => f.endsWith('.in'))) {
  test('qr matches qrencode: ' + f, () => {
    const text = readFileSync(new URL(f, dir), 'utf8');
    const want = readFileSync(new URL(f.replace('.in', '.txt'), dir), 'utf8').trim().split('\n').map(l => l.trimEnd());
    const ours = Array.from({ length: 8 }, (_, mk) => qr(text, mk).map(r => r.map(b => (b ? '1' : '0')).join('')));
    const hit = ours.findIndex(o => o.length === want.length && o.every((r, i) => r === want[i].padEnd(r.length, '0')));
    assert.ok(hit >= 0, 'no mask reproduces qrencode for ' + f);
    assert.equal(qr(text).length, want.length);
  });
}

test('qr: too long throws, svg has a quiet zone', () => {
  assert.throws(() => qr('x'.repeat(181)));
  assert.match(qrSvg('A'), /viewBox="0 0 29 29"/);
});
