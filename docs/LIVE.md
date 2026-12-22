# Live video server

Live video is optional and separate from the presence channel at `/api/live`.
The server issues credentials and checks permission. Media flows between the
publisher or viewer and the configured Frameworks edges. The tenant token
and signing key stay sealed on the server. No account IDs, names, songs,
messages or programme details go into the provider requests. Live video
renditions and monitoring stay off.

## Prepare a broadcast

All requests below use `/api/live`. Send `X-Akkoord: 1` on writes, including
playback grants. Only the public grant permits anonymous requests.

- `GET /options?event=42` returns settings, audience choices with any reasons
  they are unavailable, plan usage, replay limits and the notice requirement.
  Omit the event for a stream from a visible musician card.
- `PUT /events/42` saves `enabled`, `audience`, `record`, `session`, `chat` and
  `replay` with `rev` (initially 0). A stale save returns 409. An edit stops
  the current broadcast. Enabling the date creates no provider object.
- `POST /streams` starts or prepares a stream. Pass `event` for a confirmed
  date in the jam window. Its band comes exclusively from the event.
  A band member can publish for their own band and the organiser can
  publish a personal scene evening, as can the one co-host that organiser
  named (below). A named helper without an account can publish that event
  through a camera link (see *Camera link*). An open jam or rehearsal requires
  `notice: true` at start. The audience can narrow the date's settings.
  At home, the default is `hub`. Other options are `followers`, `band`
  with the ID of a band the musician plays in, or `public`.
