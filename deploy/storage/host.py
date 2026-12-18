"""Private half of make storage. One short-lived SSH process per host."""
import base64
import fcntl
import hashlib
import json
import os
from pathlib import Path
import pwd
import re
import secrets
import socket
import stat
import subprocess as sp
import sys
import tempfile
import time

NAME = 'akkoord-storage'
CONF = Path('/etc/akkoord-storage')
BIN = Path('/opt/akkoord-storage')
SYSTEM = Path('/etc/systemd/system')
LISTENER = SYSTEM / 'akkoord.service.d/80-storage.conf'
UNIT = SYSTEM / (NAME + '.service')
LOCK = Path('/run/akkoord-storage.lock')
CONFIG = CONF / 'config.json'
RUNTIME = CONF / 'runtime/status.json'
MANAGED = CONF / 'managed'
CHECK = 30 * 86400


def require(ok, message):
    if not ok:
        raise ValueError(message)


def command(*args, check=True):
    # Never echo subprocess buffers. Keep certificates, paths and diagnostics out of SSH logs.
    return sp.run(args, stdin=sp.DEVNULL, capture_output=True, check=check, timeout=90)


def system(*args, check=True):
    return command('systemctl', *args, check=check).returncode == 0


def account(name):
    record = pwd.getpwnam(name)
    return record.pw_uid, record.pw_gid


def folder(path, mode=0o755, owner=(0, 0)):
    require(path.resolve() == path, 'unexpected directory link')
    path.mkdir(exist_ok=True)
    require(path.is_dir(), 'expected directory')
    os.chown(path, *owner)
    path.chmod(mode)


def write(path, data, mode=0o600, owner=(0, 0)):
    if data is None:
        path.unlink(missing_ok=True)
        return
    with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as out:
        try:
            out.write(data if isinstance(data, bytes) else data.encode())
            out.flush()
            os.fchown(out.fileno(), *owner)
            os.fchmod(out.fileno(), mode)
            os.fsync(out.fileno())
            os.replace(out.name, path)
        finally:
            Path(out.name).unlink(missing_ok=True)
    fd = os.open(path.parent, os.O_RDONLY)
    try:
        os.fsync(fd)
    finally:
        os.close(fd)


def mounted(path):
    return any(line.split()[4] == str(path) for line in Path('/proc/self/mountinfo').read_text().splitlines())


def catalogue_unit():
    return SYSTEM / (NAME + '.service.d') / '80-catalogue.conf'


def private_system_path(path):
    return path.parts[1] in ('home', 'root', 'tmp', 'dev', 'proc', 'sys')


def check_address(address):
    # No listen(), traffic or persisted reservation. The real listener and
    # registration checks remain authoritative if the port changes later.
    ip, port = address.rsplit(':', 1)
    try:
        with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as probe:
            probe.bind((ip, int(port)))
    except OSError as exc:
        raise ValueError(f'cannot bind {address}: {exc.strerror}. Check STORAGE_APP_IP and STORAGE_PORT') from exc


