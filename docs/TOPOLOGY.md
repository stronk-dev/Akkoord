# Akkoord topology: hosted, self-hosted, runners and scale-out

How one binary serves an official instance and self-hosted ones, how heavy work and storage
can move off the app server, and how the app would scale beyond one node. Read with SCALE.md
(growth stages, storage, plans, decisions §7), §12 (federation),
DESIGN §9 (recordings, ffmpeg) and §9b (media), BANDS.md §5 (what spans bands). Decisions
are in §11.

---

## 0. Summary

1. **The unit of tenancy is the band** (`workspace`): the unit of privacy, quota, plan,
   export and moving. Accounts and the scene (pleinen, prikbord, invallers, gesprekken)
   belong to a **server**.
2. **One binary, several shapes:** official, self-hosted, and hybrids where one side uses
   the other's runners or storage. Bands move between shapes by export → import →
   tombstone; export exists, import does not.
3. **Runners:** the only heavy work is ffmpeg and Partijen. A persisted job table with a
   `Runner` interface and a local runner is built. Remote runners pull leased jobs over HTTPS
   with a job token scoped to one job's inputs.
4. **A runner never sees more than its job:** no job carries song text, and everything works
   with no runner at all (rule 5).
5. **Storage:** recording originals have local, S3 and private storage-worker placement by
   policy (§11 decision 7).
6. **Scale-out:** one node now, with cells sharded by band prepared (§6.3).
7. **Runners, cells and federation share primitives** (node key, RFC 9421 signatures,
   enrolment, `/.well-known/akkoord`, export/import); build them once.

---

## 3. Deployment shapes and tenancy

**Band = tenant; server = scene and identity domain.** On a self-hosted instance for a single
band the two coincide.

| Shape | Who runs it | Plans | Depends on the official server |
|---|---|---|---|
| **A. Official** | the project | limits set by the admin | — |
| **B. Self-hosted** (a band, rehearsal complex, school) | them | off (all unlimited) | **nothing** (rule 5); `deploy/docker`, `deploy/deploy.sh`, versioned releases |
| **C. Hybrid** | either | per service | only for the service used: runners, storage, off-site backup; each optional |

Moving a band: **export** (built, `internal/server/export.go`) → **import** (not built) on the
target → signed *Verhuisd naar* tombstone on the source. Password and recovery hashes move;
passkeys are enrolled again (other RP ID). One versioned export format (`version: 1`) serves
as import, backup, move and data-portability answer; it needs a round-trip e2e when import
lands.

---

## 4. Remote workers and self-hosted runners

Job kinds: `probe`, `peaks`, `proxy`, renders (`short`, `chapter`, `publish`), video
(`mprep`, `mstream`), Partijen (`parts`) and alignment. Video and Partijen are the reasons for
remote runners; audio proxies can stay local.

### 4.1 Video on a processing machine

Grant the machine `job:mstream` under Beheer → Machines. `mclean` and `probe` always stay on
the app. `-devices cpu` forces software processing. The default `auto` checks selected NVIDIA
cards when `nvidia-smi` is available. `-devices cuda` or a comma-separated index list selects
the GPUs shared with Partijen. Video can still use a checked, idle CPU. `-slots video=1`
is the default, with at most one Akkoord encode on each GPU and one on the CPU. Set it
to zero to disable playback copies on this worker.

At startup the machine runs a short encode, decode and resize on each available encoder.
An occupied or untestable GPU stays out until the machine restarts. The worker samples load
before claiming, after downloading and between copies. Both video engines must be below
60%, with at least 512 MiB of free GPU memory. `-nvenc-sessions` (1–64, default 1) caps
the reported session count including other programs. Missing GPU readings rule out that
device. Software encoding on Linux requires CPU use below 50% and 1 GiB available memory.
A failed GPU attempt blocks the device for a minute and gives the worker's CPU one chance
to make that copy. If neither is free the worker declines or yields. The app can take over
after the configured `auto` delay. With `worker` placement the job waits for a machine.

