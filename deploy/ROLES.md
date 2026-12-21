# Which service needs attention?

Run Akkoord by itself first. Add [machines](machine/README.md) for a second durable copy of recordings, the catalogue index, [Partijen](stems/README.md) or faster processing. Each duty works independently. A mirror follows deletions, so keep an independent backup of the database, recording files, media and recovery keys.

| Installation | Required services | What changes |
|---|---|---|
| Local recordings | Akkoord | The app owns the database and local files. Recording and playback work without a GPU, network disk or provider. Optional ffmpeg jobs also run here. |
| Processing on a machine | Akkoord and a machine with job duties (on the app host or a separate GPU host) | The machine offers the kinds its self-check passed. Partijen need the runtime and models. A GPU is optional. Giving the Partijen duty can queue historical audio including private rounds. |
| Recordings on a machine | Akkoord and one machine with `class:recordings` | The machine verifies its mount and dials the app. A local copy remains the first read under `local+s3`. |
| Catalogue on a machine | Akkoord and one machine with `class:catalogue` | The machine downloads the datasets and answers searches; on failure search uses the online lookup. |

One machine can hold several duties, and the app, a GPU host and a disk host can be separate machines. Each data class has one holder; job kinds may have several.

## Connections

```text
Maintenance
    Management machine ── SSH ──► App host       Akkoord (and a machine on the same host)
                       └─ SSH ──► Machine hosts  akkoord-machine

Runtime
    Signed-in client ──► Akkoord ◄── private mutual TLS (machine listener) ── machines
```

Arrows show who opens a connection. Data travels both ways. Keep SSH credentials on the management machine. Machines need no direct connection to each other. Keep the machine listener (`AKKOORD_MACHINES_LISTEN`) on loopback or a private address, never behind the public reverse proxy.

The app checks membership and recording visibility, selects eligible work, leases a specific generation and supplies its input. Processing needs temporary plaintext. The app validates results, commits the active set and decides which objects to place or retire. A revoked or obsolete attempt must never become the current mix. A machine holding recordings receives opaque object names. No machine has band policy or a database. The app selects encryption before the first copy. With encryption off the storage operator can read copied audio.

## Diagnose in order

Open **Beheer → Overzicht**. Follow **Machine voor Partijen** or **Opslagmachine** to its card on **Machines**. Each card links to its own job queue; Gekoppelde machines shows each machine's status, release, offers, duties and last contact.

1. **App.** Check the app health probe and sign in. Open a known accessible recording and seek. Check the effective server default and band overrides in Beheer. A healthy app can still have pending transfers or an idle machine.
2. **Machine.** Run `make machine HOST=… ACTION=status` on the management machine and `journalctl -u akkoord-machine -n 25` on the host. Check that it is Verbonden, what it offers and which duties it holds. A kind it does not offer failed its self-check (ffmpeg, runtime, models). The app expires processing status after 90 seconds. Compare the eligible backlog with leased and failed work in Verwerking. No pending eligible work is a normal idle state.
3. **Storage.** In Beheer → Machines, the storage card shows the machine, protection, free space and inventory. A heartbeat less than 16 seconds old can still report an unhealthy mount. Wait for fresh inventory before deletion. Compare verified originals and Partijen with pending copies. Recheck discrepancies at idle. Preserve unknown files. A metadata audit cannot establish content integrity.
4. **Recovery.** On restart, a machine reconnects with its certificate in either boot order. During an outage keep available local audio playable. Treat an unavailable disk as unavailable, never as evidence of deletion. Before retiring a storage machine, return every affected policy to local, wait for verified copies and check playback; Uitfaseren refuses while anything is left. Test independent recovery on disposable services before considering any sole-copy move.

## Rehearse replacing just the app

Keep **one writable app**, the existing public origin and the private listener address recorded by the machines. The reverse proxy directs member traffic to that one app. The disk and processing machines each dial the private listener. The processing machine gets only its leased input through the app and submits results there. Give it no mount or credentials for the disk pool.

