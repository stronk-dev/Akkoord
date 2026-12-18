# Akkoord at scale: storage, federation and plans

How Akkoord behaves as the number of bands and the amount of media grow, where the bytes
go, how servers could talk to each other, and how plans limit what a band may do. Read with
DESIGN §6 (accounts, admin tooling), §9 (recordings), §9b (media), BANDS.md and
SESSION_PHOTOS.md §8. Decisions are in §7.

---

## 0. Summary

1. **Storage is the only thing that really grows.** Text (songs, revisions, messages,
   planner) stays in megabytes per band. Recordings and video can add roughly 20 GB a year
   (phone recordings) to a few hundred GB a year (recorder WAVs plus filmed nights) per
   active band.
2. **SQLite is not the bottleneck.** The limits that bite first are disk, media restore time,
   ffmpeg CPU for video and CDN terms for video traffic.
3. **Storage:** recording originals go through one storage interface with local, S3 and
   private storage worker placement (DESIGN §9). Photos and videos are stored locally.
4. **Federation is not needed to scale.** Data is already per band; a single server plus
   object storage carries many bands. Server-to-server links are a social choice, and only
   the F0 node identity is built (FEDERATION.md).
5. **Plans are limits, not payments.** The admin assigns each band a plan with limits and
   capabilities. Akkoord has no billing code.
6. **The band export** is the piece every path needs: data portability, leaving a server,
   and (once import exists) moving a band.

---

## 1. Growth stages: when is one server not enough?

### 1.2 The limits, one by one

**SQLite (database, not media).**
- `internal/db/db.go` runs SQLite in WAL mode (`synchronous=NORMAL`, `busy_timeout=5000`):
  readers and the single writer do not block each other. WAL does not work over a network
  filesystem, so **the database stays on local disk**, even when media lives elsewhere.
- The database holds text, metadata and small blobs (avatars, logos); audio and video never
  go into it, so its size is not a concern.
- A band app writes little: saves, chat, debounced settings, upload chunks and job state.
  Keep transactions short and avoid paths that turn reads into writes.
- What would force a change is not size but several processes needing to write. The answer
  is sharding by band (TOPOLOGY §6), not Postgres, which would break the single-binary,
  pure-Go, no-external-service shape.

**Backup and restore.**
- Litestream covers the database; restore takes minutes.
- Media is backed up separately (rsync, or the configured storage placement). Nightly
  incremental copies stay cheap, but a full restore of many terabytes takes hours to days.
  Rule of thumb: **one disk plus rsync for a few TB; replicated storage above that.**

**ffmpeg CPU.**
- Audio work (probe, peaks, Opus proxy) runs far faster than real time.
- Video encodes are expensive (about real time on a small server) and bunch up after
  weekends. The persisted job queue runs audio before video with per-band fairness
  (TOPOLOGY §4.2), so one band's long video does not delay everyone's audio.

**Bandwidth and the CDN.**
- Cloudflare's terms allow it to limit non-Enterprise zones that serve mostly video or other
  large files through the proxy. Request bodies are capped at 100 MB on Free/Pro, which the
  chunked upload handles.
- A server that hosts many filming bands should serve media from the separate media origin
  (`-media-url`, signed short-lived links, DESIGN §9b) that bypasses the CDN.

### 1.3 Stages

| Stage | Bands | What holds | What breaks first |
|---|---|---|---|
| **S0: one band and friends** | up to ~20 | One server, local disk or NAS, Litestream + rsync | Nothing; the disk fills slowly |
| **S1: a small hosted service** | ~20–200 | One app server, SQLite | Single-disk media and restore time; video CDN terms; weekend encode backlog |
| **S2: many bands** | ~200+ | One app server per shard of bands | Operator time and blast radius more than any machine |
| **S3: other operators** | any | Each server is S0 or S1 | Cross-server features: spaces, directory, people in bands on two servers |

Sharding one operator's bands (S2) and connecting independent servers (S3) both need
cross-band features that work across nodes; TOPOLOGY §6 prepares the first.

### 1.4 Live stream and API load

