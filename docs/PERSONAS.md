# Personas, stakeholders and journeys

Status: **design reference, 18 Dec 2026; statuses checked against the code on 19 Dec 2026.** This is the one place that lists every
kind of person or party around a band on an Akkoord server. It covers how they
arrive, what they may do, who they deal with and how they leave. It describes
existing rules and does not replace them. The rules live in [DESIGN.md](DESIGN.md),
[UX.md](UX.md) (its workflow map places each flow of §4 under a domain), [BANDS.md](BANDS.md) and the code. Where this file and the code
disagree, the code wins and this file is wrong.

Names are fictional. *De Wolven* and *Koperkapel* are the example bands used across the docs.

**Status words.**
- **Built** means on master, with a code reference.
- **Designed** means a written design, or a build that is in review and not on master.
- **Missing** means neither exists.

Code references point at the route registration or the rule (`file.go:line`) at master `de3a2a7d`.

## What a persona entry contains

Every entry has the same eleven fields, in this order:

1. **Who.** One line with a fictional example person.
2. **Goals.** What they want from band life, not from the software.
3. **Pain points.** What goes wrong or is hard for them, in band life and on the platform.
4. **Current solutions outside Akkoord.** WhatsApp, spreadsheets, e-mail, paper, other apps.
5. **What Akkoord offers today.** With doc and code references and a status (built, designed or missing).
6. **How we can improve.** Concrete proposals, most valuable first.
7. **Entry points.** How they arrive, whether they are invited and whether they need an account.
8. **Rights and limits.** Tier or role, what they can see and do, and where the server enforces it.
9. **Interactions.** Which other personas they deal with, and through which feature.
10. **Exit.** How they leave, pause or return, what they can take along, and what is deleted or kept.
11. **Open questions.** Product questions that are not settled yet.

After the entries come the stakeholder interaction matrix (§3) and short
journeys per persona (§4), each ending with its exit.

## 1. The ground rules every persona meets

- **No open sign-up** (DESIGN §6.4). An account comes only from an invite, a device code, sign-in or reclaim, or an approved *Band aanvragen*. Nobody can make an account without a band.
- **The tier is per band** (`members.tier`, DESIGN §10.2, BANDS §17). One person can be *lid* in one band, *invaller* in another and *aanhang* in a third. The server denies by default: `internal/server/tiers.go:57` (`personalRoutes`), `:80` (`aanhangRoutes`), `:117` (`oudLidRoutes`), `:131` (`lidOnly`).
- **Lyrics never leave a band unauthenticated** (AGENTS rule 1). Every public or cross-band surface gets scat or titles only.
- **Everything stays, only the login goes** (DESIGN §6.7). Leaving or deleting keeps the band's history attributed. Personal and band exports exist.
- **Dutch first.** The interface also speaks English, German and French: onboarding and the shell first, the rest area by area (DESIGN §14; see Non-Dutch speaker).

---

## 2. Persona catalogue

### 2.1 Band founder

1. **Who.** Noor, 34, sings and plays keys, and starts De Wolven with three friends from a WhatsApp group.
2. **Goals.** Get songs, sets and rehearsals out of the chat and paper folders. Get the others on board without effort.
3. **Pain points.** Chord sheets in five formats. Nobody knows which version is current. Rehearsal dates get lost in the chat. She does all the admin. On the platform, she has to find an existing member or wait for an operator to approve her band. First-run is empty.
4. **Current solutions outside Akkoord.** WhatsApp group, Google Drive folder of PDFs, a doodle poll, a paper setlist.
5. **What Akkoord offers today.**
   - Band aanvragen form with proof of work and a private status code. Built: `bandrequests.go:58-61`, `web/src/app/aanvraag.ts`, DESIGN §6.4.
   - Nieuwe band beginnen for an existing account. Built: `bands.go:113` with the rule in `store/admin.go:926`.
   - Invites per tier with a number check. Built: `members.go:290` and `:44`.
   - Sample songs. Built: DESIGN §4c.
   - Song import with preview. Built: docs/IMPORT.md.
   - Moment cards that teach at the right time. Built: DESIGN §10.13.
6. **How we can improve.**
   1. A guided first week that ends with "three members joined and one rehearsal planned". The product tour is queued.
   2. Bulk import of a folder of sheets straight from the first-run screen.
   3. A clearer status on the request page while she waits.
7. **Entry points.** An invite from someone who already uses the server, or *Band aanvragen* on `/aanvragen` (no account needed, operator approval), or a setup link from the operator on a new server.
8. **Rights and limits.** First lid of the band. Can do everything a lid can (§2.2). Limited to a few new bands a week per account, and subject to the server's pause and allowlist (`store/admin.go:926`).
9. **Interactions.**
   - Operator: approval of the request.
   - Future lids, invallers and aanhang: invites.
   - Other bands: directory, spaces.
10. **Exit.** As a lid (§2.2). If she is the only lid she must hand over or accept that the band becomes read-only (`datarights.go:168`, DESIGN §6.7 *Last lid*).
11. **Open questions.** Should a request carry a short "why this server" note for the operator? (Designed as a free note today.)

### 2.2 Lid (band member)

1. **Who.** Bram, 41, bass player in De Wolven for six years.
2. **Goals.** Know what to practise and when to show up. Have the right chart on stage, hear last week's take and settle money fairly.
3. **Pain points.**
   - Chat noise hides decisions.
   - Last-minute cancellations.
   - Unclear who paid for the room.
   - Gear forgotten.
   - Repeating the same room needs to every rehearsal room.
   - On the platform: many features, so finding the one action can take a while. Some tasks only work online.
4. **Current solutions outside Akkoord.** WhatsApp, Tikkie and a spreadsheet for money, phone camera recordings in a shared Google Photos album, printed charts.
5. **What Akkoord offers today.** All built unless marked.
   - Songs, revisions and versions (DESIGN §4, §4b).
   - Setlists, planner with availability, rehearsal plan (DESIGN §9 Rehearsal plan).
   - Recordings with private sources (DESIGN §9).
   - Overleg channels and proposals (DESIGN §10).
   - The band pot and Wie betaalde wat (DESIGN §10.6, §10.7).
   - Equipment loans in Band → Spullen (`/api/gear`, lid only, `tiers.go:131`).
   - Gig pack and Podiumplan (DESIGN §13).
   - Offline text library (DESIGN §9d).
   - Browser notifications (DESIGN §10.8).
   - Room needs per rehearsal, one copyable list for the room with counts and no names. Built: DESIGN §10.6b, `web/src/app/needs.ts`.
   - E-mail notices and the *Weekoverzicht* for members who opt in with a confirmed address. Built: DESIGN §10.15.
   - Vandaag as the start page for everyone signed in. Built: UX §4ad.
6. **How we can improve.**
   1. Vandaag as weighted tiles per person (UX §4af, §4ag; designed).
   2. Reminders for a member who waits for approval (missing, §3).
7. **Entry points.** A lid invite (`POST /api/invites`, `members.go:290`), a raise from invaller (`PUT /api/members/{id}/tier`, `server.go:255`), approval by a second lid when the band chose four eyes (DESIGN §10.2), or waking a resting band.
8. **Rights and limits.**
   - Everything in the band, including invites, approvals, tiers, removal, settings, money, the band page and the band export (`lidOnly`, `tiers.go:131`).
   - Cannot see another band's pot or songs except through shared spaces and copies (BANDS §14).
   - The band always keeps one lid (409 `last_lid`).
9. **Interactions.**
   - Every tier in the band.
   - Other bands: spaces, shared costs, shared rooms.
   - Crew helpers: Taken.
   - Sound engineer: Podiumplan link.
   - Operator: plan requests, Contact met beheer.
10. **Exit.**
    - Overdracht with per-song ink choices (keep, give, take), then oud-lid (`lineup.go:45`, DESIGN §10.2b).
    - Or vote to rest the band (`lineup.go:61`).
    - Or delete the account (`datarights.go:168`).
    - Takes along the personal export (`datarights.go:49`) and the band export while still lid (`export.go:206`).
    - Songs, messages and takes stay with the band under the person's name.
11. **Open questions.** Should a lid be able to hand over "band contact person" duties explicitly (today any lid is equal)?

