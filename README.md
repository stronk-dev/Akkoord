# Akkoord

*Waar muziek samenkomt: je band met akkoorden, liedjes, setlijsten, repetities en opnames, en de Scene om je heen, op je eigen server.*

Akkoord is a private workspace for a band. Write songs as chords over lyrics, agree on how each chord is played, build setlists, play from a stage view, plan rehearsals and gigs, and keep the recordings of every session. *Akkoord* means both "chord" and "agreed" in Dutch: where music comes together, in the band and in the scene around it.

It runs as a single Go binary with SQLite, and needs no external services. To grow, an operator can link machines (their own or lent by someone else), any S3-compatible store and FrameWorks for video and live, each self-hosted or used as a service. The interface is in Dutch.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/img/song-desktop-dark.png">
  <img alt="Zomerregen with chord diagrams above the song and chords over the lyrics" src="docs/img/song-desktop-light.png">
</picture>

## What it does for a band

- **Songs** (*Liedjes*): plain-text chords over lyrics with `[Section]` headers. A live preview, transposing and capo that keep each chord on its syllable, drag chords into place, import from text, ChordPro or a pasted chord sheet. Every save is a revision, with history and restore.
- **Grips** (*Grepen*): a library of chord voicings for guitar and other fretted instruments (open, barre, drop-2, drop-3, shells, triads), auto-fingering, embellishments, and per-song voicing sheets: how *we* play Abmaj7 in this song.
- **Stage and print** (*Podium*, *Papier*): fit a song to one screen or one page, in columns; page-turner pedals work.
- **Setlists** (*Setlijsten*): order songs, set the key and capo per gig, swipe through them on stage, share the set.
- **Planner**: rehearsals and gigs, who can make it, across several bands, with a calendar feed.
- **Practice** (*Oefenen*): drill the chord changes of a song, hardest first, with a metronome.
- **Recordings** (*Opnames*) let you upload a private rehearsal, split it into takes and publish selected takes to the band. Listen full screen, comment at a timestamp, compare takes and choose a reference. Keep session photos and videos together.
- **Talk** (*Overleg*): conversations per song, set or session, and spaces shared with other bands.
- **Scene** brings together local gigs, jams, forums, a musicians’ noticeboard and a stand-in list. Publish recordings, follow bands, watch live shows or go live from your musician card.
- **Sharing without lyrics**: a link for someone outside the band shows the song's chords and structure with *scat* (nonsense syllables) instead of the words.

### From rehearsal to gig

Follow four musicians in *De Demoband* as they prepare a show, listen back to a rehearsal and agree on the opening song.

<table>
  <tr>
    <td width="50%">
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset="docs/img/today-desktop-dark.png">
        <img alt="Upcoming rehearsal and work to practise" src="docs/img/today-desktop-light.png">
      </picture>
      <br><strong>Vandaag</strong>
    </td>
    <td width="50%">
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset="docs/img/planner-desktop-dark.png">
        <img alt="Rehearsals and gigs with availability for four band members" src="docs/img/planner-desktop-light.png">
      </picture>
      <br><strong>Planner</strong>
    </td>
  </tr>
  <tr>
    <td width="50%">
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset="docs/img/grips-desktop-dark.png">
        <img alt="Guitar chord diagrams with alternative fingerings" src="docs/img/grips-desktop-light.png">
      </picture>
      <br><strong>Grepen</strong>
    </td>
    <td width="50%">
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset="docs/img/practice-desktop-dark.png">
        <img alt="Practising chord changes from Zomerregen" src="docs/img/practice-desktop-light.png">
      </picture>
      <br><strong>Oefenen</strong>
    </td>
  </tr>
  <tr>
    <td width="50%">
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset="docs/img/setlist-desktop-dark.png">
        <img alt="The running order for Live aan de kade, including a break" src="docs/img/setlist-desktop-light.png">
      </picture>
      <br><strong>Setlijsten</strong>
    </td>
    <td width="50%">
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset="docs/img/stage-desktop-dark.png">
        <img alt="Zomerregen in the full-screen stage view" src="docs/img/stage-desktop-light.png">
      </picture>
      <br><strong>Podium</strong>
    </td>
  </tr>
  <tr>
    <td width="50%">
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset="docs/img/recordings-desktop-dark.png">
        <img alt="Band recordings grouped by session" src="docs/img/recordings-desktop-light.png">
      </picture>
      <br><strong>Opnames</strong>
    </td>
    <td width="50%">
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset="docs/img/session-desktop-dark.png">
        <img alt="A rehearsal recording with four song chapters" src="docs/img/session-desktop-light.png">
      </picture>
      <br><strong>Repetitie</strong>
    </td>
  </tr>
  <tr>
    <td width="50%">
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset="docs/img/player-desktop-dark.png">
        <img alt="Full-screen playback with chapter markers and a live spectrum" src="docs/img/player-desktop-light.png">
      </picture>
      <br><strong>Nu speelt</strong>
    </td>
    <td width="50%">
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset="docs/img/overleg-desktop-dark.png">
        <img alt="Four band members discussing the opening song" src="docs/img/overleg-desktop-light.png">
      </picture>
      <br><strong>Overleg</strong>
    </td>
  </tr>
  <tr>
    <td width="50%">
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset="docs/img/scene-desktop-dark.png">
        <img alt="An acoustic jam and a gig in the Utrecht area" src="docs/img/scene-desktop-light.png">
      </picture>
      <br><strong>Scene</strong>
    </td>
    <td width="50%">
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset="docs/img/scat-desktop-dark.png">
        <img alt="Public sheet for Zomerregen with chords and scat syllables" src="docs/img/scat-desktop-light.png">
      </picture>
      <br><strong>Delen</strong>
    </td>
  </tr>
