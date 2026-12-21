package server

import (
	"context"
	"encoding/json"
	"strings"
	"testing"
	"time"

	"github.com/stronk-dev/akkoord/internal/store"
)

func TestDirectAgreement(t *testing.T) {
	ts, st := setup(t)
	ctx := context.Background()
	ws, _ := st.CreateWorkspace(ctx, "De Brug")
	a := joined(t, ts, st, ws, "Jules")
	other, _ := st.CreateWorkspace(ctx, "De Dijkjes")
	b := joined(t, ts, st, other, "Mira")
	inv := newClient(t, ts.URL)
	inviteAs(t, a, a, inv, "invaller", "Rik")
	guest := newClient(t, ts.URL)
	song, _ := mkSong(t, a, "Title: De overkant\nArtist: Geheimartiest\nComposer: Vera Vos\nNotes: Eigen woorden\n\n[Couplet]\nG D\nMorgen steekt de brug de sloot over\n")
	var sl struct{ ID int64 }
	want(t, a.do("POST", "/api/setlists", map[string]any{"name": "Verborgen set", "items": []any{map[string]any{"song": song, "note": "opmaat"}, map[string]any{"break": true, "note": "pauze"}, map[string]any{"song": song}}}, &sl), 201)
	var e store.Event
	want(t, a.do("POST", "/api/planner/events", map[string]any{"day": time.Now().AddDate(0, 0, -1).Format(time.DateOnly), "part": "avond", "place": "Plein", "start": "20:00", "note": "geheimpje", "kind": "optreden", "state": "bevestigd", "setlist": sl.ID}, &e), 201)
	base := "/api/planner/events/" + itoa(e.ID)
	path := base + "/agreements"
	var info store.DirectCard
	want(t, a.do("GET", path, nil, &info), 200)
	if e.Agreement != "direct" || info.Card.Rev != 0 || info.Shared || info.Card.Lines[0].SetStart != "20:00" {
		t.Fatal(e, info)
	}
	for _, url := range []string{path, base + "/organiser-set"} {
		want(t, inv.do("GET", url, nil, nil), 403)
		want(t, b.do("GET", url, nil, nil), 404)
		want(t, guest.do("GET", url, nil, nil), 401)
	}
	want(t, inv.do("POST", path, map[string]any{"action": "share"}, nil), 403)
	terms := store.DirectTerms{Label: "Pleinfeest", SetStart: "20:30", Fee: 22500, Included: "Licht", Cancellation: "Overleg"}
	act := func(action string, rev int64, wantStatus int) {
		req := store.DirectEdit{Action: action, Rev: rev, EventRev: e.Rev, Terms: terms}
		info = store.DirectCard{}
		want(t, a.do("POST", path, req, &info), wantStatus)
	}
	act("share", 0, 400)
	act("save", 0, 200)
	act("save", 0, 409)
	act("share", 1, 200)
	code := info.Code
	if !info.Shared || !strings.HasPrefix(code, "DIRECT-") {
		t.Fatal(info)
	}
	public := func(key string, confirm bool, rev int64, status int) store.DirectCard {
		var r store.DirectCard
		want(t, guest.do("POST", "/api/avond/direct", map[string]any{"code": key, "confirm": confirm, "rev": rev}, &r), status)
		return r
	}
	got := public(strings.ToLower(code), false, 0, 200)
	raw, _ := json.Marshal(got)
	if len(got.Card.Lines) != 1 || got.Card.Lines[0].Fee != 22500 || got.Card.Lines[0].Label != "Pleinfeest" || got.Card.Lines[0].Party != "organisator" || got.Code != "" || got.EventRev != 0 {
		t.Fatal(got)
	}
	for _, term := range []string{"geheimpje", "Jules", "De overkant", "Vera Vos", "opmaat", "verborgen", code} {
		if strings.Contains(string(raw), term) {
			t.Fatal(term, "in public card")
		}
	}
	if public(code, true, 2, 200).Card.State != "rond" {
		t.Fatal("not confirmed")
	}
	terms.Included = "Geluid"
	act("save", 2, 409)
	act("save", 3, 200)
	if info.Card.Lines[0].Confirmed > 0 {
		t.Fatal("prior signature retained")
	}
	public(code, true, 2, 409)
	act("share", 4, 200)
	next := info.Code
	public(code, false, 0, 404)
	public(next, false, 0, 200)
	act("revoke", 5, 200)
	public(next, false, 0, 404)
	var set []map[string]string
	want(t, a.do("GET", base+"/organiser-set", nil, &set), 200)
	if len(set) != 2 || len(set[0]) != 2 || set[0]["title"] != "De overkant" || set[0]["composer"] != "Vera Vos" {
		t.Fatal(set)
	}
	act("share", 6, 200)
	if _, err := st.DB.Exec("UPDATE events SET place='Andere zaal',rev=rev+1 WHERE id=?", e.ID); err != nil {
		t.Fatal(err)
	}
	public(info.Code, false, 0, 404)
	want(t, a.do("GET", path, nil, &info), 200)
	if info.Card.Rev != 8 || info.Shared {
		t.Fatal(info)
	}
	act("save", 8, 409)
}

func TestOrganiserEntry(t *testing.T) {
	for body, want := range map[string]organiserSong{
		"Title: Rivier\nComponist: Toon\nMuziek: Jo\n[Refrein]\nComponist: geen metadata": {"Rivier", "Toon, Jo"},
		"Titel: Brug\nCredits: alleen tekst\nArtist: Anderen\nNote: geen muziek":          {"Brug", ""},
		"Hier start een lied\nTitle: geen titel\nComposer: ook geen naam":                 {},
		"Title: Nacht\nC   F\nComposer: geen naam":                                        {"Nacht", ""},
	} {
		if got := organiserEntry(body); got != want {
			t.Fatal(got, want)
		}
	}
}
