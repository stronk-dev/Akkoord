// Exercise public node identity across two real server processes on the
// runner's isolated port. No browser, external requests or signed-in user.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';

const [base, bin, db, addr] = process.argv.slice(2);
const url = base + '/.well-known/akkoord';
const response = await fetch(url);
assert.equal(response.status, 200);
assert.match(response.headers.get('content-type'), /^application\/json/);
assert.equal(response.headers.get('set-cookie'), null);
const doc = await response.json();
assert.equal(doc.version, (await (await fetch(base + '/api/status')).json()).version);
assert.equal(doc.software, 'akkoord');
assert.equal(doc.federation, 'off');
assert.equal(doc.register, false);
assert.deepEqual(doc.protocols, ['akkoord-fed/0']);
assert.deepEqual(Object.keys(doc).sort(), ['federation','keys','min_peer_protocol','operator','protocol_version','protocols','register','schema','software','version']);
assert.ok(Number.isInteger(doc.schema) && doc.schema > 0, 'the schema a band bundle carries (M51)');
assert.deepEqual(doc.operator, { name: '', contact: '' });
console.log('ok   public metadata only, federation and register off');

assert.equal(doc.keys.length, 1);
const [key] = doc.keys;
assert.deepEqual(Object.keys(key).sort(), ['created','ed25519','id']);
const pub = Buffer.from(key.ed25519, 'base64');
assert.equal(pub.length, 32);
assert.equal(key.id, createHash('sha256').update(pub).digest('base64url').slice(0,16));
console.log('ok   one Ed25519 public key with its derived ID');

// The runner supplies only the disposable server process for this script.
const pid = Number(process.env.SERVER_PID);
assert(Number.isInteger(pid) && pid > 1);
process.kill(pid, 'SIGTERM');
for (let i = 0; i < 80; i++) {
  await sleep(50);
  try { process.kill(pid, 0) } catch { break }
}
const restarted = spawn(bin, ['-addr',addr,'-data',db], {stdio:'ignore'});
try {
  let next;
  for (let i = 0; i < 80 && !next && restarted.exitCode === null; i++) {
    await sleep(50);
    try { next = await fetch(url) } catch { /* still starting */ }
  }
  assert.equal(restarted.exitCode, null);
  assert(next?.ok);
  assert.deepEqual(await next.json(), doc);
  console.log('ok   server identity survives a restart');
} finally { restarted.kill() }
