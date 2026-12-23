package server

import (
	"context"
	"encoding/json"
	"strings"
	"testing"
)

// The Inbox shows each conversation's last line and who wrote it (S48). That
// preview is message text: it reaches only signed-in members who may read
// the channel, never aanhang for a members-only channel, another band or a
// signed-out client.
func TestInboxPreviewOnlyForReaders(t *testing.T) {
	ts, st := setup(t)
	ctx := context.Background()
	ws, _ := st.CreateWorkspace(ctx, "Wolven")
	other, _ := st.CreateWorkspace(ctx, "Kraaien")
	a := joined(t, ts, st, ws, "Anna")
	b := joined(t, ts, st, ws, "Bas")
	g := joined(t, ts, st, ws, "Gert")
	setTierDB(t, st, g, "aanhang")
	x := joined(t, ts, st, other, "Kees")

	type chanRes struct {
		ID         int64
		Title      string
		Unread     int
		LastBy     string `json:"last_by"`
		LastBody   string `json:"last_body"`
		LastMember int64  `json:"last_member"`
	}
	var chans []chanRes
	want(t, a.do("GET", "/api/convs?kind=channel", nil, &chans), 200)
	var alg int64
	for _, c := range chans {
		if c.Title == "Algemeen" {
			alg = c.ID
		}
	}
	if alg == 0 {
		t.Fatalf("no Algemeen in %+v", chans)
	}
	var board struct{ ID int64 }
	want(t, a.do("POST", "/api/convs", map[string]any{"kind": "channel", "title": "Bestuur", "audience": "internal"}, &board), 201)
	want(t, a.do("POST", "/api/convs/"+itoa(alg)+"/messages", map[string]any{"text": "Repetitie donderdag gaat niet door\nzie agenda"}, nil), 201)
	want(t, a.do("POST", "/api/convs/"+itoa(board.ID)+"/messages", map[string]any{"text": "Voorschot zaal betaald"}, nil), 201)

	// A bandmate sees who wrote last, the text and the unread count.
	chans = nil
	want(t, b.do("GET", "/api/convs?kind=channel", nil, &chans), 200)
	seen := map[int64]chanRes{}
	for _, c := range chans {
		seen[c.ID] = c
	}
	if c := seen[alg]; c.LastBy != "Anna" || !strings.HasPrefix(c.LastBody, "Repetitie donderdag gaat niet door") || c.Unread != 1 || c.LastMember == 0 {
		t.Fatalf("lid's Algemeen row = %+v", c)
	}
	if c := seen[board.ID]; c.LastBody != "Voorschot zaal betaald" {
		t.Fatalf("lid's members-only row = %+v", c)
	}

	// Aanhang, another band and a signed-out client never get those lines.
	for name, c := range map[string]*client{"aanhang": g, "other band": x} {
		for _, path := range []string{"/api/convs?kind=channel", "/api/convs", "/api/gesprekken", "/api/convs/" + itoa(alg), "/api/convs/" + itoa(board.ID)} {
			var raw json.RawMessage
			c.do("GET", path, nil, &raw)
			body := strings.ToLower(string(raw))
			if strings.Contains(body, "voorschot") || strings.Contains(body, "donderdag") {
				t.Fatalf("%s: %s leaks a preview: %s", name, path, body)
			}
		}
	}
	anon := newClient(t, ts.URL)
	if code := anon.do("GET", "/api/convs?kind=channel", nil, nil); code != 401 {
		t.Fatalf("signed out = %d, want 401", code)
	}
}
