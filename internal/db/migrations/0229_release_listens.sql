-- One real listen, once per person (DESIGN §7.0.5, E83). The file-request
-- counter of 0128 took any start or automatic download of the file as a
-- play; its rows cannot be told apart from real listening, so they go.
DROP TABLE release_plays;
-- The total per release: people who listened in Akkoord's own players for
-- 30 seconds, or the whole release when it is shorter. A signed-in listener
-- counts once per account (release_listeners), a signed-out one once per
-- browser (remembered only in that browser). since (unix ms): when counting
-- began for a release that was already out; a release without a row counts
-- from its release.
CREATE TABLE release_listens (
  release_id INTEGER PRIMARY KEY REFERENCES releases(id) ON DELETE CASCADE,
  people     INTEGER NOT NULL DEFAULT 0,
  since      INTEGER NOT NULL DEFAULT 0
);
INSERT INTO release_listens(release_id, people, since)
  SELECT id, 0, unixepoch() * 1000 FROM releases WHERE release_at IS NULL;
-- Which account was counted for which release, so that it counts once,
-- ever. Read only to skip a second count: never shown to the band, the
-- musician or an admin; in the account's own export; deleted with it.
CREATE TABLE release_listeners (
  release_id INTEGER NOT NULL REFERENCES releases(id) ON DELETE CASCADE,
  account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  PRIMARY KEY (release_id, account_id)
) WITHOUT ROWID;
CREATE INDEX release_listeners_account ON release_listeners(account_id);
