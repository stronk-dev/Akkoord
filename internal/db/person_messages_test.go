package db

import (
	"context"
	"database/sql"
	"path/filepath"
	"strings"
	"testing"
)

// Ownership step 3: a Gesprek's messages and a person's own plein posts
// lose their band context, their read marks and notices move to the
// account, and they outlive the band and member they were written from.
// Band messages, posts as the band and posts with a card keep their band.
func TestPersonMessagesMigration(t *testing.T) {
	ctx := context.Background()
	conn, err := sql.Open("sqlite", "file:"+filepath.Join(t.TempDir(), "old.db")+"?_pragma=foreign_keys(1)")
	if err != nil {
		t.Fatal(err)
	}
	defer conn.Close()
	ms, _ := migrations()
	at := 0
	for i, m := range ms {
		if strings.HasSuffix(m.name, "_person_messages.sql") {
			at = i
		}
	}
	if at == 0 {
		t.Fatal("no person messages migration")
	}
	if err := migrateTo(ctx, conn, at); err != nil {
		t.Fatal(err)
	}
	if _, err := conn.Exec(`
		INSERT INTO accounts(id) VALUES (10), (20);
		INSERT INTO workspaces(id, name) VALUES (1, 'Wolven'), (2, 'Uilen');
		INSERT INTO members(id, workspace_id, display_name, account_id, tier) VALUES (1, 1, 'Anna', 10, 'lid'), (2, 2, 'Kees', 20, 'lid');
		INSERT INTO spaces(id, name, created_at) VALUES (5, 'Anna & Kees', 1), (6, 'Plein Utrecht', 1);
		INSERT INTO conversations(id, scope, space_id, kind, title, created_at, last_at) VALUES (50, 'space', 5, 'channel', 'Anna & Kees', 1, 1), (51, 'space', 6, 'channel', 'Plein', 1, 1);
		INSERT INTO conversations(id, scope, workspace_id, kind, title, created_at, last_at) VALUES (60, 'band', 1, 'channel', 'Algemeen', 1, 1);
		INSERT INTO direct_pairs(space_id, conversation_id, a_account, a_member, a_label, b_account, b_member, b_label, created_at) VALUES (5, 50, 10, 1, 'Anna · Wolven', 20, 2, 'Kees · Uilen', 1);
		INSERT INTO pleinen(id, space_id, title, kind, created_at) VALUES (7, 6, 'Utrecht', 'regio', 1);
		INSERT INTO messages(id, conversation_id, workspace_id, author_id, body, card_json, as_band, created_at, updated_at) VALUES
			(500, 50, 1, 1, 'Hoi Kees', '', 0, 1, 1),
			(501, 51, 2, 2, 'Wie jamt er mee?', '', 0, 2, 2),
			(502, 51, 2, 2, 'Optreden vrijdag', '', 1, 3, 3),
			(503, 51, 1, 1, '', '{"kind":"recording","id":1}', 0, 4, 4),
			(504, 60, 1, 1, 'Repetitie?', '', 0, 5, 5);
		INSERT INTO conversation_reads(member_id, conversation_id, seen_at) VALUES (1, 50, 7), (1, 51, 8), (1, 60, 9);
		INSERT INTO notices(id, member_id, kind, conversation_id, message_id, by_member, created_at) VALUES
			(1, 2, 'mention', 50, 500, 1, 1), (2, 1, 'reply', 51, 501, 2, 2), (3, 1, 'mention', 60, 504, 1, 5);
		INSERT INTO plein_held(member_id, kind, conversation_id, message_id, by_member, created_at, release_at) VALUES (1, 'reply', 51, 501, 2, 2, 9);`); err != nil {
		t.Fatal(err)
	}
	if err := Migrate(ctx, conn); err != nil {
		t.Fatal(err)
	}
	for q, want := range map[string]string{
		`SELECT group_concat(id || ':' || coalesce(workspace_id, '-') || ':' || author_label, ' ') FROM (SELECT * FROM messages ORDER BY id)`:               "500:-:Anna 501:-:Kees 502:2:Kees 503:1:Anna 504:1:Anna",
		`SELECT group_concat(account_id || ':' || conversation_id || ':' || seen_at, ' ') FROM (SELECT * FROM account_reads ORDER BY conversation_id)`:      "10:50:7 10:51:8",
		`SELECT group_concat(member_id || ':' || conversation_id, ' ') FROM conversation_reads`:                                                             "1:60",
		`SELECT group_concat(account_id || ':' || kind || ':' || conversation_id || ':' || message_id, ' ') FROM (SELECT * FROM scene_notices ORDER BY id)`: "20:mention:50:500 10:reply:51:501",
		`SELECT group_concat(id, ' ') FROM notices`:                            "3",
		`SELECT coalesce(member_id, '-') || ':' || account_id FROM plein_held`: "-:10",
	} {
		var got string
		if err := conn.QueryRow(q).Scan(&got); err != nil || got != want {
			t.Fatalf("%s = %q (%v), want %q", q, got, err, want)
		}
	}
	if _, err := conn.Exec(`INSERT INTO messages(conversation_id, workspace_id, body, card_json, created_at, updated_at) VALUES (50, NULL, '', '{"kind":"song","id":1}', 9, 9)`); err == nil {
		t.Fatal("a card without a band was accepted")
	}
	if _, err := conn.Exec(`UPDATE messages SET workspace_id = NULL WHERE id = 503`); err == nil {
		t.Fatal("a card lost its band")
	}
	// Both bands go: the person's words stay, under their name, with their account.
	if _, err := conn.Exec(`DELETE FROM workspaces`); err != nil {
		t.Fatal(err)
	}
	var left string
	conn.QueryRow(`SELECT group_concat(id || ':' || coalesce(author_id, '-') || ':' || author_account || ':' || author_label, ' ') FROM (SELECT * FROM messages ORDER BY id)`).Scan(&left)
	if left != "500:-:10:Anna 501:-:20:Kees" {
		t.Fatalf("after both bands went: %q", left)
	}
	var reads, notes int
	conn.QueryRow(`SELECT (SELECT count(*) FROM account_reads), (SELECT count(*) FROM scene_notices)`).Scan(&reads, &notes)
	if reads != 2 || notes != 2 {
		t.Fatalf("reads %d, notices %d after the bands went", reads, notes)
	}
	var ok string
	conn.QueryRow(`PRAGMA integrity_check`).Scan(&ok)
	var bad int
	conn.QueryRow(`SELECT count(*) FROM pragma_foreign_key_check`).Scan(&bad)
	if ok != "ok" || bad != 0 {
		t.Fatalf("integrity %q, foreign key problems %d", ok, bad)
	}
}
