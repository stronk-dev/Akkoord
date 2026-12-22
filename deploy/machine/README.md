# Machines

[Service roles and deployment troubleshooting](../ROLES.md) ·
[Partijen runtime](../stems/README.md) · DESIGN §9 · TOPOLOGY §11

A machine is an operator-owned host that runs the same Akkoord release in
machine mode (`akkoord machine`). It enrolls once with a single-use join
code and from then on dials the app's private machine listener over mutual
TLS 1.3. The app never connects to a machine and there is no public
receiver. Everything works without machines; they add room and speed.

A machine **offers** what it can: the folders its host gave it (`-store`
for recordings and backups (database, keys, recordings and media), in its `backups/` subfolder;
`-catalogue` for the catalogue index) and the processing
kinds its self-check passed (ffmpeg and ffprobe for the waveform, listening
copy and renders; the Python runtime and verified models for Partijen).
`-kinds` narrows the offer. It **does** nothing until an admin gives it
duties in Beheer → Machines → Gekoppelde machines (or
`akkoord admin machine duty`):

| Duty | Subject | Who may hold it |
|---|---|---|
| Opnames bewaren | `class:recordings` | one machine |
| Catalogus | `class:catalogue` | one machine |
| Back-ups (database, keys, recordings and media) | `class:backups` | one machine (only this duty: a backup-only machine) |
| Partijen maken, Golfvorm maken, … | `job:parts`, `job:peaks`, `job:proxy`, `job:short`, `job:chapter`, `job:publish` | any number of machines |

A job duty makes that kind automatic: a machine with the duty takes it,
this server takes over after the fallback delay (Wat draait waar). Partijen
run only on machines. Recordings move to a machine only through the storage
policy in Wat staat waar; the catalogue moves only after Naar de
opslagmachine. A machine opens its store or catalogue only while it holds
that duty, so no folder is written before you choose.

## Adding a machine

On the app host, open the machine listener on an address the machine can
reach. Deploy defaults it to loopback (`127.0.0.1:42090`), enough for a
machine on the app host itself. For another host, set a private address in
the app's environment, never a public one, and keep it off the proxy:

```sh
# /etc/akkoord/env or the unit's drop-in
AKKOORD_MACHINES_LISTEN=127.0.0.1:42090,10.0.0.2:42090
```

Then add the machine in **Beheer → Machines → Machine toevoegen**: give it
a name and the dialog shows a single-use code (valid an hour) and the
lines to paste on the machine. No checkout is needed.

### With Docker

The dialog's first line runs the machine image of the release the app runs
(`ghcr.io/stronk-dev/akkoord-machine:vX`; a build that is not a release
offers `:latest`). Fill in a folder and the line grants it; tick the
NVIDIA box for the CUDA image:

```sh
sudo install -d -o 65532 -g 65532 -m 0750 /srv/akkoord && \
docker run -d --name akkoord-machine-kelder --restart unless-stopped \
  -e AKKOORD_MACHINE_CODE=AKM1-… -v akkoord-machine-kelder:/state \
  -v /srv/akkoord:/srv/akkoord ghcr.io/stronk-dev/akkoord-machine:vX -spaces /srv/akkoord
```

- The image runs `akkoord machine -state /state -join /state/join` as uid
  65532, listens on nothing and only dials the app's machine listener. The
  code is used once; the named volume keeps the key and certificate, so a
  restart or upgrade keeps the link.
- The folder belongs to uid 65532 and is not group or world writable (the
  `install` prefix does both). It is mounted at the same path, so Beheer
  shows the host's path; the machine creates only `akkoord/` inside it. Then
  choose **Map kiezen** in Beheer → Machines → Bewaren. Leave the folder empty
  for a machine that only processes.
- `--network host` is added when the app's listener is loopback only (a
  machine container on the app host itself). Elsewhere the default bridge
  network reaches the app's private address.
