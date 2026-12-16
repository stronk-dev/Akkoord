# Partijen separation tools

[trial.py](trial.py) produces aligned comparison WAVs on a local CPU for a
listening test. [worker.py](worker.py) is the private CPU or CUDA engine
invoked by the local Go runner. Both use the same verified model exports.
Only the runner contacts Akkoord and handles leases and transfers. See
[the design](../../docs/STEMS.md).

## Set up once

Use Linux or macOS with Python 3.12–3.14, ffmpeg and ffprobe on PATH.
Run the commands below from the repository root. Choose a private local
directory outside the repository and outside any server document root.

```sh
umask 077
trial="$HOME/.local/share/akkoord-stems"
mkdir -p "$trial"
python3.14 -m venv "$trial/venv"
py="$trial/venv/bin/python"
"$py" -m pip install --only-binary=:all: -r tools/stems/requirements.txt
```

The operator selects and obtains both models. Review the upstream terms
before installing. The exports, training material and code have distinct
provenance. Do not bundle weights in Akkoord or publish the trial files.

| Export | What the trial uses |
|---|---|
| [audiojs Mel-Band RoFormer](https://huggingface.co/audiojs/mel-roformer/tree/c1aba02c00a0bee852d6754fe6ede8164f90a4b3) | Kim vocal estimate from a stereo spectrogram. Eight-second windows with a four-second step. |
| [StemSplitio HT Demucs](https://huggingface.co/StemSplitio/htdemucs-onnx/tree/d54ed9eb60e258ea82131c6ee14578628816456a) | The first two waveform estimates are drums and bass. Windows last 7.8 seconds and overlap by 25%. |

The only command that fetches models is the explicit installation step
below, about 630 MB in total. Alternatively, place the two files named in
[weights.py](weights.py) in the model directory and run just the second
command. It checks sizes and SHA-256 without a network connection. The
trial repeats both checks before decoding any music.

```sh
"$py" tools/stems/weights.py "$trial/models" --download
"$py" tools/stems/weights.py "$trial/models"
```

## Listen to one approved excerpt

Agree on the machine, file, start and maximum duration with the uploader
before running inference. Pick a busy passage containing vocals, drums and
bass. Start with 30 seconds. The command uses one CPU thread for inference
by default and loads one model at a time. Leave enough memory for the graph
and its activations. CPU processing can take much longer than playback.

```sh
"$py" tools/stems/trial.py "/path/to/approved-recording.wav" \
  --models "$trial/models" --output "$trial/first" \
  --start 0 --seconds 30 --threads 1
```

The first audio stream must be mono or stereo. Times are seconds relative
to the start of the file. The default is the first 30 seconds, with a hard
limit of two hours per invocation. End of file shortens the excerpt. Allow
about 115 MB of working space per 30 seconds, in addition to the model
files. For longer trials, budget about 14 GB per hour.

Open the WAVs in `first/listen/` locally. All nine use stereo 44.1 kHz
24-bit PCM. Every file gets the **same gain**, reduced only if needed for
peak headroom. There is no loudness processing or lossy encoding during
the listening trial.

1. Compare `mix.wav` to `no-vocals.wav`. Does the band keep its attack
   and ambience? Listen for lead vocal bleed and instruments disappearing.
2. Check `vocals.wav`, `drums.wav` and `bass.wav` in isolation. Then try
   `no-bass.wav` and `no-drums.wav` with the corresponding instrument.
3. `rest.wav` contains the remainder after subtracting those three parts.
   `no-rest.wav` removes that whole group, including guitars and keys.
4. Listen across several four-second and 5.85-second steps for pumping,
   repeated attacks or gaps. For longer excerpts, check five-minute boundaries.
   Record the time of any defect relative to the excerpt.

`listen/report.json` records the selection, decoded audio hash, model hashes,
gain, total WAV bytes, wall time, process peak resident memory and checkpoint
reuse per pass. Elapsed time covers this invocation only. A resumed run is
unsuitable for a fresh performance measurement. Keep the report private.
Record a go or stop decision with the listening observations before enabling
real processing. A successful export alone says nothing about musical quality.

## Interruptions and privacy

Repeat the exact same command to resume an interrupted run. The tool
re-decodes the excerpt, validates its hash and the job settings and
reuses completed five-minute segments for each model after checking
their SHA-256. A changed input, selection or model requires a new output
directory. Finished listening sets are never overwritten. For short excerpts
the checkpoint is one complete pass per model. The same window grid spans
all segments, so a restart never shifts the position of a sample.

Audio, checkpoints and any temporary files left by a crash are private.
When you finish listening, remove the trial output directory according to
your agreement with the uploader. Keep the original and the model directory
separate. No files are automatically shared or uploaded.

## Runner integration

Use the CPU requirements above or install `requirements-cuda.txt` in a
separate Linux x86-64 environment with a CUDA 13 compatible host driver.
The CUDA dependencies include cuDNN 9. Use ffmpeg with AAC and 24-bit FLAC
encoding. Check an idle device before claiming work. For a CUDA check,
replace `cpu` with `cuda:0` and restrict CUDA_VISIBLE_DEVICES to the
selected GPU UUID.

```sh
"$py" tools/stems/worker.py --check --models "$trial/models" --device cpu
```

The check validates both exports, opens both inference sessions in sequence
and checks the encoder tools. A missing CUDA provider or failed CUDA session
stops the worker. ONNX can still place individual operations on the CPU.
Successful initialization alone does not establish GPU performance or memory
requirements.

The Go parent replaces `--check` with `--input FILE --work DIR --threads 1`.
Use a fresh private directory (0700) per source generation, outside the
server document root. Raw stereo PCM stays in a bounded window around the
current segment. Both models run over a common sample timeline with eight
seconds of context at each side. Segments cover five minutes on CUDA and
30 seconds on CPU, where inference can take many times the playback length.
After each segment the engine releases the model sessions and writes
`progress 0.123456` on stdout. It waits for `continue` followed by a newline
on stdin. EOF or low scratch space yields with exit code 75. A restart
validates the input and model identity, re-decodes the source and checks
each cached segment's context and FLAC hash before skipping inference.

Checkpoints store four stereo signals in 24-bit FLAC. The final pass streams
them through one continuous AAC encoder per output, with shared headroom
and no inherited tags. Outputs are `vocals.m4a`, `drums.m4a`, `bass.m4a`,
`rest.m4a` and the four corresponding `no-` files. Each is stereo AAC-LC
at 44.1 kHz and a target rate of 128 kb/s. Only exit zero authorizes the
parent to submit all eight together. Retain the private work directory on
yield and remove it after completion or revocation.

The decoder caps a source at 12 hours. Budget around 4.5 GB per audio hour
for local checkpoint and encoder space in addition to the source file,
with at least 1 GiB spare. The final eight outputs total roughly 460 MB
per hour, depending on content.

## Lightweight verification

Add the test-only ONNX graph builder to the isolated environment. No weights,
GPU, production database or real recording are needed.

```sh
"$py" -m pip install --only-binary=:all: onnx==1.23.2
"$py" -B -m unittest discover -s tools/stems -v
```

The tests run tiny locally generated graphs through the CPU runtime, check
the stereo spectral round trip and sample alignment, compare partial and
continuous inference, simulate interruption and reject corrupt downloads.
The CLI tests exercise actual ffmpeg encoding, checkpoint and yield handling,
resumption and all eight AAC outputs. The test graphs have the exports'
tensor interfaces and synthetic arithmetic.

From the repository root, exercise the Go client, loopback listener, generated
ONNX graphs, interruption, resume, AAC upload and database install together.

```sh
AKKOORD_TEST_STEMS_PYTHON="$py" go test ./cmd/akkoord-stems -run TestStemsPipeline -count=1
```
