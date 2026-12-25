# Developing Akkoord

A short start for working on the code. [CONTRIBUTING.md](CONTRIBUTING.md) covers pull requests and the test suites; [AGENTS.md](AGENTS.md) holds the full rules.

## Prerequisites

- [Go](https://go.dev), the version in [go.mod](go.mod). That is all you need to run the app.
- Node 22.18 or newer for the TypeScript tests. There are no npm dependencies.
- For browser tests, a Chromium-based browser (Chromium, Chrome or Brave; `CHROME=/path` if it isn't found).
- Optional: ffmpeg and ffprobe on `PATH`. Everything works without them; with them the server makes recording proxies, peaks and renders.

## Run it

```sh
make demo   # a populated band on a throwaway server
make dev    # your own local band in ./akkoord.db
```

**`make demo`** bundles the frontend, wipes `bin/demo/`, seeds *De Demoband* into it and serves on <http://127.0.0.1:8080>. The band has songs (originals from [testdata/](testdata) and public-domain songs), a set, rehearsals and gigs, generated recordings with chapters, and a channel with messages. It prints one single-use sign-in link per member. Sanne is a lid and the server admin; Jules, Noor and Finn are lids. Open each link in its own private window to see the band as that person. `DEMO_DB=path` keeps a demo database between runs; the seeder refuses a database that holds anything but the demo, so it can never fill a real server. It runs from the command line only (`akkoord demo`) and has no HTTP endpoint.

**`make dev`** bundles the frontend and serves `./akkoord.db` (`DATA=` overrides). On an empty database it first creates the band *Testband* and prints its invite link: open it, type a name, and you are its first lid, offered to become server admin. On later runs it prints a new sign-in link for the first account (valid an hour). One terminal is enough.

Both take `ADDR=127.0.0.1:9000` for another port. The server embeds `web/dist` at build time, so after a frontend change stop the server and run `make dev` again (there is no watch mode).

## Code map

| Path | What |
|---|---|
| [cmd/akkoord](cmd/akkoord) | The binary: serve, plus the operator subcommands (`invite`, `admin`, `machine`, `dev`, `demo`, …) |
| [internal/server](internal/server) | HTTP handlers (stdlib `net/http`); routes and auth in `server.go` |
| [internal/store](internal/store) | All SQL and the domain rules behind the handlers |
| [internal/db](internal/db) | Opening SQLite and running [migrations](internal/db/migrations) |
| [internal/demo](internal/demo) | The `make demo` seeder |
| [web/app.html](web/app.html), [web/src/app](web/src/app) | The one app shell and its views (TypeScript, no framework) |
| [web/src/music](web/src/music) | Pure music logic: parsing, transpose, voicings, scat; golden tests under `testdata/` |
| [web/i18n](web/i18n) | UI copy: `nl.json` first, then `en`, `de`, `fr` |
| [web/dist](web/dist) | The bundle `make web` writes. Committed |
| [test/e2e](test/e2e) | Browser scripts over CDP and [map.txt](test/e2e/map.txt), which maps source files to them |
| [testdata](testdata) | Fixtures and golden files; songs are original or public domain only |
| [docs](docs) | [DESIGN.md](docs/DESIGN.md) (read before structural changes), [UX.md](docs/UX.md), [RESEARCH.md](docs/RESEARCH.md) |

## Rules you must know

The full text is in [AGENTS.md](AGENTS.md#hard-rules). In short:

1. **Lyrics are never public.** Song text stays inside the band. A page without sign-in only ever gets the server-side *scat* rendering, never real lyrics hidden with CSS or JS.
2. **Scat is irreversible.** It depends on syllable counts, structure, repetition, chord anchors and a seed, never on letters or anything that could give the text back.
3. **A song is plain text** in the chords-over-lyrics `[Section]` format. Parsed structures are derived, never edited directly.
4. **Every save is a revision**, with its base revision; a save on a stale base never silently overwrites.
5. **No external services by default.** Core features work offline and self-hosted. Every outside request (lookups, embeds, push, mail, …) is opt-in and listed in AGENTS.md.

Also:

- Mutating API calls need the `X-Akkoord: 1` header (the CSRF guard).
- After changing `web/src`, run `make web` and commit `web/dist` with it; a Go test fails when it is stale.
- Migrations in `internal/db/migrations` are numbered without gaps: take the next number after the highest.
- UI text is Dutch, through keys in `web/i18n/nl.json` (and the other three languages). Code, comments, commits and docs are English.
- A new source file gets a line in [test/e2e/map.txt](test/e2e/map.txt); a Go test checks the map.

## Run one test

```sh
node --test web/src/music/chordname.test.ts                        # one TypeScript module
CGO_ENABLED=0 go test ./internal/demo -run TestSeedDemoBand         # one Go test
CHROME="/path/to/chrome" make e2e ARGS="--only songs"                   # one browser script
```

`make test` runs all Go and TypeScript tests. Prefer the [disposable remote runner](test/e2e/README.md#disposable-remote-run) for browser suites (`make e2e-remote ONLY=songs`); a local run starts headless browsers and servers on your machine.
