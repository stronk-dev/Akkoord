# Akkoord — published takes: where they live, how they are found and discussed (design, Dec 2026)

Status: **built** (Dec 2026). The band leader decided Q1–Q12 (§8); §10
says what was built and where. Sections 1–7 are the design as it was argued,
kept for the reasons. The question: recordings belong to a session and are
cut into chapters, but where are the published takes linked from, where do
they appear, and how does the band find and discuss them?

Background: DESIGN §9 (*Published takes*, *Keepers and archive*), UX §4d
(Opnames), §4e–4f (Overleg), BANDS.md (multi-band, in progress elsewhere).
The long-term aim is to share the songs and the interesting recordings.

## 1. What happens today (walked through on master 8de6483)

A scratch server (port 19240, ffmpeg on) with *De Wolven*: three songs
(*Mr Magic*, *Havenlicht*, *Nachtbus*), the setlist *Kerstgig Paradiso*, a
rehearsal on 8 Oct and the gig on 12 Dec, both with that setlist. Anna
uploaded a session for each day, linked the chapters with *Liedjes uit de
setlijst* and published: one take from October (*Mr Magic*), all three from
the gig. Cas and Dirk joined afterwards and walked every surface at
1400×900 and 390×844. Scripts and screenshots are in the session scratchpad
(`takes/setup.mjs`, `takes/walk.mjs`, `takes/mini.mjs`, `takes/shots/`).

### 1.1 Where a take surfaces now

| Place | What a bandmate sees of a take | Shot |
|---|---|---|
| Rail *Opnames* | a count: **one per take** (3 after one publish) | `desk-01-home-liedjes` |
| Bell (*Meldingen*) | **nothing**: notices are mention, reply, share, connect, space only | `desk-02-meldingen` |
| Live toast (if online) | "X deelde een opname met de band: *title*", **once per take**, each replacing the last | – |
| Opnames list | a flat list, newest first: takes and the uploader's sources mixed, each take "… · 0:53 · 1 nrs" | `desk-03`, `phone-03`, `anna-opnames-list` |
| The take (`/opnames/{id}`) | its waveform, a one-row *Hoofdstukken*, comments; links to the event and setlist; *Bewerken* as the primary button | `desk-04-take`, `phone-04-take` |
| Song page | nothing on the sheet; in **⋯ Meer**, under *ChordPro* and *Delen zonder tekst*, above *Liedje verwijderen*: "12 dec 2026 Mr Magic · 0:53 · take" with play, favourite, loop | `desk-06`, `phone-06` |
| Stage | nothing | `desk-14-stage` |
| Meespelen dock | nothing: its sources are YouTube, Spotify, a local file and the metronome | – |
| Setlist | nothing (its ▶ opens stage) | `desk-07-setlist` |
| Agenda day | each take as its own row: "Nachtbus · Avond · 0:59 · 1 nummers · gedeeld door Anna" | `desk-08-planner-day` |
| Agenda event (the gig) | no link to that night's takes | `desk-08-planner-day` |
| Oefenen | nothing | `desk-09-oefenen` |
| Overleg channels | nothing, unless someone posts a card | `desk-10`, `desk-16` |
| Overleg *Onderwerpen* | nothing, even after a timed comment on a take (its conversation is a `topic` anchored to the recording but not listed) | `desk-12` |
| *Delen…* picker | every take **twice** ("Mr Magic" and "Mr Magic: Mr Magic"), told apart only by the date | `desk-11-delen-opnames` |
| Mini player | works across views: "Mr Magic / Mr Magic · 0:04 / 0:53"; no queue | `desk-13`, `phone-13` |
| Search | the song list's filter only; recordings, markers and comments are not searchable | – |
| Spaces | a take can be carded into a space and streams **only its own file** | – |
| Source ↔ take (uploader) | the source's chapters say *gepubliceerd* with a link; the take says *Editie van …* only inside the editor | `src-paradiso-after` |

### 1.2 Friction, concretely

1. **One publish is N separate events.** Publishing the gig's three songs
   gives three unread items on the rail, three toasts that overwrite each
   other, and nothing in the bell. Someone who was offline sees only "3" on
   *Opnames*. Nothing says "Anna published the gig". With five rehearsals of
   five songs, the list and the count become noise.
