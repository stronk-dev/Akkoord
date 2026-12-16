"""Turn one local music excerpt into a private, level-matched listening set."""
import argparse
from contextlib import ExitStack
import fcntl
import json
import math
import os
from pathlib import Path
import resource
import shutil
import subprocess
import sys
import tempfile
from time import monotonic
import wave

import numpy as np

from separate import RATE, load_model, separate
from weights import MODELS, verify, digest

VERSION = 1
SEGMENT = 300 * RATE
STEMS = ("vocals", "drums", "bass", "rest")
FILES = ("mix", *STEMS, *("no-" + name for name in STEMS))


def write_json(path, value):
    tmp = path.with_suffix(".tmp")
    tmp.write_text(json.dumps(value, indent=2, allow_nan=False) + "\n")
    tmp.replace(path)


def decode(source, dest, start, seconds):
    # Limit ffmpeg to ordinary local media. No playlists, URLs or stdin.
    common = ["-v", "error", "-protocol_whitelist", "file",
              "-format_whitelist", "wav,flac,mp3,ogg,mov,matroska,aac,aiff,caf",
              "-i", "file:" + str(source.resolve())]
    channels = subprocess.check_output(
        ["ffprobe", *common, "-select_streams", "a:0", "-show_entries", "stream=channels",
         "-of", "csv=p=0"], text=True).strip()
    if channels not in ("1", "2"):
        raise ValueError("Choose a local mono or stereo audio file.")
    mono = ["-af", "pan=stereo|c0=c0|c1=c0"] if channels == "1" else []
    subprocess.run(["ffmpeg", "-nostdin", "-xerror", "-threads", "1", *common,
                    "-ss", str(start), "-t", str(seconds), "-map", "0:a:0", *mono,
                    "-ar", str(RATE), "-ac", "2", "-f", "f32le", str(dest)], check=True)
    size = dest.stat().st_size
    if not size or size % 8:
        raise ValueError("No complete stereo frames in the selected interval.")
    mix = np.memmap(dest, mode="r", dtype="<f4").reshape(-1, 2).T
    for i in range(0, mix.shape[1], RATE * 10):
        if not np.isfinite(mix[:, i:i + RATE * 10]).all():
            raise ValueError("Non-finite samples in the input")
    return mix


def checkpoints(work, kind, path, mix, threads):
    infer = None
    n = mix.shape[1]
    result = []
    reused = 0
    for start in range(0, n, SEGMENT):
        end = min(start + SEGMENT, n)
        part = work / f"{kind}-{start}.npy"
        stamp = part.with_suffix(".sha256")
        if any(f.is_symlink() for f in (part, stamp, part.with_suffix(".tmp"))):
            raise ValueError("Unexpected symbolic link in checkpoints.")
        if part.is_file() and stamp.is_file() and digest(part) == stamp.read_text():
            reused += 1
        else:
            if infer is None:
                infer = load_model(kind, path, threads)
            print(f"{kind}: {start/RATE:g}–{end/RATE:g} s", flush=True)
            data = separate(kind, infer, mix, start, end)
            tmp = part.with_suffix(".tmp")
            with tmp.open("wb") as file:
                np.save(file, data, allow_pickle=False)
            del data
            tmp.replace(part)
            stamp.write_text(digest(part))
        result.append(part)
    return result, reused


def audio_blocks(mix, segments):
    """Use the original sample clock for residuals and every minus-one file."""
    for i, (v, d) in enumerate(zip(segments["vocals"], segments["rhythm"], strict=True)):
        start = i * SEGMENT
        vocals, = np.load(v, mmap_mode="r", allow_pickle=False)
        drums, bass = np.load(d, mmap_mode="r", allow_pickle=False)
        source = mix[:, start:start + SEGMENT]
        if any(s.shape != source.shape for s in (vocals, drums, bass)):
            raise ValueError("Checkpoint length mismatch")
        for a in range(0, source.shape[1], RATE):
            clip = slice(a, a + RATE)
            x = source[:, clip]
            tracks = {"vocals": vocals[:, clip], "drums": drums[:, clip], "bass": bass[:, clip]}
            tracks["rest"] = x - tracks["vocals"] - tracks["drums"] - tracks["bass"]
            yield {"mix": x, **tracks, **{"no-" + k: x - y for k, y in tracks.items()}}


def render(folder, mix, segments):
    peak = 0.0
    for block in audio_blocks(mix, segments):
        for x in block.values():
            value = float(np.abs(x).max())
            if not math.isfinite(value):
                raise ValueError("Invalid signal in output")
            peak = max(peak, value)
    # Never boost quiet clips. All comparison files have identical headroom.
    gain = min(1.0, 0.99 / peak) if peak else 1.0
    with ExitStack() as stack:
        writers = {}
        for name in FILES:
            out = stack.enter_context(wave.open(str(folder / (name + ".wav")), "wb"))
            out.setparams((2, 3, RATE, mix.shape[1], "NONE", "not compressed"))
            writers[name] = out
        for block in audio_blocks(mix, segments):
            for name, audio in block.items():
                samples = np.rint(audio.T * (gain * 8388607)).astype("<i4", order="C")
                writers[name].writeframesraw(samples.view("u1").reshape(-1, 4)[:, :3].tobytes())
    return gain


