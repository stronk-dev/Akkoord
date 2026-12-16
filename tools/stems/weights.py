"""Install the two operator-selected exports. Only --download uses the network."""
import argparse
import hashlib
import os
from dataclasses import dataclass
from pathlib import Path
import tempfile


@dataclass(frozen=True)
class Export:
    repo: str
    revision: str
    filename: str
    size: int
    sha256: str

    @property
    def url(self):
        return f"https://huggingface.co/{self.repo}/resolve/{self.revision}/{self.filename}"


MODELS = {
    "vocals": Export("audiojs/mel-roformer", "c1aba02c00a0bee852d6754fe6ede8164f90a4b3",
                     "mel-roformer.fp16.onnx", 464050097,
                     "adcbbb826f12453fbb86652b503242d565a9c81cdef1bca2fe0e54752eba91ef"),
    "rhythm": Export("StemSplitio/htdemucs-onnx", "d54ed9eb60e258ea82131c6ee14578628816456a",
                     "htdemucs_fp16weights.onnx", 165612636,
                     "d05c269d0178d2a72ad484b10b11dd370193fc923201c3b27a99f848745db70a"),
}


def digest(path):
    with path.open("rb") as f:
        return hashlib.file_digest(f, "sha256").hexdigest()


def verify(directory, model):
    path = directory / model.filename
    if not path.is_file() or path.is_symlink():
        raise ValueError(f"Missing regular file {model.filename}. Run weights.py separately.")
    if path.stat().st_size != model.size or digest(path) != model.sha256:
        raise ValueError(f"Incorrect size or SHA-256 for {model.filename}. Check the model directory.")
    return path


def install(directory, model):
    from urllib.request import urlopen
    directory.mkdir(mode=0o700, parents=True, exist_ok=True)
    target = directory / model.filename
    if target.exists() or target.is_symlink():
        return verify(directory, model)
    with tempfile.NamedTemporaryFile(dir=directory) as tmp:
        with urlopen(model.url, timeout=90) as response:
            if not response.url.startswith("https://"):
                raise ValueError("Expected HTTPS for model download")
            while chunk := response.read(1024 * 1024):
                if tmp.tell() + len(chunk) > model.size:
                    raise ValueError("Model exceeds the pinned size")
                tmp.write(chunk)
        tmp.flush()
        if tmp.tell() != model.size or digest(Path(tmp.name)) != model.sha256:
            raise ValueError(f"Download failed verification for {model.filename}")
        os.link(tmp.name, target)  # Atomic, and never replace an existing file.
    return target


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("directory", type=Path)
    parser.add_argument("--download", action="store_true", help="Fetch missing exports (630 MB)")
    args = parser.parse_args()
    for model in MODELS.values():
        try:
            (install if args.download else verify)(args.directory, model)
        except (OSError, ValueError) as error:
            parser.exit(1, f"{model.filename}: {error}\n")
        print(f"Verified {model.filename}")