2. **The night is lost.** Takes are not grouped back into "Kerstgig
   Paradiso, 12 Dec". The planner day lists them one by one ("1 nummers"),
   the gig event has no link to them, and the setlist has none either. The
   take links out to the event and setlist, but nothing links back.
3. **The Opnames list mixes two kinds of thing.** Long private sources
   (*Eigen ronde*) sit between 53-second takes. A take always says "1 nrs".
   Two *Mr Magic* rows differ only by the date. There is no filter (song,
   kept, with comments) and no grouping.
4. **Takes are hidden on the song.** The song is where a take belongs, but
   the takes are in the ⋯ inspector between *Delen zonder tekst* and *Liedje
   verwijderen*. They are not on the sheet, in stage, in the Meespelen dock
   or the werklijst. The row repeats the song's own title and says neither
   who nor which event; it has no comment count and no compare.
5. **No band reference take.** Favourites are per member. Nothing on the
   song says "this is the one we practise against", and Oefenen does not
   know takes exist (the loop and slow-down live only in the Meer panel and
   on the take).
6. **Discussion does not travel.** A timed comment on a take reaches nobody:
   no notice to the uploader, nothing in *Onderwerpen*, no unread dot outside
   the take. A card posted in a channel and the take's own conversation are
   unrelated: replies under the card stay in the channel, and the card does
   not show that the take has comments.
7. **The *Delen…* picker is ambiguous.** Each take appears as a recording
   and as its only chapter. For the uploader it also offers the source's
   chapters, and sharing one of those into a space streams the whole private
   source (the UI warns, but the take was the right thing to share).
8. **The take page is the source page.** A take shows *Hoofdstukken* with
   one row, a chapter favourite and a chapter keep (heart) next to the
   recording's own *Bewaard* (another heart). *Bewerken* is the primary
   button for every bandmate, although editing someone's take makes it drift
   from what *Bijwerken* on the source will later replace.
9. **Header layout breaks.** On the take, the title wraps behind the facts
   at 1400 px ("Mr / Magic"); on a phone the title, facts, take note, buttons
   and codec line overlap in four columns (`phone-04-take`). On the source
   page the *Hele opname verwerken…* note runs under the button stack
   (`src-paradiso-after`).
10. **No listening order.** The mini player plays one recording. "The best
    takes of the setlist, in order" cannot be done.
11. **Docs drift.** DESIGN §10 said a recording conversation needs "not a
    take", meaning the condensed child; published takes have conversations
    (`POST /api/recordings/{take}/conv` works). Fixed in DESIGN with this
    document.

## 2. The object model in plain words

```
session (source)  ──chapters──►  segment (a song in the source)
   private to the uploader            │ Selectie publiceren
   (+ Meekijken helpers)              ▼
                               published take  ──song──►  song
                               (own file, own conversation, favourites,
                                Bewaard, unread, archive)
```

- **Session (source).** The long file from a recorder or the browser: a
  rehearsal, a gig. It is the uploader's workbench. It stays private unless
  shared as a whole (*Delen met band*), which should become rare. It is
  deleted on request once its songs are out (*Hele opname verwerken…*).
- **Segment / chapter.** A stretch of the session: a song (linked to a band
  song and setlist position) or a pause. Only the uploader and helpers see
  them.
- **Published take.** One chapter turned into its own small recording: a
  take of that song. It is what the band sees, discusses, favourites, keeps
  and shares. Nothing of the source reaches it (DESIGN §9).
- **Song.** A take always belongs to one song (through the chapter). The
  song is a take's natural home: "all takes of *Mr Magic*" is the song's
  history.
- **Best take.** Today: each member's favourite (one per song). Proposed: the
  band's favourite is derived (most favourites, ties to the newest), shown
  on the song; members keep their own for practice (Q4).
- **Keeper (*Bewaard*).** A take someone wants to keep. Keepers, favourites
  and references stay with their song when their session is archived.
- **Archive** (16 Dec 2026: by hand, per session). *Archiveren* on a session
  (any member) folds it away and its takes leave the songs, the setlist queue
  and the lists, except keepers, favourites and references. *Terughalen*
  undoes it. Nothing ages into the archive and nothing is deleted.

### 2.1 Do we need something above the take?

Two different things are hiding in the question.

