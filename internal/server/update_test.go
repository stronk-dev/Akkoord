package server

import (
	"encoding/json"
	"strings"
	"testing"
	"time"

	"github.com/stronk-dev/akkoord/internal/store"
)

func TestAdminUpdatePermissions(t *testing.T) {
	ctx := t.Context()
	ts, st := setup(t)
	ws, err := st.CreateWorkspace(ctx, "Quartet")
	if err != nil {
		t.Fatal(err)
	}
	admin := joined(t, ts, st, ws, "Nina")
	other := joined(t, ts, st, ws, "Lars")
	account := makeAdmin(t, st, admin)
	const endpoint = "/api/admin/update"
	var v store.UpdateStatus
	want(t, admin.do("GET", endpoint, nil, &v), 200)
	if v.Designated || v.Auto || len(v.Targets) != 0 {
		t.Fatal("unexpected installation")
	}
	want(t, other.do("GET", endpoint, nil, nil), 404)
	makeAdmin(t, st, other)
	c := store.UpdateCommand{Account: account}
	cli := func(action string) store.UpdateStatus {
		t.Helper()
		c.Action = action
		x, err := st.Update(ctx, store.CLI, c)
		if err != nil {
			t.Fatal(err)
		}
		return x.(store.UpdateStatus)
	}
	cli("designate")
	c.UpdateOffer = store.UpdateOffer{Installation: "private-one", Tag: "v2030.01.01", Commit: strings.Repeat("a", 40), Manifest: strings.Repeat("b", 64), Artifact: strings.Repeat("c", 64), Expires: time.Now().Unix() + 3600, Targets: []string{"app", "disk"}, Newer: true, Notes: "Controls updated"}
	offer := cli("publish")
	approve := map[string]any{"action": "approve", "plan": offer.Plan, "rev": offer.Rev}
	want(t, other.do("GET", endpoint, nil, &v), 200)
	if v.Designated || v.Plan != offer.Plan {
		t.Fatal("reader scope")
	}
	want(t, other.do("POST", endpoint, approve, nil), 404)
	want(t, admin.do("POST", endpoint, map[string]any{"action": "publish", "installation": "other"}, nil), 400)
	want(t, admin.do("POST", endpoint, map[string]any{"action": "confirm", "rev": offer.Rev}, nil), 404)
	want(t, admin.do("POST", endpoint, approve, &v), 200)
	if !v.Designated || !v.Approved {
		t.Fatal("approval missing")
	}
	want(t, admin.do("POST", endpoint, approve, nil), 409)
	c.Artifact = strings.Repeat("d", 64)
	replacement := cli("publish")
	if replacement.Plan == v.Plan || replacement.Approved {
		t.Fatal("changed artifact inherited approval")
	}
	approve["rev"] = replacement.Rev
	want(t, admin.do("POST", endpoint, approve, nil), 409)
	want(t, admin.do("POST", endpoint, map[string]any{"action": "policy", "rev": replacement.Rev, "auto": true, "from": "02:00", "until": "04:00", "timezone": "UTC"}, &v), 200)
	if !v.Auto || !v.Approved {
		t.Fatal("verified newer release did not qualify")
	}
	want(t, admin.do("POST", endpoint, map[string]any{"action": "withdraw", "plan": v.Plan, "rev": v.Rev}, &v), 200)
	if v.Approved {
		t.Fatal("withdrawal ignored")
	}
	c.Newer = false
	c.Tag = "v2029.01.01"
	if cli("publish").Approved {
		t.Fatal("non-newer release automatically approved")
	}
	if err = st.SetAdmin(ctx, store.CLI, account, false); err != nil {
		t.Fatal(err)
	}
	if err = st.SetAdmin(ctx, store.CLI, account, true); err != nil {
		t.Fatal(err)
	}
	want(t, admin.do("GET", endpoint, nil, &v), 200)
	if v.Designated || v.Auto {
		t.Fatal("operator authority resurrected")
	}
	logs, err := st.AdminLog(ctx, 50)
	if err != nil {
		t.Fatal(err)
	}
	b, _ := json.Marshal(logs)
	if !strings.Contains(string(b), "update_approve") || strings.Contains(string(b), c.Notes) || strings.Contains(string(b), c.Installation) || strings.Contains(string(b), c.Artifact) {
		t.Fatal("unexpected audit detail")
	}
	cli("designate")
	staleAll(t, st)
	want(t, admin.do("GET", endpoint, nil, nil), 403)
	want(t, admin.do("POST", endpoint, approve, nil), 403)
}

// The only admin designates themselves in Beheer once the Compose helper is
// connected, from a fresh session; the card's backup hint comes with it.
func TestAdminUpdateClaim(t *testing.T) {
	ctx := t.Context()
	ts, st := setup(t)
	ws, err := st.CreateWorkspace(ctx, "Quartet")
	if err != nil {
		t.Fatal(err)
	}
	admin := joined(t, ts, st, ws, "Nina")
	makeAdmin(t, st, admin)
	const endpoint = "/api/admin/update"
	var v store.UpdateStatus
	want(t, admin.do("GET", endpoint, nil, &v), 200)
	if v.Claim != "" || v.Backup != "none" {
		t.Fatalf("no helper, no backup: %+v", v)
	}
	if _, err := st.Update(ctx, store.CLI, store.UpdateCommand{UpdateRequest: store.UpdateRequest{Action: "helper"}, Helper: &store.HelperReport{Step: "idle", Running: "v2031.01.01"}}); err != nil {
		t.Fatal(err)
	}
	want(t, admin.do("GET", endpoint, nil, &v), 200)
	if v.Claim != "self" {
		t.Fatalf("the only admin may claim: %+v", v)
	}
	want(t, admin.do("PUT", "/api/account/password", map[string]string{"username": "nina", "password": "nina haar wachtwoord"}, nil), 200)
	stale(t, st)
	claim := map[string]any{"action": "claim", "rev": v.Rev}
	var refused map[string]any
	want(t, admin.do("POST", endpoint, claim, &refused), 403)
	if refused["reauth"] != true {
		t.Fatalf("asks to confirm it is you: %v", refused)
	}
	st.DB.Exec(`UPDATE sessions SET auth_at = unixepoch()`)
	v = store.UpdateStatus{}
	want(t, admin.do("POST", endpoint, claim, &v), 200)
	if !v.Designated || v.Claim != "" {
		t.Fatalf("designated: %+v", v)
	}
}
