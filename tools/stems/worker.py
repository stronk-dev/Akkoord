"""Offline child of the local Partijen runner. Only the parent owns a job lease."""
import argparse
from contextlib import contextmanager
import fcntl
import hashlib
import json
import math
import os
from pathlib import Path
import re
import shutil
import subprocess as sp
import sys

import numpy as np

from separate import RATE, WINDOWS, load_model, separate
from trial import STEMS, write_json
from weights import MODELS, verify, digest

CPU_STEP = 30 * RATE
GPU_STEP = 300 * RATE
PAD = max(w[0] for w in WINDOWS.values())
MAX_FRAMES = 12 * 3600 * RATE
FF = ["ffmpeg", "-nostdin", "-v", "error", "-xerror", "-threads", "1",
      "-filter_threads", "1", "-filter_complex_threads", "1"]
RAW = ["-ar", str(RATE), "-ac", "8", "-f", "f32le"]
OUTPUTS = (*STEMS, *("no-" + name for name in STEMS))


def reserve(work, required):
    if shutil.disk_usage(work).free < (1 << 30) + required:
        raise SystemExit(75)  # Yield while retaining the existing checkpoints.


@contextmanager
def pipe(cmd, **kwargs):
    # In particular, never leave ffmpeg blocked on stdout after a yield.
    with sp.Popen(cmd, stderr=sp.DEVNULL, **kwargs) as p:
        try:
            yield p
            if p.stdin:
                p.stdin.close()
            if p.wait() != 0:
                raise RuntimeError("Audio conversion failed")
        finally:
            if p.poll() is None:
                p.kill()


def decoder(source):
    if not source.is_file():
        raise ValueError("Missing local recording")
    local = ["-protocol_whitelist", "file",
             "-format_whitelist", "wav,flac,mp3,ogg,mov,matroska,aac,aiff,caf",
             "-i", "file:" + str(source.resolve())]
    probe = json.loads(sp.check_output(
        ["ffprobe", "-v", "error", *local, "-select_streams", "a:0",
         "-show_entries", "stream=channels:format=duration", "-of", "json"],
        stderr=sp.DEVNULL))
    # Container length is for progress only. The decoded sample count is authoritative.
    duration = float(probe.get("format", {}).get("duration", 0))
    channels = probe["streams"][0]["channels"]
    mono = ["-af", "pan=stereo|c0=c0|c1=c0"] if channels == 1 else []
    cmd = [*FF, *local, "-map", "0:a:0", *mono, "-ar", str(RATE), "-ac", "2",
           "-f", "f32le", "pipe:1"]
    return cmd, duration


def identity(source, work):
    # A reusable directory belongs to just one recording and model set.
    # Individual checkpoints additionally verify their exact decoded context.
    marker = work / "identity.json"
    job = {"version": 1, "input": digest(source), "rate": RATE,
           "models": {k: m.sha256 for k, m in MODELS.items()}}
    if marker.exists():
        if json.loads(marker.read_text()) != job:
            raise ValueError("Work directory belongs to another input or model")
    else:
        write_json(marker, job)


def cached(path):
    try:
        meta = json.loads(path.with_suffix(".json").read_text())
        if (type(meta["frames"]) is int and 0 < meta["frames"] <= GPU_STEP and
                0 < meta["gain"] <= 1 and isinstance(meta["pcm"], str) and
                digest(path) == meta["sha256"]):
            return meta
    except (OSError, KeyError, TypeError, ValueError):
        pass
    return None


def estimate(kind, paths, args, mix, start, end, offset):
    # Release the session here so the two model arenas never compete for VRAM.
    infer = load_model(kind, paths[kind], args.threads, args.device)
    return separate(kind, infer, mix, start, end, offset)


def checkpoint(path, mix, start, end, offset, paths, args, pcm):
    # Store only four stereo signals. A shared reversible scale keeps loud
    # transients within 24-bit FLAC. The final encode applies one gain to all
    # segments, including all minus-one combinations.
    vocals, = estimate("vocals", paths, args, mix, start, end, offset)
    drums, bass = estimate("rhythm", paths, args, mix, start, end, offset)
    original = mix[:, start - offset:end - offset]
    tracks = (vocals, drums, bass, original - vocals - drums - bass)
    peak = max(float(np.max(np.abs(x))) for track in tracks for x in (track, original - track))
    if not math.isfinite(peak):
        raise ValueError("Invalid signal")
    gain = min(1., .99 / peak) if peak else 1.
    tmp = path.with_suffix(".tmp")
    with pipe([*FF, *RAW, "-i", "pipe:0", "-map_metadata", "-1", "-c:a", "flac",
               "-compression_level", "2", "-sample_fmt", "s32", "-threads", "1",
               "-f", "flac", "-y", str(tmp)], stdin=sp.PIPE) as encoder:
        for i in range(0, end - start, RATE):
            block = np.concatenate([t[:, i:i+RATE] for t in tracks])
            encoder.stdin.write((block.T * gain).astype("<f4").tobytes())
    tmp.replace(path)
    meta = {"frames": end - start, "pcm": pcm, "gain": gain, "sha256": digest(path)}
    write_json(path.with_suffix(".json"), meta)
    return meta


def advance(value):
    print(f"progress {value:.6f}", flush=True)
    if sys.stdin.readline(16) != "continue\n":
        raise SystemExit(75)


