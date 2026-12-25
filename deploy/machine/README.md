# Machines

[Service roles and deployment troubleshooting](../ROLES.md) ·
[Partijen runtime](../stems/README.md) · DESIGN §9 · TOPOLOGY §11

A machine is a host that runs the same Akkoord release in machine mode
(`akkoord machine`), whoever owns it: the operator's own or one lent by
someone else (a friend's GPU). A linked machine is trusted like the
operator's own and may take every duty, but it never manages other
machines or the platform, and object encryption (on by default; the
admin may switch it off in Beheer → Machines → Opslag van opnames) keeps what it stores unreadable to its owner
(AGENTS.md rule 5). It enrolls once with a single-use join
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
the app's environment, never a public one, and keep it off the proxy (a
machine on another network: [below](#on-another-network)):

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
  machine container on the app host itself) or IPv6 only (a tailnet).
  Elsewhere the default bridge network reaches the app's private address
  ([On another network](#on-another-network)).
- GPU host: `:vX-cuda` with `--gpus all` needs the NVIDIA driver and the
  NVIDIA Container Toolkit; the self-check then tests NVENC for video work.
  For Partijen tick **Ook Sporen maken** (it ticks the NVIDIA box too): the line runs `:vX-parts`, the
  CUDA machine with the Partijen runtime, and mounts the models volume
  read-only; the dialog first shows the one-time line that fetches the two
  models into it ([Partijen runtime](../stems/README.md#container)).
- A GPU host shows **Gereedheid voor GPU-werk** in its card's Details: the
  NVIDIA driver and the CUDA it supports, per card the free NVENC sessions
  (of `-nvenc-sessions`) and why video or Sporen wait now, and which Sporen
  models are in place. The machine measures it every 30 seconds; while it
  is out of contact the card labels the last measurement as such. A
  container started without `--gpus all` says *Geen NVIDIA-stuurprogramma
  zichtbaar*. A machine without a GPU or Partijen runtime shows no block.
- More flags go after the image, as for the binary (`-kinds`, `-slots`,
  `-store-budget-mib`, `-devices`).
- Upgrade: `docker pull` the new tag, `docker rm -f akkoord-machine-kelder`
  and run the same line without `-e AKKOORD_MACHINE_CODE=…` (the volume
  holds the link). The machine's card shows its version next to the app's;
  nothing upgrades a container by itself, so an old machine keeps running
  the old release until you do.
- Remove: `docker rm -f akkoord-machine-kelder`, then **Uitfaseren** or
  **Toegang intrekken** in Beheer, and `docker volume rm akkoord-machine-kelder`.

Building the images yourself: `docker build --target machine -t akkoord-machine .`,
`--target machine-cuda` (`--build-arg CUDA_BASE=…` picks another CUDA base)
or `--target machine-parts`.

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

## On another network

The listener takes loopback, private (RFC 1918, RFC 4193) and link-local
addresses only, never a public one, and it never sits behind the reverse
proxy. A machine somewhere else (a friend's NAS, a GPU host at home) reaches
it over a private network you set up between the two hosts. Pick one below,
put the app host's address on that network in `AKKOORD_MACHINES_LISTEN`
(keep `127.0.0.1:42090` for a machine on the app host itself) and restart
Akkoord: with deploy, set it in `deploy/deploy.env` and deploy; elsewhere
in `/etc/akkoord/env`, the unit's drop-in, `-machines-listen` or the
container's environment. The interface must exist before Akkoord starts,
or the listener stays closed (Beheer says so): order the unit after it
(`After=wg-quick@wg0.service` or `After=tailscaled.service`, with `Wants=`).

**Test before you enroll.** Machine toevoegen lists each listener address
with its network (*alleen deze server zelf*, *privénetwerk*, *WireGuard*,
*Tailscale*, *Docker-netwerk*) and whether it answers on the app host, and
shows a test line for the machine:

```sh
docker run --rm -e AKKOORD_MACHINE_CODE=AKM1-… ghcr.io/stronk-dev/akkoord-machine:vX -check
# without Docker
AKKOORD_MACHINE_CODE=AKM1-… ./akkoord machine -check
```

`-check` dials every address in the code, checks the listener's certificate
against the code and prints one line per address (`ok` or `fail` with the
reason: no route, refused, another server, an expired code). The code stays
unused, and the dialog shows *Test gehoord … via …* once a check arrives.
An enrolled machine runs `akkoord machine -check` without a code to test its
saved link. A machine that cannot reach the listener logs that at every
attempt and keeps trying until the code expires.

### Same LAN

```sh
AKKOORD_MACHINES_LISTEN=127.0.0.1:42090,192.168.1.10:42090
```

Allow TCP 42090 from the LAN only (`ufw allow from 192.168.1.0/24 to any port 42090 proto tcp`).

### WireGuard

The app host gets a WireGuard interface with a private address; the machine
dials out to it, so a machine behind NAT needs no open port. Only the app
host opens one UDP port (51820 below) to the internet; port 42090 stays on
the tunnel.

```ini
# app host: /etc/wireguard/wg0.conf
[Interface]
Address = 10.8.0.1/24
ListenPort = 51820
PrivateKey = <app host private key>

[Peer]
# the machine
PublicKey = <machine public key>
AllowedIPs = 10.8.0.2/32
```

```ini
# machine: /etc/wireguard/wg0.conf
[Interface]
Address = 10.8.0.2/24
PrivateKey = <machine private key>

[Peer]
PublicKey = <app host public key>
Endpoint = <app host public name or address>:51820
AllowedIPs = 10.8.0.1/32
PersistentKeepalive = 25
```

Make each key pair with `wg genkey | tee wg.key | wg pubkey > wg.pub`, start
both with `systemctl enable --now wg-quick@wg0`, then on the app host:

```sh
AKKOORD_MACHINES_LISTEN=127.0.0.1:42090,10.8.0.1:42090
ufw allow 51820/udp && ufw allow in on wg0 to any port 42090 proto tcp
```

The machine container needs nothing extra: the default bridge network
reaches `10.8.0.1` through the host's tunnel.

### Tailscale

Put both hosts in the same tailnet (`tailscale up`) and listen on the app
host's tailnet address. Its IPv4 address (carrier-grade NAT,
`100.64.0.0/10`) and its IPv6 address (`fd7a:115c:a1e0::/48`, RFC 4193) are
both private for Akkoord: the internet cannot route them.

```sh
tailscale ip -4          # on the app host, e.g. 100.101.102.103
AKKOORD_MACHINES_LISTEN=127.0.0.1:42090,100.101.102.103:42090
```

Limit who may reach the port with a tailnet access rule (the machine's tag
to the app host's port 42090). Docker's default bridge has no IPv6, so with
a listener on the tailnet IPv6 address alone the dialog's lines add
`--network host`; the IPv4 address needs nothing extra. A public address is
refused, at start and in Beheer, because anyone on the internet could reach
it.

### Docker network (app and machine containers on one host)

When the app runs in Docker (compose.yaml) and the machine container runs
on the same host, give the app a fixed address on the compose network and
listen there:

```yaml
  akkoord:
    environment:
      AKKOORD_MACHINES_LISTEN: 172.30.80.3:42090
    networks:
      akkoord:
        ipv4_address: 172.30.80.3
```

Then add `--network <project>_akkoord` to the dialog's `docker run` line
(`docker network ls` shows the name).

### App in Docker, machine on another host

The listener binds the container's own address, which a machine on another
host cannot reach. Publish the port on a private address of the Docker host
(its LAN, WireGuard or tailnet IPv6 address, never `0.0.0.0` or a public
one) and tell Akkoord that address: the **address for machines**. New join
codes and the listener's certificate carry it instead of the container's.
No `network_mode: host` needed.

```yaml
  akkoord:
    ports:
      - "10.8.0.1:42090:42090"          # the host's WireGuard address
    environment:
      AKKOORD_MACHINES_LISTEN: 172.30.80.3:42090
      AKKOORD_MACHINES_ADVERTISE: 10.8.0.1:42090
    networks:
      akkoord:
        ipv4_address: 172.30.80.3
```

Set it in **Beheer → Machines → Adres voor machines** instead of
`AKKOORD_MACHINES_ADVERTISE` (`-machines-advertise`) when you prefer; the
flag wins and Beheer then shows it as fixed. A bare address takes the
listener's port. The same limits as the listener apply (loopback, private,
link-local or carrier-grade NAT such as Tailscale's `100.64.0.0/10`; never a
public address). Linked machines follow a change: the control heartbeat
gives them the new address, which they keep in their state under the same
CA pin and dial first, with the address that answered last behind it. A
machine that was off during the change and can no longer reach the old
address needs a new code. Machine toevoegen's
reachability block then lists the address for machines; from inside the
container it may not answer (*antwoordt hier niet*) while the machine
reaches it, so the `-check` line on the machine is the test that counts.
For a tailnet IPv6 address, Docker needs IPv6 on its bridge or publish
through the host's IPv6 (`enable_ipv6` in the daemon), or keep
`network_mode: host`.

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
