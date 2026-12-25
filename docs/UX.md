# Akkoord app shell and journeys

The workflow map below is the index of everything Akkoord does: every
domain, step, persona flow and measured journey. The rest of this file and
the other docs ([README](README.md)) are the detail behind it.

**Live event.** At a confirmed rehearsal or gig, *Live instellen* sets the
audience and recording defaults. During the event an eligible band member
can use *Live gaan* with a phone or encoder. A lid on stage can hand the
night's camera to someone without an account: *Wie filmt?* → *Camera geven
aan…* makes one link (at a gig, inside that person's briefing) that goes
live from one phone as the lid's stream; the band sees *Camera: Lotte* and
can stop it, allow another phone, withdraw it or send a fixed hint such as
*Geen geluid*. Before a public broadcast,
the poster offers *Volgen* and *Herinner me*. Viewers open *Nu live* on
the same appointment. *Kwaliteit* switches between automatic video and
audio alone. When a public replay is available, the viewer shows a link
and how long it remains available. A recorded stream offers *Vanaf het begin*, a
timeline, and a return to the live edge. Signed-in viewers chat next to
the video on a desktop or beneath it on a phone. On a monitor the video
uses the space above the controls. Seek across the player width and keep
the conversation composer accessible without scrolling. A musician about to start
a song can ask a viewer to post a message, then choose *Chat beheren →
Moderatoren* to hand off moderation. Each message has a menu for reporting
abuse. See [Live video](LIVE.md).

**Usual roles.** Open *Mijn vaste rollen* from Bezetting or use *Ik → Mijn
profiel*. Choose *Vast* for default assignments and automatic planner coverage,
*Soms* for skills available on request, and *Niet* to remove a profile role.
These choices are per band. Explicit assignments survive a profile change.
Existing instruments all stay on *Vast* until changed. An instrument symbol
identifies the part beside the member portrait or initials. The names, offer
and availability remain readable without the symbol.

**Finite availability.** In *Agenda → Maand → Meerdere dagen*, pick weekdays
or drag over dates, then choose afternoon, evening or both. The period starts
today in the current month or on the first day of another month. It defaults
to six weeks. Preview shows each day part before saving. Existing answers are
kept unless explicitly replaced. A booking in another band always stays.
These are dated answers, independent of the standing rehearsal rule. The
confirmation offers undo for the latest batch for 15 minutes.

## The band's way of working · 21 December 2026

Akkoord is not a box of tools. It follows the work a band does, in eight
domains. Domain 1, making music with a song, is the main one; the other
seven carry it. Every screen should say which step of which domain you are
in and what comes next. **A control that serves no step of any domain is a
candidate to go.** Vandaag answers one question only: what is my next step,
in any domain and any band, today.

Each domain below lists who it serves (personas by their number in
[PERSONAS.md](PERSONAS.md) §2), its cycle or main jobs as steps, where each
step lives (screen names as in the Dutch UI), the journeys in
`test/e2e/reach-journeys.mjs` that measure it, the narrative flows of
[PERSONAS.md](PERSONAS.md) §4 it carries (by flow name and step), and its
rules: what belongs there and what does not. *Designed* means written down,
not on master. Each **Measured by** group names a numbered step in that
domain. When adding a reach journey, place its ID here and record its
step in [the test index](testdata/journey_steps.tsv). `go test ./docs/`
checks the step name, domain and IDs in both directions. A journey can
measure more than one step.

**What a journey measures (K20, K22).** A journey's goal is the element
that answers the persona's question or completes the action: the names
under *Nog geen antwoord*, a gear item, the row in *Wacht op jullie*, the
link button. Never a heading, a tab or a section that is on screen whatever
the answer. Each journey also names its **moment**, from its persona and
trigger: *hands-free* (while playing or singing), *one-hand* (standing,
holding an instrument), *glance* (on stage or on the bus) or *desk* (at home
with both hands). A hands-free journey that needs a single tap or key press
in that moment fails, whatever its tap budget, so "one press per section"
is a failure while the leader plays. A persona of [PERSONAS.md](PERSONAS.md)
§2 or a step below with no path on master has a journey marked `noPath` with
a one-line reason. Reach prints each exclusion and its reason on every run, so a gap stays visible
until a feature turns it into a measured journey. Outside contributors
are not a persona and have no domain: they work in the repository
(CONTRIBUTING.md), not in the app.

### 1. Muziek maken: the song loop

**Who.** Actief and passief lid (R2, R3), invaller (R5), the regelaar
(R1), the multi-band musician (R6); the stille lid (R4) through print,
offline and a personal briefing.

| Step | Song status | What the band does | Where |
|---|---|---|---|
| 1. Kiezen | Suggestie | Someone proposes a song; the band listens, reacts and decides on the song. | Liedjes → + Liedje → Voorstellen; the song's Kiezen card |
| 2. Uitzoeken | Uitzoeken | Make the sheet (import, Aanvullen, Bronnen), pick the key, decide who plays what. | The song: Bewerken, Bronnen, Bezetting |
| 3. Oefenen | Instuderen | At home: one work list (the leerlijst a group in it, §4ap), Meespelen. Together: rehearsals in the Agenda. | Oefenen, Agenda |
| 4. Klaar | Klaar | The song is in the band's repertoire. | Liedjes |
| Stoppen | Niet meer | The band no longer plays it: kept in the library, out of every picker; reversible. | The song's status chip; Liedjes → Niet meer |
| 5. Spelen | Klaar | A gig is planned, a setlist made, the song played from the stage. | Agenda, Setlijsten, Podium |
| 6. Terugluisteren | any | A recording of the rehearsal or gig; takes go back to step 3. | Agenda → Geweest and Opnames |

**The status works itself out** (band leader's decision, 22 Dec 2026, P0-24;
DESIGN §4e). Nobody has to keep it up to date: a song is *Klaar* once the
band played it at a gig (the Gespeeld log, or a confirmed gig whose set held
it), *Instuderen* while it is on a set and not yet played, *Uitzoeken*
otherwise; *Suggestie* is a proposal and *Niet meer* the band's decision, and
both stay. Anyone may still pick a status on the chip: it holds and shows as
manual (a small pen, *Met de hand gezet door {naam}, {dag}* in the menu)
until the facts agree or the band plays the song at a gig after the choice;
*Weer vanzelf laten gaan* hands it back. A status nobody maintains is never
shown as a fact. The line of the loop lives on Band → Overzicht (§4ao).

**Measured by.**

- **1.1 Kiezen** · `lid-propose`, `lid-react-listen`, `lid-vote`, `lid-topic`, `lid-songs-state`,
  `drummer-status`, `lid-loop-next`, `new-loop`, `lid-status-why`, `passief-stemmen-groepslink`
- **1.2 Uitzoeken** · `lid-addsong`, `lid-cover-zoeken`, `lid-import-chordlist`, `lid-editsong`,
  `leider-gegevens`, `lid-bewaard-zien`, `leider-conflict`, `lid-tab-new`, `lid-part-lane`,
  `lid-bas-onder-regel`, `lid-tab-plakken`, `lid-fret-op-telefoon`, `lid-blazers-raster`,
  `lid-podium-eigen-partij`, `invaller-ziet-baslijn`, `lid-zangregel-na-partij`, `leider-tabs-opruimen`,
  `lid-ongedaan-na-inklappen`, `lid-chordsize`, `lid-screenmargin`, `lid-hidesolos`, `lid-kant`,
  `lid-section`, `lid-section-work`, `lid-section-note`, `lid-repeat-section`, `lid-aanvullen`,
  `lid-aanvullen-tool`, `lid-uitlijnen`, `lid-aanvullen-bron`, `lid-aanvullen-tab`,
  `lid-aanvullen-import`, `lid-meetikken`, `lid-sources`, `lid-source-pick`, `lid-history`,
  `lid-transpose`, `lid-versiering`, `lid-pen-ink`, `leider-fix-chord`, `leider-fix-line`,
  `lid-fix-akkoord-telefoon`, `lid-voorbeeld-telefoon`, `lid-brontekst-telefoon`, `leider-song-part`, `lid-eigen-partij-sax`,
  `lid-woord-opmerking`, `leider-opmerking-in-tekst`, `lid-opmerking-origineel`
- **1.3 Oefenen** · `lid-practise`, `lid-date-practice`, `lid-oefenmaten`, `lid-playalong`, `lid-vorige-keer`, `lid-drill`, `lid-oefen-grepen`,
  `lid-grip`, `lid-grip-section`, `lid-chord-look`, `lid-tuner`, `lid-dialoog-sluiten`, `lid-ready`,
  `inv-learn`, `inv-learn-push`, `inv-learn-vandaag`, `inv-learn-gigpack`, `inv-drill`, `inv-practice-part`, `inv-reference`,
  `inv-tick`, `inv-one-list`, `inv-set-practise`, `inv-take-flat`, `lid-live-note`, `lid-song-work`,
  `inv-loop-next`, `passief-afspeellijst`
- **1.4 Klaar** · `lid-songstatus`, `lid-songstatus-row`, `lid-song-facts`, `lid-song-rhythm`,
  `lid-song-click`
- **1.5 Spelen** · `lid-agenda-next`, `lid-agenda-date`, `lid-agenda-rhythm`, `leider-agenda-rest`,
  `lid-agenda-last`, `lid-chart`, `lid-song-en`, `leider-song-de`,
  `lid-opmaak-letters`, `lid-mijn-partij-tik`,
  `lid-luister-youtube-telefoon`, `lid-chart-search`, `lid-zoek-regel`, `cover-filter`, `lid-tab-read`, `lid-j10-pin`, `lid-setlist`, `lid-setlijsten-place`, `lid-stage-mypart`,
  `lid-stage-next`, `lid-stage-letters`, `lid-stage-donker`, `lid-stage-ink-donker`, `lid-stage-slot`, `lid-stage-key`,
  `lid-stage-run`, `lid-listen-run`, `lid-toonmix`, `lid-return-mix`, `lid-setkey`, `lid-setgigkey`,
  `lid-tosetlist`, `lid-song-setlist`, `lid-stage`, `lid-set-podium`, `lid-screen-flow`, `drummer-play`,
  `lid-print`, `leider-setbinder`, `leider-print-stil-lid`, `leider-set-flow`, `leider-welke-set`, `cover-medley`, `cover-sets`, `cover-swap`, `cover-achter-de-hand`, `inv-chart`,
  `leider-lesbrief`, `leider-oefenlijst`, `laag-often`, `les-songs`, `les-chords`, `les-when`, `docent-binnen`, `drummer-click`,
  `drummer-stop`, `drummer-vorm`, `lid-stage-turn`, `lid-stage-sections`, `lid-set-door`, `leider-lead-section`, `leider-point`,
  `leider-chunk-turn`, `lid-chunk-follow`, `lid-chunk-take`, `leider-who-sees`, `leider-chunk-see`,
  `lid-stage-alto`, `leider-deel-nummer`, `leider-set-spotify`, `lid-pad-samen`, `lid-pad-stage`, `lid-pad-line`, `lid-pad-loose`, `lid-podium-mijn-opmerkingen`
- **1.6 Terugluisteren** · `lid-session`, `lid-take`, `lid-take-song`, `lid-take-werklijst`, `lid-take-comment`, `lid-take-openen`, `lid-lange-opmerking-bewaard`,
  `lid-new-take`, `lid-nieuwe-takes`, `lid-wrapup`, `lid-wrapup-check`, `lid-werklijst-erna`, `lid-carry`, `lid-lately`,
  `lid-take-timing`, `stil-past`, `lid-evening-strip`, `lid-take-october`, `lid-take-beter`, `lid-idea-to-song`,
  `lid-fix-cut`, `lid-open-night`, `lid-processing`, `lid-process-session`, `lid-split-session`,
  `lid-find-old-session`, `lid-find-jam`, `lid-studio-plan`, `lid-studio-mixes`, `lid-upload`,
  `lid-recorder-marks`, `lid-record`, `lid-record-vandaag`, `lid-band-videos`, `lid-losse-opname-koppelen`

**Flows.** *Actief lid* 2 (songs, recordings), *Invaller* 2–3 (the
briefing, the leerlijst, the gig), *De regelaar* 2 (the first songs);
*Lid publishes a release*
starts from a take here (step 6) and goes on in domain 4.

**Rules.**
- **The status is the loop position**, so it is the first thing on a song, in
  its menu and on its row, settable in one tap.
- **Actions are grouped by step**, not listed flat: spelen and oefenen,
  voorbereiden, plannen, delen, beheren.
- **What a member sees first follows their part in the loop**: a drummer
  needs the setlist, the tempo and the takes before grips and tunings. Nothing
  is removed; the rest folds behind one Meer in its group.
- **A take leads back to step 3.** A take of a song carries *Op mijn
  werklijst* as a visible action: the song goes on the member's own werklijst
  in Oefenen (see [Object pages on a phone](#4aj-object-pages-on-a-phone-u90-built-19-dec-2026)).
- **Tools serve a step.** Grepen and the drill are tools of steps 2 and 3,
  reached from the song and from Oefenen. So are the tuner, Meetikken,
  Samen (one member leads the screen at a rehearsal) and the Lesbrief.

### 2. De band runnen

**Who.** The regelaar (R1), the passief and the stille lid (R3, R4),
invaller (R5), waiting (M2), vertrekkend lid and the resting band (R7),
helper (R11), the room's technician (R12), a band after a death (M4).

| Step | What happens | Where |
|---|---|---|
| 1. Beginnen | Request a band, set it up already as a private draft while it waits (*Alvast klaarzetten*, A2 M36), the operator approves and the same band goes live (or the start code makes the first lid). | `/aanvragen`; the no-band start page → *Band aanvragen* |
| 2. Erbij halen | Invite as lid, invaller or aanhang; add someone without an account by name, who counts once answered for (DESIGN §9f, A2 M39); four eyes approve; revoke links. | Band → Leden → *Uitnodigen*, *Iemand zonder account*, *Wacht op jullie*, *Links en zoeken* |
| 3. Wie speelt wat | Tiers, usual roles (*Vast*, *Soms*), invallers with an end date, the leerlijst, Bandregels. | Band → Leden; Ik → Instellingen → *Jij in {band}*; Oefenen (the invaller's side) |
| 4. Plannen | Propose a date, answer availability (also for a bandmate who answered in the group chat, §4ay), nudge, confirm; gear and room needs. The synthetic room fixture continues on the same rehearsal through phone confirmation and cost review. | Agenda (the day part, *Herinner*, *Bevestigen*); the appointment's page `/afspraak/{id}` (*Kom je?*, *Programma*, *Wat we nodig hebben*, §4ar; *Delen* into the group chat, §4ax); Agenda → *Delen*: a few dates as a group link anyone fills in, a personal link or only text (§4bb); Band → Spullen |
| 5. Optreden regelen | The gig pack (Draaiboek, set times, place), crew roles (*Taken*), a stand-in, the stage plot for the sound engineer. | Agenda → the gig; Band → Podiumplan (`/band/podiumplan`); outsiders get one gig link `/optreden/{token}` (old `/podiumplan/{token}` links redirect) |
| 6. Geld | Fees and costs in the band's ledger, rent of a shared room; personal debts across bands; a dep's own jobs with fee and paid. | Band → Geld (was Pot); Ik → Mijn geld (M58; per band your stand, then Wie betaalde wat); Ik → Invalwerk (§4ad); the gig's *Gage en kosten*; Vandaag's *Geld* line after a gig (I09) |
| 7. Terugkijken | The year in numbers, the band's history. | Band → Statistiek; Band → Overzicht → *Kroniek* |
| 8. Bijhouden | Name and logo, plan and storage, the band export. | Band → Instellingen (*Plan en gebruik*) |
| 9. Wisselen en stoppen | A bandmate who went quiet (one quiet notice to the other lids, §4i2), Vertrek and oud-lid, In memoriam, resting and waking, ending the band. | Ik → Instellingen → *Ingrijpend*; Band → Leden (the row); Band → Instellingen → *Ingrijpend*; `/afscheid` |

**Measured by.**

- **2.1 Beginnen** · `nob-request`, `vis-bandrequest`, `anon-request`, `solo-start`
- **2.2 Erbij halen** · `leider-invite`, `aanhang-uitnodigen-zien`, `leider-requests`, `leider-links`, `wacht-status`,
  `wacht-remind`, `leider-remind-waiting`, `nieuw-lid-persoonlijk`
- **2.3 Wie speelt wat** · `leider-tier`, `leider-band-lineup`, `lid-members`, `lid-roles`,
  `leider-leerlijst`, `leider-leerlijst-geven`, `invaller-40`, `inv-until`, `leider-until`
- **2.4 Plannen** · `leider-rehearsal-repeat`, `lid-weekly-answer`, `lid-availability-range`,
  `lid-next`, `lid-answer`, `passief-antwoord-push`, `stil-antwoord-mail`, `lid-day-who`, `lid-which`, `inv-answer`, `inv-which`, `inv-begin-answer`,
  `inv-plan`, `inv-own-edit`, `leider-who-open`, `leider-complete`, `lid-date-page`, `leider-date-prep`,
  `lid-wie-speelt`, `leider-date-lineup`, `leider-score`, `leider-invite-date`, `leider-remind`,
  `leider-confirm`, `leider-confirm-date`, `lid-still-right`, `lid-plan`, `lid-gear`, `lid-bring`,
  `inv-room`, `leider-room`, `leider-venue`, `leider-answer-for`, `leider-delen-groepsapp`,
  `passief-kom-je-groepslink`, `lid-maand-invullen`
- **2.5 Optreden regelen** · `lid-gigpack`, `inv-gig`, `leider-ready-day`, `leider-wie-nog-niet`, `leider-week-regelen`, `leider-crew`, `aan-crew`,
  `lid-crewtasks`, `leider-findsub`, `engineer-inputs`, `leider-plot-gig`, `leider-podiumplan`,
  `leider-direct-terms`, `lid-organiser-set`, `leider-live-mods`,
  `inv-podiumplan`, `leider-podiumfill`, `leider-ready`, `geluid-first`, `geluid-often`, `inv-one-gig`,
  `dep-set-gewijzigd`, `leider-player-brief`, `inv-confirm-gig`, `lid-gig-gear`, `crew-link`, `leider-delen-optreden`,
  `leider-set-van-optreden`, `leider-draaiboek`
- **2.6 Geld** · `lid-pot`, `lid-pot-glance`, `lid-fund-en`, `leider-fund-de`, `leider-pot-behind`, `lid-pot-owe`, `inv-fee`,
  `lid-wbw-add`, `lid-gigkosten`, `lid-pot-kosten-check`, `lid-balance`, `leider-afrekenen`, `lid-rekeningnummer`, `dep-ledger`
- **2.7 Terugkijken** · `lid-stats`, `lid-kroniek`, `lid-pad-read`
- **2.8 Bijhouden** · `leider-name`, `leider-plan`, `leider-export`
- **2.9 Wisselen en stoppen** · `leider-remove`, `lid-leave`, `inv-leave`, `leider-rest`,
  `leider-handover`, `leider-end`, `leider-wake`, `nabestaand-first`, `leider-stil`

**Flows.** *De regelaar* 1–6, *Actief lid* 1, 2 (planner, pot), 4–5,
*Passief lid* 1–2, *Het stille lid* 1–2, *Invaller* 1, 3–4, *Wachtend*,
*Vertrekkend lid* 1 and 3, *Helper*, *De zaal*, *Na een overlijden* 1.

**Rules.**
- **Actions on people live in Band → Leden**; Vandaag only lists them
  (§4ad). Band → Overzicht reads, it never acts.
- **The band's money is a ledger, never a payment** (SOCIAL §7). Band → Geld
  (the pot) is the band's; Ik → Mijn geld is the person's, per band and across bands (I09; named *Mijn geld* in M58).
- **A departing member chooses what stays.** Vertrek, oud-lid, In
  memoriam and resting keep history and the export (DESIGN §10.2).
- **Gig access follows the role.** A one-off helper sees the assigned task.
  Regular crew see confirmed gig dates. A sound engineer may also receive
  the technical plan for one evening. Stand-ins see the set and leerlijst.

### 3. Samen praten

**Who.** Everyone in a band (R2, R3, R5, R8), other bands (R15),
moderators (R17), musicians across bands (R10, R6).

| Step | What happens | Where |
|---|---|---|
| 1. Kletsen | The band channel, the Aanhang channel, channels per topic; a *Mededeling* that reaches everyone, one per day (K51). | Overleg → Kanalen (*Algemeen*, *Aanhang*) → composer → *Mededeling*; Vandaag → *Wie schreef me* tile |
| 2. Bespreken | A topic on a song, set or rehearsal; an agreement on a part, chart, reference, set order or retiring a song with a deadline. Starting one asks *Waarover?* first (the next dates, songs, sets, takes; the whole band last and optional, E70). | Overleg → *Onderwerpen en voorstellen* → *Nieuw onderwerp*; Overleg → Inbox → + → *Over een liedje, afspraak, set of opname*; Algemeen's line → *Waarover?*; the song's Overleg; Vandaag → *Te doen* |
| 3. Bijblijven | Notices, what changed, who wrote to me; *Stil* for a channel or a band (K51). | The bell (Meldingen); Vandaag → *Sinds je laatste keer*; Overleg → Inbox; the channel's header → *Stil*; Ik → Instellingen → Meldingen instellen → *Bandgesprekken stil* |
| 4. Eén op één | A conversation with a bandmate (*Bericht* on their card or face) or with a musician in another band, after a contact request; every message is told (bell, push, e-mail per your settings). | Band → Leden → card → *Bericht*; Overleg → Inbox → Privé; Vandaag → *Wie schreef me* |
| 5. Tussen bands | A space with a connected band; a plein by region, genre or topic. | Overleg → Ruimtes, Scene → Pleinen |
| 6. Ingrijpen | Close, move, pin or rename a topic. Read the log, hide a message or appeal a decision. A plein's moderator answers reports about their plein under *Meldingen*, with the short guide pinned on top (E63). | Scene → Pleinen → topic → ⋯, *Logboek*, *Bezwaar maken*; the plein → *Meldingen*; the bell |

**Measured by.**

- **3.1 Kletsen** · `lid-chat`, `lid-chat-news`, `aan-chat`, `lid-channel-rename`, `lid-announce`, `lid-foto-in-gesprek`
- **3.2 Bespreken** · `lid-topic`, `lid-change-deadline`, `lid-wat-is-open`, `lid-vote`
- **3.3 Bijblijven** · `lid-first`, `lid-waits`, `lid-missed`, `lid-missed-topic`, `lid-missed-take`,
  `lid-terug-na-week`, `lid-gone`, `lid-inbox`, `lid-search`, `lid-search-phone`, `lid-mute-channel`, `lid-scene-open`, `nob-voorjou`,
  `inv-voorjou`, `leider-voorjou`, `nob-day1`, `lid-prikbord-replies`, `lid-notice-on-song`, `lid-melding-naar-opmerking`
- **3.4 Eén op één** · `lid-dm`, `lid-ask-bandmate`, `inv-dm-notice`
- **3.5 Tussen bands** · `lid-topic-read`, `lid-topic-new`, `lid-topic-reply`, `lid-plein`,
  `lid-cafe-read`, `nob-cafe`, `nob-plein-propose`, `nob-firstpost`, `lid-space`, `buur-first`,
  `buur-often`, `leider-plein-promo`, `leider-plein-openbaar`
- **3.6 Ingrijpen** · `mod-plein`, `mod-topic`, `mod-slow`, `mod-rust`, `lid-report-message`, `mod-report`

**Flows.** *Lid* 2–3 (Overleg, proposals, Bandregels, Melden),
*Aanhang* 2 (the Aanhang channel), *Andere bands* 2 (spaces, pleinen),
*Moderator* 2, *A reply is reported* 1–3.

**Rules.**
- **A vote informs, a person acts**: an accepted proposal is applied by a
  member in one tap; offline replies never count as consent.
- **No strangers in your inbox** (SOCIAL §2.2): first contact is a request.
- **The bell carries notices, Te doen carries actions**, Inbox carries
  messages. None is a second copy of another.
- Talk about a song starts from the song, so it serves domain 1 step 1 or 2.

### 4. Naar buiten

**Who.** The regelaar (R1), aanhang (R8), other bands (R15), publiek
zonder account (R9), the host of a jam or scene evening (R14).

| Step | What happens | Where |
|---|---|---|
| 1. Laten zien | The band page and the public page, a group photo, photos of the night, *Gevonden worden* (bandgids, repertoire answers). | Band → Bandpagina; `/p/{slug}`; a night's album → *Op de bandpagina* (`/p/{slug}/avond/{key}`) |
| 2. Uitbrengen | Release a finished file, take or video now or later. Schedule a première, edit a release or publish a post. | Scene → *Iets uitbrengen*, or open a take in Opnames → *Uitbrengen*. Edit from the release itself. Band → Bandpagina → *Releases* lists releases and weekly totals. |
| 3. Aanhang | Aanhang join by link or ask on the public page; they see gigs, takes *Voor aanhang*, RSVP, help. | Vandaag (aanhang start page) → *Optredens*; Agenda; Opnames |
| 4. Volgen | Follow a band or musician, watch a live performance or replay, hear releases and get updates; without an account by e-mail (new public releases and gigs only). | Scene → Luisteren → Nu live, Voor jou, *Volgen* on a band page or card, `/p/{slug}` feeds, *Volg per e-mail* on `/p/{slug}` and a public release |
| 5. De scene | The hub agenda, event pages with RSVP, open jams with signups and a song pool, *Nog eens spelen?*, the Prikbord. Without an account the public pages are one door: `/uitagenda`, `/luisteren`, band, musician, release and night pages link to each other and carry the place's name; the landing page has *Je bent fan*; signed-out `/scene` shows the place's public door. | Scene → Voor jou, Pleinen, Prikbord, Uitagenda, Gids; `/uitagenda`, `/luisteren`, `/scene` signed out |
| 6. Melden | Report a post, reply or release, also without an account. | *Melden*; the public report form, `/melden/{code}` |

**Measured by.**

- **4.1 Laten zien** · `leider-bandpage`, `leider-bandphoto`, `muzikant-waar-spelen`, `vis-post`,
  `vis-gig`, `leider-photos-public`, `lid-photo-takedown`, `lid-photo-request`, `leider-perskit`, `zaal-perskit`
- **4.2 Uitbrengen** · `leider-audience`, `leider-release-choose`, `leider-release`, `leider-release-bestand`,
  `leider-release-plan`, `lid-release-live-take`, `leider-release-concept`, `leider-release-bewerken`, `lid-premiere`,
  `lid-premiere-video`, `leider-geheime-link`, `vis-geheime-link`, `vis-instagram`, `lid-tijdreactie`, `leider-releases`,
  `lid-cijfers`, `lid-delen-insta`, `leider-post`
- **4.3 Aanhang** · `aan-next`, `aan-listen`, `aan-luisteren-bus`, `aan-binnenkort`, `aan-niet-volgen`, `aan-onderweg`, `aan-event-nonames`,
  `aan-rsvp`, `aanhang-waar-wanneer`, `aanhang-kijken`, `aan-unfollow`, `vis-fan`, `lid-kijklink-maken`, `fam-kijklink`
- **4.4 Volgen** · `lid-nu-live`, `lid-band-live`, `lid-terugkijken`, `fam-kijken`, `lid-luisteren`, `lid-aanraden`, `nieuw-ontdekken`, `nob-demo`, `nob-demo-openbaar`,
  `vis-ics`, `lid-follow`, `oud-often`, `leider-promo`, `leider-live-delen`, `fan-kijklink-vooraf`, `fan-volg-release`, `fan-optreden-agenda`
- **4.5 De scene** · `host-jam-night`, `host-binnenloper`, `host-bord`, `host-jam-repeat`, `vis-uitagenda`, `vis-share`, `lid-scene`,
  `lid-event-names`, `lid-spelen-week`, `lid-spelen-vanavond`, `lid-vaste-avond`, `doc-beginners`,
  `host-person-jam`, `band-support-reply`, `band-gezocht-avond`, `inv-wilspelen`, `lid-prikbord`, `lid-prikbord-bord`,
  `leider-support`, `fan-van-link`, `fan-van-link-start`, `fan-van-link-scene`, `muzikant-avond-meespelen`, `host-avond-openbaar`
- **4.6 Melden** · `vis-report`

**Flows.** *Aanhang* 1–5, *Publiek zonder account*, *Host*, *Lid publishes a release*,
*Fan follows and gets told*, *Outsider reports a public release for
copyright* 1–3, *Andere bands* 2 (directory, a co-hosted jam).

**Rules.**
- **Lyrics never leave the band** (AGENTS rule 1): outsiders get scat, a
  release has no lyrics field.
- **No feed race** (SOCIAL §2.3): no ranking, likes or public counts; the
  owner sees totals, never who.
- **Every public surface is opt-in** and every shared thing has an owner
  band.
- Aanhang is a band tier (domain 2) that lives here: its pages are about
  hearing and coming, never about making the music.

### 5. Als muzikant zelf

**Who.** Muzikant zonder band (R10), multi-band musician (R6),
vertrekkend lid (R7), invaller looking for work (R5), band coach (2.26).

| Step | What happens | Where |
|---|---|---|
| 1. Bij een band komen | A code, *Aanhang worden*, a band of your own; a musician invite from someone you know (no band, DESIGN §6.4), with K54's second-way sheet right after. Invite a musician yourself once off probation: three open links, a used one comes back after the invitee's probation. | No-band start page or band chip → *Bij een band komen*; the link `/i/{code}`; Ik → *Uitnodigen* |
| 2. Gevonden worden | The Muzikantkaart, the invallerlijst and the days you are free for dep work (E94), *Nummers die ik ken*, *Beschikbaar* on the Prikbord, a saved search. Invisible for a while: switch the card off. *Kaart verwijderen…* asks in the app's dialog, names what goes and keeps your own recordings (K14). | Ik → Muzikantkaart → *Gevonden worden* (the page's first tab); Scene → Prikbord |
| 3. Gevraagd worden | A band asks you to stand in from your card or a list; you answer. | Scene → Gids → Muzikanten → *Vragen om in te vallen*. Answer in Scene → Voor jou; while a question waits, the Muzikantkaart has one line pointing there, never a second answer place |
| 4. Eigen werk | Go live, upload, release and post as yourself. Choose whether to share a public musician page. | Ik → Mijn opnames → *Uitbrengen* or *Mijn releases*. Live, *Iets uitbrengen*, posts, videos and the public profile in Muzikantkaart → *Eigen werk* → *Mijn berichten* · `/muzikant/{slug}` |
| 5. Meerdere bands | One availability answer, clashes marked, switch band. A coach (DESIGN §10.2 *Coach*) sees every coached band in one tile: what is new and when next. | Vandaag (day ribbon, across bands; *Coaching*); Ik → Mijn agenda; band chip |
| 6. Na een band | Oud-lid: the takeaway and the afscheidsmap; your own recordings and photos of no band (§4q2); your own chart notes and private pen, also after an invaller's end date (E93). In no band at all, the whole home stays for anyone ever let in (§4q3). | `/afscheid`; Vandaag → *Afscheid* tile; Ik → Overzicht → *Mijn opnames*, *Mijn notities* |

A band invitation is a card over a plain backdrop (A2 M47, FT-7), not a
strip over the device library: *{Voornaam} nodigt je uit voor {band} als
{tier}* (the inviter's first name, a name the invitee knows from the chat),
one line on what that tier sees, *je bent meteen binnen* on a personal
link or a founding-week group link, *Hoe heet je?*, the 16+ tick,
*Meedoen* (with *Zonder passkey*); below it *Heb je al een Akkoord-account?
Log in* and the compact language picker. After sign-in, confirm the
invitation with the existing account. If two accounts already exist, use *Ik → Account →
Accounts koppelen* for both shared and separate bands.

**Measured by.**

- **5.1 Bij een band komen** · `nob-join`, `nob-join-via-invite`, `visitor-second-band`, `lid-invite-musician`
- **5.2 Gevonden worden** · `nob-card`, `nob-card-delete`, `nob-prikbord`, `nob-invallerlijst`,
  `dep-vrij`, `lid-musician`, `lid-card-instrument`
- **5.3 Gevraagd worden** · `nob-contact`, `nob-koffie`, `nob-replies`, `nob-asked`, `leider-ask-card`
- **5.4 Eigen werk** · `nob-channel`, `nob-own-recordings`, `nob-live-uitgave`, `lid-own-recording`
- **5.5 Meerdere bands** · `two-week`, `two-clash`, `two-answer`, `two-switch`, `two-roles`,
  `two-busy-name`, `lid-agenda`, `lid-ics`, `coach-acht`
- **5.6 Na een band** · `nob-takeaway`, `nob-farewell-recordings`, `oud-first`, `dep-notes`

**Flows.** *Muzikant zonder band*, *Musician without a band publishes
publicly*, *Muzikant in meerdere bands* 1–2, *Vertrekkend lid* 2,
*Invaller* 1 (found through the invallerlijst).

**Rules.**
- **Bands speak, people sign**: a post reads "Name · Band"; a person's
  other bands are never revealed unless ticked on the card.
- **Opt-in and off by default**: the card, the list and the public page.
- Practice counts are never shown, here or anywhere (PRACTICE §8).

### 6. Avonden en ruimtes

**Who.** Organisator zonder account (R13), bemiddelaar (R18), de zaal
(R12), bands sharing a rehearsal room (R15).

| Step | What happens | Where |
|---|---|---|
| 1. Aanvragen | An organiser requests an evening with a private code. A band link prefills an editable wish. A second request can share the code. A new committee can take over with a one-use invitation. | `/avond` (linked from `/uitagenda` and band pages). Without a Bemiddelaar on the server the same door lists the bands and musicians to ask on their own page (*Vraag het de band*, *Vraag deze muzikant* on `/muzikant/{slug}`); a band that agrees sends the direct agreement card (E59). A question asked there gets a private code: its status page on `/avond` shows the band's answer, the gig the band made of it (*Maak er een optreden van* on the question's card in Algemeen) and, once shared, the agreement to confirm (W34). A band page that takes no questions says how to reach the band |
| 1b. Een programma maken | A committee runs an afternoon with several bands itself, on every server: a time schedule, an invitation link per set, one helpers link, a read-only draaiboek with *Uitloop* on the day, a commissielink and *Volgend jaar opnieuw*. *Zoek een band voor ons* only with a Bemiddelaar. | `/avond` → *Programma maken*; bands on `/avond/plek/{token}`, volunteers on `/avond/helpen/{token}`, the sound person on `/avond/draaiboek/{token}`; a lid's yes lands on the gig (`/afspraak/{id}`, *Programma van de middag*) |
| 2. Bemiddelen | The mediator calls, asks available bands that are Boekbaar and composes one proposal. An organiser can confirm an address for read-only updates on this request. | Bemiddeling (`/bemiddeling`); the band sets *Boekbaar* on Bandpagina and answers requests on Vandaag. The asked band's lids and the mediator hear of each step in the bell (S85) |
| 3. Afspreken | Each side confirms its line. The organiser can read the run sheet for 30 days after the evening, with each band's page, the stage plot and input list it ticked for her and its aanspreekpunt for the day (W34). The selected band's gig shows its slot, venue and Draaiboek. *Nieuwe aanvraag* starts from the last request under the code; *Aanvragen van een ander overnemen* is on the status page too. | `/avond` status page and the gig under Agenda → *Afspraken van de avond* (`/afspraak/{id}`) |
| 4. Een ruimte delen | A room joined by code, slots, rent split and *Wat staat er*. | Agenda → Repetitie, Band → Pot for rent and membership |
| 5. De ruimte vragen | The copyable list of what the band needs, counts only. | The rehearsal → *Wat we nodig hebben* → *Lijst voor de ruimte kopiëren* |

**Measured by.**

- **6.1 Aanvragen** · `org-request`, `org-geen-bemiddelaar`, `org-status`, `org-next`, `org-transfer`, `org-delete`
- **6.2 Bemiddelen** · `med-queue`, `med-request`, `med-needs`, `leider-bandprofiel`, `leider-boekbaar`,
  `leider-avond-verlopen`, `leider-card-ownfee`, `adm-mediator`, `bem-band-gevraagd`, `bem-zonder-band`
- **6.3 Afspreken** · `lid-mediated-gig`, `leider-avond-confirm`, `bem-regel-bevestigen`, `org-aanvraag-tot-optreden`
- **6.4 Een ruimte delen** · `ruimte-first`, `ruimte-often`
- **6.5 De ruimte vragen** · `zaal-first`

**Flows.** *Organisator*, *Bemiddelaar*, *De zaal*, *Andere bands* 1.

**Rules.**
- **Nobody is asked before a person spoke to a person** (the *Gebeld*
  check); silence is no.
- **Free or busy, never why or where**: a mediator sees no band's agenda.
- **Akkoord sends nothing to a venue**: no venue account, the band copies.

### 7. De server draaien

**Who.** The beheerder (R19), the huis- or scene-beheerder (R20), the
tweede beheerder (R21), the machine-eigenaar (R22), moderators for
escalation (R17); outside services (not a persona, PERSONAS §2).

| Step | What happens | Where |
|---|---|---|
| 1. Opzetten | Install, the setup link, become admin; then *Server inrichten* on Overzicht: **Basis** (address, HTTPS, proxy, contact, backup) closes the card when green, the **Uitbreidingen** are optional, and the Machines tab and the Video card stay out of sight until set up (E18). Basis's backup step leads to the Back-up card, where a folder on this server (a second disk, USB disk or NAS share) takes the database, recordings and media, sealed and incremental (E19); the backup counts once the admin kept the recovery sheet (printed or saved, check code typed back, E20). After losing the host, a fresh server's first start page (`/herstel`, the code from its log) restores the backup folder with the sheet into place and starts again, or `akkoord admin backup restore -in-place` does it with the server stopped; Beheer → Machines then gives the one command that points each linked machine at the new address (E21). | Setup link; `akkoord admin claim`; Beheer → Overzicht → Bewaken → Back-up |
| 2. Toelaten | Review admission and handle requests, plans, accounts and mediators. A place that hosts bands for others downloads each band's usage per month and fills terms and a processing agreement from templates. | Beheer → Toelaten, Bands, Plannen (*Hosten voor andere bands*), Mensen |
| 3. Bewaken | Health, disk, backups, machines and their duties, mail and push. Inrichten → Video en live shows the optional Frameworks connection, verification and usage. The server calls the admins (a notice) when something waits. | Beheer → Overzicht, Bewaken, Inrichten, Machines; the bell, push, e-mail (*Serverpunten*) |
| 4. Modereren | Meldingen with statements of reasons, freezes, the log, pleinen. Reports about a plein go to its moderators too (Beheer keeps seeing them, its count leaves them out); the admin chooses the Café's moderators. One line under Basis names what is public and who moderates (E63). | Beheer → Moderatie (Meldingen, Pleinen → Café); Beheer → Overzicht → *Server inrichten* |
| 5. Iedereen iets zeggen | A broadcast notice, policy pages. | Beheer → Publiek |
| 6. Stoppen | Shutdown per the terms; bands go read-only and download. Or hand the server over: the Beheerderskaart says what lives outside the database. | Over Akkoord; Beheer → Inrichten → Server overdragen of stoppen |

**Measured by.**

- **7.1 Opzetten** · `adm-setup`, `beheer-eerste-dag`, `beheer-backup-map`
- **7.2 Toelaten** · `adm-admission`, `adm-requests`, `adm-request`, `adm-recover`, `adm-chain`,
  `adm-plan`, `adm-mediator`, `adm-call-request`, `nabestaand-often`
- **7.3 Bewaken** · `adm-attention`, `adm-find`, `adm-frameworks`, `adm-live-plan`, `adm-spotify`, `adm-no-band`, `adm-health`,
  `adm-backup`, `adm-machines`, `adm-machine-folders`, `adm-gpu-machine`, `adm-machine-reach`, `adm-video-placement`, `adm-video-delivery`,
  `adm-move-review`, `adm-storage`, `adm-failed-jobs`, `lid-report`, `adm-call-backup`, `adm-call-disk`,
  `adm-call-machine`, `machine-first`
- **7.4 Modereren** · `adm-reports`, `adm-plein`, `adm-call-report`, `minder-report`
- **7.5 Iedereen iets zeggen** · `adm-agenda`, `adm-policy-hosts`, `adm-broadcast`
- **7.6 Stoppen** · `adm-stop`, `tweede-beheerder`

**Flows.** *Beheerder*, *Tweede beheerder*, *Machine-eigenaar*, *Na een
overlijden* 3 (a lid invite from the admin), *A reply is reported* 4–5,
*Outsider reports a public release for copyright* 4–6, *Onder de 16* (the
*Jonger dan 16* report).

**Rules.**
- **Admin is invisible to bands** and reads only Melden snapshots, never
  conversations or lyrics.
- **Every admin action also works from the CLI.**
- In *Bewaken → Status en back-ups*, expand an offered version below the
  running version. Only the locally designated admin can confirm that exact
  offer, withdraw approval, retry a failed target or change the maintenance
  window. A replaced offer requires a fresh review. Other admins see the
  status and the reason for a delay without band details. The operator’s
  computer performs the installation. See `updates.mjs` for the CLI and
  browser handoff.
- Every server's *Status en back-ups* shows the running version and its
  note for the admins (internal/version/adminnotes.md, in the binary), with
  *Actie nodig* and *Beveiliging* markers, and the earlier notes below with
  a count of the marked ones for admins who skip versions. Overzicht links
  to a marked note. Nobody maintains anything on a server: the notes come
  with the binary, and `make release` refuses a version without a Dutch
  note. A version from before the notes, or a build between releases with
  nothing written yet, says so instead of showing an empty note.
- **One box with Compose** (R19 on a NAS or VPS, at home in a quiet week):
  with the update helper running next to the app, the same card names the
  running release and lets the designated admin type a version and *Ophalen*.
  The card is always there and says who decides (*Wie beslist over
  updates*). While nobody does, any admin taps *Ik beslis over updates*
  (confirming it is them first) or asks another admin, who says *Ja, ik
  beslis* from the bell; the one who decides hands it on the same way.
  Without the helper the card shows *Updaten vanuit Beheer instellen* (the
  three compose steps). A tag whose images are not built yet reads *nog niet
  gepubliceerd*.
  The helper fetches only that tag (or the one the operator pinned), and the
  offer shows the admin notes of every version between the running and the
  offered one, *Actie nodig* first in mind; the English developer notes
  fold under *Technische wijzigingen*. *Deze versie goedkeuren* says the
  helper backs up first and puts the previous release back if the new one
  does not start healthy. While Akkoord restarts the card says so and looks
  again by itself; afterwards it shows *Afgerond* or why it went back, with
  *Opnieuw proberen*. Nobody has to keep anything up to date: the helper
  never looks for a new version by itself, so without a request or a pin the
  card only shows the running release; a helper that stopped reporting is
  shown with when it was last seen, never as connected. See `updates.mjs`.
- An admin who wants to be told of a new release switches on *Elke dag
  kijken of er een nieuwe versie is* under the running version (or
  `akkoord admin set version_check on`); it is off by default. The server
  then asks one fixed host once a day for the newest release tag and sends
  nothing else. The block says whether this server runs the newest release,
  links to the admin note of a newer one and says why a check failed; *Nu
  kijken* asks again. A newer release reaches every admin once as a notice
  and Overzicht lists it until the server runs it. When nobody keeps it up:
  an answer older than three days keeps its date and never reads as the
  current state, and switching off forgets the answer (`updates.mjs`).
- A machine never receives song text, member or band data (AGENTS rule 5).

### 8. Mijn account en gegevens

**Who.** Everyone with an account; the newcomer (`nieuw`), the stille
lid (R4), anyone in English, German or French (M1), next of kin (M4).

| Step | What happens | Where |
|---|---|---|
| 1. Eerste keer | Take a chapter of the tour (*Rondleiding*), choose roles, save the recovery code, add another way in and install. | Vandaag → the line in the Kop (*Rondleiding*, *Verder: …*), *Begin hier* and *Voor jou*; Hulp (avatar menu, the footer of Ik), where a paused chapter continues on any device. |
| 2. Binnenkomen | Passkey, password, device code, recovery by code or e-mail; *Ik had al een account* folds a fresh account into the earlier one; the last resort is the admin's return code. *Meedoen* makes a passkey in the same tap (*Zonder passkey* as a link); whoever skipped is asked for a second way in after their first answer, and the evening before the first gig. | Ik → Instellingen → *Account*, *Apparaten*; the sheet *Kom je er ook in als je telefoon kwijt is?* |
| 3. Instellen | Display, listening, players, Spotify link, offline songs. | Ik → Instellingen → *Weergave*, *Luisteren*, *Dit apparaat* |
| 4. Wat bereikt me | Per kind: bell, push on this device, e-mail. | Ik → Instellingen → *Meldingen instellen* |
| 5. Mijn gegevens | Privacy choices, download, delete the account. | Ik → Instellingen → *Privacy*, *Je gegevens*, *Ingrijpend* |
| 6. Hulp | The tour, the explanation of every place (*Hoe werkt …*, with search), *Begin hier* back, *Uitleg bij het eerste bezoek*, what is new, a problem for the admin, the house rules. | Avatar menu → *Hulp* (`/hulp`), *Wat is nieuw*, *Probleem melden*; Ik → *Hulp en rondleiding*; Zoeken; Over Akkoord |

**Optional first visit.** The tour (*Rondleiding*) is a book of short
chapters of three to five steps (I20). It is offered in three places (F18):
a line in the Kop of Vandaag, above the first tile, with a compass, a
sentence for the person's role and band (*Je band is nog leeg…*, *Nieuw in
De Wolven?…*, *Invallen voor …?*), *Rondleiding* (44 px; *Verder: Plannen,
stap 3* when a chapter is paused, which resumes it at once), *Alleen het
hoognodige* for a lid, and without a band *Zonder band* and *Een avond
organiseren*; *Hulp* in the avatar menu (question mark, "Rondleiding, uitleg
per plek, wat is nieuw"), above *Wat is nieuw* and *Probleem melden*; and
the page `/hulp`, also behind *Hulp en rondleiding* in the footer of Ik.
The line comes for a new account and for every new membership (lid,
invaller, aanhang, coach), also on an existing account, and for a band one
started; it stays until the chapters *Voor jou* are done or it is wiped
away with ×, which says "De rondleiding staat altijd bij Hulp, achter je
avatar." and holds for that membership on every device. Members who were
there before the tour see it once, as *Nieuw: een rondleiding in korte
hoofdstukken*: until × or until they open the tour from it. The line never
starts a chapter; *Begin hier* below it is about doing, the line about
learning, and *Hoe?* on a row of *Begin hier* starts that row's chapter.
`/hulp` (one column on a phone, two on a wide screen) holds the chapter
list (*Verder waar je was*, *Voor jou* with ticks, *Alle hoofdstukken*; a
tap starts the chapter), *Hoe werkt …*: every place's explanation from
*Hoe werkt dit?* per domain, with a search field and *Ga erheen* and *Laat
het zien*, *Begin hier weer tonen* per band, the setting *Uitleg bij het
eerste bezoek*, and *Wat is nieuw*, *Probleem melden* and *Over Akkoord*.
Zoeken finds the chapters and the explanations ("pot" finds Band → Geld).
The line or a `[data-tour-start]` control opens the chapter list as a
dialog: a sheet of full
height on a phone, a panel of 420 px beside the page on a wide screen. It
starts with *Verder waar je was* when a chapter is paused, then *Voor jou*,
the chapters for the person's role and the band's state in a recommended
order (a founder of an empty band starts with *Zo werkt Akkoord*, a member
of a full band with *Plannen*), then *Alle hoofdstukken* by domain. Nothing
is asked up front and nothing starts by itself.
The first minute is the same way in for everyone: the link and *Meedoen*
(which makes the passkey in the same tap), then Vandaag with the line; the
sheet about a second way in comes only after the first answer, for whoever
joined without a passkey that goes along (A2 M28). From the line each person
is in their first chapter within that minute (design I20 §4, checked per
persona at 390 in light and 1440 in dark): the founder of an empty band in
*Zo werkt Akkoord* (then *Liedjes erin*, *De band erin*, *Plannen*, *De set
en het podium*, *Opnemen en terugluisteren*); a new lid of a full band in
*Plannen*; a lid of a band with fewer than five songs in *Zo werkt
Akkoord*, then *Samen kiezen*; a stand-in in *Invallen* only (its last step
names Ik → Invalwerk, where the fee is kept); a coach in *Coachen* (their
bands in the tile Coaching, the band's set, a remark on a take with
*Opmerking hier*, tried on the screen, and the lesbrief, which a lid makes
under the set's Meer), then *De set en het podium* and *Opnemen en
terugluisteren* (never *Invallen*: a coach has no leerlijst); aanhang in *Aanhang*; the quiet member taps
*Alleen het hoognodige* and is in *Het hoognodige* at once (its Kom je? on the band's real next date
saves the answer, so he never answers twice; on an example date it stays in the browser; the line does not
offer it to the founder of an empty band; A2 FT-4); without a band
*Zonder band* or *Een avond organiseren* start straight from the line; an
admin without a band reaches *Een server beheren*. *Jij en je account* ends
*Voor jou* while there is no second way in. Paused on the phone, the line
on the laptop says *Verder met de rondleiding: …* and resumes at that step.
Where a chapter asks *Kom je?* (*Plannen*, *Het hoognodige*) it uses the
date's own page: its Kom je? line opens the day sheet over the page, and the
answer is given there. The day sheet is the whole home of an answer
(Misschien, who comes, a bandmate's answer filled in, *Meer dagen
tegelijk*); Kan and Kan niet also answer in place on Vandaag's question line
and in Begin hier's *Zeg of je komt*, a tap on a day part in Maand or Week
flips the member's own answer (S74, S79), and the list beside the month gives
each row their own three buttons. The date page's Kom block also fills in a
bandmate's answer heard in the group chat (*via*) and offers *Herinner*
under the line, as the day sheet does (W22; band leader's decision, 24 Dec
2026).
In *Overleg* the step about topics and proposals lets the person try *Ja*
on a suggested song (the example Lantaarn in an empty band; Ja · Nee ·
Maakt niet uit), shown and never sent; a change proposal (*Voorstel met
deadline*) has no vote, so the card names it instead: one *nee* stops it.
A chapter stands on the real screens. Each step puts a ring around the real
control and a card beside it: at the bottom of a phone (at most 45 % of the
screen, at the top when the ring is in the lower half, never over the ring),
beside the ring on a wide screen with a strip on top (*Rondleiding ·
chapter · stap n van m*, dots, *Later verder*). A *kijk* step explains; the
page behind is inert. A *probeer* step lets the person tap the ringed
control and offers *Sla over* until they did. A place behind *Meer* on a
phone is first shown there (the ring on *Meer*, then on the item). A step
whose control is not on the screen is skipped and not counted. The last
step offers *Klaar*, *Nu echt: …* (the real action, where a chapter has
one) and *Volgend hoofdstuk* in the person's order.
*Later verder*, Esc, the back button or leaving the page keep the chapter
and step in the account (`/api/me/tour`): the list offers *Verder waar je
was* on any device. *Klaar* or *Nu echt* marks the chapter done; it keeps
its tick when done again. Ending in any way returns to the page where the
chapter began. Nothing plays, no song or set is created and there is no
permission prompt; the only thing saved is the progress, which is in the
export of the person's data. A device that finished the earlier six-step
tour counts chapter 1 as done.
When nobody maintains a chapter, a step whose control was renamed or
removed is skipped, never pointed at the wrong control.

**Measured by.**

- **8.1 Eerste keer** · `new-first`, `nieuw-rondleiding-vind`, `nieuw-rondleiding`, `lid-eerste-set`, `oprichter-lijst-importeren`, `nieuw-kom-je`, `lid-begin-hier-voortgang`, `oprichter-begin-hier`, `new-roles`, `new-recovery`, `new-next`, `new-install`,
  `new-start`, `new-invite-landing`, `nieuw-link-tot-kan`, `nieuw-kan-dan-tweede-weg`, `nieuw-groepslink-vragen`, `nieuw-oude-link`, `new-invite-planner`, `new-planner-first`, `new-invite-learn`,
  `new-invite-set`, `nieuw-eerste-repetitie`, `laag-first`, `taal-first`
- **8.2 Binnenkomen** · `vis-login`, `vis-lost-phone`, `kwijt-hoelang`, `vis-getin`, `lid-me`,
  `lid-account-veilig`, `lid-recovery`, `lid-passkey`, `lid-second-way`, `new-had-account`,
  `lid-link-accounts`, `lid-otherdevice`, `lid-approve-device`
- **8.3 Instellen** · `lid-instrument`, `lid-instrument-follows`, `lid-bar-swap`, `lid-photo`, `lid-theme`, `lid-lefty`, `lid-pen`,
  `lid-offline`, `lid-video-zuinig`, `lid-embed`, `lid-spotify`, `lid-spotify-refused`,
  `lid-spotify-whole`, `lid-spotify-device`, `lid-spotify-playlist`, `taal-often`, `taal-en-recordings`,
  `taal-de-unread`
- **8.4 Wat bereikt me** · `lid-weekly`, `lid-notify`, `lid-push`, `lid-mail`, `lid-mail-meldingen`
- **8.5 Mijn gegevens** · `lid-export`, `lid-delete`
- **8.6 Hulp** · `later-hulp`, `lid-news`, `lid-report`, `lid-rondleiding`, `inv-rondleiding`, `stil-hoognodige`

**Flows.** Every flow's exit by account deletion (*Actief lid* 5,
*Muzikant in meerdere bands* 3, *Vertrekkend lid* 4), *Onder de 16* (16
or older at sign-up), *Fan
follows and gets told* 4–5 (push, e-mail).

**Rules.**
- **Every setting has one row** in Ik → Instellingen, with its value in
  plain words; a device-only row says so.
- **Off by default** for everything that leaves the server: push, e-mail,
  the Spotify link.
- **Ingrijpend comes last**, with its own confirmation per action.

### Rules across places

These hold in every domain (from the 16 Dec journey checklist, which the
map replaces).

- **Start from the task, keep bookmarks.** Links, notifications, search and
  browser history carry the id, filter, selected view and band; an old URL
  still opens its place. Scroll is restored per history entry while the
  shell lives; an older notification with no detail id opens the parent view.
  A link to something that is gone, never existed or is not yours shows one
  page that says so and leads to its list (§4an).
- **The server decides visibility.** A link names a destination and grants
  no rights. Aanhang links open their own agenda. Substitute and Scene
  commitments expose only their permitted details. Public and cross-band
  song sharing keeps the scat boundary.
- **Undo before commit.** Deleting a planner event waits through the undo
  period; leaving before it commits keeps the event. Stale edits ask for a
  fresh decision. The offline shell is installed from the app entry, so a
  visit to Uitagenda cannot replace it.
- **Maps without services.** Map and board modes reuse the visible result
  set. Regional counts use 37 approximate anchors; unmatched locations stay
  in the list. Chat spaces have no physical position. No location
  permission, geocoder, external tiles or API key. The simplified outlines of
  the European Netherlands in `web/src/app/netherlands.ts` use
  [Natural Earth](https://www.naturalearthdata.com/about/terms-of-use/)
  1:10m provinces and lakes from the
  [vector data](https://github.com/nvkelso/natural-earth-vector/tree/master/geojson);
  projection and layer names are in the file header.
- **Narrow screens.** Beheer tabs become a native selector with the chosen
  page in the URL; settings, access, recovery and moderation stay forms or
  lists where accuracy matters.
- **A thumb finds every control.** Up to 700 px every control owns a 44 ×
  44 px square that takes its taps: buttons, fields and selects are 44 px
  high, a check box or radio is tapped by its label row, links in a header
  or footer are 44 px rows, and a smaller control (a small button, a chip,
  the band menu) keeps its look with a transparent hit area around it. A
  neighbour never covers that square. Links inside a sentence are exempt,
  and so is a block of the set's tempo curve, whose width is the song's
  length.
  From 701 px up the controls keep their desktop size. `targets` and the
  audit crawler measure it the same way, so a new control that is too small
  shows up in the next crawl without anyone keeping a list.
- **Everything you can tap looks tappable** (S45, band leader 23 Dec 2026).
  A member at a desk moves the mouse over a day, a row, a card or a small
  button and sees at once that it does something; a member on a phone sees
  the press land. Every link, button, fold (`summary`), tab, option,
  `[data-act]`, check-box or radio label and anything with a click handler
  of its own:
  - shows the pointer cursor (a handle may show grab or a resize cursor);
  - answers the mouse: one shared rule in
    `web/app.html` tints it in its own text colour (8 %, an inset shadow, so
    it suits every background and both themes); a link inside a sentence
    also underlines (a heavier line when it already is). A control that draws its own hover keeps it: the
    rule has zero specificity. It is plain `:hover`, as every hover in the
    app, so on touch the tint lasts only until the next tap;
  - shows the pressed state while held, on touch too (the same tint, 14 %);
  - can take the keyboard's focus and shows the focus ring (`:focus-visible`);
    a check-box label lends this to its box;
  - when it opens a menu, carries a marker: ⋯ (`icon('dots')`) for a menu of
    actions on a thing; a chevron down for a chooser or a fold that unfolds
    in place (`icon('down')` in a button, or the shared `.caret` class,
    which turns when open; the folds of Hulp, the tour book and the planner's
    Uitleg have it without markup; it is their `::after`, so on a phone their
    44 px hit area is the `::before`); › (`icon('right')`) at the end of a row
    that opens another screen or sheet (the *Rij* below; the tour's chapter
    rows in Hulp and the tour book carry it since S45). A phone's top bar
    next to *Samen* has no room for the chevron, as the band chip's.
  The current tab or the chosen segment needs no hover: tapping it again
  changes nothing. The browser script `affordance` walks every page at 1440
  (Vandaag, Liedjes, a song, Oefenen, Setlijsten, a set, Agenda, the planner,
  Opnames, a take, Overleg, Scene, Band, Ik, Instellingen, Hulp, Beheer;
  signed out the landing page, a band page, the Uitagenda and Privacy) and
  fails on any element without the pointer, the hover, the focus or the menu
  marker, then checks every menu opener's marker again at 390 with touch (a
  phone shows openers a desk hides, such as Overleg's +); its short allowlist
  names a reason per entry. The public pages
  share the same rule (`tapCSS` in `internal/server/publiclang.go`).
- **Pick a view: two components, one chosen colour** (COH-5). Choosing what a
  page shows looks and works the same everywhere, so a member reads at a glance,
  also in low light on stage, which one is on:
  - **Tabs** (`.tabs`, and a `role=tablist` drawn as tabs such as the song
    editor's `.ptabs` and the programme's `.prtabs`) for the sections of one
    page: Scene, Ik, Band, Instellingen, the Muzikantkaart moments, the song
    editor. The current one is underlined in ink with ink text. On a phone a
    strip that does not fit in one line wraps into columns of the same
    underlined tabs, never boxed buttons.
  - **The segmented filter** (`.seg`) for narrowing or arranging one list: the
    Agenda strip (Komend, Week, Maand, Geweest), Oefenen's Lijst and Trainer,
    Liedjes' status choice (the Filters opener stands beside it), Opnames'
    scope with its counts, Mijn agenda's list or week, Overleg's groups, and
    the settings choices in the layout bar. The chosen one is filled in ink
    with the page colour on it.
  - Ink is the one chosen colour of both. A red fill stays for the active
    mode (Podium, `.pri`); blue marks focus and links, never a choice.
  - One keyboard behaviour (`viewpick.ts`): in every tab strip and tablist
    Left and Right move to the neighbour and choose it (wrapping), Home and End
    go to the ends, hidden or disabled entries are skipped; a link strip that
    redraws keeps the focus on the new tab. Choosing the current one again
    changes nothing. `viewpick.test.ts` fails on a chosen state in any other
    colour, on a list picker with a look of its own and on a tablist entry
    without `role="tab"`; the browser script `viewpick` measures the chosen
    colour on the real pages at 1440 and 390, light and dark.

### Where each place serves

| Place | Domains · steps |
|---|---|
| Vandaag | All: the next step, across bands; 8.1 for newcomers |
| Liedjes | 1.1, 1.2, 1.4 |
| Setlijsten | 1.5 (Lesbrief from a set) |
| Oefenen | 1.3, 2.3 (the invaller's leerlijst) |
| Oefenen → Grepen | 1.2, 1.3 (also from the song) |
| Agenda (lid, invaller) → Komend, Week and Maand | 1.3, 2.4, 2.5, 6.3 |
| Agenda → Geweest | 1.6, 2.7 |
| Opnames | 1.6; 4.2, 4.3 |
| Overleg | 3.1–3.6; 1.1 |
| Scene → Voor jou, Luisteren and Uitagenda | 4.2, 4.4, 4.5, 5.3 |
| Scene → Pleinen, Prikbord and Gids | 3.5, 3.6, 4.4–4.6, 5.2, 5.3 |
| Agenda (aanhang) | 4.3 |
| Bemiddeling (mediator) | 6.2 |
| Band → Overzicht | 2.7 (Kroniek); 2.5 readiness for the gig (*Klaar voor …?*, the one home, U99b) |
| Band → Leden | 2.2, 2.3, 2.9 |
| Band → Bandpagina | 4.1, 4.2; 6.2 (Boekbaar) |
| Band → Video’s | 1.6, 4.2 |
| Band → Pot | 2.6; 6.4 |
| Band → Podiumplan | 2.5 |
| Band → Spullen | 2.4 |
| Band → Instellingen | 2.8, 2.9 |
| Ik → Overzicht | 5.5; 8 (account state) |
| Ik → Mijn agenda | 5.5 |
| Ik → Wie betaalde wat | 2.6 |
| Ik → Invalwerk | 2.6 |
| Ik → Muzikantkaart and Mijn opnames | 5.2, 5.4, 5.6 |
| Ik → Instellingen | 8.2–8.5; 2.3 (*Jij in {band}*); 2.9 (leave) |
| Beheer | 7.1–7.6 |
| Top bar: band chip, Samen, Zoeken, bell | 5.1, 5.5; 1.3–1.5; 3.3 |

**Where to start when several screens point to the same job.**

- **Joining or founding a band (8.1).** A new member enters Vandaag.
  *Begin hier* leads to the first availability answer and the next set.
  Open the leerlijst in Oefenen and previous recordings in Agenda → Geweest.
  For a new band, the same block offers invitations, first songs and a
  rehearsal date (2.2, 1.1, 2.4).
- **Song status (1.1–1.4).** Change it from the Liedjes row menu or
  the open song's status chip. From the song or Oefenen, *Grepen* opens
  the tool on phone and desktop. `/grepen` still works.
- **Planning and readiness (2.4, 2.5).** *Kom je?* on the day sheet
  records the answer. *Nog jouw antwoord*, the badge, a reminder and
  Vandaag all lead there. Who is asked follows role and dates (G26 Q4,
  `internal/store/askedrule.go`): a lid always; an invaller only for a date
  in their line-up, a leerlijst or Bezetting for that evening, an
  appointment they planned, or up to their last day; a coach never, and a
  coach's answer never counts. Anyone may still answer on the day sheet.
  Ik → Mijn agenda marks a clash, and a booking holds you in another band, only
  on dates that ask you. *Klaar voor …?* in Band → Overzicht brings the
  next gig's open questions together. The date itself opens the crew board
  and Draaiboek. A crew assignment also appears under Vandaag → Te doen.
- **A band of one, and a duo (E95).** *Band aanvragen* asks *Wat begin
  je?*: *Band* or *Solo of duo* (also a second button on the direct route,
  and *Soort* in Band → Instellingen → Band). Solo of duo only presets the
  invite in Band → Leden on *Invaller* with one line about hiring someone
  for a gig; a duo partner is invited as lid. Every count rule and its words
  follow the active lids, never the kind: a band's only lid is not asked
  *Kom je?* (no badge, no *Nog jouw antwoord*, no Begin hier ask) and her
  date counts as covered until she answers otherwise; Bandafspraken and
  Rusten say *je beslist alleen* at one lid and *jullie allebei* at two; the
  part editor offers no *Voorstellen* at one lid; *Een tweede lid keurt
  goed* says it counts once there is a second lid. When nobody keeps *Soort*
  up to date nothing breaks: only the invite's preset stays, one tap from Lid.
- **Recordings (1.6).** Start with *Opnemen* on Vandaag or add a recording
  in Opnames. Use Agenda → Geweest for past nights and Opnames to find
  sessions and takes. `/sessies` redirects to `/agenda/geweest`.
- **History and subscriptions (2.7, 5.5).** Band → Overzicht links to
  Statistiek and Kroniek. Subscribe to your calendar in Ik → Mijn agenda.
- **Messages (3.3).** Overleg opens *Inbox* (`/overleg/inbox`).
  Unread conversations come first. The bell, a notice or a Te doen row
  opens the conversation directly. A band's public posts live separately
  on Band → Bandpagina.
- **Leaving (2.9).** Ik → Instellingen → *Ingrijpend* and your Leden
  row lead to the same choice. Aanhang can leave via the band chip.

**Steps that have no home yet.**

- Practice without a band (5). Ik, the card and Scene remain available,
  but the band song library and Oefenen need a band.
- A missing reach fixture is a test gap. For instance, an organiser can
  delete a request on `/avond` and a band can close in Bandinstellingen
  even if a particular test account has no such path.

## Surface review · 17 December 2026

A design review by musician task. Start with the information
that answers the question. Open a form when the musician chooses to change
something. Each row describes a design direction, including what to keep.
It is a code and journey inventory. Only the flows named in browser tests
have a visual check. The sections below document the implemented controls.

### First example · who plays this part?

The song, version, set and rehearsal share [Bezetting](../web/src/app/songroles.ts).
Read the lineup from the portraits, part names and commitments. A badge on a
portrait represents the **part on this row**. A musician can appear twice.
Names, offers, availability and scope stay readable in text. A dashed instrument
marks an empty place. Initials work without a photo. Opening an assignment
reveals player choices. Saving a person for one night leaves the underlying
song untouched.

[Role symbols](../web/src/app/roleicon.ts) are shared with the profile and
planner. Free labels stay intact and unmatched instruments use a music note.
The icon carries no matching or permission logic. A normal part and a skill
someone can offer occasionally are separate choices for each band.

### Rehearsal and music

| Surface · source | What the musician needs | Visual treatment and stopping point |
|---|---|---|
| Vandaag, tips, notifications · today, moments, notify | What changed and where do I act? | Put the changed person, decision or take beside the destination. Group repeat changes per object. Keep one read action. |
| Sessies and Afronden · sessies, sessionpage | Find a night and see what came out of it | Use date, venue and a short line of played, take and media counts. Afronden is a summary without ticks; after a gig its only action is to settle. Never infer attendance from a recording. |
| Agenda month, day, availability · planner, quorum | Can we rehearse? | Keep the calendar grid. In the day panel pair missing instrument symbols with people who replied and a separate group for unknowns. Keep a text reason for the colour. |
| Agenda, proposals, live rehearsal · repetitie, agendatools | What is next, and what can wait? | Highlight the current item and remaining time. Use a short running order with secondary setup under the pencil. Keep Nu, done and carry distinct. |
| Bezetting, assignments and exceptions · songroles | Who covers this part tonight? | Portrait, instrument badge, name and status. Reuse those rows in open-parts summaries. Keep the scope above actions. |
| Liedjes list, search and versions · songs, search, versions | Which chart should I open? | Put artist, key and current version next to the title. Show personal adjustments once. Keep dense keyboard search. |
| Sheet, Papier, Podium, ink · songs, preview, sheetdrag, ink | Read from a stand | Spend the space on the chart. Show section, next entry and page progress only during navigation. Keep pointer, pedal and manual turn available. |
| Chart editor, arranging and revisions · editor, arrange, histdiff | Which text or chord will change? | Show affected lines and chord anchors in the actual chart. Keep plain text editing and explicit conflict choices. |
| Import, lookup, duplicates and review · import, bulkimport, lookup, importreview, dupes | Did the right arrangement come in? | Show one representative verse or instrumental section inside the signed-in preview. Flag unmatched sections. Never send text from the workspace to search providers. |
| Grepen, fingering, collections · grepen, picker, choose | Can I play this grip? | Use the chord diagram as the choice. Keep fret number, tuning, alternate fingers and text equivalents visible. |
| Set builder, estimates, gig sheet · setlists, settimes, draaiboek | What do we play and how long will it take? | Align start times beside songs and breaks. Emphasise the current occurrence and its effective key. Keep drag and keyboard reorder. |
| Samen, Tussendoor, stage pack · bandsession, sessionpanes, tussendoor, stagepack | Who leads and can I return? | Show leader, shared item, paused state and one return action. A follower renders permitted data locally. Never mirror draft text or operate remote audio. |
| Oefenen, parts, learning list · practice, prepare, workparts, workqueue | What should I practise next? | Combine the instrument mark, section, last attempt and play action in a row. A personal completion never signs off a band decision. |
| Tuner, metronome and drill · tuner, metronome, practice | Am I in tune or in time? | Preserve the large needle, pulse and counts. Keep an accessible numeric readout and reduced motion. |
| History and statistics · played, playlog, stats | What actually happened? | Separate plays from nights. A short sequence of dates can lead back to the original session. Keep exact values and correction history. |

### Sound and media

| Surface · source | What the musician needs | Visual treatment and stopping point |
|---|---|---|
| Capture, device choice, upload queue · capture, recrecord, recupload | Is the recording safe? | Prioritise input level, elapsed time, local copy and acknowledgement by the server. Separate pausing from discarding. |
| Opnames, archived nights and takes · reclib, recordings, takepills | Which take was that? | Date, short waveform when peaks already exist, duration, reference and visibility. Keep text rows when no peaks exist. |
| Editor, chapters and changes · recstudio, recchanges, reccomments | Find and correct one passage | Anchor markers and comments to time. Distinguish draft, saved and published segments. Keep numeric start and end inputs. |
| Take review and comparison · judge | Which performance should we keep? | Put the two takes on equal footing with the same controls. Render member votes compactly. Changing the reference stays explicit. |
| Sources, Meespelen, singing and alignment · sourcepanel, tracks, sing, uitlijnen | Can I start at this section? | Show the selected performance and clock. Mark timing gaps against that take. Do not imply that different solos share timing. |
| Compact player, large player and queue · nowplaying, playercontrols, playerfull | Keep listening while working | One position, loop and transport. Reserve no whole-page overlay space for the floating player. Visualisations stay inside the large player. |
| Sporen, processing and export · recparts, stemload, recexport | Is my part ready? | Instrument-labelled faders with mute and solo. Show progress and retry next to the affected item. Keep original playback available. |
| Photos, video and camera · media, camera | Which memories did we share? | Use a thumbnail strip, uploader and visible audience. Separate the private tray, published album and unshared items. |

### Band, people and public surfaces

| Surface · source | What the musician needs | Visual treatment and stopping point |
|---|---|---|
| Band, members, departing and handover · band, lineup, tiers | Who is in the band and who has access? | Reuse authorized portraits with usual and occasional labels. Give permissions a separate control from instruments. Preserve confirmation for removal. |
| Stage layout, equipment and inputs · plot, band | Where do we stand and plug in? | Reuse instrument symbols on the existing stage plan. Match numbered channels to the input list. Keep the printable list. |
| Spullen · gear | Can I take this amp to rehearsal and who has it now? | Start with the booking day. Show open requests and current custody together. Separate reservation, pickup and confirmed return. |
| Rooms, pot, expenses and payments · potrooms, pot, wbw | What is booked and who owes what? | Pair room and time. Show split totals beside names as weights change. Distinguish a running balance from a paid invoice. Keep precise entry forms. |
| Overleg, direct messages, spaces and threads · talkview, conv, threads, gesprek | Which conversation and audience am I in? | Keep channel or person and audience in view. Use small context previews for songs, nights and takes. Never expose a private title through a preview. |
| Proposals and agreements · overleg, convcards, lineup | Is this settled? | Put decision, deadline and objection state in a single readable card. Keep votes and edits explicit. |
| Scene calendar, gigs, jams and pleinen · sceneview, scene, pleinen | Where can we meet? | Put date and area ahead of description. Offer a location view only where coordinates can be shown at their authorised precision. Keep a list for keyboard and offline use. |
| Prikbord and saved searches · prikbord | Browse or find one match? | Keep dense filtering for intent-driven search and a board for browsing. Reuse the same result and privacy rules. Interest never exposes a name prematurely. |
| Musicians, bands, invallers and repertoire · muzikant, invaller, repertoire, bands | Can we play together? | Instrument labels, availability and shared-song counts. Keep private repertoire out of public cards. Offer a clear path to one conversation. |
| Public band, share links and waiting room · bandpage, spaceshare, tiers, scat | What may this visitor see? | Published band identity and authorised events only. Preserve server-side scat, curated media and invitation boundaries. Avoid anonymous queue actions. |

### Account, support and infrastructure

| Surface · source | What the musician needs | Visual treatment and stopping point |
|---|---|---|
| Shell, band switcher, search, sidebars · main, bottom, core, search | Where am I and how do I return? | Keep band identity visible and highlight the active destination. Restore the selected item as well as scroll. Phone close buttons remain inside safe areas. |
| Profile and preferences · profile, ik, prefs | What applies to me here? | Show per-band role choices and immediate previews for appearance. Keep private preferences separate from public presence. |
| Sign-in, joining, invitations, recovery and devices · login, passkey, account, reclaim, qr | Which identity or band am I granting access to? | Keep device, band, expiry and revoke actions explicit. Retain copyable codes and plain forms. No decorative urgency. |
| Offline, install, conflicts and sync · offline, install, prefsync | Can I use this at rehearsal? | List what is available, pending or failed. Keep retry beside the affected item. A local save and a server acknowledgement must look different. |
| Privacy, reports, blocks and exports · privacy, report, datarights, security | Who can see this and can I undo it? | Group by audience, show the consequence in words and keep confirmations simple. |
| Beheer, applications, processing and storage · beheer, admindashboard, adminlists, aanvraag, partpolicy | Which service needs attention? | Separate current health from configuration. Show affected bands and last successful action before technical details. Keep exact limits, dates and audit tables. |
| Landing, About, agreements, updates · landing, about | Is this for me and what changed? | Use a representative public-safe example and short release entries. Keep policy, credits and support searchable and plain. |

### Order for a future pass

1. Reuse the portrait and part vocabulary in the rehearsal gap list and
   the day inspector. Prove a singer can tell a missing bass from a missing
   reply without opening individual forms.
2. Keep the reason for opening a sheet. Test a repeated set entry, a rehearsal
   section and a chapter, including return after access is withdrawn.
3. Compare two takes and resume the chosen passage from the player or practice
   list. Reuse peaks already available. No extra processing job for decoration.
4. Evaluate the venue and public discovery views against a real booking task
   before adding another location surface.

Stop when the person can identify the object, its current state, the scope of
the change and the next action. Review keyboard focus, 390 and 1440 widths,
long names, missing photos, high contrast, motion preferences and slow loads.
Keep a text fallback. Reuse the same underlying authorisation and data source.

## Song jobs and playback modes · 17 December 2026

**The song bar.** The title shares a row with the status and the song
menu. A version chip appears when there is another version. The second row
has the key between −½ and +½, the player's part (tap to open Bezetting),
the tempo (tap to toggle the click), the duration, then Podium, Luisteren,
Bewerken, Opmaak, Tekenen, Afdrukken and Overleg. When space runs out, the actions
move to their own row. The key opens a description of the personal and
shared keys and the option to apply a personal change to the band. Opmaak
contains the sheet summary, pane toggles (Grepenbalk, Liedjeslijst) and default
paper settings. The pencil means only *Tekenen* (J99); *Gegevens* in the facts
shows the duration or an *i*. While the editor is open at a desk (wider than
1100 px), *Blad* stands beside Bewerken: one tap hides the sheet on the right
and the text takes its room, one more brings it back (S72, leader 23 Dec 2026:
the sheet is the main screen for most members, the text its backbone).
Narrower, the editor has its own Tekst · Blad tabs.

**The study row** (W30, A1 3C, 24 Dec 2026). Under the head, beside
*Laatste take*, from tablet width up (wider than 700 px), the song's study
verbs stand on the page: *Bronnen* with the number of takes, *Werklijst*
(the song or a section on my own list), *Oefen grepen* (the trainer on this
song, only for a member with a chord instrument or no instrument known yet;
for the others it folds under ⋯ → Meer) and, for a lid, the leerlijst chip:
*Leerlijst: Vera* when the song is on someone's leerlijst, *Op leerlijst van…*
when it is on nobody's; one tap opens the assign dialog. A member studying a
song (R2) and a lid with a new stand-in (R1) each reach their verb in one
tap; nothing new is stored. On a phone the row is not shown (band leader's
decision, 24 Dec 2026: on its own line it took about 100 px and the sheet
started at 57 % of a 390 px screen): its verbs are in the song's ⋯, which
lists every verb the screen does not show, so there each is two taps. They head that sheet, without a heading as on the page (Bronnen, Op mijn werklijst, Oefen grepen, Op leerlijst van…; integ-93), so the verbs that left the page stay one glance away instead of under the fold; Oefen grepen that folds under Meer stays there. Grepen opens from the song too: a chord on the
sheet offers *Alle grepen voor Am*, the library on that chord. The selection
bar on the sheet reads *Opmerking · Kanttekening · Mijn notitie*:
*Kanttekening* writes the band's text (it opens on *Band*), *Mijn notitie*
my own margin (it opens on *Alleen ik*), both over the selected lines.

**Liedjes rows.** Each row shows the title, then the artist, key and tempo,
then the status as icon and word (never colour alone, a quiet label, not a
control), the next confirmed date whose set has the song ("Optreden za 26
dec", S53: Jules the night before asks "is it on Saturday"; a proposal, a
cancelled date or one that passed never shows), then a quiet line: "4×
gespeeld · 17 dec" or "lang niet gespeeld" (three months without a Gespeeld,
the same rule as the filter), the number of takes and the viewer's own
leerlijst tick (te leren, geleerd). When nobody keeps a set, no date shows;
the line follows the planner, never a hand-set value.

**The last take in the song head** (S53). Under the song's buttons, one
line "Laatste take · Repetitie za 19 dec" with a play icon, only for the
band's signed-in members and only when the band can hear such a take: the
newest recording of a band evening (repetitie, optreden, jam, soundcheck),
shared or published, with a chapter on this song (a published take wins over
its own evening). One tap plays that chapter in the player; a second tap
pauses. Private rounds, home takes, stems and originals are not the band's
take. Bram at home wants last rehearsal's take of this song (PERSONAS R2,
want 2); before, it took Luisteren → choose.

| Name | What it identifies |
|---|---|
| Liedje | The band song. A Versie is a named arrangement of it. |
| Bron | An audio source or provider link with its own clock. |
| Opname | A recording, which can contain several Hoofdstukken. |
| Take | One performance of a song. A Referentie is the band's chosen performance. |
| Setlijst | Ordered songs and breaks, including changes for that performance. |
| Afspraak | A calendar event with availability and optional set or rehearsal agenda. |
| Bezetting | Who plays each part, including substitutions for one set or evening. |
| Partij | What one role plays: in the Bezetting, as lines on the sheet, and as the separated audio of a take (C15, W41). *Spoor* is the learning route; song tracks go by their kind (Origineel, Instrumentaal, Karaoke); *stem* is a voice part (*2e stem*). |
| Opmerking | Talk at a place (words, bars, a moment in a take), with replies and *Klaar*. A **Kanttekening** is the band's agreement in the text (`>>`); **Mijn notitie** is a note only I see; a **Kopnotitie** follows a section header; a `>` line above a line is an *Aanwijzing*. |
| Geschiedenis | The revisions of one version (the panel behind *Bewaard*). *Versies en geschiedenis* is the versions panel with both tabs. |
| Instuderen | Song status between Uitzoeken and Klaar. Oefenen opens a personal practice list. |
| Releases | Published band recordings. Uitgaven are expenses. |
| Podiumplan | The band's stage plot at `/band/podiumplan`. Podium opens the sheet for playing live. |
| Plek | A seat in the band only (claim, reclaim, hand over). The Spotify app's user-list slot is **Spotify-toegang**, a turn to play at an evening a **Speelbeurt**, a venue a **Locatie**, where files live **Opslag** (W41, W47). |
| Contact en blokkeren | The Ik → Instellingen group at `/ik/privacy`: blocks, contact requests, findability, busy in other bands. *Privacy* is the policy page. |
| Beloftes | `/afspraken`, *Wat deze server belooft*. *Huisregels* is `/huisregels`; a jam's own rules are *Huisregels van de jam*. |
| Berichten | A band's public posts. A *Kanaal* is a channel inside the band. |
| Meehelpen | Members the uploader invites into a private round. *Meekijken* is live viewing. |
| Gemeld | What people report, in Beheer → Moderatie and on a plein. *Meldingen* is the bell; *melden* stays the verb. |

**Bronnen: one button, one panel.** A song has one Bronnen button. Its
badge counts recordings. It opens one panel with two parts, always in
this order:

1. **Luisteren**: what can be played. The source context (song key,
   automatic timing), the linked YouTube and Spotify players with
   Meespelen and Timing, then references, takes, chapters, A/B and
   favourites, then the song's tracks (Origineel, Instrumentaal, Karaoke and their parts). Each take shows a mini
   waveform with the song's sections behind it (its own timing, else
   estimated, drawn dashed) and its rating as a labelled bar (Goed, Matig,
   Weg ermee); the sheet key, source key and timing state sit behind
   *Details*.
2. **Koppelen**: where the song comes from. One slot per service
   (YouTube, Spotify, Deezer, MusicBrainz, cover, chords), suggestions,
   own song (never look up) and text import. Koppelen links, changes and
   unlinks; it plays nothing. Playing stays under Luisteren.

Two buttons at the top jump to either part. The panel opens at
Luisteren from the song menu.
It opens at Koppelen from
a setlist row that has no recording or playable link. A URL can open
either part: `?bronnen=1` (Luisteren) and `?bronnen=koppelen`. A shared
session cue opens the same panel. A member who may only read the song
sees Koppelen read-only with the reason. A song on this device only, or
someone signed out, gets the import field for a link (the only source
such a song has). Anyone who cannot open band songs never sees the
button.

*Journey.* A member opens a song and wants to play along. They tap
Bronnen: the reference and the YouTube link are on top, with Meespelen.
Later they want to link the Spotify track. They tap Bronnen again and
then Koppelen. The ⋯ button says *Meer*. Its *Liedacties* menu omits
Bronnen (§4ah).

Meespelen counts playable chapters, including permitted
private ones. A session can have many chapters. The comparison list folds
published copies into the take heard by the band, with an explicit reveal
for low ratings. A shared reference is a choice, independent of a device's
remembered source. Refetch permissions on playback. Never fall back from a
missing private take to an external player.

| Intent | Entry | Surface and scope | Exit |
|---|---|---|---|
| Voorbereiden | Open a song | Sheet and editor, with one optional inspector | Close inspector or leave the song with the usual draft checks |
| Meespelen | Choose a source in Bronnen or use Meespelen | Nu speelt follows this performance, including its timing and repetitions | Leave the song to compact, return to expand, close the player to stop |
| Oefenen | Werklijst or Oefenen | Personal practice queue or grip drills | Finish the session or leave with progress saved |
| Samen | Start on a shared page or choose a leader | One control in the header, moved into the bottom toolbar in Podium, personal audio and layout | Stoppen, Pauzeren, Weer volgen or Loslaten |
| Podium | Podium on a song or set | Full-screen sheet, the same player and source choice | Leave full screen to return to the sheet or set |
| Luisteren | Setlist band-takes | Mini queue of band references, newest published take otherwise. With whole Spotify songs ready, one menu chooses takes first, Spotify first or takes only, and Spotify-only songs join the queue (E41). Each row says what plays. A separate explicit action plays a provider link directly from that row | Close the player or replace its queue |

**Scope.** The text sets the song key. All pitch changes display tones (+½, +1, +1½). Stored steps remain semitones. Fine tuning uses cents. Set steps apply to that performance.
Capo affects shapes. A personal sheet change does not edit band text or tune
the recording. One rule decides the key and the audio shift for every player
([One way to play along](#4ak-one-way-to-play-along-pitch-cents-and-parts-u98-19-dec-2026)). Use Toonhoogte for supported audio. Provider links retain
their own pitch. Never infer a recorded key from sheet metadata. Bezetting
and Sporen refer to assignments and audio respectively. Uitlijnen places
chords on text. Timing follows a particular recording or link. Meezingen
uses the current performance's timing.

A linked rehearsal starts empty. Import the set once or add items manually.
Each occurrence becomes a fresh agenda item in set order. Breaks, item
notes, pinned arrangements and transposition stay in the set. Replaying a
conflict must leave another member's populated agenda intact.

See [Nu speelt and the bottom controls](#4b4-nu-speelt-and-the-bottom-controls-built-dec-2026),
[timing](TRACKS.md#timing-a-performance) and
[server administration](BEHEER.md). The original design notes follow.

## Original app shell proposal

Decisions (Dec 2026): grips per song with per-section overrides; **no**
band-wide default grips; song status funnel; keep the current visual style.

## 1. What went wrong
- Songs and grips were built as separate pages with separate data. A song
  shows chord *names* but never a grip, so the chord library is useless for
  the thing the band actually does.
- Band membership lives in a panel at the bottom of the grips page.
- Settings (left/right-handed, dot labels) exist only on the grips page.
- Overlays are ad hoc: banners, inline panels, a stage overlay, each different.

## 2. The model the UI must make obvious
```
Grip            one way to play a chord (frets, fingers, base fret)
Grepenset       chord symbol -> Grip   (optionally per section)
Song            text (metadata + [Sections] with chords) + arrangement + its grepenset
Setlist         ordered songs, each with per-gig transpose/capo/notes;
                consecutive songs may form a medley: one slot
Band            members, defaults, everything above
```
A chord in a song is **resolved to a grip** in this order:
1. the song's grepenset, section-specific entry (Chorus: F#m7 = this barre),
2. the song's grepenset, song-wide entry,
3. a grip table in the song text (`C#m  x46654`),
4. the library generator's default for that chord (shown as "nog niet gekozen").

The chord library is **a picker for (1)–(2)**, opened from a chord in context,
and also browsable on its own.

## 3. Shell
- **Colour and contrast** (WCAG AA, both themes): text reaches 4.5:1 (3:1 when large)
  against what lies under it. The brand red `--acc` is for the logo, dots, bars
  and edges; white text sits on `--action`, red text on `--accent-text`, green
  answers on `--ok` (`--ok-fill` under white text), blue fills under white text
  on `--sup-fill`, *misschien* on `--maybe`. A quiet, past, hidden or disabled
  row says so by its ground, edge or the muted ink, never by fading its words
  with opacity. The chords of the on-screen sheet follow the paper's theme
  (`--ak-chord-screen`); paper and print keep the score's ink. `contrast.mjs`
  and the audit crawler measure the same way.
- **One app**, real URLs: `/liedjes`, `/liedjes/12`, `/setlijsten/3`, `/grepen`,
  `/band`. Old `/`, `/songs`, `/s/…`, `/i/…`, `#ak2…` keep working (redirect/import).
- **Navigation** groups making music (Liedjes, Setlijsten, Oefenen),
  planning and capturing it (Agenda, Opnames), then Overleg, Scene, Band and Ik.
  Full members can open Vandaag at the top and opt into using it at startup per
  band on this device. *Sinds je laatste keer* (W31) is one card per member:
  first the dates that wait for your answer (*Wacht op je antwoord*, Kom je?
  in one tap), then the songs that changed since you last played them (*Anders
  dan toen je ze speelde*: who changed it, when you last practised it or came
  to a date with it, and *Wat is er anders* marks the changed lines in place),
  the open remarks for your part (*Opmerkingen voor jouw partij*), the
  planning (*In de agenda*, M40: one quiet line per date from today on that
  asks you and changed since your last *Gezien*, its latest change and who
  made it, at most two weeks back; and for an evening of the last two weeks
  you did not come to, "Repetitie · 3 bandnotities" opening its kladblok,
  counted, never the text), and the
  band's news (*Nieuw in de band*): recent band decisions,
  changes in Bezetting, shared recordings and new topics about songs you play.
  Bram, back from a week away, reads the week in one place; nothing of it is
  pushed. New takes also put one line per night in the bell (never a push).
  When a player catches up between rehearsals, one hand and a quick glance
  should suffice to find the newest take or open that discussion. Its row
  names the song and part even if nobody mentioned the player. A published
  take appears once, including when it also became the reference. Only
  personal requests such as mentions, replies, comments on followed takes
  and outstanding ratings go to the bell for these events. Aanhang keep
  *Nieuw om te horen* for their own eligible takes. Open each destination
  without losing the list. *Alles als gelezen markeren* acknowledges the
  reviewed set across devices for this membership. Vandaag is redesigned in
  §4ad (U40b): now and next for you across all your bands, tailored per role,
  and `/` becomes the start page for everyone signed in (no opt-in). Explicit links always win. On phones the bottom
  bar follows the band's loop (U85, band leader's decision, 19 Dec 2026;
  it replaced U50's bar by daily use). A lid, the leader and an invaller get
  Vandaag, Liedjes, a third slot, **Agenda** and Overleg, then Meer with
  **Setlijsten**, Terugluisteren (Opnames, Sessies), the other of Scene and
  Oefenen, and Band. Setlijsten is a place of its own on every width (M32,
  band leader's decision, 25 Dec 2026): the rail on a wide screen, Meer on a
  phone, never a tab of Agenda; links, help and the tour name it, never a
  position (the tour shows the way through Meer).
  The third slot is **Oefenen or Scene, and it follows the person** (SC16,
  band leader's decisions, 20 and 22 Dec 2026, E51). By default it is
  *Automatisch*: **Oefenen** for a lid, the leader and an invaller, whose
  daily loop is practise and takes (the invaller's leerlijst count on the
  tab, or a dot on Meer when Oefenen sits there), and the **Scene** for
  someone who opened the Scene on at least four days of the last four weeks
  and on at least twice as many days as Oefenen. Days are counted on the
  account (which day each was opened, kept four weeks, nothing else), so it
  is the same on every device; today's opens never count, so the bar never
  moves while someone uses it. When Automatisch moves it on a phone, a line
  says once what is in the bar now and where the other went; a lid who used
  the Scene before this default changed is told once that it is under Meer.
  A choice always wins: one tap under Meer (*Scene in de balk zetten* /
  *Oefenen in de balk zetten*) or Ik → Instellingen → Weergave (*In de balk
  op je telefoon*: Automatisch, Oefenen, Scene, the row saying what
  Automatisch is now) swaps them; the choice follows the account to every
  device, and the desktop rail keeps both. Nobody maintains this: with no
  choice the app derives it, and a choice is never overwritten. The night's
  recording is reached from Agenda → Geweest (or the catch-up row on
  Vandaag); the Opnames library stays under Meer. Aanhang get Vandaag, Agenda, Opnames,
  Overleg and Scene, without Meer; zonder band, oud-lid and wacht keep their
  own bars.
  **The top bar on a phone** keeps everything (SC16): logo with the mascot,
  band chip, Offline, Samen, the faces of who is here, Beheer, search, the
  bell and the avatar. The icons right of Samen stand edge to edge, each its
  own 44 px square, and the room that frees goes to the band name. The logo
  is a link to Vandaag the keyboard reaches; the faces are one 44 px button
  that opens *Nu in Akkoord*. Only next to Samen and Beheer below 366 px does
  the logo give way. **Ik is the avatar** on every tier. Its name row
  reopens Ik, initially Overzicht. **Grepen** is a tool of steps 2 and 3, reached from the
  song and from Oefenen (*Grepen* next to *Stemmen*), not from the bar,
  Meer or the desktop rail (band leader's decision, 19 Dec 2026; `/grepen`
  stays a route, and Oefenen is lit on it). Meer gets a dot when a tab inside it has something new.
  **Returning to a section.** Choosing a tab in Agenda, Scene (including
  Gids), Band, Ik or Oefenen sets the next destination of its main navigation
  entry. This includes Meer and the avatar's name row. The same applies to
  the recording library's three scopes and the Beheer lock and subviews.
  On a phone the Band and Ik section lists select tabs too. Their back row
  returns to the overview and makes that the default again. The device keeps
  one tab code per section, account, band and membership. It checks the current
  role before reuse and falls back to the normal entry if unavailable. Direct
  links, history, filters, object identifiers and task-specific parameters
  remain independent of this preference.
  **Agenda** initially opens *Komend* (`/agenda`) on the rail and phone bar. The
  same strip switches between *Komend*, *Week* (`/planner/week`), *Maand*
  (`/planner`) and *Geweest* (`/agenda/geweest`) at all widths (G24 took
  G23's *Week* out; S79 brought it back with more on it, §4ay). *Setlijsten*
  is no tab of it (M32): its own rail link, or Meer on a phone.
  *De maat* links straight to appointments on both lists. A bar is one
  Monday-first week. Komend puts four before this one and Geweest twelve.
  The swipeable phone strip keeps two before this week or six in Geweest.
  Open heads are proposals and options. A confirmed complete date is green,
  a missing part orange. A question mark and a gentle pulse follow *Nog jouw
  antwoord*. An accent names a gig and a small wave marks a recording the
  viewer can open. A lid can open *Plannen* from an empty week, starting
  on Monday evening or today for the current week.
  Upcoming dates are grouped by this week, next week, then month. The row
  opens `/afspraak/{id}`. The separate *Kom je?* or *Nog jouw antwoord*
  button and the open-asks line jump to the day sheet. Each row shows
  *Compleet* or the missing parts using the same rules as that sheet.
  A gig adds load-in, address, the set's readiness and any personal
  leerlijst progress. An invaller's requested dates lead the list.
  Remaining dates are quieter under *Ook bij de band*.
  In *Maand → Plannen*, *Elke week op {dag}* makes a standing rehearsal
  without an end date (band leader, 25 Dec 2026: "Vaste regel, geen
  einde"). The form previews who can come on the first four dates; the
  rule keeps its dates twelve weeks ahead, and further as far as someone
  browses the planner. Each date is its own appointment with its own
  answers. Editing a date of the rule adds its *Datum* and asks *Alleen
  deze* (the date becomes an exception) or *Deze en de volgende* (this date
  and every later one that is no exception, also to another weekday, and
  every date the rule makes from then on). A date moved, cancelled or
  removed on its own stays so; new dates copy the latest regular one, never
  its setlist. A date's ⋯ offers *Alleen deze verwijderen* and *Vaste
  repetitie stoppen* (this and every later date go). An older series with an
  end date stays as it is; the edit form says that *Deze en de volgende*
  makes it a standing rehearsal. Nobody needs to extend it: if nobody looks,
  the hourly sweep keeps twelve weeks ready.
  In the day sheet, *Vast antwoord* sets a weekday and day part for
  rehearsals in this band. A dated answer wins. Clearing it restores the
  default. *Komend* folds consecutive complete rehearsals into an expandable
  row, keeping exceptions, changes and gaps visible.
  Aanhang keep their own Agenda (gigs with the setlist's titles).
  **The day sheet and Maand on a phone** (U87, band leader's decisions,
  19 Dec 2026). The day sheet stays a sheet (the inspector), not an object
  page. It opens on *Kom je?*, sticky on top of the sheet (since U99a at
  every width, on top of the day panel at 1440 too, where that day part's
  own answer row gives way to it):
  the appointment it asks about (the one the link or notice points at, else
  the first that still waits for your answer, else the first that goes
  ahead), Kan · Misschien · Kan niet as 44 px buttons (the same answer again
  clears it) and how the answers stand ("3 kunnen · 1 open", the roles still
  missing). After an answer, while other days still need yours, one button
  *Volgende: za 26 ›* opens the next such day on its *Kom je?* (in a later
  month too). Up to 700 px, while it is a voorstel, *Bevestigen* stays in the bar for whoever
  may confirm (band leader's decision, 19 Dec 2026: the day, then Bevestigen).
  The rest of management sits in one place, the ⋯ beside it: a grouped bottom
  sheet (*Status*, without the Bevestigen the bar shows; *Mensen*: Herinner, Invaller zoeken;
  *Regelen*: Oefenruimterooster, Draaiboek, Overleg, Zichtbaarheid;
  *Beheren*: Bewerken, Verwijderen), the same for every lid, by the same
  rules as before (an invaller manages only what she planned, and books the
  shared room with *Oefenruimterooster* like a lid: DESIGN §10.2 *Lid and
  invaller*). Nothing of it
  shows inline on the sheet; steps that cannot simply be undone ask again in
  a second short sheet. On *Maand* a whole day is one target (at least
  44 × 44 at 360 px; the parts show your answer, the count and the event but
  take no tap), so the month fits above the bar and a tap opens the day
  rather than cycling an answer. From 701 px management stays inline on the
  day (no ⋯ in the bar, *Bevestigen* on the decision). Since G23 (23 Dec
  2026) a click on a day part opens the day at every width too: no tap, click
  or key in the grid changes an answer (see *Maand and the list* in §4ay).
  **Badges count only what needs you**, never changes since your last
  visit: Agenda (rail and phone) count the day parts in the coming
  30 days that still need your answer (`GET /api/planner/open`). Overleg always opens on the
  Inbox (U99c), unread conversations on top; its back button on a phone shows the
  channel list (`/overleg/kanalen`). The desktop rail keeps every tab but
  Grepen.
  Overleg includes the band's own talk and spaces with other bands (§4n).
  Scene covers discovery beyond the band. See [the workflow map](#the-bands-way-of-working--19-december-2026).
- **Ik in the rail** (band leader's decision, 16 Dec 2026: the top right was too
  full). The band's work items first; *Ik* (yours, not the band's) sits at
  the bottom of the rail after a thin divider, with your own small picture as its
  icon (a ring in the accent colour when lit) and the label *Ik*. It opens `/ik`
  and is lit on every `/ik/*` route. On a phone it is the last row of *Meer*,
  after a separator, with the same picture (Meer is lit on Ik). Since U85 a
  phone reaches Ik through the avatar only: the name row of its menu opens
  `/ik`. Signed out it
  shows a person icon and points at Ik → Instellingen (this device). The slim
  rails (aanhang, waiting, oud-lid) keep Ik; for waiting and oud-lid it is the only
  item and sits at the top.
- **Top bar per view:** title, the view's mode switch, its actions. Band name and
  offline/sync state live in the rail, always visible.
- **Choose the overlay by the task.** Reuse the controls in `core.ts`.
  - **Choose an action** with a menu. On a larger screen `menu()` attaches
    to the trigger and `ctxMenu()` opens at the pointer. On a phone (up to
    700 px) use a bottom sheet with a title and 44 px rows that scroll
    within 70% of the usable height. `openMenu()` supports groups, hints,
    badges, shortcuts, arrows, type-ahead, Home/End and submenus.
  - **Ask one question** with `modal()`. Use one field or a simple
    confirmation. It opens in the centre on a larger screen and at the
    bottom on a phone.
  - **Inspect something alongside the work** with `inspector()`, for
    example when looking at Bezetting, history or tuning. The panel opens
    on the right and shares space with the sheet from 1280 px up. Below
    that width it covers the sheet. On a phone keep the title and close
    button visible while the content scrolls within 88% of the usable
    height. Keep the main action at the bottom.
  - **Confirm an irreversible action** with an *Ingrijpend* confirmation.
    Use the translated `modal()` pattern. Name the action, its consequences
    and what stays. Offer cancellation and label the final button with the
    action. For example, *Kaart verwijderen* explains that your recordings
    stay. To disappear temporarily, switch off the card. Avoid browser
    `confirm()` and `prompt()`.

  `overlay()` handles dismissal by the labelled close button, Escape,
  tapping the backdrop when it covers the work and swiping down on the
  phone handle. Before discarding edits, each dismissal path asks
  *Weggooien?*. Focus the first field or heading, keep focus inside
  modal surfaces and return it to the opener. Use `--safe-h` for the
  usable height with the keyboard open.

  These choices use the `menu`, `ask` and `panel` layouts. Both kinds
  of confirmation use `ask`. A multi-step task such as importing songs
  can use the `page` layout, full-screen on a phone or wide on desktop,
  with Back at the top left and the main action at the bottom. When
  updating an existing dialog, adopt the shared behaviour and preserve
  the feature's save and cleanup logic. `overlay.test.ts` flags new
  direct dialog creation.
- **Right click in the signed-in workspace.** A row offers its own actions
  before the surrounding page does. This also works with Shift+F10 or
  the Context Menu key on the focused row, and with a stationary long press
  on touch or pen. A press that turns into scrolling does nothing. On the
  background, show available page shortcuts, search, notices and Vandaag.
  Selection, editing, ordinary links, downloads and media keep their native
  commands. Dedicated navigation rows such as *Inbox* retain
  open in a new tab and copy link. Only channels offer notification levels.
  The menu never repeats a message preview or copies the current page URL.
- **Settings follow the account** (Ik → Instellingen), applied everywhere
  (song strip, library, print, stage, PNG): left/right-handed, dot labels
  (fingers/intervals/notes), ♯/♭ preference, theme, stage text size. The
  song's grip panel keeps no copy of them (S53): one home. Settings
  that depend on the screen (diagram size, text size, pages, columns, stage
  layout and letters, theme) can be set *alleen op dit apparaat*; panel widths
  are always per device. Sync: DESIGN §7.1.
- **Band chip** (Dec 2026, docs/BANDS.md). Next to the logo: the band of this
  tab. Its menu lists your bands (unread counts, Alt+1…9), *Agenda van al je
  bands* (Ik → Mijn agenda, with links to answer), *Bij een band komen* and *Nieuwe
  band beginnen*. Switching loads the other band's page; two tabs can be in two
  bands.
- **Landing page** (`/` signed out; rebuilt 20 Dec 2026, J63; `web/src/app/landing.ts`):
  one long page in the interface language, with self-hosted fonts, no rail,
  no app header and no band data. A sticky bar carries the logo, nine section
  chips (a scrolling row on a phone; the chip of the section in view is lit)
  and *Inloggen*, always in view. The hero introduces the band's tool and
  the Scene around it with *Inloggen of code invullen*, *Hoe kom ik erbij?*
  and the line "tik op je link". *Twee kanten, één plek* shows the private
  band workspace and the Scene. *Een week bij De Wolven* follows a fictional
  band from choosing a song to playing it live, with links to examples.
  *Wat Akkoord voor je doet* shows all ten examples on wide screens. On a
  phone it opens with three examples. A native button describes the next view
  for Samen, Partijen, grip, tab and scat. The last switches between grey
  placeholders and a fictional rhythm rendered as scat on the server
  (`/api/about`). A tap, click, Enter or Space changes the view. Pointing alone
  leaves it in place. All illustrations are silent. The remaining sections are
  *Wie ben jij?* (in the band,
  per instrument, around the band without an account, each pointing at its
  door); *De Scene* (Agenda, Prikbord, invallers, Pleinen, *Nog eens samen?*,
  what you will not find, and looking around without an account: Uitagenda,
  Grepen); *Erbij komen* (headed *Zo kom je binnen*, two groups of
  doors. *Met een account*: why only through someone, then your band's
  link, a musician invite with *Hoe werkt dat?* opening its explanation under
  Vragen and *Erbij vragen* for a musician without an invite, *Band aanvragen*
  and signing in on a new device, with 16+ and the first 14 days under them.
  *Zonder account*: *Je bent fan*, *Avond aanvragen* and your own server. At
  1440 the account doors share one row of four and the others one row, so no
  door sits alone); *Beloftes* (the lyrics privacy promise,
  eight more commitments and links to `/afspraken` and `/privacy`); *Zelf draaien*
  (the three commands of SELFHOST.md, guide, source, security); *Vragen*
  (among them who Akkoord is not really for yet: harmonieën, fanfares,
  orchestras and choirs on sheet music, worship teams with a rota, a function
  band's clients; a small group that plays as a band can start; the invitation
  to talk about what is possible only with the operator's contact, gone when
  it is cleared);
  the same two doors again and the footer (language, `/afspraken`, `/privacy`,
  `/over`, `/nieuw`, source). Anchors scroll inside the page and leave the
  address alone; `/#erbij` opens at that section. Three facts come from this
  server only, after the first paint: the operator's name (`/api/about`, in
  the footer, at Erbij komen and in Vragen), *Band aanvragen* only while
  requests are open (`/api/band-requests/form`; closed, one line says so) and
  the next public gigs (`/api/uitagenda`, at most four, the public agenda's
  fields only; none, or the public agenda off, and the block is not there).
  Motion (a playhead, breathing waves, the flip's fade) runs only without
  *prefers-reduced-motion*. Signed in, `/` goes to the band as before; deep
  links (`/liedjes`) get the skeleton and dialog below. Door 2, *Je bent fan of
  wilt luisteren*, needs no account: Uitagenda and Luisteren (each while that
  page is on), with the place's name and intro when the admin set them
  (P0-45). Signed out, `/scene` and its tabs are not a skeleton but the place's
  public door (*De Scene van {name}*, Uitagenda, Luisteren, *Inloggen*, *Erbij
  vragen*; DESIGN §7.0.3); an event (`/scene/{id}`) keeps the dialog.
- **Inloggen** (signed out; reworked 16 Dec 2026 so it no longer pushes the
  rest of the app away). The shell renders as usual (top bar, rail, the requested route
  highlighted, the title "Liedjes · Akkoord"), with the page as **skeleton
  blocks**: grey shimmering shapes of its real content (song list and sheet,
  setlist rows, the planner grid, recording rows with a waveform, chat
  bubbles, cards), from a small pure description per page
  (`web/src/app/skeleton.ts`). Nothing of the band is fetched. No shimmer with
  reduced motion. Over it, a **modal Inloggen dialog** (native `<dialog>`,
  `showModal`: focus-trapped, `aria-modal`, the shell behind `inert`; a bottom
  sheet on a phone; the mascot in its header; light and dark), ordered by
  what a returning member has (A2 M47, FT-6): *Inloggen met passkey* first
  (also offered in the username field's autofill where the browser can),
  then *Koppel dit apparaat* full width (*Op een ander apparaat al
  ingelogd?*: shows a code and QR to approve on a signed-in device, the way
  back for whoever joined from a link and has only that browser's
  session), a folded *Met gebruikersnaam en wachtwoord* form that says
  plainly a forgotten password cannot be reset (DESIGN §6.3), and *Ik heb
  een code* folded: one sentence per way (an invitation code, a sign-in code
  from your other device, a 12-symbol *terugkoppelcode* or return code), the
  *Code* field (also a pasted link) and *Herstelcode gebruiken* for the
  twelve words; the landing page's *Code invullen* opens the card with the
  codes open. *Telefoon kwijt? Wachtwoord vergeten?* and the *Band
  aanvragen* link follow. A band reclaim or an administrator's return code starts
  a 72-hour wait. The dialog shows what comes back, the remaining time and
  the local due date. A playhead crosses three bars, one per day. Each
  completed rest fades. The server signs the device in when the wait ends.
  Email recovery skips the wait. The dialog **cannot be dismissed**: Esc only closes a
  sub-step (pairing, the password form, the codes, the form opened from the wait). After
  signing in, the requested route loads again with the band's data (a deep
  link such as `/opnames/sessie/…` keeps its path; a bare one opens in the
  band that has it).
  - **Full pages, never under the dialog** (`OPEN` in `login.ts`): invite and
    device links (`/i/…`, `/d/…`), space invites (`/ruimte/…`), device
    approval (`/koppel/…`), share links (`/s/…`, also `#ak2…`/`AK1:` codes),
    public pages (`/p/…`, when they exist), `/aanvragen`, Grepen (`/grepen`:
    the chord library, where shared collecties are imported), Ik →
    Instellingen (`/ik/instellingen`, settings on this device) and Ik →
    Account (`/ik/account`, Account herstellen). A link banner (invites,
    shares) also hides the dialog while it is open. From a full page, *Ik →
    Inloggen* returns to the dialog.
  - Device-only songs of a signed-out browser (the old "Niet nu") are no
    longer reachable: Liedjes needs a band.
- **Security notices** (signed in): one floating card (top right; bottom on a
  phone) for a credential added or removed elsewhere, or a reclaim that
  concerns you: *Dit ben ik niet, stoppen* on the old account's devices,
  *Klopt niet, stoppen* for a lid of another band, *Gezien* / *Alles gezien*.
  The full list is in Ik → Account.
- **Avatar menu** (Dec 2026; shortened 16 Dec 2026). Your picture in the top
  bar appears once and opens a short menu of quick things you might need from
  anywhere (click, right click): the *name · band* line, *Instellingen*
  (`/ik/instellingen`), *Probleem melden* (to the admin, §4l), *Wat is nieuw*
  (`/nieuw`), a separator, *Uitloggen*. While this device has not seen the
  newest Wat is nieuw entry (the same `akkoord.nieuw` mark as the *Nieuw in
  Akkoord* card, §4k; never on a first visit) a small dot sits on the picture
  and on the menu item; opening `/nieuw` clears it. Everything else personal is
  the Ik rail item. For an admin *Beheer* has a labelled row after
  *Instellingen* (E57, 22 Dec 2026: the lock alone said nothing), with the
  lock's count as a badge and "N dingen wachten op je", or "Deze server:
  aanvragen, meldingen, back-ups"; the header lock (`#admBtn`) stays. Signed out:
  *Inloggen*, *Instellingen*, *Herstelcode gebruiken*, then *Over Akkoord* and
  *Privacy en huisregels*.
- **Ik page** (`/ik`): one page with tabs, in this order: *Profiel* (`/ik`),
  *Agenda* (`/ik/agenda`), *Wie betaalde wat*, *Muzikantkaart*,
  *Instellingen*. Since U40a (§4ad) *Privacy* and *Account* are groups of
  Instellingen; `/ik/privacy` and `/ik/account` open them. The tabs fit one
  line from a laptop up; narrower, the bar scrolls sideways with a fade
  (`fitTabs`), like Band. Signed out, and in no band, only Instellingen
  shows. A quiet footer links *Over Akkoord*, *Onze
  afspraken* and *Wat is nieuw*. Personal things live only here; the Band page is
  about the band.
  Designed to change (§4ad, U40): five tabs with *Overzicht* first
  (`/ik`). Profiel, Privacy and Account become groups of Instellingen,
  and their URLs (`/ik/profiel`, `/ik/privacy`, `/ik/account`) open those
  groups.
  **The same sections on every width** (M69, band leader's decision, 25 Dec
  2026): *Mijn agenda*, *Geld*, *Muzikantkaart*, *Uitnodigen*, *Mijn
  opnames* (also empty: the entry for a first upload), *Invalwerk* and
  *Eigen aantekeningen* (only for whoever has them) and *Instellingen*, in
  that order, from one list (`iksections.ts`). The laptop shows them as tabs
  after *Overzicht*, the phone as the list under Overzicht's Kop; the avatar
  menu names the same ones. Overzicht's tiles summarise these sections and
  add no place of their own. Help and the tour name a section, never its
  position.

## 4. Views
**Liedjes** (home)
- List with search, grouped/filterable by status. Status order (Dec 2026, the
  band's own meaning): *Suggestie* (an idea: do we add it, try it at the next
  jam?) → *Uitzoeken* (we're doing it, but form, chords and who plays/sings what
  still need work) → *Instuderen* (the form is fixed, not mastered yet) → *Klaar*.
  Anyone changes a status directly; only adding or dropping a song is voted on.
- **+ Liedje** (one primary button at the top of the list, `#sAdd`, Dec 2026)
  opens the app menu with one line of explanation per way in:
  *Opzoeken* (artist and title, fetch words and chords, preview first; signed
  in only) opens the importer on the lookup. *Leeg liedblad* (write or type it
  over) starts a blank chart. *Plakken of bestand* (text, ChordPro or audio of
  one song) opens the importer. *Hele map of zip* (everything to the band at
  once; signed in only) opens *Verhuizen naar Akkoord* (§4s). The menu items
  run the hidden `#sLookup`/`#sNew`/`#sImport`/`#sBulk` buttons, whose
  `hidden` state still says what is available; dropping files on the list
  routes as before. The separate filter below searches the existing repertoire.
- **Filters and labels** (E87, for a repertoire of 200-300 songs; DESIGN §4e).
  One *Filters* button in the filter row (sliders, the number of filters on)
  opens a panel inside the list column: *Toonsoort* (the keys the songs have,
  in pitch order, with counts), *Tempo* (Langzaam, Gemiddeld, Snel, or *van …
  tot … bpm*), *Duur* (Kort, Gemiddeld, Lang), *Labels* (with counts and
  *Labels beheren*) and, on a phone, *Lang niet gespeeld* and *Zonder bronnen*
  (on the desk they stay chips in the row). Each tap filters at once; on the
  desk the list updates beside the open panel, on a phone *Toon N liedjes*
  folds it away. A filter on tempo, length or key says how many songs lack that
  fact. While filters are on, one line above the list names each with × and
  *Wis filters*; an empty result says *Geen liedjes met deze filters* with
  *Wis filters*. Filters are the person's own, on this device, per band. Rows
  show the tempo next to the key and the labels as small chips; search also
  finds a label. *Labels* in the row menu (⋯) and Liedacties toggles the band's
  labels on one song or adds a new one, saved for the band at once (no
  revision). *Labels beheren* lists every label with its count; a label opens a
  searchable checklist of all songs, *Hernoemen* and *Van alle liedjes halen*
  (two taps).
- **An empty band** (16 Dec 2026): under the mascot's "Nog geen liedjes", a
  lid sees *Voorbeeldliedjes toevoegen*. It adds a few public-domain songs
  (DESIGN §4c), each with a small *Voorbeeld* pill in the list and a generated
  *Instrumentaal* to play and sing along with, plus a *Voorbeeldopname* in
  Opnames (badge *Voorbeeld*, no nudge to publish takes). While samples are
  there, a row under the list says so with *Voorbeelden verwijderen* (lid only;
  a second click confirms), which takes all of them out again.
- **Liedje zoeken** opens the importer for a new song. *Zelf schrijven*
  starts a blank chart. *Importeren* accepts pasted text or a file. The
  separate filter below these buttons searches the existing repertoire.
  On an open song, missing words or chords are filled in the editor:
  *Liedacties → Tekst importeren* and Bronnen → *Tekst of akkoorden zoeken…*
  open Bewerken with the Aanvullen proposal (AANVULLEN.md §7.5); the whole
  importer is one tap from its words' card, titled *Tekst of akkoorden zoeken*.
  Opening the panel makes no provider request. *Opnames zoeken* combines
  recording metadata and, when artist and title are present, browser-side
  LRCLIB results. Compare album, timing and duration, expand other versions
  or paste a Spotify track or YouTube link. A chosen recording can provide
  a cover preview. Tick only the links you want to keep. The links-only
  option leaves the existing text intact. Meespelen uses the same lookup
  without lyrics and lets you confirm the link before playback. A chord-only
  chart can receive the words as a new revision. If it already contains words,
  the preview defaults to a separate song. Choose *Zangtekst opnieuw indelen*
  to replace the vocals in the selected sections. Instrumentals have no text to fetch.
  *Alleen lokaal* searches the server’s enabled indexes and bundled charts. Other artists appear separately
  and require a deliberate choice. Check the source, duration and destination
  band before saving. *Andere bron* returns to the choices. If the catalog is
  missing, the title is unknown or the request fails, *Zelf schema invullen*
  starts a chart from the entered title and artist.
- *Meer → Tekst importeren → Bestaande tekst opnieuw indelen* works without
  another search. In *Indeling aanpassen*, choose which parts carry vocals,
  move a boundary one line with −1 or +1, or compare the original. Refine the
  preview with Alt + arrow keys on a chord, split a section on a line or join
  it to its predecessor. Undo covers the last 30 consecutive tool actions in the
  current draft. Splits use the saved line time when available. Joins remove
  the section's own time and label.
- For an existing chart, *Alleen regeltijden overnemen* appears when a timed
  version matches every sung line in play order and provides different times.
  The read-only preview pairs the times with your own words. Saving updates
  the line times while retaining the current section starts and chord positions.
  When word offsets are present, *Regel- en woordtijden overnemen* includes
  those too. Missing or edited word marks fall back to estimated spacing.
- *Akkoorden op de tekst* in the import preview draws the draft as chords over
  lyrics. Lines whose chords were guessed (spread over a listed chord line,
  re-measured from a proportional font, estimated from a chart plus lyrics, or
  flagged below) are striped; a click opens Uitlijnen on the draft, so they
  are fixed before *Bewaren*.
- *Akkoordposities* in the import preview lists possible layout problems first,
  followed by estimates without word timing. Choose an entry to select its
  chord in the editable draft. A linked local recording also seeks to the line.
  The list updates after edits. Hints are for review and never prevent a save.
- **Importeren** also accepts files and pasted text offline. The *Audio* tab
  estimates chord changes, tempo and key from a local recording. For a timed
  text import, choose *Nieuw liedje* and add matching audio in the preview to
  generate a separate, aligned proposal. In the audio preview, expand
  *Tempowissels* or *Schema A*, *Schema B* and so on to hear each proposed
  passage. Audio-only drafts name recurring sections without assigning vocal
  roles. Changing proposals preserves edits in the dialog. Only the chosen text is saved. No audio is uploaded.
- **Song, read mode:** header (title, artist, key, capo, tempo, status) ·
  **chord strip** with a diagram for every chord in the song (resolved as in §2) ·
  arrangement chips (Intro V1 C V2 C, drag to reorder → writes `Order:`) ·
  the sheet, as it will print.
- **Moving chords onto syllables (Dec 2026, ANCHORING §6).** On the sheet a
  chord you may move shows a grab cursor and a hover tip; the first hover or
  touch says once that it can be dragged. Dragging (mouse or finger) snaps to
  syllable starts (Alt: any letter) and lights up the target syllable; the drop
  rewrites the text. Right click or long press on a chord (sheet or editor):
  *Naar vorige / volgende lettergreep*, *Naar het begin van de regel*,
  *Akkoord wijzigen…*, *Uitlijnen…*, *Akkoord verwijderen*. **Uitlijnen**
  (editor toolbar, chord or section menu, import preview) opens one sung line
  big, zoomed to fit: each chord is a chip over shaded syllables. Drag a chip,
  or tap a chip and then a syllable (or a syllable and then a chip); ←/→ moves
  the selected chord a syllable, Alt+←/→ a letter, Shift+←/→ the whole line,
  Alt+PageDown / PageUp picks another chord, ↑/↓ the next line, Delete removes it. Buttons do the
  same for touch, plus *Hele sectie* ←/→ and *Uitlijning kopiëren naar* every
  section with the same number of lines and chords (verse 1 → verse 2: chord k
  goes to the same syllable number). Choose a section or line directly,
  including repeated sections with the same name. The preview scrolls
  independently next to the controls on a monitor or below them on a phone.
  Long lines wrap with their chords attached. Undo/redo (Ctrl+Z, Ctrl+Y)
  returns to the edited section and line. The dialog points to *Timing* in
  *Meespelen* for following an actual recording.
- **Bar lines and section boundaries (Dec 2026).** The measure dividers (`|`,
  `||`, `|:`, `:|` on a chord line) and the section headers move like chords.
  The text editor shows a dotted drag handle on a short rule after each
  heading where either adjacent section can spare a line. Drag the rule
  or the heading. With the caret on that heading, Alt+↑/↓ moves the same
  boundary. Hover shows a resize cursor, a dotted handle (above a bar, left of a header) and a
  tip; the first hover says once that they can be dragged. A bar drags sideways:
  over a lyric it snaps to the gap before a word or a syllable start (Alt: any
  letter) and never pushes a chord off its syllable; on a chord-only line it
  takes the nearest free column and the chords keep theirs. A header drags up
  or down and snaps to the boundary between two sheet lines (a chord line over
  its lyric counts as one line, a section keeps at least one); a dashed line
  says *‹Refrein› begint hier*. The drop rewrites the text: the bar's token, or
  the `[Section]` header line moved past whole lines (`bars.ts`). Esc cancels a
  drag. Touch: a long press picks a bar or header up, then drag; a long press
  without moving opens the menu. A click focuses one: ←/→ nudge a bar to the
  next place (Alt: a letter), Delete removes it, ↑/↓ move a header a line.
  Right click or long press: on a bar *Naar links / rechts*, *Maatstreep
  verwijderen*; on a chord *Maatstreep ervoor invoegen*; on an empty spot of a
  chord line *Maatstreep hier invoegen*; on a header *Sectie een regel eerder /
  later laten beginnen*. Every sheet edit (chords too) has its own undo:
  Ctrl/Cmd+Z, Ctrl+Y or Ctrl+Shift+Z, and an *Ongedaan maken* button for 8 s.
  Each is a normal revision on its base; a stale base shows the conflict.
- **The same in the song editor (Dec 2026, "it only added it to the render").**
  The *Tekst* editor (the plain text) gives bar lines and `[Section]` headers
  the treatment its chords have, through the same transforms (`bars.ts`,
  `editor.ts`): hover shows a resize cursor, a handle in the highlighted text
  (dots above a bar, a grip left of a header) and a tip; a bar drags sideways
  with a ghost at the snapped place (over a lyric the gap before a word or a
  syllable start, Alt: any letter; on a chord-only line the nearest free
  column), a header drags up or down with the dashed *‹Refrein› begint hier*
  line; Esc cancels (a chord drag too). Touch: a long press picks a chord, bar
  or header up; without moving it opens the menu. Keys, with the caret on it:
  Alt+←/→ moves a bar to the next place and keeps the chord columns
  (Alt+Shift+←/→: a letter), Alt+↑/↓ on a header line moves the section
  boundary a sheet line. Right click: the sheet's items (*Naar links / rechts*,
  *Maatstreep verwijderen*, *Maatstreep ervoor invoegen* next to a chord's own
  items, *Maatstreep hier invoegen* on an empty spot of a chord line, *Sectie
  een regel eerder / later laten beginnen* on a header). Every move is one
  edit in the textarea's own undo history, so Ctrl/Cmd+Z undoes chord drags,
  bar and section moves and typing in order; with the editor shown, sheet
  edits go into that same history (Ctrl+Z on the sheet or in the text undoes
  either). The editor's *?* lists the keys. In **Uitlijnen** a bar is a dotted
  chip that moves like a bar (gap before a word; ←/→ the next bar place). The
  stage is read-only, so it has none of this.
- Tap a chord (in the strip or in the sheet) → inspector: the library for *that
  chord* (Gangbaar / Drieklanken / Drop 2 / Drop 3 / Shells), embellishments,
  the fret editor; scope switch *dit liedje · alleen deze sectie*.
- **Editor tabs — Tekst | Grepen.** *Tekst*: the plain-text editor, highlighted
  (chords, sections, fields, notes) with a hover diagram for every chord, a click
  popover (other grip, this section only), a section popover (grips of this section,
  duplicate, move) and chord autocomplete (Tab). On desktop *+ Sectie*
  also offers material from the collection. *+ Tab* and *+ Notitie* insert
  at the caret. *Veld* opens song data, *Partijen* names the player's part
  and *Volgen* toggles chord following. Phones and narrow panes group
  insertions under *Invoegen*, with song data, parts and chord following
  under *Meer*. *Gereedschap* targets a spot and *Aanvullen* reviews the
  song. The header also opens song data.
  Help shows a worked example with the chords above the words.
  When assembling a set, a member can scan the last eight evenings in
  Liedjes. A note marks a play, an accent a gig and a rest a missed
  evening. Three or more consecutive misses share one numbered rest.
  The row still opens the song. The played log supplies one cached map
  per change, including rests for songs absent from the log.
  At rehearsal the open song shows the current key signature. Tap it for
  half steps, or tap the tempo once to start or stop the click. Only a
  running click moves the note, with a text indicator even when motion
  is reduced. Without a key the ordinary tempo and duration chips remain.
  The header's half-step buttons always change the personal view, even
  with text selected. For selected lines use *Gereedschap → Transponeren
  hier → Op de selectie*, check the preview and choose *Selectie opslaan*.
  The count on this button follows the chosen edits. Bar suggestions above
  lyrics start unchecked and preserve both the words and the chord positions.
  In *Aanvullen*, tapping a section heading in the review or on the sheet
  narrows *Deel* to that section. An active tool takes the tap first.
  Bar lines and section headers drag and nudge as above.
  *Grepen* shows a matrix of chords × (whole song, each
  section); `=` means "as the whole song", a section cell with a red border is an
  override (× resets it); "voorstellen vastzetten" pins all suggestions at once.
  The matrix is a 2-D canvas: a plain drag grabs and pans it (middle mouse too;
  one finger on touch), Shift+drag (touch: long-press) selects a rectangle,
  Alt/Option+drag carries a diagram to another cell in its row; selecting or
  carrying scrolls at the edges.
  *Blad* toggles the sheet preview. Close the editor to see just the sheet. The sheet lays pages side by side when the
  box is wide enough to keep them large, otherwise stacked.
- **Geschiedenis** (*Meer → Geschiedenis*, §4b3, the edit model, decision 3). Each
  revision row shows when, who and what: its label, else its kind (*Tekst*,
  *Getransponeerd*, *Grepen*, *Status*, *Teruggezet*, *Import*). Clicking a row
  shows that version read-only and a compare under the list: *‹versie› met
  ‹select›* (default the current one; any two). The compare shows the changed
  lines with one line of context: added green, removed struck through, a line
  changed in place with its words or chords marked (chord lines bold), and the
  grip changes (*nieuw*, *weg*, old → new shape, per section), or *De grepen
  van deze versie zijn niet bewaard* for revisions from before grips were kept.
  *Terugzetten…* opens the **Proberen bar** in place of the note: *Terug* on the
  left, *Terugzetten voor de band* on the right, the old text and its grips on
  the sheet; nothing is saved until the right button. That saves one revision
  labelled *Teruggezet naar ‹datum · wie›* (text and grips together) and shows an
  undo toast: *Ongedaan maken* saves the state from before as a new revision,
  or says *Kan niet meer* when someone changed the song meanwhile. After a
  half-step change, *Toepassen voor de band* opens a preview. Confirming
  saves text and grips as one revision labelled *Getransponeerd +½*. A
  grip pick is a *Grepen* revision; the status chip that rewrites a `Status:`
  line is a *Status* revision.
- **Stage / Print** from the top bar; stage has local-only ±transpose, auto page-turn
  and a layout knob: Auto (portrait scrolls, landscape pages) / Pagina's / Scrollen.
  In Pagina's the pages form one strip (a carousel): grab a page with finger, pen or
  mouse and the neighbouring page comes along, attached; let go past 18% of the width
  (or flick) and it glides on with the release speed, otherwise it springs back.
  Arrow keys, a pedal, a tap in an outer third, a dot and auto-advance slide the
  same strip; the pages are never rebuilt for a turn. Past the last page of a set
  entry the next song slides in. Reduced motion: every turn is instant. With the pen
  on, a drag draws and never turns. A transform strip (not CSS scroll-snap: no mouse
  grab, and the set queue at the ends needs pointer code anyway; not view
  transitions: they animate snapshots and cannot follow a finger) behaves the same in
  Safari/iPad, Chrome and Firefox.
- Every control explains itself (`data-tip` tooltips: hover, focus, long-press). Icons
  are one line-icon set (`web/src/app/icons.ts`), no emoji.

**Setlijsten**
- *Podium* opens the set on stage. *Luisteren* queues band audio and shows playable links per row.
  *Meer* expands in place for *Gespeeld*, *Oefenen*, *Afdrukken* and *Verwijderen*.
  On a phone the set opens in read mode instead, with Podium stuck to the
  bottom and the rest behind ⋯ ([Object pages on a phone](#4aj-object-pages-on-a-phone-u90-built-19-dec-2026), U89).
- **The running order reads first** (U62): per row the number, title (artist,
  version and note below), the faces of whose Leerlijst it is on, the key as
  played ("Am → Bm" when the set moves it, "capo 2" when set), the tempo and
  the duration. A tap on the row (or its chevron) opens its controls under it:
  −½/+½, versie, capo, note, *Vanaf hier* (stage from this song), up/down and
  *Weghalen*, with one line on the gig scope. The title still opens the song.
  The handle drags a row (mouse, or a finger on a phone) and moves it one
  place with the arrow keys. *Vul aan tot* sits under the list.
- **A medley is one slot** (E88, coverbands): *Medley met vorige* in a row's controls (and its context menu) makes the song run on from the song before it. The medley gets one numbered line above its songs (name, how many songs, the sum of their lengths; *Naam*, one place up or down, *Opheffen*); its songs keep their own key, capo, version, tempo and note and carry no number of their own. The handle or the medley's arrows move it whole; a song's arrows move it within the medley; *Los van vorige* splits it there. *Dubbel* and *Pauze hierna* go after the medley. Derived from the order (rule 7): a mark after a break or at the top is ignored, removing the first song passes the medley on. Podium counts slots (*2/12 · medley 1/3*); inside a medley the next song starts without count-in and, with *Bladeren*, without the wait. Print, brief and personal brief show one numbered slot; readers that do not know medleys see consecutive songs. `app/medley.ts`.
- **Set lengths** (E89): when breaks split the list, each set has one line above its first song: *Set 2 · 52 min · van 45 min · 7 min te lang* (≈ and *n geschat* when songs lack a `Duur:`), and the header names the sets, the music and the evening with its breaks. The target (*van 45 min*) is a band edit with undo; on a phone the read view shows it as plain text and it changes in *Volgorde aanpassen* (S43: a stray tap while checking the set in the van starts no band edit). *Vul aan tot* fills the last set to its own target.
- **Quick swaps on stage** (E90): while a set runs on Podium (alone or leading Samen), *Meer* (from 1221 px the strip's *Wissel*) opens *Volgende: {song}* with *Later*, *Overslaan*, up to four suggestions near its key and tempo, and *Ander liedje…*. A swap and *Later* are revisions of the set (rule 4). *Overslaan* skips the song (a whole medley when it starts one) **for tonight only** (S43): the set is not changed, so a coverband that reuses one set for many gigs still has the song next time; *Volgende*, the arrows and the pedal pass over it, Samen carries the skip to every follower, the slot counter (*2/4*) and the set clock leave it out (integ-80), and the toast undoes it. Works offline the same way. **A request from the room (M43, A2 BC-13):** the search below (*Ander liedje zoeken…*) finds any song of the band that is not on the set, also one not on Achter de hand, and each hit offers **Erbij** (before the next song) and **In plaats van** (the next song), both revisions of the set with Ongedaan maken; at the last song the search stays and Erbij adds after it (*Erbij komt na het laatste nummer.*). The band learns the night's skips (S55): Gespeeld afterwards does not propose a skipped song as played (*Zoals de setlijst* leaves it out and lists it as *overgeslagen*, + adds it back), and the gig does not make it Klaar; an undone skip counts as played again. Offline the skip reaches the band when the network returns.
- **Achter de hand** (W74, DESIGN §4e-bis): under every set the band's one reserve list (minus the set's songs), not counted in the length: per song its key, tempo, length and who put it there, *Op de set* and ⋯ (*Niet vanavond*, *Van de lijst van de band*); *Niet vanavond: … Terug* for a song left out tonight; Akkoord's suggestion (*Lang niet gespeeld. Achter de hand leggen?*); a field to put a song there, or under this set only (*Alleen deze avond*). A row's controls offer *Achter de hand* (off the set, onto the list). On a phone in read mode it reads; *Aanpassen* opens the controls. The date page has one line *Achter de hand: …* under the set; Podium's swap section lists it (*erbij vóór {next}*, also at the last song). The printed set ends its running order with it (print dialog: *Achter de hand* Uit, Lijst or Met bladen), and a personal brief lists it after the set with a scat sheet per song (W84).
- Each song has its own transpose, capo, note and tempo. Click its BPM to override the selected version for this slot. Clear the number to follow the chart. A dash means unknown.
- A personal tempo survives rotation and pauses. The next slot starts fresh, even on a repeat. Open the saved song itself for *Als liedtempo bewaren*. Review the song, version and old and new values. A disconnected save offers review on return.
- *Klik bij de opname* follows a playable audio source. Tap to align, mark beat one for accents, then adjust the offset. After a cut, tap again. The click leaves speed and lyric cues alone.
- *Gespeeld* keeps a shared band note per performance and a transition to the following song (the energy field was removed, 20 Dec 2026). Check that transition when changing the order.
- Play: stage through the whole set; print the bundle; make it available offline.
- Flow hints between consecutive songs (a break resets them): *Omstemmen*
  (different `Tuning:`), capo change (the gig capo counts), tempo jump of
  40 BPM or more. *Vul aan tot N min* suggests Klaar songs with a `Duur:` that
  are not on the set, longest-unplayed first (`app/sethints.ts`).
- **Gespeeld** (also on a planner event): a review of what was played, not a
  form to confirm. On a planner event it fills itself from that night's shared
  or published recordings (DESIGN §9): the tagged songs in recorded order, each
  with a play button for its take ("Alles afspelen" plays the night), titled
  unlinked segments as a *los nummer*, and the setlist's songs that were not
  played greyed as *niet gespeeld* (+ to add one). Date, place, kind and
  setlist come from the event. A status line says *Uit de opname* (follows the
  recording as it is tagged) or *Aangepast* with *Terug naar opname*. Removing,
  adding or reordering saves at once and makes it *Aangepast*. The add field
  searches band songs and offers "‘titel’ toevoegen (los nummer)"; a los nummer
  has *Maak er een liedje van* (a band song, status uitzoeken). *Uit het
  logboek* takes the night out. From a setlist (or by hand in Statistiek) it
  starts as a small form (date, place, kind, the set's songs) saved with
  *Vastleggen*. No toegift. Saved as a frozen snapshot (title, key, head
  revision id, gig transpose/capo, setlist name), so later edits never rewrite
  history. `/api/played`; logic in `app/playlog.ts`, UI in `app/played.ts`.

**Statistiek** (`/band/statistiek`, from Band; no rail item; the Agenda header button went in U80)
- Akkoord-jaar card with the mascot (gigs, rehearsals, songs, places, most
  played) and three quiet milestones (eerste optreden, 10 optredens, 50 liedjes).
- Gigs per month (inline SVG, one hue, labeled axes, tooltip per bar, table
  view), most / least played (a los nummer counts by its title), never played live, average set (songs, minutes
  when every song has a `Duur:`), keys and chords across the repertoire, and
  the log itself (aanpassen, two-click verwijderen).
- A song's *Meer* panel shows "N× gespeeld" (live vs repetitie), the last time
  and every occurrence; the Liedjes list has a *Lang niet gespeeld* filter
  (Klaar and never played, or not played for 3 months; oldest first).

**Mijn agenda** (`/ik/agenda`, Ik → Mijn agenda) brings together band events over
the next three months, confirmed Scene attendance and selected substitute jobs,
grouped by week (*Deze week*, *Volgende week*, *Week van …*, with how many clash
that week). From 1100 px wide, *Week per band* shows each week as a lane per band
over seven days, clashes outlined.
At the top, *Nog jouw antwoord* lists open day parts across your bands for the
next 30 days, including today. The first four show immediately. Open a row to
answer *Kom je?* in that band. After saving, *Volgende* names the next band
and day part, including another band on the same evening. The last answer
links back to *Mijn agenda*. Starting in a band's own agenda keeps *Volgende*
in that band.
*Afwezig* (M27) sits under the explanation: *Van*, *Tot en met* and *Toevoegen*, the
periods as a list with a remove button each, and with two or more bands *Telt in* with one
box per band (on by default). A period counts as *kan niet* in every ticked band and for
invalwerk; a band sees only *afwezig*. In that band's day sheet the person's own line reads
*Je bent afwezig (Mijn agenda)* with *Telt hier niet*; another member sees *afwezig* in the
person's row. Meerdere dagen with *Kan niet* points here.
Open the source to act. A band link retains the event and switches to that band
with the viewer's own access level. The calendar marks clashes by day part,
excludes cancellations from clashes and shows how bookings affect availability.
*In je eigen agenda* (a fold above the list) makes one secret `.ics` link for all
the person's bands, shown once with *Kopiëren* and *Openen in agenda-app* (webcal); *Nieuwe
link maken* (two taps) stops the old one and *Intrekken* (two taps) stops it. Each band is
in it as the person's tier there allows (aanhang: confirmed gigs only; proposals never), plus
the scene events they go to and the invalbeurten they accepted. Aanhang see only confirmed
gigs in the list too.

**Band page** (`/scene/bands/{id}`): another band's name (and city, style,
about when it is in the directory), why you see it ("iemand van jullie speelt ook
in …"), and *Ruimte vragen*, the pending request, accept/decline, or the
link to the shared space.

**Agenda** (`/planner`, `/planner/YYYY-MM`; *Maand*). Called *Planner* until 20 Dec 2026: the band leader decided it is *Agenda* on every screen (the phone tab since U85, the desktop rail, page titles, presence, texts). The routes stay `/planner` (Maand) and `/agenda` (Komend), so old links keep working; the desktop rail item is lit on both.
- Shared month agenda with the list beside it (G24, §4ay *Maand and the
  list*) instead of polls. Every day has two parts, *middag* and
  *avond*. Each member answers per part: *kan / misschien / kan niet* or nothing
  yet, in the list's rows or the day sheet, as a labelled choice with
  *Ongedaan maken*, or from 701 px with one click on the part in the month,
  which flips it (kan, misschien, kan niet, open; right-click steps back),
  also with *Ongedaan maken* (S74, as before G23). The date and the space
  around the parts open the day; on a phone the whole day does. Right-click on
  the selected day or Esc closes it. Arrow keys move between parts (left and
  right a day, up and down a part, on to the next week), space or Enter flips
  the focused part; Tab reaches the date, whose Enter opens the day. A part stays
  quiet until someone answers: no "0/7" and no faces. On a desk a cell shows
  the faces of who can and, grey with a red ×, who cannot (up to five, "+n"
  beyond; the count and names stay in the aria-label); on a phone a bar per
  part and "4/5" under the day. "Kan niet" is not the same as no
  answer, so you know whom to chase. Answers belong to the member (all their
  devices), not to a session.
- **Roles and quorum.** Members set the roles they play (zang, gitaar, bas,
  drums, toetsen or their own) in *Mijn profiel*; the planner shows them
  read-only with "aanpassen in profiel". The band marks roles as *vereist*. A part is
  green when each required role is a usual role of someone who can; otherwise it is
  shaded by how many can ("3/5 + 1?", misschien counts half). Without required
  roles (*Compleet*, K24): green when every lid can or has a stand-in, one for
  one: an invaller who can, or a substitute found through Invaller zoeken, who
  plays what the lid plays (another lid never stands in). The question is the
  leader's on a weekday: is Friday complete? An invaller is waited for only on
  a date the band asked them for (a leerlijst for that event, that evening's
  Bezetting, or an event they planned): then the date stays open until they
  answer and Herinner reaches them; otherwise their silence counts for
  nothing, while a "kan" they give still covers. Logic lives in
  `web/src/app/quorum.ts`, the asks in `internal/store/asked.go`.
- **Day inspector** (tap the date, also straight from another open day): whole-day
  answer, per part *Wie komt er?* (who answered what; only answers someone
  gave, with who has not answered as one row of faces), which
  required roles are missing (and which a "misschien" would cover), and
  events: *Repetitie* or *Optreden* with optional start time, place, note and
  setlist. The attendance list comes before the line-up. An event link
  keeps the selected event first with that part's answers above its slots.
  The required roles show as slots, on each event and on a part
  without one: per role the face, mark and word of the best answer among
  those who play it; a slot nobody can fill is dashed and, where asking is
  allowed, has its own *Invaller zoeken* with that role picked (U59). On the
  event card *Afspraak openen* (the appointment's page, §4ar; it replaced
  *Sessie openen*) and *Taken* stay in view; Bewerken, Draaiboek,
  Overleg, Zichtbaarheid and Verwijderen sit under *Meer*. Below the slots the
  card says how many have not answered, with their faces and *Herinner*, for
  whoever may edit the event (a lid, or the invaller who planned it); once a
  day per day part; each person who has not answered gets one ordinary
  notice. On a phone *Wijzigingen sinds je vorige bezoek* folds to one line
  ("9 wijzigingen · Gezien"), so the grid starts above the fold (the folded
  *Rollen en beschikbaarheid* line is gone since G24: roles live in Mijn
  profiel and Band → Leden → *Wie speelt wat*). Unfolded, the
  list has one row per day part ("do 24 dec, avond: Noor kan, Finn kan
  niet"), four on a phone and eight at a desk; an event card's recent
  changes show the latest two on a phone (U51).
- **First visit and a quiet header** (U80). The change list starts on the
  second visit: a first visit has no "since your last visit", so it shows
  neither the list nor highlighted cells. Above the grid: the month, its
  arrows and *Vandaag*, and *Filter* beside *Delen* and *Meerdere dagen*
  (G24). What still asks for my answer is an outlined row in the list
  (*Kom je?* or *Jouw antwoord ontbreekt nog*). *Statistiek* lives in Band and
  the agenda subscription in Ik → Mijn agenda; the band-wide agenda link sits
  under *Uitleg*. Grid hints name right-click only with a mouse; on touch
  they say "tik nog eens".
- **Decide first** (U51). For whoever may move it (a lid, or the invaller
  who planned it), each *Voorstel* or *Optie* of the day opens the day
  inspector as a decision: what and when, the answers in words ("4 kunnen ·
  1 misschien · 1 open", and the missing roles) and the moves with
  *Bevestigen* first. The event card below keeps its details without a
  second set of moves. On a phone *Bevestigen* is on screen when the day
  opens.
- **One way to propose a date** (M26; band leader, 25 Dec 2026: "Voorstel
  wordt prikken"). A lid planning a date picks *Prikken*, *Optie* or
  *Bevestigd* (default). *Prikken* makes no agenda entry: it is *Datum
  prikken* holding that one date (with its day part, start and place; the
  form hides the setlist, note and *Elke week* a round does not keep), and
  opens the round's share step on the group link. Who already answered that
  evening is in the round at once (a round reads the day part's answers);
  *Kiezen* on the round card plans it as optie or bevestigd. *Optie* stays
  for holding a venue. An invaller or coach still proposes a *Voorstel* (a
  round is the band's), and a studio day keeps it too. A lid's voorstel to
  come offers *Datum prikken* beside *Bevestigen* (and in the phone sheet's
  status group); a voorstel that already has a setlist, note, conversation
  or line-up stays one. Once per server, every bare voorstel to come that a
  lid made becomes a one-date round. The two share buttons say what they ask:
  the planner head's *Datum prikken* (several dates to the group app) and a
  date's *Vraag wie komt* (that date with *Kom je?* or *Kun je?*, on its card,
  in the phone sheet and on the afspraak page; a past or cancelled date keeps
  *Delen*).
- **Event states.** An invaller planning an event picks *Voorstel*, *Optie* or *Bevestigd*
  (default). The event card shows the state as a chip and offers the moves from
  it: voorstel → *Optie nemen* / *Bevestigen* / *Schrappen*; optie →
  *Bevestigen* / *Optie loslaten* (back to voorstel; its tip says the set, notes
  and line-up stay) / *Schrappen*; bevestigd → *Terug naar optie* / *Schrappen*;
  geschrapt → *Terughalen* (as voorstel, with everything that hung off it). These
  two keep the voorstel state on purpose: a one-date Datum prikken would drop the
  gig's set, notes and line-up (M26, worded in M54).
  Schrappen asks once more. Visuals, in the grid, the card, the legend and Mijn
  agenda: voorstel dashed and open, optie hatched, bevestigd solid, geschrapt
  grey and struck through (it stays visible). The calendar feed leaves out
  proposals and marks an optie *TENTATIVE* and a cancelled event *CANCELLED*.
- **The gig sheet per tier** (U49). The event card puts the gig pack first:
  the state and kind with start and place, the draaiboek times and address,
  the setlist, *Leren voor dit optreden · 2 te gaan* (or *deze repetitie*;
  *alles geleerd* once ticked) when the person's own leerlijst was made for
  this event or holds songs of its setlist, linking to *Mijn leerlijst* on
  Oefenen, *Spullen* for a rehearsal, then the note. The state moves,
  *Bewerken* and *Verwijderen* show for a lid, and for an invaller only on an
  event they planned themselves (`store.MayManageEvent`); *Zichtbaarheid*
  (and the scene page's settings form) and *Invaller zoeken* only for a lid.
  The server refuses each of them in the same cases (`tiers.go` lidOnly,
  `invalMay`, the planner handlers). The same goes for the band's setup: an
  invaller sees the *Vereist* roles under *Rollen en beschikbaarheid* as plain chips
  ("een lid stelt dit in"), not as switches, and no *Link voor deze band*
  under the legend; Band → Instellingen shows the Bandnaam without
  *Wijzigen*. An invaller may still plan or propose
  an event; it starts with the band's visibility. They keep *Sessie
  openen*, *Draaiboek*, *Taken*, *Overleg*, the Aanmeldingen and their own
  answer.
- **Automatic answers from your other bands** (docs/BANDS.md §13). An optie or a
  rehearsal in another band of yours makes you *misschien* here; a confirmed gig
  makes you *kan niet*. Your cell's icon gets a dashed ring; in *Wie komt er?*
  your name carries *automatisch · Bezet (optie)*: the other band sees only
  that you are busy, not where (band leader's decision, 20 Dec 2026). Per
  band you may let your other bands see its name (Ik → Instellingen → Contact en blokkeren
  → *Bezet bij je andere bands*, off by default); then it reads *automatisch ·
  Bezet bij De Wolven (optie)*, the band name linking to that band's page
  (`/scene/bands/{id}`), where *Ruimte vragen* is one click. Your own day
  panel says *Automatisch ingevuld: Bezet bij …* (you always see your own
  bands) and links to that setting;
  choosing an answer overrides it (*zelf · ondanks bezet bij …*), and
  *Automatisch terugzetten* clears your answer again. Releasing or cancelling
  the booking lifts the automatic answer by itself; open planners of the other
  band reload at once.
- **Agenda:** a secret `.ics` subscription URL per band (`/cal/<token>.ics`, only
  the hash is stored; a new link or "intrekken" stops the old one). Events only,
  never song text. With a start time an event lasts 3 h; without, it is all-day.
- **What changed.** Answer and event changes are logged (latest answer per
  member/day part). Opening the planner records the visit; what others changed
  since the previous visit is ringed in the grid and listed on top
  ("Wijzigingen sinds je vorige bezoek", dismiss with *Gezien*); changes by others
  in the last 3 days get a dot. The rail shows a badge with the unseen count.
- **Stale answers** (band leader, 25 Dec 2026: only standing answers age). An
  answer someone gave for a date never ages, whatever its age: it keeps counting,
  and the regelaar only sees how old it is ("7 weken geleden gegeven" in the
  inspector). A standing weekly answer that a rehearsal took over and nobody
  re-confirmed for 6 weeks is stale: hatched in the grid, "vast, al 2 maanden niet
  bevestigd" in the inspector, and its "kan" counts as "misschien" for the quorum.
  It is asked again, never by push or mail (the passive member's bridge is the
  group app): the regelaar's line on Vandaag names whose standing answer is old
  and offers *Opnieuw vragen*, which shares the date's group link; that link and a
  round's group and personal links show the old answer as a question ("vast
  antwoord was kan, 7 weken geleden: klopt het nog?") with no answer lit, so one
  tap counts again. *Alles klopt nog* (*Beschikbaarheid bevestigen*) is always in
  the planner header, with when you last did it, and renews the standing answers
  themselves; the stale banner adds *Alleen deze maand*, and the inspector *Klopt
  nog* per part. All bump `confirmed_at` only, so it is not shown to others as a
  change.
- **Duplicates:** joining under an existing name first asks "Ben jij Anna?" (log
  in via the other device) but allows continuing; Ik → Account shows a hint for equal
  names and *Mijn accounts samenvoegen*. Generate a five-minute transfer code
  on the duplicate account, then enter it on the account you want to keep.
  The duplicate's devices are signed out. Roles and contributions move over.
  The surviving member's availability wins where both answered; the photo moves
  over if the surviving member has none.

**Grepen**
- Today's explorer (root → quality → grip), editor, embellishments.
- "Toevoegen aan…" targets: a song (optionally a section), or a loose collection
  (today's "sets" become *collecties*: a grepenset not tied to a song).
- **Collecties are personal by default** (Dec 2026, PRACTICE.md §4): only you
  see a new one ("· van mij"); *Deel met de band* gives it to the band (one
  way). Device-only ones (signed out) offer *Bewaren in mijn account*.
  The collection shows its grips in order. *Oefenen* opens the trainer on
  that order as a reeks.
- **Gebruik in liedje** (PRACTICE.md §9 B and C). *Waar zit deze reeks?*
  (Grepen, and the trainer on a collectie) lists every song section where the
  collectie's order sits (as a loop): *precies*, *verschoven, +2 halve tonen*
  or *3 van 4*, each with a preview (the grips that will be written, a
  differing chord struck through, an open grip that can't move dashed).
  *Gebruik deze grepen in Refrein* writes section picks for the matched
  chords only, rev-checked; a conflict writes nothing and says so; the card
  then offers *Ongedaan maken*. The song's section menu has *Grepen uit
  collectie…* (the same, for that section). *Nieuw liedje* makes a song of
  chord-only lines (title, section, bars per chord, beats per bar, a live
  preview) with the grips as that section's picks; in the editor *+ Sectie →
  Uit collectie…* inserts such a section through the text.

**Band** — the band as a whole (Dec 2026).
Since U40d (§4ad): *Overzicht* first, a *Bandpagina* tab for everything
others see, Leden starting with *Wacht op jullie*, and Instellingen in
groups with *Ingrijpend* last. U40e turns Overzicht into tiles; until then it
holds *Statistiek*, the gallery and the Kroniek.
- Header on every tab: logo or photo (same upload pipeline and limits as
  avatars; without one, the band's initials on a colour), name, short bio,
  member count. A hidden `data-slot="directory"` takes city, style and
  "vindbaar in de bandgids" from the directory branch.
- **Overzicht** (`/band`): *Statistiek*, the members gallery and the Kroniek.
- **Bandpagina** (`/band/bandpagina`): a state line ("Openbaar op /p/… ·
  Bekijken · Link kopiëren", or "Alleen voor ingelogde bands op deze
  server"), jump buttons, then *Berichten van de band*. Members read and write posts in
  place. New posts start at *Aanhang*. The Scene card links here to write.
  *Releases* (lid) follows, then *Bandprofiel*, *Op de bandpagina* (§4ad) and
  *Gevonden worden* (bandgids, Repertoire-overlap, Boekbaar). *Over de
  band* has *Bewerken* (logo, bio; any member; the logo row
  has *Logo of foto kiezen*, *Foto maken* with the back camera
  (`capture="environment"`) or the webcam window titled *Bandfoto maken*, not
  mirrored, and *Weghalen*; a new logo shows in the form at once, the bio
  being typed stays).
  The members gallery on Overzicht: avatar, name, roles, a green dot when they have
  Akkoord open (presence), *nieuw* for the first 14 days. Click a card for the
  member's card in the inspector.
- **Leden** (`/band/leden`): a row of jump buttons (*Wacht op jullie*, *Leden*,
  *Links en zoeken*, *Bezetting*, *Afspraken*, *Leerlijst*), then *Wacht op jullie*
  (omitted when empty): departures, In memoriam asks, pending requests (compare the four digits, then
  *Toelaten*; the request names the tier and says *Gevraagd …* · *wacht tot iemand beslist*: a join
  request has no end, J38; after a day each lid gets one reminder in the bell,
  "Bo wacht sinds vrijdag 18 december op een antwoord om erbij te komen"), *Net binnen* (who a personal
  invite let in, DESIGN §6.1: "Vera V is binnen als invaller", the link's name and maker, *Toch weigeren kan
  tot …* and *Toch weigeren*, which removes them; for 24 hours, then the row goes by itself), *Wacht op goedkeuring* (a tier that
  needs a second lid: *Goedkeuren* / *Afwijzen*, or *Intrekken* for who asked),
  the member list (U81): each row is one tap target with the face, name,
  roles, online state and the tier as a word ("→ invaller?" while a raise
  waits, an invaller's end date); the row opens the member's card, which
  holds every action on that member: *Soort lid* (Lid / Invaller / Coach / Aanhang,
  for lids; *Coach* is an invaller who reads and comments, DESIGN §10.2 *Coach*), *Einddatum* for an invaller, *… vertrekt*, *Leerlijst maken*,
  *In memoriam*, *Lid terugkoppelen* and *Uit de band halen*. Every lid gets
  the same card; nothing is hidden per person, the controls only moved off
  the row. Long press or right click gives the same actions as a menu, *Uitnodigen als* (Lid /
  Invaller / Coach / Aanhang, each with one line of what it means) and
  *Uitnodigingslink* under *Uitnodigen en zoeken* (the new link offers *Delen*, the share sheet with one
  ready line naming the band, a personal link greeting its person; *QR-code tonen* for the rehearsal room;
  and *Link kopiëren*, as a date's Delen does; A2 FT-3), with *Actieve links*
  (revoke), *Iemand zoeken* and one line "Wie laat iemand toe: … · Wijzigen"
  to Instellingen → Toegang; remove (in the card, two taps, lids only). After the members and
  *Links en zoeken* come *Wie speelt wat* (J96) and, for lids, *Vaste crew* (K80), whose line
  speaks to the lid ("Een vaste crew ziet jullie optredens…"): a lid opens Leden to see or
  invite people, so on a phone the members come before the line-up and the crew (persona
  audit, 23 Dec 2026). The tab shows the number of open requests and approvals. See §4i.
- **Instellingen** (`/band/instellingen`): the row pattern of Ik → Instellingen
  in five groups: *Band* (the name), *Toegang* (lid), *Plan en gebruik* (lid,
  the pane behind a row "Basis · 3,2 GB van 20 GB · Wijzigen"), *Je gegevens*
  (lid, *Exporteren*) and *Ingrijpend* (rusten, then opheffen). No jump list
  on a wide screen; on a phone the groups are a list, each its own page.
  Toegang holds **Nieuwe leden en invallers**, two radio cards (each with one line):
  *Wie uitnodigt, beslist* (default: one lid is enough) and *Een tweede lid
  keurt goed* (protects against one hijacked account letting someone in;
  switching back needs a second lid). Choosing the second is immediate;
  choosing the first asks the other lids: a card under the choice shows
  the open request (*Intrekken* for the asker, *Goedkeuren* / *Afwijzen* for
  another lid; its notice opens this page). Leden's invite text follows the
  setting. *Code of link invoeren* lives in the band chip and on the
  signed-out Band page.
- Right click (long press) on a member card or row: *Profiel bekijken*,
  *Naam kopiëren*; for yourself *Mijn profiel en rollen bewerken*; for others
  the tier (*Maak invaller* and so on) and *Uit de band halen…* (confirmed
  in the member's card). Roles are only set by
  the member themself. A lid also gets *Lid terugkoppelen…* (DESIGN §6.3): a
  dialog says what moves (only this band's place) and what needs to happen
  (a second lid, the code, 72 hours). Open reclaims, their code and the audit
  trail (*Eerder*) show under Leden → *Terugkoppelen*, for lids. On an active link: *Kenmerk kopiëren* (the link itself
  exists only when it is made) and *Intrekken*.
- Signed out: a skeleton under the Inloggen dialog (§3), like every band
  page.

**Ik → Profiel** (`/ik`). Moves to Ik → Instellingen → *Jij in {band}*
(`/ik/profiel`) with U40c (§4ad).
- Name, photo and roles; only your own. A photo is center-cropped and scaled to
  256×256 in the browser before upload (WebP, else JPEG).
- **Foto maken** sits next to *Foto kiezen* (Dec 2026, `web/src/app/camera.ts`). On a
  phone or iPad (`pointer: coarse`) it opens the camera app through a hidden
  file input with `capture="user"` (front camera). On a laptop or desktop it
  opens a small dialog: the webcam (`getUserMedia`) in a square frame, mirrored
  like a selfie, *Foto maken*, then *Opnieuw* / *Gebruiken*. The frame is the
  square the crop keeps and goes through the same shrink and upload as a
  picked file. Without a camera or permission the dialog says so in one line
  ("Geen toegang tot de camera…", "Geen camera gevonden…") and offers *Foto
  kiezen*. The camera stops whenever the dialog closes (Gebruiken, Annuleren,
  Esc, a click outside). Nothing leaves the browser except the upload that
  already existed.
- The Muzikantkaart has no picture of its own: its *Foto tonen* hint links to
  Mijn profiel (*Foto kiezen of maken*). Without a photo,
  everyone gets 1–2 initials on a colour derived from their member id
  (`web/src/app/avatar.ts`, `avatar(member, size)`), used wherever members
  appear: top bar, presence dots, band list, planner, ink layers. The
  planner's "aanpassen in profiel" opens this page.

**Ik → Instellingen** (`/ik/instellingen`). Regrouped by U40a (§4ad, built
18 Dec 2026) and split into four tabs by P0-30 (22 Dec 2026): *Dit
apparaat*, *Ik als muzikant*, *Account en veiligheid*, *Ingrijpend*, each a
few groups with a jump list and one filter over all, one row pattern
(`settingsui.ts`). Until U40c moves the profile editor in, the rows of
*Jij in {band}* show name, photo and roles and their *Wijzigen* opens
Profiel. Meldingen instellen links to the device list in Apparaten.
- Grepen, Blad, Akkoorden, Podium en app (what Band → Weergave was), each
  screen-dependent one with *Alleen op dit apparaat*; one line, on *Dit apparaat*
  and *Ik als muzikant* only, says whether the settings are in the account (and
  so on the other devices, except a row tagged *dit apparaat*) or still waiting
  for a connection. *Thema* and *Hand* show their choice as the row's one
  control, without *Wijzigen*. The *Pen* rows (and the iPadOS line) appear once
  a pen touched this device, or when one of them was changed (persona audit,
  23 Dec 2026). The phone bar's slot row reads *Oefenen of Scene in de
  telefoonbalk*. *Dit
  apparaat*: Offline bewaren, standard panel widths.
- *Meldingen op dit apparaat* (DESIGN §10.8), above *Dit apparaat*: one
  switch, *Meldingen van je browser*, off by default and only for this
  browser; turning it on asks the browser's permission (only then). Under
  it one line: with push available, "Ook als Akkoord dicht is: de melding
  gaat dan versleuteld via de pushdienst van je browsermaker (Google,
  Mozilla of Apple), die ziet dat er iets binnenkomt maar niet wat."; push
  off on the server, *Uitgezet door de beheerder* (only while Akkoord is
  open); no Push API (iPhone outside the Home Screen), that it works while
  Akkoord is open and to add it to the Home Screen; blocked, how to allow
  it. When on, four kinds with a hint each (*Vermeldingen en directe
  berichten*, *Invalverzoeken en beschikbaarheidsvragen*, *Optreden of
  repetitie verplaatst of afgelast*, *Wie betaalde wat*) and "Nooit:
  momentkaarten, weekoverzichten of reclame." A tapped notification opens
  the path in an open Akkoord tab (another band: that band) or a new one.
- Ik → Instellingen → Apparaten lists each session with its sign-in,
  last use, push provider and enabled kinds. *Push uitzetten* stops delivery
  without signing the device out. *Uitloggen* revokes the session too.
- *Meldingen instellen → Rust en weekoverzicht* sets the account's quiet hours.
  Choose Band, Scene and Pleinen independently, then open the week under
  Ik or receive it on Monday at a confirmed address. Untick all to stop.

**Ik → Account** (`/ik/account`). Becomes the *Account*, *Apparaten*,
*Je gegevens en hulp* and *Ingrijpend* groups of Instellingen with U40a
(§4ad). The URL stays.
- *Herstelcode*: a one-use recovery phrase with copy, download and print
  controls. Confirm after saving. *Mijn accounts samenvoegen* joins duplicates.
  Signed out, *Account herstellen* stays available here.
- *Ik → Instellingen → Apparaten* (pairing row `/ik/instellingen#pair`)
  lists the devices and lets you sign one out. *Op ander apparaat inloggen*
  makes a five-minute login code. *Apparaat koppelen* takes the code shown
  on the other device. Both the avatar menu and *Uitloggen op dit apparaat*
  return to the public homepage after a successful sign-out.
- *Inloggen zonder dit apparaat* (DESIGN §6.3): *Passkeys* (named after the
  device, added and last-used dates, *Passkey toevoegen*, *Verwijderen*) and
  *Gebruikersnaam en wachtwoord* (set, change, remove; the no-reset line).
  Changes ask *Bevestig dat jij het bent* (passkey, current password or the
  recovery phrase) unless the device signed in within 10 minutes. Below:
  *Meldingen over je account* (30 days).

## 4i. Tiers: Lid, Invaller, Aanhang (built Dec 2026)

The model and its server rules are in DESIGN §10.2. In the app:

- **Pills.** Invallers and aanhang carry a small pill (*Invaller*, *Aanhang*)
  in the gallery, the member card and Leden; a lid has none.
- **Inviting.** Band → Leden → the first row *Uitnodigen* (U66; open while
  the band has one member) → *Uitnodigen als*: Lid, Invaller, Coach or Aanhang
  with a one-line explanation each (a coach may get a last day, like an invaller), then *Voor wie?* (a name, optional) and
  *Link maken*. With a name the link is personal (DESIGN §6.1): single use,
  the person is in at once and the lids may refuse for 24 hours; without one
  it is a link for several people with the number check. The link's message
  says what it grants, for whom, and whether a second lid must approve. Only
  lids see this.
- **Approvals.** The other lids get a bell notice ("Vera wil erbij als
  invaller: keur je het goed?") and a count on Band; the notice opens Leden.
  Whoever waits sees a *Wacht op goedkeuring* page (with only Ik in the rail)
  that opens by itself once approved.
- **Changing.** A lid picks a tier on the member's row or from the right-click
  menu (*Maak invaller*…). Lowering is immediate; raising shows "wacht op
  akkoord" until another lid approves. An open page of the member reloads
  into its new shape (live, or when the tab is shown again).
- **Invaller.** The full app; "Alleen leden" channels and band management
  (inviting, links, settings) are not shown.
- **Aanhang.** A slim rail: Overleg (the Aanhang channel; no new channels,
  no cards), Scene (the scene agenda and its event pages only: no tabs, no
  prikbord or directories, which the server keeps for lids and invallers),
  **Agenda** (`/agenda`: upcoming and past gigs with the setlist's
  song titles; no count since U85, as nothing there needs a fan), Opnames (only takes marked *Voor
  aanhang*; no uploading, no Mijn bronnen) and Ik (no roles, no offline
  download). Any other link (a song, setlist, the planner) lands on Overleg
  or Agenda, never on an error page.
- **Voor aanhang.** On a band take, its uploader or a lid toggles *Voor
  aanhang*; a badge shows it on the take for members.

## 4i2. Stil geworden: a bandmate who drifts away (built Dec 2026)

The model and its rules are in DESIGN §10.2f.

**Who and when.** The passive member (R3) stopped answering dates weeks ago
and no longer opens Akkoord; nobody said anything, and the band will notice
only when it becomes a row. The founder or another lid (R1) is on a phone
between other things, one hand free, and opens the bell for something else.
The member must never feel watched or accused, and the band must not have
to keep anything up to date for this to work.

**Places that already answer it.** The member's card in Band → Leden holds
every action on a person (*Bericht*, *Soort lid*, an invaller's
*Einddatum*); the bell is where a lid hears that something waits. No new
screen, list or badge: the notice points at the card.

**The journey** (`leider-stil`, 3 taps at 390 and at 1440):

1. Six weeks after Ruben last answered or opened anything in the band, the
   other lids who use the band get one notice in the bell: "**Ruben is stil
   geworden**: niets beantwoord of geopend sinds 3 november. Vraag hoe het
   gaat." No push, no mail, no count anywhere.
2. The notice opens Ruben's card in Leden with a *Stil geworden* box: the
   same sentence with the date, "Alleen de leden zien dit, één keer. Ruben
   krijgt er niets van te zien en er verandert niets vanzelf.", and three
   buttons: **Vraag hoe het gaat** (a Bericht with Ruben, focused first),
   **Invaller maken** (for an invaller: *Aanhang maken*) and **Einddatum
   geven** (an invaller's last day; a lid becomes invaller first).
3. Nothing else changes. When Ruben answers a date (also by the link in a
   mail, or a bandmate fills it in for him) or opens the band, the notice
   leaves every bell by itself. Six quiet weeks later the band hears once
   more.

The six weeks count only while the band uses Akkoord. After a summer break
or any stretch where nobody opened the band, the clock starts again when
someone opens it, so coming back from a pause never fills the bell. Ruben's
own data download names the days such a notice went out about him, never
who got it.

**States.** Before six weeks: nothing. The notice: once per quiet spell, per
lid. The card from the notice: the box; the same card opened any other way:
no box. After an action: the tier or the end date shows on the card as
usual; the box stays until the card closes. When the member is back, gone,
In memoriam, aanhang or an invaller past the end date: no notice. Back from
a whole-band pause: no notice until six weeks of use. The member never sees
any of it on any screen; only their own data download lists the days.

## 4m. The band page, the public band page and the Muzikantkaart (built Dec 2026)

The rules are in DESIGN §6.5. In the app:

- **Band → Bandpagina**. *Bandprofiel* edits the bio, region, genres and guide-only town. The guide and Boekbaar show the relevant facts and link back to this editor. Each has a separate switch. The public page has its own switch and per-block choices. There are five link fields. *Bewaren*; a link on the wrong service is refused with a toast. The band header shows region, genres and the links. Invallers see it read-only.
- **Optredens op de bandpagina**. Each upcoming confirmed gig has *Laten weten*. The audience chosen there also controls the public calendar.
- **Takes op de bandpagina**: only the takes that are on the page, one line each: name (and subtitle), date, a segmented choice *Alleen ingelogde bands* / *Openbaar*, and a × (*Van de bandpagina halen*, immediate; a public link stops working). Empty: one sentence and the button. **Take kiezen…** opens a small dialog with a search field over the band's published takes (name, song, subtitle or date such as "december"), newest first, 20 at a time; a take already on the page is greyed with *Staat erop*; picking one puts it on for signed-in bands and closes the dialog. *Openbaar* (here or from the take's menu) opens a dialog: what it means (anyone with the link, no account), *Gezongen woorden zijn te horen*, the checkbox *Eigen werk / we mogen dit delen* and *Openbaar maken*; nothing happens without the checkbox.
- **From the take itself** (Opnames, a published take, lid only): the ⋯ menu has *Op de bandpagina zetten*, or, when it is on, *Openbaar op de bandpagina…* and *Van de bandpagina halen*; the take's heading shows a badge *Op de bandpagina* / *Openbaar op de bandpagina*.
- **Openbaar**: *Openbare bandpagina* (off by default; a line says why when the server or the plan does not allow it). On: the address (opens in a new tab) and what is on it (Over de band, Logo, Links, Optredens, Takes, *Vindbaar voor zoekmachines*).
- **Mijn naam op de openbare pagina**: every member's own checkbox.
- **Another band's card** (`/scene/bands/{id}`): logo, badges, region and genres, the bio, links, shared gigs and pinned takes with a player.
- **The public page** `/p/{slug}` looks like a record sleeve with the public logo or the band's initials. Jump links appear only when there is music or a date to visit. The newest public take leads the listening area. Visitors can download the public gig calendar, browse opted-in names, open the Uitagenda when available and learn what Aanhang means. Admission is by private invitation. There is no public invitation form. A page that is off says *Deze bandpagina bestaat niet (meer).*
- In the editor, *Bandpagina bekijken* opens the live page. *Link kopiëren* copies only its public URL. Publication switches save separately from the profile draft.
- **Perskit** (E98, C29): at the end of Bandpagina, a switch (off by default) for `/p/{slug}/perskit`, six parts and a contact line. Switching it on ticks the parts the band page already shows publicly and that have content (Stukje, band photo and logo, public releases, public replays; S43), so the kit is not empty and nothing new becomes public; *Podiumplan* and *Contact* wait for a tick. A band that chose its parts before keeps its choice. Below the parts, *Clip* (W75): *Waaruit* lists the public releases, the takes marked *Openbaar* and the public replays (*Terugkijken*), a video source marked *video* (or *Geen clip*), *Vanaf (m:ss)* the second it starts, *Clip bewaren*; the kit and the public band page then play it as-is from there (M63): audio in the page, a video release or replay as video through *Bekijk de video* on its watch page from that second, a video release also with its sound in the page; no cap. When the source is no longer public, the clip leaves both pages and the block says so.
- **Mijn berichten** lives under the card page's *Eigen werk* tab (P0-30), with *Iets uitbrengen*, *Mijn releases*, going live and the videos. A musician can publish a personal upload to signed-in listeners, optionally announce it, or write a standalone post. Replies start off. Followers open the post or release from the musician’s card. The owner alone sees follower and play totals. The separate public switch enables a page and RSS feed for public posts and original releases. Availability, samples and replies stay signed-in. The photo and search indexing each need a separate opt-in.
- **Ik → Muzikantkaart by moment (P0-30, 22 Dec 2026).** Two tabs over the page, the moments of domain 5: *Gevonden worden* (`#gevonden`, the default: the card with its preview, levels and *Zo klinkt het*, the invallerlijst, *Nummers die ik ken*, my Prikbord posts) and *Eigen werk* (`#eigenwerk`: *Iets uitbrengen*, *Mijn releases*, going live, *Mijn berichten* and the public page, videos). *Gevraagd worden* keeps its own place in Scene → Voor jou; while a band's question waits, one line above the tabs says so and links there. Old anchors land on their moment (`#invallerlijst`, `#mkPublish…` on Gevonden worden; `#mkPosts` on Eigen werk). Before: seven jobs on one long phone page.
- **Ik → Muzikantkaart**: *Mijn Muzikantkaart laten zien* (off by default), naam, instrumenten, regio, genres, *Wanneer kun je* (typed, not from the planner), *Over jou*, and the bands to show (none ticked by default). *Foto tonen* (off by default) shows your picture from the first band on the card. Others see it under Scene → *Muzikanten* (`/scene/muzikanten`): initials, or that picture when *Foto tonen* is on.
## 4n. Scene: the hub agenda, event pages and the open jam (built Dec 2026)

Start with what the musician needs. A departing player leaves a vacancy
the band can turn into a *Gezocht* draft. A saved search brings someone
else back to that call to reply privately. *Spelen* leads to a jam sign-up
and, the next day, a private choice about playing together again. A band
can announce an existing gig from its planner. A question in *Pleinen*
keeps the author in the conversation when someone answers.

- **Where.**
  **Scene** is a rail item after Overleg (a globe; on a phone under *Meer*), `web/src/app/sceneview.ts`.
  Its tabs (`.tabs` with `fitTabs`, like Band and Ik) are *Voor jou* (`/scene`), *Luisteren* (`/scene/luisteren`), *Pleinen*
  (`/scene/pleinen`, the forum, §4o; SC01 moved it out of Overleg; a dot when a joined plein has
  something new), *Prikbord*
  (`/scene/prikbord`, §4v), *Spelen* (`/scene/spelen`, formerly `/scene/agenda`) and *Gids*. The directory groups *Muzikanten* (`/scene/muzikanten`: every Muzikantkaart that is on,
  with *Mijn Muzikantkaart*) and *Bands* (`/scene/bands`: requests, the band directory,
  *Onze vermelding*, blocked bands; another band's card is `/scene/bands/{id}`). Each tab's page
  has its own heading with its actions (*Plaatsen* on the prikbord); a page under a tab (an
  event, a post, *Van mij*, a plein) keeps the tab lit and has a back button. Pleinen, Prikbord
  and Muzikanten are for musicians (band leader's decision, 20 Dec 2026): aanhang open on Luisteren
  with Spelen alongside until their Muzikantkaart is on. Then they get Voor jou, Luisteren, Pleinen, Prikbord, Spelen and
  Gids (Muzikanten). A former member or someone in no band gets Voor jou, Luisteren, Spelen, Prikbord and Muzikanten, and Pleinen
  with the card on. The rule is account-wide (the Scene is the account's): lid or invaller in any band, or the card on, is a musician from every band tab. The server enforces it (`store.Musician`, `musicianRoutes`, `store.PleinReader`). The band directory stays for lids and invallers. The old routes
  (`/overleg/scene…`, `/overleg/prikbord…`, `/overleg/banden`, `/overleg/band/{id}`,
  `/overleg/pleinen`, `/overleg/plein/{id}`) redirect. Overleg keeps the band's channels,
  Onderwerpen and *Andere bands* (spaces and *Nieuwe ruimte*); its inbox still lists the joined
  pleinen, which open in the Scene. The planner's event card
  has a *Scene* button that opens the event page (`/scene/{id}`), where the host band sets it up.
- **Reacties.** Write a message about the whole release or choose *Reageer op* beside the playing time. A marker seeks to that point. The form shows the writer’s name and who can read the message. Visible replies to related channel posts appear in the same discussion and stay with their post. Answers to timed comments inherit the time. The band or musician can hide or restore a message or switch off the discussion. A writer can remove their own message. A report can include nearby messages chosen by the reporter. Reactions stay off the public page, feeds and the band's private recording.
- **Delen.** The artist, title and cover preview sit above one link. *Delen* opens the system share menu where available. *Link kopiëren* copies the public address when there is one. Otherwise, listeners need to sign in and have access. A public release also offers a QR code and an embed code inside the app. A publisher can create and copy a private listening link with one tap, change its limits or revoke it. The default is 14 days and 20 plays, subject to server limits. A video preview includes its audio. Picture requires separate public playback access.
- **Public listening.** The public band page lists players under *Luisteren*. Open the release to seek on the waveform, follow the artist, subscribe to RSS or use *Vraag de band* when the band accepts questions. Visitors can play without signing in. Following in Akkoord requires an account.
- **Recommending music.** On a release or in the listening row menu, *Aanraden* opens a preview naming the band or musician. A current lid can sign for their band. A musician with a visible card can sign as themselves. If both apply the sender chooses. A single optional line accompanies the release. The confirmation explains that the artist sees the name and eligible followers receive a notice. *Aangeraden* opens the same choice to withdraw. The listener sees the note under *Van wie je volgt*. The release page offers *Melden* next to the relevant note. The queue plays a release only once even when several people recommend it.
- **Listening.** Luisteren opens with music from followed bands and musicians. *Alles afspelen* starts the list in Nu speelt, including its Media Session controls and automatic advance. Below it are *Nieuw op deze server* with region, genre and kind filters, *Jouw lijst* (private saves) and, for musicians, *Van jou*. The server checks every release and every audio request against its current audience. No listener or follower counts appear. Voor jou offers up to three recent releases. A musician without a band can select a file on Vandaag with *Iets laten horen*. It stays private until they confirm the release.
- **Listening offline.** A listener can choose *Bewaren voor onderweg* for *Jouw lijst* or one song from its menu. *Onderweg afspelen* starts those songs in saved order, including covers. Copies last up to 30 days on this device. *Van dit apparaat halen* keeps the song on the private list. The next connection also removes copies that lost their audience. *Zuinig afspelen* in Ik → Instellingen → Luisteren applies to audio and video.
- **Listening together.** Select *Inplannen voor later* and *Als première* on a band or musician release. Before publication the owner sees a countdown. A follower’s bell opens the release. *Meeluisteren* joins the current point, and *Vanaf het begin* restarts just that listener. The signed-in room closes when the track ends and ordinary playback stays available.
- **Releasing music.** *Iets uitbrengen* on each Scene tab opens the same picker as Band. A release starts from a take, so neither the song's ⋯ nor the Opnames head has an entry for it (band leader's decisions, 23 Dec 2026, replacing T40's entries there): in Opnames a release starts from a take's *Uitbrengen*. Pick a finished audio file, a take or a video. A take row and the screen after a stream can skip the picker. On a personal channel the middle choice opens the musician's own recordings. A musician without a band can start from Vandaag.
- **Review and schedule.** Check the source, title and song attribution. A file uploads while the form is open. An unknown song needs an explicit original or cover choice. The audience and notice counts are visible above the fold. Public consent includes the proposed public address when the page is off. Scheduling and premières start with the next Friday at 20:00 local time. Under *Meer*, check credits, external links, the note, download and reply settings and whether to announce a scheduled release. The primary action stays visible. Closing an unfinished form saves a draft. Another band member can finish it without inheriting consent.
- **After publishing.** The confirmation names the release, the time or the reached audience and the next actions. Open the release to correct it or withdraw it. *Van jou* remains a shortcut to existing releases. A musician can accept a credit from the bell and later withdraw it. Changing a credited role requires fresh permission. External music services remain plain links.
- **Introducing yourself.** A musician without a band can open Café →
  *Stel je voor* and use the hint in the reply field. Nothing is posted
  until they send it. Personal messages show *Nieuw hier* during the first
  14 days of probation. Their inviter hears about the first one. If the
  musician's first topic still has no answer after one day, the moderators
  of that forum can open the question directly from their bell.
- **De maat van de scene.** On *Voor jou*, two measures run from Monday
  through Sunday, this week and next. A note opens that evening. A gig
  has an accent and an open stage a hollow note. Your own band's shared
  events appear in ink, without an invitation ring. Only upcoming events
  can offer a place for your instrument. The region filter applies to
  both weeks.
- **Spelen.** *Vanavond* shows this evening, *Deze week* starts with the next seven days
  (a day strip on desktop) and keeps later dates under *Later*. *Niveau* remembers whether the player wants
  events explicitly marked *Beginners welkom*, *Gevorderd* or *Alle niveaus*. Tap a selected level
  again to restore all events including gigs. *Delen* copies the signed-in event link.
  *Vaste avonden* lists dates in
  a series. *Volgen* here or on the event follows the recurring jam privately. It never signs
  anyone up. In weeks with a date, the bell opens that night's sign-up with *Ik speel mee*
  (*Ik kom* for audience). Tap *Volgend* on any date to stop. Remember the choice and
  filters for kind, region, genre and instrument. A jam with
  an opening for one of my instruments says *Plek voor …*. Followed bands come first within a
  day. The row shows up to three visible musician names, familiar players first, then *en anderen*.
- **Vaste avond.** *Spelen* → *Vaste avond* (and *Zet een vaste avond op* on an empty week)
  opens one form: who hosts (a lid of a band picks the band or *Ikzelf*; anyone else hosts as
  themselves after probation), date and time, who sees it (the band's audience choice, or the
  scene with venue and town for a person), the jam's instruments and *Herhalen* (2–12 monthly
  dates, the dates previewed). *Vaste avond opzetten* opens the first date with its *Vaste
  avond* line; every date is edited on its own afterwards. The older path, planning the first
  date in the Agenda and choosing Scene, Jam and *Herhalen* on its page, still works.
- **Een avond organiseren.** After probation a named person opens this form in *Spelen*.
  Choose a jam or open rehearsal, level, region, venue and town. Everyone in the Scene can
  see the organizer and report the event. Only the organizer and accepted attendees receive
  the address. The organizer handles sign-ups, changes and cancellation, and may call the
  stand-in list three times in a rolling week. Costs are shared between people. Gigs stay with
  bands. The organizer may tick *Openbaar* in the same form (leader 22 Dec 2026, P0-37): the
  night is then on `/uitagenda` under the organizer's name, never the venue or the address,
  while the organizer is out of probation and not frozen. In the night's live settings
  (*Live-instellingen*) the organizer may also pick a *Mede-host* among who signed up; that
  person sees *Live gaan* on the night's page and may stream it, Openbaar too, but not change
  the settings. *Ik* keeps the personal agenda and balances without a band.
- **Gezocht voor een avond** and **Wil spelen** open from Spelen and from links on the
  Prikbord. A band can place a support or double bill request there or tick *Support gezocht*
  on *Laten weten*. *Wij willen wel* sends a note as the band. Acceptance opens a shared
  space for both bands. Musicians offer to jam or play sessions anonymously, using the
  existing two-sided *Interesse* flow. Mixed availability can appear on both lists.
- **Event page.** Title (kind · band), *Volgen* / *Volgend* (not for the host band), when, the
  address (accepted participants and the host) or the region with "Het adres zie je als je bent
  aangemeld", the text, who sees it. *Wie komt er* shows names by instrument to other
  named participants who are musicians. Fans see no names and appear as *Ook publiek*.
  *Aanmelden*: as "Naam · Band"; *Meespelen* (lid/invaller, jam or open repetitie) or *Publiek*;
  at a jam the instrument (full means *wachtlijst*), house rules and *Zonder naam aanmelden*.
  The organiser always sees the full list. Afterwards the status (*Je bent aangemeld*, *wachtlijst*, *Wacht op de host*) and
  *Afmelden*. Aanhang see *Meespelen* greyed out.
- **Jam, for players and the host.** *Nummers*: the pool with votes, *Bekijken* (the shared
  scat sheet; a shared original of the host opens its words in the inspector), *Stem* (3 each),
  and a suggest row (a song of your own band or a title). *Voorgestelde bezetting*: per song,
  per instrument, who plays. *Opnames van de avond* once the host attaches takes.
- **De avond, for the host** (the jam board, `#scNight`, a confirmed jam): *Avondlijst* opens with
  the balance per instrument ("gitaar 3/2", "drums: niemand" in a bold-edged chip), then *Nu* and
  *Straks* per instrument as large name buttons (18 px, 48 px high, readable in a dark room). Tap a
  name: that instrument's players with "nog niet gespeeld" / "2× gespeeld", *Open laten
  (huisband)*, and *Automatisch* on a place set by hand (dashed edge and a marker); one tap places
  and closes. Every host phone sees the same places; *Nu* stays per phone. Walk-ins (*Binnenlopers*,
  below) are names on it.
- **Meespeelsporen** (TRACKS.md, the jam exception). In a pool song's scat sheet, under its
  bar (`#scJamTracks`): the host ticks which of the band's *Instrumentaal* / *Karaoke* tracks
  of that song to share ("Deel een instrumentaal of karaokespoor met wie meespeelt: alleen
  hier, alleen op de jamdag en de dag erna"); a player gets an audio player per shared track
  ("Gedeeld door de host: alleen voor wie meespeelt, tot een dag na de jam"). Nobody else
  sees it, and it never shows among the night's takes.
- **Organiseren** (lids/invallers of the host band, in that band): when (*Datum*, *Dagdeel*,
  *Begint*: the planner event itself; everyone who answered gets "is verplaatst"), who sees it
  (*Scene* only once confirmed), kind, region (a select from the one list), address, text, places for publiek, places to play (open repetitie),
  instruments with places (jam, "drums:2, gitaar:4"), house rules, *Aanmeldingen goedkeuren*,
  *Tekst delen met deelnemers* (its line: players of other bands then see the real lyrics of the band's songs marked eigen werk on the night; covers stay chords and scat; eigen werk is set on the song) and *Stemmen sluiten* (jam). Below: every answer with
  *Goedkeuren* / *Afmelden*, the pool controls (*In de pool*, remove; a host song marked eigen werk reads *eigen werk van de host*) and the
  night's takes to share. Viewing from another band of yours: *Beheren als <band>*.
- **Openbaar** (DESIGN §7.0.3). A confirmed gig has one audience line linking to *Laten weten*.
  For a jam or open rehearsal, *Organiseren* shows an indented box with a red edge
  under the *Scene* radio, shown while Scene is chosen on a bevestigd event and only when the
  server offers the public agenda: the checkbox *Openbaar* and "Ook zichtbaar voor mensen zonder
  account, op de openbare agenda van deze server. Met soort, band, dag, regio en de tekst; nooit
  het adres of wie er komen." Off by default. A gig already Openbaar on the band page says so.
  When it is on, the event's facts add "ook openbaar, op de uitagenda".
- **The public agenda** `/uitagenda` is a plain server page in the brand colours, like `/p/{slug}`:
  the wood header with the logo, *Uitagenda* (with the region when filtered), one line on what
  it is, and *Muzikant? Log in*; region chips (*Overal*, then the regions with something on; one
  scrolling row on a phone); month headings; a card per event with a date tile, the kind in its
  colour (Optreden red, Open jam green, Open repetitie blue), the host (a link to the night's own
  page), time and "Regio: …", the text, *Ik wil meespelen* (a jam or open rehearsal) or
  *Aanmelden* (a scene gig), *Over deze avond*, *Bandpagina* when that page is on, and *In je
  agenda zetten (.ics)*; cancelled ones say *Afgelast*, struck through, without buttons. Empty: the logo with "Er staat nog niets op de
  uitagenda." and a hosting line (*Organiseer je zelf een avond?*: a band
  sets a gig, jam or open repetitie in its Agenda to Scene and ticks
  Openbaar; a musician organises a jam or open podium) with *Een avond
  organiseren* (`/scene/spelen?organiseren=1`, sign-in first). Below, *Abonneer in je agenda-app*: the feed address, how to add it in Google and
  Apple Agenda, *Abonneren* (webcal), *iCal-feed* and *RSS-feed*; both follow the region filter.
- **The night's own page** `/uitagenda/{id}` (P0-40, DESIGN §7.0.3): the link a host shares. The
  same wood header (*Uitagenda* back to the list, *Muzikant? Log in*), one card: the date tile,
  the kind, *Afgelast* or *Geweest* when so, the host as the heading, the day and time, the town
  and region, the text, the live or replay buttons and *In je agenda zetten (.ics)*. Below, for a
  jam or open rehearsal that still takes sign-ups, a red-edged block *Meespelen*: "Gezocht: Bas,
  Drums" (the instruments with a place left) or that the places are taken and the host decides,
  "De host ziet je aanmelding en laat weten of je speelt.", *Ik wil meespelen* (full width on a
  phone) and, signed out, *Al een account? Log in en meld je aan* and one line on what happens
  without an account. In the visitor's language. Who maintains it: nobody needs to; the page
  follows the night (moved, cancelled, over, no longer Openbaar) on every read and never shows a
  stale sign-up button.
  **Erbij vragen with the night** (`/aanvragen?muzikant=1&avond={id}`): above the usual form a
  card "Met deze avond erbij" with the night's line (a link back), *Waarmee speel je mee?* (the
  open instruments) and the house rules with the tick *Ik ken de huisregels van deze avond*; the
  region starts on the night's. Sent, and on the status page while it waits: "Zodra je account er
  is, sta je aangemeld voor deze avond en krijgt de host je aanmelding." A night that closed in
  the meantime: "Deze avond neemt geen aanmeldingen meer aan. Een account vragen kan wel." Signed
  in already: *Naar de avond*. In Beheer → Aanvragen the request shows "Wil meespelen op: Open jam
  · De Wolven · za 26 dec. · Bas". *Account maken* lands on the night, where it says *Wacht op de
  host*; the host's bell says "Iemand wil mee naar …".
- **Aanmelden without an account** (a scene gig, or *Al een account?*) opens `/scene/{id}`: the Inloggen dialog reads
  *Inloggen om je aan te melden*, with a red-edged line ("Log in, dan meld je je meteen aan voor
  dit evenement…") and, under the sign-in ways, "Nog geen account? Op Akkoord kom je binnen met een
  uitnodiging…" and *Terug naar de uitagenda*.
- **Bell.** "De Wolven, 16 december: je staat op de wachtlijst / je bent aangemeld", "… is
  verplaatst / is afgelast", "Iemand wil mee naar …", and *Je week in Akkoord*. A click opens the event
  or the week in Ik.
- **Nog eens spelen?** (built 16 Dec 2026, DESIGN §7.0.3). From the day after a jam or
  open repetitie, for 14 days, a player's event page shows a quiet card above *Wie komt er*
  (`#scSamen`, a light blue tint, not the orange of things to do): the people they shared a
  line-up with, each with an avatar, "Band · instrument" and a checkbox button *Nog eens samen
  spelen*. The lead says it straight: "Alleen jij ziet je vinkjes. Vinken jullie elkaar allebei
  aan, dan horen jullie het allebei; anders hoort niemand iets." The foot says until when.
  When both ticked, the row shows *Jullie allebei*, *Contact opnemen* (a small form with the
  chooser of §4w, naming the two bands that played at the event, then the new Gesprek or the shared space; *Naar het gesprek* / *Naar de ruimte*
  once it exists) and the link *Hint
  verbergen*. After the 14 days only mutual rows stay, under "Jullie willen allebei nog eens
  samen spelen". On a phone the actions wrap under the name. Bell, once per jam: "Nog eens
  samen spelen? Je speelde met 2 muzikanten uit andere bands bij De Wolven (15 december)", and
  for a mutual tick "Jullie willen allebei nog eens spelen · Piet · Uilen" (both
  open the event). The hint *Speelde al met je* is a small blue pill next to the name in *Wie
  komt er*, the host's signup list and the Muzikantkaart list.
## 4q. Line-up: vertrek, leerlijst, afspraken, rusten (built Dec 2026)

(M54: the leerlijst maker described below moved to the gig's set block, with
its *Partijen van* choice; Leden keeps only the list of given werklijsten.
See §4ap.)

Rules in DESIGN §10.2b. In the app:

- **Band tabs** (since U40d, §4ad): Overzicht, Leden, Bandpagina, Pot,
  Podiumplan, Spullen and Instellingen. Bandpagina, Pot and Podiumplan are for
  lid and invaller. Spullen is for lid only. Since U66: Spullen opens with
  *Wie neemt wat mee* (the next rehearsals within two weeks as checklists,
  with faces of who brings a line) above the band profile, which offers
  *Voorstellen overnemen* for every role not set up; an empty Podiumplan
  offers *Begin met jullie bezetting* (one spot per person with every part
  in the standing line-up); Pot shows *Per maand* (income up, costs down, the
  month's result) and links a line to its evening.
  The line-up pages are sections, each with a heading and an
  anchor: **Kroniek** at the bottom of Overzicht (`/band#kroniek`; the latest
  eight entries, *Alles tonen* for the rest), **Bandregels** and
  **Leerlijst** on Leden (`/band/leden#afspraken`, `/band/leden#leerlijst`;
  the Leerlijst only when there is one or the viewer is a lid who can make
  one). Podiumplan is the stage plot (`/band/podiumplan`, also via `/band/podium`). The old URLs
  (`/band/kroniek`, `/band/afspraken`, `/band/leerlijst`)
  open the parent tab scrolled to the section. No tab bar is ever cut off:
  one that does not fit scrolls sideways, fades at the edge that has more
  and keeps the current tab in view.
- **Vertrek.** In a member's card from Leden (and the row's right-click menu), there is
  *Sanne vertrekt…* for a lid, and *Ik vertrek…* on your own row. It opens
  the Vertrek in the side panel. The leaver sees each song with their ink
  and a three-way choice (*Bewaren als partij*, *Aan de band geven*,
  *Meenemen*). They can fill in their part ("drums") and download what they
  take. The current Bandregels are under *Bandregels*. A lid sees
  the same list read-only, plus *Afscheidsmap openlaten*. *Afscheid nemen* /
  *Vertrek voltooien* (armed) finishes it, and *Toch niet* / *Annuleren* drops it. An
  open departure shows at the top of Leden.
- **Oud-lid.** *Afscheid* (`/afscheid`, a former member's page only: a lid,
  invaller or aanhang opening the link lands on Vandaag) shows the date, a link to *Opnames
  zonder band*, the takeaway download, the optional afscheidsmap (their uploads
  that stayed with the band), the Bandregels and, of
  a resting band, *Band wekken voor een reünie* and the Kroniek. The member
  shows with an *Oud-lid* pill in Leden; ink layers they kept read "Partij
  van …" in the song's Lagen.
- **Leerlijst.** A lid uses the form under the list (or *Leerlijst maken…*
  in a member's menu): *Voor* and *Partijen van* (an oud-lid, or whoever
  left a part last). The newcomer sees the gig and place, the songs in set
  order with a checkbox, and per song the links *Liedje*, the part,
  *Referentie* and *Reeks*. A count reads "2 van 14 afgevinkt". *De band
  laten zien hoe ver ik ben* shares only "2 van 14 afgevinkt" in
  Leden. There are no scores.
  **From the gig (E91).** On the gig page (Vóór, the set block) a lid finds
  *Leerlijst uit deze set*: *Voor* (invallers first, the invaller without a
  list for this date picked) and *Leerlijst maken*: exactly this set, in set
  order over every set. The lists made for this date show as "Vera · 12 van
  40 afgevinkt" (or "40 liedjes · deelt de voortgang niet"); when the set
  changed since, "De set is veranderd" with *Bijwerken* (ticks kept). A
  person whose list is for another date gets it replaced only after the
  button asks once ("Vervangt de lijst van …"). In Oefenen each song of the
  band's group carries its slot under the title: "Set 2 · A · capo 2 ·
  Akoestisch", or "Niet meer in de set". A set longer than 30 songs on the
  gig page says how many more the setlist holds.
- **Afspraken.** The version that applies, an open version with the votes
  and *Ja* / *Nee* for lids, and a form (pre-filled with prompts for naam,
  opnames, geld, vertrekken and repeteren) to propose a new version. A
  conflicting edit keeps your text and shows the newer version.
- **Kroniek.** A timeline per year (U66). Milestones sit on the line with
  their icon: the start, the first rehearsal, gigs (the first one named so),
  new members, releases and jubilea (years in Akkoord, the 10th, 25th, …
  gig). The rest (first song, departures, sessions, agreements, rest, wake)
  are quiet lines between. Above it two sparklines: gigs and rehearsals per
  month over the last twelve months, for the band as a whole. Never a number
  per person.
- **Bandinstellingen.** *Exporteren* (one band export, lids only; it keeps
  working while the band rests), then *De band laten
  rusten*: who wants it ("1 van 2 nodig") and *Ik wil de band laten rusten*
  (armed) / *Stem intrekken*. Resting shows the date, the read-only bar
  ("Deze band rust…"), *Zichtbaar blijven in de bandgids* and *Band wekken*.
- **Band opheffen** (DESIGN §10.2e), lids only, under Rusten. Closed by
  default: *Wat er gebeurt, en voor wie* (a disclosure) and two numbered
  steps, *Export downloaden* (with who downloaded it and when) and *Band
  opheffen voorstellen* (armed, disabled until a fresh export). An open
  proposal shows who agreed and who did not yet, with *Ik ga akkoord* and
  *Niet opheffen*. During the 30 days: the date and *Opheffen terugdraaien*.
  Every tier sees the read-only bar with the date in words for their tier.
- **Verhuizen** (DESIGN §9f *Moving a band in the app*, V15), lids only, in
  *Je gegevens* under Exporteren (`#verhuizen`). One state at a time: the ask
  form (*Naar*, *Gaat mee* / *Blijft hier* from the preflight, what must finish
  first, *Wanneer*, *Oude openbare links 90 dagen naar het nieuwe adres laten wijzen* (the page shows there only once switched on), *Meteen
  wissen*, "Een tweede lid moet ook akkoord geven", *Verhuizing aanvragen*
  armed); an asked request with *Ik ga akkoord* / *Niet nu* for the other lids
  (*Toch niet* for the asker); an agreed or approved one with *Verhuizing
  stoppen*; while fenced the verhuiscode and *Beheerder vragen te stoppen*. On
  the new server: *Klopt alles?* (*Klopt, hier verder* / *Klopt niet, terug*,
  which asks what is wrong and says the band stays on the old server), then
  the ontvangstcode, then *Links opnieuw maken* (one *Opnieuw delen* per old
  link, the new address with *Kopiëren*) and *Wat er achterbleef*. The band's
  bar carries the move: the moment for every member before it, *Klopt alles?*
  or *Code bekijken* for a lid during it, and how many links wait after it.
  Beheer → Bands opens with *Verhuizen en ontvangen* (requests with *Sleutel
  controleren*, *Goedkeuren voor …*, *Nu verhuizen*; moves with their code,
  files and next step; *Een band ontvangen*; *Bestand van de andere server
  laden*). The Verhuisd page lists each draft with *Meenemen*, *Kopiëren* and
  *Bewaren als bestand*, and the person's own recordings that stay until the
  old server deletes the band (*Mijn gegevens*).

## 4q2. Opnames en foto's zonder band (U36 and U37, ownership steps 5 and 6)

DESIGN §9 *Without a band*. A recording or photo is the uploader's; the band is
where it lives while it is shared there. Something that is yours and of no band
is yours alone, and stays usable when you are in no band at all.

**Who and when.** A musician who left a band (oud-lid), whose band closed, or who
is in no band any more (aanhang who stopped following, U32 choice 3); also a
member of a band, for what of theirs no longer belongs to any band. Rare: after a
departure or a closure, then now and then to listen back.

**What stays with the band, what with you** (U32 choices 2 and 5; the move itself
is step 6, U37):

| What | Leaving (Vertrek) | Band closes for good | Account deleted |
|---|---|---|---|
| A recording or photo shared with the band | stays the band's, under your name (or *Oud-lid*) | goes with the band (export it first) | stays the band's |
| Your own round or tray item, never shared | goes with you, without its band | goes with you, without its band | deleted with the account |
| Something already of no band | yours | yours | deleted with the account |
| Own recordings for the Muzikantkaart | on the card (§4m) | on the card | deleted with the account |

Going with you strips every band anchor (song and setlist links, the night,
helpers, condensed versions); the audio, the name and the chapter titles you typed
stay. Someone else's song (Origineel, Instrumentaal, Karaoke) and Sporen always
stay with the band.

**The journey.** Femke left De Wolven; one of her own rounds went with her.
1. She opens **Ik** (rail at 1440; the avatar menu's name row at 390): Overzicht
   shows the tile **Mijn opnames** with the size and "alleen van jou, van
   geen band"; on a phone it is a row of Ik's section list (§4ad, U92) with the
   same line, and the tile steps aside. The entry stays for the first upload.
2. One tap opens `/ik/opnames`. **Opname toevoegen** adds a private recording
   without needing a band or card. One list combines uploads and retained
   rounds, newest first, with search above eight files. Each row has a
   player, name, day, length, size, audience, **Naam**, **Downloaden** and
   **Verwijderen**. A separate grid holds photos and videos. Search checks
   both by name or date. Each page shows up to twelve players or tiles.
   Renaming a file or visiting the card keeps the search, page and scroll
   position in memory for this account in this tab.
3. **Ik → Muzikantkaart → Zo klinkt het** selects one playable sample from
   this list or a band release. Listen before saving. Deleting the card leaves
   the recordings in Mijn opnames, private again.

Taps from the start: 2 at 1440 (Ik, tile), 3 at 390 (avatar, Ik, list row), the player's play button being the act. Within the *rare* budget
(6). The Vertrek explains which rounds follow the musician and links here.
Once they leave, *Vandaag → Afscheid → Mijn opnames* takes them straight
to the player (`nob-farewell-recordings`). This works with the farewell folder
closed. The band sees no names or counts of the musician's unshared uploads.

**Rules.** Only the sample on a visible card can be heard by other signed-in musicians. No band list, search, share
link, space or live event names them; band routes answer 404 even to the owner.
Only the selected sample on a visible card counts as shared in *Opslag*. Mijn gegevens downloaden carries them without
a band folder.

## 4q3. The whole home without a band (U35, ownership step 4, built 19 Dec 2026)

DESIGN §10.2 *A home without a band*; U32 choice 3. Anyone the server ever let
in (an approved membership in any tier but *wacht*, at any time) keeps the
same home when no band is left: the Muzikantkaart and Mijn opnames,
Scene → Prikbord and Muzikanten, the invallerlijst and its questions,
Overleg → Privé with reactions, Scene → Pleinen once the Muzikantkaart is on, Opnames
zonder band, live updates and the bell. Someone who only ever waited for
approval keeps what they had: Ik, their private messages (if anyone wrote) and the
ways in. No new chrome: the rail of a person in no band gains Scene, exactly
as an oud-lid's; Ik's tabs at 1440 and its section list on a phone (U92)
gain Muzikantkaart.

**What a bandless account saw before U35** (`thuis.mjs`, from code and its
checks at 390 and 1440): the rail Vandaag, Overleg, Ik; Vandaag said "Je zit
nu in geen band" with *Bij een band komen* only (the card, Prikbord and Gesprek rows
of §4ad stayed empty because their routes answered 403); Ik had Overzicht and
Instellingen (plus Mijn opnames, U36); Overleg showed the Privé
without reactions and without live updates; Scene was not reachable.

**Journey 1 · someone who left their band (R10, R7).** Sanne, drummer.
De Wolven closed for good last month (or she was aanhang and tapped *Niet meer
volgen*): she is in no band at all. Monday evening, opening Akkoord.
1. `/` opens **Vandaag**: "Je zit nu in geen band", then *Bij een band komen*, her
   **Muzikantkaart** tile (Zichtbaar · drums · Utrecht · op de
   invallerlijst) and **Te doen** ("Gesprek met Kees · 1 nieuw", "2 reacties
   op je bericht op het prikbord"). 0 taps to see it.
2. Card: tap the tile → Ik → Muzikantkaart, edit and save: 2 taps at 1440
   and 390 (tile, Opslaan). Before U35: impossible.
3. *Bij een band komen* opens *Voor jou* with personal calls. The *Prikbord* tab
   opens the full board where she can choose *Plaatsen* as herself.
4. A conversation: the Te doen row opens the Gesprek: 1 tap; she reacts with
   an emoji (2 taps: hold or ⋯, the emoji); replies arrive live.
5. Her own recordings: Ik → Overzicht → *Mijn opnames* (§4q2): 2 taps
   at 1440, 3 at 390 (avatar, Ik, row).

**Journey 2 · an invaller between gigs (R5).** Vera, bass. She stood in
for Koperkapel; after the gig a lid took her out of the band (*Uit de band
halen*), so she is signed out and signs in again with her passkey: no band.
Her card is on and she is on the invallerlijst.
1. Wednesday a lid of De Wolven asks the invallerlijst for a bass on
   za 11 jan. Natural trigger: the bell (and a push, if she switched it on)
   "De Wolven vraagt: kun je op za 11 jan invallen (bas)?".
2. One tap on the notice (or the **Te doen** row on Vandaag) opens the
   question; **Kan** is the act: 2 taps from the bell, 1 from Vandaag.
3. The lid picks her: a **Gesprek** with that lid opens under her name only
   ("Vera", no band), in Overleg and as a Te doen row; she writes back from
   no band. Before U35 she was not asked at all (no home), and could not
   have been picked.
4. Between gigs she keeps the invallerlijst opt-in up to date: Ik →
   Muzikantkaart → *Gevonden worden* → *Invallerlijst* (the first tab, so
   no extra tap): 2 taps at 1440 (Ik, tab), 3 at 390 (avatar, Ik, row).

**Journey 3 · a musician invited once who never joined (M2).** Lotte
opened an invite link (or asked *Aanhang worden* on a band page), waited
for a second lid, and withdrew (or was not approved). She was never let in.
1. `/` opens **Vandaag** with *Bij een band komen* (a code, *Band aanvragen*) and
   nothing else; Ik has Overzicht and Instellingen; Overleg only if someone
   wrote to her. No Muzikantkaart, Prikbord, invallerlijst or pleinen:
   newcomers still come in by invitation (DESIGN §6.4), and the server
   answers 403 there.
2. A new invite link brings the same account in; once approved her home
   stays hers from then on, also when she leaves again.

Tap counts are within budget: weekly journeys (Prikbord, replies, answering
a question) ≤ 3, monthly (card) ≤ 4, rare (own recordings, invallerlijst)
≤ 6. Measured by `nob-card`, `nob-prikbord`, `nob-invallerlijst`,
`nob-replies`, `nob-contact`, `nob-own-recordings` (Femke) and `nob-asked` (the invaller
question from Vandaag).

**Rules.** In the home a person speaks as themselves: no band label, no
band post or *Interesse*, no jam call, no *Met onze bands* pair. A plein
shows to them only once their Muzikantkaart is on (the forum is for musicians). Live
updates reach only their own pages (a Gesprek, a notice, their bands
list); nobody sees them as "here". "Ever let in" is kept on the account
(`accounts.let_in_at`), so a closed band does not take it away.

## 4j. Foto's en video's of a night (built Dec 2026)

- **Standalone video.** At *Band → Video's* (`/band/videos`) the band's musicians can upload a clip into their private tray. On a song, *Bronnen → Video bij dit nummer* offers the same upload and a searchable list of existing unlinked videos. Attaching a video does not grant playback. Share the upload explicitly. Its uploader can change the song, move a video to or from a session, or move an unshared video into *Mijn opnames*. Choosing a night with *Ook voor aanhang* explains the wider audience before confirmation.
- **Personal video.** *Muzikantkaart → Eigen opnames* and *Mijn opnames* use one library. *Op mijn kaart tonen* exposes the chosen video to signed-in viewers of the card. Hiding it or deleting the card leaves the original in that library. Moving it to the current band removes it from the card and puts it in the uploader's private tray.
- **Where.** Every sessie page has an album under its takes; `/opnames/album/{night}` is the night's own page (any night, with or without a recording; "Andere avond" picks another, "Andere avonden met foto's" lists the rest). The library's sessie row shows the cover and count, and a camera "+" button to add. The sessie card in Overleg shows up to four thumbnails. A take's waveform shows a camera mark (the thumbnail) where each photo or video was taken; clicking it opens the lightbox.
- **Adding.** *Foto's/video's toevoegen* (multi-select) or drag and drop onto the album on desktop. A floating panel shows each file's progress; uploads resume after a lost connection (and after a reload: choose the same files again). HEIC is converted in the browser when it can. Nothing is visible to others yet: a toast says so.
- **The tray.** *Mijn uploads, nog niet gedeeld (n)*: only the uploader sees it, with a check per item (all checked), *Alles selecteren*, *Delen met band (n)* and *Verwijderen*. Items still processing or that could not be cleaned of their location cannot be shared, and say why.
- **Lightbox.** Full screen, black. Arrows and swipe for previous/next, Esc or swipe down closes, wheel / double-click / pinch / `+` `-` zoom photos and drag pans; videos play in the native player. Footer: who, when, *n van m*, *Origineel downloaden*, *Delen met band* (own tray item), *Als omslag* (lids), *Verwijderen* (own item, or any shared item for a lid; two clicks).
- **Zuinig afspelen.** *Ik → Instellingen → Luisteren* lets a member prefer the smaller session video (up to 480p) for their account or this device. The lightbox also picks it when the browser signals data saving, a slow link (3G or slower) or less than 2 Mbps. It falls back to the usual stream if the small file is missing. Downloads always use the original.
- **Ook voor aanhang.** One switch per night in the album header, for lids, with who switched it on. Aanhang see only such nights, and never add.
- **Clock.** The editor's side panel has *Foto's op de tijdlijn* for the recording's uploader: when the recording started (and where that came from) and buttons to shift it (±1, ±10, ±60 s, Terug).
- **Phone.** Three-column square grid, the upload panel above the bottom bar, lightbox without arrow buttons (swipe), footer buttons wrap.
- **Foto/video during a session** (Dec 2026). A camera button *Foto/video* where you are while the band plays, so an iPad at rehearsal does not need Opnames → the night → the album:
  - **Agenda:** on tonight's rehearsal or gig, a bar on top of the day panel ("Repetitie 20:00 vanavond · Oefenruimte" with *Foto/video*, primary). Tonight runs until 04:00 the next morning.
  - **Recording screen:** while recording in the browser, next to *Stoppen*; after it, in the night's header (next to *Archiveren*) for as long as the night is tonight. Never twice on one screen.
  - **Not on stage or in the Meespelen controls in Nu speelt:** neither has a menu to keep it out of the way in, and a bar button there would be clutter.
  - It opens the camera directly (`accept="image/*,video/*"`, `capture="environment"`; on iPad and iPhone the camera offers photo or video; on a laptop it is the file picker) and the shot goes up through the same resumable upload and progress panel into the night's album, in the uploader's own tray. The night is the event's (`n{day}_{part}_{event}`) or the recording's; like the album page, a night needs no setup.
  - When it is up, the panel closes and a toast says "Foto in je uploads van vanavond. Alleen jij ziet hem tot je deelt." with *Bekijk album* and *Nog een* (the camera again, as many times as you like; shots taken while one is still uploading queue up).
  - Lid and invaller only: aanhang never see the button and the server refuses their uploads.

## 4r. Pot: the band's money (built Dec 2026)

A ledger only (DESIGN §10.6). Akkoord pays and collects nothing. A line at the top says so.

- **Where.** Band → **Pot** (`/band/pot`), a tab next to Leden. It is shown to lid and invaller.
  - A lid sees everything and adds and edits.
  - An invaller sees only the lines they are in, with only their own share (*jouw deel*), and their own balance.
  - Aanhang never see the tab.
- **Adding** (lid):
  - **Gage of inkomst.** Pick the gig. The day follows it, and the members who said *kan* for it in the planner are ticked as *wie speelde mee*. Choose who received the money (a member or *De pot*) and a split:
    - *Gelijk verdeeld*;
    - *Vaste bedragen eerst, de rest gelijk* (e.g. the invaller on a fixed €50);
    - *Naar verhouding* (a weight per person).
    *De pot* can take a share too.
  - **Kosten.** Oefenruimte, gear, studio or overig, with who paid and who bears it. A cost on a gig with a gage comes off the gage first ("gaat eerst van de gage af").
  - **Rijden.** Driver, km, € per km (23 cents suggested) and people in the car. The amount is km × rate.
  - **Verrekend.** From whom to whom, and how much (cash or bank, outside the app).
  Amounts are typed as people write them (`150`, `12,50`, `1.234,50`). Every line has *Wijzigen* and *Weghalen*. A stale edit is refused with "Iemand anders wijzigde deze regel net".
- **Wie krijgt wat** (De mengtafel). Per member a channel: *krijgt nog €…* or *moet nog €… afdragen* in words, above a centre-zero fader (up: still gets money, down: still has to pay out; the largest balance is full travel) and the name; nothing when they are square. *De pot* (lid only) shows *in kas €…, van €… binnen* above a VU meter of the kas against this year's income. A tap on a member's channel shows only that member's lines under Regels (an *Alleen {naam}* chip with an x clears it) and, for a lid, when they still owe or are owed, *Verrekend met {naam}* opens the Verrekend form filled in: from them to De pot when they owe, from De pot to them when they are owed, for the open amount. An invaller's channel filters their own lines and offers no Verrekend.
- **One balance and Verrekenen** (E52). The channels show one running balance per person in this band: the ledger above plus the band's own Wie betaalde wat (an expense or Betaling among the band's lids and invallers only, such as an outing or strings) and the transfers marked Betaald. A tapped channel says *waarvan € … uit Wie betaalde wat* with a link when part of it came from there. Under Wie krijgt wat, the **Verrekenen** card:
  - Someone has a balance, nothing sent: "Iedereen weer op nul met 2 overboekingen. Of laat het saldo doorlopen tot een volgende keer." and **Verrekenen** (lid). The tap shows the fewest transfers in words ("Jij maakt € 76,80 over aan Eva", "Noor maakt € 52,80 over aan Bas"), with **Zo verrekenen** and **Laat doorlopen**. Laat doorlopen sends nothing; the balance runs on across gigs and outings. *De pot* pays out no more than it has in kas; what it owes beyond that stays on the faders and runs on.
  - Sent: each transfer stays listed until its receiver taps **Betaald** ("wacht tot Eva Betaald zet"); a lid taps it for *De pot*. The payer cannot mark it. A lid can *Intrekken* an open one. Only a Betaald transfer moves the balance. When something was added since, "Er is sindsdien iets bijgekomen" with *Opnieuw verrekenen*, which replaces the open ones.
  - An invaller sees only her own transfers ("Noor maakt € 60,00 aan je over", *Betaald*), no suggestion and no Intrekken.
  - Square, nothing open: the card shows only *Eerder betaald* (who, to whom, when, marked by whom), or nothing.
  - No payment link: the transfer itself happens outside the app. Under each open transfer the payer (every lid when *De pot* pays) sees the receiver's own account number when they added one: "Maak het over aan Vera in je eigen bankapp:" with *Rekeningnummer*, *Ten name van*, *Bedrag* and *Omschrijving* ("Verrekening {band}"), each with *Kopieer*. Without one: "Vera heeft geen rekeningnummer ingevuld. Vraag het even." The receiver never sees a number; when owed and without one: "Iemand moet jou nog geld overmaken. Zet je rekeningnummer erbij…" with *Rekeningnummer invullen* (`/ik/profiel#prIban`).
  - The bell: "{band} verrekent: er staat een overboeking met jou klaar: € 52,80" for both sides, and "{band} zette je overboeking op Betaald" for the payer; a tap opens that band's Pot. Push and mail (when on for *Wie betaalde wat*) say the same under the title *Verrekenen*, in the person's language and without the amount, and open the same Pot.
- **Regels {jaar}.** Newest first. Each line shows the date, kind, gig, who paid or received, the split, and the share per person. A year picker sits in the header.
- **Jaaroverzicht.** Income, costs per category, result, km driven, and each person's share of the result. It has *Afdrukken* (only the summary prints) and the line "Geen belastingadvies" with a link to the Belastingdienst page *Bron van inkomen*.
- **CSV {jaar}.** Every line of the year, with semicolons and decimal commas, ready for a Dutch spreadsheet.
- **Voorstellen van gedeelde kosten.** Another band's (or our own) shared cost. It shows the origin band, the date, the total, the split table (per band: players or share, amount, status, who decided), and *Jullie deel*. *Accepteren* asks who paid it and who bears it, then adds it as a cost. *Afwijzen* declines it.
- **Gedeelde kosten met andere banden** (lid). The band's shared items with each band's status. *Intrekken* is possible while no other band has accepted. *Kosten delen met een andere band* takes a gig (or just a date), a description, an amount, *gelijk per band* or *per speler*, and the bands with their number of players. Only bands we share a space with are offered. Other bands see the item and its split, never our pot.
- **Gedeelde oefenruimte** (lid):
  - *Ruimte toevoegen* takes a name and the rent per month.
  - Per room: name, rent and each band's agreed *deel*, with roughly what it pays.
  - *Huur verdelen* puts a month's rent as a proposal in every band's pot, once per month.
  - *Code voor een andere band* makes a single-use code (7 days) that is copied to give to that band's lid. *Code van een andere band* joins with one.
  - *Verlaten* leaves the room.
  - **Rehearsal**. *Oefenruimterooster* opens the rehearsal itself. The day and time carry over. A lid or invaller can book a slot, see what is in the room or remove their own band's slot. The rehearsal and its planner card show a clash by band and time. Only the booking band sees its note. *Oefenruimte vragen* copies the day, time, head count and equipment list for the room staff without member names.
- **Live.** Another lid's change, or another band's answer to a shared cost, redraws the tab, unless a form is open.

## 4u. Song versions (built 16 Dec 2026, DESIGN §4b)
- **Switcher** next to the title: "Versie: Akoestisch ▾" (a branch line icon; on a phone just the name). It appears once a song has more than one version. Its menu lists the versions (the Bandversie marked), *Maak dit de bandversie*, *Nieuwe versie…* and *Alle versies en oude versies*. Viewing a version that is not the Bandversie tints the chip and shows a note under the bar: "Je bekijkt Akoestisch. De bandversie is Elektrisch …" with *Naar de bandversie* and *Maak dit de bandversie*. The URL is `/liedjes/{id}?versie={vid}`.
- **Nieuwe versie** is in the version switcher, reached from the version chip or ⋯ → Versies: one dialog asks for a name ("Versie N"), then the editor opens the new version. Undo toast: it deletes the version (or, for an invaller, moves it to Oude versies).
- **Versies** panel (inspector): the live versions with Bekijken, Maak dit de bandversie, Hernoemen, Naar oude versies; **Oude versies** with Bekijken, Terughalen and (lid) Verwijderen; merges with *Weer apart zetten*. History shows the version's own revisions, with kinds Nieuwe versie, Versie and Samengevoegd.
- **Liedjes list:** the song once, with a small "2 versies". Likely duplicates get a calm card on top of the list ("Twee keer Maybe in Time. Eén liedje met versies?") with *Samenvoegen als versies…* and *Niet hetzelfde* (remembered per band); the same note shows on either song. ⋯ › *Samenvoegen met…* merges by hand.
- **Merge preview:** which song stays and which becomes a version (*Andersom* swaps), both version names editable, and a list with counts of what moves (opnames en takes, sporen, gesprekken in Overleg, plekken op setlijsten, Gespeeld, favorieten, de referentie, deellinks). After the merge an undo toast; later *Weer apart zetten* under Versies or Geschiedenis.
- **Tags:** a take, Spoor or thread about a version shows a small branch tag with the version name; a setlist item has a *versie* select (Bandversie by default) when its song has versions.

## 4b. Listen & play along (agreed Dec 2026)
- **Links are song text**, so they are versioned and private like everything
  else: `Spotify: https://open.spotify.com/track/…`, `YouTube: https://…`
  (music.youtube.com and youtu.be resolve to the same video id).
- **Player** · Local files, the band's reference take and the metronome run
  in the dock, and so do YouTube (Music) and Spotify links, as embedded
  players (decided 16 Dec 2026: "always embed when we can"; AGENTS rule 5,
  DESIGN §7.0b). Each such link is a **source chip** under the title,
  "YouTube Music ▸" / "Spotify ▸": it opens the dock with the player
  docked in it (beside the controls on a wide screen, above them on a phone),
  and the transport drives it: play/pause, ±15 s, the position and length,
  tapping a section's name repeats it (see Practising), pausing in the player itself shows in
  the transport, and the timed sections follow its clock.
  - **Several links:** the dock lists every source; the one picked is
    remembered per song on this device (`akkoord.play.src`) and starts
    when Meespelen opens. Without a pick, the first link starts.
  - **Stage:** the bar names the source ("YouTube Music 1:02") with its own
    play/pause. Entering the stage folds the player away (off screen, still
    playing); tapping the name shows it again. The stage's play button can
    start the source without opening the dock.
  - **Failure:** offline, a script that does not load, a video whose owner
    forbids embedding (YouTube 101/150), a removed video, or a Spotify
    preview (30 s: full tracks only in a desktop browser signed in to
    Spotify Premium) each get one plain sentence with
    *Openen in nieuw tabblad*; the dock falls back to the manual clock.
  - **Off:** Instellingen → *Spelers van YouTube/Spotify insluiten* (and
    signed out): chips read "YouTube Music ↗", a link opens in a new tab and
    you start the manual clock yourself. Akkoord cannot seek that player.
  - **YouTube Premium:** a member who pays for YouTube Premium sees ads in
    the default youtube-nocookie.com player, which does not know their
    account. Instellingen → Luisteren → *YouTube-speler laden via* →
    *youtube.com*; the next YouTube song plays signed in, without ads. The
    choice follows the account and may be kept to one device.
- **Luisteren on a setlist** plays the band's own takes (reference, else the
  newest) in the mini player, labelled "Referentie-take van de band". It never
  plays YouTube, and Spotify only as below. The button reads *Luisteren: band-takes*, shortened to *band-takes* on narrow screens.
- **A set run with whole songs** (E41; the leader runs the set at rehearsal
  from the laptop at the speaker, a member listens through it at home). When the member can
  play whole Spotify tracks here (linked, *Hele nummers* on and granted,
  players allowed, online) and a song of the set has a Spotify track link,
  *Luisteren* opens one short menu, *Hoe wil je de set horen?*: *Band-takes,
  de rest via Spotify* (first), *Spotify eerst, de rest band-takes*, *Alleen
  band-takes*; ways that would play the same are shown once, and with no take
  at all the one way reads *Alles via je Spotify*. Each says what it plays
  (*2 takes · 3 hele nummers via Spotify · 1 zonder geluid*). That tap is the
  member's own start of the run (rule 5): Spotify is asked nothing before it.
  The run then plays song after song by itself: a whole track that ends moves
  the queue on like a take does; a pause by the member never does, and a 30 s
  preview (no Premium, the embed) stops at its end with the dock's line why.
  So a song with only a Spotify track is no gap; the row says *In de rij ·
  Spotify, heel nummer*. Two taps for the whole set at 390 and 1440
  (`leider-set-spotify`). Without Spotify ready the menu does not appear and
  Luisteren plays the takes at once, as before.
- **Podium with Spotify** (E41). On a set run on Podium, on this device or
  leading Samen, starting a song's Spotify track (the stage's play, or the
  link in the sources) chooses Spotify for the run: each next song with a
  Spotify track gets it ready, paused, so one tap on the stage's play starts
  it (was: Geluid hier, source, start per song). Turning to the next song stops
  the one that played. Picking another source, or leaving Podium, ends the
  choice; it is kept for the page only. Podium never moves on by itself at a
  track's end, and the followers' pages do not follow Spotify (E43).
- **Without upkeep** nothing goes stale: which songs play from Spotify is read
  from each song's own link at the moment of the run; a link removed since
  makes that song stop with *Dit liedje heeft geen Spotify-nummer meer*, and
  the choice is never stored.
- **Meespelen met nieuwste take** on the take roll opens the chapter and
  its sheet. An untouched timing suggestion previews locally. Adjust a line
  entrance by dragging or in tenths of a second. Only the explicit personal
  or band save commits the whole take. Undo appends a revision. Switching
  takes prepares the matching occurrence paused, or lets the listener
  choose a starting point if that entrance is missing.
- **Timing** beside the source opens a separate [timing editor](TRACKS.md#timing-a-performance).
  Tap or drag entrances, skip or repeat a section, add an instrumental passage,
  then preview with the sheet. Saving changes this performance only. Uitlijnen
  in the song editor still arranges chords over lyrics.
- **Metronome / count-in:** local Web Audio click from `Tempo:` (or a setlist
  item's BPM), with a 1-bar count-in. Works offline. The player and the
  metronome never run at the same time.
- **Status (built):** "Meespelen" next to the song's links (and a metronome
  button and the source control on stage) opens *Nu speelt* in Meespelen mode with a local file, the
  reference or another permitted take, the embedded YouTube/Spotify players, the metronome and one
  transport
  (play/pause, ±15 s, position, current section, Aftellen, tempo ± and Tik, click volume).
  A tilde marks estimated sections. Tapping the sheet seeks the source.
  Leaving the song folds playback into the mini player. Returning to the song
  reopens the same controls. See [§4b4](#4b4-nu-speelt-and-the-bottom-controls-built-dec-2026).

## 4b3. Playing with a song's tracks (built 16 Dec 2026, docs/TRACKS.md)

**Zoek karaoke op YouTube** appears under *Link* for signed-in musicians. A plain link that
opens `https://www.youtube.com/results?search_query=<titel> <artiest> karaoke`
in a new tab; Akkoord fetches nothing (AGENTS rule 5). The member copies the
video they pick and adds it with *+ Link*: it then plays embedded in Meespelen
and Meezingen like any YouTube link.

A song's tracks (Origineel, Instrumentaal, Karaoke, home takes, stems; see
TRACKS.md for the data) are used in four ways, all in the Meespelen controls in Nu speelt:

- **Sources.** Each track is a source chip in the dock next to the links, the
  band's take, *Bestand…* and the metronome: *Origineel*, *Instrumentaal*,
  *Karaoke*, *Stems (n)* (one chip per stem group), *Thuisopname: naam*. The
  pick is remembered per song on this device (`akkoord.play.src`,
  `track:t{id}` / `track:g{group}`). Without a pick the **Origineel** starts,
  else the first link, else the first track. The sheet follows the track's
  clock like any source.
- **Takes beside the sheet** (G25 B3). The play-along dock has *Takes ▾*
  beside its source chip for a song with takes: it opens the picker on the
  song's takes, newest first, each with how many remarks it has (only those
  the member may read). Picking one loads it in the dock with its lane and the
  composer under the waveform, the same as on the take page (a click is a
  moment, a drag or Van/Tot a stretch, a tap on a stretch repeats it), so a
  remark is two taps while playing along. *Naar de take* opens the take page for
  rating, A/B, Knip and the whole list. In Opnames a take row opens the take;
  its play button only plays, and the row shows its remarks too.
- **Practising.** *A guitarist at home, instrument on the lap, phone on the
  stand, wants the bridge again until it sits: hands stay on the instrument,
  so one coarse tap or a foot, never a drag* (K77). **Herhaal sectie** is one
  action wherever the player is: a tap on the section's name on the sheet
  repeats that occurrence from its start (a second tap stops, playback runs
  on; another name moves the repeat there); the current section's name in the
  player (and its block in full screen) does the same; so do R and a pedal key
  mapped in Ik → Instellingen → Pedaal ("Herhaal de sectie die speelt"). Pressed within 2 s after a section starts, the pedal, R or the player's
  button repeat the section that just ended: the musician reacts after it.
  The sheet marks the repeating section "herhaalt" by its name. While
  repeating, **Langzamer** sits beside it (one step slower per tap, pitch kept,
  from the slowest back to normal; Shift+R or a pedal key). On a phone the
  compact player grows a second row with both. On stage a tap on a name only
  jumps there: a performance never gets stuck in a loop. On a recording's page
  R, the pedal and Herhalen repeat the chapter playing; a take's page offers
  Meespelen, which opens its song with that take as the source. Dragging over
  the waveform remains the fine-tuned loop. Slow down a track
  with pitch preserved or choose a supported YouTube rate. Spotify explains its
  restriction. [Tuning and practice pitch](TRACKS.md#pitch-tuning-and-speed) apply to local media only.
- **Legacy stamps** such as `[Refrein @1:02 @2:30]` and imported lyric times
  belong to the Origineel or, in its absence, the first link. Begin vanaf…
  copies a timing to another source with an optional offset and a separate save.
- **Meezingen** (members only: lid and invaller, signed in; never aanhang,
  guests or public, AGENTS rule 1). *Meezingen* in the dock opens a full-screen
  dark view. A selected reference or newest band take stays at the same
  position and keeps its play or pause state. An explicit source choice wins
  over automatic karaoke selection. Lyrics appear in big
  type, section names small above, the line being sung white with a wipe of its
  progress, the next line dimmed, earlier lines faded, the current line kept in
  the middle. Saved lines take priority. Missing cues are estimated inside the
  performed section by bars. An instrumental gap clears the sung line.
  When nothing is timed a hint says the lines are estimated. Tap a line to sing
  from there; space, ←/→ (5 s), ↑/↓ the music's volume (5 %), Esc closes (the
  music plays on). The bar has the volume control (a pop-out button on a phone). It shows only
  text the member already has; nothing is fetched for it.
  The source shows the timing status. *Gelijkzetten*
  lets the singer tap the line that starts now without seeking. Subsequent
  points adjust drift by interpolating between entrances. *Tussenspel*
  marks the start of a break. Tap the returning line when singing resumes.
  Within a known gap the following line stays dim and no line is active.
  Corrections use chapter-relative audio time, including on backward seeks.
  *Herstel*, a source or song change, or closing Meezingen clears unsaved
  points. *Bekijken en opslaan…* opens Timing for explicit confirmation.
  Song text, recording edits and band permissions stay unchanged.
- **Stems.** A stem group plays as one source: one `<audio>` per stem, the first
  is the clock and the others follow it (a rate nudge of at most 3 % for small
  drift, a seek beyond 0.25 s; `music/stems.ts`). Chosen over Web Audio buffers
  because stems stream instead of being decoded whole (a few hundred MB for a
  song's stems) and because slow-down keeps the pitch, which buffer playback
  cannot. A mixer row (*Sporen*): per stem **M** (mute), **S** (solo; several
  may be soloed) and a volume slider. Loop, speed and seeks apply to every
  stem. Each stem plays through its own Web Audio gain (mute, solo and its
  slider) into the listening volume, so the sliders work on iOS too (which
  ignores a media element's volume).
- **Muziek and Klik.** The transport row has two volumes, labelled: *Muziek*
  (the listening volume below, the same in every player) and *Klik* (the
  metronome and count-in, its own slider). On YouTube the Muziek control goes
  up to 100 %; on Spotify it is shown disabled (see below).

The recordings player (*Nu speelt*) has the Sporen mixer too (STEMS §5,
`partMixer` in `recplayer.ts`). Not yet: stems on the stage bar beyond
play/pause.

e2e: `test/e2e/tracksplay.mjs`. Unit: `song/linetime.test.ts`,
`music/stems.test.ts`.

## 4b4. Nu speelt and the bottom controls (built Dec 2026)

### Layout per width

The starting views had a transport inside a second song panel. At 390 px a take with four faders occupied almost the entire sheet. Full screen hid the song tools and showed a queue with a single placeholder. A musician should be able to check the selected take, start a loop, adjust a mix and read the sheet without changing the clock.

| Width | Mini | Nu speelt | Full screen |
|---|---|---|---|
| 390 px phone | Source and title, time, play, short jumps and expand. The seek bar stays inside the safe area. | Bottom sheet with a sticky source/title and size controls. Open the source picker in place. Keep the sheet visible above the timeline and transport. Meer reveals timing, practice options, count-in and mix. Wrap long take names and let the panel scroll vertically. | Keep play and seek in the main view. The Meespelen button opens source, timing, count-in and mixer as a bottom sheet with its own close button. Escape dismisses the sheet first. |
| 1024 px tablet | Keep the current source visible beside an open inspector. | Right panel up to 580 px. The inspector narrows it. Shorten the jumps group before squeezing buttons. | Transport and song timeline in the flexible column, a collapsible song tools column beside them. Keep at least 300 px for the tools. |
| 1440 px desktop | Keep the same compact bar and keyboard controls. | Same panel width as tablet. Leave space for the song and inspector. | A larger visualisation or selected provider, section blocks, time, transport and speed. Use the right column for song tools or the recording queue, according to source. |

Podium keeps its compact source name, clock and play button. Opening the panel from there and folding it back never takes over the page-turning keys.

### Shared controls

The player floats on every page, including while moving between Liedjes, Opnames, Setlijsten and Overleg. The page height is independent of the player height. The handle moves the expanded panel on larger screens. See *Bottom controls* below.

The recording workspace and both modes of Nu speelt use the same transport and audio speed selector. Nu speelt uses the same seekable waveform, A–B range control and player position commands for recordings and practice audio. The recording workspace keeps its editing features including zoom, markers and timed comments. Meespelen adds section repeat, count-in and source selection.

For uploaded tracks each authorized waveform comes from that recording’s peak data. Multiple stem tracks draw their envelopes on the same timeline. Sporen retain their source overview. A chapter maps back to the original audio through its start and skips. The player disregards late overview responses for a previous source. A device file, an embed or a metronome has no stored recording peaks. Keep the clock or progress control available according to source capability.

### Interaction and lifetime

- The mini bar reflects the session's source and song. Expanded and full views share the same Nu speelt header, seek bar, transport and options. Switching size keeps the active source, selection, loop, count-in, mix and speed.
- Leaving the song folds Meespelen into the mini bar. On phones, switching to another view folds either panel and leaves playback running. Status messages clear the current player height and navigation.
- On a phone Meespelen starts as one row. The picker opens on request. Expanding the mini bar opens the waveform and controls directly. Pressing play during the permission check waits for that selection. With no saved selection, uploaded track or external link, explicit playback prefers the reference and then the newest shared take. A private round requires explicit selection.
- The source selector offers accessible tracks, take shortcuts and specific takes, a local file, supported links and the metronome. Once a choice is made the list folds, leaving the source and take details visible. Only that source's timing summary and entry to Uitlijnen belong here. Editing happens on its own screen.
- For songs, previous and next refer to sections. Full screen keeps the same song controls, replacing the recording queue with Meespelen. Recording-only actions, votes, notes and requests do not apply to a song session. Manual clocks have no invented duration. An embedded player supplies its clock, never media bytes for analysis.
- Closing full screen returns to the same control in Nu speelt. Closing the player releases its session. The compact view keeps a mounted iframe alive. Full screen may move that iframe only when the browser supports a state-preserving DOM move. Otherwise the embed stays in Nu speelt.
- Browser coverage lives in `tracksplay.mjs`, `player.mjs`, `playerfull.mjs`, `play.mjs`, `followset.mjs`, `embed.mjs` and `partijen.mjs`. Physical mobile lock-screen behaviour still requires a device check.

### Bottom controls

Only navigation, drawing tools and sheet undo reserve space. Samen lives in the header and moves into the existing Podium toolbar. Both sizes of Nu speelt float above those rows on every page, for all playback sources. Toasts sit above the controls.

#### Layout

- The phone tabs already occupy a grid row. Podium has its own controls and page size. On stage the compact controls replace the tabs and mini. An explicitly opened panel sits above the stage controls.
- `bottom.ts` measures rendered rows with one ResizeObserver. A hidden tool costs zero. An off-screen iframe does not create another player slot. An open full-screen player owns its own layout.
- Each fixed row receives its distance from the bottom. The shell adds the safe inset once. Main content and the desktop inspector reserve only docked controls, excluding the tabs that the grid already accounts for. The sheet can fit the available height even in page mode. The player can scroll independently when its tools need more room. Tablet inspectors keep their full height beside the player. Opening a phone inspector folds playback. Expanding playback again overlays the sheet, whose contents can scroll clear of it.
- A contextual row should be mounted once, toggle `hidden` with its state and register with the shared layout. Avoid adding offsets to individual pages. The observer only writes changed measurements on the next animation frame.

#### Nu speelt over the page

Opening, folding or resizing a player leaves the page viewport and scroll position stable. The measured overlap adds scroll room after the content of pages, split panes and the song sheet. Centered previews use an absolute spacer to keep the fitted page in place. Above 700 px, drag the move handle, click it to switch sides or use arrow keys. Home restores the bottom right corner. The position lasts for the current player session. CSS keeps the panel within the usable area as the inspector, viewport or contents change.

On a phone, the default song player is one row. Play, source, Meer and close remain reachable. Selecting the source opens the picker. Meer opens the detailed controls including timing, speed, mix and the provider view. Minder returns to the row. Source problems remain readable with a way out. On phones leaving a view folds either player to the mini bar. Expanded panels are limited to 38% of the phone viewport or 48% on desktop, with scrolling inside the panel and a sticky header. All sizes keep the same clock, controls and mounted provider.

#### Checks

`followset.mjs` combines real live set and ink controls, a persistent test toast, the song row and mini at 390, 820, 1024 and 1440 px. `tracksplay.mjs` compares the shell, sheet dimensions and scroll position before and after opening, scrolls the last line clear, and checks the compact row, expanded options and real loop toast on navigation. `player.mjs` checks the inspector and a recording above the tabs. It opens and folds the player over sets, calendar, recordings, conversations, practice and settings on desktop and phone. Pass `E2E_SHOTS` for the bottom layout captures.

## 4b2. Sheet view — Scherm and Papier (Dec 2026)

*Opmaak* (`4b4) opens the display controls, the band's song layout
and the paper preview. *Tekenen* is a button in the song's action row (S72). *Podium* opens
the full-screen stage.

**Scherm** shares Auto, Pagina’s and Scrollen with the full-screen stage.
Auto uses a continuous column on a tall screen or in a tall editor pane.
A paged preview scales the stage screen into the pane so the page turns
match. Opmaak → Dit scherm → Letters selects the stage size, Opmaak → Papier → Letters the print size.

The stage measures one to three columns and reserves space for the controls.
A row may wrap at word boundaries with its chord anchors. A tab staff has a
single scale across all strings. Tall sections continue between complete
rows, with the original occurrence and ink keys. The column balancer may
also divide a verse between complete chord cycles, at a stanza break
or between written groups of bars. A continuation reads *(vervolg)*.
The screen fitter tries these breaks at the chosen text size and keeps
the page count or reduces it. Only the first
part carries the timestamp and section grips. The first screen can place
a row of grips beside the title. Scrollen uses one continuous sheet.

**Papier** previews the same A4 or Letter sheets used for printing. Pagina
shows one whole page, Alles shows them side by side and Breedte fits the
width. When the regular layout would waste pages or require small type,
the fitter also tries wrapping individual rows while keeping sections
together. Neither layout rewrites the song text.

## 4b4. Opmaak: the sheet's settings in one panel (P56, 19 Dec 2026)

**Journeys.**
- **(a) A guitarist sets up a song for the tablet.** *Opmaak* always
  starts on *Dit scherm*. One more tap on *Letters +* enlarges the sheet
  here. *Rand → Ruim* gives it room from the tablet's edge. The phone
  keeps its own settings. For larger diagrams across the band, the
  guitarist opens *Voor de band*, tries *Diagrammen +* and taps *Bewaren*.
- **(b) The band leader prints the set for the binder.** In the setlist,
  *Meer* (phone: ⋯) → *Afdrukken* opens *Setlijst afdrukken* with the Papier
  rows: he picks *4 gaten* and *Dubbelzijdig* and taps *Afdrukken* (5 taps
  the first time, 3 after: the choices stay with his account). The punched
  side gets the binding gutter: left on page 1, right on its back, and so on;
  the page number and title move to the outer corner. Every song starts on a
  new sheet (a blank back where needed), so a song can be moved in the
  binder. Single-sided, the holes are always left. The running order prints
  first, unless *Setlijst* is off. With *Pen* on, every song carries its pen
  marks in the same frame (§4c *Print*).
- **(c) Someone prints one song single-sided.** *Afdrukken* is in the
  desktop row and the phone menu. *Opmaak → Papier* shows the preview
  with the holes drawn in the margin and has its own *Afdrukken*.
- **(d) The band leader prints for a bandmate who reads from paper** (E33,
  PERSONAS 2.23). At home the evening before, at a desk with a printer. The
  set print dialog and *Opmaak → Papier* start with *Voor wie*: *Mij* and
  the band's other lids and invallers (hidden while there is nobody else, and
  for a device-only song). Picking a name applies that person's part (their
  Bezetting part, else their instrument and usual parts), their key and capo
  (their own view of the song; in a set the gig's key with their own capo, as
  on their stage) and their paper (their account's print settings, else the
  defaults). The line under it says so, and when they never chose paper, that
  this is the default. Papier previews their sheet and its summary says
  *Voor Henk*; the set's running order says it too. What is printed for them
  speaks their own interface language (their account's *Taal*; none chosen:
  Dutch, as their notices): the cover (title fallback, date, *For Henk*, capo,
  the gig's times and their labels) and the sheet's labels (key, capo, tuning,
  the untitled fallback in the footer). The rest of the sheet is music and
  never translates: song text, section names, chords, staves. My own screen
  around it (the rows, the line under *Voor wie*, the summary, toasts) stays in
  my language; when their catalogue cannot load (offline, never cached) the
  print speaks mine. A change in the rows holds
  for this print only: nobody's account changes. The band's pen layer prints
  with their own layer (*Mijn laag* is theirs, and the band reads it), never
  the printing person's layer, another member's or any private note (§4c
  *Print*). When the set belongs to a gig (the event the set page was opened
  from, else a gig on the set's date linked to it), the running order carries
  the gig's times, "charts plus times": load-in, soundcheck, doors, each set
  and break computed from the set start as on the draaiboek, the end and the
  curfew, in the reader's language and locale; without a gig or offline it prints without
  them, for me and for a bandmate alike. The set dialog starts at *Mij* every time; Papier keeps the choice until it is
  changed or the page reloads. A failed load says so and prints for me.
  Nothing to keep up: everything is read from what the member already set,
  at the moment of printing. Taps from the set: 6 at 1440 (`leider-print-stil-lid`).

**One panel, three tabs.** Ik → Instellingen → Weergave → *Standaard
voor nieuwe liedjes* opens *Opmaak → Dit scherm* directly, including on
a phone. The sheet and Podium share the same device settings for text
size and layout. Podium has zoom buttons and one switch between pages and
scrolling. After a local change, *Letters en indeling op andere apparaten*
in *Dit scherm* lets a member save the change as their account default
or follow that default again. Neither action changes a band arrangement.
*Papier* and the set print dialog use the same controls for the default
page limit and column count. A song's own settings take precedence.

| Tab | Scope | Controls |
|---|---|---|
| Dit scherm | This device, applied immediately | Letters, Indeling, Rand, Grepen, Tabs, Solonoten, Mijn partij when needed, Andere partijen and the pane buttons |
| Voor de band | One song, saved in the `Opmaak:` line as a revision | Pages on paper, columns, text and diagram size |
| Papier | Personal print settings on the account | Preview fit, default page limit and columns, paper, margins, holes, duplex, footer, set index and printing |

The diagram stepper stops at 50%. Grepen → Geen on Dit scherm hides
diagrams. A song that already says `akkoorden uit` keeps that setting until
someone changes its diagram size or resets the song layout. The preview
fit itself is local. Switching from Papier or closing the panel brings
back the screen layout. On a phone the panel uses 45% of the viewport
when space allows. The song above scrolls at reading width on both
Dit scherm and Voor de band, even when the member usually turns pages.
On larger screens the panel sits beside or above the song.

**Solonoten (K81).** The moment: a singer or rhythm guitarist on stage, both
hands on the instrument or the microphone, eyes on the sheet for words and
changes. A lead part's solo tab is clutter to them; the riff they play
themselves is not. So this is a choice made once, at home or at rehearsal,
never on stage: Opmaak → *Solonoten: Verbergen*, next to *Tabs*. It
stays on this device like *Tabs* and *Grepen* and applies to every song on
the sheet, Podium and the member's own paper and setlist prints. Only the
staves of a solo go (DESIGN §4 *Solos*: a `[Solo]` section, or under a
`Solo:` line); the header (marked *solonoten verborgen*), its chords, bars
and notes stay, so they see the solo coming and how long it lasts. With
*Tabs: Verbergen* every staff is already gone and Solonoten is greyed out.
Taps from the open song: 2 at 1440 and at 390 (Opmaak, Verbergen; J40), 4
from `/` with Liedjes and the song; monthly at most, within its budget of 4.

**Binding.** The holes need room beyond the margin: text starts 22 mm from
the punched edge for 2 and 4 holes (ISO 838: 12 mm in, 80 mm apart) and
18 mm for 23 rings. The binding gutter is what is left after the margin
(none when the margin already clears it). The fit counts it: pages are
narrower by the gutter, so a song may get smaller text or another page,
and the preview shows that before printing. The page carries its own
margins and gutter; `@page` only sets the paper size with no margin of its
own. A browser's `:left`/`:right` page margins would follow the browser's
idea of the first page, not the set's sheets with their blank backs, and
would shift the ink drawn on the sheet; the pages already know whether
they are a front or a back.

## 4b3. Bekijken, Proberen and band changes (built Dec 2026)

**The edit model** (decided 16 Dec 2026). Research inventoried about 35
kinds of change in the app; each lands on one of five levels:

- **Bekijken:** a personal view, with a chip "… · alleen voor jou ×".
- **Proberen:** a try-out bar, Terug on the left, *Toepassen voor de band* on the right.
- **Concept:** a private draft (later).
- **Voorstel:** a change others accept (existing threads).
- **Bandwijziging:** a labelled revision plus an undo toast.

Decided in the dialog:
1. **Song page −½/+½ = Bekijken**, remembered per member per song (account
   level) and also applied in Meespelen and Podium. *Toepassen voor de band*
   opens Proberen, then saves one revision labelled "Getransponeerd −1" (text
   and grips together) with an undo toast. Setlist ± stays per gig, labelled
   "voor dit optreden".
2. **Scope labels everywhere:** "voor de band", "alleen voor jou", "alleen op
   dit apparaat". One shared undo toast for every band change (undo = a new
   revision on the current state).
3. **Grips in revisions:** the grip sheet is saved with the text in each
   revision, in one transaction. Revisions are labelled by kind; the
   10-minute merge stops when the kind changes. History compare shows a text
   and chord diff, and restoring goes through a preview.
   The save button keeps the time of the last completed revision in the
   editor head, also while typing on a phone. It opens history or a pending
   conflict. The latter shows who saved when and the same comparison as
   history. A manual merge requires a choice for each differing line. Esc
   postpones resolution and leaves the draft intact.

   **Gegevens** in the editor or the facts row edits just the header as one
   undoable text change. Entering a key here does not transpose the score.
   Tab on a chord, section or field opens its actions; Esc returns to the
   source. Help groups examples by notation. Import uses two pages: choose
   a source, then review the editable draft beside the options (above them
   on phones). Closing an edited draft requires confirmation.

   On a phone or tablet, *Blad* temporarily shows a continuous sheet at
   the source row being edited. *Tekst* restores the selection and scroll.
   This does not change the desktop pane arrangement. Tap a lyric or the
   space beside a chord to choose *Aanpassen* or *Kanttekening*. The first
   opens the same text dialog as Podium at that line. A successful edit
   uses the editor's undo and revision path, with the save time visible on
   the sheet. Tapping the chord symbol itself still opens its grip.

4. **Versions (fork).** *Nieuwe versie* copies the text and grips on screen
   into a new named version of the same song (DESIGN §4b). Its first revision
   has kind `fork` and records the source version and revision; the
   Bandversie is untouched. *Maak dit de bandversie*, Oude versies and
   Samenvoegen als versies write labelled marks of kind `version` and `merge`
   (same text). These three kinds are written by the server only; a client
   cannot send them. Every step has an undo toast.

Not chosen: Mijn greep and arrangementen; delete to archive and the gig freeze.

The first part (E1) as built. Each change says for whom it is.

- **Bekijken.** The song head's −½/+½ is my own view, never the band's song.
  - A chip next to them says *−1 · alleen voor jou ×*. × clears it.
  - The chord strip, the grips and the sheet show the view (makeView,
    the same path as Podium and *klinkend*).
  - The editor keeps the band's text, read-only, with a note: *De tekst
    staat in de toonsoort van de band en is op slot…* plus *Terug naar de
    band* and *Toepassen voor de band…*. Grip picks wait too (a toast says why).
  - The view is remembered per member per song in the account
    (`GET/PUT /api/songs/{id}/myview {semis, capo?}`, table `song_views`, migration 0047).
    Another member never sees it. A device-only song keeps it for the visit only.
- **Podium and Meespelen** start from my view. Podium's own ± is temporary
  on top of it, and its counter shows my view plus that. Bladeren controls
  automatic page turns and has its own reading speed. The folded player's
  audio speed and pitch controls move into the Podium toolbar when available.
- **Setlists.** A set entry replaces the member's key, including an
  untransposed entry. Podium ± adds to the entry, or to my personal view
  when I open a song on its own. The capo is mine, else the
  gig's, else the song's. Printing a setlist leaves my view out (it is the
  band's paper). The row's ± says *voor dit optreden*.
- **Proberen.** *Toepassen voor de band…* opens a sticky bar under the
  head: *Terug* on the left (or Esc), *Toepassen voor de band* on the right.
  The editor shows the transposed text with changed chords marked; the
  sheet gets an amber edge. Nothing is saved until Toepassen.
- **Toepassen** saves one revision labelled *Getransponeerd −1*, with the
  grips in the same request when the song has a grepenset (`sheet` on
  `PUT /api/songs/{id}`, one transaction). A labelled save never merges
  with autosaves (the 10-minute merge skips it). Then my view goes back
  to 0 and an undo toast appears.
- **One undo toast** (`undoToast(label, undo)` in core.ts, 8 s like the
  sheet drags, held while the pointer is on it). Undo never rewrites
  history: it saves the old state as a new change.
  - Transpose: a revision *Ongedaan: Getransponeerd −1* with the old
    grips; my view comes back. If the text changed meanwhile: *Kan niet meer*.
  - Grip picks (inspector, strip menu, matrix): the touched chords get
    their old grips back; other chords picked meanwhile stay.
  - Status chip, setlist edits (±, capo, remove, move, duplicate),
    deleting a planner event (planned again with the same fields, as a
    new event), Referentie on a take (the previous reference back).
- **Scope labels.** The save status says *Opgeslagen voor de band.*,
  *Alleen voor jou bewaard.* (a view) or *Alleen op dit apparaat.*
  (a device-only song). The setlist says *Opgeslagen voor de band.* Sheet
  layout options and pane toggles say *(alleen op dit apparaat)* in their
  tips; Instellingen already marks device overrides.

**Proberen-dan-toepassen for every band edit (J11, built Dec 2026).** One rule:
if one tap changes more than one place you can see at once, it opens Proberen;
if it changes the one thing under your finger, it saves with the shared undo
toast. Never both a confirmation and a Proberen bar.

- **Proberen** for transformations: the same amber bar, *Proberen: ‹wat› · n
  wijzigingen*, for a band transpose, *Deze greep in alle secties*, a matrix
  reset over more than one cell (*Grepen terugzetten (n)*), a collectie's grips
  for a section (*Grepen van ‹collectie›*), chords or a loop from a source into
  the text (*Akkoorden in de tekst*), Aanvullen, a history restore and a set's
  *Alles toevoegen* (*Set aanvullen*, above the set's rows). Nothing leaves the
  device while it is up: no save, draft or presence. Toepassen saves one
  labelled revision (or set revision) with the undo toast. At 390 the bar
  wraps: *Proberen · n wijzigingen* on top, Terug and Toepassen side by side,
  44 px. On a band transpose a quieter link *Als voorstel aan de band* opens
  the change proposal with the key already chosen. An invaller or coach gets
  it too (S66): their form offers only the key and says *Alleen de leden en
  jij zien dit voorstel in Overleg. Het gaat alleen door als een lid akkoord
  geeft en niemand bezwaar maakt. Geen antwoord telt niet mee.* They follow it
  in Overleg with *Voorstel intrekken*, never Akkoord or Bezwaar; at the
  deadline without a lid's Akkoord it reads *Niet doorgegaan: geen akkoord*.
- **Stale.** When the band changed the song meanwhile, Toepassen never
  overwrites: the bar says *Intussen heeft ‹naam› het liedje veranderd.* with
  *Opnieuw proberen op de nieuwe versie* (the same change on the new text)
  and Terug (the band's newer song).
- **Offline** (leader's decision, 23 Dec 2026): the button reads *Toepassen
  zodra je online bent*. The trial is kept on this device with its base and
  survives a reload; the bar says it waits. Online again it asks *Nu toepassen
  voor de band?* (and a toast names a waiting trial on another song). It never
  applies by itself; a changed base gives the stale bar.
- **Undo toast** for touches: *‹wat› voor de band.* (*… zodra je online bent*
  offline), for sheet drags, section menu steps (a save that only reorders
  sections is labelled *Volgorde* in Geschiedenis), kanttekeningen, tab
  edits, Gegevens with makers, the key hint, an import merge, a Podium fix to
  a song that is not open (shown on Podium), a grip added from Grepen, a link
  change in Bronnen, a version rename, *Automatisch* on the status, adding a
  song or break to a set. Gumming someone else's marks on the band layer
  has its own toast and history (S59). Band ink drawn without a connection
  waits on the device across a reload and is merged in online. Undo is a new revision on the current state, refused when the base
  moved.
- **Readers** (leader's decision, 23 Dec 2026): while a song is on Podium or
  played along in Meespelen (and for Samen followers), a band change waits
  behind a quiet line *‹naam› heeft dit liedje aangepast · Tonen*. It arrives
  on Tonen, when playback stops, when Podium closes or at the next song of the
  set; never mid-song. The song page and editor take it at once as before.

## 4c. Ink: stylus notes and a live pointer (agreed Dec 2026)
- **Anchoring.** Ink belongs to a section and is stored per stroke against the
  nearest source line of that section, in line/column units (the sheet is
  monospace rows × columns). So it follows the sheet in every layout: print, stage
  pages, scroll, any text size, portrait or landscape. In pencil mode each section
  is outlined as a drawing area; a stroke belongs to the section it starts in. If
  its line is deleted from the text, the stroke goes to a "losse krabbels" tray.
- **Kinds.** Lasting ink (pen, highlighter, eraser; saved with the song) and a
  live pointer that fades after a few seconds and is never saved.
- **Layers.** One layer per member plus a shared band layer; each viewer switches
  layers on/off per device.
- **Band layer history (S59, J11 decision 3).** The band layer knows who drew
  each mark. Gumming marks someone else drew there shows *3 krabbels van Bram
  weggegumd op de bandlaag.* with *Ongedaan maken* (on Podium too), and keeps
  them 30 days: the song's Geschiedenis lists them under *Weggegumd op de
  bandlaag* (*2 krabbels van Bram · weggegumd door Noor · date*) with
  *Terugzetten*, so a sheet printed later carries them again. Marks back from
  either way are still the drawer's. Gumming your own marks goes as before (the
  pen's own undo), with no toast and nothing kept.
- **Print.** Optional, off by default: one choice per device, *Meeprinten* under
  Lagen in the pen bar and *Pen* in Opmaak → Papier and the set print dialog. It
  prints the layers shown on this device, at their anchors in the paper frame
  (holes and gutter included). A set prints each song with that song's ink, also
  a song not opened on this device (its ink is fetched first; when that fails the
  song prints without). Derived from the saved layers, so nothing to keep up: a
  mark whose line is gone does not print, as on the sheet (E32). Printing for a
  bandmate (§4b4 (d)) prints the band layer and that bandmate's own layer:
  never the printing person's layer, another member's, or a private layer or
  note (E33, `layerFor`).
- **Dark pages.** On Podium Donker, Amber and Rood, and on the screen sheet in
  the dark theme, each pen colour is drawn in a counterpart that reads at 4.5:1 or
  more on the dark page (in the light's own hues on Amber and Rood), and the
  highlighter lightens the line instead of darkening it; the pen bar and palette
  show the same counterparts while Podium is up. The pen bar, its Lagen panel and
  the palette take the stage's black there too, with text and icons in the light's
  hue (white, amber or red) at 4.5:1 and the active tool filled in that hue, so
  writing a cue at night puts no light panel in the singer's eyes. Only the drawing changes: a
  stroke keeps the colour it was saved with, so print, the paper preview and
  light pages show it as drawn. Derived from the light, so nothing to keep up.
- **Input.** Pointer Events. In Tekenen a finger, the pen and the mouse all draw
  (the pen: pressure → width, barrel/eraser end erases); a finger draws also after
  the pen drew (band leader, 20 Dec, J35). Palm rejection: a touch while a stroke
  is in progress does nothing, and a pen landing on a touch stroke replaces it.
  Outside Tekenen the pen draws without a mode, on the sheet and on Podium (band
  leader, 20 Dec, P58): a still, short pen tap stays a tap (grips, the section
  panel, an edge turn on Podium), a still hold opens the menu, and once the pen
  moves the contact is a stroke from its first point. A finger scrolls and turns
  pages; Vergrendelen keeps the pen off Podium. A palette with the pen bar's tools
  comes beside the tip on hover or first contact (never under it) and fades 4 s
  after the pen; holding the pen still above the sheet brings it to the tip, the
  stand-in for squeeze and double tap, which a web page never receives. Undo: a
  two-finger tap (three fingers redo; never a pinch or pan), the button, Cmd/Ctrl+Z.
  The gum erases one stroke per tap, a double tap locks it. Ik → Instellingen →
  Weergave → Pen switches the pen's drawing and the finger taps off per device and
  says plainly what iPadOS does not pass to a web page. A stroke is on the sheet
  the moment it is lifted, also when a live reload comes in before its save.
  Strokes are simplified (RDP).
- **Live.** Server-Sent Events from the server (no deps, heartbeats for Cloudflare),
  POSTs upstream. The same channel later carries presence and stage follow.
- Ink is band-only, like lyrics: never in public or scat views.

Live channel (built): `GET /api/live` is an SSE stream per device and band
(in-memory hub indexed by band, 25 s heartbeats that renew the reconnect delay, streams recycle after 12 to
15 min, each asks for its own reconnect delay of 2 to 10 s, spread wider
with many streams open: about 250 a second come back after a restart). The tabs of one
member on one device share it: a Web Lock elects the leader tab, which holds
the EventSource and passes every event on over a BroadcastChannel; the other
tabs report whether they are visible, where they are and what they do, and the
leader announces the device as one page (visible when any tab is; the busiest
visible tab's place, else the one looked at last). Closing the leader hands
the lock and the stream to another tab. Browsers without Web Locks or
BroadcastChannel keep a stream per tab. A stream that fails outright (503 at
the server's `-live-max`, a proxy error during a restart) is retried after a
random delay that doubles up to a minute. The
server publishes `changed {topic, path, by}` after every successful mutating
API call, so open pages refresh at once; `POST /api/live` relays ephemeral data
(`{data}`) and page location (`{where}`, plus `{doing}`) for presence. Pages identify
themselves with `X-Akkoord-Client` to skip their own echoes. The top bar shows
one dot per other member online, ringed when on the same page.

Presence detail (built 16 Dec 2026). Each page sends its app path (`where`,
must start with `/`, at most 120 bytes) and an optional activity (`doing`:
`edit` while the song editor has typing from the last half minute or unsaved
changes, `play` while Meespelen plays, `sing` during playback in Meezingen,
`practice` during a timed drill, `record` while recording, `listen` while the
recording player plays). Closing Meezingen while playback continues returns
to `play`. Browsing the practice list or pausing a song sends no activity of
its own. The server checks both and relays them
only within the band and only to lid and invaller; aanhang get who is there,
nothing more. It never sends titles: each viewer names the path from what
they may open themselves (`GET /api/songs/{id}`, `/api/setlists/{id}`,
`/api/recordings/{id}`, the channel, plein and space lists), cached 5 minutes
and dropped on a `changed` ping. What can't be named shows only its area.
The server already narrows what each viewer gets (W98): a recording or a
conversation reaches only the members who may open it as its path; everyone
else gets its area (`/opnames`, `/overleg`) and no activity, so nobody learns
that a private round exists or that someone listens to it. Songs, sets, the
planner and the other band pages every full member opens travel as they are;
a page of another kind travels as its first segment only.
- **Dot tip:** "Anna · Liedjes: Maybe in Time", "Anna · Setlijst: Paaspop",
  "Anna · Overleg: #algemeen", "Anna · Plein: Gear", "Anna · Agenda",
  "Anna bewerkt Maybe in Time", "Anna · Opnames" (a recording the
  viewer can't open: no activity either), "Anna · eigen instellingen" (Ik pages), "Anna heeft
  Akkoord open" (switched off, or an unknown path). Same page adds "(op deze
  pagina)".
- **Click a dot:** a menu-style popover *Nu in Akkoord*: everyone with their
  line and avatar, *Ga erheen* under the ones the viewer may open (an item
  they can't open goes to its area; Ik pages and Beheer have none).
- **Song editor:** "Anna bewerkt dit liedje ook. Wie als tweede opslaat,
  krijgt de keuze welke versie blijft." above the strip while a bandmate is
  *bewerkt* on the same song (not drawn while on stage).
- **Ik → Contact en blokkeren → In je band:** *Laat mijn band zien waar ik ben in
  Akkoord*, on by default (`accounts.show_where`). Off: the page sends neither
  where nor doing, the server drops them anyway (open pages at once), and the
  band sees "heeft Akkoord open".

Presence states (built 18 Dec 2026). Presence answers "who can I reach now".
- **Visible page:** as above, with where and doing.
- **Hidden page** (another tab, the window minimised, the phone locked while
  the browser keeps it): the page keeps its stream as `away=<ms when last
  visible>`. The dot stays, dimmed; the tip and list say "Anna · op de
  achtergrond", never where or doing, and have no *Ga erheen*. It counts as
  online in the band list.
- **Just left** (the last shown page's stream dropped: closed, frozen,
  offline): "Anna · net nog hier", dimmer and grey, for 10 minutes
  (`-presence-grace`), then gone. A stream that comes back within 3 seconds (a
  tab switch, a reload, the 15-minute recycle) shows nothing in between.
  Signing out or being removed shows no mark.
- **Forgotten tab:** a hidden page counts for one hour after it was last
  visible (`-presence-away`). Then the server drops it from presence and sends
  that page `away`; the page closes its stream, or keeps it as `bg=1` only for
  this device's notifications. Showing the tab again brings the member back.
  A frozen page that can no longer react is dropped by the server all the same.
- Privacy and tiers apply as before: aanhang see who is there and the state,
  never where; with "Laat mijn band zien waar ik ben" off the visible state
  says "heeft Akkoord open".
- Cost: each hidden tab holds one stream (25 s heartbeat) for at most the
  away limit, counted in the 400-stream cap; mobile browsers usually end
  hidden streams sooner, which shows as "net nog hier".

### Bezetting

Start at the song's actions or context menu. A fixed lineup needs no edits. Change an exception for the song, arrangement, set or evening, or revert to the inherited choice. Set and rehearsal summaries surface gaps. Attendance helps a musician decide whether to offer. Use the same part in *Oefenen* and keep each player's progress private.

## 4d. Oefenen: work list and chord-change drill (built Dec 2026)
- **Personal.** The work list and drill scores belong to the member; nobody
  else in the band sees them (no band totals are shown). `/api/practice`
  returns only the caller's own items and drill scores, plus the band's next
  gig (nearest future *optreden* with a setlist).
- **No scheduling.** A first version had SM-2 style ratings and a computed
  "Vandaag" queue; its defaults and weights were untuned guesses, so it was
  replaced (Dec 2026) by a plain list the member controls.
- **Jouw voorbereiding** (U62, relabelled U99b): a ring per upcoming gig with a setlist (up to three,
  nearest first; the first one large, with *Start sessie* beside it): "Jij: 2 van 7
  afgevinkt voor vr 25 dec", place, setlist and days to go. It never says
  *klaar*: that word is the song status, and the band's readiness lives on
  Band → Overzicht. It counts only the member's own ticks for that gig, read
  from the one list (§4ap), never compared with anyone: a song counts when its
  Leerlijst row is ticked, or when every werklijst item on it is done. When the
  member's Leerlijst is for that day, the ring counts the Leerlijst; otherwise
  every song on the setlist. A tap on the ring lists the songs with their state
  in words (afgevinkt, op je leerlijst, op je werklijst, nog niet afgevinkt) and
  *Afvinken* for a song not ticked yet (its Leerlijst row, or a ticked row for
  the whole song, said in a toast and reopened under *Klaar*).
- **Leerlijst as a group** (§4ap): the band's songs for this member are the
  first group of the werklijst, ticked with the same tick.
- **Oefenronde** starts from the filtered list, the next gig or both. *Verder* returns to the current exercise in this tab. Skipping and pausing leave the list untouched. A running timer is never restored.
- **Werklijst** (`/oefenen`): synced collections, individual changes, songs or song sections (`''` = the whole song)
  that need work, each with an optional short note ("bridge: wissel naar F#m",
  "tempo 100 halen"), in the member's own order (up/down). Added from the song
  bar (list button: a small bar with section and note), from a section's
  context menu, from the list itself (one search field over songs and
  collecties; picking one opens part, section, note and *Op werklijst*), or
  in one click from a weak drill.
  Adding an existing target reuses its open item. Different parts of one song stay separate. Offline edits replay in order and conflicts require a choice. Tick an item off and it moves
  to *Klaar* with the date; it can be reopened (back at the end) or deleted
  (two clicks). Songs on the next gig's setlist get the label "optreden over
  N dagen"; that is a label only, nothing is reordered. Tap an item → the song
  opens on that section (`/liedjes/N?oefen=Refrein`) with the work-list bar,
  where it can also be ticked off. Server: `work_items` (migration 0014).
- **Trainer** (was *Wisseltrainer*; docs/PRACTICE.md): practise any **bron**
  — a song or one section, a setlist or the next gig (with each song's gig
  transpose and capo), the werklijst, or a collectie — with the grips this
  member uses (song/section grepenset for their instrument, as everywhere).
  Three drills on one engine (current grip big, the next beside it, optional
  click with one bar count-in, 1/2/4/8 beats per chord, 30 s to 5 min; Space,
  Enter, PageDown or arrows start and stop, for a foot pedal):
  *Wissels* (unordered pairs, merged across songs, hardest first by the
  fretting-hand heuristic: fingers that move, barre in/out, position shift,
  stretch, a new bass string; unknown grips count as medium), *Reeks* (a
  section, or a collectie in its order, as a loop) and *Door elkaar* (random
  wissels from the bron, hard and frequent ones more often). **No scores:**
  a drill remembers only its tempo, per grip shape (vorm), so the same two
  grips start at the same tempo in any song; without one it starts at the
  song's `Tempo:`. After a drill: *Nog een keer* at −4 / same / +4 BPM, and for
  a wissel *Op werklijst* (the pair with its source). *Bewaar als collectie* turns a derived bron into a personal
  collectie. Entry points: the song bar (*Oefen deze grepen*), a section's
  context menu (*Oefen de reeks van deze sectie*), the setlist (*Oefenen*),
  Grepen → collectie (*Oefenen*), werklijst rows. On a collectie the trainer
  also offers *Waar zit deze reeks?*. URL:
  `/oefenen?bron=song:N|setlist:N|gig|lijst|coll:<id>[&sectie=…][&oefening=wissels|reeks|mix]`.
- Code: pure `music/practice.ts` (list order, gig cue), `music/changes.ts`
  (difficulty), `music/vorm.ts` and `music/bron.ts` (bronnen, wissels,
  reeksen, gig transpose, door elkaar, tempo memory), UI
  `app/practice.ts`, server `store/practice.go`, `server/practice.go`.
## 4d. Opnames: session recordings (built Dec 2026)

**Practising with Sporen.** With a ready set, open *Sporen* from the
recording, *Nu speelt* or the expanded player. Single-file versions let the
listener keep their place while they try a backing track or the vocals alone.
Download the full recording or a published take for offline use in a local
player. Selecting a chapter of a longer source leaves the download at full
length. In *Meespelen*, choose *Referentie-take*, *Nieuwste take*, *Mijn favoriet*
(the latest one you rated Goed), or a specific chapter. Originals and takes with
ready Sporen offer presets and a mixer. Changing the mix keeps position,
speed and loop within the chapter. Mixer faders reset on reopening. *Meezingen* prefers a dedicated karaoke or
backing track when there is one. The custom mixer needs
four simultaneous streams. *Alles* switches back to the original. A missing
worker leaves the ordinary player available without showing endless progress.
For a connected worker, the player shows whether a recording is queued,
running or ready. The uploader or a helper may retry a failed separation.
For a deferred recording, *Sporen maken* asks for confirmation because
the whole recording will be processed, including when listening to a chapter.
Requesting separation preserves the audience of the original.

**Beheer → Machines → Sporen.** With the private listener
configured, this card shows backlog totals across all bands and the worker's
latest device samples. Expand a device to read its seven-day profile in
server time. *Vernieuwen* refreshes counts and activity while keeping the
expanded device open. A disconnected worker hides stale progress. No titles,
recording identifiers or audio are included.

**Session actions and the rehearsal journey.** Use the row buttons or
right-click, long press or press Shift+F10 on a focused session. The menu
uses only visible, currently enabled actions. Escape returns keyboard focus.
Playback keeps its direct transport controls. The chapter strip shortens long
titles while the list keeps them in full. A shared whole recording can have
rateable chapters even when nobody has published separate takes.

Keep the planner's reverse-answer gesture and native link menus on rehearsal
and practice songs. From the agenda, *Op mijn werklijst* adds a private
practice item. Follow the toast to *Oefenen*. Tab leaves a note editor and
Escape cancels it. On stage, use the close button or Escape. No extra menus
are needed for these steps. Chat message actions and member mentions belong
to the conversation. They do not notify people who have yet to vote.

- **Where.** Rail item *Opnames* (`/opnames`, `/opnames/{id}`, `/opnames?dag=YYYY-MM-DD` opens
  the upload form for that day); the planner's day inspector lists that day's recordings with
  *Opname toevoegen* (a sessie as one row); a song's *Opnames* button (song bar) lists its takes.
  Model, API and analysis: DESIGN §9; how takes surface: docs/TAKES.md.
- **The library** (`web/src/app/reclib.ts`, drawn by `recsongs.ts`). Opnames is per song only
  (K27; band leader's decision, 20 Dec 2026): the page is *Liedjes*, and the past evenings,
  recorded or not, are in Agenda → Geweest (§4au). There are no other modes: the earlier
  *Sessies* and *Mijn bronnen* modes, the *Rijen | Raster* views, the *Filters* sheet and the
  flat table are gone, and a stored choice for any of them is ignored. What the page holds is
  described under *Where things are* in the Opnames section below (*Opnames opens on Per
  liedje*): one search over three scopes, *Per liedje*, *Hele opnames* and *Jams en losse
  stukken*, with their totals, 20 groups a page, and search, scope and page in the URL
  (`?scope=whole`, `?page=2`, `?q=…`). Enter in the search opens one song (at the take of a
  named month) or the only matching recording; ↓ moves from the search to the song rows and
  ↓/↑ between them; Enter or Space opens a row. For a lid or invaller, *Video's*
  (`?weergave=video`) shows the band's videos in place of the list.
  - **Divider.** With something open (a recording, a night, the editor) the library is a
    sidebar with the app's splitter (`dragWidth`, `--rlw`, default 400 px, remembered per device);
    its *Bibliotheek inklappen* button folds it away, *Bibliotheek tonen* brings it back. On a phone it
    is one column and the detail is a full page with *← Opnames*.
    The open night owns its archive and playback actions. When the source player is expanded,
    *Bewerken* lives with that source. *Bron bewerken* remains useful when
    the player shows a different take or the source is collapsed. Add photos
    from the session album.
  - **The editor lives in the night page.** On desktop and tablet *Bewerken* switches the night page
    into edit mode in place, beside the library (not modal; the library stays usable and
    resizable); on a phone edit mode is the full window, *Klaar* back.
  - **Verder werken and Archief are sections of Liedjes, never a mode** (S88, A1 proposal 1G),
    for a lid or invaller, and only while the search is empty. *Verder werken (n)* sits folded at
    the top, only for the member's own and helped sources: an interrupted upload (opens its
    upload page), a cut night with pieces not shared yet or changed since (opens the editor). An
    uncut night is not in it: Hele opnames already puts it first as *Nog op te delen*; home
    recordings and tracks stay where Per liedje and Jams list them. *Archief (n)* sits folded at
    the foot, with the line **"avonden die de band niet meer nodig heeft. Hun takes staan niet
    meer bij de liedjes, behalve favorieten en referenties. Terughalen kan altijd."**: the
    archived nights the member sees a recording of (a night with only someone's private round
    never shows), newest first, 40 at a time with *Meer uit het archief*, each with who archived
    it and when, its number of takes, a link to the night page and *Terughalen*. Both fill in
    after the list, without redrawing it. When the lists are empty but something is unfinished or
    archived, the page shows these two sections around one line in words (*Alles staat in het
    archief (hieronder).* when the archive holds it).
  - **Archiveren** (16 Dec 2026: archiving is a manual step that marks a night as no longer
    relevant and unlinks its takes, except favourites, kept ones and references). It sits in the
    night page's header (any lid; the server refuses others), and the same place says
    *Terughalen* for an archived night. Nothing archives by itself and nothing is deleted.
- **The night page: one session page** (16 Dec 2026: links to a session led to
  different, disjointed views, the editor or a list of only the published takes; decided: one night page, the editor inside it, takes first
  on a phone). Before, there were three: the night (`/opnames/sessie/n…`), a publisher's batch
  (`/opnames/sessie/{batch}`, only the published takes) and the recording's own full-screen
  editor (`/opnames/{id}`). Now there is one page (`recordings.ts` `drawNight`), top to bottom:
  - **Header** (`#rnHead`, `reclib.ts` `nightHtml`): the cover slot, date · part · event · setlist,
    *n takes* · length · who, *Nieuw* / *Gearchiveerd* / *Eigen ronde* chips, the photos chip, and
    *Alles afspelen*, *Bewerken* (uploader and helpers), *Archiveren* (lid). Under it the night's
    photo album (`#rnMedia`, media.ts), mounted once per night so redraws keep it.
  - **The whole recording** (`#rnRec`): the player of the night's recording the member sees (the
    one shared with the band, else their own source): waveform with chapters, transport, comments.
    Several recordings, or a take opened: buttons to pick (*Bron*, *Hele opname: …*). On desktop
    it is expanded; on a phone it is one line above the takes (play, *Hele opname · 2:10 ·
    2 hoofdstukken*, the name) that expands on tap.
  - **Takes** (`#rnTakes`): every take of the night grouped by who published it, each group with
    its line (*Gepubliceerd door Anna: "…"*); play buttons, *Alles afspelen* (a queue in the mini
    player). The take playing, or the one opened, is highlighted.
  - **Edit mode in place.** *Bewerken* (header, player, library) switches the same page: the editor
    (`recstudio.ts`, everything it does) takes the recording's place, header and takes stay, the
    library stays beside it; *Klaar* returns to view mode. On a phone edit mode is the full
    window. Deep links: `/opnames/sessie/{night}/bewerken` (`?rec=` for another recording than
    the night's own) and `/opnames/{id}/bewerken`.
  - **URLs.** `/opnames/sessie/{night}` (`?rec={id}` another recording in the player,
    `?groep={batch}` a publisher's group highlighted and scrolled to). `/opnames/{id}` is the same
    page with that recording in the player (a take highlighted among the takes); a recording
    whose night can't be loaded (no day) gets the same page with only its recording. Old batch
    URLs `/opnames/sessie/{batch}` redirect (`GET /api/sessies/{id}` gives its `night`).
  - **Every link lands here:** a library row or card (*Bekijken*), a take line (it plays in the
    mini player and is highlighted), the *Sessie* pill and the date under a take
    (`takepills.ts` `sessieHref`: night + `?groep=`), the planner day's sessie row, the sessie card
    in Algemeen, the song's Opnames panel (`/opnames/{id}`).
  - Opening it reads its publications. Gemist has a separate acknowledgement. Privacy, tiers and archive are unchanged: the
    page shows only what the library gives the member (aanhang: its takes, no recording, no
    *Bewerken*). **A private source opens in edit mode** for its uploader and helpers (from
    *Mijn bronnen*): the source is a workspace.
- **Names: song first, then a subtitle** (Dec 2026: once a take is linked to a song, its
  title describes the attempt, such as *first try* or *warmup*; for an unlinked song the title is
  the song's name). One rule (`web/src/music/takename.ts`, mirrored in Go by
  `store.TakeName`) names every segment and take:
  - **Linked to a band song:** the name is the song's title, live (a rename follows); the
    segment's own title is a grey subtitle: *Mr Magic · warmup*. A title equal to the song's
    (older data) is no subtitle; *Mr Magic: warmup* or *Mr Magic (warmup)* gives *warmup*. Never
    *Mr Magic: Mr Magic*.
  - **Not linked** (a cover off the list, a jam): its own title is the name (*Superstition*), else
    *Naamloos* / *Nummer N*.
  - In the editor's segment card a linked segment shows the song as its heading (with key, tempo,
    status, artist) and the field becomes **Ondertitel** (*bv. eerste poging, warming-up*); unlinked
    it is **Naam van het stuk**. After publication the uploader can rename
    an unlinked take from *Jams en losse stukken*. Both the source chapter
    and the take keep their IDs. Pending cuts must be reviewed first.
    Linking clears an automatic title (*Nummer 3*, the old song's
    name) and keeps one typed by hand as the subtitle.
- **Context pills** (`web/src/app/takepills.ts`, class `.tpill`, line icons, no emoji): small
  chips on a take that say where it comes from and go there: the **song** (*Referentie* when it
  is the band's reference), the **sessie** (*Sessie 12 dec*), the **event** (*Repetitie 12 dec*,
  to the planner), the **setlist**, **Bewaard**, **Favoriet** and the **uploader** (to the
  members). They wrap on a phone. Where: the Opnames list (in a sessie group without the ones the
  group already says; all of them in *Per liedje*), the take page header (with the song's key
  facts), the sessie page, the song's Opnames panel (its event and setlist; the date links the sessie), the mini player (and so
  the setlist's *Luisteren* queue), Overleg recording cards and the *Delen…* picker, the share
  dialog *Delen met andere band*, ⌘K search and the planner day (a sessie lists its takes). A
  pill only shows what the viewer already sees: it comes from a recording the server let them
  see, and never names or links a take's source. A card in a space shared with another band gets
  the name and subtitle, no pills.
- **Loose recordings and Sporen** (16 Dec 2026: members also upload takes made at home,
  a song's original, karaoke or instrumental tracks; docs/TRACKS.md).
  - **What it is.** The upload form starts as *Een avond* (S54, 23 Dec 2026: a member after the
    rehearsal has one file and one intent), dated from the file and ready to upload at once. *Wat is
    het?* shows only *Een avond* (with repetitie, optreden, jam, soundcheck to tick when wanted); the
    rest waits under *Iets anders*:
    - *Studio*, *Idee*, *Thuis* (a take of ours, linked to a song, no night), *Les*, *Origineel*;
    - *Instrumentaal*, *Karaoke*;
    - *Losse sporen*: each file gets its part; several files at once are one stem group.
  - **Defaults.** *Opname toevoegen*, a planner day and audio files dropped on Opnames start as an
    evening (the open night's, or the file's date). The song's panel (and its Sporen buttons) open
    `/opnames?nieuw={kind}&liedje={id}` with the song preset and the kind preset; without a kind,
    *Iets anders* is open and Uploaden waits for the choice.
  - **Eigen werk and rights.** A home take or a stem has the *Eigen werk* tick (on for a home take). An
    Origineel, Instrumentaal or Karaoke shows the rights note: it stays inside the band, like the
    lyrics.
  - **Losse opnames.** A recording without a night (a home take, an idea, a song's track) is
    listed with its song in *Per liedje* when it has one, and in *Jams en losse stukken* when it
    belongs to no song; the search finds it by name in both. The earlier *Losse opnames* section
    under *Sessies* and the *Soort* filter left with the session mode (K27).
  - **Its page** is the night page without a night (the recording without a night). It has the kind
    chip, *Hoort bij {song}* and *Eigen ronde* until *Publiceren voor de band* (the whole recording,
    one step). The actions are those of a take: Favoriet, Referentie (a home take, published),
    Bewaard, *Delen met andere band…* (only own work), *Soort en liedje…* (rename, another song,
    another kind, part, eigen werk; uploader and helpers), *Bewerken*, Downloaden and Verwijderen.
  - **Editing and playback.** *Bewerken* opens the same editor in place (trim, chapters, levels). An
    upload does not drop you into the editor; a session upload still does. Playback is in the mini
    player and *Nu speelt*.
  - **Sporen** in the song's Opnames panel, under its versions:
    - Origineel, Instrumentaal and Karaoke, each with play, or *Toevoegen* when there is none;
    - each stem group (*Stemmen · n partijen*) with its parts;
    - *Stemmen toevoegen* and *Thuisopname toevoegen*.

    A home take is one of the song's versions (its chapter is the song).
- **Upload.** Pick a file → name (from the file), date (from the planner link, else the file's
  date), day part, planner event (preselected when the day has one), setlist → *Uploaden*.
  Progress for upload and analysis side by side; the page asks before closing during an upload;
  a broken-off upload shows "onderbroken". After file selection the client
  verifies every received byte in blocks before sending the remainder.
- **A field recorder's file (U97a).** The bass player recorded the whole rehearsal on a handheld
  recorder and pressed MARK between songs and where something went wrong. The next day he
  uploads the long WAV the usual way (Opnames → *Opname toevoegen* → file → *Uploaden*: 2 taps
  and the file picker, at 390 and at 1440; nothing new to tap). When the upload completes,
  the MARK presses are markers on the chapters, exactly where a browser recording's
  *Markering* presses land: named by the recorder's own label, else *Markering 1, 2…*; a mark
  in a stretch the analysis skipped gets a chapter of its own, and on a recording that already
  has chapters they arrive with the proposal. When the file carries a Broadcast WAV start time
  that fits the night (not a factory date, within two days of the chosen day or the upload),
  the recording's clock uses it, so photos of the evening land in the right place on the
  waveform and *Foto's op de tijdlijn* says the start came from the recording device; a reset
  clock or a DAW export keeps the file's time. Nothing else changes on screen, and the
  recording stays in the uploader's own round until shared (DESIGN §9, *Recorder markers and
  start*).
- **Eigen ronde, Meekijken, Hele bron delen.** A new upload or browser recording is only yours
  ("Eigen ronde" badge, a note above the editor saying who sees it): edit it in peace.
  *Meekijken* lets named bandmates view and edit it. Under *Meer*, *Hele bron delen*
  explicitly confirms sharing the entire source, including skips. Visibility
  and publication change together after a successful save. Open pages get a notice, the rail's *Opnames* gets a count of
  unread recordings, lists and the planner day mark them *Nieuw*, the planner grid marks days
  with recordings. Opening one marks it read. Only the uploader shares, invites and deletes a
  private round; *Terug naar eigen ronde* (uploader, confirmed) takes a shared one back.
- **Selectie publiceren** (the uploader's primary action; *Hele bron delen* shares the whole
  file as it is). One recording per song: a dialog lists the chapters with what each keeps once
  the skips are out and its state, *Alles kiezen* / *Niets kiezen* and the total; *Selectie
  bewaren* only saves the choice (unchecked chapters show "niet in selectie"), *Publiceren voor
  de band* makes every checked chapter its own small recording (a take of that song): the server
  cuts them (progress above the editor; the tab may close), or without ffmpeg this browser does
  and uploads each. The action lives in the **editor's toolbar**: *Selectie publiceren (n)* for
  songs picked there, *Bijwerken (n)* when published songs changed since, otherwise *Selectie
  publiceren* opens the dialog with the saved choice. Each song segment carries a **chip**
  (*niet gepubliceerd*, *gepubliceerd →* linking to its take, *gewijzigd*, *uit de band*) in the
  segment list and its card. The first time, the dialog also asks for a line for the band (optional) and
  *Ook in Algemeen plaatsen* (on): a sessie card in Algemeen, posted as you, live as more songs
  join. The band gets one notice (and one toast) per sessie; a take has a *Take* badge, its own waveform, comments
  and favourites. *Bijwerken (n)* republishes the changed ones in place (comments and favourites stay; timed comments move along). Publishing
  again without changes says *al gepubliceerd, ongewijzigd*. On a take, the uploader has *Uit de
  band halen* (kept, back when published again). Only the uploader and the source's helpers
  see *Bewerken* on a take; the rest of the band adds markers and comments. On any take:
  *Referentie* (the band's version of the song, one per song, any member; the take says who
  picked it and when) and *Delen met andere band…* (a space channel; only takes cross).
- **The source's listening view is minimal**: the player, one summary line (*5 nummers
  gepubliceerd · neemt 120 MB in*), *Bewerken* (primary) and *Downloaden*; *Meekijken*, *Hele bron
  delen* and *Hele opname verwerken…* under *Meer*. Only the uploader can process a source
  with published takes. The confirmation lists the retained recordings and their
  favourites and references. It explains which audio, edits, comments and unpublished
  parts will disappear. *Annuleren* keeps the source. *Bron definitief wissen* opens
  the first retained take and marks the batch *Sessie verwerkt* for its uploader.
  Other recordings from the evening stay as they were. No further cuts can be made
  from that source. Archiving an evening only changes its place in the library.
- **A take's page is a listening page**: title and subtitle, pills, the player, *Favoriet*,
  *Referentie*, *Bewaard*, *A/B vergelijken* (the song's versions), *Delen met andere band…*, the
  conversation; *Downloaden* and (uploader) *Uit de band halen* under *Meer*; *Bewerken* only for
  the uploader and helpers.
- **Bewaard en Archief.** *Bewaard* (heart) on a recording, and on each chapter for a keeper take.
  Recordings older than half a year that nobody kept, made a favourite or picked as a reference move to a collapsed
  *Archief* under the list; nothing is thrown away.
- **Wijzigingen bekijken** (recording and editor). The badge counts net edits since the member’s last review, initially since the first visible edit. Compare in source time with the original outline above and the new layout below the waveform. Use ←/→ to step, V/N to play *Voor* or *Na* with that revision’s skips and levels, and Space to toggle playback. On phones the comparison card spans the width above the waveform. *Terugzetten* restores one change as a new save against the reviewed revision. A stale save requires reopening. Closing or pressing Escape leaves review pending. Only *Klaar* on the final item or *Alles gezien* marks this revision reviewed.
- **Editor** (`/opnames/sessie/{night}/bewerken`, `/opnames/{id}/bewerken`, `web/src/app/recstudio.ts`; rebuilt Dec 2026 after "that
  song editor after upload… needs a lot of work… can't even scroll anymore"). It lives in the
  night page (edit mode, see above; a full window on a phone): *Terug* and *Klaar* go back to
  view mode (the route and the browser's back button too), *Bewerken* opens it, and a finished
  upload or browser recording lands in it. Listening stays the simple view; everything that changes the
  recording lives here. Layout, top to bottom:
  - **Top bar:** name, the *Privé bron* badge while the recording is your own round (and, once
    songs were published, *Gepubliceerd als …* links to the takes; on a take, its uploader sees
    *Editie van …*), save state, `?`, *Klaar*.
  - **Transport:** previous/next segment, play, time, J/K/L, *Herhalen* (the segment), speed,
    *Speel zoals de band hoort*, a level meter and the volume chip.
  - **Toolbar** with named verbs, each with a plain-Dutch tooltip and a **preview** while you point
    at it or tab to it (a ghost lane on the waveform plus "Voorbeeld — …" under the toolbar):
    *Splitsen* (at the playhead), *Samenvoegen* (with the next segment), *Overslaan* (on/off for
    the band), *Koppelen* (to a band song), *Liedje maken* (a pause becomes a song),
    *Verwijderen* (a song becomes a pause; the audio stays), *Selectie publiceren*, *Naar stilte*,
    undo/redo, zoom −/+, *Segment*, *Alles*.
  - **Overview** of the whole recording with the visible window: drag it to pan, click to jump.
  - **Main waveform**, as tall as the window allows: a ruler (drag it to scrub), the segment lane
    (songs in colour, pauses grey, skipped parts hatched), detection suggestions as dotted
    outlines. The waveform is drawn at the level the band will hear and turns red where it would
    clip.
  - **Side panel** (below the waveform under 860 px): the selected segment (name, band song,
    begin/eind as typed times with −/+/"= afspeelpositie", *Overslaan bij luisteren*, volume in
    dB, markers, *Afspelen*, *Knip beluisteren*), *Selectie voor een eigen opname*, *Niveau*,
    *Voorstel*, *Alle segmenten*, *Gegevens* (day, part, event, setlist, *Liedjes uit de
    setlijst*).
- **Segments.** One timeline that is always fully covered: every stretch is a **song** (a
  chapter) or a **pause** (talk, tuning, silence), and either can be skipped for listeners (a song
  only partly). Splitting a pause is allowed (to skip half of it). Pure model:
  `web/src/music/timeline.ts`.
- **Versie.** When the linked song has multiple versions, choose the arrangement played in this chapter under *Liedje*. Undo and redo include the selection. Changing songs drops the old version.
- **Edges.** Drag any boundary (hit zone 12 px, a touch finger more); it snaps to the quiet point
  within 1,5 s when let go (*Naar stilte*, Alt for exact). Click a boundary to choose it, then ←/→
  move it 0,1 s (Shift 1 s, Alt 0,01 s).
- **Navigation.** Wheel or two-finger trackpad scroll pans when zoomed in (zoomed out fully the
  page scrolls); Ctrl/Cmd + wheel or pinch zooms at the pointer (also Safari's gesture events);
  dragging the background pans, a click seeks and selects, dragging the playhead or the ruler
  scrubs (audibly), a double-click fits the segment. Zoom stops at 2 s across and the whole
  recording; the view always stays inside the recording and follows the playhead.
- **Playback.** The editor plays everything, skipped parts included, so scrubbing into a skip
  is heard. *Speel zoals de band hoort* applies the skips. The listening view keeps skipping.
- **Niveau** (open by default): *Normaliseren* (on: the server's loudness-normalised copy when
  ffmpeg made one, otherwise a browser gain that brings the loudest point to −3 dBFS, at most
  +30 dB), *Volume hele opname* −24..+24 dB (slider, number, −3/+3/+6/0 buttons), the peak after
  gain and *Oplossen* when something would clip (lowers the volume until nothing does), and the
  per-song volume in the segment card. Everything is saved in the edit document and heard
  through Web Audio (with a limiter); server renders apply it too.
- **Voorstel.** A new analysis (*Opnieuw voorstellen*, the sensitivity sliders) never replaces
  your edit: it lists the differences as suggestions (*Overnemen* / *Negeren* per suggestion, or
  all at once), drawn as dotted outlines on the waveform.
- **Selectie publiceren als eigen opname.** Shift/Cmd-click songs in the lane or list,
  or tick them in *Alle segmenten*; the toolbar button counts them and a card lists them with
  their length. The action saves and hands the chapter ids to the publishing code (the
  `akkoord:edition` event, `{recording, chapters}`), which opens the *Selectie publiceren* dialog
  with those songs ticked: each becomes its own take for the band (below); the source and its
  audio stay private.
- **Keys** (`?` shows them): space, ←/→ (seek, or move the chosen boundary), Shift+←/→ segment,
  Alt+PageUp/PageDown selects the previous/next segment, Tab moves between controls, S split, V merge, O skip, N new song, Delete remove, A hear the nearest cut,
  B band playback, M marker, R loop, J/K/L, +/−/0 zoom, F fit, Home/End, Ctrl/Cmd+Z and
  Shift+Ctrl/Cmd+Z, Esc. Right-click (or long-press) a segment for its actions.
- **Listening.** Play/pause, previous/next chapter, ±15 s (one skip pair, band leader's decision, 23 Dec 2026; ←/→ keep their 5 s step), speed 0.5–1.5× (pitch kept),
  Toon en mix, volume, *Herhalen*, *Markering* and a comment on the bar. The bar's ⋯ (S54, 23 Dec
  2026) holds what a member practising rarely needs: *Klik* (the click over the take) and
  *Alles afspelen* (do not skip; also plays the full file instead of the band's condensed version;
  only when the recording has skips or a condensed version). Listening always follows the
  recording's own level (the editor's *Niveau*: the server's even-volume copy, or the browser's
  normalising gain); the per-listener *Genormaliseerd* / *Origineel* toggle is gone. Ctrl/Cmd+wheel
  or a trackpad pinch zooms at the pointer, down to a few seconds across the screen (with the
  server's detailed waveform); the unlabelled −/+ buttons are gone. When zoomed in, scroll to pan.
  A tap seeks, dragging the playhead scrubs, and dragging a range repeats it. Keys: space, ←/→ ±5 s, Shift+←/→ chapter,
  `[`/`]` previous/next marker, C comment, M marker, R loop, J/K/L (back, stop, forward; press
  L again for 1,5×, 2×, 3×). The level the band hears is the editor's *Niveau*.
- **Mini player.** Leaving the recording keeps it playing in a small bar (bottom right, above the
  tab bar on a phone, at the top when the play-along dock is open): title (back to the recording),
  chapter, time, ±15 s (the same skip size as every recording player, band leader's decision, 23 Dec 2026), play/pause, a chevron that opens *Nu speelt*, close. Along its bottom edge a
  thin bar is a real scrubber (a 16 px hit area, a time bubble while dragging, the audio follows on
  release; a slider for the keyboard) over the same context line as *Nu speelt*; the time is line
  time too. Lock screen and headphones controls via Media Session.
- **Nu speelt** (16 Dec 2026: seeking through a session's chapters was hard; the
  timeline is bound to its context). The chevron on the mini player (on a phone: a tap on
  the mini player) expands it; it works on every page and keeps playing while you navigate.
  - **Where.** Both the mini and the larger player float above the page in every view.
    Above 700 px drag the handle, click it to switch sides, or use arrow keys and Home.
    The inspector stays alongside. On phones swipe down from the header to collapse.
    Page height and sheet scale stay fixed. Scroll the last controls clear of the overlay.
  - **Header.** A context line saying what this is: *Take · za 12 dec*, *Hoofdstuk 2 van Repetitie
    vr 12 dec*, *Hele opname, zonder overgeslagen stukken*, *Ingekorte versie*, *Hele opname* (with
    *n van m in de rij* in a queue); the title (the chapter, following the playhead in a session);
    links *Naar de take/opname*, *Sessie* (the night page) and *Liedje*.
  - **Waveform** (104 px, 120 on a phone): the context's line only, chapters as tinted bands with
    named marks, a dotted seam where skips were taken out, the played part and the head in the
    accent colour, a loop in green. Drag across the waveform to loop a range. Grab the
    playhead to scrub, or tap once to seek. It is a slider (`aria-valuetext` "1:12 van 2:41,
    Tweede lied"; ←/→ ±5 s, Shift ±15 s, PageUp/PageDown ±30 s, Home/End). **Double-tap** (touch):
    left half −10 s, right half +10 s; more taps add up ("+20 s" in a bubble); a single tap seeks.
  - **One chapter** played on its own: an overview strip of the whole recording above the
    waveform, the chapter highlighted; tap another one to make it the context.
  - **Under it:** position *van* length (line time; the recording's own time in the tooltip) and
    the time left; previous, −15, −5, play/pause, +5, +15, next (chapter, or take in a queue);
    speed 50–150% for uploaded audio, provider-supported speeds for embeds; A–B
    (*A–B* sets A here, then B: a loop kept inside the context; *uit* clears it); *Alles afspelen*
    when there are skips (the line becomes the full recording); *?* lists the keys.
  - **Full screen.** *Vergroten* or F opens the large player. Esc, × or F takes you back to
    *Vergroten*. The header names the uploader and links to the current recording, session
    and song when available. The next chapter or queued take appears under the current title.
    Tap a coloured chapter, a flag or a timed comment to jump. Tap the waveform to seek or
    drag across it to set a loop of at least one second. The controls and timeline follow the
    same skips, bounds and speed as the panel. *Wachtrij* lists the takes from *Luisteren*
    or *Alles afspelen* and the markers and timed comments. Choose a take to play it.
    For a band performance the queue also shows its rating and notes. Tap *Beoordelen*
    or the vote totals to use the same rating dialog as the session. Esc in that dialog
    returns to the player. Between chapters or on a private source the ballot disappears.
    On a phone the queue opens as a sheet that closes first on Esc.
  - **Picture.** The picture button or V cycles through *Spectrum* (peak bars),
    *Oscilloscoop*, *Cirkel*, *Nabeeld* (slow feedback), *Niveaumeter* and *Beeld uit*.
    Reduced motion selects the meter until the first explicit choice. The
    device remembers that choice even when the OS preference changes.
    A larger waveform with a moving head fills the space when visuals are off, the audio
    is paused or the browser cannot analyse the stream.
  - **Keys anywhere** (something loaded, no text field or editor focused, no dialog, not on the
    stage, not in the recording editor or on that recording's own Opnames page, whose keys win):
    space play/pause, ←/→ ±5 s, Shift+←/→ ±15 s, J/L ±10 s, K pause, `,`/`.` ±1 s, `[`/`]`
    previous/next chapter (or take), Esc collapses *Nu speelt*, `?` (in *Nu speelt*) the key list.
    With the focus inside *Nu speelt* or the mini player (not on the scrubber): ↑/↓ the volume.
    They run after every other handler and only for keys nobody took: the song editor, the sheet's
    bars and section handles, the stage's page keys, a practice drill, tabs and sliders keep theirs.
- **Listening volume** (16 Dec 2026: volume control in the player; `web/src/app/listen.ts`,
  `music/volume.ts`). One volume for everything that plays band audio on this device: the
  recording and take page (next to *Snelheid*), *Nu speelt*, the mini player, Meespelen (*Muziek*),
  Meezingen, the jam's backing tracks, the takes on a sessie or band card. Remembered per device
  (`akkoord.listen`), shared by all players; the click keeps its own.
  - **The control:** a speaker button (click: mute and unmute; the icon shows silent, low, normal
    or boosted) and a slider from 0 to 200 % with a notch at 100 %. Above 100 % it boosts (up to
    +6 dB, for quiet rehearsal recordings) through a limiter, and the slider turns amber. The value
    is in the tooltip and `aria-valuetext` ("120 % (+1,6 dB)") and in a bubble over the slider while
    you drag it; near 100 % it snaps there. Double-click or long-press the button or slider: back
    to 100 %.
  - **Tight bars** (the mini player; any control on a phone: recording page, Nu speelt, the dock,
    Meezingen) show only the speaker button; it opens the slider and the mute button in a small
    popover next to it (Esc or a tap outside closes it). The mini player shows it on desktop only;
    on a phone *Nu speelt* has it.
  - **Keys:** with the focus in a player (its buttons, not a text field), ↑/↓ change it by 5 %, with
    a short "Volume 105 %" next to the control. On the slider itself the arrows are 5 % steps too.
    On a slider of its own (the scrubber of *Nu speelt* and the mini player, a stem's slider) the
    arrows stay that slider's: they seek there. Nothing else in the players used ↑/↓ (the Opnames
    page and the editor use ←/→; *Nu speelt* used ↑/↓ only on its scrubber).
  - **YouTube** gets the same volume through its player's API (`setVolume`, `mute`), capped at
    100 %: YouTube cannot boost. **Spotify**'s iFrame API has no volume: the control is shown
    disabled, and its tooltip (or a tap) says to use the volume in the Spotify player or on the
    device. A link playing in another tab likewise.
- **Comments at a moment.** A lane under the waveform shows comments as avatars at their time;
  click an empty spot in the lane (or press C for the playhead) to write one. The list below runs
  by time; clicking a comment seeks there. Replies one level deep; edit and delete your own.
- **Markers** inside a chapter (*solo begint*, *2e couplet*): M or *Markering* at the playhead
  asks for a name; shown as ticks on the waveform and as chips under the chapter (click jumps).
- **Loop.** The repeat button on a chapter (*Herhalen*) loops it. Drag across the waveform for a
  range (snaps to chapter edges and markers). Speed 0.5–1.0× while looping, pitch kept. The same
  loop and speed buttons are on each take in the song's *Opnames*.
- **Takes beoordelen.** Enter from the session or bell. Repeated performances of one song stay together.
  A and B switch between the selected run and the current reference at the same offset.
  Use 1/2/3 for *Goed*, *Matig* or *Weg ermee*, N to write a note for the band and R to propose a reference.
  The arrows step through takes. Esc closes and the next visit resumes on that member's last take.
  The song panel and *Per liedje* put the reference first, then sort by *Goed* minus *Weg ermee*,
  favourite count and recency. A strict majority of ratings cast hides a take unless it is the reference.
  Reveal hidden takes with *Toon … verborgen*. Audio and played history stay intact.
  More *Goed* votes than the reference or two proposals show a suggestion in *Overzicht* and on the song.
  A lid explicitly chooses the reference, including a specific chapter of a shared recording.
  Notes belong to the performance. Timed comments and the edit review stay separate.
- **Kies de take.** The star on a chapter linked to a song makes it your favourite take of that
  song (one per member per song; personal, a count and the voters' avatars show it). The song
  bar's *Opnames* (with a count) opens the song's versions in the side panel (title *Opnames van
  …*, close, Esc, the panel's draggable divider and remembered width; a bottom sheet on a phone).
  Rebuilt 16 Dec ("the sidebar that opens when you click on the opnames… really off") to read
  like the library. Before the first rating it shows a count (*4 versies · 2 takes*), then *Referentie* (who,
  when), *Favorieten* (most votes first) and *Nieuwste eerst*; without a reference a note names
  the newest take Meespelen uses. Each line: play, the **date and part of the day** (to the
  sessie, `/opnames/sessie/{night}`) with the reference/Bewaard flags, the length on the right;
  under it *Take* (or *Bron* / *Hele opname* and its name, a subtitle) to open it, *Eigen
  ronde* / *Concept* badges and the event/setlist pills; the actions in fixed columns (reference
  flag, favourite star with its count, *A/B*, *Herhalen*), so they line up from line to line.
  A wide panel puts the length and actions in columns beside the text (container query). A
  published chapter shows once, as its take. *A/B*: choose two, *Wissel* plays the other at the
  same place in the song. Meespelen offers the reference take as a source; a setlist's
  *Luisteren* queues each song's reference (else newest) take in the mini player.
- **Gevoeligheid** (in the editor's *Voorstel*): four sliders (music or talk, silence threshold,
  shortest song, pause inside a song) and *Opnieuw voorstellen*, instant when the analysis of this
  session is still there.
- **Ingekort downloaden.** The whole recording or one chapter, without the skips (20 ms fades at
  the cuts): WAV (mono/stereo, 22,05/44,1 kHz) or, where the browser can, Opus (ten times smaller,
  but made in real time). *Ook als ingekorte versie voor de band uploaden* makes the band stream
  the short file; it shows as stale when the skips change and can be removed. With ffmpeg on the
  server, *Op de server maken* renders it instead (Opus, even volume, chapter gains, quick):
  the whole recording becomes the band's condensed version, a chapter a download. Job progress
  shows above the editor.
- **Opnemen in de browser.** In *Opnames → Opname toevoegen*, open *Geluidscheck* to grant microphone permission. Select an available input, check its reported settings, levels, clipping and storage warning, and optionally record and replay a ten-second sample. This sample never uploads. Stereo input settings alone cannot establish that the left and right signals differ.
  - *Start opname* works in an open, signed-in band even without connectivity. Watch the timer and counters for captured, locally saved and uploaded bytes. Use *Markering* to flag a moment. Confirm *Stoppen* and keep the page open until local saving finishes. A mute warning can mean silence. If the microphone ends cleanly, *Verder opnemen* starts a separate linked recording.
  - **Op dit apparaat.** The library indicates outstanding local recordings. Return with the same account, band and browser. A sealed offline start uploads privately on reconnect or reopening online. *Verder uploaden*, download and confirmed local discard remain available if delivery fails. Unsent audio stays unencrypted in this browser through sign-out and can be evicted or cleared.
  - **Onvolledig** warns that available parts might not play. A storage failure stops the microphone and labels any bytes held only in this tab. Download them before leaving. Interrupted recordings without an established end can be rescued as incomplete files. Re-upload a checked file explicitly.
  - Access and storage errors have their own messages. Signing out hides recovery controls. A completed recording returns to its private editor when still open.
- **What works where** (decoding, DESIGN §9): WAV, MP3, AAC (ADTS and M4A), FLAC, Ogg
  Opus/Vorbis and WebM are cut into pieces; verified in Chrome (the e2e suite). Firefox and Safari
  use the same code but their decoders decide which codecs work (Ogg/WebM Opus need a recent
  Safari). A file no piece decoder takes is decoded whole up to
  400 MB, beyond that it is listened to at 4× (slow, but any format the browser plays).
- **Listen first, then decide who hears it.** A take opens with its waveform and transport. *Wie hoort dit?* controls the recording through Band → Aanhang → Hub → Bandpagina. The current audience is marked and spelled out. Choosing Bandpagina asks for confirmation. A separate *Uitbrengen* button opens the release editor directly for band members. A release has its own audience, including when scheduled. Releasing, cancelling and withdrawing leave all previous recording shares intact. *Ingepland* or *Uitgebracht* reopens that release for management.
- **Take strips** (U56 #13). In Opnames (by session or Per liedje) and on a session page each take is a strip: play, the uploader's face, name and date, a small waveform (server thumbnail, 40 bins) and the rating. Tapping the waveform plays that take from that spot in the mini player.
- **Sessies as a timeline** (U56 #16). Past sessions hang on a rail with month headings: who said *kan* as faces (named in the label), what was played as chips (at most eight, then +n) and a small waveform when the night has a whole recording the member sees.
- **Afronden on every width: a quiet summary (C16, P0-24).** Afronden says what came out of the evening, never what is left: the takes, what was played, the photos and videos, the agenda points still open or carried to the next rehearsal, and the costs once someone entered them. There are no ticks, no count of open items and no personal *Klaar*. A rehearsal offers what it can (rate the takes, carry the open agenda points on); putting a played song on your own *Werklijst* stays a button in *Gespeeld*. After a gig the only action is *Verrekenen* (the costs), with *Gage invoeren* beside it for a member who can manage *Pot*. Photos are added with the takes (*Foto’s* next to *Toevoegen*, into the member’s private tray) and then show as a line with *Album*. When nobody keeps anything up, the summary says "Nog niets vastgelegd" and asks nothing. On wide screens the summary, date and played songs stay beside the expense form.
## 4d. Overleg: rehearsals, threads, proposals (built Dec 2026, reworked)

- **Samen.** Share the visible band song on entering Liedjes, including
  a restored selection. Follow the musical section and progress within it.
  Lists and read panels use relative scrolling. The desktop library, song
  actions and sources can follow temporarily. The receiving device renders
  its own permitted contents. Search terms, forms, playback and edits stay
  local. Pausing restores independent navigation.
- **Sessies.** Enter from the desktop rail or *Meer* on a phone (with
  *Opnames*, since U50; aanhang keeps Opnames in the bar). Two upcoming appointments precede the paged
  history, including sessions with media alone. Filter by song, room, positive
  availability or unfinished work. A *Kan* answer does not prove attendance.
  *Sessie vastleggen* creates a confirmed appointment. *Afspraak maken*
  attaches an existing loose session without changing its audience.
  When a separate band recording matches one confirmed appointment without
  ambiguity, show their totals on one line. The recording opens with links
  back to its plan and wrap-up. If more than one recording or album group
  belongs to that appointment, switch between the groups inside *Opnames*.
- **Session detail.** Existing `/repetitie/{eventId}` links lead to
  `/opnames/sessie/{key}`; the Agenda opens the appointment's own page
  instead (§4ar). *Repetitie*
  or *Afspraak* opens planning and discussion. *Opnames* shows media and takes.
  *Afronden* lives on the date page. Vandaag folds the same rows while the
  latest past night still has work left. Hiding it has an undo action and
  follows the account across devices, separately per band. The last 256
  personal rehearsal reviews also follow the account.
- **Repetitie.** A rehearsal has a live agenda inside its session. Items are a
  song (optionally one section) or a free topic, each with an optional time box
  in minutes. *Voorstellen* previews the next set and your open practice goals.
  Only selected songs and sections reach the band. *Volgorde* supports dragging,
  touch and keyboard ordering. The pencil reveals the section, time, move
  buttons and removal for one item. The checklist by Bezetting links to
  preparation gaps. In *Samenvatting*, *Vergelijk met Gespeeld* shows how many
  performances already count. Choose missing plays explicitly. Saving switches
  the night to manual history until *Terug naar opname* restores automatic tracking.
  The agenda is one JSON body with a rev like setlists;
  every edit is a small pure operation (`app/agenda.ts`), so on a 409 the client
  re-applies it on top of the other save instead of asking. *Nu* marks the item
  being played: a sticky bar with a countdown of its time box follows live on
  every device; *Klaar, volgende* checks it off and moves on.
- **Notes per item.** Short notes with author and time (edit/delete your own).
  Each item's notes are the replies of one thread (made on the first note):
  titled after the topic, or *Repetitienotities* on a song item, where the
  thread is anchored to the song (and section) so it shows on the song too. *Als notitie in het
  liedje* asks for a section (default: the item's) and puts `> note` under that
  section's header in the song text: the client loads the text, inserts the line
  and saves on its base revision, so it is a normal revision. If someone saved
  the song in between, the edit waits as a draft and the song opens with the
  usual conflict choice. The note is then marked "in het liedje".
- **Afterwards.** *Samenvatting* (open by default once the day has passed): done,
  still open, moved, notes. On a past rehearsal's *Erna* page, *Afronden* shows
  the number of open agenda items and the same action as the summary. Done and
  carried items drop out immediately. *Naar volgende repetitie* appends the open items to
  the next confirmed rehearsal (not twice; never a proposal, an option or a
  cancelled one) and marks them moved here. Without one, *Plan de volgende
  repetitie* opens the Agenda on the day a week on with the planning form on
  the same part of the day, and a proposed rehearsal in between is named with a
  link to confirm it there. When a rehearsal that items were moved to is
  cancelled or removed later, they are open here again (*terug: die repetitie
  ging niet door*) and move on with the same button. They also show where the
  band looks next time: at the top of the next confirmed rehearsal's agenda,
  each with the same label, the day it came from and its notes folded (those
  written at the cancelled rehearsal, then at the one it came from and
  earlier, the latest first). *Op deze agenda* puts it on tonight's agenda and
  marks it moved there at the source; then it carries its notes as *Vorige
  keer* like any carried item. *Vorige keer* skips a cancelled rehearsal.
- **Vorige keer (U97b).** *Who and when.* Thursday, the band walks into the
  rehearsal room. Last week several lids typed short notes under agenda items
  between songs ("brug te snel" under *Zomerregen · Refrein*) and someone moved
  the open items on with *Naar volgende repetitie*. Every lid writes for
  themselves; nobody is the appointed note-keeper. Now one of them, phone on
  the music stand and hands free before the first song, opens tonight's agenda
  to start where they stopped, as bands do with a "last time" round. *What
  answers it.* The agenda itself, no new screen or bar: a carried item (*doorgeschoven*)
  carries a folded *Vorige keer · do 12 dec · 2 notities* under its title; one tap
  unfolds the notes written under that item at the rehearsal(s) it came from,
  each with who wrote it and that rehearsal's day, the latest rehearsal first
  (an item carried twice brings both evenings). They are read only here; they
  stay in the song's *Repetitienotities* thread in Overleg, where they were
  written. Above the list one quiet line repeats the last rehearsal's
  *Samenvatting*: *Vorige keer, do 12 dec: 4 van 6 gedaan · 2 doorgeschoven ·
  3 notities*, its day linking to that rehearsal. The line shows only when that
  rehearsal had an agenda; the fold only when the item has notes. *Reach.*
  Vandaag → *Repetitie voorbereiden* → *Vorige keer*: 3 taps at 390 and at
  1440; from the open rehearsal 1 tap (`lid-vorige-keer`). *Visibility.* The
  notes are the band's messages and follow their rules: whoever reads the
  agenda and the song thread (lids and invallers of that band) sees them; aanhang
  and other bands never do, and a carried item finds notes only in its own
  band's earlier agendas. Deleted notes do not travel. Podium is unchanged.
- **Threads.** A subject thread (*Intro tempo*, *Wie zingt het tweede
  couplet*) has an optional anchor: a song (optionally one section), a setlist,
  a rehearsal, or nothing (band-wide). Anyone may rename a subject; the starter
  may delete a thread nobody else wrote in. *Overleg → Onderwerpen en
  voorstellen* (`/overleg/onderwerpen`) lists all threads, newest activity
  first, with filters *Voorstellen* and *Ongelezen* and buttons *Onderwerp*,
  *Liedje voorstellen* (the Kiezen form above). A song's *Overleg* button
  (count of its threads; a dot for unread or open proposals, also in the
  Liedjes list) lists the song's threads. Threads open in the inspector, with
  the conversation component (§4e) for the messages; a message in a song
  thread can go into the text as `> note` like an agenda note. Messages are not
  song text and are never in a revision, scat view or share link.
- **Kiezen: one route (K38, 20 Dec 2026).** *Persona and moment.* Sanne (lid,
  2.2) hears a song on the radio and proposes it from her phone with one hand;
  that evening Bas and Jules listen at home, on the phone or the laptop, and
  react; months later the band is tired of a song and stops playing it. Before
  K38 Kiezen lived twice (status *Suggestie* in Liedjes and a *voorstel* in
  Overleg that made a song only after the vote), the archive lived in Overleg,
  and the vote buttons came before any way to hear the song. Now:
  - **A proposal is a song on *Suggestie*.** Proposing (*Liedjes → + Liedje →
    Voorstellen aan de band*; Zoeken when no song has that title; a link shared
    from another app, the manifest's `share_target` on `/liedjes`; the
    *Liedje voorstellen* button in Overleg) opens one form: Titel (focused,
    the only required field), Artiest, Link, Waarom. It makes the song at once
    and opens it. Its discussion is the song's own proposal thread (kind
    `add`, anchored to the song), so reactions, votes and the decision live on
    the song. Setting a song to *Suggestie* from its status chip does the same
    for a lid; an older *Suggestie* song gets its thread on the first reaction
    (`POST /api/songs/{id}/proposal`).
  - **Listening comes first.** The song page shows the *Kiezen* card under the
    head while the song is on *Suggestie*: *Luisteren* (the song's link, its
    reference or a recording; primary until pressed), then *Ja / Nee / Maakt
    niet uit*, the tally in words, who has not reacted yet, *Gesprek*.
    Vandaag's Te doen row for a proposal with a link reads *Luister en stem: X*
    and opens the song with `?luister=1`, which starts the music; it carries no
    inline Ja/Nee. Without a link the row keeps its inline vote. The Overleg
    list puts *Luisteren* before the vote buttons too.
  - **The status is the decision.** Silence counts nothing (band leader's
    decision, 23 Dec 2026, as for dates): only the votes given count, so a
    member who never votes does not block a proposal. *Aangenomen* while more
    said ja than nee, *Verworpen* while more said nee; a tie (or only *Maakt
    niet uit*) stays *Stemmen* until everyone voted, then *Verworpen*. The
    standing is not final: the vote, *Herinner*, *Delen* and Vandaag's ask stay
    for whoever has not voted until someone carries it out or closes it, and
    the tally says *Geen antwoord telt niet mee.* There is no minimum number of
    voters: one ja of five, with nobody against, already offers *Naar
    Uitzoeken*. Bandafspraken keep the stricter rule (adopted for good once ja
    beats nee plus everyone who has not voted). Nothing happens by itself: *Naar Uitzoeken* on the card (or any status
    change on the chip) applies it; *Niet meer* on a rejected song closes it.
    Leaving *Suggestie* closes the open proposal.
  - **Taps.** Propose from `/`: Liedjes, + Liedje, Voorstellen aan de band (3 to
    the form, then the title and Voorstellen), at 390 and 1440; from a shared
    link 0 to the filled form (`lid-propose`). React: Vandaag, *Luister en
    stem* (1, the music starts), *Ja* (2) at 390 and 1440 (`lid-react-listen`).
- **Niet meer (K38).** A status after *Klaar*: a song the band no longer plays.
  It stays in the library (readable by id, so setlists, the played log,
  recordings and share links keep working) but leaves every picker: setlists,
  practice suggestions, the repetitie plan and the start page's counts
  (`GET /api/songs` leaves it out; `?all=1` is the library, `?archived=1` only
  Niet meer). The status chip or the row's ⋯ (Status first) sets it;
  the same tap back restores it, and *Terughalen* returns it to the status it
  had (`songs.status_before`). Liedjes shows a *Niet meer (n)* filter chip
  once a song has it; *Alle* leaves those songs out unless you search. Overleg
  keeps no archive of its own: its Onderwerpen list links to the Liedjes
  filter. Old *liedje eruit* proposals still apply (*Naar Niet meer*), but
  there is no new one: anyone changes a song's status directly.
- **Migration 0133.** Archived songs became *Niet meer*. Every proposal to add
  a song that had no song became one (open: *Suggestie*; closed: *Niet meer*,
  as it was never taken up), with its thread, votes and outcome kept.

## 4e. Overleg: channels, spaces, notices (built Dec 2026)
- **Rail.** *Overleg* is its own rail item (after Opnames) with a dot when a
  channel, space channel or thread has something unread. `/overleg` opens the
  first band channel (on a phone: the list). Left: **Kanalen** (Algemeen,
  Kroeg, Aanhang and any made with *+*; archived ones folded away),
  **Onderwerpen** (threads and proposals, §4d), **Andere bands** (each space
  with its channels; the directory moved to Scene → Gids → Bands). Right: the
  open conversation or page. Under 700 px the two panes alternate with a back
  button. Beside the Inbox (from 701 px) the left list keeps only what the
  Inbox does not show (Onderwerpen, the spaces; ✓ *Alles gelezen* and + sit
  in the Inbox header); in a conversation it lists every channel, archived
  ones folded (S48: one list at a time).
- **Talk at the thing** (E70): in the band's first channel one quiet line under the header, "Gaat het over een liedje, afspraak, set of opname? Begin daar", with *Waarover?* and ×. It shows **once per person** (S43): the first visit that shows it marks it seen in the account's settings (`talkThingSeen`), so it never stands there again on any device; × closes it at once. A passive member who never wanted a second chat sees it one time, not as a standing strip.
- **Inbox** (`/overleg/inbox`) opens with pending *Verzoeken* and
  the collapsible list of sent requests (§4l), then every conversation the person may
  read in one list, unread first, with filters (*Alles, Ongelezen*, then the
  kinds present) and a search. Each row: the face of who wrote last (an icon
  when there is none), the title, bold with the unread count when unread (a
  plein: *Nieuw*, never a number), the short time (*14:05*, *gisteren*, a
  weekday, a date) and the first line of the last message ("Bas: …", "Jij: …"
  for your own; *Nog geen berichten.* in an empty channel). The kind of
  channel (*De band*, *Band en aanhang*) is not repeated on the row (S48, R3's
  glance); only a space's name, a plein's news and a topic's anchor say where
  it lives. A message from someone you blocked shows no line. The preview
  comes from the server's list, which holds only conversations this signed-in
  person may read. *+* in the Inbox header (every width) starts a
  conversation: about a song, date, set or take first (E70), a bandmate,
  *Nieuw kanaal*, then *Nieuwe ruimte met een andere band* for whoever has
  the band's beheer; ✓ *Alles gelezen* sits beside it while something is unread.
- **A conversation** (everywhere the same: a channel, a thread in the
  inspector, a shared item's discussion) follows the chat conventions below
  (§4f). Messages oldest to newest, grouped per author (same person, same
  day, within 5 minutes: no repeated avatar or name, the time in the gutter on
  hover), a day separator (*Vandaag*, *Gisteren*, the date), a red *Nieuw*
  line above what you had not read, *(bewerkt)* with the edit time. Older
  ones load when you scroll up without moving what you read; *Naar nieuwste*
  (with the count of what came in) when you have scrolled away. Hover (or
  focus) shows a toolbar: three quick reactions, the emoji picker,
  *Antwoorden*, *Bewerken* (your own) and *Meer* (*Tekst kopiëren*, *Link naar
  bericht kopiëren*, open or play the card, *Verwijderen…* with an in-place
  confirmation). Right-click or long-press opens the same menu. A message
  that mentions you is tinted with an accent bar. A link to a message
  (`/overleg/{id}#m{message}`) opens the conversation there.
- **A Mededeling** (K51): in a band channel, lids and invallers have
  *Mededeling* (a megaphone) in the composer toolbar, next to *Delen…*. It
  turns the composer into announce mode (accent border, a line saying
  everyone in the channel is told, also who muted it, one per day); send
  sends it, and the message is marked *Mededeling*. Within the day the button
  reads *Vanaf 17:02* or *Morgen 17:02*. One-handed on a phone: Overleg →
  the channel → *Mededeling* → type → send (4 taps).
- **The composer**: grows with the text (up to 40 % of the screen); Enter
  sends, Shift+Enter is a new line; on a touch screen Enter is a new line and
  the send button sends. A band chat, not an editor (S48, R3 "not more noise
  than WhatsApp"): bold, italic, list, link, emoji,
  *Mededeling*, photo, file and *Delen…*; Ctrl/⌘+B, I and K; no help line
  under it; typing @ opens the picker (S43: no @ button). On a phone it is one row: *+* (photo or video, file, *Delen…*,
  *Opmaak*), *Mededeling* as an icon, the text, the mic and
  send; *Opmaak* puts the format row above the text. Messages that already
  carry code, strike or a quote still render. ↑ in an empty
  composer edits your last message; Esc drops the reply or card. `:` plus two
  letters opens the emoji list (arrows, Enter/Tab, Esc). Pasting a link over
  selected text links it; pasting an app link attaches its card. The unsent
  text is kept per conversation on this device.
- **Iemand noemen** (F25): one mention field serves every band composer whose
  text the server reads for mentions: this composer and its edit box, and
  recording and take comments (new, reply, edit). Typing `@` opens a list of exactly the people the server would tell (the
  conversation's readers; for a recording nobody wrote on yet, the band),
  captioned *Iemand noemen · krijgt een melding* (in the edit box: *bij
  bewerken gaat er geen melding uit*, as an edit tells nobody); letters
  filter, arrows and Enter or Tab pick, Esc closes, a tap picks, and a name
  nobody has says so. The chosen name is highlighted inside the field before
  saving, the same accent as a posted mention. No @ button and no line under
  the field (S43, persona audit 23 Dec): the member already knew tagging from
  the group app and only missed seeing it before saving. The text stays plain; the highlight follows the text, so deleting a letter of
  the name removes it. Kanaal, release comments and live chat have no list:
  the server reads no mentions there.
- **Delen…** (was *Kaart*) opens a search over the band's songs, setlists,
  upcoming events and recordings, filterable by kind: of recordings only
  what the band sees (a take once, as *take*; a whole recording shared with
  the band and its fragments), never your own private round; in a space only
  takes,
  each shown with its facts; Enter or a click attaches it as a card (a chip
  above the composer shows what will be shared, with an ×). Not offered in
  Aanhang.
- **Cards** are embeds that show what the item is now: a type label, the
  title (a link that opens it in the app; in a space a *Bekijken* that opens
  it read-only, a song as scat) and its facts: a song (artist, key, capo,
  tempo, status), a setlist (song count and the first titles), an event (a
  date tile, day, time, place; *Kan / Misschien / Kan niet* with counts, the
  same answers as the planner), a recording or fragment (a play button that
  plays it in place in the shared player, date, length, a small waveform).
  Gone or no longer visible: a muted "Niet (meer) beschikbaar".
- **Channel header**: audience (*De band*, *Alleen leden*, *Band en aanhang*,
  *Privé*, or the space and its bands), *Meldingen* (a bell that opens three
  choices: *Meldingen*; *Stil*, no dot or Vandaag row and no ordinary
  notices, but an @mention of you or a reply still comes through; *Ook
  vermeldingen stil*, only a Mededeling comes through; DESIGN §10.8), *Wie leest mee* (the people list in the
  inspector), *Hernoemen*, *Archiveren* / *Terughalen* (icons only on a
  phone). *Nieuw kanaal* (`/overleg/nieuw`): name and who reads (the band,
  only members, band and aanhang, or people you pick). In a space it is for
  both bands. *Nieuw kanaal* and *Onderwerpen* (`/overleg/onderwerpen`) are for lids
  and invallers, *Nieuwe ruimte* (`/overleg/ruimte/nieuw`) for whoever has the
  band's beheer; anyone else following an old or shared link to one of them
  lands on their Inbox with the address replaced. Every Overleg form (new channel, rename, new space, invite
  link, directory listing, also in Bandinstellingen) uses the shared form
  primitives: `.form` with `.field` (label above the control, one left edge,
  full width up to 560 px), `.check` rows for checkboxes and radios with a
  hint line, and one `.actions` row per form. Put related fields such as
  city and style in a `.field-pair`. They share a baseline when the panel
  fits two 210 px controls and a 12 px gap. In a narrower panel they stack,
  even on desktop. Keep descriptions and other long text on their own row.
- **A space** (`/overleg/ruimte/{id}`): bands (who accepted, when; *Blokkeren*
  for the other band), *Uitnodigen* (a link to copy: single use, 14 days),
  *Hernoemen*, *Verlaten*, its channels, and *Gedeeld*: every shared item as a
  card with who shared it, *Bespreken* (its own conversation in the space) and,
  for your band's items, *Niet meer delen*. A line says what crosses: a song
  without lyrics (scat), an event with date, time and place only, a recording
  to listen to (only published takes). A shared song opens read-only as scat.
- **Invite link** `/ruimte/<token>`: a banner "X (band) nodigt jouw band uit
  voor de ruimte …", *Accepteren* (on behalf of the band) / *Niet nu*.
- **Bands zoeken en verbinden** (`/scene/bands`): open requests
  (*Accepteren* / *Afwijzen*), the directory of listed bands (city, style,
  text; *Contact vragen* with an optional note, or the state: gevraagd /
  verbonden), *Onze vermelding* (opt-in checkbox, off by default; city, style,
  about), and blocked bands with *Deblokkeren*. The same listing form is
  exported as `directorySettings(el)` for the band settings page.
- **Meldingen**: a bell in the top bar with the number of unread notices. It
  opens a list in the inspector (mentions, replies, shares into a space,
  connection requests and answers, a band joining a space, takes published (one per
  sessie, opens it), a comment on a take you follow: you uploaded it, wrote in it or made
  it your favourite). Open a notice to mark it read and go to its destination,
  or choose *Alles gelezen*. Ik → Instellingen → Meldingen instellen also offers
  per-device notifications and email for selected kinds. Quiet hours
  defer delivery while the bell stays available (DESIGN §§10.8 and 10.15).
- **Recording discussion** (Opnames): the lane under the waveform shows the
  messages with a time; the list below holds those and *Algemene opmerking*s
  without one, with an *Alleen op tijd* toggle once there are general ones.
  A band recording's discussion (a take's) with messages is listed under *Onderwerpen*
  (opens the take), and a recording card in a channel says *n opmerkingen*, linking there.

## 4f. Chat conventions (Dec 2026)
What people expect from a chat or forum, and what Overleg does. Akkoord's own
chrome stays line icons; emoji are only what members type or react with.

| Convention | Slack | Discord | WhatsApp | Matrix/Element | Discourse | GitHub Discussions | Overleg |
|---|---|---|---|---|---|---|---|
| Enter sends, Shift+Enter new line | yes | yes | desktop yes, phone: send button | yes | Ctrl+Enter | Ctrl+Enter | yes; touch: Enter = new line, send button |
| Composer grows with the text | yes | yes | yes | yes | editor pane | yes | yes, up to 40 % |
| Formatting | toolbar + markdown-ish | markdown | `*b*` `_i_` `~s~` | toolbar + markdown | toolbar + markdown | toolbar + markdown | toolbar + markdown subset: `**b**` `*i*`/`_i_` `~~s~~` `` `code` `` ``` ``` ``` `>` `-` `1.` `[t](url)` |
| Raw HTML | no | no | no | sanitised | sanitised | sanitised | never: everything escaped, only http(s) links |
| @mention autocomplete, your mentions highlighted | yes | yes | yes | yes | yes | yes | yes |
| `:shortcode:` autocomplete | yes | yes | no | yes | yes | yes | yes (Slack/GitHub names) |
| Emoji picker: search, categories, recent | yes | yes | yes | yes | yes | reactions only | yes, Dutch + English keywords, bundled |
| Reactions: any emoji, count, who | yes | yes | one per person | yes | likes (+plugin) | fixed 8 | any emoji, quick row of 6, tooltip lists who |
| Hover / long-press message actions | yes | yes | long-press | yes | under the post | ⋯ menu | toolbar on hover/focus, menu on right-click/long-press |
| Edit own, marked edited | yes | yes | yes (15 min) | yes | yes (history) | yes | yes, "(bewerkt)"; ↑ edits the last |
| Delete own | with a confirmation | with a confirmation | with a confirmation | with a confirmation | with a confirmation | with a confirmation | at once with *Ongedaan maken* for 7 s, sent only then (W37, `undo.ts`); a stub stays when it has answers |
| Grouping of one author's messages | yes | yes | yes | yes | no (posts) | no | yes (5 min, same day) |
| Day separators | yes | yes | yes | yes | time gap notes | no | yes |
| Unread line | "New" | "NEW" | "unread messages" | read marker | blue bar | no | *Nieuw* |
| Jump to latest | yes | yes | yes | yes | — | — | *Naar nieuwste* + count |
| Older messages keep the scroll position | yes | yes | yes | yes | yes | — | yes |
| Link to a message | yes | yes | no | yes | yes | yes | *Link naar bericht kopiëren* (`#m<id>`) |
| Drafts per conversation | yes | yes | yes | yes | yes | yes | yes, on this device |

**One composer (W37, A1 4C).** Every other place where a member writes words for
others writes in the same field (`composer.ts`): take comments, rehearsal
notes, the band's channel and its replies, a release's responses, the
prikbord and a plein's new topic. Each keeps its draft on this device across a
reload (`drafts.ts`), speaks the reader's language, grows with the text and
deletes with *Ongedaan maken* (`undo.ts`). Mentions only where the server tells
named people: a take's comments (its conversation) and a rehearsal note (the
band; the notice opens `/repetitie/{id}`); a channel, a release and the
prikbord reach followers or one other band, so they have no picker. Who may
read what stays each place's own rule.
| Link unfurls / embeds | yes | yes | yes | yes | onebox | yes | cards (live, privacy-checked), via *Delen…* or a pasted app link |
| Replies | threads (side panel) | inline quote-reply + threads | inline quote-reply | inline quote-reply + threads | flat topic, "in reply to" | nested one level | inline quote-reply; a subject is its own conversation |
| Phone: list → conversation, composer above the keyboard | yes | yes | yes | yes | yes | yes | yes |
| Photos, files, voice messages | yes | yes | yes (hold to record) | yes | uploads | uploads | photo/video and file buttons and a microphone in a band's own conversations; tap to record, tap to stop or send |

**One reply model: inline quote-replies, a subject is its own topic.**
Overleg is small and chat-like (a band, maybe two), and everything that is a
subject (a song, a section, a setlist, a rehearsal item, a recording, a
proposal) already gets its own conversation, which is what a Discourse topic
is: flat, chronological, answers quote what they answer ("in reply to"). A
Slack-style side panel would add a second level inside those topics, a
second unread state and a second composer, which a band of five does not
need and which is awkward on a phone. So: *Antwoorden* quotes the message
(click the quote to jump to it) in every conversation, and "start a thread"
means *Onderwerp* (a new topic conversation). The data model stays one level
(`parent`). Timed recording comments keep their place: the comment lane
under the waveform is the recording's conversation; an answer to a timed
comment hangs under it there (an annotation, like a comment on a document),
and the same messages show as quote-replies anywhere they appear as chat.

**Attachments (J08).** The moment: after the rehearsal, case closed, a
phone in one hand, a member wants the band to have the photo of the
whiteboard and a 30-second voice note of the riff without opening the group
app. In a band's own conversation (a channel, a private one, a thread at a
song, a date, a set or a take) the composer has *Foto of video toevoegen*
(the phone offers camera or gallery), *Bestand toevoegen* and a microphone.
Picked files show as chips above the composer (remove with ×); a voice
message is tap to record, then *Stoppen* (listen, then send with the text) or
*Versturen*. Paste and drag also add files. Up to ten per message. Sending
draws my bubble at once with its progress; without a connection it says
*Wacht op verbinding* and goes by itself once online, also after a reload
(the outbox on this device). The others see photos as a grid (tap: the
album's viewer), a voice message as a player with its length, a file as a
row with name and size that downloads. Not in a 1-on-1, a space, a plein or
a channel post: their readers are outside the band. Aanhang read what is
posted for them and send none. Who keeps it up: nobody has to; an
attachment lives as long as its message, an unsent upload goes after a week.

**Keyboard.** In the composer: Enter, Shift+Enter, ↑ (edit last), Esc,
Ctrl/⌘+B/I/E/K, Ctrl/⌘+Shift+X; Tab moves to the toolbar. The message list
is one tab stop: ↑/↓, Home/End move between messages, *r* or Enter answers,
*e* edits your own, Esc goes back to the composer; a focused message shows
its toolbar. Pickers: type to search, ↓ into the results, arrows, Enter, Esc.

## 4g. Zoeken (Dec 2026)
- **Open.** Ctrl/⌘ K anywhere (except inside a text area, where it stays the
  link shortcut of the composer and editor), or the magnifier in the top bar
  (left of the bell; the way in on a touch screen). A dialog over the app:
  one input, results grouped *Doen* (palette actions), *Liedjes*,
  *Setlijsten*, *Afspraken*, *Repetitienotities*, *Opnames*, *Overleg*,
  *Collecties*, *Opgeslagen akkoorden* and *Leden*. Each group
  shows up to eight matches per band, labeled with the band. The current
  band comes first. Results include their facts and, when the
  match is not the title, where it matched (*in de tekst: …*, *markering
  solo op 1:32*, *opmerking op 2:00: …*, the message line, *met <liedje>*).
  The server sends these labels as i18n keys with their arguments
  (`store.Label`), so they read in the member's language; names, places
  and quoted lines stay as written (W38).
- **Doen.** *Nieuw liedje* opens the + Liedje menu (`/liedjes?toevoegen=1`),
  *Opname starten* the recorder (`/opnames?microfoon=1`), for a lid or
  invaller of a band that takes changes; typing their words (also the
  Dutch ones in another language) lists them first.
- **Keys.** Type (from 2 characters, debounced); ↓/↑ move, Enter opens the
  result in the app, Esc closes (focus goes back). A click or tap opens too;
  Ctrl/⌘-click opens a new tab. On a phone the dialog fills the width.
- **Where it leads.** A song, setlist or recording opens on its page; a
  hit in the song text opens it at that section with the line marked
  (`?sectie=…&regel=<row>`), a version's own text that version
  (`?versie=…`); a rehearsal note its rehearsal page at the note
  (`/afspraak/{id}#n{note}`); a hit
  at a moment opens the recording there (`/opnames/{id}?t=…`); a message
  opens its conversation at the message (`/overleg/{id}#m{message}`); an
  event the planner month; a collection Grepen. A member opens their
  profile in Band → Leden. Another band's result loads a new document in
  that band. From a phone chart, ⋯ → Zoeken uses the same dialog. Typing
  a unique song title and pressing Enter opens the chart even when a
  recording shares its name. Matching charts in two bands await a choice.
- **What it searches** (the server decides; nothing is filtered in the
  browser): song titles, artist, key and the song text (members only), and
  a version's name and own text; rehearsal notes (members, by the
  conversation rule; not aanhang);
  setlist names and their song titles; event kind, place, notes and day;
  recordings the band sees by name, day, song and chapter titles, marker
  labels and comment text (never a private round, not even your own); the
  titles and messages of conversations you can read (band and spaces your
  band is in; recording discussions show under Opnames); the band's
  collections and your own personal ones, including saved chord names,
  and active members' names. Each band's membership and tier determine
  which results you may see. Code: `web/src/app/search.ts`,
  `internal/store/search.go`.
- **Pagina's en instellingen** (16 Dec 2026): a first group, local and
  offline (`web/src/app/places.ts`): pages, tabs and settings by name and
  synonyms (*pedaal*, *bluetooth*, *uitnodigen*, *podiumlicht*, *herstelcode*).
  Shown at once, before the server answers. Every field of Ik → Instellingen
  registers itself, so a new setting is found without editing the list.
  Enter opens the page, scrolls to the setting and outlines it for 2 s.

## 4t. Wie betaalde wat (built Dec 2026)

Rules in DESIGN §10.7. A ledger only: a line on every screen says Akkoord pays and collects nothing.

- **Where (band leader, 16 Dec 2026).** The pot stays the band's books under Band → Pot. Wie betaalde wat is personal, your balances with people across bands, so it lives under **Ik → Wie betaalde wat** (`/ik/wiebetaaldwat`), like Mijn agenda. Adding an expense is done on the event itself. The pot links to it.
- **Kosten on the event.** On a session (under *Afronden*) and on its scene page (open jam, open repetitie, gig) a *Kosten* section lists the expenses you are in: description, amount, *betaald door*, your part ("je krijgt € 32,00" / "jouw deel € 8,00") and everyone's amount, with *Aangepast door …* or, struck, *Weggehaald door …*, and *Geschiedenis*. Only for people who were there (host band's lids and invallers, everyone going); anyone else sees no section.
- **Uitgave.** Omschrijving, Bedrag, *Betaald door* (you by default), then everyone who was there, grouped by band, ticked:
  - *Naar gewicht* (default): a − / + stepper per person over 0, ½, 1, 2, 3, everyone 1 to start. "2 people left early": set them to 1 and the rest to 2.
  - *Precieze bedragen*: an amount per person; the line under the list says "Nog € 2,00 te verdelen" until it adds up.
  - The euros per person show live as you change the amount, the ticks or the weights; the line under the list says "Samen € 48,00, verdeeld over 4 mensen".
  - A lid also sees *Naar de pot van <band>*: a band cost, booked in Band → Pot instead.
  - People you blocked, or who blocked you, are not in the list.
- **Ik → Wie betaalde wat.**
  - Square with everyone: one line, *Alles verrekend. Met niemand iets open.* (U67).
  - Otherwise *Jouw stand*: "Je krijgt in totaal nog € 16,00." / "Je geeft in totaal nog € 8,00." When you are at or below the band's red flag: a gentle box "Je staat flink in het rood", the suggested payments ("Jij betaalt € 8,00 aan Sanne · Koperkapel") with *Betaling invullen*. Below it, per person: name, a bar from the middle (left *jij geeft*, right *jij krijgt*, scaled to the largest balance), the words "Jij krijgt nog € 8,00" / "Jij geeft nog € 8,00", "Ver in het rood bij jou" when they owe you at least the flag, and *Betaling invullen*.
  - *Klopt dit?*: Betalingen others recorded with you, *Klopt* / *Klopt niet*.
  - *Betaling*: *Ik betaalde* / *Ik kreeg geld*, the person, the amount and a note. The other side sees it and says whether it klopt; until then "wacht op de ander", a disputed one "klopt niet: telt niet mee".
  - *Per band* (E52): an expense among one band's own lids and invallers counts in that band's running balance, not between people here; so does a Betaling between two of them, unless they also share a cost outside the band (a jam with another band), which it then settles here. Per band with a balance: "De Wolven · jij krijgt nog € 15,00" and *Verrekenen in De Wolven* (to Band → Pot). *Jouw stand* totals both. Such an expense says *Telt in De Wolven: Band → Pot* in the list.
  - *Uitgaven*: every expense you are in, with its event.
  - A lid: *Rode vlag voor <band>: vanaf € 30,00* (0 = off).
- **Bell.** "Sanne · Koperkapel zette een uitgave met jou erin: Pizza na de jam", "… noteerde een Betaling met jou: € 16,00", "… zegt dat je Betaling klopt / niet klopt". A click opens Ik → Wie betaalde wat.

## 4s. Gig pack (built Dec 2026)

For bands that play out. The set, clock and page controls work locally. Live following uses the band’s existing event stream.

- **Verhuizen naar Akkoord** (Liedjes, *+ Liedje → Hele map of zip*; or drop several
  files, a folder or a zip on the list). Reads ChordPro (`.cho`, `.chopro`,
  `.crd`, `.pro`), OnSong (`.onsong`), plain chords-over-lyrics text,
  Word (`.docx`), OpenDocument (`.odt`) and PDFs, from a folder or a zip
  (unzipped in the browser with `DecompressionStream`; ZIP64 and encrypted
  entries are refused with a message). A Word or OpenDocument file, and a
  PDF with a text layer, are read as text (M48: paragraphs as lines, tabs
  and spaces kept so chords stay over their words; a PDF's glyph positions
  become columns), then like a text file: the first line is the title and
  the second the artist when they stand apart. The row says *tekst gelezen,
  het bestand blijft als bijlage*; the original goes onto the song (a Word or
  OpenDocument file as *Bronbestand*, download only). A PDF without text (a
  scan) stays a song to retype or to read on Podium (M29). Older `.doc`,
  `.pages` and `.rtf` are skipped with the formats to save as. The same review accepts BandHelper song exports in CSV or tabular
  text, directly or zipped. Use a header with *Title* or *Song Title*,
  optional *Artist*, *Key*, *Tempo*, *Lyrics*, *Chords*, *Notes*, *Capo*,
  *Duration* and *Time*. Quoted multiline fields are supported. Bracketed
  chords are placed over the words. A separate chart stays in its own section.
  The [BandHelper export guide](https://www.bandhelper.com/support/FAQ.html)
  distinguishes spreadsheets from the project database. Save a spreadsheet
  as CSV or TSV first if needed. Project databases are skipped.

  [OnSong backups](https://onsongapp.com/docs/features/backup/) are zip files
  with a database and separate imported files. Akkoord reads the individual
  supported song and list files, skips media and explicitly flags database
  content. Plain text and PDF songs inside a backup default to skip, as
  these may also be unrelated notes and documents. Each selection is limited
  to 1,000 files, 400 MB expanded in total and 32 MB of text.
  For database-only songs use
  [OnSong Text or ChordPro export](https://onsongapp.com/docs/interface/menubar/share-menu/export/).
  Database ids, styles and annotations are not transferred.

  Setlists can accompany either export. Use *Set List*, *Title*, optional
  *Artist* and *Position* columns in a CSV/TSV, or one title per line in
  `Name.setlist` or `Sets/Name.txt`. JSON and XML plist sidecars can supply
  `sets` with `name` and ordered `songs` (strings or title/artist objects).
  The review shows the order and which entries will use existing band songs.
  Repetitions are kept. Unresolved or ambiguous lists are skipped in full.
  A list sharing an existing name defaults to skip. The song review
  list shows each file as *Nieuw*, *Mogelijk dubbel* (same title as a band
  song, defaults to Overslaan, names the song) or *Overgeslagen*, each with
  Importeren/Overslaan and a Voorbeeld of the converted text; then one
  button imports them all, each as its first revision. A PDF becomes a new
  song (status Uitzoeken) with the PDF attached. On the song (and in
  Bronnen, which also has **PDF toevoegen**) a chip per PDF opens its menu:
  **Lezen op het Podium** (M29: the member's own choice, the chip then says
  *Podium*), *PDF apart openen*, **Overtypen** (the PDF in a frame beside an
  editor, Bewaren writes into the song as a new revision), *Vervangen…* and
  *Verwijderen*. On Podium and in the set a song read as PDF shows its pages,
  fitted to the screen and tinted by the stage light; the pedal and swipe turn
  them and go on to the next song after the last page; Samen follows the song,
  never the page. *Dit liedje* offers **Bandtekst lezen** / **PDF lezen** for
  this screen; transpose, Letters and the layout switch are hidden on a PDF.
  The pen draws on the PDF's pages for the reader alone (M30, *Alleen ik*);
  after *Vervangen* with another page count one line on the page says the
  marks are set aside, and Tekenen clears them.
  Attachments: PDF only, 25 MB, 8 per song.
- **Draaiboek** (planner, an Optreden): load-in, soundcheck, doors, set
  start, curfew, contact + phone, address, parking, catering, notes. The
  event card shows the times; *Draaiboek* opens the day sheet with the
  times, the set times computed from the setlist (song durations, a guess
  of 4 min where none is set, breaks from the break note such as "15 min",
  default 15), a curfew warning, each song's planned time, the contact as
  a tel: link and a link to the Podiumplan. Afdrukken prints it; *Set op het
  podium* opens the set on stage with the set clock.
  For a lid and a confirmed gig, *Briefing zonder account* below it makes a
  read-only link for crew or the organiser: times, place, address and
  parking, plus what is ticked (contact and phone, catering, Podiumplan,
  setlist titles, *Wat we van de zaal nodig hebben* as counts without names:
  one link for the room, S87). It works through the day after the gig; Intrekken stops it. An
  optie says a link comes once the gig is confirmed. Opened after the set or
  the times changed since the link was made, every brief page says so on
  top, *Gewijzigd op {dag}: set, tijden*; the band's invallers on the gig get
  a bell notice when its set changes (journey `dep-set-gewijzigd`).
  *One link per outsider.* The leader has found a guitarist for Saturday in a
  DM; Ruben has no account and plays once. On the gig page, in the *Bezetting*, every row of a confirmed gig has **Briefing** for a lid: on the open
  part it asks a name and an optional fee, on a member's row (the quiet member
  who never opens the app) nothing. **Delen** makes Ruben's own link and opens
  the phone's share sheet (two taps from the row). Ruben sees his part, the
  times, place and contact, *In je agenda zetten*, his fee and the set with
  keys and tempos, the chords as scat and the band's reference takes, read
  for his part (W81): a trumpet's chords and horn line in B♭ with *klinkt
  in C*, each song's form first (sections, bars, ×2, his sections marked),
  his own lane open and the other parts folded until he taps one; never
  other members or other fees. The lyrics only when the lid ticks **Met echte
  tekst** in the sheet (off by default; W85, AGENTS.md rule 1): the singer
  who fills in at the last moment, or a dep who reads along with the words,
  then gets the band's own sheet on that link alone, and the page says it is
  for him only. Without the tick the words stay sounds; the band's part cues
  (*Toetsen: orgel*, *Zang: lead*) show either way. A member with a link reads
  each song's own part (W86): Ivo, who takes the bass in one song only, sees
  the bass lane open there and *Dit nummer speel je niet mee* where he sits
  out. His page asks *Speel je mee?*: one tap
  on **Ik speel mee** tells the band (the leader gets a notice) and only then
  the guitar part counts as filled; *Toch niet* takes it back until the gig.
  Until he confirms the row reads *Briefing: Ruben, nog niet bevestigd*; the
  same sheet withdraws the link (the part is open again), and a new one
  replaces it. Journeys `inv-one-gig`, `leider-player-brief`, `inv-confirm-gig`.
- **Lesbrief** (built 18 Dec 2026; DESIGN §13, PERSONAS R16). Akkoord
  stays 16+; pupils of a lesson band never get an account.
  *Journey.* Joost, a teacher with a normal account, runs the band
  *Bandklas di 15u* for pupils of 12 to 15. He has put this term's songs on a
  setlist, transposed one for the singer and recorded a practice take of
  himself at a slower tempo (Opnames). He wants pupils and parents to know
  when and where, what to practise and how it sounds, without an app, an
  account or anything about the children on it.
  1. On the setlist he opens *Meer → Lesbrief…* (lid only; once a link of the
     set still works, a *Lesbrief · tot {dag}* chip beside Podium and Luisteren
     opens it in one tap, S97 P4, for resending the evening before). The panel says
     what goes along and what never does (lyrics, names, photos; the lyrics
     he prints himself with Afdrukken).
  2. He fills in *Wanneer* ("dinsdag 15:00–16:00") and *Waar* (prefilled
     from the setlist's place), with a hint not to type pupils' names there,
     and picks how long it works (1 week to 1 year, default 3 months).
     *Scat-tekst onder de akkoorden* is off: the sheet is chords only.
  3. Under *Opnames* he sees only his own complete uploads and sets his take
     to *Mijn oefenopname*. When he picks *Opname van de les (met
     leerlingen)* for a recording of the lesson, a tick appears: the parents
     of every pupil on it gave consent to share it through this link. Without
     the tick the link is not made; with it, Akkoord keeps who ticked it and
     when, and the list shows it.
  4. *Link maken* copies the link once; he pastes it into the school's own
     channel. The list below shows each link's end date, what it carries and
     *Intrekken*.
  5. Mila (15) and her mother open it on a phone, signed out: *Lesbrief ·
     Bandklas di 15u*, when and where, the confirmed planner dates of this
     setlist as date tiles with *Les of repetitie* or *Optreden* in words,
     then each song with key, capo, tempo, the chord chart per section as
     rows of bars (no sung line; repeat marks beside them) and the grips per
     instrument as small diagrams (guitar, bass, ukulele…), also for a song
     he transposed: the panel works those out in
     his browser when he makes the link, then
     the recordings labelled *Oefenopname van de docent* or *Opname van de
     les* with the day only. No member or pupil names, no setlist or
     recording names, no notes, no script. At the bottom, *Probleem melden*
     opens the signed-out report form (when the server has one).
  6. When he later transposes a song on the setlist, the page says the grips
     for the new key are not there yet; *Bijwerken* at the link in the panel
     sends them again.
  7. At the end of term it stops by itself; earlier, *Intrekken* stops the
     page and its audio at once ("Deze link werkt niet meer").
  8. *Oefenen voor de volgende les* (H21). In the same panel he picks the
     lesson (the set's next confirmed date, or *de volgende les* without
     one) and adds assignments: a song by its place in the set (the closer
     that is also the opener is its own choice), optionally a section of
     its chart, an instrument, how often and a practice tempo, and his own
     take to play along. Picking a take shows *Je deelt de hele opname*
     with its length and a player to listen to it first. *Zo zien
     leerlingen het* shows the page before it is shared. For a link he
     already shared, *Oefenlijst* at the link opens the list on its own.
     Tap budget from the panel: Opdracht toevoegen, song, take, Zo zien
     leerlingen het (4), consent a separate step.
  9. Mila opens the link from the school's WhatsApp: *Oefenen voor dinsdag
     5 januari* is on the first screen (0 taps), each assignment with the
     song's number, the choices, the teacher's take to play along (1 tap,
     never automatic) and *Bekijk akkoorden*, which jumps to that place in
     the set (1 tap). No attendance, no form, no names, no lyrics.
  10. When the set changes under an assignment, the page hides it rather
     than point at the wrong song, and the link shows *Controleer
     oefenlijst* in the panel. After the lesson day the page says the list
     was for that lesson and that none is set for the next one yet.
  11. *Opnames van leerlingen* (S98; band leader's decision, 23 Dec 2026:
     4 months, a name or nickname once, a parent's tick on the child's
     device, no parent data). Today takes go into the school's WhatsApp
     group, where every parent hears every child. Under his own link Joost
     switches on *Opnames van leerlingen ontvangen* (off by default; the line
     under it says only he hears them, under 16 a parent consents first, and
     they go after 4 months or with the link).
  12. The evening before the lesson Mila (15) opens the lesbrief on her
     phone; under assignment 2 sits **Stuur je opname** (one block lower
     down for anything else). The first time on this device: *Hoe noemt je
     docent je?* (`Mila`), *Ben je 16 jaar of ouder?* → *Nee, jonger dan 16*,
     then *Voor een ouder of verzorger*: four lines (only the teacher hears
     it; the take, the name and the consent are kept, no e-mail, phone or
     date of birth; gone after 4 months; *Toestemming intrekken* erases
     everything), one tick, **Toestemming geven**. Nothing to type for the
     parent, no account for anyone.
  13. Then the recorder, on the phone on her music stand: a big round
     **Opnemen** (1 tap; the browser asks for the microphone once), a
     level meter so she sees the keyboard is heard, a clock to 15:00, **Stop**;
     *Luister terug* plays it in the page, *Opnieuw* or **Versturen** with a
     progress bar. A voice memo she already made goes through *Of kies een
     bestand* below it, which is also all she sees when the microphone is
     refused or the page runs without script. A failed send keeps the take
     on the page to try again. Tap budget from the lesbrief, after the first
     time: Stuur je opname, Opnemen, Stop, Versturen (4).
  14. *Verstuurd naar je docent. Alleen je docent hoort hem. Weg op …* and
     *Bewaar je eigen link*: her receipt *Jouw opnames*, which also works on
     another device. Joost's bell says *Nieuwe opname van Mila via je
     lesbrief* (push and mail never name her). Monday evening he opens
     *Ingeleverd* where he made the link, listens on the take's own page
     (no band controls, *Alleen jij hoort deze opname*), marks 0:48–1:04
     *hier sneller* in the comment bar that says *Leerling ziet dit*;
     Ingeleverd then reads *Beantwoord*. Wednesday Mila's lesbrief says
     *1 met een reactie*; the receipt plays her take with his remark at its
     time.
  15. Her father wants it gone: *Toestemming intrekken* on the receipt
     erases every take, the name and the consent at once. Joost can do the
     same with *Alles van Mila wissen*, or *Dit apparaat blokkeren* for a
     forwarded link. **When nobody maintains it:** each take goes 4 months
     after it was sent, or sooner with the link; an unused consent goes
     after a week.
- **Samen.** Open Agenda and choose *Samen → Samen starten*. On Podium,
  with nobody leading, the button reads *Samen leiden* and its first tap
  starts the session (J40). Even
  without songs, a set or a second member online, *Jij leidt* identifies
  the shared view. One-time *Ga erheen* stays distinct from *Stil volgen*.
  Members can choose a leader, follow the next shared page, see who is
  following and explicitly take over. *Privé kijken* holds the current
  destination until *Verder leiden*. Ordinary personal pages are temporary
  detours. The next shared page follows automatically.
  Selecting a saved sheet or turning its pages updates the other devices.
  Opening Podium or pressing Spelen on a set brings followers into the
  in-app reader. Each screen keeps its layout, grips, capo and transpose.
  Closing Podium as a follower keeps following on the sheet. This
  read view combines the gig key and capo with the musician's own view.
  A pause keeps that key. *Bandblad bewerken* leaves the performance
  view and returns to the underlying chart before edits. Use
  *Weergave weer volgen* to follow the leader's choice of reader again.
  Podium matches a section first and falls back to the page. A local turn
  or independent visit pauses following. *Weer volgen* catches up from
  anywhere. *Loslaten* leaves. Closing Podium shares the page underneath
  when leading. *Terug naar de set* restores the leader's last saved
  occurrence and section. A changed revision offers private review instead.
  On a saved set, timeline jumps and *Luisteren* mark the same row
  on the other screens. The local queue skips missing takes and breaks.
  Two performances of the same recording still mark different rows.
  *Stoppen* ends the session. A takeover needs fresh opt-in.
- **Deel dit nummer** (E35, band leader's decision of 22 Dec 2026). The
  moment: someone at the rehearsal picks the next song, from a phone or the
  tablet on the stand, and wants everyone on it; then each reads on their
  own, looking ahead or back as they like. On a song: *Samen → Deel dit
  nummer* (2 taps; a phone's song header has no Samen while no session
  runs, so there it heads the song's ⋯ sheet, also 2 taps). On Podium: *Deel dit nummer* under *Dit liedje* (one tap
  at desk width, *Meer* first on a phone). No session starts and nobody
  follows afterwards. The server checks the song is the band's and sends
  only its id, version and title to the band's open pages, the sender's other
  devices included. The sender reads who it reached ("Zomerregen staat open
  bij Bram en Sanne. Ieder leest zelf."), or that nobody in the band has
  Akkoord open, or that sharing failed; offline the action is off. A
  receiving device opens the song: on Podium in a set that has it, it moves
  there as a turn of one's own would; on Podium alone it shows that song;
  elsewhere the song page opens, with *Terug* in the notice. A device that is
  busy (editing, a dialog or form, recording, drawing, its own player, a
  locked Podium, a set without that song, leading or following a session)
  keeps its place and gets "Bram deelt Zomerregen" with *Openen*. Leading or
  following a session already shares songs, so the action is not offered
  there. Nothing is stored: when nobody shares, nothing changes, and a share
  never comes back later (rule 7).
- **One player in the room.** *Stil volgen* follows the sheet. A listener
  already playing audio must agree before the device pauses it. Cancelling
  keeps the current player and page. Check any external speaker yourself.
  *Meespelen hier* remains a deliberate local choice. The leader uses their
  own player and account. A missing speaker or unavailable full track while
  leading calls for a new choice. Spotify playback never drives a shared
  page turn. The session carries no provider commands, track positions,
  credentials or device names. *Overnemen* confirms the current view and
  reminds the next leader to check the previous speaker. Rejoin explicitly
  after takeover. Following stays paused across disconnection.
- **An unexpected request.** Choose *Samen → Tussendoor* during a set
  or from another shared view. Search by title or artist. *Zet klaar*
  keeps one choice in this tab. *Nu spelen* shows it to the band. If
  the song is missing, choose *Liedje importeren*, check the preview
  and choose *Opslaan in band en spelen*. A matching title and artist
  offer the existing chart. Search and preview stay on the leader's
  device. The saved song belongs to the band even if leadership changes.
  *Terug naar de set* returns to the interrupted occurrence. *Verder met*
  goes to the next slot, including a break. Neither edits the plan.
  Use *Meespelen hier* on the device connected to the PA. Choose a
  source in the ordinary player. Each device controls its own sound.
- **Podium, the stage pack.** A set clock top left ("nog 7 min tot pauze · op
  schema", "1 min uitloop", "pauze: nog 14 min", "nog 5 min tot het einde")
  anchored at the moment the stage opens, or at the planned set start when
  the gig is today and it has passed. A *Volgende* card (next song, key,
  first chord, capo, tuning) on the last page and in breaks, with the
  reader's own line under it (M43, A2 BC-20): *Jij: Toetsen* (their parts in
  the next song's Bezetting) or *Je zit uit* (a Bezetting with parts, none
  theirs), for a keys player the band's first keys sound with their own
  patch (*Klank: orgel (A12)*), and the tempo (the set's own, else the
  song's). No Bezetting says nothing about the part. The stage follows
  the app theme until the musician sets Normaal, Donker, Amber or Rood.
  At up to 1220 px the bottom bar puts Vorige, set position and Volgende,
  Bladeren, Meer and Sluiten within thumb reach. A song outside a set shows
  page dots instead of song arrows. Naar nu replaces Bladeren when following
  from a different page. Meer groups the song, sheet, light and tools behind
  the lock control. From 1221 px one bar keeps what a glance between songs
  needs (Vorige, Volgende, the place in the set, Bladeren, Kladblok, Wissel,
  Letters, Bladersnelheid, Andere partijen, Stemapparaat, Meespelen, Samen,
  Vergrendelen, Sluiten) and its Meer opens the same groups for the rare
  controls: Toon and Deel dit nummer, Pagina's, the four lights, Tekenen and
  Pedaal (S51). The sheet's head names the song and, on stage, my part first
  (*Jij: Bas · Toonsoort C*); on a phone both lines shrink to their width
  rather than end in an ellipsis. A middle tap toggles the bar. Automatic turning or a
  mapped pedal dims it after four seconds. The position stays visible.
  Closing as leader offers staying on stage, continuing to lead on the sheet
  or ending the session. Leaving browser fullscreen respects the same lock.
  **Pedaal** (also Ik > Dit apparaat): a test field that shows the key a
  pedal sends, then map it to volgende/vorige pagina, volgend/vorig liedje
  or meescrollen, stored per device. **MIDI** on the same page (M61), where
  the browser has Web MIDI (Chrome, Edge on a computer or Android): off until
  *MIDI gebruiken*, which is the only thing that asks the browser for access
  (no sysex; asked again on a later load only while it stays on). A pad hit,
  a controller crossing 64 (a foot switch) or a program change then shows in
  the test field and maps like a key (`midi:{ch}:{n|cc|pc}{num}` in the same
  map), so a leader's pad turns for everyone following Samen. *Klank sturen
  naar* picks an output, channel and whether the keyboard counts from 1 or 0:
  on Podium the first number of the keys player's own sound (W80, `A12` → 12)
  goes out as a program change when a song opens and at the section that
  holds the cue (the last cue before carries on), after the reader's own turn
  or the Samen leader's; the same program is not repeated within a song, and
  a sound without a number sends nothing. A phone screen can hold several sections, so a tap on the own sound on Podium sends it at once (a toast says so) and never turns the page. Without Web MIDI (Safari, on iPhone,
  iPad and Mac) one line says so and that a key pedal works. Everything stays
  on the device. On a single sheet a song pedal offers
  to play the next set in this band. An appointment supplies its date, with
  a standalone set using its own date. Accepting loads the offered revision.
  Locked and shared sessions keep their own music.
  **Vergrendelen**: taps, clicks and Esc
  are ignored, the pedal keeps working; hold the lock 1.5 s to unlock.
- **Podiumplan** (Band > Podiumplan, `/band/podiumplan`): a stage grid (audience at the bottom)
  with positions to drag (zang, gitaar, bas, drums, toetsen, blazers, mic,
  monitor, DI, versterker, stroom, overig, each with a label), an input list
  (channel, source, player, mic/DI, stand, note) and a note for the engineer.
  *Bezetting neerzetten* places each player once by their main role and
  prepares their channels. Edited channels and manual additions stay.
  From the gig's Draaiboek the same plan shows stand-ins on the absent
  players' spots and strikes omitted channels. Editing there makes a copy
  just for this gig. *Terug naar het bandplan* removes that copy. Saves
  with a revision check, live to other members. Afdrukken prints it. *Link
  voor de geluidsman* makes a read-only link (`/optreden/{token}`, the one
  gig link; older `/podiumplan/{token}` links redirect there): the
  plan, inputs and note only, no lyrics, only stage labels including first names, no contacts, no script; revocable. Editing and the links are a
  lid's (`lidOnly`): an invaller sees the plan, the input list and the note
  read-only, with Afdrukken and the line "Aanpassen en delen met de
  geluidsman doet een lid."
- **Stemmen** (Oefenen's header, the stage toolbar, the song menu; U52 moved it
  out of Ik > Dit apparaat): a tuner on
  the microphone, entirely in the browser. Explains first that nothing is
  recorded or sent; the strings of the song's tuning as chips (tap for a
  reference tone); a needle, note name and cents ("zuiver" within 3 cents);
  A4 adjustable 415–466 Hz (per device).

## 5. Data changes
- Grepenset body stays a list of grips (`{n,b,f,g}`), plus optional `s`
  (section name) for section-scoped entries. Today's sets are already this.
- `songs.voicing_sheet_id`: created on first pick.
- `songs.status`; `songs.archived_at` (out of the repertoire, see §4d); setlists body `{items:[{song, transpose, capo, note} | {break, note}]}`.

## 6. Build order (each step leaves a working app)
1. Move music logic out of `akkoordkaart.html` into `web/src/music/` unchanged
   (generator, fingering, embellishments, diagram SVG, share codes) + tests
   pinning today's output.
2. Shell + settings + Liedjes (read mode with chord strip, inspector picker,
   edit mode) on top of the existing songs API; grip resolution §2.
3. Grepen view inside the shell; collecties; retire `akkoordkaart.html`.
4. Setlijsten.
5. On iOS and Android, **Akkoord installeren** appears above the song list
   for members and substitutes when no moment card is showing, and once on
   Vandaag (under the Kop) after the member's first own answer (A2 M47,
   FT-11); dismissing either hides both. On an iPhone, for an account
   without a second way in, the instructions ask for a passkey first
   (*Passkey maken*), since a Home Screen app may start without Safari's
   session (a one-device check, field partner E36 or K95). Dismissing
   it in this browser leaves the action in **Ik → Instellingen**. A tap
   opens the browser's install prompt if available, otherwise instructions
   for Safari or Chrome. Standalone launches hide both. Installation and
   offline storage are separate choices, as are notifications.
   The service worker precaches the app shell and hashed assets. Offline by
   default (§4ab, DESIGN §9d) keeps what's next; **Ik → Instellingen → Ook
   alle liedjes offline** (formerly *Offline bewaren*) keeps the whole band
   library on this device. The allowlist in `web/sw.js` covers identity,
   settings, members, sheets, songs, setlists, own views, ink, rehearsal
   agendas and planner months. It excludes recordings, room data, notices,
   invites and messages. Reads try the network first with a four-second
   timeout. The Offline badge identifies cached results. The background
   refresh runs at most once per six hours after a successful download.
   Logout or *Offline kopieën wissen* clears the reader. A disconnected
   device can still read downloaded material until it learns of a denial,
   a change of login or an explicit removal. Drafts and pending scores are
   kept separately per workspace and member. They remain on the device.
6. Live channel (SSE) + ink (§4c).
7. Listen & play along (§4b): links + player, timed sections, metronome.

## 4j. Beheer and Band aanvragen (built Dec 2026)

Rules in DESIGN §6.4. In the app:

- **Band aanvragen** (`/aanvragen`, a link in the Inloggen dialog): name,
  band name, *Wie ben je en wat speel je?*, optional contact, and the
  required tick *Ik ben 16 jaar of ouder* (an invitation that makes a new
  account shows the same tick under the name; DESIGN §10.5a). The browser
  starts its proof of work as the page opens ("Even rekenen…"); *Versturen*
  waits for it. After sending, the status code is shown once with *Kopiëren*;
  the browser keeps it, so coming back shows the status (*Wacht op de
  beheerder* / *Afgewezen* with the note / *Goedgekeurd* with a start code and
  *Band beginnen*). *Code invullen* checks a code from another device. Closed:
  "Aanmelden is even gesloten." plus the admin's message.
- **Beheer** (`/beheer`, the lock in the header, only for admins; others get
  a 404). A stale sign-in asks *Bevestig dat jij het bent* first. Desktop tabs share one row
  on wide screens and wrap on tablets. Arrow keys move through the grid.
  Home and End reach the first and last tab. Phones use *Onderdeel*.
  - *Toelaten* puts access, limits and pauses beside each other when space
    allows. Requests, held links and the per-band allowlist have separate
    searches. *Bewaken* holds health and backups, tasks and technical
    problems. Machine cards open the same tasks filtered by machine.
  - *Inrichten* separates Liedjes, Spotify, Sporen, push, mail and
    handover. *Publiek* holds the one notice editor, contact details,
    agenda, covers and policy. *Overzicht* links to the notice editor.
  - *Bands* shows the effective Sporen mode and available processors.
    *Plannen* sets defaults and *Mensen* manages accounts and referrals.
    *Moderatie* covers reports, pleinen and decisions. *Logboek* stacks
    each entry on phones.
  - Saving one plan, pause or announcement leaves other drafts on the same
    panel intact. Live updates refresh the counts without replacing an
    edited form or an open status or badge dialog. Save before switching
    tabs or reloading the page.
- **Overzicht: "Vraagt de server iets van mij?" first** (K06). The
  operator also plays in a band and opens Beheer about once a week, at the
  desk. The page answers that question before anything else, above the fold
  at 390 and at 1440: *Vraagt aandacht* with one row per thing (a count for a
  queue, a warning sign for a condition: *NAS is offline*, *Geen back-up
  ingesteld*, *Back-up te oud*, *Schijf boven 80% · Opnames*), or *Alles in
  orde* with one line saying what that covers. Each row opens the answer
  itself (the request rows, the report cards, the backup strip, the disk
  meter, the machines summary). Below it: the second-admin nudge, a planned
  stop, then the one-off *Server inrichten* checklist (*Basis* first, which
  folds shut when green; the optional *Uitbreidingen* after it) and
  *Verbinding testen*. One tap from the lock in the header (1 at both widths).
- **The server calls its admins** (K06, DESIGN §6.4). Between rehearsals,
  phone in a pocket, Akkoord closed: a founder's band request, a report, a
  missing or stale backup, a nearly full disk or a machine offline for six
  hours arrives as a notice in the bell, and as a push or a mail when the
  admin ticked *Serverpunten (beheer)* in Ik → Instellingen → Meldingen instellen →
  *Wat komt waar* (only admins see that row; it is on with the device). One
  notice per condition until it is resolved. Tapping it opens the answer:
  from the push, 0 taps to the request rows and 1 to *Goedkeuren*; from the
  bell, bell → notice (2). Overzicht's empty state links to the same
  setting.
- **Ik → Account → Beheer** (*Naar Beheer* goes with U40a, §4ad; the
  header lock stays the entry): an admin sees *Naar Beheer*; the first lid of a
  fresh server sees *Maak mij beheerder* / *Niet nu* once; everyone else a
  folded *Beheerder van deze server worden* with the claim code field.
- **Refusals say why**: a paused invite, join or band start shows the admin's
  message; allowlist and plan refusals name the rule ("alleen toegestane
  bands", "het maximum aantal leden van jullie plan"). A band whose plan runs
  out shows a quiet bar; a read-only band (gepauzeerd or plan verlopen) shows
  a bar with the reason and note on every page, and each refused change says
  why. Reading, playing and downloading keep working. The bar is the one
  explanation: while it shows, the band's create and edit controls are hidden
  (never greyed; one gate, `bandgate.ts`), controls that also show a state
  (my availability answer, a song's status, a set's name) stay as a display,
  and a band song's text reads without typing. In the planner that hides
  *Delen* (a new date round), a round card's actions and filling in for a
  bandmate from a face in the list; the list and the day show only my chosen
  answer, Filter stays, and a month cell
  still opens the day (without Hele dag, the weekly answer or adding a
  recording). Every menu follows the same gate (S47): a chord's menu shows
  the grip and chooses nothing, a collectie the server keeps opens and plays
  without changes, and a member's, a take's or a channel's menu offers no
  change; a gated or display-only control takes no click from the keyboard or
  a menu either. A read-only band keeps talking (band leader's decision, 23
  Dec 2026): messages, replies to a band post, comments on a recording,
  reactions, editing and deleting your own message, marking as read and
  *Melden* are taken, except while the band moves to another server (reason
  *move*), when the composer and reactions are hidden too, since a message on
  the old server would be lost. The person's own settings and the rest gate
  (wake, undo closing, ask for a plan) stay.
  When the band can change again, the controls return with the bar's next draw.
- **Badges** are small pills with a line icon next to a band's name: dark for
  *Beheer*, accent for *Officieel*, green for *Geverifieerd*, grey for custom.
  The Bandgids has *Officieel eerst* (on by default) and a badge filter.

## 4ac. Beheer → Machines: one page, one model (M10, designed 18 Dec 2026)

An administrator can link a registered machine to one account in its Details. The name on the join code identifies its issuer and never selects an owner. The administrator checks the account number and name before confirming. Clear the number to unlink it. Ik shows the linked owner a read-only status row with the machine name, assigned duty count, running job count and the lowest free space last reported across healthy storage pools. No duties and no active jobs means the machine can be switched off. Pausing a machine leaves its duties assigned.

Replaces the Machines tab as built by M06–M09 and the storage and catalogue
location parts of §4j/§4k below. Rules and API in DESIGN §9 (*Machines*,
*One machines page*). M10a built the summary line, the overview, the cards
with their checklist and Deze server as a machine. M13 built the job list
views (*Taken*). M10c (20 Dec 2026) gave every setting one place, on the
card of the machine that does the work:

- **Opnames** on a machine with a store is one choice for the whole server:
  *Niet hier* / *Kopie hier* / *Alleen hier*, with "inclusief foto’s en
  video’s zonder locatie, en Sporen" under it and *Per band anders…*
  beside it. It replaces the recordings tick, the remote-only switch and
  *Standaardopslag*. Both the default and band choices open a preview
  showing the current and proposed locations, affected bytes, peak space,
  exceptions, cache, outage consequences and the way back. Cancelling leaves
  the policy and duties alone. *Kopie hier* assigns the duty. Once inventory
  is ready, *Alleen hier* asks the operator to confirm an independent restore.
  *Niet hier* brings everything back and drops the duty once nothing is left
  on the machine. Another machine shows a sentence naming the holder.
  *Vervangen door…* beside *Per band anders…* and on the machine's card
  (E68) hands everything to another machine: pick one that has a folder
  for each kind of data the old one keeps, see the files, bytes, its free
  space, the backups going over sealed, the catalogue it builds anew, the
  processing that goes with it or back to this server, that this server
  stores nothing and that the old machine has no duty left, then
  *Vervangen*. The old machine's card shows the step: "12 van 40
  gekopieerd en gecontroleerd", the backups, the catalogue being built
  (with what it waits for), with *Stoppen*; the choice is hidden meanwhile
  and the new machine's card says it takes over. A mismatch says how many
  files, that nothing changed for the band, and offers *Opnieuw proberen*
  and *Stoppen*. After *Stoppen* the new machine's card says "Van een
  gestopte vervanging staat nog op nas: 2 kopieën (…)" and that they stay
  for a later replacement, with *Kopieën opruimen*. Done, the old machine's
  card says "Vervangen door nas … kelder heeft geen taken meer" with
  *kelder uitfaseren*.
- **Catalogus**: ticking previews the space required by the enabled datasets.
  Confirmation assigns the machine and starts the build together. Unticking
  offers a verified return or online lookup only. The row also shows
  its place and moves (on Deze server's row while no machine has the duty).
- **Back-ups**: the tick on the machine's card.
- Everywhere else it is read-only text with a link to that row: Deze
  server's card, the overview, the summary, Bewaken → Back-up (*Instellen bij
  …*) and a band's page in Beheer (*Opslag van deze band … Wijzigen bij …*).
  The recording row tracks progress using each band’s destination.
  *Verplaatsen* shows the detailed report (copies, errors, the local file check).
- No disabled controls: a row that cannot change is a sentence saying why
  (and how, or a link), never a greyed tick, option or button.

Journey (the operator at the desk, setting up a storage machine once and
checking it later): from Beheer, Machines (1), *Alleen hier* on the
machine's Opnames (2), check the estimate and acknowledge the tested backup (3), confirm (4). The same at 1440 and 390, where the
cards stack and the choice fills the card's width. Checking later: Beheer,
Machines (1), the machine's Opnames row says where the originals are, and
*Verplaatsen* how far the copies are; from Bewaken → Back-up, *Instellen bij
…* opens the machine's row (1).

**What was wrong.** The tab stacked nine blocks from three generations: a
*Deze server* card, the old *Bewerkingen op machines* and *Opslag op een
machine* role cards, *Gekoppelde machines* with duty checkboxes, *Wat staat
waar*, the long *Opslag van opnames* policy block, *Catalogus* with *Naar de
opslagmachine*, *Wat draait waar* and a 50-row job list. A machine's duties,
the placement modes and the data moves sat in three places. A machine could
not take the catalogue duty unless its host had a catalogue folder, and
nothing on the page said so. Ticking the duty still moved nothing. The app
host was a different kind of card with different words. Several kinds could
never leave it: timing, vocal alignment and photo and video processing. One
kind could show "Taak van kelder" and "Deze server" at once. Free space read
"41 TB" in one card and "4,99 TiB" in the next. These were two different
measures in two unit systems.

**The model in one sentence.** Every machine, *Deze server* included, has
the same card: what it **can** do, what it **does** and whether it is
**healthy**, with one checklist for everything it can store or make. Ticking
a storage item is the move: a preview first, then progress in the same row.

### Words

| Term | Meaning |
|---|---|
| **Deze server** | The app host. Listed as a machine, always first and always connected. It holds the database and keys. Everything works with it alone. |
| **machine** | A linked host (`akkoord machine`). Never "werker", "verwerker", "opslagmachine" or "Sporenwerker". |
| **Kan** | What the machine offers: its folders and the kinds its self-check passed. |
| **Doet** | The ticked rows of its checklist. |
| **Reserve** | *Deze server* ticked for a kind that machines also do. It takes a job once the job has waited the reserve delay, or at once when no machine is connected. |
| **Bewaren** / **Maken** | The two groups of a checklist: data it keeps and kinds of work it does. |
| **Vrij voor Akkoord** | The free space Akkoord may use on a folder: the budget minus what Akkoord already uses, capped by the free disk space. The disk's own free space appears only in the details, labelled *schijf*. |

Sizes use one helper everywhere: decimal units with a Dutch comma (`412 GB`,
`4,9 TB`), the way disks are sold (choice C5). Budgets entered in Beheer are
in GB.

### Journeys

**J1. First install, only Deze server.** The admin opens Machines. The
summary line reads "Alles draait op deze server." The overview has one
column. The one card is *Deze server*. *Bewaren* shows *Database en
sleutels* (locked, "altijd hier"), *Opnames en Sporen*, *Foto's en video's*
and *Catalogus* (ticked when a dataset is on). *Maken* ticks every kind its
ffmpeg can run. *Sporen* is unticked and disabled: "Kan niet: geen
Sporen-model op deze server. Een machine met een videokaart kan het."
*Machine toevoegen* sits in the page header. When the machine listener is
off, the button stays available and opens the explanation, not a code:
"Koppelen staat uit. Zet `AKKOORD_MACHINES_LISTEN` (of `-machines-listen`)
op een privé-adres van deze server, … en start Akkoord opnieuw." It names a
LAN, WireGuard or Tailscale address for a machine elsewhere and assumes no
deploy script. No empty role cards, no *Opslag van opnames* block, no
*Wat draait waar*.

**J1b. A machine on another network (P0-54).** *Machine toevoegen* → name
→ below the install line, *Bereikbaar vanaf die machine?* lists each
listener address with its network and "antwoordt" (tested from this
server), a loopback-only listener explains how a machine elsewhere gets in,
and a test line runs `akkoord machine -check` on that machine with the code,
which stays valid. When the check arrives the block says *Test gehoord om
14:02 vanaf 10.8.0.2 via 10.8.0.1:42090*. Nothing heard and the test says
`fail`: the recipe in deploy/machine/README.md, *On another network*.

**J1c. An app in Docker, a machine on another host (persona R19; E66
follow-up).** Under the listener line, *Adres voor machines: het adres van
de koppelpoort zelf* opens to say where the listener binds (in a container:
the container's address, which another host cannot reach), how to publish
the port on a private host address, the limits and that linked machines
pick up a changed address within seconds (one that was off then and cannot
reach the old address needs a new code). In a container without one it is open with
"alleen een machine in hetzelfde Docker-netwerk kan nu koppelen". The
operator enters `10.8.0.1:42090` → *Opslaan* → the summary and the listener
line name it; a Tailscale IPv4 address is refused with the tailnet IPv6
pointer, a public address or a name as not allowed. *Machine toevoegen*
then lists that address as *adres voor machines*; the machine's test passes
on it and *Test gehoord … via* names the container address. *Wissen* goes
back. With `-machines-advertise` the section shows it as fixed, without a
field. Nobody maintains it: a stale address shows in the summary and the
test on the machine says `fail`; nothing changes by itself.

**J2. Adding a GPU box.** *Machine toevoegen* → name *gpu-doos* → code and
the install lines (unchanged). When gpu-doos reports in, the dialog shows
what it can do and one button, *Naar gpu-doos*. That closes the dialog and
scrolls to its new card, which is outlined once. Its checklist is all
unticked: "Doet nog niets. Kies hieronder wat gpu-doos doet." The *Maken*
group offers what the self-check passed: Sporen, golfvormen, luisterkopieën,
ingekorte versies, hoofdstukken, takes, videokopieën, timing and
alignment. Under the group, *Alles wat gpu-doos kan* ticks those rows in one
go after a confirmation listing them (choice C6). Ticking a kind that Deze
server also does keeps Deze server ticked as reserve. The toast says so:
"gpu-doos maakt nu golfvormen. Deze server springt in na 1 min." Sporen
had no holder: its overview row turns from *wacht* to *gpu-doos*, and the
queued Sporen start.

**J3. Adding a storage box with the catalogue.** The machine is installed
with a store folder, or with a granted disk (J8). Its card's *Bewaren* group
offers *Kopie van opnames en Sporen* and *Catalogus*. Ticking *Kopie van
opnames en Sporen* unfolds a preview inside the row:

```text
[x] Kopie van opnames en Sporen
    Kopieert 1 900 opnames en 640 Sporen (412 GB) naar kelder en
    controleert elke kopie. Ook privéopnames. Versleuteld; de sleutel blijft
    op deze server. Afspelen blijft van deze server. Ruimte: 4,9 TB vrij
    voor Akkoord. 2 bands met een eigen keuze blijven zoals ze zijn.
    [ Kopiëren starten ]  [ Annuleren ]
```

*Annuleren* unticks it again. *Kopiëren starten* saves the duty and the
server-wide policy in one request. The row then shows progress: "1 240 van
1 900 gecontroleerd · 270 GB · nog ± 2 uur". Failures show inline: "3
mislukt · [Opnieuw]". The copy jobs never appear as jobs of Deze server in
the overview. They are the progress of this row. *Per band anders (2)* under
the row opens the band exceptions (*Standaard*, *Alleen hier*, *Hier + kopie
op kelder*) with the same preview. The Bands tab keeps its read-only line
per band. The catalogue: see J4.

**J4. Moving the catalogue.** On kelder's card the admin ticks *Catalogus*.
The preview unfolds:

```text
[x] Catalogus
    kelder downloadt ca. 31 GB van de vaste bronnen en bouwt de index
    (± 3 uur). Ruimte: 54 GB vrij voor Akkoord van 60 GB. Zoeken gebruikt
    Deze server tot kelder klaar is en de controlevragen goed beantwoordt.
    [ Verhuizen ]  [ Annuleren ]
```

*Verhuizen* gives the duty and starts the move in one request. There is no
second *Naar de opslagmachine* step anywhere. kelder's row shows the build:
"MusicBrainz · downloaden 42 %". Deze server's *Catalogus* row stays ticked
and reads "zoekt nog hier · verhuist naar kelder". After the canary
switch, Deze server's row unticks itself and offers the clean-up in place:
"Oude index · 6,1 GB · [Opruimen]" (a separate confirmation, as today).
Moving on to another machine (kelder → nas) is the same tick on nas.
kelder serves until nas passes, then drops its index. Unticking the holder
asks where to: *Terug naar Deze server* (rebuild here, kelder keeps serving
until then) or *Uit* (online lookup only). Liedjes → Catalogus keeps the
dataset choices and one line: "Staat op kelder · Wijzigen bij Machines".

A machine without a catalogue folder shows the row disabled with its
reason and fix: "Kan niet: kelder heeft geen catalogusmap · [Map kiezen]"
(J8). Without a granted disk, the reason ends in the copyable host command
instead.

**J5. Pausing for maintenance.** *Pauzeren* on the card (M09). The pill
reads *Gepauzeerd*. Every *Doet* row says what happens meanwhile: kinds with
Deze server as reserve "Deze server neemt over na 1 min", kinds without a
reserve "wacht tot je hervat (3 in de wachtrij)", copies "Kopiëren wacht;
afspelen gaat door", catalogue "Zoekt door". Running jobs finish. The summary
line names it: "kelder is gepauzeerd sinds 14:02." *Hervatten* in the same
place.

**J6. Retiring a machine.** *Uitfaseren* (in the card's ⋯ menu) unfolds a
plan in the card, one line per duty, with what happens:

```text
kelder uitfaseren
  Golfvormen, luisterkopieën   stoppen; Deze server doet het           klaar
  Kopie van opnames            originelen staan hier · kopieën opruimen
  Catalogus                    terug naar Deze server (± 3 uur) ▾      kelder zoekt tot dan
  [ Start uitfaseren ]  [ Annuleren ]
```

*Start* puts the machine in *Uitfaseren*: no new work, and each line runs
its own move with progress in the same plan. When every line says *klaar*,
the button becomes *Loskoppelen*, which revokes it. *Toegang intrekken*
stays in the ⋯ menu as the emergency path, with its warning. The old toasts
that sent the admin to Opslag and Catalogus are gone. A machine with steps
left offers *Vervangen door…* below them, so everything goes to another
machine at once instead of back to Deze server.

**J7. A machine is offline.** After 20 s without contact the pill turns
*Niet bereikbaar sinds 14:02*. The summary line at the top says it, and
Overzicht gets the same line. The card lists the consequences per *Doet*
row, computed on the server:
- "Golfvormen: Deze server neemt over"
- "Sporen: 3 wachten, geen andere machine kan het"
- "Kopie van opnames: wacht, de originelen staan hier"
- "Catalogus: zoeken gebruikt de online diensten"

The hint shows one check, "Draait `akkoord-machine` en is
10.0.0.2:42090 bereikbaar?", with *Opnieuw kijken*. Nothing changes duties
by itself.

**J8. Giving a machine a folder from Beheer** (choice C1). A machine
installed with `SPACES=/srv` reports the disks under those paths. Each
shows mount, total, free and what Akkoord already keeps there. A
disabled *Catalogus* or *Kopie van opnames* row offers *Map kiezen*:

```text
Map voor de catalogus op kelder
  (•) /srv        schijf 41 TB vrij
  ( ) /mnt/extra  schijf 1,8 TB vrij
  Budget  [ 60 ] GB
  kelder maakt de map akkoord/catalogue op die schijf.
  [ Map maken ]  [ Annuleren ]
```

The app sends only the disk id the machine reported, the class and the
budget. It never sends a path. The machine creates the folder, runs its
check and reports a new folder within a heartbeat. The row then becomes
tickable. A machine without granted disks explains it once, with the
exact command: "Geef kelder eerst schijfruimte: `make machine HOST=…@kelder
ACTION=upgrade SPACES=/srv` [Kopiëren]". *Mappen* in the card details lists
each folder with *Budget wijzigen* and, when nothing is kept there,
*Weghalen*.

**Video originals.** In *Deze server → Bewaren → Video’s*, the administrator
sees the current location and bytes at each destination. *Video’s instellen*
chooses the default for originals, 480p and the playback cache. *Per band
anders…* shows a band’s own choice and returns it to inheritance. The preview
counts what must move and what will be removed after read-back. Members
continue playing through Akkoord. Photos follow the recording policy.

### The page at 1440

```text
┌ Beheer ─ … · Machines · … ─────────────────────────────────────────────────────────────────────────────────┐
│ Machines                                                                         [ + Machine toevoegen ]    │
│ ● Alles in orde. kelder bewaart kopieën en de catalogus, gpu-doos maakt Sporen en video's;               │
│   Deze server doet de rest en springt in.                                                                  │
│                                                                                                            │
│ Overzicht                                   Deze server        kelder               gpu-doos               │
│  Bewaren                                                                                                   │
│   Database en sleutels                      ● altijd           –                    –                      │
│   Opnames en Sporen · 412 GB              ● origineel        ● kopie · 100 %      –                      │
│   Foto's en video's · 41 GB                 ● origineel        ○ kan                –                      │
│   Catalogus                                 –                  ● zoekt · 38 ms      –                      │
│  Maken                                                       wacht · bezig · mislukt (24 u)                │
│   Golfvormen, luisterkopieën                ○ na 1 min         ● 1 bezig            ● 0                    │
│   Sporen                                  – geen model       –                    ● 3 wachten            │
│   Videokopieën                              ○ na 10 min        –                    ●                      │
│   Timing en zang uitlijnen                  ●                  ○ kan                ○ kan                  │
│   Foto's en video's klaarmaken              ● ⓘ                ○ kan                ○ kan                  │
│   Locatie weghalen, duur en formaat lezen   ● altijd hier ⓘ    –                    –                      │
│  ● doet het  ○ reserve of kan  – kan niet · een cel opent die rij in de kaart                              │
│                                                                                                            │
│ ┌ Deze server ─────────── ● Verbonden ┐ ┌ kelder ─────────────── ● Bezig ┐ ┌ gpu-doos ── ● Verbonden ┐   │
│ │ v2026.12.18.4 · 4 kernen · ffmpeg   │ │ v2026.12.18.4 · 8 kernen        │ │ … · RTX 3060 · 16 kernen │   │
│ │ Vrij voor Akkoord 212 GB            │ │ Vrij voor Akkoord 4,9 TB · 54 GB│ │ Werkmap 180 GB vrij       │   │
│ │ Bewaren                             │ │ Bewaren                         │ │ Bewaren                   │   │
│ │ [x] Database en sleutels  altijd    │ │ [x] Kopie van opnames  100 %    │ │  geen mappen · Map kiezen │   │
│ │ [x] Opnames en Sporen  origineel  │ │     Per band anders (2) ›       │ │ Maken                     │   │
│ │ [ ] Catalogus  oude index · Opruimen│ │ [x] Catalogus  zoekt · 38 ms    │ │ [x] Sporen   3 wachten  │   │
│ │ Maken                               │ │ Maken                           │ │ [x] Golfvormen, luister…  │   │
│ │ [x] Golfvormen…  reserve na [1 min▾]│ │ [x] Golfvormen…   1 bezig       │ │ [x] Videokopieën          │   │
│ │ [x] Videokopieën reserve na[10 min▾]│ │ [ ] Videokopieën  geen H.264    │ │ [ ] Timing en uitlijnen   │   │
│ │ [ ] Sporen  kan niet: geen model  │ │ [ ] Timing en uitlijnen         │ │ Alles wat gpu-doos kan    │   │
│ │ [x] Timing en uitlijnen             │ │                                 │ │                           │   │
│ │ [x] Locatie weghalen…  altijd hier ⓘ│ │                                 │ │                           │   │
│ │ Taken › · Details ▾                 │ │ Taken › · Details ▾ · Pauzeren ⋯│ │ Taken › · Details ▾ · ⋯   │   │
│ └─────────────────────────────────────┘ └─────────────────────────────────┘ └───────────────────────────┘   │
│                                                                                                            │
│ Taken     [ Aandacht 3 ] [ Bezig 2 ] [ Wachtrij 14 ] [ Klaar ]   Machine [ Alle ▾ ]  Soort [ Alle ▾ ]      │
│  Videokopie maken · Band A       mislukt · duurde te lang · gpu-doos · 12 min geleden   [ Opnieuw ]        │
│  Sporen maken · Band B         mislukt · bestand kon niet gelezen worden · gpu-doos   [ Opnieuw ]        │
│  …                                                                                                         │
└────────────────────────────────────────────────────────────────────────────────────────────────────────────┘
```

- **Summary line.** One sentence from the server: all fine, or the most
  urgent problem first ("gpu-doos is niet bereikbaar sinds 14:02; video's
  gaan na 10 min naar Deze server"). Overzicht in Beheer shows the same
  line and links here.
- **Overzicht** is read-only, one row per subject and one column per
  machine, never more than 12 rows. The *Maken* rows merge kinds that always
  travel together on today's machines (peaks and proxy; short, chapter and
  publish as *Renders en takes*; align and align-vocal). Each card's
  checklist keeps them as separate rows. A cell links to that row in that
  machine's card. On a page with only Deze server the overview is hidden,
  because the card says the same.
- **Cards** are Deze server first, then by name, in a grid of up to three.
  *Details* unfolds facts that are not needed to act: versions per lane,
  certificate expiry, the disk per folder (*schijf* and *vrij voor
  Akkoord*), devices and their load (the old Sporen measurement rows live
  here, only on the machine that makes Sporen), self-check results,
  *Lokale bestanden controleren* and *Opnieuw maken wat ontbreekt* (Deze
  server only). The ⋯ menu holds *Uitfaseren* and *Toegang intrekken*.
- **Rows that cannot be ticked** say why once, in the row. Examples: "Kan
  niet: geen catalogusmap · Map kiezen", "Kan niet: geen ffmpeg met H.264",
  "Altijd hier: haalt locatiegegevens weg voordat iets deze server
  verlaat", "Altijd hier: leest een nieuwe upload, die altijd eerst hier
  binnenkomt". The ⓘ in the overview opens the same sentence.
- **Taken** (built in M13) has four views with live counts: *Bezig*,
  *Wachtend*, *Mislukt* and *Klaar vandaag* (finished since the admin's
  midnight). It opens on *Mislukt* when something failed, else on the first
  view that has jobs. Each view lists at most 50, newest first (*Wachtend*
  in the order they will run). A row names the kind and the kind of subject
  (opname, foto, video) with the band, never a title, file name or path;
  then the machine, how long it has run, waited or took, the attempt
  (*Poging 2*) and when a waiting job starts. *Opnieuw* appears on a failed
  job wherever a retry is allowed, *Annuleren* on a waiting or running one.
  Copying transfers are not in the views; they belong to their storage row
  and *Soort: Opname kopiëren en controleren* shows them on request. *Taken*
  on a card filters the list to that machine. The machine filter lists the
  registry, Deze server included, never runner ids. Overzicht's *Mislukte
  taken* opens *Mislukt*. The list refreshes every 10 s while it is on
  screen and nothing in it has focus.

### The page at 390

```text
┌──────────────────────────────┐
│ ‹ Beheer   Machines        ＋ │
│ ● Alles in orde.             │
│ Overzicht                  › │
│ ┌──────────────────────────┐ │
│ │ Deze server  ● Verbonden │ │
│ │ 212 GB vrij voor Akkoord │ │
│ │ Doet: database, opnames, │ │
│ │ reserve voor 6 soorten   │ │
│ └──────────────────────── › │
│ ┌──────────────────────────┐ │
│ │ kelder          ● Bezig  │ │
│ │ Kopie opnames 100 % ·    │ │
│ │ catalogus · golfvormen   │ │
│ └──────────────────────── › │
│ ┌──────────────────────────┐ │
│ │ gpu-doos ○ Niet bereikb. │ │
│ │ Sporen wachten (3) ·   │ │
│ │ video naar Deze server   │ │
│ └──────────────────────── › │
│ Taken · 3 vragen aandacht  › │
└──────────────────────────────┘
```

*Overzicht* opens a list with one block per subject: "Golfvormen,
luisterkopieën: kelder, gpu-doos · reserve Deze server na 1 min". A card
opens a full-width page with the same checklist. Rows are 44 px. A preview
unfolds under its row, so the confirmation button is always under the
thumb. *Taken* opens the filtered list. Each job is two lines: the kind and
band, then the state with its reason and the machine.

### What goes

*Bewerkingen op machines* and *Opslag op een machine* (with their states
"Wacht op capaciteit", "Modellen nog niet gestart", "Eerste meting
loopt"), *Gekoppelde machines* as a separate block, *Wat staat waar*, the
*Opslag van opnames* block on this page, *Catalogus* with *Naar de
opslagmachine*, *Wat draait waar* with its mode selects, "Taak van …" lines,
"(terugval)" labels and the "Bewerkingsmachine" runner names. Server →
Verwerking keeps only the job list, which is the same component as *Taken*.

## 4ad. Vandaag, Ik and Band: one place for each question (U40, designed 18 Dec 2026)

Replaces the following, as built:
- Vandaag (`today.ts`, §3 *Navigation*);
- the Ik tabs of §3 (*Ik page*);
- the Band tabs of §4 (*Band*) and §4q;
- the layout of Ik → Profiel, Instellingen, Account and Privacy (§4,
  §4l).

The switches, texts and server rules of those sections stay. Only where
they live and how they read changes. Until U40a–U40e land, the older
sections describe what is built. Beheer → Machines (§4ac) is the reference
for the cleanup: one summary line, one overview, one row pattern.

Band leader's decisions, 18 Dec 2026:
- Ik has five tabs. Profiel, Privacy and Account become groups of
  Instellingen and keep their URLs.
- Your profile is the group *Jij in {band}*.
- The new Band tab is called *Bandpagina*.
- The overview counts are your own figures for you and band totals for
  lids. Practice appears by name only, with no counters.
- Vandaag gets a rework too. The three pages are designed together from
  the questions people ask, so each question has one place to look.
- Round 2:
  - Vandaag is "now and next, for you, across your bands". Ik and Band
    have no task list, and *Recente activiteit* goes.
  - Gig readiness is the song statuses, availability and open crew
    roles.
  - **`/` is the start page.** Opening Akkoord opens it. A tab or app
    that was still open simply stays where it was. There is no *Openen op*
    setting.
  - The start page is tailored to each role, from the same parts (see
    *The start page per role*).

**What was wrong.**
- **Vandaag** is a band page (`/b/{slug}/vandaag`) that mixes three jobs.
  - Some of it is about you across bands: the next appointments.
  - Some is about this band: *Sinds je laatste keer*, *Afronden*, and the
    tasks for gear, rooms and votes.
  - Some repeats the bell: *Recente activiteit*.
  - *Te beantwoorden* gathers eight sources but sees only the band of
    the tab, so a member of two bands switches bands to find a deadline.
- **Ik** has seven tabs. It opens on a form (name, photo, roles), not on
  what matters to you.
  - *Instellingen* is one long page: install, language, then 21
    segmented rows in five groups. Then come Spotify, Tips and reminders,
    which cover only the band of this tab. Then browser notifications,
    e-mail and *Dit apparaat*, which mixes offline storage, a pedal test,
    the tuner and panel widths.
  - Related things sit on different tabs. The browser notification
    switch is in Instellingen, while the devices that receive them are
    listed under Privacy. The e-mail address is in Account, while what is
    sent by e-mail is in Instellingen.
  - *Account* stacks the recovery phrase, e-mail, passkeys and password,
    *Naar Beheer*, devices, account linking and merging, *Mijn gegevens
    downloaden*, *Account verwijderen*, help and *Uitloggen*. Deleting the
    account sits in the middle of the page.
- **Band** opens on *Profiel*.
  - Profiel holds the edit form, *Statistiek*, two jump links, the member
    gallery, the whole band page editor, *Releases* and the *Kroniek*.
  - *Leden* stacks, in this order: departures, In memoriam, requests,
    approvals and reclaims, the members, *Iemand zoeken*, the invite form,
    *Bandregels* and *Leerlijst*.
  - *Bandinstellingen* mixes four kinds of item:
    - the band's public face: the bandgids, repertoire overlap and
      *Boekbaar*;
    - access: who decides, an invite explanation that repeats Leden's,
      and the active links;
    - the plan, the export, and *Code of link invoeren*, which is
      personal and repeats the band chip;
    - the dangerous actions, *Rusten* and *Opheffen*.
- No page says whether the band is ready for its next gig.

### Questions and where people look

One row per question a person asks. **Home** is the one place that answers
it and where you act. **Also** lists places that show at most a summary
line or a link to the home, never a second copy.

| Who | Question | Home | Also |
|---|---|---|---|
| everyone with a band | When and where do I have to be next? | **Vandaag** → *Straks* | Ik → Mijn agenda (the full list); Band's gig tile shows the date as context |
| lid, invaller | What waits for me, in any of my bands? | **Vandaag** → *Te doen* | bell (notices), band chip (unread) |
| lid, invaller | What should I practise? | **Oefenen** (*Leren voor {gig}* at the top with a tick box per song, then the werklijst; Leden keeps the band's overview: decided, C9) | Vandaag → *Leren voor {gig}* tile (ticks) and *Oefenen* tile (names); the bell when a lid puts songs on the list |
| lid, invaller | What changed since I was last here? | **Vandaag** → *Sinds je laatste keer* | — |
| lid, invaller | We just played: what is left to wrap up? | **Vandaag** → *Afronden* | the session page |
| lid, invaller | Is the band ready for the gig? | **the gig's page** → *Klaar voor …?* (the first block on Vóór: set learnt, who comes, crew, gear; I09) | Vandaag → *Straks*: one line "Klaar voor vrijdag? 12 van 14 ›" for a gig this week; Band → Overzicht: one line "Volgende optreden: za 26 · 9 van 12 klaar ›". Both open the gig's page. Oefenen's ring answers another question ("Jij: 2 van 7 afgevinkt") |
| lid, invaller | Kom je? Which days still need my answer? | **the day sheet** → *Kom je?* (on top at every width; *Volgende ›* after an answer; *Meer dagen tegelijk* at its foot) | the bar badge (count); Vandaag → *Straks*: one question line "Kom je? do 24 · Repetitie ›" that opens the day sheet over Vandaag, and carries *Kan* and *Kan niet* that answer in place with *Ongedaan maken*, as the push does; while it asks a date, Begin hier leaves its *Zeg of je komt* row for that date out, so a date is asked once on Vandaag; with Straks off, that row carries the same two buttons (leader's decision 23 Dec 2026, S49: two more exceptions to I09 §2); the appointment page: one line "Jij: kan · 4 van 5 komen ›"; Agenda → *Komend*: one line *Nog jouw antwoord: do 24, za 26* (*Alles klopt nog* once, on top of Komend); *Maand*: the outlined row in the list with the three answers (G24); notices open the day sheet, a push has *Kan* and *Kan niet*; a chat card answers in place and has *Wie komt ›* (I09) |
| band leader (lid) | Who still has to answer for that day? | **Agenda** (the day part, its day sheet: *Geen antwoord* with the faces that remind) | Vandaag → *Straks*: "2 nog geen antwoord · Jan, Mo ›" for the next gig in the asking window, only for who may manage it (a lid, or the invaller who planned it), opening that day sheet (S97 P1); and per date of the coming week that still needs them one line with *Herinner* and *Delen* (the date's group link, M38) in place, or "Voorstel za · iedereen kan" with *Bevestigen* (W23; at most three, the rest "Nog n data in Komend"); a voorstel or optie whose line-up is complete while someone is silent reads "Voorstel za 21:00 · compleet · nog geen antwoord: Noor" with *Bevestigen*, *Herinner* and *Delen* (M38, I21: silence never counts), and after *Herinner* the toast names who gets no push or mail ("Geen melding voor Noor: … Deel de vraag in de groep"); Komend's *Nog geen setlijst* and *Mist: bas* are taps to the fix for who may change the date (the set sheet in place; the gig page with Kom je? on top, `?mist=`); Band's gig tile: "4 ja · 1 open" |
| band leader | Who wants in, and who waits for a second lid? | **Band → Leden** → *Wacht op jullie* | Vandaag → Te doen (one row each); Band's *Leden* tile ("2 wachten") |
| band leader | How do I invite someone or revoke a link? | **Band → Leden** → *Uitnodigen* (first row); links under *Links en zoeken* | — |
| band leader | What did we release, and how many follow us? | **Band → Bandpagina** → *Releases* | Band's *Releases* tile (lid, totals) |
| band leader | Are we running out of space? | **Band → Instellingen** → *Plan en gebruik* | Band's *Plan en opslag* tile (lid) |
| band leader | What do others see of us? | **Band → Bandpagina** | — |
| lid | Who is in the band, and who plays what? | **Band → Leden** | Band's *Leden* tile (faces) |
| lid | What did the band do this year? | **Band → Statistiek** | Band's *Dit jaar* tile |
| lid | What is our history? | **Band → Overzicht** → *Kroniek* | — |
| anyone | Who paid for the van? Do I owe anyone? | **Ik → Mijn geld**: per band your stand (a tap opens that band's Geld), then Wie betaalde wat for what falls outside a band (`/ik/wiebetaaldwat` lands there; I09) | Ik's *Geld* tile (your balance); Vandaag → *Straks*: one *Geld* line after a gig while your balance is open; Vandaag row for *Klopt dit?* |
| lid, invaller | How is the band's money split? | **Band → Geld** (`/band/geld`; `/band/pot` lands there; I09) | the gig page's *Gage en kosten* (that gig's lines, *In Geld ›*) |
| anyone | Where do I change my notifications? | **Ik → Instellingen → Meldingen instellen** | a link at the foot of the bell |
| anyone | Is my account safe? Can I get in on a new phone? | **Ik → Instellingen → Account** | Ik's account line; Vandaag row while something is missing |
| someone owed money (invaller with a fee, who advanced costs) | Where do they transfer it? | **Ik → Instellingen → Jij in {band} → Rekeningnummer**, shown to the payer under that transfer (Band → Pot → Verrekenen, Ik → Wie betaalde wat) | the receiver's *Zet je rekeningnummer erbij* under an open transfer |
| anyone | How do I look to my band? My roles? | **Ik → Instellingen → Jij in {band}** | Ik header (roles per band); Vandaag → Te doen *Kies je rollen in {band}* while a lid or invaller of under 30 days has none |
| invaller | Until when am I in this band? | **Band → Leden** (my row) | Ik's *Mijn bands* tile line |
| invaller | What is the set and when do I arrive? | **the event** (gig pack) | Vandaag → *Straks* links there, and to the next event's setlist (*Setlijst · {name}*) |
| aanhang | When do they play next? | **Vandaag** (aanhang start page) → *Optredens* | Agenda (`/agenda`, the full list) |
| aanhang | Where exactly, what time? Put it in my calendar; say I come; watch it | **Agenda** → the gig: the address and *Deuren*, *Kom je?*, *In je agenda*, *Kijken* (W32) | Vandaag → *Te doen* (*Kom je kijken {dag}?*, worded for the audience, not the members' availability question; *Nee* and the Agenda's *Toch niet* are kept on the server, so the question does not return on another device; A2 BC-27). Vandaag → *Optredens* opens the gig on that Agenda, by the same rule as *Straks* (`bandDatePath`, A1 #11): aanhang do not open a date's own page |
| aanhang, lid, invaller | Is there anything new to hear? Where is the recording of Thursday? | **the evening** (the appointment on *Erna*: its takes, photos and videos; I09). **Opnames** stays the library for "that song" and search, with one line *Laatste avond: do 18 dec ›* on top and a *Video's* view (Band → Video's folded) | Vandaag → *Net geweest* (three days after an evening with recordings) and *Sinds je laatste keer* for players, *Nieuw om te horen* for aanhang (to the evening); a song's recordings show "do 18 dec ›" to the evening; old session links land on the evening |
| aanhang | Did I say I'm coming? A task I took? | **Vandaag** → *Te doen* | — |
| musician without a band | How do I get into a band? | **Vandaag** (no-band start page: code, *Band aanvragen*, prikbord) | band chip *Bij een band komen* |
| musician without a band | Did anyone answer my card, Gezocht or invaller offer? | **Vandaag** → *Te doen* | Ik → Muzikantkaart |
| musician without a band | Can other musicians find me? | **Ik → Muzikantkaart** | the *Muzikantkaart* tile on Vandaag (no band) and Ik |
| server admin | Does the server need me? | **Beheer → Overzicht** | one line at the top of Vandaag |
| bemiddelaar | Which requests wait for me? | **Bemiddeling** (`/bemiddeling`) | a *Bemiddeling* tile on Vandaag |
| anyone | I open Akkoord: what do I see first? | **`/`, the start page (Vandaag)** | — |
| member of two bands | What is on this week in both bands? | **Vandaag** (across bands) | Ik → Mijn agenda |
| member of two bands | Which band am I in now, and how do I switch? | **band chip** | Ik's *Mijn bands* tile |
| member of two bands | Do I have the same roles in both? | **Ik → Instellingen → Jij in {band}** (per band, with a switch link) | — |
| anyone | Who wrote to me? | **Overleg → Inbox** (Overleg always lands there, unread on top; U99c) | The bell links to a message. The *Wie schreef me* tile on Vandaag links to *Inbox* |
| anyone | How do I leave a band? | **Ik → Instellingen → Ingrijpend** | band menu (aanhang, wacht); my row in Leden |

### One job per page

- **Vandaag: now and next, for you, across all your bands.** It is the
  start page: `/` opens it for everyone signed in, with content tailored
  to their tiers and roles (below). It is the
  home of *Straks* (the next commitments), *Te doen* (everything that
  waits for you to act), *Oefenen* (what to practise next, as links),
  *Afronden* and *Sinds je laatste keer*.

  Why across bands: every question it answers is asked by a person. A
  deadline does not care which band it belongs to. The agenda part of
  Vandaag already crossed bands, and the band chip already counts unread
  per band.

  Band-heavy parts stay band-shaped inside it:
  - *Sinds je laatste keer* lists the tab's band in full and gives the other
    bands one line each ("Koperkapel · 4 nieuw ›", which switches band);
  - *Afronden* is about the last session of the tab's band.

  Each *Te doen* row names its band, and acting on another band's row
  switches to that band first. Vandaag no longer repeats the bell's
  *Recente activiteit* (decided).
- **Ik: you as a person, plus your settings.** The overview answers "who
  am I here": your bands and roles, your own numbers (balance, storage,
  card, later followers) and the state of your account. It has no task
  list. One line points to Vandaag: "3 dingen wachten op je · Vandaag ›".
  The full agenda stays an Ik tab. Vandaag shows only the next few. A
  person in no band has the same Ik. Their ways back into a band are on
  the start page.
- **Band: the band as a whole, plus the band's settings.** The overview
  answers "how are we doing": readiness for the next gig, who is in, the
  year so far, releases, the plan and the Kroniek. It has no personal
  tasks and no task list. Actions on people live in Leden, and Vandaag
  lists them for the lids.

The rule: an item has one home. Elsewhere it is at most a tile line or a
link with a count. Te doen is an index of actions, never the place where
an action happens. The exceptions are the actions answered in place today
(*Bemiddeling* asks) and the votes with *Ja*/*Nee*, which keep their inline
buttons.

### Words

| Term | Meaning |
|---|---|
| **Overzicht** | The first tab of Ik (`/ik`) and Band (`/band`). Read-only. Every element links to its home. |
| **Samenvatting** | One sentence from the server under the page title. The most important thing comes first, or it says "Niets dat op je wacht." Each page has its own: Vandaag is about you now, Ik about you, Band about the band. |
| **Tegel** | One question, one large value in Archivo (a date, a number, a name), one or two short lines in Inter and the whole tile as a link to its home. A tile without data is left out, never shown empty. One component for all three pages. |
| **Rij** | Line icon, title, short hint, then a chevron or an inline button. The same component in Te doen, Gemist, Kroniek and the Instellingen lists. |
| **Te doen** | Vandaag's list of what waits for you, from the server, across bands, grouped *Voor jou* first, then one group per band. At most 8 rows, then *Alles tonen*. |
| **Instellingen-rij** | Label (left), current value in plain words (right, muted), *Wijzigen* (or a switch, for on/off). *Wijzigen* unfolds the editor under the row. Every setting row says where it applies with a tag: *dit apparaat*, *je account*, the band's name or *per band* (M58). |
| **Ingrijpend** | The last group of each Instellingen tab, separated by a rule and a heading in the warning colour. Each action keeps its own confirmation; the group is named Ingrijpend and the shortcuts stay (decided, C7 and C8). |

Numbers follow SOCIAL §2.3 and PRACTICE §8.4, as decided:
- your own figures for you, band totals for lids;
- no follower or play number for anyone else, and nobody sees *who*;
- practice by name only, with no counts, scores or streaks.

Sizes use the shared helper of §4ac (`412 MB`, `4,9 GB`).

### Journeys

**J1. A new member's first visit.** Vera accepts an invaller invite to De
Wolven. Every invite, for every tier, lands on the start page (`/` →
Vandaag) with the hello toast (U79). The Ik rail item carries a dot until
opened once.
- The Kop reads *Welkom in De Wolven* and "Drie dingen om mee te beginnen,
  en je leerlijst.": it counts what the Begin hier tile counts and names the
  leerlijst beside it (A2 M47, FT-10). A founder's Kop counts the tile's open
  rows too, without the welcome.
- *Dit spraken we af.* On first arrival after joining, a player sees the
  current accepted band agreement on Vandaag. A pending invitation waits
  for approval. A device sign-in does not start the welcome. Only a flag
  for that membership survives the redirect. Neither the agreement text
  nor a draft is kept in browser storage by this feature. The permanent
  route is Band → Leden → Bandregels.
- *Begin hier per role* (F16, built 22 Dec 2026; replaces the first-week
  and first-30-days lists of U79 and E57). One tile per band on Vandaag,
  headed *Begin hier · oprichter*, *· lid*, *· invaller*, *· coach* or *· aanhang*, with
  "3 van 6" and a thin bar under it. There is no term: the list stays until
  every row is done or the person hides it. Every row is derived from the
  band's own state and ticks itself off when the thing is done, wherever it
  was done; a ticked row stays, grey and struck through, at the bottom. A row
  that cannot be done (nothing to answer yet, a first date someone else
  already planned) is left out and does not count. The rows:
  - founder: *Nodig je band uit* first (A2 M47: the people before the songs,
    which can come in while they join; someone joined; its hint says how the group link admits: in the
    founding week *Tot {datum} is iedereen met de link meteen binnen*,
    after it *een lid laat hem binnen*, A2 M20), *Zet jullie liedjes erin* (five songs), *Zet je eigen instrumenten*, *Plan de eerste
    repetitie*, *Maak de eerste setlijst*, *Neem een repetitie op*;
  - lid: *Zeg of je komt: repetitie wo 23 dec* with *Kan* and *Kan niet*
    on the row itself, as the push carries them (leader's decision 23 Dec
    2026, S49; left out while Straks's *Kom je?* line asks the same date,
    so it is asked once): one tap answers that
    day part with the answer the day sheet writes, a toast says it with
    *Ongedaan maken*, and the row ticks itself off; on a read-only band the
    buttons are left out. The title opens the day sheet over Vandaag on
    that date for *Misschien* and who comes, as Straks's *Kom je?* line
    does; another band's row opens it in that band), *Bekijk de set voor het optreden van vr 25 dec* (W33: the
    band's next date with a set, a rehearsal as much as a gig: *voor de repetitie van …*), *Luister de repetitie van do 17
    dec terug*, *Zet je eigen instrumenten*, *Zet een liedje op je
    werklijst*, *Zorg dat je er altijd in komt* (a second way in);
  - lid in a band with fewer than five songs when they joined: *Zet er een
    liedje in, of stel er een voor* ("Nu 2 liedjes · de band kiest samen"),
    *Zeg of je komt*, *Bekijk de set voor …* (W33: once a coming date has a set, or once opened), *Zet je eigen instrumenten*, *Stel een datum voor* (only
    while nothing is planned, or once they did), *Zorg dat je er altijd in
    komt*;
  - invaller: *Zeg of je komt*, *Bekijk wat je moet leren* (with a
    leerlijst), *Bekijk het draaiboek* (the next gig's page), *Zorg dat je er
    weer in komt*;
  - coach (F21): *Open de bands die je coacht* (done once every coached band
    was opened), *Lees de set voor di 22 dec* (the next rehearsal's set,
    while there is one), *Reageer op een take of stuur een lesbrief* (a
    remark on a recording, or a Lesbrief made); *Hoe?* starts Coachen
    (chapter 19);
  - aanhang: *Zeg of je komt: optreden …* (a public or aanhang gig), *Luister
    wat de band met je deelt* (when it shares), *Krijg een seintje bij een
    nieuw optreden*.
  Without a band, an organiser of an evening gets *Begin hier ·
  organisator* (*Zet je avond in de uitagenda*, *Zet de aanmelding open*,
  *Deel de link*, *Kijk hoe de avondlijst werkt*), and an account without a
  band *Begin hier · zonder band* (*Maak je muzikantkaart*, *Kijk welke jams
  er zijn*, *Kom bij een band of vraag er een aan*). What the server cannot
  see (opening the leerlijst or the gig's page, sharing a night's link,
  opening the Avondlijst or Scene → Voor jou) the app reports once as a mark,
  without content.
  - *Hoe?* on an open row starts the tour's chapter for that row, or else
    opens the place's explanation on Hulp (F18). The tile has no
    *Rondleiding* button of its own: the line above it in the Kop offers the
    tour (§8 *Optional first visit*).
  - The ⋯ menu has *Niet meer tonen*: the toast "Begin hier staat uit voor
    De Wolven. Terugzetten kan bij Hulp." with *Ongedaan maken* for 15 s. The
    choice is kept on the server per membership (`begin_hidden`; per account
    for the lists without a band), so it holds on every device. Hulp (`/hulp`,
    F18) lists what was hidden, one *Weer tonen* per band.
  - When the last row is done the tile says, for one day, "Klaar. Alles van
    Begin hier is gedaan. De rondleiding en uitleg per plek vind je bij
    Hulp.", then it goes for good. A list that was never shown (an existing
    member who had done it all) gets no *Klaar*.
  - A newcomer who met the list within 14 days of joining gets the Kop
    "Welkom in De Wolven" with the open count; the roles row, the recovery
    row and a fan's own gig answer are not repeated in Voor jou.
  - *Server inrichten → Basis* (Beheer → Overzicht) has the same shape: "3
    van 5", the bar, *Hoe?* per step (chapter 21, once there) and *Niet meer
    tonen*, which hides only the card; the items stay in Bewaken and one line
    brings the card back.
  Routes: `PUT /api/b/{slug}/begin/hidden` `{hidden}`, `GET` and `PUT
  /api/me/begin/hidden` (`{kind, hidden}`, kinds `band`, `host`, `noband`,
  `basis`), `POST /api/me/begin/mark` `{mark}` (`learn`, `page`, `share`,
  `list`, `scene`).
- Ik → Overzicht shows who she is: "Vera · invaller in De Wolven". It has
  one *Mijn bands* tile and the account line "Nog 2 dingen te regelen ·
  Vandaag ›".

**J2. A lid before a gig.** On Thursday evening Bram opens Vandaag.
- *Straks* shows the gig large ("vr 20 dec · 21:30 · Café De Ruif · De
  Wolven"). It opens the event and its gig pack.
- *Te doen → De Wolven* has two rows: "Taak bij het optreden: geluid", and
  "Spullen: monitor terugbrengen".
- *Oefenen* names "Avondrood · refrein" and "Am → F".
- To see whether the band is ready, he taps "Klaar voor vrijdag? 12 van 14 ›"
  on the *Straks* tile (U99b). That opens Band → Overzicht, where *Klaar voor vr 20 dec?* shows
  the readiness bar (12 Klaar, 2 Instuderen, 0 Uitzoeken), "4 ja · 1 open"
  and the two titles still on Instuderen.

**J3. A band leader manages members and releases.** Sanne (lid) opens
Vandaag.
- *Te doen → De Wolven* lists "Joris wil aanhang worden" and "Kees wacht
  op een tweede lid". Each opens Band → Leden at *Wacht op jullie*, where
  she decides.
- Band → Overzicht's *Leden* tile meanwhile reads "4 leden · 1 invaller ·
  12 aanhang · 2 wachten op jullie", without a list.
- The *Releases* tile (lids only) reads "3 releases · 1 openbaar" and, in a
  week with plays or downloads, "nieuw". It opens Band →
  Bandpagina → Releases, where the follower total stands (J3a).
- *Plan en opslag* reads "3,2 GB van 20 GB", with an amber bar from 80 %.
  It opens Band → Instellingen → Plan en gebruik.

**J3a. A lid checks who a release reached (U29, E17, E83, reach `lid-cijfers`).**
Jules (lid) put a take out on Friday. On Tuesday he checks how far it went.
- At 1440 he opens Band in the rail, then the *Releases* tile. On a
  phone he opens Band (via Meer if needed), the *Bandpagina* row and
  its *Releases* shortcut. The tile and row say how many releases are
  out and public; no count and no "nieuw" for plays.
- Band → Bandpagina → *Releases* shows the follower total and one line
  saying what a listen is: once per release, anyone who listened 30
  seconds (or the whole track when shorter) in Akkoord, on the public
  page or in an embedded player; downloads, podcast apps, preloading and
  the band's own lids and invallers do not count; never who. Each
  release's row says since when it is out, how many notices went out and
  how many people listened ("Uit sinds vr 18 dec. · 23 meldingen · 12
  mensen luisterden 30 s of langer"). A release that was out before
  counting began adds "(geteld vanaf 23 december 2026)". The release
  page shows the same line to the band's lids.
- Mira (musician) reads the same under each of her own releases in Ik →
  Mijn opnames, with a line that only she sees it and that she herself
  does not count.
- Invallers and the aanhang see none of it: no figures, no tile line, no
  count on the release page, and the endpoint refuses them (DESIGN
  §7.0.5, *The owner's own numbers*).
- No notice when the count moves; no count on Luisteren (*Van jou*), the
  done card, the band page or anywhere public.

**J4. Changing notifications.** Bram gets too many pings. He opens the
bell, then *Meldingen instellen* at its foot, which leads to Ik →
Instellingen → Meldingen instellen. Typing "melding" in the filter gives the same
rows. The group has four blocks:
1. *Op dit apparaat*: the switch and its kinds, then *Andere apparaten
   met meldingen (2)*. That list moves here from Privacy.
2. *Per e-mail*: the kinds and the Monday overview, and a row with the
   address that opens Account.
3. *Herinneringen van bandleden*: one row per band.
4. *Tips op het juiste moment*.

**J5. Leaving a band.** Vera's last gig with De Wolven is over.
- Ik → Instellingen → Ingrijpend lists *Uit De Wolven vertrekken…*. It
  opens the Vertrek (§4q), the same action as *Ik vertrek…* on her
  row in Leden.
- For aanhang the row reads *Uit de aanhang van …*. While waiting for
  approval it reads *Verzoek … intrekken…*.
- With no band left, `/` opens the no-band start page. It shows *Afscheid
  van De Wolven* (the takeaway and the afscheidsmap), her Muzikantkaart,
  the ways back in (*Code invullen*, *Band aanvragen*, *Voor jou in de Scene*) and her
  open conversations. Her rail is Vandaag and Ik.
- *Account verwijderen…* stays the last row, below a line: "Dit gaat over
  je hele account, niet over één band."

**J6. An aanhang member.** Joris follows De Wolven as aanhang. He opens
Akkoord and gets the aanhang start page.
- *Optredens*: the next gigs, with day, place and the number of songs in
  the set.
- *Nieuw om te horen*: "2 nieuwe takes", which opens Opnames.
- *Te doen*: an RSVP to give, a crew task he took, a Wie betaalde wat
  line to confirm.
- One line for the Aanhang channel's unread messages.
His rail gains Vandaag at the top. Agenda stays as the full list.

**J7. A member of two bands.** Bram also plays in Koperkapel.
- Vandaag shows both bands' next commitments in one *Straks* list.
- *Te doen* groups its rows by band: *Voor jou*, *De Wolven*,
  *Koperkapel*. Tapping a Koperkapel row switches the tab to Koperkapel
  and opens the row's home.
- *Sinds je laatste keer* lists De Wolven in full (the tab's band). Below it
  is one line, "Koperkapel · 4 nieuw ›".
- Ik → Overzicht → *Mijn bands* shows both bands with his roles and
  unread counts.
- Instellingen → *Jij in De Wolven* says "In Koperkapel heb je een eigen
  naam, foto en rollen · Naar Koperkapel".

**J8. Signed out or waiting.** Signed out, Ik shows only Instellingen,
with the groups that work on this device and *Account herstellen*. Tier
*wacht* keeps its waiting page. Ik → Overzicht repeats the wait as its
summary, with *Verzoek intrekken…* under Ingrijpend.

### Shared parts

The three overview pages are built from four parts, in `tiles.ts`, with
the `.jcard` and `.jdrow` styles of today's Vandaag:

1. **Kop** (header):
   - a picture: your picture on Ik, the band logo on Band, the date block
     on Vandaag;
   - the title in Archivo 28–32;
   - one context line;
   - the *samenvatting*;
   - the mascot on the right, with a mood from the summary's kind:
     *nod* when nothing waits, *look* when something does, *wave* on a
     first visit, never *shake*.
2. **Tegels** (tiles): a 4-column grid at 1440 (max width 1080, centred
   as today), 2 columns at 820, 1 column at 390. A *wide* tile spans two
   columns. The large value is Archivo 32 in the ink colour. Only the
   first tile of a page uses the accent colour.
3. **Lijst** (list): a titled card of *Rij* rows, with *Alles tonen*.
4. **Voet** (footer): quiet links, such as *Hele kroniek* or *Hele
   agenda*.

A tile, row or line opens its home. The pages never mark anything read
by being opened. *Sinds je laatste keer* keeps its explicit *Alles als
gelezen markeren*.

### The start page for a lid at 1440

```text
┌ Vandaag ──────────────────────────────────────────────────────────────────────────────────────────────────┐
│  ┌──────┐ Vandaag                                                                [mascot, look]           │
│  │ DO   │ do 19 dec · De Wolven en Koperkapel                                                             │
│  │ 19   │ Morgen 21:30 speel je met De Wolven in Café De Ruif. Vier dingen wachten op je.                 │
│  └──────┘                                                                                                 │
│ ┌ Straks ─────────────────────────────────────┐ ┌ Oefenen ──────────────┐ ┌ Gemist ───────────────┐       │
│ │ vr 20 dec · 21:30                           │ │ Avondrood · refrein   │ │ 7 nieuw               │       │
│ │ Optreden · Café De Ruif · De Wolven         │ │ Am → F                │ │ in De Wolven          │       │
│ │ Daarna: za 21 repetitie · De Wolven         │ │ Zwerver · intro       │ │ Koperkapel · 4        │       │
│ │         di 24 repetitie · Koperkapel        │ │                       │ │                       │       │
│ │ Hele agenda ›                             › │ │ Werklijst ›           │ │                     ↓ │       │
│ └─────────────────────────────────────────────┘ └───────────────────────┘ └───────────────────────┘       │
│                                                                                                           │
│ Te doen                                                                                                   │
│  Voor jou                                                                                                 │
│   ✉ Bevestig je e-mailadres · We stuurden een link naar bram@…                                       ›    │
│   ✓ Klopt dit? Pizza na de jam · € 8,00 · Koperkapel                                                 ›    │
│  De Wolven                                                                                                │
│   ⚑ Taak bij het optreden: geluid · vr 20 dec                                                        ›    │
│   ⚖ Stem: setlijst "Winter" vastzetten · open tot vr 12:00                            [ Ja ] [ Nee ]      │
│  Koperkapel                                                                                               │
│   ▤ Spullen: monitor terugbrengen · uiterlijk za                                    (switches band)  ›    │
│                                                                                                           │
│ ┌ Afronden · repetitie di 17 dec ────────────────────────┐                                                │
│ │  Speellijst nalopen                                  › │                                                │
│ │  Opnames bekijken                                    › │                                     Verbergen  │
│ └────────────────────────────────────────────────────────┘                                                │
│ ┌ Sinds je laatste keer · 7 nieuw sinds di 17 dec 22:10 ─────────────────────────────────────────────────┐   │
│ │  Avondrood · Jouw partij · Bas                     ›   Zwerver · Toegevoegd aan het repertoire  ›   │   │
│ │  Hotel Zuid · Nieuwe referentie · gisteren         ›   …                                            │   │
│ │  [ Nog 4 tonen ]                                                     Koperkapel · 4 nieuw ›         │   │
│ └─────────────────────────────────────────────────────────────────────────────────────────────────────┘   │
└───────────────────────────────────────────────────────────────────────────────────────────────────────────┘
```

- **Kop.** A date block in place of a picture. The context line names
  your bands, at most three, then "+n".
- **Tiles.**
  - *Leren voor {gig}* (wide, accent, first; U48): only while a leerlijst
    has open songs, so in practice for an invaller or a new member. Every
    band the person plays in is read, not only the tab's (W33, a dep in a
    second band): the soonest gig's list leads, and another band's tile
    names that band and opens its Oefenen there. "Leren voor do 24 dec", what is left, "1 van 2 afgevinkt
    · De Kade", then up to four open songs with a tick box and a *Reeks*
    button. Ticking here is the same private tick as on Oefenen and Leden;
    the tile steps aside once all is ticked. It sits above the fold at 390,
    before *Straks* and long before "Geen nieuwe bandregels".
  - *Straks* (wide, accent unless *Leren voor* leads): the next commitment across bands, then two
    more on small lines, each opening its event's page (`/afspraak/{id}`,
    §4ar), which holds a rehearsal's programme too, so there is no separate
    "Repetitie voorbereiden" (K47). *Hele agenda ›*
    opens Ik → Mijn agenda.
  - *Oefenen*: the next three werklijst items, by name. It opens Oefenen.
  - *Gemist*: the count for this band and one small line per other band.
    The arrow scrolls to the list.
- **Te doen.** *Voor jou* comes first: account rows, money checks,
  contact requests, invaller questions, the admin offer. Then one group
  per band, the tab's band first. Each row names its home in the hint.
  A row of another band first switches to that band (`switchTo`, with the
  home path), and the toast says so: "Naar Koperkapel".

  Two kinds keep their inline buttons as today: Bemiddeling asks
  (*Interesse* / *Nee*) and votes (*Ja* / *Nee*). Votes use the existing
  thread vote call.
- **Afronden** and **Sinds je laatste keer** are unchanged in behaviour.
  *Gemist* gains one line per other band at its foot.

### The start page for a lid at 390

```text
┌──────────────────────────────┐
│ ‹ Meer     Vandaag   [masc.] │
│ do 19 dec                    │
│ Morgen 21:30 met De Wolven.  │
│ Vier dingen wachten op je.   │
│ ┌──────────────────────────┐ │
│ │ Straks     vr 20 · 21:30 │ │
│ │ Café De Ruif · De Wolven │ │
│ │ daarna: za 21 repetitie  │ │
│ └──────────────────────── › │
│ ┌───────────┐┌────────────┐ │
│ │ Oefenen   ││ Gemist     │ │
│ │ Avondrood ││ 7 nieuw    │ │
│ └──────── › └────────── ↓ │
│ Te doen · 4                  │
│  Bevestig je e-mailadres  ›  │
│  Taak: geluid · vr 20     ›  │
│  Stem: "Winter" [Ja] [Nee]   │
│  Alles tonen                 │
│ Afronden · di 17 dec       › │
│ Sinds je laatste keer · 7     › │
└──────────────────────────────┘
```

At 390, Te doen shows four rows with their group names folded into the
hint. *Afronden* and *Gemist* are one row each and unfold in place.

### The start page per role

**Opening Akkoord.** `/` is the start page for everyone signed in (band
leader's decision, round 2).
- Built (U42): signed in, `/` and `/b/{slug}/` render Vandaag, and the URL becomes
  `/vandaag` under the band prefix as today. The manifest's `start_url`
  becomes `/`. The opt-in, its checkbox and `?start=1` go.
- A tab or app that is still open keeps its own URL. A reload keeps the
  path too. Akkoord adds no "last page" memory of its own: the browser
  already does that. Explicit links (an invite, a song, a notice) always
  win, as today.
- Signed out, `/` stays the landing page.
- Offline, the start page still opens (decided, C13). *Straks* comes from
  the offline planner copy (§4ab), with one line: "Offline. Te doen en
  Gemist komen terug zodra je verbinding hebt. Je liedjes staan klaar ›".

*Designed next (U54, §4af): the fixed shapes and block order below become
widgets that a composer picks and orders by urgency per person.*

**One page, chosen per person.** The server builds the page from the
person's tier in each band and their account roles (`GET /api/me/start`).
The browser draws it with the shared parts.
- One route, one component set.
- Blocks without data are left out, so a page never shows an empty shell.
- The order is always the same:
  1. role lines (Beheer, Bemiddeling);
  2. the Kop;
  3. the tiles;
  4. *Te doen*;
  5. *Afronden*;
  6. *Gemist*.

**Is "band leader" a role?** No. In the code every lid is equal (DESIGN
§10.2; `lidOnly` in `server/tiers.go`), and PERSONAS R1 keeps "a
contact person" as an open question. A band leader therefore gets the lid
page. The rows that only lids can act on (requests, approvals, the plan,
Bemiddeling asks, links that end soon) sort first in that band's group,
under the subheading *Beslissen*, at the top for every lid. No separate role is added (decided, C14).

| Person | Comes with | Start page shows, in order | Never shows |
|---|---|---|---|
| **Lid** | When and where next? What waits? What to practise? What did I miss? | Kop · *Straks* (wide) · *Oefenen* · *Gemist* · *Te doen* (*Voor jou*, then per band) · *Afronden* · *Gemist* list | band totals, plan, followers (Band); notice feed (bell); practice counts |
| **Band leader** (a lid) | The same, plus: who wants in, who waits for a second lid, is the plan full? | As lid. In each band's group the *Beslissen* rows come first: requests, approvals, reclaims, departures, In memoriam asks, a decided plan request, Bemiddeling asks, links ending within 3 days | the decisions themselves (they happen in Leden, Overleg and Bandinstellingen) |
| **Invaller** | Which gigs am I in, what is the set, what do I learn, until when am I in? | Kop with "Invaller in De Wolven t/m 14 mrt, daarna aanhang" · *Straks* (only events they are in or asked for; the gig pack link) · *Oefenen* with *Mijn leerlijst* first · *Te doen* · *Gemist* | lid-only rows, *Alleen leden* channels, band money beyond their own lines |
| **Aanhang** | When do they play? Anything new to hear? Did I say I'm coming? | Kop ("Aanhang van De Wolven") · *Optredens* (wide: the next gigs, day, place, the number of songs in the set) · *Nieuw om te horen* (takes *Voor aanhang*) · *Te doen* (RSVP, crew task, Wie betaalde wat) · one line for the Aanhang channel | lyrics, rehearsals, practice, readiness, other members' answers, *Gemist*, *Afronden* |
| **No band** (tier *geen*; also someone with only a Muzikantkaart) | How do I get (back) into a band? Did anyone react to me? | Kop ("Je zit nu in geen band") · *Bij een band komen* (wide: *Code invullen*, *Band aanvragen*, *Voor jou in de Scene*) · *Muzikantkaart* (on or off, on the invallerlijst) · *Te doen* (invaller questions, prikbord reactions, contact requests, unread conversations) | band data of any kind |
| **Oud-lid** (no other band) | What can I take along? Where do I go now? | As *no band*, plus an *Afscheid van {band}* tile (date, takeaway, afscheidsmap) that opens `/afscheid` | anything new from the band |
| **Waiting** (tier *wacht*) | Am I in yet? | The waiting page as today. For a person who also has another band, it is one row, "Wacht op goedkeuring van Koperkapel", in *Voor jou* | the waiting band's content |
| **Two bands, mixed tiers** (lid in De Wolven, aanhang of Koperkapel) | What is on in both? | One page. *Straks* merges both: Koperkapel's gigs as aanhang events, De Wolven's as commitments. *Te doen* groups per band, each with that band's tier rules. *Oefenen* and *Gemist* only for De Wolven. *Nieuw om te horen* for Koperkapel | anything of Koperkapel that an aanhang may not see |
| **Bemiddelaar** (account role) | Which requests wait for me? Which bands answered? | A *Bemiddeling* tile above the Kop: open requests, answers in, the next evening. It opens `/bemiddeling`. Then their own band page as above | the requests' details (they live on `/bemiddeling`) |
| **Organiser** | — | No start page: an organiser has no account. Their status page is the request's status code (PERSONAS R13) | — |
| **Server admin** | Does the server need me? | One line above everything when Beheer has attention items: "Beheer · 2 bandaanvragen · 1 melding ›". It opens Beheer → Overzicht. On a quiet day the tile stays, calm, below what waits: "Niets wacht op je · naar Beheer ›" (E57: the lock alone says nothing). Then their own page | any detail of the items |

**The rail item stays "Vandaag" for everyone.** The page answers one
question for every role: what matters now. The content differs, the
question does not.
- "Start" names a mechanism, not what you find there.
- "Thuis" is already the word for the no-band home ("Je thuis op deze
  server", `/afscheid`) and would read oddly for a lid.
- "Vandaag" is the name people know.
- The Akkoord logo in the rail also leads to `/`.
- The rail item is added where it is missing today: for aanhang (above
  Agenda) and for *geen* and *oud-lid* (above Ik). On phones Vandaag
  is the first bottom tab (decided, C15).

### The start page for aanhang at 1440

```text
┌ Vandaag ──────────────────────────────────────────────────────────────────────────────────────────────────┐
│  ┌──────┐ Vandaag                                                               [mascot, wave]            │
│  │ DO   │ Aanhang van De Wolven                                                                           │
│  │ 19   │ Morgen speelt De Wolven in Café De Ruif. Kom je?                                                │
│  └──────┘                                                                                                 │
│ ┌ Optredens ──────────────────────────────────┐ ┌ Nieuw om te horen ────┐                                 │
│ │ vr 20 dec · 21:30                           │ │ 2 takes               │                                 │
│ │ Café De Ruif · 14 liedjes                   │ │ Avondrood (live)      │                                 │
│ │ Daarna: za 11 jan · Het Huis                │ │ Zwerver               │                                 │
│ │ Alle optredens ›                          › │ │                     › │                                 │
│ └─────────────────────────────────────────────┘ └───────────────────────┘                                 │
│ Te doen                                                                                                   │
│   ✓ Kom je vrijdag? · Café De Ruif                                         [ Ja ] [ Misschien ] [ Nee ]   │
│   ⚑ Je taak bij het optreden: merchandise · vr 20 dec                                                ›    │
│ ✉ Aanhang-kanaal · 3 nieuwe berichten ›                                                                   │
└───────────────────────────────────────────────────────────────────────────────────────────────────────────┘
```

The RSVP answers in place. It uses the existing RSVP call, as votes do on
the lid page.

### The start page for aanhang at 390

```text
┌──────────────────────────────┐
│ Vandaag            [mascot]  │
│ Aanhang van De Wolven        │
│ Morgen speelt De Wolven.     │
│ ┌──────────────────────────┐ │
│ │ Optredens  vr 20 · 21:30 │ │
│ │ Café De Ruif · 14 liedj. │ │
│ └──────────────────────── › │
│ ┌──────────────────────────┐ │
│ │ Nieuw om te horen  2     │ │
│ └──────────────────────── › │
│ Te doen                      │
│  Kom je vrijdag?             │
│  [Ja] [Misschien] [Nee]      │
│  Taak: merchandise        ›  │
│ Aanhang-kanaal · 3 nieuw  ›  │
└──────────────────────────────┘
```

### The start page without a band at 1440

```text
┌ Vandaag ──────────────────────────────────────────────────────────────────────────────────────────────────┐
│  ┌──────┐ Vandaag                                                               [mascot, look]            │
│  │ DO   │ Je zit nu in geen band                                                                          │
│  │ 19   │ Met een code kom je erbij, of vraag een band aan. Twee muzikanten reageerden op je.             │
│  └──────┘                                                                                                 │
│ ┌ Bij een band komen ─────────────────────────┐ ┌ Muzikantkaart ────────┐ ┌ Afscheid ─────────────┐       │
│ │ [ Code invullen ]  [ Band aanvragen ]       │ │ Zichtbaar             │ │ De Wolven             │       │
│ │ Prikbord: 4 bands zoeken een bassist      › │ │ bas · Utrecht         │ │ sinds 2 dec           │       │
│ │                                             │ │ op de invallerlijst   │ │ afscheidsmap open     │       │
│ └─────────────────────────────────────────────┘ └─────────────────────› ┘ └─────────────────────› ┘       │
│ Te doen                                                                                                   │
│   ✉ Koperkapel vraagt: kun je op za 11 jan invallen (bas)?                                           ›    │
│   ☰ Twee reacties op je Beschikbaar op het prikbord                                                  ›    │
│   ✉ Gesprek met Sanne · 1 nieuw                                                                      ›    │
└───────────────────────────────────────────────────────────────────────────────────────────────────────────┘
```

*Prikbord: 4 bands zoeken een bassist* counts the open *Gezocht* posts for
the instruments on the person's card. Those posts are public to every
signed-in musician (§4v), so this is no count of private activity. Without
a card, the line reads "Prikbord: bands die iemand zoeken ›". *Afscheid*
shows only for an oud-lid.

### The start page without a band at 390

```text
┌──────────────────────────────┐
│ Vandaag            [mascot]  │
│ Je zit nu in geen band.      │
│ ┌──────────────────────────┐ │
│ │ Bij een band komen       │ │
│ │ [Code invullen]          │ │
│ │ [Band aanvragen]         │ │
│ │ Prikbord: 4 zoeken bas › │ │
│ └──────────────────────────┘ │
│ ┌───────────┐┌────────────┐ │
│ │ Kaart     ││ Afscheid   │ │
│ │ zichtbaar ││ De Wolven  │ │
│ └──────── › └────────── › │
│ Te doen                      │
│  Invallen za 11 jan?      ›  │
│  2 reacties op prikbord   ›  │
└──────────────────────────────┘
```

**Role lines** (admin, bemiddelaar) sit above the Kop at full width, one
row each, in the *Rij* style with the role's line icon. They never grow
into a list. Example: `⚙ Beheer · 2 bandaanvragen · 1 melding ›` and
`⚖ Bemiddeling · 3 aanvragen · 2 antwoorden binnen ›`.

### Ik → Overzicht at 1440

```text
┌ Ik ───────────────────────────────────────────────────────────────────────────────────────────────────────┐
│ (BV)  Bram                                                                     [mascot, nod]              │
│       Bas in De Wolven · Bas en zang in Koperkapel                                                        │
│       Je account is in orde. Je krijgt nog € 12,50 van twee mensen.                                       │
│ [ Overzicht ]  Agenda   Wie betaalde wat   Muzikantkaart   Instellingen                                   │
│                                                                                                           │
│ ┌ Mijn bands ─────────────────────────────────┐ ┌ Geld ─────────────────┐ ┌ Opslag ───────────────┐       │
│ │ De Wolven      lid · bas         3 nieuw  › │ │ + € 12,50             │ │ 1,4 GB                │       │
│ │ Koperkapel     lid · bas, zang            › │ │ van Sanne en Kees     │ │ eigen opnames en      │       │
│ │ + Aansluiten met een code                   │ │ 1 betaling te checken │ │ foto's · 300 MB privé │       │
│ └─────────────────────────────────────────────┘ └─────────────────────› ┘ └─────────────────────› ┘       │
│ ┌ Muzikantkaart ────────┐ ┌ Je account ───────────────────────────────────┐                               │
│ │ Zichtbaar             │ │ ✓ Herstelcode  ✓ Passkey  ✓ E-mail bevestigd  │                               │
│ │ bas · Utrecht         │ │ 3 apparaten · Meldingen: browser aan          │                               │
│ │ op de invallerlijst   │ │                              Instellingen ›   │                               │
│ └─────────────────────› ┘ └───────────────────────────────────────────────┘                               │
│                                                                                                           │
│ Wat wacht er op je? 4 dingen · Vandaag ›                                                                  │
│ Over Akkoord · Beloftes · Wat is nieuw                                                              │
└───────────────────────────────────────────────────────────────────────────────────────────────────────────┘
```

- Built (U43): `/ik` is Overzicht (`ikoverzicht.ts`, `GET /api/me/overzicht`).
  The picture opens Jij in {band} at `/ik/profiel`, with its rows unfolded.
  An account in no band gets Overzicht and Instellingen. Every signed-in
  account gets a *Mijn klussen* row with the number of confirmed upcoming
  jobs. It opens the account’s crew board across bands, including pending
  applications. Vandaag → Te doen opens that same board at the selected
  job with `/ik?crew={id}`. Instructions and contacts stay on the board.
  A confirmed job shows the gig link's place block too: the place, address
  and parking, next to the times (A2 BC-23); never the draaiboek's contact,
  phone or notes.
  A task's *Gast uitnodigen* link is the gig link `/optreden/{token}`: the
  person it is sent to opens it from WhatsApp without an account, sees the
  day, times, place and the task, types a name and taps *Ik doe dit*; then
  the contact, set titles and (for Geluid) the stage plan appear, with *Ik
  kan toch niet*. The band's task shows the name *via de link, zonder
  account* with *Plek vrijmaken*. *Meld je aan in de app* on that page keeps
  the account way (`/ik#crew=…`).
- **Kop.** Your picture, your name and one line per band with your usual
  roles. The summary is about you: the account state and your balance.
- **Tiles**, in order:
  - *Mijn bands* (wide, accent): one row per band with your tier, usual
    roles and unread count. A row switches to that band. An invaller's
    row adds "t/m 14 mrt". An open farewell folder has its own row for a former member. The last row is *+ Aansluiten met een code*.
  - *Geld*: your net balance in Wie betaalde wat, then the line to check.
  - *Opslag*: your own recordings and photos across bands.
  - *Muzikantkaart*: off or visible, with what is on it.
  - *Je account* shows a tuner beside the recovery code, another way to
    sign in, a confirmed address when mail is enabled, and a second device.
    Each missing item moves the needle 15° towards flat. With all in place
    it reads *Zuiver*. The heading and needle open the first missing
    setting. Each string opens its own setting. The same tuner sits above
    Instellingen → Account. Device count and notifications stay in the tile.
    The summary counts the visible strings. Vandaag counts tasks separately.
  - Later, *Volgers*: the follower total of your Muzikantkaart, shown
    only to you (§7.0.5).
  - Aanhang: *Nieuw om te horen* replaces *Opslag*.
- **No task list.** One line links Vandaag with its count.
- *Mijn weekoverzicht* (`/ik#week`) opens the selected topics on request.
  The weekly bell entry also opens it, at phone and desktop widths.

### Ik → Overzicht at 390

Since U92 (U78 M8) no tab strip on a phone (up to 700 px): the sections are a
list under the Kop, a live line each, and a section opens with *‹ Ik*. The list
holds the desk tabs' sections in the same order (M69). The
tiles for Geld and Kaart step aside. Mijn bands, Opslag and Je account stay.
The tuner puts its strings under the needle as tappable chips. Inside a
group of Instellingen only the group's own back shows.

```text
┌──────────────────────────────┐
│ ‹ Meer       Ik     [mascot] │
│ (BV) Bram                    │
│ Je account is in orde.       │
│ ┌──────────────────────────┐ │
│ │ Agenda                 › │ │
│ │ Volgende: vr 20 dec · De…│ │
│ │ Wie betaalde wat       › │ │
│ │ + € 12,50                │ │
│ │ Muzikantkaart          › │ │
│ │ Zichtbaar · bas          │ │
│ │ Instellingen           › │ │
│ │ Je account: in orde      │ │
│ └──────────────────────────┘ │
│ ┌──────────────────────────┐ │
│ │ Mijn bands               │ │
│ │ De Wolven · lid   3 nw › │ │
│ │ Koperkapel · lid       › │ │
│ └──────────────────────────┘ │
│ 4 dingen wachten · Vandaag › │
└──────────────────────────────┘
```

### Band → Overzicht at 1440

```text
┌ Band ─────────────────────────────────────────────────────────────────────────────────────────────────────┐
│ [logo 88] De Wolven                                                             [mascot, nod]             │
│           Folk en americana uit Utrecht · 4 leden · 1 invaller · 12 aanhang                               │
│ [ Overzicht ]  Leden ²  Bandpagina   Video's   Pot   Podiumplan   Spullen   Instellingen                  │
│                                                                                                           │
│ ┌ Klaar voor vr 20 dec? ────────────────────────────────────────────────────────────────────────────────┐ │
│ │ 12 van 14 klaar · Optreden · 21:30 · Café De Ruif · "Winter"                                          │ │
│ │ ███████████████████████████████████████████░░░░░  12 klaar · 2 instuderen · 0 uitzoeken               │ │
│ │ Nog niet op Klaar: Avondrood, Zwerver · Beschikbaar: 4 kunnen · 1 open · Taken open: geluid           │ │
│ └─────────────────────────────────────────────────────────────────────── Naar de dag in de Agenda › ┘ │
│ ┌ Leden ────────────────┐ ┌ Dit jaar ──────────────┐                                                      │
│ │ (BV)(SK)(JM)(TR)(VO)  │ │ 23 optredens           │                                                      │
│ │ ● 2 online            │ │ 61 liedjes             │                                                      │
│ │ 4 leden · 1 invaller  │ │ meest: Hotel Zuid      │                                                      │
│ │ 2 wachten op jullie › │ │                      › │                                                      │
│ └───────────────────────┘ └────────────────────────┘                                                      │
│ ┌ Releases (lid) ───────┐ ┌ Plan en opslag (lid) ──┐                                                      │
│ │ 3 · 1 openbaar        │ │ Basis                  │                                                      │
│ │ 41 volgers            │ │ ███░░░ 3,2 van 20 GB   │                                                      │
│ │                     › │ │ 5 van 8 leden        › │                                                      │
│ └───────────────────────┘ └────────────────────────┘                                                      │
│ ┌ Kroniek ──────────────────────────────────────────────────────────────────────────────────────────────┐ │
│ │  ♪ Zwerver op de setlijst "Winter" · 1 u           ›    ✓ Bandregels versie 3 · gisteren          › │ │
│ │  ★ Optreden Café De Ruif · 12 dec                  ›    + Vera kwam erbij als invaller · 10 dec      › │ │
│ │  Hele kroniek ›                                                                                        │ │
│ └────────────────────────────────────────────────────────────────────────────────────────────────────────┘ │
└───────────────────────────────────────────────────────────────────────────────────────────────────────────┘
```

- **Kop.** The logo, the name and the facts line. Since U99b it carries no
  readiness line: the *Klaar voor …?* tile below is the one place for it. A soft wash of the
  band's colour (`avatarColor(-id)` at 8 %) sits behind it. The other tabs
  get a 56 px bar with the logo at 32 px and the name.
- **Tiles** (built U45: `GET /api/band/overzicht`, `bandoverzicht.ts`), filtered on the server by tier:
  - *Klaar voor {dag}?* (full width, accent, first under the tabs; lid and invaller; U99b: the one home of readiness). It shows the
    next gig, the set's readiness from its song statuses, the titles not
    yet Klaar, availability counts and open crew roles. It opens the
    Agenda day. With no gig planned it shows the next rehearsal; with
    neither, "Nog niets gepland · Agenda ›". Only optie and bevestigd
    count as planned. The readiness is computed once (`store.Readiness`)
    and rides on the start page's *Straks* tile while the first
    commitment is that band's gig within a week, there only as one link
    line "Klaar voor vrijdag? 12 van 14 ›" to this tile (`/band#bReady`)
    when the gig has songs in its set. There is no personal
    practice state (decided).
  - *Leden* (lid, invaller): faces with presence, the count per tier and,
    for lids, "n wachten op jullie". It opens Leden.
  - *Dit jaar*: it opens Statistiek.
  - *Releases* (lid): live releases and how many are public; no play
    count (E17). It opens Bandpagina → Releases, where the follower total
    stands.
  - *Plan en opslag* (lid): it opens Instellingen → Plan en gebruik.
- **Kroniek.** The newest six entries of the band's timeline. The full
  timeline is at `/band#kroniek` (*Hele kroniek*). This is the band's
  history, not "since your last visit": that is Vandaag's *Gemist*.
- **No task list.** Requests, approvals and votes are acted on in Leden
  and Overleg, and listed in Vandaag.

### Band → Overzicht at 390

Since U92 (U78 M8) Overzicht stays the landing, and on a phone the tab strip
gives way to a section list under the *Klaar voor …?* tile (U99b: the tile
first, above the fold): one row per tab the
viewer has, with a live line (band totals and what the tab itself shows the
viewer: an invaller's Pot line is her own balance). A row opens the section
with *‹ Band* and its name, the band header folded; deep links such as
`/band/leden` open the section directly. Releases and Plan en opslag step
aside (the Bandpagina and Bandinstellingen rows carry them). From 701 px the
tabs stay as before.

```text
┌──────────────────────────────┐
│ ‹ Meer  [logo] De Wolven  [m]│
│ ┌──────────────────────────┐ │
│ │ Klaar voor vr 20 dec?    │ │
│ │ 12 van 14 klaar          │ │
│ │ ████████████░░  12·2·0   │ │
│ └──────────────────────── › │
│ ┌──────────────────────────┐ │
│ │ Leden                  › │ │
│ │ 5 leden · 2 invallers ·… │ │
│ │ Bandpagina             › │ │
│ │ 3 releases · 1 openbaar  │ │
│ │ Pot                    › │ │
│ │ In kas € 45,00           │ │
│ │ Podiumplan             › │ │
│ │ 9 dingen op het podium · │ │
│ │ Spullen                › │ │
│ │ 12 dingen · 1 uitgeleend │ │
│ │ Bandinstellingen       › │ │
│ │ Basis · 3,2 GB van 20 GB │ │
│ └──────────────────────────┘ │
│ ┌───────────┐┌────────────┐ │
│ │ Leden     ││ Dit jaar   │ │
│ │ ● 2 online││ 23 optred. │ │
│ └──────── › └────────── › │
│ Kroniek                    › │
└──────────────────────────────┘

┌──────────────────────────────┐
│ ‹ Band  Leden                │
│ Wacht op jullie …            │
└──────────────────────────────┘
```

### Ik → Instellingen at 1440

Four tabs since P0-30 (22 Dec 2026, "Beide"): the page was one long list of
ten groups, and theme, notifications and the data download each took 4–5
taps. The avatar menu now lists every Ik tab and the four settings tabs, so
each of those is one tap from the menu and one on the setting.

```text
┌ Ik ─ Overzicht · Agenda · Wie betaalde wat · Muzikantkaart · Uitnodigen · [Instellingen] ─────────────────┐
│ Instellingen                                      [ Zoek een instelling…            ]                     │
│ ✓ Bewaard in je account en zo ook op je andere apparaten, behalve een instelling met ‘dit apparaat’ erbij.│
│ [Dit apparaat] · Ik als muzikant · Account en veiligheid · Ingrijpend                                     │
│                                                                                                           │
│  Weergave              │ Weergave                                                                         │
│  Meldingen instellen   │ Thema, podiumlicht en taal.                                                      │
│  Spelers en diensten │  Thema                   Automatisch                                             │
│  App en offline        │   [ Automatisch | Licht | Donker ]                                               │
│                        │  Podiumlicht             Automatisch                                 Wijzigen    │
│                        │  Oefenen of Scene in de telefoonbalk  …                                          │
│                        │  Taal                    Nederlands                                  Wijzigen    │
│                        │  PEN  …                                                                          │
│                        │ Meldingen instellen                                                              │
│                        │  Wat komt waar (open: kinds × Dit apparaat, E-mail; Aanzetten)                   │
│                        │  …                                                                               │
└───────────────────────────────────────────────────────────────────────────────────────────────────────────┘
```

- **Four tabs** (`/ik/instellingen#apparaat`, `#muzikant`, `#veilig`,
  `#ingrijpend`), each with its groups:
  - *Dit apparaat*: *Weergave* (Thema, open; Podiumlicht; the bar's third
    slot; Taal; Pen), *Meldingen instellen*, *Spelers en diensten*, *App
    en offline* (install, offline, the pedal test, panel widths);
  - *Ik als muzikant*: *Jij in {band}* (`/ik/profiel`, which `/ik#prRoles`
    redirects to; its last row *Rekeningnummer*, `/ik/profiel#prIban`, E53, is
    the account's own optional IBAN for all bands: "Alleen wie jou geld schuldig
    is ziet het…", a live *Klopt* / "Dit rekeningnummer klopt niet" as it is
    typed, *Ten name van (optioneel)*, *Opslaan* and *Weghalen*), *Grepen en akkoorden* (Grepen with *Hand* open, Blad,
    Akkoorden);
  - *Account en veiligheid*: *Account* (`/ik/account`), *Apparaten*,
    *Privacy* (`/ik/privacy`), *Je gegevens en hulp*;
  - *Ingrijpend*: leave each band, delete the account.

  Without an address the page opens *Dit apparaat*. A group's own address
  (`/ik/instellingen#meldingen`, `#gegevens`, an old anchor such as
  `#aMail`) opens the tab that holds it, at that group; so do
  `/ik/profiel`, `/ik/privacy` and `/ik/account`, which stay real URLs.
  The signed-out list in `login.ts` keeps `/ik/account` and
  `/ik/instellingen`. Signed out there are three tabs (no Ingrijpend), in
  no band no *Jij in {band}*.
- **Jump list.** From a laptop up the tab's groups stand in a sticky list
  beside them; it lights the group in view, and a click scrolls to it and
  sets the URL. A tab with one group has none.
- **Thema** and **Hand** show their choice open at the top of their tab:
  the two looked for most. The other rows are folded to label and value;
  *Wijzigen* unfolds the segmented control. A screen setting keeps its
  *Alleen op dit apparaat* tick inside the unfolded editor, the one way to
  set something for this device only (M58).
- **Where it applies** (M58, A2 COH-8). Every setting row carries a tag after
  its label: *dit apparaat*, *je account*, the band's name (*Jij in {band}*,
  the instrument when chosen for that band or taken from its roles) or *per
  band* (reminders, quiet chats). The group gives the default (Overal: the
  account; Per band: the band; Dit apparaat: the device; in Account only
  the privacy switches, the account by the tab's name), a row its own (a ticked screen setting, *Uitloggen op dit
  apparaat*). Signed out every row reads *dit apparaat*. Actions and links
  (*Vertrekken*, *Je gegevens en hulp*, *Blad*'s link to Opmaak) carry none;
  *Wat komt waar* says it per column. *Anders op dit apparaat* is no group:
  one row in *App en offline* counts the rows set that way, and *Bekijken*
  fills the filter with *dit apparaat*, which shows every row that applies
  only here, each in its own place (`#anders` lands there).
- **Filter.** Typing searches every tab and narrows the page to matching
  rows (label, value, hint, the words of `registerPlaces`), with group
  headings kept. Esc clears it and returns to the tab. "Geen instelling
  gevonden. Zoek in heel Akkoord ›" opens Zoeken with the term. Zoeken
  also finds the four tabs by name.
- **Rows that need a server feature** say why in the value: "Uitgezet door
  de beheerder", "Niet op deze server". They are never hidden while the
  feature exists on another server. E-mail is the exception: it stays
  absent until a relay exists, as today.
- **Lists** (blocked people, devices, passkeys, push
  devices) show as one row with the count ("Geblokkeerd · 1 · Bekijken")
  and unfold in place.
- **When nobody keeps it up.** Nothing here goes stale: every row shows the
  value in force (the account's, or this device's where *Alleen op dit
  apparaat* is ticked), and the tab is chosen by the address, never
  remembered.

### The avatar menu

```text
┌───────────────────────────────┐
│ Bram · 2 bands                │  Overzicht (or the Ik section last chosen)
│ Agenda                        │
│ Wie betaalde wat              │
│ Muzikantkaart                 │
│ Uitnodigen                    │
│ INSTELLINGEN                  │
│ Dit apparaat                  │
│ Ik als muzikant               │
│ Account en veiligheid         │
│ Ingrijpend                    │
│ ───────────                   │
│ Probleem melden               │
│ Wat is nieuw                  │
│ ───────────                   │
│ Uitloggen                     │
└───────────────────────────────┘
```

Every Ik tab the person may open (in no band only what Ik offers there),
the open one lit. Signed out the menu stays short: Inloggen, Instellingen,
Herstelcode gebruiken, Over Akkoord, Privacy en huisregels.

### Ik → Instellingen at 390

```text
┌──────────────────────────────┐
│ ‹ Ik       Instellingen      │
│ [ Zoek een instelling…     ] │
│ ┌────────────┐┌────────────┐ │
│ │Dit apparaat││Ik als muz. │ │
│ └────────────┘└────────────┘ │
│ ┌────────────┐┌────────────┐ │
│ │Account en  ││ Ingrijpend │ │
│ │veiligheid  ││            │ │
│ └────────────┘└────────────┘ │
│ Weergave                     │
│  Thema          Automatisch  │
│  [Automatisch|Licht|Donker]  │
│  Podiumlicht       Wijzigen  │
│  …                           │
│ Meldingen instellen          │
│  …                           │
└──────────────────────────────┘
```

The four tabs stand two by two, each at least 44 px. A tab shows its
groups whole, one under the other; there is no separate list of groups and
no group back: *‹ Ik* is the one way back. An unfolded editor sits under
its row. The filter searches every tab and shows each result with its
group name.

### Band → Leden, Bandpagina and Instellingen

Built with U40d (18 Dec 2026). The reach audit (U46) asked for the band's
own channel to be reachable and for the frequent parts on top, so Bandpagina
opens with *Berichten van de band* and *Releases* before the editors. Until U40e, the first tab is a plain
*Overzicht* with *Statistiek*, the gallery and the Kroniek, and the large
header stays on every tab.

- **Leden** starts with *Wacht op jullie*: departures, In memoriam asks,
  requests, approvals and reclaims, in today's components. The block is
  omitted when empty. Then *Leden*: for a lid the first row is *Uitnodigen*,
  which unfolds the invite form, and each row shows the tier as a word and
  opens the member's card, where the tier chip lives (U66, U81). Then *Links en zoeken*: *Actieve links* (moved from Bandinstellingen),
  *Iemand zoeken* (prikbord) and one line "Wie laat iemand toe: Wie
  uitnodigt, beslist · Wijzigen", which links to Instellingen → Toegang.
  Then *Afspraken* and *Leerlijst*. A chip row under the slim header jumps
  to these five anchors.
- **Bandpagina** (`/band/bandpagina`) holds everything others can see of
  the band:
  - *Over de band*: logo, camera and bio; the editor moves here from
    Profiel;
  - *Op de bandpagina*: region, genres, links, gigs, takes, Openbaar and
    *Mijn naam*;
  - *Releases* (lid);
  - *Gevonden worden*: bandgids, repertoire overlap, Boekbaar.
  A line at the top shows the state: "Openbaar op /p/de-wolven ·
  Bekijken · Link kopiëren", or "Alleen voor ingelogde bands". Invallers
  read it and see no editors, as today. The old anchors `#bPageBox`,
  `#uitgaven`, `#bandgids` and `#boekbaar` redirect here.
- **Instellingen** (`/band/instellingen`) uses the Ik row pattern, with
  five groups:
  - *Band*: the name;
  - *Toegang*: who decides;
  - *Plan en gebruik* (lid): today's pane, behind a row "Basis · 3,2 van
    20 GB · Wijzigen";
  - *Je gegevens*: *Exporteren* (lid);
  - *Ingrijpend*: *De band laten rusten* (with its vote), then *Band
    opheffen*, last and closed by default as today.
  The groups are short enough to need no jump list at 1440. At 390 they
  are the same list of groups as Ik. `#plan`, `#opheffen` and
  `#nieuweLeden` keep working.


### Inventory

Today's items, with their new home (**bold**), who sees them and an
estimated frequency of use. *V*, *I* and *B* stand for Vandaag, Ik and
Band. *T* is a tile, *D* is a Te doen row, and *I·* is an Instellingen
group. Nothing that was findable disappears. Every Instellingen row
registers with Zoeken (`registerPlaces`), as the display settings do
today.

**Vandaag** (`today.ts`)

| Item | Today | Who | Use | New home / place |
|---|---|---|---|---|
| Date, band name, *Vernieuwen* | header | lid, invaller | daily | Kop (date block, your bands). *Vernieuwen* goes: live updates refresh it. |
| *Eerstvolgende afspraken* (4, 90 days, across bands; *Repetitie voorbereiden*) | panel | lid, invaller | daily | **V · Straks** tile; full list **I → Agenda** |
| *Te beantwoorden*: room needs (lid), Bemiddeling asks (inline), gear tasks (lid), contact requests, invaller questions, open votes, approval/request/connect/wbw notices | panel, this band only | lid, invaller | daily | **V · Te doen**, across bands, grouped. Each row opens its home: Spullen, Pot or the event, Ik → Instellingen → Contact en blokkeren, Muzikantkaart, Overleg, Leden, Wie betaalde wat |
| *Oefenen* (leerlijst link, werklijst 3) | panel | lid, invaller | daily | **Oefenen** is home; V · *Oefenen* tile (names) |
| *Recente activiteit* (other notices, 5) | panel | lid, invaller | — | **dropped**: the bell is home (decided) |
| *Afronden* (a quiet summary of the latest evening for three days, after a gig as long as its balance is open; hide per account) | card | lid, invaller | per session | **V · Afronden** (C16) |
| *Sinds je laatste keer* (band changes, *Alles als gelezen*) | card | lid, invaller | per visit | **V · Gemist**, this band in full plus one line per other band |
| *Open Vandaag bij het starten* (per device, per band) | checkbox | lid, invaller | once | **dropped**: `/` is the start page for everyone; the installed app's `start_url` becomes `/` |

**Ik**

| Item | Today | Who | Use | New home / place |
|---|---|---|---|---|
| Name, photo, roles (per band) | `/ik` Profiel | full; aanhang no roles | rare | **I· Jij in {band}** (`/ik/profiel`); roles in the Ik Kop |
| Wat neem je zelf mee | `/ik` Profiel | lid, invaller | rare | **I· Jij in {band}** |
| Mijn klussen bij optredens | `/ik` button `#ikCrew` | anyone with a task | per gig | **the event's Klussen**; V · D per open task; aanhang: Agenda strip |
| Agenda of all bands, .ics feed | `/ik/agenda` | all but geen | weekly | **I → Agenda** (unchanged); V · Straks shows the next three; the feed stays on Agenda |
| Wie betaalde wat | `/ik/wiebetaaldwat` | all | per event | **I → Wie betaalde wat**; I · *Geld* tile; V · D for *Klopt dit?* |
| Muzikantkaart, invallerlijst, nummers die ik ken, prikbord | `/ik/muzikantkaart` | all but geen | rare | **I → Muzikantkaart**; I · tile; V · D for invaller questions |
| Requests for you and requests sent | `/overleg/inbox` | members and card holders | weekly | **Overleg → Inbox** and V · D for incoming |
| Blocked people | `/ik/privacy` | members and card holders | rare | **I· Privacy** |
| Contactverzoeken ontvangen, Vindbaar, Laat mijn band zien waar ik ben | `/ik/privacy` | all | once | **I· Privacy** |
| Probation, frozen notes | `/ik/privacy` | when set | rare | **I· Privacy**; the Ik summary line |
| Push devices list | `/ik/privacy` | all | rare | **I· Meldingen instellen** (moved) |
| Herstelcode, e-mail address, passkeys, password, account alerts | `/ik/account` | all | once | **I· Account**; I · *Je account* tile; V · D while one is missing |
| Naar Beheer | `/ik/account` | admin | — | **dropped** (the header lock is home) |
| Maak mij beheerder, claim code | `/ik/account` | first lid; folded | once | **I· Account** (folded, open for the one-time offer). Not on Vandaag (S49): the server's operator, not the band's day; BEHEER.md step 1 sends them to Ik → Account |
| My devices, pairing, *Uitloggen op dit apparaat* | `/ik/instellingen#apparaten` | all | rare | **I· Apparaten**; the avatar menu keeps *Uitloggen* |
| Accounts koppelen | `/ik/account` | all | once | **I· Account** (folded) |
| Mijn gegevens downloaden, Probleem melden, policies | `/ik/account` | all | rare | **I· Je gegevens en hulp**; the avatar menu keeps *Probleem melden* |
| Account verwijderen | `/ik/account` (middle) | all | once | **I· Ingrijpend** (last) |
| Account herstellen (signed out) | `/ik/account` | signed out | rare | **I· Account** |
| Installeren | top of Instellingen | browser | once | **I· App en offline** (tab *Dit apparaat*) |
| Taal, Vertaling verbeteren | Instellingen | all | once | **I· Weergave** (tab *Dit apparaat*) |
| 21 display rows | Instellingen | all | rare | **I· Weergave** (theme, stage light, bar, pen) and **I· Grepen en akkoorden** (tab *Ik als muzikant*: Grepen, Blad, Akkoorden) |
| Spelers insluiten, YouTube-host, Spotify | Instellingen | all; Spotify when offered | once | **I· Spelers en diensten**; V · D when Spotify expires within 14 days |
| Tips, reminders (this band only), Meldingen op dit apparaat, e-mail kinds | Instellingen | full; mail when on | once | **I· Meldingen instellen** (reminders: one row per band) |
| Offline, Nu bijwerken, wissen; pedal test, tuner; panel widths | Instellingen · Dit apparaat | full / all | rare | **I· App en offline** (the pedal as the *Testen* row; the tuner moved to Oefenen's header in U52 and stays in the song and stage menus) |
| Leave a band | band menu (aanhang, wacht); Leden row (lid, invaller) | all | once | **I· Ingrijpend** (one row per band); the old places stay as shortcuts |
| Over Akkoord, Beloftes, Wat is nieuw | Ik footer | all | rare | unchanged |

**Band**

| Item | Today | Who | Use | New home / place |
|---|---|---|---|---|
| Header: logo, name, bio, facts, count | every tab | lid, invaller | — | B · Overzicht Kop only; a slim bar on the other tabs |
| Profiel bewerken (logo, camera, bio) | Profiel | full | rare | **B → Bandpagina → Over de band** |
| Statistiek | Profiel button | full | monthly | **B → Statistiek** (`/band/statistiek`); B · *Dit jaar* tile |
| Jump links (bandpagina, bandgids) | Profiel | full | — | **dropped** (both now on Bandpagina) |
| Member gallery with presence | Profiel | full | daily | **B → Leden**; B · *Leden* tile (faces) |
| Band page editor (region, genres, links, gigs, takes, Openbaar, name on page) | Profiel | lid edits, invaller reads | rare | **B → Bandpagina** |
| Releases | Profiel (lid) | lid | per release | **B → Bandpagina → Releases**; B · *Releases* tile |
| Kroniek | Profiel bottom | full | rare | **B → Overzicht → Kroniek** (newest six; full list at `#kroniek`) |
| Departures, In memoriam asks, requests, approvals, reclaims | Leden top | full / lid | weekly | **B → Leden → Wacht op jullie**; V · D; B · *Leden* tile count |
| Members with tier, end date, remove | Leden | lid edits | weekly | **B → Leden** (rows unchanged) |
| Iemand zoeken, Iemand uitnodigen | Leden | full / lid | rare | **B → Leden**: *Uitnodigen* is the first row; Iemand zoeken under *Links en zoeken* |
| Uitnodigingen en goedkeuring text | Bandinstellingen | full | — | **merged** into Leden's invite text |
| Actieve links | Bandinstellingen | lid, invaller | rare | **B → Leden → Links en zoeken** (moved) |
| Bandregels, Leerlijst | Leden | full | rare | **B → Leden**; V · D for an open vote; the newcomer's own list at the top of Oefenen (decided, C9) |
| Pot, Podiumplan, Spullen | tabs | as today | per gig | unchanged; Spullen and Pot rows in V · D |
| Bandnaam | Bandinstellingen | lid edits | once | **B· Band** |
| Bandgids, Repertoire-overlap, Boekbaar | Bandinstellingen | lid | rare | **B → Bandpagina → Gevonden worden**; V · D for a Boekbaar ask |
| Plan en gebruik, Meer nodig? | Bandinstellingen | lid | rare | **B· Plan en gebruik**; B · tile |
| Nieuwe leden en invallers (who decides) | Bandinstellingen | lid | once | **B· Toegang**; a line in Leden links to it |
| Code of link invoeren | Bandinstellingen | all | — | **dropped** here: the band chip, the no-band start page and the signed-out Band page keep it |
| Exporteren | Bandinstellingen | lid | rare | **B· Je gegevens** |
| Rusten, Wekken, Zichtbaar blijven; Band opheffen | Bandinstellingen | lid | once | **B· Ingrijpend** (opheffen last; `#opheffen` kept) |
| Member menu | Profiel, Leden | as today | — | unchanged |

Nothing about the server is set on these pages. The one server item,
*Naar Beheer*, repeats the header lock and goes.

### Copy

The Dutch reads like a bandmate talking: you-form, present tense, short.
There are no exclamation marks except in the first-visit welcome. Numbers
come before nouns ("12 van 14 liedjes"). Days are written "vr 20 dec",
or "vandaag" or "morgen" within two days. Each page's summary keeps to its
job: Vandaag is about now, Ik about you, Band about the band.

| Where | Text |
|---|---|
| Vandaag, things wait | "Morgen 21:30 speel je met De Wolven in Café De Ruif. Vier dingen wachten op je." |
| Vandaag, nothing waits | "Niets dat op je wacht. Volgende keer: za 21 dec, repetitie met De Wolven." |
| Vandaag, first visit | *Welkom in {band}* · "Drie dingen om mee te beginnen." |
| Vandaag, other band row toast | "Naar Koperkapel." |
| Ik, all fine | "Je account is in orde." (plus the balance when it is not zero: "Je krijgt nog € 12,50 van twee mensen.") |
| Ik, something missing | "Nog 2 dingen te regelen voor je account." |
| Vandaag, no band | "Je zit nu in geen band. Met een code kom je erbij, of vraag een band aan." |
| Vandaag, aanhang | "Morgen speelt De Wolven in Café De Ruif. Kom je?" |
| Vandaag, offline | "Offline. Te doen en Gemist komen terug zodra je verbinding hebt. Je liedjes staan klaar ›" |
| Role line, admin | "Beheer · 2 bandaanvragen · 1 melding ›" |
| Role line, bemiddelaar | "Bemiddeling · 3 aanvragen · 2 antwoorden binnen ›" |
| Band, nothing planned | "Nog niets gepland. De laatste repetitie was op 14 dec." |
| Band, resting | "De band rust sinds 1 dec. Alles is te lezen; wekken kan onder Instellingen." |
| Te doen, security | "Bewaar je herstelcode" · "Zonder herstelcode kom je er op een nieuw apparaat niet meer in." |
| Te doen, sign-in | "Inloggen zonder dit apparaat" · "Een passkey of wachtwoord, voor als je telefoon kwijt is." |
| Te doen, mail | "Bevestig je e-mailadres" · "We stuurden een link naar bram@…." |
| Te doen, Spotify | "Spotify opnieuw koppelen" · "Je koppeling loopt af op 2 jan." |
| Te doen, request | "Joris wil aanhang worden" · the request's note in quotes · "Beslissen bij Leden" |
| Ik → Vandaag line | "4 dingen wachten op je · Vandaag ›" |
| Kroniek foot | "Hele kroniek ›" |
| Instellingen sync line (Dit apparaat, Ik als muzikant) | "Bewaard in je account. Bij elke instelling staat waar die geldt: je account (dan ook op je andere apparaten), dit apparaat of een band." (M58) / "Nog niet in je account bewaard. Gaat vanzelf zodra er verbinding is." |
| Filter, nothing found | "Geen instelling gevonden. Zoek in heel Akkoord ›" |
| Ingrijpend intro | "Dingen die je niet zomaar terugdraait. Elke stap vraagt nog om bevestiging." |
| Account verwijderen | "Dit gaat over je hele account, niet over één band." |
| Leave rows | "Uit De Wolven vertrekken…" (lid, invaller) · "Uit de aanhang van De Wolven…" (aanhang) · "Verzoek bij De Wolven intrekken…" (wacht) |

Group names and their one-liners:
- *Jij in De Wolven*: "Zo zien je bandleden je."
- *Weergave*: "Thema, podiumlicht en taal." (the Pen rows follow once a pen touched the device)
- *Grepen en akkoorden*: "Hoe grepen en akkoorden er voor jou uitzien."
- *Spelers en diensten*: "Spelers en je eigen Spotify."
- *Meldingen*: "Wat je hoort, waar en van wie." It opens with *Wat komt waar* (U67), unfolded: the kinds down, the channels across (*Dit apparaat*, *E-mail* while the server sends notice mail), a *Zoals standaard* row on top that resets a column, and *Aanzetten* in the device column while it is off. The bell always lists everything.
- *Privacy*: "Wie jou kan bereiken en wat je band ziet."
- *Account*: "Inloggen, herstellen en je e-mailadres."
- *Apparaten*: "Waar je bent ingelogd."
- *App en offline*: "Alleen voor deze browser."
- *Je gegevens en hulp*: "Downloaden, een probleem melden, de regels."

### Data and API

Existing endpoints stay the source of every list and of every action.
Three read-only summary endpoints feed the overview pages. Each page then
needs one request instead of ten, and the server decides what each tier
may see. All three are `no-store` and mark nothing read.

- **`GET /api/me/start`** (account path: add `me\/start` to
  `ACCOUNT_API` in `core.ts`). Anyone signed in. The server picks the
  blocks per band tier and account role.
  - `shape`: `full`, `aanhang`, `home` (no band, oud-lid) or `mixed`.
    *Wacht* without another band keeps its waiting page.
  - `roles[]`: `{role: 'admin'|'mediator', text, href, counts?, calm?}`. The admin's line
    reuses the attention counts of Beheer → Overzicht and is always there
    for an admin (E57): `counts` per kind (requests, musicians, plans,
    held, reports, problems, server) for the client's language, `calm` when
    nothing waits ("Niets wacht op je · naar Beheer"). The mediator's
    reuses the Bemiddeling queue counts, only above zero.
  - `summary {text, kind}`.
  - `next[]`: up to 3 commitments across bands, the shape of
    `/api/me/agenda`.
  - `todo[]`: `{kind, band?, slug?, title, hint, href, inline?}`. It is
    built per band with the tier rules of that band: room needs and gear
    (lid), Bemiddeling asks, open votes without your vote, approvals and
    requests (lid), departures and In memoriam asks, crew tasks. Then the
    rows for you: Wie betaalde wat checks, contact requests, invaller
    questions, account state (recovery phrase, sign-in ways, mail
    confirmation), Spotify expiry and the admin offer.
  - `practice[]`: up to 3 werklijst or leerlijst items of the tab's band,
    with title and section or change (full members only).
  - `gigs[]` and `new_takes {count, titles}` for aanhang bands.
  - `home`: the card state, the open *Gezocht* count for the card's
    instruments, the afscheid of an oud-lid.
  - `missed[]`: `{slug, name, count}` for the bands other than the tab's.
    The tab's band keeps `GET /api/catchup` for its full list and its
    receipt.

  *Afronden* keeps its own call (`sessies.ts wrapUp`).
- **`GET /api/me/overzicht`** (account path).
  - `summary`;
  - `bands[]`: slug, name, tier, logo version, usual roles, unread,
    invaller end date;
  - `money`: your net balance and lines to check;
  - `storage`: your own bytes, and the private share;
  - `card`: on or off, and the shown facts;
  - `account`: recovery phrase, sign-in ways, mail state, device count,
    notification state on this device (the browser adds the last);
  - `todo_count`: the Vandaag count, for the link;
  - later, `followers` (§7.0.5).
- **`GET /api/band/overzicht`** (band-scoped; lid and invaller; aanhang
  gets 403 as for the Band page).
  - `summary`;
  - `next`: event, day, start, place, setlist, `ready {klaar, oefenen,
    uitzoeken}`, titles not Klaar, `availability {ja, nee, open}`,
    `crew_open`, and the next rehearsal;
  - `members`: counts per tier, the first eight faces, who is new, and,
    for lids, `waiting`;
  - `year`: gigs, distinct songs, the most played;
  - for lids only, `releases {live, public}` and `plan`.
  The Kroniek keeps `GET /api/kroniek` (the client keeps six, as
  `kroniekPane` does). Presence stays client-side.
- **Reused as they are:**
  - `/api/catchup` (GET, POST);
  - `/api/reminders` per band for the *Herinneringen* rows;
  - `/api/push/devices`, `/api/mail`, `/api/account`, `/api/me/privacy`
    and `/api/spotify` for the Instellingen rows;
  - the thread vote and Bemiddeling answer calls for the inline buttons.
- **Live**: each overview reloads on its events (`me`; live `notices`,
  `band`, `members`, `planner`, `setlists`, `played`), at most once per
  5 s, without replacing a focused element.
- **Search**: every Instellingen row on both pages calls `registerPlaces`
  with its group.
- **i18n**: Vandaag, Ik's Overzicht and Instellingen go through `t()`.
  The Band pages stay Dutch until the I-items reach them.

### What goes

- Vandaag's *Recente activiteit* panel (the bell is home) and its
  *Vernieuwen* button.
- The start-page opt-in: the per-band checkbox, `startToday()`,
  `akkoord.start.{owner}` and `?start=1` in the manifest. `/` is the start
  page.
- The *Te doen* strip on Agenda proposed for aanhang. Aanhang get the
  start page instead.
- The Ik tabs *Profiel*, *Privacy* and *Account*. Their URLs stay and open
  the matching group of Instellingen.
- `#ikCrew` on Ik.
- The Profiel tab of Band, its jump links, the large header on every tab,
  and the gallery as a separate block.
- In Bandinstellingen: *Uitnodigingen en goedkeuring* (merged into
  Leden), *Code of link invoeren*, and the active links (moved to Leden).
- *Naar Beheer* in Account.
- The reminders block that served only the tab's band.
- The pedal and tuner buttons as loose rows. They become one *Testen*
  row.

### Invalwerk: a dep's own jobs, fee and paid (E92, 22 Dec 2026)

Band leader's decision C21 (22 Dec 2026, invallers by trade): small
personal additions, among them a personal list of dep jobs with fee and
paid. Context, moments and journeys: the queue's E92 notes.

- **Where.** Ik → **Invalwerk** (`/ik/invalwerk`), a section without a tab
  of its own, like *Mijn opnames*. Ik → Overzicht shows it (a row beside
  *Mijn klussen* from 701 px, so bands, card and account stay one row of
  tiles; a row of the section list on a phone) for anyone who is or was
  an invaller in a band here, keeps a job, or is on the invallerlijst. Ik →
  Wie betaalde wat ends with a line to it for anyone else, and Zoeken finds
  it.
- **What it shows.** A summary (still to receive, from which bands; this
  year's total and count; jobs to come), *Invalbeurt toevoegen* (W47: an invaller's paid dates are *Invalbeurten*; *Klussen* are crew tasks), *Downloaden
  (CSV)*, then *Nog niet betaald* (oldest first), *Komend* (soonest first)
  and *Betaald* (folded, newest first). A row: date, band, part, place, the
  amount or "geen gage genoteerd", where it comes from (*via Akkoord*,
  *zelf toegevoegd*), the note, *Betaald* (one toggle) and *Wijzigen*.
- **Derived (rule 7).** A gig (optreden, not cancelled) of a band on this
  server in which the person was an invaller on that day, and on which they
  play: on the date's own line-up, a part their *Kan* filled while they are
  an invaller, an invaller fee recorded for them (K49), or a share of that
  gig's gage in the Pot. An invaller fee alone counts in any tier. The
  band's fee is their share of the gig's gage in the Pot, else the fee
  offered with the ask. Invaller periods are recorded from migration 0228
  on (`invaller_spells`), so a job stays theirs after a one-gig membership
  ends or they become a lid; a lid's own gigs are never dep jobs.
- **Kept once seen.** A derived job's date, band, part, place and the
  band's fee follow the band while it still derives. Afterwards it stays,
  marked *De band schrapte deze datum*, *Niet meer in de agenda van de
  band* or *Je staat niet meer op de line-up*, and does not count in the
  totals until the person marks it paid; a job still to come that the
  person never touched goes when it no longer derives.
- **What the person sets wins.** Their own amount (the band's figure stays
  as a hint when it differs; empty is the band's again), the note,
  *Betaald*, and *Weghalen* (a band job is hidden for good; nothing
  changes for the band). Their own jobs (a band off Akkoord: date, band,
  place, fee, note, paid) change only when they change them.
- **When nobody maintains it.** Jobs via Akkoord need no upkeep. When
  nobody ticks *Betaald*, a played job stays under *Nog niet betaald* and
  counts as still to receive; the page never guesses it was paid.
- **Private.** Only the account's own routes (`GET`, `POST /api/me/invalwerk`,
  `PUT`, `DELETE /api/me/invalwerk/{id}`), in every tier and in no band. No
  band, lid or admin route reads it; not in the band export, never in the
  Pot or the Verrekenen balance (E52, the band's ledger). In the person's
  own export (`invalwerk.json`); deleted with the account. No payment link
  and no payment processing.

## 4ae. Tap budgets: how far a journey may be (U46, 18 Dec 2026)

How often a person needs something sets how far away it may be. Count
taps from opening Akkoord (`/`), signed in as that person, on the
shortest real path. A typed field counts as one tap. When the last tap
is the action itself (answer, play, save), it counts too.

| How often | Budget | Entry point |
|---|---|---|
| Daily | ≤ 2 | Visible without scrolling and outside any menu, at 390 and at 1440 |
| Weekly | ≤ 3 | Visible without scrolling and outside any menu |
| Once, on the first visit | ≤ 3 | On the start page until done |
| Monthly | ≤ 4 | May sit one level down (a tab, a section), not only in a menu |
| Rare | ≤ 6 | May sit in a menu or under *Ingrijpend* |

Each reach journey records free hands (`none`, `one`, `both`), where the
eyes are (`chart`, `band`, `glance`, `screen`), noise (`quiet`, `ambient`,
`rehearsal`, `stage`) and a hand-action budget for the moment. The
instrument may already be in hand, leaving one hand for a single action.
During a performance that budget is zero. A tap, typing, a keyboard
shortcut or a final action counts. Preparation and pedal turns remain
visible in the overall route count. The report flags excess actions,
and a hand action while playing fails the test.

Three more checks go with the count:
- **Where it starts.** Measure from the trigger a person really has (a
  notice, the bell, a shared link, the page they are on), not only from
  `/`. A notice opens the answer, not the page above it.
- **Where it lives.** The destination is the home of §4ad's table *Questions
  and where people look*. A journey filed under another persona's page
  is wrong even when it is short.
- **How it arrives.** The answer is above the fold at both widths, in the
  person's own words ("Wat moet ik leren voor zaterdag?", not a list
  name), with one obvious next action and a clear state (empty, done,
  waiting, error). No sideways scroll.

**Budget changes (U70, 19 Dec 2026).** Where a journey was over its budget
because its frequency was set too high, the frequency changed, with the
reason:
- *Drill the chord changes of any song* (`lid-drill`): weekly → monthly. The
  weekly drill is of the songs someone is learning, and that is one tap from
  Vandaag (*Leren voor …* → *Reeks*, `inv-drill`) or from Oefenen. Drilling
  an arbitrary song from its page (*Liedacties* → *Oefen deze grepen*, U56)
  is occasional.
- *Write a part in the shared song* (`lid-part-lane`): from an open song,
  choose Bewerken → Tab. Voor starts on the player's assigned part or
  Iedereen. Picking Bas or Drums sets up strings or drum rows on an empty
  grid. A tap on a folded part in the text opens its lines for editing.
  On the sheet, players see the shared chart and their parts by default.
  Tap the hidden names at a section to see the rest, or set Andere partijen
  in Opmaak. Tab and solo visibility still apply.
- *Stop together at a break* (`drummer-stop`). Write `| HIT . . STOP |`
  on the chord line. The sheet, paper and Podium show the directions,
  even to singers in Alleen tekst. With the click running, the same STOP
  appears beside beat four. The drummer reads it with both hands occupied.
  A push sounds just ahead of its beat. The metronome keeps counting
  through rests and the band decides when to release a hold.
- *Read your part on stage* (`lid-podium-eigen-partij`). Once Podium is
  open, the drummer sees the assigned drum rows without touching the
  screen. Andere partijen tonen in the stage bar (⋯ on a phone) lasts
  for this performance. Paper has its own Alle partijen afdrukken setting.
- *Stand in on bass* (`invaller-ziet-baslijn`). If the song assigns you
  no part, the chart follows your band instrument, usual roles or account
  instrument. With none of these, choose once on the sheet, including
  Alles to keep all parts. Change the choice in Opmaak → Mijn partij.
  Unlabelled staves and the shared words stay visible to everyone.
- *Write a new tab staff* (`lid-tab-new`): monthly → rare. A tab staff is
  written once per riff, while arranging a song; most songs never get one.
  From the song page this takes two taps on desktop (Bewerken, + Tab)
  and three on phones (Bewerken, Invoegen, Tab).

Searching counts the field's Enter as part of typing it, as a phone
keyboard's *Ga*: on Liedjes, Enter opens the first song the search leaves.

`test/e2e/reach.mjs` walks the journeys in `reach-journeys.mjs` (one per
persona and question) at 390×844 and 1440×900 and records, per step,
what was tapped, whether it was on screen and whether it sat behind a
menu, plus the arrival's screenshot. It records; it does not judge. It
fails only when a path that exists breaks. A journey with no path today
says why.

## 4af. The start page as widgets, chosen per person (U54, designed 19 Dec 2026)

Builds on §4ad (*The start page per role*) and §4ae (tap budgets). The
questions table of §4ad stays the source of what the page answers. This
section replaces its fixed block order and its four fixed shapes with
widgets that a server-side composer picks and orders per person. Until
U54a lands, §4ad describes what is built.

Band leader, 19 Dec 2026: "Shouldn't that start page be smart? Each role
has overlap… shouldn't it be modular, with widgets based on role, tier
and so on? Now it is maybe a bit too barebones."

### What the start page is today

Built in U42, U48 and U50 (`internal/server/start.go`, `web/src/app/today.ts`,
`tiles.ts`). `GET /api/me/start` returns one *shape* and a fixed set of
fields. The browser draws them in a fixed order: role lines, the Kop, the
tiles, *Te doen*, the aanhang channel line, *Afronden*, *Gemist*.

| Shape | When | Tiles, in order | Below the tiles |
|---|---|---|---|
| `full` | lid or invaller in at least one band, aanhang nowhere | *Leren voor {gig}* (only with open leerlijst songs) · *Straks* (wide) · *Oefenen* (three names) · *Gemist* | *Te doen* (*Voor jou*, then per band, *Beslissen* first) · *Afronden* · *Sinds je laatste keer* |
| `mixed` | lid or invaller somewhere and aanhang elsewhere | as `full`, plus *Optredens* and *Nieuw om te horen* for the aanhang band | as `full`, plus the aanhang channel line |
| `aanhang` | only aanhang | *Optredens* (wide) · *Nieuw om te horen* | *Te doen* (RSVP inline, crew task, Wie betaalde wat) · aanhang channel line |
| `home` | no band, or oud-lid only | *Bij een band komen* (wide) · *Muzikantkaart* · *Afscheid* (oud-lid) | *Te doen* (invaller questions, prikbord replies, contact requests, conversations) |
| `wacht` | only waiting | the waiting page | — |

Above all shapes: one line each for an admin (Beheer attention) and a
bemiddelaar (Bemiddeling queue), absent at zero.

**Why it reads as barebones.** From the reach re-measure of 19 Dec
(wave 11b, `reach.mjs`, screenshots in the private notes):
- **Half-empty grids.** A lid in a quiet week gets two tiles at 1440:
  *Straks* and *Gemist*. *Gemist* shows "Niets nieuws" as its large value,
  so a third of the first screen says nothing. At 390 the *Gemist* tile
  sits alone at half width.
- **Few signals.** Every tile is a date, a count or a name. Nothing says
  whether the gig on Friday is ready, who is coming, which take is new,
  what the band chat says or how much you owe. The data exists (planner
  availability, song statuses, crew roles, takes, channels, Wie betaalde
  wat), but the page only links to it.
- **Text-only rows.** No play button on a new take, no faces on a gig, no
  progress bar on a setlist. Only *Leren voor* (U48) acts in place, with
  its tick boxes, and it is the tile people reached fastest.
- **Equal weight.** Account chores (*Bewaar je herstelcode*) come first in
  *Te doen*, above a vote that closes tonight. A gig tomorrow and a quiet
  week give the same layout; only the Kop sentence changes.
- **Shapes per account, not per moment.** The shape is chosen once from
  tiers. Whether something is urgent changes nothing about the order.
- **Journeys still hidden** although their home is the start page:
  band chat on a phone (`lid-chat-news`, daily, below the fold),
  answering availability (`lid-answer`, `two-answer`, weekly, no inline
  answer), *Afronden* (`lid-wrapup`, 3 taps at 390) and the Bemiddeling
  queue at 390 (`med-queue`).

### The widget model

The page is a list of **widgets**. Each widget is declared once, in a
catalogue on the server (`internal/server/startwidgets.go`), with these
fields:

| Field | Meaning |
|---|---|
| `id` | Stable name (`gig`, `week`, `learn`, …). Also the DOM id and the personalisation key. |
| `audience` | Who may get it: **tier per band** (lid, invaller, aanhang, wacht, oud-lid, none), **roles** (instrument or crew role from *Jij in {band}*, `bemiddelaar`, `admin`, plein moderator), **state** predicates (below) and **device** (`phone`, `desk`, both). |
| `question` | The row of §4ad's table it answers. A widget without a question is not added. |
| `scope` | `account` (one instance: money, account, card), `merged` (one instance across bands, with per-band content gates: *Straks*, *Deze week*, takes) or `band` (one instance per band: *Beslissen*, *Klaar voor*). |
| `urgency` | A function from the data to one of four bands, below. |
| `base` | The base priority inside a band, 1 (highest) to 9. |
| `sizes` | The sizes it can draw at: `row`, `card`, `wide`, `lead`. |
| `column` | `act` (something to do) or `glance` (something to know). Used at 1440. |
| `empty` | `hide`, or a named empty state with one next action. |
| `source` | The provider that fills it. |
| `topics` | The live topics that make it stale. |
| `tap` | Its target (the §4ad home) and the tap budget that target must meet (§4ae). |
| `hideable` | Whether a person may hide it. |

**State predicates** (computed once per request, per band):
`gig_within(n)` (a confirmed gig with you in it within *n* days),
`event_today`, `has_leerlijst` (open songs), `unread_chat`,
`open_votes`, `deadline_within(h)`, `availability_open`,
`uploaded_take_unheard_by_band`, `new_takes`, `crew_task`,
`money_open`, `storage_over(p)` (lid), `beheer_attention`,
`bemiddeling_open`, `no_band`, `oud_lid`, `first_visit` (account
younger than 14 days or *Voor jou* account rows open), `session_today`,
`wrapup_open`, `card_on`, `plein_joined`, `follow_counts_changed`.

**Urgency bands.** Order is by band first, never by a fine score, so the
page does not reshuffle on every reload:

| Band | Name | Typical triggers |
|---|---|---|
| 1 | **Nu** | a gig or rehearsal today or tomorrow; a deadline within 24 h (vote, RSVP, availability with a date); a running session; the first visit's account rows |
| 2 | **Binnenkort** | a gig within 7 days; a leerlijst for a gig within 14 days; open availability; decisions without a near deadline; unread band chat |
| 3 | **Wacht op je** | everything that waits for your action without a date |
| 4 | **Rustig** | to know or to enjoy: takes, stats, money that is settled, practice ideas, jubilea, quick actions |

**Ordering rule.** Sort by urgency band, then by `base`, then by the
nearest date, then by catalogue order. The first widget on the page is
always the most urgent one, at its largest allowed size. A pin (below)
only reorders inside *Rustig*. Within a band the order is stable between
reloads while the urgency band does not change.

**What waits for you comes first (J44, 20 Dec 2026).** A member glances at
the phone between other things; the one thing that waits for them must be
in view without scrolling, at 390 and at 1440. So the composer ranks the
widgets before the bands: first an appointment under way (below); then
*Nu*; then a newcomer's week
(Begin hier, their leerlijst, the recovery phrase that still waits and the
line of Muziek maken that explains how the band works);
then the widgets that hold something only you can do (`mine`); then the
rest. Inside each rank the ordering rule above holds. Yours are: Begin
hier, Beslissen, Te doen, Beheer and Bemiddeling, Bij een band komen, the
leerlijst, Gemist (it only shows with news), Muziek maken while its
call-out waits for you, and Straks while the next date needs your answer
and Begin hier does not already ask it. Voor jou is yours while the
recovery phrase waits to be written down (only you can, and only in the
first two weeks, when the tile *Wacht op je*); with Begin hier it belongs to
that first week. Straks that only informs, unread
chat, Voor jou's other chores and the quiet tiles follow. A tile
with nothing for you never goes above one that has something; a quiet tile
never moves up for lack of room. On a phone about two tiles fit under the
ribbon, so when more than two things wait the rank decides which are in
view; the ribbon keeps the coming days above them all.

*The day of an appointment.* On the day of a rehearsal or gig you are in
(a lid or invaller of that band; not cancelled), from three hours before
its start until it ends, Straks with its Setlijst (and so Podium, one tap
on) is the most urgent thing for you: it ranks first, above Nu, Beslissen
and the Spoor. Only *Nu live* goes above it: while a band you may watch
streams, what happens now comes before what comes later that evening, so
its *Kijken* is in view at 390 and Straks follows right under it. An event has no end time: it ends four hours after its start,
its own or its day part's (middag 14:00, avond 20:00). Outside that window
the rule above holds, so a vote is not pushed down by a gig that is days
away. Measured by the set journeys in reach on the gig's day (`lid-setlist`,
`lid-stage`, `lid-set-podium`, `lid-setkey`, `lid-setgigkey`,
`lid-stage-turn`).

*Once it has begun* (S60) nobody is asked *Kom je?* about it any more: the
people in the room are playing, and for anyone else the band has already
started without their answer. From its start until the end of its window
Straks heads *Bezig sinds 20:00* in place of the day and time, the line
under it drops *nog jouw antwoord*, the *Kom je?* line with *Kan* / *Kan
niet* goes (it may still ask a later date), Begin hier's *Zeg of je komt*
does not ask it, and the Kop reads *Sinds 20:00 repeteer je met …*. The
tile still opens the appointment's page on *De dag*; the day sheet still
takes an answer for the record. After the window it leaves Straks, which
moves on to the next date; the evening stays on the ribbon and, with
recordings or photos, behind *Net geweest*. An event with no start time and
no afternoon or evening part has nothing to go by and asks all day.

Nothing else asks about it either (S63): the one rule for "needs my answer"
(`askOpen`) counts a date of today as begun from its start, or its day
part's (14:00, 20:00), on the server's clock. So the Agenda badge and its
list, the Agenda's open asks across bands and Begin hier drop it at the
start; Herinner is no longer offered for it and the server refuses one; a
reminder sent before the start leaves the bell and is no longer pushed or
mailed (also one held by quiet hours); and Straks no longer points to
*Klaar voor vandaag?* once the gig is under way. A later date in the same
day part still asks.

On a phone *Nu live* as the first tile is only as tall as its name, line
and *Kijken* (its two minimum rows, grown to the content; `snug` in
`tiling.ts`), not the four rows of Nu, so Straks's *Kom je?* with *Kan* /
*Kan niet* stays on the first screen under it.

**Sizes.**
- `lead`: full width at the top. Only the first widget may use it.
- `wide`: two columns at 1440, full width at 390.
- `card`: one column at 1440; full width at 390 (no half-width cards at
  390: today's lonely *Gemist* tile is the reason).
- `row`: one *Rij* (§4ad *Shared parts*) inside a titled list.

**Empty behaviour.** The default is `hide`. A widget shows an empty state
only when its absence would mislead, and then with one action:
- *Straks* for a lid with nothing planned: "Nog niets gepland ·
  Beschikbaarheid invullen ›".
- *Bij een band komen* for a person without a band: always shown.
- *Te doen* when the whole page would otherwise be the Kop alone: "Niets
  dat op je wacht" moves into the Kop summary, never a box.

*Gemist* at zero hides (today it shows "Niets nieuws" large).

**Data and gates.** The server composes; the browser draws. A provider
reads through the same gate as the band's own route for that tier
(`tiers.go`), so a widget can never show more than the page it links to.
For aanhang a provider never returns lyrics, chords, rehearsals, practice,
availability of others or *Alleen leden* channels (AGENTS rule 1 holds
anyway: the start page carries no song text for anyone; titles only).

**The composer.** One function per request:
1. Read the person: account roles, every band with its tier, the device
   hint (`?device=phone|desk`, from the browser's width and pointer, not
   the user agent), personal settings (hidden, pinned).
2. For each catalogue widget, evaluate `audience` per band. `merged`
   widgets collect the bands that pass into one instance. Each band's
   items carry their own tier gate.
3. Run the providers that passed, concurrently, each with a deadline.
4. Drop widgets whose provider returned nothing and whose `empty` is
   `hide`; drop hidden widgets that are not in *Nu*.
5. Compute urgency, order, choose each widget's size (the first gets
   `lead` if it has it), assign columns.
6. Return `{kop, widgets: [{id, size, column, urgency, band?, data}]}`.

**Overlap: one widget, several gates.** A role does not get its own
widget for a question that others share. Examples:

| Widget | Lid | Invaller | Aanhang | No band |
|---|---|---|---|---|
| *Straks* | rehearsals and gigs; *Repetitie voorbereiden* | only events they are in or asked for; gig pack link | public gigs only, with the song count; no rehearsals | jams and scene events they RSVP'd |
| *Nieuw om te horen* | shared recordings in Gemist | shared recordings in Gemist | takes marked *Voor aanhang* | — |
| *Wie schreef me* | unread in channels and private conversations | the same, minus *Alleen leden* | the *Aanhang* channel | conversations (Privé) |
| *Geld* | Wie betaalde wat and their Pot lines | the same | Wie betaalde wat | Wie betaalde wat |
| *Te doen* | everything, *Beslissen* first | without lid-only rows | RSVP, crew task, checks | invaller asks, prikbord replies |

A member of two bands gets one *Straks*, one *Deze week* and one
*Wie schreef me*, each mixing both bands under that band's gate; band-scoped
widgets (*Beslissen*, *Klaar voor*, *Leren voor*) appear once per band
that has something, each naming the band.

### The catalogue

*State*: **built** exists today; **new** to build; **from Te doen** is a
row family that today hides inside *Te doen*. *Pri* is `base`.

| id | Name (UI) | Who | Question (§4ad) | Lifts to Nu / Binnenkort when | Sizes | Empty | Taps | Pri | State |
|---|---|---|---|---|---|---|---|---|---|
| `beheer` | Beheer | admin | Does the server need me? | Nu: failed backup, disk over 90 %, offline machine; else Wacht | row, card (desk) | hide | 1 → Beheer → Overzicht | 2 | built (line) |
| `mediation` | Bemiddeling | bemiddelaar | Which requests wait for me? | Nu: an evening within 7 days with gaps; Binnenkort: new answers | row, card | hide | 1 → `/bemiddeling`; *Interesse/Nee* inline | 2 | built (line) |
| `live` | Nu live | lid, invaller, aanhang, a follower of the band | Is my band live right now? | Nu while the stream runs; gone when it stops (derived, nothing to keep up) | lead, wide, card | hide | 1 *Kijken* → `/live/{id}` | 1 | built (LIVE.md, The band's own members) |
| `ready` | Klaar voor {dag}? | lid, invaller with a gig in ≤ 2 days | Am I ready for tomorrow? (personal) | Nu from the day before | lead, wide | hide | 1 → the event | 1 | new |
| `gig` | Volgend optreden | lid, invaller (gig ≤ 14 days) | Is the band ready for the gig? Who comes? | Nu ≤ 1 day; Binnenkort ≤ 7 days | lead, wide | hide | 1 → the event (gig pack) | 1 | new (from *Straks*) |
| `straks` | Straks | everyone with a band; no band with RSVPs | When and where next? | Nu: today or tomorrow | lead, wide, card | lid: empty state; others hide | 1 → the event | 2 | built |
| `week` | Deze week | lid, invaller, two bands | What is on this week in all my bands? | never above Binnenkort | wide, card | hide when ≤ 1 event | 1 → Agenda day; *Hele agenda* → Ik → Mijn agenda | 4 | new |
| `availability` | Kun je? | lid, invaller with open day parts | Who still has to answer? (my part) | Nu: date ≤ 3 days; else Binnenkort | card, row | hide | 1, inline *Ja/Misschien/Nee* | 2 | new (from reach `lid-answer`) |
| `learn` | Leren voor {gig} | anyone with open leerlijst songs | What should I learn for the gig? | Nu: gig ≤ 3 days; else Binnenkort | lead, wide | hide | 1 tick inline; 2 → Oefenen | 1 | built (U48) |
| `practise` | Oefen vandaag | lid, invaller | What should I practise? | never; Rustig, raised to Binnenkort when a setlist song for a gig ≤ 7 days has your status *nog niet* | card | hide | **1 → play-along** (the song with *Meespelen* open) | 3 | new (replaces *Oefenen* names) |
| `decide` | Beslissen | lid | Who wants in? What do we vote on? | Nu: a vote or request deadline ≤ 24 h; else Binnenkort | wide, card, row | hide | 1 inline *Ja/Nee*; 1 → Leden | 2 | from Te doen |
| `todo` | Te doen | everyone | What waits for me? | per row: deadline ≤ 24 h lifts that row into a Nu strip | wide (list) | Kop says "niets" | 1 → home | 3 | built |
| `chat` | Wie schreef me | lid, invaller, aanhang, Privé without a band | Who wrote to me? | Binnenkort while unread, Nu when you are @named | card, row | hide | 1 → the channel or conversation | 3 | built |
| `loop` | Muziek maken (moved to Band → Overzicht on 22 Dec 2026, §4ao; no longer on Vandaag) | lid, invaller (one tile, a band switcher for more bands) | Where are our songs in the loop, and what is my next step? | never; Wacht op je while its call-out is an undated action for you, else Rustig | wide (full width) | ghost line for an only or just-founded band without songs | 1 → each step's home; 1 → the next step | 4 | built (U96, §4ao) |
| `takes` | Nieuw om te horen | aanhang | Is there anything new to hear? | Rustig | card, wide | hide | **1 play inline** (mini player); 1 → the take | 4 | built (text only) |
| `mytake` | Jouw opname | uploader | Did the band hear my take? | Rustig | row | hide | 1 → the take | 6 | new |
| `wrapup` | Afronden | lid, invaller after a session | We just played: what came out? | Binnenkort for three days after a session | card, row | hide | 1 → each line | 3 | built (C16: a summary, no open count) |
| `coach` | Coaching | a coach (DESIGN §10.2 *Coach*), in one or more bands | What did my bands do since I last looked, and when do I see them next? | Wacht op je while a band has news; Nu/Binnenkort by the nearest date | wide, card | hide without a coached band | **1** per band: its next date's page (plan and set first; the newest new take on its own line under it), else its newest new take, else its catch-up, else its Vandaag | 2 | built (E97) |
| `missed` | Gemist | lid, invaller (coached bands are in *Coaching*, not here) | What changed since I was here? | Wacht op je (it only shows with news, J44) | card, list | **hide at zero** | 1 → the list in place | 5 | built |
| `money` | Geld | anyone with Wie betaalde wat | Do I owe anyone? | Wacht: a *Klopt dit?* check; Rustig: a balance | card, row | hide at zero balance and no checks | 1 → Ik → Wie betaalde wat | 5 | from Te doen + Ik tile |
| `storage` | Opslag | lid | Are we running out of space? | Wacht ≥ 85 %; Nu ≥ 98 % | row, card | hide below 85 % | 1 → Band → Instellingen → Plan en gebruik | 4 | new |
| `followers` | De bandpagina | lid, band public | What did we release; how many follow us? | Rustig; only when changed this week | card | hide | 1 → Band → Bandpagina → Releases | 7 | new (the counts are built, U29: `GET /api/band/numbers`) |
| `plein` | Op het prikbord | card on, or a plein joined | Are bands looking for someone like me? | Rustig; Binnenkort for a reply to you | card, row | hide | 1 → Prikbord filtered | 6 | built for no band; new for others |
| `join` | Bij een band komen | no band | How do I get into a band? | always first for no band | lead, wide | always shown | 1 *Code invullen*; 1 → `/aanvragen` | 1 | built |
| `card` | Muzikantkaart | no band; invaller list | Can others find me? | Rustig | card | hide without a card | 1 → Ik → Muzikantkaart | 5 | built |
| `afscheid` | Afscheid | oud-lid | What can I take along? | Binnenkort for 30 days | card | hide | 1 → `/afscheid` | 4 | built |
| `gigs` | Optredens | aanhang | When do they play next? | Nu: today or tomorrow | lead, wide | "Nog geen optreden gepland" | 1 → the event; RSVP inline | 1 | built |
| `account` | Voor jou | everyone with open account rows | Can I get in on a new phone? | Nu on the first visit (14 days), then Wacht, then Rustig | row, card | hide when done | 1 → Ik → Instellingen → Account | 6 | from Te doen |
| `quick` | Snel | lid, invaller (phone: *Opnemen* first) | — (shortcuts) | Rustig; on a session day *Opnemen* rises to Binnenkort | row of buttons | never empty | **1** each | 8 | new |
| `jubilee` | Jubileum | lid, invaller | — | Rustig, only on the day | row | hide | 1 → Band → Overzicht → Kroniek | 9 | new (data: join date, band start) |

**The new widgets in a sentence each.**
- **Klaar voor {dag}?** Your own checklist for tomorrow, built from what
  exists: your availability answered, your leerlijst ticked, your crew
  task, what you bring (*Wat neem je zelf mee*), call time and the
  address. Each line has a tick or a link; when all is green it says
  "Je bent er klaar voor" and the mascot nods. Personal; the band's
  readiness lives on *Volgend optreden*.
- **Volgend optreden.** Countdown ("over 3 dagen", "morgen 20:30, om
  19:00 aanwezig"), the place, the setlist with a readiness bar from the
  song statuses (§4ad C6: statuses, availability, open crew roles), the
  faces of who is coming with "4 ja · 1 open", and the gig pack link.
- **Deze week.** A seven-day strip, one column per day, a dot per event in
  the band's colour, today marked. Two bands in one glance.
- **Kun je?** Open day parts with a date, inline *Ja / Misschien / Nee*
  with the planner's availability call; the row disappears when answered.
- **Oefen vandaag.** One song, why ("staat vrijdag op de setlijst; jij:
  nog niet"), and one *Meespelen* button that opens the play-along on that
  song. Two more names under it. The choice is deterministic: open
  leerlijst song for the nearest gig, then a setlist song of a gig within
  7 days with your status below *kan ik*, then the werklijst's next item.
- **Nieuw om te horen** gains a play button per take, playing in the
  shared mini player without leaving the page.
- **Wie schreef me** counts unread messages from the person's direct
  conversations and eligible channels, including Aanhang. It totals them
  before folding rows and shows the latest sender and first line behind
  the original audience gate. Reading the conversation clears that count.
  Messages leave the task total on both Vandaag and Ik unchanged. Votes
  and membership approvals remain actionable. Push and e-mail omit chat text.
  It is on for everyone while something is unread and each person's own
  choice (E70), like every hideable tile (Personalisation below): its ⋯
  menu has *Uitzetten op Vandaag*; the page foot then says *Wie schreef me
  staat uit · Weer aanzetten*. The choice is the
  synced `start.hidden` list, so every device agrees; the tile is never
  *Nu*, so it does not come back by itself. The bell, push and Overleg
  still tell what is new.
  In the inbox a proposal's conversation remains under Onderwerpen or
  Voorstellen. The chord link opens its thread. The *Nog open* heading
  opens the proposal list in Onderwerpen. There is no separate Stemmen filter.
- **Opslag** appears only near the limit: "De Wolven gebruikt 18,6 van
  20 GB".
- **Jubileum** uses only data that exists: "Vandaag 3 jaar in De Wolven"
  (the membership row's `created_at`) and the band's own start date. No birthdays: Akkoord
  does not ask for one.
- **Snel.** Up to four buttons: *Opnemen* (phone), *Liedje toevoegen*,
  *Beschikbaarheid*, *Code invullen* (no band). Each is one tap.

### Personalisation

**Recommended: hide and pin, per account, no learning.**
- Each hideable widget (the catalogue's `Hideable`: Nu live, Mijn
  leerlijst, Straks, Optredens, Wie schreef me, Oefenen, Nieuw om te horen,
  Afscheid, Coaching, Gemist, Muziek delen, Muzikantkaart, Voor jou, Snel,
  Jubileum) has the same quiet menu (⋯) in its top right corner (36 px at a
  desk, 44 px on a phone; *Meer bij {tile}*), built by E70 for *Wie schreef
  me* and by F24 for the rest: *Uitzetten op Vandaag*, with a hint where the
  content still lives (Agenda, Oefenen, Opnames, Overleg and the bell). The
  tile leaves at once and a toast says where to get it back. *Bovenaan
  vastzetten* is not built yet.
- The page foot keeps the way back: one tile off, "Straks staat uit ·
  Weer aanzetten" (one tap); several, "3 tegels staan uit · Weer
  aanzetten", which opens a menu of those tiles, one tap each (no *Alles
  weer aanzetten*, S43: nobody asked for it).
- A hidden widget still appears when it reaches **Nu** (a gig tomorrow,
  a vote that closes tonight), with one line "Je had dit uitgezet;
  het is nu dringend", and its ⋯ then offers *Weer aanzetten*. *Te doen*,
  *Beslissen*, *Klaar voor*, *Erbij komen*, *Begin hier*, *Beheer* and
  *Bemiddeling* cannot be hidden and have no ⋯.
- A pin only orders inside *Rustig*. Nothing a person sets can push an
  urgent item down.
- Stored per account in the synced settings (`/api/me/settings`, as the
  display settings), so the phone and the laptop agree. The device hint
  already handles what differs per device (sizes, *Opnemen* first on a
  phone).
- **No drag to reorder.** It fights the urgency order and is hard on a
  phone.
- **No learning from use.** A page that rearranges itself from taps
  breaks muscle memory (the most common complaint about adaptive
  launchers), needs click tracking that Akkoord does not keep, and has
  too little data per band to learn from (a handful of people, a few
  visits a week). The urgency bands give the "smart" part from facts the
  person can see ("morgen optreden"), so the reason for an order is
  always readable.

### Layout

*Superseded by §4ag (weighted tiles on a day ribbon). The two-column
layout and the sketches below stay as the record of U54; the widget
catalogue, urgency bands, order and personalisation above still hold.*

**390: one column**, in composer order. Lead first, then a *Nu strip* of
up to two urgent rows, then everything else in order. No half-width
tiles. Lists show three rows and *Alles tonen*.

**1440: two columns** inside the existing 1080 max width. The left column
(`act`, 2/3) holds the lead, the Nu strip, *Te doen*, *Beslissen*, *Kun
je?*, *Afronden*, *Gemist*. The right column (`glance`, 1/3) holds *Deze
week*, *Wie schreef me*, *Nieuw om te horen*, *Oefen vandaag*, *Geld*, *Opslag*,
*De bandpagina*, *Snel*. A glance widget in *Nu* moves to the left column
top. The lead spans both columns only when it is `lead`-sized. At 820
the right column folds under the left.

#### Lid, gig tomorrow

```text
1440
┌ Vandaag ─────────────────────────────────────────────────────────────────────────────────┐
│ [VR 19] Vandaag · De Wolven                                              [mascot, look] │
│ Morgen 20:30 speel je met De Wolven in Café De Ruif. Drie dingen wachten op je.          │
│ ┌ Klaar voor morgen? ───────────────────────────────────────────────────────────────────┐│
│ │ ✓ Beschikbaar  ✓ 12 van 12 liedjes  ☐ Taak: geluid  ☐ Neem mee: versterker            ││
│ │ Om 19:00 aanwezig · Café De Ruif, Kade 4 · Route ›                    Naar het optreden ›││
│ └───────────────────────────────────────────────────────────────────────────────────────┘│
│ ⚖ Stem: setlijst "Winter" vastzetten · sluit vanavond 22:00         [Ja] [Nee]           │
│ ┌ Volgend optreden · morgen ──────────────────────┐ ┌ Deze week ──────────────────────┐ │
│ │ Café De Ruif · 20:30 · 14 liedjes               │ │ za zo ma di wo do vr            │ │
│ │ Setlijst ████████████░░ 12 klaar · 2 nog niet   │ │ ●     ●        ●  ●             │ │
│ │ (SV)(JB)(AK)(MR) 4 ja · 1 open · geluid: open   │ └─────────────────────────────── › ┘ │
│ │ Gig pack ›                                      │ ┌ Wie schreef me · 3 nieuw ───────┐ │
│ └─────────────────────────────────────────────────┘ │ Algemeen · Sanne: "Wie neemt…"  │ │
│ ┌ Te doen · 2 ────────────────────────────────────┐ └─────────────────────────────── › ┘ │
│ │ De Wolven · Beslissen                           │ ┌ Oefen vandaag ──────────────────┐ │
│ │  Aanvraag: Lot wil erbij                      › │ │ Avondrood · jij: nog niet       │ │
│ │ Voor jou                                        │ │ [▶ Meespelen]                   │ │
│ │  Klopt dit? Pizza · € 8,00                    › │ └─────────────────────────────────┘ │
│ └─────────────────────────────────────────────────┘ ┌ Snel ───────────────────────────┐ │
│                                                     │ [Liedje toevoegen] [Beschikb.]  │ │
│                                                     └─────────────────────────────────┘ │
└──────────────────────────────────────────────────────────────────────────────────────────┘

390
┌──────────────────────────────┐
│ [VR 19] Vandaag      [masc.] │
│ Morgen 20:30 in Café De Ruif.│
│ ┌ Klaar voor morgen? ──────┐ │
│ │ ✓ beschikbaar ✓ 12/12    │ │
│ │ ☐ taak: geluid           │ │
│ │ ☐ neem mee: versterker   │ │
│ │ 19:00 aanwezig · Route › │ │
│ └──────────────────────────┘ │
│ ⚖ Stem "Winter" · 22:00      │
│   [Ja] [Nee]                 │
│ ┌ Volgend optreden ────────┐ │
│ │ morgen · 14 liedjes      │ │
│ │ ██████████░░ 12 klaar    │ │
│ │ (SV)(JB)(AK) 4 ja·1 open │ │
│ └──────────────────────── › │
│ Te doen · 2                › │
│ ┌ Wie schreef me · 3 nieuw ┐ │
│ │ Sanne: "Wie neemt…"      │ │
│ └──────────────────────── › │
└──────────────────────────────┘
```

#### Lid, quiet week

```text
1440
┌ Vandaag ─────────────────────────────────────────────────────────────────────────────────┐
│ [DI 15] Vandaag · De Wolven                                               [mascot, nod] │
│ Niets dat op je wacht. Volgende keer: za 19 dec, repetitie.                              │
│ ┌ Straks · za 19 dec · 19:30 ─────────────────────┐ ┌ Deze week ──────────────────────┐ │
│ │ repetitie · Studio aan de gracht                │ │ di wo do vr za zo ma            │ │
│ │ Daarna: vr 25 dec optreden · Café De Ruif       │ │             ●                   │ │
│ │ [Repetitie voorbereiden]          Hele agenda › │ └─────────────────────────────── › ┘ │
│ └─────────────────────────────────────────────────┘ ┌ Nieuw om te horen ──────────────┐ │
│ ┌ Kun je? ────────────────────────────────────────┐ │ ▶ Zwerver (take 3) · 4:12       │ │
│ │ za 9 jan · middag   [Ja] [Misschien] [Nee]      │ │ ▶ Avondrood (live)              │ │
│ └─────────────────────────────────────────────────┘ └─────────────────────────────────┘ │
│ ┌ Oefen vandaag ──────────────────────────────────┐ ┌ Geld ───────────────────────────┐ │
│ │ Hotel Zuid · werklijst: brug                    │ │ Je krijgt € 12,00 van Sanne     │ │
│ │ [▶ Meespelen]   ook: Zwerver · intro            │ └─────────────────────────────── › ┘ │
│ └─────────────────────────────────────────────────┘ ┌ Snel ───────────────────────────┐ │
│ ┌ Gemist · 4 nieuw ───────────────────────────────┐ │ [Liedje toevoegen] [Beschikb.]  │ │
│ │ Avondrood · Jouw partij · bas                 › │ └─────────────────────────────────┘ │
│ │ Zwerver · Toegevoegd aan het repertoire       › │                                     │
│ └─────────────────────────────────────────────────┘                                     │
└──────────────────────────────────────────────────────────────────────────────────────────┘

390
┌──────────────────────────────┐
│ [DI 15] Vandaag     [masc.]  │
│ Niets dat op je wacht.       │
│ ┌ Straks · za 19 · 19:30 ──┐ │
│ │ repetitie · Studio       │ │
│ │ daarna: vr 25 optreden   │ │
│ └──────────────────────── › │
│ ┌ Kun je? za 9 jan middag ─┐ │
│ │ [Ja] [Misschien] [Nee]   │ │
│ └──────────────────────────┘ │
│ ┌ Oefen vandaag ───────────┐ │
│ │ Hotel Zuid [▶ Meespelen] │ │
│ └──────────────────────────┘ │
│ ┌ Nieuw om te horen ───────┐ │
│ │ ▶ Zwerver · ▶ Avondrood  │ │
│ └──────────────────────────┘ │
│ Gemist · 4 nieuw           › │
└──────────────────────────────┘
```

#### Invaller (gig in 5 days, leerlijst open)

```text
1440
┌ Vandaag ─────────────────────────────────────────────────────────────────────────────────┐
│ [DO 19] Vandaag · Invaller in De Wolven t/m 31 dec, daarna aanhang                       │
│ Over 5 dagen speel je mee. Nog 2 liedjes te leren.                                       │
│ ┌ Leren voor do 24 dec · 0 van 2 ────────────────────────────────────────────────────────┐│
│ │ ☐ Zomerregen        [▶ Referentie] [Reeks]    ☐ Nachtbus naar huis  [▶] [Reeks]        ││
│ └───────────────────────────────────────────────────────────────────────────── Oefenen › ┘│
│ ┌ Volgend optreden · do 24 dec ───────────────────┐ ┌ Deze week ──────────────────────┐ │
│ │ De Werf · 20:30 · om 19:00 · 12 liedjes         │ │ ●  ·  ●  ·  ·  ●  ·             │ │
│ │ Gig pack ›                                      │ └─────────────────────────────────┘ │
│ └─────────────────────────────────────────────────┘ ┌ Wie schreef me · 1 nieuw ───────┐ │
│ ┌ Kun je? za 21 dec repetitie [Ja][Mis.][Nee] ────┐ │ Algemeen · Bram: "Tot zaterdag" │ │
│ └─────────────────────────────────────────────────┘ └─────────────────────────────────┘ │
└──────────────────────────────────────────────────────────────────────────────────────────┘

390: Leren voor (lead) · Volgend optreden · Kun je? · Wie schreef me · Deze week
```

#### Aanhang

```text
1440
┌ Vandaag ─────────────────────────────────────────────────────────────────────────────────┐
│ [DO 19] Vandaag · Aanhang van De Wolven                                    [mascot, wave]│
│ Morgen speelt De Wolven in Café De Ruif. Kom je?                                         │
│ ┌ Optredens · morgen 21:30 ─────────────────────────────────────────────────────────────┐│
│ │ Café De Ruif · 14 liedjes · Kom je? [Ja, ik kom] [Nee]    Daarna: za 11 jan · Het Huis ││
│ └───────────────────────────────────────────────────────────────────────── Alle optredens›┘│
│ ┌ Nieuw om te horen ──────────────────────────────┐ ┌ Wie schreef me · 3 nieuw ───────┐ │
│ │ ▶ Avondrood (live) · 4:40                       │ │ Sanne: "Morgen deuren om 21:00" │ │
│ │ ▶ Zwerver · 3:55                                │ └─────────────────────────────── › ┘ │
│ └─────────────────────────────────────────────────┘ ┌ Te doen ────────────────────────┐ │
│                                                     │ Je taak: merchandise · vr 20  › │ │
│                                                     └─────────────────────────────────┘ │
└──────────────────────────────────────────────────────────────────────────────────────────┘

390: Optredens (lead, RSVP inline) · Te doen · Nieuw om te horen · Wie schreef me
```

No lyrics, rehearsals, practice, readiness or other members' answers, in
any widget.

#### No band

```text
1440
┌ Vandaag ─────────────────────────────────────────────────────────────────────────────────┐
│ [DO 19] Vandaag · Je zit nu in geen band                                   [mascot, look]│
│ Met een code kom je erbij, of vraag een band aan. Twee muzikanten reageerden op je.      │
│ ┌ Bij een band komen ───────────────────────────────────────────────────────────────────┐│
│ │ [Code invullen] [Band aanvragen]     Prikbord: 4 bands zoeken een bassist ›           ││
│ └───────────────────────────────────────────────────────────────────────────────────────┘│
│ ┌ Te doen ────────────────────────────────────────┐ ┌ Muzikantkaart ──────────────────┐ │
│ │ Koperkapel vraagt: invallen za 11 jan (bas)?  › │ │ Zichtbaar · bas · Utrecht       │ │
│ │ 2 reacties op je Beschikbaar                  › │ └─────────────────────────────── › ┘ │
│ └─────────────────────────────────────────────────┘ ┌ Wie schreef me · 1 nieuw ───────┐ │
│                                                     │ Sanne                         › │ │
│                                                     └─────────────────────────────────┘ │
│                                                     ┌ Afscheid · De Wolven ───────────┐ │
│                                                     │ Je afscheidsmap               › │ │
│                                                     └─────────────────────────────────┘ │
└──────────────────────────────────────────────────────────────────────────────────────────┘

390: Bij een band komen (lead) · Te doen · Wie schreef me · Muzikantkaart · Afscheid
```

#### Two bands (lid in De Wolven, invaller in Koperkapel)

```text
1440
┌ Vandaag ─────────────────────────────────────────────────────────────────────────────────┐
│ [DO 19] Vandaag · De Wolven en Koperkapel                                                │
│ Morgen 21:30 speel je met De Wolven. Vier dingen wachten op je.                          │
│ ┌ Klaar voor morgen? · De Wolven ───────────────────────────────────────────────────────┐│
│ │ ✓ Beschikbaar ✓ 14 van 14 ☐ Neem mee: versterker · Om 20:30 aanwezig                  ││
│ └───────────────────────────────────────────────────────────────────────────────────────┘│
│ ┌ Leren voor za 11 jan · Koperkapel · 1 van 3 ────┐ ┌ Deze week ──────────────────────┐ │
│ │ ☐ Blauwe uur  ☐ Haven                           │ │ ● De Wolven  ● Koperkapel       │ │
│ └─────────────────────────────────────────────────┘ │ do vr za zo ma di wo            │ │
│ ┌ Te doen ────────────────────────────────────────┐ │    ●     ●        ●             │ │
│ │ De Wolven · Beslissen                           │ └─────────────────────────────────┘ │
│ │  Stem: "Winter" · sluit vr 12:00   [Ja] [Nee]   │ ┌ Wie schreef me ─────────────────┐ │
│ │ Koperkapel                                      │ │ De Wolven · 3  Koperkapel · 1   │ │
│ │  Spullen: monitor terug · za   (wisselt band) › │ └─────────────────────────────────┘ │
│ └─────────────────────────────────────────────────┘                                     │
└──────────────────────────────────────────────────────────────────────────────────────────┘

390: Klaar voor (lead) · Te doen (Nu row first) · Leren voor · Deze week · Wie schreef me
```

### Performance

- **One request.** The page stays one `GET /api/me/start`. The response
  becomes `{kop, widgets[]}`; the browser draws widgets by id.
- **The sub-request problem.** Today `start.go` asks the band's own routes
  in process (`s.sub`): about ten account routes plus about fifteen per
  band, so a member of two bands costs about forty internal requests,
  each with its own auth, gate check and JSON round trip, run one after
  another. Widgets would add more.
  - Run providers concurrently (bounded, e.g. four at a time; SQLite in
    WAL reads in parallel).
  - Replace sub-requests with direct store calls one provider at a time,
    behind one gate helper that asks `tiers.go` whether the tier may call
    the route the widget links to. A Go test per provider compares its
    output with the old sub-request for each tier, so gates cannot drift.
  - Skip a provider whose audience fails before any query runs (an
    aanhang never pays for *Beslissen*).
  - A provider has a deadline (300 ms). A late widget returns
    `{id, pending: true}` and the browser fetches
    `GET /api/me/start?only={id}` once.
- **Caching.** No shared cache: every response is personal. The server
  keeps the last composed result per account for 15 s, keyed on the
  per-band live version counters, so a burst of reloads costs one compose.
  The response carries an ETag; an unchanged page is a 304. The device
  keeps the last response for offline (§4ab), shown with "Bijgewerkt om
  14:02"; it holds titles and counts, never lyrics.
- **Live updates.** Each widget declares its `topics`. A live event
  refetches only the widgets it touches (`?only=chat,takes`) and patches
  them in place. Order changes only when a widget enters or leaves *Nu*;
  then it moves with a short transition and an `aria-live="polite"`
  line. Never while focus is inside the page's fields (as today), and at
  most once per 5 s.

### Inspiration

| Source | Take | Avoid |
|---|---|---|
| iOS widgets and Smart Stack | fixed sizes (small, medium, large) that a widget declares; relevance by time of day and by event | silent rotation and unexplained "intelligence": our order follows visible facts |
| Linear, *My Issues* | the page is about you; grouped by state; inline actions | dense, context-free lists |
| GitHub dashboard | a left column to act, a right column to glance at | the activity firehose: the bell is that place |
| Notion home | a few fixed modules (*Upcoming*, *Recently visited*), each hideable | a blank canvas to build yourself |
| Strava feed | warmth about progress (ticks, "klaar voor"), small celebrations | leaderboards, comparison between members, endless feed, engagement bait |

### Build split

See the private notes (`notes/queue/product/U54-start-widgets.md`) for the
items, their e2e and the band leader's choices. In short: U54a the
composer with today's widgets (no new data), U54b the gig widgets, U54c
inline answers and play, U54d practise and quick actions, U54e money,
storage, followers, jubilee, U54f hide and pin, U54g performance and
partial live refresh. U54g lands right after U54a, before the widgets
multiply. Each item has its own browser test.

## 4ag. Start page layout: weighted tiles on a day ribbon (U56, designed 19 Dec 2026)

Replaces the two-column layout of §4af. The widgets, urgency bands, order,
hide and pin of §4af stay; this section decides only how the ordered
widgets share the space.

Band leader, 19 Dec 2026: the whole app is already cards and columns; give
space the way a tiling window manager does, rich but above all practical.

**Principle.** Space follows urgency. The page is a master-stack tiling,
as in dwm or awesome: the most urgent widget gets the largest tile, the
next few stack beside it, the rest flow below in smaller tiles. There are
no holes and no lonely half-width tiles. Above the tiles runs a **day
ribbon**, so "when" is always answered.

**Parts.**
- **Kop as a headline.** One sentence; larger when something is *Nu*.
- **Day ribbon.** 14 days at 1440, 7 at 390, today marked. Each event is
  a shape in the band's colour (filled square: gig; outline: rehearsal;
  dashed: availability ask; triangle: deadline) and its time on one line;
  the kind's word shows below only where it fits whole (never cut,
  hyphenated or broken), and the full event is in the accessible name and
  the tooltip (decided 19 Dec 2026). At 390 a one-line
  summary follows with when and where, one line per date ("za optreden
  20:00 · De Kelder", "ma repetitie 20:00 · Oefenhok"; the band too with
  more than one, S49). It replaces the
  *Deze week* widget. Tier gates as *Straks*.
- **Master tile.** The first widget in order. 5 to 8 of 12 columns at
  1440, by weight; full width and 2 to 4 rows at 390, by urgency.
- **Stack.** Up to three next widgets beside the master at 1440, heights
  by weight. Spare rows under a short master go to the next widget (one
  dwindle, as in bspwm): the next widgets that fit in them, then *Snel*;
  with neither, the master keeps them. The master's height comes from its
  content (a list's rows, or an estimate for *Straks* and *Optredens*). Of
  the stack sizes that fit, the one leaving the fewest empty rows wins.
  *Straks* lists what comes after as rows (a date block, the kind with its
  time, the band and the place).
- **Flow.** The rest in rows of 12 columns, in order. Leftover columns go
  to the row's heaviest tiles. A quiet widget alone in a row becomes a
  one-row strip. At 390 quiet tiles are half-width squares, always in
  pairs; an odd one becomes a strip.
- **Snel** is a row of buttons; on a phone it follows the urgent tiles and
  *Opnemen* comes first. It holds actions only: a button that opens a place
  the bar, the rail or another tile already shows is hidden (U83).
- **One owner per event (U83).** The ribbon owns the coming days (14 at
  1440, 7 on a phone); Straks owns the next event with its actions. Straks's
  *Daarna* rows list only events the ribbon does not show at that width.
- **Empty pages name the first step (U83).** No search, filters or view
  switches over nothing: an empty Liedjes shows *+ Liedje*, *Importeren* and
  (lid) *Voorbeeldliedjes toevoegen*; an empty Opnames only *Opname
  toevoegen* and one line on how to start; an empty Setlijsten says what a
  setlist is for.

**Allocation.** Weight `w = U × (1.4 − 0.1·b)` with `U` = 8 (Nu), 4
(Binnenkort), 2 (Wacht op je), 1 (Rustig) and `b` the base priority. Each
widget declares a minimum footprint from its content (a checklist needs
4 columns × 3 rows; a list asks for 2 to 5 rows by its rows and band
headings; faces, a quote or two buttons need 4 × 2; else 3 × 1).
The hero block is 4 rows when the master is *Nu*, else 3, grown to fit the
stack's minimums. The line of Muziek maken needs the full width, so it is
never in the narrow stack: the stack takes the next tiles after it and the
line keeps its row right under the hero block. While the line is not quiet,
no quiet tile and no Snel goes beside or under the master ahead of it, only
tiles that rank with it or before it go under the master, and of the stack
sizes the largest that leaves at most one empty row wins, so more is in
view above the line (J44). A quiet tile never fills a hole under the master
while a tile that is not quiet still waits for a place. Master columns = `clamp(round(12 × w_master / Σw_hero), 5, 8)`.
Stack heights and leftover columns are split by weight with largest
remainder; ties by order. The layout is a pure function of the ordered
widgets and the width class, computed in the browser (`tiling.ts`), with
CSS grid placement and no text measuring. It changes only when a widget
enters or leaves a band (§4af stability rules).

**Type and colour.** A tile's size sets its type: large tiles get a 46 px
headline and show all their parts; small tiles show a kicker, a headline
and one line; a strip shows them inline with its first button. Colour is
spent once: only the master gets a solid accent fill, and only when it is
*Nu*. Other *Nu* tiles are tinted with an accent edge; *Binnenkort* tiles
are light (the page colour) with an accent left edge, so an ordinary week
has no heavy tiles (decided 19 Dec 2026); *Wacht op je* tiles use the card colour;
*Rustig* tiles are white with a hairline and the ⋯ menu. Every tile names
its urgency in words (kicker and accessible name), never by colour alone.

**Motion.** None needed to understand the page. Decided 19 Dec 2026
(built in U58): the colour stays calm (above: one solid tile), the motion
is lively. A tile with a useful second face (what comes next, a second
message) flips its head to it now and then (its rows and buttons stay in
place and in reach): one tile at a time, every few seconds,
each at most twice per visit; never while the pointer or focus is in that
tile or someone is typing, and paused while the tab is hidden. The second
face repeats what the tile or its page already says, so nothing lives only
there. A widget that changes band moves once, with a small spring. With
*reduced motion* nothing flips or springs; the new layout appears at once.
Both are one switch in `today.ts` (`LOOK`), so either can change later.

**Considered and not chosen.** Metro live tiles (kept the typography and
fixed sizes, not the flipping), treemaps (area by weight, but no stable
reading order), bento grids (hand-curated), Smart Stack (hidden rotation),
zoomable UIs (gestures, orientation), and a two-column act/glance split
(§4af). The runner-up is a **timeline with lanes**: days as columns, a
lane per band and one for the person, a playhead at "now", like a DAW
arrangement view. It answers "when" for two bands very well but leaves
undated things (chat, takes, money) in a plain list. Its lanes are
proposed for Ik → Mijn agenda and the band's Agenda instead.

## 4k. Over Akkoord, Beloftes, Wat is nieuw and the bars (built Dec 2026)

Rules in DESIGN §6.5. One page with tabs, like Ik, readable signed out (the
Inloggen card steps aside, as on /aanvragen), from the footer of the Ik page
(Wat is nieuw also from the avatar menu), the signed-out avatar menu and from the
landing page:

- **Over Akkoord** (`/over`): logo, *Waar muziek samenkomt.*, what the
  name means (notes that sound together, and agreeing), the version. *Wie deze
  server draait* (only when the admin filled it in: name, contact; questions go
  to the admin, not the makers). *Vrij van rechten*: the Unlicense, *Broncode
  op GitHub*, *Licenties van gebruikte software* (`/licenties`, plain text),
  Beloftes. *Steun Akkoord*: GitHub Sponsors and Liberapay as plain
  links (new tab), unless the admin hides them or puts the server's own links
  there (then the text says the admin points there). *Met dank aan*: the
  bandmate's original single-file chord card, the contributors (from git), Go,
  SQLite and esbuild, the fonts, the chord catalogue (when built in), LRCLIB.
- **Beloftes** (`/afspraken`, heading *Wat deze server belooft*; W41: not *Huisregels*, which is `/huisregels`): five promises with a check icon (geen
  advertenties, geen tracking, geen AI-training, teksten nooit openbaar,
  jullie data is van jullie) and *Als het stopt*: the operator's terms, with
  "- " lines as a list, signed with the operator's name when set.
- **Wat is nieuw** (`/nieuw`): the changelog, newest first, with a *Nieuw*
  pill on what this device had not seen. After an update a member gets one
  dark card at the top, *Nieuw in Akkoord: {title}* with *Bekijken* and a
  close button; never on a first visit.
- **Bars** (fixed at the top centre, above the page, never pushing it):
  the admin's *Mededeling* (accent colour, bell icon, the end time when set,
  closable per person; the same for signed-out visitors), and *Nieuwe versie
  beschikbaar* with *Herladen* (dark) when the server serves another bundle.
- **Beheer → Publiek → Server en steun**: *Mededeling* (message, optional end,
  *Tonen* / *Weghalen*), *Over deze server* (name, contact), *Steun Akkoord*
  (Akkoord's links / Verbergen / Eigen links, up to 4), *Als het stopt*
  (text, *Standaardtekst terugzetten*). Changes are in the Logboek.
  *Opslag van opnames* shows the server default and a band selector with an
  override. Local is the default. S3 options are disabled until configured by
  the operator. The selected band's counts show original recordings, local
  files, verified copies and failed jobs. Refresh updates the counts.
  (M10 moves the storage choices and the machine parts of this panel to
  Machines, §4ac.) With a paired disk worker, *Opslagwerker* replaces the S3 labels; with
  that machine and S3 together (M65), *Waar originelen buiten deze server staan* names the
  store for the server and per band, and *Versleuteling* shows once per store. The
  panel reports last contact, capacity, cache use and missing copies.
  *Vertrouwen en certificaten* shows both expiries, worker certificate
  fingerprint and renewal instructions. The single mirror choice uses a
  permanent local copy when present. Separate totals cover originals and
  Sporen, including recordings deliberately kept local. On the server
  page, *Lokale bestanden controleren* compares the local directory with
  the registry and reports discrepancies without deleting or naming files. Saving a mirror asks for confirmation with the affected
  band or server scope, treatment of private rounds and who can read the
  copy. *Toegang intrekken* asks again before disconnecting. Only the
  machine operator can restore the connection.
  The same panel shows free space, the reserve, outstanding upload bytes,
  delayed transfers and errors. *Sporen maken* previews the effect of
  *Alles* or *Alleen takes en liedtracks* per server or band. It shows
  estimated additional or avoided bytes and counts unknown durations.
  *Annuleren* discards the preview. *Toepassen* checks its revision and
  reloads the choices on a concurrent edit.
  *Verwerking* shows the same job list as Machines → *Taken* (§4ac): the
  views *Bezig*, *Wachtend*, *Mislukt* and *Klaar vandaag* with counts, the
  filters *Machine* and *Soort*, at most 50 rows. Each row gives the
  operation, the kind of subject and band, the state, the machine, how long
  it runs, waited or took, and the attempt. *Vernieuwen* refreshes just the
  list. *Opnieuw* queues a failed task again if the encoder is available;
  *Annuleren* (after a confirm) stops a waiting or running task. The list
  leaves out recording titles, media links, paths and diagnostics. On phones
  the state stays next to the operation, with the buttons below.

## 4l. Trust: Privacy, contact, Melden, Meldingen (built Dec 2026)

- **Koffie?** After probation, a musician can send a personal invitation
  from a Muzikantkaart in Gids, next to a named player in a jam line-up, in
  *Nog eens spelen?*, or after mutual interest in a short-term call.
  *Scene → Gids → Koffie? → Versturen* takes four taps including sending
  (`nob-koffie`), also for musicians without a band. The note is ready to
  send. A time preference is optional. The invitation explains that contact
  details and the meeting place come later. *Accepteren* opens a conversation
  for just the two musicians. Ignoring or blocking stays invisible.
- **Inbox → Verzoeken** (`/overleg/inbox#pvIn`) shows the sender,
  message and *Accepteren*, *Negeren* and *Blokkeren* at the top. The banner’s
  *Bekijken*, *Vandaag → Te doen*, *Scene → Voor jou* and old links to the
  request in Privacy open this list. Accepting a regular request opens the
  chooser of §4w for players. Someone without a band goes straight into
  a private conversation. *Door jou verstuurd* offers *Intrekken*, then
  *Naar het gesprek* or *Naar de ruimte* once accepted.
- **Ik → Instellingen → Contact en blokkeren** (`/ik/privacy`) keeps *Contactverzoeken
  ontvangen*, on by default, and the block list with *Deblokkeren*, including
  for a card holder without a band. It also shows probation or freeze notices.
  In a band it includes *Vindbaar op de bandkaart* (off) and *Laat mijn band
  zien waar ik ben in Akkoord* (on, see §4c Live channel).
- **Band card** (`/scene/bands/{id}`): under the card, *Muzikanten* lists
  the findable people of a listed band with *Contact opnemen* (an inline
  form, one message, 500 characters, a counter), *Blokkeren* and *Melden*.
  Refusals say why in a toast (probation; "Dat lukt niet bij deze persoon";
  already sharing a band or space).
- **Message menu** (right click / long press on someone else's message):
  *Melden…* everywhere; *Blokkeren…* in shared spaces. The Melden dialog:
  category, earlier messages to tick, a note. Hidden and blocked messages
  show as a grey one-liner.
- **/beheer → Meldingen** (count on the tab): open reports as cards with the
  snapshot (the reported message bold), the category and reporter, flags
  (nieuw account); a note field and *Verbergen*,
  *Bevriezen…* (days), *Band alleen-lezen*, *Afwijzen*, and for a report
  *Jonger dan 16* also *Account verwijderen…* (a confirmation, then the same
  removal as Account verwijderen; DESIGN §10.5a). Below: invites
  held for review (*Goedkeuren* / *Weigeren*) and the moderation log.
  The *Accounts* tab (was Beheerders) shows per account who invited them,
  probation and frozen, with *Proeftijd opheffen* and *Bevriezing
  opheffen*.
- The affected person sees a statement of reasons as a banner (what, rule,
  note, how to object via Contact met beheer).

## 4n1. The Scene's first day (P0-44, Dec 2026)

A new server, or a new scene on it, starts empty. Each empty Scene screen
says what is missing and offers the one action that fills it, as the
Prikbord and the Café already did (`web/src/app/firststep.ts`, a dashed
block with a bold line, a short reason and up to two actions). The state is
derived from the list: it shows while the list is empty and is gone by
itself once something is there, so nobody keeps it up to date.

- **Gids → Muzikanten** with no card on: *Zet je kaart aan* (Ik →
  Muzikantkaart) and *Nodig een muzikant uit* (Ik → Uitnodigen).
- **Gids → Bands** with no other band listed: *Nodig een muzikant uit*. A
  badge filter that finds nothing keeps the plain line.
- **Pleinen** with nothing but the Café: *Stel een plein voor* unfolds the one
  proposal form, title focused. An admin reads that they run the server and
  gets *Naar de startset* first.
- **Luisteren → Nieuw op deze server** with nothing (no genre or kind
  filter): *Breng iets uit* opens the Scene header's own *Iets uitbrengen*
  (the one release door, for a lid the band's, for a musician their own); an
  aanhang, who has no such door, reads the line without an action.
- **Uitagenda (in the app)** with nothing at all, or nothing this week:
  *Zet een vaste avond op* opens the one *Vaste avond* form (a lid of a
  band hosts as the band or themselves); a musician without a band also
  gets *Een avond organiseren* for a single night. A kind, level,
  genre or *Plek voor mij* filter keeps the plain lines.
- **Beheer → Moderatie → Pleinen: Startset pleinen.** Open on the first day
  (no plein but the Café), folded later, gone once all exist: six
  instruments (Gitaar, Bas, Drums, Toetsen, Zang, Blazers) and four topics
  (Oefenruimtes en studio's; Spullen: kopen, verkopen, lenen; Optreden en
  podia; Opnemen en mixen), named in the admin's language, with the chosen
  first moderator. One tap (`POST /api/admin/pleinen/starter`) opens what is
  missing; a title that exists in any case is skipped, so a second tap makes
  nothing twice. Afterwards they are ordinary pleinen.

## 4n2. Hoe werkt dit? per place (I20, Dec 2026)

Every place has one explanation in four parts from the catalogues
(`help.{place}.*`): what it is for (bold), when you come here, three to five
points with the real button names, and what happens next. The component grew
from the dashed `firststep` block (`web/src/app/help.ts`; which address is
which place: `helppure.ts`).

- **First visit, new accounts only.** On a new account's first visit of a
  place the explanation is open; the account remembers it (`help_seen`), so
  another device does not show it again. Accounts that existed before it
  landed have the setting off and see only the button.
- **Then only *Hoe werkt dit?*** opens it again; *Begrepen* folds it. Where
  the closed button stands is one rule for every place (F22, 23 Dec 2026):
  1. **In the place's head**, as the last item of its head row: an icon-only
     44 × 44 px button (the info line icon, the name as its label and tip),
     the same at every width and in both themes.
  2. **Only when it fits there**: the head's title keeps its lines, no
     control moves to a new line (a desk head of 32–36 px controls may grow
     to the button's 44 px, nothing more) and the button overlaps nothing. Measured on the real page per width (`help.ts`
     `fits()`); a failing fit removes it again.
  3. **Otherwise in the place's ⋯ / Meer menu** (`.objhead .objmore`, the
     object pages on a phone; on a desk the page's own ⋯, such as the song
     sheet's), as its last item after a line.
  A head row counts wherever the place has one (F23, 23 Dec 2026): Setlijsten
  beside *Nieuwe setlijst*, as *+ Liedje* on Liedjes (also beside an open set
  on a desk); the gig's page on a desk at the end of *Delen · In de Agenda*;
  Statistiek at the end of its title's line (on a phone *Gespeeld markeren*
  keeps its own line below).
  4. **Otherwise not on the page**: never a row of its own between the head
     and the content, never wedged between unrelated controls. The place's
     explanation is still in Hulp, and an empty place keeps its short card.
  The open explanation (first visit, or after the tap) is the full card under
  the head, as before. `uitlegkijk.mjs` checks the rule at 390 and 1440 in
  light and dark for every place.
- **One way in.** A place has no second explanation control of its own
  beside *Hoe werkt dit?* (no ⓘ intro, no "Hoe werkt …" link); its words
  join the place's explanation instead (F24: the Uitagenda's ⓘ *Hoe werkt de
  Uitagenda?* and its intro line became two points of `help.sceneUitagenda`).
  `uitlegkijk.mjs` checks it on every place.
- **An empty place** keeps a short card in place of the thin empty line:
  the top line, the real first action (*+ Liedje*, *Nieuwe setlijst*, *Kies
  een liedje*, the first message in Overleg) and *Meer uitleg*. *Laat het
  zien* joins it when the tour registers its chapters.
- **One explanation per screen.** A *Tip op het juiste moment* on the page
  wins and the card waits for the next visit; a card opened by a tap sets
  the tip aside until *Begrepen*.
- **Off:** Ik → Instellingen → *Uitleg bij het eerste bezoek*, next to *Tips
  op het juiste moment*: only the button, and on an empty place the short card.
- Never on Podium or while Meespelen plays, in dialogs or on public pages.
  Zoeken and the bell carry the same words folded under *Hoe werkt dit?*.

## 4o. Pleinen (Dec 2026)

The café is for meeting people. A question worth finding again belongs
in a topic. On a phone, open *Scene* from *Meer*, then choose *Pleinen*
and the relevant group.

- **Topics** (SC02). Musicians open a question in Scene → Pleinen, or start one directly from the list or a plein. The optional region filters titles across the account. A title suggestion links to an existing discussion without blocking submission. The topic page (`/scene/onderwerp/{id}`) uses flat chronological messages with inline quotes. Starting or replying follows the topic until explicitly switched off. The archive keeps old message links. Regional channels remain available during the transition.
- **Voor jou** (SC06). Scene opens with the musician's outstanding requests, their own and band calls, contextual tips and up to five recommendations for this week. The region switch follows the account. The rehearsal preparation card stays on Liedjes. The Agenda lives at `/scene/agenda` and Gids combines the musician and band directories. The audience without a musician card retains its agenda. Musicians can sign up for events and open Spelen even without a band.
- **Announce a gig** (SC13). On a confirmed gig, *Laten weten* opens the same audience choice from the planner, appointment, band page, event and plein card picker. A fresh gig starts at *Alleen de band*. *Band en aanhang*, *Scene* and *Iedereen* progressively widen access. Notifying followers requires Scene. Posting to a plein requires Iedereen. Both are separate, explicit actions. After the date the host can read the names of people who answered *Ik kom* in *Hoe ging het*. These are RSVPs, not attendance.
- **Where** (SC01, 20 Dec 2026). The Scene's *Pleinen* tab (`/scene/pleinen`,
  §4n): the forum is beyond the band, so it left Overleg's side list; old
  `/overleg/plein…` links, notices and pushes open it there. For musicians
  only: lids and invallers, and anyone else let in once their Muzikantkaart
  is on. No plein is for aanhang ("voor iedereen" is gone).
- **Reading forum news** (`lid-cafe-read`). A musician can tap Scene and then
  the topic in *Voor jou → Uit je pleinen*. The newest three appear there.
  Overleg opens the Inbox with all unread topics, including those three,
  under *Alles*, *Ongelezen* and *Pleinen*. This also takes two taps when
  Oefenen occupies the third phone slot. Each row says whether someone
  started a Café topic or replied in a followed topic. Both links open the
  same discussion in the Scene. Reading it clears the item on both lists.
- **The overview** opens with *Deze week in je pleinen* (M67), folded, when
  the musician joined a plein: the summary line names the pleinen where
  others wrote this week (or *Het is stil in je pleinen.*); unfolded, per
  plein the three topics that moved, newest first, each with who wrote last
  and the first line, linking to the topic, then one line saying it is also
  in the weekoverzicht (→ `/ik#week`), that the weekoverzicht by e-mail
  mentions it on Monday, or where to switch that on (→ Instellingen,
  *Rust en weekoverzicht*). A failed load says so with
  *Opnieuw*; the list below stays usable. Then *Jouw pleinen* (the joined ones, newest activity
  first) and then the others by kind (Regio's, Genres, Instrumenten,
  Onderwerpen) as rows: how lively it is in words (*Vandaag actief*, *Deze week actief*,
  *Nog stil*; never a count), for a joined plein *Nieuw* and the last line
  ("Naam · Band: …", as the digest shows it), the moderators and *Meedoen* /
  *Meegedaan*. It says who you speak as ("Sanne · De Wolven" or your musician
  card name). After probation, any musician can open *Plein voorstellen*
  and enter a name, kind and description. Only the proposer can edit it while
  it waits for an admin decision. A rejection shows the admin's note. On
  approval the proposer becomes the first moderator. A line at the foot leads
  to Instellingen → Meldingen instellen → Rust en weekoverzicht.
- **A plein** (`/scene/plein/{id}`, back to Pleinen) is a conversation: the header
  has the title, *Meedoen*; for moderators *Langzaam* (slow
  mode), *Logboek*, *Moderatoren*, *Overdragen* and *Bewerken* (pencil: name and *Waarover*, in the inspector; admins also get
  kind, region and *Gesloten*). An edit shows up live in open
  copies of the plein and goes to the *Logboek* ("titel gewijzigd van X naar
  Y"). Above the
  composer: "Je post als Sanne · De Wolven" (a lid can pick "De Wolven (als
  band)"). Each post shows the poster's band-member picture (round), or the
  band logo for a post als band (rounded square), else initials. *Delen…* offers songs (shown as
  scat), upcoming *bevestigde* gigs marked **Openbaar** (promo, one a week
  per band; others see day, time and the band's region, never the address,
  and "Gaat niet door" once it is geschrapt) and takes in the hub. A
  bevestigd gig that is not Openbaar is listed off, with one line ("Alleen
  openbare optredens kunnen in een plein.") and *Openbaar maken* for a lid
  (the gig's *Laten weten* sheet, also reached from the planner). A public
  gig links to the same sheet for the choice of plein. An invaller sees
  that a member can make the announcement.
  The message menu has *Verbergen…* (reason required) / *Weer tonen* for
  moderators and *Melden…*. A refused post says why (slow mode wait, promo
  quota, `@iedereen`, links on probation).
- **Moderation** belongs to one to five people. Bandmates have no automatic
  rights. A moderator can choose teammates and musicians who wrote in the
  forum. *Overdragen* offers management to an individual contributor.
  Acceptance replaces the current team. A band going to rest leaves
  moderators in place. If the last moderator leaves, people can still post
  and an admin can assign a replacement.
- **Beheer → Pleinen:** seed a plein (kind and first moderator), reassign
  moderation with *Toewijzen*, approve or reject proposals, *Bewerken* a
  plein's name and description inline on its card, close or reopen it,
  and read the moderation log of all pleinen.
- **Opnames:** a published take has *In de hub* (uploader or a lid): only
  such takes can be shared in a plein.
## 4v. Prikbord (built Dec 2026; DESIGN §10.9)

- **Where.** Scene → *Prikbord* (`/scene/prikbord`, next to *Pleinen* and
  *Spelen*, §4n). *Gezocht plaatsen* sits in Band → Leden under *Iemand
  zoeken* (with the band's open Gezocht); *Beschikbaar plaatsen* under Ik →
  Muzikantkaart. *Van mij* and *Zoekopdrachten* are buttons on the board.
- **Board.** One intro line (what the board is, 30 days, who is named), a
  filter card (Soort, Vorm, instrument, regio, genre) with *Laat me weten*
  on the right, then cards. A card has a coloured left edge per kind, the
  kind in small capitals, who (band name, or "Een muzikant"), the
  instruments as title, commitment and region pills, the expectations for a
  vast bandlid, two lines of text and a footer (open reactions for the
  band, days left, date). On a phone the filter rows scroll sideways.
- **Placing.** *Plaatsen* in the header opens a menu of kinds; a kind
  someone may not place is greyed with the reason. The form: kind
  segment (six equal cells in one row; a 3×2 grid on a phone), *Namens* (band or myself, for Te leen and Les), commitment
  (Vast bandlid first), instruments as a tick grid, region + genres, the
  expectations block (only for a vast bandlid), text with a counter. A
  refusal appears above the form and disables *Plaatsen*. An approved band
  or a band with an established full member can post *Gezocht* before the
  usual 14 days. During probation, musicians can already post *Beschikbaar*
  and reply to *Gezocht*, without links.
- **A post.** The card, then for the owner *Bewerken · Verlengen ·
  Sluiten (Gevonden / Niet meer nodig)* and *Reacties n van 8 open* with
  *Kennismaken* / *Laten liggen* / ⋯ (Melden, Blokkeren), or for a
  Beschikbaar *Interesse van bands* ("Een band" + region, genres and the
  band's post; *Ook interesse*; a band picker when the person is in more
  than one band). Viewers get *Reageren* (a short message, with who the
  band will see) or *Interesse*, and ⋯ → *Melden*. *Kennismaken* and *Ook
  interesse* open the chooser of §4w. After mutual interest both sides see
  the names and *Naar het gesprek* (or *Naar de ruimte*).
- **Zoekopdrachten.** A list of saved filters with *Pauzeren/Hervatten*
  and *Verwijderen*, and what they do (bell + weekly line, no push, only new
  posts, never people, private).

## 4w. Privé: 1-on-1s across bands (built 16 Dec 2026; DESIGN §10.10)

- **The chooser.** Wherever two people of different bands first get in
  touch (accepting a contact request, *Kennismaken*, *Ook interesse*,
  samen spelen *Contact opnemen*), the one who takes the step sees "Hoe
  praten jullie verder?" with two cards: *Alleen wij tweeën* (chosen) —
  "Een gesprek tussen jou en Naam · Band. Niemand uit jullie bands leest
  mee." — and *Met onze bands* — "Een gedeelde ruimte tussen A en B: de
  leden en invallers van beide bands lezen mee." A dialog (bottom sheet on
  a phone) or, in samen spelen, inside the inspector form. Afterwards a
  toast says where it went.
- **Overleg → Privé.** A side-list section under Onderwerpen, one row
  per Gesprek: "Naam · Band" of the other, an unread dot; the same in
  every band you are in. No section when you have none.
- **A Gesprek.** Header "Naam · Band" with *Alleen jullie twee* (tooltip:
  nobody of your bands reads along, you see it in all your bands, text
  only), *Met onze bands verder* (lid/invaller; then *Naar de ruimte*) and
  *Blokkeren*. No rename, archive, *Wie leest mee* or *Delen…*. Messages
  work as everywhere (reply, react, @, edit, Melden). When the other
  deleted their account: "Deze persoon gebruikt Akkoord niet meer".
- **Bericht to a bandmate (K50, 20 Dec 2026).** Moment: Noor, at home,
  wants to ask Bram alone "kun je op 14 maart?"; Bram is on the bus with
  his phone. Noor: Band → Leden → Bram's row → *Bericht* (4 taps at 390 and
  1440; also by a face in *Wie leest mee*, and in the row's long-press
  menu). The Gesprek opens with the composer, no channel, no name. Bram:
  his bell (and push or e-mail when he chose *Berichten aan jou*) says
  "Noor stuurde je een bericht", title *De Wolven*, never the text; a burst
  of messages is one notice ("3 berichten"). The push opens the Gesprek
  at the message (1 tap; from the bell 2); Vandaag → *Voor jou* has "Gesprek met Noor ·
  De Wolven · 1 nieuw" until he reads it. *Nieuw kanaal → Alleen wie ik
  kies* points to *Bericht* for one person.

## 4x. Invaller zoeken, invallerlijst, jam-oproep (built 16 Dec 2026; DESIGN §10.11)

- **Ik → Muzikantkaart → Invallerlijst.** The instrument name is part of the switch label and inherits its colour. A card under the Muzikantkaart
  form: what happens in one paragraph (you are asked only when free in all
  your bands; the band sees you only after *Kan*; all off by default), the
  region select, "Je reageert als" (more than one band), a list of
  switches "Beschikbaar als invaller: *basgitaar*" (rows suggested by the
  card's instruments, *Ander instrument toevoegen…* adds one), then *Ook
  last-minute (binnen 48 uur)* (disabled until an instrument is on), and
  the fine print (8 per question, 3 dates per band per week, nothing kept).
  Each switch saves at once with a toast. Probation: the
  switches are locked with the reason on top.
- **Vrij voor invalwerk** (E94). Under *Ook last-minute* in the same card: a
  small heading with a calendar icon, one lead line (bands on this server see
  only these days; a band asking for such a day asks you first; a day one of
  your bands claims drops off, nobody sees why or which band; off by
  default), *Van* / *Tot en met (optioneel)* / *Toevoegen* in one row (on a
  phone the two dates share a row and *Toevoegen* takes the width), then the
  rows soonest first ("za 9 jan", "vr 15 jan – zo 17 jan", with "1 dag bezet:
  die zien bands niet" under it when it applies) with a quiet × each, and
  *Alles weghalen* (armed) from two rows. Until an instrument is on: the
  fields are disabled and a note says to switch one on first. Searchers (a
  lid) see "Vrij voor invalwerk: …" on the card (first four runs, then "+2"),
  a *Vrij op* date in the Muzikanten filters (only when a card has days; not
  remembered), and in *Vragen om in te vallen* the gig on such a day is picked
  and says "vrij voor invalwerk". Taps: the dep 3 at 1440 (Ik, Muzikantkaart,
  Toevoegen), 4 at 390 (avatar, Ik, Muzikantkaart, Toevoegen), reach
  `dep-vrij`; the searcher 3 to a filtered list (Scene, Muzikanten, the date).
- **The question.** In Scene → Voor jou, one card per open
  question: a date block, the kicker (*Invalvraag*, *Invallerlijn ·
  vanavond* in the accent colour, or *Jam-oproep*), "Kan jij op za 26 dec?"
  (jam: "Speel je mee op …?"), band and instrument, time, song count, any gig schedule and fee, the note in a
  quote, house rules for a jam, *Kan* / *Kan niet* (jam: *Ik speel mee*),
  and "Je antwoordt als Naam · Band. … Niets zeggen telt als nee." After
  answering: "Je zei Kan" with *Toch niet*, or "Je zei Kan niet" with *Toch
  wel*; picked: "De Wolven koos jou" with *Naar jullie gesprek*. On a phone
  the date becomes a pill and the buttons share the width. The bell opens
  this card.
- **Agenda.** Under a bevestigd optreden or repetitie from today, in the
  day inspector: *Invaller zoeken* (within 48 h: *Invallerlijn vanavond*).
  It opens a form in place: instrument pills (the roles the day misses are
  on), *Ander…*, region, *Erbij zeggen (optioneel)*, a blank optional fee
  per player for gigs, a plain explanation
  (who is asked, what the band never sees, dates left this week), *Vragen*
  / *Annuleren*. Each request: instrument with *Loopt* / *Invallerlijn* /
  *Gevonden*, then either "Gevraagd in Utrecht e.o. Wie kan, verschijnt
  hier." with a soft pulse or rows "Kees · basgitaar" (initials,
  *Speelde al met je*) with *Kiezen*; footer "Gevraagd door Lars · note" and
  *Niet meer nodig* (armed). With no takers a lid can post a *Gezocht*
  on Prikbord in one tap after reading what will appear. *Kiezen* opens the
  conversation chooser with a first message and lands in the conversation.
  Then one next step (A2 BC-19): on a date that may get a personal brief,
  the person's brief opens with their name and the offered fee filled in,
  and the Bezetting names them on the part. Otherwise, for a gig, pick
  *aanhang* or *oud-lid* to take effect when access ends after the
  following day, and a private link for this one date is ready to copy.
  When the picked player joins, the Pot proposes their agreed fixed share
  on a new Gage for the gig. Picked: "Gekozen door Lars", *Brief* (first,
  when the date may get one), *Naar het gesprek*; lid: *Uitnodigen als
  invaller* (copies an invite link), folded under *Speelt Kees vaker mee?*
  when the brief is offered. *Nog een instrument* asks for another.
- **Jam.** For the acting host of an open jam, a section *Oproep per
  instrument* above Organiseren: one button per jam instrument the list
  knows, "Oproep: drums (0/1)", primary while that instrument has room;
  after calling, "Oproep: drums gedaan" (dashed, disabled).
- **Bell texts.** "Kan jij op za 26 december? De Wolven zoekt een invaller
  (basgitaar)", "Invallerlijn: …", "Speel je mee? …", "Kees · basgitaar kan
  invallen op …" (opens the band's planner month), "De Wolven koos jou …",
  "… er is al iemand gevonden, dank je", "… niet meer nodig".

## 4y. Repertoire answers (built 16 Dec 2026; DESIGN §10.12)

- **Bandinstellingen → Repertoire-overlap.** A plain section under the
  bandgids listing, like its neighbours: one lead line with the example
  (*kent 9 van de 14*, "Standaard staat dit uit"), a switch row "Overlap tonen
  bij invallers, prikbord en jams" (an invaller sees it disabled:
  "Een lid zet dit aan of uit"), five facts with icons (what is
  compared, what stays private, originals, open jams and what the
  other band can see), and when on three tiles (actieve
  nummers, covers, eigen nummers) and a note "Vergeleken wordt de lijst van
  vandaag 17:37 … telt mee vanaf morgen 17:37". Fine print: the thresholds,
  the daily limits, nothing kept.
- **Ik → Muzikantkaart → Nummers die ik ken.** A card under the
  Invallerlijst, in its style: what it is ("Alleen jij ziet deze lijst",
  bands see only a number, your bands' songs count already), Titel +
  Artiest + *Toevoegen* in one row (stacked on a phone), *Een hele lijst
  plakken* (a disclosure with a textarea, a live "5 nummers herkend, 1 zonder
  artiest", *Alles toevoegen*), then "6 nummers" with *Alles weghalen*
  (armed) and the list newest first (title bold, artist under it, a quiet ×),
  scrolling after ~8 rows. A note when changes wait for the next day; fine
  print (500 max, thresholds, export).
- **The fraction.** One quiet pill with a list icon, "kent 9 van de 14"
  (setlist) or "kent 9 van jullie 40" (the band's songs), with a tooltip
  that it never says which songs. Invaller results: under "Kees ·
  basgitaar", next to *Speelde al met je*. Prikbord reactions: after
  "Naam · Band". Samen spelen: under band and instrument. Below the
  thresholds nothing shows.
- **Open jam → Nummers.** The lock and *Je kent 7 van de 20* sit beside
  the heading and wrap on narrow screens. Only the player sees their own
  count. Accepted guest songs count towards pool size. No row indicates
  a match. If the pool changes, the count can stay hidden for up to an
  hour. Bandinstellingen explains this next to the opt-in. On phones,
  each song has its own row for the vote count, *Bekijken* and *Stem*.

## 4z. Moment cards: Tips op het juiste moment (built 16 Dec 2026; DESIGN §10.13)

- **Where.** Scene → Voor jou shows one relevant tip under *Tips*. Only
  the band's preparation check (`prep`) appears above the Liedjes list.
  Both views omit the block when there is no tip.
- **The card.** A soft blue frame (the *sup* colour of the scene and
  invaller cards), a kicker with a line icon (the band, *Optreden · ma 21
  dec*, *Jam · De Wolven*, *Invallerlijst*), a short question as title, one
  or two sentences saying why, the action as the primary button (an
  optional second one), *Niet nu* on the right, × in the corner. No emoji.
  Texts:
  - *Jeroen is uit de band. Een nieuw bandlid zoeken?* · "Jeroen speelde
    bas. Je maakt eerst een concept voor het prikbord; er gaat niets
    vanzelf online." · *Nieuw bandlid zoeken*, *Invaller voor za 9 jan*.
  - *Niemand voor drums op ma 21 dec* · "Het optreden is bevestigd, en wie
    drums speelt kan niet. Vraag muzikanten van de invallerlijst die die
    dag vrij zijn." · *Invaller zoeken*.
  - *Nog eens spelen?* · "Je speelde dinsdag 15 december mee bij De
    Wolven. Vink aan met wie je nog eens wilt spelen. Alleen als het van
    twee kanten komt, horen jullie het." · *Naar de jam*.
  - *Laat de scene jullie vinden* · "Jullie staan nog niet in de bandgids
    en deelden niets op de agenda. Andere bands en muzikanten op deze
    server vinden jullie zo niet." · *In de bandgids*, *Scene-agenda*.
  - *Op de invallerlijst?* · "Bands in Utrecht e.o. zochten de afgelopen
    weken een invaller. Op de lijst krijg je alleen een vraag als je die
    dag vrij bent, en een band ziet je pas als je Kan zegt." ·
    *Instrumenten kiezen*.
- **After a tap.** The action goes there (and the card is done). *Niet nu*:
  the toast "Deze tips zie je 30 dagen niet. Alle tips uitzetten kan in Ik
  → Instellingen." ×: gone, for good.
- **Landing.** The prikbord form opens prefilled (Gezocht, Vast bandlid,
  the instrument ticked); the planner opens the day with *Invaller zoeken*
  open and the instrument on; Bandinstellingen scrolls to the bandgids
  listing and focuses its tick; Ik → Muzikantkaart scrolls to the
  invallerlijst.
- **Ik → Instellingen → Tips** (under *Meldingen* after U40a, §4ad). *Tips op het juiste moment* Ja / Nee
  (account-wide, saved at once) with one line on what it does and that it
  never notifies.

## 4ah. Song actions grouped by the loop, aware of your part (U77, 19 Dec 2026)

**Trigger.** A drummer who is not technical wanted to set a song to
Suggestie. He tapped ⋯ on its row and got a flat list of about twelve items
(Openen, Bewerken, Op het podium, Afdrukken, Stemmen, Bronnen, Grepen
oefenen, Bezetting, Op mijn werklijst, Op leerlijst van…, Op setlijst…,
Link naar dit liedje, Samenvoegen met…), with no status and words he did not know.

**Journeys.**
- *Drummer, from the list.* Sets where a song stands after a band chat;
  plays it from the stage; plays along with a take; sees who plays what;
  puts it on his werklijst. Grips and the tuner mean nothing to him.
  Status: ⋯ → Suggestie, 2 taps from Liedjes at 390 and 1440.
- *Singer.* The same, plus the key (the facts row) and the text (Bewerken).
  No grips, no tuner.
- *Guitarist.* Also Grepen oefenen and Stemmen, and Greep kiezen on a chord
  of the sheet. Nothing folds for her.
- *Leader.* Status, Op setlijst…, Op leerlijst van… for a new member,
  Bezetting, Bronnen, and on the song page versions, Samenvoegen met… and
  Verwijderen.

**One model** (`web/src/app/songactions.ts`) feeds both the Liedjes row
menu (⋯, right click, long press) and Liedacties (⋯ on the song page):

| Group | Row menu | Liedacties |
|---|---|---|
| Status | Suggestie, Uitzoeken, Instuderen, Klaar (one tap, current ticked) | – (the status chip owns it) |
| Spelen (step 5) | Op het podium, Op setlijst…, Afdrukken | Op setlijst…, Afdrukken (phone), Gespeeld with its count |
| Voorbereiden (step 2) | Bewerken, Bronnen, Aanvullen, Bezetting | Tekst importeren (opens Bewerken with the words' card, §4al); Bronnen is in the study row and Tekenen in the song's row (S72, W30) |
| Oefenen (step 3) | Meespelen, Op mijn werklijst, Op leerlijst van… (lid), Grepen oefenen, Stemmen | Stemmen; Werklijst, Oefen grepen and the leerlijst chip are in the study row (W30; in ⋯ on a phone); Oefen grepen folds under Meer for a member without a chord instrument |
| Delen | Link naar dit liedje, Naar een andere band ▸ | Link naar dit liedje, Naar een andere band ▸ (or Naar de band for a song only on this device), Delen zonder tekst, ChordPro |
| Samen | – | Overleg (phone) |
| Versies | – | Versies en geschiedenis… |
| Beheren | Labels, Samenvoegen met…, Versies | Labels, Samenvoegen met…, Liedje verwijderen |

- **Status first** (the loop position, "The band's way of working").
  The status word on each Liedjes row is a quiet label (S53): the status
  works itself out (P0-24), so a change is deliberate, through ⋯ (2 taps)
  or the song's status chip.
- **No *Iets uitbrengen* on the song** (band leader's decision, 23 Dec
  2026, replacing T40's entry at the song): a release starts from a take,
  so it starts in Opnames, on Band and on Scene, which offer the same picker.
- **One way to another band** (S53, persona audit 23 Dec). *Naar een
  andere band…* opens one submenu: *Een eigen kopie voor* each band where
  you are lid or invaller (BANDS §14), and on the song page *Laten zien in
  een gedeelde ruimte…* (the band's version as a card in a space shared
  with a band you are not in). It replaces *Kopie naar…* and *Bandversie
  met andere band delen…*; a song only on this device keeps *Naar de band*.
  *Samenvoegen met…* is a clean-up after an import and sits under Beheren
  in both menus. *Hoe werkt dit?* has one door: in the head when it fits,
  else in ⋯, decided again as ⋯ opens so the two never show together.
- **Spelen next, whatever the status.** Podium is the primary action on a
  song in every status (band leader, 19 Dec 2026): the song bar keeps it as
  its big button and the menu puts Spelen right after the status. In the row menu the other
  two steps follow the loop from where the song is: Suggestie and Uitzoeken
  show Voorbereiden before Oefenen, Instuderen and Klaar the other way round.
  Delen and Beheren come last.
- **One owner** (§4ad). What the song page already shows has no second entry
  in Liedacties: the status chip, Podium, Luisteren, Bewerken, Opmaak,
  Bezetting and the study row. Liedacties measures what is visible on the
  screen, not a hidden attribute (W30): Afdrukken and Overleg come back in ⋯
  on a phone, where the head has no room for them, and the study row's verbs
  come back while the phone's full-screen editor hides the row. The row menu keeps them as shortcuts because its journey starts
  in the list, without opening the song (setting a status there leaves the
  open song as it is). Openen left the row menu: tapping the row opens it.
  Verwijderen stays on the song page, where you see what you delete.
- **Your part folds, never hides.** From the member's roles in Ik → Profiel:
  without a chord instrument (gitaar, ukelele, banjo) Grepen oefenen, and
  Greep kiezen on a chord of the sheet, fold; without an instrument you tune
  (those, or bas) Stemmen folds. Folded items sit behind one *Meer* at the
  end of their group, whose hint names them; Meer opens them in place, focus
  on the first. No roles, or a role Akkoord cannot place, folds nothing.
  There is no simple mode.
- **Words.** Plain labels; a short hint line only for jargon (Stemmen:
  "Stemming van je instrument"; Bronnen, Aanvullen, Bezetting, Meespelen,
  Op het podium, the statuses). Line icons.
- **Sizes.** At 1440 a compact menu with group headings. On a phone (≤700 px)
  the row menu is a bottom sheet with section headings and 44 px rows; a
  submenu (Kopie naar) replaces the sheet and offers Back. Keyboard: arrows, Home/End,
  type-ahead, Esc; Shift+F10 or the Context Menu key on a row. The sheet is
  the menu primitive's `sheet` option (`core.ts` `openMenu`), so the phone
  song page's ⋯ (U86) can open the same grouped sheet.

## 4ai. Kanttekeningen on the sheet, and the section header's menu (P50, 19 Dec 2026)

**Trigger.** The band leader asked for notes on a song. The first version
(P44) hid *Kanttekening* behind conditions: it showed only when the band text
was editable, so a transposed, capo or notation view, which most players
use, left a tap on a section header with a bare popup of grip items and
nothing about a note. It also pinned the note behind the header, while a
kanttekening is a pencil note in the margin beside a passage, with a brace
over exactly the lines it means. And at a pane narrower than 640 px (a small
window, the sheet next to the Opmaak panel) the margin collapsed into a faint
pencil marker without text.

**Journey.** A member is looking at the band's sheet of a song (perhaps in
their own key) and wants "fuzz aan" next to the chorus, or "rustig opbouwen"
beside the first two lines of the verse.
- *1440.* The mouse over the Refrein header shows *+ Kanttekening* in its
  margin. Press: a bar opens at the bottom with the section lit and the field
  focused. Type, Enter: the note stands in the margin with a brace down the
  section. 2 taps from the open song (the press, the typed note). For a few
  lines: press *+ Kanttekening* beside the first and drag down, or tap the
  last line while the bar is open (3).
- *390.* A tap on the header opens its section panel (below) as a bottom
  sheet. Choose *Kanttekening*, type and press Enter (3). A tap on a lyric line shows
  *+ Kanttekening* beside it for a few seconds (3). The brace stays in the
  narrow margin; a tinted pencil marker (a chip on the header for a section
  note) opens the note.
- *Editing.* A tap on a note opens the same bar: change the words, tap other
  lines to re-span it (a drag on the first or last line moves that end), or
  *Weghalen*. *Ongedaan maken* comes along like any sheet edit.
- *Locked.* An old version, the set's gig sheet or a key try-out are
  read-only: the menu item is greyed with the reason in plain Dutch, and a
  tap on a note shows its text with that reason.
- *Whole section.* While reading, tap its heading and choose *Kanttekening*
  to open the bar on that section.

### Own notes and the private pen (E85, P61, 22 Dec 2026)

**Journey.** Bram, bass, at home at 1440 wants *pas na de kick* beside the
last two lines of the second chorus, for himself. *+ Kanttekening* opens the
bar with **Alleen ik** already chosen before the field and *Voor mij
bewaren*: 3 steps from the open song, as for the band. Vera, a substitute,
reads only what the band agreed. Noor marks a rhythm with the pen: it starts
on **Alleen ik**.
- *Band, one tap.* **Band** in the same bar turns the button into *Voor de
  band bewaren* with *Ook invallers lezen dit: het komt in de liedtekst* (*alle
  keren* on a section written out more than once). A private text already
  typed never quietly becomes the band's: the bar asks to keep it for
  yourself or let it go first.
- *Reading.* My own note stands in the margin with a lock where the sheet
  has room beside its lines, else a lock marker beside its first line that
  covers no chord; a tap opens it in the same bar (*Alleen jij ziet dit*),
  or on Podium shows it. Existing band notes say *Band · in de liedtekst*.
- *After a band revision.* The note stays at its line; a rewritten line or
  a changed repeat is never guessed. *Liedacties → Mijn kanttekeningen*
  lists it under *Nog te plaatsen* with its former section; *Plek kiezen*,
  one tap on the line, *Voor mij bewaren*. The same list has *Eigen
  kanttekeningen tonen op dit scherm*.
- *Pen.* The pen bar's layer choice reads *Alleen ik · Mijn laag · Band*;
  Lagen lists *Alleen ik — alleen jij ziet dit* and *Mijn laag — de band
  leest mee*. A private stroke has no live preview on anyone's screen;
  *Aanwijzen* stays a band gesture.
- *Print.* With *Pen* on in Papier or the set print dialog, my own paper
  carries my private strokes and my own kanttekeningen, written out beside
  their lines, or below a line that runs to the edge, never over its chords
  or words (the Pen row reads *de lagen die je toont en je eigen
  kanttekeningen*). A print for someone else carries the band's ink and
  their own *Mijn laag* (E33), never anyone's private strokes or own
  kanttekeningen.
- *Leaving.* Sanne leaves: the Vertrek panel says *Je eigen kanttekeningen
  en je privé-pen gaan altijd mee in je download en je eigen export. Daarna
  zijn ze uit de band.* Nothing to choose: nobody else ever read them. After
  a removal by a lid or In memoriam they are in the person's own export
  (*na_vertrek*); an undone In memoriam brings them back.
- *After the end date (E93).* Jesse dep'd for De Wolven until Friday, then
  *daarna aanhang*. Weeks later another band asks him for the same song. Ik
  → **Mijn notities** (a tile in Overzicht at 1440, 2 taps; a row of
  the section list at 390, 3 taps; on Afscheid a button, 2 taps) lists by
  band *Meegenomen op …*, per song title *Refrein · 2e keer* and *pas na de
  kick*, and *Privé-pen · 3 streken*; never a line of the song. *Wissen* per
  item, *Alles van De Wolven wissen* (armed), *Als tekst bewaren* (a .txt).
  Asked back next season: *Terugzetten op de kaart* puts them back as his
  own notes (only while he plays there). Nothing goes to the band. With
  nothing kept there is no tile or row; the page itself says what comes
  there.

### The section panel

A musician on the bus opens the chorus to practise it later. Tapping the
header, holding it with a finger or pen and right-clicking all show the
same reading panel. The title and comment identify the section. **Oefenen**
starts the chord exercise, **Werklijst** opens a personal item and
**Kanttekening** opens the band's margin note. Reading has no arrangement
commands or drag handle.

On phones up to 700 px wide, **Bewerken → Tekst** uses the full screen.
The source wraps visually. The same textarea retains the exact line breaks,
selection and undo stack. As in a conversation, the editor follows the
visible viewport when the keyboard opens. Keep at least four lines visible
with the tabs, save status and exit still reachable. **Blad** shows how
the chord and lyric rows will read together.

If an explicit search in **Aanvullen** finds no chord chart, show the catalogue’s
explanation and offer **Zelf typen of plakken** and **Andere versie zoeken**.
The second selects the title for editing. Neither action runs another search.
A chart from the first still goes through the same preview and revision check.

At rehearsal, an arranger opens **Bewerken** to change the section. On a
phone the editor replaces the sheet, so the arranger taps the header line
in the text. On desktop either header works. The panel now contains the
name and comment, repeat, duplicate, order and boundary commands. Grips
stay with the chord tools. Aanvullen and Uitlijnen stay in the editor.

- *Recall a private note.* Werklijst shows my note for this section when
  the exercise is open. The tile opens the same exercise for editing. A
  specific part in the link wins, then my single assigned part, a general
  section item, or the first matching exercise in my list. The note stays
  in this panel and my work list, outside the chart, print and shared views.
- *Rename or comment.* The title is the name and edits in place: tap it, type,
  Enter (J40). The pencil beside it opens two fields, *Naam* and *Opmerking
  achter de kop*; Bewaren writes `[Chorus] vol gas`.
  Repeats of the same section and `Order:` follow the new name.
- *Repeat.* *Herhalen* plays it again right after: an empty `[Refrein]` repeat
  header (with `Order:`, a second entry there). *Dupliceren* writes a full
  copy to change, such as a second verse.
- *Move.* *Sectie omhoog/omlaag* swaps it with its neighbour, notes included.
- Each is one sheet edit: *Ongedaan maken* undoes it.
- *Taps.* From a song in reading mode, open a section and choose practice
  or the work list in two taps. To repeat or move it, first open Bewerken,
  then tap the header and the action. Inline rename takes a tap on the
  title and typing with Enter after the panel opens.

**Where it stands.** It never covers its section. At 1440 it stands beside
the page when there is room, else above or below the section (in Bewerken,
clear of the section's rows in the text, and the caret stays in the text).
On a phone it is a bottom sheet titled with the section, the section scrolled
up above it; when the section cannot move it opens from the top. It closes
with ×, Esc, a second tap on the header, a tap elsewhere, or by running an
item.

**Locked views** keep the reading panel and explain when a note cannot
be changed. The keyboard context menu uses the active mode's commands.
Holding a lyric line still offers that line's actions. While an editing
tool is active, a tap on a header belongs to the tool.

## 4aj. Object pages on a phone (U90, built 19 Dec 2026)

**Decision (band leader, 19 Dec 2026).** On an object page (a song, a
setlist, a session, a take) the phone drops the global top bar for a back
button, and the header collapses on scroll. The phone bar stays. From 701 px
wide nothing changes: the top bar, the page's own header and its links stay.

**One mechanism for every object page** (`web/src/app/objectpage.ts`):

- `objectHead(host, { back, backLabel, title, sub, more, moreLabel })`
  mounts or refreshes a compact header as the first child of `host`, which
  sits at the top of the page's scroll area. Cheap to call on every redraw.
  - **Back** (‹, 44 px) returns to where you came from when the previous
    history entry is the app's own (core.ts stamps every entry it pushes);
    opened from outside (a link, a notice, a reload) it goes to `back`, the
    parent page (`backLabel` names it in the tooltip).
  - **Title** on one line, **sub** (the meta line) under it.
  - **⋯** (44 px) calls `more()` and opens its items as a bottom sheet
    (core.ts `menu(…, { sheet: true })`, `CtxItem` headings for groups).
    After the page's actions the sheet holds the rest of the hidden top bar
    (P0-22, band leader's decision 22 Dec 2026), so a musician
    on stage or in a rehearsal room never leaves the song or set to reach
    them: **Meldingen** with its count (opens the same notices panel as the
    bell), **the band** with its logo and the unread count of your other
    bands (a submenu with the band chip's own menu: switch band, Agenda van
    al je bands, join or start a band, leave or withdraw) and **Zoeken**
    (the existing search dialog). ⋯ carries the bell's number, or a dot
    when only another band has news; its label says so. Nothing is kept by
    hand: the badge follows the bell and the chip, which keep updating while
    the top bar is hidden. With no page actions and none of these, ⋯ stays
    hidden.
  - **Status** uses the second line of the title while offline or in a
    shared session. A follower can tap the session for controls or
    *Weer volgen* to catch up directly after a pause. The status survives
    scrolling and does not add a toolbar above the music.
- **The header is the flag.** While the active view holds an `.objhead`, CSS
  hides `header.top` at 700 px and below (`body:has(.view.active .objhead)`).
  Leaving the view, or redrawing it without a header (a list, a form), gives
  the top bar back without bookkeeping.
- **Collapse.** The header is sticky; once its scroll area scrolls past 24 px
  it gets `.min` and keeps only its title row. Back at the top the meta line
  returns.
- `proxyItem(el)` turns one of the page's own controls into a sheet item (its
  label, icon and pressed state; tapping it taps the control). A page hides
  its secondary controls on a phone and lists them through `more`, so every
  action keeps one implementation.
- `dropObjectHead(host)` removes the header when a host stays but stops being
  an object page.
- The page's own CSS hides what the header replaces on a phone (its title
  block, back links) and sets the header's offset (`top`, negative margins)
  to its scroll area's padding.

Built for the session and the take (U90), the song page (U86) and the
setlist (U89). Two options came with the song page:
`chip` (a small button on the title row: the song's status) and `scroll`
(an inner scroller, the song's sheet, that collapses the header too).

**Session and take on a phone.** From top to bottom:

1. The object header. A session: the date and kind (*do 17 dec 2026 ·
   Repetitie*), with part, setlist and what it holds under it; back to
   Sessies (Opnames for a night without an appointment, and for aanhang).
   A take: its name (*Zomerregen*), with *Take · do 10 dec 2026 · Optreden*;
   back to its session.
2. The session's tabs (Repetitie or Afspraak, Opnames, Afronden), the only
   control row, and on Opnames the folded Afronden line.
3. **The player**, open: the waveform with its chapter lanes, play and the
   transport, the position, then the chapters. Its bar (*Hele opname · 1:20 ·
   4 hoofdstukken*) folds it to one line with play and the chapter waveform.
   A take shows no bar: its name is the header.
4. Under the transport of a take: **Op mijn werklijst** (step 6 back to
   step 3) and Favoriet. The source recording keeps its primary Bewerken.
5. The takes, then the night's photos and videos.

The ⋯ sheet holds the rest, grouped: **Take** or **Opname** (Referentie,
Bewaard, A/B vergelijken, Take bewerken, Downloaden, Delen met andere band,
Uit de band halen, Bron …), then **Sessie** (Takes beoordelen, Alles
afspelen, Bron bewerken, Archiveren, Opname toevoegen, Ook voor aanhang).
Gone from the phone: the night's header block, *‹ Opnames* and *‹ Sessies*
(two back links), and the inline Meer row.

**Journeys** (taps from the natural trigger; shares measured by
`test/e2e/objectpage.mjs` on the demo band):

| Journey | Before 390 | After 390 | 1440 |
|---|---|---|---|
| Listen back to the last rehearsal: the session's player (`lid-session`) | session page; from the waveform down to the phone bar 25% of the screen (6% at 360), folded | same taps; 64% (60% at 360), open with play and the position | unchanged |
| Hear a take (`lid-take`) | take page; waveform to phone bar 28% (12% at 360) | same taps; the waveform right under the header, 78% (75% at 360) | unchanged |
| A take's song on my werklijst (`lid-take-werklijst`) | take page → ⋯ → Op mijn werklijst: 2 taps | take page → Op mijn werklijst: 1 tap | 1 tap (was 2) |
| Archive the session, or mark it for aanhang | 1 tap, on the first screen | ⋯ → Archiveren / Ook voor aanhang: 2 taps | unchanged |
| Back from a take to its session | ‹ Opnames went to the library | ‹ returns to the session it came from | unchanged |

**The song page on a phone.** The shared object header holds Back,
the title, the optional version chip, the status and ⋯ with the discussion
count. The facts remain tappable below it. The next row has four labelled
buttons beside Podium. Podium starts the stage. Luisteren opens Meespelen with playable
links available directly. Bewerken toggles the editor, Opmaak opens the
layout alongside the sheet and Tekenen draws on it with a finger (a stylus
draws without it, P58). Afdrukken and Overleg move to ⋯.

The same song menu (`4ah) opens as a sheet here. Bronnen contains the
links and PDFs. Versies en geschiedenis opens a panel with two tabs.
Drawing, margin notes and undo reserve space below the song via `bottom.ts`.
The pen palette floats beside the tip on the song and above the controls
on Podium. Hovering keeps the sheet and its tap targets in place.

**Phone polish (U93, U78 M9).** Bewerken joins the song's row (above).
Liedjes: search and + (Liedje toevoegen) share one row, then the status
chips with a Filter chip for *Lang niet gespeeld* and *Zonder bronnen*; the
status word on a row is a quiet label since S53; the row's ⋯ opens the
status (first in the sheet) without opening the song. Overleg lands on the Inbox at every width
(U99c, below); on a phone the inbox puts *Contactverzoeken* and *Nieuwe ruimte* under +. Scene → Uitagenda
on a phone: Filter (Lijst/Kaart, Regio) and ⋯ (Mijn
agenda, Openbare uitagenda) in the header, with *Hoe werkt dit?* as the one
way to its explanation (F24: the former ⓘ intro joined `help.sceneUitagenda`), so the tabs and one row of kinds
come before the list. Grepen, a tool of Oefenen, has the object header
with back to Oefenen.

| Journey | Before 390 | After 390 | 1440 |
|---|---|---|---|
| Edit the open song (`lid-editsong`) | ⋯ → Bewerken: 2 taps | Bewerken: 1 tap | 1 tap |
| Aanvullen from the song (`lid-aanvullen`) | 4 taps (6 from `/`) | 3 taps (5 from `/`) | 3 (5 from `/`) |
| A tool from the song (`lid-aanvullen-tool`) | 4 taps (6 from `/`) | 3 taps (5 from `/`) | 3 (5 from `/`) |
| Set a status from Liedjes (`lid-songstatus-row`) | open the song, then the chip: 3 taps | the row's status: 2 taps | 2 taps |

**Overleg lands on the Inbox (U99c, band leader's decision 19 Dec 2026).**
Bram in the bus asks "who wrote to me?" and taps Overleg: he should see the
same screen every time. Before, `landing()` picked the newest unread
conversation, else the one used last on this device, else the only one,
else on a desktop the first channel and on a phone the list, so the landing
depended on the unread count, the width and the device. Now `/overleg`
always replaces itself with `/overleg/inbox`, at both widths, for any count
and for aanhang with one channel too; the remembered conversation
(`akkoord.overleg.last.*`) is gone. The inbox puts unread conversations
first (bold, with their count), newest first within each group, then the
rest by time. At 1440 the side list beside it keeps what the Inbox does not
show (S48); at 390 ‹ goes to the channel list (`/overleg/kanalen`). A notice, a Te doen row or a link still
opens the conversation itself.

| Journey | Before | After 390 | 1440 |
|---|---|---|---|
| Who wrote to me? (`lid-inbox`) | 1–2 taps, depending on the state | Overleg: 1 tap | 1 tap |
| Read the band chat (`lid-chat`) | Overleg: 1 tap when Algemeen had the newest message, else 2 | Overleg → Algemeen: 2 taps | 2 taps |
| Aanhang reads its channel (`aan-chat`) | Overleg: 1 tap (the only channel) | Overleg → Aanhang: 2 taps | 2 taps |

**The setlist on a phone (U89, band leader's decision 19 Dec 2026).** Step 5
(Spelen): on gig day the set is read and played, not edited. It opens in
**read mode**:

1. The object header: the set's name, with *day · time · place · N
   liedjes · M min* under it, from the set's appointment (S52, below; a
   set from before S52 without one keeps its own date and place there);
   back to where you came from (else Setlijsten). The name field, the
   page's own back button and the inline Meer row are gone. The
   appointment's link sits under the order.
2. **The running order**, readable at arm's length: number, title (17 px),
   artist and the note under it, the key as played, the tempo and the
   length. No drag handles or chevrons; a tap on a row (or its key) still
   opens its gig controls (−½/+½, versie, capo, note, *Vanaf hier*), without
   move and *Weghalen*.
3. Under the order: *Bezetting*, the duration strip and the save state.
4. **Podium** (primary) and **Luisteren** stick to the bottom, above the
   phone bar and the floating player. Opened from the appointment or on the
   day itself, **Gespeeld** joins them.

⋯ opens a bottom sheet grouped by step: **Spelen** (Gespeeld, when it is not
in the bar), **Voorbereiden** (Oefenen, Bronnen aanvullen), **Aanpassen**
(Volgorde aanpassen, Liedje toevoegen, Pauze toevoegen, Naam wijzigen, and
Aan afspraak koppelen while the set has no appointment), **Delen** (Lesbrief, Met andere band delen, Naar Spotify,
Afdrukken, Overleg), **Beheren** (Verwijderen, which asks first).

**The set and its appointment (S52, core persona audit 23 Dec).** The
appointment in the Agenda is the one home of a gig's day, time and place;
the set points at it instead of keeping its own. One link, *Optreden za 26
dec · 21:00 · De Kelder ›*, opens the appointment: at the desk in the head
beside the name; on a phone its day, time and place are the header line and
the link (44 px) sits under the order, so the order keeps its five rows at
360 (R3 opens "Zaterdag" from the group chat and sees
which Saturday and where; R5 the same before her one gig). The link shows
the appointment the page was opened from, else the next one to come (today
counts), else the last one played. A set without an appointment shows its
own old date and place as text (sets saved before S52; never editable
again, still used where nothing is linked: Gespeeld on the day, the next
set, offline keeping, print) and, for a lid, **Aan afspraak koppelen**: at
the desk beside the name, on a phone in ⋯ and in Volgorde aanpassen
(reading never edits). It lists the band's coming rehearsals, gigs and
studio days in words, one that already has another set says so (*heeft nu:
Zomerset*), and the pick sets that appointment's setlist (the planner's own
field, the same edit as in the Agenda). The set list, the next-set preview,
the print header and *Naar de groepsapp* use the appointment's day and
place. When nobody maintains it: nothing to keep up; a moved appointment
moves the set's line with it and a cancelled one drops off.

**One set per gig (M18, band leader's decision 25 Dec 2026, "Eén set per
avond").** A set belongs to one date. R1 who links last summer's
*Zomerset* to a new gig, in the set picker, the planner form or *Aan
afspraak koppelen*, gets a copy for that gig and one line that says so
(*«Zomerset» hoort bij Optreden za 12 jul. Deze datum heeft nu een eigen
kopie, dus wat je hier wijzigt blijft hier.*); from the set itself the copy
opens. The picker and the planner's set field name the date a set belongs
to (*hoort bij Optreden za 12 jul · kiezen maakt een kopie*). Tonight's
keys, *Alleen vanavond*, swaps, *Later* and insert on Podium change only
tonight's set, and Gespeeld of last Friday reads Friday's set. Sets that
several dates shared were split once: the earliest date keeps the set, the
others a copy, and Sinds je laatste keer says it in one quiet line (*Elk
optreden heeft nu een eigen set*), which opens Setlijsten.

**Finding and starting sets (M19, A2 BC-10).** R1 at home before the next
gig "begins with the previous set and swaps a few" (I15 moment 13): the set
picker of a date starts with **Begin met de vorige set** (the set of the
latest earlier date with songs, of the same kind when there is one, named
with its date and place); the pick links its copy and opens it to swap
songs (*Begonnen met een kopie van «Zomerset». Wissel wat je anders
wilt.*). **Kopie als nieuwe set** (a set's ⋯ and its row's menu in
Setlijsten) makes a set without a date with the same order, breaks,
medleys, keys and targets, named *{naam} (kopie)*, and opens it; the
evening's own reserve changes stay behind. **Setlijsten** groups the sets by
the date they are for: *Komend* (nearest first), *Geweest* (latest first),
*Zonder datum*; from six sets a search field over name and place sits above
the groups (*Geen set met «…».* when nothing matches). When nobody
maintains it: the groups follow the appointments; a moved date moves its
set, a set with neither a date nor an appointment stays under *Zonder
datum*.

**What changed since your last look (S52).** R3 the night before
rehearsal and R5 before her gig open the set from the chat and compare it
with what they remember. When this device showed the set before and someone
else changed it since, one line above the order says what: *Sinds je vorige
keer: nr 3 nieuw: Lantaarn · nr 1 Kade in een andere toonsoort · andere
volgorde · Nachtbus eruit* (at most four, then *en nog N*). Breaks, notes,
tempo and medley marks are not reported. The line shows during that look
and is gone on the next one; your own saves never show. When nobody
maintains it: derived from the set and the last copy this device showed (in
the browser, per account), nothing to dismiss; a first look on a new device
shows nothing.

**The set's playlist (E42).** After *Naar Spotify* saves a set, the sheet
offers **Deel met de band** and **Delen**. Deel met de band puts the
playlist on the set: under the set's size line every member, linked to
Spotify or not, reads *Afspeellijst in Spotify · van Anna · bijgewerkt 22
dec* and opens it in Spotify with one tap (R3 in the car, R5 learning the
set: the group-app link to the set, then the row). Delen hands the playlist
name and its link to the OS share sheet, else the clipboard, else a line to
copy by hand; a werklijst offers Delen only (it is the member's own).
*Niet meer delen* takes it off the set. When nobody keeps it up: once the
set changes, the row says the playlist lags until the sharer updates it (the
sharer sees **Bijwerken in Spotify** there), derived from the set and the
tracks last sent, never a stored flag; when the sharer unlinks, the link
ends, the account goes, they leave the band or the admin switches Spotify
off, the row disappears with the sharer's playlist row.

**Volgorde aanpassen** is an explicit mode (`.arrange` on the page; an empty
set starts in it): the name field, the drag handles and
chevrons, the row's up/down and *Weghalen*, the add row with *Pauze* and *Vul
aan tot*. The bottom bar becomes **Klaar**, which returns to read mode.
*Liedje toevoegen*, *Pauze toevoegen* and *Naam wijzigen* enter the
mode at that field. Long press on a row keeps its menu in both modes. From
701 px nothing changes.

Shares measured by `test/e2e/setphone.mjs` on the demo band (before: U78's
audit, same fixture).

| | Before 390 / 360 | After 390 / 360 |
|---|---|---|
| Chrome rows above the order | 8 | 1 (the object header) |
| Order from its first row to the phone bar | 48% / 41% | 85% / 83% (77% / 74% above the Podium bar) |
| Rows of the order on the first screen | | 8 of 8 / 7 of 8 (with the break) |

| Journey | Before 390 | After 390 | 1440 |
|---|---|---|---|
| Open the set for Friday and start Podium (`lid-set-podium`) | Vandaag → Straks → Setlijst → Podium: 2 taps; Podium in the head row, gone once you scroll | same 2 taps; Podium always at the bottom | unchanged |
| What do we play, in which key (`lid-setkey`) | the order starts under the fields and the Meer row | the order starts under the header | unchanged |
| Move a song half a tone for this gig (`lid-setgigkey`) | the key, then +½: 2 taps | same | unchanged |
| Reorder the set | drag the handle: no extra taps, handles always shown | ⋯ → Volgorde aanpassen, drag, Klaar: 3 taps more | unchanged |
| Add a song | scroll to the add row, then the field | ⋯ → Liedje toevoegen: 2 taps, the field focused | unchanged |
| Afdrukken, Met andere band delen, Lesbrief | Meer → the action: 2 taps | ⋯ → the action: 2 taps | unchanged |
| Verwijderen | Meer → Verwijderen → Echt verwijderen?: 3 taps, in the first Meer row | ⋯ → Verwijderen → Verwijderen in a dialog: 3 taps, last in the sheet | unchanged |
| Gespeeld after the gig | 1 tap from the appointment, else Meer → Gespeeld | same | unchanged |

## 4ak. One way to play along: pitch, cents and parts (U98, 19 Dec 2026)

**The problem.** A song sounds different depending on where it was opened.
Transposing and correcting cents worked only in normal playback, the
correction stopped at 100 cents, and the pitch, cents and Sporen did not
come along into a setlist run or Podium. Akkoord has two playback engines
(the recording player and Meespelen) and each screen kept its own personal
key, speed and part choice. On stage the sheet showed gig + personal + stage
while the audio played gig + stage: what you read was not what you heard.

**Screens that already answer "in which key and mix does this play?"** No
new place is added; these are the ones to improve:
- the pitch chip and its dialog *Toonhoogte* (`playstate.ts`), on the take page,
  in Nu speelt and, folded, in the stage bar;
- Bekijken's −½ / +½ on the song page (my sheet key, `song_views.semis`);
- the setlist row's key (the gig key, per entry) and Podium's ±½ (stage);
- the Sporen chips and the speed picker of the take page and Meespelen.

### The four layers, one rule

| Layer | What | Who sets it | Kept |
|---|---|---|---|
| Recording | How this audio sounds against the sheet's base key at A = 440, in cents (−1200..1200) | uploader and helpers for the band; any member *Alleen voor mij* | server `recording_tuning` (revisioned); the member's own value on the device |
| Moment | The setlist entry's gig key, plus the temporary stage ± | the band (setlist), the reader (stage) | setlist; stage ± in memory |
| Member | My key for this song, my Sporen mix, my practice speed | the member | `song_views.semis`; mix and speed on the device |
| Device | The A reference of this device | the member | the device |

**Target key = moment if there is one, else member; the stage ± adds to
it. Pitch played = correction + 100 × target key + A reference.** Capo only
changes the shapes. A shift beyond ±7 semitones from stacked layers plays an
octave closer (the same key, fewer artefacts) unless the member asked for
that exact shift. YouTube and Spotify play outside Akkoord's audio: the
result says plainly that they cannot be shifted or split and offers the key
that is really heard. `web/src/music/playsettings.ts` (`resolvePlay`) is
the rule; its golden file pins the four journeys below.

**Provisional decisions (U98 D1–D4; the band leader may still change
them).** D1: ±12 halve tonen plus a fine control of ±50 cent, stored as one
total. D2: the band's correction is saved by the uploader and helpers, as
before; every other member gets *Alleen voor mij*. D3: on Podium and in a
setlist run the gig key replaces my own key for the sheet and the audio. D4:
my own key (Bekijken) also moves the audio on the song page (wired in U98c).

### J1 · Practising at home (Bram, lid, 2.2)

*Moment:* Tuesday evening at home, bass on his lap, phone on the stand;
both hands are busy once it plays. He sings "Zoutwater" a whole tone lower
than the band and wants the take, the sheet and his own practice mix to
agree.
The phone dock keeps *Toon en mix* beside the source. With the song open
and a take ready, Meespelen → play → the chip reaches the key controls
in three taps. With audio already active the chip takes one. The same
sheet opens on the take, in Nu speelt, in full screen, in a listening
queue and on Podium with either an open or folded player. Stage changes
are temporary. On an editable song, the half steps change the member's
view, preserving the capo. A provider with fixed pitch offers to match
the chart until the source closes.

- *With the rule (U98c–d):* Liedjes → song (1) → Meespelen (2); the chip
  reads **F (−1 jij) · Zonder gitaar, toetsen en de rest** from his saved
  key and mix, so playing again is 2 taps at 390 and at 1440. On YouTube the
  chip reads **F (−1 jij) · YouTube in G** with the plain note that YouTube
  cannot be shifted.
- *The note leads somewhere (E42):* when the source cannot slow down or
  shift (Spotify, YouTube, a player elsewhere), the sheet names the song's own
  recording under the note: the band's take (Referentie-take, Nieuwste take,
  Mijn favoriet), else its uploaded track (Origineel first), and **Speel …**
  switches the dock to it in one tap; the dock's Spotify speed note carries
  the same **Langzamer met …**. Without any recording of the song it says so
  and offers **Bestand kiezen** (a file from this device). Nothing to keep up:
  the choice is derived from the song's takes and tracks each time the sheet
  opens.

### Choosing a set before rehearsal

Each row on Setlijsten has a 24 px outline with duration, tempo, status and breaks, named in words. The list request includes timing for the referenced charts and pinned versions. A set tempo wins. Unknown tempos stay neutral. From 1100 px the empty pane previews the next dated set, including today. Its largest change skips breaks and unknown tempos. A block opens that occurrence in the set. Within the open set a block opens the song.

### J2 · The band runs the setlist in the studio (Noor, founder, 2.1)

*Moment:* rehearsal room, everyone holding an instrument, one tablet on the
keyboard running the set. Song 3 is a semitone down for this gig; the take
of song 5 is 30 cents flat.
- *Podium:* a set entry prepares its permitted source paused. A tap starts
  it with the chosen count-in; with Bladeren on, once it has played, each
  next song's source starts by itself with the count-in (§4aq, E34). A turn resets the clock and temporary shift,
  even for a repeated song. A break stops the old source. A remote turn
  in Samen leaves local playback alone.
- *Luisteren:* without opening the stage, the same player starts the first
  available band take. At the end it advances automatically. Next and
  previous prepare a paused take. Full screen keeps the queue, the ballot
  and notes of the selected performance. Linked videos require a separate tap.
- *Set run:* Setlijst → set (1) → Podium (2) → play (3);
  each song comes with its own result, e.g. **Eb (−½ optreden) · +30 ct ·
  Zonder drums**; the next song is one swipe and one play. 1440: the same
  taps, the chip opens a popover.

### J3 · A gig on Podium (Anna, multi-band musician, 2.7)

*Moment:* on stage, low light, one hand free between songs. Mostly live,
one song on a backing track.
- *With the rule:* Setlijst → set (1) → Podium (2). The chip shows only what
  differs from the sheet (**A (−1 optreden)**), nothing for songs in the
  written key, so the stage stays quiet. Podium's ±½ writes the stage layer;
  sheet, chip and backing track move together.

### J4 · An older take that is 30 cents flat (Vera, invaller, 2.3) · built in U98b

*Moment:* at home before her second gig with the band, sticks in hand,
playing along to a rehearsal take from two years ago that sounds a little
flat against her own band's recordings. She may not change the band's
recording.
- *Before:* only the uploader saw a cent control (±100); Vera had none.
- *Now (U98b):* the take page (from Opnames or *Nieuw om te horen*) → play
  (1) → the pitch chip (2) → *Stemming van de opname*: the fine slider ±50
  cent with −/+ buttons of 1 cent, or a semitone more or less (3) → **Alleen
  voor mij** (4). She hears each change at once. The chip then reads
  **+30 ct (alleen jij)**; the value stays on her device for that take,
  *Mijn correctie wissen* returns to the band's. The uploader or a helper
  gets **Opslaan voor de band** in the same place. A take a semitone and 30
  cents low is entered as +½ and +30 and kept as +130. 4 taps at 390 and at
  1440 (monthly budget ≤ 4); measured by `inv-take-flat` (covered by
  `pitch.mjs`).

### Build steps

U98a the rule (`playsettings.ts`, no UI) · U98b the range −1200..1200, the
semitone + fine control and *Alleen voor mij* in the existing dialog · U98c
one owner of the play state for both engines, gig removed from `pitch.ts`,
my key from `song_views.semis` · U98d one *Toon en mix* sheet from a chip on
every player · U98e one mix and one speed per member and song · U98f the
Podium run-through.

## 4al. A tab staff at one spot, and the hand-offs into Aanvullen (P42, 19 Dec 2026)

Domain 1, step 2 (Uitzoeken). Who: a lid who plays guitar or bass (PERSONAS
R2), working out a song from the band's take. Full rules in AANVULLEN.md
§7.4 and §7.5.

**A staff for a riff (`lid-aanvullen-tab`, rare).** The editor’s *+ Tab*
(B outside a text field) and *Tab hieronder* in the chart’s line and section
menus open the same card. The chosen line supplies its bars. *Uit de grepen*
prefills the band's grips, and *Klaar* writes one undoable change.
The assignment and player’s instrument supply the part and strings. A
non-string instrument such as alto sax gets a note grid. On a phone the
measures scroll horizontally while the number pad stays in reach.

Pasting in the song previews the conversion before autosave. Text between
systems stays outside the parts. Pasting in the card opens its text view.
Tap a staff in the editor for the full grid or a fret on the chart for a
one-note correction without entering editing mode.

In the editor, *Sporen* opens your own parts by default. Choose *Alles
open* or *Alles ingeklapt* for the whole song, or open a single part by
tapping its summary. *Bewerken* on a folded staff goes straight to the
card. *Tabs zonder partij labelen* proposes bass for four or five strings
and drums for drum rows. Other staves need a choice before *Overnemen*.
The undo history contains expanded song text, so folding cannot erase an
edit or become a change to the shared song.

The toolbar becomes a single *+*, *Gereedschap*, *Aanvullen* and *⋯* row
on a phone. The part menu, *Volgen* and help live under *⋯*. The bottom
dock appears only while a tool is active.

**Words or chords from elsewhere (`lid-aanvullen-import`, monthly).**
*Liedacties → Tekst importeren* opens Bewerken with the Aanvullen proposal,
its *Tekst erbij* card first and the list filtered to Tekst; Bronnen →
*Tekst of akkoorden zoeken…* opens it with both cards; Bronnen's chord
preview has *Per sectie nakijken* next to *In de tekst zetten*. The importer
(a file, audio, the whole text) is one tap from the words' card. A take that
is missing for *Uit de opname* gives *Naar Bronnen*, and Bronnen has *‹
Aanvullen* to come back. From the song page at 1440: Liedacties, Tekst
importeren: 2 taps to the card; 5 to a saved revision.
## 4am. Versieringen on a chord (J32, 20 Dec 2026; DESIGN §4)

**Decision (band leader, 20 Dec 2026).** A versiering is not a different
chord. The chord is written once, and its diagram carries one or two
versieringen as blue marks: "this is the chord, and you can play with it
this way". A song cannot be tabbed out completely, so the chord block is
where this lives. You hold the chord and add a note with a free finger,
hammer-on or pull-off; the chord name stays.

**Personas and moments.**
- *Guitarist working out the song at home* (Uitzoeken, step 2). Guitar on
  the lap, laptop or tablet on the desk, the recording playing. He hears a
  hammer-on over the Am and wants the band's sheet to say so. Both hands go
  back to the guitar between taps. In Bewerken a tap on the chord
  opens the list beside the diagram. In reading mode the first tap shows
  the chosen grip, its source and any blue marks. *Andere greep kiezen…*
  opens the full picker before any changes to the band's arrangement. The diagram in the panel and in the strip shows the mark at
  once; the toast says it is on for the band, with undo.
- *Bandmate reading on stage* (Spelen, step 5). Instrument on, no free
  hand, a glance at the sheet or Podium between lines. She never operates
  the list; she reads it: a hollow blue note with `h` or `p` on the chord's
  diagram, next to the chord's own black dots, readable without a legend,
  and in black and white on paper thanks to the letter. Podium's diagrams are small, so the letter is repeated under the diagram (`h B2`) at a readable size. One short legend
  line under the grips on paper and in the strip.

**Reading a chord.** A tap on a symbol or its strip diagram opens a
read-only card in the existing inspector. Use the song's assigned instrument
first. Show the grip for this section and its source for a guitarist, or the
chord name and available notes for a singer. For a named section,
*Alleen in deze sectie* opens the grip picker at that section. Only choosing
a grip changes the arrangement. A personal key and a set
remain read-only. Dragging a chord, bar or section on the sheet requires
Bewerken. A deliberate hold can still open the text at the marked spot.

**Existing screens checked.** The chord panel (tap a chord on the sheet or
in the strip) already answers "what is this chord and how do I grip it";
versieringen belong there, not in a new place. Grepen keeps its own
preview list for learning a grip (no song, nothing saved). The editor's
chord popover only shows the marks.

**How it is written elsewhere.** In tab a hammer-on and pull-off are `h`
and `p` between two frets on one string; chord-diagram books draw an
optional note as an open (hollow) circle (Ted Greene's diagrams, for
instance). Chord-sheet apps (OnSong, forScore, Ultimate Guitar) show the
diagram only and leave such notes to a tab; Akkoord combines the two
conventions on the one diagram the band already reads.

**What the list does.** Rows name the move, never a chord: `h · B-snaar,
fret 2` with the finger and interval underneath. At most two per chord;
with two on, the others are disabled and a tap says why. No action in this
list replaces the grip (the former *Als greep gebruiken* is gone from the
song panel): changing the grip is a different moment, served by the same
panel's Bibliotheek and *Zelf aanpassen*, and a different chord is a text
edit. Reach: `lid-versiering`, moment desk.

## 4an. "Bestaat niet, niet meer of niet voor jou" (K07, 20 Dec 2026)

**Who and when.** A lid taps an old link in the group chat: a setlist the
band deleted last month, a song link from her other band, a notice about a
rehearsal that moved, a typo in a shared address. She is on her phone,
between other things, and wants to know two things: is it gone, and where
do I go now.

**Before.** Every unknown path under `/b/{band}/` quietly showed Liedjes
with the wrong address above it. A deleted setlist showed the empty
Setlijsten page. A missing object announced itself six ways, some as a
toast that vanished, some inline: *Liedje niet gevonden.*, *Dit gesprek
bestaat niet (meer) of is niet voor jou.*, *Deze afspraak is niet
beschikbaar.* (and off to the planner), *Deze afspraak bestaat niet meer.*,
*Die sessie bestaat niet (meer), of je kunt hem niet zien.*, *Setlijst niet
gevonden.* Old links without a band reached the right band only for songs,
setlists and rehearsals.

**Now: one page** (`web/src/app/gone.ts`, words in `goneinfo.ts`).
- The title names what was asked: *Deze setlijst kun je niet openen*, or
  *Deze pagina bestaat niet* for an address Akkoord has no page for.
- One reason: *bestaat niet (meer), of je kunt hem niet zien*. Gone, never
  existed and not visible to you read exactly the same, because the server
  answers 404 for all three; the page never tells them apart, so a link
  never reveals that a private object (an unshared recording, another band's
  setlist) exists.
- The address stays in the bar and is repeated under *Gevraagd*.
- One way back, the list it belongs to: Liedjes, Setlijsten, the planner
  (appointments and rehearsals), Sessies, Opnames, Overleg; Vandaag for an
  unknown page. No tab lights up for an unknown page.
- An unknown address outside a band (`/bestaat-niet`) gets the same page:
  the server answers a browser's request for it with status 404 and the app,
  which draws the page. Signed out it shows too, without the Inloggen
  dialog over it, since there is nothing to sign in to; *Naar Vandaag* then
  asks to sign in.
- When the object is in another band of yours, the page asks the server
  (`GET /api/bands/resolve`, which answers only with a band where you may
  see it) and offers *Openen in {band}* above the list. Someone outside that
  band sees the plain page.
- Offline is not gone: a failed load without a connection keeps its own
  message, and the gone page shows only for 404, 403 and 410.
- Inside work in hand (linking a setlist to a recording in the editor) the
  same sentence is a toast, so the editor stays open. The rehearsal panel
  inside a session page uses the same words.
- Every route keeps the same answer (batch 68): a delete, a "seen" mark or a
  read of an id that is gone, never existed or is another band's gets 404,
  never a success that changed nothing. Deleting a song, setlist, collectie or
  leerlijst a bandmate removed a moment before is not a failure: the app takes
  the 404 as already gone, says it is removed and carries on.

- A song's Opnames page (`/opnames/liedje/N`, batch 68) is a song page too:
  for another band's song, a deleted one or a number that never was it draws
  this page (*Dit liedje kun je niet openen*, *Naar Liedjes*, *Openen in
  {band}* when the song is in another band of yours), never the Liedje panel
  with Werklijst, Toevoegen and Sporen, whose actions the server would refuse.

**Old links without a band.** `/liedjes/N`, `/opnames/liedje/N`, `/setlijsten/N`,
`/repetitie/N`, `/opnames/N`, `/opnames/sessie/N`, a session or album key
with its appointment, `/overleg/N`, `/overleg/ruimte/N`,
`/planner?event=N` and `/overleg/onderwerpen?onderwerp=N` open in the band
that has the object. For a recording, a publish batch, a conversation or a
space the server checks the same visibility as opening it. Anything else,
or an object in none of your bands, opens in the band this device used
last, and there the gone page says so.

**Taps** (from the link, `lid-gone`): the link opens the page (0), *Naar
Setlijsten* is 1 tap, at 390 and at 1440. The page is above the fold at
both widths.

## 4ao. Muziek maken: the band's loop as a line (U96, built 20 Dec 2026; on Band → Overzicht since 22 Dec 2026)

**Moved to Band → Overzicht (band leader's decision, 22 Dec 2026, P0-24).**
Where the band's songs stand is the band's state, not something that waits
for a member each day, so the tile left Vandaag. It sits on Band → Overzicht
(`/band`, `GET /api/band/overzicht` → `loop`) right under *Klaar voor
{dag}?*, full width at 390 and 1440, for lids and invallers, with the same
line, stations and *Jouw volgende stap* (picked from everything it knows;
nothing on the band page points at it twice). It shows the band of the page,
so it has no band switcher there. On Vandaag, what waits for the member keeps
its own widgets (Beslissen, Te doen, Leren voor, Oefen vandaag, Gemist), and a
newcomer without roles sees *Zo staat de band ervoor* again. The leerlijst no
longer carries *Jouw stap op het Spoor*. The statuses the line counts work
themselves out (DESIGN §4e). What follows describes the tile as it was built;
where it says Vandaag, read Band → Overzicht.

The song loop of domain 1 (Kiezen, Uitzoeken, Instuderen, Klaar, Spelen,
Terugluisteren) as one tile on Vandaag, so that a member sees where the
band's songs are and what the loop asks of them, and goes there in one tap.
Picked from three mock-ups (a ring, a line, a board): the line (*Spoor*).

**Who and when.** A lid, an invaller or a new member opening Akkoord (the
natural trigger, Vandaag is the start page): on the sofa or on the way,
phone in one hand, no instrument yet, a glance of a few seconds. Nothing on
the tile needs both hands or more than one tap.

**What already answers it.** Leren voor (the leerlijst), Beslissen (votes),
Oefen vandaag (the werklijst), Straks (when and where), Gemist
(new recordings), Begin hier (a newcomer's first steps). The loop does not
repeat them: its call-out skips what a widget on the page already shows, and
it points to their homes. It adds what none of them shows: the band's songs
per step and the member's place in the loop.

**The tile** (`loop`, *Muziek maken*, base 4, full width at both widths,
hideable). One tile, never two stacked: a member of more bands with
activity gets a band switcher in its header, the tab's band first, and the
same tile shows that band's line. A band without songs shows the ghost line
only when it is the person's only band or one they founded in the last 30
days; otherwise it is left out (band leader's decision, 20 Dec 2026). The
loop replaces Gemist's *Zo staat de band ervoor*: one place per question.
- **The line.** Six stations on a line (1440: across; 390: down). Above each
  station up to two of the band's songs as chips with their status colour
  (more as *+N*), yours first and ringed; at Spelen the next gig's set with
  the band's readiness bar (*10 van 12 klaar · 4 ja, 1 open*); at
  Terugluisteren a small wave and the newest recording. Under each station
  its count and one line in the member's own terms (*Papieren vliegers:
  gitaar nog open*, *Zoutwater: jij nog niet, staat vr 25 dec op de set*).
  A dashed line returns from Terugluisteren to Oefenen: *takes gaan terug
  naar Oefenen*.
- **Jouw volgende stap** on top, with a button. Chosen on the server, per
  member and part: first the undated actions that wait for you, in loop
  order (a vote on a proposal, a song where your instrument's part is still
  open, a take of a song you learn or have not ticked for the set), then the
  rest in loop order (a song on your leerlijst, the set of the next gig you
  have not opened, a set song you have not ticked, your werklijst, a new
  recording). An item whose own widget is on the page is skipped (one
  pointer, never twice); its station still says *Jij:*. An invaller is
  never asked to vote or pick a part.
- **An invaller's Oefenen is her leerlijst** (J44, platform default, 20 Dec
  2026). Her Oefenen station and the leerlijst tile are one thing: while her
  step (the first station with something of hers) is Oefenen, Vandaag shows
  one tile, the leerlijst, with *Jouw stap op het Spoor: Oefenen* above its
  question, and no Muziek maken tile for that band beside it. Once all is
  learned her step moves on and the line comes back. Measured by
  `inv-loop-next`.
- **Urgency.** *Wacht op je* while the call-out is an undated action for
  you, else *Rustig*; never Nu or Binnenkort (dated things have their own
  widgets). While the call-out waits the tile counts as yours (§4af, *What
  waits for you comes first*): it goes above Straks that only informs,
  chat and the quiet tiles, so the next step is in view without scrolling
  at 390 and 1440. A newcomer's line (it explains how the band works) comes
  right under Begin hier: that is their week.
- **Every station, count, song and the button is one tap to its home:**
  Kiezen → Overleg · Onderwerpen; Uitzoeken → Liedjes filtered on
  Uitzoeken (`/liedjes?status=uitzoeken`); Instuderen → Oefenen (an invaller:
  her leerlijst); Klaar → Liedjes filtered on Klaar; Spelen → the set;
  Terugluisteren → the latest session recording; a song → the song; a
  proposal → its thread; a take → the recording.
- **Motion.** The waiting station breathes (3.2 s); once every 14 s one song
  travels from Oefenen to Klaar; chips fade in once. Decoration only: off
  with reduced motion and with the page's motion switch.
- **Data.** Titles, statuses and counts through the band's own routes
  (songs, song roles, leerlijst, practice, readiness, unread recordings);
  never song text.

**Personas and journeys** (taps from opening Akkoord, the same at 390 and 1440).

| Persona | Moment | What the tile says | Taps |
|---|---|---|---|
| Bram, lid, guitar | opens Akkoord in the morning | Six stations; *Jouw volgende stap: Stem over 2 voorstellen*, or with Beslissen on the page already, *Kies je partij in Papieren vliegers* (guitar open) | 1 (the button) to the vote or the song (`lid-loop-next`) |
| Noor, lid, drums | the evening before the gig | She voted already; *Loop de set van vr 25 dec door*; with the drum part open in a song, that song first (what she sees first follows her part) | 1 to the setlist |
| Vera, invaller, keys | between two rehearsals | Three stations: Oefenen (her leerlijst, *3 van 5 geleerd*), Spelen (the gig she is in), Terugluisteren; Leren voor holds the leerlijst, so *Hoor hoe Zoutwater klonk* (a take of a song on it) | 1 to the take; 1 to her leerlijst (`inv-loop-next`) |
| Sam, new lid (Begin hier shows) | his first week | No call-out (Begin hier owns the first steps): each step in one line and *24 liedjes, 14 klaar om te spelen* | 1 to Liedjes (`new-loop`) |
| Lotte, founder of a new band | the band has no songs yet | The ghost line: dashed stations, each step's line, no counts; *Elk liedje begint bij Kiezen. Begin hier zet de eerste stap.* Rustig, below Begin hier | 1 to each step's home |

Not shown for aanhang, someone without a band or an oud-lid.

**Open.** The mock-up's drummer hint *tempo changed since you looked* needs
tempo data the server does not keep; the hint is left out.

## 4ap. One list, one tick: the Leerlijst is a group of the werklijst (K29, 20 Dec 2026)

**One word (M54, A2 COH-3, 25 Dec 2026).** The app now says *Werklijst* only:
what someone gives you is the group "Voor optreden {dag} · van {naam}" in it,
the song verb is *Op de werklijst van…* with *Mij (mijn eigen werklijst)*
first, the teacher's list in a lesbrief is its *Werklijst*, and a list is
given from the gig's set block (*Werklijst uit deze set*, with *Partijen van*
a former member when there is one), no longer from Band → Leden, which only
lists *Gegeven werklijsten*. "Leerlijst" below is the historical name of that
group; code and API keep `leerlijst`.

**Moment.** Vera (invaller) and Bram (lid) sit at home with the instrument
on their lap, the phone or laptop beside them, the evening before a
rehearsal or days before a gig, and ask "wat moet ik nog oefenen?". Their
hands are on the instrument; they look, play a song, and tick it off
between songs. There is one answer.

**Before.** Five places answered it and "done" lived in two stores: the
werklijst (`work_items.done_at`), the Leerlijst card on Oefenen, the
Leerlijst in Band → Leden with its own tick boxes, the gig ring with its own
*Klaar* buttons (which silently made a done werklijst item), and on Vandaag
both the *Leren voor* tile (with tick boxes) and the *Oefenen* tile. A
Leerlijst tick was `learn_items.done_at`.

**Now** (band leader's decision, 20 Dec 2026: *Eén lijst, leerlijst als
groep*):
- **One list** on Oefenen → Werklijst. The songs the band gave the member
  are its first group, headed "Voor za 26 dec · van Sanne" (or "Van de
  band" without a gig), with the reference take, the predecessor's part
  and the trainer on each row, the count "1 van 3 afgevinkt" and *De band
  laten zien hoe ver ik ben*. Below, under *Mijn werklijst*, the member's
  own items and the search field to add one. *Afgevinkt (n)* holds every ticked
  item of both groups.
- **Oefenmaten** below the gig rings shows the member's own *Klaar* log
  for the selected part. Each week starts on Monday. A beat is a local day,
  a note opens the entries for that date and *Alle dagen* clears the filter.
  Repeated ticks stack up to three heads. A rest leaves the day open.
  Today’s playhead starts or resumes the existing session. The fermata
  opens the first gig ring. It appears next to the heading if that gig is
  today or falls after Sunday. Three weeks fit a phone and five a desktop,
  with whole bars wrapping when the buttons need more room. The graphic
  has a spoken summary and the same privacy boundary as the list.
- **One tick, stored once.** A Leerlijst song is a `work_items` row with
  `learn_list` set (migration 0132 moved every learn item over with its
  tick and dropped `learn_items`). A tick anywhere (Oefenen, the gig ring)
  writes that row through `PATCH /api/practice/work/{id}`. The band's songs keep
  the band's order and cannot be removed by the member (409); they are
  ticked off, and the band takes them away.
- **The gig ring counts the same rows.** *Afvinken* in the ring ticks the
  song's row; a song not on the list yet gets a ticked row for the whole
  song, and a toast says it is under *Klaar*.
- **The other places only count or link.** Band → Leden shows "n van m
  afgevinkt" and *Naar mijn werklijst*; Vandaag shows one tile, *Leren voor
  {gig}*, with what is left, "ook n eigen oefeningen" and a link (no tick
  boxes, no second *Oefenen* tile while a Leerlijst is open); the planner's
  gig sheet keeps "Leren voor dit optreden · n te gaan"; the Oefenen tab's
  badge counts the open songs for anyone with a Leerlijst, not only an
  invaller.
- **From a specific rehearsal or gig.** *Oefenen* on the date and its linked
  set opens `/oefenen?voor=setlist:N&event=M`. The top of Werklijst shows
  that date's set in order. Each appearance keeps its number, tempo and
  arrangement. My parts include confirmed assignments, including usual
  parts. Offers and availability are separate. Filtering by instrument
  or part selects the corresponding practice mix. *Hele set* includes
  unassigned songs. Back returns to the same date, filter and row when
  the set revision still matches. No task, tick or reminder is created.
  Private and assigned practice remain below. *Grepen oefenen* opens the
  trainer. An inaccessible or changed set never selects another date.
- **Without an explicit date.** A link to a set for practice
  leads to that gig's part of Oefenen (`/oefenen?voor=setlist:N`): the
  setlist's *Oefenen*, the session page's *Setlijst oefenen*, the gig
  sheet's *Leren voor dit optreden* and Vandaag's tile. When the member's
  Leerlijst is for that gig or holds its songs, it opens on the band's
  group; otherwise on that gig's ring, opened, with its songs and their
  state. Both carry *Grepen oefenen* (the trainer on the gig's set, with its
  transpose and capo), so the trainer is one tap further. *Start sessie*
  sits beside the first ring and the trainer's *Volgende optreden* bron is
  the trainer itself: both are tools reached from there, not separate
  entries. A setlist with no upcoming gig has no group; its *Oefenen* opens
  the trainer on it, as before.
- **Remaking and removing.** A remade list keeps its sharing and every
  song that stays, with its tick. Removing a list drops its open songs; what
  was ticked stays under *Klaar*.

**Journey and taps** (UX §4ae; daily, budget 2):

| From | 390 | 1440 |
|---|---|---|
| Vandaag → *Leren voor* tile → Oefenen, the band's group | 1 tap to see, 2 to tick | 1 to see, 2 to tick |
| The Oefenen tab | 1 to see, 2 to tick | 1 to see, 2 to tick |
| The bell (songs put on my leerlijst) | 2 to see, 3 to tick | 2 to see, 3 to tick |
| The gig sheet → *Leren voor dit optreden* | 2 to see (from the event) | 2 to see |
| The setlist → *Oefenen* | 1 to the gig's group or ring (phone: ⋯ then Oefenen, 2), +1 to the trainer | 1, +1 to the trainer |

Bram without a Leerlijst sees his werklijst as before. Checked by
`test/e2e/leren.mjs`, `lineup.mjs`, `practice.mjs`, `tiers.mjs` and the
reach journeys `inv-learn`, `inv-tick`, `inv-one-list`, `inv-drill`.
## 4aq. Samen on Podium: chunks for every screen (P54, built 20 Dec 2026)

**Moment.** Noor leads a song she brought in, from a laptop or tablet on a
stand, guitar in hand, with a pedal (or the arrow keys). Bram follows on a
phone in portrait on a mic stand; Sanne on a tablet in landscape. Nobody has a
hand free mid-song. Before, each screen turned its own pages, so a phone fell
behind or a tablet jumped away from what the band played.

**Decisions (band leader, 20 Dec 2026).** Only whoever leads the song turns
for everyone; everyone else may look ahead on their own screen. Every input
turns (pedal, key, tap, swipe). Leading has no rules: the existing lease with
Overnemen stays. The drummer reads the same sheet with lyrics. Turning twice
on a phone is fine: what counts is that it is predictable. Podium turns pages
by default on every screen; Scroll stays an option (Indeling).

**The chunk.** The leader's client cuts the song (`web/src/song/chunks.ts`,
pure) into chunks: runs of whole lines that fit every joined screen as one page
with their head, laid out by the same `stageFit` as the solo Podium (1 to 3
columns, its floor of 17 px at scale 1), from each device's reported size
(`screen` on the follow refresh: width, height, character width, pixel ratio;
the server keeps it only while that member follows, and sends the list only to
the leader). A chunk is as long as the smallest screen allows; it is cut back to
a section boundary only when one falls in its last 15%, else between lines with
at least two lines on each side. The breaks travel in the cue
(`chunks: "0-7,8-15,…"`, `chunk: n`), so every client cuts the same.

**Each device's screens (J45, 20 Dec 2026).** A device does not put chunks in
narrow columns side by side. It groups consecutive chunks into its own screens
(`screens`): one solo-style page each, as many chunks as fit at about the text
size its solo Podium picks for the song (90%), stepping down to the floor only
as far as needed to turn no more often than alone. So a tablet turns as often as
alone (a two-page song: once, with or without a phone in the session) at the
same layout and size, and a phone shows one chunk a page, at most about twice its
own pages. The shared position stays a chunk index; one turn moves one screen of
the device that turns, and every follower shows its screen with the leader's
first chunk. A phone following a tablet turns its own screens in between; the
leader's next turn brings it to the same lines.

**What each person sees.**
- The leader: their own screens as alone, a thin dashed line where each next
  chunk starts (where a phone turns), and in the stage bar "1/2 · maat: Bram
  (telefoon)": this device's screen and which screen sets the chunk size. A turn
  (pedal, key, tap on the side, swipe) moves one of the leader's screens; every
  device follows to the same lines.
- *Samen in beeld* is one outline on the leader's sheet around the lines
  visible on every following screen. Short dashed marks in the margin show
  lines someone cannot see. A wrapped line or chord/lyric pair must fit in
  full. *Geen overlap* means the players are reading different parts of the
  song. While a report for this cue is missing the frame waits. Reading
  ahead locally, returning with *Naar nu*, turning and scrolling within a
  late screen's chunk all update the frame without a tap by the leader.
  The same reports cover ordinary song sheets during a session.
- A pen or marker stroke appears on other readers' screens while the tip
  is down, anchored to the same song line and section occurrence. The
  temporary preview respects hidden layers, never prints and expires if
  the sender disconnects. Lifting the pen saves one ordinary stroke.
  *Aanwijzen* still fades without saving. None of these moves a reader.
- The leader can tap *Kijk hier* after drawing or pointing. The server
  verifies the leader's tab and the current session cue. Active followers
  find the marked line in their own layout and see it highlighted briefly.
  Paused readers and people editing or drawing keep their place. There
  is no delayed jump when they resume.
- A follower: their own screens of the same chunks; on a large screen the
  leader's chunk reads "nu" when it is not the first. A turn of their own reads
  on or back and keeps Volgt. Reading ahead holds (E30, 22 Dec 2026): while
  the leader's turns, forward or back, stay behind the reader's page, that
  page stays put; the leader reaching or passing it brings the two together
  again without a tap. Looking back, the leader's next turn brings them back.
  *Naar nu* (one tap) returns at any time.
- A dropped connection pauses following (*Weer volgen*) but keeps the song's
  shared breaks and the page on screen: nothing reflows while offline or on
  reconnecting, and *Weer volgen* starts from the leader's chunk in the same
  breaks. While paused, a turn past the last page goes to the set's next song
  as alone. When the session stops, Podium returns to its own pages.
- Samen menu (leader): *Overlapregel aan/uit* repeats the last line of a chunk
  at the top of the next; *Stukken opnieuw indelen* appears when a screen that
  joined mid-song does not fit the breaks.

**No tap per song.** Bladeren is chosen once for the Podium session: it
pauses on a break and carries on in every next song of the set until switched
off. Leading, the pedal on the last
chunk of a song goes to the next song for everyone; Bladeren while leading
turns the band's chunks. Starting or taking over Samen while Podium is open
switches it to chunks at once.

**Bladeren follows the song (K76).** Where it lives: Podium's toolbar
(*Bladeren*, under ⋯ on a phone, also P and the pedal's *Automatisch bladeren
aan/uit*). The moment: a singer-guitarist with a tablet on a stand, both hands
on the guitar, playing through a set; the sheet must keep up without a press.
A clock runs through the song's section plan (`web/src/song/autoscroll.ts`,
pure, independent of the clock source so a hands-free leader cue can reuse
it): a section's start time in its header (`[Refrein @1:02]`) wins; else its
bars at the song's tempo (or the set's tempo for this song) when the sheet
shows them (bar marks, chords on chord lines, tab staff bars, `x2` in the
header comment, an empty repeat header takes the length of the section it
repeats); sections whose bars cannot be read share what is left of `Duur:`;
without tempo, stamps or Duur, 3:30 is spread over the sections as before.
Starting says what it follows ("volgt maten × tempo (96 bpm)"). The section
that plays gets a quiet accent bar beside it. Pages turn to the page of the
section about to play (1.5 s ahead); in Scrollen the sheet glides along with
it; leading in Samen it turns the band's chunk, and followers move as with a
turn by hand (the cue carries the section that plays). At the end of a song
in a set the next song comes up and starts by itself after 8 s (a toast
counts it in); the pedal starts it at once. **The set's audio comes along
(E34).** Once a recording or embed has played on Podium in this run (alone,
or on the device that leads Samen; followers read along and play nothing
unless they play along themselves) and was not paused by hand, its own end counts as the end of the song, and when the
next song starts its prepared source starts too, with the chosen count-in
(the toast says "de muziek telt af"); the sheet's clock starts with the
music, which then leads it. A source still loading may join within 3 s;
after that, or with no recording or link at all, the stage says so in one
line and the sheet goes on by its own clock, never waiting for the audio
(the source stays paused for a tap). Nothing is kept: a pause by hand,
leaving Podium or following in Samen ends it, so a stale state never starts
music unasked. Zero taps between songs after the first play (reach
`lid-set-door`, `tempo.mjs`). Pressing is a correction, never a
requirement: while Bladeren runs, a turn (pedal, arrow, tap on the side) is
one section forward or back and re-anchors the clock; a press that shows the
clock was slow or fast moves its speed halfway towards the player's (not in
stamped stretches). The pedal can also be mapped to *Volgende sectie* /
*Vorige sectie*. A swiped page re-anchors to that page's first section; −/+
still set the song's speed. Playing along with a take or embed takes over
(its own clock).

**Joining or rotating mid-song.** The breaks freeze once the song starts:
the first turn, Bladeren starting, or the leader opening the song in a running
session, whichever comes first. Only when Samen starts on a song that is
already open do the screens that join before that count. After it a device
that joins or rotates fits the existing chunks (smaller text down to the
floor, then it scrolls inside the chunk) and nobody else's breaks move;
*Stukken opnieuw indelen* cuts again for everyone. The next song recomputes.

**Ink, notes and grips in chunks.** Ink drawn on the sheet shows on the chunks
at the same lines (a chunk keeps the whole section's name, occurrence and line
keys), and drawing on a chunk lands on the song as on the sheet. The song's
notes lead the first chunk. Grips placed by the sections draw over their
section in the chunk, one diagram size on every screen.

**The head.** A chunk's head is part of what must fit: the title and facts
(key, capo, tempo) above chunk 1 only, and the grip strip of the chords in
that chunk above every chunk ("the strip follows the chunk": a guitarist
glancing mid-song sees the grips of the lines in front of them). The same head
rule (`planHead`, `web/src/song/strip.ts`) sets out the sheet's head on the
normal sheet and solo Podium: on a page 640 px wide or more, title and facts in
the left third and the strip in the right two thirds on one row; with too many
chords the diagrams shrink to 85%, then 70% (never under 30 px), then wrap to
two rows; narrower, the strip goes under the title, at most two rows before it
shrinks. Paper keeps its full-width strip.

**Taps.** At 390 and at 1440: the leader 1 press per chunk (0 to 5 a song with
a phone joined), followers 0; looking ahead 1, back 1; taking over 2 (Samen,
Overnemen).

## 4ar. De afspraakpagina: one page per rehearsal or gig (K47 step 1, built 20 Dec 2026)

**Decision (band leader, 20 Dec 2026).** Every rehearsal and gig becomes one
page with one line-up, from which availability, who plays, gear, the stage
plot, money and the wrap-up follow (concept A, the whole page). Step 1 is the
page itself: `/afspraak/{id}` (in the band's route form,
`/b/<slug>/afspraak/{id}`), in three phases, showing what exists today. No
data model change: everything reads the existing endpoints. The line-up per
date, the gig's gear and plot, money and one wrap-up are steps 2 to 9 of the
design.

**Who and when.**
- **Jules, lid (bass), on the bus.** One hand on the phone, the other on a bag
  or a rail. A notice says "Repetitie do 12 mrt" or Vandaag shows it under
  *Straks*. He wants in one look: what, when, where, am I coming, who comes,
  what we play. One tap answers. (`lid-date-page`, moment *glance*.)
- **Sanne, leider, at the desk on Sunday evening.** Both hands, a laptop. She
  prepares Thursday: the programme, what we need from the room, the set; for
  a gig the Draaiboek's times. (`leider-date-prep`, moment *desk*.)
- **On the day.** Before a gig, in the van: the Draaiboek with one look, no
  taps (load-in, soundcheck, address, contact). During the rehearsal: *Nu
  bezig* and *Opnemen*. On stage nobody taps: playing happens in Podium
  (*Set op het podium* from the Draaiboek).
- **Afterwards.** At home: the takes of the evening, Afronden, the thread.

**Screens that answered this before, and what happened to them.**

| Question | Before | Now |
|---|---|---|
| Kom je? and who comes | The Planner's day sheet | The same day sheet parts on the page (`planner.ts` `mountKom`: `komHtml`, `slotStrip`, `whoHtml`, *Invaller zoeken*, and `setAnswer`); the day sheet keeps them for the month view |
| Programme (rehearsal agenda), *Wat we nodig hebben* | Only under Opnames: `/opnames/sessie/…?deel=plan`, via *Sessie openen* or *Repetitie voorbereiden* | On the page (the same live agenda panel, moved between the two); the session plan stays until step 5 and links to the page |
| Draaiboek | A dialog behind ⋯ → Draaiboek | Inline on a gig's page (`draaiboek.ts` `mountDraaiboek`), with *Tijden invullen* (W22), Afdrukken and *Set op het podium*; the dialog stays in the Planner |
| Setlist | A link on the day sheet | Its songs on the page, with *Setlijst openen*, *Oefenen*, *Andere setlijst* (W22; without a set *Setlijst kiezen of maken*) and, for a gig, the Bezetting |
| Takes of the evening | The session's Opnames part | Listed on the page (`dayRecordings`), with *Alle opnames van de avond* |
| Afronden | The session's checklist | The same checklist under Erna, with *Gespeeld en kosten* (still done in the session until step 4) |
| The evening's thread | ⋯ → Overleg in a side panel | Inline at the bottom of every phase (`overleg.ts` `eventTopics`) |

Gone: *Sessie openen* on the day sheet (now *Afspraak openen*) and Vandaag's
*Repetitie voorbereiden* (the Straks tile opens the page, which holds the
programme).

**The page writes what it shows (W22, A1 proposal 2A, 24 Dec 2026).** For
Sanne, the setlist maker and planner, every write for the date used to bounce
to the Planner's day sheet: linking the set took 5 to 6 taps and a context
switch, and the Draaiboek's empty state pointed to the page she was on. Whoever
may manage the date (a lid of a band that is not read-only) now writes in the
block that shows it:
- *Setlijst* block: *Setlijst kiezen of maken* (with a set: *Andere
  setlijst*) opens a sheet of the band's sets; a pick is linked and shown in
  place, *Nieuwe setlijst* makes a set named after the date, links it and
  opens it to add songs (its back returns to the date).
- *Draaiboek* block: *Tijden invullen* (*Draaiboek aanpassen* once filled)
  opens the Planner form's own draaiboek fields in a sheet and saves only the
  details at the event's revision; the empty state reads *Nog geen tijden.*
- *Kom je?* block: the day sheet's wait line (*n heeft nog niet geantwoord*,
  *Herinner*) and its fill-in on a bandmate's face (*via*, §4ay), the same
  menu and call as on the day sheet.
Status (Bevestigen, Schrappen), moving the date, *Bewerken* and
*Verwijderen* stay in the Planner's day sheet; the page links there (*In de
Agenda*, on a phone in ⋯). Opened from a notice or a group link with no app
page behind it, Back lands in Komend (a past date: Geweest), not the month.

**Entries.** The day sheet's *Afspraak openen* and the event's permalink;
Vandaag's *Straks* and the day ribbon (`commitmentPath`), also Ik → Mijn agenda; a
notice about a gig's set, who plays or a shared evening (a moved date and a
*Herinner* land on Kom je? in the day sheet instead, A1 2C); a thread's
"Repetitie do 12 dec" anchor. Aanhang opening a page link lands in the band's
Agenda. `/repetitie/{id}` keeps opening the session plan until step 5.

**The phases.** Chosen by the date (before the day *Vóór*, on the day *De
dag*, after it *Erna*), switchable at any time, kept in `?fase=`.

| Phase | Rehearsal | Gig |
|---|---|---|
| Vóór | Kom je? · Programma · Wat we nodig hebben · Setlijst · Overleg | Kom je? · Setlijst (with Bezetting) · Draaiboek · Wat we nodig hebben · Overleg |
| De dag | Programma (Nu bezig) · Setlijst (W33) · Opnemen · Kom je? · Opnames · Overleg | Draaiboek (with the set and its times) · Opnemen · Kom je? · Wat we nodig hebben · Opnames · Overleg |
| Erna | Opnames · Afronden · Programma (summary, Doorschuiven) · Overleg | Opnames · Afronden · Overleg |

A cancelled appointment says *gaat niet door* and keeps only its takes and
thread.

**At 1440.** The page header (kind, state, place, date, *In de Planner*),
the phase switch, then two columns: the wide one for the agenda, the
Draaiboek and the takes; the narrow one for Kom je?, the set, what we need,
Opnemen, Afronden and the thread. Kom je? is top right, above the fold.

**At 390.** The object header (§4aj: back to the Planner day, *Repetitie · do
12 mrt*, ⋯ with In de Planner, Opname toevoegen, Overleg), the phase switch
(44 px), then the blocks in one column in the phase's order: Kom je? first
before the day, the Draaiboek first on a gig's day.

**Journeys** (taps from the natural trigger, act included):

| Journey | Before 390 | After 390 | After 1440 |
|---|---|---|---|
| Notice → answer Kom je? (`lid-date-page`) | notice → day sheet → Kan: 2 | notice → page → Kan: 2 | same 2 |
| Vandaag → see who comes to the next rehearsal | Straks → day sheet: 1 | Straks → page: 1 | same |
| Prepare the rehearsal's programme (`leider-date-prep`) | Straks → Repetitie voorbereiden (session plan): 2; or Planner → day → Sessie openen: 3 | Straks → page, the agenda's field: 1 | same 1 |
| On a gig's day: load-in time and address | Planner → day → ⋯ → Draaiboek: 4 | Straks → page (opens on De dag, Draaiboek first): 1 | same |
| After a rehearsal: the takes and what is left | Planner → day → Sessie openen → Opnames: 4 | Straks/Gemist → page (opens on Erna): 1 | same |

Measured by `test/e2e/afspraak.mjs` (both widths) and the reach journeys
`lid-date-page` and `leider-date-prep`.

**Still open (steps 3 to 9 of K47).** Step 2, the line-up per date, is built
(§4as). Still to come: the invaller invited for one date (end date, leerlijst
from the set, the per-song Bezetting inheriting the date), money that follows
who played, the rehearsal's parts leaving Opnames (redirecting
`/opnames/sessie?deel=plan` and `/repetitie/{id}`), gear and plot per gig with
one *Link voor buiten*, one Afronden, *Nog eens hier* and the clean-up.

**Rehearsal letters.** On a gig's page just below the phase tabs, the
Draaiboek's load-in, soundcheck, doors, set and curfew are A–E. Only entered
times appear. A tap focuses the corresponding time in the day sheet, even
from Erna. The music between the start and the curfew opens the setlist.
Vóór shows days remaining, De dag marks the next cue and current position,
Erna shows a wave on a song with an accessible take. No controls are added
to a rehearsal without a running order.

## 4as. De bezetting: one answer to "who plays?" (K47 step 2, built 20 Dec 2026)

**Why.** Before, Akkoord gave several answers to "who plays on Saturday?": the
planner's role slots came from the band-wide *Vereist* roles, *Compleet*
without them meant "every lid can", an invaller's "kan" counted or not
depending on the screen, and a date could never leave a part out (an acoustic
set without drums never turned green). Step 2 gives one line-up that all of
them read.

**Who and when.**
- **Noor, leider, at the desk.** Sets once who normally plays what (Band →
  Leden → *Wie speelt wat*, or the planner's *Rollen en beschikbaarheid*). For one
  gig she changes it: drums out for the acoustic set, Vera on bass because
  Bram is away. (`leider-date-lineup`, moment *desk*.)
- **Jules, lid, on the bus.** Opens Saturday's page and sees per part who
  plays, without a tap more. (`lid-wie-speelt`, moment *glance*.)
- **Vera, invaller.** Put on bass for that one date, the date waits for her
  answer; on other dates it does not. Her "kan" on the page makes the part
  played.

**Who plays what.** At the top of Band → Leden, each person has one row.
The next four dates each show a short verdict. *Wacht op 2* counts people
who have yet to confirm. A known gap says *Mist bas*. The date opens the
appointment (`leider-score`). A person's name opens their member card.

**The rule.**
- The standing line-up and each person's usual profile roles stay in sync.
  The first role is the main one unless somebody chooses another. A lid may
  change another player's usual parts. The affected player gets a notice.
  *Kan ook* skills stay available without creating required parts.
- A player chooses *Zang (eigen partij)* or *Backing (zingt mee)* explicitly.
  Only the former needs cover. Migration 0194 restores backing parts for legacy
  second voices on the band and event line-ups. A song-specific choice
  changes only that song. The song's own Bezetting still takes precedence.
- Every rehearsal and gig **follows it**, until someone who may manage the
  event gives that date **its own copy** (*Bezetting aanpassen* on the role
  slots, on the day sheet and on the afspraak page): a part left out, another
  player, an invaller of the band. *Terug naar de vaste bezetting* drops the
  copy; saving a copy equal to the standing line-up drops it too.
- Answers are read, never copied: a part whose player said **kan niet** is
  **open** at once. Someone else of the band who plays it and said *kan*
  **takes it over**; a substitute found through *Invaller zoeken* **fills**
  it. No answer yet: *wacht*; misschien counts as half.
- **Compleet**: every part of that date is played. The date **waits for**
  every lid and the invallers its line-up names; an invaller nobody put in
  the line-up is not waited for, and her "kan" still counts.
- *Klaar voor* (Band → Overzicht, Vandaag's Straks) reads the same line-up:
  *Bezetting: compleet* or *mist bas*.

**Where.**

| Screen | What reads the line-up |
|---|---|
| Planner grid | the green cell (Compleet) |
| Day sheet, afspraak page | the role slots (one per person with their roles and *Invaller zoeken* when needed), *Kom je?*'s line "elke partij gespeeld" / "mist: …", *Bezetting aanpassen* |
| Planner → Filter → *Gedekt* (G24) | a role counts as covered when anyone who plays it can (every role a member plays, not only the usual one) |
| Band → Leden → Wie speelt wat | the players and their parts, *Bezetting aanpassen* (lid) |
| Band → Overzicht, Vandaag | *Klaar voor*'s *Bezetting* line |

**Journeys (taps from the natural start).**

| Journey | Before | Now, 390 | Now, 1440 |
|---|---|---|---|
| Who plays on the next date (`lid-wie-speelt`) | Planner → day → role slots, only with Vereist set: 2 | Straks → page: 1 | 1 |
| One date without drums (`leider-date-lineup`) | not possible | Straks → page → Bezetting aanpassen: 2, then switch a player off, choose omission and save | same |
| Vera on bass for one date | not possible (only a song-by-song Bezetting) | page → Bezetting aanpassen → bas: Vera → Opslaan: 4 | same |
| The band's usual line-up | Planner → Rollen en beschikbaarheid → Vereist chips, plus each member's profile | Band → Leden → Bezetting aanpassen: 2 | same |

Measured by `test/e2e/bezetting.mjs` (both widths) and the reach journeys
`lid-wie-speelt` and `leider-date-lineup`.

**Sporen kiezen (J49, built 20 Dec 2026).** A part's role is not free
text: the band already knows its roles.

*Persona and moment.* Noor, leider, at the desk with a coffee, setting the band
up once: four members, two of whom also sing. Later Jules, lid, on the bus,
checks who plays bass on Saturday: that is the afspraak page's role slots (one
tap from Straks), unchanged; only the names there are now the band's own words
(*bas*, not *Bassist* on one date and *basgitaar* on another).

*Where roles come from.* One vocabulary per band (`store/rolevocab.go`, sent as
`role_vocab` with the planner):
1. **Wat jullie spelen**: the members' roles (Ik → Instellingen → Rollen, Vast
   and Soms), most usual players first, then the usual band order;
2. **Uit de bezetting van liedjes**: the instruments of the songs' Bezetting;
3. **Eerder toegevoegd**: roles added to a line-up with *Andere rol…*;
4. **Gangbaar**: zang, gitaar, bas, drums, toetsen.
Words are normalised (lower case, synonyms: *Zanger* → zang, *Bassist* and
*basgitaar* → bas, *Drummer* → drums); the same list runs in
`lineuppure.ts`.

*The dialog.* In Band → Leden choose *Bezetting aanpassen*, then *+ rol*
on a person's row. The band's vocabulary comes first, with the instrument
picker and a custom entry below it. A chip opens *Hoofdrol maken* and removal.
On the phone, a lid can switch off a musician for one evening and review
cover per role. One *Voorstel overnemen* applies the suggestions. *Opslaan*
stays in reach. An absent person with several outstanding parts has one
*Invaller zoeken* action with those parts selected. An instrumentalist may
take over a voice while keeping the instrument.

The checks in `test/e2e/bezetting.mjs` use four people with two roles each
at 390 and 1440 (`leider-band-lineup`, `leider-date-lineup` and `lid-wie-speelt`).

**Step 3: an invaller for one date (built 20 Dec 2026).** The invaller
belongs to one date's line-up, not to the band.

*Persona and moment.* Noor (lid) gets "Bram kan niet" on the bus, five days
before the gig. She knows a bassist, Vera. Vera, new to Akkoord, opens the
link on her phone and wants to know when, where and what to learn. On another
date Sanne, who also plays bass, sees Bram's part open and simply takes it.

- An open part (nobody on it, or its player said *kan niet*) on the day sheet
  and the afspraak page offers, besides *Invaller zoeken*:
  - **Iemand uitnodigen** (lid): the invaller link dialog *for this date*. It
    says what the link does: Vera is on that part in that date's line-up (other
    dates stay as they are), her leerlijst is that evening's set, and her access
    runs through the day after the date; then she becomes aanhang. The invite
    carries the date and part (`invites.event_id`, `event_role`; migration
    0137); the server sets `invaller_until` to the day after the date, never the
    browser.
  - *Uitnodigen als invaller* after a pick in *Invaller zoeken* makes the same
    invite for that request's date and instrument, personal for the picked
    musician (DESIGN §6.1: in at once, *Toch weigeren* for 24 hours).
  - **Ik neem over** for a lid or invaller who plays that role and plays no
    other part that date: one tap puts them on the part (the date gets its own
    line-up) and makes their answer *Kan*.
  - **Vraag {naam}** (M37, own regular sub first) comes before *Invaller
    zoeken* for whoever may manage the date: the band's own invallers who
    play that role, are not on the date and did not say kan niet (at most
    two). One tap puts them on the part (`POST
    /api/planner/events/{id}/lineup/ask`) and asks them once, the way a new
    date asks (a reminder notice, push and mail under *datum*). Any line-up
    save that makes a date ask an invaller it did not ask before does the
    same; a later save asks nobody twice. A moved or cancelled date reaches
    only who that date asks (every lid; an invaller only when the date asks
    them), never every invaller of the band.
- Joining with such a link (after the band's usual approval) places the person
  on the first unassigned part of that role, else instead of its player; makes
  the leerlijst from the date's set (made for that date, so the date's page says
  *Leren voor dit optreden · n te gaan*). A date cancelled meanwhile is skipped;
  the person still joins.
- The evening's per-song *Bezetting* follows the date: without a decision for
  that evening, a part's players come from the date's line-up, and a song
  decision for the band, a version or the set names the date's player where the
  line-up put someone else on that part (Vera for Bram on bass plays bass in
  every song, the cue stays). A decision made for that evening stays as made.
  With the automatic line-up and no own copy nothing changes.

| Journey | Before | Now, 390 | Now, 1440 |
|---|---|---|---|
| Invite someone for one date (`leider-invite-date`) | Band → Leden → Uitnodigen → type an end date → send; then make a leerlijst and set the Bezetting per song: 8+ | the date's page → open part → Iemand uitnodigen → Link maken: 2 from the notice | same |
| Vera: when, where, what to learn | not linked to a date | Vandaag → Straks → the gig page with *Leren voor dit optreden*: 1 | 1 |
| Take an open part (Ik neem over) | answer Kan and ask a lid to change the Bezetting per song | the date's page → Ik neem over: 1 | 1 |

Measured by `test/e2e/invaldatum.mjs` (390 and 1440) and the reach journey
`leider-invite-date`.

The stage plot follows the line-up. The money split is step 4.

## 4at. Opnames per liedje: origin, growth line and Knip aanpassen (K27 step 1, 20 Dec 2026)

A recording is not always a rehearsal. A band hears a gig, a studio day, a phone idea, a practice at home, a lesson and the original. Musicians look a take up by its song ("that good Zoutwater from October"), not by the night it came from. The night stays the source of a recording; since 20 Dec its list lives in Agenda → Geweest (§4au).

**Personas and moments**

- *Noor* (leader, at her desk on a Sunday) wants to send "that good take from October" to the new drummer.
- *Bram* (bass, at home, phone on the music stand, no hand free) recorded a riff with his phone. It belongs to a song, or it should become one.
- *Sanne* (the one who records, on her laptop after the rehearsal) published the takes. One of them ends 20 s too early, so the last chorus is gone.
- *Jules* (member, on the train) wants to hear what is new.
- *Vera* (stand-in) needs the band's reference of a song before Saturday.

**Where things are**

- *Origin.* Every recording says what it is: avond (repetitie, optreden, jam, soundcheck), studio, idee, thuis, les or referentie (the original). Toevoegen starts as *Een avond* (S54); studio, idee, thuis, les, referentie, instrumentaal, karaoke and losse partijen sit under *Iets anders*. A take shares its source's origin. A les stays personal: the server refuses to share it with the band. *Master* is a flag a member sets from a take's ⋯ on something the band already hears.
- *Opnames opens on Per liedje.* One search covers three scopes with visible totals and 20 groups per page. *Per liedje* lists songs (S54, 23 Dec 2026): of the whole recordings only the member's own evening still to cut stays on top, as a to-do with *Opdelen*; the other whole recordings and the jams are under their own tabs, and a search in *Per liedje* also shows what it found there. Each song card leads with a play button in the song's colour that plays the band's newest take of it (never the original), 44 px; the rest of the card opens the song's takes. A song with only the original shows its initials instead. Selecting a scope pages through all its matches. Search, scope and page travel in the library URL. Growth lines load near the viewport. The first shortcut is *Hele opnames* (J69, 20 Dec): the long recording of an evening, the source of its takes, each with *Opdelen* (not cut yet) or *Bewerken* (cut: fix a cut, split or join pieces) for its uploader and helpers, play, and *De avond*. What this member still has to cut comes first, then the newest. Search by name, uploader or month ("okt"). Then *Jams en losse stukken*: a jam, an idea, a home take, pieces that belong to no song. That is a fine end state, not a to-do (band leader's decision, 20 Dec 2026: a piece without a song can simply be a jam): a piece is named when it is cut (the chapter's title, "Jam in E"), keeps its evening (*De avond*), plays and shares like a take, and the search finds it by its name. *Bij een liedje* (pick the song) stays optional and, for a member's own idea, *Voorstellen*. Voorstellen makes the idea a Suggestie, puts the recording under it and opens a proposal in Overleg (Kiezen, step 1 of the loop). Nothing on Vandaag or in the Spoor asks to give a piece a song. Each song card carries its growth line: one mark per take over time, over a month axis (a baseline with a tick and a label per month, never hover-only). The shape is the origin (square optreden, diamond studio, ring idee or thuis, star referentie, tick les, dot avond). The size is the rating. A flag marks the master, a small dot marks what is new. One legend sits in sight above the song cards, naming only the shapes and markers on screen, plus "groter = beter beoordeeld"; the song's panel has the same axis and legend under its big line. A month in the search ("zomerregen okt") marks that month's dots and points at the best-rated one.
- *Both themes.* Every colour on the page comes from the theme tokens (`--ink`, `--mut`, `--card`, `--line`, `--warn`, `--accent-text`, `--sup`). A song's marks use its hue in light and a lighter one in dark (`songInk`, `light-dark()`), the card's play button keeps the darker hue under its white icon (or initials). Text reads at 4.5:1 and marks at 3:1 in both (the `recfind` browser test measures them). The song's state is a word with a small dot, never a filled pill.
- *The song's panel* (`/opnames/liedje/{id}`) is the takes panel of the song page (Bronnen → Luisteren), built once (`songRecordings`). The full-size *De takenrol* above the list uses the same visible performances, in date order. The latest five fit a narrow panel. Width represents duration and height the existing band rating. An accent marks a gig, a star my favourite and a fermata the band reference. The comparison action selects that reference and the latest subsequent performance for A/B, even when the reference predates those five. A mark plays the chapter and offers *Spelen* or *Pauze*, *Meespelen* (the song page's play-along with that take), *Naar de herkomst* (the night page, the publisher's group highlighted and the take chosen) and *A/B*. Each take line has ⋯ with *Knip aanpassen*, Meespelen, Naar de herkomst and Als master.
- *Knip aanpassen* opens the source zoomed in on that take, with the neighbouring takes as limits. It has two big grips (30 × 56 px, or 24 × 46 px with a mouse), ±1 s per edge, *Naar stilte*, *Overgang* (play two seconds around an edge) and *Klaar*. Klaar moves only that chapter's edges in the source, as a new source revision, and republishes only that take. Its id, conversation, ratings and favourites stay, and timed comments move with the start. Only the uploader cuts. Anyone else is told whom to ask and can leave them a comment.
- *No second tab.* Opnames is per song only (band leader's decision, 20 Dec 2026). The past evenings, recorded or not, are in Agenda → Geweest (§4au); `?tab=momenten` lands there.
- *Toevoegen* lives in Opnames. *Opnemen* opens the same recorder from Vandaag → Snel, from tonight's row in the Planner and from the night page.

**Tap budgets** (reach journeys; at 1440 and 390)

| Moment | Path | Taps |
|---|---|---|
| Noor: the take from October (`lid-take-october`) | Opnames → type "zomerregen okt" + Enter → Spelen | 3 |
| Bram: an idea under a song (`lid-idea-to-song`) | Opnames → Bij een liedje → the song | 3 |
| Sanne: a cut 20 s early (`lid-fix-cut`) | Opnames → the song → ⋯ → Knip aanpassen → drag the end grip (or +1 s) → Klaar | 5 plus the drag |
| Jules: what is new (`lid-new-take`) | Opnames → the song with a new dot → play | 3 |

## 4au. Agenda → Geweest and the avondstrook; Sessies goes (K27 step 2, 20 Dec 2026)

A band remembers an evening by what it played in it ("after the break we did Zoutwater three times"), not by a file. A past rehearsal, gig or jam is an appointment, with or without a recording, so the list of past evenings lives in the Agenda, next to what is coming (band leader's decision, 20 Dec 2026, after the journeys study). A band that never records finds its past there in two taps.

**Personas and moments**

- *Jules* (member, on the train, phone) missed Thursday and wants to hear how the bridge of Zoutwater went.
- *Noor* (leader, at her desk) wraps the evening up: takes rated, what was played, the costs.
- *Sanne* (records with her phone; the mixer also recorded) wants both recordings of one evening side by side.
- *Bram* (bass) had a jam with the drummer that was never in the Planner and wants it logged.
- *A band that never records* (the drummer on the bus) wants to know what they played and paid last time.
- *Kwartet Noord* (records everything multitrack) books a studio day: who comes, the costs, an invaller, and afterwards the stems and mixes.

**Where things are**

- *Agenda → Geweest* (`/agenda/geweest`, a tab next to Komend and Maand at every width; `/sessies` and `/opnames?tab=momenten` land here): every past evening newest first, under a month heading, in the Sessies timeline row (faces of who said *kan*, songs played as chips, a small wave when recorded). Each row says what was captured: "2 liedjes gespeeld · 1 opname · 3 foto’s · Kosten verrekend", or *Niets vastgelegd*. Every evening is a normal row, also one without a recording, and opens its date page (K47) on *Erna*. A recording without an appointment is a *Losse opname* row with *Afspraak van maken*; it opens its own page, `/afspraak/los/{night}` (S96 B4): the afspraak page with only *Erna* (the avondstrook, its takes, foto's and kladblok), headed *Losse opname* and named like a loose evening (*Avond do 17 dec*), with *Bij een afspraak zetten* (a sheet of that day's afspraken; a lid or invaller) and *Afspraak van maken*. After *Bij een afspraak zetten* the afspraak's *Erna* says *Ook van deze avond: 1 opname van Bas* with *Loshalen*, which makes it a losse opname again (both with Ongedaan maken). A losse opname on a day with one afspraak joins it by itself (leader 23 Dec 2026). Archived evenings leave the timeline; *Gearchiveerd (n)* lists them with who archived them and *Terughalen* (a lid). Search and Filters (liedje, plek, wie zei kan) work there. No *Open punten* filter and no labels of what is left to do per evening (leader 22 Dec 2026, with C16): a row shows only the facts and the date's own state (Voorstel, Optie, Geschrapt). *Avond vastleggen* sits on top (and stays in Vandaag → Snel): it logs an evening the planner did not have (a jam) and opens its page. An invaller sees only her own dates (the index is per viewer).
- *The night page* (`/opnames/sessie/{key}`) is only *Alle opnames van de avond*: the recordings of that evening, with *De avond* back to Erna. Its plan, notes, Gespeeld and costs are on the date page; old `?deel=` links go there.
- *Its name* (W43, leader 23 Dec, G26 Q6, one word per meaning): the night page, its tab and its batch are named for the afspraak, kind first and the short day (*Repetitie do 17 dec*, `nightname.ts`), a night without an afspraak for its day part (*Avond do 17 dec*); the recorder's file is *Hele opname*; a take's back label names the night, the phone's ⋯ reads *Meer van deze avond*, and a loose night's back reads *Geweest*. No screen says *Sessie*.
- *Vorige keer*, `/repetitie/{id}`, *Wie betaalde wat* and a song's *Alle keren* open the date page on Erna (costs and Gespeeld at `#afronden`).
- *A studio day is an appointment*, a third kind next to Repetitie and Optreden (Plannen → *Studiodag*). It is planned like a rehearsal: Kom je?, its programme, the set, the line-up and an invaller; no Wat we nodig hebben. Afterwards Erna shows the *studio card*: that day's mixes and stems (its own and those with origin studio of that date), each with play and its page, and "N liedjes · N mixen · N stems". Ideas and home demos are no appointment: they stay in Opnames → *Nog zonder liedje*.
- *Gespeeld without a recording*: Afronden on Erna offers *Zoals de setlijst* while nothing is logged and the date has a set, one tap that logs the set as played. *Gespeeld bijwerken* then takes out what was skipped; the inspector offers the same button on top of the set's songs. A song skipped that night on Podium (*Overslaan*, S55) is left out already and shows under the set's songs not played as *overgeslagen*, one + away.
- *Spoor, Terugluisteren*: for a band without recordings the station opens the last evening's Erna ("Vorige keer: de repetitie van do 17 dec · wat er gespeeld is") with *Alle avonden in Geweest*, instead of "Nog geen opnames".
- *The avondstrook* (top of *Erna*): the evening as a strip. Songs are blocks in their song colour with the name in them, talk is grey hatched with "praten N min", a recorder MARK is a tick, a comment a dot, a photo a pin. A second recording of the evening is a second lane, labelled. A tap on a block plays that take (or the source from there) and the play head runs over the strip. At 390 the strip runs vertically, like Spoor: a time axis on the left, blocks at least 44 px high, long talk squeezed to a small wave, and section chips by the block when the take is aligned. What a member may not open shows only as the published takes (the server builds the lanes per viewer, `GET /api/recordings/strook`).
- *One Afronden* on *Erna*. Session links accept `deel=afronden` and the old `deel=gespeeld`. A link to `/afspraak/{id}?fase=erna#afronden` opens the checklist. The recordings view links back to *De avond*. Session links with `?deel=afronden` and older `?deel=gespeeld` or `?deel=kosten` open the same checklist.
- *Adding a recording has three places*: **Toevoegen** in Opnames (with "Wat is het?"), **Opnemen** on the date page, and Ik → Mijn opnames for what is personal. The night page, the date page and the Planner's day link all say *Toevoegen* and open the first, with the day and event filled in.
- *Sessies* is gone from the rail, Meer and the views. `/sessies` redirects to Agenda → Geweest.
- *Direct ways in* (the evening opens where the member already is, its strip with the take marked, so one more tap plays it): a new take in *Sinds je laatste keer* opens the evening's page, as does an old publish link. A standalone recording or a new reference opens directly at its chapter. A take's *Naar de herkomst* on the song page opens its block in the strip. Vandaag → Snel has *Avond vastleggen*.
- *Section chips* show on a phone by the block, and on a wide strip inside a block that has the room; a tap on one plays that take from the section.

**Tap budgets** (reach journeys; at 1440 and 390)

| Moment | Path | Taps |
|---|---|---|
| Jules: one song of Thursday (`lid-evening-strip`) | Vandaag → take in *Gemist* → the block (plays) | 2 |
| Noor: what is left (`lid-wrapup-check`) | Vandaag → take in *Gemist* (or *Afronden*) → Afronden open on Erna | 1 |
| Noor: what did we do lately (`lid-lately`) | Agenda (Planner on the desk) → Geweest | 2 |
| A band that never records: last time (`stil-past`) | Agenda → Geweest: the row with Gespeeld and costs | 2 |
| Bram: log a jam (`lid-record`) | Vandaag → Snel → Avond vastleggen → Opslaan; or Agenda → Geweest → Avond vastleggen | 4 with the save (the form opens in 3) |
| Kwartet Noord: plan a studio day (`lid-studio-plan`) | Maand → the day → Plannen → Studiodag | 4 at 1440, 5 at 390 |
| Kwartet Noord: the mixes (`lid-studio-mixes`) | Agenda → Geweest → the studio day → play on the studio card | 4 |

### The whole recording, found again (J69, 20 Dec 2026)

The band leader asked on 20 Dec 2026 how a member ever finds a session recording again to edit or split it. Since K27 an evening's whole recording was no row in Opnames any more (Opnames lists takes per song), so the one long file of the night had no home a member would look in.

**Persona and moment.** *Sanne* recorded Thursday's rehearsal on her phone. Friday evening, at her laptop or on the sofa with her phone (both hands free, full attention, no music playing), she wants to cut it into takes (Opdelen). Days or weeks later she, or the leader she made a helper, wants to fix one cut of a session from October. Later still the band wants to hear "that jam in E" again, which belongs to no song.

**Screens that already answer it.** The night page (`/opnames/sessie/{key}`, *Alle opnames van de avond*) with *Bron bewerken*; the evening's Erna, whose Opnames box listed the source by its file name only; Vandaag's *Afronden* box ("Een opname is nog in bewerking", the newest past evening only, hidable per device); a take's *Naar de herkomst*. None of them sits where a member looks for "a recording": Opnames. Rehearsal recorders keep the long file next to the pieces split from it (Dubnote, Tape It!, K27 §2), so the fix improves the existing places instead of adding a screen or a bar: Opnames gets *Hele opnames* on top (above), Erna names its whole recording first with *Opdelen* one tap away, and Vandaag's Afronden line stays the gentle notice. Nothing new on Vandaag.

| Moment | Before (master `7e45f400`) | After | 390 | 1440 |
|---|---|---|---|---|
| Sanne: cut yesterday's rehearsal (`lid-split-session`) | Agenda → Geweest → the evening → scroll to the file name in Opnames → Bewerken (5 at 390, 5 at 1440); or Vandaag → Afronden → *Bron bewerken* (2, only while that box shows) | Opnames → *Hele opnames* → **Opdelen** (at 390 Opnames is under Meer); also Agenda → Geweest → the evening → **Opdelen** on Erna (4) | 3 | 2 |
| Sanne: fix a cut of a session from October (`lid-find-old-session`) | Agenda → Geweest → *Ouder* page by page → the evening → the file → Bewerken (6 or more) | Opnames → type "okt" + Enter → **Bewerken** | 4 | 3 |
| The band: hear the jam kept from that session (`lid-find-jam`) | Opnames → *Nog zonder liedje* (as a to-do) → play (3) | Opnames → *Jams en losse stukken* → play; or type "jam" | 3 | 2 |

## 4av. Bevestigen and Klopt nog in sight (20 Dec 2026)

Two different confirms, two words. *Bevestigen* is the leader saying a proposed date goes ahead (a voorstel or optie becomes bevestigd). *Klopt nog* is a member saying "what I answered weeks ago still holds": the same answer again, which re-confirms it without telling the band about a change. An answer not re-confirmed for six weeks counts less (an old *kan* as *misschien*), so it must be easy before it goes stale (band leader, 20 Dec 2026: "niet verstoppen").

- *Komend*: on top, always, "Je antwoorden: 6 komende datums, 3 al lang niet bevestigd · **Alles klopt nog**" (calm when everything is recent). Each row you answered says "Jij: kan · 7 weken geleden" with **Klopt nog**. An open date has **Bevestigen** for whoever may manage it (a lid, or the invaller who planned it); a confirmed one says *Bevestigd door Noor* (who moved it there, `events.state_by`).
- *Maand*: *Alles klopt nog* stays visible by the month title, outside *Rollen en beschikbaarheid*. Under the month, "Nog te bevestigen: **Bevestigen · za 26**", one button per open date in view (on the desk; a phone keeps the month in sight and confirms on Komend or the day sheet). The day sheet says *Bevestigd door …* by the state.
- *The day sheet* keeps Bevestigen in the Kom je? bar for a voorstel and an optie at every width; on the desk the decision block on top carries it. It is no longer only behind ⋯ on a phone (was `planner.ts:622`, `:656`).

| Moment | Path | Taps |
|---|---|---|
| Noor: confirm a proposed date (`leider-confirm-date`) | Agenda → Komend → Bevestigen | 2 |
| Jules: my old answers still hold (`lid-still-right`) | Agenda → Alles klopt nog | 2 at either width |

## 4aw. One list of instruments, and which one I play in each song (J57, Instruments I1, built 20 Dec 2026)

*Persona and moment.* Bram plays bass in the band and sings lead on two
songs. On stage his tablet is on a stand, both hands on the bass; he turns
pages with a pedal and has no hand for a setting. Lies plays alto sax: she
sets her instrument once, at home. Sanne, the leader, assigns the parts of a
song at her desk.

*What existed.* Six word lists that had drifted apart (the grip instrument,
the server's grip ids, the prikbord's 24 words, the invaller aliases twice,
the needs' families, the role icons and Sporen's regular expressions), a
grip instrument per account and a free-text instrument per band that nothing
read, and free text for the instrument in the Bezetting, the Muzikantkaart,
the jam and the departure. No screen answered "which instrument do I play in
this song".

*The model.* One list (`web/src/music/instruments.json`, read by
`music/instruments.ts` and `internal/instruments`, one test file for both):
per instrument an id, a Dutch word and name (en, de, fr through i18n), a
family (fretted, keys, wind, drums, vocals, bowed, electronic), pitched and
chordal, the key the player reads (B♭, E♭, F) and the octave, strings and
tuning for fretted instruments, synonyms (the same instrument: *Bassist* is
basgitaar) and kinds (slaggitaar, backings, cajón: they match it, but a role
typed so keeps its own word), and which part it also plays (contrabas plays
bas, piano plays toetsen, tweede stem plays zang). Family words ("blazers",
"strijkers") match every instrument of the family. Every earlier list now
reads it; stored words stay readable through the synonyms.

*Which instrument I play* (band leader, 20 Dec): the song's Bezetting part
first, then my profile in this band (the instrument set in Ik, then my usual
roles, which only choose among instruments with grips), then my account. A
part played on my own kind of it keeps mine (a "bas" part on my 5-snarige
bas). With a bass part and a vocal part, the grips follow the bass. An
instrument without grips (zang, sax, drums) shows none on the sheet, and
the bass shows none until the member picks a place in Blad → Grepen (P59
B5: bassists rarely read arpeggio diagrams; an explicit choice wins). On
stage every song of the set resolves on its own: the sheet head says
"Jij: Bas" or "Jij: Zang", and the grips follow, without a tap.

*Asked once (P0-30, 22 Dec 2026).* "What do I play" has one answer per
band: the roles in Jij in {band} (*Vast*), or, for someone in no band, the
instruments on their own Muzikantkaart (sent to that person only in
`/api/me` as `card_instruments`, also while the card is off). Every other
place that used to ask takes it from there. Grepen en akkoorden →
*Instrument* shows the derived instrument and its source ("Basgitaar · volgt
je vaste rol", "· volgt je Muzikantkaart"); a choice there is for this band
only and says "zelf gekozen voor {band}", with *Weer volgen wat je speelt*
to drop it; with no answer yet it says the guitar grips are a default
("je zei nog niet wat je speelt") and links to the one place to answer. The
Muzikantkaart offers the answer as one-tap chips (*Uit je profiel*), the
invallerlijst lists a switch per answered instrument (off), the Prikbord's
*Beschikbaar* form and the release sheet's bare-card line start filled in.
None of these publishes or opts in by itself: the person still saves,
switches or places. When nobody keeps it up: roles that change move the
grips at once; a stale band choice is labelled as a choice, never as what
the person plays.

*Where it is chosen.* One grouped select with *Andere…* (typed, normalised
by the list) for the song Bezetting's instrument, the Muzikantkaart, the
jam's instruments and places, the departure's part; the prikbord and the
invallerlijst group their typed lists by family; Ik → Instellingen →
Ik als muzikant → Grepen en akkoorden → Instrument offers every instrument
as an override (per band; an account without its own instrument takes it
too, so a band without roles starts from it).

| Journey | Before | Now, 390 | Now, 1440 |
|---|---|---|---|
| Bram on stage, song 3 is one he sings (`lid-stage-mypart`) | switch the instrument in Ik between songs, or read guitar grips | 0 taps per song once Podium is open (Setlijst → Podium: 2 to start) | same |
| Lies reads her alto part on a tablet stand (`lid-stage-alto`) | transpose the chart by hand | 0 taps per song in Podium | same |
| Lies sets alto sax once (`lid-instrument`) | not possible: six fretted instruments only | Ik → Instellingen → Weergave → Instrument → Altsaxofoon: 4 | 3 (Ik is on the rail) |
| Bram checks which instrument his grips follow (`lid-instrument-follows`, P0-30) | the row said Gitaar while his fixed role was bas | Ik → Instellingen → Ik als muzikant → Grepen en akkoorden → Instrument: "Basgitaar · volgt je vaste rol" | same, Ik on the rail |
| Sanne gives the tweede stem its instrument (`leider-song-part`) | free text | Song → Jij: … → Hele bezetting → Iemand of een rol toevoegen → Instrument: 5 from the song | 4 |
| Lies adds her own sax part to a song the band never had a sax in (`lid-eigen-partij-sax`, G25 B9) | not found: *Bezetting → Partij toevoegen*, instrument under *Meer*, five steps and no line | Song → *Jij: kies je partij* → Wat je speelt: Altsaxofoon: 2, then *Toevoegen als Altsaxofoon* | same |

*Jouw partij (G25 B9, 23 Dec 2026).* The song head's chip always reads
*Jij: …*: my parts in this song's Bezetting, else the role the band knows
for me (my usual roles, my instrument for this band), else *Jij: kies je
partij*. It opens **Jouw partij in {song}**: *Wat je speelt* (the one
grouped list, so an instrument the band never had is two taps from the
song); when I am not in this song's Bezetting yet, *Toevoegen als {part}*
opens the Bezetting's own form with me on that part (an open part of that
instrument is taken, else a new part), so the band's rule decides:
*Direct opslaan* or *Als voorstel aan de band*; *Je eigen regels* lists my
lanes (*{section} · bewerken*) and *{part}-regel schrijven bij {section}*
for the section in view, or another, which opens the tab editor on my part
there (a note grid for a wind player, a staff for strings) and writes a
`{part}:` lane like any part lane (J60): folded for the others, open for me.
This also works while my sheet shows my own view (an alto part read in E♭,
my own transposition): I type the lane as I read it, the tab editor shows it
so (*Zoals op je blad, in E. De band krijgt het in G.*), and Akkoord converts
it to the band's concert pitch on save (S92, `song/ownpitch.ts`), so every
other player reads it in their own transposition.
*Hele bezetting* opens who plays what. The same entry is *Mijn partij hier*
in the section panel and *+ Regel voor {part}* first in the editor's
*Partijen ▾*. The Bezetting's add button reads *Iemand of een rol
toevoegen*: it adds a player slot, not lines. When nobody keeps it up, the
lane stays in the song as the band's text, as every part lane does.
Remarks for my part show on the sheet and on Podium as pen marks: *Hele
band* and my own part's, the rest with *Andere partijen* (G25 B4 and B5, §4bc).

*Reading a part (J85).* Ik → Instellingen → Weergave → Blad lezen defaults
to Automatisch. A singer reads words and cues. A wind player reads written
chords in B♭, E♭ or F. For a generic sax part, choose the exact instrument
once in the profile. An alto player reads A over concert C, with both keys
in the header. The source capo converts shapes to pitch before the written
offset. The stage and set transpositions still apply. The offset never
changes audio, a saved song or the member's key.

The same setting offers ordinary chords, lyrics only and two degree systems
for any instrument. Nashville and Roman degrees use the tonic in `Key:`
as 1 or I, including in natural minor, and convert slash basses too.
A missing key leaves chords visible with a hint. Screen, print and Podium
measure the displayed symbols. Shared stage breaks keep source line numbers.
In Samen, a leader reading lyrics only cuts the chunks, and every device
groups its screens, from the band's sheet (only the reader's own parts
differ); the words-only view is just what that screen shows, so a follower
with chords never gets a page that scrolls inside or opens on another line
(W87, `samenReading` in `web/src/song/reading.ts`, e2e `samenreading`).

*Vorm: the same sheet, less text (W78).* A drummer reads the song's road
map, not its words: Automatisch gives drums and percussion *Vorm*, and any
member may pick it to read a song cold. Each section keeps its head with its
own ×N and, when every chord line has bar marks, the written bar count
("Refrein · 8 maten"); bar lines with their beats, repeats and the shared
directions (HIT, STOP, PUSH, N.C., TACET, FERMATE) without chord names;
labels, `>` notes and kanttekeningen (a brace whose lines are gone stays as
a note); the reader's own lane and drum rows; and only the first sung line,
as a cue. The header shows tempo and time as before, plus *Vorm · aftellen N*
(one bar of the time signature, as the click counts in), and leaves the
key out, as no chord names show; so the line fits a phone. The ending is the
last section's bars and holds. Page turns are the band's: Blad, Podium and
paper lay out the band's sheet first, at its size, and show each of its pages
with less text, so "vanaf het tweede refrein" and a pedal turn land on the
same line as on the guitarist's page of the same size; in Samen the chunks
and each screen's grouping are cut from the band's sheet and only the
display is Vorm. Scrolling has no turns, so there the map simply runs
shorter. Like Alleen tekst, Vorm is a reading view: tapping to edit on the sheet points
to Akkoorden bij Blad lezen, as for a singer. Signed out, a shared song is still scat, built by the server
(hard rules 1 and 2); Vorm only leaves lines out. Pure logic in
`web/src/song/vorm.ts` with `testdata/vorm/`; measured by
`test/e2e/instruments.mjs`.

Measured by `test/e2e/instruments.mjs` (390 and 1440) and the reach journeys
above; the list and the resolver by `internal/instruments` and
`web/src/app/instrumentfor.test.ts`.

**Not yet (later items).** The written key for B♭, E♭ and F instruments, a
lyrics-only view and Nashville numbers (I2); hits, stops and pushes (I3);
part lanes (J58, J60); a keyboard diagram (I5).

### Who sings which line, and the keys sound (W79, W80, built 24 Dec 2026)

**Singers.** Fenna sings lead, Lies the second voice. Whoever writes the song
puts a short line above where the singing changes: `> Zang: lead`,
`> Zang: 2e stem`, `> Zang: samen` or a name, `> Zang: Lies` (DESIGN §4,
*Part cues*). On the sheet each cue is a small chip with the microphone mark;
from there to the next cue in the section the lines belong to that voice.
Fenna opens the song and her lines, the lead lines and the ones sung together,
are bold on a light marker, with her chips in the chord colour; Lies sees her
named lines, the samen lines and the 2e stem lines. It follows the Bezetting
(*Zang* is the lead, *Zang 2* the second voice) and the singer's own name,
on the sheet, Podium and paper, also in Alleen tekst. A share link's scat
sheet shows the same chips with roles only (*lead*, *2e stem*, *samen*,
*zanger 1*), never a name. Not built: hearing your own part alone or muted
(it needs a stem per voice).

**Keys.** The band writes the sound it wants under a header:
`> Toetsen: orgel`, `> Toetsen: warm pad`. Everyone reads the chip, so a
dep on another keyboard knows what should sound. Noor plays keys in the song:
the chip is hers, and beside it *+ Jouw klank* asks for what she dials on her
own keyboard (*Klank op jouw toetsenbord*, e.g. `A12 Hammond`). It then
stands beside the band's word on her sheet, Podium and own paper, for her
alone; tapping it changes or clears it. It never goes into the song text, and
a bandmate, the band export and a print for someone else never see it.


## 4ax. Naar de groepsapp: Delen on a date, a set, a werklijst and a take (E11, 22 Dec 2026)

**Who and when.** The regelaar (R1) has just proposed Thursday's rehearsal and wants the band to answer; the band talks in its WhatsApp group, where the quiet member (R4) and the passive one (R3) read along. Akkoord does not compete with that chat: it feeds it. The regelaar is on a phone, one hand free, between other things.

**What there is.** One action, *Delen*, on the date's page (`/afspraak/{id}`: beside ⋯ in the phone header, in the header row on the desk; a gig keeps *Laten weten* there and *Delen* heads ⋯), in view on each upcoming date's card in the planner's day sheet, a confirmed gig included (band leader, 22 Dec 2026: "Open zetten"; the gig's *Taken* moved under Meer so the card keeps three actions in view) and in the sheet's ⋯, on a setlist (Meer, and ⋯ → *Naar de groepsapp* on a phone), on each werklijst in Band → Leden (the leerlijst section) and on a published band take (⋯ on a phone). It hands the OS share sheet one line and a link; without a share sheet it copies them and says *Gekopieerd. Plak het in de groepsapp.*; without a clipboard it shows the line to copy by hand.

| Object | The line (sharer's language; day and time in its locale) | The link |
|---|---|---|
| A date ask (voorstel, optie) | Repetitie do 24 dec · 19:30 · Oefenhok Noord · Kun je? → link | the date's group link `/prik/a{id}-…`, answered signed out (G22, §4bb); without a connection to the server `/b/{band}/afspraak/{id}?kom=1` |
| A confirmed date | Optreden za 16 jan · 20:30 · De Kroeg · Kom je? → link | the same |
| An open song proposal (Overleg, G22) | Kadelicht (De Golven) erbij? Stem hier → link | the proposal's vote link `/stemmen/{id}-…` (§4bb) |
| A set | Setlijst Winterset · za 16 jan · De Kroeg · 12 liedjes, 48 min → link | `/b/{band}/setlijsten/{id}` |
| A werklijst | Werklijst voor Lars · 8 liedjes · voor za 16 jan, De Kroeg → link | `/b/{band}/oefenen?lijst=1#prLearnG` (the reader's own werklijst) |
| A take | Take Kadelicht · do 14 jan · Luister even → link | `/b/{band}/opnames/{id}` |

**After the tap.** A date's link is its group link since G22 (§4bb): it opens without sign-in on the date with one row per lid; a set's is its group link since M21 (§4bb): the order, keys, lengths and scat sheets without sign-in, a signed-in member lands on the set. For a werklijst or a take: signed in, the link opens the page; a date opens with *Kom je?* on top in every phase (`?kom=1`), one tap from an answer. Signed out, the sign-in opens over the same path and returns there. The chat app's crawler gets a card for every app page (`internal/server/appcard.go`): the kind of page and one generic image, in the crawler's Accept-Language, never the band, a title, a day, a place, a name or lyrics (hard rule 1). The line carries the details because the member chose to type them into their own chat.

**When nobody maintains it.** Nothing to maintain: the line is derived from the date, set, list or take at the moment of sharing. A line already in the chat can go stale (a moved date); the link always opens the current page, where the new day shows, and the move's own notice tells the band.

| Moment | Path | Taps |
|---|---|---|
| The regelaar puts the coming date in the group chat (`leider-delen-groepsapp`) | the date's page → Delen | 1 (2 from Vandaag) |
| … from the planner, a rehearsal or a gig (`leider-delen-optreden`) | Agenda → the day → Delen | 2 (1 from the day view) |
| A set, a werklijst, a take | ⋯ → Naar de groepsapp / Delen | 2 |

Rule 5: the OS share sheet and the clipboard are local; Akkoord sends nothing anywhere. What WhatsApp and Instagram really show is the field check E82.

## 4ay. Voor een bandgenoot invullen: an answer heard elsewhere (E12, 22 Dec 2026)

**Who and when.** The regelaar (R1) reads "ik kan donderdag" from a bandmate in the band's group chat, or hears it at the bar. The quiet member (R4) never opens Akkoord and the passive one (R3) rarely does: until someone fills their answer in, the date keeps asking them, Herinner nags them and *Compleet* stays false although the band knows the answer. The regelaar is on a phone, one hand free.

**Where.** The day sheet, the one place *Kom je?* is answered (I09), and the date's page (W22). Under *Wie kan er?* the names under *Nog geen antwoord* are buttons for a lid, with one line under the list: *Hoorde je iemand in de groepsapp? Tik op de naam om het in te vullen.* A tap opens a short sheet *Wat zei Noor?* with Kan · Misschien · Kan niet (and *Antwoord weghalen* when the answer was filled in by someone). The answer counts at once like any other: the count, *Compleet*, the line-up, the date's open asks (Noor's badge and *Nog jouw antwoord* drop the date, Herinner no longer reaches her for it). Under the name it says *via Sam*; the trail reads *Noor: kan (via Sam)*. The date's page shows the same names and marks and, since W22 (§4ar, *The page writes what it shows*), the same buttons and sheet beside its *Herinner*; one implementation, two places that show the date.

**The member's side.** Noor's own *Kom je?* shows her answer pressed and *Sam vulde dit voor je in. Klopt het niet? Tik je eigen antwoord.* with *Klopt*; Komend reads *Jij: kan · via Sam*. Her bell says *Sam vulde voor je in: kan, do 14 jan avond* (band leader's decision, 22 Dec 2026: the bell only, never a push or an e-mail; one notice per date, the latest); a tap opens her *Kom je?* on that day sheet. *Klopt*, *Klopt nog*, *Alles klopt nog* or any answer of her own makes it hers (no "via"); the change shows to the band as her own, and the bell notice goes.

**Who may.** A lid, for another lid or invaller of the same band, on any day part from today on, with or without an appointment (G23, 23 Dec 2026: a round of open dates is marked from the chat too; before, only where *Kom je?* asks), one day part at a time. Never aanhang, never an invaller for someone else, never across bands (the server refuses: 403, 404). **Her own answer always wins:** a name that answered itself for that date is no button, and a later via answer is refused (409) unless she clears or changes her own first. Another lid may correct a via answer. **A weekly answer is a default, not her word for that date** (band leader's decision, 22 Dec 2026): Noor has *Elke donderdag: kan* but says in the group chat she cannot this Thursday, so her name stays a button and Sam fills in *Kan niet* for that date only. Her other Thursdays keep the weekly answer; when Noor clears that date, or Sam takes it back, the weekly answer returns.

**When nobody maintains it.** A via answer is a manual answer like any other: it goes stale after six weeks without a re-confirm, faded and a stale *kan* counting as *misschien*, and it is always marked *via {naam}*, so the band never reads it as the member's own word. Nothing is derived from the group chat itself: Akkoord does not read it.

| Moment | Path | Taps |
|---|---|---|
| The regelaar fills in what Noor said (`leider-answer-for`) | the day sheet → Noor → Kan | 2 from the date; 4 from Vandaag (Agenda → the date → Noor → Kan) |
| Noor checks what was filled in for her | the day sheet → *Klopt* | 1 from the date; 2 from the bell (the notice → *Klopt*) |
| The regelaar marks Noor's "za kan, rest niet" for a few open dates (G24) | Agenda → Maand → Noor's face → *Invullen voor Noor* → one tap per row → *Klaar* | 3 + one per date |

**Week and the tap model** (G23, planner redesign on the feedback of 23 Dec 2026: "weekview voor de agenda? minder priegelen", "ik klik vaak verkeerd op een datum en dan is de availability gewijzigd"). Choosing a date and choosing an answer are two gestures. In *Maand* a tap, click, Enter or Space on a day part opens the day on that part; a right click is the day menu; nothing in the grid changes an answer. Every own answer (Week, *Kom je?*, the part's row, *Hele dag*) and every answer filled in for a bandmate shows a toast with what changed ("za 9 jan · avond: kan niet") and *Ongedaan maken*, which puts the previous answer back (a standing weekly or automatic answer returns by clearing the dated one). *Agenda → Week* (`/planner/week`, `/planner/week/YYYY-MM-DD`, between Komend and Maand) shows seven day cards, Monday first, ‹ › a week: per day part the appointment, how the answers stand in words, *Jouw antwoord gevraagd* where an appointment waits for yours, and Kan · Misschien · Kan niet as labelled 44 px buttons (the pressed one again clears it); on a part with an appointment *Nog geen antwoord:* lists the first names. The date opens the day sheet. A lid has *Invullen voor* above the week: picking a bandmate (or tapping their name under *Nog geen antwoord*) makes the week theirs, with a strip *Je vult in voor Noor · Klaar*; each tap is a via answer as above, a part they answered themselves reads *Noor zelf: kan* without buttons. Past days show the answer as a word. *Datum prikken* (G18, the share form) sits beside *Meerdere dagen* in the head of both views. Nothing to maintain: Week is derived from the same answers and appointments.

**Maand and the list** (G24, 23 Dec 2026). The Agenda tabs are *Komend · Week · Maand · Geweest* (Week since S79, below). The persons and moments: the leader looking for a date (which days work, with whom), a lid answering what is asked, the regelaar filling in what someone said in the group chat, a passive member glancing at Thursday.
- **The month.** The date and the space around the parts open the day: a pointer, on a desk a hover outline with *Openen ›*, a focus ring, on touch a pressed state. From 701 px a day part is a button of its own (S74, band leader's decision, 23 Dec 2026: flipping dates quickly with one click was worth more than the misclicks it caused, now that undo exists; a click on the day part is the clear action): one click, tap, Space or Enter flips my answer as before G23 (kan, misschien, kan niet, open; a right click steps back), it shows as a mark in the part, and every flip has *Ongedaan maken*, so a misclick costs one tap. The part has its own hover tint and pressed state; the day's outline shows only off the parts. On a phone (up to 700 px) the bars are too small for 44 px targets: a tap anywhere on the day opens it with *Kom je?*, and the quick answer is the list's 44 px Kan · Misschien · Kan niet. A past day, a coach, a band that is read-only: the part opens the day. A desk cell shows the appointment, the faces of who can and, grey with a red ×, who cannot (up to five, then +n); green when *Compleet*, blue with an appointment. A phone cell shows a bar per part, "4/5" under the day (most who can on a part that passes) and a red dot when someone cannot on a part that passes. Every date of the month keeps its cell, so the month reads as a calendar (S74, band leader's decision, 23 Dec 2026: a day that does not count is greyed and lined, never taken out): a past day stays in place, greyed and hatched with diagonal lines, as tall as the others, and opens the day as always; G24's one line for weeks wholly past is gone.
- **The list** (beside the month from 1180 px, under it below that; the day sheet takes its place from 1280 px while open). *Afspraken* first, then *Ingevuld* (or *Past bij je filter*): one row per day part with the date (opens the day), the appointment, *Iedereen kan* or *Compleet*, a red "Jules kan niet", "3 van 4 kunnen", every member's face with first name and word (*kan*, *misschien*, *kan niet*, *nog niet*, or *via Sam*), and the person's own Kan · Misschien · Kan niet with *Ongedaan maken*. A row that waits for my answer is outlined and says *Kom je?* or *Jouw antwoord ontbreekt nog* (this replaced the *Nog jouw antwoord* line in Maand). A face is a button where I may fill in for that person or remind them: *Invullen voor Noor* turns the list's buttons into hers (G23's mode, entered from the face) under a strip *Je vult in voor Noor · Klaar*; each tap is a via answer with *Ongedaan maken*, and where she answered herself the row reads *Noor zelf: kan* without buttons. Two folds: *Nog niemand ingevuld* and, while a filter is set, *Valt af door je filter*, each row with its reason.
- **Kan niet is a signal, never a drop.** One person who cannot leaves the date a candidate; bands overlap in roles.
- **Filter** (a button in the head; a count on it when set). It opens a bar: *Minstens* − n + *kunnen*, *Gedekt* role chips (every role any member plays; a role is covered when anyone who plays it can, also a non-usual role), *Dagdelen* (one stays on), *Wissen* and *Klaar*. A part that fails stays in place in the month, greyed and hatched at the size of any part, with its reason ("2 van 3", "Jules kan niet"; a day part off as a whole only hatched, S65), and moves to the fold. Without a filter only the past falls away; a day with an appointment on one part keeps the other part as a normal candidate. Closed, a summary line follows the head: "Minstens 3 · drums gedekt · alleen avonden · Wissen". The filter is the person's own, kept per band in the account settings (`planFilter`, all devices). *Delen* (G18) starts its form from the filter.
- **A read-only band** keeps the month, the list and Filter; the answer buttons show my answer only, faces fill in nothing, and Delen is gone (S38).

**Week** (S79, band leader's direction, 23 Dec 2026: a week has fewer dates than the month, so it has room for more, the faces first; G24 had taken G23's Week out on a misreading). *Agenda → Week* (`/planner/week` is this week, `/planner/week/YYYY-MM-DD` the week that holds that day; ‹ › a week, *Vandaag* back to this week) shows seven days, Monday first: side by side where the view is 820 px or wider, the middagen and the avonden each on one row; between 560 and 820 px a day per row with its two parts beside each other; on a phone a list of the seven days with large rows. Each day part shows its name, every appointment with its kind and time whole (a link to `/afspraak/{id}`) and its place, *Iedereen kan* or *Compleet*, my own answer as one 44 px button (*Jij: kan*), and the faces with first names grouped *kan · 3*, *misschien · 1*, *kan niet · 1*; who has not answered shows by face under *nog niet* only where an appointment waits for them, elsewhere as a count. One click or tap on my button flips my answer with S74's code (kan, misschien, kan niet, open; a right click steps back) and *Ongedaan maken*, at every width: the button is a 44 px target of its own. It is outlined in the accent where an appointment asks for my answer, with *Kom je? Jouw antwoord wordt gevraagd*. A face is a button where I may answer for that bandmate (the *Wat zei Noor?* answers) or remind them. The date opens the day sheet. The filter works as in the month: a part it drops stays in place, greyed and hatched, with its reason (a part off as a whole only hatched). A past day stays in place, hatched, with its appointments and my answer as a word. The list and the month's legend chips are not shown in Week: the week itself carries what the list says. A coach or a read-only band sees the same without the flip.

## 4az. Kan of Kan niet in de melding: answer where the ask arrives (E13, 22 Dec 2026)

**Who and when.** The passive member (R3) sees "Wolvenband: wil je je beschikbaarheid voor 24 december (avond) invullen?" on the lock screen on the bus, one hand holding the pole. The quiet member (R4) only reads mail. Neither will open the app, learn the Agenda and find the day sheet for a yes or no (band leader's decision, 22 Dec 2026: "Kan en Kan niet in de melding"; P0-03 "Ja, push en mail").

**Where.** The ask itself carries the two answers; the day sheet stays the one home for *Kom je?* (I09) and for Misschien and the rest.
- **The notification** (a new date that asks, or a Herinner from a bandmate; *Kun je op een datum?* is on by default, band leader's decision 22 Dec 2026, and each person can switch it off in Wat komt waar): *Kan* and *Kan niet* under the line. One tap answers with that device's session, no page opens; the notification then reads "Genoteerd: je kan op 24 december (avond)." with *Toch anders*, which opens the day sheet. A tap on the notification itself opens the day sheet on *Kom je?*. Safari shows no buttons: the tap opens the day.
- **The mail** (*Datumvragen*, on by default for a confirmed address): *Kan* and *Kan niet* as buttons, and "Misschien, of iets anders? Open de dag in Akkoord". A button opens a small page with the band, *Kun je 24 december (avond)?*, the kind and the time, and one button; its tap answers. Signed out is fine: the link is only for that member, works once and signs nobody in. The confirmation *Genoteerd: Kan* has *Toch anders* (Kan niet once more, or the day in the app).

**Several dates at once.** A leader who enters ten dates in a row sends one notice, not ten: *10 nieuwe datums: kun je?*. The phone shows one notification that updates as dates are added and opens the earliest date's Kom je? (Volgende › walks the rest); the mail lists every date with its own Kan and Kan niet. One date alone keeps its buttons.

**When nobody maintains it.** Nothing to keep up: the date asks by itself when it is made, once; a Herinner the same day adds nothing, a later Herinner asks again. The buttons follow the ask. Once the date moves, is cancelled or has started, or the member left, the button opens the day and the mail link says it no longer works; an answer is never written for a date that changed.

| Moment | Path | Taps |
|---|---|---|
| R3 answers the pushed ask (`passief-antwoord-push`) | the notification → Kan | 1 |
| R4 answers the mailed ask (`stil-antwoord-mail`) | the mail → Kan → the page's Kan | 2 (the second tap keeps mail scanners from answering) |
| Either wants Misschien | the notification (or the mail's day link) → the day sheet → Misschien | 2 |
## 4kb. Het kladblok van een avond (E81, built 22 Dec 2026; DESIGN §10.17)

*Journey.* During a rehearsal Jules thinks "drummer sneller bij de brug" and wants it out of mind without stopping, picking a song or making a task. He taps **Kladblok** in the header (or K, or Podium's bar, or the first item of the Samen menu), types the line and presses Enter. The line is private: the sheet says *Alleen jij ziet deze regel.* For "volgende keer met de ballad beginnen" he taps **Band** once; that choice holds for the rest of the evening, and the others see the line appear in their own kladblok. Afterwards the lines are at the evening (Agenda → Geweest → the evening: *Bandkladblok* and *Mijn kladblok*, apart), searchable with the rest of Geweest. A line may be sent on (*Op de volgende repetitie*, *Op mijn werklijst*, *In Overleg*); it never has to be.

- **Entries.** Header button *Kladblok* while an evening runs (an hour before its start until three hours after), while Samen or Podium is on (leader's choice); on a phone's object page beside Samen; Podium's bar; the Samen menu's first item (*Kladblok van vanavond · Typen; volgen gaat door*); the account menu (outside an evening: a loose evening of today); an object page's ⋯ only during an evening (S52: at home on a song or a set nobody starts a loose evening, core persona audit 23 Dec); K on a keyboard. Aanhang has none.
- **Shape.** On a phone a sheet over the lower 58% (the song stays visible above; a tap there or a swipe down folds it away, the draft stays). From 701 px a 400 px panel on the right, the page and Podium shrinking beside it. Samen keeps following and leading.
- **A line.** Time it was typed, a lock (Alleen ik) or people (Band) mark, the text, *· alleen jij* or the writer's name. Tap your own line: *Naar Band / Naar Alleen ik*, *Bewerken*, the three forwards, *Verwijderen*. Someone else's band line: only the forwards.
- **Loose evening.** A jam outside the agenda gets a *Losse avond* of today; *Bij een afspraak zetten* puts it in the agenda and moves its lines. With more than one appointment today, *Andere avond* switches.
- **Offline.** *Geen verbinding. Regels blijven op dit toestel…*; a line waiting shows *nog niet verstuurd* and goes when the connection is back. Signing out with lines waiting asks first.
- **Nobody maintains it.** No badge, notice, task or counter; Afronden links to the kladblok and says nothing is required.

## 4ba. Eén avond, twee bands (E80, 22 Dec 2026, DESIGN §10.14b)

A host band asked for support on the prikbord and accepted a band's
"Wij willen wel". On the accepted reaction, or on its own upcoming gig, a
lid taps **Eén avond van maken** / **Samen één avond maken**. The sheet says
what the other band gets; the card opens on the gig's page.

**The card** (Afspraken van de avond · day · place, with a state chip:
Wacht op *band*, Wacht op beide bands, Rond, Afgezegd, Afgelast):

- **Volgorde**: laden, soundcheck, deur, the first set, ombouw, the second
  set, einde. The first set follows the gig's start; each set follows its
  band's length. When a member plays in both bands the card says how many
  (never who) and reminds to keep the changeover; that member reads
  "Jij speelt ook bij *band*, 21:30. Dat telt hier niet als bezet."
  **Tijden wijzigen** asks both bands to confirm again.
- **Per band**: one line each (set, Neemt mee chips, aanspreekpunt,
  livestream of our set: Nee, Leden en aanhang or Openbaar). A band changes
  and confirms only its own line (**Bevestigen voor *band***); the other
  line reads "Alleen een lid van *band* bevestigt deze regel." What changed
  since a band confirmed is listed on its line. The other band's Kom je? is
  one word (compleet or loopt nog), never who.
- **Kosten en opbrengst**: a cost or income, its split (gelijk per band or
  per speler) and who paid or received it. Each share is a proposal in that
  band's Pot ("Voorstel van *day* · samen met *band*"); neither band sees
  the other's Pot. Income opens on the evening itself. A cost before the
  evening asks both bands again; a settled transfer is marked Betaald.
- **Uitzenden**: one stream for the evening; during a set without consent
  it pauses by itself for every viewer, who reads that the band is playing
  and is not streamed. A no from either band keeps recording off. On the
  day, **Nu speelt** overrides the clock.
- **Openbare vermelding**: "De Wolven + gast" until the guest confirmed and
  allows public gigs itself, then both names.
- **Voor de zaal**: one link (share sheet or clipboard) with the running
  order and both bands' stage plots, and the evening as one calendar entry.
  **Nieuwe link** replaces it; **Link intrekken** ends it.

**The guest band** gets a notice and a Vandaag task, and the gig in its own
agenda: voorstel, then optie on its confirmation, bevestigd when both
confirmed, labelled "Samen met *host*" with the other set. Each band's
draaiboek shows the other band's set in its timeline.

**Calling off**: the guest taps **Afzeggen** with an optional reason; its
gig is struck and the host keeps the evening and chooses: **Nieuwe oproep
plaatsen** (the call opens again), **Alleen spelen** (the card lapses, the
gig stays) or **Hele avond afzeggen**. The host's **Hele avond afzeggen**
lapses the night for both bands; the guest is told. A week before an
unsettled evening both bands get one reminder.

## 4bb. Datum prikken met één groepslink (G18, 23 Dec 2026)

**Who and when.** The organiser (R1) wants a few rehearsal dates out of the app and into the band's group chat; the member who does not open Akkoord (R3, R4) sees them there; everyone else fills in for whoever answered in the chat. The answers are the planner's own (*kan*, *misschien*, *kan niet*; no answer counts for nothing), so the link adds no answer model of its own (band leader's decision, 23 Dec 2026).

**The form.** Agenda → *Delen* (a lid's button in the planner head, beside *Meerdere dagen*) opens *Datum prikken*. Optional filters over the answers already in the planner: *Van* / *Tot en met* (default the month in view, from today), the day parts, *Minimaal zoveel mensen kunnen* (no filter at 0; only *kan* counts) and *Deze rollen kunnen* (each chosen role has someone who said *kan*). A day part with an appointment is not offered. The resulting dates show live, lettered; a tap leaves one out. *Graag antwoord vóór (optioneel)*, empty by default, and *Geen antwoord telt niet mee.* Nothing drops out by itself. The form asks nothing that belongs to the appointment (S43, 23 Dec 2026): no *Waarvoor* (a round asks rehearsal dates; the title is "Repetitie januari"), no *Begintijd* or *Plek* (asked at *Kiezen*, where the appointment is made).

**Three ways out** (band leader's decision, 23 Dec 2026). *Klaar* saves the round and opens *Delen* with three choices over the same round, each showing the text as it lands in the chat, and *Delen* (the share sheet, else the clipboard):

- *Groepslink* (the default): the link anyone fills in for anyone.
- *Persoonlijke link*: pick one lid. The text names them ("Hey Noor, kun je op deze dagen? (Repetitie januari)", the dates, the deadline when there is one, "Vul het hier in → link"; no silence line, which reads cold in a message to one person, S43); the link opens the same page on their row only, without sign-in, and what is filled in there is their own answer (no *door* mark). One link per lid per round; asking again gives the same link.
- *Alleen tekst*: no link, for the whole band (with the silence line) or one lid (without it) ("Hey, wie kan er op deze dagen? …", ending "Antwoord gewoon hier met de letters, bijvoorbeeld ‘A en C’."). The replies come back by someone marking them in the round's grid (*Invullen*).

The group text (with a deadline the line reads "Graag vóór za 26 dec. Geen antwoord telt niet mee."):

> Repetitie januari, welke dagen kun je?
> A zo 10 jan avond
> B ma 11 jan avond
> Geen antwoord telt niet mee.
> Invullen kan ook hier → https://…/prik/…

**The link, `/prik/{token}`.** Opens without sign-in, straight on the grid: the title, the deadline when there is one, *n van m ingevuld*, and a grid of the band's lids (first names) × the round's dates. A tap on a cell answers for that row's person at once, following the planner's cycle (no answer → kan → misschien → kan niet → no answer); *Alles kan* fills a row. No question comes before or after the tap (S43: the passive member gives the link ten seconds, and there is no trust problem to solve). Signed in as a lid of that band: their row first, marked *(jij)*; a tap on their own row is their own answer, on someone else's row it says *door Pim*. Anyone else's tap says *via de groepslink*. Each cell says who filled it: *zelf*, *door Sam*, *via de groepslink*, or *vast* (a weekly answer). Overwriting someone's own answer asks *Noor vulde dit zelf in. Toch wijzigen?* first. Each tap saves at once (*Opgeslagen*); without JavaScript each tap is a form post and the page reloads. The page shows nothing else of the band: no band name, songs, lyrics, notes, sets or other dates. The preview card in a chat is the generic *Datum prikken · Akkoord*. A GET never writes.

**In the app.** The round card sits on top of the planner: *n van m ingevuld · vóór …*, *Invullen* (the same grid; the signed-in lid fills in, marked with their name), *Delen* (the same three ways out), and ⋯ with *Invullen* and *Kiezen*; a round with a deadline also has *Verlengen* and *Stoppen* there (S43: both exist only because of the deadline; there is no *Nieuwe link*, a trust control nobody needed). Answers given through the link show in the planner as any other, a bandmate's as *via Sam* or *via de groepslink*, and the member changes them with one tap of their own (their bell tells them, as in §4ay).

**At the rehearsal: the QR (G21).** The band is in the room anyway, and a face-to-face ask works where the chat did not (research I21 path 10). On the rehearsal's own page, phase *De dag* (where the page opens all that day), an open round shows under the agenda (at a desk on top of the side column): its title, *n van m ingevuld · De band is er: laat ze de QR-code scannen.* and one button, *QR-code tonen*. It opens the round's title, a large QR of the group link (drawn in the browser by `web/src/app/qr.ts`; no service, rule 5), *Scan met je camera en vul je dagen in. Geen app of inloggen nodig.* and *Klaar*. The organiser holds it up; whoever scans lands on the grid and taps their row. The round's *Delen* has the same QR as a fourth way, *QR-code* (no text, no *Delen* button), for a meeting without an appointment in Akkoord. The QR always holds the group link, never a personal one. No card on a gig, a studio day, another day than the rehearsal's, a read-only band or a closed round; it goes when the round closes.

**Kiezen.** From ⋯ at any time, and on the card once the deadline passed. The link page turns read-only after the deadline (*De keuze volgt*); the card shows the standing from the given answers (most *kan*, then fewest *kan niet*, then most *misschien*; silence counts nothing) and *Kiezen*: pick a date, the *Begintijd* and *Plek* (filled in from the band's latest rehearsal before those dates, changeable), *Optie* or *Bevestigd*, and the planner plans it as usual (asks and pings included); the round and its link end and *Uitslag voor de groepsapp* gives "Het wordt zo 10 jan, avond. 2 van 3 kunnen.".

**Opnieuw delen** (G19, 23 Dec 2026). The round has been out a few days and some rows are still empty. While a lid's row has no answer on any of the round's dates, the card has *Opnieuw delen*. It opens the share form's filters over the round's own dates and the answers given so far: *Minimaal zoveel mensen kunnen* and *Deze rollen kunnen*, started from the planner's filter (§4ay, G24), each date with its letter and its standing; a date that fails says *valt af door je filter*, a tap leaves one out. Under it the text as it lands in the chat; *Delen* hands it to the share sheet (else the clipboard) and the dates not kept leave the round: the link page, the grid, the standing and *Kiezen* no longer show them, and the dates that stay keep their letters (the chat already says "A en C"). Answers on a date that left stay in the planner. The re-paste names who is still missing by first name and nothing else about them; with nobody missing that line is left out; without a deadline the last line is "Invullen kan ook hier → link":

> Nog 1 te gaan: Noor.
> Open: A vr 22 jan avond, C zo 24 jan avond.
> Vóór di 5 jan → https://…/prik/…

Akkoord sends nothing itself; silence still counts for nothing.

**When nobody keeps it up.** A round nobody chooses stays read-only after its deadline, or without a deadline after its last date, and its link dies 14 days later; the card goes with it. Answers given through it are ordinary availability and go stale after six weeks like any other.

**Privacy and rule 5.** The token is derived per round from the server's link secret and stored only as a hash (members re-share the same link; *Stoppen* or *Kiezen* ends it), sent with `Referrer-Policy: no-referrer`, rate-limited like other link pages. The share sheet and clipboard are local; Akkoord contacts no messenger.

| Journey | Path | Taps |
|---|---|---|
| The organiser puts dates in the group chat (`leider-datum-prikken`) | Agenda → Delen → filters → Klaar → Delen | ≤ 6 |
| The organiser re-shares the open dates naming who is still missing (`leider-herinner-groepsapp`) | the round card → Opnieuw delen → Delen | 2 |
| The organiser sends one member their own link (`leider-persoonlijke-link`) | the round card → Delen → Persoonlijke link → the name → Delen | 4 |
| The passive member answers from the chat (`passief-groepslink`) | the link → a cell | 2 |
| The member answers their personal link (`passief-persoonlijke-link`) | the link → a cell | 2 |
| The organiser shows the QR at the rehearsal (`leider-prik-qr`) | tonight's rehearsal page → QR-code tonen | 1 |
| The passive member scans it in the room (`passief-prik-qr`) | the camera → the link → a cell | 2 |

**The same link for one date and for a vote** (G22, 23 Dec 2026; band leader: "consider the core workflows like planning or deciding something").

- *A date.* A date's *Delen* (§4ax: on its page, on its card in the day sheet and in ⋯) shares the same line as before, now with the date's group link `/prik/a{id}-…` instead of the app page. It opens without sign-in on one date: the kind and the question (*Kom je?* for a confirmed date, *Kun je?* for a voorstel or optie), day, time and place, *n van m ingevuld · Geen antwoord telt niet mee.*, and one row per lid with three buttons, *Kan*, *Misschien*, *Kan niet* (the planner's own answers; the lit one again takes it back; on one date a cycling cell would take three taps for *Kan niet*). The same marks, own row first, *Toch wijzigen?* and no name question as the round's link. The answers are the date's availability, so *Kom je?*, *Wie komt er?* and the decide-first block count them.
- *A gig offer.* An optie's page adds *Optie: nog niet bevestigd* (a voorstel: *Voorstel: …*); the band decides where it already does, with *Bevestigen* or *Optie loslaten* in the day's decision block. Confirmed, the same link asks *Kom je?*.
- *A vote.* An open song proposal (Kiezen: *erbij* or *eruit*) has *Delen* in its thread beside *Herinner* and *Afsluiten*, sharing "Kadelicht (De Golven) erbij? Stem hier → …/stemmen/…". The page shows the proposal's title and artist, the tally with the app's result word (*Aangenomen · 2 ja · 1 nee · 0 maakt niet uit*) and one row per lid with *Ja*, *Nee*, *Maakt niet uit*, the same marks and own-vote question (*Noor stemde zelf. Toch wijzigen?*). In the app the vote list names *(door Pim)* or *(via de groepslink)*; a vote of the member's own replaces it. A forwarded link lets someone outside the band vote, and with no minimum one tap could decide (band leader's decision, 23 Dec 2026, S89): a vote *via de groepslink* carries *Terugdraaien* beside it for the member and every other voter of the band, one tap, until the proposal is carried out or closed (`DELETE /api/threads/{id}/vote/{member}`); a vote given by name (*door Pim*) or the member's own is not undone this way. *Geen antwoord telt niet mee.* stands under the tally, as on a date (band leader's decision, 23 Dec 2026: silence counts nothing on a vote either; the rule is under Kiezen, *The status is the decision*). The link stays open for votes until the proposal is carried out or closed, also once its standing turned.
- *A set* (M21, band leader 25 Dec 2026: "Groepslink zoals datum"). The passive member opens the set the night before from its line in the group chat, often in the chat app's own browser where there is no session. A set's *Delen* (the button in Meer, and *Naar de groepsapp* in ⋯) now shares the set's line with its group link `/setlijst/…`. It opens without sign-in on the band and the set's name, day and place, *Volgorde* with each song's key and length and the breaks (*2 nummers · 8 min*), and under it every song as a scat sheet: chords, sections and who sings with the singers numbered (*Zang: zanger 1*), never the text, a name or a note. A tap on a title jumps to its sheet. At the bottom, *Speel je in de band? Open de set in de app voor de songtekst en je eigen partij.* with *Open in de app*; a member already signed in on that device lands on the set in the app straight away. Real text and the person's own part come on a personal link: the date's personal brief (§13). Band → Leden → Links lists it as *Setlijst zonder tekst* with the set's name, to revoke; a new *Delen* then makes a new link.
- *Not through a link.* Consent decisions (*Bezetting*, change proposals) and Bandafspraken: judging them means seeing a part, a song or the band's text, which stays behind sign-in, like takes, werklijsten and money.
- *Privacy.* Both pages, and their *Deze link werkt niet meer* page, end with a link to `/privacy`, as every other public page does (S89).
- *When nobody keeps it up.* Nothing is stored for either link (the id with a MAC from the server's link secret); a moved date shows its new day, a past or *geschrapt* date ends its link with that reason, a closed proposal ends its link. A read-only band reads without answering (S46).

| Journey | Path | Taps |
|---|---|---|
| The passive member says whether they come (`passief-kom-je-groepslink`) | the link in the chat → an answer on their row | 2 |
| The passive member votes on a song proposal (`passief-stemmen-groepslink`) | the link in the chat → a vote on their row | 2 |
| The organiser shares a date or a proposal | the date → Delen; the proposal → Delen | 1–2 |
| The passive member reads the set from the chat | the link in the chat → the order and the sheets | 1 |

## 4bc. Opmerkingen op het blad: a pen mark at the word (G25 B5, W26, 23 Dec 2026; DESIGN §4f)

The band leader: *"in de render bij het woord willen zien alsof je met een pennetje iets heb aangemerkt"*, and *"gewoon een woord selecteren en dan een opmerking"*. A remark sits on the rendered sheet at its words, the way a musician pencils a printed part: a ring round one word or chord, a wavy line under several, a caret for a point between words, a bracket over tab bars, a line under a section's name. Beside it, in the same ink, the written line: the writer's initial in a circle, the first words, *· 2* when there are replies; only the initial where the line leaves no room. *Hele band* writes in the red pen, each part in its own pen colour.

- **Say something about a word.** Select it in the render (double click, drag across words, or long press on a phone): a small bar offers **Opmerking** and **Kanttekening**. *Opmerking* draws the mark dashed and opens a field beside it; *Plaatsen* (or Enter) posts it, the mark goes solid, nothing scrolls. *Kanttekening* opens the kanttekening bar on that line.
- **Read and answer.** A tap on the written line opens the remark beside it (at a desk to the right of the written lines, else where it covers no mark; on a phone the pane's width under or over the line, the pane scrolling only as far as needed): who, the part, where ("Refrein · regel 1 · ‘Zout’"), the remark, the replies, *Reageer…*, and **Klaar** (the mark leaves the sheet; *Ongedaan maken* in the toast), **Op het blad zetten** (it becomes the band's kanttekening over its lines, one saved revision, and the remark is settled), **Speel hier** for a take's remark (a range loops until you stop it).
- **Find every remark.** *Opmerkingen n ▾* in the song head (at 390 a speech bubble with the count) lists *Open op het blad* in sheet order, *Zonder plek op het blad* (a take's time without alignment, which plays from the list, and *Plek kwijt*: words that were rewritten, never drawn at a guess) and *Afgerond*.
- **Over part of the original** (G25 B7, W29). Playing along with the song's YouTube or Spotify original (*Luisteren*), a lane sits under the player with the band's remarks on that original: a moment as an avatar, a stretch as a bar. A tap on a stretch repeats it until a second tap or pause; a moment plays from just before it. Under the lane, the remark the playhead is in reads in one line, and a tap opens its thread. The composer under it (*Opmerking bij YouTube 1:12…*, *Van* and *Tot*) writes one at the original's time; a click in the lane is a moment, a drag a stretch. The lane shows only while the clock is the original's: an embed that plays, or a whole Spotify song, never the manual clock or a 30 s preview. Nothing new goes to YouTube or Spotify. When nobody maintains it: the lane is drawn from the remarks on every play; when the band replaces the link, the old link's remarks stay in *Opmerkingen n ▾* (and at their section by the `@` times), never moved onto the new video.
- **From a notice or Overleg** (G25 B10, J6). *Noor noemde je in Zoutwater* opens the song at that remark, its popover open at the mark; a reply to your remark lands on it. A take's remark also loads the take in the dock at its moment, paused, the stretch on repeat: one tap on play loops it. In Overleg's song thread each remark shows where it is (*Refrein · regel 2*, *Opname · 0:48–1:04*, *Plek kwijt*, *Afgerond*); a tap opens the song there.
- **My part.** The sheet and Podium show *Hele band* and my own part's remarks; *Andere partijen* in Opmaak shows all of them. On Podium a tap shows the remark read only; settled remarks never show there.
- **A lane per part** (G25 B8, W35; leader Q3 *"Blad + Podium, eigen rol, tot klaar"*). On a take and on the original's lane, remarks for a part (Sax, 2e stem, Drums) sit in that part's own lane under *Hele band*, in its pen colour and named at the left; my own part first. At a desk every lane is open. On a phone only mine stays open: the others are thin strips with their initial and marks, and *+ 2 rollen* opens them (*Alleen mijn partij* folds them again). A click or drag in a part's lane starts a remark for that part; the composer's chip (*Hele band* or a part of the Bezetting) says for whom, and the toast confirms it (*Geplaatst voor Sax · 0:42*). Selecting words on the sheet gives the same chip, set to the part whose lane the words are in. Journey: `lid-podium-mijn-opmerkingen`.
- **From listening onto the sheet** (G25 B8, W35). Once the band aligned a take or the original with the sheet, a remark said at a time there is drawn on the lines sung then, dotted, its written line starting with *▸ 0:03*; on Podium too, for whoever plays that part, until Klaar. Before the alignment it stays under *Zonder plek op het blad* and plays from there.
- **Never on paper.** Opmerkingen do not print, share or reach a gig sheet; *Op het blad zetten* is the way onto paper.

| Journey | Before | Now, 390 | Now, 1440 |
|---|---|---|---|
| Lies says something about one word (`lid-woord-opmerking`) | not possible: a remark only on a take or a whole section, elsewhere | Song → select the word → Opmerking: 2 | same |
| Lies says something about part of the original (`lid-opmerking-origineel`) | not possible: "over een deel van YouTube" could be said nowhere | Song → Luisteren → YouTube → the composer under its player: 2 | same |

*When nobody maintains it.* Marks are derived on every render from the anchor and the current text; a remark nobody settles stays open; a remark whose words were rewritten leaves the sheet and waits under *Zonder plek op het blad* (*Plek kwijt*).

## 4ab. Offline text (16 Dec 2026, DESIGN §9d)

- **Ik → Instellingen → Dit apparaat.** (A group of its own after U40a, §4ad.) One *Wat er komt offline* switch (default Aan) covers every band where the person is lid or invaller, even bands without a setlist. Off clears all offline band copies. *Nu bijwerken* refreshes them on demand. *Offline kopieën wissen* clears copies while leaving drafts and the device preference in place.
- **Status.** The device panel counts stored songs and setlists for the current band. It labels the browser's estimated space as total Akkoord usage, reports whether the browser granted persistent storage, and links iPhone and iPad users to the installation instructions when appropriate.
- **Badges.** Every setlist and upcoming event has a small status with a line icon. *Klaar voor offline* becomes *Offline beschikbaar* without a connection. *Bezig…* marks incomplete work in progress. *Niet alles offline* includes the reason. No badges for aanhang or when switched off. Rehearsal plans, the planner, Podium, arrangements, personal transpositions, ink and grips work without a connection. Media and conversations need the network.

## 4p. Credits en Buma (removed 16 Dec 2026; DESIGN §9c)

Removed: no *Credits en Buma* page (`/band/rechten`), no credits block or *Credits en rechten* inspector on a song, no *Buma-setlijst* block in Gespeeld and no Buma or credits notices.

### Samen destinations

The inventory follows `main.ts`, `sessionroute.ts` and `bandsession.go`.
Use the receiving member's normal reads. Never forward a raw URL, search,
draft, message, note, song body, calendar response, invite or audio command.
Unrecognized routes stay local until both destination handlers exist.

| Area | Shared reading | Stays local and why |
|---|---|---|
| Vandaag | Each member's dashboard | Personal cards and private tasks belong to the viewer |
| Liedjes and old songs links | List, saved song, pinned version, reader and section on the sheet or in Podium | Imported text, revision previews, editing, search filters and provider actions can expose unsaved work or trigger requests |
| Setlijsten | List, saved set, timeline and listening row, validated slot and section, including breaks | Unsaved performance queues have no stable band revision. A follower can use the regular sheet or open Podium locally |
| Agenda and Repetitie | Calendar, month, day, event link and rehearsal by band event ID | Availability, responses, invite forms, recording prompts and edits change data. A followed visit leaves the unread badge alone |
| Oefenen | Entry page showing the viewer's own practice | Assignments, worklist filters and drills are personal |
| Opnames | Library, shared recording or take, session night and shared album. Old batch links resolve to the night. A chapter or waveform cue marks the section and can position the idle view | Private rounds, helper access, recording studio, upload, review actions and personal filters stay local. No automatic playback, player seek or read receipt |
| Grepen | Library and band collection | Personal and unsynced collections have no shared identity |
| Band | Profile, statistics, podium, stage plan, members, learning list, agreements, history and pot | Settings and edit forms are administrative or contain drafts |
| Scene | Uitagenda, permitted event, board, visible post, musicians, bands and permitted card | My posts, saved searches and writing or editing a post are personal. Former Scene links resolve through the router first |
| Overleg and Pleinen | None | A visit may mark a conversation read and the audience can differ per channel or account |
| Over, Afspraken and Nieuw | Read pages, keeping the viewer's news marker | Acknowledgements and reporting require personal action |
| Ik, Beheer, Aanvragen | None | Account details, moderation, approvals and server settings have different audiences |
| Agenda, Wacht and Afscheid | None | Tier-specific views outside full-member sessions |
| Signed-out, public, share, claim, login, import, invitation and band-switch links | None | Different identities, credentials, redemption or other side effects |

The browser journey in `followset.mjs` begins with an empty band. It uses
a second device for one member to check independent pause, follows Back,
then exercises a saved set, takeover, manual turns and an interrupted
return. The pure route tests and Go tests cover the vocabulary and
authorization boundaries. Physical audio output remains a separate check.

### Helping at a gig

Open **Taken** on a confirmed gig in the Agenda. A host posts a
role and can copy a one-use invitation. The musician signs in, checks the
band, day and role, and chooses whether to apply. The host opens the bell
notice to confirm one applicant or keep a reserve. Replacing a helper asks
for confirmation. Return through **Ik → Mijn klussen bij optredens**. The online
dialog clears private content when hidden and checks access on return.

Under **Band → Leden → Vaste crew**, a member chooses a role and sends a
single-use link. The recipient signs in and requests that role. A member
checks the name and confirms. The role grants access to the band's gig dates
without musician membership. Under **Taken** the host can ask a regular
helper. The helper answers and the host confirms the assignment. Only then
can they read instructions, contact details and selected files.

For a sound engineer, **Techniek delen** releases the plan for that gig only.
The band can withdraw the release separately. **Ik → Mijn klussen** combines
the dates and assignments across bands with a local filter. Leaving one crew
role reopens its assignments and preserves other roles and memberships.

A full member uses **Herinner** in a Agenda slot or open proposal. The
recipient lands on that day part or proposal and can answer there.
**Ik → Instellingen** separates the band's bell preference from reminder
notifications on this device.

### Propose a part

From Bezetting, add or edit a part and choose *Voorstellen* instead of the default direct save. From *Overleg → Onderwerpen en voorstellen → Bezetting voorstellen*, select a song, then the part. The latter path starts in proposal mode. The proposed deadline defaults to two days ahead and uses the device’s local time.

Use *Voorstellen* to find an active or completed decision. Compare the current and proposed assignments, respond, retract a response or mute the thread. After *Bezwaar* the composer receives focus. A member can open the same Bezetting from the proposal and undo an applied change if its base is current. The deadline runs on the server. Offline replies are never queued as consent.

### Song and set agreements

A member can choose *Voorstel met deadline* in a song's Overleg, in a
setlist's *Meer* menu, in *Overleg → Onderwerpen* or from the menu of a
band message. The last route opens a separate topic for full members.
The original conversation keeps its audience and replies. No message is copied.

For a song, choose the key, tempo, ending, a shared reference take or
*Niet meer spelen*. The first three update the Bandversie. An ending is
a single *Einde* entry in Notes. Other notes remain in place. A setlist
question moves or removes one occurrence, or inserts a song. The agreed
change is shown alongside the deadline, objections and the names of the
members who have yet to vote. *Herinner* is manual and limited to once
a day per question. *Terugdraaien* checks the exact resulting version.

### Equipment inside a band

Open *Band → Spullen* to add one item, choose personal or band ownership and request dates. A band's own rehearsal room slot on the rehearsal offers *Spullen lenen* with the day prefilled. The inventory shows reservations separately from physical custody. *Vandaag* links to the relevant item for requests, pickup and returns. Confirm *Meegeven* at pickup. The borrower needs a different full member to confirm *Terug ontvangen*. Expand *Recente aanvragen* to see who confirmed. Stock and loans stay within this band.

### What the band needs from a room

At a gig the appointment uses the same checklist. Its starting quantities come from
the band profile and the people playing. Unconfirmed offers do not add equipment.
No rehearsal overrides or rehearsal room bookings are carried into a gig. Members
record venue supplies and assign carriers for that date. Open a line and choose
*Aantallen verdelen* to enter how many the venue provides and who brings the
band’s share. For three monitors with one from each, one remains open.
A released technical view
contains only standard equipment labels and counts. Custom labels, names and
loans stay with the band.

A member books a rehearsal room and must say how many amplifiers, vocal microphones and extras the band needs. Open the rehearsal's page (*Planner → the day → Afspraak openen*, or Vandaag → Straks; §4ak). The block *Wat we nodig hebben* sits below place and time. It is derived from who said *kan* and what they play: the Bezetting of the evening's agenda or set, otherwise their *Vast* roles. *Misschien* is counted apart (an asterisk and "+1 misschien"). One vocal mic per person with lead or backing vocals; one drum kit per evening.

- **Once per band.** *Band → Spullen → Wat we meestal nodig hebben* lists every role in the band. A role name pre-fills a suggestion (gitaar: 1 gitaarversterker), which the band confirms. *Altijd erbij* holds fixed extras such as monitors or a spare mic. With a Podiumplan, *Overnemen uit podiumplan* first shows its counts and the surplus, then adds the surplus as fixed extras. A role not set up shows *wat is nodig?* in the block and counts nothing.
- **Once per person.** *Ik → Mijn profiel → Wat neem je zelf mee?* has checkboxes per role, from the band profile: *Mijn eigen versterker*, *Mijn eigen microfoon*, for drums *Bekkens*, *Snare*, *Voetpedaal*. Only the member sets their own. The line then says *Cas neemt mee*, and a kit reads *drumstel zonder bekkens en snare*.
- **Per evening.** Tap a line for its sheet: the count for this evening, *Wie regelt het?* (the room has it, ask the room, still to arrange, or a named member brings it), *Terug naar afgeleid* and *Weghalen voor deze avond*. *+ Extra* adds anything (congas) with who brings it. *Wie telt mee* overrides one person's planner answer. The next rehearsal starts from this one: extras, removed lines and counts carry over until removed. A line whose count was changed stays even when nobody who uses it comes, marked *Niemand meer die dit gebruikt*, so the member removes it; room answers and who brings what stay with their evening. Two devices that change different lines both keep theirs; the same line asks which to keep.
- **Asking the room.** *Lijst voor de ruimte kopiëren* copies plain text with the date, time, number of people and counts only, never names: *Graag aanwezig*, *Nemen we zelf mee* and, with maybes, how much more if they come. Akkoord sends nothing. *Ja, gevraagd* keeps the text with date and name. If attendance changes later, *Gewijzigd sinds je het vroeg* lists the difference (1 zangmicrofoon op de PA minder) with *Nieuwe lijst kopiëren*.
- **The shared room.** On the rehearsal page, a shared room has *Wat staat er*: one list every band in the room sees and edits. When the band booked that room on the rehearsal's day, lines it covers read *Ruimte heeft*. The other bands never see the band's lines, names or attendance.
- **Reminders.** A rehearsal card in Agenda shows *Spullen: n regelen* or *Spullen geregeld*. *Vandaag* shows *Spullen regelen · day* to the member who asked the room (else who planned the rehearsal) while lines are open within a week.
- **Who.** Full members change the profile and every evening. A stand-in reads the list and sets only what they bring. Aanhang and other bands see nothing. Gigs are not covered yet.