def preflight(config):
    root, mount = Path(config['root']), Path(config['mount'])
    disks = [Path(p) for p in config['backing']]
    require(mount in root.parents and disks and mount not in disks and len(set(disks)) == len(disks),
            'use a dedicated subdirectory and distinct backing mounts')
    for path in [root, mount, *disks]:
        require(re.fullmatch(r'/[A-Za-z0-9._+/-]+', str(path)) and path.resolve() == path
                and path.is_dir() and not private_system_path(path),
                'expected real absolute pool paths without links, spaces or special characters')
    require(all(mounted(p) for p in [mount, *disks]) and not mounted(root)
            and root.stat().st_dev == mount.stat().st_dev, 'pool mount or backing disk missing')
    marker = root / '.akkoord-vault'
    if any(root.iterdir()):
        require(CONFIG.exists() and marker.is_file() and not marker.is_symlink(),
                'refusing non-empty or unmarked root')
        require(root.stat().st_uid == account(NAME)[0], 'check ownership of existing storage root')
    else:
        require(not CONFIG.exists() or not (CONF / 'initialized').exists(),
                'previously initialized root unexpectedly empty')
        require(root.stat().st_uid == 0 or CONFIG.exists() and root.stat().st_uid == account(NAME)[0],
                'new root must be owned by root')
    fs = os.statvfs(root)
    return dict(free_mib=fs.f_bavail * fs.f_frsize // (1 << 20), initialized=marker.exists())


def csr(tmp, name):
    command('openssl', 'req', '-new', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:prime256v1',
            '-nodes', '-subj', '/CN=' + name, '-keyout', tmp / 'key', '-out', tmp / 'request')
    return (tmp / 'request').read_text()


def issue(tmp, request, ip):
    # Fresh CA per rotation. It signs just two leaves and its signing key is discarded.
    (tmp / 'ca.conf').write_text('[req]\ndistinguished_name=dn\nx509_extensions=ca\n[dn]\n[ca]\n'
                                 'basicConstraints=critical,CA:TRUE,pathlen:0\nkeyUsage=critical,keyCertSign\n')
    command('openssl', 'req', '-x509', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:prime256v1',
            '-config', tmp / 'ca.conf', '-sha256', '-days', '400', '-nodes', '-subj', '/CN=Akkoord storage CA',
            '-keyout', tmp / 'cakey', '-out', tmp / 'ca')
    csr(tmp, 'Akkoord listener')
    (tmp / 'client').write_text(request)
    for src, name, ext in [('request', 'server', 'serverAuth\nsubjectAltName=IP:' + ip),
                           ('client', 'peer', 'clientAuth')]:
        (tmp / 'ext').write_text('basicConstraints=critical,CA:FALSE\nkeyUsage=critical,digitalSignature\nextendedKeyUsage=' + ext + '\n')
        command('openssl', 'x509', '-req', '-in', tmp / src, '-CA', tmp / 'ca', '-CAkey', tmp / 'cakey',
                '-set_serial', '0x01' + secrets.token_hex(15), '-extfile', tmp / 'ext',
                '-sha256', '-days', '365', '-out', tmp / name)
        command('openssl', 'verify', '-purpose', 'sslserver' if src == 'request' else 'sslclient',
                '-CAfile', tmp / 'ca', tmp / name)


def pulse(identity):
    try:
        with RUNTIME.open() as stream:
            data = json.loads(stream.read(4096))
        if data['id'] == identity and time.time() - 20 < data['seen'] <= time.time() + 1:
            return {k: data[k] for k in ('connected', 'healthy', 'ready', 'seen', 'free', 'used')}
    except (OSError, KeyError, TypeError, ValueError):
        pass
    return {}


def fingerprint(path):
    if not path.is_file():
        return ''
    der = command('openssl', 'x509', '-in', path, '-outform', 'DER', check=False)
    return hashlib.sha256(der.stdout).hexdigest() if der.returncode == 0 else ''


class Host:
    def __init__(self):
        self.before = {}
        self.service_changed = False
        self.lock = None
        self.temp = None

    def begin(self, side, action):
        self.action = action
        self.app = side == 'app'
        self.unit = 'akkoord' if self.app else NAME
        require(os.getuid() == 0, 'use root SSH access on both hosts')
        if action not in ('plan', 'status', 'preview'):
            self.lock = LOCK.open('a')
            fcntl.flock(self.lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        require(not CONF.is_symlink() and (not CONF.exists() or (CONF.resolve() == CONF and MANAGED.is_file()
                and MANAGED.read_text() == side)), 'unmanaged or wrong storage host')
        self.config = json.loads(CONFIG.read_text()) if CONFIG.exists() else {}
        identity = self.config.get('id', '')
        if action == 'setup' and self.app and not identity:
            identity = secrets.token_hex(16)
        self.was_enabled = system('is-enabled', '--quiet', self.unit, check=False)
        self.was_active = system('is-active', '--quiet', self.unit, check=False)
        installed = (LISTENER if self.app else UNIT).is_file()
        require(not installed or MANAGED.exists(), 'refusing to overwrite an unmanaged unit')
        if self.app and action not in ('status', 'preview', 'revoke', 'uninstall'):
            require(self.was_active, 'Akkoord must be installed and active')
        result = dict(id=identity, installed=installed, active=self.was_active,
                      expiring=not (CONF / 'cert.pem').exists() or
                      command('openssl', 'x509', '-in', CONF / 'cert.pem', '-checkend', str(CHECK),
                              '-noout', check=False).returncode != 0)
        if self.app:
            enabled = self.config.get('enabled', False)
            # Only the app chooses its encoding. Pin the mode and key ID on
            # first pairing, including across interrupted setup and rotation.
            self.encrypted = bool(self.config.get('active_key'))
            if action in ('plan', 'setup'):
                if self.config:
                    require(self.config.get('allow_private') is True,
                            'review legacy app storage scope in deploy/storage/README.md')
                else:
                    policy = CONF.parent / 'akkoord/storage-encryption'
                    try:
                        mode = policy.read_text().strip()
                    except FileNotFoundError:
                        mode = 'on'
                    require(mode in ('on', 'off'), 'invalid app storage encryption mode')
                    self.encrypted = mode == 'on'
            # A status query must never count as a successful maintenance run.
            stamp = CONF / 'last-renew'
            try:
                checked = int(stamp.read_text())
            except (OSError, ValueError):
                checked = 0
            age = int(time.time()) - checked
            result.update(pinned_sha256=fingerprint(CONF / 'peer.pem'),
                          last_renew_check=checked or None,
                          weekly_check='unknown' if not checked else
                          'current' if 0 <= age <= 8 * 86400 else 'overdue')
            result.update(enabled=enabled, revoked=(RUNTIME.parent / 'revoked').exists(), status=pulse(identity) if enabled else {},
                          encrypted=self.encrypted, remote_only=self.config.get('allow_remote_only', False))
        else:
            result['worker_sha256'] = fingerprint(CONF / 'cert.pem')
            if (BIN / NAME).is_file() and (BIN / 'template').is_file():
                result['binary_sha256'] = hashlib.sha256((BIN / NAME).read_bytes()).hexdigest()
                result['unit_sha256'] = hashlib.sha256((BIN / 'template').read_bytes()).hexdigest()
            result.update(paused=not self.was_enabled,
                          version=(BIN / 'version').read_text() if (BIN / 'version').exists() else '')
        return result

    def change(self, path, data, mode=0o600, owner=(0, 0)):
        require(not path.is_symlink(), 'refusing a symlink')
        if path not in self.before:
            if path.exists():
                st = path.stat()
                self.before[path] = path.read_bytes(), stat.S_IMODE(st.st_mode), (st.st_uid, st.st_gid)
            else:
                self.before[path] = (None,)
        write(path, data, mode, owner)

    def private(self, path, data):
        self.change(path, data, 0o400, account(self.unit))

    def configure(self, config):
        user = account(self.unit)
        folder(CONF, 0o750, (0, user[1]))
        if self.app and not LISTENER.parent.exists():
            folder(LISTENER.parent)
        write(MANAGED, 'app' if self.app else 'worker')
        if self.app:
            folder(RUNTIME.parent, 0o700, user)
            folder(CONF / 'keys', 0o750, (0, user[1]))
            # The previous app binary reads this compatibility marker on rollback.
            config['allow_private'] = True
            config['allow_remote_only'] = self.config.get('allow_remote_only', False)
            config['active_key'] = self.config.get('active_key', secrets.token_hex(12) if self.encrypted else '')
        if self.config:
            previous = dict(self.config, enabled=True) if self.app else self.config
            require(previous == config,
                    'existing deployment settings differ. Restore the original values')
        else:
            # Commit the target identity and recovery material before the disk
            # can receive a marker. Retrying setup must never mint a second ID.
            if self.app:
                for key in ('integrity', config['active_key']):
                    if key:
                        file = CONF / 'keys' / (key + '.key')
                        require(not file.exists(), 'restore the missing config for these existing keys')
                        write(file, secrets.token_bytes(32), 0o400, user)
            initial = dict(config, enabled=False) if self.app else config
            write(CONFIG, json.dumps(initial), 0o640, (0, user[1]))
        self.config = config

    def csr(self):
        self.temp = tempfile.TemporaryDirectory()
        return csr(Path(self.temp.name), 'Akkoord storage worker')

    def issue(self, csr):
        with tempfile.TemporaryDirectory() as directory:
            tmp = Path(directory)
            issue(tmp, csr, self.config['listen'].split(':')[0])
            for source, target in [('server', 'cert'), ('ca', 'ca'), ('key', 'key'), ('peer', 'peer')]:
                self.private(CONF / (target + '.pem'), (tmp / source).read_bytes())
            return dict(ca=(tmp / 'ca').read_text(), cert=(tmp / 'peer').read_text())

    def pair(self, ca, cert):
        self.private(CONF / 'cert.pem', cert)
        self.private(CONF / 'ca.pem', ca)
        self.private(CONF / 'key.pem', (Path(self.temp.name) / 'key').read_bytes())

    def listen(self, unit):
        blocked = RUNTIME.parent / 'revoked'
        if blocked.exists():
            require(self.action in ('rotate', 'setup'), 'new storage credentials required')
            self.change(blocked, None)
        self.change(CONFIG, json.dumps(self.config), 0o640, (0, account(self.unit)[1]))
        self.change(LISTENER, unit.replace('@PEER@', self.config['peer_ip']), 0o644)
        self.service_changed = True
        system('daemon-reload')
        system('restart', self.unit)

    def disable(self):
        require(self.action == 'revoke' or not self.config.get('allow_remote_only'),
                'restore all remote-only recordings locally before uninstalling')
        if not self.config or not self.config['enabled']:
            return
        self.change(CONFIG, json.dumps(dict(self.config, enabled=False)), 0o640, (0, account(self.unit)[1]))
        self.change(LISTENER, None)
        self.change(CONF / 'peer.pem', None)
        if self.action == 'revoke':
            # Revocation must not restore a distrusted peer on transport failure.
            self.before.clear()
        self.service_changed = True
        system('daemon-reload')
        if self.was_active:
            system('restart', self.unit)

    def install(self, version, binary, unit):
        try:
            account(NAME)
        except KeyError:
            command('useradd', '--system', '--user-group', '--no-create-home', '--home-dir', str(BIN),
                    '--shell', '/usr/sbin/nologin', NAME)
        require(not BIN.exists() or MANAGED.exists() or not any(BIN.iterdir()), 'unmanaged storage binary directory')
        folder(BIN)
        # Keep a matching binary and service template together. Render the
        # current target paths at activation, independent of certificate age.
        payload = base64.b64decode(binary, validate=True)
        require(payload.startswith(b'\x7fELF'), 'expected Linux executable')
        require(re.fullmatch(r'[A-Za-z0-9._+-]{1,128}', version), 'invalid worker release name')
        if (BIN / NAME).exists() and (payload != (BIN / NAME).read_bytes()
                                      or unit != (BIN / 'template').read_text()):
            for name in (NAME, 'version', 'template'):
                self.change(BIN / (name + '.previous'), (BIN / name).read_bytes())
        self.change(BIN / NAME, payload, 0o755)
        self.change(BIN / 'version', version)
        self.change(BIN / 'template', unit)

    def rollback(self):
        for name in (NAME, 'version', 'template'):
            old, current = BIN / (name + '.previous'), BIN / name
            require(old.exists(), 'no previous release available')
            data = current.read_bytes()
            self.change(current, old.read_bytes(), 0o755 if name == NAME else 0o600)
            self.change(old, data)
        self.check()

    def check(self):
        command('runuser', '-u', NAME, '--', BIN / NAME, 'check', '-dir', CONF)

    def init(self):
        if not preflight(self.config)['initialized']:
            root = Path(self.config['root'])
            # Do not recreate a missing directory, chown a tree, or touch any other data.
            fd = os.open(root, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
            try:
                require(not os.listdir(fd), 'pool changed during setup')
                os.fchmod(fd, 0o700)
                os.fchown(fd, *account(NAME))
            finally:
                os.close(fd)
            command('runuser', '-u', NAME, '--', BIN / NAME, 'init', '-dir', CONF)
        self.check()
        write(CONF / 'initialized', self.config['id'])

    def pause(self):
        self.service_changed = True
        system('disable', '--now', self.unit)

    def start(self):
        self.check()
        unit = (BIN / 'template').read_text().replace('@ROOT@', self.config['root'])
        version = (BIN / 'version').read_text()
        require(re.fullmatch(r'[A-Za-z0-9._+-]{1,128}', version), 'invalid worker release name')
        unit = unit.replace('@WORKER_VERSION@', version)
        self.change(UNIT, unit.replace('@APP@', self.config['server'].split(':')[0]), 0o644)
        self.service_changed = True
        system('daemon-reload')
        system('enable', self.unit)
        system('restart', self.unit)

    def catalogue(self, path, budget_mib):
        # The host's own opt-in. The app alone can never make a worker download.
        require(not self.app and self.action == 'catalogue-setup' and self.config.get('root'), 'run setup first')
        target, root = Path(path), Path(self.config['root'])
        require(re.fullmatch(r'/[A-Za-z0-9._+/-]+', path) and target.resolve() == target
                and not private_system_path(target) and target != root
                and root not in target.parents and target not in root.parents,
                'use a dedicated catalogue directory outside the object pool, without links')
        require(type(budget_mib) is int and 1024 <= budget_mib <= 2**40, 'invalid STORAGE_CATALOGUE_BUDGET_MIB')
        require(target.parent.is_dir(), 'create the parent of the catalogue directory first')
        if target.exists():
            require(target.is_dir() and not target.is_symlink() and target.stat().st_uid == account(NAME)[0]
                    and not any(target.glob('*.vault*')), 'check ownership of the existing catalogue directory')
        else:
            folder(target, 0o700, account(NAME))
        config = dict(self.config, catalogue_dir=path, catalogue_budget_mib=budget_mib)
        self.change(CONFIG, json.dumps(config), 0o640, (0, account(NAME)[1]))
        self.config = config
        dropin = catalogue_unit()
        if not dropin.parent.exists():
            folder(dropin.parent)
        # Downloads need DNS and HTTPS beyond the app's address. The binary
        # accepts only its compiled dataset hosts, including on redirects.
        self.change(dropin, '[Service]\nReadWritePaths=' + path + '\nIPAddressAllow=any\n', 0o644)
        self.service_changed = True
        system('daemon-reload')
        fs = os.statvfs(target)
        return dict(path=path, budget_mib=budget_mib, free_mib=fs.f_bavail * fs.f_frsize // (1 << 20))

    def uninstall(self):
        if UNIT.exists():
            self.pause()
            self.change(UNIT, None)
        self.change(catalogue_unit(), None)
        for file in ('cert.pem', 'ca.pem', 'key.pem'):
            self.change(CONF / file, None)
        for name in (NAME, 'template', 'version'):
            for suffix in ('', '.previous'):
                self.change(BIN / (name + suffix), None)
        system('daemon-reload')

    def renewal_checked(self):
        require(self.app and self.action == 'renew' and self.config.get('enabled')
                and not (RUNTIME.parent / 'revoked').exists(), 'invalid renewal check')
        self.change(CONF / 'last-renew', str(int(time.time())))

    def wait(self):
        # Wait for a new heartbeat after restart. Never accept a still-fresh
        # status from the old process when checking a release.
        since = int(time.time())
        for _ in range(45):
            data = pulse(self.config['id'])
            if data and data['seen'] > since and data['connected'] and data['healthy']:
                return data
            time.sleep(1)
        raise ValueError('worker did not reconnect healthy. Check both services, mounts and LAN policy')

    def restore(self):
        if self.service_changed and not self.app and not self.was_enabled and UNIT.exists():
            # Remove the boot symlink before restoring a previously absent unit.
            system('disable', self.unit, check=False)
        for path, args in reversed(list(self.before.items())):
            write(path, *args)
        if self.service_changed:
            system('daemon-reload')
            if not self.app:
                if self.was_enabled and UNIT.exists():
                    system('enable', self.unit)
                if not self.was_active:
                    system('stop', self.unit, check=False)
            if self.was_active:
                system('restart', self.unit)

    def serve(self):
        try:
            for line in sys.stdin.buffer:
                message = json.loads(line)
                verb = message.pop('verb')
                if verb == 'commit':
                    self.before.clear()
                    self.service_changed = False
                    print('{"ok":true}', flush=True)
                    return
                if verb == 'check_address':
                    require(self.app and self.action in ('plan', 'setup'), 'invalid listener check')
                    result = check_address(**message)
                elif verb == 'preflight':
                    result = preflight(**message)
                else:
                    require(verb in ('begin','configure','install','rollback','disable','csr','issue','pair',
                                     'listen','init','pause','start','wait','renewal_checked','uninstall',
                                     'catalogue'), 'invalid command')
                    result = getattr(self, verb)(**message)
                print(json.dumps({'ok': result}), flush=True)
        except Exception as error:
            reason = str(error) if type(error) is ValueError else type(error).__name__
            if isinstance(error, sp.CalledProcessError):
                reason = str(error.cmd[0]) + ' failed'
            print(json.dumps({'error': 'storage ' + verb + ': ' + reason}), flush=True)
        finally:
            self.restore()
            if self.temp:
                self.temp.cleanup()
            if self.lock:
                self.lock.close()


if __name__ == '__main__':
    os.umask(0o077)
    Host().serve()
