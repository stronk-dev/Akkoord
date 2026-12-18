package server

import (
	"context"
	"io"
	"net/http"
	"strings"
	"testing"
	"time"

	"github.com/stronk-dev/akkoord/internal/store"
)

// Long-unused accounts (Beheer → Mensen → Lang niet gebruikt): the list uses
// existing session and passkey stamps, nothing goes on its own, the admin
// deletes one account with the normal deletion, and the privacy text names
// the threshold.
func TestInactiveAccounts(t *testing.T) {
	ts, st := setupWith(t)
	ctx := context.Background()
	ws, _ := st.CreateWorkspace(ctx, "Wolven")
	a := joined(t, ts, st, ws, "Anna")
	sa := joined(t, ts, st, ws, "Sanne")
	pi := joined(t, ts, st, ws, "Piet")
	ro := joined(t, ts, st, ws, "Roos")
	br := joined(t, ts, st, ws, "Bram")
	aAcct := makeAdmin(t, st, a)
	sAcct, sid := meAccount(t, sa), meID(sa)
	pAcct, rAcct, bAcct := meAccount(t, pi), meAccount(t, ro), meAccount(t, br)
	// Bram only saved a song today.
	want(t, br.do("POST", "/api/songs", map[string]any{"body": "Title: Haven\nKey: C\n\n[Couplet]\nC\nla la\n"}, nil), 201)
	// Roos only wrote a message today; her devices look three years old.
	if code, _ := post(t, ro, channel(t, ro, "Algemeen").ID, map[string]any{"text": "Morgen om acht?"}); code != 201 {
		t.Fatalf("Roos posts: %d", code)
	}

	// Sanne is also the only lid of a second band.
	stil, _ := st.CreateWorkspace(ctx, "Stil")
	if _, err := st.DB.Exec(`INSERT INTO members(workspace_id, account_id, display_name, tier) VALUES (?, ?, 'Sanne', 'lid')`, stil, sAcct); err != nil {
		t.Fatal(err)
	}
	// Three years without use for Sanne, Piet, Roos and Bram; Piet used a passkey today.
	old := time.Now().AddDate(-3, 0, 0).Unix()
	for _, acct := range []int64{sAcct, pAcct, rAcct, bAcct} {
		st.DB.Exec(`UPDATE sessions SET created_at = ?, last_seen_at = ?, seen = NULL WHERE account_id = ?`, old, old, acct)
		st.DB.Exec(`UPDATE accounts SET created_at = ? WHERE id = ?`, old, acct)
	}
	if _, err := st.DB.Exec(`INSERT INTO passkeys(account_id, cred_id, public_key, user_handle, alg, created_at, last_used_at) VALUES (?, x'01', x'02', x'03', -7, ?, unixepoch())`, pAcct, old); err != nil {
		t.Fatal(err)
	}

	var page store.AdminPage[store.AccountInfo]
	want(t, a.do("GET", "/api/admin/accounts?page=1&category=inactive", nil, &page), 200)
	if len(page.Items) != 1 || page.Items[0].ID != sAcct || page.Items[0].LastActive != old {
		t.Fatalf("inactive list = %+v", page.Items)
	}
	if got := page.Items[0].LastLid; len(got) != 1 || got[0] != "Stil" {
		t.Fatalf("last lid = %v", got)
	}

	// The threshold is a setting: 3 to 120 months.
	want(t, a.do("PUT", "/api/admin/numbers", map[string]any{"inactive_months": 2}, nil), 400)
	want(t, a.do("PUT", "/api/admin/numbers", map[string]any{"inactive_months": 48}, nil), 204)
	want(t, a.do("GET", "/api/admin/accounts?page=1&category=inactive", nil, &page), 200)
	if len(page.Items) != 0 {
		t.Fatalf("48 months still lists %+v", page.Items)
	}
	// The privacy text names it, signed out.
	res, err := http.Get(ts.URL + "/privacy")
	if err != nil {
		t.Fatal(err)
	}
	body, _ := io.ReadAll(res.Body)
	res.Body.Close()
	if !strings.Contains(string(body), "48 maanden niet gebruikt") || strings.Contains(string(body), "{{") {
		t.Fatal("the privacy text does not name the threshold")
	}
	want(t, a.do("PUT", "/api/admin/numbers", map[string]any{"inactive_months": 24}, nil), 204)

	path := "/api/admin/accounts/" + itoa(sAcct) + "/delete-inactive"
	want(t, sa.do("POST", path, map[string]any{"confirm": "verwijderen"}, nil), 404) // not an admin (also refreshes Sanne's stamp)
	st.DB.Exec(`UPDATE sessions SET last_seen_at = ?, seen = NULL WHERE account_id = ?`, old, sAcct)
	want(t, a.do("POST", path, map[string]any{"confirm": "ja"}, nil), 400)
	want(t, a.do("POST", "/api/admin/accounts/"+itoa(aAcct)+"/delete-inactive", map[string]any{"confirm": "verwijderen"}, nil), 409) // own account
	want(t, a.do("POST", "/api/admin/accounts/"+itoa(pAcct)+"/delete-inactive", map[string]any{"confirm": "verwijderen"}, nil), 409) // used recently
	want(t, a.do("POST", "/api/admin/accounts/"+itoa(rAcct)+"/delete-inactive", map[string]any{"confirm": "verwijderen"}, nil), 409) // wrote recently
	want(t, a.do("POST", path, map[string]any{"confirm": "verwijderen"}, nil), 200)
	want(t, sa.do("GET", "/api/me", nil, nil), 401)
	want(t, a.do("POST", path, map[string]any{"confirm": "verwijderen"}, nil), 404) // gone already
	want(t, pi.do("GET", "/api/me", nil, nil), 200)                                 // nothing else went

	// The normal deletion with its defaults: the name stays with the band,
	// the band where Sanne was the last lid becomes read-only.
	var name, tier, status string
	st.DB.QueryRow(`SELECT display_name, tier FROM members WHERE id = ?`, sid).Scan(&name, &tier)
	if name != "Sanne" || tier != store.TierOudLid {
		t.Fatalf("Sanne after deletion = %q %q", name, tier)
	}
	st.DB.QueryRow(`SELECT status FROM workspaces WHERE id = ?`, stil).Scan(&status)
	if status != "readonly" {
		t.Fatalf("Stil = %q", status)
	}
	var actor, detail string
	st.DB.QueryRow(`SELECT actor_name, detail FROM admin_log WHERE action = 'account_delete_inactive'`).Scan(&actor, &detail)
	if actor != "Anna" || !strings.HasPrefix(detail, "lang niet gebruikt, laatst ") {
		t.Fatalf("audit = %q %q", actor, detail)
	}
}
