"""Remote half of make stems. Runs from a private, disposable SSH staging directory."""
import argparse
import contextlib
import fcntl
import hashlib
import http.client
import json
import os
from pathlib import Path
import re
import secrets
import shutil
import stat
import subprocess as sp
import tempfile
import time

ROOT = Path('/opt/akkoord-stems')
CONF = Path('/etc/akkoord-stems')
SYSTEM = Path('/etc/systemd/system')
DATA = Path('/var/lib/akkoord')
STATE = Path('/var/lib/akkoord-stems')
UNIT = 'akkoord-stems.service'
BUNDLE = ('akkoord-stems', 'worker.py', 'trial.py', 'weights.py', 'separate.py',
          'requirements.txt', 'requirements-cuda.txt', 'listener.conf', UNIT, 'cuda.conf', 'VERSION')
MARK = '# Managed by make stems\n'
PORT = 42082
GIB = 1 << 30


class Error(Exception):
    pass


def require(ok, message):
    if not ok:
        raise Error(message)


def write(path, data, mode=0o644):
    path.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as f:
        try:
            f.write(data)
            f.flush()
            os.fchmod(f.fileno(), mode)
            os.fsync(f.fileno())
            os.replace(f.name, path)
        finally:
            Path(f.name).unlink(missing_ok=True)


def system(*args):
    sp.run(['systemctl', *args], check=True)


def running():
    return sp.run(['systemctl', 'is-active', '--quiet', UNIT]).returncode == 0


def hashfiles(names):
    h = hashlib.sha256()
    for name in names:
        h.update(Path(name).name.encode())
        h.update(hashlib.sha256(Path(name).read_bytes()).digest())
    return h.hexdigest()[:24]


def provision(directory, build):
    require(not directory.is_symlink(), 'Unexpected install symlink')
    if (directory / '.complete').is_file():
        return
    require(not directory.exists(), f'Incomplete install at {directory}, run cleanup first')
    directory.mkdir(parents=True)
    try:
        build(directory)
        (directory / '.complete').touch()
    except BaseException:
        shutil.rmtree(directory)
        raise


def devices_check(devices):
    if devices == 'cpu':
        return
    require(shutil.which('nvidia-smi'), 'CUDA needs nvidia-smi')
    rows = sp.check_output(['nvidia-smi', '--query-gpu=index,memory.total,driver_version',
                            '--format=csv,noheader,nounits'], text=True)
    cards = {}
    for row in rows.splitlines():
        index, mem, driver = map(str.strip, row.split(','))
        cards[index] = int(mem)
        require(int(driver.split('.')[0]) >= 580, 'CUDA 13 requires a compatible NVIDIA driver')
    ids = list(cards) if devices == 'cuda' else devices.split(',')
    require(0 < len(ids) <= 32 and len(set(ids)) == len(ids) and
            all(i in cards and int(i) < 256 and cards[i] >= 8192 for i in ids),
            'Choose CUDA devices with at least 8 GiB VRAM')


def prepare(devices):
    for tool in ('ffmpeg', 'ffprobe', 'python3.14'):
        require(shutil.which(tool), 'Missing host dependency: ' + tool)
    devices_check(devices)
    sp.run(['python3.14', '-I', '-c', 'import venv, ensurepip'], check=True)
    req = 'requirements.txt' if devices == 'cpu' else 'requirements-cuda.txt'
    release = dict(version=Path('VERSION').read_text().strip(), devices=devices,
                   code=hashfiles(BUNDLE), runtime=hashfiles([req]), models=hashfiles(['weights.py']))
    code, env, models = paths(release)
    if not env.exists():
        require(shutil.disk_usage(ROOT).free > (3 if devices == 'cpu' else 12)*GIB,
                'Insufficient space under /opt for a new environment')

    def stage(d):
        for name in BUNDLE:
            shutil.copyfile(name, d / name)
            (d / name).chmod(0o755 if name == 'akkoord-stems' else 0o644)

    def packages(d):
        sp.run(['python3.14', '-m', 'venv', d], check=True)
        sp.run([d/'bin/python', '-m', 'pip', '--isolated', 'install', '--disable-pip-version-check',
                '--only-binary=:all:', '--no-cache-dir', '-r', code/req], check=True)

    def weights(d):
        sp.run([env/'bin/python', '-I', code/'weights.py', d, '--download'], check=True)
        for model in d.glob('*.onnx'):
            model.chmod(0o644)

    provision(code, stage)
    provision(env, packages)
    provision(models, weights)
    validate(release)
    return release


