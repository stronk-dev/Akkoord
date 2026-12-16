import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { search } from './pow.ts';

const zeros = (hex: string) => { let n = 0; for (const c of hex) { const v = parseInt(c, 16); if (v === 0) { n += 4; continue } return n + Math.clz32(v) - 28 } return n };

test('the nonce found really has the leading zero bits (SHA-256 as the server checks it)', () => {
  for (const [ch, bits] of [['v1.1797474389.12.abcdef.0123', 12], ['x', 1], ['a-much-longer-challenge-string-that-spans-the-64-byte-block-boundary-of-sha256.v1.99.16', 14]] as const) {
    const n = search(ch, bits);
    const hex = createHash('sha256').update(ch + ':' + n).digest('hex');
    assert.ok(zeros(hex) >= bits, `${ch}: ${hex} has ${zeros(hex)} zero bits, want ${bits}`);
  }
});

test('the hash matches node crypto for every length around the block edge', () => {
  // bits 0: the first nonce is returned; check the digest by searching with a step so the nonce is known.
  for (let len = 40; len < 80; len++) {
    const ch = 'c'.repeat(len);
    // search with bits = number of zero bits of the real digest of nonce 0: must return "0"
    const hex = createHash('sha256').update(ch + ':0').digest('hex');
    assert.equal(search(ch, zeros(hex)), '0', `len ${len}`);
  }
});