`test/load` is a repeatable load test for one disposable server: synthetic bands, a live
stream per member device, an API mix per member (song list and reads, song saves, chat,
presence, small recording uploads, about one call per member every three seconds), a
probe that times SQLite's write lock, a burst of relayed events and a restart. It runs the
server as its own child process on a fresh database (`go run ./test/load`; `make
load-remote LOAD=-bands,250` on the disposable test runner), or against a disposable
server with `-url` and `-db`. Never against a server people use.

Measured 18 Dec 2026 on the test runner: the server limited to two cores
(`GOMAXPROCS=2`), the load generator beside it, three cores and 6 GiB for both. "Before"
is the server as it was (one hub map under one lock, a fixed 400-stream cap, a fixed 3 s
reconnect delay); "cap lifted" is the same code with the cap raised for comparison;
"after" is the band-indexed hub with spread reconnects (CHANGELOG, live hub).

| 100 bands × 6 members × 4 devices (2400 streams) | Before | Cap lifted | After |
|---|---|---|---|
| Streams connected | 400 (11 970 refusals) | 2400 in 10.0 s | 2400 in 9.8 s |
| Server memory per stream | | 44.5 KiB, 2 goroutines | 45.6 KiB, 2 goroutines |
| CPU per relayed event (POST and fan-out to a band of 24) | 191 µs (400 streams) | 277 µs | 263 µs |
| Band hears the event, p95 | 0.2 ms | 0.3 ms | 0.3 ms |
| SQLite writer wait p95 / max | 1.1 / 33 ms | 1.1 / 18 ms | 1.1 / 34 ms |
| API p95: song list, save, chat post, upload | 6.6, 9.6, 15, 22 ms | 7.3, 8.9, 19, 25 ms | 7.7, 8.6, 17, 20 ms |
| Restart: all streams back | 2000 never | 13.9 s | 9.9 s |
| Restart: busiest second, other requests p95 | 237/s | 384/s, `/api/me` 338 ms | 325/s, `/api/me` 1.3 ms |

| 250 bands × 6 members × 4 devices (6000 streams) | Cap lifted | After |
|---|---|---|
| Streams connected | 6000 in 36 s | 6000 in 32 s |
| API p95: song list, save, chat post, upload | 1.3 s, 5.9 s, 8.1 s, 11 s | 1.1 s, 4.7 s, 7.2 s, 26 s |
| Failed saves and posts (500, SQLite busy after 5 s) | 37 of 549, 32 of 424 | 32 of 1515, 49 of 1227 |
| SQLite writer wait p95 / max | 2.7 / 2.7 s | 1.2 / 2.3 s |
| Restart: all back, busiest second, `/api/me` p95 | killed for memory (below) | 25.9 s, 274/s, 1.1 ms |

Where it bends:

- **API work, not streams.** Between 600 members (about 200 calls a second; every p95
  under 30 ms) and 1500 members (about 500 a second) the two cores are saturated (3 to
  7 ms of CPU per call, mostly authentication and SQLite) and writes queue for the write
  lock: p95 waits above a second, and some saves and chat posts fail with 500 when the
  5-second busy timeout runs out (they fail; nothing is overwritten). That is the S1 limit
  of §1.3 on a small machine; more cores, then sharding by band, move it.
- **A stream costs about 45 KiB and two goroutines.** 5000 streams, the default
  `-live-max`, are about 225 MB. Delivering an event to a band takes well under a
  millisecond at 6000 streams; the old scan over every stream cost about 15 µs more per
  event at 2400 streams, small next to the request that publishes it, but it held the
  only lock while it ran. The index matters for larger servers and for lock contention.
- **Reconnects are the storm.** A stream connect authenticates against SQLite, so two
  cores take about 250 to 400 connects a second. With one fixed delay every page comes
  back in the same second after a restart and other requests wait (`/api/me` p95 338 ms
  at 2400 streams). Spread delays (2 to 10 s, and 4 ms per open stream above that,
  renewed with every heartbeat) keep the busiest second near 250 and other requests at
  about a millisecond.