def paths(release):
    dirs = []
    for key in ('code', 'runtime', 'models'):
        require(re.fullmatch('[a-f0-9]{24}', release[key]), 'Invalid install manifest')
        directory = ROOT/key/release[key]
        require(not directory.is_symlink(), 'Unexpected release symlink')
        dirs.append(directory)
    return dirs


def validate(release):
    code, env, models = paths(release)
    require(hashfiles([code/name for name in BUNDLE]) == release['code'], 'Damaged release')
    devices_check(release['devices'])
    sp.run([code/'akkoord-stems', '-help'], check=True, stdout=sp.DEVNULL, stderr=sp.DEVNULL)
    sp.run([env/'bin/python', '-I', code/'weights.py', models], check=True)
    probe = 'import onnxruntime as ort, numpy'
    if release['devices'] != 'cpu':
        probe += '; ort.preload_dlls(directory=""); assert "CUDAExecutionProvider" in ort.get_available_providers()'
    sp.run([env/'bin/python', '-I', '-c', probe], check=True)
    encoders = sp.check_output(['ffmpeg', '-v', 'error', '-encoders'])
    require(all(b' '+c+b' ' in encoders for c in (b'aac', b'flac')), 'Missing audio encoder')


# A read-only aggregate as the app user. Do not copy any audio or print band data.
INVENTORY = """
import sqlite3, sys, json
db = sqlite3.connect('file:'+sys.argv[1]+'?mode=ro', uri=True)
scope = int(sys.argv[2])
if scope and not db.execute('SELECT 1 FROM workspaces WHERE id=?',(scope,)).fetchone():
    sys.exit('Unknown workspace')
# Older servers have no policy and process all completed originals.
if db.execute("SELECT 1 FROM sqlite_schema WHERE type='view' AND name='part_sources'").fetchone():
    sources = 'SELECT * FROM part_sources WHERE eligible'
else:
    sources = '''SELECT * FROM recordings WHERE state!='uploading' AND parent_id IS NULL
                 AND (source_rev=0 OR state='published')'''
print(json.dumps(db.execute(f'''
 SELECT count(*), coalesce(sum(r.duration),0), coalesce(max(r.duration),0),
 coalesce(max(r.size),0), count(*) FILTER(WHERE coalesce(r.duration,0)<=0)
 FROM ({sources}) r
 WHERE (?=0 OR r.workspace_id=?)
 AND NOT EXISTS (SELECT 1 FROM recording_parts p WHERE p.recording_id=r.id
                 AND p.audio_rev=r.audio_rev AND p.gen>=2)
''',(scope,scope)).fetchone()))
"""


def plan(scope, enforce=False):
    payload = sp.check_output(['runuser', '-u', 'akkoord', '--', 'python3', '-I', '-c', INVENTORY,
                               DATA/'akkoord.db', str(scope)], text=True, cwd='/')
    count, duration, longest, size, unknown = json.loads(payload)
    hours = duration/3600
    scratch = int(4.5e9*min(12, longest/3600)) + size
    output = int(460e6*hours)
    print(f'Workspace {scope or "all"} including private rounds: {count} originals, '
          f'{hours:.2f} known hours, {unknown} unknown lengths. '
          f'Approx. {output/GIB:.2f} GiB output + {scratch/GIB:.2f} GiB peak scratch.')
    need = {}
    for path, amount in ((STATE.parent, scratch), (DATA, output)):
        disk = path.stat().st_dev
        need[disk] = need.get(disk, 0) + amount
        free = shutil.disk_usage(path).free
        print(f'{path}: {free/GIB:.1f} GiB free')
        if enforce:
            require(free >= need[disk]+2*GIB, 'Insufficient disk reserve for estimated backlog')
    if unknown:
        print('Unknown lengths are excluded from duration estimates. Monitor free space.')
    if longest > 43200:
        print('At least one recording exceeds the 12 hour worker limit.')


def ready(scope, connected=False):
    conn = http.client.HTTPConnection('127.0.0.1', PORT, timeout=2)
    try:
        token = (CONF/'token').read_text().strip()
        conn.request('GET', '/ready', headers={'Authorization': 'Bearer '+token})
        r = conn.getresponse()
        require(r.status == 200, 'Listener rejected the worker. Deploy the matching app first.')
        info = json.loads(r.read(1024))
        require(info['workspace'] == scope, 'Listener workspace mismatch')
        return info['connected'] or not connected
    finally:
        conn.close()