</table>

### On a phone

<table>
  <tr>
    <td width="25%">
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset="docs/img/today-phone-dark.png">
        <img alt="Upcoming rehearsal and a song proposal on a phone" src="docs/img/today-phone-light.png">
      </picture>
      <br><strong>Vandaag</strong>
    </td>
    <td width="25%">
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset="docs/img/song-phone-dark.png">
        <img alt="The band’s chords and lyrics for Zomerregen on a phone" src="docs/img/song-phone-light.png">
      </picture>
      <br><strong>Liedjes</strong>
    </td>
    <td width="25%">
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset="docs/img/setlist-phone-dark.png">
        <img alt="The opening songs and capo changes for Live aan de kade on a phone" src="docs/img/setlist-phone-light.png">
      </picture>
      <br><strong>Setlijsten</strong>
    </td>
    <td width="25%">
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset="docs/img/stage-phone-dark.png">
        <img alt="Zomerregen in the full-screen stage view on a phone" src="docs/img/stage-phone-light.png">
      </picture>
      <br><strong>Podium</strong>
    </td>
  </tr>
  <tr>
    <td width="25%">
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset="docs/img/recordings-phone-dark.png">
        <img alt="Band recordings grouped by session on a phone" src="docs/img/recordings-phone-light.png">
      </picture>
      <br><strong>Opnames</strong>
    </td>
    <td width="25%">
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset="docs/img/player-phone-dark.png">
        <img alt="Full-screen playback with chapter markers and a live spectrum on a phone" src="docs/img/player-phone-light.png">
      </picture>
      <br><strong>Nu speelt</strong>
    </td>
    <td width="25%">
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset="docs/img/overleg-phone-dark.png">
        <img alt="Four band members discussing the opening song on a phone" src="docs/img/overleg-phone-light.png">
      </picture>
      <br><strong>Overleg</strong>
    </td>
    <td width="25%">
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset="docs/img/scene-phone-dark.png">
        <img alt="An acoustic jam and a gig in the Utrecht area on a phone" src="docs/img/scene-phone-light.png">
      </picture>
      <br><strong>Scene</strong>
    </td>
  </tr>
</table>

