# Akkoord

A private collaboration tool for bands: chord sheets and voicings, songs with lyrics and chords, setlists, a planner for rehearsals and gigs, session recordings, and contact with other bands nearby. Self-hosted as one Go binary with SQLite. No tracking, no ads, and lyrics are never public. Public domain (Unlicense).

**Full documentation:** [README](https://github.com/stronk-dev/akkoord#readme) · [Self-hosting guide](https://github.com/stronk-dev/akkoord/blob/master/SELFHOST.md) · [Changelog](https://github.com/stronk-dev/akkoord/blob/master/docs/CHANGELOG.md)

## Tags

| Tag | What |
| --- | --- |
| `latest`, `vYYYY.MM.DD` | With ffmpeg: recording proxies, waveforms, renders and video thumbnails on the server. |
| `slim`, `vYYYY.MM.DD-slim` | Distroless, no ffmpeg (recordings are then analysed in the browser). |

Images are built for `linux/amd64` and `linux/arm64` from the tagged source by GitHub Actions. The same images are on `ghcr.io/stronk-dev/akkoord` and `cpnchad/akkoord`.

## Quick start

```sh
curl -O https://raw.githubusercontent.com/stronk-dev/akkoord/master/compose.yaml
docker compose up -d
docker compose exec akkoord akkoord invite -data /data/akkoord.db -base-url http://localhost:8080 -new-workspace "De Band"
```

Open the printed link to make the first account; it is offered "Maak mij beheerder". For anything beyond your own machine, put a reverse proxy with HTTPS in front and set `AKKOORD_PUBLIC_URL`: see the [self-hosting guide](https://github.com/stronk-dev/akkoord/blob/master/SELFHOST.md) for Caddy, nginx and Traefik, backups (Litestream for the database, rsync or restic for `recordings/` and `media/`) and upgrades.

Volumes: `/data` (the SQLite database), `/recordings`, `/media`. Port 8080. Runs as uid 65532.
