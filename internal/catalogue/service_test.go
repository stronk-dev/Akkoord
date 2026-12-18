package catalogue

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

// Two invented recordings (the same export as the server's test stand-in).
const serviceExport = "QlpoOTFBWSZTWY19HskAAdl/19bwAYBAA//wJB9DMP/v3+AIAAQACAAACAAEAAhAAbwFUDSp7UTJtIDTTR6TIyAAMg0GgZDmAAmTAAmEwTCGAIwAcwAEyYAEwmCYQwBGABJIU8mgIaFNpphQZNPRPKeU9NTEAep04C4penDc+/IjPReJgxAwgapIANHVoZ3XIBeYqSQkhgE0OUuGn86xxCiXGOCvA7mz5wqBdQLGJhVoc9ERaLJsUYLuTfY52QdzxQP1H127HLsbK2dFwhdbGNhITZa4YxdwmBcd314cvKIqwTCsFTstwAsXhneL+PYmafD6VVCqFMKxMeNWvVv2Rsj3/A7cLrBSkLlkq0+N0c1tOsTEZEro3IuyoqE8VLCpprMkhR4xFmvdlspyZbaZQRQKcrH231OFhm6aV1E7IvxzdZXngaqqv8zOZAeOpgQRnLJKuCUFPqTNvcF0Ngo1oXxhb2G0UYXSPeV89R6NvvlQ/2u1VwYk68XnKLW+yg8m+4vwONgpIjtpaeYCbQ+Ao1ooI64hNDILTl5VgToZYhd8baKKacUv8Kea1xAeMK0xf06PFvvvkSNesT+GewVsHug9Ud88J6lAp1bcZEXcJ1aVeKdkBdvYK6HQVvQXuN3EQH/F3JFOFCQjX0eyQA=="

func serviceHTTP(t *testing.T) *http.Client {
	archive, err := base64.StdEncoding.DecodeString(serviceExport)
	if err != nil {
		t.Fatal(err)
	}
	return &http.Client{Transport: transport(func(r *http.Request) (*http.Response, error) {
		var b []byte
		switch r.URL.String() {
		case musicBase + "LATEST":
			b = []byte("20261201-000000")
		case musicBase + "20261201-000000/SHA256SUMS":
			b = []byte(fmt.Sprintf("%x *mbdump.tar.bz2", sha256.Sum256(archive)))
		case musicBase + "20261201-000000/mbdump.tar.bz2":
			b = archive
		default:
			// The chord datasets are prebuilt below; the worker's own refresh
			// loop may still try to fetch one while it is enabled. Refuse it
			// quietly; any other request is a test failure.
			if h := r.URL.Hostname(); h == "huggingface.co" || h == "zenodo.org" {
				return nil, fmt.Errorf("refused")
			}
			t.Errorf("unexpected request %s", r.URL)
			return nil, fmt.Errorf("refused")
		}
		return &http.Response{StatusCode: 200, Body: io.NopCloser(bytes.NewReader(b)), ContentLength: int64(len(b))}, nil
	})}
}

func call(t *testing.T, s *Service, op string, in any) ([]byte, string) {
	t.Helper()
	b, err := json.Marshal(in)
	if err != nil {
		t.Fatal(err)
	}
	return s.Handle(t.Context(), op, b)
}

