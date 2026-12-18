// Treat process titles as untrusted. Count headless browser roots for
// capacity, but use much stricter ownership checks for cleanup.
import { execFileSync } from 'node:child_process';
import { lstatSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

export function processes() {
  const out = execFileSync('ps', ['-axww', '-o', 'pid=,ppid=,uid=,command='], { encoding: 'utf8', maxBuffer: 32 << 20 });
  const result = [];
  for (const line of out.split('\n')) {
    const m = line.match(/^\s*(\d+)\s+(\d+)\s+(\d+)\s+(.+)$/);
    if (m && Number(m[3]) === process.getuid()) result.push({ pid: +m[1], ppid: +m[2], cmd: m[4] });
  }
  return result;
}

function headless(cmd) {
  // ps flattens argv, including application paths with spaces on macOS.
  const exe = cmd.match(/^(?:\/.*\.app\/Contents\/MacOS\/|\S*\/)?([^/]+?)(?=\s+-|$)/)?.[1];
  if (!exe) return;
  if (!/^(?:chrome|chromium(?:-browser)?|google[- ]chrome(?:-stable| for testing)?|brave(?:[- ]browser(?:-stable)?)?|msedge|microsoft edge|chrome-headless-shell|headless_shell)$/i.test(exe)) return;
  if (/\s--type(?:=|\s)/.test(cmd)) return; // renderer, GPU, zygote, ...
  if (/\s--headless(?:=[^\s]+)?(?:\s|$)/.test(cmd) || /headless[-_]shell$/i.test(exe)) return exe;
}

export function checkLoad(rows, limit = Number(process.env.E2E_MAX_EXISTING ?? 0)) {
  if (!Number.isSafeInteger(limit) || limit < 0) throw new Error('E2E_MAX_EXISTING must be a non-negative integer');
  const active = rows.filter(p => headless(p.cmd));
  if (active.length > limit) {
    const names = active.map(p => headless(p.cmd) + ' (pid ' + p.pid + ')');
    throw new Error('Existing headless browsers exceed E2E_MAX_EXISTING=' + limit + ': ' + names.join(', ') +
      '. Wait for active tests, or run make e2e-clean for abandoned test profiles.');
  }
}

// Only ever visit direct children of the current user's temp directory.
// Never take a path to remove from an arbitrary process command line.
function owner(dir, name) {
  const file = join(dir, name);
  try {
    const stat = lstatSync(file);
    if (!stat.isFile() || stat.uid !== process.getuid() || stat.size > 16) return 'unknown';
    const pid = Number(readFileSync(file, 'utf8'));
    if (!Number.isSafeInteger(pid) || pid <= 1) return 'unknown';
    try { process.kill(pid, 0) } catch (e) { if (e.code === 'ESRCH') return 'dead' }
    return 'live';
  } catch (e) { return e.code === 'ENOENT' ? 'missing' : 'unknown' }
}

const escape = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
export function jobProcess(cmd, dir) {
  const run = /^akkoord-e2e-[a-zA-Z0-9]{6}$/.test(dir.split('/').pop()) ? dir : dirname(dir);
  return cmd.startsWith(run + '/akkoord ') && cmd.includes(' -data ' + dir + '/') ||
    /^(?:\S+\/)?node\s/.test(cmd) && cmd.includes('--diagnostic-dir=' + dir + '/') && cmd.includes(' test/e2e/');
}

export function clean(root = tmpdir(), list = processes, kill = pid => process.kill(pid, 'SIGKILL')) {
  const rows = list();
  let stopped = 0, removed = 0;
  for (const entry of readdirSync(root, { withFileTypes: true })) {
    const run = /^akkoord-e2e-[a-zA-Z0-9]{6}$/.test(entry.name);
    if (!entry.isDirectory() || (!run && !/^prof-[a-zA-Z0-9]{6}$/.test(entry.name))) continue;
    const dir = join(root, entry.name);
    if (lstatSync(dir).uid !== process.getuid()) continue;
    const state = owner(dir, run ? 'runner.pid' : 'akkoord-browser.pid');
    if (state === 'live' || state === 'unknown') continue;
    const profile = new RegExp(' --user-data-dir(?:=| )' + escape(dir) + '(?:/|\\s|$)');
    const matches = rows.filter(p => profile.test(p.cmd));
    // Legacy standalone runs had no pid file. Require their CDP and
    // media flags in addition to the exact disposable profile pattern.
    const orphan = p => p.ppid === 1 && headless(p.cmd) && (state === 'dead' ||
      / --remote-debugging-port=\d+(?:\s|$)/.test(p.cmd) && p.cmd.includes(' --use-fake-device-for-media-stream') && p.cmd.includes(' --use-fake-ui-for-media-stream'));
    if (matches.some(p => !orphan(p) && !/ --type=/.test(p.cmd))) continue;
    const targets = matches.filter(orphan);
    if (run && state === 'dead') targets.push(...rows.filter(p => jobProcess(p.cmd, dir)));
    if (state === 'missing' && !targets.length && readdirSync(dir).length) continue;
    if (matches.length && !targets.length) continue;
    // Confirm each PID still names the same process before signalling it.
    for (const p of targets) {
      if (!list().some(now => now.pid === p.pid && now.ppid === p.ppid && now.cmd === p.cmd)) continue;
      try { kill(p.pid); stopped++ } catch (e) { if (e.code !== 'ESRCH') throw e }
    }
    if (list().some(p => profile.test(p.cmd) && !orphan(p) && !/ --type=/.test(p.cmd))) continue;
    rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
    removed++;
  }
  console.log('e2e-clean: ' + stopped + ' abandoned process(es) stopped, ' + removed + ' stale temp dir(s) removed.');
}
