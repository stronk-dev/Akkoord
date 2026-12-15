# Kickoff prompt (paste into your local agent, then delete this file)

We're starting **Akkoord** in this repo (github.com/stronk-dev/akkoord): a private collaboration tool for our band — chord grips, voicing sheets, songs, setlists, share links — as a single self-hosted Go binary for akkoord.stronk.rocks.

Read first, in this order: `AGENTS.md`, `docs/DESIGN.md`, `docs/ROADMAP.md`, `docs/RESEARCH.md`. Also read `web/akkoordkaart.html` (the current app, all music logic lives in its script) and skim `~/repos/chordTabsToPrintables` (my older Python parser: `lib/dataStructures.py` has the line classifier and fit-to-page logic).

Then do **Phase 0** from the roadmap only:
1. Go module + `cmd/akkoord` serving `web/` via `embed`, with `web/akkoordkaart.html` at `/`, unchanged.
2. SQLite (modernc, no CGO) with a migrations folder and the first-cut tables from DESIGN.md §7.
3. Makefile with run/build/test; `deploy/` with a systemd unit and a Caddy snippet.

Before writing code, reply with a short plan and any disagreements with the design. Don't start Phase 1 until I've reviewed Phase 0. Respect the hard rules in AGENTS.md (no public lyrics, no copyrighted lyrics in testdata).
