# Partijen on the app host

[Service roles and deployment troubleshooting](../ROLES.md)

The app can run without this worker. Enabling the listener queues the current
model generation for **new and older eligible originals**, including private
rounds, tracks and published takes. Starting one worker starts draining that
queue. No manual upload, SQL update or batch API is needed. Inform users and
check storage before starting it.

### Choose the work before enabling

Under *Beheer → Mededeling en server → Partijen maken*, select the server
default or a band. *Alles* preserves the original automatic behavior.
*Alleen takes en liedtracks* processes published takes with their own audio,
home recordings and original songs. Full rehearsals, backing and karaoke
tracks and individual stems then wait for a request. With a connected
worker, the uploader or helper can open the recording and choose
*Partijen maken*. That request covers the entire audio revision.

Review the count and estimated storage change, then choose *Toepassen*.
An override takes precedence over the default. Choose *Standaard volgen*
to remove it. Worker workspace restrictions still apply. The change leaves
running jobs, explicit requests and completed files intact. Switching back
queues outstanding eligible work. Run `make stems ACTION=plan` after saving.
It uses the same eligibility view on updated servers. Older databases
retain the all-originals estimate. Allow separately for unknown durations.

### Capacity

Each job uses the original, up to 12 hours. Allow the source size plus about
4.5 GB per hour of scratch, plus the eight AAC files at roughly 460 MB per
hour in recording storage. A long rehearsal and its separately published
takes count separately. Back up the recordings and any configured bucket.
Exclude the worker's private scratch and credential from exports and images.
Keep at least 8 GiB available for CPU inference. GPU selection requires at
least 8 GiB of free VRAM and working NVIDIA utilisation counters. Benchmark
the actual card before enabling automatic processing.

## Managed setup and updates

Use the usual SSH deployment host and address in `deploy/deploy.env`. The app
and worker share a trusted Linux host. The remote operator needs root, systemd
with credentials, Python 3.14 with venv and ensurepip, ffmpeg with AAC and FLAC,
ffprobe and runuser. CUDA also needs Linux x86_64, a CUDA 13 driver and
nvidia-smi. System packages and drivers stay under the host operator's control.
Read the [model licences and hashes](../../tools/stems/README.md) first.
Reserve 127.0.0.1:42082 for the app. Never publish or proxy this port.
The listener drop-in adds only `IPAddressAllow=127.0.0.1/32` to the app unit.
This permits IPv4 loopback for the service on all ports. It preserves any
existing proxy allowlist and leaves the listener bound to loopback with
token authentication. Uninstall removes the drop-in. A parent slice or
host firewall can still block this traffic.

If setup installed the worker but rolled back with “Private listener
unavailable”, check `make stems`. For an installed worker stopped with
workspace disabled, retry just `make stems ACTION=enable STEMS_WORKSPACE=all`
from this checkout (or use the intended numeric band ID). This works with
older bundles and skips installation. Enabling restarts the app and begins
processing the selected backlog.

From the repo, run the following for automatic server-wide processing on CUDA.

```sh
make deploy
make stems-setup STEMS_DEVICES=cuda
make stems
```

Setup **starts processing existing and future recordings in every band**,
including private rounds. It prints an estimate, installs isolated packages
and verified weights, creates a private credential on the host, enables the
listener with a brief app restart and starts one worker. It verifies app
health, the scope on the authenticated listener and worker registration.
The worker checks the actual models before its first claim on each device.
See *Beheer → Server* and *Opnames → Partijen*. No upload or reindex is needed.

For a separate capacity check, use `make stems ACTION=plan`. It reads only
aggregate metadata as the app user. The estimate assumes the standard data
paths and current model generation. It counts original recordings and published
takes separately. It cannot predict future uploads, custom mounts, extra
checkpoints or unknown durations. Leave headroom and monitor free space.

Use `STEMS_DEVICES=cpu` for CPU (the default) or a list like `0,2` to restrict
CUDA. For a single band, pass `STEMS_WORKSPACE=42` to setup with the numeric ID
from `make admin ARGS=bands`. A later explicit enable can change this. The app
filters scheduling and claims. The worker also verifies its scope on every
claim. Existing sets keep their normal permissions.

| Command | Effect |
|---|---|
| `make stems` | Read app, worker, installed release, rollback, registration and capacity status. |
| `make stems ACTION=install STEMS_DEVICES=cuda` | Stage and validate the worker. A first standalone install stays stopped and leaves the app untouched. |
| `make stems ACTION=enable STEMS_WORKSPACE=all` | Enable or change scope, restart the app when needed and register the worker. |
| `make stems ACTION=pause` / `ACTION=resume` | Stop across reboots or resume the same scope. The private listener stays up. |
| `make stems ACTION=rotate` | Replace both credentials, restart the app and preserve a paused worker. |
| `make stems ACTION=update` | Refresh code and changed dependencies. Pass an explicit device selection to switch providers. |
| `make stems ACTION=rollback` | Swap back to the previous worker release and provider, preserving scope. The app and database are unchanged. |
| `make stems ACTION=cleanup` | Remove unused managed build directories, preserving the current and previous releases. |
| `make stems ACTION=uninstall` | Disconnect the listener, restart the app and remove the service, token, scratch and runtime. Keep the model cache for reinstall. |
| `make stems ACTION=purge STEMS_CONFIRM=purge` | Remove the managed installation including its cache. This also works after uninstall. |

