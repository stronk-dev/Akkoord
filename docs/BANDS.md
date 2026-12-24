# Akkoord — one person, several bands (design, Dec 2026)

Status: **decided (§12) and built (§16)**, including signing in on another
device by code (§15). Availability across bands (§13) is still open; nothing
of it is built. §1–§11 are the phase-1 proposal as written. The question was how being in
several bands works: how a person sees and switches between them.

The short answer for today is that it does not work. This document records what
happens now, proposes a model, and lists the product choices that were open
(§10, decided in §12).

The case is not exotic. The planned tiers (Lid / Invaller / Aanhang)
already assume one: an **invaller** (dep player) is by definition someone who
plays in more than one band. A musician in a cover band and an originals band
is the normal case, and spaces between bands (DESIGN §10) only bring this
closer.

## 1. How it works today (master at 461a841)

### 1.1 The identity chain
```
cookie ak_s ──► sessions(token_hash, member_id) ──► members(id, workspace_id, display_name, recovery_hash) ──► workspaces
```
- **One cookie, one member, one band.** `server.auth` resolves `ak_s` with
  `SessionMemberRefresh`, which yields a `store.Member` including its
  `Workspace`. Every handler then scopes by `member(r).Workspace.ID`. Nothing
  above "member" exists: no account and no person.
- **Joining** (`/i/{slug}/{code}` → `POST /api/join`, or the approval route
  `join_requests` → `POST /api/claim`) always runs `redeem`. That inserts a
  **new `members` row** and a **new session**, and `signedIn` **overwrites the
  `ak_s` cookie**.
- **The name check** (`NameTaken`) runs inside the target band only.
- **Device pairing** (`/d/…`) issues a session for an existing member, and
  only for that member.
- **Recovery phrase** (`members.recovery_hash`, migration 0013) belongs to one
  member. `Recover` consumes it, **deletes every session of that member**,
  deletes its pairing links and approvals, and opens one new session.
- **Merge** (`MergeProof` + `MergeMember`, `store/planner.go`) works **inside
  one band only**: both members must have `workspace_id = ws`. It moves
  authorship, answers, practice, personal collecties, ink, Overleg, recordings
  and notices to the surviving member, then deletes the duplicate. It is a
  destructive move, not a link.
- **The Ik menu and account** (`/ik`, `/ik/instellingen`, `/ik/account`) are
  per member:
  - devices = that member's sessions;
  - settings = `member_settings` (0019), synced by `prefsync.ts`, with
    `akkoord.settings.sync.member` and "another login starts over";
  - avatar = `member_avatars`.
- **Personal things** are keyed by member, so they live inside one band:
  - personal collecties: `voicing_sheets.owner_id`, 0022;
  - werklijst: `work_items`;
  - practice log and the tempo memory per vorm: `practice_log(workspace_id,
    member_id)`;
  - ink layers, notices, conversation reads and recording seen-markers.
- **Live** (`live.go`): there is one SSE stream per tab. Each `liveConn`
  carries a workspace and a member. Presence is per workspace. `publishTo(ws,
  …)` and `publishMembers(ids, …)`.
- **Overleg across bands**: spaces (`space_bands`), the directory
  (`band_profiles`), connections and blocks are band-to-band. A person in both
  bands of a space has **two members** there, and therefore appears twice in
  the mention list.
- **Recordings privacy**: `store.CanSee` and `visibleSQL` decide by member,
  helpers are member ids, and audio is checked through the member's band.
  This is all correct as it stands.
- **Share links** (`/s/{token}`, collection or song scat) are token-based and
  need no login. A collection import goes into the device's `grepen` state,
  and from there into whichever band is signed in.
- **Offline** (`web/sw.js`):
  - Band data sits in **one** Cache Storage bucket, `akkoord-data`, **keyed by
    URL only** (`/api/songs`, `/api/me`, `/api/songs/12`, …). Nothing in the
    key names a band or member.
  - `clearOffline()` runs only when `app.me` becomes null (logout or 401).
  - Song drafts are `localStorage['akkoord.songs.draft.{songId}']`. Song ids
    are global, but nothing records which band a draft belongs to.
  - The practice queue `akkoord.practice.pending`, `akkoordkaart.v1` (Grepen
    state with `ws`) and the warm marker `akkoord.offline.warm` are all
    per-device and not per band.

### 1.2 What happens when Anna (in De Wolven) opens Koperkapel's invite
Tried on a scratch server (port 19170, headless Chromium over CDP). The probe
script and screenshots are in the session scratchpad (`bands/probe.mjs`,
`bands/shots/`).

1. **No warning.** The banner reads "Je bent uitgenodigd voor Koperkapel. Hoe
   heet je?" (shot `02`). Nothing says she is signed in to De Wolven, or that
   joining will sign her out of it here. "Anna" is free in Koperkapel, so the
   duplicate-name warning does not appear either.
2. **She becomes a second, unrelated person.** She gets member 3 in workspace
   2. The cookie is replaced, so the browser now holds only the Koperkapel
   identity (shot `04`).
3. **The De Wolven session is orphaned.** Its row stays valid in `sessions`,
   but no browser holds the token any more. *Mijn apparaten* for Anna@Wolven
   keeps showing a device that no longer exists.
