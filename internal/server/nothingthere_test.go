package server

import (
	"bytes"
	"context"
	"io"
	"net/http"
	"testing"
)

// No Leerlijst is an answer, not an error: 200 with null, which every caller
// reads as "no list". The app asks it on every page.
func TestLeerlijstNoneIsAnswer(t *testing.T) {
	ts, st := setup(t)
	ws, _ := st.CreateWorkspace(context.Background(), "Wolven")
	a := joined(t, ts, st, ws, "Anna")
	rq, _ := http.NewRequest("GET", ts.URL+"/api/leerlijst", nil)
	res, err := a.c.Do(rq)
	if err != nil {
		t.Fatal(err)
	}
	b, _ := io.ReadAll(res.Body)
	res.Body.Close()
	if res.StatusCode != 200 || string(bytes.TrimSpace(b)) != "null" {
		t.Fatalf("no list: %d %s", res.StatusCode, b)
	}
}

// The header badge reads a count that needs no fresh sign-in; the full
// overview still does. Anyone but an admin gets the plain 404.
func TestAdminBadgeWithoutFreshSignIn(t *testing.T) {
	ts, st := setup(t)
	ws, _ := st.CreateWorkspace(context.Background(), "Wolven")
	a := joined(t, ts, st, ws, "Anna")
	b := joined(t, ts, st, ws, "Bas")
	anon := newClient(t, ts.URL)
	makeAdmin(t, st, a)
	var ov struct {
		OpenRequests     int `json:"open_requests"`
		OpenReports      int `json:"open_reports"`
		OpenProblems     int `json:"open_problems"`
		HeldInvites      int `json:"held_invites"`
		OpenPlanRequests int `json:"open_plan_requests"`
		Attention        struct {
			FailedJobs      int   `json:"failed_jobs"`
			OfflineMachines []any `json:"offline_machines"`
			Disks           []any `json:"disks"`
			Stale           bool  `json:"stale_backup"`
			None            bool  `json:"no_backup"`
		} `json:"attention"`
	}
	want(t, a.do("GET", "/api/admin", nil, &ov), 200)
	n := ov.OpenRequests + ov.OpenReports + ov.OpenProblems + ov.HeldInvites + ov.OpenPlanRequests + ov.Attention.FailedJobs +
		len(ov.Attention.OfflineMachines) + len(ov.Attention.Disks)
	if ov.Attention.Stale {
		n++
	}
	if ov.Attention.None {
		n++
	}
	staleAll(t, st)
	var out map[string]any
	want(t, a.do("GET", "/api/admin", nil, &out), 403)
	var badge map[string]any
	want(t, a.do("GET", "/api/admin/badge", nil, &badge), 200)
	if len(badge) != 1 || badge["count"] != float64(n) {
		t.Fatalf("badge %v, overview says %d", badge, n)
	}
	for _, c := range []*client{anon, b} {
		want(t, c.do("GET", "/api/admin/badge", nil, nil), 404)
	}
}
