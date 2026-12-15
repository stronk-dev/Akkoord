# Optional timed chord catalog

Run `python3 internal/catalog/build.py [local.parquet]` with Python 3.10+ and DuckDB installed, then rebuild Akkoord. The converter fetches the pinned public file only when no path is supplied. The ignored compressed file is embedded when present. Without it, the song editor, progression input and LRCLIB import still work. No request goes to a catalog provider at runtime.

The data is separate from the application's Unlicense. The converted chord catalog is distributed under [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/). It adapts [Oliver Holloway, lmd_chords (2025)](https://huggingface.co/datasets/ohollo/lmd_chords), DOI 10.57967/hf/4219. We remove unused fields and no-chord markers, round to centiseconds, and index locally. Drafts may filter short changes and adjust timings. These are MIDI-derived estimates, not verified transcriptions.

Sources credited by the data publisher include Oliver Holloway's chord-extractor, Colin Raffel's Lakh MIDI Dataset (2016 thesis, Learning-Based Methods for Comparing Sequences, with Applications to Audio-to-MIDI Alignment and Matching), Bertin-Mahieux, Ellis, Whitman and Lamere, The Million Song Dataset (ISMIR 2011), and Mauch and Dixon, Approximate Note Transcription for the Improved Identification of Difficult Chords (ISMIR 2010, Chordino).