### 2.3 Invaller (stand-in)

1. **Who.** Vera, 29, drummer who plays in her own band and fills in for De Wolven three times a year.
2. **Goals.** Get the set, the charts, the reference takes and the times for one gig quickly. Not be pulled into internal band politics.
3. **Pain points.**
   - Charts arrive as phone photos the night before.
   - She doesn't know which version of a song the band plays.
   - Fee and travel costs are vague.
   - Too many band chats.
   - On the platform: one more band in the switcher, and she keeps full access long after the gig unless someone lowers her tier or gives her an end date.
4. **Current solutions outside Akkoord.** WhatsApp DM with the leader, a Dropbox link of mp3s, a PDF setlist, a bank transfer.
5. **What Akkoord offers today.**
   - Invaller tier (DESIGN §10.2): songs with lyrics, setlists, planner, practice, recordings, Overleg except *Alleen leden*. Built: `tiers.go`.
   - Leerlijst with the predecessor's part (DESIGN §10.2b). Built: `lineup.go:58`.
   - Invaller zoeken, the invallerlijst opt-in and the jam call (DESIGN §10.11). Built: `invaller.go:35-43`.
   - Trial invite as invaller from a match. Built: `web/src/app/trialinvite.ts`.
   - Pot lines filtered to her own share (`store.PotView`, DESIGN §10.6).
   - Across bands: one account and one agenda (BANDS §16, §17).
   - An optional end date ("tot en met 14 maart") on the invaller invite or later on her row in Band → Leden. The day after, she is aanhang or oud-lid, as the lid chose. She and the lids get a notice three days before, and a lid can move or remove the date. Built: DESIGN §10.2c, `invallerend.go`.
6. **How we can improve.**
   1. A one-screen gig brief for an invaller: set, versions, times, fee line.
   2. Show her what the band expects (Bandafspraken) on joining, not only on leaving.
7. **Entry points.** An invaller invite from a lid, often after Invaller zoeken, a Prikbord reaction, a Muzikantkaart or a jam. Needs an account. If she has none, the invite creates one.
8. **Rights and limits.**
   - Full musical access, no band management (`lidOnly`).
   - Can leave on her own (`lineup.go:107`: "a lid, or the member themselves").
   - Can start a band.
   - Visible to the band's lids in Leden.
9. **Interactions.**
   - Lids: invite, Leerlijst, pot.
   - Other members: Overleg, planner.
   - Bands looking for a stand-in: invallerlijst.
   - Other musicians: Muzikantkaart, Gesprekken.
10. **Exit.** As a lid. Overdracht makes her oud-lid of that band only, and her other bands are untouched (BANDS §17). Takes the personal export. With an end date the exit happens by itself: aanhang, or oud-lid through the Overdracht with its defaults. Without one, access stays until a lid lowers her tier.
11. **Open questions.** Should an invaller membership expire by default after the last gig she was asked for? Today the end date is optional and empty by default.

### 2.4 Aanhang (fan, partner, friend, groupie)

1. **Who.** Joris, partner of the singer. Lotte, a fan who never misses a gig.
2. **Goals.** Know when and where the band plays, hear new takes, chat with the band a little, help carry gear.
3. **Pain points.**
   - Gig info in a Facebook event nobody updates.
   - Fans are not allowed in the band chat, yet the band wants them close.
   - On the platform: invitation only, no way to ask to join (now *Aanhang worden*, see 6).
   - Could not leave a band's aanhang on their own (now *Niet meer volgen*, see 10).
4. **Current solutions outside Akkoord.** Instagram, a Facebook event, a separate WhatsApp "fans" group, word of mouth.
5. **What Akkoord offers today.**
   - Aanhang tier: the Aanhang channel, gigs with setlist titles, takes marked *Voor aanhang*, nights marked for aanhang, the scene agenda, the pleinen only with the Muzikantkaart on (musicians only, 20 Dec 2026), RSVP as publiek, Wie betaalde wat for events they attended (`aanhangRoutes`, `tiers.go:80`; DESIGN §10.2, UX §4i). Built.
   - `TestAanhangNeverGetsLyrics` guards the lyric boundary.
   - Crew Taken at a gig are open to aanhang (`GET/POST /api/crew` in `aanhangRoutes`).
6. **How we can improve.**
   1. *Niet meer volgen*: let aanhang leave a band themselves. Built: the band menu, `POST /api/band/leave` (`server/tiers.go`, `store/home.go` `LeaveBand`).
   2. *Aanhang worden* on the public band page, approved by a lid. Built: `/p/{slug}` button, `/aanhang/{slug}` (`web/src/app/fanjoin.ts`), `server/fanrequests.go`, `store/home.go` `RequestAanhang`; proof of work, three requests per client a day, at most 20 open per band, no answer that tells a member from a stranger; the lid sees it in Band → Leden with the note.
   3. Fan-friendly notices (new gig only) by e-mail for people without the app.
7. **Entry points.** An aanhang invite from a lid (admits at once after the number check, DESIGN §10.2). *Aanhang worden* on the public band page: a request a lid approves (built).
8. **Rights and limits.**
   - Never lyrics, rehearsals, notes or other members' answers. The server filters each allowed route (DESIGN §10.2).
   - Has the account's home as themselves: Muzikantkaart, Prikbord (no band posts), invallerlijst and Gesprekken (`homeRoutes`, `server/tiers.go`; built).
   - Can start a band of their own (`store/admin.go:926`).
9. **Interactions.**
   - The band: the Aanhang channel, gigs, takes.
   - Other aanhang and scene: pleinen, scene events.
   - Hosts: crew Taken.
10. **Exit.**
    - *Niet meer volgen* in the band menu (built): out of that band only, other bands untouched. With no band left they stay signed in with an empty home: Ik and how to get back into a band.
    - A lid can still remove them, or they delete the whole account.
    - Personal export works (`personalRoutes`).
11. **Open questions.** Is a fan a band member at all, or a follower of a band? Should following ever be public?

### 2.5 Waiting member (wacht)

