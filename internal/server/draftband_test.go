package server

import (
	"context"
	"testing"

	"github.com/stronk-dev/akkoord/internal/store"
)

// A2 M36 (band leader's decision 25 Dec 2026, "Alvast klaarzetten, privé"):
// while the band request waits, the band exists as a private draft. Songs, a
// set and the first date can be prepared; invites, share links, the band page
// and live start working only after approval.
func TestDraftBandWhileTheRequestWaits(t *testing.T) {
	ts, st := setup(t)
	ctx := context.Background()
	code, err := st.AddBandRequest(ctx, store.BandRequest{Name: "Lotte", Band: "De Vonk", Note: "Wij spelen covers.", Age16: true})
	if err != nil {
		t.Fatal(err)
	}
	var reqID int64
	st.DB.QueryRow(`SELECT max(id) FROM band_requests`).Scan(&reqID)

	// The status code sets up the draft and signs Lotte in to it.
	pub := newClient(t, ts.URL)
	want(t, pub.do("POST", "/api/band-requests/draft", map[string]any{"code": code}, nil), 200)
	want(t, newClient(t, ts.URL).do("POST", "/api/band-requests/draft", map[string]any{"code": code}, nil), 404) // once per request
	var me struct {
		Tier       string
		Account    int64
		Workspace  store.Workspace
		BandStatus *store.BandStatus `json:"band_status"`
	}
	want(t, pub.do("GET", "/api/me", nil, &me), 200)
	if me.Tier != "lid" || me.Workspace.Name != "De Vonk" || me.BandStatus == nil || me.BandStatus.State != store.BandDraft {
		t.Fatalf("draft me = %+v %+v", me, me.BandStatus)
	}
	if st.HasHome(ctx, me.Account) {
		t.Fatal("a new account in a draft band is not let in to the server's home yet")
	}
	var stt store.RequestStatus
	want(t, pub.do("POST", "/api/band-requests/status", map[string]string{"code": code}, &stt), 200)
	if stt.State != "open" || !stt.Draft || stt.Slug == "" || stt.Start != "" {
		t.Fatalf("status of a waiting draft = %+v", stt)
	}

	// Inside it works: a song, a set and the first date.
	var song struct{ ID int64 }
	want(t, pub.do("POST", "/api/songs", map[string]any{"body": "Title: Nachtbus\n\n[Couplet]\nC G\nla la la\n"}, &song), 201)
	want(t, pub.do("POST", "/api/setlists", map[string]any{"name": "Eerste avond", "items": []any{}}, nil), 201)
	var ev struct{ ID int64 }
	want(t, pub.do("POST", "/api/planner/events", map[string]any{"day": "2027-01-14", "part": "avond", "start": "20:00", "kind": "repetitie", "state": "bevestigd"}, &ev), 201)

	// Every way out is closed until approval.
	for _, c := range []struct{ method, path string }{
		{"POST", "/api/invites"},
		{"POST", "/api/songs/" + itoa(song.ID) + "/share"},
		{"GET", "/api/planner/events/" + itoa(ev.ID) + "/link"},
		{"PUT", "/api/band/page"},
		{"POST", "/api/live/streams"},
		{"PUT", "/api/directory/profile"},
	} {
		var out map[string]any
		if got := pub.do(c.method, c.path, map[string]any{"tier": "lid"}, &out); got != 403 || out["draft"] != true {
			t.Errorf("%s %s in a draft = %d %v", c.method, c.path, got, out)
		}
	}
	if st.MayPublic(ctx, me.Workspace.ID) {
		t.Fatal("a draft band may not show anything in public")
	}
	// An invite made around the routes (the CLI) does not work either.
	iss, err := st.CreateInvite(ctx, me.Workspace.ID, 0, 0, "lid")
	if err != nil {
		t.Fatal(err)
	}
	want(t, newClient(t, ts.URL).do("GET", "/api/invites/"+iss.Token, nil, nil), 404)

	// The admin approves: no start code, the same band goes live.
	if err := st.DecideRequest(ctx, store.CLI, reqID, true, ""); err != nil {
		t.Fatal(err)
	}
	me.BandStatus = nil
	want(t, pub.do("GET", "/api/me", nil, &me), 200)
	if me.BandStatus != nil || !st.HasHome(ctx, me.Account) {
		t.Fatalf("approved: %+v %+v", me, me.BandStatus)
	}
	stt = store.RequestStatus{}
	want(t, pub.do("POST", "/api/band-requests/status", map[string]string{"code": code}, &stt), 200)
	if stt.State != "used" || stt.Draft || stt.Start != "" || stt.Decided == 0 {
		t.Fatalf("status after approval = %+v", stt)
	}
	var link struct{ Token string }
	want(t, pub.do("POST", "/api/invites", map[string]any{"tier": "lid"}, &link), 200)
	var info store.InviteInfo
	want(t, newClient(t, ts.URL).do("GET", "/api/invites/"+link.Token, nil, &info), 200)
	if !info.Founding {
		t.Fatalf("the founding week starts with the approval: %+v", info)
	}
	var songs []map[string]any
	want(t, pub.do("GET", "/api/songs", nil, &songs), 200)
	if len(songs) != 1 {
		t.Fatalf("what was prepared stays: %d songs", len(songs))
	}
}

