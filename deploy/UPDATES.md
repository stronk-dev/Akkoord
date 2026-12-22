# Verified upgrades

**One box with Docker Compose?** Use the update helper instead: no management host, Node, probes or `installation.json` (SELFHOST.md, *Updating from Beheer on one box*). This page is the path for several hosts and native installs.

This optional path upgrades an existing installation. The app records decisions and reports activity. An operator process on a trusted management host stages and switches the approved files. Akkoord never polls a registry or opens an installer endpoint. No service is scheduled by default. Keep the original [installation](../SELFHOST.md) and [recovery](ROLES.md) procedures available offline.

## Prepare the management host

First install an Akkoord release that already provides `admin update` using the existing installation procedure. Record its verified package or image identity and calendar version. A development hash cannot establish upgrade order. Use a private installation directory outside the checkout (0700, files 0600, owned by the account running the command). Use one management host and directory per installation. Keep its credentials, probes, logs and journal out of source control. Synchronize clocks. The examples below use `U=/absolute/path/to/installation` and `node deploy/update.mjs "$U"` from a trusted checkout. Use Node with ES module support, tar, SSH with pinned host keys and, for containers, Docker Compose v2 with a local engine.

Create `installation.json`. IDs appear in Beheer. Choose short neutral labels. Never put host names, personal names or secrets in them.

```json
{
  "installation": "main",
  "probe": "/opt/operations/check-role",
  "bridge": {"binary":"/var/www/akkoord/akkoord","data":"/var/lib/akkoord/akkoord.db"},
  "targets": [
    {"id":"app","enabled":true,"service":{"kind":"app","host":"app-host","arch":"amd64"}},
    {"id":"storage","enabled":true,"service":{"kind":"machine","host":"storage-host","arch":"arm64"}},
    {"id":"compute","enabled":false,"service":{"kind":"machine","host":"compute-host","arch":"amd64"}}
  ]
}
```

The first enabled role must be the app. Follow it with independently linked machines. The native installer expects running, enabled Linux units, the standard app database, and write and service management rights. Optional app `dir` and `addr` default to `/var/www/akkoord` and `127.0.0.1:8080`. Machines use `/opt/akkoord-machine`. Keep unit overrides, account permissions and links in place.

For a Compose app replace the app service with the following object. List the real project files in order, including all overrides. Use the existing full or slim flavour and pre-load the exact digest into the local engine. The switch supplies a transient image override. Before any later independent Compose recreation, persist the verified digest with its matching variant tag in the operator's deployment configuration. For example, use `ghcr.io/stronk-dev/akkoord:v2031.02.03-slim@sha256:HEX` with the actual tag and 64 hex digits. The next preflight reads the variant from this tag. See [role checks](ROLES.md).

```json
{"kind":"compose","files":["/srv/music/compose.yaml","/srv/music/compose.override.yaml"],"project":"music","flavour":"slim","repository":"ghcr.io/stronk-dev/akkoord"}
```

### Local adapters

Use the object form of `bridge` only on the app host with the currently installed binary and its own database. Otherwise use an absolute path to an operator-owned executable. Pass its sole argument through to `akkoord admin update ACTION -data PATH` on that installation, forwarding JSON stdin and returning just JSON stdout. Use a fixed destination and executable, no shell interpolation. For example, inside a Compose project with the correct files and project name, the adapter can use `docker compose exec -T akkoord /usr/local/bin/akkoord admin update "$1" -data /data/akkoord.db`. The CLI opens an existing database without running migrations. Keep it private. Avoid logging tickets.

The operator supplies `probe`, a local executable invoked with `before` or `after` and JSON stdin such as `{"target":"storage"}`. Both adapters have 30 seconds and 64 KiB of output. Fail closed on missing or stale evidence. Return a JSON object with the following live observations.

| Field | Required evidence |
|---|---|
| enabled, reachable, healthy, inventory | True only for an active intended role, fresh health and matching inventory. Check the linked device, duties and storage. Confirm activity has stopped before allowing a restart. |
| tag, digest | Running release and its verified `sha256:…` image or native package identity. For native releases associate the archive digest with the extracted executable only after comparing the actual running executable and file on disk. |
| schema, protocols, models | Current app schema number, actual protocol values (ComputeProtocol, StorageProtocol, JobsProtocol and LinkProtocol), and installed model identifiers. |
| space, recoverable | True only after checking space for staging and migration copies, an independent restorable database and keys, recordings, media and any remote originals. Check recovery on isolated copies. |

Obtain LinkProtocol from the verified release metadata matched to the installed executable. The binary’s `-protocols` output covers only the other three protocols. Use local service and backup evidence. Never echo requested values or assume a reachable host is healthy. An installation without these checks cannot safely enable this path.

