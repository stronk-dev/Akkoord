package server

import (
	"context"
	"strings"
	"testing"
	"time"
)

type annNotice struct {
	ID      int64
	Kind    string
	Read    bool
	By      string
	Conv    int64
	Message int64
	Alert   *Alert
}

func noticesOf(t *testing.T, c *client, kind string) []annNotice {
	t.Helper()
	var ns []annNotice
	want(t, c.do("GET", "/api/notices", nil, &ns), 200)
	var out []annNotice
	for _, n := range ns {
		if n.Kind == kind {
			out = append(out, n)
		}
	}
	return out
}

// A Mededeling reaches everyone who reads the channel, also who muted the
// channel or the band's talk; push says who and where, never the text; one
// per member per day; Stil keeps the rail dot and Vandaag quiet but lets a
// mention through, "Ook vermeldingen stil" stops that too.
func TestMededeling(t *testing.T) {
	ts, st, _ := setupPush(t)
	ctx := context.Background()
	fp := newFakePush(t)
	ws, _ := st.CreateWorkspace(ctx, "De Wolven")
	sanne := joined(t, ts, st, ws, "Sanne")
	jules := joined(t, ts, st, ws, "Jules")
	kees := joined(t, ts, st, ws, "Kees")
	alg := channelID(t, sanne, "Algemeen")
	if code := fp.subscribe(jules, "/jules", "talk", "mededeling"); code != 200 {
		t.Fatalf("subscribe = %d", code)
	}
	// Jules mutes Algemeen, Kees the whole band's talk.
	want(t, jules.do("PUT", "/api/convs/"+itoa(alg)+"/muted", map[string]any{"muted": true}, nil), 200)
	want(t, kees.do("PUT", "/api/talk/muted", map[string]any{"muted": true}, nil), 200)
	var tm struct{ Muted bool }
	want(t, kees.do("GET", "/api/talk/muted", nil, &tm), 200)
	if !tm.Muted {
		t.Fatal("band talk not muted")
	}
	var got struct {
		Conv struct {
			Muted    bool
			Announce *int64
		}
	}
	want(t, jules.do("GET", "/api/convs/"+itoa(alg), nil, &got), 200)
	if !got.Conv.Muted || got.Conv.Announce == nil || *got.Conv.Announce != 0 {
		t.Fatalf("conv for jules: %+v", got.Conv)
	}

	// Stil lets an @mention through, as in a chat app.
	want(t, sanne.do("POST", "/api/convs/"+itoa(alg)+"/messages", map[string]any{"text": "@Jules @Kees kijk even"}, nil), 201)
	if len(noticesOf(t, jules, "mention")) != 1 || len(noticesOf(t, kees, "mention")) != 1 {
		t.Fatal("Stil stopped a mention")
	}
	// "Ook vermeldingen stil": mentions stop too, per channel and per band.
	var q struct{ Muted, Quiet bool }
	want(t, jules.do("PUT", "/api/convs/"+itoa(alg)+"/muted", map[string]any{"muted": true, "quiet": true}, &q), 200)
	if !q.Muted || !q.Quiet {
		t.Fatalf("quiet = %+v", q)
	}
	want(t, kees.do("PUT", "/api/talk/muted", map[string]any{"muted": true, "quiet": true}, nil), 200)
	want(t, kees.do("GET", "/api/talk/muted", nil, &q), 200)
	if !q.Muted || !q.Quiet {
		t.Fatalf("band quiet = %+v", q)
	}
	var qc struct{ Conv struct{ Muted, Quiet bool } }
	want(t, jules.do("GET", "/api/convs/"+itoa(alg), nil, &qc), 200)
	if !qc.Conv.Muted || !qc.Conv.Quiet {
		t.Fatalf("conv quiet = %+v", qc.Conv)
	}
	want(t, sanne.do("POST", "/api/convs/"+itoa(alg)+"/messages", map[string]any{"text": "@Jules @Kees nog eens"}, nil), 201)
	if len(noticesOf(t, jules, "mention")) != 1 || len(noticesOf(t, kees, "mention")) != 1 {
		t.Fatal("a mention through Ook vermeldingen stil")
	}
	// quiet only holds while muted.
	want(t, kees.do("PUT", "/api/talk/muted", map[string]any{"muted": false, "quiet": true}, &q), 200)
	if q.Quiet {
		t.Fatal("quiet without muted")
	}
	want(t, kees.do("PUT", "/api/talk/muted", map[string]any{"muted": true, "quiet": true}, nil), 200)
	// Muted: not in the rail dot, still its own count.
	var counts struct {
		Unread   int
		Channels map[string]int
	}
	want(t, jules.do("GET", "/api/convs/counts", nil, &counts), 200)
	if counts.Unread != 0 || counts.Channels[itoa(alg)] == 0 {
		t.Fatalf("counts for a muted channel: %+v", counts)
	}
	// Vandaag: no chat row for Jules (muted channel) nor Kees (muted band).
	for _, c := range []*client{jules, kees} {
		var start struct{ Todo []startTodo }
		want(t, c.do("GET", "/api/me/start", nil, &start), 200)
		for _, td := range start.Todo {
			if td.Kind == "chat" {
				t.Fatalf("chat row while muted: %+v", td)
			}
		}
	}

	// Sanne announces: everyone else is told, whatever they muted.
	var msg struct {
		ID       int64
		Announce bool
	}
	want(t, sanne.do("POST", "/api/convs/"+itoa(alg)+"/messages", map[string]any{"text": "Repetitie gaat niet door, zaal LEK", "announce": true}, &msg), 201)
	if !msg.Announce {
		t.Fatal("message not marked as an announcement")
	}
	for name, c := range map[string]*client{"jules": jules, "kees": kees} {
		ns := noticesOf(t, c, "mededeling")
		if len(ns) != 1 || ns[0].By != "Sanne" || ns[0].Message != msg.ID || ns[0].Alert == nil || ns[0].Alert.Kind != "mededeling" {
			t.Fatalf("%s: %+v", name, ns)
		}
	}
	if n := noticesOf(t, sanne, "mededeling"); len(n) != 0 {
		t.Fatal("the writer told of her own announcement")
	}
	var p Alert // the mention Stil let through came first
	for _, x := range fp.waitFor(t, "/jules", 2) {
		if x.Kind == "mededeling" {
			p = x
		}
	}
	if p.Kind != "mededeling" || p.Title != "De Wolven" || p.Body != "Mededeling van Sanne in Algemeen" || !strings.Contains(p.Path, "/overleg/"+itoa(alg)+"#m"+itoa(msg.ID)) {
		t.Fatalf("push = %+v", p)
	}
	if strings.Contains(p.Title+p.Body+p.Path, "LEK") || strings.Contains(p.Title+p.Body, "Repetitie") {
		t.Fatal("announcement text in a push")
	}
	// Vandaag: the announcement first in the band's rows, also while muted.
	var start struct{ Todo []startTodo }
	want(t, jules.do("GET", "/api/me/start", nil, &start), 200)
	found := false
	for _, td := range start.Todo {
		if td.Kind == "mededeling" {
			found = td.Title == "Mededeling van Sanne · Algemeen" && td.Hint == "Repetitie gaat niet door, zaal LEK"
		}
	}
	if !found {
		t.Fatalf("Vandaag: %+v", start.Todo)
	}

	// The brake: one per day; the conversation says when the next may go.
	var brake struct {
		Error string
		Next  int64
	}
	if code := sanne.do("POST", "/api/convs/"+itoa(alg)+"/messages", map[string]any{"text": "Nog een", "announce": true}, &brake); code != 429 {
		t.Fatalf("second announcement = %d", code)
	}
	if d := brake.Next - time.Now().UnixMilli(); d < 23*3600*1000 || d > 24*3600*1000+5000 {
		t.Fatalf("next = %d ms from now", d)
	}
	want(t, sanne.do("GET", "/api/convs/"+itoa(alg), nil, &got), 200)
	if got.Conv.Announce == nil || *got.Conv.Announce != brake.Next {
		t.Fatalf("announce after the brake: %v, want %d", got.Conv.Announce, brake.Next)
	}
	// Deleting it does not lift the brake; a day later it is lifted.
	want(t, sanne.do("DELETE", "/api/messages/"+itoa(msg.ID), nil, nil), 204)
	if code := sanne.do("POST", "/api/convs/"+itoa(alg)+"/messages", map[string]any{"text": "Nog een", "announce": true}, nil); code != 429 {
		t.Fatalf("after deleting = %d", code)
	}
	st.DB.Exec(`UPDATE messages SET created_at = created_at - 24*3600*1000 - 1000 WHERE announce = 1`)
	want(t, sanne.do("POST", "/api/convs/"+itoa(alg)+"/messages", map[string]any{"text": "Morgen 19:00", "announce": true}, nil), 201)
	// Another member has a brake of their own.
	want(t, jules.do("POST", "/api/convs/"+itoa(alg)+"/messages", map[string]any{"text": "Ik neem de sleutel", "announce": true}, nil), 201)

	// Not as a reply, and not outside a band channel.
	var topic struct{ ID int64 }
	want(t, kees.do("POST", "/api/convs", map[string]any{"kind": "topic", "title": "Setlijst", "text": "eerst"}, &topic), 201)
	if code := kees.do("POST", "/api/convs/"+itoa(topic.ID)+"/messages", map[string]any{"text": "Iedereen!", "announce": true}, nil); code != 403 {
		t.Fatalf("announcement in a topic = %d", code)
	}

	// Unmuted again: a mention is told.
	want(t, jules.do("PUT", "/api/convs/"+itoa(alg)+"/muted", map[string]any{"muted": false}, nil), 200)
	want(t, kees.do("PUT", "/api/talk/muted", map[string]any{"muted": false}, nil), 200)
	want(t, sanne.do("POST", "/api/convs/"+itoa(alg)+"/messages", map[string]any{"text": "@Jules @Kees nu wel"}, nil), 201)
	if len(noticesOf(t, jules, "mention")) != 2 || len(noticesOf(t, kees, "mention")) != 2 {
		t.Fatal("unmuting did not bring mentions back")
	}
	// A Gesprek is never part of this.
	if code := jules.do("PUT", "/api/talk/muted", map[string]any{}, nil); code != 400 {
		t.Fatalf("no value = %d", code)
	}
}

