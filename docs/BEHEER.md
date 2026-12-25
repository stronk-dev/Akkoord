# Beheer: the operator's guide and API

Use the lock in the header or visit `/beheer`. Only administrators see the lock. The server verifies admin status and a fresh sign-in before returning operator data. It returns 404 for other accounts. Operators can inspect resource counts, credentials **by type and count only**, and reported snapshots. Access to band content still requires the ordinary membership checks.

## Where to go

All commands in the last column follow `akkoord admin`. Run `akkoord admin help` on the host for flags. The wrapper is `deploy/admin.sh`.

| Operator task | Screen and deep link | CLI |
| --- | --- | --- |
| Claim administrator access | Ik → Account → Beheerder worden, or the first user's one-time offer | `claim` |
| Triage and handle incidents | [Overzicht](/beheer) opens with "Vraagt de server iets van mij?": counts and direct links to open requests, held invites, reports, problems and failed jobs, and one row per offline machine (by name), a missing or stale backup and each disk over 80%. The same conditions reach every admin as a notice (bell, and push or e-mail under *Serverpunten*), once per condition until resolved. A pause alert stays visible across admin screens. The current public notice links to its editor in Publiek. | `status` |
| Control admission | [Toelaten](/beheer?tab=toelaten) combines access mode, weekly limits and proof of work with the four pauses, pending decisions and a paged band allowlist. Each pause keeps its own message. | `access`, `set`, `pause`, `unpause` |
| Check resource use and help a band | [Bands](/beheer?tab=bands) replaces the old per-band server list. Select a band to see members, status, badges, access, limits, usage, plan, exceptions, invite review, placement, automatic Partijen selection and recent changes. Bookmark `/beheer?tab=bands&band=12` for band 12. | `bands`, `band` |
| Define tiers | [Plannen](/beheer?tab=plannen) shows the default plan first. The band count opens the filtered list. Edit limits, permissions and processing or add a new plan. | `plans`, `plan`, `plan-delete` |
| Host bands for others | [Plannen → Hosten voor andere bands](/beheer?tab=plannen&focus=admHosting): each band's usage for a month (members, storage, live hours, plan history) as CSV, and terms and a processing agreement filled from the server, in Dutch or English, as templates (not legal advice). | `usage` |
| Find an account | [Mensen → Accounts](/beheer?tab=mensen) lists names, bands, sign-in state, invitations, probation and freezes. Grant or revoke an admin, lift probation or unfreeze. The last admin remains. | `list`, `grant`, `revoke`, `trust` |
| Answer a prospective band | [Toelaten → Aanvragen](/beheer?tab=toelaten&view=aanvragen) includes previous decisions. Approval gives a start code on the applicant’s status page. | `requests`, `approve`, `reject` |
| Review a held link | [Toelaten → Uitnodigingen](/beheer?tab=toelaten&view=uitnodigingen) approves or deletes individual held invitations. The band page can release future invitations from review. | `invites`, `invite` |
| Review a report | [Moderatie → Meldingen](/beheer?tab=moderatie) shows the supplied snapshot, reason field and actions to hide, freeze, make read-only or dismiss. A report about a plein is labelled with it; when its moderators answer it, it is left out of the count. | `reports`, `report` |
| Handle a technical problem | [Bewaken → Problemen](/beheer?tab=bewaken&view=problemen) supports copy, resolve and reopen. Check for personal details before sharing an issue. A report with a request code has a button that finds the server's own line in **Logboek van de server** below (the last warnings and errors since the start); the full log is in `docker compose logs akkoord` or `journalctl -u akkoord`. An unclean stop of the server shows there and in Status en back-ups. | Web |
| Run a plein | [Moderatie → Pleinen](/beheer?tab=moderatie&view=pleinen) creates a plein, reviews proposals, edits title and description, controls audience and closes or reopens it. The Café card chooses its moderators (up to five; none: beheer moderates). | Web |
| Check moderation outcomes | [Moderatie → Geschiedenis](/beheer?tab=moderatie&view=geschiedenis) combines moderation decisions, plein actions and problem changes. | `modlog` for report actions |
| Check health | [Bewaken](/beheer?tab=bewaken) shows version, uptime, FFmpeg, disks and backup health. [Taken](/beheer?tab=bewaken&view=taken) lists running and completed work, waits and retries. | `status` |
| Assign duties | [Machines](/beheer?tab=machines) shows duties, placement, transfer health, pause, retirement and revocation. Each machine links to its filtered task list in Bewaken. | `machine` |
| Configure modules | [Inrichten](/beheer?tab=inrichten) groups Liedjes, [Spotify](/beheer?tab=inrichten&view=spotify) keys and member links, Partijen, push, e-mail and handover or shutdown. | `set push` |
| Publish server information | [Publiek](/beheer?tab=publiek) holds the shared notice, operator name and contact, support links and shutdown promise. Agenda and Covers uitbrengen control access to events and releases. [Luisteren](/beheer?tab=publiek&view=luisteren) enables a public directory and RSS feed of original releases from public pages. It starts off. [Beleid](/beheer?tab=publiek&view=beleid) edits or resets privacy, house rules and cookies. | `notice`, `set public_agenda`, `set public_discover` |
| Trace a change | [Logboek](/beheer?tab=logboek) includes access, bands, plans, moderation, server settings and the CLI. Click through from a band or account for its history. | `log` |

