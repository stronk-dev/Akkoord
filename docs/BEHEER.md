# Beheer

Use the lock in the header or visit `/beheer`. Only administrators see the lock. The server verifies admin status and a fresh sign-in before returning operator data. It returns 404 for other accounts. Operators can inspect resource counts, credentials **by type and count only**, and reported snapshots. Access to band content still requires the ordinary membership checks.

## Where to go

All commands in the last column follow `akkoord admin`. Run `akkoord admin help` on the host for flags. The wrapper is `deploy/admin.sh`.

| Operator task | Screen and deep link | CLI |
| --- | --- | --- |
| Claim administrator access | Ik → Account → Beheerder worden, or the first user's one-time offer | `claim` |
| Triage and handle incidents | [Overzicht](/beheer) has counts and direct links to open requests, held invites, reports, problems, failed jobs, offline workers, stale backups and disk warnings. Pause invites, joining, starting bands or requesting a band. The red strip stays visible on all admin screens. Put up or remove the public notice here. | `status`, `pause`, `unpause`, `notice` |
| Check resource use and help a band | [Bands](/beheer?tab=bands) replaces the old per-band server list. Select a band to see members, status, badges, access, limits, usage, plan, exceptions, invite review, placement, automatic Partijen selection and recent changes. Bookmark `/beheer?tab=bands&band=12` for band 12. | `bands`, `band` |
| Define tiers | [Plannen](/beheer?tab=plannen) shows the default plan first. The band count opens the filtered list. Edit limits, permissions and processing or add a new plan. | `plans`, `plan`, `plan-delete` |
| Find an account | [Mensen → Accounts](/beheer?tab=mensen) lists names, bands, sign-in state, invitations, probation and freezes. Grant or revoke an admin, lift probation or unfreeze. The last admin remains. | `list`, `grant`, `revoke`, `trust` |
| Answer a prospective band | [Mensen → Bandaanvragen](/beheer?tab=mensen&view=aanvragen) includes previous decisions. Approval gives a start code on the applicant’s status page. | `requests`, `approve`, `reject` |
| Review a held link | [Mensen → Uitnodigingen](/beheer?tab=mensen&view=uitnodigingen) approves or deletes individual held invitations. The band page can release future invitations from review. | `invites`, `invite` |
| Review a report | [Moderatie → Meldingen](/beheer?tab=moderatie) shows the supplied snapshot, reason field and actions to hide, freeze, make read-only or dismiss. | `reports`, `report` |
| Handle a technical problem | [Moderatie → Problemen](/beheer?tab=moderatie&view=problemen) supports copy, resolve and reopen. Check for personal details before sharing an issue. | Web |
| Run a plein | [Moderatie → Pleinen](/beheer?tab=moderatie&view=pleinen) creates a plein, reviews proposals, edits title and description, controls audience and closes or reopens it. | Web |
| Check moderation outcomes | [Moderatie → Geschiedenis](/beheer?tab=moderatie&view=geschiedenis) combines moderation decisions, plein actions and problem changes. | `modlog` for report actions |
| Operate the server | [Server](/beheer?tab=server) shows version, uptime, FFmpeg, disks, backup, Partijen device load and queue, placement, worker status and revocation, transfer health, automatic selection and job retries. Configure access mode, weekly band limit, proof of work, Web Push and the public agenda. | `status`, `access`, `set`, `set push`, `set public_agenda` |
| Publish server information | [Publiek](/beheer?tab=publiek) holds the shared notice, operator name and contact, support links and shutdown promise. [Beleid](/beheer?tab=publiek&view=beleid) edits or resets privacy, house rules and cookies. | `notice` for the shared notice |
| Trace a change | [Logboek](/beheer?tab=logboek) includes access, bands, plans, moderation, server settings and the CLI. Click through from a band or account for its history. | `log` |

### First installation

1. Create a setup link with `akkoord invite -new-workspace NAME`. Join the band and claim admin under Ik → Account. If the first offer has passed, use `akkoord admin claim` on the host.
2. **Overzicht** opens with **Server inrichten**: one card per journey (finding songs, chords, notifications, recordings and storage, public pages, processing and Partijen). Each card lists what is on, what is missing and what that needs (a key, disk space, a setting, a server program or a worker), with one action that opens the existing control. Optional extras (Spotify, YouTube search, catalogue datasets, Web Push, the public agenda, a storage worker) say what they add and never make a card partial. Every state is read from the live settings and status; nothing is ticked by hand. A building catalogue dataset shows its step and percentage; a failed one its cause in words. Below the cards, **Verbinding testen** tries every fixed host the server may contact once, only on request, and reports per host whether it is reachable or why not (DNS, blocked, TLS, an HTTP error); journeys whose hosts in use are unreachable then show it with a required *Verbinding* item. See [CATALOGUE.md](CATALOGUE.md#operator-controls).
3. Add a name and a way to contact the operator. Connect the backup job to `-backup-stamp` and update its file after successful backups of both the database and media. A missing configured stamp or one older than 36 hours needs attention.
4. Deezer needs no key or download and is on for a server that never saved a lookup choice; an explicit choice is kept. Spotify needs a Client ID and Secret. YouTube search is optional: pasted links work without a key. Catalogue datasets are proposed with the same disk check a refresh applies (`need` and `free` in `GET /api/admin/catalogue`) and never start until saved; one that does not fit links to the disk status and says how much to free. Optional processors can stay off. Review access mode and the **basis** plan.

## Plans and exceptions

A new band receives `basis`. Editing that plan changes the defaults for all current bands using it. To change one band, change its assigned plan or apply individual exceptions for Partijen, video, automatic alignment and live. **Alles volgens plan** clears the proposed exceptions. Save to apply. Server switches and the worker’s workspace scope still apply. The live setting reserves the choice for Frameworks and does not start a live service.

Plan limits cover member count, total storage, media storage and individual file size. Total storage includes recordings, generated parts and media. Zero imposes no extra plan limit. For media quota and file size the smaller positive server or plan limit applies. The 80% filter includes members, storage and media. Compare the configured allowance with the actual worker and disk status on Server.

**Partijen** has three modes. Automatic follows the existing all-recordings or takes-and-tracks selection, including its per-band override and effect preview. On request allows manual processing. Off prevents new work. Previously generated files retain normal access checks. Placement is independent from processing. Pairing workers, certificates and credentials remains a host operation. The browser only offers the configured placements and the existing revocation flow.

Plans and band capabilities carry separate revisions. The editor sends the visible base for an update or deletion. If another operator changed it, reload and compare before retrying. Assigning a plan and editing exceptions are separate actions.

## Lists and verification

Search, category, order, page, plan and supported band or account filters live in the query string. Lists show at most 50 entries per page. Bands, accounts, audit and combined moderation history are paged by the server. Other queues filter the authorized records in the browser. The previous tab links `algemeen`, `aanvragen`, `beheerders`, `meldingen`, `pleinen` and `beleid` resolve to their new destinations. Server links accept a focus target for an individual card.

The `admin` browser script uses a disposable database with 120 synthetic bands. It checks paging, back navigation, capability inheritance, pause visibility and incident destinations. Its outage counts are simulated in the browser so that disk and backup warnings can be exercised safely. Set `E2E_SHOTS` on the remote runner to capture the operator screens at 390, 1024 and 1440 pixels. The `about`, `datarights`, `pleinen`, `trust`, `jobs` and `journeys` scripts cover related flows.
