# Running Akkoord yourself

Akkoord is one Go binary with the web app embedded and a SQLite database next to it. One small server, or a spare machine, is enough for a handful of bands. This guide uses placeholder names: replace `akkoord.example` with your own address.

Background: [docs/DESIGN.md](docs/DESIGN.md) (§6 sign-in and admin, §9 recordings, §9b photos and videos).

## Requirements

- **To run:** Linux, macOS or Windows; amd64 or arm64. No other software is needed. Memory and CPU use are small; disk space is mostly recordings (a 2-hour WAV is about 1.2 GB) and photos and videos.
- **To build:** Go (the version in [go.mod](go.mod)). The web bundle (`web/dist`) is committed, so Node isn't needed to build. Node is only used for the tests.
- **For other people to use it:** a domain name and a reverse proxy with HTTPS (below). Passkeys only work over HTTPS on a real hostname, or on `localhost`.
- **Optional:** `ffmpeg` and `ffprobe` (below), [Litestream](https://litestream.io) for database backups.

The core works without any external service. Akkoord sends no telemetry and checks for no updates. What a browser may load from elsewhere is listed in [AGENTS.md](AGENTS.md) (rule 5): Google Fonts, and, for signed-in members only, the LRCLIB lookup in the song importer and the YouTube and Spotify players.

## Build and run

```sh
git clone https://github.com/stronk-dev/Akkoord.git
cd Akkoord
make build                 # bin/akkoord (CGO_ENABLED=0, a static binary)
bin/akkoord -addr 127.0.0.1:8080 -data /var/lib/akkoord/akkoord.db -public-url https://akkoord.example
```

For another platform: `CGO_ENABLED=0 GOOS=linux GOARCH=arm64 go build -trimpath -o akkoord ./cmd/akkoord`. `make build-linux` makes `bin/akkoord-linux-amd64`.

The first start creates the database and applies every migration. Check it is up: `curl http://127.0.0.1:8080/healthz` answers `ok`.

### The first band and the first admin

There is no open sign-up. On a fresh server, make the first band and its setup link:

```sh
bin/akkoord invite -data /var/lib/akkoord/akkoord.db -base-url https://akkoord.example -new-workspace "De Band"
```

Open the printed link. The first account that joins through it is offered *Maak mij beheerder* once (Ik → Account). Later, or on a server that already runs, `akkoord admin claim -data …` prints a one-time code that a signed-in account can type under Ik → Account to become an admin. `akkoord admin help` lists the other admin commands; the same tools are in the app at `/beheer`.

After that, members invite each other in the app, and new bands can ask for a place through *Band aanvragen* (`/aanvragen`), which an admin approves.

### Flags

| Flag | Default | What it does |
|---|---|---|
| `-addr` | `127.0.0.1:8080` | Listen address. Keep it on localhost behind a reverse proxy. |
| `-data` | `akkoord.db` | The SQLite database. |
| `-public-url` | `$AKKOORD_PUBLIC_URL` | The address people use, e.g. `https://akkoord.example`. Passkeys need it (its host is the relying party). |
| `-recordings` | `recordings/` next to the database | Session recordings (audio files). |
| `-max-recording-mb` | 2048 | Largest recording upload. |
| `-media` | `media/` next to the database | Session photos and videos. |
| `-media-max-file` | 4096 | Largest photo or video upload in MB (0: no limit). |
| `-media-band-quota` | 500 | Photos and videos per band in GB (0: no limit). |
| `-media-url` | off | A separate media origin that bypasses a CDN, with signed short-lived URLs. |
| `-ffmpeg`, `-ffprobe` | on `PATH` | Paths, or `none` to switch off. |
| `-check-migrations` | | Rehearse an upgrade on a private temporary copy of the database and exit. |

Environment: `AKKOORD_PUBLIC_URL` (the default for `-public-url`), and `AKKOORD_TRUSTED_PROXY`: the address of your reverse proxy as Akkoord sees it (e.g. `127.0.0.1`). Only requests from that address may set the client address with `X-Real-IP`, which the rate limits on sign-in, invites and *Band aanvragen* use.

`akkoord -h` and `akkoord admin help` print the full list.

### As a systemd service

[deploy/deploy.sh](deploy/deploy.sh) is what the project's own server uses: it builds for Linux, copies the binary over SSH, creates a system user `akkoord`, installs the hardened unit [deploy/akkoord.service.in](deploy/akkoord.service.in) (data in `/var/lib/akkoord`), rehearses the migrations and restarts. Put your host in the gitignored `deploy/deploy.env` (copy [deploy/deploy.env.example](deploy/deploy.env.example)), then `make deploy`. `make invite` and `make admin ARGS=…` run the CLI on that host.

### With Docker

A [Dockerfile](Dockerfile) and [compose.yaml](compose.yaml) are included for building locally. No image is published; build it yourself:

```sh
docker build -t akkoord .                          # distroless, non-root, no ffmpeg
docker build -t akkoord:ffmpeg --target ffmpeg .   # Debian slim with ffmpeg
docker compose up -d --build                       # data, recordings and media in named volumes
docker compose exec akkoord akkoord invite -data /data/akkoord.db -base-url https://akkoord.example -new-workspace "De Band"
```

The container listens on port 8080; compose publishes it on `127.0.0.1` only, for your reverse proxy. Set `AKKOORD_PUBLIC_URL` in compose.yaml. The volumes are `/data` (the database), `/recordings` and `/media`; back them up as below.

## Reverse proxy and HTTPS

Akkoord speaks plain HTTP and expects a reverse proxy in front for TLS. Any proxy works (Caddy, Nginx, Traefik, a tunnel). What matters:

- **Forward the scheme.** Send `X-Forwarded-Proto: https`, so session cookies are marked secure. The app trusts this header because it only listens on localhost: don't expose its port to the network directly.
- **Forward the client address** in `X-Real-IP` and set `AKKOORD_TRUSTED_PROXY`, or every visitor shares one rate limit.
- **Body size.** Recordings, photos and videos are uploaded in 16 MiB chunks: allow at least 32 MiB for `/api/recordings/{id}/chunk` and `/api/media/{id}/chunk` (in Nginx: `client_max_body_size 32m;` in a location for those paths). A proxy 413 leaves the upload stuck at 0%.
- **Long-lived responses.** `/api/live` is a server-sent event stream: turn off response buffering for it and allow long read timeouts (in Nginx: `proxy_buffering off; proxy_read_timeout 1h;`).
- **Range requests** for `/api/recordings/…` must pass through unchanged (no compression, no buffering of whole files).
- **Caching.** Bundles under `/assets/` are content-hashed and served `immutable`; HTML is `no-cache, no-transform`; `/api` is `no-store`. A CDN can follow these headers as they are.

A minimal Caddy site, for example:

```
akkoord.example {
	reverse_proxy 127.0.0.1:8080 {
		header_up X-Real-IP {remote_host}
		flush_interval -1
	}
}
```

### Anubis (optional)

The *Band aanvragen* form already carries its own proof of work, so [Anubis](https://github.com/TecharoHQ/anubis) isn't needed. If you put it in front anyway, let these paths through unchallenged, or the app, calendars and links break: `/api/*`, `/assets/*`, `/brand/*`, `/cal/*` (calendar apps run no JavaScript), share links `/s/*`, invites `/i/*`, device codes `/d/*`, pairing `/koppel/*`, `/sw.js`, `/manifest.webmanifest`, `/favicon.ico`, `/healthz`, `/.well-known/*`, and a separate media origin if you use one. An example policy is in [DESIGN §6.4](docs/DESIGN.md#64-admin-tooling-no-open-sign-up-band-aanvragen-dec-2026).

## ffmpeg (optional)

With `ffmpeg` and `ffprobe` on the server, Akkoord makes listening proxies, zoomable waveforms and condensed renders of recordings, and thumbnails and small copies of videos. Without them everything still works: recordings are analysed and exported in the browser, and videos play as uploaded. The log says which mode it runs in at startup. Install it from your distribution (`apt install ffmpeg`) and restart; `-ffmpeg none -ffprobe none` switches it off.

## Backups

Three things to back up, separately:

1. **The database** (`akkoord.db`): songs, revisions, setlists, the planner, conversations, accounts. Use [Litestream](https://litestream.io) to replicate it continuously to object storage or another disk. Don't copy the file while the server runs (it uses WAL mode): use Litestream, or `sqlite3 akkoord.db ".backup backup.db"`.
2. **Recordings** (`recordings/`): Litestream doesn't cover them. Files are written once and renamed into place when complete, so a nightly rsync is enough:
   ```sh
   rsync -a --delete --exclude '*.part' /var/lib/akkoord/recordings/ backup:akkoord-recordings/
   ```
   The derived `*.proxy.webm`, `*.peaks.*` and `*.chapter-*.webm` can be excluded too: a server with ffmpeg makes them again at startup.
3. **Photos and videos** (`media/`), the same way:
   ```sh
   rsync -a --delete --exclude '*.part' /var/lib/akkoord/media/ backup:akkoord-media/
   ```
   Keep `.urlkey` if you use `-media-url`. `*.d.jpg`, `*.t.jpg`, `*.p.jpg` and `*.s.mp4` are derived and can be excluded.

A database restored without its files leaves recordings that don't play; files without their rows are orphans that can be deleted. **Practise a restore** once: restore all three into a scratch directory, start a second instance on another port with `-data`, `-recordings` and `-media` pointing there, and play a recording.

## Upgrades and migrations

```sh
git pull
make build
bin/akkoord -check-migrations -data /var/lib/akkoord/akkoord.db   # rehearses on a private copy
# then stop the service, swap the binary, start it
```

- Migrations are numbered SQL files in [internal/db/migrations](internal/db/migrations), applied in order at startup, each in its own transaction. They are **forward only**: there is no downgrade. **Back up before upgrading.**
- A binary refuses to start on a database newer than itself, so an accidental downgrade fails safely instead of damaging data.
- `deploy/deploy.sh` runs `-check-migrations` before it swaps the binary and keeps the old one if the check fails.
- There are no releases or tags yet: run the latest `master`. Developer-facing changes are noted in [docs/CHANGELOG.md](docs/CHANGELOG.md).

## Security

Report vulnerabilities privately: see [SECURITY.md](SECURITY.md). Each server answers `/.well-known/security.txt` with the project's contact. Keep the server and Go up to date, and keep the listen address on localhost.