### First installation

1. Create a setup link with `akkoord invite -new-workspace NAME`. Join the band and claim admin under Ik → Account. If the first offer has passed, use `akkoord admin claim` on the host.
2. **Overzicht** opens with the attention list (above), then **Server inrichten**. First the **Basis** card: the public address (`-public-url`, and the one you opened Beheer at), HTTPS, the reverse proxy (`X-Forwarded-Proto`, `X-Real-IP` from the address in `AKKOORD_TRUSTED_PROXY`, and *Proxy testen*: one 16 MiB upload and a short event stream through the proxy), a name and contact, and a backup. Each missing item has its own step. When all five are on the card folds shut; it opens again by itself when one goes off. Then the **Uitbreidingen**, all optional: finding songs, chords, notifications, e-mail, recordings and storage, public pages. Each lists what is on, what is missing and what it needs (a key, disk space, a setting, a server program), with one action that opens the existing control. *Uit* is a plain fact; only *Deels* is marked. The Machines tab and the *Video en live* and *Sporen* views under Inrichten are always listed, also before machines, S3 or Frameworks are set up (SELFHOST.md, *Uitgebreid*). Every state is read from the live settings, status and your own request; nothing is ticked by hand. A building catalogue dataset shows its step and percentage; a failed one its cause in words. Below the cards, **Verbinding testen** tries every fixed host the server may contact once, only on request, and reports per host whether it is reachable or why not (DNS, blocked, TLS, an HTTP error); journeys whose hosts in use are unreachable then show it with a required *Verbinding* item. See [CATALOGUE.md](CATALOGUE.md#operator-controls).
3. Add a name and a way to contact the operator. For the backup, Basis's step opens the Back-up card in Bewaken: type the folder of a second disk, USB disk or NAS share mounted on the server and tap *Map gebruiken*. The server then copies the database, the keys, recordings and media there itself, sealed and incremental; the card shows the last good copy, the space, *Hersteltest* and how to restore, and turns red when the disk is not mounted, missing or full. Then keep the recovery sheet: print it (one A4 page) or save it as a file, keep it off the server and type its check code back on the card; only then does the backup count in Basis, and the sheet is never shown again. Operators with their own job connect it to `-backup-stamp` instead and update its file after successful backups of both the database and media; a missing configured stamp or one older than 36 hours needs attention.
4. Deezer needs no key or download and is on for a server that never saved a lookup choice; an explicit choice is kept. Spotify needs a Client ID and Secret. YouTube search is optional: pasted links work without a key. Catalogue datasets are proposed with the same disk check a refresh applies (`need` and `free` in `GET /api/admin/catalogue`) and never start until saved; one that does not fit links to the disk status and says how much to free. Optional processors can stay off. Review access mode and the **basis** plan.
5. **Updating.** Bewaken → *Status en back-ups* shows the running version and its note for the admins. On one box with Docker Compose, the update helper ([SELFHOST.md](../SELFHOST.md#updating-from-beheer-on-one-box)) lets the designated admin type a version there and tap *Ophalen*, read the notes of every version in between, and approve; it makes a backup first and puts the previous version back if the new one does not start healthy. It never looks for a new version by itself. The card is always there and says who decides about updates. While nobody does, any admin taps *Ik beslis over updates* (after confirming it is them) or asks another admin, who confirms from the bell; the one who decides hands it on the same way. Without the helper it shows *Updaten vanuit Beheer instellen*. With several hosts see [verified upgrades](../deploy/UPDATES.md).

## Plans and exceptions

A new band receives `basis`. Editing that plan changes the defaults for all current bands using it. To change one band, change its assigned plan or apply individual exceptions for Partijen, video, automatic alignment and live. **Alles volgens plan** clears the proposed exceptions. Save to apply. Server switches and the worker’s workspace scope still apply. The live exception lets that band go live through Frameworks once the server admin has connected a tenant in Video en live.

Plan limits cover member count, total storage, media storage and individual file size. Total storage includes recordings, generated parts and media. Zero imposes no extra plan limit. For media quota and file size the smaller positive server or plan limit applies. The 80% filter includes members, storage and media. Compare the configured allowance with the actual worker and disk status on Server.

**Partijen** has three modes. Automatic follows the existing all-recordings or takes-and-tracks selection, including its per-band override and effect preview. On request allows manual processing. Off prevents new work. Previously generated files retain normal access checks. Placement is independent from processing. Pairing workers, certificates and credentials remains a host operation. The browser only offers the configured placements and the existing revocation flow.

Plans and band capabilities carry separate revisions. The editor sends the visible base for an update or deletion. If another operator changed it, reload and compare before retrying. Assigning a plan and editing exceptions are separate actions.

## Lists and verification

Search, category, order, page, plan and supported band or account filters live in the query string. Lists show at most 50 entries per page. Bands, accounts, audit and combined moderation history are paged by the server. Other queues filter the authorized records in the browser. The previous tab links `algemeen`, `aanvragen`, `beheerders`, `meldingen`, `pleinen` and `beleid` resolve to their new destinations. Server links accept a focus target for an individual card.

The `admin` browser script uses a disposable database with 120 synthetic bands. It checks paging, back navigation, capability inheritance, pause visibility and incident destinations. Its outage counts are simulated in the browser so that disk and backup warnings can be exercised safely. Set `E2E_SHOTS` on the remote runner to capture the operator screens at 390, 1024 and 1440 pixels. The `about`, `datarights`, `pleinen`, `trust`, `jobs` and `journeys` scripts cover related flows.

## Operator API

Every `/api/admin` route requires an administrator and a fresh credential check. Other people receive 404. A stale administrator receives 403 with `reauth:true`. Mutations require the usual `X-Akkoord: 1` header. The CLI runs against the same SQLite database and records its changes as `CLI`. No billing, provider credentials or content access is added.

### Morning check

`GET /api/admin` retains the open request, report, problem and held-invite counts. These counts apply to the entire queue. `attention` contains the following fields.

| Field | Interpretation |
| --- | --- |
| `failed_jobs` | Failed jobs in the current processing scope. A deferred job outside that scope needs no intervention. |
| `offline_workers` | `parts` when machines with the duty `job:parts` exist but none has a current heartbeat; `storage` when the machine holding recordings is disconnected or unhealthy. |
| `stale_backup` | The backup folder cannot be written (not mounted, missing, another key's, full) or its last good copy is older than four intervals; a machine's backup likewise; a configured stamp is missing or more than 36 hours old. No backup at all belongs on the setup checklist. |
| `disks` | Labels `db`, `recordings` and `media` whose configured filesystem has less than 20% available. Several directories may share a filesystem. |

This check only reads counters, worker state, the backup timestamp and filesystem statistics. `GET /api/admin/health` provides details, including `total` and `free` in bytes on supported filesystems. It also walks the local folders for a usage breakdown. The overview's `ceilings` holds deployment settings and what this server can run.

### Find a band or person

Request `?page=1` on the following routes to get `{items, total, page}`. Pages have 50 rows. The last nonempty page is returned if a filter reduced the count. An empty list is page 1. Count and page use a single read snapshot. Searches use `q`. Invalid filters or sorts return 400. Legacy requests without `page` retain their previous list shape.

| GET route | `category` choices | `sort` choices | Other filters |
| --- | --- | --- | --- |
| `/api/admin/bands` | active, grace, readonly, allowed, blocked, usage, parts, video | name, activity, size, newest | `plan` |
| `/api/admin/accounts` | admin, member, probation, frozen | name, activity, newest | `band` id |
| `/api/admin/log` | access, bands, plans, moderation, server, cli | newest, oldest | `band` and `account` ids |
| `/api/admin/moderation` | reports, problems, pleinen | newest, oldest | Always paged |

- `usage` matches at least 80% of a positive members, shared storage or media limit. `blocked` means outside the allowlist. It has no effect while access is open.
- Account summaries include `has_password`, a passkey count, the last session activity when known and existing trust information. No hashes, session secrets, key material or credentials are returned.
- Audit filters include actions by the account and actions targeting it. Band filters also cover placement, Partijen policy and reports that identify a band. The CLI filter selects that actor across categories. Negative row IDs identify actions from the moderation log.
- The moderation timeline combines moderation decisions, problem status changes and plein moderation. Its timestamps are Unix seconds. Identify a row by `(category, id)`. Existing report and plein snapshot permissions apply. It never follows a report back into a conversation.

`GET /api/admin/bands/{id}` includes the effective automatic selection in `parts_policy` and currently available Partijen processors in `parts_processors` (machine ID and name). A machine can process this band only if its effective plan and exceptions allow it. The response also returns `band`, active `members` with member and account IDs, names and tiers, and the server ceilings `max_recording_mb`, `max_media_mb` and `media_quota_mb`. The band row splits `storage` into `recordings`, `media` and `parts_bytes`, all in bytes. Media counts the larger of reserved size and stored bytes for each upload. The admin reads aggregates, never file names or private recording details. Placement and automatic selection retain their existing audited endpoints and concurrency checks.

### Set a plan or exception

A plan is a full snapshot. `PUT /api/admin/plans/{key}` takes the following fields. Pass the observed `rev` for edits and 0 for creation. A stale write returns 409. Refresh before deciding whether to repeat it. For deletion send `DELETE /api/admin/plans/{key}?rev=N`. The default `basis` and plans in use cannot be removed.

```json
{
  "rev": 0,
  "label": "Klein",
  "max_members": 6,
  "storage_mb": 8192,
  "media_mb": 2048,
  "max_file_mb": 1024,
  "may_invite": true,
  "may_public": false,
  "parts": "request",
  "video": false,
  "alignment": true,
  "live": false
}
```

`PUT /api/admin/bands/{id}` can change `plan` and `overrides` together. Send the **band** row's `rev`. The overrides object replaces the previous exceptions, so include every exception to keep. Missing fields inherit the plan. To remove all exceptions use `{"rev":7,"overrides":{}}` with the current band revision. A stale exception save returns 409. Permissions, storage placement and other band settings remain separately editable.

The effective setting is the plan with the band's overrides applied. Deployment settings remain the ceiling. MB fields are binary megabytes. Zero leaves the corresponding limit unset. For an upload the smaller positive server and plan file limits apply. The media quota also uses the smaller positive limit. This changes installations where a plan previously exceeded `-media-band-quota`. Existing files are retained. The plan's storage limit continues to cover recording originals, media and installed Partijen together.

| Capability | Behaviour |
| --- | --- |
| `parts: "auto"` | Apply the existing server or per-band `all` or `takes` selection. |
| `parts: "request"` | Only audio explicitly requested by an eligible uploader or helper enters the separator. A replacement audio generation needs a new request. |
| `parts: "off"` | Reject new requests and prevent automatic work. Installed mixes remain playable under recording visibility rules. |
| `video` | Controls video upload and processing. The upload is checked again after detecting the file format. HEIC photo processing is independent. |
| `alignment` | Controls automatic performance suggestions. Manual cues and their history remain available. A disabled band keeps pending work until re-enabled. |
| `live` | Lets the band go live and stream through Frameworks (docs/LIVE.md) while the server admin has connected a Frameworks tenant in Video en live; the plan's live hours and gigabytes apply. Without a connected tenant the switch is hidden and nothing streams. A musician's own stream from the musician card follows the `basis` plan. Video en live lists the plans with live on and links each to its switch. |

Migration 0075 preserves existing processing behaviour by enabling video and alignment and setting Partijen to `auto` for existing plans. It preserves all existing `all` and `takes` overrides. Plan and band capability revisions are stored with their base in `capability_revisions`. A downgrade fences affected worker leases inside the transaction. Existing queued work keeps its identity and retry budget while disabled. A durable wake lets the running server reconcile a CLI change using its current worker scope and generation.

### Member feedback

- `GET /api/recordings/caps` includes `max_file` in bytes and `capabilities`. The Partijen status endpoint distinguishes `reason:"plan"` from a worker outage.
- `GET /api/media?night=…` includes `caps.video` and the effective `caps.max_file` in bytes. A file over the limit returns 413 and `max`. A disabled video upload or Partijen request returns 403 with `error:"plan"` and `capability`.
- `GET /api/songs/{song}/alignments` includes `automatic`. The reason is `plan` or `server` when automatic suggestions are disabled.

### Local operator commands

Read the revision and the current settings with `akkoord admin plans` and `akkoord admin bands`. Commands below use a sample band ID and revision. The CLI retains unmentioned fields on updates. Specify `-rev` to check an earlier observation. Use `inherit` for a single band exception that should follow its plan again.

```sh
akkoord admin plan -key klein -max-file-mb 1024 -parts request -video false -alignment true -public=false
akkoord admin band -id 7 -plan klein -parts auto -video true -rev 12
akkoord admin band -id 7 -video inherit
```
