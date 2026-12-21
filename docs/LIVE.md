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
  publish a personal scene evening. An open jam or rehearsal requires
  `notice: true` at start. The audience can narrow the date's settings.
  At home, the default is `hub`. Other options are `followers`, `band`
  with the ID of a band the musician plays in, or `public`.
- `public` requires permission on the plan and server, an account out of
  probation and `rights: true`. A public event also has to qualify for the
  public agenda. A private trial (`trial: true`) disables recording, chat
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

## Start and watch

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
