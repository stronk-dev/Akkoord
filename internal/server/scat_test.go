package server

import (
	"context"
	"encoding/json"
	"strings"
	"testing"
	"unicode"

	"github.com/stronk-dev/akkoord/internal/store"
)

// Original lyrics (written for this test).
const scatSong = `Lantaarnlicht
Key: Am
Tempo: 88
Notes: fluister het eerste couplet
Credits: Wouter Klaproos
Link: https://example.invalid/geheimeopname

[Couplet]
Am             F
Onder het straatlicht wachten de fietsen
C               G
Regendruppels tikken op het zadel
> zachtjes beginnen
{c: trommels stoppen}

[Refrein]
F          G        Am
Rijden, rijden, door de nacht
F          G        Am
Rijden, rijden, door de nacht
`

func lyricWords(body string) []string {
	var out []string
	inBody := false
	for _, l := range strings.Split(body, "\n") {
		if strings.HasPrefix(l, "[") {
			inBody = true
			continue
		}
		if !inBody || l == "" || strings.HasPrefix(strings.TrimSpace(l), "Am") || strings.HasPrefix(strings.TrimSpace(l), "F ") || strings.HasPrefix(l, "C ") {
			continue
		}
		for _, w := range strings.FieldsFunc(l, func(r rune) bool { return !unicode.IsLetter(r) }) {
			if len(w) >= 3 {
				out = append(out, strings.ToLower(w))
			}
		}
	}
	return out
}

func TestScatLinks(t *testing.T) {
	ts, st := setup(t)
	ctx := context.Background()
	ws, _ := st.CreateWorkspace(ctx, "Band")
	other, _ := st.CreateWorkspace(ctx, "Other")
	a := joined(t, ts, st, ws, "Anna")
	x := joined(t, ts, st, other, "X")
	guest := newClient(t, ts.URL)

	var d songDoc
	want(t, a.do("POST", "/api/songs", map[string]string{"body": scatSong}, &d), 201)
	share := "/api/songs/" + itoa(d.ID) + "/share"
	want(t, guest.do("POST", share, map[string]int{}, nil), 401)
	want(t, x.do("POST", share, map[string]int{}, nil), 404)
	want(t, a.do("POST", share, map[string]int{"days": 400}, nil), 400)
	var link struct{ Token, Ref, Path string }
	want(t, a.do("POST", share, map[string]int{}, &link), 200)
	if link.Token == "" || link.Path != "/s/"+link.Token {
		t.Fatalf("link = %+v", link)
	}

	// The public response: scat only, never a lyric word, note or private field.
	var raw json.RawMessage
	want(t, guest.do("GET", "/api/s/"+link.Token, nil, &raw), 200)
	low := strings.ToLower(string(raw))
	words := lyricWords(scatSong)
	if len(words) < 15 {
		t.Fatalf("test song too short: %v", words)
	}
	for _, w := range append(words, "fluister", "zachtjes", "trommels", "wouter", "klaproos", "geheimeopname", "example.invalid") {
		if strings.Contains(low, w) {
			t.Fatalf("public scat response contains %q: %s", w, raw)
		}
	}
	var pub struct {
		Kind, Title, Key, Body string
		Chords                 []Grip
	}
	json.Unmarshal(raw, &pub)
	if pub.Kind != "scat" || pub.Title != "Lantaarnlicht" || pub.Key != "Am" || pub.Chords == nil {
		t.Fatalf("public = %s", raw)
	}
	for _, c := range []string{"[Couplet]", "[Refrein]", "Am", "F", "G", "Tempo: 88"} {
		if !strings.Contains(pub.Body, c) {
			t.Fatalf("scat lacks %q:\n%s", c, pub.Body)
		}
	}
	// Stable per link.
	var again struct{ Body string }
	guest.do("GET", "/api/s/"+link.Token, nil, &again)
	if again.Body != pub.Body {
		t.Fatal("scat changes between requests")
	}

	// It follows edits (still without lyrics).
	var cur songDoc
	a.do("GET", "/api/songs/"+itoa(d.ID), nil, &cur)
	edited := strings.Replace(scatSong, "[Refrein]", "[Brug]\nDm7\nnieuwe woorden hier\n\n[Refrein]", 1)
	want(t, a.do("PUT", "/api/songs/"+itoa(d.ID), map[string]any{"body": edited, "base": cur.Rev}, nil), 200)
	guest.do("GET", "/api/s/"+link.Token, nil, &raw)
	if !strings.Contains(string(raw), "[Brug]") || !strings.Contains(string(raw), "Dm7") || strings.Contains(string(raw), "nieuwe") || strings.Contains(string(raw), "woorden") {
		t.Fatalf("after edit: %s", raw)
	}

	// Listed under active links; revocable; revoked means gone.
	var links []store.Link
	want(t, a.do("GET", "/api/links", nil, &links), 200)
	var ref string
	for _, l := range links {
		if l.Kind == "scat" && l.Name == "Lantaarnlicht" && l.Expires == 0 {
			ref = l.Ref
		}
	}
	if ref != link.Ref {
		t.Fatalf("links = %+v", links)
	}
	want(t, x.do("DELETE", "/api/links/"+ref, nil, nil), 404)
	want(t, a.do("DELETE", "/api/links/"+ref, nil, nil), 204)
	want(t, guest.do("GET", "/api/s/"+link.Token, nil, nil), 404)

	// Expiry is optional and shown.
	var timed struct{ Token, Ref string }
	want(t, a.do("POST", share, map[string]int{"days": 7}, &timed), 200)
	a.do("GET", "/api/links", nil, &links)
	if len(links) != 1 || links[0].Expires == 0 {
		t.Fatalf("timed link = %+v", links)
	}
	// Another link, another seed: the scat differs.
	var other2 struct{ Body string }
	guest.do("GET", "/api/s/"+timed.Token, nil, &other2)
	if other2.Body == "" || other2.Body == again.Body {
		t.Fatal("second link should scat differently")
	}
	// Deleting the song kills its links.
	want(t, a.do("DELETE", "/api/songs/"+itoa(d.ID), nil, nil), 204)
	want(t, guest.do("GET", "/api/s/"+timed.Token, nil, nil), 404)
}