- `public` requires permission on the plan and server, an account out of
  probation and `rights: true`. A public event also has to qualify for the
  public agenda; a personal scene evening qualifies once its host ticked
  Openbaar (DESIGN §7.0.3, band leader's decision of 22 Dec 2026, P0-37).
- **Co-host of a personal scene evening.** In the evening's live settings
  the host may name one co-host among the people signed up as going
  (`cohost`: their answer id; `0` clears it; absent keeps it). The options
  list them for the host only (`cohosts`, `cohost`), by answer id and name,
  never an account id. The co-host sees `is_cohost`, finds the evening among
  today's start choices and on its page, and may start the stream as the
  host could, Openbaar included under the same rights tick and probation;
  only the host saves the settings (403 otherwise). The stream, its
  recording and its live hours are the co-host's own, as for any personal
  stream. When the co-host signs off, the right lapses at once: a running
  stream ends and a public replay of theirs is no longer served; nobody has
  to remove them. The host may stop a public replay
  that the co-host streamed. Migration `live_settings.cohost`. A private trial (`trial: true`) disables recording, chat
  and discovery. Only the publisher can watch it.
- Recording defaults off. `record: true` requires video capability.
  `session: true` requests a band session recording. `replay` describes
  future public playback of a recorded public stream. Values are `none`,
  `30d` and `always`. The last requires a paid tier with indefinite DVR
  retention. The server stores the destination, parts and expiry. The live
  grant never opens a completed broadcast.

A successful create returns 201 with the local ID, status, endpoint and a
one-time ingest key for a new publisher. Treat it as a secret and never
persist or log it. Set `encoder: true` for an external encoder. A home
encoder keeps its key between broadcasts. Later creates omit the key.
The JWT audience changes even for a fixed encoder.

### Home stream choices and notices

When the musician card is on, `GET /api/live/options` also returns today's
confirmed events that the account may host. Each option identifies its
band and workspace slug, or the personal evening the account organises.
Disabled events open live settings before starting. The server repeats
the host, time window and plan checks at start. The authenticated listing
for a home broadcast includes the visible card ID and title. Only the
publisher sees their own controls and viewer count.

The Ik overview and the owner's active musician card open the same setup
sheet as a date. It starts on the card. Choosing an event reloads its
settings, and returning to the card resets the event-specific fields.
Choosing a band for a personal stream requires an explicit selection.
The current workspace is never a fallback audience. Signed-in listeners
can find the performance on the artist's card, in Scene and in Luisteren.
These entry points only display live rows from the access-checked list.

A device audio copy of a personal performance is separate from the
optional video archive. The browser stores chunks under the account in
IndexedDB. It submits the finished file to the private account library
with an expected account ID, so a session switch cannot transfer a copy.
Mijn opnames offers recovery after a failed transfer. An incomplete
prefix can only be downloaded or discarded. Only the current band's
event uses its band recorder. An event in another workspace or a
personal evening uses the same private audio path as a home performance.
Only a band event can request automatic session association.

The first live signal and the eligible followers' bell rows commit together.
A preview, a trial or an event never sends this card notice. Reconnecting
neither repeats it nor sends it to someone who followed after the start.
The player audience, current card, follow, blocks in either direction and
band membership still apply when reading the bell or delivering an alert.
Unfollowing or blocking retracts the notice. It expires on stop.

The optional `volgen` device and email settings govern delivery, including
quiet hours. The alert contains only the card name, a fixed line and
`/live/{id}`. This link opens the ordinary player, which checks access again.

### The band's own members

A band's stream also reaches the host band's own lids and invallers,
who need not follow their own band. They get the same notice at the
same first signal, once even when they also follow, under the `events`
setting (on by default for a device and for e-mail) instead of `volgen`,
with the same fixed line and `/live/{id}`. Blocks, the player audience
and membership are checked again for the bell and every delivery;
leaving the band or the stream's end expires it, as for a follower.

While the stream runs, Vandaag shows a *Nu live* tile for each band
stream the person may watch from a band they belong to (lid, invaller
or aanhang) or follow, with *Kijken* to `/live/{id}`. The streamer does
not see their own. Nobody maintains it: the tile is derived from the
stream's state only and goes when the stream stops or ends; the page
refreshes on the same notice change. A stream that drops without a stop
stays *Nu live* only while the server still counts it as interrupted.

### Finding a performance in Scene

The signed-in live feed filters every item for the current listener.
Voor jou shows only performers the listener follows. Luisteren puts
those performances first, then lists other accessible streams alongside
the existing premiere section. Spelen matches the same entries to their
event IDs, so filtering the agenda never moves a live chip onto a
different event.

A band or musician page offers the next eligible stream when there is
no current performance. The reminder explains that it follows that
performer and uses the existing follow action. It changes no device
notification preferences. Earlier broadcasts link to the current
authorized replay. If an audio-only release is available instead, the
release page handles playback and checks access again. No browser
derives a public link from a private recording or stream ID.

### Signed-in controls

The Scene agenda and the RSVP form display the organiser's live and
recording choices before participation. The event opens the same player
as a band date. A viewer with `can_stop` can end the performance for
everyone after confirmation. The server repeats its host check at stop.

An archive item with `can_public` opens a management dialog in the album
or video library. A band-page listing requires a shared video or clip and
an explicit rights decision for that item. The dialog sends the revision
it read, checks readiness before offering the link and reloads current
state on a conflict. Withdrawing the listing leaves the band's copy alone.
An original public broadcast may also have an independent replay. Its
withdrawal action is separate from the listing and from the choice to
show a video on the musician card.

## Start and watch

- From a connected browser trial, **Nu live gaan** sends the selected
  audience, chat, recording, session and replay choices to
  `POST /streams/{id}/start`. The server verifies the host, rights,
  signal and budget again. It opens the audience and sends notices on
  that same stream. The camera, microphone, ingest key and peer stay
  connected. Device recording and the first DVR chapter start only at
  this transition. The playback clock starts here while live hours
  include the private trial.
- Set `preview: true` to prepare an encoder without recording or admitting
  viewers. `GET /streams/{id}` reports signal to the publisher. In preview,
  `POST /streams/{id}/key` replaces a lost encoder key, ending the previous
  connection. `POST /streams/{id}/start` starts the broadcast. For a
  recorded preview, `reconnect: true` indicates a fresh ingest session.
- `GET /streams` lists eligible active events and cards. `GET /streams/{id}`
  gives status. Only the publisher gets a current viewer count when
  analytics permission is available. Viewer identities and counts are
  never stored.
- `POST /streams/{id}/play` returns a playback ID, endpoint, ES256 token
  and Unix expiry. Renew before five minutes. Each grant rechecks streamer,
  audience, visibility, connector and budget. Anonymous public grants are
  rate limited. A signed-in rejection never falls through to public access.
  An interruption returns 503. Reconnection continues the same local stream.
- Recording enables rewind. The grant lists local part IDs and timestamps.
  Ask for `/play?part=123` to play a ready part under its own audience.
  Parts must belong to this broadcast, including for a reused home encoder.
- `POST /streams/{id}/stop` stops local grants first. Key invalidation and
  recording collection retry durably. Event keys rotate. Fixed home
  encoders disconnect and switch to an unused playback audience. Disabling
  the connector blocks grants immediately. Previously issued passes can
  live until their five-minute expiry.

## Session recordings

When recording a rehearsal, the start panel initially selects *Is de opname
van deze avond*. The publisher may clear it. A browser capturing the sound
locally sends `device: true` at broadcast creation and `broadcast` (the local
stream ID) with its normal resumable recording request. The server binds the
first capture from the broadcaster at that event. A delayed or unfinished
upload keeps its place. The archive never creates a second recording for it.

For an encoder, *Geluid naar Opnames* prepares a private recording. An
owner with a band can also choose *Als opname van een avond…* later, including
on a video from their musician profile. A move uses the usual band storage
limits and sharing checks. Sharing a video grants no access to the audio.

- `POST /api/media/{id}/session` accepts `to: "night"`, the destination
  `night`, the `previous` night key (empty if unassigned), `from_card` and
  `guests`. The video move and the request commit together. It returns 204.
- `GET /api/media/{id}/session` is for the uploader in the destination
  band. It returns `night`, `status` (empty, `pending`, `failed` or `ready`),
  `waiting` while a device copy is outstanding and `recording` once linked.

A separate serial worker reads the local or verified remote video original
through its normal placement. It extracts the first audio track with ffmpeg,
discards metadata, checks the duration and atomically installs one private
draft after checking the uploader, destination and quotas again. Only that
person receives the recording update. Failed extraction leaves the video in
place for a retry. The ordinary recording jobs handle placement, listening
copies and Partijen. Moving the video later leaves its audio in the original
band. Deleting a recording never queues an automatic replacement.

## Camera link

A lid who may go live at an event, or the organiser of a scene evening,
hands one night's camera to a named helper without an account (DESIGN §13,
*Camera link*). The stream counts as the maker's: the maker's plan,
probation, rights tick, tray and chat.

