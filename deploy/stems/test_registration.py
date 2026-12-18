"""Real app + worker handshake on loopback. No external service, audio or models."""
import contextlib
import os
from pathlib import Path
import secrets
import shlex
import socket
import subprocess as sp
import tempfile
import time

import manage


@contextlib.contextmanager
def process(command, settings=None):
    env = {k: v for k, v in os.environ.items() if not k.startswith('AKKOORD_')}
    env.update(settings or {})
    with sp.Popen(command, env=env) as proc:
        try:
            yield
        finally:
            proc.terminate()
            proc.wait(timeout=12)


def wait(probe):
    for _ in range(100):
        try:
            if probe():
                return
        except ConnectionError:
            pass
        time.sleep(.05)
    raise RuntimeError('No registration from the local process')


def test(directory):
    manage.CONF = directory
    manage.ROOT = directory
    token = directory/'token'
    token.write_text(secrets.token_hex(32))
    token.chmod(0o600)
    app = directory/'akkoord'
    db = directory/'fixture.db'
    release = dict(version='v2026.01.01', code='a'*24, models='b'*24, runtime='c'*24, devices='cpu')
    code, _, _ = manage.paths(release)
    code.mkdir(parents=True)
    for name in ('listener.conf', manage.UNIT):
        (code/name).write_bytes(Path(__file__).with_name(name).read_bytes())
    for name, output in [('akkoord', app), ('akkoord-stems', code/'akkoord-stems')]:
        sp.run(['go', 'build', '-o', output, './cmd/'+name], check=True)
    sp.run([app, 'invite', '-data', db, '-new-workspace', 'Fixture'], check=True, stdout=sp.DEVNULL)
    for scope in (0, 1):
        with socket.socket() as sock:
            sock.bind(('127.0.0.1', 0))
            manage.PORT = sock.getsockname()[1]
        address = f'127.0.0.1:{manage.PORT}'
        unit, listener = manage.render(release, scope)
        args = shlex.split(next(l for l in unit.decode().splitlines() if l.startswith('ExecStart='))[10:])
        args[args.index('%d/stems-token')] = str(token)
        worker = [*args, '-server', address, '-state', directory/'state']
        # Follow the generated service settings, substituting only the
        # ephemeral port and the temporary credential used by this test.
        lines = listener.decode().splitlines()
        assert [x for x in lines if x.startswith('IPAddress')] == ['IPAddressAllow=127.0.0.1/32']
        settings = dict(x.removeprefix('Environment=').split('=', 1)
                        for x in lines if x.startswith('Environment='))
        assert settings['AKKOORD_STEMS_LISTEN'] == '127.0.0.1:42082'
        assert settings['AKKOORD_STEMS_TOKEN_FILE'] == '%d/stems-token'
        settings.update(AKKOORD_STEMS_LISTEN=address, AKKOORD_STEMS_TOKEN_FILE=str(token))
        server = [app, '-data', db, '-addr', '127.0.0.1:0', '-ffmpeg', 'none']
        with process(server, settings):
            wait(lambda: manage.ready(scope))
            assert not manage.ready(scope, True)
            assert 'Environment=AKKOORD_WORKER_VERSION='+release['version'] in unit.decode().splitlines()
            with process(worker, {'AKKOORD_WORKER_VERSION': release['version']}):
                wait(lambda: manage.ready(scope, True))
                print('Real worker registration passed for', scope or 'all')


if __name__ == '__main__':
    with tempfile.TemporaryDirectory() as tmp:
        test(Path(tmp))