Before increasing the session budget, check the installed driver and card on an isolated
worker. Confirm the session counter tracks another encoder, then saturate the budget and
verify software fallback or yielding. Compare the two sizes on SDR and HDR clips including
portrait footage, watching for colour shifts, motion artefacts and audio sync. Beheer →
Machines → Details reports which startup checks passed, and *Gereedheid voor GPU-werk*
shows what the machine measured in the last 30 seconds: the driver and the CUDA it
supports, per card the NVENC sessions in use against `-nvenc-sessions`, and why video or
Partijen would wait now (the same thresholds as above). Status: built; the real-clip
comparison, the session counter against another encoder and the load veto are a field
check on the operator's GPU host.

### 4.2 Step 1: a persisted job table with a Runner interface (no network)

Built: `internal/store/jobs.go` (migration 0060) and `internal/server/jobrunner.go`. The local
runner (`store.LocalRunner`) claims jobs through SQLite leases with one slot; startup scans
(`UnderivedRecordings`, `deriveMedia`) fill gaps. DESIGN §9 has the deployed contract.

- **Claim:** one write transaction picks the next job by priority and per-band fairness and
  sets the lease, runner and attempt. SQLite's single writer makes this safe without
  `SKIP LOCKED`.
- **Idempotency:** a job is keyed by subject, kind and input (hash, revision, spec); retries
  reuse the row, with backoff.
- **Fairness:** per-band round robin and audio before video.
- **Commit with fencing:** outputs are moved into place and derived columns written in one
  transaction that checks the subject's revision and the job's attempt, so a late result of
  an earlier attempt is dropped.
- **Specs carry numbers** (spans, gains, sizes), never song text; names are re-attached on
  commit.
- Progress goes over the live channel.

### 4.3 Step 2: the remote runner protocol

Pull-based, over HTTPS to the server; the runner needs no inbound port. Linked machines already use a
subset of it over the machine link (`-machines-listen`, mutual TLS, `/m/v1/jobs/`,
`internal/procworker`: claim, source, heartbeat, yield, complete, fail; STEMS.md, DESIGN §9). Remote server,
band and personal runners (T2/T3) are not built.

| Step | Request | Notes |
|---|---|---|
| Register | `POST /api/runner/register {token, pubkey, name, kinds, proto, slots}` | Single-use token from /beheer or Bandinstellingen, short expiry, consumed with the proof of key. |
| Authenticate | every request signed with the runner's Ed25519 key (RFC 9421, `internal/fed`) | No bearer in logs; the key never leaves the runner. |
| Claim | `POST /api/runner/claim` long-poll → 204 or `{job, job_token, inputs, spec, lease_until}` | Filtered by the runner's scope (§4.4) and protocol version. |
| Fetch input | `GET /api/runner/jobs/{id}/in/{name}` with `Authorization: Job <token>`, Range | Token bound to job, attempt, runner and lease; valid only for that job's inputs. |
| Heartbeat | `POST …/lease {progress}` | 410 when cancelled (subject deleted, unshared, band paused); a missed lease requeues. |
| Upload output | `PUT …/out/{name}?offset=` | The chunked upload protocol, size caps per kind. |
| Complete / fail | `POST …/done {attempt, outputs[{name,sha256,size}]}`, `POST …/fail` | Idempotent per attempt; the server verifies hashes and sniffs types, then commits (§4.2). After `max_attempts` the local runner or the browser path takes over. |

- **Inputs are blobs, never paths.** No shared filesystem.
- **Server-side output checks:** type sniffing, duration within tolerance of the source,
  consistent peaks, size caps.
- **Cancellation** is checked against live job state on every input request, not only the
  token signature.
- An older runner below `min_proto` gets no jobs.

### 4.4 Who may run what (scopes)

| Runner | Registered by | Gets jobs of | Default |
|---|---|---|---|
| **Local** (in-process) | — | everything | on when ffmpeg is present |
| **Server runner** | the server admin (/beheer) | every band | off |
| **Band runner** | a lid, in Bandinstellingen | that band only | off; listed to the band with its owner |
| **Personal runner** | a person | only items they uploaded | off |

- **Private rounds** may be processed by a band runner of that band (§11 decision 6).
  Processing is not access: the UI never shows the round to other members.
