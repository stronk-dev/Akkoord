# Partijen runtime

[Machines](../machine/README.md) · [Service roles and deployment troubleshooting](../ROLES.md)

Partijen run on a linked machine (`akkoord machine`) that holds the duty
`job:parts`. This page covers the runtime that machine needs: an isolated
Python environment with the pinned CPU or CUDA packages and the two verified
models, installed under `/opt/akkoord-stems`. The machine checks both before
it offers Partijen, so a host without the runtime simply does not offer them.
The app runs without any of this.

Giving a machine the Partijen duty queues the current model generation for
**new and older eligible originals**, including private rounds, tracks and
published takes. No manual upload, SQL update or batch API is needed.
Inform users and check storage first.

### Choose the work before enabling

Under *Beheer → Mededeling en server → Partijen maken*, select the server
default or a band. *Alles* preserves the original automatic behavior.
*Alleen takes en liedtracks* processes published takes with their own audio,
home recordings and original songs. Full rehearsals, backing and karaoke
tracks and individual stems then wait for a request. With a connected
machine, the uploader or helper can open the recording and choose
*Partijen maken*. That request covers the entire audio revision.

Review the count and estimated storage change, then choose *Toepassen*.
An override takes precedence over the default. Choose *Standaard volgen*
to remove it. The change leaves
running jobs, explicit requests and completed files intact. Switching back
queues outstanding eligible work. Run `make stems ACTION=plan` after saving.
It uses the same eligibility view on updated servers. Older databases
retain the all-originals estimate. Allow separately for unknown durations.

### Capacity

Each job uses the original, up to 12 hours. Allow the source size plus about
4.5 GB per hour of scratch, plus the eight AAC files at roughly 460 MB per
hour in recording storage. A long rehearsal and its separately published
takes count separately. Back up the recordings and any configured bucket.
Exclude the machine's private scratch and state from exports and images.
Keep at least 8 GiB available for CPU inference. GPU selection requires at
least 8 GiB of free VRAM and working NVIDIA utilisation counters. Benchmark
the actual card before enabling automatic processing.

## Managed runtime

Without Docker, or on a host whose Python and drivers you manage. Use the usual SSH deployment host and address in `deploy/deploy.env`, or
pass `DEPLOY_HOST=…` for a separate GPU host. The remote operator needs
root, systemd, Python 3.14 with venv and ensurepip, ffmpeg with AAC and
FLAC, ffprobe and runuser. CUDA also needs Linux x86_64, a CUDA 13 driver
and nvidia-smi. System packages and drivers stay under the host operator's
control. Read the [model licences and hashes](../../tools/stems/README.md)
first.

```sh
make stems ACTION=plan
make stems ACTION=install STEMS_DEVICES=cuda
make machine HOST=user@gpu-host ADOPT=stems
```

`ADOPT=stems` points the machine at the installed release (script,
interpreter, models, devices), takes over an old Partijen worker on that
host if there is one, and gives the machine `job:parts`. To pause, untick
Partijen maken for that machine in Beheer → Machines; to stop for good,
retire the machine there.

`make stems ACTION=plan` reads only aggregate metadata as the app user. The
estimate assumes the standard data paths and current model generation. It
counts original recordings and published takes separately. It cannot
predict future uploads, custom mounts, extra checkpoints or unknown
durations. Leave headroom and monitor free space.

| Command | Effect |
|---|---|
| `make stems` | Read the installed release, rollback and capacity status. |
| `make stems ACTION=install STEMS_DEVICES=cuda` | Stage and validate the runtime. `cpu` (default), `cuda` or GPU indices such as `0,2`. |
| `make stems ACTION=update` | Refresh code and changed dependencies; then `make machine HOST=… ACTION=upgrade ADOPT=stems`. |
| `make stems ACTION=rollback` | Swap back to the previous runtime release; then upgrade the machine as above. |
| `make stems ACTION=cleanup` | Remove unused managed build directories, preserving the current and previous releases. |
| `make stems ACTION=uninstall` | Remove the old worker service, token, scratch and runtime. Keep the model cache for reinstall. |
| `make stems ACTION=purge STEMS_CONFIRM=purge` | Remove the managed installation including its cache. |

The old actions `enable`, `pause`, `resume`, `rotate`, `preview` and `follow`
are retired with the loopback listener and its token. Both removal paths
leave the database, queue, recordings and published part sets alone. Never
delete recording files to clean up. The first install, provider change or
dependency update may require network access. Installations made by hand
are left alone. Avoid mixing methods.

Run `make test-stems` locally to test the launcher, private archive and
lifecycle with temporary fixtures. This does not require SSH access or models.

## Manual runtime

