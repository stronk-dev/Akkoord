"""Offline adapters for the exact ONNX graphs in weights.py. Audio is [channel, time]."""
from contextlib import redirect_stdout
import os
import sys

import numpy as np

RATE = 44100
FFT, HOP = 2048, 441
HANN = np.hanning(FFT + 1)[:-1].astype(np.float32)  # periodic
# Window size, stride, fade length in samples. Each model sees the original mix.
WINDOWS = {
    "vocals": (352800, 176400, 35280),
    "rhythm": (343980, 257985, 85995),
}


def spectrum(audio):
    padded = np.pad(audio, ((0, 0), (FFT // 2, FFT // 2)), mode="reflect")
    frames = np.lib.stride_tricks.sliding_window_view(padded, FFT, axis=-1)[:, ::HOP]
    z = np.fft.rfft(frames * HANN).transpose(0, 2, 1)
    # L real, L imaginary, R real, R imaginary
    return np.ascontiguousarray(np.stack((z.real, z.imag), axis=1).reshape(1, 4, 1025, 801),
                                dtype=np.float32)


def waveform(spec):
    z = spec[0, ::2] + 1j * spec[0, 1::2]
    frames = np.fft.irfft(z.transpose(0, 2, 1), n=FFT) * HANN
    n = (frames.shape[1] - 1) * HOP
    audio = np.zeros((2, n + FFT), dtype=np.float32)
    norm = np.zeros(n + FFT, dtype=np.float32)
    power = HANN ** 2
    for i, frame in enumerate(frames.transpose(1, 0, 2)):
        region = slice(i * HOP, i * HOP + FFT)
        audio[:, region] += frame
        norm[region] += power
    keep = slice(FFT // 2, FFT // 2 + n)
    return audio[:, keep] / norm[keep]


def load_model(kind, path, threads, device="cpu"):
    os.environ["ORT_DISABLE_TELEMETRY"] = "1"
    import onnxruntime as ort
    ort.disable_telemetry_events()
    options = ort.SessionOptions()
    options.intra_op_num_threads = threads
    options.inter_op_num_threads = 1
    options.execution_mode = ort.ExecutionMode.ORT_SEQUENTIAL
    providers = ["CPUExecutionProvider"]
    # Keep runtime diagnostics out of the parent process's progress protocol.
    with redirect_stdout(sys.stderr):
        if device != "cpu":
            provider = "CUDAExecutionProvider"
            if provider not in ort.get_available_providers():
                raise RuntimeError("CUDA provider missing")
            ort.preload_dlls(directory="")
            providers = [(provider, {"device_id": int(device.removeprefix("cuda:")),
                                     "cudnn_conv_algo_search": "HEURISTIC"})]
        session = ort.InferenceSession(str(path), sess_options=options, providers=providers)
        session.disable_fallback()
        # The constructor can silently fall back before disable_fallback().
        if device != "cpu" and session.get_providers()[0] != provider:
            raise RuntimeError("CUDA initialization failed")

    def infer(audio):
        if kind == "vocals":
            out, = session.run(["stems_spec"], {"mix_spec": spectrum(audio)})
            if out.shape != (1, 4, 1025, 801):
                raise ValueError("Unexpected Mel-Band RoFormer output")
            return waveform(out)[None]
        out, = session.run(["stems"], {"mix": np.ascontiguousarray(audio[None])})
        if out.shape != (1, 4, 2, 343980):
            raise ValueError("Unexpected HT Demucs output")
        return out[0, :2]  # drums, bass. Discard its other and vocal estimates.

    return infer


def separate(kind, infer, mix, begin, end, offset=0):
    """Render [begin, end) using windows on a global grid, even after a restart.

    Neighbours evaluate the same boundary windows independently. The overlap
    blend is identical to one uninterrupted pass, with no silent edge samples.
    """
    width, step, fade = WINDOWS[kind]
    n = mix.shape[1] + offset
    result = np.zeros((1 if kind == "vocals" else 2, 2, end - begin), np.float32)
    norm = np.zeros(end - begin, np.float32)
    weight = np.ones(width, np.float32)
    weight[:fade] = np.linspace(0, 1, fade)
    weight[-fade:] = weight[:fade][::-1]
    # Centre the first crossfade outside the start of the clip.
    origin = -(width - step) // 2
    first = max(0, (begin - width - origin) // step + 1)
    for start in range(origin + first * step, end, step):
        left, right = max(start, 0), min(start + width, n)
        if left < offset:
            raise ValueError("Insufficient context before this segment")
        x = mix[:, left - offset:right - offset]
        if x.shape[1] < width:
            x = np.pad(x, ((0, 0), (left - start, start + width - right)), mode="reflect")
        y = infer(x)
        if y.shape != (*result.shape[:2], width) or not np.isfinite(y).all():
            raise ValueError(f"Invalid {kind} estimate at sample {start}")
        a, b = max(begin, left), min(end, right)
        src, dst = slice(a - start, b - start), slice(a - begin, b - begin)
        result[:, :, dst] += y[:, :, src] * weight[src]
        norm[dst] += weight[src]
    if not (norm > 0).all():
        raise ValueError("Gap between inference windows")
    result /= norm
    return result
