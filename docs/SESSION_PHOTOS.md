# Session photos and videos

Status: **built.** Members add photos and videos to the night of a rehearsal
or gig. Model, API, storage and backups: DESIGN §9b. Screens: UX §4j. This
document records the decisions and the reasons behind them.

## 0. Unit: the night

A session in the band's mind is **the night**, not one uploader's publish
batch. Media hangs on the night `(day, part, event)`, the same key the
Opnames library uses for a session (`store.NightKey`). Every batch, take and
planner event of that night shows the same album. A night can have photos and
no recording. Deleting a planner event moves its items to the plain
`(day, part)` night.

## 1. User journeys (as built)

- **After a rehearsal.** A member opens the night (planner event, session
  page or `/opnames/album/{night}`) and adds photos and videos, or uses the
  *Foto/video* camera button that night. The capture time is read in the
  browser (EXIF `DateTimeOriginal` plus offset, MP4 `mvhd`, else the file
  time), so later uploads still sort correctly. Items land in the
  uploader's own **tray** ("nog niet gedeeld") until they choose *Delen met
  band*.
- **Same file twice.** A file with the same hash is stored once per band.
- **Bad connection.** Uploads use the recordings' chunked, resumable protocol
  (`client_key` per file, resume from the received offset), so large videos
  pass the CDN's request-size limit and a retry never creates a duplicate.
- **Cover.** A lid can pick a night's cover. Otherwise it is the first
  landscape photo by capture time, else the first shared item; a night without
  media keeps the generated cover.
- **Aanhang.** A lid switches *Ook voor aanhang* for a whole night. Aanhang
  then sees that night's shared items, never a count of the rest.
- **On the waveform.** A photo taken during a recording shows as a mark on the
  recording and on takes cut from it, at the matching time. The recording's
  uploader can nudge the clock in the editor when the device start was a
  guess. A photo in a cut-out stretch has no mark on the take.
- **Removing.** The uploader deletes their own items; any lid can delete any
  shared item.

## 3. Privacy

- **One rule.** `server.mayViewMedia` decides every read: the uploader always;
  others only once shared, ready and without a warning; lids and invallers
  all shared items of their band; aanhang only items of nights marked for
  them. Not visible means 404. Live events use the same rule (default deny).
- **Band-only, except photos a lid puts on the public band page.** No media in
  share links, scat views, the `.ics` feed or spaces. A lid may put up to 12
  shared, clean photos of a night on the public band page (DESIGN §6.6
  *Photos of the night*): only after ticking that the people recognisable in
  them agree and that no readable song text is in view, never during
  probation. Every band member, invaller and the uploader can take one down
  at once; whoever took it down alone can put it back. A person without an
  account can only ask: a consent link before publishing, or *Sta jij
  hierop?* afterwards, which notifies the band with the photo; a lid decides
  and nothing goes offline by itself. Only the re-encoded display and
  thumbnail copies are served, never the original. A night stays public
  until a member takes it down. Videos are never public through this path.
- **Location removed, pixels kept.** Metadata (GPS, camera serial, owner,
  embedded thumbnails, motion-photo trailers) is stripped on the server
  without re-encoding (§4.1, §8.2). A file whose metadata cannot be parsed
  gets a warning, stays in the tray and can never be shared.
- **No face detection or person tags.** They would need a model or an
  external service and do not settle consent.

## 4. Processing without external services

### 4.1 Images in pure Go

Photos are handled with the standard library plus `golang.org/x/image`
(WebP decode, scaling), no cgo (`internal/server/mediaimg.go`):

- The **original is kept** with metadata removed by rewriting the container.
  JPEG: every APPn and COM segment goes except ICC and Adobe colour data, and
  anything after end-of-image; a minimal Exif with only the orientation is
  written back. The compressed image data is copied byte for byte. PNG and
  WebP: metadata chunks are dropped.
- A **display copy** (long edge 2048 px) and a **thumbnail** (480 px) are
  made as JPEG.
- Decompression bombs: the header size is checked first; over 64 megapixels
  is refused.
- HEIC: converted in the browser where it can decode it (Safari), else by
  server ffmpeg, else refused with a clear message.

## 8. Storage

Decision: media lives on disk under Akkoord's control, in a directory the
admin chooses (`-media`, default `media/` next to the database), which can be
a large disk or a NAS mount. Keep the original, stream a good 1080p copy.
No photo service (Immich, Google Photos) is used as a store: playback must
not depend on another service (rule 5), and per-member visibility must stay
inside Akkoord.

### 8.1 How big is video

Approximate sizes (MB per minute = Mbit/s × 7.5):

