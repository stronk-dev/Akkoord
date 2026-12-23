package db

import (
	"context"
	"database/sql"
	"testing"
)

// S96 B2 (migration nights_writers): rows written after 0263 by a binary
// whose writers did not set night_id get their night, by 0263's rules, and
// nothing else changes.
func TestNightsWritersMigration(t *testing.T) {
	ctx := context.Background()
	conn := nightsAt(t, 261)
	if _, err := conn.Exec(`
INSERT INTO workspaces(id, name) VALUES (1, 'De Band'), (2, 'Andere Band');
INSERT INTO members(id, workspace_id, display_name, tier) VALUES (1, 1, 'Noor', 'lid'), (2, 1, 'Bram', 'lid'), (9, 2, 'Else', 'lid');
INSERT INTO events(id, workspace_id, day, part, kind, state) VALUES (10, 1, '2026-11-05', 'avond', 'optreden', 'bevestigd'),
  (20, 1, '2026-11-20', 'avond', 'repetitie', 'bevestigd'), (90, 2, '2026-11-25', 'avond', 'repetitie', 'bevestigd');
-- Before 0263: an afspraak with a take, and a loose evening.
INSERT INTO recordings(id, workspace_id, day, part, event_id, uploaded_by, size, state, visibility) VALUES
  (100, 1, '2026-11-05', 'avond', 10, 2, 64, 'published', 'band'),
  (101, 1, '2026-11-12', 'avond', NULL, 2, 64, 'published', 'band');
`); err != nil {
		t.Fatal(err)
	}
	if err := migrateTo(ctx, conn, 264); err != nil {
		t.Fatal(err)
	}
	nights := count(t, conn, `SELECT count(*) FROM nights`)
	// Written after 0263 without night_id: a second take on the afspraak, a
	// photo and a kladblok line on the loose evening, an afspraak that got
	// its first content, a loose day that had none, a public page and a
	// consent link on the loose evening, a judge cursor, a Gespeeld entry,
	// and a row pointing at another band's afspraak.
	if _, err := conn.Exec(`
INSERT INTO recordings(id, workspace_id, day, part, event_id, uploaded_by, size, state, visibility) VALUES
  (102, 1, '2026-11-05', 'avond', 10, 1, 64, 'published', 'band'),
  (103, 1, '2026-11-20', 'avond', 20, 1, 64, 'published', 'band'),
  (104, 1, '2026-11-22', NULL, NULL, 1, 64, 'published', 'private'),
  (105, 1, '2026-11-25', 'avond', 90, 1, 64, 'published', 'band');
INSERT INTO media(id, workspace_id, day, part, event_id, uploader_id, kind, size, state, created_at, updated_at) VALUES
  (200, 1, '2026-11-12', 'avond', 0, 2, 'photo', 42, 'ready', 1, 1);
INSERT INTO pad_lines(id, workspace_id, day, part, event_id, author_id, scope, body, taken_at, created_at) VALUES
  (300, 1, '2026-11-12', 'avond', NULL, 1, 'band', 'Tempo', 1, 1);
INSERT INTO played(id, workspace_id, day, kind, event_id, created_at, updated_at) VALUES (400, 1, '2026-11-20', 'repetitie', 20, 1, 1);
INSERT INTO public_nights(workspace_id, night, key, caption, since) VALUES (1, 'n2026-11-12_avond_0', 'pub-key', 'Jam', 1);
INSERT INTO media_public(media_id, workspace_id, night, pos, basis, state, at) VALUES (200, 1, 'n2026-11-12_avond_0', 1, 'link', 'wait', 1);
INSERT INTO photo_asks(id, workspace_id, night, code_hash, label, created_at, expires_at) VALUES (1, 1, 'n2026-11-12_avond_0', x'00', 'Gast', 1, 2);
INSERT INTO judge_progress(member_id, night, take_key) VALUES (2, 'n2026-11-20_avond_20', 'k');
`); err != nil {
		t.Fatal(err)
	}
	legacy := map[string][]string{
		"recordings": {"id", "day", "part", "event_id"},
		"media":      {"id", "day", "part", "event_id"},
		"pad_lines":  {"id", "day", "part", "event_id"},
		"played":     {"id", "day", "event_id"},
	}
	before := dumpTables(t, conn, legacy)
	if err := Migrate(ctx, conn); err != nil {
		t.Fatal(err)
	}
	if after := dumpTables(t, conn, legacy); after["recordings"] != before["recordings"] || after["media"] != before["media"] ||
		after["pad_lines"] != before["pad_lines"] || after["played"] != before["played"] {
		t.Errorf("legacy columns changed:\n%v\n%v", before, after)
	}
	night := func(q string, args ...any) int {
		t.Helper()
		return count(t, conn, q, args...)
	}
	evNight := night(`SELECT id FROM nights WHERE event_id = 10`)
	loose := night(`SELECT id FROM nights WHERE workspace_id = 1 AND day = '2026-11-12' AND part = 'avond' AND event_id IS NULL`)
	newEv := night(`SELECT coalesce((SELECT id FROM nights WHERE event_id = 20), 0)`)
	for _, c := range []struct {
		what      string
		got, want int
	}{
		{"second take on the afspraak", night(`SELECT night_id FROM recordings WHERE id = 102`), evNight},
		{"first take of afspraak 20", night(`SELECT night_id FROM recordings WHERE id = 103`), newEv},
		{"photo on the loose evening", night(`SELECT night_id FROM media WHERE id = 200`), loose},
		{"kladblok line", night(`SELECT night_id FROM pad_lines WHERE id = 300`), loose},
		{"Gespeeld", night(`SELECT night_id FROM played WHERE id = 400`), newEv},
		{"public page", night(`SELECT night_id FROM public_nights WHERE key = 'pub-key'`), loose},
		{"public photo", night(`SELECT night_id FROM media_public WHERE media_id = 200`), loose},
		{"consent link", night(`SELECT night_id FROM photo_asks WHERE id = 1`), loose},
		{"judge cursor", night(`SELECT night_id FROM judge_progress WHERE member_id = 2`), newEv},
	} {
		if c.want == 0 || c.got != c.want {
			t.Errorf("%s: night %d, want %d", c.what, c.got, c.want)
		}
	}
	// A new loose day, and another band's afspraak counting as none.
	if n := night(`SELECT count(*) FROM recordings r JOIN nights g ON g.id = r.night_id WHERE r.id = 104 AND g.event_id IS NULL AND g.day = '2026-11-22' AND g.part = ''`); n != 1 {
		t.Error("new loose day has no night")
	}
	if n := night(`SELECT count(*) FROM recordings r JOIN nights g ON g.id = r.night_id WHERE r.id = 105 AND g.event_id IS NULL AND g.workspace_id = 1`); n != 1 {
		t.Error("a row on another band's afspraak got that night")
	}
	if n := night(`SELECT count(*) FROM nights WHERE event_id = 90`); n != 0 {
		t.Error("another band's afspraak got a night from this band's row")
	}
	if got := night(`SELECT count(*) FROM nights`); got != nights+3 {
		t.Errorf("%d nights, want %d (+ afspraak 20, two loose days)", got, nights+3)
	}
	for _, q := range []string{
		`SELECT count(*) FROM recordings WHERE workspace_id IS NOT NULL AND kind = 'session' AND night_id IS NULL`,
		`SELECT count(*) FROM media WHERE workspace_id IS NOT NULL AND day != '' AND night_id IS NULL`,
		`SELECT count(*) FROM nights n WHERE NOT EXISTS (SELECT 1 FROM night_revisions r WHERE r.night_id = n.id AND r.rev = n.rev)`,
		`SELECT count(*) FROM nights n WHERE NOT EXISTS (SELECT 1 FROM night_keys k WHERE k.night_id = n.id AND k.key = 'n' || n.day || '_' || n.part || '_' || coalesce(n.event_id, 0))`,
	} {
		if n := night(q); n != 0 {
			t.Errorf("%s: %d", q, n)
		}
	}
	// A photo moved to another night takes its public row along.
	if _, err := conn.Exec(`UPDATE media SET night_id = ? WHERE id = 200`, evNight); err != nil {
		t.Fatal(err)
	}
	if n := night(`SELECT night_id FROM media_public WHERE media_id = 200`); n != evNight {
		t.Errorf("public photo stayed on night %d", n)
	}
}

func count(t *testing.T, conn *sql.DB, q string, args ...any) int {
	t.Helper()
	var n int
	if err := conn.QueryRow(q, args...).Scan(&n); err != nil {
		t.Fatalf("%s: %v", q, err)
	}
	return n
}
