"""Private, synthetic-only integration checks for the production engine."""
import json
from pathlib import Path
import subprocess as sp
import sys
import tempfile
import unittest
from unittest.mock import patch
import wave

import numpy as np

import separate
from test_trial import tiny_graph
import weights
import worker

# The actual CLI uses the immutable upstream hashes. Override them exclusively
# in this subprocess test harness to exercise the exact application entry point.
FIXTURE = """
from dataclasses import replace
from pathlib import Path
import sys, worker, weights
for kind, model in weights.MODELS.items():
    path = Path(sys.argv[2]) / model.filename
    weights.MODELS[kind] = replace(model, size=path.stat().st_size, sha256=weights.digest(path))
worker.CPU_STEP = 45347
worker.main()
"""


class WorkerTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.source = self.root / "sample"
        self.work = self.root / "job"
        self.cmd = [sys.executable, "-B", "-c", FIXTURE, "--models", self.root]
        for kind, model in weights.MODELS.items():
            tiny_graph(kind, self.root / model.filename)
        seconds = np.arange(2 * 44100 + 135) / 44100
        signal = np.column_stack([np.sin(2 * np.pi * freq * seconds) for freq in (440, 220)]) * .5
        with wave.open(str(self.source), "wb") as w:
            w.setparams((2, 2, 44100, 0, "NONE", ""))
            w.writeframes((signal * 32767).astype("<i2").tobytes())
        self.signal = signal

    def cli(self, resume=True, expect=0):
        result = sp.run([*self.cmd, "--input", self.source, "--work", self.work],
                        input="continue\n" * 4 if resume else "", capture_output=True,
                        text=True, cwd=Path(__file__).parent, timeout=30)
        self.assertEqual(result.returncode, expect, result.stderr)
        return result.stdout.splitlines()

    def test_check_and_yield_before_encoding(self):
        result = sp.run([*self.cmd, "--check"], cwd=Path(__file__).parent, capture_output=True)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(result.stdout, b"")
        self.assertEqual(len(self.cli(resume=False, expect=75)), 1)
        checkpoint = self.work / "checkpoints" / "0.flac"
        mtime = checkpoint.stat().st_mtime_ns
        self.assertFalse(any(self.work.glob("*.m4a")))
        progress = self.cli()
        self.assertEqual(checkpoint.stat().st_mtime_ns, mtime)
        self.assertEqual(len(progress), 2)
        self.assertEqual(progress, sorted(progress))
        self.assertEqual(progress[-1], "progress 0.950000")
        for name, frac in zip(worker.OUTPUTS, [.5, .25, .125, .125, .5, .75, .875, .875], strict=True):
            path = self.work / (name + ".m4a")
            data = path.read_bytes()
            self.assertLess(data.index(b"moov"), data.index(b"mdat"))
            probe = json.loads(sp.check_output(
                ["ffprobe", "-v", "error", "-i", "pipe:0", "-show_streams", "-of", "json"], input=data))
            stream, = probe["streams"]
            self.assertEqual((stream["codec_name"], stream["channels"], stream["sample_rate"]),
                             ("aac", 2, "44100"))
            self.assertEqual(stream["duration_ts"], len(self.signal))
            raw = sp.check_output(["ffmpeg", "-v", "error", "-i", path, "-f", "f32le", "pipe:1"])
            decoded = np.frombuffer(raw, "<f4").reshape(-1, 2)[:len(self.signal)]
            # A common clock and level on both sides of a non-AAC-aligned cut.
            for region in [slice(None), slice(44000, 47000)]:
                error = decoded[region] - self.signal[region] * frac
                self.assertLess(float(np.sqrt(np.mean(error**2))), .015, name)

    def test_corrupt_checkpoint_repaired_and_wrong_source_rejected(self):
        self.cli(resume=False, expect=75)
        checkpoint = self.work / "checkpoints" / "0.flac"
        digest = weights.digest(checkpoint)
        checkpoint.write_bytes(b"bad")
        self.cli(resume=False, expect=75)
        self.assertEqual(weights.digest(checkpoint), digest)
        self.source.write_bytes(b"other")
        self.assertEqual(self.cli(expect=1), [])

    def test_low_disk_yields_and_preserves_input(self):
        before = weights.digest(self.source)
        with patch("worker.shutil.disk_usage") as usage, self.assertRaises(SystemExit) as exit:
            usage.return_value.free = (1 << 30) + 32
            worker.reserve(self.root, 33)
        self.assertEqual(exit.exception.code, 75)
        self.assertEqual(before, weights.digest(self.source))

    def test_changing_work_symlink_does_not_follow_it(self):
        self.work.mkdir(mode=0o700)
        (self.work / "checkpoints").symlink_to(self.root, target_is_directory=True)
        self.assertEqual(self.cli(expect=1), [])
        self.assertFalse((self.root / "identity.json").exists())

    def test_context_matches_whole_signal(self):
        x = np.random.default_rng(42).random((2, 27 * separate.RATE), dtype=np.float32)
        for kind, (width, _, _) in separate.WINDOWS.items():
            ramp = np.linspace(.1, .9, width, dtype=np.float32)

            def infer(chunk):
                y = chunk * ramp
                return np.stack([y] if kind == "vocals" else [y, -y])

            whole = separate.separate(kind, infer, x, 0, x.shape[1])
            start, end = 554893, 749920
            offset = start - worker.PAD
            part = separate.separate(kind, infer, x[:, offset:end + worker.PAD], start, end, offset)
            np.testing.assert_array_equal(part, whole[:, :, start:end])

    def test_no_cpu_fallback_when_cuda_selected(self):
        with patch("onnxruntime.get_available_providers", return_value=["CPUExecutionProvider"]):
            with self.assertRaisesRegex(RuntimeError, "CUDA provider"):
                separate.load_model("vocals", self.root, 1, "cuda:0")
        with patch("onnxruntime.get_available_providers", return_value=["CUDAExecutionProvider"]), \
                patch("onnxruntime.preload_dlls"), patch("onnxruntime.InferenceSession") as create:
            create.return_value.get_providers.return_value = ["CPUExecutionProvider"]
            with self.assertRaisesRegex(RuntimeError, "CUDA initialization"):
                separate.load_model("vocals", self.root, 1, "cuda:2")
            self.assertEqual(create.call_args.kwargs["providers"][0][1]["device_id"], 2)


if __name__ == "__main__":
    unittest.main()