// The worker path of the catalogue lifecycle: configure, build with the real
// download and import code, answer at the configured revision only, follow
// a narrowed configuration before any rebuild, drop and restart.
func TestServiceLifecycle(t *testing.T) {
	ctx, cancel := context.WithTimeout(t.Context(), 30*time.Second)
	defer cancel()
	var logs bytes.Buffer
	prior := slog.Default()
	slog.SetDefault(slog.New(slog.NewTextHandler(&logs, nil)))
	defer slog.SetDefault(prior)
	dir := filepath.Join(t.TempDir(), "catalogue")
	free := func(string) (uint64, bool) { return 45 << 30, true }
	s, err := OpenService(dir, 50<<30, free)
	if err != nil {
		t.Fatal(err)
	}
	s.HTTP = serviceHTTP(t)
	// Run starts each pass's builds in their own goroutines and waits for
	// them on exit: wait for it before the directory goes.
	ran := make(chan struct{})
	go func() { s.Run(ctx); close(ran) }()
	defer func() { cancel(); <-ran }()
	q := Query{Rev: 3, Artist: "De Proefband", Title: "Maan in mei"}
	if _, code := call(t, s, "records", q); code != "unavailable" {
		t.Fatal("answered before configure", code)
	}
	if _, code := call(t, s, "refresh", map[string]bool{"force": true}); code != "refused" {
		t.Fatal("refresh before configure", code)
	}
	c := Config{Rev: 3, MusicBrainz: true, Scope: "links", Cadence: "monthly"}
	// Hosts outside the compiled list are refused, even from the app.
	for _, bad := range []Source{
		{ID: "musicbrainz", URL: "https://example.invalid/fullexport/"},
		{ID: "musicbrainz", URL: "http://ftp.musicbrainz.org/pub/"},
		{ID: "choco", URL: "https://zenodo.org.example.invalid/x.zip", Digest: strings.Repeat("a", 32), Size: 10},
		{ID: "other", URL: "https://zenodo.org/x", Digest: strings.Repeat("a", 32), Size: 10},
	} {
		if _, code := call(t, s, "configure", Configure{Config: c, Manifest: []Source{bad}}); code != "refused" {
			t.Fatal("foreign source accepted", bad, code)
		}
	}
	if _, code := s.Handle(ctx, "configure", []byte(`{"config":{},"manifest":[],"extra":1}`)); code != "conflict" {
		t.Fatal("unknown field accepted", code)
	}
	if _, code := call(t, s, "configure", Configure{Config: c, Manifest: Manifest()}); code != "" {
		t.Fatal("configure", code)
	}
	var st Status
	for end := time.Now().Add(20 * time.Second); ; time.Sleep(20 * time.Millisecond) {
		b, code := call(t, s, "status", struct{}{})
		if code != "" || json.Unmarshal(b, &st) != nil {
			t.Fatal("status", code)
		}
		if st.Datasets[0].Rows > 0 && !st.Datasets[0].Running {
			break
		}
		if time.Now().After(end) {
			t.Fatalf("build did not finish: %+v", st)
		}
	}
	if !st.Configured || st.Rev != 3 || st.Datasets[0].Rows != 2 || st.Budget != 50<<30 || st.Used <= 0 {
		t.Fatalf("status %+v", st)
	}
	var recs []Recording
	b, code := call(t, s, "records", q)
	if code != "" || json.Unmarshal(b, &recs) != nil || len(recs) != 1 || recs[0].ISRC != "NLAKK2600001" {
		t.Fatal("records", code, string(b))
	}
	b, _ = call(t, s, "records", Query{Rev: 3, Title: "x", Spotify: "0AkkoordProefband00001"})
	if json.Unmarshal(b, &recs) != nil || len(recs) != 1 || recs[0].Title != "Zomeravondlied" {
		t.Fatal("spotify id", string(b))
	}
	if _, code := call(t, s, "records", Query{Rev: 2, Title: "Maan in mei"}); code != "stale" {
		t.Fatal("other revision answered", code)
	}
	if _, code := call(t, s, "records", Query{Rev: 3, Title: strings.Repeat("a", 641)}); code != "conflict" {
		t.Fatal("oversized query accepted", code)
	}
	if _, code := call(t, s, "status-all", nil); code != "conflict" {
		t.Fatal("unknown op", code)
	}
	if strings.Contains(logs.String(), "Maan") || strings.Contains(logs.String(), "Proefband") {
		t.Fatal("query text logged", logs.String())
	}

	// A chord set the next configuration no longer enables stops answering
	// at once, before any rebuild.
	charts, err := open(filepath.Join(dir, "chordonomicon.db"), "mode=rwc")
	if err != nil {
		t.Fatal(err)
	}
	if _, err = charts.Exec("CREATE TABLE charts(spotify TEXT PRIMARY KEY,id TEXT,chords TEXT) WITHOUT ROWID; INSERT INTO charts VALUES('0AkkoordProefband00001','c1','Am F C G')"); err != nil {
		t.Fatal(err)
	}
	charts.Close()
	c.Rev, c.Chordonomicon = 4, true
	if _, code := call(t, s, "configure", Configure{Config: c, Manifest: Manifest()}); code != "" {
		t.Fatal(code)
	}
	chordQ := Query{Rev: 4, Title: "Zomeravondlied", Spotify: "0AkkoordProefband00001"}
	var got []Chart
	b, _ = call(t, s, "charts", chordQ)
	if json.Unmarshal(b, &got) != nil || len(got) != 1 || got[0].ID != "c1" {
		t.Fatal("chart", string(b))
	}
	c.Rev, c.Chordonomicon = 5, false
	if _, code := call(t, s, "configure", Configure{Config: c, Manifest: Manifest()}); code != "" {
		t.Fatal(code)
	}
	chordQ.Rev = 5
	b, _ = call(t, s, "charts", chordQ)
	if string(b) != "[]" {
		t.Fatal("disabled chord set answered", string(b))
	}

	// Drop stops serving and removes the files. A restart keeps the rest.
	if _, code := call(t, s, "drop", map[string]string{"id": "musicbrainz"}); code != "" {
		t.Fatal("drop", code)
	}
	if _, err := os.Stat(filepath.Join(dir, "musicbrainz.db")); !os.IsNotExist(err) {
		t.Fatal("index left behind", err)
	}
	b, _ = call(t, s, "records", Query{Rev: 5, Title: "Maan in mei"})
	if string(b) != "[]" {
		t.Fatal("dropped dataset answered", string(b))
	}
	again, err := OpenService(dir, 50<<30, free)
	if err != nil {
		t.Fatal(err)
	}
	if cur := again.current(); !cur.Configured || cur.Config.Rev != 5 || cur.Config.MusicBrainz {
		t.Fatalf("restart lost the configuration: %+v", cur)
	}
	if _, err := OpenService("relative", 1, free); err == nil {
		t.Fatal("relative directory accepted")
	}
}

