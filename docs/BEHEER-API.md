# Beheer operator API

Every `/api/admin` route requires an administrator and a fresh credential check. Other people receive 404. A stale administrator receives 403 with `reauth:true`. Mutations require the usual `X-Akkoord: 1` header. The CLI runs against the same SQLite database and records its changes as `CLI`. No billing, provider credentials or content access is added.

## Morning check

`GET /api/admin` retains the open request, report, problem and held-invite counts. These counts apply to the entire queue. `attention` contains the following fields.

| Field | Interpretation |
| --- | --- |
| `failed_jobs` | Failed jobs in the current processing scope. A deferred job outside that scope needs no intervention. |
| `offline_workers` | Configured `parts` worker with no current heartbeat, or enabled `storage` worker disconnected or unhealthy. |
| `stale_backup` | A configured stamp is missing or more than 36 hours old. An unset stamp belongs on the setup checklist. |
| `disks` | Labels `db`, `recordings` and `media` whose configured filesystem has less than 20% available. Several directories may share a filesystem. |

This check only reads counters, worker state, the backup timestamp and filesystem statistics. `GET /api/admin/health` provides details, including `total` and `free` in bytes on supported filesystems. It also walks the local folders for a usage breakdown. The overview's `ceilings` holds deployment settings. `parts_workspace` zero means all workspaces. A positive value restricts the separator to that band.

## Find a band or person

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

`GET /api/admin/bands/{id}` returns `band`, active `members` with member and account IDs, names and tiers, and the server ceilings `max_recording_mb`, `max_media_mb` and `media_quota_mb`. The band row splits `storage` into `recordings`, `media` and `parts_bytes`, all in bytes. Media counts the larger of reserved size and stored bytes for each upload. The admin reads aggregates, never file names or private recording details. Placement and automatic selection retain their existing audited endpoints and concurrency checks.

## Set a plan or exception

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
| `live` | Records the operator's intent. The deployment ceiling stays off until a live provider exists. No stream or integration is started. |

Migration 0075 preserves existing processing behaviour by enabling video and alignment and setting Partijen to `auto` for existing plans. It preserves all existing `all` and `takes` overrides. Plan and band capability revisions are stored with their base in `capability_revisions`. A downgrade fences affected worker leases inside the transaction. Existing queued work keeps its identity and retry budget while disabled. A durable wake lets the running server reconcile a CLI change using its current worker scope and generation.

## Member feedback

- `GET /api/recordings/caps` includes `max_file` in bytes and `capabilities`. The Partijen status endpoint distinguishes `reason:"plan"` from a worker outage.
- `GET /api/media?night=…` includes `caps.video` and the effective `caps.max_file` in bytes. A file over the limit returns 413 and `max`. A disabled video upload or Partijen request returns 403 with `error:"plan"` and `capability`.
- `GET /api/songs/{song}/alignments` includes `automatic`. The reason is `plan` or `server` when automatic suggestions are disabled.

## Local operator commands

Read the revision and the current settings with `akkoord admin plans` and `akkoord admin bands`. Commands below use a sample band ID and revision. The CLI retains unmentioned fields on updates. Specify `-rev` to check an earlier observation. Use `inherit` for a single band exception that should follow its plan again.

```sh
akkoord admin plan -key klein -max-file-mb 1024 -parts request -video false -alignment true -public=false
akkoord admin band -id 7 -plan klein -parts auto -video true -rev 12
akkoord admin band -id 7 -video inherit
```
