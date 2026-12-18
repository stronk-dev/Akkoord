package catalogue

import (
	"archive/tar"
	"archive/zip"
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/base64"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

const track = "0A23BCdefG0123456789AB"

func TestCatalogueMusic(t *testing.T) {
	for _, scope := range []string{"links", "all"} {
		dir := t.TempDir()
		ctx := t.Context()
		db, err := open(filepath.Join(dir, "musicbrainz.db"), "mode=rwc")
		if err != nil {
			t.Fatal(err)
		}
		if _, err = db.Exec("ATTACH DATABASE ':memory:' AS stage"); err != nil {
			t.Fatal(err)
		}
		tx, err := db.BeginTx(ctx, nil)
		if err != nil {
			t.Fatal(err)
		}
		var buf bytes.Buffer
		tw := tar.NewWriter(&buf)
		for name, data := range map[string]string{
			"recording":       "3\tmbid-sample\tMaan in mei\t12\t131955\n4\tother\tMiddernacht\t12\t\\N\n",
			"artist_credit":   "12\tMuzikanten\n",
			"isrc":            "99\t3\tNLABC2612345\n",
			"l_recording_url": "1\t9\t3\t45\n2\t9\t3\t46\n",
			"url":             "45\tfoo\t" + spotifyBase + track + "?si=secret\n46\tbar\thttps://youtu.be/abcd1234XYZ\n",
		} {
			if err = tw.WriteHeader(&tar.Header{Name: "mbdump/" + name, Size: int64(len(data)), Mode: 0600}); err != nil {
				t.Fatal(err)
			}
			if _, err = io.WriteString(tw, data); err != nil {
				t.Fatal(err)
			}
		}
		if err = tw.Close(); err != nil {
			t.Fatal(err)
		}
		if err = music(ctx, tx, &buf, scope, nil); err != nil {
			t.Fatal(err)
		}
		if err = tx.Commit(); err != nil {
			t.Fatal(err)
		}
		db.Close()
		c := Config{MusicBrainz: true}
		rr := Records(ctx, dir, c, "Muzikanten", "Maan in mei", "")
		if len(rr) != 1 || rr[0].Duration != 132 || rr[0].Spotify != spotifyBase+track || rr[0].ISRC != "NLABC2612345" || rr[0].YouTube != "https://www.youtube.com/watch?v=abcd1234XYZ" {
			t.Fatalf("joined row: %+v", rr)
		}
		if got := Records(ctx, dir, c, "", "", track); len(got) != 1 || got[0].MBID != "mbid-sample" {
			t.Fatal(got)
		}
		if got := Records(ctx, dir, c, "", "Middernacht", ""); (len(got) > 0) != (scope == "all") {
			t.Fatalf("scope %s: %v", scope, got)
		}
		if got := Records(ctx, dir, Config{}, "", "", track); len(got) != 0 {
			t.Fatal("disabled index readable")
		}
	}
}

func TestCatalogueChords(t *testing.T) {
	dir := t.TempDir()
	ctx := t.Context()
	csv := filepath.Join(dir, "chord.csv")
	if err := os.WriteFile(csv, []byte("id,chords,spotify_song_id\n1,\"<verse> Cs\nAmin E/Gs\","+track+"\n2,C D,null\n"), 0600); err != nil {
		t.Fatal(err)
	}
	if rows, err := build(ctx, "chordonomicon", "", csv, filepath.Join(dir, "chordonomicon.db"), nil); err != nil || rows != 1 {
		t.Fatal(rows, err)
	}
	c := Config{Chordonomicon: true}
	for _, bad := range []string{"", track[:21], "https://example.net/track/" + track, "https://open.spotify.com/album/" + track} {
		if got := Charts(ctx, dir, c, "a", "b", bad); len(got) != 0 {
			t.Fatal("unexpected id match", bad)
		}
	}
	got := Charts(ctx, dir, c, "a", "b", spotifyBase+track+"?si=context")
	if len(got) != 1 || strings.Join(got[0].Chords, " ") != "C# Am E/G#" || got[0].License != "CC BY-NC 4.0" {
		t.Fatalf("chords: %+v", got)
	}
	chocoPath := filepath.Join(dir, "choco.zip")
	file, err := os.Create(chocoPath)
	if err != nil {
		t.Fatal(err)
	}
	z := zip.NewWriter(file)
	for _, p := range []string{"isophonics", "mozart-piano-sonatas", "jaah", "chordify", "unknown"} {
		w, err := z.Create("project/partitions/" + p + "/choco/jams/row_1.jams")
		if err != nil {
			t.Fatal(err)
		}
		if _, err = io.WriteString(w, `{"file_metadata":{"title":"Licht"},"sandbox":{"performers":["Band"]},"annotations":[{"namespace":"chord","data":[{"value":"N"},{"value":"F:min"},{"value":"G:7"}]}]}`); err != nil {
			t.Fatal(err)
		}
	}
	if err = z.Close(); err != nil {
		t.Fatal(err)
	}
	file.Close()
	if n, err := build(ctx, "choco", "", chocoPath, filepath.Join(dir, "choco.db"), nil); err != nil || n != 1 {
		t.Fatal(n, err)
	}
	c.ChoCo = true
	got = Charts(ctx, dir, c, "Band", "licht", "")
	if len(got) != 1 || got[0].Source != "ChoCo" || strings.Join(got[0].Chords, " ") != "Fm G7" {
		t.Fatalf("ChoCo: %+v", got)
	}
}

type transport func(*http.Request) (*http.Response, error)

func (f transport) RoundTrip(r *http.Request) (*http.Response, error) { return f(r) }
func TestCatalogueRefresh(t *testing.T) {
	ctx := t.Context()
	dir := t.TempDir()
	c := Config{}
	calls := 0
	h := &http.Client{Transport: transport(func(r *http.Request) (*http.Response, error) {
		calls++
		if r.Header.Get("Range") != "bytes=2-" || r.Header.Get("User-Agent") == "" {
			t.Fatal(r.Header)
		}
		return &http.Response{StatusCode: 206, Body: io.NopCloser(strings.NewReader("cd")), ContentLength: 2, Header: http.Header{"Content-Range": {"bytes 2-3/4"}}}, nil
	})}
	m := Manager{Dir: dir, HTTP: h, Free: func(string) (uint64, bool) { return 1, true }, Config: func(context.Context) (Config, error) { return c, nil }}
	if err := m.Refresh(ctx, false); err != nil || calls != 0 {
		t.Fatal("disabled", err)
	}
	c.ChoCo = true
	if err := m.Refresh(ctx, true); !errors.Is(err, errSpace) || calls != 0 {
		t.Fatal("space guard", err)
	}
	if m.Status(ctx)[2].Error == "" {
		t.Fatal("failed status absent")
	}
	unlock, err := m.lock(ctx, "choco")
	if err != nil {
		t.Fatal(err)
	}
	if err = m.Refresh(ctx, true); err == nil {
		t.Fatal("overlapping refresh")
	}
	unlock()
	path := filepath.Join(dir, "download")
	r := release{musicBase + "fixture", fmt.Sprintf("%x", sha256.Sum256([]byte("abcd"))), 4}
	if err = os.WriteFile(path, []byte("ab"), 0600); err != nil {
		t.Fatal(err)
	}
	if err = download(ctx, h, r, path, nil); err != nil {
		t.Fatal(err)
	}
	if err = download(ctx, h, r, path, nil); err != nil || calls != 1 {
		t.Fatal("repeat download", err)
	}
	if err = os.WriteFile(path, []byte("XY"), 0600); err != nil {
		t.Fatal(err)
	}
	if err = download(ctx, h, r, path, nil); err == nil {
		t.Fatal("checksum mismatch accepted")
	}
	if _, err = fetch(ctx, h, "https://example.invalid/", 0); err == nil {
		t.Fatal("external download permitted")
	}
}

const lifecycleArchive = "QlpoOTFBWSZTWThPZLgAAQLfgcqwQAL/oDgXQwD/r95QAARYCDAA2bMMqnlPajU8oAANBmjUDQDINFNTTNAJgTTAmj0JpiAMJKTUzKZGg000AADQaAyc6uW9t1FiYiQgATHCEhsxhmqQxFwRLNDE0TkPQkMBFM7ujHj+7nogKakUIhQ9ghRIYiAJjmpV/VggQfNJkaUU/0AbjFq3CtdCxko+LK6QgEk7SG3kbJQt5EqOxwpQRYVGE8FkR61oR08A1UDtSsLrIUAyTvEIn2rmHyq8veGW0Cy3U6wjDncbnwZiFEV1jpaHNInkCGOFjwWYkTxyWIzxyaEgP4u5IpwoSBwnslwA"

// A synthetic five-table tar.bz2 with a single recording. Go has a bzip2
// reader but no writer. No network connection or codec tools are needed.
func TestCatalogueLifecycle(t *testing.T) {
	ctx := t.Context()
	archive, err := base64.StdEncoding.DecodeString(lifecycleArchive)
	if err != nil {
		t.Fatal(err)
	}
	c := Config{MusicBrainz: true, Scope: "links", Cadence: "monthly"}
	calls := 0
	invalid := false
	h := &http.Client{Transport: transport(func(r *http.Request) (*http.Response, error) {
		calls++
		var b []byte
		switch r.URL.String() {
		case musicBase + "LATEST":
			b = []byte("20261216-002810")
		case musicBase + "20261216-002810/SHA256SUMS":
			digest := sha256.Sum256(archive)
			if invalid {
				digest[0]++
			}
			b = []byte(fmt.Sprintf("%x *mbdump.tar.bz2", digest))
		case musicBase + "20261216-002810/mbdump.tar.bz2":
			b = archive
		default:
			t.Fatalf("unexpected request %s", r.URL)
		}
		return &http.Response{StatusCode: 200, Body: io.NopCloser(bytes.NewReader(b)), ContentLength: int64(len(b))}, nil
	})}
	m := Manager{Dir: t.TempDir(), HTTP: h, Free: func(string) (uint64, bool) { return 45 << 30, true }, Config: func(context.Context) (Config, error) { return c, nil }}
	if err = m.Refresh(ctx, false); err != nil {
		t.Fatal(err)
	}
	d := m.Status(ctx)[0]
	if d.Rows != 1 || d.Disk <= 0 || d.Download != int64(len(archive)) || d.Running || d.Last == 0 || d.Error != "" {
		t.Fatal(d)
	}
	if err = m.Refresh(ctx, false); err != nil || calls != 3 {
		t.Fatal("cadence", err, calls)
	}
	// An index from before every Spotify link was kept rebuilds once at the
	// next refresh, within its cadence and from the same release.
	old := m.state("musicbrainz")
	old.Scope = "links"
	if err = m.save(old); err != nil {
		t.Fatal(err)
	}
	if err = m.Refresh(ctx, false); err != nil || calls <= 3 || m.state("musicbrainz").Scope != "links:"+musicbrainzFormat {
		t.Fatal("format rebuild", err, calls, m.state("musicbrainz").Scope)
	}
	if db := reader(m.Dir, "musicbrainz"); db == nil {
		t.Fatal("no index")
	} else {
		var n int
		err := db.QueryRow("SELECT count(*) FROM spotify_links").Scan(&n)
		db.Close()
		if err != nil {
			t.Fatal("spotify_links missing after the rebuild", err)
		}
	}
	rebuilt := calls
	if err = m.Refresh(ctx, false); err != nil || calls != rebuilt {
		t.Fatal("rebuilt index refreshed again", err, calls)
	}
	invalid = true
	if err = m.Refresh(ctx, true); err == nil {
		t.Fatal("corrupt replacement accepted")
	}
	if rr := Records(ctx, m.Dir, c, "Muzikanten", "Maan", ""); len(rr) != 1 || rr[0].Duration != 95 {
		t.Fatal("lost previous snapshot", rr)
	}
}
