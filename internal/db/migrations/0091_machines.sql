-- Machines (DESIGN §9, TOPOLOGY §11): operator-owned hosts that run the
-- same release in machine mode and dial the app's private machine listener
-- over mutual TLS. The registry holds no private key of a machine, only the
-- fingerprint and expiry of its current certificate.
--
-- The app's machine CA: one row. It signs machine certificates and the
-- listener's own certificate.
CREATE TABLE machine_ca (
 id INTEGER PRIMARY KEY CHECK (id = 1),
 cert_pem TEXT NOT NULL,
 key_pem TEXT NOT NULL,
 created_at INTEGER NOT NULL
);

CREATE TABLE machines (
 id TEXT PRIMARY KEY,
 name TEXT NOT NULL,
 state TEXT NOT NULL DEFAULT 'active' CHECK (state IN ('active','revoked')),
 transport TEXT NOT NULL DEFAULT 'link',
 cert_fpr TEXT NOT NULL DEFAULT '',
 cert_not_after INTEGER NOT NULL DEFAULT 0,
 -- the source the machine may dial from (an address or prefix), '' = any
 -- private source; captured at enrollment
 allow_from TEXT NOT NULL DEFAULT '',
 created_at INTEGER NOT NULL,
 created_by TEXT NOT NULL DEFAULT '',
 seen_at INTEGER NOT NULL DEFAULT 0,
 version TEXT NOT NULL DEFAULT '',
 -- the last capability report (machine.Offers), re-encoded by the app
 offers_json TEXT NOT NULL DEFAULT '{}',
 revoked_at INTEGER NOT NULL DEFAULT 0,
 rev INTEGER NOT NULL DEFAULT 1
);
-- Names are unique among machines that are not revoked.
CREATE UNIQUE INDEX machines_name ON machines(name) WHERE state <> 'revoked';
CREATE INDEX machines_fpr ON machines(cert_fpr);

-- Single-use join codes (AKM1): only the secret's hash is kept.
CREATE TABLE machine_codes (
 hash TEXT PRIMARY KEY,
 name TEXT NOT NULL,
 created_at INTEGER NOT NULL,
 expires_at INTEGER NOT NULL,
 created_by TEXT NOT NULL DEFAULT '',
 used_at INTEGER NOT NULL DEFAULT 0,
 machine_id TEXT
);
