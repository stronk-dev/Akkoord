# Akkoord as a social hub for musicians

Akkoord stays a band workspace first. Around the bands sits a signed-in **scene**: a way for musicians to find each other, meet, play and learn, built on what the app already has. It is band-focused and deliberately not a social network. The implementation is in [DESIGN.md](DESIGN.md) §6.6 (band pages, Muzikantkaart), §7.0.2–7.0.4 (social events, open jams, public agenda) and §10.4–10.13 (pleinen, trust, pot, discovery); discovery has its own summary in [DISCOVERY.md](DISCOVERY.md).

## 1. One picture

The social layer reuses existing parts: spaces between bands (with their request/accept flow) carry conversation, planner events get a scene side (visibility, RSVP, open jams), published takes can be pinned to a band page, collecties are lyric-free and safe to share, scat is all an outsider sees of a song, and the admin tooling (badges, pauses, read-only bands, audit log) carries moderation.

## 2. Principles

1. **Bands speak, people sign.** A post reads "Name · Band" or as the band. It never carries an account-level picture, and a person's other bands are never revealed.
2. **No strangers in your inbox.** First contact is a request (one short message) that the recipient accepts, ignores or blocks.
3. **No feed race.**
   - No algorithm, and no follower, like, member, message or view counts in any API.
   - Finite pages: an agenda and a prikbord.
   - An optional weekly digest; quiet hours on by default (23–9).
4. **Effort, not popularity.** No winners, leaderboards or practice streaks ([PRACTICE.md](PRACTICE.md) §8, decision 4).
5. **Every shared thing has an owner.** A host band runs every channel and jam.
6. **The core rules still hold.** Lyrics stay inside the band, scat is all outsiders get, and recordings are private until shared.

## 4. Resolved conflicts

- **Reach:** everything social is signed-in only; the one public exception is the opt-in public band page (§6).
- **Counts:** none anywhere. A band does not get a follower number.
- **Aanhang:** each plein has an audience, musicians only (lid/invaller) or open to aanhang. Aanhang sign up for events in their own category.
- **Moderation:** reports go to `/beheer` → Meldingen with a moderator view, a statement of reasons per action (DSA notice-and-action) and a moderation log (DESIGN §10.5).
- **Open jams vs probation:** accounts on probation may sign up for a jam, but the host approves them.

## 6. Decisions

- **Reach: a walled garden for signed-in users.** The only public surface is an opt-in **public band page** `/p/{slug}`: bio, links (Spotify, Bandcamp, YouTube, socials), takes the band explicitly marks public, and its public gigs. Off by default; the operator can switch public pages off server-wide (`-public-pages=false`). See DESIGN §6.6.
- **Identity:** band pages plus an opt-in **Muzikantkaart** per person (off by default): initials, the band-member photo only with *Foto tonen*, other bands only when ticked. In pleinen a post shows the poster's band-member picture, the band logo when posting as the band, or initials. Never an account-level picture. Blocks act on the whole account, and the blocker never learns which profiles are linked.
- **Aanhang:** a core group, but the app is for musicians. Pleinen have an audience setting (musicians only or open to aanhang); aanhang sign up for events like anyone, shown in their own category.
- **The social layer:** the trust layer (contact requests, person blocks, *Melden*, moderation, invite chain, 14-day probation; DESIGN §10.5; everyone is 16 or older, §10.5a), band pages and the Muzikantkaart, social events with open jams, and **pleinen** (signed-in channels by region, genre, instrument or topic; seeded by admins or proposed by bands; an owner band with 1–3 moderators; slow mode; DESIGN §10.4). Following a band is private and only feeds the person's own agenda.

## 7. Band tools and later work

The song, not the person, is the social object, and many real needs are band-internal and need no social layer.

Decided and built:
- **Repertoire:** opt-in per band, titles and artists only; other bands only ever get answers ("kent 9 van de 14"), never browse a list. See [DISCOVERY.md](DISCOVERY.md) and DESIGN §10.12.
- **Band pot and shared costs:** a ledger only, no payments or payment links. Costs can be split across bands sharing a jam or a rehearsal room; shared rooms have their own calendar (DESIGN §10.6).
- **Transitions:** a line-up handover (*Overdracht*, oud-lid), a learning list for newcomers, *Rustend* / *Wekken* (a band rests read-only and can be woken), and versioned band agreements (DESIGN §10.2b).
- **Removed:** a performing-rights setlist export and per-song credits and splits were built and then removed, since the band plays covers and its own songs.

A volunteer takes one assignment at a confirmed gig. Aanhang and Invaller can apply directly. An outside musician needs a private invitation and a signed-in account. The host chooses one applicant. See [gig assignments](DESIGN.md#gig-assignments). An opt-in *Vakkaart* and scenes founded by two or more bands with admin approval, steward bands and venues as *plekken* remain proposals. Anonymous public channels and public requests to join a band stay out.