- **Lyrics (rule 1):** no job spec contains song text, chapter titles, markers or take names.
- **Least data:** a job token opens only that job's inputs for the lease's lifetime; outputs
  land in the job's own namespace and the server moves them.
- **Provenance:** each recording's *Bewerkingen* says where each job ran, so processing is
  auditable. A band can switch band runners off.

### 4.6 Offline and rule 5

- No runner registered, all runners offline, or no ffmpeg: the local runner works when
  ffmpeg is present; otherwise the browser path (decode, peaks, WAV export, posters) is the
  fallback (DESIGN §9).
- A job whose runner vanishes is requeued; after `max_attempts` it falls back to the local
  runner.
- **Runners call in; the server calls nothing.** Remote runners need their own rule 5 decision
  before T2 (§11 decision 9).

---

## 5. Storage nodes

Recording originals use `internal/recstore` with local storage, one operator-configured S3
target, a linked machine with the duty Opnames bewaren (deploy/machine/README.md), or that machine and S3
together, chosen per band (M65, DESIGN §9 *Two stores at once*); placement policy, read-back
verification, per-band overrides and retirement are in DESIGN §9. Photo and video originals follow the
same placement (DESIGN §9b); their derived files stay local as a cache. `-media-url` serves media from a separate
origin with HMAC-signed short-lived links after the visibility check. Band-owned storage
behind an official instance is not built.

---

## 6. Horizontal scaling of the app itself

One node until a real trigger. The prepared target is **cells sharded by band plus one global
node**: each cell is today's binary owning a set of bands (their SQLite, media, jobs, live
hub); the global node owns accounts, sessions, the scene, directory and the band→cell map; a
router sends `/api/b/{slug}/…` to the band's cell. One SQLite per band without cells gains
little, and Postgres would break the single-binary shape.

### 6.2 What is cross-band today, and where it would live under cells

| Feature | Under cells | Contract |
|---|---|---|
| Accounts, sessions, passkeys, recovery | global | The router validates the session (or signs a short-lived assertion the cell trusts). |
| Member rows | cell | Joins write the account (global) and member (cell), with retry. |
| Event staffing | host cell | `crew_jobs` owns `crew_helpers` and `crew_assets`. The signed-in applicant identity can come from another band. Recheck membership, restrictions and expiry at the host. A future remote cell needs explicit revocation and an account inbox query. |
| Reminder days | band cell | `reminder_days` claims a question for the entire band. Delivery uses the existing bell. |
| Bell across bands, Web Push | global fan-in | Cells push notice summaries (id, band, kind, path); visibility re-checked by the cell. |
| *Mijn agenda*, busy days across bands | global, from summaries | Cells publish busy rows only, no band content. |
| Practice tempo, personal collecties | global / fan-out | Tempo reads drills by shape and tempo from each cell. |
| Spaces between bands | host cell owns the space | Other cells call it (host-owned spaces, as in federation). |
| Pleinen, prikbord, invallers, gesprekken, blocks, reports | global | Band display data pushed from cells; invaller asks land in the band's cell. |
| Directory, public band pages, public agenda, share links | global index → cell | The router maps slug or token to band to cell. |
| Repertoire answers | cell-to-cell | Only inside an accepted space. |
| Band requests, admin log, plans, server settings, badges | global | Plan limits cached on cells. |
| Live channel | per cell + global | Band topics from the cell, account topics from global; broadcasts go to all nodes. |
| Search | cell | The account query combines results from its active memberships. Each band searches with its own member and tier. |
| Jobs and runners | per cell | Runners registered globally. |

**Ids:** band-scoped rows need no global uniqueness; anything that leaves a cell (notice ids,
space items, share tokens) must be namespaced `(cell, id)` or random.

### 6.3 Single-node implementation (decision 3)

Migration `0063_cells.sql` creates the global `cells` and `band_cells` directory. Every
existing workspace receives one row in the migration. An insert trigger assigns new bands in
the same transaction, including imports and CLI creation. The workspace primary key prevents
duplicate homes. Deleting a workspace removes its route. The schema accepts only `local`.
There is one database, one live hub and no network transport.