def process(args, paths, work):
    cmd, duration = decoder(args.input)
    step = CPU_STEP if args.device == "cpu" else GPU_STEP
    chunks = []
    start = offset = 0
    data = b""
    with pipe(cmd, stdout=sp.PIPE) as dec:
        while True:
            path = work / f"{start}.flac"
            meta = cached(path)
            # Follow an earlier device's valid checkpoint lengths on restart.
            size = meta["frames"] if meta else step
            want = (start - offset + size + PAD) * 8
            data += dec.stdout.read(want - len(data))
            if len(data) % 8:
                raise ValueError("Truncated stereo frame")
            available = offset + len(data) // 8
            if available <= start:
                break
            if available > MAX_FRAMES:
                raise ValueError("Recording exceeds twelve hours")
            end = min(start + size, available)
            pcm = hashlib.sha256(data).hexdigest()
            if not meta or meta["frames"] != end - start or meta["pcm"] != pcm:
                reserve(work, 26 * (end - start) + (2 << 20))
                mix = np.frombuffer(data, dtype="<f4").reshape(-1, 2).T
                if not np.isfinite(mix).all():
                    raise ValueError("Invalid input signal")
                meta = checkpoint(path, mix, start, end, offset, paths, args, pcm)
                del mix
            chunks.append((path, meta))
            start = end
            new_offset = max(0, start - PAD)
            data = data[(new_offset - offset) * 8:]
            offset = new_offset
            if available == end:
                progress = .95
            elif duration > 0:
                progress = min(.94, .95 * start / RATE / duration)
            else:
                progress = .9 * start / (start + GPU_STEP)
            advance(progress)
    if not chunks:
        raise ValueError("Empty recording")
    return chunks


def encoder_command(work):
    # One continuous AAC encoder per output. Restarting an encoder for each
    # checkpoint would introduce padding and cumulatively shift the timeline.
    filters = ["[0:a]asplit=8" + "".join(f"[s{i}]" for i in range(8))]
    outputs = []
    for i, name in enumerate(OUTPUTS):
        selected = [i] if i < 4 else [j for j in range(4) if j != i - 4]
        channels = ["+".join(f"c{2*j+k}" for j in selected) for k in (0, 1)]
        filters.append(f"[s{i}]pan=stereo|c0={channels[0]}|c1={channels[1]}[out{i}]")
        outputs += ["-map", f"[out{i}]", "-map_metadata", "-1", "-threads", "1",
                    "-c:a", "aac", "-b:a", "128k", "-movie_timescale", str(RATE),
                    "-movflags", "+faststart", "-f", "ipod", str(work / (name + ".m4a"))]
    return [*FF, *RAW, "-i", "pipe:0", "-filter_complex", ";".join(filters), "-y", *outputs]


def encode(work, chunks):
    total = sum(m["frames"] for _, m in chunks)
    reserve(work, total * 4 + (8 << 20))
    gain = min(m["gain"] for _, m in chunks)
    with pipe(encoder_command(work), stdin=sp.PIPE) as enc:
        for path, meta in chunks:
            frames = 0
            with pipe([*FF, "-f", "flac", "-i", str(path), *RAW, "pipe:1"], stdout=sp.PIPE) as dec:
                while data := dec.stdout.read(32 * RATE):
                    frames += len(data) // 32
                    if meta["gain"] != gain:
                        data = (np.frombuffer(data, "<f4") * (gain / meta["gain"])).astype("<f4").tobytes()
                    enc.stdin.write(data)
            if frames != meta["frames"]:
                raise ValueError("Checkpoint length mismatch")


def run(args):
    paths = {kind: verify(args.models, model) for kind, model in MODELS.items()}
    if args.check:
        sp.run(["ffprobe", "-version"], check=True, stdout=sp.DEVNULL)
        encoders = sp.check_output(["ffmpeg", "-v", "error", "-encoders"])
        if any(b" " + codec + b" " not in encoders for codec in (b"flac", b"aac")):
            raise RuntimeError("Missing codec")
        for kind, path in paths.items():
            load_model(kind, path, args.threads, args.device)
        return
    work = args.work
    work.mkdir(mode=0o700, exist_ok=True)
    if work.is_symlink() or work.stat().st_uid != os.getuid() or work.stat().st_mode & 0o077:
        raise ValueError("Work directory must be private")
    fd = os.open(work, os.O_RDONLY | os.O_DIRECTORY)
    try:
        fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
        cache = work / "checkpoints"
        cache.mkdir(mode=0o700, exist_ok=True)
        if cache.is_symlink() or any(f.is_symlink() for d in (work, cache) for f in d.iterdir()):
            raise ValueError("Unexpected symbolic link")
        identity(args.input, cache)
        chunks = process(args, paths, cache)
        encode(cache, chunks)
        for name in OUTPUTS:
            (cache / (name + ".m4a")).replace(work / (name + ".m4a"))
    finally:
        os.close(fd)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--models", type=Path, required=True)
    parser.add_argument("--input", type=Path)
    parser.add_argument("--work", type=Path)
    parser.add_argument("--device", default="cpu")
    parser.add_argument("--threads", type=int, default=1)
    parser.add_argument("--check", action="store_true")
    args = parser.parse_args()
    if not args.check and not (args.input and args.work):
        parser.error("--input and --work required")
    if args.threads < 1 or not re.fullmatch(r"cpu|cuda:[0-9]+", args.device):
        parser.error("Use positive threads and cpu or cuda:N")
    os.umask(0o077)
    try:
        run(args)
    except Exception as error:
        # Keep local paths, private metadata and decoder diagnostics out of job errors.
        parser.exit(1, f"Partijen failed ({type(error).__name__})\n")


if __name__ == "__main__":
    main()
