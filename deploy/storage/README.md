# Managed recording storage

[Service roles and deployment troubleshooting](../ROLES.md)

One operator runs Akkoord and a separate Linux disk worker. The worker initiates mutual TLS connections to a **private** listener on the app host. The pool exposes no new listener. Public proxies must never forward this port. Keep the database, working directories and local playback copies on the app host.

Setup enrols one destination with remote-only placement disabled. It leaves placement choices alone. A first installation should use a disposable pool directory and synthetic recordings. Keep local copies available until the real pool has passed interruption, integrity and restore tests. The worker is an online copy. Keep independent versioned backups.

## Before pairing

- Deploy an Akkoord release with worker support. Use a single private storage backend. An existing S3 destination needs a verified migration first.
- Both hosts need systemd, OpenSSL, Python 3.9+, root SSH access with verified host keys and noninteractive authentication. The app account is `akkoord`. On the operator machine use Bash, Python 3.9+ and the repository's Go toolchain. Setup builds a static Linux worker locally.
- Pick stable, distinct IPv4 LAN addresses in RFC 1918 space. Allow TCP from the worker address alone to the private app port. The listener also checks the worker IP and certificate. Keep clocks synchronized.
- Prepare the pool mount and **all** backing mounts as distinct filesystems. Arrange for them to mount after reboot. Pre-create one dedicated, empty, root-owned directory under the pool, mode 0700. Use absolute paths without spaces or symlinks. The installer hands this directory to the system user `akkoord-storage`. It never recursively changes permissions. Ensure that user can traverse the parent directories and inspect each backing mount. For FUSE this may require explicitly allowing access to other users and restricting directory permissions separately.
- Akkoord applies the same placement rules to every recording and its Partijen, regardless of who can listen. Sharing and unsharing only change access in Akkoord. The storage worker has no audience, membership or encryption settings.
- For a new destination the app encrypts objects before sending them. To opt out, the app operator can put the single word `off` in the root-managed file `/etc/akkoord/storage-encryption` on the **app host** before pairing. The default is `on`. The app pins that choice at first setup. With encryption off the storage operator can read all copied audio, including private recordings. Inform members accordingly. Both modes authenticate transfers and stored data. This setting does not cover the database, local recordings, scratch or backups.

Add the following to the gitignored `deploy/deploy.env` alongside the existing `DEPLOY_HOST`. Substitute your own SSH alias and paths.

```sh
STORAGE_HOST=pool-ssh-alias
STORAGE_APP_IP=10.63.1.2
STORAGE_WORKER_IP=10.63.1.3
STORAGE_PORT=42083
STORAGE_ROOT=/srv/pool/recordings-test
STORAGE_MOUNT=/srv/pool
STORAGE_BACKING=/srv/disk1,/srv/disk2
STORAGE_BUDGET_MIB=5242880
STORAGE_CACHE_MIB=30720
STORAGE_GOARCH=amd64
```

The example shows the defaults for port, 5 TiB worker budget, 30 GiB app cache and architecture (`arm64` is also available). Available disk space can lower the effective budget. Leave enough capacity for staged uploads, copies awaiting verification and local processing.

## Plan and setup

The plan reports the application’s encryption mode. The plan reads service, path, mount and space information over SSH. Before initial pairing, both plan and setup briefly bind the configured app IP and port without listening. If another service occupies it, pick a different private port and check the firewall. This probe cannot establish cross-host reachability. It creates no services, users, markers or keys. Setup additionally checks filesystem identities, the disk marker and a fresh live heartbeat.

```sh
make storage ACTION=plan
make storage-setup
make storage
```

Setup restarts Akkoord, enables the worker at boot and requires a newly connected healthy worker. Review the app status and Beheer → Mededeling en server → Opslag van opnames. `healthy` reflects connectivity and disk checks. Wait for `ready` after inventory reconciliation. Verify backups before choosing any placement for band recordings.

Each host keeps its own TLS private key. A temporary CA on the app host signs both leaves, then its private signing key is discarded. The app pins the worker leaf. Only the public request and signed certificates cross the SSH sessions. The app uses a managed systemd drop-in with a narrow peer allowlist. Worker credentials, configuration and the app's recovery material stay in `/etc/akkoord-storage` on their respective hosts.

