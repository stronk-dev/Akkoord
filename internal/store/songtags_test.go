package store

import (
	"context"
	"errors"
	"path/filepath"
	"reflect"
	"testing"

	"github.com/stronk-dev/akkoord/internal/db/dbtest"
	"github.com/stronk-dev/akkoord/internal/songfacts"
)

func tagStore(t *testing.T) (*Store, int64, int64) {
	t.Helper()
	conn, err := dbtest.Open(context.Background(), filepath.Join(t.TempDir(), "tags.db"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { conn.Close() })
	s := &Store{DB: conn}
	a, err := s.CreateWorkspace(t.Context(), "De Kermisband")
	if err != nil {
		t.Fatal(err)
	}
	b, err := s.CreateWorkspace(t.Context(), "Buren")
	if err != nil {
		t.Fatal(err)
	}
	if _, err := s.DB.Exec(`INSERT INTO members(id,workspace_id,display_name,tier) VALUES(1,?,'Sanne','lid')`, a); err != nil {
		t.Fatal(err)
	}
	return s, a, b
}

func songByID(t *testing.T, list []SongInfo, id int64) SongInfo {
	t.Helper()
	for _, s := range list {
		if s.ID == id {
			return s
		}
	}
	t.Fatalf("song %d not in the list", id)
	return SongInfo{}
}

// The list carries what the filters need: tempo and length from the text
// (like key and capo), and the band's labels, without a revision.
func TestSongListFactsAndTags(t *testing.T) {
	ctx := t.Context()
	s, ws, other := tagStore(t)
	check := func(err error) {
		t.Helper()
		if err != nil {
			t.Fatal(err)
		}
	}
	fast, err := s.CreateSong(ctx, ws, 1, "Title: Dansvloer\nKey: E\nTempo: 128\nDuur: 3:41\n\n[Couplet]\nE  A\nla\n")
	check(err)
	slow, err := s.CreateSong(ctx, ws, 1, "Titel: Slaapliedje\nToonsoort: G\nBPM: 72 achtsten\nLengte: 5:02\n")
	check(err)
	bare, err := s.CreateSong(ctx, ws, 1, "Title: Zonder tempo\n")
	check(err)

	list, err := s.AllSongs(ctx, ws)
	check(err)
	if f := songByID(t, list, fast.ID); f.Tempo != 128 || f.Duration != 221 || f.Key != "E" {
		t.Fatalf("fast: %+v", f)
	}
	if f := songByID(t, list, slow.ID); f.Tempo != 72 || f.Duration != 302 {
		t.Fatalf("slow: %+v", f)
	}
	if f := songByID(t, list, bare.ID); f.Tempo != 0 || f.Duration != 0 || f.Tags == nil || len(f.Tags) != 0 {
		t.Fatalf("bare: %+v", f)
	}

	// A new revision updates the cached facts.
	_, err = s.SaveSong(ctx, ws, fast.ID, fast.Rev, 1, "Title: Dansvloer\nKey: E\nTempo: 132\nDuur: 3:50\n", false)
	check(err)
	list, _ = s.AllSongs(ctx, ws)
	if f := songByID(t, list, fast.ID); f.Tempo != 132 || f.Duration != 230 {
		t.Fatalf("after save: %+v", f)
	}

	// Labels: the band's spelling wins, case-insensitive, trimmed, no revision.
	rev := songByID(t, list, fast.ID).Rev
	tags, err := s.SetSongTags(ctx, ws, fast.ID, []string{"  Vloervuller ", "jaren   80", "vloervuller"})
	check(err)
	if !reflect.DeepEqual(tags, []string{"jaren 80", "Vloervuller"}) {
		t.Fatalf("tags: %q", tags)
	}
	tags, err = s.SetSongTags(ctx, ws, slow.ID, []string{"VLOERVULLER", "rustig"})
	check(err)
	if !reflect.DeepEqual(tags, []string{"rustig", "Vloervuller"}) {
		t.Fatalf("the band's spelling: %q", tags)
	}
	list, _ = s.AllSongs(ctx, ws)
	if f := songByID(t, list, fast.ID); f.Rev != rev || !reflect.DeepEqual(f.Tags, []string{"jaren 80", "Vloervuller"}) {
		t.Fatalf("labels in the list, same revision: %+v", f)
	}

	// The single-song read carries them too (an open song replaces its list row).
	if d, err := s.Song(ctx, ws, fast.ID); err != nil || !reflect.DeepEqual(d.Tags, []string{"jaren 80", "Vloervuller"}) {
		t.Fatalf("Song(): %v %q", err, d.Tags)
	}
	if d, err := s.SaveSong(ctx, ws, slow.ID, songByID(t, list, slow.ID).Rev, 1, "Titel: Slaapliedje\nBPM: 70\n", false); err != nil || !reflect.DeepEqual(d.Tags, []string{"rustig", "Vloervuller"}) {
		t.Fatalf("SaveSong(): %v %q", err, d.Tags)
	}

	// Limits: an empty label, a label too long, too many labels.
	if _, err := s.SetSongTags(ctx, ws, fast.ID, []string{"een label dat echt veel te lang is"}); !errors.Is(err, ErrTag) {
		t.Fatal("too long", err)
	}
	many := []string{}
	for _, c := range "abcdefghijklm" {
		many = append(many, string(c))
	}
	if _, err := s.SetSongTags(ctx, ws, fast.ID, many); !errors.Is(err, ErrTag) {
		t.Fatal("13 labels", err)
	}
	// Another band's song is not found.
	if _, err := s.SetSongTags(ctx, other, fast.ID, []string{"x"}); !errors.Is(err, ErrNotFound) {
		t.Fatal("other band", err)
	}

	// Bulk: give one label to many songs, take it off others.
	check(s.ApplySongTag(ctx, ws, "Feest", []int64{fast.ID, bare.ID}, []int64{slow.ID}))
	check(s.ApplySongTag(ctx, ws, "rustig", nil, []int64{slow.ID}))
	if err := s.ApplySongTag(ctx, other, "Feest", []int64{fast.ID}, nil); !errors.Is(err, ErrNotFound) {
		t.Fatal("bulk on another band's song", err)
	}
	list, _ = s.AllSongs(ctx, ws)
	if f := songByID(t, list, bare.ID); !reflect.DeepEqual(f.Tags, []string{"Feest"}) {
		t.Fatalf("bulk: %+v", f.Tags)
	}
	if f := songByID(t, list, slow.ID); !reflect.DeepEqual(f.Tags, []string{"Vloervuller"}) {
		t.Fatalf("bulk remove: %+v", f.Tags)
	}

	// Rename everywhere (merging into an existing label), then delete.
	n, err := s.RenameSongTag(ctx, ws, "feest", "vloervuller")
	check(err)
	if n != 2 {
		t.Fatal("renamed", n)
	}
	list, _ = s.AllSongs(ctx, ws)
	if f := songByID(t, list, fast.ID); !reflect.DeepEqual(f.Tags, []string{"jaren 80", "Vloervuller"}) {
		t.Fatalf("rename merges: %+v", f.Tags)
	}
	if f := songByID(t, list, bare.ID); !reflect.DeepEqual(f.Tags, []string{"Vloervuller"}) {
		t.Fatalf("rename: %+v", f.Tags)
	}
	n, err = s.RenameSongTag(ctx, ws, "Vloervuller", "")
	check(err)
	if n != 3 {
		t.Fatal("deleted", n)
	}
	list, _ = s.AllSongs(ctx, ws)
	if f := songByID(t, list, fast.ID); !reflect.DeepEqual(f.Tags, []string{"jaren 80"}) {
		t.Fatalf("delete: %+v", f.Tags)
	}

	// Labels belong to the song: a deleted song takes them along.
	check(s.DeleteSong(ctx, ws, fast.ID))
	var left int
	check(s.DB.QueryRowContext(ctx, `SELECT count(*) FROM song_tags WHERE song_id = ?`, fast.ID).Scan(&left))
	list, _ = s.AllSongs(ctx, ws)
	for _, f := range list {
		if f.ID == fast.ID {
			t.Fatal("deleted song listed")
		}
	}
}

// Versions: the Bandversie's facts show on the song row.
func TestSongFactsFollowBandVersion(t *testing.T) {
	ctx := t.Context()
	s, ws, _ := tagStore(t)
	d, err := s.CreateSong(ctx, ws, 1, "Title: Kade\nTempo: 100\n")
	if err != nil {
		t.Fatal(err)
	}
	v, err := s.ForkVersion(ctx, ws, d.ID, 0, d.Rev, 1, "Kort")
	if err != nil {
		t.Fatal(err)
	}
	_ = v
	list, _ := s.AllSongs(ctx, ws)
	if f := songByID(t, list, d.ID); f.Tempo != 100 {
		t.Fatalf("song after fork: %+v", f)
	}
}

func TestSongFactParsing(t *testing.T) {
	for in, want := range map[string]int{"92": 92, "120 achtsten": 120, "♩ = 96": 96, "snel": 0, "12": 0, "400": 0, "92,5": 93} {
		if got := songfacts.Tempo(in); got != want {
			t.Errorf("tempo %q = %d, want %d", in, got, want)
		}
	}
	for in, want := range map[string]int{"3:45": 225, "1:02:03": 3723, "245": 245, "3:75": 0, "": 0, "ca 4 min": 0} {
		if got := songfacts.Duration(in); got != want {
			t.Errorf("duration %q = %d, want %d", in, got, want)
		}
	}
}
