# Which service needs attention?

Run Akkoord by itself first. Choose [Partijen](stems/README.md) for audio separation and [managed storage](storage/README.md) for a second durable copy. Either works independently. A mirror follows deletions, so keep an independent backup of the database, recording files, media and recovery keys.

| Installation | Required services | What changes |
|---|---|---|
| Local recordings | Akkoord | The app owns the database and local files. Recording and playback work without a GPU, network disk or provider. Optional ffmpeg jobs also run here. |
| CPU or GPU separation | Akkoord and Partijen on the same host | The worker needs model files and temporary space. A GPU is optional. Enabling can queue historical audio including private rounds. |
| Mirrored recordings | Akkoord and one storage host | The worker verifies its mounts and initiates a connection to the app. A local mirror remains the first read. Partijen is optional. |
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

1. **App.** Check the app health probe and sign in. Open a known accessible recording and seek. Check the effective server default and band overrides in Beheer. A healthy app can still have pending transfers or an idle compute service.
2. **Processing.** Run `make stems` on the management machine. Check installed release, intended enable or pause state, listener and registration, provider, scope, model readiness and available space. The app expires the reported status after 90 seconds. Compare the eligible backlog with leased and failed work in Verwerking. No pending eligible work is a normal idle state. If registration is stale, check the service and loopback access before retrying a job. Verify with a playable result from an eligible test recording.
3. **Storage.** Run `make storage`. Compare the worker fingerprint over SSH with Beheer → Server → Opslag, check both expiry dates and confirm the intended disks. A heartbeat less than 16 seconds old can still report an unhealthy mount. Wait for fresh inventory before deletion. Compare verified originals and Partijen with pending copies. Recheck discrepancies at idle. Preserve unknown files. A metadata audit cannot establish content integrity.
4. **Recovery.** On restart, check registration and inventory again in either boot order. During an outage keep available local audio playable. Treat an unavailable disk as unavailable, never as evidence of deletion. Before detaching storage, return every affected policy to local, wait for verified copies and check playback. Pause compute separately if required. Test independent recovery on disposable services before considering any sole-copy move.

## Deploy and retry

Use `make stems ACTION=plan` or `make storage ACTION=plan` before first setup. Review scope and capacity before explicitly enabling either role. Routine `make deploy` updates the app first and follows existing managed installations. An intentionally paused worker should stay paused.

| Observed outcome | Operator action |
|---|---|
| App probe fails | Inspect app startup and migrations first. Verify schema compatibility before rolling back a binary. |
| App succeeds, processing update fails | The app has already changed. Storage follow may have been skipped. Inspect `make stems`, retry `make stems ACTION=update` after fixing the cause, then check storage separately. |
| Storage follow warns or was disabled | The deploy can still finish. Check `make storage` and use `make storage ACTION=upgrade` when appropriate. For certificate maintenance alone use `make storage ACTION=renew`. A due rotation can restart the app. |
| No frequent deploys | Arrange renewal checks on a trusted management host. No automatic schedule is installed. Disabling storage follow also disables renewal through deploy. |

For a future combined admin view, route an alert to the responsible role and its filtered jobs. Show last successful contact separately from current intent, observed health, version, capabilities, effective policy and next action. Label missing evidence as unknown. Keep policy edits in their existing owner and SSH operations outside the web app.
