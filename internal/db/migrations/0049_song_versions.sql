-- Song versions (DESIGN §4b): one song, several named versions, each with its
-- own text, grips and revision history.
--
-- A version is a songs row with version_of set (the song it belongs to). The
-- song's own row stays the identity every link points at (setlists,
-- recordings, threads, favourites, share links, URLs). Once a song has
-- versions, its own row holds no revisions of its own: band_row names the
-- version that is the Bandversie, and the song row's head_revision_id,
-- voicing_sheet_id and cached title/artist/key/capo mirror that version's, in
-- the same transaction as every save. So everything that reads a song by its
-- id (setlists, Podium, Meespelen, share links, scat) gets the Bandversie
-- without knowing about versions.
--
-- songs.version_of    the song a version belongs to; NULL for a song.
-- songs.band_row      on a song with versions: its Bandversie (a version row).
-- songs.version_name  a version's free-text name ("Akoestisch").
-- songs.version_old   unix seconds: moved under Oude versies.
-- songs.fork_row/rev  a version made with Nieuwe versie: the version and the
--                     revision it was copied from.
--
-- version_id (a version row's id; NULL: untagged) is the optional version tag
-- of a song's links: loose recordings and Sporen, favourite takes, the
-- reference take, Gespeeld entries, Overleg threads and share links (a share
-- link with a version shows that version's scat). Chapters and setlist items
-- carry it as "version" in their JSON.
--
-- song_merges: Samenvoegen als versies. from_song became a version of
-- song_id; moved_json lists what was re-pointed (and what was dropped where
-- the song already had one, like a member's favourite take) so undo splits
-- it back exactly.
ALTER TABLE songs ADD COLUMN version_of INTEGER REFERENCES songs(id);
ALTER TABLE songs ADD COLUMN band_row INTEGER REFERENCES songs(id);
ALTER TABLE songs ADD COLUMN version_name TEXT NOT NULL DEFAULT '';
ALTER TABLE songs ADD COLUMN version_old INTEGER;
ALTER TABLE songs ADD COLUMN fork_row INTEGER;
ALTER TABLE songs ADD COLUMN fork_rev INTEGER;
CREATE INDEX songs_versions ON songs(version_of) WHERE version_of IS NOT NULL;

ALTER TABLE recordings ADD COLUMN version_id INTEGER;
ALTER TABLE recording_takes ADD COLUMN version_id INTEGER;
ALTER TABLE song_refs ADD COLUMN version_id INTEGER;
ALTER TABLE played_songs ADD COLUMN version_id INTEGER;
ALTER TABLE conversations ADD COLUMN version_id INTEGER;
ALTER TABLE share_links ADD COLUMN version_id INTEGER;

CREATE TABLE song_merges (
  id           INTEGER PRIMARY KEY,
  workspace_id INTEGER NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  song_id      INTEGER NOT NULL REFERENCES songs(id) ON DELETE CASCADE,
  from_song    INTEGER NOT NULL REFERENCES songs(id) ON DELETE CASCADE,
  converted    INTEGER NOT NULL DEFAULT 0, -- song_id got its first version row in this merge
  moved_json   TEXT    NOT NULL CHECK (json_valid(moved_json)),
  created_by   INTEGER REFERENCES members(id) ON DELETE SET NULL,
  created_at   INTEGER NOT NULL,
  undone_at    INTEGER
);
CREATE INDEX song_merges_song ON song_merges(song_id);
CREATE INDEX song_merges_from ON song_merges(from_song);
