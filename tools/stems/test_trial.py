"""Synthetic tests including the real offline runtime with tiny local graphs."""
from dataclasses import replace
from io import BytesIO
from pathlib import Path
import tempfile
from types import SimpleNamespace
import unittest
import subprocess
import sys
from unittest.mock import patch
import wave

import numpy as np

import separate
import trial
import weights


def tiny_graph(kind, path):
    import onnx
    from onnx import helper as h, TensorProto as T
    # Half of the stereo spectrum, or a quarter and an eighth of the waveform.
    if kind == "vocals":
        name, result = "mix_spec", "stems_spec"
        source = target = [1, 4, 1025, 801]
        scale = h.make_tensor("scale", T.FLOAT, [1], [0.5])
    else:
        name, result = "mix", "stems"
        source, target = [1, 2, 343980], [1, 4, 2, 343980]
        scale = h.make_tensor("scale", T.FLOAT, [1, 4, 1, 1], [.25, .125, 0, 0])
    graph = h.make_graph([h.make_node("Mul", [name, "scale"], [result])], kind,
                         [h.make_tensor_value_info(name, T.FLOAT, source)],
                         [h.make_tensor_value_info(result, T.FLOAT, target)], [scale])
    model = h.make_model(graph, opset_imports=[h.make_opsetid("", 17)], ir_version=9)
    onnx.checker.check_model(model)
    onnx.save(model, path)


def read_wav(path):
    with wave.open(str(path), "rb") as f:
        assert (f.getframerate(), f.getnchannels(), f.getsampwidth()) == (44100, 2, 3)
        raw = np.frombuffer(f.readframes(f.getnframes()), "u1").reshape(-1, 2, 3)
    sample = raw.astype(np.int32) @ [1, 256, 65536]
    return np.where(sample >= 2**23, sample - 2**24, sample) / 8388607


class TrialTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.args = SimpleNamespace(input=self.root / "example.wav", models=self.root,
                                    output=self.root / "out", start=.25, seconds=1, threads=1)

    def signal(self, channels=2, rate=44100):
        data = np.random.default_rng(42).integers(-16000, 16000, (rate * 2, channels), dtype="<i2")
        with wave.open(str(self.args.input), "wb") as w:
            w.setparams((channels, 2, rate, 0, "NONE", ""))
            w.writeframes(data.tobytes())
        return data / 32768

    def test_cli_fails_closed_before_opening_audio(self):
        for args, message in [([], "Missing regular file"), (["--seconds", "nan"], "seconds"),
                              (["--start", "-1"], "start"), (["--threads", "0"], "thread")]:
            self.args.input.write_bytes(b"not media")
            result = subprocess.run(
                [sys.executable, "-B", trial.__file__, self.args.input, "--models", self.root,
                 "--output", self.args.output, *args], capture_output=True, text=True)
            self.assertNotEqual(result.returncode, 0)
            self.assertIn(message, result.stderr)
            self.assertFalse(self.args.output.exists())

    def test_unrelated_folder_is_preserved(self):
        self.signal()
        self.args.output.mkdir(mode=0o700)
        marker = self.args.output / "existing.txt"
        marker.write_text("unchanged")
        with patch("trial.verify"), self.assertRaisesRegex(ValueError, "not empty"):
            trial.run(self.args)
        self.assertEqual(marker.read_text(), "unchanged")

    def test_graphs_to_listening_set(self):
        original = self.signal()
        exports = {}
        for kind, export in weights.MODELS.items():
            path = self.root / export.filename
            tiny_graph(kind, path)
            exports[kind] = replace(export, size=path.stat().st_size, sha256=weights.digest(path))
        with patch.dict(weights.MODELS, exports), patch("socket.socket.connect", side_effect=AssertionError):
            report = trial.run(self.args)
            with self.assertRaisesRegex(ValueError, "complete"):
                trial.run(self.args)
        self.assertEqual(report["frames"], 44100)
        self.assertEqual(report["gain"], 1)
        folder = self.args.output / "listen"
        outputs = {k: read_wav(folder / f"{k}.wav") for k in trial.FILES}
        mix = outputs["mix"]
        np.testing.assert_allclose(mix, original[11025:55125], atol=2e-7)
        for k, scale in zip(trial.STEMS, [.5, .25, .125, .125], strict=True):
            np.testing.assert_allclose(outputs[k], mix * scale, atol=6e-7)
            np.testing.assert_allclose(outputs[k] + outputs["no-" + k], mix, atol=3e-7)
        np.testing.assert_allclose(sum(outputs[k] for k in trial.STEMS), mix, atol=4e-7)
        self.assertNotIn(str(self.args.input), (folder / "report.json").read_text())

    def test_mono_resample_and_eof(self):
        self.signal(channels=1, rate=16000)
        x = trial.decode(self.args.input, self.root / "mix", 1.5, 8)
        self.assertEqual(x.shape, (2, 22050))
        np.testing.assert_array_equal(x[0], x[1])
        with self.assertRaisesRegex(ValueError, "No complete"):
            trial.decode(self.args.input, self.root / "empty", 3, 10)

    def test_window_seams_stay_on_the_same_sample(self):
        # A window-position-dependent estimate reveals any chunk-relative shift.
        x = np.random.default_rng(1).random((2, 962501), dtype=np.float32)
        for kind, (width, _, _) in separate.WINDOWS.items():
            ramp = np.linspace(.1, .9, width, dtype=np.float32)

            def infer(chunk):
                y = chunk * ramp
                return np.stack([y] if kind == "vocals" else [y, -y])

            whole = separate.separate(kind, infer, x, 0, x.shape[1])
            mid = 457739
            parts = [separate.separate(kind, infer, x, a, b)
                     for a, b in [(0, mid), (mid, x.shape[1])]]
            np.testing.assert_array_equal(whole, np.concatenate(parts, axis=2))
            self.assertTrue(np.all(whole[0, :, [0, -1]] > 0))

    def test_corrupt_weights_cannot_start(self):
        self.signal()
        with patch("trial.decode") as decode, patch("trial.load_model") as load:
            with self.assertRaisesRegex(ValueError, "Missing"):
                trial.run(self.args)
            (self.root / weights.MODELS["vocals"].filename).write_bytes(b"bad")
            with self.assertRaisesRegex(ValueError, "SHA-256"):
                trial.run(self.args)
            decode.assert_not_called()
            load.assert_not_called()

    def test_download_is_explicit_atomic_and_pinned(self):
        model = replace(weights.MODELS["rhythm"], size=3,
                        sha256="ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad")
        for content in [b"abcx", b"xyz", b"abc"]:
            response = BytesIO(content)
            response.url = model.url
            with patch("urllib.request.urlopen", return_value=response):
                if content == b"abc":
                    path = weights.install(self.root, model)
                    self.assertEqual(path.read_bytes(), content)
                else:
                    with self.assertRaises(ValueError):
                        weights.install(self.root, model)
                    self.assertEqual(list(self.root.iterdir()), [])
        path.write_bytes(b"abd")
        with patch("urllib.request.urlopen") as fetch, self.assertRaisesRegex(ValueError, "SHA-256"):
            weights.install(self.root, model)
        fetch.assert_not_called()

    def test_resume_rechecks_data_and_retains_common_gain(self):
        self.signal()
        # The first window completes, then inference is interrupted.
        calls = 0

        def fail_second(x):
            nonlocal calls
            calls += 1
            if calls == 2:
                raise KeyboardInterrupt
            return np.stack([x * 3])

        def load(kind, *args):
            return lambda x: np.stack([x * 3] if kind == "vocals" else [x * .25, x * .125])

        with patch.object(trial, "SEGMENT", 22050), patch("trial.verify", return_value=self.root):
            with patch("trial.load_model", return_value=fail_second), self.assertRaises(KeyboardInterrupt):
                trial.run(self.args)
            self.assertFalse((self.args.output / "listen").exists())
            with patch.object(self.args, "start", .2), self.assertRaisesRegex(ValueError, "changed"):
                trial.run(self.args)
            with patch("trial.load_model", side_effect=load):
                report = trial.run(self.args)
            self.assertEqual(report["passes"]["vocals"]["reused"], 1)
            self.assertLess(report["gain"], 1)
            folder = self.args.output / "listen"
            mix = read_wav(folder / "mix.wav")
            np.testing.assert_allclose(read_wav(folder / "vocals.wav"), mix * 3, atol=5e-7)
            # Damaged segment data cannot be silently reused.
            work = self.args.output / "checkpoints"
            (work / "vocals-0.npy").write_bytes(b"broken")
            with patch("trial.load_model", side_effect=load):
                _, reused = trial.checkpoints(work, "vocals", None, mix.T, 1)
            self.assertEqual(reused, 1)

    def test_invalid_signal_is_never_published(self):
        self.signal()
        with patch("trial.verify"), patch("trial.load_model", return_value=lambda x: x[None] * np.nan):
            with self.assertRaisesRegex(ValueError, "Invalid vocals"):
                trial.run(self.args)
        self.assertFalse((self.args.output / "listen").exists())


if __name__ == "__main__":
    unittest.main()
