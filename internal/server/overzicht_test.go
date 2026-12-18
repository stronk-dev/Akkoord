package server

import (
	"context"
	"encoding/json"
	"strings"
	"testing"
	"time"
)

type ovView struct {
	Bands []struct {
		Slug, Name, Tier, Until, After string
		Roles                          []string
	}
	Money   *struct{ Total int64 }
	Storage *struct{ Bytes int64 }
	Card    *struct{ On bool }
	Account struct {
		Recovery, Password bool
		Passkeys, Devices  int
		Missing            int
	}
	TodoCount int `json:"todo_count"`
}

func ovOf(t *testing.T, c *client, slug string) (ovView, string) {
	t.Helper()
	path := "/api/me/overzicht"
	if slug != "" {
		path = "/api/b/" + slug + "/me/overzicht"
	}
	var raw json.RawMessage
	want(t, c.do("GET", path, nil, &raw), 200)
	var v ovView
	if err := json.Unmarshal(raw, &v); err != nil {
		t.Fatal(err)
	}
	return v, string(raw)
}

// Ik → Overzicht (UX §4ad): your bands with your roles and an invaller's end
// date, the account state, the Vandaag count; only your own figures, and the
// session's band stays where it was.
func TestIkOverzicht(t *testing.T) {
	ts, st := setup(t)
	ctx := context.Background()
	een, _ := st.CreateWorkspace(ctx, "Een")
	anna := joined(t, ts, st, een, "Anna")
	bram, joris := newClient(t, ts.URL), newClient(t, ts.URL)
	inviteAs(t, anna, anna, bram, "invaller", "Bram")
	inviteAs(t, anna, anna, joris, "aanhang", "Joris")
	sEen := bandSlug(t, anna, "Een")
	want(t, anna.do("PUT", "/api/planner/roles", map[string]any{"roles": []string{"bas", "zang"}, "usual": []string{"bas"}}, nil), 200)

	// ---- lid: her band and usual role, the account's gaps, the same count as Vandaag ----
	a, raw := ovOf(t, anna, sEen)
	if len(a.Bands) != 1 || a.Bands[0].Name != "Een" || a.Bands[0].Tier != "lid" || strings.Join(a.Bands[0].Roles, ",") != "bas" || a.Bands[0].Until != "" {
		t.Fatalf("lid overzicht = %s", raw)
	}
	if a.Account.Recovery || a.Account.Missing < 1 || a.Account.Devices < 1 {
		t.Fatalf("account state = %s", raw)
	}
	s, _ := startOf(t, anna, sEen)
	if a.TodoCount != len(s.Todo) || a.TodoCount == 0 {
		t.Fatalf("todo_count %d, Vandaag lists %d: %s", a.TodoCount, len(s.Todo), raw)
	}
	if a.Storage != nil || a.Money != nil {
		t.Fatalf("figures without data: %s", raw)
	}

	// ---- invaller: the last day and what follows, here and in the start page's header ----
	var bm struct{ ID int64 }
	bram.do("GET", "/api/b/"+sEen+"/me", nil, &bm)
	until := time.Now().AddDate(0, 0, 12).Format("2006-01-02")
	want(t, anna.do("PUT", "/api/members/"+itoa(bm.ID)+"/invaller", map[string]string{"until": until, "after": "aanhang"}, nil), 200)
	b, raw := ovOf(t, bram, sEen)
	if len(b.Bands) != 1 || b.Bands[0].Tier != "invaller" || b.Bands[0].Until != until || b.Bands[0].After != "aanhang" {
		t.Fatalf("invaller overzicht = %s", raw)
	}
	if v, raw := startOf(t, bram, sEen); !strings.Contains(v.Context, "Invaller in Een t/m ") || !strings.HasSuffix(v.Context, ", daarna aanhang") {
		t.Fatalf("start page header = %s", raw)
	}
	// Another person's end date never shows: Anna's own row has none.
	if a, raw := ovOf(t, anna, sEen); a.Bands[0].Until != "" {
		t.Fatalf("lid sees an end date: %s", raw)
	}

	// ---- aanhang: the band, no roles; no lyrics or band material ----
	j, raw := ovOf(t, joris, sEen)
	if len(j.Bands) != 1 || j.Bands[0].Tier != "aanhang" || len(j.Bands[0].Roles) != 0 {
		t.Fatalf("aanhang overzicht = %s", raw)
	}

	// ---- no band: the page still answers, without the band ----
	want(t, joris.do("POST", "/api/band/leave", nil, nil), 200)
	h, raw := ovOf(t, joris, "")
	if len(h.Bands) != 0 || strings.Contains(raw, `"Een"`) {
		t.Fatalf("after leaving = %s", raw)
	}

	// The sub-requests leave the session's band as it was.
	var me struct{ Workspace struct{ Slug string } }
	anna.do("GET", "/api/me", nil, &me)
	if me.Workspace.Slug != sEen {
		t.Fatalf("session band moved to %q", me.Workspace.Slug)
	}
}
