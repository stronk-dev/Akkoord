# Which service needs attention?

Run Akkoord by itself first. Choose [Partijen](stems/README.md) for audio separation and [managed storage](storage/README.md) for a second durable copy. Either works independently. A mirror follows deletions, so keep an independent backup of the database, recording files, media and recovery keys.

| Installation | Required services | What changes |
|---|---|---|
| Local recordings | Akkoord | The app owns the database and local files. Recording and playback work without a GPU, network disk or provider. Optional ffmpeg jobs also run here. |
| CPU or GPU separation, waveform and listening copy | Akkoord and the processing worker on the same host | The worker needs model files and temporary space. A GPU is optional. Enabling can queue historical audio including private rounds. |
| Mirrored recordings | Akkoord and one storage host | The worker verifies its mounts and initiates a connection to the app. A local mirror remains the first read. Partijen is optional. With `ACTION=catalogue-setup` the same worker can also build and serve the catalogue index. |
| App, separate GPU host and separate disk host | Future design only | The current Partijen listener is local. Moving the app alone breaks this arrangement. Keep compute together with the app until a separately reviewed transport, job isolation, cutover and rollback exist. |

## Connections

```text
Maintenance
    Management machine ── SSH ──► App host       Akkoord and managed Partijen
                       └─ SSH ──► Storage host   Managed storage

Runtime
    Signed-in client ──► Akkoord ◄── loopback, bearer credential ── Partijen
                                 ◄── private mutual TLS ───────── Storage
```

Arrows show who opens a connection. Data travels both ways. Keep SSH credentials on the management machine. The two workers need no direct connection. Do not expose a worker listener through the public reverse proxy.

The app checks membership and recording visibility, selects eligible work, leases a specific generation and supplies its input. Processing needs temporary plaintext. The app validates results, commits the active set and decides which objects to place or retire. A revoked or obsolete attempt must never become the current mix. The storage worker receives opaque object names. It has no band policy, processing credentials or database. The app selects encryption before pairing. With encryption off the storage operator can read copied audio.

## Diagnose in order

Open **Beheer → Overzicht**. Follow **Partijen** or **Opslagwerker** to the corresponding card on **Server**. Each card links to its own job queue. Check the last contact and release before deciding whether to retry. An older worker can omit a release or model status. Host commands in the cards are for the management machine.

1. **App.** Check the app health probe and sign in. Open a known accessible recording and seek. Check the effective server default and band overrides in Beheer. A healthy app can still have pending transfers or an idle compute service.
2. **Processing.** Run `make stems` on the management machine. Check installed release, intended enable or pause state, listener and registration, provider, scope, model readiness and available space. The app expires the reported status after 90 seconds. Compare the eligible backlog with leased and failed work in Verwerking. No pending eligible work is a normal idle state. If registration is stale, check the service and loopback access before retrying a job. Verify with a playable result from an eligible test recording.
3. **Storage.** Run `make storage`. Compare the worker fingerprint over SSH with Beheer → Server → Opslag, check both expiry dates and confirm the intended disks. A heartbeat less than 16 seconds old can still report an unhealthy mount. Wait for fresh inventory before deletion. Compare verified originals and Partijen with pending copies. Recheck discrepancies at idle. Preserve unknown files. A metadata audit cannot establish content integrity.
4. **Recovery.** On restart, check registration and inventory again in either boot order. During an outage keep available local audio playable. Treat an unavailable disk as unavailable, never as evidence of deletion. Before detaching storage, return every affected policy to local, wait for verified copies and check playback. Pause compute separately if required. Test independent recovery on disposable services before considering any sole-copy move.

## Deploy and retry

Use `make stems ACTION=plan` or `make storage ACTION=plan` before first setup. Review scope and capacity before explicitly enabling either role. Routine deployment follows existing managed installations only. Keep the same checkout and deployment settings for a retry.

| Command on the management machine | Effect |
|---|---|
| `make deploy-plan` | Build candidates and inspect the app, compute and storage over SSH. Show planned changes, restarts, certificate renewal and skips. The compute comparison uses disposable staging. No services, configuration, model caches or recordings change. |
| `make deploy` | Check and update the app, then check each managed worker independently. A failed role makes the command exit nonzero. Previously successful roles stay installed. |
| `make deploy-plan DEPLOY_ROLES=compute,storage` | Preview a subset against the running app. A worker-only retry requires a matching protocol reported by the running app's `-worker-protocols` flag. For older apps, use a full deploy first. |
| `make deploy DEPLOY_ROLES=app` | Update the app alone. Recheck worker compatibility and registration afterwards. |
| `make deploy DEPLOY_ROLES=compute` | Retry just the managed Partijen update with the installed provider, workspace and pause state. |
| `make deploy DEPLOY_ROLES=storage` | Retry just managed storage. This can also restart the app for certificate renewal. No pairing or change of storage policy. |

The preview compares candidates with installed files. It cannot guarantee that migrations, dependency downloads, registration or service startup will succeed. Only the actual app update rehearses migrations on a private copy. Compare logs for all selected roles before retrying. The app can be healthy while either worker is unavailable.

An identical, healthy app stays running. An app restart alone does not require worker restarts. A worker can report an older release when its executable, dependencies and service settings still match. An active worker must register again after an app restart. Paused workers stay paused. Disabled or revoked storage, unconfigured storage, `STORAGE_FOLLOW=no` or an absent managed Partijen installation are reported as skips. A worker-only retry respects those settings.

| Observed outcome | Operator action |
|---|---|
| App update or probe fails | Worker updates are skipped. Inspect startup and migrations on the host. Fix the cause and retry the full deployment. The on-disk binary might have changed even if the new process failed to start. |
| Compute update fails | Storage is still checked. Inspect `make stems` and the worker journal. Check disk, runtime, models, provider and listener before retrying compute. An enabled but stopped worker requires investigation and explicit resume. |
| Storage host unreachable or unhealthy | Inspect `make storage` and both services. Check SSH access, mounts, trust and registration. Retry storage after correcting the cause. The app stays deployed. |
| No frequent deploys | Arrange `make storage ACTION=renew` on a trusted management host. No automatic schedule is installed. Disabling storage follow also disables renewal through deploy. |

### Rollback and removal

* **App.** A binary rollback is unsafe if the previous release cannot read the migrated schema or stored objects. Prefer a forward fix. Before deploying a compatible earlier checkout, confirm its schema support, worker contracts and tested backup recovery. Never undo migrations by removing migration records. Recovery from an incompatible schema requires a coordinated restore and reconciliation of newer writes.
* **Compute.** Check the previous release with `make stems`. Use `make stems ACTION=rollback` only with a compatible app. It restores the previous provider and preserves workspace scope. `ACTION=cleanup` keeps the current and previous releases. `ACTION=uninstall` removes the worker and scratch, retaining the model cache. Recordings and published parts remain under app control.
* **Storage.** Verify local copies before detaching. `make storage ACTION=rollback` swaps the previous binary and service template together, retaining the current trust relationship. `ACTION=uninstall` keeps stored recordings and identity material. Never remove files manually to resolve an inventory discrepancy.

After a failed switch, inspect the actual state on both hosts before retrying. Restoration is best effort when a management connection breaks. Verify playback and fresh registration after recovery. Run `make test-roles` for the isolated deployment fixtures. The per-worker lifecycle fixtures cover installation, rollback, cleanup and removal.
