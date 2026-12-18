package catalogue

import (
	"archive/tar"
	"bytes"
	"io"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"
)

// Invented ids. The album track is the song's own link; Chordonomicon only
// knows the single, which a MusicBrainz recording with the same title and
// artist links. A third track only Spotify's own search names.
const (
	albumTrack  = "AAAAAAAAAAAAAAAAAAAAA1"
	singleTrack = "BBBBBBBBBBBBBBBBBBBBB2"
	searchTrack = "CCCCCCCCCCCCCCCCCCCCC3"
	coverTrack  = "DDDDDDDDDDDDDDDDDDDDD4"
	// A second track of the album recording (a reissue): records shows only
	// albumTrack, spotify_links keeps both.
	reissueTrack = "000000000000000000000E"
)

func musicFixture(t *testing.T, dir string) {
	t.Helper()
	db, err := open(filepath.Join(dir, "musicbrainz.db"), "mode=rwc")
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	if _, err = db.Exec("ATTACH DATABASE ':memory:' AS stage"); err != nil {
		t.Fatal(err)
	}
	tx, err := db.Begin()
	if err != nil {
		t.Fatal(err)
	}
	var buf bytes.Buffer
	tw := tar.NewWriter(&buf)
	for name, data := range map[string]string{
		"recording": "1\tmb-album\tZomer regen\t7\t200000\n" +
			"2\tmb-single\tZomer Regen (single version)\t7\t190000\n" +
			"3\tmb-cover\tZomer regen\t8\t210000\n",
		"artist_credit":   "7\tThe Voorbeelden\n8\tAndere Band\n",
		"isrc":            "",
		"l_recording_url": "1\t9\t1\t41\n2\t9\t2\t42\n3\t9\t3\t43\n4\t9\t1\t44\n",
		"url":             "41\ta\t" + spotifyBase + albumTrack + "\n42\tb\t" + spotifyBase + singleTrack + "\n43\tc\t" + spotifyBase + coverTrack + "\n44\td\t" + spotifyBase + reissueTrack + "\n",
	} {
		if err = tw.WriteHeader(&tar.Header{Name: "mbdump/" + name, Size: int64(len(data)), Mode: 0600}); err != nil {
			t.Fatal(err)
		}
		if _, err = io.WriteString(tw, data); err != nil {
			t.Fatal(err)
		}
	}
	tw.Close()
	if err = music(t.Context(), tx, &buf, "all", nil); err != nil {
		t.Fatal(err)
	}
	if err = tx.Commit(); err != nil {
		t.Fatal(err)
	}
}