Both removal paths leave the database, queue, recordings and published part
sets alone. Never delete recording files to clean a worker. Cleanup runs on
successful updates too. After initial setup ordinary `make deploy` updates an
installed managed worker and preserves its scope and paused state. The first
install, provider change or dependency update may require network access.
Installations made by hand are left alone. Avoid mixing methods.

A failed staging step leaves the old worker running. A failed service switch
attempts to restore the previous files and running state. If deploy reports a
worker failure, the app may already be updated. Check `make stems` and
`journalctl -u akkoord-stems -n 25`, correct the reported cause and retry
with `make deploy DEPLOY_ROLES=compute`. A rollback of worker code requires an app that speaks the same
protocol. Registration confirms the connection. For inference failures check
the worker log and *Beheer → Server* after an idle period.

Run `make test-stems` locally to test the launcher, private archive and
lifecycle with temporary fixtures. This does not require SSH access or models.

## Manual Linux service

Use a trusted single host and systemd with LoadCredential and the %d
specifier. Both processes must run in the same network namespace. The
private listener uses bearer authentication over literal loopback. Keep the
port reserved for the app, never proxy or publish it, and do not use this
configuration on hosts with untrusted local users who can bind the port.
The normal public app port has no worker routes. The worker accesses
originals through this listener only. It needs no database, upload directory,
object-store credentials or incoming connections.

Build and install from the same commit as the app. Use Python 3.14, ffmpeg,
ffprobe and Go as in go.mod. The CUDA variant is for Linux x86_64 with
nvidia-smi and a compatible CUDA 13 driver. The CPU variant needs no NVIDIA
packages. The following commands assume a fresh installation. Run the
installation commands as an operator with root privileges, keeping the
virtual environment and scripts read-only to the service.

```sh
set -eu
d=/opt/akkoord-stems
install -d -m 0755 "$d" "$d/models"
install -m 0644 tools/stems/*.py tools/stems/requirements*.txt "$d/"
CGO_ENABLED=0 go build -trimpath -o "$d/akkoord-stems" ./cmd/akkoord-stems
python3.14 -m venv "$d/env"
# Choose exactly one. Use requirements-cuda.txt for CUDA.
"$d/env/bin/python" -m pip install -r "$d/requirements.txt"
# Check the model licences before downloading. For an offline install,
# place the two approved exports in models/ and omit the download command.
"$d/env/bin/python" "$d/weights.py" "$d/models" --download
"$d/env/bin/python" "$d/weights.py" "$d/models"
chmod 0644 "$d"/models/*.onnx
```

Versions, source revisions, checksums and listening checks are in the
[separator guide](../../tools/stems/README.md). Only installation fetches
dependencies and weights. Use a fresh environment when changing providers.

### Optional bounded GPU smoke test

This runs no queue and uses synthetic audio. Choose one idle card by UUID,
with the worker stopped. Run as an unprivileged user. Use a fresh directory
each time to avoid measuring a checkpoint hit. Watch GPU load, power and
VRAM in another terminal. Stop if the card is needed for video.

```sh
nvidia-smi --query-gpu=index,uuid,utilization.gpu,utilization.encoder,utilization.decoder,memory.free,power.draw --format=csv
# Set GPU_UUID to the selected GPU-... value first.
export CUDA_VISIBLE_DEVICES="${GPU_UUID:?select one idle GPU}"
export OMP_NUM_THREADS=1 OPENBLAS_NUM_THREADS=1 ORT_DISABLE_TELEMETRY=1
d=/opt/akkoord-stems
tmp=$(mktemp -d)
ffmpeg -v error -f lavfi -i sine=frequency=440:sample_rate=44100:duration=30 -ac 2 -c:a pcm_s16le "$tmp/sample.wav"
time timeout -k 15s 10m "$d/env/bin/python" "$d/worker.py" --models "$d/models" \
  --work "$tmp/test" --input "$tmp/sample.wav" --device cuda:0 --threads 1 <<EOF
continue
EOF
ffprobe -v error -show_entries stream=duration,codec_name "$tmp/test/rest.m4a"
```

The expected result is eight playable files of approximately 30 seconds.
Discard the temporary test directory afterwards. A short timing measurement
does not establish the maximum throughput or VRAM required for long inputs.

### Enable automatic processing

Generate the credential **once**. The first command sequence fails if the
credential already exists. Keep the file root-readable only. Both units
read it through systemd's service-specific credentials directory.

