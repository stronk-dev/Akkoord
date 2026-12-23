package db

import (
	"context"
	"database/sql"
	"path/filepath"
	"strings"
	"testing"
)

// The fixture of S96 §4 at 0261: every way a night is keyed today. The
// migration must give every content row and every keyed row one night,
// keep every old address, and change no legacy value.
const nightsFixture = `
INSERT INTO workspaces(id, name) VALUES (1, 'De Band'), (2, 'Andere Band');
INSERT INTO members(id, workspace_id, display_name, tier) VALUES (1, 1, 'Noor', 'lid'), (2, 1, 'Bram', 'lid'), (3, 1, 'Kim', 'aanhang'), (9, 2, 'Else', 'lid');

-- 1. M2: afspraak 10 moved from 4 to 5 November after its content.
INSERT INTO events(id, workspace_id, day, part, kind, state) VALUES (10, 1, '2026-11-05', 'avond', 'optreden', 'bevestigd');
INSERT INTO recordings(id, workspace_id, day, part, event_id, uploaded_by, size, state, visibility) VALUES (100, 1, '2026-11-04', 'avond', 10, 2, 64, 'published', 'band');
INSERT INTO media(id, workspace_id, day, part, event_id, uploader_id, kind, size, state, created_at, updated_at) VALUES (200, 1, '2026-11-04', 'avond', 10, 2, 'photo', 42, 'ready', 1, 1);

-- 2. Two conversions on one day part: Bram's private round became
-- afspraak 11, the shared round afspraak 12; then Noor uploaded privately
-- at the same loose address again.
INSERT INTO events(id, workspace_id, day, part, kind, state) VALUES (11, 1, '2026-11-10', 'avond', 'repetitie', 'bevestigd'), (12, 1, '2026-11-10', 'avond', 'repetitie', 'bevestigd');
INSERT INTO recordings(id, workspace_id, day, part, event_id, uploaded_by, size, state, visibility) VALUES
  (101, 1, '2026-11-10', 'avond', 11, 2, 64, 'published', 'private'),
  (102, 1, '2026-11-10', 'avond', 12, 1, 64, 'published', 'band'),
  (103, 1, '2026-11-10', 'avond', NULL, 1, 64, 'published', 'private');
INSERT INTO night_links(workspace_id, old_key, new_key, event_id) VALUES
  (1, 'n2026-11-10_avond_0', 'n2026-11-10_avond_11', 11), (1, 'n2026-11-10_avond_0', 'n2026-11-10_avond_12', 12);

-- 3. M6: a jam's public photos and consent link, then Afspraak van maken
-- moved the photo (media_public followed by trigger) but not the page or link.
INSERT INTO events(id, workspace_id, day, part, kind, state) VALUES (13, 1, '2026-11-15', 'avond', 'repetitie', 'bevestigd');
INSERT INTO media(id, workspace_id, day, part, event_id, uploader_id, kind, size, state, shared_at, created_at, updated_at) VALUES (201, 1, '2026-11-15', 'avond', 13, 1, 'photo', 42, 'ready', 1, 1, 1);
INSERT INTO public_nights(workspace_id, night, key, caption, rev, since) VALUES (1, 'n2026-11-15_avond_0', 'pubkey1234', 'Jam', 1, 1);
INSERT INTO media_public(media_id, workspace_id, night, pos, basis, state, by_member, at) VALUES (201, 1, 'n2026-11-15_avond_13', 1, 'link', 'wait', 1, 1);
INSERT INTO photo_asks(id, workspace_id, night, code_hash, label, by_member, created_at, expires_at) VALUES (1, 1, 'n2026-11-15_avond_0', 'hash1', 'Gast', 1, 1, 2);
INSERT INTO night_links(workspace_id, old_key, new_key, event_id) VALUES (1, 'n2026-11-15_avond_0', 'n2026-11-15_avond_13', 13);

-- 4. Archived as a loose night, then linked (the archive followed).
INSERT INTO events(id, workspace_id, day, part, kind, state) VALUES (14, 1, '2026-11-20', 'avond', 'repetitie', 'bevestigd');
INSERT INTO recordings(id, workspace_id, day, part, event_id, uploaded_by, size, state, visibility) VALUES (104, 1, '2026-11-20', 'avond', 14, 1, 64, 'published', 'band');
INSERT INTO archived_nights(workspace_id, night, archived_by, archived_at) VALUES (1, 'n2026-11-20_avond_14', 2, 777);
INSERT INTO night_links(workspace_id, old_key, new_key, event_id) VALUES (1, 'n2026-11-20_avond_0', 'n2026-11-20_avond_14', 14);

-- 5. A deleted afspraak: its content is loose again, archive kept.
INSERT INTO recordings(id, workspace_id, day, part, event_id, uploaded_by, size, state, visibility) VALUES (105, 1, '2026-11-25', 'avond', NULL, 1, 64, 'published', 'band');
INSERT INTO media(id, workspace_id, day, part, event_id, uploader_id, kind, size, state, created_at, updated_at) VALUES (202, 1, '2026-11-25', 'avond', 0, 1, 'photo', 42, 'ready', 1, 1);
INSERT INTO archived_nights(workspace_id, night, archived_by, archived_at) VALUES (1, 'n2026-11-25_avond_0', 1, 888);

-- 6. Both spellings of "no afspraak" (0, NULL) and "no dagdeel" ('', NULL).
INSERT INTO recordings(id, workspace_id, day, part, event_id, uploaded_by, size, state, visibility) VALUES
  (106, 1, '2026-12-01', NULL, NULL, 1, 64, 'published', 'band'),
  (107, 1, '2026-12-01', 'avond', NULL, 1, 64, 'published', 'band');
INSERT INTO media(id, workspace_id, day, part, event_id, uploader_id, kind, size, state, created_at, updated_at) VALUES (203, 1, '2026-12-01', '', 0, 1, 'photo', 42, 'ready', 1, 1);
INSERT INTO pad_lines(id, workspace_id, day, part, event_id, author_id, scope, body, taken_at, created_at) VALUES (1, 1, '2026-12-01', '', NULL, 1, 'band', 'Tempo', 1, 1);
INSERT INTO media_nights(workspace_id, day, part, event_id, aanhang) VALUES (1, '2026-12-01', '', 0, 1);

-- 7. Judging: progress on the old key of the moved afspraak, a notice on
-- the second conversion.
INSERT INTO judge_progress(member_id, night, take_key) VALUES (2, 'n2026-11-04_avond_10', 'k');
INSERT INTO notices(id, member_id, kind, day, what, created_at) VALUES (50, 1, 'judge', '2026-11-10', 'n2026-11-10_avond_12', 1);

-- 8. matchedRounds: shared loose audio on the day of confirmed afspraak 15
-- (which has no content of its own) is shown on it today; a private-only
-- loose round beside afspraak 16 is not.
INSERT INTO events(id, workspace_id, day, part, kind, state) VALUES (15, 1, '2026-12-05', 'avond', 'repetitie', 'bevestigd'), (16, 1, '2026-12-06', 'avond', 'repetitie', 'bevestigd');
INSERT INTO recordings(id, workspace_id, day, part, event_id, uploaded_by, size, state, visibility) VALUES
  (108, 1, '2026-12-05', 'avond', NULL, 2, 64, 'published', 'band'),
  (109, 1, '2026-12-06', 'avond', NULL, 2, 64, 'published', 'private');

-- 9. Gespeeld by hand without an afspraak, and one on afspraak 10.
INSERT INTO played(id, workspace_id, day, kind) VALUES (1, 1, '2026-12-08', 'optreden');
INSERT INTO played(id, workspace_id, day, kind, event_id) VALUES (2, 1, '2026-11-05', 'optreden', 10);

-- Not night content: a home recording, a video without a day, another band.
INSERT INTO recordings(id, workspace_id, day, part, uploaded_by, size, kind) VALUES (110, 1, '2026-12-01', 'avond', 1, 42, 'home');
INSERT INTO media(id, workspace_id, day, part, event_id, uploader_id, kind, size, state, created_at, updated_at) VALUES (204, 1, '', '', 0, 1, 'video', 42, 'ready', 1, 1);
INSERT INTO recordings(id, workspace_id, day, part, event_id, uploaded_by, size, state, visibility) VALUES (111, 2, '2026-12-01', 'avond', NULL, 9, 64, 'published', 'band');
`