// By e-mail a Mededeling follows the person's kinds and never carries its text.
func TestMailMededeling(t *testing.T) {
	e, anna, bas, _ := noticeEnv(t)
	ctx := context.Background()
	base := len(e.box.all())
	alg := channelID(t, anna, "Algemeen")
	want(t, bas.do("PUT", "/api/convs/"+itoa(alg)+"/muted", map[string]any{"muted": true}, nil), 200)
	// Not chosen (the default is events and requests): no mail.
	want(t, anna.do("POST", "/api/convs/"+itoa(alg)+"/messages", map[string]any{"text": "Zaal ZWEMBAD dicht", "announce": true}, nil), 201)
	e.later(t, time.Now().Add(time.Minute))
	e.m.round(ctx)
	time.Sleep(50 * time.Millisecond)
	if len(e.box.all()) != base {
		t.Fatal("mailed a kind that was not chosen")
	}
	want(t, bas.do("PUT", "/api/mail/prefs", map[string]any{"kinds": []string{"mededeling", "events", "requests"}}, nil), 200)
	e.st.DB.Exec(`UPDATE messages SET created_at = created_at - 25*3600*1000 WHERE announce = 1`)
	want(t, anna.do("POST", "/api/convs/"+itoa(alg)+"/messages", map[string]any{"text": "Nu echt: ZWEMBAD", "announce": true}, nil), 201)
	e.later(t, time.Now().Add(2*time.Minute))
	e.m.round(ctx)
	ms := e.box.wait(t, base+1)
	m := ms[base].msg
	if !strings.Contains(m.Body, "Mededeling van Anna in Algemeen") {
		t.Fatalf("mail: %+v", m)
	}
	if all := m.Subject + m.Body + htmlOf(t, ms[base]); strings.Contains(all, "ZWEMBAD") {
		t.Fatalf("announcement text in a mail: %s", all)
	}
}
