package main

import (
	"bytes"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/stronk-dev/akkoord/internal/db/dbtest"
	"github.com/stronk-dev/akkoord/internal/store"
)

func TestAdminUpdateWire(t *testing.T) {
	path := filepath.Join(t.TempDir(), "private app.db")
	var out bytes.Buffer
	run := func(action, body string) error {
		out.Reset()
		return adminUpdate([]string{action, "-data", path}, strings.NewReader(body), &out)
	}
	if run("status", "{}") == nil {
		t.Fatal("opened missing app")
	}
	if _, err := os.Stat(path); !os.IsNotExist(err) {
		t.Fatal("created a database")
	}
	conn, err := dbtest.Open(t.Context(), path)
	if err != nil {
		t.Fatal(err)
	}
	defer conn.Close()
	// deploy/update.mjs, JSON.stringify(offer). The action travels as argv.
	body := fmt.Sprintf(`{"tag":"v2030.02.01","commit":"%s","manifest":"%s","installation":"local-one","artifact":"%s","expires":%d,"newer":true,"targets":["app","disk"],"notes":"Volume controls"}`, strings.Repeat("a", 40), strings.Repeat("b", 64), strings.Repeat("c", 64), time.Now().Unix()+3000)
	for _, bad := range []string{strings.Replace(body, "v2030.02.01", "master", 1), strings.Replace(body, "disk", "app", 1), strings.Replace(body, "disk", "/private/key", 1), strings.Replace(body, "manifest", "secret", 1), body + "{}"} {
		if run("publish", bad) == nil || out.Len() != 0 {
			t.Fatal("accepted invalid request")
		}
	}
	if err = run("publish", body); err != nil {
		t.Fatal(err)
	}
	var status store.UpdateStatus
	if err = json.Unmarshal(out.Bytes(), &status); err != nil || len(status.Plan) != 64 || status.Tag != "v2030.02.01" || status.Newer != true || status.Reason != "approval" || len(status.Targets) != 2 {
		t.Fatalf("status: %v %v", out.String(), err)
	}
	for _, hidden := range []string{"commit", "manifest", "artifact", "installation", "reservation"} {
		if strings.Contains(out.String(), hidden) {
			t.Fatal("private evidence in status", hidden)
		}
	}
	if err = run("policy", `{"auto":false,"hold":true,"from":"00:00","until":"23:59","timezone":"UTC"}`); err != nil {
		t.Fatal(err)
	}
	if err = run("approve", fmt.Sprintf(`{"plan":"%s"}`, status.Plan)); err != nil {
		t.Fatal(err)
	}
	if err = run("reserve", fmt.Sprintf(`{"plan":"%s","target":"app"}`, status.Plan)); err != nil || !strings.Contains(out.String(), `"reason":"hold"`) {
		t.Fatal("manual hold ignored", err)
	}
	if _, err = conn.Exec("PRAGMA user_version=1"); err != nil {
		t.Fatal(err)
	}
	if run("status", "{}") == nil {
		t.Fatal("wrong schema accepted")
	}
	var n int
	if err = conn.QueryRow("PRAGMA user_version").Scan(&n); err != nil || n != 1 {
		t.Fatal("status migrated app")
	}
}