- GPU host: `:vX-cuda` with `--gpus all` needs the NVIDIA driver and the
  NVIDIA Container Toolkit; the self-check then tests NVENC for video work.
  Partijen still need their own runtime ([Partijen runtime](../stems/README.md)).
- More flags go after the image, as for the binary (`-kinds`, `-slots`,
  `-store-budget-mib`, `-devices`).
- Upgrade: `docker pull` the new tag, `docker rm -f akkoord-machine-kelder`
  and run the same line without `-e AKKOORD_MACHINE_CODE=…` (the volume
  holds the link). The machine's card shows its version next to the app's;
  nothing upgrades a container by itself, so an old machine keeps running
  the old release until you do.
- Remove: `docker rm -f akkoord-machine-kelder`, then **Uitfaseren** or
  **Toegang intrekken** in Beheer, and `docker volume rm akkoord-machine-kelder`.

Building the images yourself: `docker build --target machine -t akkoord-machine .`
or `--target machine-cuda` (`--build-arg CUDA_BASE=…` picks another CUDA base).

### Without Docker

Under *Zonder Docker* the dialog offers the static Linux binary attached to
each release (`akkoord-linux-amd64`, `akkoord-linux-arm64`, `SHA256SUMS`):

```sh
curl -fLo akkoord https://github.com/stronk-dev/Akkoord/releases/download/vX/akkoord-linux-amd64 && chmod +x akkoord && \
AKKOORD_MACHINE_CODE=AKM1-… ./akkoord machine -state ~/.akkoord-machine -join ~/.akkoord-machine/join -spaces /srv/akkoord
```

That runs in the foreground; for a service use the unit in this folder
(`akkoord-machine.service.in`) or the checkout route below.

### From a checkout

```sh
make machine HOST=user@kelder NAME=kelder STORE=/srv/akkoord CATALOGUE=/srv/catalogus
make machine HOST=user@kelder ACTION=status
```

It builds the binary here, installs `/opt/akkoord-machine/akkoord` and
`akkoord-machine.service`, asks the app host for a code (by the installed
app binary's path) and passes it over SSH stdin. Or create a code in
Beheer → Machines → Machine toevoegen and pass `CODE=AKM1-…`. Then tick the
duties in Beheer → Machines. `ACTION=plan` shows what install or upgrade
would change. `ACTION=upgrade` installs a new binary with the same link;
without folder, kind, device or Partijen settings it keeps the installed
unit and its flags, so `make deploy` never drops what a machine offers.
`ACTION=uninstall` keeps folders and state unless `PURGE=yes`.

Host limits: `STORE_MOUNT` (the mount the store must stay on),
`STORE_BACKING` (its devices), `STORE_BUDGET_MIB`, `CATALOGUE_BUDGET_MIB`,
`DEVICES` (Partijen: `cpu`, `cuda` or GPU indices). A processing machine
with a GPU needs the [Partijen runtime](../stems/README.md) installed first.

## Granting disk space to Beheer

To choose folders later, grant one or more existing disk roots at install:

```sh
make machine HOST=user@kelder NAME=kelder SPACES=/srv,/mnt/archive
```

The installer sets `-spaces` and `ReadWritePaths`. Use absolute paths on
mounted disks, without symlinks or group or world write access. Only the
dedicated `akkoord` subdirectory is created for the service user. Keep it
separate from any fixed store, catalogue or state directory. Each grant is
bound to the device and path. A replacement disk needs its own grant.
For an existing machine pass `ACTION=upgrade` and repeat any settings to
keep, including fixed paths and processing options.

In **Beheer → Machines → Bewaren**, choose **Map kiezen**, the disk and
a budget. The machine makes `akkoord/catalogue`, `akkoord/recordings`
(including media) or `akkoord/backups`. Tick the duty after it confirms.
The machine enforces the budget when admitting writes. `STORE_BUDGET_MIB`
caps each managed storage folder and `CATALOGUE_BUDGET_MIB` caps the
catalogue if set. **Details** lets you change the budget or remove an
empty folder without a duty. A folder with data cannot be removed here.

`STORE` still pins recordings and its `backups/` subfolder together.
`CATALOGUE` still pins the catalogue. Beheer cannot override these paths.

## Moving from the old workers

The old storage worker (`akkoord-storage`, its own TLS listener and pairing)
and the old Partijen worker (`akkoord-stems` on a loopback listener with a
token) are retired. The app no longer opens their listeners: once it runs
this release, both stop until they are taken over. Do it in one sitting:

1. `make deploy` the app. It keeps `AKKOORD_STORAGE_DIR` (the old
   `/etc/akkoord-storage` drop-in): that folder holds the storage keys and
   the vault id, so stored objects stay readable. Do not remove it. Set
   `AKKOORD_MACHINES_LISTEN` to include the private address the storage host
   used to reach (the old storage listener address works once its old port
   is free; any free private port is fine).
2. Storage host:

   ```sh
   make machine HOST=user@kelder ACTION=plan ADOPT=storage
   make machine HOST=user@kelder ADOPT=storage
   ```

   This reads the old worker's settings on the host (store folder, mount,
   backing devices, budgets, catalogue folder), stops and disables
   `akkoord-storage`, hands its folders to the machine and enrolls it. It
   then gives the machine `class:recordings` (and `class:catalogue` when the
   old worker had a catalogue folder). The objects stay where they are; the
   old settings stay on disk for a rollback.
