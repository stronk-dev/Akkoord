package server

import (
	"context"
	"fmt"
	"strings"
	"testing"
	"time"

	"github.com/stronk-dev/akkoord/internal/store"
)

type usageView struct {
	Month string `json:"month"`
	From  int64  `json:"from"`
	To    int64  `json:"to"`
	Bands []struct {
		Band          int64  `json:"band"`
		Name          string `json:"name"`
		State         string `json:"state"`
		Plan          string `json:"plan"`
		PlanLabel     string `json:"plan_label"`
		PlanSince     int64  `json:"plan_since"`
		SinceAtLatest bool   `json:"since_at_latest"`
		Members       int    `json:"members"`
		MaxMembers    int64  `json:"max_members"`
		Joined        int    `json:"joined"`
		Left          int    `json:"left"`
		Storage       int64  `json:"storage"`
		Media         int64  `json:"media"`
		StorageMax    int64  `json:"storage_max"`
		LiveSecs      int64  `json:"live_seconds"`
		LiveHours     int64  `json:"live_hours"`
		FWBytes       int64  `json:"frameworks_bytes"`
		Changes       []struct {
			At         int64  `json:"at"`
			Kind       string `json:"kind"`
			Plan       string `json:"plan"`
			PlanLabel  string `json:"plan_label"`
			From       string `json:"from"`
			Exceptions any    `json:"exceptions"`
		} `json:"changes"`
	} `json:"bands"`
}