## Offer and approve a release

1. Obtain the publisher's annotated release tag, exact commit and independently trusted SHA-256 of `manifest.json`. A tag alone does not authenticate package bytes. Use calendar tags `vYYYY.MM.DD` with optional numeric suffix starting at 2. Stage both Linux archives, `developers.md`, `musicians.json`, `admin.json` (bundle format 2), `manifest.json` and `SHA256SUMS` together in `$U/releases/TAG/`.
2. Write `desired.json` with `tag`, `commit` (40 or 64 lowercase hex digits, matching the Git object format), `pin` (64 lowercase hex digits) and `expires` (UTC Unix seconds). Review the developer notes as public to administrators. The offer also carries the admin notes from `admin.json` of every version after the installed one, which Beheer shows in the admin's language with their *Actie nodig* and *Beveiliging* markers; a format 1 bundle has none. Run `plan` for a read-only inspection. Run `offer` to publish the identity to Beheer. New offers invalidate previous approval. Never republish automatically on each timer tick.
3. Use `designate ACCOUNT_NUMBER` for one existing server admin or `designate 0` to remove permission. Only that administrator may change the decision in Beheer after fresh authentication. Other admins see status. The operator may use `approve PLAN` or `withdraw PLAN` locally with the exact ID returned by `status`. Losing admin rights cancels the designation.
4. Choose `policy manual resume 03:00 04:00 Europe/Amsterdam` before approving manually. Changing policy can clear approval. Use `policy manual hold 03:00 04:00 Europe/Amsterdam` to block switching, including during offline performances the server cannot see. For opted-in automatic decisions use `policy auto resume 03:00 04:00 Europe/Amsterdam` after designation. Only a verified newer tagged release submitted by the operator qualifies.
5. Invoke `run` in the window from a local timer or manually. Inspect JSON state even on a successful command exit. A deferral means try again later. Use `status` for the app's decision and `local` for the operator journal. Only `complete` means all enabled roles finished. To route `make deploy-plan` and `make deploy` through the same plan and lock set `AKKOORD_UPDATE_HOME` to the absolute private directory. Use no role or host overrides.

A GitOps change can stage a reviewed identity and run `plan` in a protected job, then `offer` once after merge. An Ansible command task can run the same actions with an argument list, inspect the JSON state, and retry `run` on deferral. In tag CI, require successful publication, match the tag's resolved commit and obtain the pin through a separate trusted channel before offering. Never run candidate code from a branch to verify itself. Keep installation credentials on the management host.

## Interruption and recovery

Use **Beheer → Bewaken → Status en back-ups** to check the latest independent copy. The update card points back to that check if no current backup is known to the app. Approval still requires the operator’s live checks before switching. If Beheer is unreachable, stop the operator timer first. Inspect the installation directory and use `local` when the lock is free. Check the actual running image or service process, database compatibility and mounts before restarting. The CLI cannot recover a missing database.

A reservation lasts 90 seconds. New activity can cancel it. A final confirmation allows at most 20 seconds to start a switch. Check the active process, release, migration status, backup freshness and inventory again after switching. The app goes first. A failed or offline role stops the sequence.

- If `update.lock` exists, verify the recorded PID and check for in-flight processes and remote switches. Only after ruling out an active owner, preserve a copy of the state and move the stale lock aside. Compare `local` and `status`. The local reporting state means the acknowledgement is uncertain. Allow the 15-minute receipt period to expire if a confirmed command was interrupted.
- Resolve the cause and use `retry PLAN TARGET` for a failed or offline target, then `run`. Completed targets are checked again. An installed, healthy exact match can be acknowledged without another restart. If a partial plan expires after the app switched, retain the journal and the same artifacts and configuration, extend `expires` and offer again. Explicitly approve this recovery.
- On a failed migration, unhealthy service, lost key or changed inventory, hold the timer. Fence writers. Preserve both generations and unknown files. Follow the [restore guide](../SELFHOST.md) on a separate host with matching keys and independent media copies. Verify playback and inventory before routing traffic. Never downgrade a migrated database or automatically roll it back.

Before enabling automation rehearse with disposable native and Compose services. Check no change with an active session, competing operation, damaged package or incompatible schema. Interrupt a switch, disconnect one worker, resume and confirm that healthy services keep their processes. Check both container mounts and native overrides, a sentinel file and playback after recovery. The isolated `node --test deploy/install.test.mjs deploy/update.test.mjs` fixtures simulate the service commands. They cannot establish that a site's adapters, host permissions or real service restarts work.
