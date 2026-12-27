# Running Akkoord yourself

Akkoord is one Go binary with the web app embedded and a SQLite database next to it. One small server, or a spare machine, is enough for a handful of bands. This guide uses placeholder names: replace `akkoord.example` with your own address.

To open a screen, append its path to your Akkoord server address. For example, `/beheer` opens the admin dashboard.

Background: [docs/DESIGN.md](docs/DESIGN.md) (§6 sign-in and admin, §9 recordings, §9b photos and videos).

This guide has two parts, the same two the app shows on Beheer → Overzicht (`/beheer?tab=overzicht`) under *Server inrichten*:

- **[Eenvoudig](#eenvoudig)**: one server, the way most bands run it. Docker (or the binary), a domain with HTTPS in front, a contact and a backup. When the *Basis* card in Beheer reads *Aan*, your server is ready and the card folds away.
- **[Uitgebreid](#uitgebreid)**: everything optional. The modules Beheer lists under *Uitbreidingen* (e-mail, push, song lookup keys, Spotify, the catalogue, the public agenda) and the infrastructure beyond one box (S3, linked machines, video and live via Frameworks, Litestream, verified upgrades). Beheer keeps the Machines tab and the Video card out of sight until you set one of those up.

# Eenvoudig

What one server needs, in order. Beheer checks the five Basis items from your own browser: the public address, HTTPS, the reverse proxy, your name and contact, and a backup.

## Requirements

- **To run:** Linux, macOS or Windows; amd64 or arm64. No other software is needed. Memory and CPU use are small; disk space is mostly recordings (a 2-hour WAV is about 1.2 GB) and photos and videos.
- **To build:** Go (the version in [go.mod](go.mod)). The web bundle (`web/dist`) is committed, so Node isn't needed to build. Node is only used for the tests.
- **For other people to use it:** a domain name and a reverse proxy with HTTPS (below). Passkeys only work over HTTPS on a real hostname, or on `localhost`.
- **A backup folder:** a second disk, USB disk or NAS share mounted on the server; Akkoord fills it ([Backups](#backups)).
- **Optional:** `ffmpeg` and `ffprobe` (below), [Litestream](https://litestream.io) for database backups (see [Uitgebreid](#backups-with-litestream)).
- **Or:** Docker, with the published images ([below](#with-docker)).

The core works without any external service. Akkoord sends no telemetry and checks for no updates unless an admin switches on the [optional version check](#the-optional-version-check) (off by default). The [abuse lists](#afweer-the-abuse-defences) (disposable mail domains, Tor exits, an MX check) are likewise off until an admin switches them on. What a browser may load from elsewhere is listed in [AGENTS.md](AGENTS.md) (rule 5): for signed-in members only, the LRCLIB lookup in the song importer and the YouTube and Spotify players. Fonts ship with the binary.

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

Open the printed link. The first account that joins through it is offered *Maak mij beheerder* once (Ik → Instellingen → Account (`/ik/instellingen#account`)). Later, or on a server that already runs, `akkoord admin claim -data …` prints a one-time code that a signed-in account can type under Ik → Instellingen → Account (`/ik/instellingen#account`) to become an admin. `akkoord admin help` lists the other admin commands; the same tools are in the app at `/beheer`.

After that, members invite each other in the app, and new bands can ask for a place through *Band aanvragen* (`/aanvragen`), which an admin approves.

### Flags

| Flag | Default | What it does |
|---|---|---|
| `-addr` | `127.0.0.1:8080` | Listen address. Keep it on localhost behind a reverse proxy. |
| `-data` | `akkoord.db` | The SQLite database. |
| `-public-url` | `$AKKOORD_PUBLIC_URL` | The address people use, e.g. `https://akkoord.example`. Passkeys need it (its host is the relying party). |
| `-recordings` | `recordings/` next to the database | Session recordings (audio files). |
| `-max-recording-mb` | 2048 | Largest recording upload. |
| `-recording-reserve-mib` | `$AKKOORD_RECORDING_RESERVE_MIB` or 256 | Keep this many MiB free on the local recordings volume. Use a positive whole number. An explicit flag takes precedence. |
| `-media` | `media/` next to the database | Session photos and videos. |
| `-media-max-file` | 4096 | Largest photo or video upload in MB (0: no limit). |
| `-media-band-quota` | 500 | Photos and videos per band in GB (0: no limit). |
| `-ffmpeg`, `-ffprobe` | on `PATH` | Paths, or `none` to switch off. |
| `-check-migrations` | | Rehearse an upgrade on a private temporary copy of the database and exit. |
| `-backup-stamp` | off | A file your own backup job touches after each successful run; Beheer shows its age and warns after 36 hours. Not needed with a backup folder ([Backups](#backups)). |

Environment: `AKKOORD_PUBLIC_URL` (the default for `-public-url`; the old name `AKKOORD_URL` still works and logs a warning to rename it), and `AKKOORD_TRUSTED_PROXY`: the address of your reverse proxy as Akkoord sees it (e.g. `127.0.0.1`). Only requests from that address may set the client address with `X-Real-IP`, which the rate limits on sign-in, invites and *Band aanvragen* use.

`akkoord -h` and `akkoord admin help` print the full list. The flags for linked machines, S3, video, e-mail and the live stream are in [Uitgebreid](#flags-for-the-extensions). Flags that exist only for isolated test instances (`-fake-…`) are left out of `-h`.

### As a systemd service

[deploy/deploy.sh](deploy/deploy.sh) is what the project's own server uses: it builds for Linux, copies the binary over SSH, creates a system user `akkoord`, installs the hardened unit [deploy/akkoord.service.in](deploy/akkoord.service.in) (data in `/var/lib/akkoord`), rehearses the migrations and restarts. Put your host in the gitignored `deploy/deploy.env` (copy [deploy/deploy.env.example](deploy/deploy.env.example)), then preview with `make deploy-plan` and apply with `make deploy`. A healthy unchanged app stays running. Each selected role reports its own outcome. For [partial updates and retries](deploy/ROLES.md#deploy-and-retry), check which services actually changed before retrying. `make invite` and `make admin ARGS=…` run the CLI on that host.

### With Docker

Images are published for linux/amd64 and linux/arm64 on every release tag:

| Image | What's in it |
|---|---|
| `ghcr.io/stronk-dev/akkoord:latest`, `:vYYYY.MM.DD` | Debian slim with ffmpeg (recording proxies, waveforms, renders, video thumbnails) |
| `ghcr.io/stronk-dev/akkoord:slim`, `:vYYYY.MM.DD-slim` | Distroless, no ffmpeg, no shell. Everything still works; recordings are analysed in the browser |

The same images are mirrored to Docker Hub as `cpnchad/akkoord`. Both run as uid 65532, listen on port 8080, and keep their data in three volumes: `/data` (the database), `/recordings` and `/media`. Both have a `HEALTHCHECK` (`akkoord healthcheck`, which asks `/healthz`; no curl needed). To build one yourself: `docker build -t akkoord .` (with ffmpeg) or `docker build -t akkoord:slim --target slim .`; add `--build-arg VERSION=$(deploy/version.sh)` for the version `/healthz` shows.

#### First steps

[compose.yaml](compose.yaml) runs Akkoord on this machine only (`http://localhost:8080`), with nothing else needed:

```sh
curl -O https://raw.githubusercontent.com/stronk-dev/Akkoord/master/compose.yaml   # this file alone is enough
docker compose up -d
docker compose ps                     # STATUS says (healthy) after a few seconds
docker compose logs akkoord           # warnings about the address or the proxy show here at start
```

Then the first band, and its setup link (use your public address as `-base-url` once you have one):

```sh
docker compose exec akkoord akkoord invite -data /data/akkoord.db -base-url http://localhost:8080 -new-workspace "De Band"
```

Open the printed link and join. On a server without an admin, that first account is offered *Maak mij beheerder* once (Ik → Instellingen → Account (`/ik/instellingen#account`)). If you skipped it, or later want another admin:

```sh
docker compose exec akkoord akkoord admin claim -data /data/akkoord.db
```

prints a one-time code (valid 10 minutes); signed in, open Ik → Instellingen → Account (`/ik/instellingen#account`) → *Beheerder worden* and type it. `docker compose exec akkoord akkoord admin help` lists the other admin commands. Every CLI command needs `-data /data/akkoord.db` in the container.

compose.yaml has optional parts, commented out and explained in the file: a Caddy service for HTTPS (its Caddyfile is inline in the same file, so nothing else needs downloading), a backup folder volume, a Litestream service for database backups, the update helper, and a healthcheck override. Settings go in a `.env` file next to compose.yaml:

```sh
AKKOORD_DOMAIN=akkoord.example
AKKOORD_PUBLIC_URL=https://akkoord.example
```

#### Choosing a reverse proxy

For anyone but you, Akkoord needs HTTPS in front of it ([Reverse proxy and HTTPS](#reverse-proxy-and-https) has the details). Passkeys only work over HTTPS, and only on the exact address in `AKKOORD_PUBLIC_URL`: a passkey made on `https://akkoord.example` doesn't work on `https://www.akkoord.example` or an IP address. Whatever proxy you use, two headers matter:

- `X-Forwarded-Proto: https`, so session cookies are marked secure. Akkoord believes it from whoever reaches its port, so publish the port only to the proxy (compose binds it to `127.0.0.1`).
- `X-Real-IP` with the visitor's address. Akkoord believes it only from the address in `AKKOORD_TRUSTED_PROXY`; without it every visitor shares one rate limit on sign-in, invites, briefs and *Band aanvragen*. It takes one IP address: a range (`/32`), a name (`caddy`) or a port is ignored, and the log says so at start, as it does when no public address is set. Behind Cloudflare's proxy the visitor is in `CF-Connecting-IP`: the proxy must take it from there, and only for requests from Cloudflare's own ranges (the shipped Caddyfile does), or everyone behind one Cloudflare edge shares one limit.

**Caddy** (the example in compose.yaml, recommended if you have no proxy yet). It gets and renews a Let's Encrypt certificate by itself, sends `X-Forwarded-Proto` on its own, and needs only a few lines of configuration, inline at the end of compose.yaml (`configs:`, Docker Compose 2.23 or newer; the same site is [deploy/docker/Caddyfile](deploy/docker/Caddyfile)). Point a DNS name at the machine, open ports 80 and 443, set the `.env` above, and uncomment the `caddy` service, its volumes, the `configs:` block, the `networks:` lines and `AKKOORD_TRUSTED_PROXY`. Then make the first invite with your public address as `-base-url`. The compose network has a fixed range so that Caddy's address (`172.30.80.2`) never changes, because `AKKOORD_TRUSTED_PROXY` takes one address.

**nginx** if it already runs on the machine. Get a certificate with certbot (`certbot --nginx -d akkoord.example`), then in the `server` block:

```nginx
location / {
    proxy_pass http://127.0.0.1:8080;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_set_header X-Real-IP $remote_addr;
    proxy_http_version 1.1;
    proxy_buffering off;          # /api/live is a server-sent event stream
    proxy_read_timeout 1h;
    client_max_body_size 72m;     # the largest single upload is 64 MiB (a lesson recording)
}
```

and `AKKOORD_TRUSTED_PROXY` set to the address nginx reaches the container from: with the port published on `127.0.0.1`, that is usually the Docker bridge gateway (`172.17.0.1`, or the compose network's gateway; `docker network inspect` shows it).

**Traefik** if your other containers already use it. Drop the `ports:` of the akkoord service, join Traefik's network, and add labels:

```yaml
    labels:
      traefik.enable: "true"
      traefik.http.routers.akkoord.rule: Host(`akkoord.example`)
      traefik.http.routers.akkoord.entrypoints: websecure
      traefik.http.routers.akkoord.tls.certresolver: letsencrypt
      traefik.http.services.akkoord.loadbalancer.server.port: "8080"
```

Traefik sends `X-Forwarded-Proto` but not `X-Real-IP` by default: add a headers middleware or accept the shared rate limit, and give Traefik a fixed address for `AKKOORD_TRUSTED_PROXY`.

HAProxy, a Cloudflare tunnel or anything else works the same way: TLS, the two headers, no buffering for `/api/live`, uploads of 32 MiB.

**Behind Cloudflare** (proxied DNS, orange cloud), every request reaches your proxy from a Cloudflare edge, and the visitor's address is in `CF-Connecting-IP`. The shipped [Caddyfile](deploy/docker/Caddyfile) lists Cloudflare's ranges as `trusted_proxies` with `client_ip_headers CF-Connecting-IP` and sends `X-Real-IP {client_ip}`: the header counts only from a Cloudflare edge, so nobody picks their own address by sending it. In nginx the same is `set_real_ip_from` for each range of [cloudflare.com/ips](https://www.cloudflare.com/ips/), `real_ip_header CF-Connecting-IP;` and `proxy_set_header X-Real-IP $remote_addr;`. A `cloudflared` tunnel connects from the machine itself and passes the visitor's own headers through, so do not point `AKKOORD_TRUSTED_PROXY` at it directly: put Caddy or nginx between the tunnel and Akkoord, trust the tunnel's address there and take `CF-Connecting-IP`. Compare the ranges with Cloudflare's list now and then.

#### Upgrading the container

```sh
docker compose pull            # or pin a tag: image: ghcr.io/stronk-dev/akkoord:v2026.12.16
docker compose up -d
```

Migrations run at startup and only forward: there is no way back to an older image once a newer one has opened the database (an older binary refuses to start on it). **Back up first**: with Litestream, check it is current (`docker compose logs litestream`); without, stop the container and copy the `/data` volume. To rehearse an upgrade on a private copy of the database, after the pull and before `up`: `docker compose run --rm akkoord -check-migrations`. Pinning a tag instead of `latest` means you choose when to upgrade.

## The public address

Set the address people use once, as `AKKOORD_PUBLIC_URL` (in `.env` with Docker) or `-public-url`, for example `https://akkoord.example`. Passkeys belong to exactly that address, links in notifications and mail use it, and the push services see it as your contact. Open Beheer at that address: *Basis* compares it with the address your browser used and says so when they differ (an IP address or a second name).

## Reverse proxy and HTTPS

Akkoord speaks plain HTTP and expects a reverse proxy in front for TLS. Any proxy works (Caddy, Nginx, Traefik, a tunnel). What matters:

- **Forward the scheme.** Send `X-Forwarded-Proto: https`, so session cookies are marked secure. The app trusts this header because it only listens on localhost: don't expose its port to the network directly.
- **Forward the client address** in `X-Real-IP` and set `AKKOORD_TRUSTED_PROXY`, or every visitor shares one rate limit. Behind Cloudflare take it from `CF-Connecting-IP`, only for Cloudflare's ranges ([Behind Cloudflare](#choosing-a-reverse-proxy)).
- **Body size.** Allow 72 MiB for the whole site (in Nginx: `client_max_body_size 72m;` in the server block). Recordings, photos and videos come in 16 MiB chunks, but a lesson recording is one request of up to 64 MiB, a song file up to 25 MiB, a profile photo 2 MiB, and the proxy test in Beheer sends 16 MiB to its own path. A proxy 413 leaves an upload stuck at 0% and the proxy test red.
- **Long-lived responses.** `/api/live` is a server-sent event stream: turn off response buffering for it and allow long read timeouts (in Nginx: `proxy_buffering off; proxy_read_timeout 1h;`). Details in [The live stream](#the-live-stream).
- **Range requests** for `/api/recordings/…` must pass through unchanged (no compression, no buffering of whole files).
- **Caching.** Bundles under `/assets/` are content-hashed and served `immutable`; HTML is `no-cache, no-transform`; `/api` is `no-store`. A CDN can follow these headers as they are.

A minimal Caddy site, for example:

```
akkoord.example {
	reverse_proxy 127.0.0.1:8080 {
		header_up X-Real-IP {client_ip}
		flush_interval -1
	}
}
```

(`{client_ip}` is the peer's address unless the global `servers` option trusts a proxy in front, such as Cloudflare's ranges in [deploy/docker/Caddyfile](deploy/docker/Caddyfile).)

**Check it from Beheer.** Beheer → Overzicht (`/beheer?tab=overzicht`) → *Server inrichten* → *Basis* reads what your browser's own request carried: whether it arrived over HTTPS (`X-Forwarded-Proto`), whether `X-Real-IP` came along and whether the proxy's address matches `AKKOORD_TRUSTED_PROXY` (it shows the address Akkoord sees, so you can copy it). *Proxy testen* then sends one 16 MiB upload chunk and opens a short event stream through the proxy: a refused chunk names the proxy's status (413: raise the body size), a stream that arrives in one burst means buffering is on for `/api/live`. The result is kept with its date; test again after you change the proxy.

## ffmpeg (optional)

With `ffmpeg` and `ffprobe` on the server, Akkoord makes listening proxies, zoomable waveforms and condensed renders of recordings, and thumbnails and small copies of videos. Without them everything still works: recordings are analysed and exported in the browser, and videos play as uploaded. The log says which mode it runs in at startup. Install it from your distribution (`apt install ffmpeg`) and restart; `-ffmpeg none -ffprobe none` switches it off.

## Backups

The simplest backup on one server is a folder Akkoord fills itself. Mount a second disk, a USB disk or a NAS share on the server (say `/mnt/backup`), make sure the user Akkoord runs as may write there, and pick the folder in Beheer → Bewaken → Status en back-ups (`/beheer?tab=bewaken&view=status`), on the Back-up card (*Map gebruiken*); or on the server: `akkoord admin backup folder -data /var/lib/akkoord/akkoord.db -path /mnt/backup`. With Docker, see below.

With Docker, uncomment the `- /mnt/backup:/backup` line in compose.yaml (the host folder must belong to uid 65532: `sudo chown 65532:65532 /mnt/backup`), run `docker compose up -d` and pick `/backup`.

Every 15 minutes (the same policy as below) Akkoord then puts there, sealed under `backup.key`:

- a consistent snapshot of the database with `provider.key` and the storage keys, kept as on a machine (the newest 8, one per day for 7 days, one per week for 8 weeks);
- every file in `recordings/` and `media/` (uploads in progress and hidden files excepted), each sealed on its own, once per content. Only new and changed files are copied, and each is read back before it counts;
- every original whose only copy is on the [machine that keeps recordings](#optional-recordings-on-a-machine), in S3 or (a video) at Frameworks: Akkoord reads it over that link, checks it against the SHA-256 it recorded and seals it in under the same name, so each original has a second copy. When that home is unreachable, the backup is still made, Beheer says *Niet alle originelen van elders gelezen*, and the next run tries again.

The folder must already exist: Akkoord never makes it, and it writes a marker file into it once. When the disk is not mounted, the empty mount point has no marker, so nothing is written to the main disk and Beheer says *Map niet bereikbaar* at once. A full disk is reported before anything is written. *Hersteltest* restores the newest snapshot into a scratch folder, runs `integrity_check` and opens every file it names; it also runs once a week by itself. A damaged file is named and copied again by the next run. Beheer shows the last good copy, what the folder holds, the space it takes and what is free on that disk; it warns when the folder is on the same disk as the database.

**Keep the recovery sheet off the server.** `backup.key` is not in the folder: without it nobody can open the backup, you neither. As soon as a backup is set up, the Back-up card offers the **recovery sheet**: *Herstelblad printen* prints one A4 page with `backup.key` as a recovery code, *Als bestand bewaren* saves a text file with every key file outside the database (`backup.key`, `provider.key`, the storage keys and the media link key). Keep either outside the server (in a drawer, a password manager), then type the sheet's six-character check code back on the card. Only then does the backup count in *Basis*, and from then on Akkoord never shows that sheet again. Lost it? On the server: `akkoord admin backup recovery -data /var/lib/akkoord/akkoord.db -o herstel.txt`.

**Restore onto a new server** (the old host is gone; it must stay off, or both would keep writing to the same folder). Mount the backup disk on the new host (in Docker, pass it in as a volume as well), then either:

- **In the browser, on a fresh server.** Start the new server once (with no band yet). It writes a one-time code `XXXX-XXXX` to `herstel-code.txt` next to its database (`docker compose exec akkoord cat /data/herstel-code.txt`, or `cat` the file next to `-data`), readable only by the server's user; started in a terminal, it also shows the code there. The code never goes into the log, so whoever reads the logs cannot restore into your fresh server; the log only says where the file is. Open `https://<your address>/herstel`, type that code, then the backup folder's path as the server sees it (in Docker the path inside the container) and the recovery code from the sheet, or pick the recovery file. *Back-up controleren* restores and checks everything in a staging folder next to the database and shows what it found; *Terugzetten en opnieuw starten* moves it into place and starts the server again by itself. The page restores only: a new band still starts with `akkoord invite`. Each start of a fresh server writes a new code; the file goes once the code is used or the server has a band, and the page closes then. Backups only in the bucket or on a machine: pick **Van S3** (the address, region, bucket and a key that may read; nothing is written, the keys are not kept) or **Van een machine** (the server must run with `AKKOORD_MACHINES_LISTEN`; the page shows a restore code, and on the machine `akkoord machine send-backups -code AKR1-… -store /srv/akkoord-store`, the same `-store` or `-spaces` as the machine itself, or `-dir` with its backups folder; in Docker prefix `docker exec <container>`). The machine sends only what the restore asks for and never gets a key; afterwards re-point it with the AKP1 code from Beheer → Machines (`/beheer?tab=machines`).
- **On the command line, with the server stopped:**

```sh
akkoord admin backup list -dir /mnt/backup
akkoord admin backup restore -dir /mnt/backup -code "ABCD-EFGH-…" -in-place -data /var/lib/akkoord/akkoord.db   # the code typed from the sheet
akkoord admin backup restore -dir /mnt/backup -key ~/herstel.txt -in-place -data /var/lib/akkoord/akkoord.db \
  -recordings /srv/opnames -media /srv/media                                                                # the recovery file; the folders as the server uses them
```

In Docker the image's entrypoint starts the server, so name the program instead, with the folders as the container sees them, the container stopped:

```sh
docker compose stop akkoord
docker compose run --rm --entrypoint akkoord akkoord admin backup restore -dir /backup -code "ABCD-EFGH-…" \
  -in-place -data /data/akkoord.db -recordings /recordings -media /media
docker compose up -d
```

The recovery sheet and the Back-up card name these same three ways, in this order; `-to` is only the drill below. The key is the recovery code (or the recovery file with `-key`), never `backup.key` from the old host: that file is gone with it.

Both put the database at `-data`, `backup.key`, `provider.key` and `storage/` next to it, and the recordings and media (with the media link key, so links handed out before still work) in their folders, each file checked against its SHA-256 first. They refuse a place that already holds a band, an account, a machine or files; what a first start made is moved into `replaced-<time>/` next to the database, never deleted. Sessions come back too: whoever was signed in stays signed in. The restored server then backs up nothing until you confirm on its Back-up card (`/beheer?tab=bewaken&focus=admBackup`) that the old server is off: **Dit is nu de server**. Until then, an old host that still runs would write to the same folder or machine.

**Linked machines** keep their identity (it is in the database) but still dial the old address. Start the new server with its own `-machines-listen`; Beheer → Machines (`/beheer?tab=machines`) then lists the machines that did not reach it yet with one command for each of them (also `akkoord admin machine repoint-code -data …`):

```sh
akkoord machine repoint -state /var/lib/akkoord-machine -code AKP1-…      # in Docker: set AKKOORD_MACHINE_CODE=AKP1-… and restart the container
```

The code holds only the new address and the server's fingerprint; a machine takes it only from the server it was linked with, keeps its duties and reconnects within seconds. Putting the code in the machine's join file works too. A machine linked after the backup was made is unknown to the restored server: give it a new join code.

**A drill** on disposable data: `-to /tmp/akkoord-restore` instead of `-in-place` restores a copy into an empty folder and touches nothing else; start it on another port with `-data /tmp/akkoord-restore/akkoord.db -recordings /tmp/akkoord-restore/recordings -media /tmp/akkoord-restore/media` and without `-machines-listen`. *Stoppen* on the card stops the backups and leaves the files in the folder. Restored the database by your own means? `akkoord admin backup restore-keys -key ~/herstel.txt -to /var/lib/akkoord` puts the keys from the recovery file next to it.

Beheer → Bewaken → Status en back-ups (`/beheer?tab=bewaken&view=status`) reads one answer for all of this: the folder, a linked machine with the duty Backups ([Uitgebreid](#database-backups-on-a-linked-machine)), or, with neither, the file you pass with `-backup-stamp` (your own job `touch`es it after each successful run). Overzicht lists *Geen back-up ingesteld* until one is there, *Herstelblad nog niet bewaard* until the sheet is confirmed, and *Back-up te oud* when it stops running or the folder cannot be reached; *Basis* in Server inrichten and the hand-over check read the same answer. Admins also get a notice when the backup is stale, and after the first day when none is set up or the recovery sheet is still not kept (see [The server calls you](#the-server-calls-you)).

### Your own backup job

If you rather run your own job, a nightly one is enough: copy the three things below to a second disk, a USB drive or a NAS share, then touch the stamp file.

Three things to back up, separately:

1. **The database** (`akkoord.db`): songs, revisions, setlists, the planner, conversations, accounts. Use `sqlite3 akkoord.db ".backup backup.db"` in the nightly job, or let [Litestream](#backups-with-litestream) or a [linked machine](#database-backups-on-a-linked-machine) keep it (Uitgebreid). Don't copy the file while the server runs (it uses WAL mode).
2. **Recordings** (`recordings/`): Litestream doesn't cover them. Store the local originals and Partijen bundles on a filesystem that supports hard links and directory sync. Keep versioned backups so they can be matched with a database snapshot. Use a fresh destination for each generation. Set `GENERATION` to a new unique directory name, verify that both destinations are empty, and keep the previous generation until you have checked a restore.
   ```sh
   rsync -a --exclude '*.part' /var/lib/akkoord/recordings/ "backup:akkoord-recordings/${GENERATION:?choose a new generation}/"
   ```
   The derived `*.proxy.webm`, `*.peaks.*` and `*.chapter-*.webm` can be excluded too: a server with ffmpeg makes them again at startup.
3. **Photos and videos** (`media/`), the same way:
   ```sh
   rsync -a --exclude '*.part' /var/lib/akkoord/media/ "backup:akkoord-media/${GENERATION:?choose a new generation}/"
   ```
   Keep `.urlkey` if you use `-media-url`. `*.d.jpg`, `*.t.jpg`, `*.p.jpg` and `*.s.mp4` are derived and can be excluded.

`provider.key` next to the database seals the Spotify client secret, the Frameworks API token and signing key, the mail relay password set in Beheer, and members' Spotify links. Litestream does not copy it, on purpose: a database backup alone yields no usable secret. The recovery file and every backup Akkoord makes carry it. When the server starts with a `provider.key` that does not open what the database holds (missing, so a new one was made, or another), it logs an error, the admins get a notice, and the Spotify, Frameworks and E-mail cards in Beheer say so. Put the old key back with `akkoord admin backup restore-keys -key ~/herstel.txt -to /var/lib/akkoord` (server stopped), or enter the Spotify keys again in Beheer → Inrichten → Spotify (`/beheer?tab=inrichten&view=spotify`), connect Frameworks again and type the relay password again; members link Spotify again.

A nightly job on one box, for example (adapt the paths; `/mnt/backup` is the second disk):

```sh
set -e
D=/mnt/backup/akkoord/$(date +%F)
mkdir -p "$D"
sqlite3 /var/lib/akkoord/akkoord.db ".backup '$D/akkoord.db'"
rsync -a --exclude '*.part' /var/lib/akkoord/recordings/ "$D/recordings/"
rsync -a --exclude '*.part' /var/lib/akkoord/media/ "$D/media/"
cp /var/lib/akkoord/provider.key "$D/" 2>/dev/null || true
touch /var/lib/akkoord/backup.stamp     # start Akkoord with -backup-stamp /var/lib/akkoord/backup.stamp
```

### Practise a restore

Restore all three into an isolated directory. Before starting the app, check the restored local files against the restored database.

```sh
akkoord admin check-recordings -data restore/akkoord.db -recordings restore/recordings
```

This opens SQLite read-only and never starts workers or runs migrations. It supports backups with the recording storage schema from migration 0077 onward. It reads each local original, condensed recording or Partijen bundle with a registered SHA-256 digest sequentially. `no_digest` counts files checked by size alone. Missing files (including excluded proxies and peaks), wrong sizes, mismatched digests, unreadable files or unknown entries require investigation and return a nonzero exit status. Preserve unknown files and compare the backup dates before deciding what to recover. The inventory in Beheer → Machines (`/beheer?tab=machines`) stays metadata-only.

To investigate a discrepancy, repeat the command with `-details`. Keep this report private. It links matching filenames to workspace and recording numbers, the audio revision, current related jobs, scratch attempts and pending cleanup where the backup has that evidence. Jobs can be retried or replaced. A related job does not establish who wrote a file. Compare `name_sha256` with the SHA-256 of the exact basename, without a newline. An unrecognized name stays unattributed even if it starts with a known recording number.

The report hashes registered target IDs and object keys the same way. `copy_registered` reflects the database at backup time. To count possible local cache chunks for worker objects, add `-keys restore/keys` with the protected `integrity.key` and place the restored cache next to `recordings` as `recordings.cache`. This reads cache names only. A matching name cannot prove integrity or replace a missing original. The command never contacts a worker, prunes the cache or removes files.

This check covers local files only. Akkoord's own backups (a backup folder, a machine with the backup duty or the S3 backup target) already hold every original wherever it lives, sealed, and the key files outside the database; without one of those, back up remote objects and the key files separately. Keep the restored instance isolated from production storage, start it on a separate port with the restored paths and test playback.

## The server calls you

You don't need to watch Beheer (`/beheer`). Every admin gets a notice in the bell when a band request or a report waits, when no backup is set up (after the first day) or the backup is stale, when a backup's *Hersteltest* failed or never ran in its first week, when the last backup could not read every original kept on a machine, in S3 or at Frameworks (for a day), when a disk is more than 80% full, when a machine with a duty has been offline for six hours, and, with the [optional version check](#the-optional-version-check) on, when a newer release is out. Modules that work in the background call too: the mail relay refusing (told by push and the bell, never by mail), Frameworks failing three times or refusing its token, a catalogue download still failing after six hours, Spotify refusing the app's client id or secret, the S3 bucket unreachable for half an hour or full, a machine store with a duty more than 80% full, and a `provider.key` that no longer opens the stored secrets. Overzicht lists the same. One notice per condition until it is resolved, however often the module fails, also across a restart. To get these with Akkoord closed, tick **Serverpunten (beheer)** under Ik → Instellingen → Meldingen (`/ik/instellingen#meldingen`) → *Wat komt waar*: on this device ([Web Push](#browser-notifications-web-push)) and, with e-mail configured (Beheer → Inrichten → E-mail (`/beheer?tab=inrichten&view=email`)) and a confirmed address, by mail. The notices name the disk or the machine and link into Beheer (`/beheer`); they never carry addresses, a requester's details or secrets.

## The server log

Akkoord writes its log to standard error as `key=value` lines (`time=… level=WARN msg=… request=…`). Read it where your setup keeps it:

```sh
docker compose logs --since 24h akkoord      # with Docker
journalctl -u akkoord --since today          # as a systemd service
```

Every answer carries a short request code (the `X-Akkoord-Request` header, eight letters). A failed one shows it to the member, and *Probleem melden* sends it along with the report; the log line of that failure has the same `request=` code and the route, so `docker compose logs akkoord | grep abcdefgh` finds it. You do not need a shell for the recent part: Beheer → Bewaken → Problemen (`/beheer?tab=bewaken&view=problemen`) shows **Logboek van de server**, the last 200 warnings and errors since the start (kept in memory only, gone at a restart), with a search field; a report with a request code has a button that looks it up there.

When the server did not stop cleanly the last time (power loss, `kill -9`, the container runtime, out of memory, or a crash), Beheer says so in Bewaken → Status en back-ups and in Logboek van de server, with the time and, after a crash, the first line Go wrote. Akkoord knows because it keeps a marker next to the database while it runs (`akkoord.db.running`, removed at a clean stop) and lets Go write a crash to `akkoord.db.crash`. Both are small and safe to delete while Akkoord is stopped.

## Local recording space

On Linux and macOS, Akkoord checks free space before accepting a new recording, even when the final copy goes to S3. It sets aside the remaining bytes of every unfinished recording upload across bands, including after a restart. New uploads that would use the reserve receive HTTP 507. Accepted uploads can still finish.

Derived audio jobs and the Partijen worker wait when their estimated writes would leave less than one extra upload chunk (32 MiB) above that floor. They retry automatically without spending the failure budget. To keep 30 GiB free, set `AKKOORD_RECORDING_RESERVE_MIB=30720` and restart Akkoord. Allow separately for worker scratch files, concurrent writes and anything else sharing the volume. This is an admission check, not filesystem preallocation. If the OS cannot report free space, the check is skipped.

The server default is 256 MiB. For systemd, set a custom value in a service drop-in under `[Service]` using `Environment=AKKOORD_RECORDING_RESERVE_MIB=30720`, reload the unit and restart the app. A service drop-in survives redeployment. The setting belongs to the running app.

See [Partijen selection](deploy/stems/README.md#choose-the-work-before-enabling) to limit future work. Beheer → Bewaken → Status en back-ups (`/beheer?tab=bewaken&view=status`) shows the disks; with machines, Beheer → Machines (`/beheer?tab=machines`) shows their capacity, pending transfers and errors. During an outage, both dual policies keep newly generated parts locally playable while the copy waits. A remote-only file needs the remote service for playback. Keep independent backups. Changing automatic selection frees no existing space.

## Handing the server over

When someone else takes over the server, or you stop running it, go through Beheer → Inrichten → Server overdragen of stoppen (`/beheer?tab=inrichten&view=overdragen`). Every step has a CLI equivalent (`akkoord admin help`).

1. **Name a second admin early.** Overzicht nudges you while you are the only one. The new operator needs an account on this server first: invite them to a band, then Beheer → Mensen → Accounts (`/beheer?tab=mensen&view=accounts`) → *Beheerder maken* (`akkoord admin grant -account N`).
2. **Fill in the Beheerderskaart.** The first card of that view keeps what lives outside the database: where the server runs, who pays the host and the domain, where compose and `.env` are, where the keys, the recovery sheet and the backups really are, the management host if one does the updates, and for every linked machine its owner and who can get onto its host. The server adds what it knows itself (backups, the last Hersteltest, the recovery sheet, the machine listener, the admins). Write where a password or key is kept, never the secret itself: the card refuses values that look like one. Tap *Klopt, gecontroleerd*; the card asks again after 180 days, a new admin or a new machine. *Kaart downloaden* gives the same as a text file to keep beside the recovery sheet.
3. **Check what a next operator needs.** The checklist shows a second admin, your name and contact on Over Akkoord, your own privacy text, the checked Beheerderskaart, a recent backup (the backup folder, a machine with the duty Backups, or `-backup-stamp`: the same answer as Beheer → Bewaken → Status en back-ups (`/beheer?tab=bewaken&view=status`)) and `-public-url`. `akkoord admin handover-check` shows the first four.
4. **Hand over the settings.** *Instellingen downloaden* (`akkoord admin export-settings > settings.json`) gives the switches, numbers, plans, Over Akkoord, policy texts and admins as readable JSON, for the new operator to review or to set up a fresh server. It never contains secrets; `not_exported` names the settings it left out (keys, tokens and internal state). When the database moves along (step 5) every setting moves with it. Flags, environment and files outside the database do not: the `-smtp` relay and its password file, `-public-url`, `-backup-stamp` and the reverse proxy are set again on the new host.
5. **Move the server, if it moves.** Stop the service, take a final Litestream snapshot or `sqlite3 akkoord.db ".backup handover.db"`, and copy `recordings/`, `media/`, `provider.key` and, with machines, the storage directory (`AKKOORD_STORAGE_DIR`) next to the database (see [Backups](#backups)). On the new host run `akkoord -check-migrations` on the copy, then start it. Keep the same public address if you can: passkeys belong to that address and stop working on another one (members can still sign in with a password, a recovery phrase or a device code, then add a new passkey). Update DNS and the reverse proxy.
6. **Transfer admin.** In Beheer → Inrichten → Server overdragen of stoppen (`/beheer?tab=inrichten&view=overdragen`) pick the new admin and choose *Overdragen en mijn beheer intrekken* (`akkoord admin handover -account NEW -from OLD`). The new admin is granted first, so the server is never without one. The new operator then updates Over Akkoord with their own name and contact and checks the Beheerderskaart.

## Stopping the server

Stop in steps, so every band can take its work along. In Beheer → Inrichten → Server overdragen of stoppen (`/beheer?tab=inrichten&view=overdragen`) → *Server stoppen* (or `akkoord admin shutdown -readonly YYYY-MM-DD -final YYYY-MM-DD -message TEXT`):

1. **Announce.** Every page shows a bar with your message and both dates, and every member gets a notice to download their things (in the app, by push on devices that allow it, and by e-mail to every confirmed address when e-mail is on; the same for the later reminders and a cancel) (Ik → Instellingen → Je gegevens en hulp (`/ik/instellingen#gegevens`); lids also Band → Instellingen → Gegevens (`/band/instellingen#exporteren`)). Nobody can start a band or ask for one from now on. The default *Als het stopt* text promises at least three months' notice; Beheer → Inrichten → Server overdragen of stoppen (`/beheer?tab=inrichten&view=overdragen`) warns when you give less.
2. **Read-only** from the first date: every band can still read, play and download, but nothing changes. A reminder goes out a week before the last day.
3. **Closed** after the last day: sign-ins and the API are refused and every page shows a closing page with your message and contact. `/healthz` keeps answering. Take your own final backup, then stop the service.

Until the last day has passed you can cancel (*Afblazen*, `akkoord admin shutdown -cancel`); every band is as it was before, and whoever got a notice hears that the server stays. After it, only `akkoord admin shutdown -cancel -force` reopens the server.

## Een band verhuizen

A band can leave this server for another Akkoord server, or arrive from one (DESIGN §9f). The band asks; both admins act. Everything happens in Beheer → Bands (`/beheer?tab=bands`), on the cards under *Verhuizen en ontvangen*; `akkoord move-band` does the same steps by hand-carried files.

**Before the moment (old server).**

1. A lid asks in Band → Instellingen → Verhuizen (`/band/instellingen#verhuizen`), with the new server's address and a moment; a second lid agrees (when the band has one). The request appears on your card.
2. Tap *Sleutel van {host} controleren*. This is the one GET to the other server's `/.well-known/akkoord`. It pins that server's key and compares the versions: a band moves only between servers on the same database schema. When the card says *werk eerst {host} bij* (or this server), update the older server first and check the key again. Until then the band is not made read-only, so it never gets stuck half-way.
3. *Goedkeuren voor {moment}*, or *Nu verhuizen*.

**At the moment.** The band turns read-only here and is packed into `bundle.zip` with a `verhuisbrief.json`. Originals whose only copy is on the recordings machine, in the S3 bucket or, for a video, at Frameworks are read the way the backup reads them and checked against their recorded checksum. That machine or bucket must answer at that moment; an original nobody can read counts as missing. When something blocks the start (an upload still running, a member still leaving, an original out of reach, the other version), Akkoord tries again every minute. The two lids get a line in the lids' channel, once per reason, and the admins get a notice in the bell.

**Handing it over.** Send the two files to the new admin, or link the move both ways and tap *Versturen naar {host}*: each admin types the other server's address on the move's card, and every step then goes on a tap as a signed request. On the new server, *Een band ontvangen* takes the bundle, the verhuisbrief and the verhuiscode a lid reads out. Check the old server's key there too. Give the first lid a link for their seat; the lids hand out the other seats themselves. When a lid says *Klopt, hier verder*, the ontvangstbewijs goes back with its ontvangstcode. You load it on the old server, and the vrijgave that follows makes the band live on the new server. Until then, *Verhuizing afbreken* (old server) or *Weigeren* (new server, before the receipt) returns the band to where it was.

**After the move.**

- The band's public paths point to the new server for 90 days when the lids ticked that. Signed-in former members are told where the band went for 12 months.
- Old secret links stop at the move and explain where the band went, also after the band's rows are deleted here. Links handed to people outside the band (share links, briefs, stage plots, lesbrieven, kijklinks, invites, consent links) do so for 90 days and name the new band page only with the lids' tick. The members' own links (calendar feeds, the group chat's date and vote links) do so for 12 months and name the new server. Only the token hashes are kept for this.
- Followers by e-mail get one last mail with the band's new page, once a lid has made the page public on the new server, or after 30 days if nobody does. Then their addresses are deleted here; they never travel. The new server tells the old one that the page is public with one signed request, when the move is linked both ways; without that link the mail waits the full 30 days. The move pane on the new server tells the lids that the followers are waiting.
- The old server deletes the band's rows 30 days after the release, or at once when the lids ticked that.

## Upgrades and migrations

On one box with Docker Compose, update from Beheer with the [update helper](#updating-from-beheer-on-one-box). For operator-managed installations see [verified upgrades](deploy/UPDATES.md) ([Uitgebreid](#verified-upgrades)). The operator stages a pinned release and configures local checks. A designated administrator can then approve it in Beheer after signing in again. Automatic approval requires an explicit maintenance window. Keep this process on hold during performances. Use the same management command for retries. The direct upgrade steps below are for installations outside that process.

```sh
git pull
make build
bin/akkoord -check-migrations -data /var/lib/akkoord/akkoord.db   # rehearses on a private copy
# then stop the service, swap the binary, start it
```

- Migrations are numbered SQL files in [internal/db/migrations](internal/db/migrations), applied in order at startup, each in its own transaction. They are **forward only**: there is no downgrade. **Back up before upgrading.**
- A binary refuses to start on a database newer than itself, so an accidental downgrade fails safely instead of damaging data.
- `deploy/deploy.sh` runs `-check-migrations` before it swaps the binary and keeps the old one if the check fails.
- Releases are tagged `vYYYY.MM.DD` (calendar versions); each tag publishes the Docker images under its own name, and the newest tag also as `:latest` (a late push of an older tag leaves `:latest` alone). Developer-facing changes are noted in [docs/CHANGELOG.md](docs/CHANGELOG.md).

### Admin notes

Every release carries a short note for the people who run a server, written for someone who is not a developer: what changes for the server and what you have to do, if anything. It is built into the binary, so every server shows it without asking anyone: Beheer → Bewaken → Status en back-ups (`/beheer?tab=bewaken&view=status`) shows the running version (the release tag, as `/healthz`), its note and the notes of earlier versions, in your language (English, then Dutch, when it was not written in yours). Two markers stand out: **Actie nodig** (do something before or after updating) and **Beveiliging** (the version fixes a security problem); Beheer → Overzicht (`/beheer?tab=overzicht`) links to a marked note. If you skip versions when you update, read the notes in between too: the list counts the marked ones.

- Versions from before the notes existed say that no note was written for them.
- A build that is not a release (from a branch, or between tags) shows the note collecting for the next release, or says none is ready.
- The notes live in [internal/version/adminnotes.md](internal/version/adminnotes.md); a version without a Dutch note gets "Geen actie nodig voor beheerders." from `make release`.

### Updating from Beheer on one box

On one box with Docker Compose an optional helper service updates Akkoord when you say so in Beheer, without a second computer. It never looks for a new version by itself: it fetches only the version the designated admin types in Beheer, or the one you pin on the server. Uncomment the `updater` service in [compose.yaml](compose.yaml):

```yaml
  updater:
    image: ghcr.io/stronk-dev/akkoord:latest   # the same image as akkoord
    restart: unless-stopped
    entrypoint: ["/usr/local/bin/akkoord", "updater"]
    user: "0:0"                                # the Docker socket belongs to root
    environment:
      AKKOORD_UPDATE_PIN: ${AKKOORD_UPDATE_PIN:-}   # optional: offer this version, e.g. v2027.01.15
    volumes:
      - /var/run/docker.sock:/var/run/docker.sock
      - akkoord-data:/data
    healthcheck:
      disable: true
    depends_on:
      - akkoord
```

The helper can start and stop containers on this machine, which makes it as powerful as root: only add it on a box you run for Akkoord, and never expose the Docker socket otherwise. Then start it (`docker compose up -d`) and choose who decides, in Beheer → Bewaken → Status en back-ups (`/beheer?tab=bewaken&view=status`), card *Wie beslist over updates*: while nobody decides, any admin taps *Ik beslis over updates* (after confirming it is them; the audit log records it) or asks another admin, who says yes from the bell. The one who decides hands it on the same way, and every admin sees who it is. On the server, `admin update designate` still chooses directly (find the number with `akkoord admin list -admins`, in Docker `docker compose exec akkoord akkoord admin list -admins -data /data/akkoord.db`):

```sh
echo '{"account":1}' | docker compose exec -T akkoord akkoord admin update designate -data /data/akkoord.db
```

1. Set up a backup first: the backup folder on this server (Beheer → Bewaken → Status en back-ups (`/beheer?tab=bewaken&view=status`)) or a backups machine. Without one the helper does not update.
2. In Beheer → Bewaken → Status en back-ups (`/beheer?tab=bewaken&view=status`), the designated admin types the version (as on the releases page, `vYYYY.MM.DD`) and taps *Ophalen*. The helper fetches that tag from the image repository your compose file uses, in the same flavour (full or slim), checks the image really is that version (a tag whose images are still being built reads *nog niet gepubliceerd*: try again later), and offers it with the admin notes of every version since the running one. Nothing is installed yet. An older version is refused: the database cannot go back.
3. *Deze versie goedkeuren* (or automatic approval, opt-in in the same card) lets the helper switch in the maintenance window when nobody is rehearsing, recording or uploading and no gig is near: it makes a backup, stops the app, keeps a copy of the stopped database next to it (`update-rollback/` in the data volume), starts the new version with the same settings, volumes, ports and networks, and waits up to three minutes for its health check.
4. If the new version does not come up healthy, the helper puts the previous container and the database copy back; Beheer says so and offers *Opnieuw proberen*. If the helper itself was stopped halfway, it puts the previous version back when it starts again.

When your compose file uses `:latest` or `:slim`, the helper points that tag at the new image, so a later `docker compose up -d` keeps it. When it names a fixed version, Beheer shows the image to put in the file. Pinning (`AKKOORD_UPDATE_PIN`) offers that version as soon as it is newer than the running one; together with automatic approval the box updates itself in the window to exactly the version you pinned, and to nothing else. `docker compose logs updater` shows what it did. Do not combine the helper with the [verified upgrades](deploy/UPDATES.md) of a management host on the same installation.

### The optional version check

Akkoord does not look for new versions by itself. If you want to be told, switch on **Elke dag kijken of er een nieuwe versie is** under the running version in Beheer → Bewaken → Status en back-ups (`/beheer?tab=bewaken&view=status`), or run `akkoord admin set version_check on` (`off` switches it off again). It is off by default.

- **What it sends.** Once a day, and when an admin taps *Nu kijken* (at most once a minute), the server asks `api.github.com` for the tags of the Akkoord repository: a plain HTTPS GET of a fixed address with the fixed User-Agent `Akkoord`. Nothing else goes with it: no version, no address, no band or member data. GitHub sees the server's IP address, as with any request. Redirects are not followed.
- **What it keeps.** Only the newest release tag (`vYYYY.MM.DD[.N]`) and when it last asked; switching it off forgets both.
- **What you see.** Bewaken says whether this server runs the newest release, links to the admin note of a newer one, and says why a check failed. An answer older than three days is shown with its date, never as the current state. A newer release reaches every admin once as a notice in the bell (and by push or e-mail with *Serverpunten (beheer)* on), and Overzicht lists it until the server runs it.
- **It never updates anything.** Updating stays your step: the [verified upgrades](deploy/UPDATES.md) or the steps above. A firewall that blocks `api.github.com` only stops the check; Bewaken then says it could not reach the host.

### Afweer: the abuse defences

The public forms (following by e-mail, `/melden`, *Vraag het de band*, the requests) and sign-in resist abuse without any setting: a disposable address is refused openly (built-in CC0 list), each internet address (an IPv6 /64) sends each kind of form at most 5 times an hour and 20 a day, and an address that probes paths Akkoord never serves (`/.env`, `/wp-login.php`, any `.php` …) or keeps tripping the sign-in limit is blocked from the forms and sign-in for an hour, then 4 hours, then a day at most. Reading public pages goes on; signed-in sessions and the address you use as admin are never blocked. Beheer → Bewaken → Afgeweerd (`/beheer?tab=bewaken&view=afgeweerd`) shows what was held back over the last day and week, who is blocked now (with *Opheffen*), the domains you allow and the hourly caps on mail strangers can cause (20 and 60 by default).

Three switches there are off by default, each a fixed outgoing request when on:

- **Lijsten van wegwerpadressen elke dag bijwerken**: once a day (hourly after a failure) a plain GET of two lists on `raw.githubusercontent.com` with the User-Agent `Akkoord`; they only add domains.
- **Tor-uitgangen weren bij schrijven**: once a day the Tor bulk exit list from `check.torproject.org`. Tor users can read but not send a public form or start a new account; existing accounts sign in. A list older than 7 days refuses nobody.
- **Mailserver van een getypt adres controleren**: at each typed address, one MX lookup of that domain through the server's resolver, at most 2 seconds; a failed lookup refuses nobody.

Behind a reverse proxy, set `AKKOORD_TRUSTED_PROXY` to its address so that the limits see each visitor's own address (X-Real-IP); without it every visitor shares the proxy's address and its limits (such a shared private or loopback address is never banned or limited per address, so only the forms' own caps and the hourly mail caps hold). Bans, counts and lists live in memory only and are never logged.

## Security

Report vulnerabilities privately: see [SECURITY.md](SECURITY.md). Each server answers `/.well-known/security.txt` with the project's contact. Keep the server and Go up to date, and keep the listen address on localhost.

# Uitgebreid

Everything below is optional. Akkoord works fully without it. In Beheer the modules are listed under *Uitbreidingen*, each with what it adds. The Machines tab and the *Video en live* and *Sporen* views under Inrichten are always listed, also before you set up a machine listener, S3 or a Frameworks endpoint.

## Flags for the extensions

| Flag | Default | What it does |
|---|---|---|
| `-machines-listen` | `$AKKOORD_MACHINES_LISTEN`, off | Private listener for [linked machines](deploy/machine/README.md) (comma-separated ip:port; loopback, private, link-local or carrier-grade NAT such as Tailscale's 100.64.0.0/10, never public; deploy defaults it to `127.0.0.1:42090`; a machine on another network over a LAN, WireGuard or Tailscale: [On another network](deploy/machine/README.md#on-another-network)). Machines do storage, the catalogue, Partijen and processing once an admin gives them duties in Beheer → Machines (`/beheer?tab=machines`). |
| `-machines-advertise` | `$AKKOORD_MACHINES_ADVERTISE`, off | The address machines dial when it is not the listener's own: an app in Docker behind a port published on a private host address (comma-separated ip[:port]; a bare ip takes the listener's port; the same limits as `-machines-listen`). Join codes and the listener certificate carry it. Fixes Beheer → Machines (`/beheer?tab=machines`), *Adres voor machines*. [App in Docker, machine on another host](deploy/machine/README.md#app-in-docker-machine-on-another-host). |
| `-media-url` | off | A separate media origin that bypasses a CDN, with signed short-lived URLs. |
| `-live-max` | 5000 | Most live streams (`/api/live`) open at once, about one per device with Akkoord open. Past it a page polls and tries again later. `-1`: no limit. See [The live stream](#the-live-stream). |
| `-s3-endpoint`, `-s3-bucket`, `-s3-region` | `$AKKOORD_S3_ENDPOINT`, `$AKKOORD_S3_BUCKET`, `$AKKOORD_S3_REGION`, off | A private S3-compatible bucket for recording originals ([S3](#s3-compatible-storage)). |
| `-smtp`, `-smtp-password-file`, `-smtp-ca` | `$AKKOORD_SMTP`, `$AKKOORD_SMTP_PASSWORD_FILE`, `$AKKOORD_SMTP_CA`, off | An e-mail relay set on the server instead of in Beheer ([E-mail](#e-mail-smtp)). |
| `-frameworks-api`, `-frameworks-token-file` | `$AKKOORD_FRAMEWORKS_API`, `$AKKOORD_FRAMEWORKS_TOKEN_FILE`, off | The video connector's pinned endpoint and token file ([Frameworks](#optional-frameworks-connection)). |
| `-public-pages` | true | `false` answers 404 on every public band page and the public agenda. |
| `-presence-grace`, `-presence-away` | 10m, 1h | How long a member whose page dropped shows as *net nog hier*, and how long a hidden page counts as here. |

## E-mail (SMTP)

Akkoord sends mail only through one relay you choose; it never looks up or delivers to mail servers itself (DESIGN §10.15). Off until you set it up.

1. **Set the relay.** In Beheer → Inrichten → E-mail (`/beheer?tab=inrichten&view=email`): host, port, user, password and the sender address. Or on the server, which keeps the password out of the database and its backups: `AKKOORD_SMTP=smtps://user@mail.example:465?from=akkoord@example.org&name=Akkoord` (or `smtp+starttls://…:587`; plain `smtp://localhost:25` only for a relay on the same machine) and the password in a file named by `AKKOORD_SMTP_PASSWORD_FILE`. A private relay with its own CA: `AKKOORD_SMTP_CA=/path/ca.pem`. TLS is required and the certificate is checked.
2. **Test.** *Testmail sturen* sends one mail to your own confirmed address. *Domein controleren* looks up the sender domain's SPF and DMARC records, and DKIM for a selector you type, only when you tap it.
3. **Choose the uses.** Notices by mail, the Monday overview and recovery by mail are separate switches; each person still opts in under Ik → Instellingen → Meldingen (`/ik/instellingen#meldingen`).
Mail that strangers can trigger from a public page has its own hourly budget, apart from the hourly cap the bands' notices share: follow confirmations whose browser passed the built-in proof of work (60 an hour), and those sent without JavaScript together with report receipts (20 an hour). Security notices and recovery links never wait for the cap.

4. **Switch it off.** `akkoord admin set mail off`, or the switch in the same screen. Addresses, tokens and the password never appear in logs.

## Song lookup keys, Spotify and the catalogue

Songs are found without any key (MusicBrainz, iTunes, Deezer). Beheer → Inrichten → Liedjes (`/beheer?tab=inrichten&view=liedjes`) adds the rest:

- **Spotify and YouTube search keys.** A Spotify Client ID and Secret (from developer.spotify.com, app type Web API) and a YouTube Data API key. Pasted YouTube links work without a key. The keys stay on the server and are never sent to a browser.
- **Spotify account links.** Beheer → Inrichten → Spotify (`/beheer?tab=inrichten&view=spotify`): members link their own Spotify account for playlists and whole songs. Spotify's dashboard asks for the redirect URI `https://akkoord.example/api/oauth/spotify/callback`; in development mode each member who links must be added under *User Management* there. `provider.key` next to the database seals these secrets: keep it with your backups.
- **The catalogue.** Optional downloads that make search work offline and add chord charts (MusicBrainz, Chordonomicon, ChoCo). Each says how much disk it needs before you switch it on; nothing downloads by itself. The MusicBrainz index needs about 25 GB free. See [docs/CATALOGUE.md](docs/CATALOGUE.md#operator-controls).

The hosts each of these may contact are listed under [Outgoing connections](#outgoing-connections); *Verbinding testen* on Beheer → Overzicht (`/beheer?tab=overzicht`) tries them once.

## S3-compatible storage

Recording originals, Partijen and media originals can go to one private S3-compatible bucket (AWS S3, Backblaze B2, Cloudflare R2, MinIO), next to or instead of local disk. Use a dedicated bucket for this server.

1. Set `AKKOORD_S3_ENDPOINT` (an HTTPS origin), `AKKOORD_S3_BUCKET` and `AKKOORD_S3_REGION`, or the `-s3-…` flags, and the keys `AKKOORD_S3_ACCESS_KEY` and `AKKOORD_S3_SECRET_KEY` only in the service environment. They are never stored in the database or in exports.
2. Allow GET, HEAD, PUT and DELETE on objects under `akkoord/originals/` and listing that prefix.
3. Restart. Beheer → Machines (`/beheer?tab=machines`) then shows the storage choice: keep everything here, keep a copy in the bucket, or keep originals only there. Each copy is read back and checked before a local original is removed.
4. Akkoord encrypts what it puts in the bucket by default, with keys in the `storage/` folder next to the database (they go into every backup; keep that folder with the database). Beheer → Machines (`/beheer?tab=machines`) → Opslag van opnames → *Versleuteling* switches it off or on for new files and counts what the bucket holds; files already there stay as they are. With it off, tell your bands: the provider can listen to the original audio, private uploads included.

S3 and a [machine with the duty Opnames bewaren](#optional-recordings-on-a-machine) are alternatives; choose one. A database backup alone cannot restore objects in a bucket; a backup folder or a machine with the duty Back-ups also keeps a sealed copy of every original that lives only there ([Backups](#backups)).

## Optional recordings on a machine

An operator managing a second Linux machine can [link it as a machine](deploy/machine/README.md) and give it the duty Opnames bewaren for recording originals and Partijen. Machine toevoegen in Beheer → Machines (`/beheer?tab=machines`) shows a `docker run` line for the machine image (`ghcr.io/stronk-dev/akkoord-machine`, `:cuda` for an NVIDIA host) or a download of the static binary; no checkout is needed. The machine calls the app's private machine listener. Keep this listener off the public proxy. S3 and the machine are alternative destinations. Deploying Akkoord alone never links a machine or moves existing local recordings.

The app selects placement for all recordings in scope, including private rounds, and controls encryption at rest. The machine has no visibility into playback permissions. Giving the duty leaves the default local. Start with disposable recordings. Test recovery of the database, target identity, keys and objects together before selecting a mirror for any band. A mirror uses additional disk space and follows deletions. Keep independent backups.

## Database backups on a linked machine

Instead of (or next to) Litestream, a linked machine (`akkoord machine -store …`, see [deploy/machine/README.md](deploy/machine/README.md)) can keep the backups: the same as a backup folder, the database, the keys, recordings and media. In Beheer → Machines (`/beheer?tab=machines`) tick **Back-ups** on the machine; a machine with only that duty is a backup-only machine. The app then, every 15 minutes:

- takes a consistent snapshot of the database (`VACUUM INTO`, no downtime),
- packs it with `provider.key` and the recordings storage settings and keys (`storage/config.json`, `storage/keys/`), and seals the lot with AES-256-GCM under **`backup.key`** (made next to the database on first use),
- seals every new or changed file under `recordings/` and `media/` (originals and derived files), and every original kept only on another machine, in S3 or at Frameworks, on its own under the same key,
- ships it all over the machine link into `backups/` inside the machine's store folder (the first run copies everything, later runs only what changed), and keeps the newest 8, one per day for 7 days and one per week for 8 weeks, at most 20 GiB (`akkoord admin backup policy -interval 15 -keep 8 -daily 7 -weekly 8 -budget-mib 20480` changes it).

You lose at most one interval of work while the machine is reachable. Beheer → Bewaken → Status en back-ups (`/beheer?tab=bewaken&view=status`) shows what it holds, the age and size of the last good one, the machine's state, **Nu back-up maken** and **Hersteltest** (it restores the newest snapshot into a scratch folder, opens every file and runs `check-recordings` on what came back, naming each missing or wrong original with its band; weekly by itself), and warns when the last good backup is older than an hour (four intervals).

**Keep the recovery sheet off the server** (see [Backups](#backups)): `backup.key` never goes to the machine, so it only ever holds ciphertext; without the key no backup opens. Beheer → Bewaken → Status en back-ups (`/beheer?tab=bewaken&view=status`) shows its fingerprint so you can check your copy.

Restore drill, without touching the live database:

```sh
akkoord admin backup list -data /var/lib/akkoord/akkoord.db
akkoord admin backup restore -data /var/lib/akkoord/akkoord.db -to /tmp/akkoord-drill            # the newest
akkoord admin backup restore -data /var/lib/akkoord/akkoord.db -to /tmp/akkoord-drill2 -snapshot akb-…
```

The running server fetches the snapshot from the machine (only it holds the link); the command opens it with `backup.key`, checks every file against the manifest, runs `PRAGMA integrity_check`, checks the schema version and prints the result. A damaged snapshot or the wrong key is refused. Delete the folder afterwards.

The fetch brings the database and the keys; the recordings and media files stay on the machine. If the server itself is gone, copy the machine's whole `<store>/backups/` folder and your copy of `backup.key` to the new host:

```sh
akkoord admin backup restore -dir /mnt/copy-of-backups -key backup.key -to /var/lib/akkoord-restore
```

The folder then holds `akkoord.db`, `provider.key`, `storage/` (config and keys), `recordings/` and `media/`, every file checked against its SHA-256. One snapshot file alone (`akkoord admin backup restore -from akb-….object -key backup.key -to …`) brings only the database and the keys. For a **full restore**: put `akkoord.db` and `provider.key` in the data folder, `storage/` where `AKKOORD_STORAGE_DIR` points (default `storage/` next to the database), `recordings/` and `media/` where `-recordings` and `-media` point, and point the machine that holds recordings at the new server (Beheer → Machines (`/beheer?tab=machines`) gives `akkoord machine repoint`, see [Backups](#backups)); a machine the restored database does not know is enrolled again. Originals whose only home was another machine or S3 come back through it (their own copy class, read with the restored keys). Check the recordings with `check-recordings` before starting the app.

## Backups with Litestream

[Litestream](https://litestream.io) is a small program that watches the SQLite database and copies every change, a few seconds after it happens, to S3-compatible storage (AWS S3, Backblaze B2, Cloudflare R2, MinIO) or a folder. If the server dies you lose seconds, not a day, and you can restore the database as of any moment in the retention window. It runs beside Akkoord, not in it. In compose.yaml, uncomment the `litestream` service, configure [deploy/docker/litestream.yml](deploy/docker/litestream.yml), and put the credentials in `.env`:

```sh
LITESTREAM_BUCKET=my-band-backups
LITESTREAM_ENDPOINT=https://<account>.r2.cloudflarestorage.com   # leave out for AWS S3
LITESTREAM_ACCESS_KEY_ID=…
LITESTREAM_SECRET_ACCESS_KEY=…
```

To restore onto an empty `/data` volume (a new machine, or after moving the broken database aside):

```sh
docker compose stop akkoord litestream
docker compose run --rm litestream restore /data/akkoord.db
```

Stop if the replica is missing or the restore fails. Verify the restored database, matching keys and independent recordings and media inventory before starting a writer. Check playback on an isolated copy with external delivery disabled. Keep the old writer fenced and preserve unknown files. Only then resume the intended project with `docker compose up -d`.

`litestream restore -o /data/check.db /data/akkoord.db` restores to another file, to check a backup without touching anything.

Litestream doesn't cover recordings or photos and videos. Back up the `recordings` and `media` volumes with rsync or [restic](https://restic.net), as described under [Backups](#backups); on the Docker host they are under `docker volume inspect <project>_akkoord-recordings` (the `Mountpoint`).

#### Linking machines to an app in Docker

The [machine listener](deploy/machine/README.md) binds the container's own address. For a machine container on the same host, give the app a fixed address on the compose network and listen there. For a machine on another host, publish the listener's port on a private address of the Docker host (LAN, WireGuard or tailnet IPv6; never `0.0.0.0` or a public address) and set that address as the **address for machines**, in Beheer → Machines (`/beheer?tab=machines`) or with `AKKOORD_MACHINES_ADVERTISE`; join codes and the listener certificate then carry it. `network_mode: host` is not needed. The commented `AKKOORD_MACHINES_*` lines in compose.yaml and [App in Docker, machine on another host](deploy/machine/README.md#app-in-docker-machine-on-another-host) show both.

## Optional Frameworks connection

Beheer → Inrichten → Video en live (`/beheer?tab=inrichten&view=video`) walks you through it in four steps:

1. Create a Frameworks account for this server only (or use your own Frameworks server).
2. Create an API key there with access to the account (verification and plan), retention, keys, live streams and stored video.
3. Paste the API address Frameworks gives with that key (it starts with `https://` and usually ends in `/graphql`) and the key.
4. Tap *Verbinden*. Akkoord checks the account and switches nothing on: video and live start only when an admin taps *Aanzetten*.

Connecting sets the retention for new videos and live recordings to the longest your plan allows. Review the limits and the privacy page before switching it on. Keep `provider.key` with the encrypted database backup: it seals the key in the database. To keep the key out of the database, put it in a file and set `AKKOORD_FRAMEWORKS_TOKEN_FILE` (`-frameworks-token-file`) together with `AKKOORD_FRAMEWORKS_API` (`-frameworks-api`), which pins the address; with Docker, a Compose secret mounted at `/run/secrets/…` works (commented lines in compose.yaml). The file is read by the server, never the browser. The connector still requires an administrator to select *Verbinden*.

`akkoord admin set frameworks off` pauses the connection. Use `on` to resume
a verified connection. *Controleren* checks the tenant and signing key and
counts unlinked objects. *Ontkoppelen en opruimen* permanently deletes only
this installation's objects. It refuses to delete a sole original. The
connection itself does not move videos, start broadcasts or enable public
playback. Never use `-fake-frameworks` outside an isolated test instance.

## Browser notifications (Web Push)

People can switch on browser notifications per device (Ik → Instellingen → Meldingen (`/ik/instellingen#meldingen`) → *Meldingen op dit apparaat*; off by default). While Akkoord is open in a tab they need nothing from outside. When it is closed, the server sends an encrypted message through the browser maker's push service, which sees that a message arrives but not what it says (DESIGN §10.8):

- **Outgoing HTTPS.** Use the push row above. A firewall that blocks those destinations stops delivery to closed tabs.
- **VAPID keys.** The server makes its key pair on first start and keeps it in the database (`server_settings`, key `vapid_key`); browsers subscribe with its public half. Back it up with the database. A restored database without it (or a new one) gets a new key, and devices subscribe again on their next visit. Set `-public-url` (`AKKOORD_PUBLIC_URL`): it is the contact the push services see (`sub`); without it the project's URL is used.
- **Switching it off.** `akkoord admin set push off` (or Beheer → Inrichten → Meldingen (`/beheer?tab=inrichten&view=meldingen`)) turns Web Push off for the whole server and drops every subscription; notifications then only come while Akkoord is open. `set push on` allows it again. If you use custom privacy text, check Beheer → Publiek → Beleid (`/beheer?tab=publiek&view=beleid`) after a change.

## The public agenda

Bands can mark a confirmed scene event *Openbaar*; gigs marked *Openbaar* on a public band page count too. They are listed for anyone, without an account, at `/uitagenda` (with `?regio=utrecht` and the other region ids as a filter) and in two feeds people can subscribe to: `/uitagenda.ics` (iCalendar; moves and cancellations update) and `/uitagenda.rss` (RSS 2.0), both with the same `?regio=`. They show the kind, band, day and time, region and the band's text; never an address or who comes (DESIGN §7.0.3).

- **Switching it off.** `akkoord admin set public_agenda off` (or Beheer → Publiek → Agenda (`/beheer?tab=publiek&view=agenda`)): the page and feeds answer 404 and bands no longer see the tick. `set public_agenda on` allows it again. `-public-pages=false` switches it off together with the public band pages, and a plan without *Openbare bandpagina* keeps that band's events off it.
- **Caching.** The page is `no-cache` like every page; the feeds are `public, max-age=300`, so a proxy may serve them up to five minutes old.

## Outgoing connections

Beheer → Publiek → Beleid (`/beheer?tab=publiek&view=beleid`) lists the destinations and their settings, using the same fixed hosts as
Verbinding testen. Only an explicit test probes the fixed HTTPS hosts. Wildcards are delivery
addresses supplied by browsers and are never probed. A linked catalogue machine may perform
the dataset downloads. A blocked service affects only the workflows that use it.

| Purpose | Possible HTTPS destinations (port 443) |
| --- | --- |
| catalogue | `ftp.musicbrainz.org` `huggingface.co` `cas-bridge.xethub.hf.co` `us.aws.cdn.hf.co` `zenodo.org` |
| lookup | `musicbrainz.org` `coverartarchive.org` `archive.org` `api.deezer.com` `itunes.apple.com` `accounts.spotify.com` `api.spotify.com` `www.googleapis.com` `www.youtube.com` `*.archive.org` |
| updates | `api.github.com` (only with the optional version check on) |
| abuse | `raw.githubusercontent.com` (only with the daily disposable-list download on) `check.torproject.org` (only with the Tor list on); the MX check asks the server's own resolver, only with it on |
| push | `fcm.googleapis.com` `updates.push.services.mozilla.com` `web.push.apple.com` `push.services.mozilla.com` `*.push.services.mozilla.com` `*.push.apple.com` `*.notify.windows.com` |

A cover lookup at `coverartarchive.org` follows its redirect to `archive.org` and then to one
Internet Archive file server (`ia…` or `dn…` under `archive.org`) for that release's thumbnail;
no other redirect is followed. Verbinding testen probes `archive.org`; the file servers under
`*.archive.org` change per release and are not probed.

An operator can also configure a private storage service, machine listeners, a mail relay and
the video API. Those addresses belong to the installation. Browser requests such as LRCLIB
import and the optional embedded players use the member’s connection. The default privacy
template follows module settings. Beleid compares a saved statement with the current template
and leaves the operator’s own text in place.

## The live stream

Every device with Akkoord open keeps one server-sent event stream, `GET /api/live`, for changes by bandmates, presence and stage follow. The tabs of one browser share it (one tab holds it and passes events on to the others), so count devices, not tabs. Without it pages still work: they poll and refresh more slowly. What the proxy needs:

- **No buffering, no compression.** Akkoord answers `Content-Type: text/event-stream`, `Cache-Control: no-store, no-transform` and `X-Accel-Buffering: no`. Nginx honours the last one; with `proxy_buffering off;` on the location it is certain. Caddy flushes event streams by itself (`flush_interval -1` does no harm). HAProxy and Traefik need no change, as long as no compression is configured for this path. A proxy that buffers or gzips the stream delivers events late or in bursts.
- **Timeouts longer than the heartbeat.** Akkoord writes a line every 25 seconds and ends each stream itself after 12 to 15 minutes (the page reconnects at once). Read and idle timeouts on the stream must be above 25 seconds: 60 seconds is enough, 1 hour is fine (Nginx `proxy_read_timeout`, HAProxy `timeout server` and `timeout client`, or `timeout tunnel`). Cloudflare's 100-second idle limit is covered by the heartbeat.
- **Connections.** Each stream holds one connection from the browser to the proxy and one from the proxy to Akkoord. Allow at least twice the number of devices you expect, plus normal traffic: Nginx `worker_connections` (per worker) and the open file limit of both services (`LimitNOFILE` in systemd, `ulimit -n` in a container). `-live-max` (default 5000) caps the streams on Akkoord's side; past it a new stream gets `503` with `Retry-After` and that page keeps polling.
- **HTTP/2 to the browser.** Browsers open at most six HTTP/1.1 connections per site; over HTTP/2 the stream and all other requests share one. Caddy, Traefik and Nginx (`listen 443 ssl; http2 on;`) do this by default or with one line.
- **Restarts.** When Akkoord restarts, every stream drops at once. Each stream asks its browser to wait a different time before reconnecting (2 to 10 seconds, spread wider when many streams are open so that about 250 come back each second), and a page whose stream fails outright (for example a `502` from the proxy while Akkoord is down) tries again after a random delay that doubles up to a minute. A proxy needs no retry or queueing of its own for `/api/live`.

The load test in `test/load` measures what one server holds (`make load-remote` on the disposable test runner, or `go run ./test/load` on a spare machine; never against a server people use). [docs/SCALE.md §1.4](docs/SCALE.md#14-live-stream-and-api-load) lists the numbers.

## Anubis (optional)

The *Band aanvragen* form and the public *Volg per e-mail* form already carry their own proof of work, so [Anubis](https://github.com/TecharoHQ/anubis) isn't needed. You can still put Anubis itself in front of your reverse proxy. If you put it in front anyway, let these paths through unchallenged, or the app, calendars and links break: `/api/*`, `/assets/*`, `/brand/*`, `/cal/*`, `/uitagenda.ics` and `/uitagenda.rss` (calendar apps and feed readers run no JavaScript), share links `/s/*`, invites `/i/*`, device codes `/d/*`, pairing `/koppel/*`, `/sw.js`, `/manifest.webmanifest`, `/favicon.ico`, `/healthz`, `/.well-known/*`, and a separate media origin if you use one. An example policy is in [DESIGN §6.4](docs/DESIGN.md#64-admin-tooling-no-open-sign-up-band-aanvragen-dec-2026).

## Verified upgrades

An operator who runs a management host can stage pinned releases and let a designated admin approve them in Beheer, with probes before and after: see [deploy/UPDATES.md](deploy/UPDATES.md). Without it, upgrade as under [Upgrades and migrations](#upgrades-and-migrations).
