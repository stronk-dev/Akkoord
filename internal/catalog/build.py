"""Build the optional local catalog. Run explicitly, never at app startup.
Requires Python 3 and duckdb. Pass a local Parquet file or fetch the pinned release.
"""
import gzip
import hashlib
import pathlib
import sys
import tempfile
import urllib.request
import duckdb

SOURCE = "https://huggingface.co/datasets/ohollo/lmd_chords/resolve/main/data/train-00000-of-00001.parquet"
SHA256 = "c2d023a6ab94879aace698badff52c60db5a613bce3e9a9d8cff5295ac7f251d"
OUT = pathlib.Path(__file__).parent / "data" / "lmd.tsv.gz"


def build(src):
    if hashlib.sha256(src.read_bytes()).hexdigest() != SHA256:
        raise ValueError("Unexpected LMD release. Check the dataset and license before updating the checksum.")
    rows = duckdb.connect().execute(
        "SELECT track_id, artist, title, chords FROM read_parquet(?) ORDER BY track_id", [str(src)]
    )
    count = 0
    tmp = OUT.with_suffix(".tmp")
    with tmp.open("wb") as file, gzip.GzipFile(filename="", fileobj=file, mode="wb", mtime=0) as out:
        while batch := rows.fetchmany(128):
            for track, artist, title, chords in batch:
                artist, title = [" ".join((s or "").split()) for s in (artist, title)]
                times = [round(t * 100) for t in chords["timestamp"]]
                if not artist or not title or not times or times[-1] <= 0:
                    continue
                changes = [f"{t}:{c}" for t, c in zip(times, chords["symbol"], strict=True) if c != "N"]
                if changes:
                    out.write(f"{track}\t{artist}\t{title}\t{times[-1]}\t{' '.join(changes)}\n".encode())
                    count += 1
    tmp.replace(OUT)
    print(f"{count} timed chord charts in {OUT}")


if __name__ == "__main__":
    if len(sys.argv) == 2:
        build(pathlib.Path(sys.argv[1]))
    else:
        with tempfile.TemporaryDirectory() as d:
            src = pathlib.Path(d) / "lmd.parquet"
            urllib.request.urlretrieve(SOURCE, src)
            build(src)
