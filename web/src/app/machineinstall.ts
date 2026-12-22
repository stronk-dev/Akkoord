// The install lines of Machine toevoegen (deploy/machine/README.md "With
// Docker" and "Without Docker"): pure, so the dialog and its tests build the
// same text. The image, CUDA image and binary URL come from the server (the
// release this app runs); the join code goes in AKKOORD_MACHINE_CODE.

export interface InstallFrom { code: string; name: string; image: string; image_cuda: string; image_parts?: string; binary: string; loopback: boolean; host_network?: boolean; check?: string }
/** parts: the CUDA image with the Sporen runtime (implies gpu). */
export interface InstallChoice { folder: string; gpu: boolean; parts?: boolean }

/** The Sporen models live in one named volume, mounted read-only. */
export const modelsVolume = 'akkoord-models';

/** The one-time line that fetches the two Sporen models into that volume
 *  with the Sporen image's own weights.py (deploy/stems/README.md). */
export function modelsLine(image: string): string {
  return `docker run --rm -v ${modelsVolume}:/opt/akkoord-stems/models --entrypoint python ${image} /opt/akkoord-stems/weights.py /opt/akkoord-stems/models --download`;
}

/** The machine image runs as this user; a granted folder must belong to it. */
export const machineUid = 65532;

/** A folder the machine may be granted (-spaces): absolute, clean, not the
 *  root, and safe to paste in a shell line without quotes. '' is no folder. */
export function folderOK(folder: string): boolean {
  if (folder === '') return true;
  return folder.length <= 180 && /^\/[A-Za-z0-9._/-]+$/.test(folder) && !folder.endsWith('/') &&
    !folder.split('/').slice(1).some(p => p === '' || p === '.' || p === '..');
}

/** A container and volume name from the machine's name. */
export function containerName(name: string): string {
  return 'akkoord-machine-' + (name.toLowerCase().replace(/[^a-z0-9_.-]+/g, '-').replace(/^[-.]+|[-.]+$/g, '') || 'machine');
}

/** docker run: detached, restarted with the host, the state in a named
 *  volume, the folder mounted at the same path so Beheer shows the host's
 *  path, the host's network only when the listener is on loopback (a
 *  machine on the app host itself) or on IPv6 alone (a tailnet: the
 *  default bridge has no IPv6), --gpus all for the CUDA image; the Sporen
 *  image also mounts the models volume read-only. */
export function dockerLine(f: InstallFrom, c: InstallChoice): string {
  const n = containerName(f.name), folder = folderOK(c.folder) ? c.folder : '';
  const run = ['docker run -d', `--name ${n}`, '--restart unless-stopped'];
  if (f.loopback || f.host_network) run.push('--network host');
  const parts = !!c.parts && !!f.image_parts;
  if (c.gpu || parts) run.push('--gpus all');
  run.push(`-e AKKOORD_MACHINE_CODE=${f.code}`, `-v ${n}:/state`);
  if (parts) run.push(`-v ${modelsVolume}:/opt/akkoord-stems/models:ro`);
  if (folder) run.push(`-v ${folder}:${folder}`);
  run.push(parts ? f.image_parts! : c.gpu ? f.image_cuda : f.image);
  if (folder) run.push(`-spaces ${folder}`);
  const prep = folder ? `sudo install -d -o ${machineUid} -g ${machineUid} -m 0750 ${folder} && ` : '';
  return prep + run.join(' ');
}

/** Without Docker: the static binary, the code in the environment once,
 *  the state in the user's home. A service keeps it running (README). */
export function binaryLine(f: InstallFrom, c: InstallChoice): string {
  const folder = folderOK(c.folder) ? c.folder : '';
  return `curl -fLo akkoord ${f.binary} && chmod +x akkoord && AKKOORD_MACHINE_CODE=${f.code} ./akkoord machine -state ~/.akkoord-machine -join ~/.akkoord-machine/join${folder ? ' -spaces ' + folder : ''}`;
}

/** The reachability test (deploy/machine/README.md "On another network"):
 *  `akkoord machine -check` dials the app's listener with the code, which
 *  stays unused, prints a line per address and announces itself so
 *  Machine toevoegen hears it. Removed with the container (--rm). */
export function checkLine(f: InstallFrom, docker: boolean): string {
  if (!docker) return `curl -fLo akkoord ${f.binary} && chmod +x akkoord && AKKOORD_MACHINE_CODE=${f.code} ./akkoord machine -check`;
  return ['docker run --rm', ...(f.loopback || f.host_network ? ['--network host'] : []), `-e AKKOORD_MACHINE_CODE=${f.code}`, f.image, '-check'].join(' ');
}