1. **Prepare offline.** Record the release, schema, machine identities and duties, active jobs, backlog, copy counts and discrepancies. Check that the retained machines can reach the same private address from their own networks. Size the transfer from the current database, recording and media directories and key material. Allow for read-back, incoming writes before the stop and free space for staged results. Measure both network directions. The app relays processing inputs and results as well as storage traffic. Stage compatible software with services and automatic starts disabled.
2. **Fence the old writer.** Finish uploads and active recording sessions. Pause new worker claims, drain work where possible, then stop the app including background writers and prevent its restart. Confirm exclusive access before switching any address. Preserve one consistent current database including committed WAL data, local recordings and media, configuration and keys. Include the storage configuration, vault keys and machine trust state. Keep the workers' own state and mounts in place. If the old host is lost, isolate it first and use a verified [independent restore](../SELFHOST.md) with its matching files and keys. Stop if state or exclusivity is uncertain.
3. **Start and verify.** Start one app with that state. Leave writes from members closed until the checks below pass. Machines with matching saved certificates reconnect in either boot order. Check identity and duties against the inventory, including revocations since any recovered snapshot. For a lost identity, [revoke and enroll](machine/README.md) with a new single-use code only after reconciling its duties and data. Never replay a code or clone a worker identity. Wait for healthy mounts and fresh inventory. Read back an original and check that another member still cannot play it. Check a fresh result and seek in the recording. Keep discrepancies for investigation.
4. **Resume deliberately.** Restore the previous pause settings. A disconnected worker can have staged output or a checkpoint. Let the app issue and validate the current attempt. Never install a partial file manually. Check retry and fallback for eligible work and leave machine-only work queued until its machine returns. Reopen traffic to the same origin.
5. **Hand back safely.** Stop and fence the replacement first. Preserve its latest accepted writes, including new files and keys. Follow the [compatibility checks](#rollback-and-removal) before returning the current state to the original app. Repeat the inventory, permissions and playback checks on recordings made on both sides of the switch.

The disposable check `go test ./internal/server -run '^TestThreeRoleRecovery$' -count=1 -v` uses loopback, a temporary database, a linked disk and a controlled processing client with synthetic audio. It exercises same-build restarts with retained state, a mirror, and local waveform fallback. Physical host isolation, transfer time, key recovery from backup, a binary downgrade and DNS or proxy changes require separate evidence.

## Deploy and retry

When `AKKOORD_UPDATE_HOME` is set, [verified upgrades](UPDATES.md) take over `make deploy-plan` and `make deploy`. Use the installation file and the verified plan for all enabled roles. The direct commands below describe the default checkout workflow.

Use `make machine HOST=… ACTION=plan` before adding a machine. Routine deployment upgrades the machines listed in `MACHINE_HOSTS` and never adds one or changes duties. Keep the same checkout and deployment settings for a retry.

| Command on the management machine | Effect |
|---|---|
| `make deploy-plan` | Build candidates and inspect the app and each machine over SSH. Show planned changes and restarts. No services, configuration, duties or recordings change. |
| `make deploy` | Check and update the app, then each machine in `MACHINE_HOSTS` independently. A failed role makes the command exit nonzero. Previously successful roles stay installed. |
| `make deploy DEPLOY_ROLES=app` | Update the app alone. Machines reconnect after the restart. |
| `make deploy DEPLOY_ROLES=machines` | Retry just the machine upgrades. |

The old roles `compute` and `storage` are retired; `make deploy` refuses them with a pointer to [Machines](machine/README.md#moving-from-the-old-workers).

The preview compares candidates with installed files. It cannot guarantee that migrations, dependency downloads or service startup will succeed. Only the actual app update rehearses migrations on a private copy. The app can be healthy while a machine is unavailable.

| Observed outcome | Operator action |
|---|---|
| App update or probe fails | Machine upgrades are skipped. Inspect startup and migrations on the host. Fix the cause and retry the full deployment. The on-disk binary might have changed even if the new process failed to start. |
| Machine upgrade fails | Other machines are still checked. Inspect `make machine HOST=… ACTION=status` and the journal. Check disk, runtime, models and the machine listener before retrying. |
| Machine unreachable or Contact verlopen | Check the service, the network path to the machine listener and whether the machine was revoked. Jobs fall back to this server where the placement allows. |

### Rollback and removal

* **App.** A binary rollback is unsafe if the previous release cannot read the migrated schema or stored objects. Prefer a forward fix. Before deploying a compatible earlier checkout, confirm its schema support, machine contracts and tested backup recovery. Never undo migrations by removing migration records. Recovery from an incompatible schema requires a coordinated restore and reconciliation of newer writes.
* **Machine.** `make machine HOST=… ACTION=upgrade` from an earlier checkout installs that binary with the same link. Take duties away in Beheer to stop work; Uitfaseren when nothing is left; `ACTION=uninstall` keeps folders and state unless `PURGE=yes`. Never remove files manually to resolve an inventory discrepancy.
* **Partijen runtime.** `make stems ACTION=rollback` restores the previous runtime; then upgrade the machine with `ADOPT=stems`.

After a failed switch, inspect the actual state on both hosts before retrying. Restoration is best effort when a management connection breaks. Verify playback and a fresh connection after recovery. Run `make test-roles` for the isolated deployment fixtures.

## Installing one approved target

The optional management process uses [install.mjs](install.mjs). Its inputs
are local operator settings and an already delivered bundle. Keep the approved
tag, full commit and manifest SHA-256 independent of that directory. The
publisher's `make release-verify` checks the tagged source tree and dependency
lock. Detached verification on the management host checks the pinned manifest,
compatibility fields, minimum installer version and every file in the bundle.
A checkout rebuild would produce a different candidate.

The installer previews by default. Switching requires a fresh check by the
management process after staging. That process owns the lock, permissions,
compatibility, free space, backup and quiet window checks, app-first order,
per-target receipts and the post-update machine inventory. An inactive or
disabled role needs operator review. Keep local settings and remote command
output private.

- **Native app or machine.** Use an existing Linux installation with a known SSH
  host key. The role installer checks the architecture, extracts only the
  approved executable and retains the installed unit, link, folders and
  duties. It checks the staged binary and version, rehearses app migrations
  on a private copy and checks its digest again before replacing the
  executable. Verify the running executable as well as the file on disk.
  The app must report the approved version at `/healthz`.
- **Compose app.** Supply the installed project's local Compose files in their
  original order, including overrides. Use the standard app entrypoint and
  persistent data, recordings and media mounts. Keep the configured full or
  slim tag and preload the exact approved digest on the installation engine.
  The installer uses a network-isolated migration check with the existing
  volumes mounted read-only. It adds an [image override via standard input](https://docs.docker.com/reference/cli/docker/compose/#use--f-to-specify-the-name-and-path-of-one-or-more-compose-files),
  then [recreates just the app without a build or pull](https://docs.docker.com/reference/cli/docker/compose/up/).
  Operator files remain unchanged. Preserve that digest in deployment
  configuration before any later unmanaged Compose recreation.
- **Interruption.** Inspect the running role again. A matching healthy
  executable or image needs no restart. If a failure left a new binary on
  disk with the old process still running, the next check still reports a
  pending update. A failed start after migration requires an operator to
  check compatibility and the recovery point. The installer never rewinds
  a database.

Run `node --test deploy/install.test.mjs` to exercise local process doubles
and disposable files without a real service, registry or deployment.