// Hosten voor andere bands (E50, DESIGN §6.4): a place that hosts bands
// downloads each band's usage for a month (members now and who joined or
// left, storage, live time cut at the month's edges, video at Frameworks,
// and the plan history from capability_revisions: the first assignment,
// a plan change, new exceptions and an edit of the plan itself), and fills
// terms and a processing agreement from what the server knows, in Dutch or
// English, marked as a template and never carrying band content.
func TestHostedUsage(t *testing.T) {
	ctx := context.Background()
	clock, _ := skipClock()
	ts, st := setupWith(t, clock)
	wolven, _ := st.CreateWorkspace(ctx, "Wolven")
	kraaien, _ := st.CreateWorkspace(ctx, "Kraaien")
	a := joined(t, ts, st, wolven, "Anna")
	b := joined(t, ts, st, wolven, "Bas")
	joined(t, ts, st, wolven, "Cor")
	joined(t, ts, st, kraaien, "Dirk")
	makeAdmin(t, st, a)

	// Last month, in the server's time zone.
	now := time.Now()
	this := time.Date(now.Year(), now.Month(), 1, 0, 0, 0, 0, time.Local)
	prev := this.AddDate(0, -1, 0)
	month := prev.Format("2006-01")
	at := func(day, hour int) int64 {
		return prev.AddDate(0, 0, day-1).Add(time.Duration(hour) * time.Hour).Unix()
	}
	exec := func(q string, args ...any) {
		t.Helper()
		if _, err := st.DB.Exec(q, args...); err != nil {
			t.Fatal(q, err)
		}
	}

	// Plans: Plus with limits; Wolven goes basis → plus → plus with an
	// exception, and Plus itself changes in the month.
	if err := st.SavePlan(ctx, store.CLI, store.Plan{Key: "plus", Label: "Plus", MaxMembers: 12, StorageMB: 2048, Description: "Meer opslag."}); err != nil {
		t.Fatal(err)
	}
	if err := st.SetBandPlan(ctx, store.CLI, wolven, "basis"); err != nil {
		t.Fatal(err)
	}
	if err := st.SetBandPlan(ctx, store.CLI, wolven, "plus"); err != nil {
		t.Fatal(err)
	}
	off := false
	if err := st.SetBandFeatures(ctx, store.CLI, wolven, nil, &store.Overrides{Video: &off}, nil); err != nil {
		t.Fatal(err)
	}
	// Saved again without a change: no line in the history.
	if err := st.SetBandFeatures(ctx, store.CLI, wolven, nil, &store.Overrides{Video: &off}, nil); err != nil {
		t.Fatal(err)
	}
	// Plus edited three times in the month: on day 5, before Wolven was on
	// it (not Wolven's business); on day 20 (more members and live hours);
	// on day 21 only its order (nothing a band gets).
	planRev := func(p store.Plan, at int64) {
		t.Helper()
		if err := st.SavePlan(ctx, store.CLI, p); err != nil {
			t.Fatal(err)
		}
		exec(`UPDATE capability_revisions SET created_at = ? WHERE id = (SELECT max(id) FROM capability_revisions WHERE workspace_id IS NULL AND plan_key = ?)`, at, p.Key)
	}
	exec(`UPDATE capability_revisions SET created_at = ? WHERE workspace_id IS NULL AND plan_key = 'plus'`, prev.AddDate(0, -2, 0).Unix())
	plus := store.Plan{Key: "plus", Label: "Plus", MaxMembers: 12, StorageMB: 2048, Parts: "auto", Video: true, Alignment: true, Description: "Meer opslag!"}
	planRev(plus, at(5, 9))
	plus.MaxMembers, plus.LiveHours, plus.Description = 15, 10, "Meer opslag."
	planRev(plus, at(20, 9))
	plus.Rank = 500
	planRev(plus, at(21, 9))
	var revs []int64
	rows, _ := st.DB.Query(`SELECT id FROM capability_revisions WHERE workspace_id = ? ORDER BY id`, wolven)
	for rows.Next() {
		var id int64
		rows.Scan(&id)
		revs = append(revs, id)
	}
	rows.Close()
	if len(revs) != 4 {
		t.Fatalf("band revisions: %v", revs)
	}
	exec(`UPDATE capability_revisions SET created_at = ? WHERE id = ?`, prev.AddDate(0, -2, 0).Unix(), revs[0]) // before the month
	exec(`UPDATE capability_revisions SET created_at = ? WHERE id = ?`, at(10, 12), revs[1])
	exec(`UPDATE capability_revisions SET created_at = ? WHERE id = ?`, at(12, 9), revs[2])
	exec(`UPDATE capability_revisions SET created_at = ? WHERE id = ?`, at(13, 9), revs[3])
	// Cor joined in the month, Bas left in it; Anna joined before it.
	exec(`UPDATE members SET created_at = ? WHERE workspace_id = ?`, prev.AddDate(0, -3, 0).Unix(), wolven)
	exec(`UPDATE members SET created_at = ? WHERE display_name = 'Cor'`, at(5, 20))
	exec(`UPDATE members SET removed_at = ? WHERE display_name = 'Bas'`, at(25, 20))
	// 3 MB of recordings, 1 MB of media.
	exec(`INSERT INTO recordings(workspace_id, day, name, state, size, ext) VALUES (?, '2026-01-02', 'Repetitie', 'draft', 3145728, 'wav')`, wolven)
	exec(`INSERT INTO media(workspace_id, day, part, kind, name, size, state, ext, created_at, updated_at) VALUES (?, '2026-12-01', 'avond', 'photo', 'x', 1048576, 'ready', 'jpg', 1, 1)`, wolven)
	// Live: half an hour over the month's start, 90 minutes in it, one in the next month.
	exec(`INSERT INTO live_time VALUES (1, ?, NULL, ?, ?)`, wolven, prev.Unix()-1800, prev.Unix()+1800)
	exec(`INSERT INTO live_time VALUES (2, ?, NULL, ?, ?)`, wolven, at(15, 20), at(15, 20)+5400)
	exec(`INSERT INTO live_time VALUES (3, ?, NULL, ?, ?)`, wolven, this.Unix()+60, this.Unix()+660)
	exec(`INSERT INTO fw_objects(workspace_id, kind, remote_id, remote_name, state, bytes, created_at, changed_at) VALUES (?, 'vod', 'r1', 'ak-x-vod-1', 'ready', 5000, 1, 1), (?, 'vod', 'r2', 'ak-x-vod-2', 'gone', 7000, 1, 1)`, wolven, wolven)

	var u usageView
	want(t, b.do("GET", "/api/admin/usage", nil, nil), 404) // admins only
	want(t, a.do("GET", "/api/admin/usage?month=2026-13", nil, nil), 400)
	want(t, a.do("GET", "/api/admin/usage?band=999", nil, nil), 404)
	want(t, a.do("GET", "/api/admin/usage?month="+month, nil, &u), 200)
	if u.Month != month || u.From != prev.Unix() || u.To != this.Unix() || len(u.Bands) != 2 || u.Bands[0].Name != "Kraaien" || u.Bands[1].Name != "Wolven" {
		t.Fatalf("the month and its bands: %+v", u)
	}
	w := u.Bands[1]
	if w.Plan != "plus" || w.PlanLabel != "Plus" || w.State != "active" || w.MaxMembers != 15 || w.StorageMax != 2048<<20 || w.LiveHours != 10 {
		t.Fatalf("plan and limits: %+v", w)
	}
	if w.Members != 2 || w.Joined != 1 || w.Left != 1 {
		t.Fatalf("members now 2 (Anna, Cor), Cor joined and Bas left in the month: %+v", w)
	}
	if w.Storage != 4<<20 || w.Media != 1<<20 {
		t.Fatalf("storage: %d, media %d", w.Storage, w.Media)
	}
	if w.LiveSecs != 1800+5400 {
		t.Fatalf("live time in the month: %d", w.LiveSecs)
	}
	if w.FWBytes != 5000 {
		t.Fatalf("Frameworks bytes (a gone object does not count): %d", w.FWBytes)
	}
	var kinds []string
	for _, c := range w.Changes {
		kinds = append(kinds, c.Kind+":"+c.From+">"+c.Plan)
	}
	if strings.Join(kinds, ",") != "plan:basis>plus,exceptions:>plus,plan_edit:>plus" {
		t.Fatalf("plan history in the month: %v", kinds)
	}
	if w.PlanSince != at(10, 12) || w.SinceAtLatest {
		t.Fatalf("on Plus since the change: %d (%v)", w.PlanSince, w.SinceAtLatest)
	}
	if ex, _ := w.Changes[1].Exceptions.(map[string]any); ex == nil || ex["video"] != false {
		t.Fatalf("the exception is named: %#v", w.Changes[1].Exceptions)
	}
	k := u.Bands[0]
	if k.Plan != "basis" || len(k.Changes) != 0 || k.LiveSecs != 0 || k.Members != 1 || k.SinceAtLatest {
		t.Fatalf("a band nobody changed: %+v", k)
	}
	// This month: only the stream of this month, no change; one band.
	var cur usageView
	want(t, a.do("GET", fmt.Sprintf("/api/admin/usage?band=%d", wolven), nil, &cur), 200)
	if cur.Month != this.Format("2006-01") || len(cur.Bands) != 1 || len(cur.Bands[0].Changes) != 0 || cur.Bands[0].Joined != 0 {
		t.Fatalf("this month: %+v", cur)
	}
	if s := cur.Bands[0].LiveSecs; now.Unix() > this.Unix()+660 && s != 600 {
		t.Fatalf("live time this month: %d", s)
	}
	// The month before: Wolven's first revision makes its plan known only at the latest.
	exec(`DELETE FROM capability_revisions WHERE id IN (?, ?, ?)`, revs[1], revs[2], revs[3])
	exec(`UPDATE workspaces SET plan = 'basis' WHERE id = ?`, wolven)
	want(t, a.do("GET", "/api/admin/usage?month="+month+fmt.Sprintf("&band=%d", wolven), nil, &u), 200)
	if w := u.Bands[0]; !w.SinceAtLatest || w.PlanSince != prev.AddDate(0, -2, 0).Unix() {
		t.Fatalf("a first revision: since %d at latest %v", w.PlanSince, w.SinceAtLatest)
	}
	exec(`UPDATE workspaces SET plan = 'plus' WHERE id = ?`, wolven)

	// ---- the templates ----
	type tpl struct {
		Text            string
		Open            int
		File            string
		OperatorMissing bool `json:"operator_missing"`
		WhereMissing    bool `json:"where_missing"`
	}
	var d tpl
	want(t, b.do("GET", "/api/admin/hosting/template?kind=terms", nil, nil), 404)
	want(t, a.do("GET", "/api/admin/hosting/template?kind=nda", nil, nil), 400)
	want(t, a.do("GET", "/api/admin/hosting/template?kind=terms&lang=de", nil, nil), 400)
	want(t, a.do("GET", "/api/admin/hosting/template?kind=terms&band=999", nil, nil), 404)
	want(t, a.do("GET", "/api/admin/hosting/template?kind=terms&lang=nl", nil, &d), 200)
	if !strings.HasPrefix(d.Text, "SJABLOON · GEEN JURIDISCH ADVIES") || !d.OperatorMissing || !d.WhereMissing ||
		!strings.Contains(d.Text, "[[naam van de aanbieder]]") || !strings.Contains(d.Text, "[[naam van de band]]") || d.File != "voorwaarden.txt" || d.Open == 0 {
		t.Fatalf("an empty server's terms: %+v", d)
	}
	// Fill Beheer's contact fields, where it runs, a machine with its owner.
	want(t, a.do("PUT", "/api/admin/about", map[string]any{"operator_name": "Oefencomplex De Kelder", "operator_contact": "beheer@kelder.example"}, nil), 204)
	want(t, a.do("PUT", "/api/admin/card", map[string]any{"fields": map[string]any{"host": map[string]any{"value": "VPS bij een hoster in Amsterdam", "was": ""}}}, nil), 200)
	exec(`INSERT INTO machines(id, name, created_at, seen_at) VALUES ('m-nas', 'nas', unixepoch(), unixepoch())`)
	exec(`INSERT INTO placement_machines(machine_id, subject, created_at) VALUES ('m-nas', 'class:recordings', 1)`)
	want(t, a.do("PUT", "/api/admin/card", map[string]any{"fields": map[string]any{"machine:m-nas:owner": map[string]any{"value": "Bas", "was": ""}}}, nil), 200)
	want(t, a.do("GET", fmt.Sprintf("/api/admin/hosting/template?kind=terms&lang=nl&band=%d", wolven), nil, &d), 200)
	for _, s := range []string{"Oefencomplex De Kelder", "beheer@kelder.example", "Band: Wolven", "Plan: Plus. Meer opslag.", "leden: tot 15", "opslag (opnames, partijen, foto's en video's): 2 GB", "/huisregels", "Als deze server ooit stopt"} {
		if !strings.Contains(d.Text, s) {
			t.Fatalf("terms miss %q:\n%s", s, d.Text)
		}
	}
	if d.OperatorMissing || d.WhereMissing || d.File != "voorwaarden-wolven.txt" {
		t.Fatalf("filled: %+v", d)
	}
	want(t, a.do("GET", fmt.Sprintf("/api/admin/hosting/template?kind=dpa&lang=en&band=%d", wolven), nil, &d), 200)
	for _, s := range []string{"TEMPLATE · NOT LEGAL ADVICE", "Article 28 GDPR", "Controller: the band Wolven", "Processor: Oefencomplex De Kelder",
		"hosting of the server: VPS bij een hoster in Amsterdam", "the machine nas of Bas", "push services of the browser makers"} {
		if !strings.Contains(d.Text, s) {
			t.Fatalf("processing agreement misses %q:\n%s", s, d.Text)
		}
	}
	if d.File != "processing-agreement-wolven.txt" {
		t.Fatalf("file: %s", d.File)
	}
	// No member names or band content in either.
	for _, s := range []string{"Anna", "Cor", "Dirk", "Repetitie"} {
		if strings.Contains(d.Text, s) {
			t.Fatalf("the agreement carries %q", s)
		}
	}
	// Push switched off server-wide: no longer a sub-processor.
	exec(`INSERT INTO server_settings(key, value) VALUES ('push', 'off') ON CONFLICT(key) DO UPDATE SET value = excluded.value`)
	want(t, a.do("GET", "/api/admin/hosting/template?kind=dpa&lang=nl", nil, &d), 200)
	if strings.Contains(d.Text, "pushdiensten") || !strings.Contains(d.Text, "[[naam van de band]]") {
		t.Fatalf("push off, no band:\n%s", d.Text)
	}
}