[The scope manifest](../internal/db/scopes_test.go) lists every application table.
`TestTableScopes` checks the migrated SQLite schema, excluding SQLite's own tables. Adding a
table requires a decision before merging.

- **Band.** `workspaces.id` is the root. A direct table has a required `workspace_id`
  referencing that root. A child such as `revisions` inherits the key via a required foreign
  key to a direct table. The test checks the path, including the target column. A storage
  cleanup tombstone can retain a required band ID after the workspace itself has been
  deleted. For `take_file_cleanup` this is historical provenance. A live reservation also
  points to its recording with ON DELETE SET NULL. A future band move must stop new installs,
  drain or disarm reservations, copy the active generations and verify them before cutover.
  Retired filenames stay with their source disk until resolved. Never replay a local unlink
  on a destination just because the band or recording number matches. Restore the database
  and disk from a consistent snapshot. Reconcile mismatched snapshots offline before starting
  maintenance. The host keeps unowned 0076 receipts in the global `take_file_unattributed`
  inventory for manual review only.
- **Global.** One shared service owns accounts, sessions, the scene, directory, cross-band
  relationships, admin state and delivery subscriptions. A global table can still have a
  workspace reference. A message's authoring workspace need not host the conversation. Mixed
  conversations and spaces stay global in this inventory until their rows can be split by
  owner. For now even personal voicing sheets have a required source workspace. Before moving
  a band, split account-owned sheets out to the global service.

### 6.4 Local calls and their future owners

[`cellBoundary`](../internal/store/cells.go) is the store interface. `localCells` uses the
same indexed SQLite queries and audience rules as before. A test substitutes a provider whose
members, calendar and notices are absent from the local database.

| Caller | Local implementation and contract for another cell |
|---|---|
| Band selector and account roster | `bands` and `accountMembers` return the active memberships of one account. Keep the global membership directory current through joins, removals, transfers and tier changes. |
| Agenda (planner) and invaller | `busyDays` returns a day part, automatic answer, timestamp for overrides, band identity (passed on only when the member shows that band, `busy_named`), badges and state for each linked member. Event kind is reduced to an answer inside the provider. No private event fields cross the boundary. `linkedBands` targets invalidations. `freeOn` gives only a boolean. |
| Mijn agenda | `bandAgenda` returns only the account's own authorised planner view. The global side merges confirmed scene attendance and picked invaller jobs. |
| Bell and push | `Notices` checks the audience in each membership. `AccountNotices` merges and deduplicates with global scene notices. `seenAccountNotices` updates read state and the conversation dots. Push reuses this same checked feed. Preserve these checks at the cell when introducing summary IDs. |
| Practice and directory | `otherDrills` returns the person's shape and tempo history without titles or song IDs. `directory` filters hidden bands, blocks and connection state before returning profiles. |
| Live delivery | [`liveFanout`](../internal/server/live.go) targets a band, allowed subset, member list, account or everyone. It also handles tier changes, hidden presence and revocation. Local SSE streams own socket lifetime and presence. A relay must propagate revocation immediately and resolve audience predicates inside the originating cell. Never broadcast private recording events for a receiver to filter. |

### 6.5 Routing and a second cell

The page path `/b/{slug}/…` leads to `/api/b/{slug}/…`. `SessionMemberBand` checks the
session, active membership and local assignment in the existing lookup, also for the
last-used band on unprefixed requests. A missing route cannot grant access.
`CellOf(ctx, workspaceID)` is the bare directory lookup for internal use. It conveys no
authorisation.

Before allowing a second home in `cells`, build and test these pieces together.

1. Keep immutable slug and share-token routing indexes globally. Validate the session there,
   resolve the correct cell, and re-check current access on that cell. Keep a missing or
   unauthorised band indistinguishable. Preserve the public scat-only rendering rules through
   the same router.
2. Namespace cross-cell IDs, authenticate service calls, deduplicate retries and invalidate
   stale sessions. Replace the remaining cross-database joins and foreign keys in §6.2 with
   owned records and revocable summaries. Use host ownership for spaces and keep global scene
   and direct conversations separate. A failed membership or visibility check must withhold
   the result.