def wait_for(probe, message, attempts=20):
    for _ in range(attempts):
        try:
            if probe():
                return
        except (OSError, http.client.HTTPException):
            pass
        time.sleep(1)
    raise Error(message)


def restart_app(args, scope):
    system('restart', 'akkoord')
    def health():
        return sp.run([args.dir/'akkoord', 'healthcheck', '-addr', args.addr],
                      stdout=sp.DEVNULL, stderr=sp.DEVNULL).returncode == 0
    wait_for(health, 'App failed health check')
    if scope is not None:
        wait_for(lambda: ready(scope),
                 f'Private listener unavailable on 127.0.0.1:{PORT}. '
                 'Check local traffic restrictions on akkoord.service and its parent slice.')


def wait_registration(scope):
    # A running worker reports every 30 seconds. An unchanged worker
    # should get a whole period after an app restart before we fail.
    wait_for(lambda: running() and ready(scope, True), 'Worker failed to register', attempts=45)


def start(scope):
    require(ready(scope), 'Listener unavailable')
    system('enable', '--now', UNIT)
    wait_registration(scope)


def render(release, scope):
    code, env, models = paths(release)
    unit = (code/UNIT).read_text()
    require(re.fullmatch(r'[A-Za-z0-9._+-]{1,128}', release['version']), 'Invalid worker release name')
    command = (f'Environment=AKKOORD_WORKER_VERSION={release["version"]}\n'
               f'ExecStart={code}/akkoord-stems -token-file %d/stems-token '
               f'-python {env}/bin/python -script {code}/worker.py -models {models} '
               f'-devices {release["devices"]} -workspace {scope or "all"}')
    unit, n = re.subn(r'^ExecStart=.*$', command, unit, flags=re.M)
    require(n == 1, 'Invalid service template')
    if release['devices'] != 'cpu':
        unit = unit.replace('PrivateDevices=yes', 'PrivateDevices=no')
    unit = unit.replace('Environment=STEMS_DEVICES=cpu\n', '')
    listener = (code/'listener.conf').read_text()
    # Enable also runs against already installed, hash-verified bundles.
    # Older templates only configured the socket, so extend the drop-in
    # without changing the signed-off files or resetting any host rules.
    loopback = 'IPAddressAllow=127.0.0.1/32'
    if loopback not in listener.splitlines():
        listener += f'\n{loopback}\n'
    if scope:
        listener += f'\nEnvironment=AKKOORD_STEMS_WORKSPACE={scope}\n'
    return (MARK+unit).encode(), (MARK+listener).encode()


def cleanup(keep, extra=()):
    wanted = {p for release in keep if release for p in paths(release)} | set(extra)
    for parent in ('code', 'runtime', 'models'):
        base = ROOT/parent
        require(not base.is_symlink(), 'Unexpected managed symlink')
        if base.is_dir():
            for d in base.iterdir():
                if d not in wanted and re.fullmatch('[a-f0-9]{24}', d.name):
                    require(not d.is_symlink(), 'Unexpected release symlink')
                    print('Removing unused', d)
                    shutil.rmtree(d)


def inventory():
    return (SYSTEM/UNIT, SYSTEM/'akkoord.service.d/stems.conf', CONF/'token', ROOT/'managed.json')


def save(config):
    write(ROOT/'managed.json', json.dumps(config, sort_keys=True).encode(), 0o600)


def managed():
    unit, listener, token, manifest = inventory()
    for path in (ROOT, ROOT/'paused', CONF, unit, listener, token, manifest, ROOT/'code', ROOT/'runtime', ROOT/'models'):
        require(not path.is_symlink(), f'Unexpected symlink at {path}')
    if not manifest.exists():
        return None
    for target in (ROOT, CONF, manifest, token, unit, listener):
        if target.exists():
            st = target.stat()
            require(st.st_uid == os.geteuid() and st.st_mode & 0o022 == 0,
                    f'Unexpected owner or permissions at {target}')
    data = json.loads(manifest.read_text())
    require(data.get('format') == 1, 'Unrecognized installation')
    for file in (unit, listener):
        require(not file.exists() or file.read_text().startswith(MARK), f'Unmanaged file at {file}')
    require(not (SYSTEM/(UNIT+'.d')).exists(), 'Remove manual worker overrides first')
    return data