**Back up the app configuration, target identity and entire keys directory independently and securely.** The 32-byte `keys/integrity.key` is required even for plaintext recovery. Never regenerate it in place. Preserve every encryption key ID and corresponding file. Also retain the worker configuration, matching pool marker, data and a consistent app database backup. Exercise a restore into isolation. Changing a key setting cannot convert existing objects. The installer rejects changes to an existing target's settings during reinstallation.

## Upgrading an existing installation

Remove obsolete `STORAGE_PRIVATE` and `STORAGE_ENCRYPTION` arguments and entries in `deploy.env`. Existing destinations keep their encryption mode and key IDs. A normal app deployment leaves the old binary running if an enabled managed destination still excludes private material.

For an old exclusion, first review the server default and every band override. Set the affected policies to local and verify recovery on the old app if private audio must stay on the app host. Once approved, change only `allow_private` from `false` to `true` in the app host's `/etc/akkoord-storage/config.json` while preserving owner, permissions and keys. Deploy the new app. This field is kept for compatibility with the earlier binary on rollback. A manual binary upgrade with the old exclusion disables the listener until reviewed. Do not edit the worker configuration.

## Maintenance

Run `make storage ACTION=…` from the checkout.

| Action | Effect |
| --- | --- |
| `status` (default) | Read app and worker identity, service state, release, certificate renewal needs, usage and last fresh registration. Without `STORAGE_HOST`, read the app side only. |
| `pause` / `resume` | Stop and disable the worker across reboots, or enable it again after checking its disk. The app remains usable. |
| `upgrade` | Build and install the new binary and matching unit. Preserve pause, credentials and data. A failed health check attempts to restore the prior release. |
| `renew` | Check both leaf certificates. Replace the pair only when due within 30 days or absent. No binary upgrade. Preserve pause and skip revoked or disabled pairs. |
| `rotate` | Replace both TLS keys, leaf certificates, CA and pin. Restart Akkoord. Preserve application recovery keys and the target identity. |
| `rollback` | Swap the worker binary and unit with the preceding release. Use only a compatible version. Database and storage formats stay in place. |
| `revoke` | From the app host alone, disable the listener, remove the peer pin and restart Akkoord. Use this immediately if the pool host is untrusted. Previously copied plaintext remains readable there. |
| `uninstall` | With both hosts reachable, revoke access, disable and remove the worker service, binaries and worker TLS credentials. Preserve data, identity, configuration, service account and app keys. Verify all recordings are local first. |
| `catalogue-setup` | Opt this worker host into the catalogue: set `STORAGE_CATALOGUE_DIR` (a dedicated directory outside the object pool) and optionally `STORAGE_CATALOGUE_BUDGET_MIB` (default 51200). Writes `catalogue_dir` and `catalogue_budget_mib` to the worker config and a unit drop-in that allows the directory and outbound HTTPS for the dataset downloads, then restarts the worker. Run it again to change the budget. The app still uses its local index until an admin chooses **Naar de opslagwerker** under Beheer → Server → Liedjes. |

### Catalogue on the worker

The worker downloads the catalogue datasets itself (MusicBrainz, Hugging Face, Zenodo). The binary accepts only its compiled host list, also on redirects, and the URLs and checksums come from the app release. The drop-in lifts the unit's app-only address filter so DNS and HTTPS work. An operator may additionally restrict outbound traffic to the dataset hosts in their own firewall. The catalogue has its own budget and directory, never counted against the object pool. Searches carry only the typed artist, title or Spotify track id; the worker never receives song text, lyrics, setlists or member and band data, and never logs query text. Revoking the worker turns the catalogue off at once: nothing rebuilds by itself, song lookup uses the online providers, and Beheer asks an admin to choose a location again. Leftover index files on a revoked host are open data.

### Which machine connects where

**Runtime.** The worker opens the private connection to the app. No SSH keys for managing other hosts are needed on either service. The app streams commands on this connection. A managed mirror keeps two permanent copies and opens the local one first. The local playback cache is separate and disposable.

**Maintenance.** The machine running `make deploy` reads `DEPLOY_HOST` and `STORAGE_HOST` from its environment or ignored `deploy/deploy.env`. It opens separate SSH sessions to the two machines. With `STORAGE_HOST` configured it follows an enabled managed pair after deploying the app. It builds the worker locally and compares binary and unit hashes. Unchanged active workers require no restart unless renewal is due. A paused worker remains paused. A storage failure makes the deployment command exit nonzero. Any successful app update stays in place. Check `make storage` before retrying with `make deploy DEPLOY_ROLES=storage`. Preview changes with `make deploy-plan`. Set `STORAGE_FOLLOW=no` to decouple app deploys from worker maintenance entirely. This disables renewal through deploy too.

