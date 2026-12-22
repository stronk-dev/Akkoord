package db

import (
	"context"
	"path/filepath"
	"strings"
	"testing"
)

// The CHECK widenings and table rebuilds chain in migration order: on a
// fresh database every kind added along the way is still allowed, and no
// half-finished rebuild is left behind.
func TestChecksAfterAllMigrations(t *testing.T) {
	ctx := context.Background()
	conn, err := Open(ctx, filepath.Join(t.TempDir(), "fresh.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer conn.Close()
	schema := func(table string) string {
		var def string
		if err := conn.QueryRow(`SELECT sql FROM sqlite_schema WHERE type = 'table' AND name = ?`, table).Scan(&def); err != nil {
			t.Fatalf("%s: %v", table, err)
		}
		return def
	}
	want := map[string][]string{
		"scene_notices": {"'release'", "'live'", "'post'", "'mention'", "'reply'", "'dm'", "'inval'", "'samen'", "'server'", "'vraag'"},
		"notices":       {"'release'", "'opheffen'", "'plein'", "'leerlijst'", "'vraag'", "'invullen'", "'fotos'", "'stil'"},
		"conversations": {"'kanaal'", "'post'"},
		"reports":       {"'auteursrecht'"},
	}
	for table, kinds := range want {
		def := schema(table)
		for _, k := range kinds {
			if !strings.Contains(def, k) {
				t.Errorf("%s: %s missing from its CHECKs", table, k)
			}
		}
	}
	if def := schema("messages"); strings.Contains(def, "workspace_id    INTEGER NOT NULL") {
		t.Error("messages.workspace_id is still NOT NULL")
	}
	rows, err := conn.Query(`SELECT name FROM sqlite_schema WHERE type = 'table' AND (name LIKE '%\_new' ESCAPE '\' OR name LIKE '%\_old' ESCAPE '\')`)
	if err != nil {
		t.Fatal(err)
	}
	for rows.Next() {
		var n string
		rows.Scan(&n)
		t.Errorf("left over from a rebuild: %s", n)
	}
	rows.Close()
	var bad int
	if err := conn.QueryRow(`SELECT count(*) FROM pragma_foreign_key_check`).Scan(&bad); err != nil || bad != 0 {
		t.Errorf("foreign key check: %d (%v)", bad, err)
	}
	var ok string
	if err := conn.QueryRow(`PRAGMA integrity_check`).Scan(&ok); err != nil || ok != "ok" {
		t.Errorf("integrity: %s (%v)", ok, err)
	}
}
