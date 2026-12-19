# Journeys

Use the task as the starting point. Keep existing destinations usable from bookmarks.
This checklist describes the implemented paths. The verification section distinguishes
automated coverage from design decisions.

- [x] Protect planner undo, concurrent host saves, jam setup, policy drafts, take selection and the offline shell.
- [x] Carry IDs, filters, selected view and band through links, notifications, search and browser history.
- [x] Connect personal commitments, planner, public visibility, Scene, Invaller and guest actions.
- [x] Link preparation, performance, practice, assignments, arrangements and takes.
- [x] Return from space creation to explicit sharing. Connect conversations, requests and private contacts.
- [x] Group navigation, add optional Vandaag and adapt selectors, controls and administration to narrow screens.
- [x] Check key journeys, membership, recovery, offline access and cross-band permissions with local fixtures.

## Where to start and what to show

| Intent | Path and design decision |
| --- | --- |
| Catch up | Vandaag is the start page at `/` for everyone signed in, across bands and per role (UX §4ad): Straks, Te doen, Oefenen, Afronden and Gemist; aanhang see Optredens and new takes, an account in no band the ways back in. Direct URLs keep priority; offline it opens from the offline planner copy. |
| Find something | Search opens the event, collection or other resource in context. Notifications can target a request, message, timestamp or expense. Preserve browser history and restore scroll per entry while the shell lives. Older notifications with no detail ID open the parent view. |
| Make a sheet | Liedjes → song → visible action menu. Keep the text editor, import preview, arrangement, history and grip diagrams close. Let notation, page and stage views use their space. |
| Prepare a set | Choose or create a setlist from the song. A duration strip shows the sequence where timing is known. Open the related discussion, performance or play history in context. |
| Practise | Assign one song without replacing a member's list or completion marks. Oefenen brings assignments and section work together. Open the selected section and return to the sheet. |
| Plan a rehearsal or gig | Mijn agenda → exact Planner item → attendance, public status, discussion, Invaller, room booking or preparation. A booking starts with event details and still needs confirmation. Keep date, version and audience visible while editing. |
| Run a rehearsal | Open the rehearsal from the event or Vandaag. Show progress, jump to a song, practise or assign a section, and carry the event into a recording upload. |
| Record and publish | Opnames keeps resumable sources findable. Give the waveform priority on phones, choose takes by event and check the audience. Sources stay private. A new space returns to the share step and still requires confirmation. |
| Talk and follow up | Overleg → Alle gesprekken groups threads and joined pleinen with a search field. Use the existing conversation and audience controls. Context links return to the relevant event, arrangement or section. |
| Meet people | Band → members, profile, assignments or invitation. Ik keeps account, contact privacy, recovery and private balances together. Keep the band pot and personal debts distinct. |
| Discover nearby activity | Scene offers regional maps for events, musicians and listed bands. Prikbord offers Lijst for scanning, Bord for pinned notes and Kaart for location. The room filter leads to rehearsal space listings. |
| Administer | Beheer tabs become a native selector on narrow screens with the chosen page in the URL. Keep settings, access, recovery, moderation and approvals as forms or lists where accuracy matters. |

## Boundaries

- The server determines visibility. A link identifies a destination and grants no rights.
  Aanhang links open their own agenda. Substitute and Scene commitments expose only
  their permitted details. Public and cross-band song sharing keeps the existing scat boundary.
- Planner deletion waits through the undo period. Leaving before it commits keeps
  the event. Stale edits require a fresh decision. The offline shell is installed
  from the app entry, so a visit to Uitagenda cannot replace it.
- Map and board modes reuse the visible result set. Regional counts use 37 approximate
  anchors. Unmatched locations remain available in the list. Chat spaces have no
  physical position. No location permission, geocoder, external tiles or API key.
  The simplified European Netherlands outlines in `web/src/app/netherlands.ts`
  use [Natural Earth](https://www.naturalearthdata.com/about/terms-of-use/)
  1:10m provinces and lakes from the [vector data](https://github.com/nvkelso/natural-earth-vector/tree/master/geojson).
  Projection and layer names are in the file header.

## Verification

Run the focused journey with a disposable local band and one browser worker.
To save screenshots, create an output directory first.

```sh
mkdir -p bin/journey-shots
JOURNEY_SHOTS="$PWD/bin/journey-shots" E2E_JOBS=1 make e2e ARGS='--only journeys'
```

- The journey script covers the agenda, preparation, set picker, assignment,
  practice, upload handoff, conversations, maps, board, sharing, Beheer and startup
  preference. Screenshots cover 320 px, 390 px and desktop browser viewports.
- The widescreen script checks 16 primary pages at 1366, 1536 and 1920 px.
- The separate offline script covers a public calendar visit, a downloaded song,
  a queued edit and reconnection. Focused server tests cover host conflicts,
  privacy, search, notices, push, assignments, Invaller, membership and recovery.
- Browser fixtures exercise local data. Real devices, live band content and production
  delivery are outside this run. Run the full suite before landing on master.