// A remote budget smaller than the admission floor refuses the build.
func TestServiceBudget(t *testing.T) {
	s, err := OpenService(t.TempDir(), 1<<30, func(string) (uint64, bool) { return 45 << 30, true })
	if err != nil {
		t.Fatal(err)
	}
	if free, ok := s.free(s.Dir); !ok || free > 1<<30 {
		t.Fatal("budget ignored", free)
	}
	s.state = remoteState{Configured: true, Config: Config{MusicBrainz: true, Scope: "links", Cadence: "monthly"}}
	s.HTTP = serviceHTTP(t)
	m := s.manager()
	if err := m.Refresh(t.Context(), true); err == nil || !strings.Contains(err.Error(), "insufficient") {
		t.Fatal("build beyond the catalogue budget", err)
	}
	// The worker's status lane carries the cause and the progress, so the
	// app shows a worker-built index like a local one.
	b, code := s.Handle(t.Context(), "status", []byte("{}"))
	var st Status
	if code != "" || json.Unmarshal(b, &st) != nil {
		t.Fatal(code, string(b))
	}
	d := st.Datasets[0]
	if d.Cause != "space" || !strings.Contains(d.Error, "Onvoldoende vrije ruimte") || d.Progress == nil || d.Progress.Phase != "resolve" || d.Progress.Steps != 7 {
		t.Fatalf("%+v %+v", d, d.Progress)
	}
}

func TestCleanRemoteRows(t *testing.T) {
	c := Config{MusicBrainz: true, ChoCo: true}
	recs := CleanRecords(c, []Recording{
		{Artist: "A", Title: "T", MBID: "0d3c5f2a-6b1e-4c2d-9a7f-1e2d3c4b5a60", Spotify: "https://evil.example/track/0AkkoordProefband00001",
			YouTube: "javascript:alert(1)", ISRC: "bad", Source: "Elders", Duration: -1},
		{Title: "T", MBID: "not-a-uuid"},
	})
	if len(recs) != 1 || recs[0].Spotify != "" || recs[0].YouTube != "" || recs[0].ISRC != "" || recs[0].Source != "MusicBrainz" || recs[0].Duration != 0 {
		t.Fatalf("%+v", recs)
	}
	recs = CleanRecords(c, []Recording{{Title: "T", MBID: "0d3c5f2a-6b1e-4c2d-9a7f-1e2d3c4b5a60", Spotify: spotifyBase + "0AkkoordProefband00001", YouTube: youtubeBase + "abcdefghijk"}})
	if recs[0].Spotify != spotifyBase+"0AkkoordProefband00001" || recs[0].YouTube != youtubeBase+"abcdefghijk" {
		t.Fatalf("%+v", recs)
	}
	if CleanRecords(Config{}, recs) != nil {
		t.Fatal("disabled MusicBrainz rows kept")
	}
	charts := CleanCharts(c, []Chart{
		{Source: "Chordonomicon", ID: "1", Spotify: spotifyBase + "0AkkoordProefband00001", Chords: []string{"Am"}},
		{Source: "ChoCo", ID: "isophonics/1", Chords: []string{"C", "<b>"}},
		{Source: "ChoCo", ID: "isophonics/2", Chords: []string{"C", "G7"}, License: "anything"},
	})
	if len(charts) != 1 || charts[0].ID != "isophonics/2" || charts[0].License != "CC BY 4.0" {
		t.Fatalf("%+v", charts)
	}
}