var nightTables = []string{"recordings", "media", "pad_lines", "media_nights", "public_nights", "media_public", "photo_asks", "judge_progress", "played", "archived_nights", "night_links", "notices", "events"}

// dumpTables reads every legacy column of the night tables as text.
func dumpTables(t *testing.T, conn *sql.DB, cols map[string][]string) map[string]string {
	t.Helper()
	out := map[string]string{}
	for _, table := range nightTables {
		if cols[table] == nil {
			rows, err := conn.Query(`SELECT name FROM pragma_table_info(?) ORDER BY cid`, table)
			if err != nil {
				t.Fatal(err)
			}
			for rows.Next() {
				var c string
				rows.Scan(&c)
				cols[table] = append(cols[table], `quote("`+c+`")`)
			}
			rows.Close()
		}
		var s sql.NullString
		q := `SELECT group_concat(line, char(10)) FROM (SELECT ` + strings.Join(cols[table], `||','||`) + ` line FROM ` + table + ` ORDER BY line)`
		if err := conn.QueryRow(q).Scan(&s); err != nil {
			t.Fatalf("%s: %v", q, err)
		}
		out[table] = s.String
	}
	return out
}

func nightsAt(t *testing.T, upto int) *sql.DB {
	t.Helper()
	conn, err := sql.Open("sqlite", "file:"+filepath.Join(t.TempDir(), "nights.db")+"?_pragma=foreign_keys(1)")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { conn.Close() })
	if err := migrateTo(context.Background(), conn, upto); err != nil {
		t.Fatal(err)
	}
	return conn
}

