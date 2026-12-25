# Stem separation for recordings (Sporen)

Status: **built, optional, operator activation required.** Installation and
operation: [deploy/stems/README.md](../deploy/stems/README.md). Engine, model
installation and listening checks: [tools/stems/README.md](../tools/stems/README.md).

Akkoord can split a recording into parts so a member can practise along with,
for example, the band without the vocals. In the Dutch UI they are called
**Partijen**, the same word as the Bezetting's parts: what one role plays (C15, W41; *Spoor* is the learning route, *stem* a voice part, *stemmen* voting). Beheer and its machine screens still say Sporen until their own vocabulary pass.
Without a Sporen machine nothing changes: no parts and no Sporen UI on recordings.
Previously installed sets keep playing while the machine is away.

Read with DESIGN §9 (recordings, ffmpeg, durable local jobs), TOPOLOGY §4.3,
§4.4 and §11 (runners and scopes), TRACKS.md (song tracks, playing stems) and
UX §4b (the Sporen mixer).

To open a screen, append its path to your Akkoord server address. For example, `/beheer` opens the admin dashboard.

## 1. Decisions

1. **Packaging: a linked machine that acts as a runner.** A machine
   (`akkoord machine`, `internal/procworker`, which drives the Python engine
   in `tools/stems/worker.py`) runs as its own systemd unit or container with
   the GPU access. It pulls `parts` jobs from the app over the machine link.
   It replaced the separate `akkoord-stems` worker (M08). The main service stays
   pure Go and keeps its hardening (`PrivateDevices`, `MemoryDenyWriteExecute`),
   and never gets GPU device access.
2. **Both models, one set.** A dedicated vocal model (Mel-Band RoFormer,
   Kim vocal checkpoint) gives the vocals. HT Demucs v4 gives drums and bass.
   *Rest* is the original minus those three, so the parts always add up to the
   original. Chosen because the dedicated vocal model is clearly better on
   vocals, while HT Demucs is close to the best open models on drums and bass.
   Members never pick a model.
3. **When: measure and predict, no fixed clock.** The worker watches live
   load and learns a weekly usage profile, so it takes long work when the
   machine is likely idle and yields to other processes (§3).
4. **Keep everything.** Parts are kept until the recording is deleted or its
   audio is replaced. They follow the recording's visibility and storage
   placement. Re-running with a newer model generation replaces the set.
5. **Scope.** The initial automatic setting covers every eligible original in
   every band, including private rounds. An administrator can narrow this
   (§4). Processing happens only on the band's own server.

## 2. Architecture

- **App side.** Sporen run on a linked machine with the duty `job:parts`
  (DESIGN §9, deploy/machine/README.md). The machine dials the app's private
  machine listener (`-machines-listen`) over mutual TLS; the jobs lane
  `/m/v1/jobs/` identifies it by its certificate (`internal/server/stems.go`,
  `internal/server/machinelanes.go`). Job routes are never registered on the
  public app port. Routes: `GET /ready`, `POST /status`, `POST /claim`,
  `GET /source`, `POST /heartbeat`, `POST /yield`, `POST /complete`,
  `POST /fail`. Requests with an `Origin` header are refused. Every band gets
  Sporen by its plan and its own choice; the old one-band limit
  (`-stems-workspace`, `AKKOORD_STEMS_WORKSPACE`) is ignored with a log line.
- **Jobs.** `parts` is a job kind in the persisted job table
  (`internal/store/jobs.go`, migration 0060), claimed only by machines
  with the `job:parts` duty (runner `<machine id>:parts`, `Kinds` filter,
  limit 1). The in-process ffmpeg runner never claims
  it, so proxies and peaks never wait behind a separation. Jobs have a
  `priority` column (migration 0066); within a band, fresh work comes before
  the backlog. At startup the app schedules every eligible original without
  a current generation.
- **Machine side.** The machine (`internal/procworker` inside `akkoord
  machine`) needs no database, upload directory, storage credentials or
  incoming connections. It fetches the original over the jobs lane, runs the engine as a child process with fixed arguments in a
  private 0700 scratch directory, and uploads the result. A shutdown of the
  app yields the running attempt instead of consuming a retry.
- **Models.** Two pinned ONNX exports, verified by size and SHA-256
  (`tools/stems/weights.py`; the combined hash is pinned in
  `internal/server/stems.go`). They are fetched only by an explicit operator
  install command or copied in by hand. **Nothing is downloaded at runtime.**
  Weights are never shipped in Akkoord's images or repo; the operator reviews
  their licences.

## 3. Engine and scheduling

- **Processing.** The source (up to 12 hours, mono or stereo) is decoded to
  44.1 kHz stereo. Both models run over one sample timeline in segments of
  five minutes on CUDA and 30 seconds on CPU, with eight seconds of context on
  each side. After each segment the engine writes a 24-bit FLAC checkpoint,
  reports `progress` and waits for `continue`. EOF or low scratch space yields
  with exit code 75. A restart re-validates input, model identity and each
  checkpoint hash before skipping work.
