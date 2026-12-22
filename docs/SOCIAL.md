# Akkoord as a social hub for musicians

Akkoord stays a band workspace first. Around the bands sits a signed-in **scene**: a way for musicians to find each other, meet, play and learn, built on what the app already has. It is band-focused and deliberately not a social network. The implementation is in [DESIGN.md](DESIGN.md) §6.6 (band pages, Muzikantkaart), §7.0.2–7.0.4 (social events, open jams, public agenda), §7.0.5 (releases, posts and following) and §10.4–10.13 (pleinen, trust, pot, discovery); discovery is §8 below and the rules every social feature shares are §9.

## 1. One picture

The social layer reuses existing parts: spaces between bands (with their request/accept flow) carry conversation, planner events get a scene side (visibility, RSVP, open jams), published takes can be pinned to a band page or released with a page of their own, a band or a musician posts short messages that signed-in people answer, collecties are lyric-free and safe to share, scat is all an outsider sees of a song, and the admin tooling (badges, pauses, read-only bands, audit log) carries moderation.

## 2. Principles

1. **Bands speak, people sign.** A post reads "Name · Band" or as the band; a musician's own post or a reply from someone without a band reads as the person. It never carries an account-level picture, and a person's other bands are never revealed.
2. **No strangers in your inbox.** First contact is a request (one short message) that the recipient accepts, ignores or blocks.
3. **No feed race.**
   - No algorithm: a feed is the owners you follow, newest first, nothing ranked, recommended or boosted.
   - No public counts: no follower, like, play, member, message or view number is shown to anyone but the owner. A band's lids see their own follower total, a musician sees their own, and both see per release the people who listened, one real listen once per person (DESIGN §7.0.5, E83); nobody ever sees *who* follows or listens, and there is no comparison between bands.
   - No likes, reposts or reactions on posts and releases.
   - Finite pages: an agenda, a prikbord and a channel per band or musician.
   - An optional weekly digest; quiet hours on by default (23–9).
4. **Effort, not popularity.** No winners, leaderboards or practice streaks ([PRACTICE.md](PRACTICE.md) §8, decision 4).
5. **Every shared thing has an owner.** A host band runs every channel and jam.
6. **The core rules still hold.** Lyrics stay inside the band, scat is all outsiders get, and recordings are private until shared.

## 4. Resolved conflicts