func TestNightsMigration(t *testing.T) {
	ctx := context.Background()
	conn := nightsAt(t, 261)
	if _, err := conn.Exec(nightsFixture); err != nil {
		t.Fatal(err)
	}
	cols := map[string][]string{}
	before := dumpTables(t, conn, cols)
	if err := Migrate(ctx, conn); err != nil {
		t.Fatal(err)
	}
	after := dumpTables(t, conn, cols)
	for _, table := range nightTables {
		if before[table] != after[table] {
			t.Errorf("legacy values of %s changed:\nbefore %s\nafter  %s", table, before[table], after[table])
		}
	}

	one := func(q string, args ...any) int64 {
		t.Helper()
		var v sql.NullInt64
		if err := conn.QueryRow(q, args...).Scan(&v); err != nil {
			t.Fatalf("%s %v: %v", q, args, err)
		}
		return v.Int64
	}
	planned := func(ev int64) int64 { return one(`SELECT id FROM nights WHERE event_id=?`, ev) }
	loose := func(day, part string) int64 {
		return one(`SELECT id FROM nights WHERE workspace_id=1 AND event_id IS NULL AND day=? AND part=?`, day, part)
	}
	key := func(k string) int64 { return one(`SELECT night_id FROM night_keys WHERE workspace_id=1 AND key=?`, k) }

	// Every content row and every keyed row has its night.
	for _, q := range []string{
		`SELECT count(*) FROM recordings WHERE workspace_id IS NOT NULL AND kind='session' AND night_id IS NULL`,
		`SELECT count(*) FROM media WHERE workspace_id IS NOT NULL AND day!='' AND night_id IS NULL`,
		`SELECT count(*) FROM pad_lines WHERE night_id IS NULL`,
		`SELECT count(*) FROM media_nights WHERE night_id IS NULL`,
		`SELECT count(*) FROM played WHERE night_id IS NULL`,
		`SELECT count(*) FROM public_nights WHERE night_id IS NULL`,
		`SELECT count(*) FROM media_public WHERE night_id IS NULL`,
		`SELECT count(*) FROM photo_asks WHERE night_id IS NULL`,
		`SELECT count(*) FROM judge_progress WHERE night_id IS NULL`,
		// what is not night content keeps none
		`SELECT count(*) FROM recordings WHERE id=110 AND night_id IS NOT NULL`,
		`SELECT count(*) FROM media WHERE id=204 AND night_id IS NOT NULL`,
		// every night has revision 1, a merge is one hop, keys and nights agree on the band
		`SELECT count(*) FROM nights n WHERE NOT EXISTS (SELECT 1 FROM night_revisions r WHERE r.night_id=n.id AND r.rev=1 AND r.rev=n.rev)`,
		`SELECT count(*) FROM nights a JOIN nights b ON b.id=a.merged_into WHERE b.merged_into IS NOT NULL OR b.event_id IS NULL`,
		`SELECT count(*) FROM night_keys k JOIN nights n ON n.id=k.night_id WHERE n.workspace_id!=k.workspace_id`,
		`SELECT count(*) FROM pragma_foreign_key_check`,
		// no night for a key without content or a row (no empty loose night for M6's orphan)
		`SELECT count(*) FROM nights WHERE workspace_id=1 AND day='2026-11-15' AND event_id IS NULL`,
	} {
		if n := one(q); n != 0 {
			t.Errorf("%s: %d", q, n)
		}
	}

	for _, c := range []struct {
		what      string
		got, want int64
	}{
		// 1. M2: the event id wins, both addresses lead to the afspraak's night at its new day.
		{"moved take", one(`SELECT night_id FROM recordings WHERE id=100`), planned(10)},
		{"moved photo", one(`SELECT night_id FROM media WHERE id=200`), planned(10)},
		{"old address of the moved afspraak", key("n2026-11-04_avond_10"), planned(10)},
		{"new address of the moved afspraak", key("n2026-11-05_avond_10"), planned(10)},
		{"moved night's day follows the afspraak", one(`SELECT day='2026-11-05' FROM nights WHERE event_id=10`), 1},
		// 2. Two conversions: each afspraak its own night; the fresh upload owns the loose address.
		{"first conversion", one(`SELECT night_id FROM recordings WHERE id=101`), planned(11)},
		{"second conversion", one(`SELECT night_id FROM recordings WHERE id=102`), planned(12)},
		{"fresh upload", one(`SELECT night_id FROM recordings WHERE id=103`), loose("2026-11-10", "avond")},
		{"loose address stays the fresh upload's", key("n2026-11-10_avond_0"), loose("2026-11-10", "avond")},
		{"converted address", key("n2026-11-10_avond_11"), planned(11)},
		// 3. M6: the public page and the consent link join the afspraak's night.
		{"public page", one(`SELECT night_id FROM public_nights WHERE key='pubkey1234'`), planned(13)},
		{"public photo", one(`SELECT night_id FROM media_public WHERE media_id=201`), planned(13)},
		{"consent link", one(`SELECT night_id FROM photo_asks WHERE id=1`), planned(13)},
		{"jam's old address", key("n2026-11-15_avond_0"), planned(13)},
		// 4. The archive moved to the night.
		{"archived linked night", one(`SELECT archived_at FROM nights WHERE event_id=14`), 777},
		{"archived by", one(`SELECT archived_by FROM nights WHERE event_id=14`), 2},
		{"linked night's old address", key("n2026-11-20_avond_0"), planned(14)},
		// 5. A deleted afspraak's content is one loose night, archived.
		{"loose again", one(`SELECT night_id FROM media WHERE id=202`), one(`SELECT night_id FROM recordings WHERE id=105`)},
		{"archived loose night", one(`SELECT archived_at FROM nights WHERE id=?`, loose("2026-11-25", "avond")), 888},
		// 6. Both spellings are one night; a different part is another.
		{"NULL part, NULL event", one(`SELECT night_id FROM recordings WHERE id=106`), loose("2026-12-01", "")},
		{"'' part, event 0", one(`SELECT night_id FROM media WHERE id=203`), loose("2026-12-01", "")},
		{"kladblok", one(`SELECT night_id FROM pad_lines WHERE id=1`), loose("2026-12-01", "")},
		{"album settings", one(`SELECT night_id FROM media_nights WHERE day='2026-12-01'`), loose("2026-12-01", "")},
		{"other part", one(`SELECT night_id FROM recordings WHERE id=107`), loose("2026-12-01", "avond")},
		// 7. Judging, by the old key of the moved afspraak; the notice's key resolves.
		{"judge progress", one(`SELECT night_id FROM judge_progress WHERE member_id=2`), planned(10)},
		{"judge notice key", key("n2026-11-10_avond_12"), planned(12)},
		// 8. Today's matched group is kept; a private-only round is not merged.
		{"matched round", one(`SELECT merged_into FROM nights WHERE id=?`, loose("2026-12-05", "avond")), planned(15)},
		{"private round stays loose", one(`SELECT merged_into IS NULL FROM nights WHERE id=?`, loose("2026-12-06", "avond")), 1},
		{"no night for afspraak 16", one(`SELECT count(*) FROM nights WHERE event_id=16`), 0},
		// 9. Gespeeld.
		{"hand-logged evening", one(`SELECT night_id FROM played WHERE id=1`), loose("2026-12-08", "")},
		{"played afspraak", one(`SELECT night_id FROM played WHERE id=2`), planned(10)},
		// The other band has its own night.
		{"other band", one(`SELECT n.workspace_id FROM recordings r JOIN nights n ON n.id=r.night_id WHERE r.id=111`), 2},
	} {
		if c.got != c.want {
			t.Errorf("%s: night %d, want %d", c.what, c.got, c.want)
		}
	}

	// After the migration: deleting an afspraak turns its night into a
	// losse opname at the loose address, as a revision.
	night := planned(10)
	if _, err := conn.Exec(`DELETE FROM events WHERE id=10`); err != nil {
		t.Fatal(err)
	}
	if got := one(`SELECT rev=2 AND event_id IS NULL AND day='2026-11-05' FROM nights WHERE id=?`, night); got != 1 {
		t.Error("deleted afspraak: night not loose at rev 2")
	}
	if got := one(`SELECT count(*) FROM night_revisions WHERE night_id=? AND rev=2 AND event_id IS NULL`, night); got != 1 {
		t.Error("deleted afspraak: no revision")
	}
	if got := key("n2026-11-05_avond_0"); got != night {
		t.Errorf("deleted afspraak's loose address: %d, want %d", got, night)
	}
	if got := one(`SELECT night_id FROM recordings WHERE id=100`); got != night {
		t.Errorf("content left its night: %d", got)
	}
}