def run(args):
    started = monotonic()
    if not args.input.is_file():
        raise ValueError("Choose an existing regular audio file.")
    paths = {kind: verify(args.models, model) for kind, model in MODELS.items()}
    out = args.output
    out.mkdir(mode=0o700, parents=True, exist_ok=True)
    if out.is_symlink() or out.stat().st_uid != os.getuid() or out.stat().st_mode & 0o077:
        raise ValueError("Use a new private output directory.")
    work = out / "checkpoints"
    listening = out / "listen"
    with ExitStack() as stack:
        fd = os.open(out, os.O_RDONLY | os.O_DIRECTORY)
        stack.callback(os.close, fd)
        try:
            fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError as error:
            raise ValueError("Another process is using this trial directory.") from error
        if listening.exists():
            raise ValueError("This trial is complete. Choose a new output directory.")
        marker = out / "trial.json"
        if marker.is_symlink() or listening.is_symlink() or work.is_symlink():
            raise ValueError("Choose a private output folder without symbolic links.")
        if not marker.exists() and any(out.iterdir()):
            raise ValueError("Output directory is not empty. Choose a fresh directory.")
        temp = Path(stack.enter_context(tempfile.TemporaryDirectory(dir=out)))
        decoded = temp / "input.f32"
        mix = decode(args.input, decoded, args.start, args.seconds)
        frames = mix.shape[1]
        job = {
            "version": VERSION, "rate": RATE, "frames": frames, "segment_frames": SEGMENT,
            "start": args.start, "seconds": args.seconds, "pcm_sha256": digest(decoded),
            "models": {k: m.sha256 for k, m in MODELS.items()},
        }
        if marker.exists():
            if json.loads(marker.read_text()) != job:
                raise ValueError("Source, selection or model changed. Use a fresh output directory.")
        else:
            write_json(marker, job)
        work.mkdir(mode=0o700, exist_ok=True)
        # Three float checkpoints plus nine stereo 24-bit WAVs and headers.
        saved = sum(f.stat().st_size for f in work.glob("*.npy") if not f.is_symlink())
        needed = frames * 54 + max(0, frames * 24 - saved) + 1024 * 1024
        if shutil.disk_usage(out).free < needed:
            raise ValueError("Not enough space for checkpoints and output files.")
        segments, stats = {}, {}
        for kind, path in paths.items():
            t = monotonic()
            segments[kind], reused = checkpoints(work, kind, path, mix, args.threads)
            stats[kind] = {"elapsed_s": round(monotonic() - t, 3), "reused": reused,
                           "segments": len(segments[kind])}
        staging = temp / "listen"
        staging.mkdir()
        gain = render(staging, mix, segments)
        size = sum(p.stat().st_size for p in staging.glob("*.wav"))
        if size != len(FILES) * (frames * 6 + 44):
            raise ValueError("Incomplete audio output")
        rss = resource.getrusage(resource.RUSAGE_SELF).ru_maxrss
        report = {**job, "duration_s": frames / RATE, "gain": gain, "audio_bytes": size,
                  "cpu_threads": args.threads, "passes": stats,
                  "elapsed_s": round(monotonic() - started, 3),
                  "peak_rss_bytes": rss if sys.platform == "darwin" else rss * 1024}
        write_json(staging / "report.json", report)
        staging.rename(listening)
        print(f"Ready: {frames/RATE:g} s, {size/1e6:.1f} MB of WAVs in {listening}")
        return report


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("input", type=Path)
    parser.add_argument("--models", type=Path, required=True, help="Verified local ONNX directory")
    parser.add_argument("--output", type=Path, required=True, help="New or interrupted trial folder")
    parser.add_argument("--start", type=float, default=0, help="Start in seconds (default 0)")
    parser.add_argument("--seconds", type=float, default=30, help="Maximum duration, default 30 s")
    parser.add_argument("--threads", type=int, default=1, help="CPU threads for inference, default 1")
    args = parser.parse_args()
    if not math.isfinite(args.start) or args.start < 0 or not 0 < args.seconds <= 7200 or args.threads < 1:
        parser.error("Use a nonnegative start, 0 < seconds <= 7200 and at least one thread.")
    os.umask(0o077)
    try:
        run(args)
    except KeyboardInterrupt:
        parser.exit(130, "Interrupted. Repeat the command to reuse completed segments.\n")
    except (ValueError, RuntimeError, OSError, subprocess.SubprocessError) as error:
        parser.exit(1, f"Trial failed: {error}\n")


if __name__ == "__main__":
    main()
