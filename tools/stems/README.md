# Single-file Partijen trial

This is a local CPU listening tool for a band operator. It accepts one file
and produces aligned comparison WAVs in a new private folder. It does not
contact Akkoord, publish audio or take jobs from the queue. The server worker
and its scheduling policy are separate work. See [the design](../../docs/STEMS.md).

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
The test graphs have the exports' tensor interfaces and synthetic arithmetic.
