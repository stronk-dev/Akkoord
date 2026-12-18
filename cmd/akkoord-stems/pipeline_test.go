//go:build linux || darwin

package main

import (
	"fmt"
	"net"
	"os"
	"os/exec"
	"path/filepath"
	"testing"
	"time"

	"github.com/stronk-dev/akkoord/internal/db"
	"github.com/stronk-dev/akkoord/internal/server"
	"github.com/stronk-dev/akkoord/internal/store"
)

// Optional integration test with real processes and no model downloads.
// The normal application test suite has no Python or ONNX dependency.
func TestStemsPipeline(t *testing.T) {
	python := os.Getenv("AKKOORD_TEST_STEMS_PYTHON")
	if python == "" {
		t.Skip("set AKKOORD_TEST_STEMS_PYTHON to the trial environment interpreter")
	}
	ctx := t.Context()
	check := func(err error) {
		t.Helper()
		if err != nil {
			t.Fatal(err)
		}
	}
	root := t.TempDir()
	input := filepath.Join(root, "1.wav")
	check(exec.CommandContext(ctx, "ffmpeg", "-v", "error", "-f", "lavfi", "-i", "sine=frequency=250:duration=2", "-ac", "2", input).Run())
	st, err := os.Stat(input)
	check(err)
	src, err := filepath.Abs("../../tools/stems")
	check(err)
	script := filepath.Join(root, "synthetic.py")
	check(os.WriteFile(script, []byte(fmt.Sprintf(`import sys
sys.path.insert(0,%q)
from test_trial import tiny_graph
from test_worker import FIXTURE
import weights
from pathlib import Path
for kind, model in weights.MODELS.items():
    path = Path(sys.argv[2]) / model.filename
    if not path.exists():
        tiny_graph(kind, path)
exec(FIXTURE)
`, src)), 0600))
	conn, err := db.Open(ctx, filepath.Join(root, "trial.db"))
	check(err)
	defer conn.Close()
	s := &store.Store{DB: conn}
	ws, err := s.CreateWorkspace(ctx, "Fixture")
	check(err)
	_, err = conn.Exec("INSERT INTO recordings(workspace_id,day,ext,state,size,received,duration,probed) VALUES(?,'2026-01-02','wav','draft',?,?,2,1)", ws, st.Size(), st.Size())
	check(err)
	token := filepath.Join(root, "token")
	check(os.WriteFile(token, []byte(credential), 0600))
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	check(err)
	addr := ln.Addr().String()
	check(ln.Close())
	bridge, err := server.StemsOption(addr, token, false)
	check(err)
	_, fp := server.FindFFmpeg("none", "")
	h := server.New(conn, server.WithRecordings(root, 1<<20), server.WithFFmpeg("", fp), bridge).(server.Handler)
	defer h.Close()
	c, err := newClient(addr, credential)
	check(err)
	mon := &fakeMonitor{veto: 2}
	r := runner{client: c, state: t.TempDir(), monitor: mon, python: python, script: script, models: root, beat: 100 * time.Millisecond}
	check(r.check(ctx, "cpu"))
	for attempt := 1; attempt <= 2; attempt++ {
		var j claim
		check(c.post(ctx, "/claim", "", map[string]bool{"short": true}, &j))
		if j.Lease == "" || j.Size != st.Size() {
			t.Fatal("missing pre-existing recording")
		}
		r.execute(ctx, j, "cpu")
		p, err := s.Parts(ctx, ws, 1, 0)
		check(err)
		if attempt == 1 {
			if p.State != "queued" || p.Key != "" {
				t.Fatal("forced yield should keep the source queued", p.State)
			}
			_, err = conn.Exec("UPDATE jobs SET not_before=0 WHERE kind='parts' AND failures=0")
			check(err)
		} else if p.State != "done" || len(p.Files) != 8 || p.Bytes == 0 || p.Model != "mel-ht-v1" {
			t.Fatal("incomplete set after resume", p.State)
		}
	}
}
