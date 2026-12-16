-- The prikbord (DESIGN §10.9, docs/DISCOVERY.md §2.1–2.2): posts with
-- Interesse (double opt-in), reactions to band posts, and saved searches.
--
-- prikbord_posts: one post. A band post (gezocht, support, ruimte; teleen and
-- les may be either) has workspace_id; a person post (beschikbaar; teleen and
-- les placed "als mezelf") has none and stays anonymous until Interesse is
-- mutual. account_id placed it (a person post: whose it is); member_id is the
-- hat it was placed from. commitments: comma list of vast, invaller, project,
-- jammen (gezocht one, beschikbaar one or more, other kinds none). rhythm,
-- gigs and trial are a Gezocht's expectations for a vast bandlid.
-- visibility and federable are recorded from the start (DISCOVERY §2.10):
-- only band posts may ever travel to peer servers; person posts never can,
-- and the CHECKs keep it that way. Every post expires (expires_at, unix s);
-- the owner renews it or closes it as gevonden or niet-nodig.
CREATE TABLE prikbord_posts (
  id           INTEGER PRIMARY KEY,
  kind         TEXT    NOT NULL CHECK (kind IN ('gezocht', 'beschikbaar', 'support', 'ruimte', 'teleen', 'les')),
  workspace_id INTEGER REFERENCES workspaces(id) ON DELETE CASCADE,
  account_id   INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  member_id    INTEGER REFERENCES members(id) ON DELETE SET NULL,
  commitments  TEXT    NOT NULL DEFAULT '',
  instruments_json TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(instruments_json)),
  region       TEXT    NOT NULL DEFAULT '',
  genres_json  TEXT    NOT NULL DEFAULT '[]' CHECK (json_valid(genres_json)),
  title        TEXT    NOT NULL DEFAULT '',
  body         TEXT    NOT NULL DEFAULT '',
  rhythm       TEXT    NOT NULL DEFAULT '',
  gigs         INTEGER,
  trial        TEXT    NOT NULL DEFAULT '',
  visibility   TEXT    NOT NULL DEFAULT 'server' CHECK (visibility IN ('server', 'peers')),
  federable    INTEGER NOT NULL DEFAULT 0 CHECK (federable IN (0, 1)),
  created_at   INTEGER NOT NULL,
  expires_at   INTEGER NOT NULL,
  renewed_at   INTEGER,
  closed_at    INTEGER,
  outcome      TEXT CHECK (outcome IN ('gevonden', 'niet-nodig')),
  CHECK (federable = 0 OR workspace_id IS NOT NULL),
  CHECK (visibility = 'server' OR federable = 1),
  CHECK (kind NOT IN ('gezocht', 'support', 'ruimte') OR workspace_id IS NOT NULL),
  CHECK (kind != 'beschikbaar' OR workspace_id IS NULL)
);
CREATE INDEX prikbord_posts_open ON prikbord_posts(closed_at, expires_at);
CREATE INDEX prikbord_posts_band ON prikbord_posts(workspace_id);
CREATE INDEX prikbord_posts_account ON prikbord_posts(account_id);

-- A reaction to a band post: one short message from a person (as the hat
-- they were in). open counts toward the post's cap of 8; accepted opened a
-- space (and an accepted contact request); ignored is silent; dropped was
-- refused invisibly (a block or a minor), answered as sent.
CREATE TABLE prikbord_reactions (
  id          INTEGER PRIMARY KEY,
  post_id     INTEGER NOT NULL REFERENCES prikbord_posts(id) ON DELETE CASCADE,
  member_id   INTEGER REFERENCES members(id) ON DELETE SET NULL,
  account_id  INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  body        TEXT    NOT NULL,
  state       TEXT    NOT NULL DEFAULT 'open' CHECK (state IN ('open', 'accepted', 'ignored', 'dropped', 'withdrawn')),
  space_id    INTEGER REFERENCES spaces(id) ON DELETE SET NULL,
  created_at  INTEGER NOT NULL,
  decided_at  INTEGER,
  UNIQUE (post_id, account_id)
);
CREATE INDEX prikbord_reactions_account ON prikbord_reactions(account_id, created_at);

-- Interesse: a band (workspace_id, tapped by member_id) on a person post.
-- The person sees "een band" (region, genres, and about_post: one of that
-- band's own posts, without its name) until they tap Interesse back
-- (mutual): then names show and a space opens. dropped: refused invisibly.
CREATE TABLE prikbord_interest (
  id           INTEGER PRIMARY KEY,
  post_id      INTEGER NOT NULL REFERENCES prikbord_posts(id) ON DELETE CASCADE,
  workspace_id INTEGER NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  member_id    INTEGER REFERENCES members(id) ON DELETE SET NULL,
  account_id   INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  to_account   INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  about_post   INTEGER REFERENCES prikbord_posts(id) ON DELETE SET NULL,
  state        TEXT    NOT NULL DEFAULT 'open' CHECK (state IN ('open', 'mutual', 'withdrawn', 'dropped')),
  space_id     INTEGER REFERENCES spaces(id) ON DELETE SET NULL,
  created_at   INTEGER NOT NULL,
  mutual_at    INTEGER,
  UNIQUE (post_id, workspace_id)
);
CREATE INDEX prikbord_interest_pair ON prikbord_interest(workspace_id, to_account, created_at);
CREATE INDEX prikbord_interest_account ON prikbord_interest(account_id, created_at);

-- Bewaarde zoekopdrachten: at most 5 per person, private to their owner.
-- Matched only against posts placed after the search was saved.
CREATE TABLE prikbord_searches (
  id          INTEGER PRIMARY KEY,
  account_id  INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  kind        TEXT    NOT NULL DEFAULT '',
  commitment  TEXT    NOT NULL DEFAULT '',
  instrument  TEXT    NOT NULL DEFAULT '',
  region      TEXT    NOT NULL DEFAULT '',
  genre       TEXT    NOT NULL DEFAULT '',
  paused      INTEGER NOT NULL DEFAULT 0,
  created_at  INTEGER NOT NULL
);
CREATE INDEX prikbord_searches_account ON prikbord_searches(account_id);

-- scene_notices: kind prikbord (what: reaction | interest | mutual |
-- accepted | match), with the post.
CREATE TABLE scene_notices_new (
  id         INTEGER PRIMARY KEY,
  account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  kind       TEXT    NOT NULL CHECK (kind IN ('rsvp', 'event', 'request', 'digest', 'wbw', 'prikbord')),
  event_id   INTEGER REFERENCES events(id) ON DELETE SET NULL,
  post_id    INTEGER REFERENCES prikbord_posts(id) ON DELETE SET NULL,
  band_name  TEXT    NOT NULL DEFAULT '',
  day        TEXT    NOT NULL DEFAULT '',
  what       TEXT    NOT NULL DEFAULT '',
  count      INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  read_at    INTEGER
);
INSERT INTO scene_notices_new(id, account_id, kind, event_id, band_name, day, what, count, created_at, read_at)
  SELECT id, account_id, kind, event_id, band_name, day, what, count, created_at, read_at FROM scene_notices;
DROP TABLE scene_notices;
ALTER TABLE scene_notices_new RENAME TO scene_notices;
CREATE INDEX scene_notices_account ON scene_notices(account_id, id);
