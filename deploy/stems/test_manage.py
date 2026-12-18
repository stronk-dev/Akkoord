"""Lifecycle tests use private trees, fake systemd and no host, model or network."""
import argparse
import contextlib
import io
from pathlib import Path
import shutil
import sqlite3
import subprocess as sp
import sys
import tempfile
import unittest
from unittest.mock import patch

import manage as m


class Manager(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        for key in ('ROOT', 'CONF', 'SYSTEM', 'STATE', 'DATA'):
            self.stub(key, self.root/key)
        m.DATA.mkdir()
        (m.DATA/'original').write_text('preserve')
        self.active = False
        self.actions = []
        self.version = 1
        self.stub('system', self.service)
        self.stub('running', lambda: self.active)
        self.stub('ready', lambda scope, connected=False: self.active or not connected)
        self.stub('prepare', self.stage)
        self.stub('restart_app', lambda args, scope: self.actions.append(('app', scope)))
        self.stub('validate', lambda r: None)
        self.stub('plan', lambda scope, enforce=False: None)
        self.enter(patch.object(sp, 'check_output', return_value=b'-stems-workspace'))
        self.enter(contextlib.redirect_stdout(io.StringIO()))

    def enter(self, ctx):
        value = ctx.__enter__()
        self.addCleanup(ctx.__exit__, None, None, None)
        return value

    def stub(self, key, value):
        self.enter(patch.object(m, key, value))

    def service(self, *args):
        self.actions.append(args)
        if args[0] == 'enable':
            self.active = True
        if args[0] in ('disable', 'stop'):
            self.active = False
        if args[0] == 'clean':
            self.assertEqual(args, ('clean', '--what=state', m.UNIT))
            self.assertFalse(self.active)
            m.STATE.rmdir()

    def stage(self, devices):
        release = dict(version=str(self.version), devices=devices, code=f'{self.version:024x}',
                       runtime='b'*24, models='d'*24)
        code, env, models = m.paths(release)
        for d in (code, env, models):
            d.mkdir(parents=True, exist_ok=True)
        for name in ('listener.conf', m.UNIT):
            shutil.copyfile(Path(__file__).with_name(name), code/name)
        return release

    def do(self, action, workspace=None, devices=None, confirm=None):
        m.operate(argparse.Namespace(action=action, workspace=workspace, devices=devices,
                                     dir=self.root, addr='127.0.0.1:8080', confirm=confirm))

    def test_follow(self):
        # Exercise the unchanged path with actual staged file digests.
        self.do('install', devices='0,2')
        self.do('enable', 24)
        config = m.managed()
        release = config['current']
        code, env, models = m.paths(release)
        staged = self.root/'staging'
        staged.mkdir()
        for name in m.BUNDLE:
            if not (code/name).exists():
                (code/name).write_text('fixture')
            shutil.copyfile(code/name, staged/name)
        for directory in (code, env, models):
            (directory/'.complete').touch()
        release['code'] = m.hashfiles([code/name for name in m.BUNDLE])
        new = m.paths(release)[0]
        code.rename(new)
        unit = m.inventory()[0]
        unit.write_bytes(m.render(release, 24)[0])
        m.save(config)
        actions = self.actions.copy()
        (staged/'VERSION').write_text('newer')
        with contextlib.chdir(staged):
            self.do('preview')
            # Simulate the app restarting just after the previous report.
            with patch.object(m,'ready',side_effect=[False]*30+[True]), patch.object(m.time,'sleep'):
                self.do('follow')
            self.assertEqual(self.actions, actions)
            self.do('pause')
            paused = m.ROOT/'paused'
            self.assertTrue(paused.is_file())
            with patch.object(sp,'run',return_value=sp.CompletedProcess([],0)):
                with self.assertRaisesRegex(m.Error, 'enabled but stopped'):
                    self.do('follow')
            (staged/'worker.py').write_text('upgrade')
            self.version = 2
            with patch.object(sp,'run',return_value=sp.CompletedProcess([],1)):
                self.do('preview')
                self.assertEqual(m.managed()['current']['version'], '1')
                self.do('follow')
            self.assertTrue(paused.is_file())
            self.assertFalse(self.active)
            self.assertEqual(m.managed()['current']['version'], '2')
            self.assertIn('-devices 0,2 -workspace 24',unit.read_text())
            self.do('resume')
            self.assertFalse(paused.exists())

    def test_lifecycle(self):
        unit, listener, token, manifest = m.inventory()
        self.do('install', devices='0,2')
        self.do('install')
        self.assertFalse(listener.exists() or token.exists() or self.active)
        self.assertIn('PrivateDevices=no', unit.read_text())
        self.assertNotIn(('app', None), self.actions)
        with self.assertRaises(m.Error):
            self.do('enable')
        self.do('enable', 0)
        self.assertTrue(self.active)
        self.assertIn('-workspace all', unit.read_text())
        self.assertNotIn('STEMS_WORKSPACE', listener.read_text())
        old = token.read_bytes()
        self.assertEqual(token.stat().st_mode & 0o777, 0o600)
        self.assertNotIn(old, manifest.read_bytes()+unit.read_bytes()+listener.read_bytes())
        self.do('enable', 24)
        self.assertIn('AKKOORD_STEMS_WORKSPACE=24', listener.read_text())
        self.assertIn('-workspace 24', unit.read_text())
        self.do('pause')
        self.version = 2
        self.do('update')
        self.assertFalse(self.active)
        self.assertEqual(token.read_bytes(), old)
        self.do('rotate')
        self.assertFalse(self.active)
        self.assertNotEqual(token.read_bytes(), old)
        self.do('resume')
        self.assertTrue(self.active)
        self.version = 3
        self.do('update', devices='cpu')
        self.assertIn('PrivateDevices=yes', unit.read_text())
        self.do('cleanup')
        self.assertEqual(len(list((m.ROOT/'code').iterdir())), 2)
        self.do('rollback')
        self.assertTrue(self.active)
        self.assertIn('-devices 0,2 -workspace 24', unit.read_text())
        self.assertEqual(m.managed()['current']['version'], '2')
        self.assertEqual(m.managed()['scope'], 24)
        m.STATE.mkdir()
        self.do('uninstall')
        self.do('uninstall')
        self.assertFalse(self.active or unit.exists() or listener.exists() or token.exists() or m.STATE.exists())
        self.assertTrue(list((m.ROOT/'models').iterdir()))
        self.do('install')
        self.assertFalse(self.active)
        self.do('enable', 0)
        with self.assertRaises(m.Error):
            self.do('purge')
        self.assertTrue(self.active)
        self.do('purge', confirm='purge')
        self.do('purge', confirm='purge')
        self.assertFalse(m.ROOT.exists() or m.CONF.exists() or self.active)
        self.assertEqual((m.DATA/'original').read_text(), 'preserve')

    def test_private_listener_with_existing_proxy_filter(self):
        # Both a fresh install and an in-place enable of an older verified
        # bundle need the same narrow exception. Never reset the host list.
        self.do('install', devices='cuda')
        unit, listener, token, manifest = m.inventory()
        code, _, _ = m.paths(m.managed()['current'])
        template = code/'listener.conf'
        allow = 'IPAddressAllow=127.0.0.1/32'
        original = template.read_text()
        for legacy in (True, False):
            source = original.replace(allow, '') if legacy else original
            template.write_text(source)
            self.do('enable', 0 if legacy else 5)
            bridge = listener.read_text().splitlines()
            self.assertEqual([x for x in bridge if x.startswith('IPAddress')], [allow])
            self.assertIn('Environment=AKKOORD_STEMS_LISTEN=127.0.0.1:42082', bridge)
            self.assertEqual(template.read_text(), source)
            self.assertIn('IPAddressDeny=any', unit.read_text())
        self.assertIn(allow, original.splitlines())
        self.do('uninstall')
        self.assertFalse(listener.exists())

    def test_rollback_on_failure(self):
        self.do('install')
        self.do('enable', 5)
        snapshot = [p.read_bytes() for p in m.inventory()]
        with patch.object(m, 'start', side_effect=m.Error('registration failed')):
            for action in ('enable', 'rotate', 'update'):
                self.version += 1
                with self.assertRaises(m.Error):
                    self.do(action, 0)
                self.assertEqual([p.read_bytes() for p in m.inventory()], snapshot)
                self.assertTrue(self.active)
        with patch.object(m, 'validate', side_effect=m.Error('invalid model')):
            with self.assertRaises(m.Error):
                self.do('enable', 0)
        self.assertTrue(self.active)
        self.assertEqual([p.read_bytes() for p in m.inventory()], snapshot)

    def test_no_takeover(self):
        unit = m.inventory()[0]
        unit.parent.mkdir()
        unit.write_text('manually installed')
        for action in ('install', 'uninstall', 'purge'):
            with self.assertRaises(m.Error):
                self.do(action, confirm='purge')
        self.assertEqual(unit.read_text(), 'manually installed')
        self.assertEqual(self.actions, [])

    def test_interrupted_staging(self):
        directory = self.root/'incomplete'
        with self.assertRaises(m.Error):
            m.provision(directory, lambda d: m.require(False, 'bad archive'))
        self.assertFalse(directory.exists())
        m.provision(directory, lambda d: None)
        m.provision(directory, lambda d: self.fail('rebuilding unchanged packages'))

    def test_inventory(self):
        path = m.DATA/'db'
        with sqlite3.connect(path) as db:
            db.executescript("""
              CREATE TABLE workspaces(id);
              INSERT INTO workspaces VALUES(1),(2);
              CREATE TABLE recordings(id,workspace_id,state,parent_id,source_rev,duration,size,audio_rev);
              INSERT INTO recordings VALUES(1,1,'draft',NULL,0,1800,8,2),
                (2,1,'uploading',NULL,0,10,9,1), (3,1,'draft',NULL,1,7,9,1),
                (4,1,'published',NULL,1,55,1,1), (5,1,'published',1,0,12,8,1),
                (6,2,'published',NULL,1,0,10,1);
              CREATE TABLE recording_parts(recording_id,audio_rev,gen);
              INSERT INTO recording_parts VALUES(4,1,2),(1,1,2);
            """)
        db.close()

        def inventory(scope):
            r = sp.run([sys.executable, '-I', '-c', m.INVENTORY, path, str(scope)],
                       capture_output=True, text=True, check=True)
            return r.stdout.strip()

        self.assertEqual(inventory(0), '[2, 1800, 1800, 10, 1]')
        self.assertEqual(inventory(1), '[1, 1800, 1800, 8, 0]')
        migration = Path(__file__).resolve().parents[2]/'internal/db/migrations/0067_parts_policy.sql'
        with sqlite3.connect(path) as db:
            db.execute("ALTER TABLE recordings ADD COLUMN created_at INTEGER DEFAULT 1")
            db.execute("ALTER TABLE recordings ADD COLUMN kind TEXT DEFAULT 'session'")
            db.executescript(migration.read_text())
            self.assertEqual(inventory(0), '[2, 1800, 1800, 10, 1]')
            db.execute("INSERT INTO part_policies VALUES(1,'takes')")
            db.commit()
            self.assertEqual(inventory(0), '[1, 0, 0, 10, 1]')
            self.assertEqual(inventory(1), '[0, 0, 0, 0, 0]')
            db.execute('INSERT INTO part_requests VALUES(1,2)')
            db.commit()
            self.assertEqual(inventory(1), '[1, 1800, 1800, 8, 0]')
        db.close()


if __name__ == '__main__':
    unittest.main()
