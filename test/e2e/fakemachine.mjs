// A machine identity for browser tests that speak a lane protocol
// themselves: the real binary enrolls (`akkoord machine -enroll-only`) with
// a code from the CLI, then this process uses the machine's own key and
// certificate over mutual TLS, heartbeats on the control lane with the
// offers given, and calls the jobs lane. Duties come from the CLI, as an
// operator gives them (`akkoord admin machine duty`).
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import https from 'node:https';

export function fakeMachine(bin, db, name, kinds, extra = {}) {
  const cli = (...args) => execFileSync(bin, ['admin', 'machine', ...args, '-data', db], { encoding: 'utf8' });
  const dir = mkdtempSync(join(tmpdir(), 'akkoord-fake-machine-'));
  const { code } = JSON.parse(cli('code', '-name', name, '-ttl', '10m', '-json'));
  execFileSync(bin, ['machine', '-enroll-only', '-state', join(dir, 'state'), '-join', join(dir, 'join')],
    { env: { ...process.env, AKKOORD_MACHINE_CODE: code }, stdio: 'ignore', timeout: 30000 });
  const st = f => readFileSync(join(dir, 'state', f));
  const link = JSON.parse(st('link.json'));
  const [host, port] = [link.addrs[0].replace(/:\d+$/, ''), +link.addrs[0].replace(/^.*:/, '')];
  const agent = new https.Agent({ key: st('key.pem'), cert: st('cert.pem'), ca: st('ca.pem'), keepAlive: true,
    checkServerIdentity: () => undefined, minVersion: 'TLSv1.3' });
  const call = (method, path, body, headers = {}) => new Promise((resolve, reject) => {
    const data = body == null ? null : Buffer.isBuffer(body) ? body : Buffer.from(typeof body === 'string' ? body : JSON.stringify(body));
    const req = https.request({ host, port, path, method, agent, headers: { ...(data ? { 'Content-Length': data.length } : {}), ...headers } }, res => {
      const parts = [];
      res.on('data', d => parts.push(d));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(parts) }));
    });
    req.on('error', reject);
    req.end(data || undefined);
  });
  // extra: more of the report (e.g. a GPU host's ready block); report()
  // replaces it and heartbeats at once.
  let offers = { version: 'e2e', pools: [], processing: { kinds, checks: [{ name: 'ffmpeg', ok: true }] }, ...extra };
  let stopped = false;
  const beat = async () => { try { if (!stopped) await call('POST', '/m/v1/control', offers, { 'Content-Type': 'application/json' }) } catch {} };
  const timer = setInterval(beat, 3000);
  return {
    id: link.id, name,
    ready: beat,
    report: more => { offers = { ...offers, ...more }; return beat() },
    duty: (...subjects) => cli('duty', '-name', name, '-add', subjects.join(',')),
    drop: (...subjects) => cli('duty', '-name', name, '-remove', subjects.join(',')),
    // The jobs lane, as the old loopback worker spoke it.
    jobs: (method, route, body, headers) => call(method, '/m/v1/jobs' + route, body, headers),
    stop() { stopped = true; clearInterval(timer); agent.destroy(); rmSync(dir, { recursive: true, force: true }) },
  };
}