```sh
set -eu
install -d -m 0700 /etc/akkoord-stems
(umask 077; set -C; openssl rand -hex 32 > /etc/akkoord-stems/token)
install -d /etc/systemd/system/akkoord.service.d
install -m 0644 deploy/stems/listener.conf /etc/systemd/system/akkoord.service.d/stems.conf
install -m 0644 deploy/stems/akkoord-stems.service /etc/systemd/system/
# CUDA only, with the CUDA Python environment installed:
# install -d /etc/systemd/system/akkoord-stems.service.d
# install -m 0644 deploy/stems/cuda.conf /etc/systemd/system/akkoord-stems.service.d/
systemctl daemon-reload
systemctl restart akkoord
systemctl enable --now akkoord-stems
journalctl -u akkoord-stems -n 25
```

The CUDA drop-in exposes devices only to the worker. If the NVIDIA devices
require a group, grant only the needed supplementary group to this unit.
STEMS_DEVICES accepts cpu, cuda, a comma-separated subset such as 0,2, or
auto (CPU if nvidia-smi is absent). If changing variants, also change the
environment and remove any obsolete CUDA drop-in. For credential rotation,
stop the worker, atomically replace the token, restart the app and then the
worker. Ordinary app deployments preserve the drop-ins. Update worker code
and models with the service stopped.

## Container alternative

Build either target from a clean Git archive. The image contains no models
or credentials. Example for the CPU worker on Linux with the app listener
on host loopback. Supply a private 0700 state directory owned by UID 65532,
a separate 0400 copy of the same token readable by that UID and the two
verified read-only models. Keep outbound networking restricted to loopback
with host policy. The CPU profile uses Linux /proc and the configured time
zone. Do not mount the app's data or credentials directory.

```sh
git archive HEAD | docker build -f deploy/stems/Dockerfile --target cpu -t akkoord-stems:cpu -
docker run --rm --name akkoord-stems --network host --read-only --tmpfs /tmp \
  --cap-drop ALL --security-opt no-new-privileges --cpus=1.5 --memory=16g \
  -v /etc/localtime:/etc/localtime:ro \
  -v /opt/akkoord-stems/models:/opt/akkoord-stems/models:ro \
  -v /srv/stems/state:/var/lib/akkoord-stems \
  -v /srv/stems/token:/etc/akkoord-stems/token:ro akkoord-stems:cpu
```

For NVIDIA use the cuda target and tag, the NVIDIA container toolkit and
add `--gpus all` before the image name. For a containerised app, configure
its private listener with AKKOORD_STEMS_LISTEN and AKKOORD_STEMS_TOKEN_FILE
and use `--network container:<app-container>` instead of host networking.
Never map the worker port to a host interface.

## Operation

### Waveform, listening copy and renders

The same worker can also make the waveform, the listening copy, the
condensed version (`short`), a chapter's download (`chapter`) and the takes
of Selectie publiceren (`publish`), next to Partijen or instead of them. Add
the kinds with `-kinds parts,peaks,proxy,short,chapter,publish`
(the default is `parts`, so an update changes nothing). The worker needs
ffmpeg with libopus (`-ffmpeg`, default from PATH; `none` turns it off) and
checks it with a one-second encode before it offers anything; ffprobe
(`-ffprobe`) is optional. `-slots audio=1` sets how many such jobs run at
once (at most 8). Beheer → Verwerking then decides per kind where it may run;
the app keeps doing a job itself when no worker offers it, or after the
fallback delay. Without `parts` in `-kinds` the worker skips the model check.
Derivation jobs wait while the CPU is busy. Their scratch lives in
`work-*` under the state directory and is removed after every job and at
start. A publish job hands in each take as soon as it is made, so after an
interruption the retry renders only the takes still missing. A broken
download of the original resumes where it stopped. When the worker offers
all five audio kinds, an app without its own ffmpeg offers the server
renders (`caps.ffmpeg`) while the worker is in contact. `akkoord -worker-protocols` prints `jobs=` next to `compute=`; a worker
on another value gets Partijen only.

Compute uses a private listener and its own token. Storage certificate renewal has no effect on it. Use `make stems ACTION=rotate` for a managed compute credential change. Confirm the previous pause and scope with `make stems` and check for a new registration in Beheer after an active restart or intentional resume. Old credentials cannot claim work and a superseded lease cannot submit results. After interrupted maintenance, check the service state on the app host and repeat rotation if the token copies disagree. Never paste the token into logs or status reports.

Beheer → Server shows load, waiting reasons and progress. Allow a minute
for the initial samples. A busy forecast permits short jobs only (known
duration up to 10 minutes). Live activity can veto even short work. The
worker checks both models before its first claim on each device. It runs one
lease, heartbeats every 15 seconds and checks again between segments (up to
five minutes of GPU audio or 30 seconds of CPU audio). A yield saves progress
without consuming a retry. The four-hour attempt limit also yields. Reclaims
fetch the original again and reuse checkpoints only for matching content,
identity and model generation. An interrupted attempt can leave private
checkpoints until the worker next sweeps entries aged 24 hours or more.

For a manual installation, use `systemctl stop akkoord-stems` to pause. Existing playback and
uploads continue. On restart, remaining eligible jobs resume. To uninstall,
disable the worker, remove its app listener drop-in, reload systemd and
restart the app. Purge the private scratch and token after stopping both
consumers. Previously installed sets remain available.
