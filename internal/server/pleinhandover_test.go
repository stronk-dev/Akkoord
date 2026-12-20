package server

import (
	"context"
	"strings"
	"testing"
	"time"

	"github.com/stronk-dev/akkoord/internal/store"
)

type orphanRes struct {
	ID         int64
	Conv       int64
	Owner      string
	OwnerID    int64 `json:"owner_id"`
	Slow       int
	Orphan     bool
	OrphanWhy  string `json:"orphan_why"`
	OfferTo    string `json:"offer_to"`
	OfferBy    string `json:"offer_by"`
	OfferMine  bool   `json:"offer_mine"`
	Moderator  bool
	Moderators []store.PleinPerson
}

func orphanPlein(t *testing.T, c *client, id int64) orphanRes {
	t.Helper()
	var out struct{ Pleinen []orphanRes }
	want(t, c.do("GET", "/api/pleinen", nil, &out), 200)
	for _, p := range out.Pleinen {
		if p.ID == id {
			return p
		}
	}
	t.Fatalf("plein %d not listed", id)
	return orphanRes{}
}

// pleinNotices: the viewer's current 'plein' notices, as "what:plein why".
func pleinNotices(t *testing.T, c *client) []store.Notice {
	t.Helper()
	var ns []store.Notice
	want(t, c.do("GET", "/api/notices", nil, &ns), 200)
	var out []store.Notice
	for _, n := range ns {
		if n.Kind == "plein" {
			out = append(out, n)
		}
	}
	return out
}

func hasPleinNotice(ns []store.Notice, what string, plein int64) bool {
	for _, n := range ns {
		if n.What == what && n.Plein == plein {
			return true
		}
	}
	return false
}

