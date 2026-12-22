import test from 'node:test';
import assert from 'node:assert/strict';
import { binaryLine, checkLine, containerName, dockerLine, folderOK, modelsLine } from './machineinstall.ts';

const from = { code: 'AKM1-AAAAA-BBBBB', name: 'NAS van Kim', image: 'ghcr.io/stronk-dev/akkoord-machine:v2026.12.22',
  image_cuda: 'ghcr.io/stronk-dev/akkoord-machine:v2026.12.22-cuda', binary: 'https://example.org/akkoord-linux-amd64', loopback: false };

test('a plain machine: the code, a named state volume, the release image, nothing else', () => {
  assert.equal(dockerLine(from, { folder: '', gpu: false }),
    'docker run -d --name akkoord-machine-nas-van-kim --restart unless-stopped -e AKKOORD_MACHINE_CODE=AKM1-AAAAA-BBBBB -v akkoord-machine-nas-van-kim:/state ghcr.io/stronk-dev/akkoord-machine:v2026.12.22');
});

test('a folder: owned by the machine user first, mounted at the same path and granted', () => {
  assert.equal(dockerLine(from, { folder: '/srv/akkoord', gpu: false }),
    'sudo install -d -o 65532 -g 65532 -m 0750 /srv/akkoord && docker run -d --name akkoord-machine-nas-van-kim --restart unless-stopped -e AKKOORD_MACHINE_CODE=AKM1-AAAAA-BBBBB -v akkoord-machine-nas-van-kim:/state -v /srv/akkoord:/srv/akkoord ghcr.io/stronk-dev/akkoord-machine:v2026.12.22 -spaces /srv/akkoord');
});

test('a GPU host gets the CUDA image and the GPUs; a loopback listener the host network', () => {
  const l = dockerLine({ ...from, loopback: true }, { folder: '', gpu: true });
  assert.match(l, / --network host --gpus all /);
  assert.ok(l.endsWith(' ghcr.io/stronk-dev/akkoord-machine:v2026.12.22-cuda'));
});

test('a folder that is not safe to paste or not absolute is left out', () => {
  for (const bad of ['srv', '/', '/srv/', '/srv/../etc', '/srv//a', '/srv/my disk', "/srv/a';rm", '/srv/./a', '/'+'a'.repeat(190)]) {
    assert.equal(folderOK(bad), false, bad);
    assert.ok(!dockerLine(from, { folder: bad, gpu: false }).includes('-spaces'), bad);
  }
  for (const good of ['', '/srv/akkoord', '/mnt/disk1/akkoord_2', '/volume1/Akkoord.machine']) assert.equal(folderOK(good), true, good);
});

test('container names are safe for docker', () => {
  assert.equal(containerName('kelder'), 'akkoord-machine-kelder');
  assert.equal(containerName('GPU bak 2'), 'akkoord-machine-gpu-bak-2');
  assert.equal(containerName('...'), 'akkoord-machine-machine');
});

test('without Docker: download the release binary and run machine mode', () => {
  assert.equal(binaryLine(from, { folder: '/srv/akkoord', gpu: false }),
    'curl -fLo akkoord https://example.org/akkoord-linux-amd64 && chmod +x akkoord && AKKOORD_MACHINE_CODE=AKM1-AAAAA-BBBBB ./akkoord machine -state ~/.akkoord-machine -join ~/.akkoord-machine/join -spaces /srv/akkoord');
});

test('the reachability test: the code, the image, -check; nothing kept, the host network only for loopback', () => {
  assert.equal(checkLine(from, true), 'docker run --rm -e AKKOORD_MACHINE_CODE=AKM1-AAAAA-BBBBB ghcr.io/stronk-dev/akkoord-machine:v2026.12.22 -check');
  assert.equal(checkLine({ ...from, loopback: true }, true), 'docker run --rm --network host -e AKKOORD_MACHINE_CODE=AKM1-AAAAA-BBBBB ghcr.io/stronk-dev/akkoord-machine:v2026.12.22 -check');
  assert.equal(checkLine(from, false), 'curl -fLo akkoord https://example.org/akkoord-linux-amd64 && chmod +x akkoord && AKKOORD_MACHINE_CODE=AKM1-AAAAA-BBBBB ./akkoord machine -check');
});

test('a listener on a tailnet IPv6 address alone: the host network, as the default bridge has no IPv6', () => {
  const t = { ...from, host_network: true };
  assert.match(dockerLine(t, { folder: '', gpu: false }), /--restart unless-stopped --network host -e /);
  assert.match(checkLine(t, true), /^docker run --rm --network host -e /);
});

test('a GPU host that also makes Sporen: the Sporen image, the GPUs and the models volume read-only', () => {
  const f = { ...from, image_parts: 'ghcr.io/stronk-dev/akkoord-machine:v2026.12.22-parts' };
  const l = dockerLine(f, { folder: '', gpu: true, parts: true });
  assert.match(l, / --gpus all /);
  assert.match(l, / -v akkoord-models:\/opt\/akkoord-stems\/models:ro /);
  assert.ok(l.endsWith(' ghcr.io/stronk-dev/akkoord-machine:v2026.12.22-parts'));
  // Without a Sporen image from the server the line stays the CUDA one.
  assert.ok(dockerLine(from, { folder: '', gpu: true, parts: true }).endsWith(from.image_cuda));
  assert.equal(modelsLine(f.image_parts),
    'docker run --rm -v akkoord-models:/opt/akkoord-stems/models --entrypoint python ghcr.io/stronk-dev/akkoord-machine:v2026.12.22-parts /opt/akkoord-stems/weights.py /opt/akkoord-stems/models --download');
});
