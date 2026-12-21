// make release's README image decision (deploy/release.sh --shots-plan) in a
// throwaway repository: refresh only when a gallery input changed since the
// last commit that touched docs/img, and never with RELEASE_SHOTS=0.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(new URL('../../deploy/release.sh', import.meta.url));

test('release refreshes README images only when their inputs changed', t => {
  const root = mkdtempSync(join(tmpdir(), 'release-test-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const git = (...a) => execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', '-c', 'commit.gpgsign=false', ...a], { cwd: root, encoding: 'utf8' });
  const put = (path, text) => { mkdirSync(join(root, dirname(path)), { recursive: true }); writeFileSync(join(root, path), text); };
  const commit = (path, text) => { put(path, text); git('add', path); git('commit', '-qm', 'change ' + path, '--no-verify'); };
  const plan = (env = {}) => execFileSync('sh', [join(root, 'deploy/release.sh'), '--shots-plan'], { cwd: root, encoding: 'utf8', env: { ...process.env, ...env } }).trim();
  git('init', '-q', '-b', 'master');
  mkdirSync(join(root, 'deploy'));
  copyFileSync(script, join(root, 'deploy/release.sh'));
  git('add', 'deploy/release.sh');
  commit('README.md', 'x');
  assert.match(plan(), /^refresh: docs\/img has no earlier commit/);

  commit('docs/img/today-phone-dark.png', 'png');
  assert.match(plan(), /^skip: nothing the gallery shows changed/);
  commit('internal/server/x.go', 'package server');
  commit('docs/CHANGELOG.md', '## Onuitgebracht');
  assert.match(plan(), /^skip:/, 'Go code and docs alone keep the images');

  commit('web/app.html', '<main>');
  assert.match(plan(), /^refresh: 1 gallery input files changed/);
  commit('test/e2e/demo-band.mjs', '//');
  assert.match(plan(), /^refresh: 2 gallery input files changed/);
  assert.equal(plan({ SKIP_SHOTS: '1' }), 'skip: SKIP_SHOTS=1');
  assert.equal(plan({ RELEASE_SHOTS: '0' }), 'skip: RELEASE_SHOTS=0');

  commit('docs/img/today-phone-dark.png', 'png2');
  assert.match(plan(), /^skip:/, 'a refresh resets the reference point');
  commit('testdata/songs/zomerregen.txt', 'Title: Zomerregen');
  assert.match(plan(), /^refresh: 1 /);

  // Go reports failed assertions on stdout. Preserve them even when the
  // nested make writes its own generic error to stderr.
  commit('docs/CHANGELOG.md', '## Onuitgebracht\n\n- Test change\n');
  commit('Makefile', '.PHONY: test\ntest:\n\t@echo "--- FAIL: TestReleaseExample"\n\t@exit 1\n');
  const before = git('rev-parse', 'HEAD');
  const failed = spawnSync('sh', ['deploy/release.sh'], { cwd: root, encoding: 'utf8' });
  assert.equal(failed.status, 1);
  assert.match(failed.stdout + failed.stderr, /--- FAIL: TestReleaseExample/);
  assert.equal(git('rev-parse', 'HEAD'), before);
  assert.equal(git('status', '--porcelain'), '');
  assert.equal(git('tag', '--list'), '');

  // The runner stub fails before any image is installed. Exercise the
  // actual release command with a no-op test target in this private fixture.
  commit('Makefile', '.PHONY: test\ntest:\n\t@true\n');
  commit('test/e2e/remote.sh', 'test "$1" = gallery || exit 12\nif [ "$FAILURE" = 75 ]; then exit 75; fi\necho "FAIL scene-phone-dark.png: missing event" >&2\nexit 1\n');
  const head = git('rev-parse', 'HEAD');
  for (const status of [75,1]) {
    const run = spawnSync('sh', ['deploy/release.sh'], { cwd: root, encoding: 'utf8',
      env: { ...process.env, RELEASE_E2E: '', RELEASE_SHOTS: '1', SKIP_SHOTS: '', FAILURE: String(status) } });
    assert.equal(run.status,status,run.stderr);
    assert.match(run.stderr,status===75?/runner unavailable/:/FAIL scene-phone-dark\.png/);
    assert.match(run.stderr,/SKIP_SHOTS=1/);
    assert.equal(git('rev-parse','HEAD'),head);
    assert.equal(git('status','--porcelain'),'');
    assert.equal(git('tag','--list'),'');
  }
});
