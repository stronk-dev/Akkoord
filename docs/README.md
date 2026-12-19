# Akkoord docs

Start with the workflow map: every other doc is detail behind one of its steps.

| Doc | What it is for |
|---|---|
| [UX.md](UX.md) | **The workflow map** ("The band's way of working"): every domain, step, persona flow and measured journey; then the app shell and every screen. |
| [PERSONAS.md](PERSONAS.md) | Who is around a band, what Akkoord offers each of them today and their narrative flows. |
| [DESIGN.md](DESIGN.md) | Architecture and contracts: domain model, song format, privacy and scat, sign-in, recordings, conversations, machines. |
| [RESEARCH.md](RESEARCH.md) | Why the hard rules in AGENTS.md are what they are. |
| [BANDS.md](BANDS.md) | One person in several bands: tiers, switching, what spans bands. |
| [AANVULLEN.md](AANVULLEN.md) | Completing a sheet from sources and tools: chords, words, bar lines, proposals. |
| [ANCHORING.md](ANCHORING.md) | How chords stay on their syllables, Uitlijnen and import placement. |
| [IMPORT.md](IMPORT.md) | Song import: files, other apps, lookups. |
| [CATALOGUE.md](CATALOGUE.md) | The optional catalogue index: datasets, licences, matching. |
| [PRACTICE.md](PRACTICE.md) | Practice, the work list, collections and grips. |
| [TAKES.md](TAKES.md) | Published takes: where they live, how they are found and discussed. |
| [TRACKS.md](TRACKS.md) | Song tracks, the timing of a performance, pitch, tuning and speed. |
| [STEMS.md](STEMS.md) | Partijen: stem separation on a linked machine. |
| [SESSION_PHOTOS.md](SESSION_PHOTOS.md) | Photos and videos of a night. |
| [SOCIAL.md](SOCIAL.md) | The social layer around bands: principles, publishing, discovery and shared rules. |
| [BEHEER.md](BEHEER.md) | Running a server: the operator's guide by task and the admin API. |
| [TOPOLOGY.md](TOPOLOGY.md) | Hosting shapes, runners, cells, storage placement and federation. |
| [SCALE.md](SCALE.md) | What one server holds and how it grows. |
| [MODULES.md](MODULES.md) | Where each responsibility lives in the code. |
| [CHANGELOG.md](CHANGELOG.md) | Changes for developers and admins, per release. |

`img/` holds the README gallery (`make screenshots`). `links_test.go` checks the front-door links; `journeys_test.go` checks that the workflow map names every journey in `test/e2e/reach-journeys.mjs`.
