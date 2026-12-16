-- One active signing key per server. Retired keys no longer sign.
CREATE TABLE fed_keys (
    id TEXT PRIMARY KEY,
    public BLOB NOT NULL CHECK(length(public) = 32),
    private BLOB CHECK(length(private) = 32),
    created INTEGER NOT NULL,
    retired_at INTEGER,
    succession TEXT NOT NULL DEFAULT '',
    succession_sig TEXT NOT NULL DEFAULT '',
    CHECK ((private IS NULL) = (retired_at IS NOT NULL))
) WITHOUT ROWID;
CREATE UNIQUE INDEX fed_one_signer ON fed_keys((1)) WHERE retired_at IS NULL;