3. Partijen (on the app host or a GPU host):

   ```sh
   make machine HOST=user@app ADOPT=stems
   ```

   This reuses the installed runtime (`/opt/akkoord-stems`: Python
   environment, verified models, device choice), stops and disables
   `akkoord-stems`, removes the app's old listener drop-in and token, and
   gives the machine `job:parts`. Other kinds the machine offers can be
   ticked in Beheer.
4. Check Beheer → Machines: both machines Verbonden, the storage card
   names the machine, Wat draait waar names it for Partijen, and the queue
   in Verwerking drains.

`make deploy` (role `machines`) upgrades every host listed in
`MACHINE_HOSTS` in `deploy/deploy.env`. After `make stems ACTION=update`
changes the runtime, run `make machine HOST=… ACTION=upgrade ADOPT=stems`
so the machine points at the new release.

Rollback within the same sitting: deploy the previous app release, then
`make storage ACTION=rollback` / `make stems ACTION=resume` from the
previous checkout. The old services, settings and keys are left in place
until you remove them.

## Pausing, retiring and revoking

- **Taking a duty away** (untick it, or `akkoord admin machine duty -name
  kelder -remove job:parts`) stops new work for that kind; a running job
  finishes. Recordings are not a tick: choose *Niet hier* under Opnames on
  the machine's card (and for bands with their own choice, *Per band
  anders…*); Akkoord brings everything back and then drops the duty.
  `class:catalogue` cannot be taken away while it serves the catalogue.
- **Pauzeren** in Beheer (or `akkoord admin machine pause kelder`) keeps
  every duty ticked but gives the machine no new work: it claims no jobs,
  and this server takes those kinds over after their fallback delay (kinds
  set to *Alleen op een machine*, and Partijen, wait). Running jobs finish.
  A paused machine that holds recordings keeps that placement: new copies
  stay on this server and are retried later, as for an unreachable machine,
  and what it already holds stays readable while the link is up. Catalogue
  searches use the online lookup meanwhile. The pause is stored and
  survives restarts. **Hervatten** (or `akkoord admin machine resume
  kelder`) is one step; nothing needs re-ticking. Use it for maintenance or
  a host that is needed for something else for a while.