@contextlib.contextmanager
def changing(args, old_scope):
    files = (*inventory(), ROOT/'paused')
    saved = {p: p.read_bytes() if p.exists() else None for p in files}
    active = running()
    try:
        yield
    except BaseException:
        print('Change failed. Restoring previous configuration.')
        unit, listener, token, manifest, _ = files
        changed_app = any(saved[p] != (p.read_bytes() if p.exists() else None) for p in (listener, token))
        if unit.exists():
            system('disable', '--now', UNIT)
        for path, data in saved.items():
            if data is None:
                path.unlink(missing_ok=True)
            else:
                write(path, data, 0o600 if path in (token, manifest) else 0o644)
        system('daemon-reload')
        if changed_app:
            restart_app(args, old_scope)
        if active:
            system('enable', '--now', UNIT)
        raise


def remove(args, config):
    unit, listener, token, manifest = inventory()
    with changing(args, config.get('scope')):
        if unit.exists():
            system('disable', '--now', UNIT)
            require(not running(), 'Worker still running')
        if listener.exists():
            listener.unlink()
            system('daemon-reload')
            restart_app(args, None)
        if STATE.exists():
            require(unit.exists(), 'Refusing to remove unmanaged state')
            system('clean', '--what=state', UNIT)
        unit.unlink(missing_ok=True)
        token.unlink(missing_ok=True)
        (ROOT/'paused').unlink(missing_ok=True)
        system('daemon-reload')
        if args.action == 'uninstall':
            # Leave only the verified model cache, reusable on reinstall.
            save({'format': 1, 'cached': config.get('current') or config.get('cached')})
    if CONF.exists():
        CONF.rmdir()
    keep = []
    if args.action == 'uninstall':
        cached = config.get('current') or config.get('cached')
        if cached:
            keep = [paths(cached)[2]]
    cleanup([], keep)
    if args.action == 'purge':
        for name in ('runtime', 'code', 'models'):
            if (ROOT/name).exists():
                (ROOT/name).rmdir()
        manifest.unlink()
        ROOT.rmdir()
    print('Worker, runtime, credential and scratch removed. Band files preserved.')
    if keep:
        print('Model cache retained for reinstall. Use purge to erase it.')


