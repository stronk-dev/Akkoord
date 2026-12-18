"""Role deployment against disposable files and process doubles only."""
import argparse
import base64
import contextlib
import hashlib
import importlib.util
import io
import os
from pathlib import Path
import shutil
import subprocess as sp
import tempfile
import unittest
from unittest.mock import patch

HERE = Path(__file__).resolve().parent


def manager(role):
    spec = importlib.util.spec_from_file_location(role, HERE / role / 'manage.py')
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


class Deploy(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        (self.root / 'deploy').mkdir()
        (self.root / 'bin').mkdir()
        # Even if the doubles go missing, no real SSH, rsync or Go executable
        # can be resolved. No deployment settings copied from the checkout.
        checksum = 'sha256sum' if shutil.which('sha256sum') else 'shasum'
        for tool in ('bash', 'env', 'dirname', 'mktemp', 'rm', 'sed', checksum, 'cut', 'grep'):
            (self.root / 'bin' / tool).symlink_to(shutil.which(tool))
        for name in ('deploy.sh', 'app.sh', 'env.sh', 'akkoord.service.in'):
            shutil.copy(HERE / name, self.root / 'deploy' / name)
        self.script('deploy/version.sh', 'echo fixture')
        self.script('bin/go', '''
echo build >> calls
while [ "$1" != -o ]; do shift; done
echo binary > "$2"
''')
        self.script('bin/rsync', 'echo upload >> calls')
        self.script('bin/ssh', '''
case "$2" in
  *sha256sum*) echo inspect >> calls; echo "${APP:-update}" ;;
  *systemctl*restart*) echo restart >> calls; exit "${RESTART:-0}" ;;
  *managed.json*) echo managed >> calls; echo "${MANAGED:-installed}" ;;
  *worker-protocols*) echo protocols >> calls; echo "compute=${COMPUTE_PROTOCOL:-mel-ht-v1}"
    echo "storage=${STORAGE_PROTOCOL:-/storage/v1/}" ;;
  mkdir*|*ffmpeg*) echo setup >> calls ;;
  *) exit 44 ;;
esac
''')
        self.script('deploy/stems.sh', '''
[ -z "${STEMS_WORKSPACE-}${STEMS_DEVICES-}${STEMS_CONFIRM-}" ]
echo "compute $1" >> calls
exit "${COMPUTE:-0}"
''')
        self.script('deploy/storage.sh', '''
echo "storage $1" >> calls
if [ "${DISABLED:-}" = yes ]; then echo "Skipping maintenance."; fi
exit "${STORAGE:-0}"
''')

    def script(self, path, body):
        file = self.root / path
        file.write_text('#!/bin/sh\nset -eu\n' + body)
        file.chmod(0o700)

    def invoke(self, *args, status=0, **env):
        calls = self.root / 'calls'
        calls.write_text('')
        settings = dict(PATH=str(self.root / 'bin'), DEPLOY_HOST='app', STORAGE_HOST='disk',
                        STEMS_WORKSPACE='all', STEMS_DEVICES='0', STEMS_CONFIRM='purge',
                        STORAGE_TOKEN='secret-fixture-value')
        settings.update(env)
        result = sp.run(['deploy/deploy.sh', *args], cwd=self.root, env=settings, text=True,
                        stdout=sp.PIPE, stderr=sp.STDOUT, timeout=10)
        self.assertEqual(result.returncode, status, result.stdout)
        self.assertNotIn(settings['STORAGE_TOKEN'], result.stdout)
        return calls.read_text().splitlines(), result.stdout

    def test_preview_and_no_restart(self):
        calls, output = self.invoke('--plan')
        self.assertEqual(calls, ['build', 'inspect', 'managed', 'compute preview', 'storage preview'])
        self.assertIn('App: update', output)
        calls, output = self.invoke(APP='unchanged', MANAGED='absent', DISABLED='yes')
        self.assertEqual(calls, ['build', 'inspect', 'managed', 'storage follow'])
        for role in ('compute', 'storage'):
            self.assertIn(f'[{role}] skipped', output)

    def test_repair_and_app_failure(self):
        calls, output = self.invoke(APP='repair', RESTART='1', status=1)
        self.assertIn('restart', calls)
        self.assertNotIn('managed', calls)
        self.assertNotIn('storage follow', calls)
        self.assertIn('[app] failed', output)
        self.assertIn('[compute] skipped (app failed', output)
        self.assertIn('[storage] skipped (app failed', output)

    def test_independent_failures_and_retries(self):
        calls, output = self.invoke(COMPUTE='1', STORAGE='255', status=1)
        self.assertIn('restart', calls)
        self.assertIn('[app] follow OK', output)
        self.assertEqual(calls[-2:], ['compute follow', 'storage follow'])
        for role in ('compute', 'storage'):
            self.assertIn(f'[{role}] failed', output)
            self.assertIn(f'DEPLOY_ROLES={role}', output)
            retry, _ = self.invoke(DEPLOY_ROLES=role)
            self.assertNotIn('build', retry)
            self.assertEqual(retry[-2:], ['protocols', role + ' follow'])

    def test_incompatible_contract_and_invalid_input(self):
        versions = (HERE.parent / 'internal/version/version.go').read_text()
        self.assertIn('ComputeProtocol = "mel-ht-v1"', versions)
        self.assertIn('StorageProtocol = "/storage/v1/"', versions)
        calls, output = self.invoke(DEPLOY_ROLES='compute,storage', COMPUTE_PROTOCOL='legacy',
                                    STORAGE_PROTOCOL='/storage/v0/', status=1)
        self.assertEqual(calls, ['managed', 'protocols', 'protocols'])
        self.assertEqual(output.count('incompatible app protocol'), 2)
        for settings in (dict(DEPLOY_ROLES='compute,'), dict(DEPLOY_ROLES=''), dict(DEPLOY_DIR='/srv/../etc'),
                         dict(DEPLOY_HOST='-oProxyCommand=unsafe')):
            self.assertEqual(self.invoke(status=2, **settings)[0], [])


class Workers(unittest.TestCase):
    def test_storage_preview_and_registration(self):
        storage = manager('storage')
        server = dict(id='one', enabled=True, revoked=False, encrypted=True, expiring=False)
        client = dict(id='one', installed=True, expiring=False, active=True, paused=False)
        actions = []

        @contextlib.contextmanager
        def session(target, side, action):
            yield lambda verb, **kw: actions.append(verb), server if side == 'app' else client

        storage.session = session
        storage.release = lambda: dict(binary=base64.b64encode(b'new').decode(), unit='service')
        with patch.dict(os.environ, DEPLOY_HOST='app', STORAGE_HOST='disk'), contextlib.redirect_stdout(io.StringIO()):
            storage.operate('preview')
            self.assertEqual(actions, [])
            client.update(binary_sha256=hashlib.sha256(b'new').hexdigest(),
                          unit_sha256=hashlib.sha256(b'service').hexdigest())
            storage.operate('follow')
            self.assertEqual(actions, ['wait'])
            client.update(paused=True, active=False)
            storage.operate('follow')
            self.assertEqual(actions, ['wait'])
            client.update(unit_sha256='different')
            storage.operate('follow')
            self.assertEqual(actions, ['wait', 'install'])
            client.update(expiring=True)
            storage.operate('preview')
            self.assertEqual(actions, ['wait', 'install'])

    def test_compute_preserves_running_release_and_pause(self):
        m = manager('stems')
        tmpdir = tempfile.TemporaryDirectory()
        self.addCleanup(tmpdir.cleanup)
        tmp = tmpdir.name
        self.addCleanup(os.chdir, os.getcwd())
        os.chdir(tmp)
        with contextlib.redirect_stdout(io.StringIO()):
            for key in ('ROOT', 'CONF', 'SYSTEM', 'STATE', 'DATA'):
                setattr(m, key, Path(tmp) / key)
            for name in m.BUNDLE:
                if name in (m.UNIT, 'listener.conf'):
                    shutil.copy(HERE / 'stems' / name, name)
                else:
                    Path(name).write_text('one')
            current = dict(version='one', code=m.hashfiles(m.BUNDLE), runtime='a'*24,
                           models='b'*24, devices='0,2')
            code, runtime, models = m.paths(current)
            for folder in (code, runtime, models):
                folder.mkdir(parents=True)
                (folder / '.complete').touch()
            for name in m.BUNDLE:
                shutil.copy(name, code / name)
            m.save(dict(format=1, current=current, scope=42))
            unit = m.inventory()[0]
            m.write(unit, m.render(current, 42)[0])
            self.assertIn('AKKOORD_WORKER_VERSION=one', unit.read_text())
            events = []
            m.system = lambda *args: events.append(args)
            m.running = lambda: True
            m.ready = lambda scope, connected: events.append((scope, connected)) or True
            m.prepare = lambda devices: self.fail('unexpected provisioning')
            args = argparse.Namespace(action='preview', devices='cpu')
            Path('VERSION').write_text('two')
            m.operate(args)
            self.assertEqual(events, [])
            args.action = 'follow'
            m.operate(args)
            self.assertEqual(events, [(42, True)])
            args.action = 'pause'
            m.operate(args)
            self.assertTrue((m.ROOT / 'paused').exists())
            m.running = lambda: False
            args.action = 'preview'
            Path('worker.py').write_text('new worker')
            with patch.object(m.sp, 'run', return_value=sp.CompletedProcess([], 1)):
                m.operate(args)
                args.action = 'follow'
                m.prepare = lambda devices: self.assertEqual(devices, '0,2') or current
                m.operate(args)
            self.assertEqual(events, [(42, True), ('disable', '--now', m.UNIT)])
            self.assertTrue((m.ROOT / 'paused').exists())
            m.plan = lambda *args: None
            def rejected(scope):
                self.assertFalse((m.ROOT / 'paused').exists())
                raise m.Error('registration refused')
            m.start = rejected
            args.action = 'resume'
            with self.assertRaises(m.Error):
                m.operate(args)
            self.assertTrue((m.ROOT / 'paused').exists())
            m.start = lambda scope: events.append(('start', scope))
            m.operate(args)
            self.assertEqual(events[-1], ('start', 42))
            self.assertFalse((m.ROOT / 'paused').exists())


if __name__ == '__main__':
    unittest.main()
