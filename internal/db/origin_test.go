package db

import (
	"context"
	"database/sql"
	"path/filepath"
	"testing"
)

// Migration 0132 (0135 on master) gives existing recordings an origin from what they were:
// a session (and its takes) its event's kind, a home take thuis or idee,
// stems studio, the original the referentie, play-along tracks none.
func TestOriginMigration(t *testing.T) {
	ctx := context.Background()
	conn, err := sql.Open("sqlite", "file:"+filepath.Join(t.TempDir(), "old.db")+"?_pragma=foreign_keys(1)")
	if err != nil {
		t.Fatal(err)
	}
	defer conn.Close()
	if err := migrateTo(ctx, conn, 131); err != nil {
		t.Fatal(err)
	}
	if _, err := conn.Exec(`INSERT INTO workspaces(id, name) VALUES (1, 'Band');
		INSERT INTO members(id, workspace_id, display_name) VALUES (1, 1, 'Anna');
		INSERT INTO songs(id, workspace_id, title) VALUES (1, 1, 'Een');
		INSERT INTO events(id, workspace_id, day, part, kind) VALUES (1, 1, '2026-01-01', 'avond', 'optreden'), (2, 1, '2026-01-08', 'avond', 'repetitie');
		INSERT INTO recordings(id, workspace_id, day, uploaded_by, state, size, received, visibility, event_id) VALUES
		  (1,1,'2026-01-01',1,'draft',1,1,'private',1),
		  (2,1,'2026-01-08',1,'draft',1,1,'private',2),
		  (3,1,'2026-01-09',1,'draft',1,1,'private',NULL);
		INSERT INTO recordings(id, workspace_id, day, uploaded_by, state, size, received, visibility, source_id, source_chapter, source_rev) VALUES
		  (4,1,'2026-01-01',1,'published',1,1,'band',1,'a',2);
		INSERT INTO recordings(id, workspace_id, day, uploaded_by, state, size, received, visibility, kind, song_id) VALUES
		  (5,1,'2026-01-02',1,'draft',1,1,'private','home',1),
		  (6,1,'2026-01-02',1,'draft',1,1,'private','home',NULL),
		  (7,1,'2026-01-02',1,'draft',1,1,'private','stem',1),
		  (8,1,'2026-01-02',1,'draft',1,1,'private','original',1),
		  (9,1,'2026-01-02',1,'draft',1,1,'private','backing',1),
		  (10,1,'2026-01-02',1,'draft',1,1,'private','karaoke',1)`); err != nil {
		t.Fatal(err)
	}
	if err := Migrate(ctx, conn); err != nil {
		t.Fatal(err)
	}
	want := map[int64]string{1: "optreden", 2: "repetitie", 3: "repetitie", 4: "optreden", 5: "thuis", 6: "idee", 7: "studio", 8: "referentie", 9: "", 10: ""}
	for id, w := range want {
		var got string
		var master bool
		if err := conn.QueryRow(`SELECT origin, master FROM recordings WHERE id = ?`, id).Scan(&got, &master); err != nil {
			t.Fatal(err)
		}
		if got != w || master {
			t.Errorf("recording %d: origin %q master %v, want %q", id, got, master, w)
		}
	}
	if _, err := conn.Exec(`UPDATE recordings SET origin = 'podcast' WHERE id = 1`); err == nil {
		t.Error("an unknown origin was accepted")
	}
}