def operate(args):
    action = args.action
    unit, listener, token, manifest = inventory()
    config = managed()
    current = config and config.get('current')
    scope = config and config.get('scope')
    if action == 'status':
        print('App:', 'active' if sp.run(['systemctl', 'is-active', '--quiet', 'akkoord']).returncode == 0 else 'inactive')
        if not current:
            print('Worker:', 'unmanaged' if unit.exists() else 'not installed')
            return
        print('Worker:', current['version'], current['devices'], 'running' if running() else 'stopped',
              'workspace:', 'disabled' if scope is None else scope or 'all')
        if config.get('previous'):
            print('Rollback available:', config['previous']['version'])
        if scope is not None:
            print('Private listener, registered recently:', ready(scope, True))
            plan(scope)
        return
    if action == 'plan':
        plan(args.workspace if args.workspace is not None else (scope or 0))
        return
    if action == 'purge':
        require(args.confirm == 'purge', 'Pass STEMS_CONFIRM=purge to erase the managed installation')
    if action in ('uninstall', 'purge') and not config and not unit.exists() and not listener.exists():
        print('Already absent')
        return
    if not config:
        require(action == 'install', 'Use install first')
        for path in (ROOT, CONF, unit, listener, STATE, SYSTEM/(UNIT+'.d')):
            require(not path.exists() and not path.is_symlink(), f'Manual installation at {path}, refusing to overwrite')
        ROOT.mkdir(mode=0o755)
        config = {'format': 1}
        save(config)
    if action in ('uninstall', 'purge'):
        remove(args, config)
        return
    if action == 'cleanup':
        cleanup([current, config.get('previous')], [paths(config['cached'])[2]] if config.get('cached') else [])
        return
    require(action == 'install' or (current and unit.exists()), 'Install the worker first')
    if action in ('resume', 'rotate', 'enable') and args.devices:
        require(args.devices == current['devices'], 'Use update to change devices')
    if action == 'pause':
        with changing(args, scope):
            system('disable', '--now', UNIT)
            write(ROOT/'paused', b'')
        return
    if action == 'resume':
        require(scope is not None, 'Enable with an explicit workspace first')
        plan(scope, True)
        with changing(args, config.get('scope')):
            (ROOT/'paused').unlink(missing_ok=True)
            start(scope)
        return
    if action in ('preview', 'follow'):
        # The app version can advance independently of the worker. Compare
        # executable inputs and the installed unit, keeping the actual version
        # of an unchanged release, its runtime, and its verified models.
        code, env, models = paths(current)
        active = running()
        if not active and scope is not None:
            require(sp.run(['systemctl', 'is-enabled', '--quiet', UNIT]).returncode != 0,
                    'Worker enabled but stopped. Inspect the service and resume explicitly.')
        print('Partijen:', current['version'], current['devices'],
              'workspace:', 'disabled' if scope is None else scope or 'all',
              'running' if active else 'stopped')
        unchanged = (all((d/'.complete').is_file() for d in (code, env, models))
                     and hashfiles([code/name for name in BUNDLE]) == current['code']
                     and hashfiles([code/name for name in BUNDLE if name != 'VERSION'])
                     == hashfiles([name for name in BUNDLE if name != 'VERSION'])
                     and unit.read_bytes() == render(current, scope)[0])
        if unchanged:
            if active and action == 'follow':
                wait_registration(scope)
            print('Partijen unchanged. No restart.')
            return
        if action == 'preview':
            print('Partijen: update and restart.' if active else 'Partijen: update, keep stopped.')
            return
        args.devices = current['devices']
        action = 'update'
    if action in ('install', 'update', 'rollback'):
        if action == 'rollback':
            candidate = config.get('previous')
            require(candidate, 'No previous worker release')
            validate(candidate)
        else:
            candidate = prepare(args.devices or (current and current['devices']) or 'cpu')
        if candidate == current and unit.exists() and unit.read_bytes() == render(candidate, scope)[0]:
            if args.action == 'follow' and running():
                wait_registration(scope)
            print('Worker already current')
            return
        with changing(args, config.get('scope')):
            active = running()
            if unit.exists():
                system('stop', UNIT)
            if candidate != current:
                config.update(previous=current, current=candidate)
            config.pop('cached', None)
            write(unit, render(candidate, scope)[0])
            system('daemon-reload')
            if active:
                require(scope is not None, 'Cannot restart an unconfigured worker')
                start(scope)
            save(config)
        cleanup([candidate, config.get('previous')])
        print('Installed', candidate['version'], candidate['devices'], 'running' if active else 'stopped')
        return
    if action == 'enable':
        require(args.workspace is not None, 'Choose STEMS_WORKSPACE=all or a positive band ID')
        if scope == args.workspace and running() and ready(scope, True):
            print('Already enabled for', scope or 'all')
            return
        scope = args.workspace
        plan(scope, True)
    elif action == 'rotate':
        require(scope is not None, 'Enable first')
    else:
        raise Error('Unknown action')
    help_text = sp.check_output([args.dir/'akkoord', '-help'], stderr=sp.STDOUT)
    require(b'-stems-workspace' in help_text, 'Deploy the matching app first')
    validate(current)
    with changing(args, config.get('scope')):
        active = running()
        if unit.exists():
            system('disable', '--now', UNIT)
        CONF.mkdir(mode=0o700, exist_ok=True)
        if action == 'rotate' or not token.exists():
            write(token, secrets.token_hex(32).encode(), 0o600)
        require(stat.S_IMODE(token.stat().st_mode) == 0o600, 'Invalid token permissions')
        worker, bridge = render(current, scope)
        write(unit, worker)
        write(listener, bridge)
        system('daemon-reload')
        restart_app(args, scope)
        if active or action == 'enable':
            (ROOT/'paused').unlink(missing_ok=True)
            start(scope)
        config['scope'] = scope
        save(config)
    print('Private listener ready. Workspace:', scope or 'all')


def workspace(s):
    if s == 'all':
        return 0
    if not re.fullmatch('[1-9][0-9]{0,18}', s) or int(s) >= 1 << 63:
        raise argparse.ArgumentTypeError('Expected all or a positive band ID')
    return int(s)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('action', choices='plan status preview follow install update enable pause resume rollback rotate cleanup uninstall purge'.split())
    parser.add_argument('--workspace', type=workspace)
    parser.add_argument('--confirm')
    parser.add_argument('--devices')
    parser.add_argument('--dir', type=Path, required=True)
    parser.add_argument('--addr', required=True)
    args = parser.parse_args()
    require(os.geteuid() == 0, 'Use an operator with root privileges')
    os.umask(0o022)
    if args.action == 'preview':
        return operate(args)
    with open('/run/akkoord-stems.lock', 'a') as lock:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        operate(args)


if __name__ == '__main__':
    try:
        main()
    except (Error, OSError, ValueError, KeyError, http.client.HTTPException, sp.CalledProcessError) as exc:
        raise SystemExit(f'Partijen: {exc}') from None