| Source or output | ≈ Mbit/s | ≈ MB per minute | 1-hour gig |
|---|---|---|---|
| Phone 1080p30 HEVC original | 8 | 60 | 3.6 GB |
| Phone 4K30 HEVC original | 22 | 170 | 10 GB |
| Phone 4K60 HEVC original | 53 | 400 | 24 GB |
| Android 4K30 H.264 original | 40–50 | 300–375 | 18–22 GB |
| 1080p H.264 CRF 21 playback copy | 6–10 | 45–75 | 2.7–4.5 GB |

A busy band (four nights a month, a few 4K clips each, plus photos) uses
roughly **20 GB a month, ~250 GB a year** with originals and playback copies
together. These are estimates, not measurements on band footage.

### 8.2 Local storage and derived files

- **Original:** kept with metadata blanked. MP4/MOV: pure Go first
  (`udta`, `meta`, `uuid`, XMP, location boxes renamed to `free` and zeroed,
  same size), then with ffmpeg a stream-copy remux with `-map_metadata -1`
  and `+faststart`.
- **With ffmpeg** (job queue, steps `mprep` then `mstream`): poster,
  thumbnail, ffprobe, and a 1080p H.264 CRF 21 `+faststart` playback copy,
  HDR tone-mapped to SDR, unless the original already plays in browsers.
  In both cases the job can also produce a progressive copy with a short
  edge of at most 480 pixels (H.264 CRF 26, 1100 kb/s video cap, AAC 96 kb/s).
  The player prefers this on slow connections or with *Zuinig afspelen*.
  A 4K to 1080p x264 encode runs at roughly real time on a 4-core server.
- **Without ffmpeg:** photos work fully; MP4/MOV play as uploaded with a
  poster made in the browser; WebM is refused.
- **Playback:** progressive MP4 with HTTP Range. No HLS.
- **Files:** `<id>.part` while uploading, `<id>.o.<ext>` original, `.d.jpg`,
  `.t.jpg`, `.p.jpg`, `.s.mp4`. Only originals need a backup; derived files
  are made again at startup when missing.

### 8.3 Cloudflare and video

Cloudflare's terms let it restrict non-Enterprise zones that mainly serve
video through the CDN; its stated remedy is to serve such content from an
unproxied host. Media is `Cache-Control: private`, so the CDN never caches
it. Decision: serve through the normal address by default, with an opt-in
separate media origin, `-media-url https://…`, that serves files with
HMAC-signed six-hour links (`/m/{ws}/{id}/{v}?e=&t=`, key in
`DIR/.urlkey`). Such a host bypasses the CDN and exposes the server's IP.

### 8.6 Other backends

Originals follow the recording placement (DESIGN §9b, *Placement*): the
same S3 bucket or the machine holding `class:recordings`, and the same
policy per server and band. Only an original whose location was removed
(`state = ready`, `warn = ''`) is copied; one that still may carry it stays
in the local media folder. Derived files and uploads in progress always stay
local (`internal/server/mediaplace.go`, migration `0109_media_copies.sql`).

### 8.8 Decision

1. Local storage by default in `-media`; use large disks by mounting them
   there.
2. Keep the original (metadata removed) plus the 1080p playback copy and
   posters; *Origineel downloaden* gives the original.
3. Admin-set limits: `-media-max-file` (MB per file, default 4096, about
   24 minutes of 4K30) and `-media-band-quota` (GB per band, default 500;
   lids are warned from 80%). `0` means no limit. Free disk space is checked
   before accepting an upload and before a render. No separate length cap.
4. Backends sit behind one interface, chosen by the server admin, never by a
   member.

## 9. Implementation

- **Server:** `internal/server/media.go` (routes, `mayViewMedia`, live
  audience, marks and clocks, jobs), `mediaimg.go`, `mediavideo.go`,
  `mediastore.go` (storage, limits, signed URLs); `internal/store/media.go`;
  migration `0030_media.sql` (`media`, `media_nights`, `recording_clocks`).
- **Frontend:** `web/src/app/media.ts` (album, tray, uploads, lightbox,
  library chip, waveform marks, editor clock card), `mediapure.ts` (night
  keys, capture time, zoom and swipe math).
- **Tiers:** aanhang read routes are in `tiers.go` (`aanhangRoutes`);
  uploading, sharing, deleting and night settings are 403 for aanhang.
- **Backups:** rsync the media folder like recordings, excluding `*.part`;
  keep `.urlkey` if `-media-url` is used. Litestream does not cover it. With
  remote-only placement, back up the bucket or machine as well.
- **Tests:** Go tests in `internal/server/media_test.go` (metadata strip,
  resume and dedupe, limits and quota, privacy and tiers, timeline marks,
  signed URLs, video job when ffmpeg is present), `mediapure.test.ts`, and the
  browser suite `test/e2e/photos.mjs`.
- **Not verified on real devices:** iPhone HEIC and HDR video, Android motion
  photos and multi-GB clips were tested with generated files only.
- **Not built:** face blurring, albums across nights, a per-member quota,
  an Immich backend for media.