- **The publish batch ("sessie" in the UI).** One *Publiceren voor de band*
  is one event with a date, maybe a planner event and a setlist, an
  uploader, and the takes it produced. The band thinks in nights ("the
  Paradiso gig"), not in 53-second files. A batch is needed for the digest
  notice, the grouped list, the event link and the card. It is derived, not
  curated: a `publish_batch` id on each take, set when the publish creates
  or re-shares the take. It names only what the takes already carry (day,
  event, setlist, uploader), so nothing of the source leaks. In particular
  it never shows "3 of 7 songs published".
- **A release ("selectie" or "EP").** A named, ordered list of takes chosen
  by someone, possibly across nights: "Beste takes voor de demo", "Wat we
  de bookers sturen". It is a playlist object. It is useful for sharing with
  another band or aanhang, and for "listen before the gig". It is **not
  needed first**: a setlist already gives the order, and "the band's best
  take of each setlist song" can be derived (Q9).

Recommendation: build the batch now (it fixes friction 1–3), derive the
setlist listening order, and leave curated releases for when spaces and
aanhang need them.

## 3. User journeys

Members: Anna (uploads, plays keys), Bas (bass), Cas (drums, was away).

### J1. Anna publishes five songs from a rehearsal: the band gets one notice
- **Entry.** Anna finishes the editor, *Selectie publiceren*, ticks five
  songs. New in the dialog: an optional line of text ("Lekker strak vandaag,
  vooral Havenlicht") and *Ook in Algemeen plaatsen* (Q2).
- **Shown.** To the band, one notice in the bell: "Anna publiceerde 5
  nummers van de repetitie van 8 okt". The rail count counts batches, not
  takes (Q2). Online members get one toast. If posting is ticked, Algemeen
  gets one **digest card**: date, event, setlist, five rows (song, length,
  play), Anna's text.
- **Discuss.** Under the digest card in Algemeen; or per take, in its own
  conversation (J4).
- **Notified.** One notice per member per batch. *Bijwerken* later sends no
  new notice (the card shows "bijgewerkt"); adding songs to the batch later
  updates the same card and notice ("+2 nummers").

### J2. Cas, back from holiday, catches up
- **Entry.** The bell ("Anna publiceerde 3 nummers van Kerstgig Paradiso"),
  the rail count, or the planner (the gig day and the event show "3 takes").
- **Shown.** The batch page (`/opnames/sessie/{batch}`, or the grouped
  Opnames list opened at that batch): the night's facts and its takes in
  setlist order, each with play, length, favourite count and comment count,
  *Alles afspelen* (plays them in order in the mini player).
- **Discuss.** A batch has no conversation of its own. The digest card in
  the channel is the place for "nice gig", and a take's conversation is for
  "at 1:32 …".
- **Notified.** Nothing more. Opening the batch marks its takes read.

### J3. A member wants to hear how *Mr Magic* evolved over three months
- **Entry.** The song page: an *Opnames* button in the song bar with a
  count (like *Overleg*), or the song's row under *Per liedje* in Opnames.
- **Shown.** A **timeline** of that song's takes, oldest to newest, with
  date, event (rehearsal or gig), length, tempo if measured later, favourites
  and keepers marked. *A/B*: pick two takes; the player switches between
  them at the same relative position (both are aligned at 0 because a take
  starts at the song). *Alles afspelen* plays them oldest first.
- **Discuss.** A take's conversation, or *Onderwerp over dit liedje* (the
  song's existing threads).
- **Notified.** Nothing.

### J4. Bas comments at 1:32 on a take and Cas replies
- **Entry.** The take page: click the comment lane at 1:32, or C.
- **Shown.** The avatar on the lane; the comment in the list. A **timed
  quote** wherever the message appears as chat: "op 1:32 in *Mr Magic*
  (12 dec)", click to play from there (`/opnames/{id}?t=92`).
- **Discuss.** Cas answers under it on the take (one level, as now).
- **Notified.** The uploader, and everyone who already commented on the
  take or favourited it, get a notice ("Bas reageerde op 1:32 in *Mr
  Magic*"; Q6). Mentions and replies notify as now. The take's conversation
  is listed under *Onderwerpen* (anchored, filter *Opnames*) with unread
  dots, and the song's *Overleg* count includes it.

### J5. Before the Melkweg gig, Dirk listens to the setlist's best takes in order
- **Entry.** The setlist (*Luisteren*, next to *Spelen*), or the gig event
  in the planner ("Beste takes van de setlijst").
- **Shown.** A queue in the mini player: for each song in setlist order, the
  band's favourite take (else the newest keeper, else the newest take);
  songs without a take are skipped and listed ("geen opname: Nachtbus").
  Next/previous track on the lock screen (Media Session).
- **Discuss.** –
- **Notified.** Nothing.

### J6. Sharing a great take with a friendly band
- **Entry.** The take's ⋯ → *Delen met andere band…* (picks a space and
  channel), or *Delen…* in a space channel, filtered to takes.
- **Shown.** In the space: the take's card (title, date, length, sketch, the
  owning band). The other band streams the take only. The picker no longer
  offers source chapters in a space.
- **Discuss.** The shared item's own space conversation (as now), never
  merged with the band's own discussion of the take.
- **Notified.** The other band's members get the existing *share* notice.
  The owning band sees "gedeeld met Koperkapel" on the take.

### J7. Finding "that take where the solo went great" months later
- **Entry.** Opnames → search/filter: song, period, *Bewaard*, *met
  opmerkingen*, and text that matches marker labels and comment bodies
  ("solo").
- **Shown.** Takes with the hit in context: "marker *solo* at 1:32",
  "comment by Bas at 1:32: *die solo!*"; clicking plays from there.
- **Discuss.** –
- **Notified.** Nothing. The lesson for the future: *Bewaard* or a favourite
  at the time keeps it out of the archive.

### J8. Deciding which take is the reference for practice
- **Entry.** The song's takes timeline: each member stars a favourite (as
  now).
