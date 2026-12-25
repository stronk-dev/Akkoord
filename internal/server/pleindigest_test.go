package server

import (
	"context"
	"strings"
	"testing"

	"github.com/stronk-dev/akkoord/internal/store"
)

// The summary of a musician's pleinen (Scene → Pleinen, the week in Ik):
// one line per topic that moved this week, newest first, three per plein,
// naming the topic and linking to it; a block hides the topics its person
// started; read on request also while the weekly tick is off.
func TestPleinDigestTopics(t *testing.T) {
	ts, st := setup(t)
	ws, _ := st.CreateWorkspace(context.Background(), "De Bogen")
	a := joined(t, ts, st, ws, "Mira")
	b := joined(t, ts, st, ws, "Rik")
	c := joined(t, ts, st, ws, "Ties")
	makeAdmin(t, st, a)
	p := seedPlein(t, a, "Gitaar", "onderwerp", "", "muzikanten")
	want(t, a.do("POST", "/api/pleinen/"+itoa(p.ID)+"/join", map[string]bool{"on": true}, nil), 200)
	base := "/api/pleinen/" + itoa(p.ID) + "/topics"
	start := func(by *client, title, text string) int64 {
		t.Helper()
		var x struct{ ID int64 }
		want(t, by.do("POST", base, map[string]string{"title": title, "text": text}, &x), 201)
		return x.ID
	}
	zes := start(b, "Zessnarig", "Vraag over snaren")
	amp := start(b, "Versterker", "Welke amp?")
	snaren := start(c, "Snaren", "Dikke of dunne?\nIk twijfel")
	start(a, "Mijn eigen vraag", "Dit telt niet") // the reader's own topic stays out
	if code, _, why := pleinPost(t, c, zes, map[string]any{"text": "**Ja**, dinsdag kan\ntot dan"}); code != 201 {
		t.Fatalf("reply %d %v", code, why)
	}
	plec := start(c, "Plectrum", "Hard of zacht?")

	type line struct {
		Topic int64
		Title string
		By    string
		Text  string
	}
	type dig struct {
		Weekly  string
		Pleinen []struct {
			ID    int64
			Title string
			Lines []line
		}
	}
	var d dig
	want(t, a.do("GET", "/api/pleinen/digest", nil, &d), 200)
	if d.Weekly != "" || len(d.Pleinen) != 1 || d.Pleinen[0].Title != "Gitaar" {
		t.Fatalf("summary while the weekly tick is off: %+v", d)
	}
	got := d.Pleinen[0].Lines
	if len(got) != 3 {
		t.Fatalf("three topics per plein, newest first: %+v", got)
	}
	wantLines := []line{
		{plec, "Plectrum", "Ties · De Bogen", "Hard of zacht?"},
		{zes, "Zessnarig", "Ties · De Bogen", "**Ja**, dinsdag kan"},
		{snaren, "Snaren", "Ties · De Bogen", "Dikke of dunne?"},
	}
	for i, w := range wantLines {
		if got[i] != w {
			t.Fatalf("line %d = %+v, want %+v", i, got[i], w)
		}
	}

	// A person block hides the topics that person started and their lines.
	want(t, a.do("POST", "/api/person-blocks", map[string]int64{"member": meIn(t, c, "").ID}, nil), 201)
	d = dig{}
	want(t, a.do("GET", "/api/pleinen/digest", nil, &d), 200)
	got = d.Pleinen[0].Lines
	if len(got) != 2 || got[0] != (line{amp, "Versterker", "Rik · De Bogen", "Welke amp?"}) || got[1] != (line{zes, "Zessnarig", "Rik · De Bogen", "Vraag over snaren"}) {
		t.Fatalf("after blocking Ties: %+v", got)
	}

	// The weekly tick: the week in Ik carries the same lines.
	want(t, a.do("PUT", "/api/me/notifications", map[string]any{"quiet": true, "from": 23, "to": 9, "tz": 60, "weekly": true, "digest": true, "scene": false, "band": false}, nil), 200)
	d = dig{}
	want(t, a.do("GET", "/api/pleinen/digest", nil, &d), 200)
	if d.Weekly != "app" {
		t.Fatal("weekly tick not reported", d.Weekly)
	}
	var week struct {
		Pleinen []struct {
			ID    int64
			Lines []line
		}
	}
	want(t, a.do("GET", "/api/me/week", nil, &week), 200)
	if len(week.Pleinen) != 1 || len(week.Pleinen[0].Lines) != 2 || week.Pleinen[0].Lines[0].Topic != amp || week.Pleinen[0].Lines[0].Title != "Versterker" {
		t.Fatalf("week = %+v", week)
	}
	if code, body := raw(t, a, "/api/pleinen/digest"); code != 200 || strings.Contains(body, `"count"`) {
		t.Fatalf("no counts: %d %s", code, body)
	}
	_ = store.DigestLine{}
}
