package server

import (
	"context"
	"strings"
	"testing"

	"github.com/stronk-dev/akkoord/internal/store"
)

type pleinReportRes struct {
	ID          int64
	Message     int64
	TargetLabel string `json:"target_label"`
	Category    string
	State       string
	DecidedBy   string `json:"decided_by"`
	Hidden      bool
	AdminOnly   bool `json:"admin_only"`
}

// Moderation a place can delegate: a report about a message in a plein
// reaches that plein's moderators and only them (never who reported, never
// a report about themselves); they hide (the plein's own hide, logged, the
// author sees why) or take no action; unlawful and under-16 reports stay
// with beheer; Beheer sees every report but counts only its own; the admin
// chooses the Café's moderators, zero to five.
func TestPleinModeratorSeesOnlyOwnReports(t *testing.T) {
	ts, st := setup(t)
	ctx := context.Background()
	wolven, _ := st.CreateWorkspace(ctx, "De Wolven")
	koper, _ := st.CreateWorkspace(ctx, "Koperkapel")
	sanne := joined(t, ts, st, wolven, "Sanne") // moderates Gear
	lotte := joined(t, ts, st, wolven, "Lotte") // reports
	ivo := joined(t, ts, st, koper, "Ivo")      // moderates Utrecht
	bram := joined(t, ts, st, koper, "Bram")    // writes
	kees := joined(t, ts, st, koper, "Kees")    // admin
	makeAdmin(t, st, kees)

	gear := seedPlein(t, kees, "Gear", "onderwerp", "", "")
	utrecht := seedPlein(t, kees, "Utrecht", "onderwerp", "", "")
	want(t, kees.do("PUT", "/api/admin/pleinen/"+itoa(gear.ID)+"/moderators", map[string]any{"members": []int64{memberID(t, sanne)}}, nil), 200)
	want(t, kees.do("PUT", "/api/admin/pleinen/"+itoa(utrecht.ID)+"/moderators", map[string]any{"members": []int64{memberID(t, ivo)}}, nil), 200)
	if code := kees.do("PUT", "/api/admin/pleinen/"+itoa(gear.ID)+"/moderators", map[string]any{"members": []int64{}}, nil); code != 400 {
		t.Fatalf("a plein without moderators = %d, want 400 (only the Café may)", code)
	}
	if code := sanne.do("PUT", "/api/admin/pleinen/"+itoa(gear.ID)+"/moderators", map[string]any{"members": []int64{memberID(t, sanne)}}, nil); code != 404 {
		t.Fatalf("a moderator uses the admin roster = %d, want 404", code)
	}

	_, inGear, _ := pleinPost(t, bram, gear.Conv, map[string]any{"text": "Koop volgers bij mij"})
	_, inUtrecht, _ := pleinPost(t, bram, utrecht.Conv, map[string]any{"text": "Nog meer reclame"})
	_, bySanne, _ := pleinPost(t, sanne, gear.Conv, map[string]any{"text": "Graag geen reclame hier"})
	var r1, r2 struct {
		ID         int64
		Moderators bool
	}
	want(t, lotte.do("POST", "/api/reports", map[string]any{"kind": "message", "id": inGear.ID, "category": "spam", "note": "steeds weer"}, &r1), 201)
	want(t, lotte.do("POST", "/api/reports", map[string]any{"kind": "message", "id": inUtrecht.ID, "category": "spam"}, &r2), 201)
	if !r1.Moderators || !r2.Moderators {
		t.Fatalf("report answers %+v %+v, want moderators: true", r1, r2)
	}
	// Bram reports the moderator's own message: not hers to judge.
	var r3 struct{ ID int64 }
	want(t, bram.do("POST", "/api/reports", map[string]any{"kind": "message", "id": bySanne.ID, "category": "intimidatie"}, &r3), 201)

	reports := func(c *client, p int64) []pleinReportRes {
		t.Helper()
		var out []pleinReportRes
		want(t, c.do("GET", "/api/pleinen/"+itoa(p)+"/reports", nil, &out), 200)
		return out
	}
	if got := reports(sanne, gear.ID); len(got) != 1 || got[0].ID != r1.ID || got[0].Message != inGear.ID || got[0].TargetLabel != "Bram · Koperkapel" {
		t.Fatalf("Gear's moderator sees %+v, want only the report about Bram in Gear", got)
	}
	if got := reports(ivo, utrecht.ID); len(got) != 1 || got[0].ID != r2.ID {
		t.Fatalf("Utrecht's moderator sees %+v, want only Utrecht's report", got)
	}
	if code := sanne.do("GET", "/api/pleinen/"+itoa(utrecht.ID)+"/reports", nil, nil); code != 403 {
		t.Fatalf("Gear's moderator reads Utrecht's reports = %d, want 403", code)
	}
	if code := bram.do("GET", "/api/pleinen/"+itoa(gear.ID)+"/reports", nil, nil); code != 403 {
		t.Fatalf("a participant reads the reports = %d, want 403", code)
	}
	if code := ivo.do("POST", "/api/pleinen/"+itoa(gear.ID)+"/reports/"+itoa(r1.ID), map[string]any{"action": "dismiss"}, nil); code != 403 {
		t.Fatalf("another plein's moderator answers = %d, want 403", code)
	}
	if code := ivo.do("POST", "/api/pleinen/"+itoa(utrecht.ID)+"/reports/"+itoa(r1.ID), map[string]any{"action": "dismiss"}, nil); code != 404 {
		t.Fatalf("a report of another plein through one's own = %d, want 404", code)
	}
	// Never who reported, anywhere in the moderator's view.
	if _, body := raw(t, sanne, "/api/pleinen/"+itoa(gear.ID)+"/reports"); strings.Contains(body, "Lotte") || strings.Contains(body, "reporter") {
		t.Fatalf("the moderator learns who reported: %s", body)
	}

	// The bell: Gear's moderator is told, Utrecht's about Utrecht only; Lotte nothing.
	bell := func(c *client) map[int64]bool {
		t.Helper()
		var ns []struct {
			Kind, What string
			Plein      int64
		}
		want(t, c.do("GET", "/api/notices", nil, &ns), 200)
		out := map[int64]bool{}
		for _, n := range ns {
			if n.Kind == "plein" && n.What == "report" {
				out[n.Plein] = true
			}
		}
		return out
	}
	if b := bell(sanne); !b[gear.ID] || b[utrecht.ID] {
		t.Fatalf("Sanne's bell %v, want Gear only", b)
	}
	if b := bell(ivo); !b[utrecht.ID] || b[gear.ID] {
		t.Fatalf("Ivo's bell %v, want Utrecht only", b)
	}
	if b := bell(lotte); len(b) != 0 {
		t.Fatalf("the reporter's bell %v", b)
	}

	// Beheer sees all three but counts only the one about the moderator herself.
	openCount := func() int {
		t.Helper()
		var o struct {
			OpenReports int `json:"open_reports"`
		}
		want(t, kees.do("GET", "/api/admin", nil, &o), 200)
		return o.OpenReports
	}
	if n := openCount(); n != 1 {
		t.Fatalf("Beheer counts %d open reports, want 1 (the moderators answer the rest)", n)
	}
	var all []store.Report
	want(t, kees.do("GET", "/api/admin/reports", nil, &all), 200)
	if len(all) != 3 {
		t.Fatalf("Beheer lists %d reports, want all 3", len(all))
	}
	for _, x := range all {
		if x.Plein == 0 || x.PleinTitle == "" || x.Moderators != (x.ID != r3.ID) {
			t.Fatalf("Beheer's report %+v: want its plein, and moderators for all but the one about Sanne", x)
		}
	}

	// Hiding needs a reason; it hides the message (the author sees why) and logs it.
	if code := sanne.do("POST", "/api/pleinen/"+itoa(gear.ID)+"/reports/"+itoa(r1.ID), map[string]any{"action": "hide"}, nil); code != 400 {
		t.Fatalf("hide without a reason = %d, want 400", code)
	}
	var done pleinReportRes
	want(t, sanne.do("POST", "/api/pleinen/"+itoa(gear.ID)+"/reports/"+itoa(r1.ID), map[string]any{"action": "hide", "reason": "Reclame"}, &done), 200)
	if done.State != "actioned" || !done.Hidden {
		t.Fatalf("after hiding: %+v", done)
	}
	for _, m := range pleinMsgs(t, bram, gear.Conv) {
		if m.ID == inGear.ID && (!m.Hidden || m.HiddenReason != "Reclame") {
			t.Fatalf("the author sees %+v, want hidden with the reason", m)
		}
	}
	if code := sanne.do("POST", "/api/pleinen/"+itoa(gear.ID)+"/reports/"+itoa(r1.ID), map[string]any{"action": "dismiss"}, nil); code != 409 {
		t.Fatalf("answering twice = %d, want 409", code)
	}
	log, _ := st.PleinLog(ctx, gear.ID, 10)
	if len(log) == 0 || log[0].Action != "melding: verborgen" || log[0].Actor != "Sanne" {
		t.Fatalf("plein log = %+v", log)
	}
	if b := bell(sanne); b[gear.ID] {
		t.Fatal("the bell keeps the report after it was answered")
	}
	want(t, ivo.do("POST", "/api/pleinen/"+itoa(utrecht.ID)+"/reports/"+itoa(r2.ID), map[string]any{"action": "dismiss"}, &done), 200)
	if done.State != "dismissed" {
		t.Fatalf("no action: %+v", done)
	}
	x, _ := st.ReportByID(ctx, r1.ID)
	if x.State != "actioned" || x.DecidedBy != "Sanne · moderator" || !x.Hidden {
		t.Fatalf("Beheer sees %+v", x)
	}

	// Under 16 stays with beheer: the moderator may hide, never close it.
	_, again, _ := pleinPost(t, bram, gear.Conv, map[string]any{"text": "Ik ben pas twaalf"})
	var r4 struct{ ID int64 }
	want(t, lotte.do("POST", "/api/reports", map[string]any{"kind": "message", "id": again.ID, "category": "jonger16"}, &r4), 201)
	got := reports(sanne, gear.ID)
	if got[0].ID != r4.ID || !got[0].AdminOnly {
		t.Fatalf("under-16 report for the moderator: %+v", got[0])
	}
	if code := sanne.do("POST", "/api/pleinen/"+itoa(gear.ID)+"/reports/"+itoa(r4.ID), map[string]any{"action": "dismiss"}, nil); code != 409 {
		t.Fatalf("a moderator dismisses an under-16 report = %d, want 409", code)
	}
	want(t, sanne.do("POST", "/api/pleinen/"+itoa(gear.ID)+"/reports/"+itoa(r4.ID), map[string]any{"action": "hide", "reason": "Naar beheer"}, &done), 200)
	if done.State != "open" || !done.Hidden {
		t.Fatalf("under-16 after a hide: %+v", done)
	}
	if n := openCount(); n != 2 {
		t.Fatalf("Beheer counts %d, want 2 (Sanne's own and the under-16 one)", n)
	}
	// Hidden, it no longer waits for her: no count, no bell; beheer still has it.
	if b := bell(sanne); b[gear.ID] {
		t.Fatal("an under-16 report she already hid keeps her bell")
	}
	if n := st.OpenPleinReports(ctx, gear.ID, forumAcct(t, st, sanne)); n != 0 {
		t.Fatalf("Gear's count for Sanne = %d, want 0", n)
	}

	// The Café: the admin chooses its moderators, zero to five; they moderate it, they do not manage it.
	var cafe struct {
		ID         int64
		Moderator  bool
		Manager    bool
		Moderators []store.PleinPerson
	}
	var list struct {
		Pleinen []struct {
			ID   int64
			Kind string
		}
	}
	want(t, ivo.do("GET", "/api/pleinen", nil, &list), 200)
	for _, p := range list.Pleinen {
		if p.Kind == "cafe" {
			cafe.ID = p.ID
		}
	}
	if cafe.ID == 0 {
		t.Fatal("no Café")
	}
	if code := ivo.do("PUT", "/api/pleinen/"+itoa(cafe.ID)+"/moderators", map[string]any{"members": []int64{memberID(t, ivo)}}, nil); code != 403 {
		t.Fatalf("a musician picks the Café's moderators = %d, want 403", code)
	}
	want(t, kees.do("PUT", "/api/admin/pleinen/"+itoa(cafe.ID)+"/moderators", map[string]any{"members": []int64{memberID(t, ivo)}}, nil), 200)
	want(t, ivo.do("GET", "/api/pleinen/"+itoa(cafe.ID)+"/reports", nil, nil), 200)
	var overview struct {
		Public struct {
			Pages bool
			Cafe  []string
		}
	}
	want(t, kees.do("GET", "/api/admin", nil, &overview), 200)
	if !overview.Public.Pages || strings.Join(overview.Public.Cafe, ",") != "Ivo" {
		t.Fatalf("public facts = %+v", overview.Public)
	}
	want(t, kees.do("PUT", "/api/admin/pleinen/"+itoa(cafe.ID)+"/moderators", map[string]any{"members": []int64{}}, nil), 200)
	if code := ivo.do("GET", "/api/pleinen/"+itoa(cafe.ID)+"/reports", nil, nil); code != 403 {
		t.Fatalf("a former Café moderator reads reports = %d, want 403", code)
	}
}

// forumAcct: the account behind client c.
func forumAcct(t *testing.T, st *store.Store, c *client) int64 {
	t.Helper()
	var a int64
	if err := st.DB.QueryRow(`SELECT account_id FROM members WHERE id = ?`, memberID(t, c)).Scan(&a); err != nil {
		t.Fatal(err)
	}
	return a
}