Build and install from the same commit as the app. Use Python 3.14, ffmpeg
and ffprobe. The CUDA variant is for Linux x86_64 with nvidia-smi and a
compatible CUDA 13 driver. The CPU variant needs no NVIDIA packages. Run the
installation commands as an operator with root privileges, keeping the
virtual environment and scripts read-only to the machine's service.

```sh
set -eu
d=/opt/akkoord-stems
install -d -m 0755 "$d" "$d/models"
install -m 0644 tools/stems/*.py tools/stems/requirements*.txt "$d/"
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
with the machine's Partijen duty off. Run as an unprivileged user. Use a fresh directory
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

### Link the machine

Start the machine with the runtime paths, then give it the duty:

```sh
akkoord machine -state /var/lib/akkoord-machine -join /etc/akkoord-machine/join \
  -script /opt/akkoord-stems/worker.py -python /opt/akkoord-stems/env/bin/python \
  -models /opt/akkoord-stems/models -devices cuda
akkoord admin machine duty -name gpu-host -add job:parts -data /var/lib/akkoord/akkoord.db
```

`make machine` installs the same as `akkoord-machine.service` (see
[Machines](../machine/README.md)). For CUDA the unit needs the NVIDIA
devices (`DEVICES=cuda` leaves `PrivateDevices` off); if they require a
group, grant only that supplementary group.

## Container

The machine image `ghcr.io/stronk-dev/akkoord-machine:vX-parts` (`:parts`
for the newest release) is the CUDA machine with this runtime: Python 3.14,
the pinned CUDA packages and the separator scripts. A GPU host needs no
checkout, no Python of its own and no root, only Docker, the NVIDIA driver
and the NVIDIA Container Toolkit. Linux x86_64. The image holds no models
and no join code.

In **Beheer → Machines → Machine toevoegen** tick the NVIDIA box and **Ook
Sporen maken**. Read the model licences first (`tools/stems/README.md`),
then run the dialog's two lines on the GPU host: once, the models into a
volume with the image's own `weights.py` (about 630 MB), then the machine
with that volume read-only:

```sh
docker run --rm -v akkoord-models:/opt/akkoord-stems/models --entrypoint python \
  ghcr.io/stronk-dev/akkoord-machine:vX-parts /opt/akkoord-stems/weights.py /opt/akkoord-stems/models --download
docker run -d --name akkoord-machine-gpu --restart unless-stopped --gpus all \
  -e AKKOORD_MACHINE_CODE=AKM1-… -v akkoord-machine-gpu:/state \
  -v akkoord-models:/opt/akkoord-stems/models:ro ghcr.io/stronk-dev/akkoord-machine:vX-parts
```

The download is the only time the image reaches the model hosts; the
machine never fetches anything itself. For an offline host, place the two
approved exports in the volume instead. Then tick **Sporen** on the
machine's card. Its Details show **Gereedheid voor GPU-werk**: driver and
CUDA, the free NVENC sessions, why Sporen or video wait now, and which
model is still missing. Build it yourself with
`docker build --target machine-parts -t akkoord-machine:parts .`.

## Operation

### Waveform, listening copy and renders

A machine also offers the waveform, the listening copy, the condensed
version (`short`), a chapter's download (`chapter`) and the takes of
Selectie publiceren (`publish`) when its ffmpeg (with libopus) passes a
one-second encode; ffprobe is optional. `-kinds` narrows the offer,
`-slots audio=1` sets how many such jobs run at once (at most 8). Ticking a
kind for a machine in Beheer → Machines makes it automatic: the machine
takes it, this server takes over after the fallback delay. Derivation jobs
wait while the CPU is busy. Their scratch lives in `work/` under the state
directory and is removed after every job and at start. A publish job hands
in each take as soon as it is made, so after an interruption the retry
renders only the takes still missing. A broken download of the original
resumes where it stopped. When machines hold all five audio kinds, an app
without its own ffmpeg offers the server renders (`caps.ffmpeg`) while one
is in contact.

Beheer → Machines shows load, waiting reasons and progress. Allow a minute
for the initial samples. A busy forecast permits short jobs only (known
duration up to 10 minutes). Live activity can veto even short work. The
machine checks both models before its first claim on each device. It runs one
lease, heartbeats every 15 seconds and checks again between segments (up to
five minutes of GPU audio or 30 seconds of CPU audio). A yield saves progress
without consuming a retry. The four-hour attempt limit also yields. Reclaims
fetch the original again and reuse checkpoints only for matching content,
identity and model generation. An interrupted attempt can leave private
checkpoints until the machine next sweeps entries aged 24 hours or more.


To pause, untick the duty in Beheer → Machines. Existing playback and
uploads continue; remaining eligible jobs resume when the duty is back.
Previously installed sets remain available.