[All 52 images](docs/img) show the same fictional band on desktop and phone, in light and dark. Run `make screenshots` locally or [`make screenshots-remote REMOTE=my-runner`](test/e2e/README.md#the-readme-gallery) on a disposable runner to recreate them with synthetic audio and [original or public-domain songs](testdata/songs/README.md). `make release` refreshes the images whose inputs changed and keeps the rest.

## What we promise

- **Lyrics are never public.** Song text stays inside the band. Anything shown without signing in gets a scat version generated on the server, and the scat can't be turned back into the words.
- **Your band's data stays on your server.** No ads, no tracking, no analytics, no AI training on your songs, and no update checks unless an admin switches on the optional version check (off by default): it asks one fixed host for the newest release tag and sends nothing else. The optional abuse lists (disposable mail domains, Tor exits, an MX check of a typed address) are likewise off until an admin switches them on. The app works without external services. Rule 5 in [AGENTS.md](AGENTS.md) separates the few optional services of others, which only load for signed-in members who use them, from infrastructure the operator chooses to scale with (machines, S3, FrameWorks).
- **Recordings are private to whoever uploaded them** until they share them, enforced by the server.
- **No open sign-up.** Every account comes from an invite or an admin-approved band request.
- **Public domain.** The code is free for anyone to use, change and run, forever (see the licence below).

## Quick start

Try it on your machine (needs [Go](https://go.dev)):

```sh
git clone https://github.com/stronk-dev/Akkoord.git
cd Akkoord
make build
bin/akkoord invite -data akkoord.db -base-url http://127.0.0.1:8080 -new-workspace "Mijn band"
bin/akkoord -data akkoord.db
```

Open the printed link in your browser and you're in your band, at <http://127.0.0.1:8080>. Invite the others from *Band → Leden*.

Working on the code, or just looking around? `make demo` serves a populated demo band and `make dev` a local band of your own, each in one command; [DEVELOPING.md](DEVELOPING.md) has the details.

### Run with Docker

Images for amd64 and arm64 are published on every release: `ghcr.io/stronk-dev/akkoord:latest` (with ffmpeg) and `:slim` (distroless, without).

```sh
curl -O https://raw.githubusercontent.com/stronk-dev/Akkoord/master/compose.yaml
docker compose up -d
docker compose exec akkoord akkoord invite -data /data/akkoord.db -base-url http://localhost:8080 -new-workspace "Mijn band"
```

compose.yaml has HTTPS with Caddy and database backups with Litestream ready to switch on. [SELFHOST.md](SELFHOST.md#with-docker) explains them, and the alternatives.

Linking a [machine](deploy/machine/README.md) on another host to the app in Docker needs no host network: publish the machine listener's port on a private address of the host and set that address as the address for machines (Beheer → Machines, or `AKKOORD_MACHINES_ADVERTISE`). [SELFHOST.md](SELFHOST.md#linking-machines-to-an-app-in-docker) has the lines.

On one box, the optional update helper in compose.yaml lets an admin update from Beheer: it pulls the image from the registry your compose file names, only for a version the admin asks for there or you pin, never on its own, takes a backup first and puts the previous version back if the new one does not start well ([SELFHOST.md](SELFHOST.md#updating-from-beheer-on-one-box)).

**Run it for your band:** [SELFHOST.md](SELFHOST.md) covers the reverse proxy and HTTPS, passkeys, backups (Litestream plus the recordings and media folders), upgrades, the optional ffmpeg, and Docker.

## Documentation

| Document | What's in it |
|---|---|
| [Verified upgrades](deploy/UPDATES.md) | Optional operator staging, admin approval, maintenance windows and interrupted upgrades |
| [SELFHOST.md](SELFHOST.md) | Running your own server: flags, proxy, backups, upgrades, Docker |
| [CONTRIBUTING.md](CONTRIBUTING.md) | Setup, tests, conventions, the public-domain dedication |
| [SECURITY.md](SECURITY.md) | Reporting a vulnerability privately; what counts as critical |
| [AGENTS.md](AGENTS.md) | The hard rules and the stack, for people and coding agents |
| [docs/README.md](docs/README.md) | Every design doc in one line each, starting with the workflow map |
| [docs/UX.md](docs/UX.md) | The workflow map (the index of what Akkoord does), the app shell and every screen |
| [docs/DESIGN.md](docs/DESIGN.md) | The design: domain model, song format, privacy and scat, sign-in, recordings |
| [docs/RESEARCH.md](docs/RESEARCH.md) | Why the rules are what they are |
| [docs/CHANGELOG.md](docs/CHANGELOG.md) | Changes for developers and admins |
| [test/e2e/README.md](test/e2e/README.md) | The browser tests |

## Contributing

Bug reports, ideas and code are welcome. Read [CONTRIBUTING.md](CONTRIBUTING.md) first: in short, `make test`, `make e2e-changed` while you work and a full `make e2e` before a PR; Dutch in the interface, English in the code; test songs only original or public domain; and a public-domain dedication with a `Signed-off-by` line on your commits. Please follow the [code of conduct](.github/CODE_OF_CONDUCT.md).

Found a security problem? Report it privately, as described in [SECURITY.md](SECURITY.md).

## Support

Akkoord is free and belongs to everyone. If it helps your band and you want to support its development, you can sponsor the maintainer through [GitHub Sponsors](https://github.com/sponsors/stronk-dev). You can also give through [Liberapay](https://liberapay.com/stronk).

Donations pay for the software. If you use someone else's Akkoord server, questions about that server go to its admin.

## Licence

[Unlicense](UNLICENSE): Akkoord is in the public domain. Use it, change it, run it, sell it, without asking. Contributions are dedicated to the public domain as well (see [CONTRIBUTING.md](CONTRIBUTING.md)).

Akkoord uses [modernc.org/sqlite](https://gitlab.com/cznic/sqlite) and [golang.org/x](https://pkg.go.dev/golang.org/x) packages (BSD-3-Clause), and [esbuild](https://esbuild.github.io) (MIT) at build time. Their licences apply to those parts.