3. Build band export/import with verified media and a rollback path. Fence writes and jobs,
   drain or transfer leases, validate the restored data and change the route atomically.
   Invalidate routing caches, reconnect live streams and retain the old copy through
   verification. Rehearse restore and rollback before opening a second cell for traffic.

---

## 7. Relation to federation

| Piece | Runners | Cells | Federation (§12.2) |
|---|---|---|---|
| Ed25519 node key + rotation | runner key | cell key | server key |
| RFC 9421 signed requests (`Sign`/`Verify`) | yes | yes | yes |
| Enrolment by a token from an authority | runner token | cell token | register admission |
| `/.well-known/akkoord` | — | yes | yes |
| Versioned protocol features | `proto` | yes | `protocol.features` |
| Band export/import + tombstone | — | band moves | band moves |
| Host-owned objects called on behalf of members | — | spaces across cells | cross-server spaces |

The F0 package (`internal/fed`) is this shared groundwork. Runners and cells trust one
authority (the server); federation trusts a list of registers and peers. A single-operator
cluster covers workers, storage and scale; only federation gives independent scenes their
own admin, rules and survival without the official server.

---

## 8. Plans and metering

Payment is not part of the product (SCALE §4). Plans are admin-set limits and capabilities
(SCALE §4.3): storage, members, file size, Partijen, video, alignment and live. Self-hosted
servers keep every feature (§11 decision 4). Per-band usage meters by place of work are not
built.

---

## 9. Phased path

| Phase | Build | Status |
|---|---|---|
| **T0** | Persisted `jobs` table, `Runner` interface, local runner, per-band fairness, fencing by attempt, /beheer queue view | Built |
| **T0** | Recording storage with local, S3 and linked-machine placement | Built (DESIGN §9) |
| **T0** | Table-scope test and local routing | Built (§6.3) |
| **T1** | F0 core: Ed25519 key, `Sign`/`Verify`, identity document | Built; enrolment open |
| **T1** | Band import + *Verhuisd naar* tombstone; round-trip e2e | Not built |
| **T2** | Remote runner protocol, server runners only | Covered by linked machines: processing duties over the machine link (mutual TLS, `/m/v1/jobs/`, DESIGN §9 *Machines*) |
| **T3** | Band and personal runners, scopes, *Bewerkingen* provenance, opt-outs | Not built |
| **Later** | Cells with a global node; band-owned storage | Not built |

---

## 11. Decisions (band leader, 16 Dec 2026)

1. **Direction: both.** Build the groundwork shared by a single-operator cluster and
   federation first (jobs and runners, node identity, band import); choose between them once
   runners are in use.
2. **Federation order: F0 now, F1/F2 later.** The F0 core (node key, RFC 9421 signatures,
   `.well-known`) is merged and used by runners first. F1 (register, peering) and F2
   (cross-server spaces) wait until after band runners (T3). This overrides "full
   cross-server spaces now" (§12.1).
3. **Scale-out: prepare cells now.** Split per-band and global data and keep a band-to-node
   map ahead of a trigger: the table-scope test, the global/cell boundary for the cross-band
   features of §6.2, and routing by band. One node runs everything until cells are switched
   on (§6.3).
4. **Self-hosted: free and complete.** Every feature stays in the self-hosted binary.
5. **Who registers runners:** the admin (server runners, all bands), a lid (band runners,
   their own band), anyone (personal runners, their own uploads).
6. **Private recordings on band runners: allowed.** Trust in the band's server is implicit
   and stated in the platform policy; a band runner is part of that trust and may process a
   member's not-yet-shared round. The UI still never shows the round to other members;
   processing is not access. Record which runner processed what (*Bewerkingen* provenance,
   §4.4).
