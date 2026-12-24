# Personas, stakeholders and journeys

Status: **design reference, rewritten 22 Dec 2026; statuses checked against the code at master `2ef0eb510` (23 Dec 2026).** This is the one place that lists every
kind of person or party around a band on an Akkoord server. It covers who they are,
the moment they meet Akkoord, what they want, how they arrive, what they may do,
who they deal with and how they leave. It describes existing rules and does not
replace them. The rules live in [DESIGN.md](DESIGN.md), [UX.md](UX.md) (its
workflow map places each flow of §4 under a domain), [BANDS.md](BANDS.md) and the
code. Where this file and the code disagree, the code wins and this file is wrong.

Names are fictional. *De Wolven* and *Koperkapel* are the example bands used across the docs.

**Status words.**
- **Built** means on master, with a code or doc reference.
- **Designed** means a written design, or a build that is in review and not on master.
- **Missing** means neither exists.

Code references name the file and, where it helps, the route or function. Line
numbers are left out so that a reference stays true when the file grows.

**Persona IDs.** Every persona has an ID: **R1–R24** for people, **M1–M4** for
modifiers and states that apply to any of them. UX.md, the reach journeys
(`who` in `test/e2e/reach-journeys.mjs`) and reviews use these IDs. The old
numbers 2.1–2.26 map to them in §5.

**One rule for every review: what reaches the person counts.** Most of a band's
life happens outside Akkoord: in the group chat, the calendar, on paper and on
stage. A journey is not done when the tap count inside the app is right. It is
done when the thing that reaches the person (a shared line in WhatsApp, a
calendar entry, a printed set, a link preview, a mail) does its job. The
`buiten` checks in `test/e2e/` (`buiten.mjs`, `briefbuiten.mjs`,
`crewbuiten.mjs`) test those artefacts.

**When nobody keeps this file up to date.** It goes stale the way any
catalogue does: a feature lands and an entry still calls it missing. Three
things limit the damage. The code wins (above). The reach journeys measure
the personas on master: a journey without a path is marked `noPath` or `gap`
with the reason and reach prints it on every run, so a gap that closed shows
up there before it shows up here. And a "missing" or "designed" in this file
is never taken as a fact on its own: check the code before building on it.

## What a persona entry contains

Every persona entry (R1–R24) has a heading with its ID and name, a line with
the old entries it replaces, and the same eleven fields, in this order:

1. **Who and when.** One line with a fictional example person, their device and the moment they meet Akkoord.
2. **Wants, ranked.** What they want from band life, not from the software, most important first.
3. **Today's tools.** WhatsApp, calendars, spreadsheets, e-mail, paper, other apps.
4. **Refuses.** What makes them stop or go back to those tools.
5. **What Akkoord offers today.** With doc and code references and a status.
6. **Gaps.** What is designed or missing, most valuable first.
7. **Entry points.** How they arrive, whether they are invited and whether they need an account.
8. **Rights and limits.** Tier or role, what they can see and do, and where the server enforces it.
9. **Interactions.** Which other personas they deal with, and through which feature.
10. **Exit.** How they leave, pause or return, what they can take along, and what is deleted or kept.
11. **Open questions.** Product questions that are not settled yet.

Modifiers and states (M1–M4) are shorter: what is built and what is missing
for any persona they apply to. After the entries come the stakeholder
interaction matrix (§3), short journeys per persona (§4), each ending with
its exit, and the old numbers (§5).

## 1. The ground rules every persona meets