func TestSearchChartsPaths(t *testing.T) {
	dir := t.TempDir()
	ctx := t.Context()
	musicFixture(t, dir)
	csv := filepath.Join(dir, "chord.csv")
	rows := "id,chords,release_date,genres,decade,rock_genre,artist_id,main_genre,spotify_song_id,spotify_artist_id\n" +
		"11,<intro_1> G <verse_1> G D Emin C <chorus_1> C D G <verse_2> G D Emin C,1999,,,,artist_1,," + singleTrack + ",x\n" +
		"12,<verse_1> Amin F,2001,,,,artist_2,," + searchTrack + ",x\n" +
		"13,<verse_1> E A,2001,,,,artist_3,," + coverTrack + ",x\n" +
		"14,<verse_1> D G,2005,,,,artist_1,," + reissueTrack + ",x\n"
	if err := os.WriteFile(csv, []byte(rows), 0600); err != nil {
		t.Fatal(err)
	}
	if n, err := build(ctx, "chordonomicon", "", csv, filepath.Join(dir, "chordonomicon.db"), nil); err != nil || n != 4 {
		t.Fatal(n, err)
	}
	c := Config{MusicBrainz: true, Chordonomicon: true}

	// The song's own link is not in Chordonomicon: before, nothing.
	got, tried := SearchCharts(ctx, dir, c, ChartQuery{Spotify: albumTrack})
	if len(got) != 0 || !tried.Own {
		t.Fatalf("own track only: %+v", got)
	}
	// Same title and artist, folded (case, "The", brackets): the single,
	// and the reissue that only spotify_links keeps for the album recording.
	got, tried = SearchCharts(ctx, dir, c, ChartQuery{Artist: "voorbeelden", Title: "zomer regen", Spotify: albumTrack})
	if len(got) != 2 || got[0].ID != "14" || got[1].ID != "11" || got[1].Via != "musicbrainz" || got[1].Match != "waarschijnlijk" || tried.MusicBrainz != 3 {
		t.Fatalf("musicbrainz path: %+v %+v", got, tried)
	}
	got = got[1:]
	want := []Part{{"intro", 1, []string{"G"}}, {"verse", 1, []string{"G", "D", "Em", "C"}}, {"chorus", 1, []string{"C", "D", "G"}}, {"verse", 2, []string{"G", "D", "Em", "C"}}}
	if !reflect.DeepEqual(got[0].Parts, want) || strings.Join(got[0].Chords, " ") != "G G D Em C C D G G D Em C" {
		t.Fatalf("parts: %+v", got[0])
	}
	// Another artist's recording with the same title never counts.
	for _, ch := range got {
		if ch.ID == "13" {
			t.Fatal("cover by another artist matched")
		}
	}
	// A track Spotify's search proved: tried after MusicBrainz.
	got, tried = SearchCharts(ctx, dir, c, ChartQuery{Artist: "The Voorbeelden", Title: "Zomer Regen", Candidates: []string{searchTrack, singleTrack}})
	if len(got) != 3 || got[1].ID != "11" || got[2].ID != "12" || got[2].Via != "spotify-search" || tried.Search != 2 {
		t.Fatalf("search path: %+v", got)
	}
	// Without an artist the title alone proves nothing.
	if got, _ := SearchCharts(ctx, dir, c, ChartQuery{Title: "Zomer Regen"}); len(got) != 0 {
		t.Fatalf("title only: %+v", got)
	}
	// The worker's clean step keeps parts and paths, and never lets a
	// title path claim zeker.
	got, _ = SearchCharts(ctx, dir, c, ChartQuery{Artist: "The Voorbeelden", Title: "Zomer Regen"})
	got[0].Match = "zeker"
	clean := CleanCharts(c, got)
	if len(clean) != 2 || clean[0].Match != "twijfel" || len(clean[1].Parts) != 4 || clean[1].Via != "musicbrainz" {
		t.Fatalf("clean: %+v", clean)
	}
	// Any of a recording's tracks finds it, and the row shows that track.
	recs := Records(ctx, dir, c, "", "", spotifyBase+reissueTrack)
	if len(recs) != 1 || recs[0].MBID != "mb-album" || recs[0].Spotify != spotifyBase+reissueTrack {
		t.Fatalf("records by a second link: %+v", recs)
	}
	if recs := Records(ctx, dir, c, "", "", spotifyBase+albumTrack); len(recs) != 1 || recs[0].MBID != "mb-album" {
		t.Fatalf("records by the first link: %+v", recs)
	}
}

func TestTaggedProgression(t *testing.T) {
	for in, want := range map[string]string{
		"<intro_1> C <verse_1> F Amin <verse_1> <chorus_02> G": "<intro_1> C <verse_1> F Am <chorus_2> G",
		"G <outro> Dmin <odd_1> C":                             "G <outro_1> Dm C",
		"<verse_1> N.C.":                                       "",
	} {
		if got := tagged(strings.Fields(in)); got != want {
			t.Errorf("%q: %q, want %q", in, got, want)
		}
	}
	chords, ps := parts("C <verse_1> F G")
	if strings.Join(chords, " ") != "C F G" || len(ps) != 2 || ps[0].Kind != "intro" || ps[0].N != 0 || len(ps[1].Chords) != 2 {
		t.Fatalf("lead chords: %+v", ps)
	}
}

func TestNorm(t *testing.T) {
	for _, pair := range [][2]string{{"Hotel California (The Eagles)", "hotel california"}, {"Karma Police - 2017 Remaster", "Karma Police"}, {"Under the Bridge", "under the bridge"}} {
		if Norm(pair[0], true) != Norm(pair[1], true) {
			t.Errorf("%q != %q", pair[0], pair[1])
		}
	}
	if Norm("The Eagles", false) != Norm("Eagles", false) || Norm("Simon & Garfunkel", false) != Norm("Simon and Garfunkel", false) {
		t.Error("artist fold")
	}
}
