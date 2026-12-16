package db

import (
	"context"
	"database/sql"
	"path/filepath"
	"testing"
)

func TestJudgeMigration(t *testing.T) {
	ctx := context.Background()
	conn, err := sql.Open("sqlite", "file:"+filepath.Join(t.TempDir(), "old.db")+"?_pragma=foreign_keys(1)")
	if err != nil {
		t.Fatal(err)
	}
	defer conn.Close()
	if err := migrateTo(ctx, conn, 64); err != nil {
		t.Fatal(err)
	}
	if _, err := conn.Exec(`INSERT INTO workspaces(id, name) VALUES (1, 'Band');
		INSERT INTO members(id, workspace_id, display_name) VALUES (1, 1, 'Anna');
		INSERT INTO songs(id, workspace_id, title) VALUES (1, 1, 'Een');
		INSERT INTO recordings(id, workspace_id, day, uploaded_by, state, size, received, visibility, chapters_json)
		  VALUES (1,1,'2026-01-01',1,'published',128,128,'band','[{"id":"a","song":1},{"id":"b","song":1}]');
		INSERT INTO recordings(id, workspace_id, day, uploaded_by, state, size, received, visibility, source_id, source_chapter, source_rev)
		  VALUES (2,1,'2026-01-01',1,'published',64,64,'band',1,'a',5);
		INSERT INTO song_refs(workspace_id,song_id,recording_id,set_by,set_at) VALUES (1,1,1,1,100);
		INSERT INTO notices(member_id,kind,day,what,created_at,read_at) VALUES (1,'event','2026-01-01','moved:repetitie',101,102)`); err != nil {
		t.Fatal(err)
	}
	if err := Migrate(ctx, conn); err != nil {
		t.Fatal(err)
	}
	var ok bool
	err = conn.QueryRow(`SELECT (SELECT count(DISTINCT judge_origin)=1 AND min(length(judge_origin))=32 FROM recordings)
		AND (SELECT chapter='a' FROM song_refs WHERE song_id=1)
		AND (SELECT day='2026-01-01' AND what='moved:repetitie' AND read_at=102 FROM notices WHERE kind='event')`).Scan(&ok)
	if err != nil || !ok {
		t.Fatalf("existing take, reference or notice changed: %v", err)
	}
}