- **No open sign-up** (DESIGN §6.4). An account comes only from an invite, a device code, sign-in or reclaim, an approved *Band aanvragen* or an approved *Erbij vragen*. Akkoord is for people of 16 and older (DESIGN §10.5a).
- **The tier is per band** (`members.tier`, DESIGN §10.2, BANDS §17). One person can be *lid* in one band, *invaller* in another and *aanhang* in a third. The server denies by default (`internal/server/tiers.go`: `personalRoutes`, `aanhangRoutes`, `oudLidRoutes`, `lidOnly`; `homeRoutes` for the account's own home).
- **Lyrics never leave a band unauthenticated** (AGENTS rule 1). Every public, cross-band or account-free surface gets scat or titles only; the one exception is a band's own *eigen werk* where it ticks so for another band (R15 §8).
- **Links serve the people outside.** Everyone who should not need an account gets a link that needs none: the band page, the gig link, the lesson link, a watch link, a share link. Each shows only what its maker ticked, and the maker can revoke it.
- **Everything stays, only the login goes** (DESIGN §6.7). Leaving or deleting keeps the band's history attributed. Personal and band exports exist.
- **Four languages.** The whole app speaks Dutch, English, German and French; Dutch is the fallback (DESIGN §14; see M1).

---

## 2. Persona catalogue

| Group | Personas | Reviewed |
|---|---|---|
| **Primary** | R1 De regelaar, R2 Actief lid, R3 Passief lid, R4 Het stille lid, R5 Invaller, R6 Muzikant in meerdere bands, R19 De beheerder zonder ontwikkelkennis | They set the bar for every page review |
| **Secondary** | R7 Vertrekkend lid en rustende band, R8 Aanhang, R9 Publiek zonder account, R10 Muzikant zonder band, R11 Helper, R12 De zaal, R13 Organisator zonder account, R23 De commissie, R14 Host, R15 Andere bands, R16 Docent en leerling, R24 Bandcoach, R20 Huis- of scene-beheerder, R21 Tweede beheerder | Each on their own surfaces |
| **Role** | R17 Moderator, R18 Bemiddelaar, R22 Machine-eigenaar | Like secondary personas, on their own journeys. A role is given by an admin or a band; not every server has someone in it |
| **Modifiers and states** | M1 Anderstalig, M2 Wachtend, M3 Onder de 16, M4 Na een overlijden | Apply to any persona above |

Not personas (end of this section): the operator who runs several machines,
outside services, and outside contributors.

### R1 De regelaar (the organiser)

*Replaces 2.1 Band founder. Founding a band is one journey of this persona, not a persona.*

1. **Who and when.** Noor, 34, sings and plays keys in De Wolven. She is the one who chases dates, makes the set, books the café and keeps the money straight. Phone on the go, one hand, between work and other things; laptop on Sunday evening for 20 to 60 minutes of band admin. She founded the band once; she has organised it every week since.
2. **Wants, ranked.**
   1. Know who comes, without chasing.
   2. One current set, and the version everyone plays.
   3. A stand-in, fast, when someone cannot make it.
   4. Money settled without a fight.
   5. The band's things safe when someone leaves.
3. **Today's tools.** The WhatsApp group (with its events and polls), Datumprikker or Doodle, Excel or paper setlists, a Drive folder, Tikkie.
4. **Refuses.** Being the only one who uses the app. Typing answers from the chat into it a second time. Forcing bandmates to install something.
5. **What Akkoord offers today.** Built unless marked.
   - Founding: *Band aanvragen* on `/aanvragen` with proof of work and a private status code (`bandrequests.go`, `web/src/app/aanvraag.ts`, DESIGN §6.4), or *Nieuwe band beginnen* for an existing account; sample songs (DESIGN §4c) and import with preview (docs/IMPORT.md); the founder's Vandaag with *Begin hier* (UX §4ad).
   - Dates: the Agenda with day parts and proposals, *Nog geen antwoord* with *Herinner*, standing weekly answers and ranges, confirming on the day sheet (DESIGN §7.0.1).
   - **Naar de groepsapp:** *Delen* on a date, a set, a werklijst and a take hands the phone's share sheet one line (day, time, place, *Kun je?*) and a link with a chat preview (UX §4ax, `web/src/app/delen.ts`, `internal/server/appcard.go`).
   - **Voor een bandgenoot invullen:** an answer she heard in the group chat goes in from the day sheet, marked *via Noor*; the member's own answer always wins (UX §4ay).
   - **Kan of Kan niet in de melding:** bandmates answer a date ask from the push or the mail without opening the app (UX §4az, `askanswer.go`).
   - The set: setlists with timings and print, the gig page with Draaiboek and the gig link `/optreden/{token}` (DESIGN §13).
   - A stand-in: *Invaller zoeken* with a fee and a one-gig invite that ends the day after the gig (DESIGN §10.11, §10.2c); a **personal invite** that admits at once, with *Toch weigeren* for the other lids for 24 hours (DESIGN §6.1); a **personal briefing** (*Briefing* on a row of the gig's line-up: one link for one person, with the fee) for someone found outside Akkoord (DESIGN §13, `briefperson.go`).
   - Money: the band pot and *Wie betaalde wat* (DESIGN §10.6, §10.7); *Verrekenen* on the Pot shows the fewest transfers for the running balances, with *Zo verrekenen* or *Laat doorlopen*, and each receiver marks *Betaald* (DESIGN §10.6, UX §4p, `web/src/app/potsettle.ts`); the agreement card for a direct booking (*Afspraken*).
   - *Stil geworden*: when a lid or invaller has not answered or opened anything in the band for six weeks, the other lids get one quiet bell notice that opens the member's card; never pushed or mailed, never shown to the member (DESIGN §10.2f, `internal/store/drift.go`).
   - Song status works itself out: *Klaar* once played at a gig, *Instuderen* while on a set, *Uitzoeken* otherwise; a member's choice on the status chip overrides it and ends by itself when the facts catch up (DESIGN §4e, `internal/store/songstatus.go`).
   - When someone leaves: Overdracht with per-song choices, band export (DESIGN §10.2b, §6.7).
6. **Gaps.**
   1. One home per daily question (*Kom je?* on the day sheet, the recording under the night, money in one place). Designed.
7. **Entry points.** An invite from someone who already uses the server, *Band aanvragen* on `/aanvragen` (no account needed, admin approval), or a setup link from the admin on a new server.
8. **Rights and limits.** Lid (R2). Any lid is equal; there is no band-leader role. Limited to a few new bands a week per account, and subject to the server's pause and allowlist.
9. **Interactions.** Every member of the band (dates, sets, money); invallers and helpers through links; organisers through *Vraag het de band* and the agreement card; the admin through requests and *Contact met beheer*.
10. **Exit.** As a lid (R2). If she is the only lid she hands over or the band becomes read-only (`datarights.go`, DESIGN §6.7 *Last lid*).
11. **Open questions.** Should a lid be able to hand over "contact person" duties explicitly, or does every lid stay equal?

### R2 Actief lid

*Replaces 2.2 Lid (the active half).*

1. **Who and when.** Bram, 41, bass player in De Wolven for six years. Learns parts at home, plays along, listens back to takes. Phone and laptop, several times a week.
2. **Wants, ranked.**
   1. My part, and our version of the chart.
   2. Last rehearsal's take of this song.
   3. Practise with the original or a take.
   4. The next date.
3. **Today's tools.** Ultimate Guitar, Chordify or Moises per person, YouTube, voice memos.
4. **Refuses.** Ads. Logging practice, or seeing practice counts of others.
5. **What Akkoord offers today.** Built.
   - Songs, revisions and versions (DESIGN §4, §4b); parts per instrument, grips and voicing sheets.
   - The leerlijst and werklijst in Oefenen; play-along with the original or a take.
   - Recordings with private sources, takes per song, the night under Agenda → Geweest (DESIGN §9).
   - Offline text by default (DESIGN §9d).
   - Vandaag (UX §4ad), the band chat and proposals, *Gemist*, muting per channel and band (DESIGN §10).
   - Room needs per rehearsal and gear loans in Band → Spullen (DESIGN §10.6b).
   - A set run on Podium that plays a song's Spotify track whole through the member's linked account and continues with the set when it ends (E41, `web/src/app/spotifyplay.ts`, DESIGN §7.0c).
6. **Gaps.**
   1. Print the set with ink. Designed.
7. **Entry points.** A lid invite (`POST /api/invites`, `members.go`), a personal invite (DESIGN §6.1), a raise from invaller (`PUT /api/members/{id}/tier`), or waking a resting band.
8. **Rights and limits.**
   - Everything in the band, including invites, approvals, tiers, removal, settings, money, the band page and the band export (`lidOnly`).
   - Another band's pot or songs only through shared spaces and copies (BANDS §14).
   - The band always keeps one lid (409 `last_lid`).
9. **Interactions.** Every tier in the band; other bands (R15) through spaces, shared costs and rooms; helpers (R11) and the room (R12) through the gig link; the admin through plan requests and *Contact met beheer*.
10. **Exit.**
    - Overdracht with per-song ink choices (keep, give, take), then oud-lid (`lineup.go`, DESIGN §10.2b).
    - Or a vote to rest the band.
    - Or deleting the account (`datarights.go`), which runs the same choices per band.
    - Takes along the personal export and the band export while still lid.
    - Songs, messages and takes stay with the band under the person's name.
11. **Open questions.** None.

### R3 Passief lid

*Replaces 2.2 Lid (the passive half). Most members of a band are this persona.*

1. **Who and when.** Jules, 38, guitarist. Opens Akkoord when told: a date question, the night before rehearsal to check the set, the day before a gig. Phone, a glance, once or twice a week. Practises with a Spotify link and memory.
2. **Wants, ranked.**
   1. When and where.
   2. One tap for *kan* or *kan niet*, ideally from the message that asked.
   3. The set before Thursday.
   4. Not more noise than WhatsApp.
3. **Today's tools.** WhatsApp, the phone's calendar, paper.
4. **Refuses.** A second chat. Learning tabs and menus.
5. **What Akkoord offers today.** Built.
   - *Kan* and *Kan niet* in the notification and in the mail; one tap answers (UX §4az).
   - *Kom je?* on top of the day sheet; a shared date opens there (`?kom=1`, UX §4ax).
   - Vandaag with *Straks* and *Te doen* (UX §4ad).
   - The band calendar and a personal `.ics` feed across bands (DESIGN §7.0.1).
   - E-mail notices and the *Weekoverzicht* with a confirmed address (DESIGN §10.15).
6. **Gaps.**
   1. One home per daily question, so nothing points two ways. Designed.
   2. The band chat tile on Vandaag as each person's own choice. Built (E70): *Uitzetten op Vandaag* in the tile's ⋯ menu.
7. **Entry points.** As R2.
8. **Rights and limits.** Lid, as R2.
9. **Interactions.** The regelaar (dates, sets); the rest of the band.
10. **Exit.** As R2.
11. **Open questions.** None.

### R4 Het stille lid

*New. Absorbs 2.23 Low-tech or offline member.*

1. **Who and when.** Henk, 67, plays trombone well and will not learn an app. Every band has one or two. Old Android phone, prefers paper, answers in WhatsApp or by phone.
2. **Wants, ranked.**
   1. Someone answers for him.
   2. The set and the chart on paper or behind one link.
   3. The dates in his own calendar.
3. **Today's tools.** WhatsApp, paper, a bandmate who prints and phones.
4. **Refuses.** An account per tool, passwords, updates.
5. **What Akkoord offers today.** Built.
   - **His answer through a bandmate:** the regelaar fills in what he said, marked *via Noor* (UX §4ay). The planner no longer shows him as unanswered.
   - **His own briefing** (*Briefing voor Henk*, a link `/optreden/{token}`): his part, the times, place, address and contact, the set in order with key and tempo, each chart as a scat sheet, the band's reference take per song, a calendar entry and *Ik speel mee* or *Toch niet* on the page. No account; the lyrics only when the regelaar ticks *Met echte tekst* for his link (W85; DESIGN §6, §13, `briefperson.go`), so Henk can sing along from the same page.
   - *Kan* and *Kan niet* in a mail, signed out, when he has a confirmed address (UX §4az).
   - Print layouts (DESIGN §5), the offline library (DESIGN §9d), the band calendar feed, a device code to sign in once on another device (BANDS §15), printable recovery words (DESIGN §6.2), the sheet's text size up to extra large.
   - **Printed for him by a bandmate:** *Voor wie* in the print dialog of a song and a setlist prints with his part, key, capo and paper size; the band's pen and his own layer go along, the printer's own layer does not (E33, `web/src/app/songs.ts`, `web/src/app/setlists.ts`).
6. **Gaps.**
   1. Nothing exists for SMS or a phone call; the bandmate stays the bridge. Missing by choice.
7. **Entry points.** An invite opened by a bandmate on his phone, or no account at all: the personal briefing.
8. **Rights and limits.** As his tier. A *via* answer is always marked as such and never counts as his own word.
9. **Interactions.** The regelaar, who answers for him and sends his link.
10. **Exit.** As his tier.
11. **Open questions.** None.

### R5 Invaller

*Replaces 2.3 Invaller. The one-gig stand-in found outside Akkoord comes first.*

1. **Who and when.** Vera, 29, drummer in her own band, asked by a friend in a DM to stand in for De Wolven on 14 March. Phone, on the train, the week before the gig.
2. **Wants, ranked.**
   1. What to play on Saturday, with the band's keys and a reference.
   2. Times, place and a contact.
   3. The fee.
   4. No account just for one night.
3. **Today's tools.** A PDF and a Spotify playlist in a DM, a bank transfer.
4. **Refuses.** An account, an approval wait, lyrics she does not need, band politics.
5. **What Akkoord offers today.** Built.
   - **Without an account:** her own briefing from a row of the gig's line-up, with her part, times, place, the set with scat sheets, reference takes, the fee and *Ik speel mee* (DESIGN §13, `briefperson.go`). With an account on the line-up her brief follows each song's own part (W86): a song where she sits out says so. The lyrics only when a lid ticks *Met echte tekst* for her link (W85), for a dep who sings; off by default, so she gets none she does not need.
   - **With an account:** a personal invite admits her at once (DESIGN §6.1); the invaller tier gives songs with lyrics, setlists, the planner, practice, recordings and the band chat except *Alleen leden* (DESIGN §10.2, `tierrules.go`).
   - The leerlijst with her predecessor's part (DESIGN §10.2b), the invaller's gig sheet, the Vandaag tile *Leren voor {gig}*.
   - *Invaller zoeken*, the invallerlijst opt-in and the jam call (DESIGN §10.11, `invaller.go`); a trial invite from a match (`web/src/app/trialinvite.ts`).
   - Vrij voor invalwerk: days she marks free for dep work show on her Muzikantkaart for lids of other bands, drop off by themselves when one of her bands claims the day, and make her the first asked for such a day (DESIGN §10.11, E94, `invallerfree.go`).
   - Her own pot line only (DESIGN §10.6).
   - Ik → Invalwerk: her own jobs across bands with the band's fee, her own amount and *Betaald*, and jobs of bands off Akkoord typed by hand; private to her and kept after the membership ends (UX §4ad, E92).
   - An end date on the invite or on her row: the day after, she is aanhang or oud-lid as the lid chose, with a notice three days before (DESIGN §10.2c, `invallerend.go`). A one-gig invite ends the day after the gig.
   - Across bands: one account and one agenda (BANDS §16, §17).
6. **Gaps.**
   1. Told when the set changes. Built (S87): her brief link says *Gewijzigd op {dag}: set, tijden* on top, and with an account on the gig's line-up or a personal brief she gets a notice when the set changes. A leerlijst change still reaches only a lid. Partly missing.
   2. Asked only about her own dates. With an account she is asked about every date of the band (the planner badge and Ik → Agenda), and its rehearsals show as clashes. Leader's decision (23 Dec 2026): an invaller is asked only about the dates in her line-up or up to her end date. Designed.
7. **Entry points.** A personal briefing, a personal invite, or an invaller invite from a lid, often after *Invaller zoeken*, a Prikbord reaction, a Muzikantkaart or a jam.
8. **Rights and limits.**
   - The link: that gig only, read only plus her answer, until the day after the gig or a revoke.
   - The tier: full musical access, no band management (`lidOnly`). Can leave on her own. Can start a band.
9. **Interactions.** The regelaar (the link or invite, the fee); the band (chat, planner); bands looking for a stand-in (invallerlijst); other musicians (Muzikantkaart, Gesprekken).
10. **Exit.** The link expires with the gig. With a tier: the end date, or Overdracht to oud-lid of that band only; her other bands are untouched (BANDS §17).
11. **Open questions.** None.

### R6 Muzikant in meerdere bands

*Replaces 2.7 Multi-band musician. Includes the musician who stands in for many bands.*

1. **Who and when.** Anna, lid of De Wolven, invaller in Koperkapel, aanhang of her brother's band. Answers availability on Sunday evening for everything.
2. **Wants, ranked.**
   1. Never double-booked.
   2. One answer for all bands.
   3. Per band the set and the keys.
   4. Her own fee list.
3. **Today's tools.** A personal Google Calendar, colour-coded; a PDF folder per band; several WhatsApp groups.
4. **Refuses.** Showing band A to band B.
5. **What Akkoord offers today.** Built.
   - One account, many members, the band switcher with tier pills (BANDS §16); tier per band (BANDS §17).
   - Ik → Agenda across bands with clashes; automatic answers across bands (DESIGN §7.0.1, BANDS §13.5); a personal `.ics` feed (Ik → Agenda → *Abonneren*).
   - Another band sees only *bezet*; per band she may let it see the name (Ik → Instellingen → Contact en blokkeren → *Bezet bij je andere bands*, off by default).
   - One bell for all bands, muting per band and channel (BANDS §5.1, DESIGN §10).
   - Person blocks and Gesprekken across bands (DESIGN §10.5, §10.10); copying a song between bands where she is full (BANDS §14); the Muzikantkaart shows only the bands she ticks (BANDS §20).
   - The dep who plays for many: Ik → Invalwerk lists every job across bands, fee and paid, private to her (UX §4ad, E92).
6. **Gaps.** None open.
7. **Entry points.** Each band invites her separately. Signing in once opens every band (BANDS §15, §18).
8. **Rights and limits.** Per band, never mixed. Band reclaim moves one membership, never the account (BANDS §18).
9. **Interactions.** Every band she is in. Other bands learn only *bezet*, unless she shows a band by name.
10. **Exit.** Per band, independently. Account deletion ends all memberships at once.
11. **Open questions.** None beyond BANDS §13.

### R19 De beheerder zonder ontwikkelkennis

*Replaces part of 2.19 Server operator and admin (see R20 for the rest).*

1. **Who and when.** Sem, bass player in one of three or four friends' bands, keeps the server on a NAS, an old laptop or a small rented server, set up once from a tutorial. Zero minutes in a good week, one evening a month at most. Can copy and paste in a terminal; does not write scripts.
2. **Wants, ranked.**
   1. It just runs, and the bands do not notice the server.
   2. Backups he trusts, with one switch.
   3. Know when an update matters.
   4. Be told what is wrong, in plain words.
   5. Not on call, and no strangers to moderate.
   6. Hand it over.
3. **Today's tools.** NAS app stores, Docker Compose from a tutorial, Nextcloud's all-in-one image, YunoHost.
4. **Refuses.** A terminal to finish the install, a second machine only for backups, seven key files, developer accounts at Spotify.
5. **What Akkoord offers today.** Built.
   - One binary or one compose file (SELFHOST.md); the first admin through a setup link or `akkoord admin claim`; *Server inrichten* in Beheer, first the *Basis* every server needs, then the optional *Uitbreidingen* (`web/src/app/serversetup.ts`).
   - Overzicht opens with *Vraagt de server iets van mij?*; the bell, push and mail for band requests, reports, a missing or old backup, a full disk and a machine that is offline (docs/BEHEER.md).
   - Every Beheer action also in the CLI (`cmd/akkoord/admin.go`).
   - Sealed backups to a folder on this server (a second disk, USB or a NAS share) or on a linked machine, with recordings and media, each with *Hersteltest*; the recovery sheet with the key files outside the database, confirmed by its check code (DESIGN §9, *Backups to a folder*, *The recovery sheet*; `backupfolder.go`, `recovery.go`). Litestream as an option outside the binary.
   - The running version and its admin notes in Beheer → Bewaken; an optional version check, off by default (`versioncheck.go`); the Compose update helper, which takes a backup first and updates only when the admin taps for it (`update.go`); or updates through a management host with verified releases (deploy/UPDATES.md).
   - E-mail through one SMTP relay, off by default (DESIGN §10.15); push with a server-wide switch.
   - *Je bent de enige beheerder*, *Server overdragen of stoppen* (`web/src/app/adminlifecycle.ts`, `shutdown.go`).
6. **Gaps.**
   1. Installing from a NAS app store. Missing.
7. **Entry points.** Installs the binary or the image. First account through a setup link.
8. **Rights and limits.**
   - Admin is per account, invisible to bands (BANDS §19).
   - Every admin route needs a fresh credential sign-in and answers 404 to others (DESIGN §6.4).
   - Reads only report snapshots, never conversations; cannot read lyrics through Beheer.
9. **Interactions.** The regelaars of the bands (requests, plans, *Contact met beheer*); a second admin (R21); a machine owner (R22) if he ever adds one.
10. **Exit.**
    - Revoke his own admin; the last admin cannot be removed (409).
    - Hand the server over: *Overdragen* in Beheer → Server with `akkoord admin handover-check`, `export-settings` and `handover`.
    - Or stop it under the published terms: notice, read-only, downloads until the last day.
11. **Open questions.** None.

### R7 Vertrekkend lid en rustende band

*Replaces 2.8 Ex-member and the resting band, and the leaving part of 2.25. See M4 for a death.*

1. **Who and when.** Sanne, drummer who leaves De Wolven after eight years: she moves, or drifts away and stops answering. Also the whole of Koperkapel while it rests, which usually happens without a decision.
2. **Wants, ranked.**
   1. Keep my things: my recordings, notes and charts.
   2. The band keeps its history.
   3. Someone notices drift before it becomes a fight.
   4. Come back for a reunion.
3. **Today's tools.** Downloading what she can before she is removed from the Drive; leaving the WhatsApp group in silence.
4. **Refuses.** A fight about recordings, the name or money. Losing everything at once.
5. **What Akkoord offers today.** Built.
   - Overdracht with per-song ink choices and a takeaway (DESIGN §10.2b, `lineup.go`).
   - The oud-lid tier with the Afscheid page, her own recordings and photos while the afscheidsmap is open, the Bandafspraken and the Kroniek of a resting band (`oudLidRoutes`).
   - Resting by majority, waking by two former lids.
   - The personal export and her home with the Muzikantkaart, Scene and Gesprekken after her last band ends (UX §4q3).
   - Drift is noticed: after six weeks without a sign of life the other lids get one quiet *Stil geworden* notice (DESIGN §10.2f, `internal/store/drift.go`; R1).
   - Account deletion runs the same farewell per band and asks per band whether her name stays or becomes *Oud-lid* (DESIGN §6.7).
   - Closing a band for good: *Band opheffen* after a recent band export, unanimous, 30 read-only days before deletion.
6. **Gaps.**
   1. A clear moment when the afscheidsmap closes, with a last-download notice. Missing.
   2. A reunion for one gig without waking the whole band. Missing.
7. **Entry points.** Becomes oud-lid through Overdracht. Returns through a new invite or by waking the band.
8. **Rights and limits.** Nothing current of the band (`oudLidGate`). Counted for waking, not for other votes.
9. **Interactions.** Former bandmates: the wake vote, the Kroniek.
10. **Exit.** Already out of the band. Account deletion as above. Each account keeps its personal home.
11. **Open questions.** None on the name: the person chooses it at deletion.

### R8 Aanhang

*Replaces 2.4 Aanhang. A follower with a little inside access; crew duties moved to R11.*

1. **Who and when.** Joris, partner of the singer; Lotte, a friend who comes to most gigs. Phone, evenings and weekends; busy around a gig, quiet for months. Opens Akkoord because of a notice or a link in the band's chat.
2. **Wants, ranked.**
   1. Be told when they play and when they release something.
   2. RSVP.
   3. Hear the takes meant for them.
   4. Help when asked.
3. **Today's tools.** The band's own "fans" group, Instagram stories, a Facebook event nobody updates.
4. **Refuses.** Rehearsal-planning noise. Being asked to approve or vote on things that are not theirs.
5. **What Akkoord offers today.** Built.
   - The aanhang tier: the Aanhang channel, gigs with setlist titles, takes and nights marked *Voor aanhang*, the scene agenda, RSVP as publiek, *Wie betaalde wat* for events they attended (`aanhangRoutes`, DESIGN §10.2, UX §4i). `TestAanhangNeverGetsLyrics` guards the lyric boundary.
   - Aanhang follow their band automatically: a release, a première or a post reaches the bell, and push or mail when they switched those on (DESIGN §7.0.5).
   - *Aanhang worden* on the public band page, approved by a lid (`fanrequests.go`, `web/src/app/fanjoin.ts`), with proof of work and limits per client and per band.
   - *Niet meer volgen* in the band menu (`POST /api/band/leave`).
   - Their own home as themselves: Muzikantkaart, Prikbord, invallerlijst, Gesprekken (`homeRoutes`); the pleinen only with the Muzikantkaart on.
6. **Gaps.**
   1. Only who plays in the member list. Today `GET /api/members` gives aanhang the whole list, other aanhang with tier and seat included (`aanhangRoutes` in `internal/server/tiers.go`); §8 is the decided rule. Designed.
7. **Entry points.** An aanhang invite from a lid, or *Aanhang worden* on `/p/{slug}`.
8. **Rights and limits.** Never lyrics, rehearsals, notes or other members' answers; the server filters each allowed route. Of the band they see only who plays: the lids and invallers, with name, picture and instruments; never the other aanhang, coaches, tiers or seats (leader's decision, 23 Dec 2026). Can start a band of their own.
9. **Interactions.** The band (channel, gigs, takes); the scene (agenda, jams); hosts and the regelaar when they help (R11).
10. **Exit.** *Niet meer volgen*: out of that band only. A lid can remove them; they can delete the account. With no band left they keep an empty home (Ik) and a way back.
11. **Open questions.** Should following a band ever be public?

### R9 Publiek zonder account

*Replaces 2.18 Public visitor and audience, the fan without an account, and the family that watches a stream.*

1. **Who and when.** Lotte's colleague who saw De Wolven in a café; the bassist's parents; a grandmother on an old tablet. Taps a link in WhatsApp or Instagram, or scans a QR on a poster. Any device, often an old one; thirty seconds of attention. Three moments: the link, the gig, the stream.
2. **Wants, ranked.**
   1. Hear it.
   2. Know when they play next.
   3. Be there, or watch from home.
   4. Tell a friend.
3. **Today's tools.** Instagram, a Linktree, Spotify, Bandcamp, a Facebook event.
4. **Refuses.** An account, an app, a sign-in wall in front of a stream, a page that says "open this in another browser", trackers and cookie banners.
5. **What Akkoord offers today.** Built.
   - `/p/{slug}`: bio, links, public gigs, releases, takes marked *Openbaar*, streams and replays, `.ics` and RSS, *Aanhang worden*, *Melden*. Server-rendered without script, `noindex` until the band opts in, with a preview card for chat apps (`publicpage.go`, DESIGN §6.6).
   - The release page with a player, download when allowed and a podcast feed (`publicrelease.go`, DESIGN §7.0.5); `/muzikant/{slug}` for a musician who switched it on (`publicmusician.go`).
   - `/uitagenda` with `.ics` and RSS (`publicagenda.go`); `/luisteren` when the server opts in.
   - `/kijken/{key}` for a public stream or replay, in any current browser; the live chat readable without an account (`publicwatch.go`, `livechat.go`).
   - **Volgen per e-mail:** an address alone follows a band from its page or a public release when the admin switched the use on and the band left it on; double opt-in, only new public releases and gigs, one-click unsubscribe that deletes the address; the band sees a count, never who (DESIGN §10.15, `mailfollow.go`).
   - **Kijklink:** an unlisted watch link a lid makes for one night or one home stream, for family without an account, ending on its date or when revoked (DESIGN §7.0b, docs/LIVE.md *Kijklinks*, `kijklink.go`).
   - Photos of the night on the band page, under the photo consent rules, with a removal request (DESIGN §6.6, `publicphotos.go`).
   - The public pages as one door: band, musician, night, release and post pages link to `/uitagenda` and `/luisteren` when they are on, and the landing has a door for a fan (DESIGN §7.0.3, `publichouse.go`).
   - Most public pages follow the visitor's language with a switch (M1).
   - Share links with scat only; policy pages and Over Akkoord.
6. **Gaps.**
   1. The rest of the public pages in the visitor's language: `/melden`, night photos and their consent and removal pages, the secret preview link and the policy pages are Dutch only (M1). Missing.
7. **Entry points.** A link, a QR, a search engine (only if the band opts in), a calendar or podcast subscription.
8. **Rights and limits.** Only what the band made public. Rate-limited. Never lyrics, and never member names unless a member ticked their own.
9. **Interactions.** The band, one way; the streamer, through reading the chat.
10. **Exit.** Removes the feed or the calendar. Nothing is stored about the visitor except rate-limit counters in memory.
11. **Open questions.** None.

### R10 Muzikant zonder band

*Replaces 2.6 Musician without a band. Includes the solo artist, the home streamer and the video maker.*

1. **Who and when.** Femke, 23, guitarist who just moved to Utrecht, or a singer-songwriter whose band stopped. Phone in the evening, laptop to record and upload. Very active for a few weeks, quiet once she has found a band.
2. **Wants, ranked.**
   1. Be found by people she trusts: a band that wants her instrument and style.
   2. A jam this week.
   3. A stand-in job.
   4. A home for her own songs and recordings, and people who follow them.
3. **Today's tools.** Facebook "muzikanten gezocht" groups, Marktplaats, the noticeboard at the rehearsal complex, open-mic nights, SoundCloud, Instagram, YouTube.
4. **Refuses.** Waiting days for an approval, a profile that shows her name publicly by default, paying to reply.
5. **What Akkoord offers today.** Built.
   - **Erbij vragen:** a request to the admin from the sign-in page, the landing and `/uitagenda` (`/aanvragen?muzikant=1`, `web/src/app/aanvraag.ts`), with a status link to the welcome page. An invite from a band or a jam host works too, and so does a musician's own invite from Ik → Uitnodigen (DESIGN §6.4 *Musicians invite musicians*).
   - A home without a band (UX §4q3, `homeRoutes`): the Muzikantkaart with her own recordings, Prikbord as herself, the invallerlijst, Gesprekken, contact requests, the pleinen.
   - Day-one rights during probation: *Beschikbaar*, replying to a *Gezocht*, the invallerlijst and saved searches; contact requests and invites after probation (DESIGN §10.5).
   - `/muzikant/{slug}` with releases and posts when she switches it on; *Iets uitbrengen* without a band; home streams, with her public streams and replays on that page (DESIGN §7.0.5, docs/LIVE.md, `publicmusician.go`).
   - Open jams and *Nog eens samen spelen?* (DESIGN §7.0.2, `samen.go`).
   - A band of one or two: *Band aanvragen* → *Solo of duo*, with rules and words that read right for one person and hired players as invallers (band leader's decision, 22 Dec 2026; E95). Still no open sign-up.
6. **Gaps.**
   1. The Muzikantkaart asks her instrument once and splits its jobs by moment. Missing.
7. **Entry points.** *Erbij vragen*; an invite from a musician she knows (Ik → Uitnodigen); an invaller or aanhang invite from a band she met elsewhere; a jam host's invite; *Aanhang worden* on a band page.
8. **Rights and limits.** In a band, her tier there. Without one, her home on the account (`homeRoutes`, `homeMember`); she speaks as herself, with no band labels and no band posts. A card photo needs a lid or invaller band.
9. **Interactions.** Bands looking for players (Prikbord, invallerlijst); other musicians (Muzikantkaart, Gesprekken); hosts (RSVP meespelen); her followers.
10. **Exit.** Switching the public page off takes it down at once. Deleting the account deletes her card, recordings, releases, posts and page.
11. **Open questions.** None.

### R11 Helper

*Replaces 2.10 Crew helper. Includes the friend who holds the phone for a stream.*

1. **Who and when.** Ruben does the door and the merch table for a friend's band, and sometimes films. Phone, a few times a year, the week of the gig.
2. **Wants, ranked.**
   1. The brief: times, place, where to park, whom to call.
   2. What my task is.
   3. Claim the task by name.
3. **Today's tools.** WhatsApp, a printed run sheet, AirDrop.
4. **Refuses.** Making an account to be told where to park.
5. **What Akkoord offers today.** Built.
   - The gig link `/optreden/{token}`: band, day, times, place, address, parking, and contact, catering, the stage plot and titles when ticked; a task on it is taken by name with *Ik doe dit*, without an account (DESIGN §13, `brief.go`, `crewlink.go`).
   - *Taken* on a confirmed gig for helpers with an account: a one-use invitation, the host confirms one applicant or keeps a reserve; Ik → *Mijn taken bij optredens* (UX "Helping at a gig").
   - *Vaste crew* in Band → Leden: a standing seat for someone who helps every time.
   - Event media (`crew_media.go`).
   - **Camera link:** a lid who may go live at the event, or the organiser of a scene evening, hands that night's camera to a named helper without an account. It only publishes that event's stream, inside the live window, from the first device that starts it, and dies when revoked or when the window ends (DESIGN §13 *Camera link*, docs/LIVE.md, `camera.go`).
6. **Gaps.**
   1. Reusing trusted helpers across gigs without a seat. Missing.
7. **Entry points.** The gig link from the band; a one-use crew invitation; a crew seat.
8. **Rights and limits.** Only the job's brief, times, contact, the stage plot if shared, titles. Never lyrics or private recordings. The camera link publishes one stream and grants nothing else: no playback, chat or band data.
9. **Interactions.** The regelaar or host; other helpers at the same gig; the room (R12).
10. **Exit.** The link dies after the day following the gig, or when the band revokes it. Nothing about the helper is kept beyond the name typed on the task.
11. **Open questions.** None.

### R12 De zaal

*Replaces 2.11 Sound engineer and 2.14 Venue or rehearsal-room owner and staff.*

1. **Who and when.** Daan, house technician at a small venue with ten bands a month; Petra, who runs a rehearsal complex with six rooms, and her desk staff. Laptop before the gig, phone at the desk on the day. They get a link or a copied list from the band.
2. **Wants, ranked.**
   1. The input list and stage plot, the times and one contact, in time.
   2. Bands that say upfront what they need.
   3. Any change flagged; readable in their own language; printable.
3. **Today's tools.** E-mail with a PDF, their own template, a phone call; the complex's own booking software and a paper list at the desk.
4. **Refuses.** An account per band tool. A second booking system.
5. **What Akkoord offers today.** Built.
   - The gig link `/optreden/{token}` with the stage plot, the input list and the note when the band ticks the plot, beside the times and the contact, in the visitor's language with a switch (`brief.go`). Old `/podiumplan/{token}` links redirect there (DESIGN §13).
   - For a double bill, one venue link with the running order and both bands' stage plots (DESIGN §10.14b, `doublebill.go`).
   - A crew seat for an engineer who serves several bands.
   - Room needs per rehearsal: one copyable list with counts and no names (DESIGN §10.6b, `web/src/app/needs.ts`).
   - No venue account or role, by design.
6. **Gaps.**
   1. "Changed since you opened it" for the engineer: the brief says what changed since the link was made (*Gewijzigd op {dag}: set, tijden*, S87); per visit still missing.
   2. A listing of consenting venues. Designed, on hold until a venue consents.
7. **Entry points.** A link or a copied list from a band member. No account.
8. **Rights and limits.** Exactly what the band ticked on that link, read only, until revoked or the day after the gig. A room record holds nothing about the venue beyond what bands type.
9. **Interactions.** The band, through the link or the list; the organiser (R13) outside Akkoord.
10. **Exit.** The link is revoked or expires. Nothing about them is stored.
11. **Open questions.** Does a venue ever get an account, or always a contact card that bands keep?

### R13 Organisator zonder account

*Replaces 2.12 Organiser without an account. The direct booking comes first.*

1. **Who and when.** Ilse, board member of a student association that wants a band for its winter party; a café owner a few times a year; a couple for their wedding. Laptop for the request, phone for the follow-up.
2. **Wants, ranked.**
   1. One evening, sorted: a band that fits and is free.
   2. What it costs and what is included.
   3. Agreements in one place.
   4. Hear back without chasing.
3. **Today's tools.** Instagram DMs, friends of friends, e-mail, booking sites.
4. **Refuses.** An account. A form that does not name the band she came for.
5. **What Akkoord offers today.** Built.
   - *Vraag het de band* on `/p/{slug}` where the band opted in: the question reaches the band's channel.
   - The agreement card for a direct booking, with the setlist (titles and composers) for her (*Afspraken*).
   - The mediated evening on `/avond`: proof of work, a private request code and a status page; the proposal and the agreement card, where she answers *Zo is het goed*, *Ik wil iets anders* or *Toch niet* (DESIGN §10.14, `mediation.go`, `web/src/app/avond.ts`). Mail on news when she gave an address (`organiser.go`).
   - A run sheet on the status page, derived from the agreement card's band and production lines in overnight order (`web/src/app/avondplan.ts`).
   - On a server without a mediator, `/avond` takes no request nobody would read: it lists the bands and musicians that take questions on their public page (E59, `mediation.go` `eveningForm`, `avond.ts` `drawDoor`).
   - *Aanvraag verwijderen* on the status page deletes the request and her contact details.
   - An evening with several bands she runs herself is a committee's programme (R23).
6. **Gaps.**
   1. The run sheet has the card's lines only: no load-in, doors or contact, and no link to the band's brief or stage plot. Missing.
7. **Entry points.** A band's public page; `/avond` from `/uitagenda`.
8. **Rights and limits.** Her own request through its code, the composed proposal (band names and public pages, never members, setlists or planners), her line on the agreement card. Titles only, never lyrics.
9. **Interactions.** A band directly; the mediator (R18) when there is one; the room (R12) outside Akkoord; a committee (R23) uses the same door.
10. **Exit.** *Toch niet*; the request expires or the evening ends; *Aanvraag verwijderen*.
11. **Open questions.** Must she confirm her e-mail address, talk to the mediator by phone, or both?

### R23 De commissie

*New. The committee that runs a programme with several bands. Takes the committee from R13, which keeps the one evening asked of a band or a mediator.*

1. **Who and when.** The activities committee of a student association, a café that does a summer afternoon, a neighbourhood festival: three or four volunteers who put on an afternoon or evening with several bands, a schedule and helpers, often every year, and hand it to next year's board. Laptop for the programme, phones on the day.
2. **Wants, ranked.**
   1. A schedule with slots that bands fill, without chasing each one.
   2. Volunteers who sign up for tasks by themselves.
   3. One run sheet for the day, for everyone, that follows a delay.
   4. Do it again next year, and hand it over.
3. **Today's tools.** A shared spreadsheet, a WhatsApp group of the committee, a sign-up sheet, e-mail to bands.
4. **Refuses.** An account for each committee member, helper or band; a mediator in between; typing everything again next year.
5. **What Akkoord offers today.** Built (DESIGN §10.14c, `internal/server/programme.go`, `programmepages.go`, `web/src/app/programma.ts`).
   - *Programma maken* on `/avond`, on every server, also one without a Bemiddelaar: the same proof of work and limits as a request, a private code, and the committee's own line on the agreement card.
   - Slots (performances with a fee, parts, soundcheck), *Verdelen* and *Opschuiven*; per slot a link `/avond/plek/{token}` that a band without Akkoord answers *Ja, wij spelen* with a band name, or a signed-in lid answers for the band, which puts a voorstel marked *Programma* in its planner.
   - *Zoek een band voor ons* hands one slot to the mediator when the server has one.
   - One helpers link `/avond/helpen/{token}`: tasks by time, *Ik doe dit* with a first name, a reserve when full, and a calendar entry for the shift.
   - A read-only draaiboek link `/avond/draaiboek/{token}` with every row, who helps, ticked stage plots, *Afdrukken* and *Uitloop* on the day.
   - A commissielink `/avond/commissie/{token}` for co-organisers: the three tabs and the fees, never the phone, deletion or handover.
   - *Volgend jaar opnieuw* copies the programme to a new date under the same code, without bands, names or address; *Aanvragen overdragen* hands every live request to the next board with a single-use transfer code (DESIGN §10.14).
6. **Gaps.**
   1. *Nieuwe aanvraag* under the code starts from an empty form; only *Volgend jaar opnieuw* carries the programme over. Missing.
   2. *Overnemen* is only on the request form, so a device that already holds a code lands on its status page without it. Missing.
7. **Entry points.** `/avond` from the landing or `/uitagenda`; a commissielink from the committee; the transfer code from last year's board. No account.
8. **Rights and limits.** The holder of the code: its programmes and requests. A commissielink: everything in the three tabs and the fees, never the phone, the share tick, deletion, handover or another commissielink. Bands see other bands' names only after their yes, and the committee's address and phone only after their own yes and with the tick. Titles only, never lyrics, member data or planners. The helpers, slot and draaiboek links die at noon the day after; volunteer names are erased then.
9. **Interactions.** Bands, through the slot links and the agreement card; helpers, through the helpers link; the sound person and the venue (R12), through the draaiboek; the mediator (R18) for a slot it seeks; next year's committee, through the transfer code.
10. **Exit.** *Programma verwijderen* erases the contact, the address, the volunteer names, band names typed by bands without Akkoord and every link at once; otherwise the programme is purged 90 days after its date. *Aanvragen overdragen* hands it on.
11. **Open questions.** None.

### R14 Host

*New. The jam or scene-evening host, signed in. Takes the host parts of 2.16.*

1. **Who and when.** Iris runs a monthly jam in a café, and sometimes an open mic. Laptop to publish the night, phone on the night itself, in noise, with little attention.
2. **Wants, ranked.**
   1. Publish the night once, for every month.
   2. Know who comes on what instrument.
   3. A board on the night: who is on, who is next.
   4. Let the people who cannot come watch.
3. **Today's tools.** An Instagram post, a Facebook event, a paper list on the bar.
4. **Refuses.** Typing the same night twelve times. Small buttons on a dark stage.
5. **What Akkoord offers today.** Built.
   - Open jams and open rehearsals on a band's event or as a personal scene evening: region, house rules, approval, caps per instrument, RSVP *publiek* and *meespelen* (DESIGN §7.0.2, `social.go`).
   - A recurring jam set once ("elke 2e donderdag"), each date its own event.
   - The night list on a phone: per instrument who is on and who is next, with big tap targets.
   - Going live for the night when the server has live on (docs/LIVE.md); on a person-hosted night a co-host picked among who is going may start the stream (`broadcast.go`).
   - Walk-ins on the night list, and an invite for next time (DESIGN §7.0.2, `walkins.go`).
   - One public page per night with a preview card and *Ik wil meespelen* (signed out it opens *Erbij vragen*); person-hosted nights on `/uitagenda` (DESIGN §7.0.4, `publicnight.go`, `publicagenda.go`).
   - A double bill as one shared evening with one agreement card for both bands (DESIGN §10.14b, `doublebill.go`).
6. **Gaps.**
   1. A page for the series, beside the page per night. Missing.
7. **Entry points.** Any account that may post scene events; a band's lid for a band event.
8. **Rights and limits.** Their own nights: the full list of who comes, removal, approval. The address goes only to accepted participants.
9. **Interactions.** Musicians who come to play (R10, R2); the public (R9); other bands (R15) who co-host.
10. **Exit.** Stops the series; the past nights stay with their answers.
11. **Open questions.** None.

### R15 Andere bands

*Replaces 2.15 Bands sharing a rehearsal room and 2.16 Other bands on the server.*

1. **Who and when.** Koperkapel, seen from De Wolven: the band that rents the same room on Tuesdays, lends a bassist, or plays a double bill. Two to five bands on one server.
2. **Wants, ranked.**
   1. Share a room and its costs fairly, without clashing slots.
   2. Ask a stand-in.
   3. Co-host a night.
3. **Today's tools.** A shared spreadsheet, a whiteboard in the room, one WhatsApp group of band leaders, Instagram DMs.
4. **Refuses.** Seeing or showing each other's pot, members or lyrics.
5. **What Akkoord offers today.** Built.
   - A cross-band room joined with a single-use code: weights, *Huur verdelen*, slot bookings, the shared *Wat staat er* list (`pot.go`, DESIGN §10.6, §10.6b). Gear loans stay inside one band.
   - The directory and band cards, connections and blocks, spaces with shared items and shared costs (`spaces.go`).
   - The pleinen and the Café (DESIGN §10.4), scene events and jams (DESIGN §7.0.2), repertoire overlap (`repertoire.go`).
   - A double bill as one shared evening (R14; DESIGN §10.14b, `doublebill.go`).
   - Lyrics to another band only in two opt-ins (§8): at a jam with *Tekst delen*, the host band's songs marked original in the jam pool show their text to the players during the jam window (`social.go`); a space song ticked *Mag gekopieerd worden* is copied with its text (`internal/store/spaces.go` `CopySpaceSong`). The space view itself is always scat.
6. **Gaps.**
   1. Lyrics only for eigen werk (§8). Today a copyable space song goes with its text whether or not it is eigen werk, and the jam reads *original* from the pool entry, not from the song. Designed.
   2. Slot clash warnings across the room's bands. Missing.
   3. One page per band pair with the space, costs, room and Gesprekken together. Missing.
7. **Entry points.** A room code from a lid of the other band; a directory listing (opt-in), a connection request, a space invite.
8. **Rights and limits.** Never each other's lyrics: scat, chords and titles only, with two opt-ins a band ticks itself and only for songs marked *eigen werk* (leader's decision, 23 Dec 2026): *Tekst delen* at a jam it hosts shows the players of other bands the real lyrics of its eigen werk on the night, and a song in a shared space ticked *Mag gekopieerd worden* goes with its lyrics only when it is eigen werk. A cover always goes as chords and scat, also in a copy. Both ticks say so where they are set, and the server reads eigen werk from the song itself (`songs.work`). Never each other's pot or member list beyond shared contexts. A block hides both ways. Lids manage the room; invallers book slots.
9. **Interactions.** Lids of the other bands: rent, slots, the room list, spaces; members: pleinen, Gesprekken.
10. **Exit.** Leave the room (accepted shares stay in each pot) or the space; block; unlist. A resting band leaves the directory unless it opts to stay.
11. **Open questions.** What happens to the room when its last band leaves?

### R16 Docent en leerling

*New entry for the lesson link. Akkoord stays 16+; see M3.*

1. **Who and when.** Pieter coaches a youth band and is a lid of his lesson band; Mila, 15, plays keys in it and opens his link on her phone the evening before Tuesday's lesson, sometimes with a parent.
2. **Wants, ranked.**
   1. Pupil: the songs, the chords per instrument and the date.
   2. Teacher: the same sheet for every pupil, and a take to practise with.
   3. Parent: no exposure of other children.
3. **Today's tools.** A WhatsApp group run by the teacher, the school's platform, printed sheets.
4. **Refuses.** Anything to install; an account for an under-16.
5. **What Akkoord offers today.** Built.
   - The *Lesbrief* link from a setlist (`/lesbrief/{token}`, `lesbrief.go`, UX §4s, DESIGN §13): times, place, the songs with chord charts per instrument and his own practice take. Never lyrics (he prints them), names or photos.
   - A lesson recording goes along only after he confirms the parents' consent, kept with who ticked it and when. The link expires and he can revoke it.
   - A practice list for the next lesson on the same link: fixed assignments (a song of the set, a section, an instrument, repetitions, a practice tempo) and one of the link's takes to play along; never free text or pupil data (H21, `lesbrief.go`).
6. **Gaps.**
   1. A pupil sends a take back to the teacher. Leader's decision (23 Dec 2026): yes, when the teacher turns it on, with a parent's consent under 16; only the teacher hears it, and it is deleted after its term. Designed.
7. **Entry points.** The teacher: as a lid. The pupil: only the link.
8. **Rights and limits.** The link shows only that set and what the teacher chose.
9. **Interactions.** Teacher and pupil, through the link; parents, outside Akkoord.
10. **Exit.** The link expires or is revoked.
11. **Open questions.** None.

### R24 Bandcoach

*New (was 2.26 Band coach). An adult who coaches bands; pupils under 16 stay with R16's lesson link.*

1. **Who and when.** Dirk, 41, guitarist, coaches eight adult bands of a popschool on two evenings a week. Laptop before a slot, phone in the room.
2. **Wants, ranked.**
   1. Before each slot, know what the band works on and hear what it recorded.
   2. Leave remarks the band can find again.
   3. Stay out of the band's decisions, money and rehearsal planning.
3. **Today's tools.** A chat group per band, a notebook, the school's timetable; recordings arrive as voice notes.
4. **Refuses.** Eight bands' vote prompts, pots and rehearsal asks; forgetting which band played what last week.
5. **What Akkoord offers today.** Built (E97; DESIGN §10.2 *Coach*).
   - The *Coach* label on the invaller tier: songs with lyrics, setlists, the planner and the recordings shared with the band; comments in Overleg on songs, takes and sets; editing a song or set like an invaller, each save a revision (band leader's decision, 22 Dec 2026). Server: `coachGate` (`internal/server/tierrules.go`).
   - A *Lesbrief* for the band's pupils, which a plain invaller cannot make (R16; `coachPlusGate`).
   - Vandaag → *Coaching*: every coached band in one tile, with what is new and its next date (UX §4af).
   - An optional last day, as for an invaller: the end of a term.
6. **Gaps.**
   1. Never asked about dates and never counted. Today a coach is asked about every date of each band, shows in its availability and quorum, and Ik → Agenda flags clashes between coached bands' rehearsals. Leader's decision (23 Dec 2026): a coach is never asked and does not count toward who comes. Designed.
   2. A note per band only for himself. Missing.
7. **Entry points.** A lid's invite *als coach* in Band → Leden, personal or not, or a lid changes an invaller to *Coach*. Needs an account (16+).
8. **Rights and limits.**
   - Never votes, sees no money (the pot, gages; never a candidate in the band's costs), changes no roles or line-up, his own included, and books no room.
   - Otherwise an invaller: no band management.
   - Aanhang are not to see him in the member list (R8 §8 and its gap).
9. **Interactions.** Lids (invite, the end of a term); members (Overleg, take comments); pupils only through a lesbrief.
10. **Exit.** As an invaller: the last day, a lid lowers or removes him, or the Vertrek. Account deletion ends all at once.
11. **Open questions.** None.

### R20 Huis- of scene-beheerder

*Replaces the rest of 2.19: a place or a scene that hosts many bands.*

1. **Who and when.** Tom keeps one server for a local scene, a rehearsal complex or a student union: 10 to 60 bands, the Café, the public agenda and pleinen in use. Comfortable with SSH; some time every week.
2. **Wants, ranked.**
   1. Moderation that does not eat his evenings.
   2. Plans and limits per band.
   3. Terms and a processor agreement for the bands he hosts.
3. **Today's tools.** SSH, a notes file, Signal with the band leaders.
4. **Refuses.** Reading conversations to moderate. Being the only one who can.
5. **What Akkoord offers today.** Built.
   - Beheer with pauses, access, plans and limits, requests, bands (state, badges), admins, the log, moderation (*Meldingen*, freeze, hide, invite review, probation, the statement of reasons), policy pages, the broadcast notice (DESIGN §6.4, §6.5, §6.7, §10.5; docs/BEHEER.md).
   - Plein moderators named per plein, with hand-over (R17).
   - An orphaned band gets an admin log entry.
6. **Gaps.**
   1. Moderation a place can delegate, and a line in *Basis* on what is public. Missing.
   2. Templates for terms and a processor agreement, and usage per band. Missing.
   3. An "inactive accounts" view with a retention rule written into the privacy text. Missing.
   4. *Lid aanwijzen* in Beheer when a band's only lid is gone (the CLI only today, M4). Missing.
7. **Entry points.** As R19.
8. **Rights and limits.** As R19.
9. **Interactions.** Band regelaars; reporters and the reported; moderators (R17); a second admin (R21).
10. **Exit.** As R19.
11. **Open questions.** None.

### R21 Tweede beheerder

*New. Inherits or shares the server.*

1. **Who and when.** Lars gets admin rights from Sem in one tap. The server itself lives elsewhere: the NAS in Sem's hallway, the rented server on Sem's card, the domain at Sem's registrar, the key files on Sem's disk.
2. **Wants, ranked.** Everything outside the database written down: host, payer, keys, backups, the last restore test.
3. **Today's tools.** A call with the first admin; a notes file.
4. **Refuses.** A three-hour call to find out where things are.
5. **What Akkoord offers today.** Built.
   - The nudge while there is one admin, *Beheerder maken*, a checklist, *Instellingen downloaden*, *Overdragen en mijn beheer intrekken*, each with a CLI twin (`web/src/app/adminlifecycle.ts`).
   - SELFHOST.md *Handing the server over* for everything outside the app.
   - The recovery sheet: the key files outside the database in one bundle, printed or saved by an admin and confirmed by its check code (DESIGN §9, `recovery.go`).
6. **Gaps.**
   1. The second admin's card and export: the outside facts in one place. Missing.
7. **Entry points.** *Beheerder maken* by an admin; a hand-over.
8. **Rights and limits.** As R19.
9. **Interactions.** The first admin; the bands.
10. **Exit.** As R19.
11. **Open questions.** None.

### R17 Moderator

*Role. Replaces 2.17 Plein moderator; also live chat.*

1. **Who and when.** A named member who keeps a regional or topic plein tidy, or keeps a live chat friendly during a stream. Phone or laptop, in short bursts.
2. **Wants, ranked.** A friendly channel without spam; tools that take seconds; a hand-over when they stop.
3. **Today's tools.** Facebook group admin tools.
4. **Refuses.** Moderating strangers for hours; reading reports they are not meant to see.
5. **What Akkoord offers today.** Built.
   - One to five named moderators per plein, approved by the admin; lock, move, pin, rename, hide, slow mode, an open moderation log without the reporter, *Verborgen door …* with *Bezwaar maken*, *Overdragen* to a person (`pleinen.go`, DESIGN §10.4).
   - Live chat: the streamer and up to three moderators remove, mute, block and slow the chat, and every lid of the band moderates too; the band picks the moderators before the show in the night's *Live instellen* (docs/LIVE.md, E29).
   - Escalation to the admin through *Melden* (DESIGN §10.5).
6. **Gaps.**
   1. Reports about their own plein go only to the admin. Missing for the moderator.
   2. The Café cannot be delegated. Missing.
7. **Entry points.** Proposed by a plein's owner, approved by the admin; picked by a streamer.
8. **Rights and limits.** Only that plein or that stream. Cannot read report snapshots (admins only).
9. **Interactions.** Plein members, the streamer, the admin.
10. **Exit.** *Overdragen*, or removal from the moderator list.
11. **Open questions.** None.

### R18 Bemiddelaar

*Role. Replaces 2.13 Mediator.*

1. **Who and when.** Mehmet knows the local scene and puts evenings together for organisers. Laptop.
2. **Wants, ranked.** See requests with what is missing; find bands that fit and are free; compose one proposal and follow it to confirmation.
3. **Today's tools.** Phone, WhatsApp, a spreadsheet of bands.
4. **Refuses.** Calling ten bands to find two that are free.
5. **What Akkoord offers today.** Built (DESIGN §10.14, `/bemiddeling`, `web/src/app/bemiddeling.ts`, `boekbaar.ts`): the request queue with what is missing, the evening's places, *Gebeld* before any band is asked, Boekbaar bands that fit and are free (busy or free only, never where or why), the proposal with a reservelijst, the agreement card, *Reservelijst vragen* after a cancellation. Limits: 8 bands per request, 3 requests per band per 7 days. Without a mediator the organiser's door lists bands to ask directly (R13), and a committee's programme needs none (R23).
6. **Gaps.**
   1. Rooms, gear and crew as places he can fill. Missing.
   2. Handing open requests to another mediator. Missing.
7. **Entry points.** An admin switches the *Bemiddelaar* role on in Beheer → Mensen. It is neither a tier nor admin.
8. **Rights and limits.** Only Boekbaar bands, only their free or busy for the requested date, never band content. `/bemiddeling` answers 404 to anyone else.
9. **Interactions.** Organisers (R13); lids of Boekbaar bands; the room and crew outside Akkoord.
10. **Exit.** The admin switches the role off.
11. **Open questions.** Is it one person per server or several?

### R22 Machine-eigenaar

*Role. Replaces 2.20 Machine operator.*

1. **Who and when.** Yusuf, a member who owns a NAS with a GPU and lends it to the server for storage and processing.
2. **Wants, ranked.** Help with disk and speed; know what runs on it; stop any time.
3. **Today's tools.** Cloud storage otherwise.
4. **Refuses.** Unclear duties; a machine he cannot take back.
5. **What Akkoord offers today.** Built: one program (`akkoord machine`), one link (mutual TLS to a private listener) and the Machines page, with enrolment by a single-use join code (AGENTS rule 5, DESIGN §9 *Machines*, UX §4ac); duties for recordings, backups, catalogue and processing; *Mijn machine* for the owner; *Uitfaseren*, which refuses while something depends on the machine, *Vervangen door* (every duty moves to another machine in one step, E68), *Pauzeren* and *Toegang intrekken* (`adminmachines.ts`).
6. **Gaps.**
   1. Adding a machine without a checkout (a published image and one run line). Designed.
   2. A machine on another network, with a recipe and a reachability test. Designed.
7. **Entry points.** The admin makes a join code; the machine enrols once and offers what its self-check passed. It does nothing until an admin gives it duties.
8. **Rights and limits.** Holds opaque objects. No browser access, song text, member or band data (AGENTS rule 5).
9. **Interactions.** The admin.
10. **Exit.** *Uitfaseren* or *Toegang intrekken*; its duties return to the app host.
11. **Open questions.** None.

### M1 Anderstalig

*Modifier. Replaces 2.24 Non-Dutch speaker.* Any persona in English, German or French: Lucas, a French exchange student who stands in for a semester, is R5 with M1.

- **Built.** The whole app in Dutch, English, German and French, automatic from the browser or chosen in Ik → Instellingen → Taal; push and mail in the recipient's language, Dutch as fallback; recovery words per language; *Vertaling verbeteren* sends a suggestion to the admin (DESIGN §14).
- **Built.** Most server-rendered public pages follow the visitor's language, with a switch: the band page, musician, agenda, a night, discover, release, post, press kit, the gig link, the lesson link and the move pages (`newPubTemplate` in `publiclang.go`); the watch page and a kijklink follow it too, without a switch.
- **Missing.** `/melden`, the night photos with their consent and removal pages, the secret preview link (`publicsecret.go`) and the policy pages are Dutch for everyone. Every public page and mail is part of an M1 walk.
- **Open question.** Formal or informal address in German and French.

### M2 Wachtend

*State. Replaces 2.5 Waiting member.* Anyone between asking to join and being let in: Kees, who asked to join Koperkapel through a link for several people.

- **Built.** A link for several people waits for a lid's *Toelaten* after a number comparison; a personal invite admits at once (DESIGN §6.1). With *Een tweede lid keurt goed* on, a lid other than the link's maker approves (DESIGN §10.2). The waiting screen shows *Je aanvraag bij {band} wacht*, the check number, *Gevraagd op …* and *Verzoek intrekken*; each lid gets one reminder a day after the request. A request stays until someone decides; there is no expiry. The wacht tier has personal routes only (`personalRoutes`).
- **Exit.** Approved: the page opens into the band. Rejected: removed. *Verzoek intrekken*: with no other band he keeps an empty home (Ik). He can delete the account.

### M3 Onder de 16

*Policy. Replaces 2.9 Minor.* Akkoord is for people of 16 and older (DESIGN §10.5a). Every way in that makes an account asks *Ik ben 16 jaar of ouder* and keeps the date (`accounts.age16_at`), never a date of birth. *Melden* → *Jonger dan 16* lets the admin remove the account with the same removal as *Account verwijderen*; what she made stays with the band under her name. A pupil under 16 gets only the teacher's lesson link (R16).

### M4 Na een overlijden

*Event. Replaces 2.25 After a death, or an abandoned account. A leaving event of R7.*

- **Built.** *In memoriam* (DESIGN §10.2d, `memoriam.go`): a lid asks from the member's row in Band → Leden, a second lid confirms (one is enough without another lid). The member becomes oud-lid with name, recordings, songs, messages and parts kept, a quiet *in memoriam* by the name, and nothing asks them anything any more. The person's own devices get an alert and can undo it for 30 days. Next of kin ask the admin, who deletes the account in Beheer with a note in the audit log. A lid can still remove a member or start an Overdracht on their behalf.
- **When the only lid is gone.** Beheer → Bands → the band shows *Geen lid meer*, and *Lid aanwijzen* makes one of its remaining signed-up members lid, after a fresh sign-in and with a line in the log; a band that went read-only for it opens again (S86, DESIGN §6.4). An invite printed by `akkoord invite` still grants lid to someone new (DESIGN §10.2).

### Not personas

- **The operator with several machines.** App host, storage machine, GPU host, a Frameworks tenant, a management host. That is R20's and R22's journey taken far; those journeys are core and keep growing. One rule stays: R19's first day is not counted as unfinished because an extension R19 has not chosen is missing.
- **Outside services** (was 2.22): YouTube and Spotify players, LRCLIB, MusicBrainz, Cover Art Archive, Deezer, iTunes Search, push services, an optional SMTP relay, the catalogue dataset hosts. Stakeholders under AGENTS rule 5: they receive only what it allows, through a fixed host list, only artist, title or id, players only signed in and on play, push payloads encrypted, licences on `/licenties`.
- **Outside contributors** (was 2.21): developers, translators and testers work in the repository (CONTRIBUTING.md, AGENTS.md, the Unlicense), not in the app. Contributors are listed in Over Akkoord (`web/contributors.txt`).

---

## 3. Stakeholder interaction matrix

Read a row as "this persona deals with that one through…". The table is
symmetric, so each pair is listed once. Missing and designed paths are marked.

| Who | With whom | Through (status) |
|---|---|---|
| Regelaar (R1) | Lid (R2, R3) | Dates, *Herinner*, *Delen* to the group chat, sets, pot, proposals (built) |
| Regelaar (R1) | Stille lid (R4) | *Via* answers, his own briefing, print, *Voor wie* print for him (built) |
| Regelaar (R1) | Invaller (R5) | Personal briefing, personal invite, *Invaller zoeken*, leerlijst, pot line (built); told when the set changes, asked only about her own dates (designed) |
| Lid (R2, R3) | Lid | Everything in the band; four-eyes approvals, proposals, Bandafspraken and rest votes (built) |
| Lid | Aanhang (R8) | Aanhang invite, Aanhang channel, gigs, *Voor aanhang* takes and nights, automatic follow (built) |
| Lid | Waiting (M2) | *Toelaten* in Band → Leden, one reminder, *Verzoek intrekken* (built) |
| Lid | Vertrekkend lid (R7) | Overdracht, afscheidsmap, Kroniek, waking, the *Stil geworden* notice (built) |
| Lid | Helper (R11) | Gig link with *Ik doe dit*, *Taken*, *Vaste crew*, camera link (built) |
| Lid | De zaal (R12) | Gig link with the stage plot, *Techniek delen* for a crew seat, copyable room list, a double bill's venue link (built); "changed since" on the brief (designed) |
| Lid | Organisator (R13) | *Vraag het de band*, the agreement card, her run sheet (built) |
| Lid | Commissie (R23) | The slot link (*Ja, wij spelen* or *Ja, voor {band}*), *Programma van de middag* on the afspraak, the agreement card (built) |
| Lid | Bandcoach (R24) | Invite *als coach*, Overleg, *Coaching* on his Vandaag (built); never asked about dates (designed) |
| Lid | Bemiddelaar (R18) | Calm request in Vandaag, Interesse, agreement card (built) |
| Lid | Andere bands (R15) | Rooms, directory, connections, spaces, shared costs, pleinen, double bills (built); lyrics of eigen werk only, covers as scat (designed) |
| Lid | Beheerder (R19, R20) | Band aanvragen, plan requests, *Contact met beheer*, read-only states (built) |
| Lid | Publiek (R9) | `/p/{slug}`, releases, `.ics`, RSS, public streams, share links with scat, *Volgen per e-mail*, kijklink, night photos (built) |
| Docent (R16) | Leerling (R16) | *Lesbrief* link with the practice list (built); a pupil's take back to the teacher (designed) |
| Invaller (R5) | Bands looking for a stand-in | Invallerlijst, *Invaller zoeken*, jam call (built) |
| Muzikant zonder band (R10) | Bands | *Erbij vragen*, Muzikantkaart, Prikbord, invallerlijst, Gesprekken (built) |
| Musician | Musician | Contact request, Gesprekken, *Nog eens samen spelen?* (built) |
| Host (R14) | Musicians and publiek | Open jams, recurring nights, RSVP, the night list, walk-ins, a public page per night (built) |
| Commissie (R23) | Helpers (R11), the zaal (R12) | Helpers link, draaiboek link (built) |
| Aanhang (R8) | Scene | Scene agenda, RSVP as publiek; the pleinen only with the Muzikantkaart on (built) |
| Any member | Beheerder | *Probleem melden*, *Melden*, statements of reasons (built) |
| Moderator (R17) | Plein members, stream viewers | Hide, slow, lock, log, hand-over; live chat tools (built) |
| Beheerder (R19) | Tweede beheerder (R21) | *Beheerder maken*, *Overdragen*, settings export (built); the second admin's card (missing) |
| Beheerder | Machine-eigenaar (R22) | Join code, duties, *Mijn machine*, *Vervangen door* (built) |
| Beheerder | Outside services | Operator keys for lookup, SMTP relay (built) |
| Member | Outside services | Song lookup on request, players on play, push (built) |

---

## 4. Journeys per persona

Short numbered flows. Each ends with how the person leaves.

**De regelaar.**
1. Founding, once: opens `/aanvragen`, fills band name and note, solves the proof of work and keeps the status code. The admin approves; the start code makes the band and her account, and she is the first lid.
2. Adds sample songs or imports sheets, invites the others (a personal invite for each), plans the first rehearsal.
3. Every week: proposes Thursday, taps *Delen* and pastes the line into the group chat. Bandmates answer from the notification; what Henk says in the chat she fills in *via Noor*. *Herinner* reaches the rest.
4. Before a gig: the set, the Draaiboek, a personal briefing for the stand-in and the gig link for the helper and the technician.
5. After the gig: the pot and *Wie betaalde wat*.
6. Exit: hands lid duties to another lid, then leaves through Overdracht, or the band rests.

**Actief lid.**
1. Opens a personal invite and is in at once; or opens a link for several people, compares the number with the lid and waits for *Toelaten*.
2. Daily use: Vandaag, songs, the leerlijst, takes, the band chat, the pot.
3. Conflict: proposals with a deadline, Bandafspraken, *Melden* for abuse.
4. Pause: votes to rest. The band becomes read-only, the export still works.
5. Exit: Overdracht (keep, give or take ink), the personal export, oud-lid. Or deletes the account, which runs the same choices per band plus whether the name stays or becomes "Oud-lid".

**Passief lid.**
1. A notification on the bus: *Kun je 24 december (avond)?*. Taps *Kan*; nothing opens.
2. The night before rehearsal: opens the set from the line in the group chat.
3. Exit: as the actief lid.

**Het stille lid.**
1. Says "ik kan" in the group chat. The regelaar fills it in on the day sheet; it shows *via Noor*.
2. Gets his own briefing in WhatsApp: his part, the set as scat sheets, the times and place. Taps *Ik speel mee* and adds the date to his calendar.
3. Exit: as his tier; the link expires with the gig.

**Invaller.**
1. Asked in a DM for 14 March. The regelaar adds her to the gig's line-up and sends her personal briefing; or a personal invite when she will play more often.
2. From the link: her part, the set with keys and reference takes, the times, place and fee. Taps *Ik speel mee*. With an account: the leerlijst with the predecessor's part.
3. Plays the gig. With an account she sees her own pot line.
4. Exit: the link dies the day after the gig; an invite with an end date makes her aanhang or oud-lid by itself; or she leaves through Overdracht.

**Muzikant in meerdere bands.**
1. Joins a second band while signed in. The band switcher shows both with tier pills.
2. Answers availability once. Automatic answers and clashes appear across bands.
3. Exit: per band through Overdracht. Account deletion ends all at once.

**Beheerder.**
1. Installs, opens the setup link and becomes admin.
2. Approves band and musician requests, watches health and backups, moderates.
3. Exit: hands the server over, or announces shutdown per the terms. Bands go read-only and download until the last day.

**Vertrekkend lid.**
1. Starts Overdracht, or a lid starts it, and chooses per song what happens to her ink.
2. Becomes oud-lid: the Afscheid page with the takeaway and the afscheidsmap while open.
3. Returns: a new invite, or two former lids wake the resting band with her old tier.
4. Exit: account deletion. History stays under her name, or under "Oud-lid" in the bands where she chose that.

**Aanhang.**
1. Gets an aanhang link from a lid and joins at once.
2. Sees gigs and setlist titles, listens to takes marked *Voor aanhang*, chats in the Aanhang channel, RSVPs to scene events, and is told about releases and premières.
3. Helps at a gig through the gig link or *Taken*.
4. Or asks on the public band page (*Aanhang worden*) and waits until a lid approves.
5. Exit: *Niet meer volgen* in the band menu. A lid removes them, or they delete the account.

**Publiek zonder account.**
1. Taps the band's link in a WhatsApp group; the preview shows the band and a picture. Or scans a QR at a gig and opens `/p/{slug}`.
2. Plays an *Openbaar* take and subscribes to the `.ics`.
3. Watches a public stream or replay from a link in any browser, and reads the chat.
4. Exit: unsubscribes. Nothing is stored.

**Muzikant zonder band.**
1. Taps *Erbij vragen* on `/uitagenda` or the sign-in page; the admin approves. Or a band, a jam host or *Aanhang worden* lets her in.
2. Fills in the Muzikantkaart, opts into the invallerlijst, posts on Prikbord, saves a search, goes to a jam.
3. A match leads to a contact request, a Gesprek, a trial invaller invite.
4. Exit: deletes the account. If all her bands end, she keeps her home (UX §4q3).

**Helper.**
1. Gets the gig link in WhatsApp, opens it without an account, types his name under *Deur* and taps *Ik doe dit*.
2. On the day: times, place, parking and whom to call, from the same link.
3. Exit: the job ends with the gig; the link dies the day after.

**De zaal.**
1. The technician receives the gig link, opens it without an account and prints the stage plot and input list. The room's desk gets the copied list of what the band needs.
2. Exit: the band revokes the link, or it expires.

**Organisator.**
1. Asks the band directly with *Vraag het de band* on its page, and gets the agreement card. Or asks through `/avond` and keeps a private request code.
2. The mediator composes one proposal. She answers it and confirms her line on the agreement card.
3. Opens the run sheet on the status page on the day.
4. Exit: *Toch niet*, or the evening ends; *Aanvraag verwijderen* deletes her details.

**Host.**
1. Publishes a jam once as "elke 2e donderdag", with instruments, caps and house rules, and shares the night's public page.
2. Musicians sign up to play, the public to come.
3. On the night: the night list on a phone, who is on and who is next; a walk-in goes on the list and gets an invite for next time.
4. Exit: stops the series.

**Commissie.**
1. Makes a programme on `/avond` with *Programma maken*: four slots, a soundcheck, tasks for the door and the bar; keeps the code.
2. Sends each slot link to a band; bands answer *Ja, wij spelen*. Posts the helpers link in the association's group; volunteers take tasks by name.
3. Shares the commissielink with a co-organiser and the draaiboek link with the sound person.
4. On the day: *Uitloop* +10 shows on every page.
5. Next year: *Volgend jaar opnieuw*, or *Aanvragen overdragen* to the new board.
6. Exit: *Programma verwijderen*, or the programme is purged 90 days after its date.

**Andere bands.**
1. A lid creates a room and gives a code to the other band's lid; they book slots, split rent monthly and accept shares in each pot.
2. List in the directory, connect, open a space; co-host a jam, share costs, talk in a plein.
3. Exit: leave the room or the space, block or unlist.

**Docent en leerling.**
1. The teacher makes a *Lesbrief* link from the lesson set and posts it in the class group.
2. The pupil opens it signed out: songs, chords per instrument, his take, Tuesday 15:00, and the practice list for the next lesson.
3. Exit: the link expires or he revokes it.

**Bandcoach.**
1. A lid invites him *als coach*; later a second band does the same.
2. Before a slot: Vandaag → *Coaching* shows per band what is new and the next date; one tap opens the newest take.
3. Leaves a remark in Overleg on the take or the song.
4. Exit: the last day of the term, or a lid removes him.

**Tweede beheerder.**
1. Gets *Beheerder maken* from the first admin and downloads the settings.
2. Exit: hands over in turn, or revokes their own admin.

**Moderator.**
1. Proposed for a plein, approved by the admin; or picked by a streamer.
2. Hides, slows or locks; the log shows it without the reporter; escalates through *Melden*.
3. Exit: *Overdragen* to another person.

**Bemiddelaar.**
1. Gets the *Bemiddelaar* role from an admin.
2. Reads the queue, calls the organiser, asks Boekbaar bands that are free (rooms, gear and crew are not in the slice yet).
3. Follows confirmations on the agreement card, asks the reservelijst after a cancellation.
4. Exit: the role is switched off (handing over open requests is missing).

**Machine-eigenaar.**
1. Enrols the machine with a join code; the admin gives it duties.
2. Exit: *Uitfaseren* once nothing depends on it, or *Vervangen door* another machine in one step.

**Wachtend.**
1. Opens a link for several people in a band and waits on *Wacht op goedkeuring*.
2. Approved: the page opens into the band. Rejected: removed.
3. Exit: *Verzoek intrekken*. Can delete the account.

**Onder de 16.** Not on Akkoord: every new account declares 16 or older; a report *Jonger dan 16* lets the admin remove the account (M3).

**Na een overlijden.**
1. A lid asks *In memoriam* from the member's row; a second lid confirms (DESIGN §10.2d).
2. The member becomes oud-lid with a quiet *in memoriam*; nothing asks them anything any more. Next of kin ask the admin to delete the account.
3. If no lid is left, the admin issues a lid invite to a remaining member.
4. Exit: history stays under the name.

### Publishing and following (partly built, DESIGN §7.0.5)

Built: a band's release with its pages, feed, download and embed, the band's channel with posts and replies, following with the bell, push, e-mail and digest, aanhang following their band automatically, a musician's own recordings, releases, posts and public page, and the signed-out notice form. The band's own numbers show the follower total and, per release, the people who listened: one real listen once per person (E83).

**Lid publishes a release.** Anna, lid of De Wolven, after a rehearsal where three takes of their own song *Nachtbus* were published in the band.
1. In Opnames she opens the best take and picks *Uitbrengen…*.
2. The form fills the title from the song and the date from the take. She keeps the band logo as cover and writes a note: *Opgenomen in de oefenruimte, nog zonder solo*. There is no lyrics field; a line from the song in the note is refused.
3. The take is ticked *eigen werk*, so *Iedereen* and *Downloaden toestaan* are offered. She picks *Iedereen*, leaves downloads off and replies on.
4. A preview shows the public page as an outsider sees it: cover, title, band, date, note, player. No member names, no setlist, no other takes.
5. *Uitbrengen*. The release gets its page in the app and on `/p/de-wolven/r/…`, a post on the band's channel, an item in the band's RSS feed, and one notice per follower, aanhang included.
6. A week later Band’s *Uitgaven* tile reads "nieuw" and opens Band → Bandpagina → *Uitgaven*, with downloads per week and the follower total. It never shows who.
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
5. Her own numbers show how many follow her and how many people listened to each release, never who (DESIGN §7.0.5, E83).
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

---

## 5. Old numbers

The catalogue used numbers 2.1–2.26 until 22 Dec 2026. Older commits,
changelog lines and migration comments still use them.

| Old | Now |
|---|---|
| 2.1 Band founder | R1 De regelaar |
| 2.2 Lid | R2 Actief lid and R3 Passief lid |
| 2.3 Invaller | R5 Invaller |
| 2.4 Aanhang | R8 Aanhang (crew duties: R11) |
| 2.5 Waiting member | M2 Wachtend |
| 2.6 Musician without a band | R10 Muzikant zonder band |
| 2.7 Multi-band musician | R6 Muzikant in meerdere bands |
| 2.8 Ex-member and the resting band | R7 Vertrekkend lid en rustende band |
| 2.9 Minor | M3 Onder de 16 (the lesson link: R16) |
| 2.10 Crew helper | R11 Helper |
| 2.11 Sound engineer | R12 De zaal |
| 2.12 Organiser without an account | R13 Organisator zonder account |
| 2.13 Mediator | R18 Bemiddelaar |
| 2.14 Venue or rehearsal-room staff | R12 De zaal |
| 2.15 Bands sharing a rehearsal room | R15 Andere bands |
| 2.16 Other bands on the server | R15 Andere bands (hosting nights: R14) |
| 2.17 Plein moderator | R17 Moderator |
| 2.18 Public visitor and audience | R9 Publiek zonder account |
| 2.19 Server operator and admin | R19 De beheerder zonder ontwikkelkennis and R20 Huis- of scene-beheerder |
| 2.20 Machine operator | R22 Machine-eigenaar |
| 2.21 Outside contributor | Not a persona (§2, end) |
| 2.22 Providers | Not a persona (§2, end) |
| 2.23 Low-tech or offline member | R4 Het stille lid |
| 2.24 Non-Dutch speaker | M1 Anderstalig |
| 2.25 After a death | M4 Na een overlijden (an event of R7) |
| 2.26 Band coach | R24 Bandcoach |
