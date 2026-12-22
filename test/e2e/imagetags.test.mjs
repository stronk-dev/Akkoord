// The image workflow's tag step (.github/workflows/image.yml, "Version and
// tags"), run as written in a throwaway repository: a release tag publishes
// its own name and moves :latest only when it is the newest release tag, so
// a late push of an older tag leaves :latest on the newer release.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const repo = fileURLToPath(new URL('../../', import.meta.url));

function step() {
  const lines = readFileSync(join(repo, '.github/workflows/image.yml'), 'utf8').split('\n');
  const at = lines.findIndex(l => l.trim() === '- name: Version and tags');
  const run = lines.findIndex((l, i) => i > at && l.trim() === 'run: |');
  const indent = lines[run + 1].match(/^ */)[0];
  const body = [];
  for (const l of lines.slice(run + 1)) {
    if (l.trim() && !l.startsWith(indent)) break;
    body.push(l.slice(indent.length));
  }
  assert(at > 0 && body.length > 5, 'tag step found');
  return body.join('\n');
}

test('a late push of an older release tag does not move latest', t => {
  const root = mkdtempSync(join(tmpdir(), 'image-tags-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const env = { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1',
    GIT_AUTHOR_NAME: 'Test', GIT_AUTHOR_EMAIL: 'test@example.invalid', GIT_COMMITTER_NAME: 'Test', GIT_COMMITTER_EMAIL: 'test@example.invalid' };
  const git = (...a) => execFileSync('git', a, { cwd: root, env, encoding: 'utf8' }).trim();
  git('init', '-q', '-b', 'master');
  mkdirSync(join(root, 'deploy'));
  copyFileSync(join(repo, 'deploy/version.sh'), join(root, 'deploy/version.sh'));
  git('add', '.'); git('commit', '-qm', 'Start');
  writeFileSync(join(root, 'step.sh'), step());
  const names = (type, name) => {
    const out = join(root, 'out-' + Math.random().toString(36).slice(2));
    const r = spawnSync('bash', ['-e', 'step.sh'], { cwd: root, encoding: 'utf8',
      env: { ...env, GITHUB_REF_TYPE: type, GITHUB_REF_NAME: name, GITHUB_OUTPUT: out, GHCR_IMAGE: 'ghcr.io/example/akkoord', DOCKERHUB_IMAGE: 'docker.io/example/akkoord', HUB_USER: '', HUB_TOKEN: '' } });
    assert.equal(r.status, 0, r.stderr);
    const o = Object.fromEntries(readFileSync(out, 'utf8').trim().split('\n').map(l => l.split(/=(.*)/s).slice(0, 2)));
    return { full: o.full, slim: o.slim };
  };
  const tag = v => { git('tag', '-a', v, '-m', 'Akkoord ' + v); return v; };

  tag('v2026.12.20');
  assert.deepEqual(names('tag', 'v2026.12.20'), { full: 'ghcr.io/example/akkoord:v2026.12.20,ghcr.io/example/akkoord:latest', slim: 'ghcr.io/example/akkoord:v2026.12.20-slim,ghcr.io/example/akkoord:slim' });
  tag('v2026.12.21'); tag('v2026.12.21.2'); tag('v2026.12.21.10');
  // The newest, also when a same-day number sorts lower as text.
  assert.match(names('tag', 'v2026.12.21.10').full, /:latest$/);
  // Older tags pushed late (a retried build, a second push): their own name only.
  for (const old of ['v2026.12.20', 'v2026.12.21', 'v2026.12.21.2']) {
    assert.deepEqual(names('tag', old), { full: 'ghcr.io/example/akkoord:' + old, slim: 'ghcr.io/example/akkoord:' + old + '-slim' }, old);
  }
  // A run by hand on a branch never moves latest.
  assert.doesNotMatch(names('branch', 'master').full, /:latest/);
});
