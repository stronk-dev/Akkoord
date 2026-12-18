"""Disposable SSH/systemd fixture. Exercises the shipped scripts and real OpenSSL."""
import json
import os
from pathlib import Path
import shutil
import socket
import subprocess as sp
import sys
import tempfile
import types
import unittest


def fixture():
    # The bootstrap is constant. Execute the real SSH payload with isolated
    # paths, fake systemd/runuser/clock and an artificial two-disk mount table.
    target, command = sys.argv[-2:]
    assert target in ('app', 'pool') and 'exec(sys.stdin' in command
    root = Path.cwd()
    box = root / target
    assert (root / 'fixture').exists()
    source = sys.stdin.buffer.read(int(sys.stdin.buffer.readline()))
    assert source == Path('deploy/storage/host.py').read_bytes()
    h = types.ModuleType('fixture')
    exec(source, vars(h))
    h.CONFIG, h.CONF = box / 'etc/config.json', box / 'etc'
    h.RUNTIME, h.MANAGED = h.CONF / 'runtime/status.json', h.CONF / 'managed'
    h.BIN, h.SYSTEM, h.LOCK = box / 'bin', box / 'units', box / 'lock'
    h.UNIT, h.LISTENER = h.SYSTEM / h.NAME, h.SYSTEM / 'app.d/80-storage.conf'
    user = os.getuid(), os.getgid()
    h.account = lambda name: user
    h.os.getuid = lambda: 0
    h.os.chown = h.os.fchown = lambda *_: None
    h.private_system_path = lambda path: False
    h.mounted = lambda path: (path / 'mounted').exists()
    check = h.check_address
    h.check_address = lambda address: check('127.0.0.1:' + os.getenv('BUSY_PORT', '0'))
    h.time.sleep = lambda seconds: None
    clock = 1700000000
    status = root / 'app/etc/runtime/status.json'
    if status.exists():
        clock = max(clock, text(status)['seen'])
    clock += int(os.getenv('ELAPSED', '0'))
    h.time.time = lambda: int(clock)
    if os.getenv('LIVE_PULSE') and target == 'app':
        def heartbeat(seconds):
            status.write_text(json.dumps(dict(text(status), seen=clock+1)))
        h.time.sleep = heartbeat
    if os.getenv('DUE_ON') == target:
        h.CHECK = 400 * 86400
    if target == 'pool' and os.getenv('DISCONNECT_AFTER_PAIR'):
        # Simulate hard SSH loss after writing credentials, before commit.
        # Keep even temporary openssl material in the disposable fixture.
        h.tempfile.tempdir = str(box)
        pair = h.Host.pair
        def disconnect(host, **kw):
            pair(host, **kw)
            os._exit(73)
        h.Host.pair = disconnect
    original = h.command

    def fake(*args, check=True):
        if args[0] == 'openssl':
            return original(*args, check=check)
        assert args[0] == 'runuser' and args[4] == h.BIN / h.NAME
        disk = json.loads(h.CONFIG.read_text())
        folder = Path(disk['root'])
        marker = folder / '.akkoord-vault'
        if args[5] == 'init':
            assert not any(folder.iterdir())
            marker.write_text(disk['id'])
        assert args[5] in ('init', 'check') and marker.read_text() == disk['id']
        assert all(h.mounted(Path(path)) for path in disk['backing'])
    h.command = fake

    def system(cmd, *args, check=True):
        active, enabled = box / 'active', box / 'enabled'
        if cmd == 'is-active':
            return active.exists()
        if cmd == 'is-enabled':
            return enabled.exists()
        if cmd == 'restart':
            if target == 'pool':
                cfg = json.loads(h.CONFIG.read_text())
                app = root / 'app/etc'
                assert (h.CONF / 'cert.pem').read_bytes() == (app / 'peer.pem').read_bytes()
                if h.BIN.joinpath('version').read_text() != 'broken':
                    (app / 'runtime/status.json').write_text(json.dumps(dict(id=cfg['id'], connected=True,
                        healthy=True, ready=True, seen=int(clock)+1, free=1024, used=0)))
            active.touch()
        elif cmd == 'stop':
            active.unlink(missing_ok=True)
        elif cmd == 'enable':
            enabled.touch()
        elif cmd == 'disable':
            enabled.unlink(missing_ok=True)
            active.unlink(missing_ok=True)
        else:
            assert cmd == 'daemon-reload'
        return True
    h.system = system
    # New roots on a real host are owned by root. Map the unprivileged
    # fixture's ownership without changing any system permissions.
    if user[0]:
        original_stat = h.Path.stat
        def stat(path, **kw):
            st = original_stat(path, **kw)
            if path == root / 'mount/data' and not h.CONFIG.exists():
                return st._replace(st_uid=0) if hasattr(st, '_replace') else os.stat_result((*st[:4], 0, *st[5:]))
            return st
        h.Path.stat = stat
    os.umask(0o077)
    h.Host().serve()


