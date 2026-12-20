// Own one disposable browser. The CDP script holds the only writer to
// this pipe. Even SIGKILL closes that writer. A separate process group
// keeps our cleanup alive when the runner kills the script's whole group.
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

if (Number(process.env.AKKOORD_CDP_PID) !== process.ppid) process.exit(2);

const profile = mkdtempSync(join(process.env.E2E_TMP || tmpdir(), 'prof-'));
writeFileSync(join(profile, 'akkoord-browser.pid'), String(process.pid));
const browser = spawn(process.env.CHROME, [
  '--headless=new', '--remote-debugging-port=' + process.env.CDP_PORT, '--user-data-dir=' + profile,
  // Reach revisits the same origin hundreds of times without navigating
  // Back. Retaining past renderers only competes with the next persona.
  ...(process.env.REACH_SHARD ? ['--disable-back-forward-cache', '--renderer-process-limit=3'] : []),
  '--no-first-run', '--autoplay-policy=no-user-gesture-required',
  // The app follows the browser's languages (i18n.ts); the suite reads Dutch. i18n.mjs overrides per page.
  '--accept-lang=nl-NL,nl',
  '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', 'about:blank',
], { stdio: 'ignore', detached: true });

function signal(sig) {
  if (browser.pid) {
    try { process.kill(-browser.pid, sig) } catch { /* already stopped */ }
  }
}

let stopping = false;
function stop() {
  if (stopping) return;
  stopping = true;
  signal('SIGTERM');
  setTimeout(() => signal('SIGKILL'), 1200).unref();
}
// Runner and script are separate groups. A killed runner cannot send a
// signal to a stuck script. Do not wait for that script to make progress.
const runner = Number(process.env.AKKOORD_E2E_RUNNER);
if (runner > 1) setInterval(() => {
  try { process.kill(runner, 0) } catch (e) { if (e.code === 'ESRCH') stop() }
}, 1000).unref();
process.stdin.once('end', stop).once('error', stop).resume();
for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(sig, stop);
process.on('exit', () => {
  signal('SIGKILL'); // remaining children, including a failed startup
  try { rmSync(profile, { recursive: true, force: true, maxRetries: 3 }) }
  catch { console.error('Browser profile cleanup deferred to make e2e-clean') }
});
browser.once('error', err => { console.error(err.message); process.exit(1) });
browser.once('exit', code => process.exit(stopping ? 0 : code || 1));
