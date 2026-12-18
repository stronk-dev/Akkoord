-- A member's own link to a music service (Spotify, DESIGN §7.0c), per
-- account, not per band. refresh_ct is the refresh token sealed with
-- AES-256-GCM under the key file next to the database (internal/sealed),
-- bound to "spotify:<account_id>"; NULL once the link expired or was revoked
-- at the service (ended_at says when). Access tokens never reach the
-- database. Unlinking deletes the row and the account's playlist rows.
CREATE TABLE provider_links (
 account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
 provider TEXT NOT NULL CHECK(provider IN ('spotify')),
 refresh_ct BLOB,
 key_id TEXT NOT NULL DEFAULT '',
 scopes TEXT NOT NULL DEFAULT '',
 linked_at INTEGER NOT NULL,
 expires_at INTEGER NOT NULL,
 ended_at INTEGER,
 PRIMARY KEY(account_id, provider)
) WITHOUT ROWID;

-- The playlists Akkoord made for that member, one per list, so a second
-- press updates the same playlist. tracks: the track ids last sent, in order
-- (taken from the band's own songs, never from a service response).
CREATE TABLE provider_playlists (
 account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
 provider TEXT NOT NULL CHECK(provider IN ('spotify')),
 list_kind TEXT NOT NULL CHECK(list_kind IN ('setlist','werklijst')),
 list_id INTEGER NOT NULL,
 playlist_id TEXT NOT NULL,
 tracks TEXT NOT NULL DEFAULT '',
 updated_at INTEGER NOT NULL,
 PRIMARY KEY(account_id, provider, list_kind, list_id)
) WITHOUT ROWID;