- **Open question.** Two of five 6000-stream runs (one per server version) and the
  before-run's restart were killed by the runner's 6 GiB memory cap, while a watched run
  showed both Go processes under 0.5 GiB each. The runner's memory also holds its
  temporary disk (build cache, database), so this is not attributed to the server; a
  run on a machine with separate memory for the server would settle it.

---

## 2. Storage at scale

### 2.1 One interface, three backends

Recording originals and Partijen go through `internal/recstore`. A server default
(`server_settings.recording_storage`) and per-band overrides (`recording_policies`: `local`,
`local+s3`, `s3`, `s3+local`) decide placement; `recording_copies` tracks each object, its
digest and verification. Targets:

| Backend | Use | Notes |
|---|---|---|
| `local` | Default, self-hosters, a NAS mount | The database stays on local disk regardless. |
| S3 | One operator-configured private bucket (`-s3-endpoint`, `-s3-bucket`, `-s3-region`) | Garage, Hetzner, B2, R2 and similar. Media is always served **through Akkoord** after the visibility check. |
| Machine with Opnames bewaren | An operator-owned disk host (deploy/machine/README.md) | The machine initiates mutual TLS to the private machine listener; optional encryption at rest (TOPOLOGY §11, decision 7). |

Derived files (proxies, peaks, renders) stay on local disk as a cache and are rebuilt when
missing. Players stream the proxy, so remote storage is touched mainly on upload, original
download, re-render and export. Photos and videos (`media/`) use local storage only.

Rule 5: the code must keep working with `local` only. Any third-party storage is the
operator's choice and must be named to the bands.

### 2.4 Cold storage for archived nights

Not built (decision in §7: no cold tier for now). The manual archive exists (migration 0027,
`archived_nights`): archiving a night hides its takes from song timelines except reference
and favourite takes, *Terughalen* undoes it, and nothing is deleted. If a cold tier is ever
added, it is driven by that archive state with an app-level copy-verify-delete job (not
bucket lifecycle rules), keeps the listening copy hot so the night still plays, and keeps
the cold copy in the backup.

---

## 3. Federation

Only the F0 core is built: an Ed25519 node key, RFC 9421 signatures and
`/.well-known/akkoord` (`internal/fed`). Federation is off. FEDERATION.md and
docs/federation/CONTRACT.md hold the plan and the implemented contract; TOPOLOGY §7 explains
how the same primitives serve runners and cells.

What may cross servers follows the hard rules: lyrics never (a remote server only receives
scat rendered by the owning server), only published takes, streamed with a membership check
on every request and never mirrored, and *Kopie nemen* of a song text only as an explicit
transfer the owning band allowed.

### 3.3 Protocol

A small signed Akkoord-to-Akkoord protocol, not ActivityPub or Matrix: both copy private
content onto every participating server.
- **Server identity:** a domain plus an Ed25519 key published at `/.well-known/akkoord`,
  with key rotation.
- **Requests:** JSON over HTTPS, signed with RFC 9421 HTTP Message Signatures (stdlib
  `crypto/ed25519`). Each carries the acting person as `{server, account-handle}`.
- **A space lives on one server.** Other servers do not replicate it; they call it on behalf
  of their members. The host checks that the calling server's band is in the space and
  trusts a server only about its own users.
- **Live:** the host pushes a content-free "changed" ping (`{space, path}`); member servers
  fan it out to their tabs, which then fetch, as the live channel does today.

### 3.4 Identity across servers

- Passkeys are bound to one domain (RP ID), so the model is **one account per server**, with
  a home server per person. For spaces, the home server acts for its members; no
  cross-server login is needed.
- A remote server's assertion never creates a member in a local band by itself; the band
  still approves joins, so a malicious server can vouch only for its own accounts.
- **Bands, not accounts, move:** export on server A, import on server B, a signed
  "verhuisd naar B" tombstone on A that redirects old links. Recovery-phrase and password
  hashes move with the accounts; passkeys must be enrolled again. Share codes (rule 6) are
  self-contained and unaffected. Import is not built.

---

## 4. Charging money

Akkoord does not charge money. There is no billing, payment provider or price in the code;
plans are limits the server admin sets.

