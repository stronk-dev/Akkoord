package server

import (
	"bytes"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

// A restored photo or video is cleaned by the upload code: the location and
// other metadata never reach the stored original, a photo gets its copies,
// and what cannot be cleaned here waits hidden for mclean (V07).
func TestRestoredMedia(t *testing.T) {
	dir := t.TempDir()
	prepare := func(name string, b []byte) (RestoredMedia, string) {
		t.Helper()
		stem := filepath.Join(dir, ".import-"+name)
		if err := os.WriteFile(stem, b, 0o600); err != nil {
			t.Fatal(err)
		}
		out, err := PrepareMedia(stem, stem)
		if err != nil {
			t.Fatal(err)
		}
		if _, err := os.Stat(stem); err == nil {
			t.Fatal("the staged input must be consumed")
		}
		return out, stem
	}

	jpg, stem := prepare("photo", photoJPEG(t, 64, 48, 6))
	o, err := os.ReadFile(stem + ".o")
	if err != nil {
		t.Fatal(err)
	}
	for _, leak := range []string{"GPS", "Utrecht", "owner: Bas", "MotionPhoto"} {
		if bytes.Contains(o, []byte(leak)) {
			t.Fatalf("restored photo kept %q", leak)
		}
	}
	if jpg.Kind != "photo" || jpg.Ext != "jpg" || jpg.State != "ready" || jpg.Warn != "" || !jpg.Thumb || !jpg.Display ||
		jpg.Width != 48 || jpg.Height != 64 || jpg.TakenAt == 0 || strings.Join(jpg.Staged, "") != ".o.d.t" {
		t.Fatalf("photo %+v", jpg)
	}
	for _, s := range []string{".d", ".t"} {
		if _, err := os.Stat(stem + s); err != nil {
			t.Fatal("derived copy missing")
		}
	}
	if MediaFile(7, "jpg", ".o") != "7.o.jpg" || MediaFile(7, "jpg", ".d") != "7.d.jpg" || MediaFile(7, "jpg", ".t") != "7.t.jpg" {
		t.Fatal("stored names")
	}

	mov, stem := prepare("video", movFile())
	o, _ = os.ReadFile(stem + ".o")
	if mov.Kind != "video" || mov.State != "ready" || mov.Warn != "" || mov.Duration != 42.5 || mov.TakenAt == 0 || bytes.Contains(o, []byte("+52.0")) {
		t.Fatalf("video %+v", mov)
	}

	webm, _ := prepare("webm", []byte("\x1a\x45\xdf\xa3webm"))
	if webm.State != "processing" || webm.Warn != "meta" {
		t.Fatalf("a WebM cannot be cleaned in Go and must wait hidden: %+v", webm)
	}

	stem = filepath.Join(dir, ".import-text")
	os.WriteFile(stem, []byte("not a picture"), 0o600)
	if _, err := PrepareMedia(stem, stem); err == nil {
		t.Fatal("an unreadable file was accepted")
	}

	if ext, _ := SniffRecording([]byte("fLaC....")); ext != "flac" {
		t.Fatal("sniff")
	}
	if ext, _ := SniffRecording([]byte("%PDF-1.4")); ext != "" {
		t.Fatal("a PDF is not a recording")
	}
}

// The edit document of a restored recording follows the app's own edit rule.
func TestRestoredEdit(t *testing.T) {
	songs := map[int64]bool{21: true}
	ch, sk, err := RestoredEdit("Repetitie", "2026-01-03", "avond", "published", 10, -1.5,
		[]byte(`[{"id":"aaaa1111","start":0,"end":4,"title":"Light","song":21,"marks":[{"t":1.5,"label":"solo"}]}]`), []byte(`[{"start":4,"end":5}]`), songs)
	if err != nil || string(ch) != `[{"id":"aaaa1111","start":0,"end":4,"title":"Light","song":21,"marks":[{"t":1.5,"label":"solo"}]}]` || string(sk) != `[{"start":4,"end":5}]` {
		t.Fatalf("%s %s %v", ch, sk, err)
	}
	for name, c := range map[string][]any{
		"unknown song": {"Repetitie", "2026-01-03", "published", 10.0, 0.0, `[{"id":"a1","start":0,"end":4,"title":"x","song":99}]`},
		"missing id":   {"Repetitie", "2026-01-03", "published", 10.0, 0.0, `[{"start":0,"end":4,"title":"x"}]`},
		"past the end": {"Repetitie", "2026-01-03", "published", 2.0, 0.0, `[{"id":"a1","start":0,"end":4,"title":"x"}]`},
		"bad state":    {"Repetitie", "2026-01-03", "uploading", 10.0, 0.0, `[]`},
		"bad day":      {"Repetitie", "3 jan", "draft", 10.0, 0.0, `[]`},
		"gain":         {"Repetitie", "2026-01-03", "draft", 10.0, 30.0, `[]`},
		"unclean name": {"Re\x00petitie", "2026-01-03", "draft", 10.0, 0.0, `[]`},
	} {
		if _, _, err := RestoredEdit(c[0].(string), c[1].(string), "", c[2].(string), c[3].(float64), c[4].(float64), []byte(c[5].(string)), []byte(`[]`), songs); err == nil {
			t.Fatalf("%s: accepted", name)
		}
	}
}
