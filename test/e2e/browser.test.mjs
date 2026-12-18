// Exercise CDP supervision without opening a browser, a socket or a real profile.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { checkLoad, clean, jobProcess } from './browser-clean.mjs';

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'browser-test-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return root;
}

function dummy(root, stubborn = false) {
  const file = join(root, 'dummy');
  writeFileSync(file, '#!/bin/sh\n' + (stubborn ? "trap '' TERM\n" : '') +
    'echo "$$" > "$E2E_TMP/dummy.pid"\nexec /bin/sleep 12\n', { mode: 0o700 });
  const env = { ...process.env, CHROME: file, E2E_TMP: root, TMPDIR: root, CDP_PORT: '0' };
  delete env.AKKOORD_E2E_LOCAL;
  delete env.AKKOORD_E2E_RUNNER;
  return env;
}

const script = `
  Object.defineProperty(process, 'platform', { value: 'darwin' });
  globalThis.fetch = async () => ({ json: async () => ({ webSocketDebuggerUrl: 'fake' }) });
  globalThis.WebSocket = class {
    constructor() { queueMicrotask(() => this.onopen()) }
    close() {}
  };
  const { close } = await import('${new URL('./cdp.mjs', import.meta.url)}');
  process.on('SIGUSR2', () => { throw new Error('test failure') });
  if (process.env.CLOSE) process.on('SIGTERM', close);
`;

test('standalone macOS launches require explicit consent before spawning', t => {
  const root = fixture(t);
  const result = spawnSync(process.execPath, ['--input-type=module', '-e', script],
    { env: dummy(root), encoding: 'utf8', timeout: 5000 });
  assert.equal(result.status, 2, result.stderr);
  assert.match(result.stderr, /make e2e-remote ONLY=/);
  assert.deepEqual(readdirSync(root), ['dummy']);
});

for (const reason of ['close', 'SIGKILL', 'SIGINT', 'SIGTERM', 'SIGHUP', 'uncaught exception']) {
  test('browser exits and profile disappears after ' + reason, async t => {
    const root = fixture(t);
    const env = dummy(root, reason === 'SIGKILL');
    if (reason === 'close') {
      env.AKKOORD_E2E_RUNNER = String(process.pid);
      env.CLOSE = 'yes';
    } else env.AKKOORD_E2E_LOCAL = '1';
    const child = spawn(process.execPath, ['--input-type=module', '-e', script], { env, stdio: ['ignore', 'ignore', 'pipe'] });
    t.after(() => { if (child.exitCode === null && !child.signalCode) child.kill('SIGKILL') });
    let log = '';
    child.stderr.on('data', chunk => log += chunk);
    const pidFile = join(root, 'dummy.pid');
    const before = Date.now();
    let pid;
    while (Date.now() - before < 5000 && child.exitCode === null && !pid) {
      await sleep(20);
      if (existsSync(pidFile)) pid = Number(readFileSync(pidFile, 'utf8'));
    }
    assert.ok(pid > 1, log || 'dummy did not start');
    const profiles = () => readdirSync(root).filter(name => name.startsWith('prof-'));
    assert.equal(profiles().length, 1);
    child.kill(reason === 'close' ? 'SIGTERM' : reason === 'uncaught exception' ? 'SIGUSR2' : reason);
    const until = Date.now() + 5000;
    while (Date.now() < until && (profiles().length || child.exitCode === null && !child.signalCode)) await sleep(20);
    assert.deepEqual(profiles(), [], log);
    assert.throws(() => process.kill(pid, 0), { code: 'ESRCH' });
    if (reason === 'close') assert.equal(child.exitCode, 0, log);
    if (reason === 'uncaught exception') assert.match(log, /Error: test failure/);
  });
}

const brave = '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser';
test('guard identifies existing sessions, including unrelated sessions, without exposing arguments', () => {
  const rows = [
    { pid: 12, cmd: brave + ' --headless=new --user-data-dir=/secret' },
    { pid: 13, cmd: '/usr/bin/chromium --headless' },
    { pid: 14, cmd: '/usr/bin/chromium --headless --type=renderer' },
    { pid: 15, cmd: brave + ' --profile-directory=Default' },
    { pid: 16, cmd: 'node /bin/chrome --headless' },
  ];
  assert.throws(() => checkLoad(rows, 1), e => /Brave Browser .*12.*chromium .*13/.test(e.message) && !/secret/.test(e.message));
  checkLoad(rows, 2);
  assert.throws(() => checkLoad([], -1), /non-negative/);
});

test('clean removes only abandoned test profiles and stops only their headless roots', t => {
  const root = fixture(t);
  function profile(prefix = 'prof-', pid) {
    const dir = mkdtempSync(join(root, prefix));
    if (pid) writeFileSync(join(dir, prefix === 'prof-' ? 'akkoord-browser.pid' : 'runner.pid'), String(pid));
    return dir;
  }
  const dead = 2147483647;
  const legacy = profile(), normal = profile(), live = profile('prof-', process.pid), other = profile();
  const old = profile('prof-', dead), run = profile('akkoord-e2e-', dead), abandoned = profile('prof-', dead);
  const unowned = profile(), link = join(root, 'prof-abcdef');
  writeFileSync(join(unowned, 'data'), 'keep');
  symlinkSync(unowned, link);
  const browser = dir => brave + ' --headless=new --remote-debugging-port=1 --user-data-dir=' + dir +
    ' --use-fake-device-for-media-stream --use-fake-ui-for-media-stream about:blank';
  const rows = [
    { pid: 21, ppid: 1, cmd: browser(legacy) },
    { pid: 22, ppid: 1, cmd: browser(old) },
    { pid: 23, ppid: 1, cmd: browser(join(run, 'test-1/tmp/prof-123456')) },
    { pid: 24, ppid: 1, cmd: browser(normal).replace('--headless=new ', '') },
    { pid: 25, ppid: 1, cmd: browser(live) },
    { pid: 26, ppid: 1, cmd: brave + ' --headless --user-data-dir=' + other },
    { pid: 27, ppid: 1, cmd: browser(link) },
    { pid: 28, ppid: 2, cmd: browser(unowned) },
    { pid: 29, ppid: 1, cmd: 'cat ' + run + '/log' },
  ];
  const killed = [];
  clean(root, () => rows, pid => killed.push(pid));
  assert.deepEqual(killed.sort(), [21, 22, 23]);
  for (const dir of [legacy, old, run, abandoned]) assert.ok(!existsSync(dir), dir);
  for (const dir of [normal, live, other, link, unowned]) assert.ok(existsSync(dir), dir);
  const job = join(run, 'test-1');
  const server = run + '/akkoord -addr localhost -data ' + job + '/db';
  assert.ok(jobProcess(server, run) && jobProcess(server, job));
  assert.ok(!jobProcess('cat ' + server, run));
});