### 4.3 What a plan needs in the data model

Built (migrations 0031 and 0075, `internal/store/admin.go`, `capabilities.go`):
- `plans(key, label, max_members, storage_mb, media_mb, may_invite, may_public, max_file_mb,
  parts, video, alignment, live, rev)`. 0 means no limit; `parts` is `auto`, `request` or
  `off`. `basis` is the default plan and cannot be deleted; a plan in use cannot be deleted.
- Each band has one `workspaces.plan`, an allowlist flag (`allowed`) and per-band capability
  overrides (`cap_overrides`). The `band_features` view resolves the effective capabilities
  (Partijen, video, alignment, live) used by the server, the local runner and the capacity
  planner.
- Every plan or override change is an append-only `capability_revisions` row with a base
  revision; a stale base is rejected.
- **Effective limits come from one place** (`BandLimits`, `UploadQuota`, `MaxFile`) and are
  checked at upload start (413 over quota), at the real size, at invite creation and at job
  time. Plan limits and operator flags (`-media-band-quota`, `-media-max-file`) combine as
  the smaller positive value. A failed read is an error, never an exemption.
- **Band status** is one state with a reason: `active`, `grace` (works, the band is told) or
  `readonly` (the whole band is read-only), with reason `admin` or `plan`. Only the admin
  sets it. Nothing is deleted by any limit or status; reading, playing and export keep
  working in a read-only band.

### 4.4 Exports (needed whatever is chosen)

Built: **Band → Exporteren** (`GET /api/band/export`, lid only) and **Mijn gegevens
downloaden** (`GET /api/account/export`), both streamed as zip files without a temp file
(`internal/server/export.go`). The band zip holds `index.json` (`format:
"akkoord-band-export"`, `version: 1`), every song as plain text with all revisions, setlists,
the planner and played log, the members list, recording originals shared with the band
(never a private round), shared photo and video originals and the accepted Bandafspraken.
DESIGN §6 lists the contents. Both are reads, so they work in a read-only band. The same
format is meant as the **import** for moving a band (§3.4); import is not built.

### 4.6 Rule 5 and payment

Payment is not part of the product, and AGENTS.md rule 5 has no billing exception: the server
calls no payment provider. Any future payment flow would need its own rule 5 decision and,
as designed here, would be off unless the admin configures it, reached only by an explicit
redirect, would send a provider only a random reference, plan, period and amount (never names,
ids or band content), load no provider scripts on Akkoord pages, store no email or card data,
and never limit a band because a provider is unreachable.

Third-party object storage is covered by the operator-storage part of rule 5 (TOPOLOGY §11).

---

## 5. Path

| Stage | Trigger | Built or to build |
|---|---|---|
| **Now** | — | Built: plans and capabilities as limits, per-band upload quotas, band and personal export, the recording storage interface with local, S3 and storage-worker placement, the persisted job queue with per-band fairness, F0 node identity, local cells (TOPOLOGY §6.3). |
| **Next** | media beyond a few TB, a busy filming band, a weekend encode backlog | Media origin on (`-media-url`); band import and the *verhuisd* tombstone; remote runners (TOPOLOGY §4.3) after the rule 5 decision. |
| **Later** | a scene wants its own server connected to ours, or one server becomes too heavy to operate | Server-to-server spaces and directory (§3.3) with a peer allowlist; cells (TOPOLOGY §6). |
| **Not planned** | | ActivityPub or Matrix for private band data; Postgres. |

---

## 7. Decisions

- **Audience:** our circle plus the bands it invites. Bands without a contact apply through
  the admin-approved *Band aanvragen* (DESIGN §6.4).
- **Plans:** limits and capabilities assigned by the admin; no payment flow is built.
- **A band whose plan has run out** (status reason `plan`, set by the admin): after a grace
  period the whole band becomes read-only until the admin lifts it. Nothing is deleted, and
  export keeps working.
- **Cold storage:** none for now. Everything stays on the main storage; add disk when needed.
- **Still open:** connecting servers, to decide when a real case asks for it.