// Moderation is personal. Losing the last musician prompts admins only.
// A band's rest leaves its members' forum roles intact.
func TestPleinHandover(t *testing.T) {
	ts, st := setup(t)
	ctx := context.Background()
	wolven, _ := st.CreateWorkspace(ctx, "De Wolven")
	koper, _ := st.CreateWorkspace(ctx, "Koperkapel")
	beheer, _ := st.CreateWorkspace(ctx, "Beheerband")
	sanne := joined(t, ts, st, wolven, "Sanne")
	bas := joined(t, ts, st, wolven, "Bas")
	kees := joined(t, ts, st, koper, "Kees")
	ad := joined(t, ts, st, beheer, "Ad")
	makeAdmin(t, st, ad)
	st.DB.Exec(`UPDATE accounts SET probation_off = unixepoch()`)
	sanneID, basID, keesID := memberID(t, sanne), memberID(t, bas), memberID(t, kees)

	// The admin seeds Gear for De Wolven: Sanne (its first lid) moderates.
	var gear orphanRes
	want(t, ad.do("POST", "/api/admin/pleinen", map[string]any{"title": "Gear", "kind": "onderwerp", "audience": "muzikanten", "owner": wolven}, &gear), 201)
	if p := orphanPlein(t, kees, gear.ID); p.Orphan || len(p.Moderators) != 1 || p.Moderators[0].ID != sanneID {
		t.Fatalf("a fresh plein = %+v", p)
	}
	if told, _, _ := st.SweepPleinOrphans(ctx); len(told) != 0 {
		t.Fatalf("sweep with a moderator told %v", told)
	}

	// ---- departure: Sanne leaves De Wolven (Overdracht) ----
	var d struct{ ID int64 }
	want(t, bas.do("POST", "/api/departures", map[string]any{"member": sanneID}, &d), 200)
	want(t, bas.do("POST", "/api/departures/"+itoa(d.ID)+"/finish", map[string]any{"afscheid": false}, nil), 200)
	p := orphanPlein(t, kees, gear.ID)
	if !p.Orphan || p.OrphanWhy != "vertrokken" || len(p.Moderators) != 0 || p.Moderator {
		t.Fatalf("after the departure, everyone sees no moderator: %+v", p)
	}
	// No one in the former band inherits a role or a prompt.
	if ns := pleinNotices(t, bas); len(ns) != 0 {
		t.Fatalf("former band got %+v", ns)
	}
	if ns := pleinNotices(t, ad); !hasPleinNotice(ns, "admin", gear.ID) || ns[0].State != "vertrokken" || ns[0].PleinTitle != "Gear" || ns[0].Band != "" {
		t.Fatalf("admin's notices = %+v", ns)
	}
	if ns := pleinNotices(t, kees); len(ns) != 0 {
		t.Fatalf("another band got %+v", ns)
	}
	if told, _, _ := st.SweepPleinOrphans(ctx); len(told) != 0 {
		t.Fatalf("a second sweep prompts again: %v", told)
	}
	var log []store.PleinLogEntry
	want(t, ad.do("GET", "/api/pleinen/"+itoa(gear.ID)+"/log", nil, &log), 200)
	if len(log) == 0 || log[0].Action != "geen moderator" {
		t.Fatalf("log = %+v", log)
	}
	// Without a moderator, posting goes on as usual (no forced slow mode).
	for _, text := range []string{"Wie heeft een DI-box?", "Iemand?"} {
		if code, _, j := pleinPost(t, kees, gear.Conv, map[string]any{"text": text}); code != 201 {
			t.Fatalf("post without a moderator = %d %v", code, j)
		}
	}
	// Only the admin can restore moderation.
	want(t, bas.do("PUT", "/api/pleinen/"+itoa(gear.ID)+"/moderators", map[string]any{"members": []int64{basID}}, nil), 403)
	want(t, ad.do("PUT", "/api/pleinen/"+itoa(gear.ID)+"/moderators", map[string]any{"members": []int64{basID}}, nil), 200)
	if p := orphanPlein(t, kees, gear.ID); p.Orphan {
		t.Fatalf("a moderator named, still orphan: %+v", p)
	}
	if ns := pleinNotices(t, bas); len(ns) != 0 {
		t.Fatalf("resolved prompt still listed: %+v", ns)
	}
	if ns := pleinNotices(t, ad); len(ns) != 0 {
		t.Fatalf("resolved admin prompt still listed: %+v", ns)
	}

	// ---- rest: De Wolven goes to rest; the forum is independent ----
	var rs store.RestState
	want(t, bas.do("GET", "/api/rust", nil, &rs), 200)
	if len(rs.Pleinen) != 0 {
		t.Fatalf("Rusten still names the plein: %+v", rs)
	}
	want(t, bas.do("POST", "/api/rust/vote", nil, nil), 200)
	if bs := st.BandStatusOf(ctx, wolven); bs.State != store.BandReadonly {
		t.Fatalf("De Wolven does not rest: %+v", bs)
	}
	p = orphanPlein(t, kees, gear.ID)
	if p.Orphan || !orphanPlein(t, bas, gear.ID).Moderator || len(pleinNotices(t, ad)) != 0 {
		t.Fatalf("rest changed forum roles: %+v", p)
	}
	var cand struct{ People []store.PleinPerson }
	want(t, bas.do("GET", "/api/pleinen/"+itoa(gear.ID)+"/handover", nil, &cand), 200)
	if len(cand.People) != 1 || cand.People[0].ID != keesID || cand.People[0].Band != "Koperkapel" {
		t.Fatalf("candidates = %+v", cand.People)
	}
	want(t, kees.do("POST", "/api/pleinen/"+itoa(gear.ID)+"/handover", map[string]any{"member": keesID}, nil), 403) // not his to give
	want(t, bas.do("POST", "/api/pleinen/"+itoa(gear.ID)+"/handover", map[string]any{"member": sanneID}, nil), 400) // not a candidate
	want(t, bas.do("POST", "/api/pleinen/"+itoa(gear.ID)+"/handover", map[string]any{"member": keesID}, nil), 200)
	if p := orphanPlein(t, kees, gear.ID); !p.OfferMine || p.OfferBy != "Bas · De Wolven" {
		t.Fatalf("Kees does not see the offer: %+v", p)
	}
	if p := orphanPlein(t, bas, gear.ID); p.OfferTo != "Kees · Koperkapel" || p.OfferMine {
		t.Fatalf("Bas does not see his offer: %+v", p)
	}
	if !hasPleinNotice(pleinNotices(t, kees), "offer", gear.ID) {
		t.Fatal("Kees got no notice of the offer")
	}
	want(t, ad.do("POST", "/api/pleinen/"+itoa(gear.ID)+"/handover/answer", map[string]any{"accept": true}, nil), 404) // not for the admin
	var took orphanRes
	want(t, kees.do("POST", "/api/pleinen/"+itoa(gear.ID)+"/handover/answer", map[string]any{"accept": true}, &took), 200)
	if took.Orphan || took.OwnerID != 0 || !took.Moderator || len(took.Moderators) != 1 || took.Moderators[0].ID != keesID || took.OfferTo != "" {
		t.Fatalf("after accepting = %+v", took)
	}
	if ns := pleinNotices(t, kees); len(ns) != 0 {
		t.Fatalf("answered offer still listed: %+v", ns)
	}
	if ns := pleinNotices(t, ad); len(ns) != 0 {
		t.Fatalf("admin prompt after the hand-over: %+v", ns)
	}

	// ---- the admin assigns: Kees is removed from Koperkapel's member list ----
	if _, err := st.DB.Exec(`UPDATE members SET removed_at = unixepoch() WHERE id = ?`, keesID); err != nil {
		t.Fatal(err)
	}
	if told, _, _ := st.SweepPleinOrphans(ctx); len(told) == 0 {
		t.Fatal("the sweep missed a removed moderator")
	}
	want(t, ad.do("PUT", "/api/admin/pleinen/"+itoa(gear.ID)+"/owner", map[string]any{"moderator": keesID}, nil), 400) // no longer a musician
	var as orphanRes
	want(t, ad.do("PUT", "/api/admin/pleinen/"+itoa(gear.ID)+"/owner", map[string]any{"moderator": memberID(t, ad)}, &as), 200)
	if as.Orphan || as.OwnerID != 0 || len(as.Moderators) != 1 || as.Moderators[0].Name != "Ad" {
		t.Fatalf("assigned = %+v", as)
	}
	if !hasPleinNotice(pleinNotices(t, ad), "assigned", gear.ID) {
		t.Fatal("the assigned person got no notice")
	}
	want(t, sanne.do("PUT", "/api/admin/pleinen/"+itoa(gear.ID)+"/owner", map[string]any{"band": koper}, nil), 404) // admins only
}