- **Outputs.** Eight files: `vocals`, `drums`, `bass`, `rest` and
  `no-vocals`, `no-drums`, `no-bass`, `no-rest`. Each is stereo AAC-LC
  (`.m4a`), 44.1 kHz, target 128 kb/s, encoded continuously with one shared
  gain so the sum identity survives. Roughly **460 MB per source hour**.
  Only exit code zero lets the worker submit all eight together.
- **Load monitor** (`internal/stemload`). Samples every 30 seconds. On
  NVIDIA hosts: compute, video encode and decode load and free memory per
  physical GPU (at least 8 GiB free VRAM required). In CPU mode: Linux CPU
  counters and available memory. Live pressure or a recent rise vetoes work.
  A 168-slot hour-of-week profile (two-week half-life, forgotten after four
  weeks) ranks devices and limits a predicted-busy slot to short jobs (known
  duration up to ten minutes). The worker yields between segments, so it
  cannot preempt instantly. A yield keeps progress and does not consume a
  retry; a four-hour attempt limit also yields.
- **Admin view.** Beheer → Machines (`/beheer?tab=machines`) shows machine status. Beheer → Bewaken → Verwerking (`/beheer?tab=bewaken&view=taken`) lists progress and waiting jobs. Status carries no recording names or machine logs.

## 4. Data model and eligibility

- **`recording_parts`** (migration 0066): one row per recording, holding
  `audio_rev`, `gen`, `model_set`, `weights_sha`, `worker_version`,
  `runner_id`, `made_at`, `bytes`, storage `policy` and `target`, and a
  `manifest`. The eight files are stored as **one immutable bundle object**;
  the manifest maps each name to a byte range. The app accepts the bundle in
  a fixed order and chooses all names, content types and storage targets
  itself (`stemoutput.go`).
- Replacing a recording's audio (`audio_rev` changes) deletes its parts and
  pending `parts` jobs in the same transaction (trigger `replace_parts`).
  Deleted bundles go to `part_retirements` and are swept later.
- **Placement** follows the recording storage rules (local, S3 or the
  machine holding recordings; DESIGN §9, TOPOLOGY §11).
- **Policy** (migration 0067): a server default and per-band overrides,
  `all` or `takes`, revision-checked (Beheer → Inrichten → Partijen (`/beheer?tab=inrichten&view=partijen`)). With `takes`, only published takes with their own audio,
  home recordings and original song tracks are automatic. Other originals
  wait for an explicit request by the uploader or a helper
  (`POST /api/recordings/{id}/parts`), which covers that audio revision across
  model upgrades. The view `part_sources` is shared by the scheduler, the
  worker's claim and the capacity planner (`make stems ACTION=plan`).
  Changing the policy leaves running jobs, requests and finished sets intact.

## 5. Playback and privacy

- **API.** `GET /api/recordings/{id}/parts` returns the state (`deferred`,
  `queued`, `running` with progress, `ready`, `failed`) without diagnostics,
  storage ids or source ids. Audio is served by
  `GET /api/recordings/{id}/audio?v=part:<name>[&download=1]` with Range,
  `private, no-store`.
- **Visibility.** Parts are for full band members who may see the recording
  (the same check as the recording, 404 otherwise). Share links, public,
  directory, space and jam routes refuse `part:` requests. A private round's
  parts are private like the round. No job carries song text, so rule 1 is
  unaffected.
- **Player** (`web/src/app/recparts.ts`, `recplayer.ts`, `web/src/music/parts.ts`).
  Presets *Alles*, *Zonder zang*, *Alleen zang*, *Zonder drums*, *Zonder bas*,
  *Zonder gitaar, toetsen en de rest*, plus *Mixer*. Single-file presets swap
  the one `<audio>` element's source at the same position, so they keep
  working on a locked phone and can be downloaded. *Alles* plays the normal
  proxy. The mixer plays the four parts in sync (`web/src/music/stems.ts`).
  *Zonder mij* is picked from the member's band role or instrument. The chosen
  preset is remembered per recording on the device. Parts follow the original timeline, so
  chapters, skips and gains apply unchanged.

## 6. Operations

- Flags: `-machines-listen` (see SELFHOST.md). Runtime:
  `make stems ACTION=install STEMS_DEVICES=cuda|cpu|0,2`, then
  `make machine HOST=… ADOPT=stems`; status `make stems` and Beheer → Machines (`/beheer?tab=machines`).
- Capacity per job: the source plus about 4.5 GB scratch per audio hour, plus
  about 460 MB per hour of finished parts in recording storage. At least
  8 GiB RAM for CPU inference. Benchmark the actual GPU before enabling
  unattended work.
- Back up recordings and any configured bucket as usual. Exclude the worker's
  scratch and token.
- Tests: `TestParts*` in `internal/server`, `go test ./internal/procworker`
  (the processing lane), the Python unit tests in `tools/stems`
  (`test_worker.py`, `test_trial.py`), and the `partijen` browser suite with a fake separator
  (`-fake-parts`, test instances only).
- Quality: separation of a one-microphone room recording leaves audible
  bleed, especially in *Zonder zang*. Studio originals separate far better.
