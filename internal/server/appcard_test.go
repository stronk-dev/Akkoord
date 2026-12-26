package server

import (
	"bytes"
	"context"
	"image/jpeg"
	"io"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"regexp"
	"strings"
	"testing"

	"github.com/stronk-dev/akkoord/internal/db/dbtest"
)

// TestAppCard: a band-only page pasted in a group chat (E11) previews as a
// full card for the crawler, naming the app and the kind of page only.
func TestAppCard(t *testing.T) {
	conn, err := dbtest.Open(context.Background(), filepath.Join(t.TempDir(), "t.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer conn.Close()
	srv := New(conn).(Handler)
	t.Cleanup(srv.Close)
	ts := httptest.NewServer(srv)
	defer ts.Close()
	get := func(p, lang string) (*http.Response, []byte) {
		t.Helper()
		req, _ := http.NewRequest("GET", ts.URL+p, nil)
		req.Header.Set("User-Agent", "WhatsApp/2.23.20.0 A")
		if lang != "" {
			req.Header.Set("Accept-Language", lang)
		}
		res, err := http.DefaultClient.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		b, _ := io.ReadAll(res.Body)
		res.Body.Close()
		return res, b
	}
	meta := func(page, prop string) string {
		m := regexp.MustCompile(`<meta (?:property|name)="` + regexp.QuoteMeta(prop) + `" content="([^"]*)"`).FindStringSubmatch(page)
		if m == nil {
			return ""
		}
		return m[1]
	}
	for _, c := range []struct{ path, lang, title string }{
		{"/afspraak/12", "", "Een afspraak van je band · Akkoord"},
		{"/b/wolvenband/afspraak/12", "nl", "Een afspraak van je band · Akkoord"},
		{"/b/wolvenband/setlijsten/3", "en-GB,en;q=0.9", "A setlist from your band · Akkoord"},
		{"/b/wolvenband/oefenen", "de", "Deine Übungsliste · Akkoord"},
		{"/b/wolvenband/opnames/40", "fr", "Un enregistrement de ton groupe · Akkoord"},
		{"/liedjes", "", "Akkoord"},
	} {
		res, b := get(c.path, c.lang)
		page := string(b)
		if res.StatusCode != 200 || !strings.Contains(page, `name="akkoord-build"`) {
			t.Fatalf("%s: not the app (%d)", c.path, res.StatusCode)
		}
		head, _, _ := strings.Cut(page, "</head>")
		if got := meta(head, "og:title"); got != c.title {
			t.Errorf("%s: og:title %q, want %q", c.path, got, c.title)
		}
		if meta(head, "og:description") == "" || meta(head, "twitter:card") != "summary_large_image" {
			t.Errorf("%s: no description or large card", c.path)
		}
		if strings.Contains(head, "wolvenband") {
			t.Errorf("%s: the card names the band", c.path)
		}
		if img := meta(head, "og:image"); img != ts.URL+"/og/akkoord.jpg" {
			t.Errorf("%s: og:image %q", c.path, img)
		}
	}
	res, b := get("/og/akkoord.jpg", "")
	cfg, err := jpeg.DecodeConfig(bytes.NewReader(b))
	if res.StatusCode != 200 || err != nil || cfg.Width != 1200 || cfg.Height != 630 || len(b) >= 600<<10 {
		t.Fatalf("card image: %d %v %dx%d %d bytes", res.StatusCode, err, cfg.Width, cfg.Height, len(b))
	}
}

// TestInviteCard (A2 FT-3): an invite link pasted in a group chat previews as
// an invitation to that band, the one thing whoever holds the link already
// sees on the invite page. Never the inviter, the name a personal link was
// made for, or the tier. A link that no longer works previews as Akkoord.
func TestInviteCard(t *testing.T) {
	ts, st := setup(t)
	ctx := context.Background()
	ws, _ := st.CreateWorkspace(ctx, "De Wolven")
	noor := joined(t, ts, st, ws, "Noor")
	var group, personal struct{ Path string }
	want(t, noor.do("POST", "/api/invites", map[string]any{"tier": "lid"}, &group), 200)
	want(t, noor.do("POST", "/api/invites", map[string]any{"tier": "invaller", "for": "Lotte"}, &personal), 200)
	head := func(p, lang string) string {
		t.Helper()
		req, _ := http.NewRequest("GET", ts.URL+p, nil)
		req.Header.Set("User-Agent", "WhatsApp/2.23.20.0 A")
		req.Header.Set("Accept-Language", lang)
		res, err := http.DefaultClient.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		b, _ := io.ReadAll(res.Body)
		res.Body.Close()
		h, _, _ := strings.Cut(string(b), "</head>")
		return h
	}
	og := func(h, prop string) string {
		m := regexp.MustCompile(`<meta (?:property|name)="` + regexp.QuoteMeta(prop) + `" content="([^"]*)"`).FindStringSubmatch(h)
		if m == nil {
			return ""
		}
		return m[1]
	}
	for _, c := range []struct{ path, lang, title, desc string }{
		{group.Path, "nl", "Uitnodiging voor De Wolven · Akkoord", "Open de link, vul je naam in en doe mee."},
		{personal.Path, "nl", "Uitnodiging voor De Wolven · Akkoord", "Open de link, vul je naam in en doe mee."},
		{group.Path, "en", "Invitation to De Wolven · Akkoord", "Open the link, fill in your name and join."},
		{"/i/notavalidtokenatall", "nl", "Akkoord", ""},
	} {
		h := head(c.path, c.lang)
		if got := og(h, "og:title"); got != c.title {
			t.Errorf("%s %s: og:title %q, want %q", c.path, c.lang, got, c.title)
		}
		if c.desc != "" && og(h, "og:description") != c.desc {
			t.Errorf("%s: og:description %q", c.path, og(h, "og:description"))
		}
		card := og(h, "og:title") + og(h, "og:description") + og(h, "description")
		for _, leak := range []string{"Noor", "Lotte", "invaller", "Invaller"} {
			if strings.Contains(card, leak) || strings.Contains(h, leak) && leak != "invaller" && leak != "Invaller" {
				t.Errorf("%s: the card names %q", c.path, leak)
			}
		}
	}
}