// The prompts about a plein without a moderator and a hand-over offer go out
// as Web Push under "requests": a name, the plein's name and the path, never
// what was written in the plein.
func TestPleinHandoverPush(t *testing.T) {
	ts, st, _ := setupPush(t)
	ctx := context.Background()
	fp := newFakePush(t)
	wolven, _ := st.CreateWorkspace(ctx, "De Wolven")
	koper, _ := st.CreateWorkspace(ctx, "Koperkapel")
	beheer, _ := st.CreateWorkspace(ctx, "Beheerband")
	sanne, bas := joined(t, ts, st, wolven, "Sanne"), joined(t, ts, st, wolven, "Bas")
	kees, ad := joined(t, ts, st, koper, "Kees"), joined(t, ts, st, beheer, "Ad")
	makeAdmin(t, st, ad)
	st.DB.Exec(`UPDATE accounts SET probation_off = unixepoch()`)
	sanneID, keesID := memberID(t, sanne), memberID(t, kees)
	want(t, fp.subscribe(bas, "/bas", "requests"), 200)
	want(t, fp.subscribe(ad, "/ad", "requests"), 200)
	want(t, fp.subscribe(kees, "/kees", "requests"), 200)
	var gear orphanRes
	want(t, ad.do("POST", "/api/admin/pleinen", map[string]any{"title": "Gear", "kind": "onderwerp", "audience": "muzikanten", "owner": wolven}, &gear), 201)
	if code, _, _ := pleinPost(t, kees, gear.Conv, map[string]any{"text": "Geheime pedaaltip"}); code != 201 {
		t.Fatalf("post = %d", code)
	}
	var d struct{ ID int64 }
	want(t, bas.do("POST", "/api/departures", map[string]any{"member": sanneID}, &d), 200)
	want(t, bas.do("POST", "/api/departures/"+itoa(d.ID)+"/finish", map[string]any{"afscheid": false}, nil), 200)
	path := "/scene/plein/" + itoa(gear.ID)
	if a := fp.waitFor(t, "/ad", 1)[0]; a.Body != "Gear heeft geen moderator: wijs iemand aan of sluit het" || !strings.HasSuffix(a.Path, "/beheer?tab=moderatie&view=pleinen") {
		t.Fatalf("admin's push = %+v", a)
	}
	if len(fp.messages("/bas")) != 0 {
		t.Fatal("former band prompted")
	}
	want(t, ad.do("PUT", "/api/pleinen/"+itoa(gear.ID)+"/moderators", map[string]any{"members": []int64{memberID(t, bas)}}, nil), 200)
	want(t, bas.do("POST", "/api/pleinen/"+itoa(gear.ID)+"/handover", map[string]any{"member": keesID}, nil), 200)
	if a := fp.waitFor(t, "/kees", 1)[0]; a.Body != "Bas · De Wolven wil Gear aan je overdragen: neem je het aan?" || !strings.HasSuffix(a.Path, path) {
		t.Fatalf("offer push = %+v", a)
	}
	time.Sleep(100 * time.Millisecond)
	for _, who := range []string{"/bas", "/ad", "/kees"} {
		for _, m := range fp.messages(who) {
			if strings.Contains(m.Body, "pedaal") {
				t.Fatalf("plein text pushed to %s: %+v", who, m)
			}
		}
	}
}