4. **There is no way back except costly ones:**
   - Opening the Wolven invite again offers to make a third identity ("Ben jij
     Anna? Log dan in via je andere apparaat").
   - Using her Wolven **recovery phrase** does work (`POST /api/recover` → De
     Wolven; shot `06`). But it **consumes the phrase**, **logs out all of
     Anna@Wolven's other devices** (her phone) and drops the Koperkapel cookie
     in turn.
   - Switching bands therefore costs a phrase and every other device, each
     time.
5. **Offline cache leaks across the switch.** After the switch, Cache Storage
   still holds `/api/songs/2` with De Wolven's **lyrics** ("Geheime tekst van
   de Wolven"). It also holds Wolven's `/api/songs`, `/api/members`,
   `/api/sheets` and `/api/me` until Koperkapel's responses overwrite them.
   Because the keys are URL-only, an offline read of a list returns whichever
   band wrote it last. This is not a public leak, because it is the same person
   on her own device. It is still a correctness bug and a privacy gap on shared
   devices, and *leaving* a band never wipes its copies.
6. **Grepen carries a band's collecties into the other band.** On a workspace
   change, `grepen.ts onMe` turns every synced collectie into a device-local
   copy. De Wolven's band collectie shows up in Koperkapel as
   "Wolven-band-collectie · alleen hier" (probe output). It is not uploaded by
   itself, but *Bewaren in mijn account* would copy it into Koperkapel.
7. **Settings fork.** `prefsync` sees a new member and seeds Koperkapel's
   account document from the device cache. From then on she has two documents
   that drift apart.
8. **Stale tabs mix bands.** A tab still open on De Wolven keeps
   `app.me = De Wolven` while the shared cookie now says Koperkapel. Shot `07`
   shows the header "De Wolven / Anna", the song list with Koperkapel's
   "Kopersong", Wolven's "Wolvenlied" open, and Koperkapel's presence avatar
   "B".
   - New songs, setlists, collecties and messages created in that tab **land
     in Koperkapel**.
   - Edits to Wolven objects fail with 404 (the server scoping holds). An
     offline draft of a Wolven song is never sent: `flushDrafts` gets a 404
     and keeps it forever.
9. **The server side is sound.** Every query is scoped by the session's
   workspace. `GET /api/songs/2` as Anna@Koperkapel is 404, and a drill naming
   a foreign song is refused (`PracticeSong`). No server data crosses bands.
   The problems are identity, UX and client-side state.

Screenshots (in the session scratchpad under `bands/shots/`):

| File | Shows |
|---|---|
| `01-wolven-song.png` | Anna in De Wolven |
| `02-invite-second-band-banner.png` | The invite banner while signed in, with no warning |
| `03-name-taken-or-joined.png` | Straight after joining |
| `04-now-in-koperkapel.png` | De Wolven gone from this browser |
| `05-grepen-in-band-2.png` | Grepen in band 2 |
| `06-recovered-back-to-wolven.png` | The phrase as a "switch" |
| `07-stale-tab-after-other-tab-switched.png` | A mixed-band tab |

## 2. Identity model

### Option I-A: an account above members (recommended)
```
accounts(id, recovery_hash, created_at)                 one per person
members(id, workspace_id, account_id, display_name, …)  one per band the person is in
sessions(token_hash, account_id, …)                     a device is signed in as the person
```
- **Login.** One login per device covers every band.
- **Recovery.** One recovery phrase restores every band. One device list.
- **Pairing.** One pairing link pairs a device for every band. The scoping
  option in §10 Q6 limits that.
- **Membership stays per band.** Name, roles, tier, availability, authorship,
  reads and notices hang off the **member**, exactly as now. Every handler
  keeps using `member(r)`, which is now *the member of this account in the
  band this request is for*.
- **Merge stays per band.** `MergeMember` stays as it is, for two members of
  the same band.
- **Linking accounts.** A new *Accounts koppelen* moves one account's member
  rows under another account (§7).

### Option I-B: separate identities per band, linked on the device
- The browser keeps several session cookies (`ak_s_{ws}`) or a device keyring,
  and the client switches between them. The server stays one-member-per-
  session.
- **Pros:**
  - The server barely changes.
  - The bands cannot correlate the person, because the server never links
    them.
- **Cons:**
  - Recovery, devices, settings, avatar and practice tempo are per band
    forever (N phrases to keep, N device lists).
  - Pairing a new phone means pairing it N times.
  - A combined inbox or agenda would have to be assembled client-side from N
    sessions.
  - The live channel needs N streams.
  - Merge and link semantics never become clear.
- **Server-side unlinkability is weak here anyway.** One operator runs the
  server for all of these bands, so hiding the link from the server protects
  against nobody. Hiding it from *other bands* is what matters, and I-A can do
  that too (account ids are never sent to clients; see §8).

### Option I-C: a person row, but sessions stay per member
A hybrid: `accounts` exists for recovery and settings only, while a session
still names one member. Switching re-issues the session. This keeps the
stale-tab problem (one cookie, one band) and gains little over I-A.

**Recommendation: I-A.** It matches what users expect: one login, and the band
is a place you are in, not who you are. It also maps onto the code. Handlers
already take a `store.Member`, and only `auth` has to learn which band a
request is for.

### What the privacy rules require, whichever option is chosen
- **Lyrics stay band-only.** Being in two bands must never move song text from
  one band to the other by itself. That covers views, caches, notices,
  previews, search, cards and the planner.
- **Account ids never reach a client of another member.** Members see member
  ids only. Nothing in a band's API says "this member is also in band X". Of
  her own bands, Anna sees her own list.
- **Notices, unread counts and agenda entries** that cover several bands are
  shown **only to the person themself**. Each band keeps seeing only its own.
- **A band's data is removed from a device when the person leaves the band or
  is removed from it.** It is never only hidden.

## 3. Choosing the band for a request

A tab must be able to be in band A while another tab is in band B (§4.4). The
band therefore cannot be session state. It has to travel with each request.

| | R1: path prefix (recommended) | R2: header `X-Akkoord-Band` | R3: derive from the object |
|---|---|---|---|
| API | `/api/b/{ws}/songs/12` (middleware strips the prefix; handlers unchanged) | one line in `api()` | lists and creates still need R1 or R2 |
| `<img>`, `<audio>`, `EventSource`, SW warm | work (the URL carries it) | **cannot send headers**: needs a second mechanism | works for objects |
| Service worker cache | partitioned for free (the key includes the band) | needs `Vary: X-Akkoord-Band` plus care in `match` | mixed |
| Effort | ~180 client URL sites, mechanical via a `bp()` helper; live event paths | small, plus the exceptions | most complex |

**Recommendation: R1**, with three supporting rules:
- **Unprefixed `/api/…` keeps working** and means "the account's only band".
  When the account has several bands it means the band this session last used.
  Old cached clients survive a deploy, and single-band accounts notice nothing.
- **Account-level endpoints** have no prefix:
  - `/api/account`, `/api/devices`, `/api/account/*`, `/api/recover`;
  - `/api/me/settings`, `/api/logout`;
  - a new `/api/bands` (my bands, with logo version and unread counts);
  - an aggregated `/api/notices` (§5.1).
- **The server checks membership on every request.** `auth` resolves
  `(account from cookie, ws from path)` to the member with
  `members.account_id = ? AND workspace_id = ? AND removed_at IS NULL`, else
  404. The path never grants anything by itself.

## 4. Switching UX

### 4.1 Where the switcher lives

| Option | What | Verdict |
|---|---|---|
| S1 | **Band chip in the header**: the band logo or initials and the band name, left of the bell, opening a menu. Today the band name sits inside the Ik button (`#who`: "De Wolven / Anna"). Split it into a band chip (switcher) and the Ik avatar (person). | **Recommended.** It suits one to a few bands, works the same on phone and desktop, and puts the "which band am I in" answer where the eye already looks. |
| S2 | Discord or Slack style **column of band icons** left of the rail | Heavy for one to three bands. Phones have a bottom tab bar, not a rail, so it does not exist there. |
| S3 | **Inside the Ik menu** ("Wissel van band") | Hidden. The current band must always be visible, not two clicks away. |

**The band chip menu:**
- **Rows.** Each of my bands: logo, name, my tier there when it is not *lid*,
  and an unread dot or count (Overleg, Opnames, Agenda changes,
  notifications).
- **Below the bands:**
  - *Bandprofiel* (`/b/{slug}/band`);
  - *Nog een band* (enter a code or link, or *Nieuwe band beginnen* if
    allowed; §10 Q9).
- **Shortcuts:** Ctrl/Cmd+1…9.

**With exactly one band** the chip still shows the band (logo and name) but
has no chevron. The menu shows the band profile and *Nog een band*.
Single-band members see almost nothing new.

**Knowing where you are.** Each band can get its **accent colour** (from its
logo, or picked in Bandinstellingen). It tints the chip and the active rail
item, so posting in the wrong band is hard to do by accident. The Overleg
composer and *Nieuw liedje* say which band they write to whenever the account
has more than one band ("Plaatsen in De Wolven").

### 4.2 URLs
- **Pages** get `/b/{slug}/…`: `/b/de-wolven/liedjes/12`,
  `/b/koperkapel/planner/2027-01`.
- **Bare paths** (`/liedjes/12`, old bookmarks, the manifest `start_url`) keep
  working:
  - A bare list path (`/liedjes`) redirects client-side to the last band used
    on this device, or the only band.
  - A bare **object** path (`/liedjes/12`) asks the server which of *my*
    bands owns object 12 (`GET /api/bands/resolve?song=12`, one query joined
    on my memberships). A foreign or missing id gives the same 404, so there is
    no existence oracle.
- **Slugs.** Add `workspaces.slug` (unique). It is backfilled from
  `invite.Slug(name)` with `-2`, `-3` on collisions. *As built, slugs are
  fixed:* renaming a band does not change its slug, so links never break and
  no `workspace_slugs` alias table exists. The alternative `/b/{id}` is
  uglier (§10 Q2).

### 4.3 Deep links and share links
- **Band objects** (`/b/{slug}/liedjes/12`) open in that band if you are a
  member of it. If not, you get the signed-in 404 page ("Niet gevonden, of je
  bent geen lid van deze band"). It never reveals whether the object exists.
- **`/s/{token}` (collectie, song scat)**: unchanged and public. *Importeren*
  of a collectie asks where it should go when you are in several bands: my
  personal collecties (account-wide per §5.2 recommendation) or one band.
- **`/i/{slug}/{code}` (band invite):**
  - **Signed in:** "Je bent uitgenodigd voor **Koperkapel**. Meedoen als
    **Anna**?" The name is editable and defaults to the account's most recent
    display name. A small line says "Je blijft ook lid van De Wolven".
  - **Already a member** of that band: "Je bent al lid", and *Openen*.
  - **Signed out:** as today, which creates a new account.
- **`/d/{code}` (pairing)** pairs the device to the **account**, so every band
  is included unless Q6 says otherwise.
- **`/ruimte/{token}` (space invite)** is accepted *on behalf of a band*. With
  several bands, the banner must ask **which band** accepts. Today it would
  silently use whichever band the cookie happens to be.
- **Calendar `.ics` feeds** stay per band. A personal feed across bands is an
  option (§5.1).

### 4.4 Several tabs in different bands
- **The tab's band comes from its URL**, so tab A can stay in De Wolven while
  tab B is in Koperkapel. The cookie is the account, which both tabs share. The
  stale-tab mix of §1.2.8 cannot happen.
- **Per-tab state** (current view, drafts in progress) is already per tab.
  Device state that is band-specific gets a band in its key (§6).
- **Signing out** in one tab signs out the account in all tabs. That is the
  expected behaviour, and it clears every band's offline data.
- **Being removed** from band A sends a live `removed` event to A-tabs only.
  They wipe A's offline data and go to the band chip menu. B-tabs carry on.

## 5. What spans bands and what stays in one

### 5.1 Cross-band views (only ever for the person themself)
- **Meldingen (bell): one inbox for all bands.**
  - `/api/notices` returns notices for all my members, newest first. Each
    carries a band badge and is re-checked for visibility per member, as
    today.
  - A click navigates to the band's URL.
  - The bell count is the total. The chip menu splits it per band.
  - When Anna is mentioned in a space through both of her members, the
    message produces one notice, not two (deduplicated by message id per
    account).
- **Agenda across bands (the conflicting-gig problem).**
  - What: *Ik → Agenda* (or a toggle *Alle bands* in the Agenda) lists the
    events of all my bands for the month, each with its band's colour.
    Clashes get a mark: same day and part, or overlapping times when both have
    a start.
  - What Anna is told: when she answers availability in band B on a day she
    has a gig with band A, the planner says "Je speelt dan met De Wolven
    (optreden 20:00)". She sees this in B's tab.
  - What band B is told: only her answer (*kan niet*), never the reason or the
    other band. An optional pre-fill sets *kan niet* in B for days with a
    confirmed gig in A, as a suggestion she confirms (§10 Q7).
  - A personal combined `.ics` feed (account token, Ik → Agenda → *Abonneren*), each band's
    tier applied (DESIGN §7.0.1, *Personal feed*).
- **Unread and new per band**: dots on the chip menu rows
  (`GET /api/bands`).
- **Pleinen (DESIGN §10.4) are per account, spoken per band.** Joining,
  the unread dot, quiet hours, the digest, slow mode and moderator rights
  follow the account, so Sanne joins Gear once whichever band's tab she is in.
  What she posts is made by the member of the tab's band and reads
  "Sanne · De Wolven"; in the Geheime Band tab it reads
  "Sanne · Geheime Band". Nothing in a plein links the two: no account id,
  no picture, no list of her bands.

### 5.2 Personal things that should follow the person

| Thing | Today | Proposal |
|---|---|---|
| Login, devices, recovery phrase, pairing | per member | **account** |
| Display settings (instrument, hand, labels, theme…) | `member_settings` | **account** document (`account_settings`). Device overrides stay. **Instrument** can be overridden per band (guitar in A, bass in B), the same pattern as *alleen op dit apparaat* (§10 Q4). |
| Avatar | `member_avatars` | **account** by default, optional per-band picture later (§10 Q3) |
| Display name | `members.display_name` | **stays per band** (bands know you by different names). Join defaults to the last one used. |
| Roles (instruments in the band) | per member | **stays per band** |
| Tier (lid / invaller / aanhang) | `members.tier` (§17) | **stays per band** |
| Practice tempo per vorm | `practice_log` per band | **spans bands**: the tempo lookup reads all my members' drills by shape and bpm only. It never returns song or collectie ids from another band. |
| Personal collecties | `voicing_sheets.owner_id` (member) | **account-owned, visible in every band** (`owner_account_id`). `source_json` (song/setlist/gig) only resolves in its own band and reads "uit een andere band" elsewhere. *Deel met de band* **copies** it into the band of the current tab (§10 Q5). |
| Werklijst | per member | **stays per band** (it points at band songs). Ik could show a read-only "all my werklijsten" later. |
| Ink layers, reads, seen markers, favourite takes, votes, RSVPs | per member | **stay per band** |
| Notices | per member | stored per member, **shown together** (§5.1) |

### 5.3 Always per band (never crosses, whoever is in both)
- Songs, revisions, lyrics, notes, scat seeds and song share links.
- Setlists, the planner (events, availability, required roles, feeds) and
  played logs.
- Recordings, helpers, takes, recording conversations, audio and peaks.
- Band collecties, band ink layer, band channels and threads.
- Invites, join requests, the band profile and the directory listing.

Copying a **song** from one band into another is a deliberate act, never a
side effect (§10 Q8).

## 6. Offline, service worker and live channel

### 6.1 Caches and device storage
- **Partition by URL.** With R1, every band's API responses already carry
  `/api/b/{ws}/` in the cache key. Keep **one bucket per band**
  (`akkoord-data-{ws}`) so a band can be wiped alone:
  - leaving or removal sends `postMessage({clear: ws})`;
  - logout clears every `akkoord-data-*` bucket.
- **Account responses** (`/api/bands`, `/api/me/settings`) go in
  `akkoord-data-acct`. `/api/account` stays never-cached, as today.
- **Warming** (`offline.ts warm`): only the band of the open tab, plus bands
  opened on this device in the last 14 days. The warm marker becomes
  `akkoord.offline.warm.{ws}`. *Offline bewaren* in Ik → Instellingen lists my
  bands with a checkbox each (default: the ones used on this device).
- **Keys that need a band:**
  - Song drafts: `akkoord.songs.draft.{ws}.{songId}`. `flushDrafts` sends
    each through its own band's prefix. Drafts from before the change are
    keyed without a band and are sent through the bare prefix, which still
    means "last band". A 404 then keeps the draft and says so, rather than
    looping silently.
  - Practice queue `akkoord.practice.pending`: each entry stores its band
    path.
  - Grepen state `akkoordkaart.v1`: band collecties are cached per band
    (`ws` → sets, revs). Personal (account) collecties form one list.
    Device-only ones (`loc`) stay device-only. A band switch **must not**
    turn the previous band's collecties into local copies (fixes §1.2.6).
  - Recording upload resume (`akkoord.rec.pending`), the IndexedDB
    `akkoord-rec` crash pieces: tag each with its band. Resuming continues in
    the band it started in, whatever tab is open.
  - Per-device view preferences (`akkoord.songs.view`, widths, `rec.*`, `re.*`)
    stay device-wide.
- **Leaving a band** clears its bucket, its drafts (after telling the person
  there are unsent ones), its Grepen cache and its queued drills.

### 6.2 The live channel
- **Option L1 (recommended): one stream per tab, for the tab's band plus the
  account.**
  - `GET /api/b/{ws}/live` subscribes to band topics of `ws` (as now: songs,
    sheets, planner, talk through `CanSeeConversation`, recordings through
    `liveAudience`, presence) and to the account's own topics: `notices` for
    any band, `settings`, `bands` (joined, left, removed, unread changed).
  - The hub's `liveConn` gets `account` next to `ws` and `member`.
    `publishTo(ws, …)` is unchanged, and `publishAccount(acct, …)` is new.
  - **Presence** is shown only in bands you have a tab open in. Being online
    in De Wolven tells Koperkapel nothing.
- **Option L2: one stream per device for all bands** (a SharedWorker or a
  leader tab). Fewer connections, but SharedWorker support is uneven (Safari
  iOS). It also makes presence dishonest and complicates the default-deny
  audience logic. Not worth it for a handful of bands.
- `hub.disconnect(member)` on removal or merge stays per member.
  `disconnect(account)` is used for logout, recovery and account linking.

## 7. Data and migration

**Migration number.** **0024_accounts.sql** (0023 is `0023_take_sessions.sql`).

### 7.1 0024_accounts (sketch)
```sql
CREATE TABLE accounts (
  id            INTEGER PRIMARY KEY,
  recovery_hash BLOB,
  created_at    INTEGER NOT NULL DEFAULT (unixepoch())
);
CREATE UNIQUE INDEX accounts_recovery ON accounts(recovery_hash) WHERE recovery_hash IS NOT NULL;

-- Every existing member becomes its own account, with the same id (so
-- member_settings and avatars can be moved by id, and nothing is lost).
INSERT INTO accounts(id, recovery_hash, created_at) SELECT id, recovery_hash, created_at FROM members;
ALTER TABLE members ADD COLUMN account_id INTEGER REFERENCES accounts(id) ON DELETE CASCADE;
UPDATE members SET account_id = id;
CREATE UNIQUE INDEX member_account_band ON members(account_id, workspace_id) WHERE removed_at IS NULL;
-- members.recovery_hash is left unused (dropped in a later migration once deployed).

-- sessions: rebuilt so they belong to the account; last_ws remembers the
-- band a bare /api request means.
--   sessions(token_hash, account_id, last_ws, ref, device, seen, created_at,
--            last_seen_at, draft_hash, draft_until, merge_hash, merge_into, merge_until)
--   filled from the old rows via members.account_id / members.workspace_id.

-- Device pairing links bind to the account (invites.member_id → invites.account_id).
-- Settings: member_settings → account_settings (same ids). The per-band
-- instrument override goes in members.settings_json (small, optional).
-- Avatars: member_avatars → account_avatars (same ids).
-- Personal collecties: voicing_sheets.owner_id stays a member id for the band
-- copy, plus owner_account_id for account-wide ones (or move them: §10 Q5).
ALTER TABLE workspaces ADD COLUMN slug TEXT;   -- backfilled in Go (invite.Slug + suffix), then unique index
-- (not built: slugs are fixed, see §4.2)
```
Because the ids are chosen to match, the migration is mechanical. Every
existing person ends up with exactly the access they have today: one account
with one band. Nobody is linked automatically, because the server cannot know
that two "Anna"s are one person, and guessing would be a privacy failure.

### 7.2 People who are already duplicated (one human, two bands, two accounts)
- **Accounts koppelen** (Ik → Account) needs proof of control of both
  accounts:
  1. On the device signed in as account Y (e.g. Anna@Koperkapel), choose
     *Ik heb ook een account in een andere band*. This makes a link request,
     shown as a four-digit check like pairing. The ticket stays in the tab.
  2. The other account X approves it **on any device signed in as X** (a
     notice plus Ik → Account), comparing the four digits. **Or** Anna types
     X's **recovery phrase** in step 1. The phrase is consumed, as in
     `Recover`, and she is asked to make a new phrase for the joined account.
  3. In one transaction, X's members get `account_id = Y`. X's sessions move
     to Y (they were the same person's devices, and she just proved control).
     X's recovery hash is dropped, and Y's phrase is kept. Settings: Y's
     document wins, and X's keys fill only the gaps. Avatar: Y's, or X's when Y
     has none. **Everything else of X moves to Y too** (`foldAccountTx`,
     internal/store/accountfold.go): every row with a foreign key on
     `accounts`, found from the schema, so a table added later moves without
     code changes. The Muzikantkaart and its own recordings (files keyed by
     the recording id, untouched), releases, prikbord posts, 1-on-1s, the
     e-mail address, Spotify, the invallerlijst, follows and settings. Where
     both hold one of a kind: Y's card stays and takes X's text where Y's is
     empty; a confirmed address wins over an unconfirmed one, otherwise Y's;
     Y's Spotify link stays and X's tokens go (X's moves when Y has none); two
     1-on-1s with the same person become one conversation with both
     histories; duplicate marks keep one; rows that would name the person
     twice go; rights (beheerder, bemiddelaar) carry over and the longer
     freeze stays. Content tables must then hold nothing of X, or the link is
     refused and rolled back. Then X, now empty, is deleted, and Y gets the
     security notice `accounts_linked` (live, and by mail to a confirmed
     address).
  4. **If X and Y both have a member in the same band**, the band now holds
     two members for one account, which the unique index forbids. The flow
     first asks to **merge those two members** with the existing
     `MergeMember` logic (moved into the same transaction, without a second
     proof, since control of both was just proven), or to cancel.
- `MergeMember` (two members, one band) stays for the old case of "the same
  person joined my band twice". The entry point moves from the Band page to Ik
  → Account, next to *Accounts koppelen*. It merges the two seats only:
  a band never moves an account (band leader, 20 Dec 2026). The merged
  member's account stays its owner's, with its card, recordings, 1-on-1s
  and logins, also when it is left without a band. Folding a whole account
  needs the person's own proof (step 2) or the admin path below.
- **Admin path** for a broken case: `akkoord link-accounts -data … -into Y
  -from X`, which prints what it would move and needs `-yes`. Never exposed
  over HTTP. It folds the same way, writes `link_accounts` to the admin log
  (actor CLI) and leaves the `accounts_linked` notice on Y.

### 7.3 Joining a band while signed in (new flow)
- **`POST /api/join` with a valid session cookie**, for an invite of a band
  the account is not in: insert a `members` row with `account_id` set and
  **keep the cookie**. No new session.
- **With approval required**, the `join_requests` row stores the requesting
  `account_id`. `Claim` then adds the member to *that* account. A different or
  absent cookie at claim time gets a 404, the same as an unknown ticket.
- **Signed out**: as today, which creates a new account, member and session.
- **The warning moves.** Today `NameTaken` warns when a name already exists in
  the band. With accounts, that check shows only for signed-out joins. A
  signed-in person is never mistaken for a duplicate of themselves.

## 8. Security

- **CSRF.** Unchanged: `X-Akkoord: 1` on every non-GET `/api/` request,
  `SameSite=Lax` cookie, no CORS. The band prefix is not a credential.
- **Session scoping.**
  - A session names an account, and every band-scoped request re-checks
    membership: `account_id`, `workspace_id`, `removed_at IS NULL`.
  - The resolved `store.Member` is what handlers see, as now. They keep
    scoping by `member(r).Workspace.ID`, so no handler needs to learn about
    accounts.
  - Removed members (`removed_at`) lose that band at once (the next request
    gets 404 and the live stream is dropped). The account stays.
- **No cross-band id guessing.**
  - Ids are global integers. Every lookup stays `… AND workspace_id = ?` with
    the *request's* band. Object-to-band resolution (`/api/bands/resolve`)
    joins on the account's memberships and answers 404 for foreign and
    missing ids alike.
  - A Go test should, for every band-scoped route, request an object of band
    A through band B's prefix and expect 404. It should also check that every
    route in the mux is classified as band or account.
- **No account ids in band APIs.** `/api/members`, conversation people lists,
  cards and presence carry member ids only. A space shows a person once per
  band they are in, under that band, so neither band learns the link through
  the API.
- **Shared devices.** A rehearsal-room tablet signed in by a member who is
  also in another band would see both bands. Pairing can be limited to bands
  (§10 Q6, `sessions.bands` scope). *Mijn apparaten* shows which bands each
  device can open.
- **Recovery.** One phrase now opens every band of the person, which raises
  its value. The copy text says so. `Recover` keeps its semantics (consume,
  revoke all sessions of the account, one new session).
- **Rate limits.** Join, claim, recover and link stay behind the public limits
  (`attempts`).
- **Notices and the inbox.** Visibility is re-checked per member when read.
  The aggregation is a union over the account's own members, never "all
  notices mentioning this name".
- **Person blocks across bands** (DESIGN §10.5). A person block
  is stored against the blocked *account*, chosen through one member
  ("Naam · Band"), so it covers all that person's bands; the blocker only
  ever sees the name they blocked and never learns the other bands.
  Everyone is 16 or older (DESIGN §10.5a), so no rule depends on age.
  Probation (14 days) is per account,
  so joining a second band does not reset or skip it.

## 9. Overleg interplay

- **Spaces between bands.** Being in both bands changes **no access**. A space
  is still band-to-band. Anna posts in a space **as the member of the band
  whose tab she is in** ("Anna · De Wolven"). The composer shows which.
  Mentions of either of her members reach her one inbox, deduplicated (§5.1).
- **Her own two bands.** Anna can create a space between De Wolven and
  Koperkapel alone: she makes the invite in one tab and accepts in the other.
  Both bands get the existing `space` notice, so nobody is surprised. Whether
  that needs a second member's OK is §10 Q10.
- **Directory.** Her own other bands are marked *Jij bent hier ook lid* (shown
  only to her). *Contact vragen* still goes through the band, as now.
- **Cards** stay "only items of your own band": the band of the tab. Sharing
  a De Wolven song *into Koperkapel* goes through a space (scat), never as a
  band card.
- **Aanhang** in one band and lid in another is simply two members with
  different tiers. `MemberTier` stays per member.

## 10. Open choices (for the band leader)

Twelve choices (Q1–Q12: identity, URLs, picture, settings, personal
collecties, pairing, clashes, copying songs, new bands, spaces between your
own bands, the switcher, duplicate accounts) were decided on 15 Dec 2026; the
answers are in §12.

## 11. Build order (after the choices)
1. **Accounts and band-per-request:**
   - migration 0024: accounts, `members.account_id`, sessions → account,
     slugs;
   - `auth` resolves `(account, /api/b/{ws})`;
   - bare `/api` means the last or only band;
   - the classification test from §8.

   Join while signed in (§7.3). Nothing in the UI changes yet for one-band
   accounts.
2. **Client:**
   - the `bp()` URL helper;
   - `/b/{slug}/…` routing with bare-path redirects;
   - the band chip and menu;
   - per-band cache buckets, drafts, practice queue and Grepen state (§6.1);
   - the live stream per tab with account topics.

   e2e: two bands in one browser, two tabs in different bands, leave a band
   (its cache gone), offline per band.
3. **Personal things across bands**: account settings, avatar, personal
   collecties, tempo memory (per the answers to Q3–Q5).
4. **Inbox and agenda across bands**: aggregated notices, chip unread, clash
   hints (Q7).
5. **Accounts koppelen** (§7.2), and moving *Mijn accounts samenvoegen* into
   Ik → Account.

## 12. Decisions (15 Dec 2026)

| Question | Decision |
|---|---|
| Q1 Identity | One account, a member per band |
| Q2 URLs | `/b/{slug}/…`; old paths redirect |
| Q3 Picture | One picture for all bands |
| Q4 Settings | Follow the account; **instrument per band** |
| Q5 Personal collecties | Yours in every band; *Deel met de band* puts a **copy** in that band |
| Q6 Pairing | Always **all** bands (no per-band device scope) |
| Q7 Availability/clashes | **Not decided**: journeys and models in §13 |
| Q8 Songs between bands | **Yes, as a social feature** (§14) |
| Q9 New band | *Nieuwe band beginnen* in the band menu, for anyone signed in |
| Q10 Space between your own bands | Allowed, both bands notified |
| Q11 Switcher | Band chip in the top bar |
| Q12 Duplicates | Link yourself under Ik → Account, plus admin `akkoord link-accounts` |

## 13. Availability across bands: journeys (decided 16 Dec, built: §13.5)

Picking a date is different from setting availability. The planner today has
one primitive for both: `availability(member, day, part, answer kan|misschien|niet)`
per band, and `events(day, part, kind repetitie|optreden, start, place)` that any
member adds. There is no proposal step (a band "picking" a date is a member
looking at the grid and adding an event), no hold, and nothing that knows about
a person's other bands.

### 13.1 Concepts to keep apart
- **P: personal availability.** The person's own calendar facts, across bands:
  *on holiday 1–14 Aug*, *works Tuesday evenings*. Not about a band.
- **B: band availability answer.** What the band sees: *kan / misschien / kan
  niet* for a day part. Today's `availability` row. May be derived from P and
  from other bands' bookings, or typed by hand.
- **D: date proposal.** A band asking "which of these dates?" for a rehearsal
  or a gig request, collecting answers for those dates only, then **picking**
  one (which becomes an event).
- **H: hold / reservation.** A date is claimed before it is certain: *optie*
  (tentative, can be released, has a priority/expiry) vs *bevestigd*
  (confirmed gig). Holds are what clash across bands.
- **X: disclaiming without a reason.** Telling band B "kan niet" because of
  band A (or anything private) without B learning why.

### 13.2 Journeys
1. **Gig request on a pencilled date.** Sanne drums in De Wolven and
   Koperkapel. Koperkapel gets a gig request for Sat 14 March. De Wolven has a
   rehearsal *optie* that evening, not yet confirmed. Sanne should see "you
   have an optie with De Wolven"; Koperkapel should see "Sanne: misschien"
   (or "bezet, mogelijk vrij te maken"), never "De Wolven". If Koperkapel
   confirms, Sanne wants De Wolven's optie flagged to her so she can ask to
   move it. *Concepts: D (Koperkapel), H (both), X, B derived.*
2. **Holiday once for all bands.** Anna is away 1–14 August. She enters it once
   (Ik → Agenda: *Afwezig*), and every band's grid shows her as *kan niet* on
   those days, with the reason "afwezig" visible only if she chooses to share
   it. *Concepts: P → B, X optional.*
3. **Rehearsal dates without seeing the other band.** De Wolven proposes three
   rehearsal dates next month. Each member answers the three. Anna's answers
   prefill from P and her other bands' *confirmed* bookings (kan niet), she
   confirms or overrides; De Wolven sees only the answers. The band picks the
   date with full attendance and it becomes an event. *Concepts: D, B, P, X.*
4. **Optie vs confirmed gig.** Koperkapel puts an *optie* on 2 May for a
   festival (expires 1 April). It shows as a hatched block in Koperkapel's
   planner and as *optie* in members' personal agendas. When confirmed it
   becomes a gig; when it expires or is released it disappears from everyone's
   agenda and any derived *kan niet* in other bands is lifted (with a notice
   to the person). *Concepts: H, B derived.*
5. **Priority between bands.** Sanne treats Koperkapel gigs as more important
   than De Wolven rehearsals. A Koperkapel *optie* on a De Wolven rehearsal
   evening: whose wins? Only Sanne can decide; the app can at most show her
   the clash and let her mark one band *voorrang* (her setting, never shown to
   the bands). *Concepts: H, P (preference).*
6. **An invaller covers.** De Wolven's bassist can't make the 20 June gig.
   The band asks an invaller (member with tier invaller, also in other bands).
   The invaller sees only that date with the gig details, answers *kan*, and
   the gig shows "bas: Kees (invaller)". Kees' other bands see him as *kan
   niet* that evening if the gig is confirmed. *Concepts: D (one date, one
   person), H, B derived, X.*
7. **Releasing a date.** De Wolven cancels the 14 March rehearsal. Sanne's
   derived *kan niet* in Koperkapel is lifted; Koperkapel's open proposal for
   that date gets her updated answer, and she gets a notice "14 maart is weer
   vrij". She never has to remember to "un-block". *Concepts: H release, B
   derived.*
8. **Standing commitments.** Bram works every Tuesday evening. One rule (P,
   weekly) instead of 52 answers per band. *Concepts: P recurring → B.*
9. **Answer for one band only.** Anna is free on a Friday but does not want
   to rehearse with Koperkapel then (she wants that evening for De Wolven if
   they need it). She answers *kan niet* in Koperkapel only, no reason.
   *Concepts: B by hand, X.*
10. **Answering "who can come?"** without a member having
   to open every band: the grid in each band must stay complete even for
   members who never answer by hand, because their P and confirmed bookings
   elsewhere fill it. *Concepts: B derived.*

### 13.3 Models

**Model M1: derived answers (personal layer under band answers).**
- New `personal_busy(account, day, part | range | weekly, kind afwezig|bezet|optie, note)`
  plus every confirmed event (and, optionally, optie) of the person's other
  bands.
- A band's grid shows for each member: the hand-typed answer if there is one,
  else the derived one (*kan niet* or *misschien* for an optie), marked
  "automatisch". The reason is never sent to the band.
- Proposals and holds are separate later steps.
- Pros: holidays once, nothing to keep in sync, journeys 2, 7, 8, 10. Cons:
  no proposal step, holds only as event flags.

**Model M2: M1 plus proposals and holds (the full set).**
- Events get a `state`: `voorstel` (several candidate dates, members answer
  just those), `optie` (held, with expiry), `bevestigd`, `geschrapt`.
- A proposal collects B answers per candidate (prefilled from M1) and is
  *picked* into an optie or confirmed event.
- Holds (`optie`) of one band derive *misschien/bezet* for the person in other
  bands; confirmation upgrades it to *kan niet*; release removes it and
  notifies.
- Personal priority between bands (journey 5) is a hint only.
- Covers all journeys. Most work: new event states, proposal UI, the cross-band
  derivation in the planner query.

**Model M3: per-band only, plus a personal agenda (minimal).**
- No derivation. Each band keeps answering by hand. The person gets *Mijn
  agenda* across bands with clash marks and a one-click "markeer kan niet in
  Koperkapel" on a clashing day.
- Pros: nothing automatic, nothing to explain. Cons: holidays N times,
  releasing a date means remembering to undo answers (journeys 2, 7, 8, 10
  fail).

### 13.4 Choices

Q13–Q17 covered the availability model, what another band sees, whether an
*optie* blocks elsewhere, personal absences and the weight of rehearsals
versus gigs. The decisions are in §13.5.

### 13.5 Decisions (16 Dec) and what was built

Decisions of the band leader:
- Q13: **M2, built M1-first.** Events get states voorstel → optie → bevestigd (plus
  geschrapt). Answers in your other bands are filled in from your bookings, marked as
  automatic, always overridable; a released or cancelled date lifts them by itself.
- Q15: an optie elsewhere shows as **misschien**; a confirmed gig as **kan niet**.
- Q17: another band's **rehearsal** gives only **misschien**, a **gig** **kan niet**.
- Q16: **no separate absence entry.** Planning is opt-in for specific dates, so an explicit
  absence is not needed: answering per date is how you say you can't. No absence
  calendar (journeys 2 and 8 are answered by hand).
- Q14: **"Bezet bij <bandnaam>"**, linking to that band's page, from where *Kanaal
  aanvragen* is one click, because the app is social. Only the band name and the state are
  shared, never the event; an account-level fact, shown only to bands you are in.
  **Replaced on 20 Dec 2026** (band leader): by default another band sees only **bezet**
  (and optie), not where. Per band the musician may let their other bands see the band's
  name, with the link (Ik → Instellingen → Contact en blokkeren → *Bezet bij je andere bands*, off by
  default): a musician in two competing bands must be able to keep it quiet.

Built (migration `0026_event_states`; DESIGN §7.0.1, UX Agenda):
- **States.** `events.state`, the moves voorstel → optie | bevestigd | geschrapt, optie →
  bevestigd | voorstel (*vrijgeven*) | geschrapt, bevestigd → optie | geschrapt, geschrapt →
  voorstel (*terughalen*). `PUT /api/planner/events/{id}/state {state, rev}`. The plan form
  picks a state; the event card shows a chip and the moves. Dashed / hatched / solid / struck
  through. The change list names the moves (*voorgesteld, als optie, bevestigd, vrijgegeven,
  teruggehaald*). The .ics feed skips proposals, marks optie TENTATIVE and geschrapt CANCELLED.
- **Automatic answers**, derived when a planner loads (nothing stored): strongest booking in
  your other bands on that day part; a hand answer newer than the booking is an override and
  sticks until a stronger or newer booking (moving the event counts as new). Live pings to
  the linked bands on every event change.
- **What the other band sees** (since 20 Dec 2026): *misschien · automatisch · Bezet (optie)*;
  with the name shown (the musician's choice per band), as before:
  *misschien · automatisch · Bezet bij De Wolven (optie)* in
  *Wie kan er?*, the band name linking to `/scene/bands/{id}` (name, and the directory text
  when listed, why you see it, *Ruimte vragen*). The connection request is allowed to a
  band that shares a person, even when it is not in the directory.
- **Mijn agenda** (Ik): all bands, states, clashes (*botst met …*, never with a cancelled
  event) and what each booking does elsewhere.
- Not built (later steps of M2): grouping several candidate dates into one proposal and
  *picking* one, an optie expiry date, a notice "14 maart is weer vrij", personal priority
  between bands (journey 5), and the invaller journey (6, needs tiers).
- Tests: Go `TestEventStateMachine`, `TestAutoAnswersAcrossBands`; e2e `availability.mjs`.
- Social events (Dec 2026, DESIGN §7.0.2): a planner event can go beyond the band (aanhang, or the
  hub once bevestigd) with RSVPs and, as an open jam, signups per instrument. Going back to optie
  takes it off the hub at once; moving or cancelling it tells everyone with an answer.

## 14. Songs between bands (Q8: yes)

- **Kopie naar &lt;band&gt;** (song ⋯ menu, when you are in more than one band):
  pick one of your other bands; the server checks membership of both and
  creates an independent song there (current head text, its grips), with its
  own first revision by you. The copy records `origin_band` (name as it was)
  and `origin_at` for display only ("Gekopieerd uit De Wolven, 15 dec"); there
  is no live link, no id of the source, and later edits do not travel.
- **In a space**: a shared song card (scat as before for viewing) gets
  *Kopie nemen* for members of the other band(s) once the owning band allows it
  (the sharer ticks *mag gekopieerd worden* when sharing). Taking a copy
  creates the song in the taker's band, server side, with real lyrics only
  when the song is marked *eigen werk* (`songs.work`, read at the copy; leader's
  decision 23 Dec 2026). Any other song's copy carries its chords, grips and the
  space's own scat, never the words. The tick and *Kopie nemen* say which of the
  two it is (`with_lyrics` on the space item). The text never passes through the
  space view, and the space itself still shows only scat. Unsharing stops new
  copies; copies made stay.
- **Rights notice** shown once per account before the first copy: "Je bent zelf
  verantwoordelijk voor de rechten op tekst en muziek." (stored in the account
  settings document).
- Lyrics only ever reach authenticated members of the receiving band; public
  links and scat rules are unchanged.

## 15. Signing in on another device by code

Signing in on another device used to need a copied link. The need: a simple
sign-in where you type a code instead.

**Signed out, every page** (also `/` and deep links) shows one **Inloggen**
card with a single field, *Code*, in large type. It works out what was typed:

- a **device code** from a signed-in device (`K7QM-3XPA`): signed in at once,
  as that person, in all their bands (Q6);
- a **band invitation** (`wolven/kroket-42-disco-87`, or the full link): the
  usual join banner;
- any **pasted link** (`/i/…`, `/d/…`, `/s/…`).

Twelve words get a pointer to *Herstelcode gebruiken*, which stays behind its
own link.

**Codes.** Eight symbols from `23456789ABCDEFGHJKMNPQRSTWXYZ` (no 0/O, 1/I/L,
U/V), shown as `K7QM-3XPA`. Case, dashes and spaces do not matter
(`invite.Canon`, and `pairCode` in `login.ts` with the same rules).
29^8 ≈ 5·10^11 codes, about 38.9 bits. Each code is single use and short lived
(5 minutes for a device code, 10 for a pairing request). Failed lookups count
against the existing limiter: 15 per minute per IP (IPv6 per /64) and 300 per
minute for the whole server, after which every lookup from that IP gets 429
for the rest of the minute. At the server-wide cap an attacker gets at most
432 000 guesses a day; with ten live codes at any time, the chance of hitting
one in a day is under 1 in 100 000. Starting a pairing request counts as an
attempt too, and at most 500 requests can be open at once, so nobody can fill
the code space to make guesses land.

**Forward.** *Ik → Account → Op ander apparaat inloggen* shows the code (and
the link). There is no number to confirm any more: the code is only ever shown
to its owner, and it lasts 5 minutes and one use. A device code tells a
stranger nothing about whose it is (`GET /api/invites/{code}` hides the name
and the band).

**The other way round (TV style).** On the new device, *Koppel dit apparaat*
shows a code and a QR code of `/koppel/{code}` (`qr.ts`, an encoder
checked against qrencode output). On a signed-in device, either type it under
*Ik → Account → Apparaat koppelen*, or scan the QR (the page asks *Het apparaat
met code … inloggen als Anna? Alleen doen als het nu voor je ligt*). The
waiting device polls with a private ticket. The code can only approve, and the
ticket can only redeem. Once approved, nobody else can take the code over.
Tables: `pairings(code_hash, ticket_hash, label, account_id, expires_at)` in
migration 0024. API: `POST /api/pair`, `POST /api/pair/claim {ticket}` (202
while waiting), `POST /api/pair/approve {code}` (signed in).

## 16. What was built (Dec 2026)

**Data.** Migration `0024_accounts`:
- `accounts` (recovery phrase, link code). Each member became an account with
  the same id. `members.account_id`, with one active member per band per
  account. `members.instrument`.
- Sessions per account, with `last_ws` (the band a bare `/api` means).
- `account_settings` replaces `member_settings`.
- `voicing_sheets.owner_account`; `workspaces.slug` (fixed and unique).
- `songs.origin_band` and `origin_at`; `space_items.copyable`; `pairings`.

**Server.**
- `/api/b/{slug}/…` picks the person's member in that band. A band you are not
  in is a 404 with `{"band": false}` and `X-Akkoord-Band: gone`.
- `/b/{slug}/…` pages.
- Joining while signed in adds a member to the same account.
- Linking: `POST /api/account/link-code`, `POST /api/account/link {code |
  phrase}`, and `akkoord link-accounts -into M -from M [-yes]`.
- `GET/POST /api/bands`; `GET /api/bands/resolve?song|setlist|event`.
- `GET /api/me/agenda`; one bell over all bands.
- `POST /api/songs/{id}/copy {to}`; `PUT …/items/{item}/copyable`;
  `POST …/items/{item}/copy`.
- A space between two of your own bands notifies both.

**Client.**
- A band chip in the top bar, with a menu: your bands with unread counts,
  Alt+1…9, *Agenda van al je bands*, *Bij een andere band aansluiten* and
  *Nieuwe band beginnen*.
- Every tab is in the band of its URL. `fetch` and `history` add the band;
  in-app links get it on hover or focus, so a new tab or a copied link keeps it.
  Old URLs resolve to the band that has the object.
- Switching bands is a full page load.
- The service worker keeps master's rules (only after *Offline bewaren*, only
  the offline reader's endpoints, bound to the owner header) per band: each
  band has its own identity entry (`/api/b/{slug}/me` in `akkoord-data`) and
  its own bucket (`akkoord-data-member-{ws}.{member}`). Bare `/api/…` is never
  stored. The opt-in is remembered per band (`akkoord.offline.warm.{slug}.{owner}`).
  The older formats are dropped once (`/owner-format-v3`); a device that had
  opted in downloads again. A band that answers `gone` wipes its identity and
  bucket, its drafts and its collecties tab from the device, then moves to
  another band. Logging out wipes all of them.
- The owner header (`X-Akkoord-Owner: {ws}.{member}`, from the code-review
  fixes) is checked against the band in the URL; on account-wide paths (no
  band) any member of the session's account is accepted, since every tab of
  that person sends its own band's member.
- Remembering the band: a bare URL (the home-screen icon opens `/liedjes`) goes
  to the band this device used last (`akkoord.band`), also offline.
- Song drafts (`akkoord.songs.draft.{slug}.{owner}.{id}`), offline drill scores
  (per owner) and the Grepen collecties tab are kept per band.
- Settings are keyed by account, and the instrument is per band. Ik → Agenda
  (read only, clashes marked).
- Ik → Account → *Accounts koppelen*.
- Songs: *Kopie naar …*, with the rights notice shown once per account, and
  *Gekopieerd uit …* (display only).
- Space invitations: pick which of your bands accepts. In a space, the band
  that shared a song can tick *Mag gekopieerd worden*; the other bands get
  *Kopie nemen*.

**Tests.**
- Go: `TestJoinSecondBandSignedIn`, `TestNoCrossBandThroughPrefix` (every
  band route, through another band's prefix, is 404),
  `TestPersonalAcrossBandsAndNotices`, `TestLinkAccounts`,
  `TestSongCopyBetweenBands`, `TestPairingByCode`, `TestPairingCodeLimits`,
  `TestAccountsMigration` and `invite.TestPairCodes`.
- Node: `qr.test.ts`.
- e2e: `bands.mjs`.

**Not built.** Availability (§13).

## 17. Tiers across bands (built Dec 2026)

The tier is a column on the member (`members.tier`, DESIGN §10.2), so one
person can be lid in De Wolven, invaller in Koperkapel and aanhang somewhere
else. What follows from that:

- The band chip lists each band with its tier pill when it is not *lid*
  (`/api/bands` carries `tier`); a band where you still wait for approval
  shows *Wacht op goedkeuring*.
- Ik → Agenda (all my bands) lists, per band, what that tier may see: an
  aanhang membership contributes gigs only, never rehearsals.
- Copying a song to another band (§14) only offers bands where you are lid or
  invaller, and the source must be such a band too (aanhang has no songs).
- A device signed in by code (§15) enters every band with that band's tier.
- The live channel and service worker are per band: an aanhang tab never
  caches songs, and a tier change in one band does not touch the others.

**Availability** (§13.5): event states, automatic answers across bands, the
band page with *Ruimte vragen*, Mijn agenda with states and clashes.

- **Oud-lid** is per band too: someone who left De Wolven (DESIGN §10.2b)
  keeps their other bands untouched. The band chip shows the *Oud-lid* pill.
  That band opens on their Afscheid page.

## 18. Locked out: passkeys, passwords and band reclaim (built Dec 2026)

The questions: how someone who is locked out reclaims their band member and
their account, how to stop a malicious band from taking an account over, and
letting a signed-in person set a username and password or a passkey. The
design, rules and threat table are in DESIGN §6.3. What it means across bands:

- **Passkeys and a password belong to the account**, so signing in with either
  opens every band of the person, like a device code (§15). The Inloggen card
  keeps its Code field and gains *Inloggen met passkey* and a folded
  username/password form.
- **Band reclaim moves one member, never the account.** A band can only give
  back what it owns: the person's place in that band (`members.account_id` of
  that one member). Their other bands, personal collecties, settings, phrase,
  passkeys and password stay with the old account, which keeps working for
  the other bands. Someone locked out of three bands asks each band (each with
  its own two lids, code and wait), or gets the whole account back with the
  phrase, a passkey, the password or a device.
- **The other bands are the check.** During the 72-hour wait the lids of the
  old account's other bands are told (with the name they know, without
  naming the band that asks) and can stop it, as can the old account's own
  devices. That is what keeps two colluding lids of one band from quietly
  taking a person over: the people who know the person elsewhere get a vote.
- **Accounts koppelen** moves passkeys along and keeps the surviving account's
  password (or takes the other's when it had none).
- Tests: Go `TestPasskeys`, `TestPasswords`, `TestPasswordBackoff`,
  `TestReclaim`, `TestReclaimSmallBands`, `webauthn.TestChromeFixture`,
  `TestFakeAlgorithms`, `TestRefusals`, `TestCBORLimits`; Node
  `passkey.test.ts`; e2e `signin.mjs`.

## 19. Starting a band, requests, server admin (built Dec 2026)

There is no generic sign-up: everyone joins by invitation to an existing band.
That leaves bootstrapping open, so someone who wants to start a band without a
contact can fill in the basics and wait for an admin's approval. Rules and
threats are in DESIGN §6.4. The single entry is **Nieuwe band beginnen**.
`GET /api/me` reports `band_start` for the account. An approved membership
means `direct`, no membership means `request`, and a person with only pending
memberships sees no start action (`waiting`). Submission still checks all
operator restrictions. Existing status codes continue to work on `/aanvragen`.

The band menu and Alt+number keep the current list or usable tab in the new
band, including the Planner month and selected date. An object such as a
particular song, appointment or conversation belongs to its original context.
Switching from one, or from an unavailable page, opens Vandaag instead.
Links with an explicit destination still go there. Across bands:

- **Nieuwe band beginnen** (band menu) is open to every approved member of
  any band, at any tier, three times a week per account (the admin can change
  the number). Someone still waiting for approval cannot. The new band is the
  account's like any other (§16); the starter is its first lid.
- **Without any band** a person asks on `/aanvragen` (linked from the
  Inloggen card). After an admin approves, the start code on that page makes
  the band and signs them in; a signed-in person who uses it adds the band to
  their own account.
- **Allowlist mode** limits growth, not use: a band that is not allowed keeps
  working but cannot invite, approve joins or start new bands. Bands made from
  an approved request, or started by a member of an allowed band, are allowed.
- **Badges** are per band and set only by server admins (Beheer, Officieel,
  Geverifieerd, custom). They show wherever another band sees a band: the
  directory, the band page, spaces, *Bezet bij*. The Beheer band is reachable
  from every band as *Contact met beheer*.
- **Band state** is per band (active, plan loopt af, alleen-lezen with a
  reason). A read-only band changes nothing, but its members keep their
  other bands, their own settings and devices, and can still leave.
- **Admin is per account**, never per band: it shows in no band view, and
  a band never learns which of its members is an admin.

## 20. Band pages and the Muzikantkaart across bands (built Dec 2026)

DESIGN §6.6. What it means across bands:
- **The band page** is per band, like the directory entry. Another band sees its extras (bio, region, genres, links, shared gigs, pinned takes) only when the band is listed or shares a space with it, and not when either blocked the other.
- **The public page** names no member unless that member ticked *Mijn naam op de openbare pagina* in that band. Ticking it in one band says nothing about the person's other bands.
- **The Muzikantkaart** is per account (one person, one card), so it is the only place where one person's bands can appear together, and only the ones they tick (default none). It carries initials of a name the person types, never the account picture, so it does not link their band profiles by picture. A band the person leaves drops off the card by itself.
## 21. Band transitions: leaving, joining, resting, waking (built Dec 2026)

Line-ups change, and bands stop and come back. Rules in DESIGN §10.2b,
screens in UX §4q.

- **Leaving** is an Overdracht, not a removal. The leaver chooses what
  happens to the ink they drew in each song: keep it as the band's "Partij
  van …", give it to the band layer, or take it along. They become *oud-lid*
  of that band only and keep everything they have in other bands. Removing
  a member (the old way) still exists for mistakes.
- **Joining** gets a Leerlijst: the next gig's songs, with the
  predecessor's part. Ticks are private unless shared as a count.
- **Resting** is the whole band's decision (a majority of lids). It is
  read-only and gone from the bandgids, but everyone keeps reading, and the
  export carries everything out.
- **Waking** needs two people who were lid (or the one lid there was). They
  may be oud-lid by now: a reunion brings them back with their old tier.
- **Bandafspraken** are the band's agreed text on name, recordings, money
  and leaving. They are shown when someone leaves.