- **Reach:** everything social is signed-in only; the public exceptions are the opt-in public band page and public musician page, with their feeds, and the public agenda (§6).
- **Counts:** none in public and none between bands. The owner of a channel (a band's lids, or the musician) sees its own follower total, and the people who listened per release (one real listen once per person, E83), never who. Earlier "a band does not get a follower number" is replaced by this (band leader's decision, 18 Dec 2026).
- **Posts and replies:** the band (or the musician) posts; any signed-in account replies at once, without a probation wait (links still wait). The owner switches replies off in one tap, hides a reply and blocks a person; *Melden* applies to every post, reply and release.
- **Aanhang:** the pleinen are for musicians only (band leader's decision, 20 Dec 2026); aanhang with their Muzikantkaart on count as musicians. Aanhang sign up for events in their own category.
- **Moderation:** reports go to `/beheer` → Meldingen with a moderator view, a statement of reasons per action (DSA notice-and-action) and a moderation log (DESIGN §10.5). A report about a plein reaches that plein's moderators too, who hide or take no action on the plein with a short guide pinned on top; unlawful content and under-16 stay with beheer. The admin chooses the Café's moderators (band leader's decision, 22 Dec 2026).
- **Open jams vs probation:** accounts on probation may sign up for a jam, but the host approves them.

## 6. Decisions

- **Reach: a walled garden for signed-in users.** The public surfaces are opt-in: the **public band page** `/p/{slug}` (bio, links to Spotify, Bandcamp, YouTube and socials, takes and releases the band explicitly marks public, public posts, and its public gigs), the **public musician page** `/muzikant/{slug}` (a person's own public releases and posts), their RSS/podcast and `.ics` feeds, and the public agenda. Off by default; the operator can switch public pages off server-wide (`-public-pages=false`). See DESIGN §6.6 and §7.0.5.
- **Identity:** band pages plus an opt-in **Muzikantkaart** per person (off by default): initials, the band-member photo only with *Foto tonen*, other bands only when ticked. In pleinen a post shows the poster's band-member picture, the band logo when posting as the band, or initials. Never an account-level picture. Blocks act on the whole account, and the blocker never learns which profiles are linked.
- **Aanhang:** a core group, but the app is for musicians. Pleinen are for musicians only (no audience setting since 20 Dec 2026); aanhang sign up for events like anyone, shown in their own category.
- **The social layer:** the trust layer (contact requests, person blocks, *Melden*, moderation, invite chain, 14-day probation; DESIGN §10.5; everyone is 16 or older, §10.5a), band pages and the Muzikantkaart, social events with open jams, and **pleinen** (signed-in channels by region, genre, instrument or topic; seeded by admins or proposed by bands; an owner band with 1–3 moderators; slow mode; DESIGN §10.4). Following a band or a musician is private: it feeds the person's own agenda, bell, digest and, when they switch it on, push and e-mail. The owner sees only the total.

- **Publishing and following** (band leader's decisions, 18 Dec 2026; DESIGN §7.0.5). *Built:* a band's releases with their signed-in and public pages, player, download, embed and RSS feed; the signed-out notice form `/melden`; the band's channel with posts and replies; Volgen on band cards, releases and Muzikantkaarten with the bell, push, e-mail and digest lines; the band's own numbers for its lids (the follower total, never who; U29; and per release the people who listened, E83). *Not built yet:* a musician's own recordings, releases and posts, the public musician page and the musician's own numbers. The decisions:
  - **A release** is one published take with a page of its own: title, cover, a short note, a player, a share link and, when public, an embed. A release of several takes (an EP, a live night) comes later.
  - **Audience per release:** the band's aanhang, everyone signed in on this server, or everyone (public). A musician's release is for everyone signed in or public.
  - **Covers** are released only to people signed in on this server, never public and never as a download. Public and download are for *eigen werk* only. The operator can switch covers off server-wide, and then a cover reaches at most the band's own aanhang.
  - **Downloads:** the band (or musician) chooses per release, off by default, *eigen werk* only.
  - **Lyrics never travel with a release** (AGENTS rule 1): no lyrics field, no scat stand-in, and the note and posts may not quote the song's text.
  - **Posts:** a band or a musician writes short posts on its channel, each for one audience like a release. Any signed-in account may reply at once; the owner switches replies off in one tap. On a musician's channel replies are the person's choice per post, off by default. Replies are never public: a public post shows on the public page without them.
  - **The Muzikantkaart publishes and can be followed:** a musician uploads their own recordings (a per-person quota), releases them and posts. A public musician page is opt-in and shows only *eigen werk*.
  - **Telling followers:** all at once in the first version: the bell, Web Push for the devices that chose it, a line in the weekly digest, an RSS/podcast feed of public releases and posts for people without an account, and e-mail for people who opted in through the e-mail module. Several items from one owner on one day make one notice.
  - **Reporting:** *Melden* covers posts, replies and releases, with an *auteursrecht* category. Public pages carry a report form that works without an account (DSA notice-and-action), with a reference code to follow the outcome.
  - **Not now:** federation (ActivityPub; a read-only follow from other servers may come later), recommendations, charts, likes, reposts, sales, tips and subscriptions. Reach comes from gigs and word of mouth.

## 7. Band tools and later work

The song, not the person, is the social object, and many real needs are band-internal and need no social layer.

Decided and built:
- **Repertoire:** opt-in per band, titles and artists only; other bands only ever get answers ("kent 9 van de 14"), never browse a list. See §8.4 and DESIGN §10.12.
- **Band pot, shared costs and Verrekenen:** a ledger only. Akkoord never processes a payment and carries no payment links. Each person has one running balance per band (gages, costs, the band's own outings and advances); *Verrekenen* suggests the fewest transfers or lets the balance run on, the transfer itself happens outside the app, and whoever receives it marks it *Betaald*. Costs can be split across bands sharing a jam or a rehearsal room; shared rooms have their own calendar (DESIGN §10.6).
- **Transitions:** a line-up handover (*Overdracht*, oud-lid), a learning list for newcomers, *Rustend* / *Wekken* (a band rests read-only and can be woken), and versioned band agreements (DESIGN §10.2b).
- **Removed:** a performing-rights setlist export and per-song credits and splits were built and then removed, since the band plays covers and its own songs.

A volunteer takes one assignment at a confirmed gig. Aanhang and Invaller can apply directly. An outside musician needs a private invitation and a signed-in account. The host chooses one applicant. See [gig assignments](DESIGN.md#gig-assignments). An opt-in *Vakkaart* and scenes founded by two or more bands with admin approval, steward bands and venues as *plekken* remain proposals. Anonymous public channels and public requests to join a band stay out.

## 8. Discovery: how bands and musicians find each other

How bands and musicians on one server find each other once the server has enough of them. Items 8.1–8.7 are built; 8.8–8.10 are not. The implementation is in [DESIGN.md](DESIGN.md) §7.0.3 and §10.9–10.13. Older code comments cite *Decision 1–5* of the original discovery research; those decisions are folded into the principles and items below.

### Principles of discovery

1. **An answer, not a profile.** Discovery answers a real question (*free on that date*, *knows the set*, *room on my instrument*), never offers people to browse.
2. **Bands post, people are asked.** A band is accountable and may post openly. A person is reached only with consent, ideally a double opt-in where a "no" is invisible.
3. **Intent expires.** Every post and every introduction has an end date.
4. **Small scale needs patience, not algorithms.** Filtered posts, saved searches that wait for a match, an opt-in stand-in list asked about one date, mutual opt-in and human-run events. No ranking, feeds or collaborative filtering.
5. **Moments beat a search page.** A suggestion appears in a screen the person already uses, when the need arises.
6. **One opt-in per purpose, and a reason with every suggestion.** The Muzikantkaart does not imply stand-in availability, which does not imply repertoire. If Akkoord cannot say why it suggests something without leaking, it does not suggest it.
7. **Never:** ratings of people, counts, compatibility percentages, "who viewed you", last seen, exact distances or home addresses, suggestions from the social graph (mutual connections serve only trust gates), swipe decks, paid boosts, availability patterns or practice data, and gear sales or payments (lending only). Everyone is 16 or older (DESIGN §10.5a).

### 8.1 Prikbord with *Interesse* (built; DESIGN §10.9)
A board under Scene. Kinds: *Gezocht* (band), *Beschikbaar* (person, requires the Muzikantkaart), *Support/co-headliner*, *Ruimte te delen*, *Te leen* (lending only) and *Les*. Gezocht and Beschikbaar state a commitment: *Vast bandlid* (default, first in forms and filters), *Invaller*, *Project* or *Jammen*; a Gezocht for a permanent member states its rehearsal rhythm and may add gigs per year and a trial rehearsal. Typed fields only (instruments, region from the one list, genres, text ≤ 600). Every post expires after 30 days, renewable with a tap, or closes as *Gevonden*.
- **Contact:** anyone may react once to a band post (at most 8 open reactions). A band reaching a person's post taps *Interesse*; the person sees "een band" with its region and genres, and names appear only when the person taps *Interesse* back. An unanswered band is never told. Revealing goes through one function (`openPair`), which opens a 1-on-1 conversation or a space between the bands.
- **Who:** band posts normally require a band at least 14 days old. For *Gezocht*, approval of the band or one full member past probation is enough to start immediately. During probation a musician can post *Beschikbaar*, reply to *Gezocht*, save a search and join the stand-in list. Links wait until probation ends. A frozen account can only read. Person posts never show name, band or photo and are never shown to the author's bandmates. Blocks hold both ways.
- A match can lead to the band's normal invite flow (*Invaller* first for a trial, then *Lid*); matching itself grants no band access.

### 8.2 Bewaarde zoekopdracht (built; DESIGN §10.9)
A saved prikbord filter (kind, commitment, instrument, region, genre), at most 5 per person, private to its owner. It matches only posts placed after saving, never people. A match is a quiet in-app notice counted into the weekly digest; no push.

### 8.3 *Invaller zoeken* and the *invallerlijst* (built; DESIGN §10.11)
A band with a confirmed gig asks for a stand-in from the event in the planner. Only people who switched on *Beschikbaar als invaller* for that instrument on their Muzikantkaart, in the same region, are asked, and only if the planner shows them free on that one date. The band sees only those who tap *kan*, as "vrij", never "bezet" or which band; decliners are never shown. At most 3 dates per band per week and 8 people asked per instrument. Within 48 hours it becomes *Invallerlijn*, only for people who ticked last-minute, once per band per week. The band picks someone into a conversation; a lid may then share an invaller invite. People on probation can opt in. Frozen accounts are never asked.

### 8.4 Repertoire answers (built; DESIGN §10.12)
Opt-in per band in Bandinstellingen. Song titles and artists, normalised, are compared on the server; never lyrics, chords or sheets; originals never match outside their band. Outside an accepted space only a fraction is shown ("kent 9 van de 14"), never titles or which band: in invaller results, prikbord reactions and the samen-spelen card. Probing guards: only lists of at least 8 songs, only overlaps of at least 3, lists compared as snapshots at most a day old, at most 5 different lists per band per day. A person may add a private *Nummers die ik ken* list to their Muzikantkaart. Not built: a shared set inside a space and the jam-pool line.

### 8.5 *Momentkaarten* (built; DESIGN §10.13)
One calm card at the top of Liedjes when a moment calls for a discovery tool: a member left (draft Gezocht for a permanent member, or a stand-in for the next gig), a gig with an uncovered required role, the day after a jam, a band nobody can find yet, and real stand-in demand in the person's region. In-app only, never push; a day after the trigger; one per kind per week; *Niet nu* mutes a kind for 30 days; a global switch (*Tips op het juiste moment*). Every card says why. Nothing is posted until the person confirms.

### 8.6 *Na de jam: nog eens samen spelen?* (built; DESIGN §7.0.3)
After a jam or open rehearsal, players see the people from their line-ups for 14 days, each with a private tick. Only mutual ticks are revealed, and they open a conversation without a contact request. No counts, stars or reviews; never bandmates or blocked pairs.

### 8.7 *Jam-oproep* per instrument (built; DESIGN §10.11)
The host of a hub-visible jam calls for an instrument; opted-in people from the invallerlijst in the region who are free that evening are asked. One call per instrument per event, counted toward the host band's 3 dates a week.

### 8.8 *Kennismakingsjam* and blind jam (not built)
A hosted open-jam format with rotations that seat bands with candidates for their gap, followed by private mutual ticks.

### 8.9 Vakkaart on the prikbord (not built)
Crew discovery (sound, photo and similar), waiting on the crew tier described in §7.

### 8.10 Federated discovery (not built)
Band posts may one day travel to peered servers; persons never do, and repertoire is compared only on the server that holds it, returning a fraction. Prikbord posts already record whether they may travel; the schema allows it only for band posts. Depends on federation ([TOPOLOGY §12](TOPOLOGY.md#12-federation)).

## 9. Shared rules for every social feature

From the 16 Dec 2026 social build contract; they still hold for new work.

- **Speaking identity.** A post or signup is made as a **band member profile** (`members.id`), shown as "Naam · Band", or as the band itself when a lid chooses *als band*. Never the account picture in social places: the member's band-profile picture, or initials. Pleinen show it per message (`GET /api/pleinen/{id}/messages/{msg}/avatar`, plein audience, not for a blocked author); a post *als band* shows the band logo; the Muzikantkaart shows it only with *Foto tonen* (`GET /api/muzikanten/{id}/photo`). Never reveal which other bands an account is in, unless the person ticked it on their Muzikantkaart.
- **The trust hook.** Every social write calls `mayReach(ctx, from, to, action)` in `internal/server/trust.go` (actions `contact`, `post`, `jam-signup`, `rsvp`, `channel-create`, `link`; `errBlocked`, `errProbation`, `errMinor` map to Dutch messages). Menus offer *Melden* through `reportButton(kind, id)` in `web/src/app/report.ts`.
- **Tiers.** Lid and invaller are musicians and post everywhere they are allowed. Aanhang write in channels open to aanhang, read the agenda and sign up for events as **publiek**; playing at a jam needs lid or invaller somewhere. Wacht gets nothing. Every new route goes into the allow-lists in `internal/server/tiers.go`; the gate denies by default.
- **Signed in, except the opt-in public pages.** A public page never contains lyrics, chord text or private recordings: only takes a lid explicitly marks *Openbaar*, with a warning that sung words are audible.