- `GET /api/live/events/{id}/cameras` lists the night's links for anyone who
  may go live there: state (`shared`, `paired`, `live`, `stopped`,
  `revoked`), the device label, who withdrew or released it, and for the
  maker only the viewer count. It also returns what a new link would carry.
- `POST /api/live/events/{id}/cameras` with `person`, `contact`, `rights` and
  `notice` makes a link (201 with `url`, shown once). Live must be on for
  the event; a public night needs the maker's rights tick and no
  probation. At a gig it is the person's personal brief link; a new link
  for the same name replaces the old one.
- `DELETE /api/live/events/{id}/cameras/{cam}` withdraws it: a running
  stream stops at once and the brief goes too.
  `POST …/cameras/{cam}/device` (*Andere telefoon toestaan*) stops the
  stream and forgets the device.
- `POST /api/live/streams/{id}/hint` with one of `geluid`, `scheef`,
  `dichterbij`, `ver`, `goed`: a lid who may watch sends a fixed hint to
  the camera, at most one per ten seconds per band.

The helper's routes take no session (a signed-in browser gains nothing)
and need `X-Akkoord: 1` on POST: `POST /optreden/{token}/camera/pair`
binds the link to the device (409 for another one);
`…/camera/start` with `encoder` creates the stream and returns the key
once; `…/camera/ingest` resolves an edge for that key (`WHIP`, or `RTMP`/
`SRT` for an encoder); `…/camera/live` takes a prepared encoder live;
`GET …/camera/status` returns the phase (`before`, `window`, `after`,
`ingetrokken`, `verlopen`), the device, the stream state, the viewer count
and recent hints; `…/camera/stop` stops. Starts are paced per link. The
key is never stored or logged; every stop replaces it.

## Limits and failure handling

A reservation prevents simultaneous starts for the same person, event or
host band. Personal streams use the basis plan. `live_hours` limits time per
local calendar month and `frameworks_gb` limits provider storage in GiB.
Zero means unlimited within the enabled capabilities. A deleted date still
counts toward the band's hours. Preview expires after 15 minutes. A source
that never connects times out after 15 minutes. An interrupted broadcast
reserves its slot for up to two hours. Date limits and access changes can
end any stream sooner.