1. **Who.** Kees, invited as invaller to Koperkapel, waiting for a second lid to approve.
2. **Goals.** Get in, or know quickly that he won't.
3. **Pain points.** Silence: he sees *Wacht op goedkeuring* and nothing else. He cannot withdraw. A rejection removes him without a message of his own.
4. **Current solutions outside Akkoord.** He messages the lid who invited him on WhatsApp.
5. **What Akkoord offers today.**
   - The wacht tier with personal routes only. Built: `tiers.go:57`, DESIGN §10.2.
   - The page opens by itself once approved (UX §4i).
   - Lids get an approval notice.
   - **A join request stays until someone decides** (band leader's decision, 20 Dec 2026; DESIGN §6). Bo asks on Friday night through an invite link; reopening Akkoord shows *Je aanvraag bij {band} wacht*, the check number, *Gevraagd op vrijdag …* and *Verzoek intrekken*. On Saturday afternoon the leader still finds it under Band → Leden, after each lid got one reminder in the bell a day after the request.
6. **How we can improve.**
   1. *Verzoek intrekken* for the waiting person. Built: a button on the waiting screen and in the band menu (`POST /api/band/leave`).
   2. A visible "asked on…, by…" line (built for a join request: *Gevraagd op …*). No automatic expiry: a request stays until someone decides (band leader, 20 Dec 2026).
   3. A reminder to the lids. Built for a join request: one notice after a day.
7. **Entry points.** An invaller or lid invite in a band with *Een tweede lid keurt goed*. Joining with an approval invite (`/api/claim`, `links.go:24`).
8. **Rights and limits.** Nothing of the band: Ik, devices, privacy, export and delete only. Cannot start a band (`store/admin.go:928`) unless he is approved somewhere else.
9. **Interactions.** Lids of the band (approval). Nobody else.
10. **Exit.** Rejection removes him. He withdraws himself with *Verzoek intrekken* (built); with no other band he stays signed in with an empty home (Ik). He can delete the account.
11. **Open questions.** None: a wait lasts until someone decides (band leader, 20 Dec 2026).

### 2.6 Musician without a band

1. **Who.** Femke, 23, guitarist who just moved to a new city, or Sanne after her band stopped.
2. **Goals.** Find people to play with, a jam, a band looking for a guitarist, or occasional stand-in work.
3. **Pain points.**
   - Facebook groups and Marktplaats ads are noisy and unsafe.
   - No way to show what she plays without a band.
   - On the platform she cannot enter without a band (newcomers by invitation). Once let in, her home stays when her bands end (see 8).
4. **Current solutions outside Akkoord.** Facebook "muzikanten gezocht" groups, Marktplaats, a poster in the rehearsal studio, open mic nights, friends of friends.
5. **What Akkoord offers today.**
   - Muzikantkaart. Built: `bandpage.go:38-41`, DESIGN §6.6.
   - Prikbord posts and saved searches. Built: `prikbord.go:46-62`, DESIGN §10.9.
   - The invallerlijst opt-in. Built: `invaller.go:35`.
   - Open jams. Built: DESIGN §7.0.2.
   - "Nog eens samen spelen?" Built: `samen.go:23`.
   - Contact requests. Built: `trust.go:169`.
   - **A home without a band** (built, band leader's decision 18 Dec 2026): anyone the server ever let in (a membership in any tier but wacht, now or before; also in no band at all, U35) keeps the Muzikantkaart (editable) with its own recordings, Prikbord as herself, the invallerlijst, Gesprekken with reactions, contact requests from her card and the pleinen open to everyone. The server grants these on the account, not on the open band's tier (`homeRoutes`, `homeMember`, `server/tiers.go`). She speaks as herself: no band labels, no band posts, no jam calls. The Afscheid page links to the home.
   - A brand-new bandless musician still has **no entry** except someone inviting her, asking to become aanhang on a band page, or requesting a band of her own (newcomers by invitation only).
6. **How we can improve.**
   1. A personal "solo" membership: every account keeps a minimal home where the Muzikantkaart, Prikbord, invallerlijst and Gesprekken stay usable without a band. Built for accounts that keep any membership (oud-lid, aanhang).
   2. An invite type "Muzikant op deze server" that a lid or an operator gives, without band access.
   3. Keep the Muzikantkaart and Gesprekken working for someone whose bands all ended. Built (as oud-lid).
7. **Entry points.** Today:
   - an invaller or aanhang invite from a band she met elsewhere;
   - a jam host's invite;
   - starting a one-person band through *Band aanvragen* (a workaround).
8. **Rights and limits.** In a band, her tier there. As oud-lid only: personal routes, the afscheidsmap, and her home (Muzikantkaart, Prikbord, invallerlijst, Gesprekken); she can still start a band. A card photo needs a lid or invaller band.
9. **Interactions.**
   - Bands looking for players: Prikbord, invallerlijst.
   - Other musicians: Muzikantkaart, Gesprekken, jams.
   - Jam hosts: RSVP meespelen.
10. **Exit.** Deleting the account. The Muzikantkaart disappears with it.
11. **Open questions.** Should the server welcome musicians without a band at all, or stay band-first? See the private notes for the question to the band leader.

### 2.7 Multi-band musician

1. **Who.** Anna, lid of De Wolven, invaller in Koperkapel, aanhang of her brother's band.
2. **Goals.** One agenda across bands, no double bookings, one login, keep each band's material apart.
3. **Pain points.**
   - Clashing rehearsals.
   - Telling band B she cannot come because of band A without naming A.
   - Many chats.
   - On the platform: switching bands, notices from several bands, availability entered twice.
4. **Current solutions outside Akkoord.** A personal Google Calendar, colour-coded. Several WhatsApp groups.
5. **What Akkoord offers today.** Built unless marked.
   - One account, many members, the band switcher (BANDS §16).
   - Tier per band (BANDS §17).
   - Ik → Agenda across bands with clashes.
   - Automatic answers across bands (DESIGN §7.0.1, BANDS §13.5).
   - Person blocks cover all bands (DESIGN §10.5).
   - Gesprekken follow the person across bands (DESIGN §10.10).
   - Copy a song between bands where she is full (BANDS §14).
   - Muzikantkaart shows only the bands she ticks (BANDS §20).
   - Another band sees only *bezet* for a date taken in one of her bands; per band she may let it see the band's name (Ik → Instellingen → Privacy → *Bezet bij je andere bands*, off by default; band leader's decision, 20 Dec 2026).
6. **How we can improve.**
   1. A combined notice inbox across bands with per-band muting.
   2. A personal `.ics` feed across bands with each band's tier applied (built: Ik → Agenda → *Abonneren*, DESIGN §7.0.1).
7. **Entry points.** Each band invites her separately. Signing in once opens every band (BANDS §15, §18).
8. **Rights and limits.** Per band, never mixed. Band reclaim moves one membership, never the account (BANDS §18).
9. **Interactions.** All bands she is in. Other bands only ever learn "busy", not where, unless she shows a band by name.
10. **Exit.** Per band, independently (BANDS §17, *Oud-lid* per band). Account deletion ends all memberships at once.
11. **Open questions.** None open beyond BANDS §13.

### 2.8 Ex-member (oud-lid) and the resting band

1. **Who.** Sanne, drummer who left De Wolven after eight years. Also the whole of Koperkapel while it rests.
2. **Goals.** Leave without a fight, keep her own recordings and notes, keep some memory, maybe come back for a reunion.
3. **Pain points.**
   - Disputes about recordings, name and money.
   - Losing access to everything at once.
   - Knowing what she keeps after her last band ends (see 2.6).
4. **Current solutions outside Akkoord.** Downloading what she can before being removed from the Drive. Leaving the WhatsApp group in silence.
5. **What Akkoord offers today.** All built.
   - Overdracht with per-song ink choices and a takeaway (DESIGN §10.2b, `lineup.go:44-53`).
   - Oud-lid tier with the Afscheid page, own recordings and photos while the afscheidsmap is open, the Bandafspraken and the Kroniek of a resting band (`oudLidRoutes`, `tiers.go:117`).
   - Resting by majority, waking by two former lids (`lineup.go:61-64`).
   - Personal export and an account home with the Muzikantkaart, Scene and Gesprekken even after her last band ends (UX §4q3).
6. **How we can improve.**
   1. A clear moment when the afscheidsmap closes, with a last-download notice.
   2. *Reünie* invitations for one gig without waking the whole band.
7. **Entry points.** Becomes oud-lid through Overdracht. Returns through a new invite or by waking the band.
8. **Rights and limits.** Nothing current of the band (`oudLidGate`). Counted for waking, not for other votes.
9. **Interactions.** Former bandmates: wake vote, Kroniek. Nobody else through that band.
10. **Exit.** Already out. Full deletion through Account verwijderen, which runs the same farewell per band as the Overdracht (ink choices) and lets her choose per band whether her name stays in that band's history or becomes "Oud-lid" (DESIGN §6.7). A band can also close permanently. In Band → Instellingen → Band opheffen (`/band/instellingen#opheffen`), a lid proposes closure after a recent band export. Unanimous agreement starts 30 read-only days before deletion. Each account keeps its personal home.
11. **Open questions.** None on the name: the person chooses it at deletion (band leader, 18 Dec 2026).

### 2.9 Minor (under 16): not on Akkoord

Decided 18 Dec 2026: Akkoord is for people of 16 and older (DESIGN §10.5a). There are no rules for minors because there are no minor accounts.

1. **Who.** Mila, 15, plays keys in a school band whose teacher would like to use Akkoord.
2. **Goals.** Practise with her band. Not be contacted by strangers.
3. **Pain points.** Parents worry about contact with adults. A per-member age mark with exceptions everywhere (contact, invallerlijst, Prikbord, repertoire, samen spelen, crew, mediation) was friction for every band and still left consent open.
4. **Current solutions outside Akkoord.** The school's own platform, a WhatsApp group run by the teacher, parents in the loop by phone.
5. **What Akkoord offers today.**
   - Every way in that makes an account asks *Ik ben 16 jaar of ouder* and keeps the date (invitation, Band aanvragen; `accounts.age16_at`). No date of birth.
   - Onze afspraken states the rule (the one place); the tick links there, and the privacy statement lists only that the declaration date is kept.
   - *Melden* → *Jonger dan 16*; Beheer can then remove the account with the same removal as Account verwijderen.
   - The old *jonger dan 16* mark and all its exceptions are gone; an old mark only shows in the person's export.
6. **How we can improve.** Youth bands and music schools (teachers, schools, parents, under-16 players) are a separate persona to work out properly (U22): whether and how Akkoord could serve them without bringing back the friction removed here.
   - **Lesbrief** (built 18 Dec 2026, route (c) of U22). Mila still gets no account. Her teacher, a lid of his lesson band, opens a setlist and makes a *Lesbrief* link (UX §4s, DESIGN §13): times, place, the songs with chord charts per instrument and his own practice take, for her and her parents to open signed out. Never lyrics (he prints them), names or photos. A recording of the lesson goes along only after he confirms the parents' consent, kept with who ticked it and when. The link expires and he can revoke it.
7. **Entry points.** None for an account: the tick is required. Without one, a Lesbrief link from the teacher.
8. **Rights and limits.** Not applicable.
9. **Interactions.** Not applicable.
10. **Exit.** A report *Jonger dan 16* and removal by the admin. What she made stays with the band under her name.
11. **Open questions.** See U22.

### 2.10 Crew helper at a gig

1. **Who.** Ruben, does the door and the merch table for a friend's band, and takes photos.
2. **Goals.** Know when and where to be, what the job is and whom to call.
3. **Pain points.** Last-minute "can you do the door?" messages. No idea of the timetable. Photos shared in five places.
4. **Current solutions outside Akkoord.** WhatsApp, a printed run sheet, AirDrop.
5. **What Akkoord offers today.**
   - Taken on a confirmed gig: a host posts a role, copies a one-use invitation, confirms one applicant or keeps a reserve. The helper returns through Ik → Mijn taken bij optredens.
   - Built: `crew.go:70-74`, UX "Helping at a gig". Open to aanhang and to accounts of other bands (`Outside`).
   - Event media through `crew_media.go`.
6. **How we can improve.**
   1. A helper without any account (a time-limited link with only times, place and contact).
   2. Reuse trusted helpers across gigs ("vaste ploeg").
7. **Entry points.** A one-use crew invitation, or as aanhang of the band. Needs an account today.
8. **Rights and limits.** Only the job's brief, times, contact, stage plot if shared, titles. Never lyrics or private recordings. Least access by design.
9. **Interactions.** The host band's lids. Other helpers of the same gig.
10. **Exit.** The job ends with the gig. Removal or cancel by the host. Their account follows the normal rules.
11. **Open questions.** Should a crew role exist without any account (see the sound engineer)?

### 2.11 Sound engineer (usually no account)

1. **Who.** Daan, house technician at a small venue. Gets ten bands a month.
2. **Goals.** A stage plot and input list in time, one contact, set times.
3. **Pain points.** Bands send nothing, or a photo of a napkin. He gets a different format every time and it changes on the day.
4. **Current solutions outside Akkoord.** E-mail with a PDF, a phone call on the afternoon, his own template.
5. **What Akkoord offers today.** *Podiumplan voor de geluidsman*: a revocable read-only link `/podiumplan/{token}` with the grid, the input list and the note. Built: `server.go:217`, `gig.go:311` (built from the plot only, so no lyrics or contacts), DESIGN §13.
6. **How we can improve.**
   1. Include set times and a changeover in the same link.
   2. Show "changed since you opened it" for the engineer.
   3. A printable one-pager.
7. **Entry points.** A link from a band member. No account.
8. **Rights and limits.** Exactly one stage plot, read-only, until revoked.
9. **Interactions.** The band (through the link). The organiser, outside Akkoord.
10. **Exit.** The link is revoked or forgotten. Nothing about him is stored.
11. **Open questions.** None.

### 2.12 Organiser without an account

1. **Who.** Ilse, board member of a student association that wants two bands for its winter party. Or a café owner.
2. **Goals.** A fitting line-up for a date and place, sound arranged, clear agreements, no endless mailing.
3. **Pain points.**
   - She doesn't know which local bands exist, are free and fit.
   - Sound and backline arranged separately.
   - Agreements in loose mails.
   - The board changes every year and knowledge leaves with it.
4. **Current solutions outside Akkoord.** Booking sites, friends of friends, Instagram DMs, e-mail, spreadsheets.
5. **What Akkoord offers today.**
   - Public band pages `/p/{slug}` and the public agenda `/uitagenda` with `.ics` and RSS. Built: `publicpage.go:45-48`, `publicagenda.go:34-36`.
   - No direct contact path to a band on purpose (DESIGN §6.6: no anonymous requests); *Vraag het de band* on a public page only where the band opted in (`publicpage.go`, `POST /p/{slug}/vraag`).
   - The mediated evening, first slice. Built: DESIGN §10.14, `server/mediation.go`, `web/src/app/avond.ts`. The public form `/avond` with proof of work, a private request code and a status page; the proposal and the agreement card (*Afspraken van de avond*), where she confirms her own line, answers *Zo is het goed*, *Ik wil iets anders* or *Toch niet*.
   - Not in the slice: organiser e-mail, organiser accounts, the run sheet, rooms and gear columns.
6. **How we can improve.**
   1. E-mail to the organiser (the `notifyOrganiser` hook exists).
   2. An organisation that survives a board change.
   3. A run sheet she can open without an account.
7. **Entry points.** `/avond` (built); planned: a link under the public agenda, a partner's link.
8. **Rights and limits.** Her own request through its code, the composed proposal (band names and public pages, never members, setlists or planners), her line on the agreement card. Scat and titles only, never lyrics.
9. **Interactions.** Mediator (built). Bands (through the mediator). Sound engineer and venue (outside Akkoord).
10. **Exit.** *Toch niet* cancels; the request expires, or the evening ends. *Aanvraag verwijderen* on the status page deletes the request and the contact details she gave (U39); bands that already answered see *Verwijderd door de organisator*.
11. **Open questions.** Must she verify by e-mail, by phone with the mediator, or both?

### 2.13 Mediator

1. **Who.** Mehmet, who knows the local scene and puts evenings together for organisers.
2. **Goals.** See requests with what is missing. Find fitting and free bands, rooms, gear and crew. Compose one proposal and follow it to confirmation.
3. **Pain points.** He calls ten bands to find two that are free. Availability changes. Cancellations late.
4. **Current solutions outside Akkoord.** Phone, WhatsApp, a spreadsheet of bands.
5. **What Akkoord offers today.** Built, first slice (DESIGN §10.14, `/bemiddeling`, `web/src/app/bemiddeling.ts`, `boekbaar.ts`): the request queue with what is missing, the evening's places (bands, Plek, Geluid, Techniek, Podium), *Gebeld* before any band is asked, Boekbaar bands that fit and have nothing that day part (busy or free only, never where or why), the proposal with a reservelijst, the agreement card and *Reservelijst vragen* after a cancellation. Limits: 8 bands per request, 3 requests per band per 7 days. Not yet: the run sheet, rooms, gear and crew.
6. **How we can improve.**
   1. Rooms, gear and crew as places he can fill.
   2. A private "would you ask them again?" note.
   3. A handover of open requests to another mediator.
7. **Entry points.** An admin switches the *Bemiddelaar* role on for an account in Beheer → Mensen (built). It is neither a tier nor admin.
8. **Rights and limits.** Only Boekbaar bands, only their free/busy for the requested date, never band content. `/bemiddeling` answers 404 to anyone else.
9. **Interactions.** Organisers, Boekbaar bands' lids; venues and crew outside Akkoord.
10. **Exit.** The admin switches the role off. Missing: handing open requests to another mediator.
11. **Open questions.** Who may become a mediator on a server, and is it one person or several?

### 2.14 Venue or rehearsal-room owner and staff

1. **Who.** Petra, runs a rehearsal complex with six rooms. Her staff answer the phone.
2. **Goals.** Full rooms, fewer no-shows, bands that say upfront what they need.
3. **Pain points.** Bookings by phone and WhatsApp. Bands arrive needing a second amp. Late cancellations.
4. **Current solutions outside Akkoord.** A booking site or calendar, phone, paper list at the desk.
5. **What Akkoord offers today.**
   - No venue account or role. Missing by design so far.
   - Bands record a room as a shared room among bands (`pot.go:47-56`, DESIGN §10.6 *Shared rehearsal rooms*), or as a place on a planner event.
   - Room needs ("Wat we nodig hebben", one copyable list with counts, no names). Built: DESIGN §10.6b.
   - A listing and booking handoff pilot is designed. It is on hold until a venue consents.
6. **How we can improve.**
   1. A consenting-venue listing with only approved contact details.
   2. Much later: a venue's read-only view of bookings made through bands.
7. **Entry points.** None in the product. Only as a contact detail that bands type in.
8. **Rights and limits.** None. A room record holds no venue identity beyond what bands type.
9. **Interactions.** Bands, outside Akkoord (phone, mail), through the copied list.
10. **Exit.** Not applicable. A listing (when built) must be removable on request.
11. **Open questions.** Does a venue ever get an account, or always a contact card that bands maintain?

### 2.15 Bands sharing a rehearsal room

1. **Who.** De Wolven and Koperkapel rent the same room on different evenings and split the rent.
2. **Goals.** Fair rent split, no double bookings, know what gear stays in the room.
3. **Pain points.** Monthly "who owes what". Gear of another band used or broken. Clashing slots.
4. **Current solutions outside Akkoord.** A shared spreadsheet, a whiteboard in the room, one WhatsApp group with all the band leaders.
5. **What Akkoord offers today.** Built:
   - a cross-band room joined with a single-use code;
   - weights, Huur verdelen, slot bookings (`pot.go:47-56`, DESIGN §10.6);
   - shared costs between bands that share a space.
   - the shared *Wat staat er* list that every band in the room sees and any of their lids edits (`PUT /api/rooms/{id}/gear`, DESIGN §10.6b).
   Gear loans stay inside one band (G07 decision, DESIGN *Equipment loans*).
6. **How we can improve.**
   1. Slot clash warnings across member bands.
   2. A link from a planner rehearsal to its room slot.
7. **Entry points.** A lid of a member band gives a room code to a lid of another band (`pot.go:581`).
8. **Rights and limits.**
   - Lids manage the room (`lidOnly`), and invallers book slots (DESIGN §10.6).
   - Other bands never see each other's pot or members beyond the room record.
   - Blocked bands cannot join.
9. **Interactions.** Lids of the other room bands: rent, slots, the room list.
10. **Exit.** `POST /api/rooms/{id}/leave` (`pot.go:53`). Accepted shares stay in each band's pot.
11. **Open questions.** What happens to the room when its last band leaves?

### 2.16 Other bands on the server (neighbours)

1. **Who.** Koperkapel, as seen from De Wolven: a band in the directory, a partner in a space, a co-host of a jam.
2. **Goals.** Find bands for double bills, swap stand-ins, share a room, talk in a regional plein.
3. **Pain points.** Spam and strangers. On the platform, getting from "seen in the directory" to "talking" takes several steps.
4. **Current solutions outside Akkoord.** Instagram DMs, mutual friends.
5. **What Akkoord offers today.** All built.
   - Directory and band cards (`spaces.go:31-34`).
   - Connections and blocks (`spaces.go:35-37`).
   - Spaces with shared items (`spaces.go:19-30`).
   - Pleinen (`pleinen.go:61-74`, DESIGN §10.4).
   - Scene events and jams (DESIGN §7.0.2).
   - Repertoire overlap (`repertoire.go:25`).
   - Badges set by admins (DESIGN §6.4).
6. **How we can improve.**
   1. One "Samenwerken" page per band pair that shows the space, shared costs, room and Gesprekken together.
7. **Entry points.** Listing in the directory (a lid opts in), a connection request, a space invite, a plein.
8. **Rights and limits.** Never each other's lyrics (scat only), pot or member list beyond shared contexts. A block hides both ways.
9. **Interactions.** Lids: connections, spaces, shared costs. Members: pleinen, Gesprekken.
10. **Exit.** Leave a space (`lidOnly`), block, unlist. A resting band disappears from the directory unless it opts to stay.
11. **Open questions.** None.

### 2.17 Plein moderator

1. **Who.** A lid of the band that proposed the regional plein "Utrecht".
2. **Goals.** A friendly channel without spam.
3. **Pain points.** Spam, one loud person, no time.
4. **Current solutions outside Akkoord.** Facebook group admin tools.
5. **What Akkoord offers today.** Built:
   - 1–3 moderators per plein (`pleinen.go:70`);
   - hide a message (`pleinen.go:72`);
   - slow mode (`pleinen.go:69`);
   - the plein log (`pleinen.go:71`);
   - escalation to the operator through Melden (DESIGN §10.5).
6. **How we can improve.**
   1. A moderator hand-over when their band rests or leaves.
   2. A short moderation guide in the app.
7. **Entry points.** Named by the owner band or an admin.
8. **Rights and limits.** Only that plein. Cannot read Melden snapshots (admins only).
9. **Interactions.** Plein members, the operator.
10. **Exit.** Removed from the moderator list. Missing: automatic handover when their band rests.
11. **Open questions.** None.

### 2.18 Public visitor and audience

1. **Who.** Someone who heard De Wolven at a café and looks them up. Or a calendar app.
2. **Goals.** When is the next gig, what do they sound like.
3. **Pain points.** Outdated pages. Trackers and cookie banners on band sites.
4. **Current solutions outside Akkoord.** Instagram, Facebook events, Bandcamp, a Linktree.
5. **What Akkoord offers today.** Built:
   - `/p/{slug}` with bio, links, logo, public gigs, an `.ics` feed and takes marked *Openbaar* (signed URLs). It is server-rendered with no script and `noindex` until the band opts in (`publicpage.go:45-48`, DESIGN §6.6).
   - `/uitagenda` (`.ics`, RSS).
   - Share links with scat only (`sheets.go:279`).
   - Policy pages (`datarights.go:41`).
   - Over Akkoord (`about.go:71`).
6. **How we can improve.**
   1. *Volgen* without an account through the `.ics` and RSS (exists), made visible on the page.
   2. A poster or QR for the merch table (poster exists in `publicposter.go`).
7. **Entry points.** A link, a QR, a search engine (only if the band opts in), a calendar subscription.
8. **Rights and limits.** Only what the band made public. Rate-limited. Never lyrics or member names unless a member ticks their own.
9. **Interactions.** The band, one way.
10. **Exit.** Nothing is stored about the visitor except rate-limit counters in memory.
11. **Open questions.** None.

### 2.19 Server operator and admin

1. **Who.** Tom, who runs the server for his local scene on a small VPS and is its first admin.
2. **Goals.**
   - A server that runs itself, with backups.
   - Controlled growth, no abuse.
   - Clear terms.
   - A way to stop.
3. **Pain points.**
   - Approving requests from people he does not know.
   - Moderation.
   - Disk space.
   - Being the only admin.
   - Legal texts.
   - No e-mail for recovery.
4. **Current solutions outside Akkoord.** SSH, a notes file, Signal with the band leaders.
5. **What Akkoord offers today.** Built:
   - Beheer with pauses, access, plans, requests, bands (state, badges), admins, the log, moderation (Meldingen, freeze, hide, invite review), policy pages, the server health and backup age, the broadcast notice (DESIGN §6.4, §6.5, §6.7, §10.5);
   - every action also in the CLI (`cmd/akkoord/admin.go:157-487`);
   - bootstrap through a setup link or `admin claim`;
   - shutdown terms on Over Akkoord (`store.DefaultShutdown`);
   - an orphaned band gets an admin log entry;
   - the *Je bent de enige beheerder* nudge on Overzicht, and *Server overdragen of stoppen* (hand the server over, or announce a shutdown with read-only and a last day) in Beheer → Server, each with a CLI twin (`web/src/app/adminlifecycle.ts`, `server/shutdown.go`);
   - e-mail through one SMTP relay, off by default (DESIGN §10.15);
   - Beheer → Machines (UX §4ac, `web/src/app/adminmachines.ts`).
6. **How we can improve.**
   1. An "inactive accounts" view with a retention rule the operator writes into the privacy text.
   2. *Lid aanwijzen* in Beheer when a band's only lid is gone (CLI only today, §2.25).
7. **Entry points.** Installs the binary. First account through a setup link. `admin claim` on a running server.
8. **Rights and limits.**
   - Admin is per account, invisible to bands (BANDS §19).
   - Every admin route needs a fresh credential sign-in and answers 404 to others (`admin.go:72`, DESIGN §6.4).
   - Reads only Melden snapshots, never conversations.
   - Cannot read lyrics through Beheer.
9. **Interactions.**
   - Band founders: requests.
   - Lids: plans, band state, Contact met beheer.
   - Reporters and the reported: moderation statements.
   - Machine operators: enrolment and duties.
   - Providers: keys.
10. **Exit.**
    - Revoke own admin. The last admin cannot be removed (409).
    - Server shutdown follows the published terms: notice, read-only, download until the last day.
    - Hand-over of the server to another operator: *Overdragen* in Beheer → Server with `akkoord admin handover-check`, `export-settings` and `handover` (built).
11. **Open questions.** None.

### 2.20 Machine operator

1. **Who.** Yusuf, a member who owns a NAS with a GPU and lends it to the server for storage and processing.
2. **Goals.** Help the band with disk and compute, keep control, stop any time.
3. **Pain points.** Unclear what runs where, and what still sits on the machine before it can go.
4. **Current solutions outside Akkoord.** None for this. Cloud storage otherwise.
5. **What Akkoord offers today.**
   - Built: one program (`akkoord machine`), one link (mutual TLS to a private listener) and one Machines page, with enrolment by a single-use join code (AGENTS rule 5, DESIGN §9 *Machines*, UX §4ac). Duties: recordings (opaque, by default encrypted objects), backups, catalogue and processing (Partijen, waveform, listening copy, renders, alignment, photo and video).
   - *Uitfaseren* checks what still depends on the machine and refuses until recordings and the catalogue are moved back; *Pauzeren* and *Toegang intrekken* (`adminmachines.ts`).
6. **How we can improve.**
   1. A guided drain: one button that moves everything back before *Uitfaseren* (today the admin sets each band to local storage by hand and waits).
7. **Entry points.** The operator makes a join code; the machine enrols once and offers what its self-check passed. It does nothing until an admin gives it duties.
8. **Rights and limits.** Holds opaque objects. No browser access, song text, member or band data (AGENTS rule 5).
9. **Interactions.** The operator only.
10. **Exit.** *Uitfaseren* or *Toegang intrekken*; its duties return to the app host. Missing: a guided drain before retiring.
11. **Open questions.** None.

### 2.21 Outside contributor

1. **Who.** Lena, a developer friend who wants to add a product tour. Also translators and testers.
2. **Goals.** A small, well-defined piece. A clean repository, quick review.
3. **Pain points.** A large codebase, fast-moving master, many parallel branches, rules that are not obvious (no npm, Dutch UI, lyrics never public).
4. **Current solutions outside Akkoord.** GitHub issues and PRs, chat with the maintainer.
5. **What Akkoord offers today.**
   - CONTRIBUTING.md (setup, tests, conventions, sign-off, pull requests), AGENTS.md, docs, the Unlicense.
   - `make` targets and remote e2e (test/e2e/README.md).
   - Contributors listed in Over Akkoord (`web/contributors.txt`).
   - Product tour queued after the shell translation.
6. **How we can improve.**
   1. Add a first-issue list and the hard rules in five lines to CONTRIBUTING.md.
   2. A stable `data-tour` anchor convention.
   3. A translator workflow beyond *Vertaling verbeteren* (suggestions reach the admin today, DESIGN §14).
7. **Entry points.** The public repository.
8. **Rights and limits.** Code review by the maintainer. No production access, no real band data. Fixtures are fictional.
9. **Interactions.** Maintainer, and through the product every persona.
10. **Exit.** Stops contributing. Their name stays in the contributors list (commit author name only).
11. **Open questions.** Who reviews translations?

### 2.22 Providers (outside services)

1. **Who.** YouTube and Spotify (embedded players), LRCLIB, MusicBrainz, Cover Art Archive, Deezer, iTunes Search (song lookup), browser push services, an optional SMTP relay, the hosting and proxy provider, the catalogue dataset hosts.
2. **Goals.** Their own terms: rate limits, attribution, no caching beyond what they allow.
3. **Pain points.** For us: terms change, outages, privacy leaks if we send too much.
4. **Current solutions outside Akkoord.** Not applicable.
5. **What Akkoord offers today.** Built:
   - a fixed host list;
   - only artist, title or id sent;
   - player embeds only signed in and on play, switchable off;
   - push payloads encrypted;
   - licences on `/licenties` (AGENTS rule 5, DESIGN §6.5, §10.8);
   - e-mail through one operator-configured SMTP relay, opt-in per person (DESIGN §10.15).
6. **How we can improve.** A Beheer page that lists every outside host the server talked to in the last 30 days, with counts only.
7. **Entry points.** Configured by code (fixed hosts) or by the operator (keys).
8. **Rights and limits.** They receive only what rule 5 allows.
9. **Interactions.** Members (on request), the operator (keys).
10. **Exit.** The operator removes a key or switches a feature off. Players fall back to a link.
11. **Open questions.** None.

### 2.23 Low-tech or offline member

1. **Who.** Henk, 67, plays trombone, has an old Android phone and prefers paper.
2. **Goals.** Get the paper chart and the date, without learning an app.
3. **Pain points.** Passwords, notifications he doesn't see, small text.
4. **Current solutions outside Akkoord.** A bandmate prints for him and phones him.
5. **What Akkoord offers today.** Built:
   - print layouts (DESIGN §5 Stage or print);
   - the offline library (DESIGN §9d);
   - the band calendar feed (`planner.go:455`);
   - a device code to sign in on another device (BANDS §15);
   - a recovery phrase to print (DESIGN §6.2);
   - e-mail notices and the *Weekoverzicht* once a bandmate helps him confirm an address (DESIGN §10.15).
   Nothing exists for SMS or phone.
6. **How we can improve.**
   1. A *Voor iemand anders printen* pack for the next gig (charts plus times) that a bandmate prints.
   2. A larger text setting.
7. **Entry points.** An invite opened by a bandmate on his phone.
8. **Rights and limits.** As his tier.
9. **Interactions.** A helping bandmate.
10. **Exit.** As his tier.
11. **Open questions.** None.

### 2.24 Non-Dutch speaker

1. **Who.** Lucas, a French exchange student who joins as invaller for a semester.
2. **Goals.** Understand the app well enough to find songs and dates.
3. **Pain points.** Parts of the app are still Dutch. Notices are in Dutch.
4. **Current solutions outside Akkoord.** Browser translation, asking bandmates.
5. **What Akkoord offers today.** Built: Dutch, English, German and French (DESIGN §14). Automatic from the browser or chosen in Ik → Instellingen → Taal; onboarding and the shell are translated, the rest follows area by area; machine-drafted translations are marked and *Vertaling verbeteren* sends a suggestion to the admin. Recovery words exist per language.
6. **How we can improve.**
   1. Translate the remaining areas.
   2. Notices, e-mail and policy pages in the member's language.
7. **Entry points.** As his tier.
8. **Rights and limits.** As his tier.
9. **Interactions.** As his tier.
10. **Exit.** As his tier.
11. **Open questions.** Formal or informal address.

### 2.25 After a death, or an abandoned account

1. **Who.** The band of a member who died, or of a member who disappeared and stopped answering.
2. **Goals.** Keep their parts and recordings in memory. Make sure the band can still be managed, and know what happens to their data.
3. **Pain points.** Nobody can sign in as them. Their name keeps showing in planner prompts. If they were the only lid, the band is stuck.
4. **Current solutions outside Akkoord.** Not applicable.
5. **What Akkoord offers today.**
   - *In memoriam* (DESIGN §10.2d): a lid asks from the member's row in Band → Leden, a second lid confirms (one is enough in a band without another lid). The member becomes oud-lid with name, recordings, songs, messages and parts kept, a quiet *in memoriam* by the name, and nothing asks them anything any more (planner, reminders, votes, the invallerlijst, the Muzikantkaart directory).
   - Against a mistake or abuse, the person's own devices get an alert and can undo it for 30 days.
   - Next of kin ask the server's admin, who deletes the account in Beheer with a note in the audit log. Everything stays with the bands.
   - A lid can still remove a member (`members.go:338`) or start an Overdracht on their behalf (`lineup.go:107`).
   - If the person was the only lid, the operator can give lid again with an invite printed by `akkoord invite` (`cmd/akkoord/main.go:245`), which grants lid whatever the band's setting (DESIGN §10.2).
6. **How we can improve.**
   1. A documented path for the operator when a band's only lid is gone (*Lid aanwijzen* in Beheer).
   2. A retention rule for accounts unused for years, written into the privacy text by the operator.
7. **Entry points.** Two lids, or next of kin through the admin.
8. **Rights and limits.** Only lids ask and confirm; only the person's own account undoes, within 30 days; only an admin deletes for next of kin.
9. **Interactions.** Lids, the person's own devices, next of kin, the operator.
10. **Exit.** In memoriam is itself the exit from the band. The account ends when next of kin ask the admin.
11. **Open questions.** None on who may ask for deletion: next of kin, through the admin (band leader, 18 Dec 2026).

### 2.26 Band coach (adults)

1. **Who.** Dirk, 41, guitarist, coaches eight adult bands of a popschool on two evenings a week.
2. **Goals.** Before each slot know what the band works on and hear what it recorded; leave remarks the band can find again; stay out of the band's decisions and money.
3. **Pain points.**
   - Eight chat groups; recordings arrive as voice notes.
   - He forgets which band played what last week.
   - As an invaller he got the band's vote prompts, the pot and a player's practice nudges.
4. **Current solutions outside Akkoord.** A chat group per band, a notebook, the school's timetable.
5. **What Akkoord offers today.** Built (E97, band leader's decision C25, 22 Dec 2026).
   - The *Coach* label on the invaller tier (DESIGN §10.2 *Coach*): songs with lyrics, setlists, the planner and the recordings shared with the band; comments in Overleg on songs, takes and sets. Server: `coachGate` (`internal/server/tierrules.go`).
   - Vandaag → *Coaching*: every coached band in one tile, with what is new and its next date (UX §4af).
   - An optional last day, as for an invaller: the end of a term.
6. **How we can improve.** A note per band only for himself (E93's own notes) when that lands.
7. **Entry points.** A lid's invite *als coach* in Band → Leden, personal or not, or a lid changes an invaller to *Coach*. Needs an account (16+); pupils under 16 get a *Lesbrief* (2.9).
8. **Rights and limits.**
   - Never votes, sees no money (the pot, gages; never a candidate in the band's costs) and changes no roles or line-up, his own included; no room booking.
   - Otherwise an invaller: no band management.
9. **Interactions.** Lids (invite, the end of a term), members (Overleg, take comments), pupils only through a lesbrief.
10. **Exit.** As an invaller: the last day, a lid lowers or removes him, or the Vertrek. Account deletion ends all at once.
11. **Open questions.** Whether a coach should only read songs and setlists rather than edit them (asked the band leader, E97).

---

## 3. Stakeholder interaction matrix

Read a row as "this persona deals with that one through…". The table is
symmetric, so each pair is listed once. Missing and designed paths are marked.

| Who | With whom | Through (status) |
|---|---|---|
| Lid | Lid | Everything in the band; four-eyes approvals, proposals, Bandafspraken votes, rest votes (built) |
| Lid | Invaller | Invite, Leerlijst, planner, Overleg except *Alleen leden*, pot lines (built) |
| Lid | Aanhang | Aanhang invite, Aanhang channel, gigs, *Voor aanhang* takes and nights (built) |
| Lid | Waiting member | Approval in Band → Leden (built); withdraw (built); reminders (missing) |
| Lid | Ex-member | Overdracht, afscheidsmap, Kroniek, waking (built) |
| Lid | Crew helper | Taken with one-use invitations (built) |
| Lid | Sound engineer | Podiumplan link (built) |
| Lid | Organiser | Boekbaar and the agreement card through the mediator (built); run sheet (missing); public page, agenda and *Vraag het de band* (built) |
| Lid | Mediator | Calm request in Vandaag, Interesse, agreement card (built) |
| Lid | Venue | Copyable room list (built); phone outside Akkoord |
| Lid | Other band's lid | Directory, connections, spaces, shared costs, shared rooms, pleinen (built) |
| Lid | Operator | Band aanvragen, plan requests, Contact met beheer, read-only states (built) |
| Invaller | Bands looking for a stand-in | Invallerlijst, Invaller zoeken, jam call (built) |
| Musician without a band | Bands | Muzikantkaart, Prikbord, invallerlijst, Gesprekken (built, with any membership but wacht, oud-lid included) |
| Musician | Musician | Contact request, Gesprekken, "Nog eens samen spelen?" (built) |
| Aanhang | Scene | Scene agenda, RSVP as publiek; the pleinen only with the Muzikantkaart on (built) |
| Any member | Operator | Probleem melden, Melden, moderation statements (built) |
| Plein moderator | Plein members | Hide, slow mode, log (built) |
| Public visitor | Band | `/p/{slug}`, `/uitagenda`, `.ics`, RSS, share links with scat (built) |
| Shared-room band | Shared-room band | Room code, slots, rent split, the shared room list (built) |
| Operator | Machine operator | Join code, duties and the Machines page (built); guided drain (missing) |
| Operator | Providers | Operator keys for lookup, SMTP relay (built) |
| Member | Providers | Song lookup on request, embedded players on play, push (built) |
| Contributor | Maintainer | Repository, review (outside the product) |

---

## 4. Journeys per persona

Short numbered flows. Each ends with how the person leaves.

**Band founder.**
1. Opens `/aanvragen`, fills band name and note, solves the proof of work and keeps the status code.
2. The operator approves. The start code makes the band and her account, and she becomes the first lid.
3. Adds sample songs or imports sheets, invites three members as lid, plans the first rehearsal.
4. Exit: hands lid to someone else, then leaves through Overdracht, or the band rests.

**Lid.**
1. Opens an invite and compares the number with the lid. With four eyes on, a second lid approves.
2. Daily use: Vandaag, songs, planner answers, recordings, Overleg, pot.
3. Conflict: proposals with a deadline, Bandafspraken, Melden for abuse.
4. Pause: votes to rest. The band becomes read-only, the export still works.
5. Exit: Overdracht (keep, give or take ink), the personal export, oud-lid. Or deletes the account, which runs the same choices per band plus whether her name stays or becomes "Oud-lid".

**Invaller.**
1. Found through the invallerlijst, a Prikbord post or a jam. A lid sends an invaller link.
2. Gets a Leerlijst with the set and the predecessor's part. Ticks privately.
3. Plays the gig. Sees her own pot line.
4. Exit: leaves herself through Overdracht. Often no exit happens and access stays (gap).

**Aanhang.**
1. Gets an aanhang link from a lid and joins at once.
2. Sees gigs and setlist titles, listens to takes marked *Voor aanhang*, chats in the Aanhang channel, RSVPs to scene events.
3. Helps at a gig through Taken.
4. Or asks on the public band page (*Aanhang worden*) and waits until a lid approves.
5. Exit: *Niet meer volgen* in the band menu. A lid removes them, or they delete the account.

**Waiting member.**
1. Opens an invite in a four-eyes band and waits on *Wacht op goedkeuring*.
2. Approved: the page reloads into the band. Rejected: removed.
3. Exit: *Verzoek intrekken*. Can delete the account.

**Musician without a band.**
1. She needs some band membership first (an invite, *Aanhang worden* on a band page, or her own requested band).
2. With any membership but wacht: fills in the Muzikantkaart, opts into the invallerlijst, posts on Prikbord, saves a search.
3. A match leads to a contact request, a Gesprek, a trial invaller invite.
4. Exit: deletes the account. If all her bands end (Overdracht, a closed band, *Niet meer volgen*), she keeps her home (UX §4q3).

**Multi-band musician.**
1. Joins a second band while signed in. The band switcher shows both with tier pills.
2. Answers availability once. Automatic answers and clashes appear across bands.
3. Exit: per band through Overdracht. Account deletion ends all at once.

**Ex-member.**
1. Starts Overdracht or a lid starts it, and chooses per song what happens to her ink.
2. Becomes oud-lid: the Afscheid page with the takeaway and the afscheidsmap while open.
3. Returns: a new invite, or two former lids wake the resting band with her old tier.
4. Exit: account deletion. History stays under her name, or under "Oud-lid" in the bands where she chose that.

**Minor.** Not on Akkoord: every new account declares 16 or older; a report *Jonger dan 16* lets the admin remove the account (§2.9).

**Crew helper.**
1. Gets a one-use crew invitation or applies as aanhang. The host confirms.
2. Sees times, place, contact and stage plot for that job only. Returns through Ik → Mijn taken.
3. Exit: the job ends with the gig.

**Sound engineer.**
1. Receives the Podiumplan link, opens it without an account and prints.
2. Exit: the band revokes the link.

**Organiser.**
1. Asks through `/avond` and keeps a private request code.
2. The mediator composes one proposal. She answers it and confirms her line on the agreement card.
3. Opens the run sheet on the day (missing).
4. Exit: *Toch niet*, or the evening ends.

**Mediator.**
1. Gets the *Bemiddelaar* role from an admin.
2. Reads the queue, calls the organiser, asks Boekbaar bands that are free (rooms, gear and crew are not in the slice yet).
3. Follows confirmations on the agreement card, asks the reservelijst after a cancellation.
4. Exit: the role is switched off (handing over open requests is missing).

**Venue staff.**
1. A band calls with the copied room list.
2. Confirms by phone. The band records the room and time.
3. Exit: not applicable.

**Shared-room bands.**
1. A lid creates a room and gives a code to the other band's lid.
2. Book slots, split rent monthly, accept shares in each pot.
3. Exit: leave the room.

**Other bands.**
1. List in the directory, connect, open a space.
2. Co-host a jam, share costs, talk in a plein.
3. Exit: leave the space, block or unlist.

**Public visitor.**
1. Scans a QR at a gig and opens `/p/{slug}`.
2. Plays an *Openbaar* take and subscribes to the `.ics`.
3. Exit: unsubscribes. Nothing is stored.

**Operator.**
1. Installs, opens the setup link and becomes admin.
2. Approves band requests, watches health and backups, moderates.
3. Exit: announces shutdown per the terms. Bands go read-only and download until the last day.

**Machine operator.**
1. Enrols the machine with a join code; the admin gives it duties.
2. Exit: *Uitfaseren* once nothing depends on it (a guided drain is missing).

**Outside contributor.**
1. Reads CONTRIBUTING.md and AGENTS.md, takes one queued item, opens a PR.
2. Exit: stops contributing. Their name stays in the contributors list.

**After a death.**
1. A lid asks *In memoriam* from the member's row; a second lid confirms (DESIGN §10.2d).
2. The member becomes oud-lid with a quiet *in memoriam*; nothing asks them anything any more. Next of kin ask the admin to delete the account.
3. If no lid is left, the operator issues a lid invite to a remaining member.
4. Exit: history stays under the name.

### Publishing and following (partly built, DESIGN §7.0.5)

Built: a band's release with its pages, feed, download and embed, the band's channel with posts and replies, following with the bell, push, e-mail and digest, and the signed-out notice form. Not built: a musician's own recordings, releases, posts, public page and numbers (the third flow). The band's own numbers (step 6 of the first flow) are built (U29); since E17 they show the follower total only, plays stay hidden until they count one real listen once per person.

**Lid publishes a release.** Anna, lid of De Wolven, after a rehearsal where three takes of their own song *Nachtbus* were published in the band.
1. In Opnames she opens the best take and picks *Uitbrengen…*.
2. The form fills the title from the song and the date from the take. She keeps the band logo as cover and writes a note: *Opgenomen in de oefenruimte, nog zonder solo*. There is no lyrics field; a line from the song in the note is refused.
3. The take is ticked *eigen werk*, so *Iedereen* and *Downloaden toestaan* are offered. She picks *Iedereen*, leaves downloads off and replies on.
4. A preview shows the public page as an outsider sees it: cover, title, band, date, note, player. No member names, no setlist, no other takes.
5. *Uitbrengen*. The release gets its page in the app and on `/p/de-wolven/r/…`, a post on the band's channel, an item in the band's RSS feed, and one notice per follower.
6. A week later Band’s *Uitgaven* tile reads "nieuw" and opens Band → Bandpagina → *Uitgaven*, with plays or downloads per week and the follower total. It never shows who.
7. Edge: a cover take offers only *Aanhang* and *Iedereen op deze server*, with one sentence why and a link to the huisregels.
8. Exit: *Intrekken* takes the page, the feed item and the post down. The take stays in the band.

**Fan follows and gets told.** Lotte saw De Wolven in a café and scanned the poster QR.
1. Without an account, `/p/de-wolven` offers *Volgen in je podcast-app of RSS-lezer* and *In je agenda (.ics)*. Her podcast app subscribes to `feed.rss` and plays *Nachtbus* from it. Nothing about her is stored.
2. Later she becomes aanhang of a friend's band and has an account. On De Wolven's card she taps *Volgen*.
3. A new release or post: one notice in her bell. Two items on one day are one notice.
4. She switched on *Nieuw van wie je volgt* for push on her phone, so the notice also arrives there, outside 23–9.
5. She confirmed her e-mail address and ticked *volgen* under *Meldingen per e-mail*. A notice she has not read after 15 minutes comes by mail: the band's name and a fixed line, never the post itself.
6. Monday's *Deze week in de scene* lists *Nieuw van wie je volgt*.
7. She replies under the release post: "Mooi, wanneer spelen jullie weer?"
8. Exit: *Niet meer volgen* on the card or in any notice; the mail's unsubscribe link; removing the feed from her app.

**Musician without a band publishes publicly.** Femke, guitarist, has a home without a band (aanhang of one band).
1. Ik → Muzikantkaart → *Opnames*: she uploads a song of her own recorded at home, trims the start and ticks *eigen werk*. The editor shows *Nog 160 MB*.
2. *Uitbrengen…* with audience *Iedereen*. She switches *Openbare pagina* on; her page `/muzikant/femke` shows her name, instruments, region, the release and a feed. Not her availability, not her photo, not the band she is aanhang of.
3. She posts *Zoek een drummer voor een trio, regio Utrecht*. Replies on her posts are off by default; she leaves them off.
4. A bandleader browsing Scene → Muzikanten hears the release and sends a contact request (§10.5) instead of a reply.
5. Her own numbers show how many follow her, never who. Listens are not counted yet (DESIGN §7.0.5, E17).
6. Exit: switching the public page off takes it down at once. Deleting her account deletes her recordings, releases, posts and page.

**A reply is reported.** Under De Wolven's post *Nieuwe drummer gezocht*, account X insults the singer, Mo.
1. Lid Anna taps *Verbergen* on the reply. Everyone else now sees *Verborgen door de band*; X still sees the text with that line.
2. She switches replies on that post off in one tap and blocks X. X is not told about the block.
3. Mo also taps *Melden* on the reply: category *intimidatie*, a note, and the neighbouring replies she could see go along as the snapshot.
4. The admin in Beheer → Meldingen reads only the snapshot and chooses *Bevriezen* for X. X gets the statement of reasons with how to object; Mo hears the outcome without X's name.
5. Exit: X objects through the beheer space, or the freeze ends.

**Outsider reports a public release for copyright.** A songwriter hears a release on a band's public page and believes it is her song.
1. She taps *Melden* under the release. The form opens without an account, with the release filled in.
2. She picks *auteursrecht*, names the work and says she is the writer, gives her name and e-mail address, ticks *Ik verklaar dit naar waarheid* and sends.
3. She gets a reference code and `/melden/{code}`, which shows *Ontvangen*. With the mail module on, the receipt comes by mail too.
4. The admin sees the notice in Meldingen, plays the release, and chooses *Verbergen*. The release leaves the page and the feed. The band's lids get the statement of reasons and how to object; the notifier is not named to them.
5. Her code's page now shows the decision with its reasons.
6. Exit: nothing more is needed from her; her name and contact are deleted six months after the decision.