- **Vervangen door…** (on the machine's card, on Opnames, and in the
  Uitfaseren plan; `akkoord admin machine replace kelder nas`) hands every
  duty of a machine to another one, without this server needing room for
  what it keeps, so the old one can be retired with nothing to bring back.
  The new machine needs a folder for each data class the old one keeps. The
  preview lists the files and bytes and the new machine's free space, the
  sealed backups, the catalogue datasets it builds and the processing kinds
  that go with it (a kind it cannot run goes back to this server). The move
  goes in steps, each switching in one go once its part is there:
  1. *Recordings.* Each object streams from the old machine to the new one
     through this server in blocks; the new machine commits it only when its
     bytes match the old machine's checksum, and this server reads it back
     and compares the original's checksum before it counts. Playing,
     uploading and deleting go on; new objects follow before the switch, and
     for that moment new copies wait on this server. An object that does not
     match on the old machine is written from this server's own original
     when there is one; otherwise the card says how many, the old machine
     keeps serving everything, and you choose *Opnieuw proberen* or
     *Stoppen*.
  2. *Backups.* The sealed snapshots go over as they are, never opened
     (backup.key stays on this server), are read back on the new machine and
     compared with the checksum this server recorded when it shipped them.
     A snapshot already damaged on the old machine stays behind and is no
     longer listed. The next backup waits for the moment of the switch.
  3. *Catalogue.* The new machine downloads and builds the datasets from the
     fixed hosts while the old one keeps answering; once the new one answers
     the canary queries it takes over and the old one drops its datasets.
  4. *Processing.* The kinds the new machine offers go with it.
  An interruption (either machine away, a restart) resumes where the new
  machine's partial object ends; objects it already has are checked, not
  sent again. After *Stoppen* the copies on the new machine stay in its
  folder (encrypted when the store is) for a later replacement; its card
  says so with *Kopieën opruimen* (`akkoord admin machine replace cleanup`),
  which deletes them. `akkoord admin machine replace status|retry|stop`
  follows the move the running server carries out. The old machine keeps
  its own files until you remove its folder (`ACTION=uninstall PURGE=yes`).
- **Uitfaseren** in Beheer checks that nothing is left on the machine and
  then closes its link.
- **Toegang intrekken** is for emergencies: the link closes at once, the
  machine stops, and its duties return to this server. Recordings it held
  become unreachable until another machine with the same store takes over
  (a new enrollment), and a catalogue it served switches off until an
  admin chooses again.

## After the app moved (a restore onto another host)

The app's machine CA and every machine's certificate are in its database, so
a restored app still knows its machines; only its listener address changed.
Beheer → Machines lists the machines that have not reached it yet with one
command (also `akkoord admin machine repoint-code -data …` on the app host).
On each machine:

```sh
sudo -u akkoord-machine /opt/akkoord-machine/akkoord machine repoint -state /var/lib/akkoord-machine -code AKP1-…
```

In Docker, set `AKKOORD_MACHINE_CODE=AKP1-…` in the machine's environment
(compose file or `docker run -e`) and restart the container: an AKP1 code
there applies at every start, also to a machine that is already linked, and
changes nothing once the machine points at that address. (`docker exec
<container> akkoord machine repoint -state <state folder> -code AKP1-…` works
too.)

An AKP1 code holds the new listener addresses and the CA fingerprint, no
secret. The machine takes it only when the fingerprint is the one it pinned
at enrollment, keeps its id, key, certificate and duties, checks that the app
answers and knows it, and a running machine reconnects within a heartbeat.
Writing the code into the join file (`/etc/akkoord-machine/join`) does the
same. A machine linked after the backup was taken is unknown to the restored
app: enroll it again with a join code.

## What a machine sees

Opaque, by default encrypted objects with their checksums (Opnames
bewaren); the catalogue datasets from the fixed hosts and the typed search
terms (Catalogus); a job's source audio and recipe, only in its private
job workspace, and the outputs it returns (processing). Never song text,
lyrics, member or band data, names or titles, and no database. Its key never
leaves the machine; join codes are single use and stored only as a hash.
Never paste a join code, key or certificate into logs or issues.
