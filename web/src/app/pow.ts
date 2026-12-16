// Proof of work for the public "Band aanvragen" form (DESIGN §6.4), the same
// idea as Anubis: find a nonce so that SHA-256(challenge ":" nonce) starts
// with `bits` zero bits. The server checks it with one hash. It runs in a
// worker so the page stays responsive; `search` is self-contained (no outer
// names) because its source text becomes the worker.

/** Search nonces from `from` (step `step`) until one fits; posts progress. ASCII input only. */
export function search(challenge: string, bits: number, from = 0, step = 1, report?: (n: number) => void): string {
  const K = new Uint32Array([
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3,
    0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13,
    0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208,
    0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2]);
  const W = new Uint32Array(64);
  const H = new Uint32Array(8);
  const buf = new Uint8Array(256);
  const prefix = challenge + ':';
  for (let i = 0; i < prefix.length; i++) buf[i] = prefix.charCodeAt(i) & 0xff;
  const rotr = (x: number, n: number) => (x >>> n) | (x << (32 - n));
  for (let nonce = from; ; nonce += step) {
    const ns = String(nonce);
    let len = prefix.length;
    for (let i = 0; i < ns.length; i++) buf[len++] = ns.charCodeAt(i);
    const total = (((len + 8) >> 6) + 1) << 6; // padded to 64-byte blocks
    buf[len] = 0x80;
    for (let i = len + 1; i < total; i++) buf[i] = 0;
    const bitLen = len * 8;
    buf[total - 4] = (bitLen >>> 24) & 0xff; buf[total - 3] = (bitLen >>> 16) & 0xff; buf[total - 2] = (bitLen >>> 8) & 0xff; buf[total - 1] = bitLen & 0xff;
    H[0] = 0x6a09e667; H[1] = 0xbb67ae85; H[2] = 0x3c6ef372; H[3] = 0xa54ff53a; H[4] = 0x510e527f; H[5] = 0x9b05688c; H[6] = 0x1f83d9ab; H[7] = 0x5be0cd19;
    for (let off = 0; off < total; off += 64) {
      for (let i = 0; i < 16; i++) W[i] = (buf[off + 4 * i] << 24) | (buf[off + 4 * i + 1] << 16) | (buf[off + 4 * i + 2] << 8) | buf[off + 4 * i + 3];
      for (let i = 16; i < 64; i++) {
        const a = W[i - 15], b = W[i - 2];
        W[i] = (W[i - 16] + (rotr(a, 7) ^ rotr(a, 18) ^ (a >>> 3)) + W[i - 7] + (rotr(b, 17) ^ rotr(b, 19) ^ (b >>> 10))) >>> 0;
      }
      let a = H[0], b = H[1], c = H[2], d = H[3], e = H[4], f = H[5], g = H[6], h = H[7];
      for (let i = 0; i < 64; i++) {
        const t1 = (h + (rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25)) + ((e & f) ^ (~e & g)) + K[i] + W[i]) >>> 0;
        const t2 = ((rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22)) + ((a & b) ^ (a & c) ^ (b & c))) >>> 0;
        h = g; g = f; f = e; e = (d + t1) >>> 0; d = c; c = b; b = a; a = (t1 + t2) >>> 0;
      }
      H[0] += a; H[1] += b; H[2] += c; H[3] += d; H[4] += e; H[5] += f; H[6] += g; H[7] += h;
    }
    // Leading zero bits of the digest (big-endian words).
    let z = 0;
    for (let i = 0; i < 8; i++) { if (H[i] === 0) { z += 32; continue } z += Math.clz32(H[i]); break }
    if (z >= bits) return ns;
    if (report && nonce % 65536 === 0) report(nonce);
  }
}

/** Solve in a worker (falls back to the page when workers are blocked). */
export function solve(challenge: string, bits: number, progress?: (tried: number) => void): Promise<string> {
  return new Promise((resolve, reject) => {
    let w: Worker;
    try {
      const src = `const search = ${search.toString()};
onmessage = e => { const { c, b } = e.data; postMessage({ nonce: search(c, b, 0, 1, n => postMessage({ tried: n })) }) };`;
      w = new Worker(URL.createObjectURL(new Blob([src], { type: 'text/javascript' })));
    } catch {
      setTimeout(() => { try { resolve(search(challenge, bits)) } catch (e) { reject(e) } }, 0);
      return;
    }
    w.onmessage = e => { if (e.data.nonce !== undefined) { w.terminate(); resolve(e.data.nonce) } else progress?.(e.data.tried) };
    w.onerror = () => { w.terminate(); try { resolve(search(challenge, bits)) } catch (e) { reject(e) } };
    w.postMessage({ c: challenge, b: bits });
  });
}
