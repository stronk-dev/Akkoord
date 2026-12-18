"""Coordinate the two root SSH sessions. Only public CSRs/certificates cross hosts."""
import base64
import contextlib
import hashlib
import ipaddress
import json
import os
from pathlib import Path
import re
import subprocess as sp
import sys
import tempfile

HERE = Path(__file__).parent
ACTIONS = ('status', 'plan', 'setup', 'pause', 'resume', 'upgrade', 'follow', 'preview',
           'rotate', 'renew', 'rollback', 'revoke', 'uninstall', 'catalogue-setup')


def require(ok, message):
    if not ok:
        raise ValueError(message)


def setting(name):
    value = os.getenv('STORAGE_' + name, '')
    require(value, 'set STORAGE_' + name)
    return value


def private_ip(name):
    address = ipaddress.IPv4Address(setting(name))
    require(any(address in ipaddress.ip_network(net) for net in
                ('10.0.0.0/8', '172.16.0.0/12', '192.168.0.0/16')),
            'use a private LAN IPv4 address for STORAGE_' + name)
    return str(address)


def amount(name, default, limit=2**40):
    value = int(os.getenv('STORAGE_' + name, default))
    require(0 < value <= limit, 'invalid STORAGE_' + name)
    return value


def options(identity):
    addr, peer = private_ip('APP_IP'), private_ip('WORKER_IP')
    require(addr != peer, 'storage and app require distinct addresses')
    server = addr + ':' + str(amount('PORT', 42083, 65535))
    app = dict(id=identity, listen=server, peer_ip=peer, cache_mib=amount('CACHE_MIB', 30720),
               enabled=True)
    worker = dict(id=identity, server=server, root=setting('ROOT'), mount=setting('MOUNT'),
                  backing=setting('BACKING').split(','), budget_mib=amount('BUDGET_MIB', 5242880))
    return app, worker


@contextlib.contextmanager
def session(target, side, action):
    require(target and re.fullmatch(r'(?:[\w.][\w.-]*@)?[\w][\w.-]*', target, re.ASCII),
            'set a valid SSH target for ' + side)
    source = (HERE / 'host.py').read_bytes()
    # The login shell sees only a fixed bootstrap. Pipe data, never interpolate
    # paths, choices or certificates into the command or shell environment.
    command = "python3 -IB -c 'import sys; exec(sys.stdin.buffer.read(int(sys.stdin.buffer.readline())))'"
    ssh = ['ssh', '-T', '-oBatchMode=yes', '-oConnectTimeout=6', '-oServerAliveInterval=10',
           '-oServerAliveCountMax=2', '--', target, command]
    with sp.Popen(ssh, stdin=sp.PIPE, stdout=sp.PIPE) as proc:
        def call(verb, **args):
            proc.stdin.write(json.dumps(dict(verb=verb, **args)).encode() + b'\n')
            proc.stdin.flush()
            line = proc.stdout.readline()
            require(line, side + ' session closed at ' + verb + '. Check make storage before retrying.')
            reply = json.loads(line)
            require('ok' in reply, reply.get('error', side + ' operation failed'))
            return reply['ok']
        try:
            proc.stdin.write(str(len(source)).encode() + b'\n' + source)
            info = call('begin', side=side, action=action)
            yield call, info
            call('commit')
        finally:
            # EOF without commit triggers a best effort restoration on this host.
            proc.stdin.close()
            require(proc.wait() == 0, side + ' SSH failed')


def release():
    arch = os.getenv('STORAGE_GOARCH', 'amd64')
    require(arch in ('amd64', 'arm64'), 'STORAGE_GOARCH must be amd64 or arm64')
    with tempfile.TemporaryDirectory() as tmp:
        binary = Path(tmp) / 'akkoord-storage'
        sp.run(['go', 'build', '-trimpath', '-ldflags', '-s -w', '-o', binary, '-buildvcs=false', './cmd/akkoord-storage'],
               env=dict(os.environ, GOOS='linux', GOARCH=arch, CGO_ENABLED='0'), check=True)
        return dict(version=sp.check_output(['deploy/version.sh'], text=True).strip(),
                    binary=base64.b64encode(binary.read_bytes()).decode(),
                    unit=(HERE / 'akkoord-storage.service').read_text())