def text(path):
    return json.loads(path.read_text())


class Managed(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = r = Path(tmp.name).resolve()
        (r / 'fixture').touch()
        src = Path(__file__).resolve().parent
        for directory in ('bin','deploy/storage','mount/data','a','b','app/units','pool/units'):
            (r / directory).mkdir(parents=True)
        for file in ('storage.sh', 'env.sh', 'storage/manage.py', 'storage/host.py',
                     'storage/listener.conf', 'storage/akkoord-storage.service'):
            shutil.copy(src.parent / file, r / 'deploy' / file)
        (r / 'app/active').touch()
        for disk in ('a','b','mount'):
            (r / disk / 'mounted').touch()
        for file, command in [('bin/ssh', 'exec python3 -IB "$FIXTURE" ssh "$@"'),
                              ('bin/go', 'printf "\\177ELF%s" "$BUILD" > "$6"'),
                              ('deploy/version.sh', 'echo "$BUILD"')]:
            (r / file).write_text('#!/bin/sh\nset -eu\n' + command + '\n')
            (r / file).chmod(0o755)
        (r / 'deploy/deploy.env').write_text(f'''DEPLOY_HOST=app
STORAGE_HOST=pool
STORAGE_APP_IP=10.63.1.2
STORAGE_WORKER_IP=10.63.1.3
STORAGE_ROOT={r}/mount/data
STORAGE_MOUNT={r}/mount
STORAGE_BACKING={r}/a,{r}/b
ACTION=uninstall
''')
        self.env = dict(PATH=str(r / 'bin') + os.pathsep + os.environ['PATH'],
                        FIXTURE=str(Path(__file__).resolve()), BUILD='one')
        self.app, self.pool = r / 'app/etc', r / 'pool/etc'

    def run_action(self, action='', fail=False, **settings):
        args = ['deploy/storage.sh'] + ([action] if action else [])
        res = sp.run(args, cwd=self.root, env=dict(self.env, **settings),
                     text=True, capture_output=True, timeout=16)
        self.assertEqual(res.returncode != 0, fail, f'{args}: {res.stdout} {res.stderr}')
        self.assertNotIn('PRIVATE KEY', res.stdout + res.stderr)
        return res.stdout + res.stderr

    def test_preflight(self):
        self.run_action()
        self.run_action('follow')
        for flag in ('STORAGE_PRIVATE', 'STORAGE_ENCRYPTION'):
            self.assertIn('Remove STORAGE_PRIVATE', self.run_action('setup', fail=True, **{flag:'off'}))
        policy = self.app.parent / 'akkoord/storage-encryption'
        policy.parent.mkdir()
        policy.write_text('typo')
        self.assertIn('invalid app storage encryption mode', self.run_action('plan', fail=True))
        policy.unlink()
        self.run_action('plan', fail=True, STORAGE_APP_IP='0.0.0.0')
        self.run_action('plan', fail=True, STORAGE_HOST='-oProxyCommand=xx')
        self.assertIn('encrypted', self.run_action('plan'))
        with socket.socket() as busy:
            busy.bind(('127.0.0.1', 0))
            for action in ('plan', 'setup'):
                self.assertIn('STORAGE_PORT', self.run_action(action, fail=True,
                              BUSY_PORT=str(busy.getsockname()[1])))
        self.assertFalse((self.root / 'pool/bin').exists())
        (self.root / 'a/mounted').unlink()
        self.assertIn('mount', self.run_action('setup', fail=True))
        self.assertFalse(self.app.exists() or self.pool.exists())

    def test_plaintext_and_missing_mount(self):
        policy = self.app.parent / 'akkoord/storage-encryption'
        policy.parent.mkdir()
        policy.write_text('off')
        self.assertIn('readable by the storage operator', self.run_action('setup'))
        cfg = text(self.app / 'config.json')
        self.assertTrue(cfg['allow_private'])
        self.assertEqual(cfg['active_key'], '')
        policy.unlink()
        self.assertIn('readable by the storage operator', self.run_action('plan'))
        self.assertEqual([x.name for x in (self.app / 'keys').iterdir()], ['integrity.key'])
        self.run_action('pause')
        (self.pool / 'cert.pem').unlink()
        self.run_action('upgrade')
        self.assertTrue((self.pool / 'cert.pem').exists())
        self.run_action('revoke')
        root = self.root / 'mount/data'
        root.rename(self.root / 'saved')
        self.run_action('setup', fail=True)
        self.assertFalse(root.exists())
        root.mkdir()
        self.assertIn('unexpectedly empty', self.run_action('setup', fail=True))
        self.assertFalse(any(root.iterdir()))

    def test_legacy_scope(self):
        self.run_action('setup')
        path = self.app / 'config.json'
        cfg = text(path)
        cfg['allow_private'] = False
        path.write_text(json.dumps(cfg))
        self.assertIn('review legacy', self.run_action('plan', fail=True))
        self.assertEqual(text(path), cfg)

    def test_scheduled_renewal(self):
        self.run_action('setup')
        stamp = self.app / 'last-renew'
        self.assertIn('"weekly_check": "unknown"', self.run_action())
        self.run_action('renew')
        self.assertIn('"weekly_check": "current"', self.run_action())
        checked = stamp.read_bytes()
        self.assertIn('"weekly_check": "overdue"', self.run_action(ELAPSED=str(10 * 86400)))
        self.assertEqual(stamp.read_bytes(), checked)
        self.run_action('pause')
        for side in ('app', 'pool'):
            old = (self.pool / 'cert.pem').read_bytes()
            self.run_action('renew', DUE_ON=side)
            self.assertNotEqual((self.pool / 'cert.pem').read_bytes(), old)
            self.assertEqual((self.pool / 'cert.pem').read_bytes(), (self.app / 'peer.pem').read_bytes())
            self.assertFalse((self.root / 'pool/enabled').exists())
        self.run_action('resume')

    def test_interrupted_pair(self):
        self.run_action('setup')
        ident = text(self.app / 'config.json')['id']
        keys = {p.name:p.read_bytes() for p in (self.app / 'keys').iterdir()}
        self.run_action('renew', DUE_ON='app', DISCONNECT_AFTER_PAIR='1', fail=True)
        self.assertFalse((self.app / 'last-renew').exists())
        self.assertIn('pin missing or mismatched', self.run_action())
        for action in ('renew', 'follow', 'resume'):
            self.assertIn('ACTION=rotate', self.run_action(action, fail=True))
        self.run_action('rotate')
        self.assertEqual((self.pool / 'cert.pem').read_bytes(), (self.app / 'peer.pem').read_bytes())
        self.assertEqual(text(self.app / 'config.json')['id'], ident)
        self.assertEqual({p.name:p.read_bytes() for p in (self.app / 'keys').iterdir()}, keys)
        self.run_action('renew')
        self.assertTrue((self.app / 'last-renew').is_file())

    def test_revoked_from_app(self):
        self.run_action('setup')
        marker = self.app / 'runtime/revoked'
        marker.touch()
        cert = (self.app / 'peer.pem').read_bytes()
        self.run_action('follow')
        self.run_action('renew', DUE_ON='app')
        self.assertFalse((self.app / 'last-renew').exists())
        self.assertEqual(cert, (self.app / 'peer.pem').read_bytes())
        self.run_action('upgrade', fail=True)
        self.assertTrue(marker.exists())
        self.run_action('rotate')
        self.assertFalse(marker.exists())
        self.assertNotEqual(cert, (self.app / 'peer.pem').read_bytes())

    def test_lifecycle(self):
        self.run_action('setup')
        a, b = self.app, self.pool
        cfg = text(a / 'config.json')
        self.assertFalse(cfg['allow_remote_only'])
        self.assertTrue(cfg['active_key'] and cfg['allow_private'])
        self.assertEqual(set(text(b / 'config.json')), {'id','server','root','mount','backing','budget_mib'})
        self.assertEqual(cfg['id'], text(b / 'config.json')['id'])
        self.assertIn('IPAddressAllow=10.63.1.3/32', (self.root / 'app/units/app.d/80-storage.conf').read_text())
        unit = (self.root / 'pool/units/akkoord-storage').read_text()
        self.assertIn('IPAddressAllow=10.63.1.2/32', unit)
        self.assertIn('ReadWritePaths=' + str(self.root / 'mount/data'), unit)
        keys = {p.name:p.read_bytes() for p in (a / 'keys').iterdir()}
        self.assertEqual(len(keys), 2)
        for name,val in keys.items():
            self.assertEqual(len(val), 32)
            self.assertEqual((a / 'keys' / name).stat().st_mode & 0o777, 0o400)
        certificate = sp.check_output(['openssl','x509','-in',a / 'cert.pem','-noout','-text'],text=True)
        self.assertIn('IP Address:10.63.1.2', certificate)
        self.assertIn('CA:FALSE', certificate)
        old = (b / 'cert.pem').read_text()
        self.assertIn('worker_sha256', self.run_action())
        self.assertIn('Storage: update', self.run_action('preview', BUILD='two', DUE_ON='app'))
        self.assertEqual((self.root / 'pool/bin/version').read_text(), 'one')
        self.assertEqual((b / 'cert.pem').read_text(), old)
        self.assertIn('did not reconnect', self.run_action('follow', fail=True))
        self.assertIn('No restart', self.run_action('follow', LIVE_PULSE='1'))
        self.assertIn('Neither certificate', self.run_action('renew', BUILD='two'))
        self.assertEqual((b / 'cert.pem').read_text(), old)
        (b / 'cert.pem').unlink()
        self.run_action('renew', BUILD='two')
        self.assertNotEqual((b / 'cert.pem').read_text(), old)
        self.assertEqual((self.root / 'pool/bin/version').read_text(), 'one')
        old = (b / 'cert.pem').read_text()
        self.assertNotEqual((a / 'key.pem').read_bytes(), (b / 'key.pem').read_bytes())
        self.run_action('pause')
        self.run_action('rotate')
        self.assertNotEqual(old, (b / 'cert.pem').read_text())
        self.assertEqual((b / 'cert.pem').read_bytes(), (a / 'peer.pem').read_bytes())
        self.run_action('follow', BUILD='two')
        self.assertFalse((self.root / 'pool/enabled').exists())
        self.run_action('rollback')
        self.run_action('resume')
        version = self.root / 'pool/bin/version'
        self.assertEqual(version.read_text(), 'one')
        self.run_action('upgrade', fail=True, BUILD='broken')
        self.assertEqual(version.read_text(), 'one')
        self.run_action('revoke', STORAGE_HOST='offline')
        self.assertFalse(text(a / 'config.json')['enabled'])
        self.assertFalse((a / 'peer.pem').exists())
        self.run_action('uninstall')
        self.assertFalse(version.exists() or (b / 'key.pem').exists())
        self.run_action('setup')
        self.assertEqual(text(a / 'config.json'), cfg)
        self.assertEqual({p.name:p.read_bytes() for p in (a / 'keys').iterdir()}, keys)

    def test_catalogue_setup(self):
        self.assertIn('set STORAGE_CATALOGUE_DIR', self.run_action('catalogue-setup', fail=True))
        catalogue = self.root / 'mount/catalogue'
        self.assertIn('identity mismatch', self.run_action('catalogue-setup', fail=True,
                      STORAGE_CATALOGUE_DIR=str(catalogue)))
        self.run_action('setup')
        before = text(self.pool / 'config.json')
        for bad in (str(self.root / 'mount/data/index'), str(self.root / 'mount'), 'relative', str(self.root / 'x y')):
            self.run_action('catalogue-setup', fail=True, STORAGE_CATALOGUE_DIR=bad)
        self.run_action('catalogue-setup', fail=True, STORAGE_CATALOGUE_DIR=str(catalogue), STORAGE_CATALOGUE_BUDGET_MIB='10')
        self.assertEqual(text(self.pool / 'config.json'), before)
        dropin = self.root / 'pool/units/akkoord-storage.service.d/80-catalogue.conf'
        self.assertFalse(catalogue.exists() or dropin.exists())
        out = self.run_action('catalogue-setup', LIVE_PULSE='1', STORAGE_CATALOGUE_DIR=str(catalogue))
        self.assertIn('Bij de opslagwerker', out)
        cfg = text(self.pool / 'config.json')
        self.assertEqual(cfg, dict(before, catalogue_dir=str(catalogue), catalogue_budget_mib=51200))
        self.assertTrue(catalogue.is_dir() and catalogue.stat().st_mode & 0o777 == 0o700)
        unit = dropin.read_text()
        self.assertIn('ReadWritePaths=' + str(catalogue), unit)
        self.assertIn('IPAddressAllow=any', unit)
        # The object pool's own config is untouched on the app side.
        self.assertNotIn('catalogue_dir', text(self.app / 'config.json'))
        self.run_action('catalogue-setup', LIVE_PULSE='1', STORAGE_CATALOGUE_DIR=str(catalogue),
                        STORAGE_CATALOGUE_BUDGET_MIB='2048')
        self.assertEqual(text(self.pool / 'config.json')['catalogue_budget_mib'], 2048)
        self.run_action('uninstall')
        self.assertFalse(dropin.exists())

if __name__ == '__main__':
    if sys.argv[1:] and sys.argv[1] == 'ssh':
        fixture()
    else:
        unittest.main()