The live scheduler polls due rows independently of file transfers. No
provider checks run for idle broadcasts. The in-memory transport simulates
ingest, disconnects, recordings and viewer counts. The focused checks are
`go test ./internal/server -run '^TestBroadcast'`.

## Signed-in event controls

The appointment is the band's entry point. The server supplies the local
event window. A member can enable live, narrow the audience and choose
recording, chat, session and replay settings. The start panel uses those
defaults. A trial has no audience, recording or chat. Opening an encoder
preview pauses the camera. Closing the preview ends the reservation.

The browser uses one 720p capture and the microphone from that capture.
The optional device recording uses a clone of its audio track, so stopping
the camera or replacing a failed peer leaves the ordinary private recorder
and its local recovery journal intact. The optional encoder uses a prepared
RTMP or SRT address. Only the publisher can resolve a destination via
`POST /streams/{id}/ingest` with the original key and the chosen protocol.
Do not log, store, or share the response. A recording starts on a fresh
encoder connection after the preview. Holding the stop button for one
second ends the show. Space and Enter have the same hold requirement.

The publisher stays on a summary until leaving it. It shows the last
viewer count observed on this device, the recording and chat lifetimes,
and the destinations of the video, device audio and private cuts. The
summary refreshes pending items through their ordinary authorized lists.
Video retrieval has no percentage estimate. The local recorder can report
upload progress. A missing video never implies a failed audio upload.

Signed-in viewers open `/live/{id}`. For an HLS or WHEP destination, pass
`protocol=HLS` or `protocol=WHEP` to the playback grant. Renew the grant
before expiry, including for a recording part. The edge sees only the
short-lived media token. Live picture and the mini player use one media
clock. Switching to another player closes that peer.

### Marks and clip selections

`POST /streams/{id}/moments` accepts Unix milliseconds `from` and `to`.
Equal endpoints mark a moment. A range is a private selection for cutting
from the archive once the source is ready. Both ends must be within the
recorded portion of the live broadcast. The limit is 50 of each per
person per broadcast. Recording off leaves only the local recorder mark.
Current audience checks and full membership in the host band are required,
or the publisher themselves. The status exposes only the caller's own
selections. Migration 0179 deletes them with the account or stream.

### Archive a recording

A recorded broadcast with a signal enters a durable queue when it ends.
The archive worker collects finalized Matroska chapters in order. A whole
video waits for the last chapter, including after an encoder reconnect.
Each download must match the advertised length and a SHA-256 readback.
Partial transfers stay out of listings. A failed transfer backs off and
retries without holding a signalling lock. The admin sees a generic
failure category, never download links or provider errors.

The app host uses ffmpeg to join the chapters without re-encoding and
strips metadata. The resulting original enters the usual video jobs,
quotas and storage policy. Band events deliver to the publisher's private
tray on that date, and the stream's audience in the band can watch it
back (below). Personal broadcasts deliver to their own recordings
with display on the musician card off. Sharing the broadcast does not
publish this video. Without ffmpeg and ffprobe, the original chapters
remain separate, local, private downloads. They cannot be shared.

The media volume must support same-directory hard links. Private staging
directories beneath it keep a second name for the same file until the
whole database transaction commits. Interrupted installs are cleaned up
on startup under a database writer lock, matching both ID and file
identity. A committed or replaced original is never removed by recovery.

For Frameworks placement, the normal verified video copy is the durable
original. Temporary DVR chapters alone cannot prove that the configured
video store has a readable original. With no replay, retirement waits for
confirmed placement and all pending cuts that need those chapters. With
replay, the requested DVR retention is 30 days or indefinite, subject to
the tenant limit. Replay permission never grants access to the private
tray. Disconnecting is blocked while a recording awaits placement.

### Watching back within the band

A recorded band night's stream can be watched back at once by whoever
could watch it within the band: lids and invallers for every audience,
aanhang when the audience was the band and its aanhang or wider. The whole
archived video stays the streamer's private tray item; this is the one
exception to the tray rule (DESIGN §9b, *Visibility*). The afspraak's Live
row shows *Terugkijken* for each recorded stream once its video is ready,
and a line while it is on its way. The ended `/live/{id}` loads the video
into the same player and tries to start it.