**Trust.** Compare `worker_sha256` from `make storage` with the worker fingerprint shown under **Beheer → Server → Opslag → Vertrouwen en certificaten**. The first is read over SSH from the worker. The second comes from the app's loaded TLS pin. Investigate a mismatch before rotating. Rotation changes the fingerprint. If the two machines disagree after an interrupted rotation, verify the host and use explicit rotation to repair the pair.

**Scheduled renewal.** Deploy follow, upgrade, resume and renew check both one-year certificates. A due rotation restarts the app and any active worker. Schedule a quiet window. For installations without frequent deploys, run the following weekly on a trusted management host with non-interactive SSH to both machines. Use a protected checkout, including its ignored configuration. Monitor the exit status and the expiry in Beheer. No schedule is installed automatically.

```cron
17 4 * * 1 cd /path/to/akkoord && make storage ACTION=renew
```

Check `make storage` after a scheduled run. The app host records `last_renew_check` as Unix seconds after a successful explicit `renew`, even when neither certificate is due. `weekly_check` is `unknown` until then and `overdue` after eight days or for a future timestamp. A manual run also counts. This is evidence of a check, not proof of a working scheduler. Status, deploy follow, failed renewals and disabled or revoked pairs do not advance it. Check the management host's scheduler logs if overdue, run `renew` and compare both fingerprints. Renewal preserves a pause.

If SSH drops during pairing, compare `pinned_sha256` on the app with `worker_sha256` on the storage host and check the loaded pin in Beheer. A missing app pin or differing fingerprints block automatic maintenance. Verify both SSH identities and the disk marker before `make storage ACTION=rotate`. Recheck the fingerprints and a fresh heartbeat after rotation or the next intentional resume.

**Checking files.** Use **Lokale bestanden controleren** for a read-only count and size comparison. Unknown files can belong to a newer backup or an unfinished operation. Repeat with transfers idle. Preserve unknowns and investigate the database and backup history before removing any files. Compare actual content digests during the separate recovery drill.

For an emergency disconnect, a freshly signed-in admin can use **Toegang intrekken** in Beheer. This closes the private listener and writes a persistent block. Ordinary app deployments skip the blocked pair. Verify the host before using an explicit `make storage ACTION=rotate` to issue new credentials. If the browser cannot confirm persistence, run the CLI `revoke` from a trusted machine and verify status. Revocation cannot recall copies already made.

After CLI revocation or removal, re-enrol only a trusted host using setup with the original settings. Interrupted setup may preserve a disabled identity and initialized marker. Inspect both systems before retrying. Host changes roll back on command failure where possible. SSH loss or machine failure during pairing can leave the two hosts at different stages. Run `make storage` before proceeding. Use `rotate` to repair mismatched credentials for an enrolled pair. Stop and investigate any unexpected empty directory, different target ID or changed disk. Never create an empty replacement or remove the marker to bypass a failed check.

## Pool acceptance and rollback

1. Use a disposable pool directory and isolated app database. Check that the **unpaired** app works on its own. Run the plan and inspect every mount identity. Pair with explicit settings. Test each at-rest mode in its own empty destination.
2. Mirror synthetic recordings, including a Partijen set. Compare checksums, small seeks, upload time and space. Confirm a private round follows placement. Share it and withdraw access. Check that the same object keys remain and bandmates immediately lose playback access. Interrupt a transfer and restart only the test services in both orders. An unavailable backing disk must block writes and cleanup. Restore it, wait for inventory and compare checksums again.
3. Independently restore matching database, [keys and objects](../../internal/vaultcodec/FORMAT.md) to isolation. Verify full reads and member permissions. Record mount layout, throughput, seek latency and restore results. Get separate approval before mirroring any real band.
4. To detach, choose local for affected bands and the server default while the worker is healthy. Wait for transfers and retirements, verify local files and playback, then uninstall. Leave remote-only disabled until a separately reviewed recovery procedure exists.

## Local verification

`make test-storage` exercises the SSH protocol, both encryption choices, certificate generation and lifecycle in disposable directories. It uses real OpenSSL with simulated systemd, mounts, worker binary and heartbeats. It opens no SSH connections. Real host, mergerfs, boot ordering and restore checks remain separate operator tests.