func TestDraftBandRefusedCloses(t *testing.T) {
	ts, st := setup(t)
	ctx := context.Background()
	code, _ := st.AddBandRequest(ctx, store.BandRequest{Name: "Bram", Band: "Ruis", Note: "x", Age16: true})
	var reqID int64
	st.DB.QueryRow(`SELECT max(id) FROM band_requests`).Scan(&reqID)
	pub := newClient(t, ts.URL)
	want(t, pub.do("POST", "/api/band-requests/draft", map[string]any{"code": code}, nil), 200)
	want(t, pub.do("POST", "/api/songs", map[string]any{"body": "Title: Ruis\n\n[A]\nC\nla\n"}, nil), 201)
	if err := st.DecideRequest(ctx, store.CLI, reqID, false, "Deze server is voor bands uit de buurt."); err != nil {
		t.Fatal(err)
	}
	var me struct {
		BandStatus *store.BandStatus `json:"band_status"`
	}
	want(t, pub.do("GET", "/api/me", nil, &me), 200)
	bs := me.BandStatus
	if bs == nil || bs.State != store.BandReadonly || bs.Reason != store.ReasonRefused || bs.Closes == 0 || bs.Note != "Deze server is voor bands uit de buurt." {
		t.Fatalf("refused draft = %+v", bs)
	}
	want(t, pub.do("POST", "/api/songs", map[string]any{"body": "Title: Nog een\n\n[A]\nC\nla\n"}, nil), 403)
	var songs []map[string]any
	want(t, pub.do("GET", "/api/songs", nil, &songs), 200) // still readable, to save what they made
	if len(songs) != 1 {
		t.Fatalf("songs readable = %d", len(songs))
	}
	want(t, pub.do("DELETE", "/api/band/opheffen", nil, nil), 403) // no lid undoes the admin's refusal
	var stt store.RequestStatus
	want(t, pub.do("POST", "/api/band-requests/status", map[string]string{"code": code}, &stt), 200)
	if stt.State != "rejected" || stt.Note == "" || !stt.Draft {
		t.Fatalf("status = %+v", stt)
	}

	// A lapsed request closes its draft the same way.
	code2, _ := st.AddBandRequest(ctx, store.BandRequest{Name: "Iris", Band: "Laat", Note: "x", Age16: true})
	p2 := newClient(t, ts.URL)
	want(t, p2.do("POST", "/api/band-requests/draft", map[string]any{"code": code2}, nil), 200)
	st.DB.Exec(`UPDATE band_requests SET expires_at = 1 WHERE name = 'Iris'`)
	want(t, p2.do("POST", "/api/band-requests/status", map[string]string{"code": code2}, &stt), 200)
	me.BandStatus = nil
	want(t, p2.do("GET", "/api/me", nil, &me), 200)
	if stt.State != "expired" || me.BandStatus == nil || me.BandStatus.Reason != store.ReasonRefused {
		t.Fatalf("lapsed: %+v %+v", stt, me.BandStatus)
	}
}
