# Akkoord as a social hub for musicians

Akkoord stays a band workspace first. Around the bands sits a signed-in **scene**: a way for musicians to find each other, meet, play and learn, built on what the app already has. It is band-focused and deliberately not a social network. The implementation is in [DESIGN.md](DESIGN.md) §6.6 (band pages, Muzikantkaart), §7.0.2–7.0.4 (social events, open jams, public agenda), §7.0.5 (releases, posts and following) and §10.4–10.13 (pleinen, trust, pot, discovery); discovery has its own summary in [DISCOVERY.md](DISCOVERY.md).

## 1. One picture

The social layer reuses existing parts: spaces between bands (with their request/accept flow) carry conversation, planner events get a scene side (visibility, RSVP, open jams), published takes can be pinned to a band page or released with a page of their own, a band or a musician posts short messages that signed-in people answer, collecties are lyric-free and safe to share, scat is all an outsider sees of a song, and the admin tooling (badges, pauses, read-only bands, audit log) carries moderation.

## 2. Principles

1. **Bands speak, people sign.** A post reads "Name · Band" or as the band; a musician's own post or a reply from someone without a band reads as the person. It never carries an account-level picture, and a person's other bands are never revealed.
2. **No strangers in your inbox.** First contact is a request (one short message) that the recipient accepts, ignores or blocks.
3. **No feed race.**
   - No algorithm: a feed is the owners you follow, newest first, nothing ranked, recommended or boosted.
   - No public counts: no follower, like, play, member, message or view number is shown to anyone but the owner. A band's lids see their own totals (plays per release per week, the number of followers), a musician sees their own; nobody ever sees *who* follows or listens, and there is no comparison between bands.
   - No likes, reposts or reactions on posts and releases.
   - Finite pages: an agenda, a prikbord and a channel per band or musician.
   - An optional weekly digest; quiet hours on by default (23–9).
4. **Effort, not popularity.** No winners, leaderboards or practice streaks ([PRACTICE.md](PRACTICE.md) §8, decision 4).
5. **Every shared thing has an owner.** A host band runs every channel and jam.
6. **The core rules still hold.** Lyrics stay inside the band, scat is all outsiders get, and recordings are private until shared.

## 4. Resolved conflicts

- **Reach:** everything social is signed-in only; the public exceptions are the opt-in public band page and public musician page, with their feeds, and the public agenda (§6).
- **Counts:** none in public and none between bands. The owner of a channel (a band's lids, or the musician) sees its own follower total and plays per release per week, never who. Earlier "a band does not get a follower number" is replaced by this (band leader's decision, 18 Dec 2026).
- **Posts and replies:** the band (or the musician) posts; any signed-in account replies at once, without a probation wait (links still wait). The owner switches replies off in one tap, hides a reply and blocks a person; *Melden* applies to every post, reply and release.
- **Aanhang:** each plein has an audience, musicians only (lid/invaller) or open to aanhang. Aanhang sign up for events in their own category.
- **Moderation:** reports go to `/beheer` → Meldingen with a moderator view, a statement of reasons per action (DSA notice-and-action) and a moderation log (DESIGN §10.5).
- **Open jams vs probation:** accounts on probation may sign up for a jam, but the host approves them.

## 6. Decisions

- **Reach: a walled garden for signed-in users.** The public surfaces are opt-in: the **public band page** `/p/{slug}` (bio, links to Spotify, Bandcamp, YouTube and socials, takes and releases the band explicitly marks public, public posts, and its public gigs), the **public musician page** `/muzikant/{slug}` (a person's own public releases and posts), their RSS/podcast and `.ics` feeds, and the public agenda. Off by default; the operator can switch public pages off server-wide (`-public-pages=false`). See DESIGN §6.6 and §7.0.5.
- **Identity:** band pages plus an opt-in **Muzikantkaart** per person (off by default): initials, the band-member photo only with *Foto tonen*, other bands only when ticked. In pleinen a post shows the poster's band-member picture, the band logo when posting as the band, or initials. Never an account-level picture. Blocks act on the whole account, and the blocker never learns which profiles are linked.
- **Aanhang:** a core group, but the app is for musicians. Pleinen have an audience setting (musicians only or open to aanhang); aanhang sign up for events like anyone, shown in their own category.
- **The social layer:** the trust layer (contact requests, person blocks, *Melden*, moderation, invite chain, 14-day probation; DESIGN §10.5; everyone is 16 or older, §10.5a), band pages and the Muzikantkaart, social events with open jams, and **pleinen** (signed-in channels by region, genre, instrument or topic; seeded by admins or proposed by bands; an owner band with 1–3 moderators; slow mode; DESIGN §10.4). Following a band or a musician is private: it feeds the person's own agenda, bell, digest and, when they switch it on, push and e-mail. The owner sees only the total.

- **Publishing and following** (band leader's decisions, 18 Dec 2026; DESIGN §7.0.5):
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
- **Repertoire:** opt-in per band, titles and artists only; other bands only ever get answers ("kent 9 van de 14"), never browse a list. See [DISCOVERY.md](DISCOVERY.md) and DESIGN §10.12.
- **Band pot and shared costs:** a ledger only, no payments or payment links. Costs can be split across bands sharing a jam or a rehearsal room; shared rooms have their own calendar (DESIGN §10.6).
- **Transitions:** a line-up handover (*Overdracht*, oud-lid), a learning list for newcomers, *Rustend* / *Wekken* (a band rests read-only and can be woken), and versioned band agreements (DESIGN §10.2b).
- **Removed:** a performing-rights setlist export and per-song credits and splits were built and then removed, since the band plays covers and its own songs.

A volunteer takes one assignment at a confirmed gig. Aanhang and Invaller can apply directly. An outside musician needs a private invitation and a signed-in account. The host chooses one applicant. See [gig assignments](DESIGN.md#gig-assignments). An opt-in *Vakkaart* and scenes founded by two or more bands with admin approval, steward bands and venues as *plekken* remain proposals. Anonymous public channels and public requests to join a band stay out.