- `GET /api/live/events/{id}/replays` lists the night's finished recorded
  streams the caller may know about: `{stream, started, stopped, state}`.
- `GET /api/live/streams/{id}/archive` returns `state`: `ready`, `pending`
  (still archiving or processing), `off` (withdrawn) or `none` (no video,
  deleted or moved). The streamer also gets `members` and `audience`.
  `GET /api/live/streams/{id}` carries the same object as `archive`.
- `GET /api/live/streams/{id}/archive/file?v=s|z|p` plays the listening
  copy, the 480p copy or the poster, inline and `private, no-store`. The
  original, its id and its clips stay with the tray.
- `PUT /api/live/streams/{id}/archive {members}` is the streamer's switch
  (*Intrekken*, *Weer aanzetten*) on the stop screen and the ended player;
  migration 0203 keeps it in `live_streams.members_replay`, on by default.

*Terugkijken klaar*: as soon as the whole video is ready (the archive
queue's placing pass), each person who may watch it back gets one notice:
the bell row, and a push or e-mail under the `events` setting (on by
default), with the fixed line "{band}: de livestream is terug te kijken"
in their language and `/live/{id}`; never a title, note or chat. It
replaces the stream's live notice in that person's bell (a new notice, so
push and mail send it), once per stream and person; the streamer gets none. Withdrawn before it was ready, nobody is
told until *Weer aanzetten*, which tells them then. The bell, its count and
every delivery recheck `mayReplayArchive` and the video's state, so
withdrawing, deleting, moving it or leaving the band hides it.

Every request repeats the stream's audience check, blocks, removal from
the night and the band's video capability; nothing is kept up to date by
hand. Hub, public and signed-out viewers get only a public replay. A
personal home stream is not part of this. `go test ./internal/server -run
TestArchiveMembersReplay` covers who gets what, `-run
TestArchiveReplayNotice` who is told.

### Make a clip later

The full video offers **Fragment maken** to its owner or a full band
member with access to the shared item. `GET /api/media/{id}/clips`
returns only the caller's own marks, relative to the video start.
`POST` accepts `from` and `to` in milliseconds on that timeline and
returns 202 for a new selection. Personal videos use
`/api/me/videos/{id}/clips`. Moving the sliders previews each endpoint.
The preview button plays only the selected range.

The worker cuts live selections from finalized chapters and later ones
from the stored video. A local original remains usable without the live
connector. Each selection produces a separate private item for its maker.
Deleting the source cancels any pending cuts from it. Completed clips keep
their own storage and visibility. Other viewers get no private stream,
selection or session recording identifiers.

`go test ./internal/server -run '^TestArchive'` covers automatic delivery,
failed transfers and recovery, visibility boundaries, and a
real cut with a synthetic source. `test/e2e/livearchive.mjs` follows the
publisher and a bandmate through the event and clip sharing.

The browser journey uses the in-memory connector and synthetic camera,
microphone, WHIP and WHEP peers. It checks interaction and the server
contract. It cannot certify hardware permissions, codecs, real encoder
placement or seek support on a particular edge.

## Live chat

The signed-in player and the publisher mount the same conversation. On
a phone messages sit below the picture with the composer at the bottom.
The desktop uses a separate column. Reading older messages pauses automatic
scrolling until the viewer returns to the bottom. A hidden player stops
polling. Trial broadcasts have no conversation.

Right-clicking a message, holding it on a touchscreen or pressing Shift+F10
on its options button opens the same actions as that button. This also applies
at listening parties. The host menu stays in the broadcast dialog and Escape
returns focus to the message. Text selection, typing and native video controls
retain their browser menus. Withdrawing a message dismisses its actions.

`GET /api/live/streams/{id}/chat` returns a bounded window of the latest
80 visible messages, newest first. Each request verifies the current
broadcast and audience, including blocks, membership, event visibility
and revoked access. The numeric route always requires sign-in. Public
streams and their public replays offer a read-only conversation at
`GET /api/kijken/{key}/chat`. It rechecks the watch link and signed-in
blocks on every read. Only speaker names, message text and the room’s
open or closed state are public. Writers see this audience before posting.
Separate clips, uploaded videos and premières never inherit a stream’s chat.
The server stores no list of readers. No chat request, author, role or
message is sent to the video provider. The client never receives account
identifiers. The host's separate stream status owns the live viewer count.

Send `POST` to the same URL with `action` and, as appropriate, `body` or
`id`. Posting takes 1–500 characters. `disable` leaves the conversation
readable. `enable` reopens it. `slow` limits each account to one post per
30 seconds in the room. `normal` returns to the usual anti-spam limit.
Removed messages still count toward the interval.

- At a stream of a band every lid of that band moderates its chat
  (AGENTS rule 5, band leader's decision 22 Dec 2026), on top of the streamer,
  the organiser and the moderators below and outside their cap of three: they
  change the pace, remove, mute and block like a moderator, but do not switch
  the chat off or appoint. Invallers and aanhang do not, and no moderator
  can mute or block a lid. Leaving the band ends it at once.
- The streamer and event organiser manage the room. `assign` takes a
  visible message ID, checks that the author can still watch and participate,
  and appoints an additional moderator. A viewer can volunteer
  by posting in the chat. `unassign` takes the assignment ID. No one can
  infer who else is watching from the list of candidates.
- **Moderators before the show.** In the night's *Live instellen* (and in the
  *Live gaan* sheet) whoever may stream that night picks up to three people
  who look after the chat, so the band can play. The candidates are people
  the picker already sees: members of the night's band of every tier but
  *wacht* (aanhang included, so a partner, friend or roadie can do it; a
  missing friend is invited as aanhang), people who signed up for the night
  with their name shown, and at a person's night the organiser's bandmates.
  A candidate who cannot watch at the chosen audience is shown so and cannot
  be picked. `GET /api/live/options?event=` lists them by membership ID
  (never an account ID); `PUT /api/live/events/{id}/moderators` with
  `{"members":[…]}` replaces the picks and saves at once, apart from the
  settings, so a change never stops a running stream. The picks moderate
  every stream of that night from its first second, also before anyone
  wrote. Nothing is taken away: the streamer and organiser keep managing, the
  band's lids keep moderating,
  and the picks and the appointments from a chat line share one cap of
  three. The manager sees the picks in the chat menu, marked as chosen
  before the show. A pick is checked again on every request and lapses by
  itself when its membership or sign-up ends, the person is blocked or
  frozen; nobody has to clean it up. Picks are stored in
  `live_event_moderators` and go with the event.
- Moderators can change the pace, `remove` a line for everyone, `mute` its
  author for ten minutes or `block` new posts at this host's broadcasts.
  Blocks leave playback alone. The host can lift them in *Ik → Instellingen
  → Privacy*. The controls use message IDs scoped to the current room.
- *Melden bij de beheerder* uses `POST /api/reports`, kind `live_chat`.
  The server resolves the message and audience again and snapshots one
  line plus the stream or première reference. Hiding it in Beheer removes
  it from the room. The report follows normal moderation retention.
- After the stream ends the conversation is read-only. Without a retained
  recording access expires seven days after the stop. With a recording
  the conversation stays with the replay, subject to playback restrictions.
  The regular retention sweep deletes expired rooms and their messages,
  assignments and mutes. Deleting the source deletes the conversation.
- Audio premières use `/api/releases/{id}/chat`. Release code supplies the
  current viewer's access, host account, management rights and expiry.
  Without this resolver the route is closed. No video capability is needed.
  Numeric release and broadcast IDs are in separate namespaces.

`test/e2e/livechat.mjs` exercises the real signed-in screens with one host,
two viewers and a delegated moderator at 390 and 1440 pixels. It shares the
synthetic media boundary in `live-rtc.mjs` with the playback journey.

## Watching without signing in

### One watch link per night and per card

Every night gets one watch link, `/kijken/{key}`, the moment Live is
switched on for it, and every shown musician card has one for its home
streams (table `watch_links`, migration 0202). The key only locates the
night or card and never changes, so a link posted in a group app before
the night still works during and after it. Each request derives what the
link shows from the streams themselves, with the stream's own audience
check; nobody keeps a state up to date by hand:

- *Komend*: Live is on and the night has not started. A countdown to the
  announced start, *Herinner me* and *Volgen* (signed in), and a reload at
  the first signal. A night hosted by a person has the same poster, and
  *Volgen* follows the host's card, also while a co-host streams.
- *Nu live*: the public player of the current stream on the same address
  (the page's player uses the stream's own key underneath). A stream for
  the band or its aanhang opens the signed-in player `/live/{id}` for
  whoever belongs to that audience.
- *Terugkijken*: the newest public replay of the night.
- *Afgelopen*: nothing to watch back. The page says so and links the
  public band or musician page and a public release made from the stream.
- A card that is not live says *Nu niet live* and reloads when it goes live.

The musician's public page `/muzikant/{slug}` lists their own public
streams (P0-35): *Nu live kijken* under the card's watch link while an
Openbaar home stream runs, *Komende stream* for a public night they host
without a band, under the night's watch link, and *Eerder live* with one
*Terugkijken* per public replay under its own key. A home stream is still
never mixed into the agenda or a band page, and a band's night never shows
on a member's page. While the card has a public page, its watch link and
preview carry the card's name before, during and after a stream. Without
one, an Openbaar stream and its public replay still carry the card's name
(the musician chose Openbaar for that stream; the name only, nothing else
from the card); the idle link shows a signed-out visitor and a crawler no
name.

A night that is not public asks a signed-out visitor to sign in, without
the band's name; signed in, only its audience sees it. A public night
taken off the agenda answers 404. `GET /api/kijken/{key}/status` returns
`{state, path}` for the poster's reload; `GET` and `POST /play` under
`/api/kijken/{key}` accept the watch key and answer for the stream it
shows. The page carries OpenGraph and Twitter tags (the band or host and
the state) with T69's landscape card at `/kijken/kaart/{key}`, around the
band's published logo or the plain card.

*Link delen* sits on the night's Live block, on the streamer screen and
on the after page: the phone's share sheet, else the clipboard.
`GET /api/live/options` returns `watch` (the night's link once Live is on,
or the card's), and `GET /api/live/streams/{id}` returns `link`. The old
poster address `/kijken/agenda/{event}` redirects to the night's link.

### Kijklinks

A kijklink (I12, migration 0204, table `kijklinks`) is an unlisted audience
for one night, or for one home stream, besides the stream's own audience.
Whoever may stream the night (a lid of the band, the host or co-host of a
personal night) makes one while Live is on and the audience is not Openbaar;
at home the streamer makes one on the running or prepared stream, or in the
start panel before the stream exists: such a link waits (`home_account`) and
the streamer's next home stream that is not a trial takes it at its first
signal. A trial has none.

- `GET /api/live/events/{id}/kijklinks` lists the links that work now
  (`id`, `label`, `by`, `term`, `until`); `POST` with `label` (a name only
  the band sees, up to 60 characters) and `term` (`night`, `7d`, `30d`,
  default `7d`) returns 201 with `path`, `/kijken/{token}`, once; `DELETE
  …/kijklinks/{ref}` revokes it. The same under `/api/live/streams/{id}` for
  a home stream, and under `/api/live/home/kijklinks` for the waiting links
  of one's next home stream (while one may go live at home). `GET
  /api/live/options?event=` adds `kijk`, the count, when this person may make
  them.
- The server keeps the token's SHA-256 only. `until_at` is the morning after
  the night at 06:00 local (`night`), or the end of the 7th or 30th day after
  it; a trigger moves it with the night's date. A home stream counts from the
  day the link was made.
- `/kijken/{token}` is the watch page of the night's link, with its own
  states: *Komend* (the countdown, *Zet in mijn agenda* from
  `/kijken/ics/{token}`, no follow or reminder), the live player, *Terugkijken*
  while the link lasts and a recording exists (never for `night`),
  *Afgelopen*, *Dit optreden wordt niet uitgezonden* (cancelled or Live off),
  *Er was geen uitzending* (after 06:00 the next morning), and *Deze link werkt
  niet meer* (revoked or expired, 410, without the band's name). The preview
  card reads "{band} live · {date}, {start}": no venue, setlist, label or
  names. `GET`, `POST /play`, `/status` and `/chat` under `/api/kijken/{token}`
  answer as for a public stream, after the same check on every request: the
  link works, the stream is not a trial and its streamer may still stream it
  as set up; a signed-in viewer must not block or be blocked by the host. No
  rights tick, no probation rule of the viewer, no viewer cap.
- The chat reads along with names; writing needs an account (leader 22 Dec).
  Without one the page offers *Inloggen* (`/live/k-{token}`, back to the
  link). Signed in, the page writes with `POST /api/kijken/{token}/chat`
  `{body}` while the link plays the live stream, also for someone outside
  the stream's audience; `GET …/chat` adds `write`, `muted` and `wait`. The
  band mutes or blocks such a writer as any other (never makes them a
  moderator). The signed-in chat returns `kijk: true` while links work, and
  writers on both sides see that kijklinks read along.
- The link sheet says that with a 7- or 30-day link the recording stays at
  Frameworks until the link stops.
- A recording that the band kept without a public replay stays at the video
  service, after the archive is in place, as long as a 7- or 30-day link of
  that night works; once none does (revoked or expired) the next connector
  tick deletes it (`ReleaseKijkHolds`). The archive in the tray is unchanged.

The band's page and the agenda link a night by its watch link, one button
per night. The poster checks the current audience and opens the player at
the first public signal. This step grants no playback and does not start
the video.

The public band page and agenda link to `/kijken/{key}` for an eligible
performance. Both pages remain script-free. Opening a link checks current
access without contacting the media service. Only the play button posts
the chosen protocol and part to the same page. Its response is never
cached and allows only the single resolved HTTPS media origin alongside
same-origin requests. Public chat loads separately from Akkoord. The player
receives no private venue, attendee list or account details. It uses the
signed-in viewer’s language preference when set, then the browser language.

*Kwaliteit* shows the automatic picture resolution when available. Choose
*Alleen geluid* to request audio alone. When the concert ends, both players
can link to the public replay and display its remaining term. The server
checks publication and access again before opening that link.

Live playback uses native HLS where available and WHEP elsewhere. Without
WHEP, or for replays without native HLS, the self-hosted player uses Media
Source Extensions to append Frameworks CMAF fragments. It selects a supported
variant, handles separate audio, follows the moving live playlist and buffers
a short window around replay seeks. Playlists, init fragments and media
requests stay on the granted HTTPS edge, without cookies, redirects or a
referrer. The player explains unsupported formats in the visitor’s language.
Public playback never falls back to a private media URL.
The viewer checks availability with `GET /api/kijken/{key}`, and renews
the five-minute grant with `POST /api/kijken/{key}/play`. A change of edge
requires a new page policy. Withdrawing the performance removes the
listing and prevents new grants. The viewer drops playback on withdrawal
or when the page closes. Recording parts have their own playback grants.

## Release a video

A band member can select *Uitbrengen…* on their own ready video in the
evening tray, on a clip, or in the video library. A musician without a band
can do the same from *Ik → Opnames* through their musician card. The release
editor chooses title, credits, cover, date and audience. This publishes
only the selected item. The original, the rest of the night, stream marks,
replay and chat keep their existing permissions. A cover requires sign-in.
Only original work with consent from everyone seen or heard can go public.

A release references exactly one source. A move to another owner, deletion
or return to a private tray withdraws the release. A separate AAC listening
copy contains just the audio track. Creating one requires a usable audio
stream and local ffmpeg and ffprobe. The video stays private if conversion
fails. The download setting applies only to the audio.

Signed-in release playback checks the audience on the release itself. It uses the normal and low data video paths and the operator’s delivery
choice. Public pages offer audio and link to the public viewer only while
a Frameworks copy is playable. The viewing key belongs to this release
alone. Opening the page does not request an edge. Playback and renewal
recheck the publisher page, permissions, rights and delivery object.

## Video premières

Schedule a video release and select *Als première*. Akkoord prepares the
same protected on-demand video as for an ordinary release. No new live stream, rendition, name, setlist or chat is
sent to Frameworks. Preparation does not open access to listeners.

The release clock and notifications match an audio première. *Meekijken*
joins the current position. *Vanaf het begin* restarts just that viewer.
*Alleen geluid* follows the same clock when watching is impractical. The
signed-in chat belongs to the release. It closes when the video ends and
uses the same moderator controls and retention as the audio room.

The public release offers audio and links to the isolated viewer when
a Frameworks copy is available. The viewer rechecks the audience for
every grant and renewal and uses the same server start time. It never
loads the app, offers chat, or exposes a private progressive video URL.
After the shared window the normal release players remain available.