- **Shown.** The most-starred take is the band's **Referentie** (badge, top
  of the list; your own favourite marked when it differs). It is a source in
  the Meespelen dock (play along, loop a section, slow down, and the sheet
  follows if the song has timed sections), and in Oefenen the werklijst item
  for that song gets *Luister de referentie*.
- **Discuss.** If people disagree: a thread on the song, or a vote later if
  needed (not proposed now).
- **Notified.** Nothing (a changing reference is not news).

### J9. Cleaning up
- **Entry.** Anna's sources: after publishing, the source shows what came
  out and *Hele opname verwerken…* (as now), plus a list of her sources under
  *Mijn bronnen* with their sizes. The band's takes: the archive does the
  rest.
- **Shown.** Opnames → *Archief*: old takes nobody kept, favourited or put
  in a release. Takes from the same batch stay together.
- **Discuss.** –
- **Notified.** Nothing is deleted automatically, so nothing to notify. A
  take is deleted only by its uploader (confirmed; its conversation goes
  too).

### J10. Anna fixes a cut after the band already listened
- **Entry.** The source → editor → move the edge → *Bijwerken (1)*.
- **Shown.** The take keeps its id, comments (shifted) and favourites;
  "bijgewerkt" on the take and its card.
- **Notified.** No new notice (the batch's notice already exists); people
  who commented get "bijgewerkt" only if their comment moved out of the take
  (it then drops its time, as now).

## 4. Discovery surfaces

| Surface | Role | Proposal |
|---|---|---|
| **Bell** | "something new happened that concerns me" | One notice per publish batch; comment notices for takes you uploaded, commented on or favourited (Q6). |
| **Rail Opnames count** | "unheard material" | Counts batches with an unread take, not takes (Q2). |
| **Opnames list** | the archive of what the band recorded | Grouped by **sessie** (batch): day, event, setlist, uploader, its takes as sub-rows. Toggle *Per liedje*. The uploader's sources go under *Mijn bronnen* (Q7). Filters and search (J7). |
| **Song** | the song's history | An *Opnames* button in the song bar with a count; the timeline and A/B (J3); the reference in the Meespelen dock (J8). Off the ⋯ panel. |
| **Setlist / gig event** | the night and the set | The event shows its batch ("3 takes", link). The setlist gets *Luisteren* (J5). |
| **Agenda day** | the calendar | One row per batch instead of per take. |
| **Overleg** | talk | The optional digest card per publish (J1); take conversations under *Onderwerpen* (filter *Opnames*); timed quotes. |
| **Oefenen** | practice | *Luister de referentie* on a werklijst song; a take as a loop source. |
| **A band home / "Nieuw" feed** | everything new in one place | Not proposed now: the bell plus the grouped Opnames list cover it for a band of five. Reconsider with multi-band (BANDS.md §5.1 combines notices across bands) (Q12). |

## 5. Discussion

- **The take's own conversation** is the canonical place to talk about a
  take: timed comments on the lane, general comments below, replies one
  level. It is a `topic` conversation anchored to the recording, so it can
  be listed, counted and notified like any subject (*Onderwerpen*, filter
  *Opnames*; song *Overleg* count).
- **A card in a channel** is a pointer with a small live footer: the take's
  favourites and "*n* opmerkingen" linking to the take's conversation. Replies
  under the card in the channel stay in the channel; they are channel chat
  about the take, not annotations. No mirroring between the two (two places
  writing into one conversation is confusing, and a channel's audience can
  differ from the take's, e.g. a private channel).
- **Timed vs general.** A timed comment is an annotation (it has a place on
  the waveform); a general comment is chat about the whole take. Both live
  in the take's conversation. Wherever a timed message is shown outside the
  take (notice, search hit, quote), it carries "op 1:32" and plays from
  there.
- **The digest card** (one per batch, optional) is the "we played, have a
  listen" moment. It is a channel message by the uploader with a `batch`
  card: rows of takes, each playable, each with its comment count. It updates
  when the batch grows or a take is updated or withdrawn (cards are resolved
  at read time, as now).

## 6. Linking

- **A take:** `/opnames/{id}`; at a moment `/opnames/{id}?t=92` (seconds,
  already read by the listening view); a comment `/opnames/{id}#m{message}`
  (opens the take, seeks to the comment's time and highlights it).
- **A batch:** `/opnames/sessie/{batch}` (or `/opnames?sessie={batch}`, the
  grouped list opened there).
- **A song's takes:** `/liedjes/{id}/opnames` (the song with the timeline
  open).
- **Multi-band:** everything under `/b/{slug}/…` once BANDS.md lands
  (`/b/de-wolven/opnames/12?t=92`). A take belongs to one band. Another band
  reaches it only through a space item (`/overleg/ruimte/{space}` → card →
  space audio endpoint).
- **From other views:** the event and setlist link to their batches; the
  song links to its takes; the take links to its song, event, setlist and
  batch.
- **Source ↔ take, uploader only.** The source's chapter rows link to their
  takes (as now). The take shows *Editie van …* to its uploader in the
  listening view too, not only in the editor. The server keeps sending
  `source` only to the uploader.

## 7. Privacy

- **Sessions stay private** to the uploader and helpers. Nothing about a
  source reaches the band: not its id, name, length, other chapters, skips,
  how many songs were not published, or that a source still exists.
- **A batch** carries only what its takes already carry (day, part, event,
  setlist, uploader) and the list of **visible** takes. Its id is a fresh
  number, not the source id. A withdrawn take drops out of the batch for the
  band.
- **Takes follow `CanSee`/`RecordingVisible`**, like any recording. Every new
  list (batches, song timeline, search, setlist queue, digest card) filters
  through the same SQL (`visibleSQL`) and checks; a card re-checks per viewer.
- **Search** runs on the server over takes the viewer can see, marker labels
  and messages in conversations the viewer can read (`CanSeeConversation`).
  It never searches song text for non-members (song text is band-only
  anyway).
- **Spaces:** only a take crosses, by a member posting it. Source chapters
  are not offered in a space. The other band streams the take's own file.
- **Aanhang:** recordings are band material today, so aanhang sees none. The
  tier decision (recordings can be marked for aanhang) fits takes best: a
  per-take *Ook voor aanhang* switch, never a source (Q10).
- **Multi-band:** a person in two bands sees both bands' notices together
  (BANDS.md §5.1), but each take, batch and search stays inside its band.

## 8. Choices

Q1–Q12 covered grouping, publish notices, where a song's takes live, the
reference take, cards and conversations, comment notices, the Opnames list,
edit rights, listening to a set, sharing beyond the band, the archive, and
search. The decisions are in §10.

## 9. Suggested build order (after the answers)

Each step leaves a working app and has its e2e.

1. **Built.** Fixes that need no decision:
   - the take and source header layout at desktop and phone width. The cause
     was a class clash: Repetitie's `.rhead{display:flex}` also styled the
     Opnames header. Both are now scoped to their view;
   - "1 nrs" on takes; sessions say "3 nummers";
   - *Delen…* offers a take once and never a private source or its chapters.
     The server refuses those too (`shareableRec`), even from the uploader.
     Into a space only a whole take crosses;
   - *Editie van …* in the listening view, for the uploader only.

   Covered by Go `TestOnlyTakesAreShared` and `TestSpacePrivacy`, and by
   e2e `recordings.mjs`.
2. **Built.** Batch (`publish_batches`, migration 0023), one notice per
   batch, rail count per batch, Opnames grouped by sessie, planner day row
   (Q1, Q2, Q7).
3. **Built.** Digest card and the dialog's text and checkbox (Q2).
4. **Built.** Song *Opnames* button, timeline, A/B, reference (Q3, Q4);
   Meespelen source. *Not built:* Oefenen *Luister de referentie*.
5. **Built.** Take conversations in *Onderwerpen*, comment count on cards,
   follower notices (Q5, Q6).
6. **Built.** Setlist *Luisteren* queue (Q9); edit rights (Q8); archive rule
   (Q11); search (Q12); *Delen met andere band…* (Q10).

## 10. As built

The decisions, in one line each:

| Q | Decision | Where |
|---|---|---|
| Q1 | The publish batch ("sessie") groups takes. It is derived and reveals nothing about the source | `publish_batches` (one row per source, `recordings.batch_id`), `store/sessions.go`, `GET /api/sessies`, `/opnames/sessie/{id}` |
| Q2 | One notice per batch; the rail counts batches. The publish dialog has an optional line and "Ook in Algemeen plaatsen" (on by default), which posts a digest card | `AnnounceTake`/`NotifyBatch` (`server/takes.go announceBatch`), notice kind `takes`, card kind `sessie` (`cards.go batchCard`), `UnreadRecordings` counts batches |
| Q3 | An *Opnames* button in the song bar opens the song's versions (reference, rating score, favourites, newest) with A/B at the same place in the song. The reference take is a Meespelen source | `recordings.ts songRecordings`, `#sRecBtn`; `follow.ts` source `ref`, `player.ts urlSource` |
| Q4 | The reference is an explicit pick: one chapter per song, chosen by a lid, shown with who and when. [Performance review](UX.md) suggests a switch. Favourites stay personal. Without one, the newest take is offered, labelled as such | `song_refs`, `PUT/DELETE /api/recordings/refs`; only recordings the whole band sees (never a private round) |
| Q5 | Card and take conversation stay separate but linked: a recording card says "n opmerkingen" and links to the take; take conversations show under *Onderwerpen* | `cards.go` `comments`; `store.Threads` (band-visible recordings with messages) |
| Q6 | Comment notices go to followers: uploader, earlier commenters, favouriters | notice kind `comment`, `recFollowers`; also from `POST /api/recordings/{id}/comments` |
| Q7 | Opnames lists by sessie, with a *Per liedje* toggle; your own rounds under *Mijn bronnen* | `recordings.ts drawList` |
| Q8 | Only the uploader and the source's helpers edit a take; the band adds markers and comments | `mayEditTake`/`marksOnly` in `server/recordings.go`; `read_only` on the take |
| Q9 | *Luisteren* on a setlist plays each song's reference (else newest) take in order in the mini player | `recplayer.ts playQueue`, `recordings.ts listenSongs` |
| Q10 | *Delen met andere band…* per take; only takes cross. Aanhang later (a per-take switch) | `recordings.ts shareToSpace`; server `shareableRec` |
| Q11 | Superseded 16 Dec 2026: the archive is a manual per-session action; it spares kept, favourited and reference takes | `store/library.go shelvedSQL`, `PUT /api/recordings/archive` |
| Q12 | Global ⌘K search, scoped by server-side visibility; the query takes a band id for `/b/slug` later | `store/search.go`, `server/search.go`, `web/src/app/search.ts` |

Privacy, as tested: a batch, its card and its notice name only visible takes
(`TestTakeSessions`); a private round is never a reference, a card, a space
item or a search hit, not even for its uploader (`TestSongReference`,
`TestOnlyTakesAreShared`, `TestSearchPrivacy`); a take withdrawn from the
band drops out of references and sessies. Edit rights: `TestTakeEditRights`;
followers and topics: `TestTakeFollowers`. The journeys are in e2e
`recordings.mjs` (sessie, notice, digest, Per liedje, Mijn bronnen,
reference, A/B, Meespelen, Luisteren, comment notice, Onderwerpen, card
count, Delen met andere band, planner row) and `search.mjs`.

Not built yet: Oefenen *Luister de referentie*; a link from the Repetitie
page to its sessie; the Aanhang switch per take (Q10, later); multi-band
search across bands (the store takes a band id already).