7. **Storage: placement by rules.** A placement policy per server with per-band overrides
   names a primary (local disk, S3, later a band-owned target) and copies (for example local
   plus S3), with the invariant "never delete the last copy" and derived files as a cache.
   Processing placement (which runners may take a band's jobs) is the same kind of policy.
   Rules live in SQLite and are evaluated in-process.
8. **Transcription: not now.** If ever: own or official runners only, output private to the
   band, a suggestion that is never merged automatically.
9. **Rule 5 amendment for runners:** decide when T2 (remote runners) starts. Runners call in;
   no job spec carries song text; everything works without runners.

### Resulting order

Steps 1–4 now run on one node. Federation remains off by default.

1. T0: persisted `jobs` table, `Runner` interface, in-process local runner, per-band fairness.
2. F0 core (node key, signatures), reused for runner enrolment.
3. Cells groundwork: table-scope test (every table tagged *band* or *global*), the
   band-to-node map, the global/cell boundary for the §6.2 features; still one node.
4. Storage: the storage interface for recordings, then the placement policy with local and
   `s3` targets, copies and verification. On 17 Dec the operator approved a dedicated
   private storage worker as an alternative remote target; since 18 Dec it is a
   [linked machine](../deploy/machine/README.md) with the duty Opnames bewaren.
   Only the machine initiates the connection. Scope covers recording originals, Partijen, session media originals (M01) and,
   separately opted in on the worker host, the catalogue index (DESIGN §9).
   The operator selects placement in Akkoord for the server or band. It applies equally to
   private and shared rounds. Akkoord encrypts before sending by default and always checks
   playback permissions. Transport uses mutual TLS in either at-rest mode. This exception to
   rule 5 leaves T2 compute and band-owned storage undecided. Real pool failure drills and
   live placement changes need their own operator scope. A server-wide mirror can coexist
   with per-band overrides. A verified mirror alone does not establish independent recovery.
5. Band import + *Verhuisd naar* (moving bands between shapes and later between cells).
6. T2/T3: remote runners (server, band, personal), with the rule 5 decision.
7. F1/F2 after T3.

---

## 12. Federation

Federation between self-hosted servers is long-term work; only the F0 identity core is built (§7, §11 decision 2, DESIGN §7.0a).

### 12.1 Synthesis (16 Dec 2026)

#### Where both agree
- **No global master that everyone must reach.** Being *listed* in a registry is separate from being *peered* with a server.
  - The registry signs attestations that expire after 30 days ("exists, signed the covenant, in good standing").
  - Each server keeps its own list of peers and subscribes to registries; ours is the default.
  - If our server is down, existing links keep working; only new admissions wait.
- **The registry starts as a mode of the same binary** (hub / `-registry`) with its own key, in its own Go package, so it can split into a separate service later.
- **Phase 0, without network calls:** an Ed25519 server key; `/.well-known/akkoord` (version, protocols, key, operator, `federation: off`); global band names (`band@domain`); band export and import with a signed *Verhuisd naar* record; and tagged, versioned releases, which federation needs first.
- **Phase 1:**
  - The registry, and opted-in band directory cards that travel only between listed servers.
  - Contact requests go straight to the band's server, signed (RFC 9421).
  - No person and no lyrics cross servers. An e2e proves that nothing leaks.
- **Phase 2:** guests. Someone signs in with their own Akkoord to join jams and events on another server; the host's trust layer applies and nothing is copied. Passkeys stay at home, and the home server acts for the person.
- **Phase 3:** shared spaces across servers, only between servers that both allowed each other (the signed protocol in SCALE §3.3).
- **Ruled out for private data:** ActivityPub, Nostr and AT Protocol style designs. A read-only ActivityPub actor for public band profiles remains a separate idea.
- **The full server list is not public.** In July 2024 some countries used chatmail's public relay list as a block list.
- **Rule 5 needs an amendment:** federation requests may go only to registries or peers the admin has entered.

#### Decisions
- **Re-sequenced (16 Dec 2026, TOPOLOGY.md §11):** only the F0 core (node key, signatures) is merged now and reused by runners; F1/F2 wait until after band runners. See DESIGN §7.0a. The original band-move prototype stays in commit 32538d9. F1 remains parked on the federation/f1 branch.
Dialog, 16 Dec 2026:
- **Register as a mode of the same binary:** fine. Open at the time: how peers of peers work, whether every server would depend on one registry, and how each server keeps its own peer list. Answered in §Topology.
- **Admission:** approval plus the covenant plus 90 days' probation; a vouch shortens it.
- **First scope: full cross-server spaces now**, not just the directory and guests. This overrides the researchers' phasing.
- **Cut-off and minors:** evidence stays on the host, marked "(server niet meer verbonden)", with 7 days' notice. The `beschermd` bit crosses servers and honouring it is a covenant duty.

#### Topology (peers of peers)
- **The register is a notary, not a switchboard.** It signs "server X is admitted, valid 30 days". Traffic never goes through it.
- **Servers talk directly.**
  - Koperkapel (Utrecht) and the Zwolle school both carry an attestation from your register, so they talk to each other directly. Your server is not involved and sees nothing.
  - A server's "peer list" is mostly automatic: every server with a valid attestation from a register it trusts, minus its own blocks, plus servers it has allowed by hand. It is cached, so a week of register downtime breaks nothing (attestations last 30 days).
- **Trust is not transitive.** A server trusts registers, not its peers' peers. A scene can run its own register; a server trusts the registers in its settings (yours by default).
- **A cross-server space lives on one host,** the server where it was made, which holds the authoritative copy. Members on other servers read and post through their own server, which signs for them; the host applies its trust rules. No full replication, unlike Matrix. If the host disappears, the members' servers keep a read-only copy of what they saw.

- **Topology confirmed (dialog):** build it as described. Phase 0, register mode, direct peering and host-owned cross-server spaces, all behind *federation off* by default. Build contract: §12.2.

### 12.2 Build contract: F0 identity (16 Dec 2026)

The implemented scope is the identity subset of F0 (TOPOLOGY §11, DESIGN §7.0a).
Other entries below describe future work. There is no outgoing client, global
naming, band transfer, register, peer setting or change to rule 5 in this phase.

The signature profile checks [RFC 9421](https://www.rfc-editor.org/rfc/rfc9421.html#appendix-B.2.6)
and [RFC 9530](https://www.rfc-editor.org/rfc/rfc9530.html#appendix-D) vectors.
An Akkoord signature uses Ed25519 and tag akkoord-v1. Verification checks the
method, target URI, SHA-256 content digest, date and host, a five-minute window,
the host and key ID through the caller's trusted lookup and a single-use nonce
for writes. No incoming app route accepts these signatures as user authorization.

#### Shared primitives (F0 owns; F1 codes against them)
- **Package `internal/fed`:**
  - `ServerKey`: Ed25519, generated on first start and stored in the DB (`fed_keys`: id, public, private, created, retired_at). Rotation: a new key is signed by the old one.
  - `Sign(req *http.Request, key)` / `Verify(req) (host string, keyID string, err)`: RFC 9421 HTTP Message Signatures over `@method`, `@target-uri`, `content-digest`, `date` (±5 min) and `host`.
  - `Fetch(ctx, url)`: the ONLY outgoing federation HTTP client. It refuses anything when federation is off, refuses hosts not allowed by the peer policy, enforces timeouts and a size cap, and never sends cookies.
- **`GET /.well-known/akkoord`** (JSON):
  `{ "software":"akkoord", "version":"…", "protocols":["akkoord-fed/0"], "keys":[{"id":"…","ed25519":"base64","created":"…"}], "operator":{"name":"…","contact":"…"}, "federation":"off|on", "register": false|true }`
- **Global names:** `band@domain` (band slug) and an opaque `p_<random>@domain` per person per host. No global person handles.
- **Settings** (/beheer, admin only):
  - `federation` off/on (default off);
  - `register_urls` (list; default empty; in production docs, the main instance's URL — never commit a hostname: an empty default with documentation);
  - `register_mode` off/on;
  - `blocked_servers`, `extra_peers`.
- **Rule 5 amendment** (F0 edits AGENTS.md): "Federation (off by default): signed server-to-server requests only to registers and peers the admin allowed (docs/TOPOLOGY.md §12)."

#### Migrations

The identity schema uses 0059_node_identity.sql. Further work takes the
next available number at integration.

#### Tests

- internal/fed uses two in-process HTTP servers to verify signed requests through rotation.
- test/e2e/identity.mjs checks the public response and persistence over two successive real server processes.
