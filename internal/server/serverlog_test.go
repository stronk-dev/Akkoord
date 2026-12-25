package server

import (
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/stronk-dev/akkoord/internal/laststop"
)

// A failed request carries an id in its header and JSON; the log line has
// the same id and the route pattern, never the path with its secret; Beheer's
// Logboek van de server keeps the warning (A2 OPR-14).
func TestRequestIDInErrorAndLog(t *testing.T) {
	old := slog.Default()
	slog.SetDefault(slog.New(LogHandler(slog.NewTextHandler(io.Discard, nil))))
	t.Cleanup(func() { slog.SetDefault(old) })
	mux := http.NewServeMux()
	mux.HandleFunc("GET /api/kijk/{token}", func(w http.ResponseWriter, r *http.Request) { serverErr(w, errors.New("disk on fire")) })
	mux.HandleFunc("GET /api/ok", func(w http.ResponseWriter, r *http.Request) { writeJSON(w, 200, map[string]bool{"ok": true}) })
	rec := httptest.NewRecorder()
	traced(mux, rec, httptest.NewRequest("GET", "/api/kijk/geheim-token-123", nil))
	id := rec.Header().Get(requestHeader)
	var body struct{ Error, Request string }
	json.Unmarshal(rec.Body.Bytes(), &body)
	if rec.Code != 500 || len(id) != 8 || strings.ContainsAny(id, "0123456789") || body.Request != id || body.Error != "internal error" {
		t.Fatalf("answer: %d %q %+v", rec.Code, id, body)
	}
	var got *LogEntry
	for _, e := range serverLog.newest() {
		if e.Request == id {
			got = &e
			break
		}
	}
	if got == nil || got.Level != "ERROR" || got.Msg != "request failed" || !strings.Contains(got.Attrs, "route=GET /api/kijk/{token}") ||
		!strings.Contains(got.Attrs, "disk on fire") || strings.Contains(got.Attrs, "geheim") {
		t.Fatalf("log entry: %+v", got)
	}
	if _, ok := inflight.Load(id); ok {
		t.Fatal("the request stays in flight after its answer")
	}
	ok := httptest.NewRecorder()
	traced(mux, ok, httptest.NewRequest("GET", "/api/ok", nil))
	if ok.Header().Get(requestHeader) == "" || ok.Header().Get(requestHeader) == id {
		t.Fatal("every answer has its own id")
	}
	slog.Info("not kept")
	if e := serverLog.newest()[0]; e.Msg == "not kept" {
		t.Fatal("info lines stay out of Beheer")
	}
}

// The ring keeps the last entries, newest first, and clips long values.
func TestServerLogRing(t *testing.T) {
	r := &logRing{}
	h := &ringHandler{next: slog.NewTextHandler(io.Discard, nil), ring: r}
	l := slog.New(h).With("machine", "kelder").WithGroup("s3")
	for i := 0; i < logKeep+5; i++ {
		l.Warn("slow", "bucket", strings.Repeat("x", 500))
	}
	got := r.newest()
	if len(got) != logKeep || !strings.HasPrefix(got[0].Attrs, "machine=kelder s3.bucket=xxx") || len([]rune(got[0].Attrs)) > 400 {
		t.Fatalf("ring: %d %q", len(got), got[0].Attrs)
	}
}

// The last unclean stop reaches Beheer: health and the server log; admins only.
func TestServerLogEndpoint(t *testing.T) {
	ts, st := setupWith(t, WithLastStop(&laststop.Stop{Started: 1700000000, At: 1700003600, Crash: "panic: boom"}))
	ws, err := st.CreateWorkspace(t.Context(), "Kwartet")
	if err != nil {
		t.Fatal(err)
	}
	admin := joined(t, ts, st, ws, "Nina")
	other := joined(t, ts, st, ws, "Lars")
	makeAdmin(t, st, admin)
	want(t, other.do("GET", "/api/admin/serverlog", nil, nil), 404)
	var v struct {
		Entries  []LogEntry
		LastStop *laststop.Stop `json:"last_stop"`
		Started  int64
	}
	want(t, admin.do("GET", "/api/admin/serverlog", nil, &v), 200)
	if v.LastStop == nil || v.LastStop.At != 1700003600 || v.LastStop.Crash != "panic: boom" || v.Started == 0 || v.Entries == nil {
		t.Fatalf("server log: %+v", v)
	}
	var h struct {
		LastStop *laststop.Stop `json:"last_stop"`
	}
	want(t, admin.do("GET", "/api/admin/health", nil, &h), 200)
	if h.LastStop == nil || h.LastStop.Started != 1700000000 {
		t.Fatalf("health: %+v", h)
	}
}