def operate(action):
    require(action in ACTIONS, 'unknown action. Choose ' + ', '.join(ACTIONS))
    if action in ('setup', 'plan'):
        options('')  # reject incomplete plans before connecting
    if action == 'catalogue-setup':
        catalogue = dict(path=setting('CATALOGUE_DIR'), budget_mib=amount('CATALOGUE_BUDGET_MIB', 51200))
    app_host, worker_host = os.getenv('DEPLOY_HOST'), os.getenv('STORAGE_HOST')
    with session(app_host, 'app', action) as (app, server):
        print('App:', json.dumps(server, sort_keys=True))
        if server['id'] or action in ('plan', 'setup'):
            print('Akkoord copies:', 'encrypted' if server['encrypted'] else 'readable by the storage operator')
        if action in ('follow', 'preview', 'renew') and (not server['enabled'] or server['revoked']):
            print('Storage disabled or revoked. Skipping maintenance.')
            return
        if action == 'revoke':
            app('disable')
            print('Listener revoked. The worker cannot reconnect.')
            return
        if server['revoked']:
            require(action in ('status', 'rotate', 'pause', 'uninstall', 'setup', 'plan'),
                    'Access revoked in Beheer. Review the worker and explicitly rotate credentials first.')
        if action == 'status' and not worker_host:
            return
        require(app_host != worker_host, 'use a separate storage host')
        with session(worker_host, 'worker', action) as (worker, client):
            print('Worker:', json.dumps(client, sort_keys=True))
            # The worker may have committed while the app session lost SSH.
            # Never mistake two long-lived but unrelated leaves for a valid pair.
            pin, peer = server.get('pinned_sha256'), client.get('worker_sha256')
            if server['enabled'] and not server['revoked'] and (
                    not pin or (peer and peer != pin)):
                warning = ('Storage peer pin missing or mismatched. Verify both SSH hosts and target '
                           'identity, then run make storage ACTION=rotate.')
                if action in ('status', 'pause', 'uninstall', 'rotate'):
                    print(warning)
                else:
                    raise ValueError(warning)
            if action == 'status':
                return
            identity = server['id']
            if action in ('plan', 'setup'):
                require(not client['id'] or client['id'] == identity, 'worker belongs to a different target')
                cfg, disk = options(identity)
                print('Plan:', json.dumps(disk, sort_keys=True), 'cache MiB:', cfg['cache_mib'])
                if not server['enabled']:
                    app('check_address', address=cfg['listen'])
                    print('App listener address available:', cfg['listen'])
                print('Worker preflight:', worker('preflight', config=disk))
                if action == 'plan':
                    return
                require(not server['enabled'], 'already paired. Use upgrade, rotate or resume.')
            else:
                require(identity and identity == client['id'], 'storage target identity mismatch')
                if action == 'uninstall':
                    app('disable')
                    worker('uninstall')
                    print('Uninstalled. Target, keys and stored recordings retained.')
                    return
                require(server['enabled'] and client['installed'], 'run setup first')
            if action == 'pause':
                worker('pause')
                return
            if action == 'catalogue-setup':
                print('Catalogue:', json.dumps(worker('catalogue', **catalogue), sort_keys=True))
                if client['paused']:
                    print('Worker remains paused. Resume it to start serving the catalogue.')
                    return
                worker('start')
                print('Registration:', app('wait'))
                print('Choose "Bij de opslagwerker" under Beheer > Server > Liedjes to move the index.')
                return
            rotate = action in ('setup', 'rotate') or (
                action in ('upgrade', 'follow', 'preview', 'resume', 'renew') and (server['expiring'] or client['expiring']))
            if action == 'renew' and not rotate:
                app('renewal_checked')
                print('Neither certificate is due for renewal.')
                return
            if action in ('setup', 'upgrade', 'follow', 'preview'):
                build = release()
                unchanged = (
                    client.get('binary_sha256') == hashlib.sha256(base64.b64decode(build['binary'])).hexdigest()
                    and client.get('unit_sha256') == hashlib.sha256(build['unit'].encode()).hexdigest())
                if action == 'preview':
                    print('Storage:', 'unchanged' if unchanged else 'update',
                          'rotate certificates and restart app,' if rotate else 'keep certificates,',
                          'keep paused' if client['paused'] else
                          'restart worker' if rotate or not unchanged or not client['active'] else 'no restart')
                    return
                if unchanged and action != 'setup':
                    if not rotate and (client['paused'] or client['active']):
                        if not client['paused']:
                            print('Registration:', app('wait'))
                        print('Storage worker unchanged. No restart.')
                        return
                else:
                    worker('install', **build)
            if action == 'rollback':
                worker('rollback')
            if rotate:
                # Prepare both credentials before touching the running services.
                csr = worker('csr')
                if action == 'setup':
                    app('configure', config=cfg)
                    worker('configure', config=disk)
                certs = app('issue', csr=csr)
                worker('pair', **certs)
                if action == 'setup':
                    worker('init')
                app('listen', unit=(HERE / 'listener.conf').read_text())
            active = action in ('setup', 'resume') or not client['paused']
            if active:
                worker('start')
                print('Registration:', app('wait'))
            else:
                print('Worker remains paused.')
            if action == 'renew':
                app('renewal_checked')


if __name__ == '__main__':
    try:
        operate(*sys.argv[1:])
    except (ValueError, OSError, sp.CalledProcessError) as error:
        sys.exit('Storage: ' + str(error))
