package server

import (
	"context"
	"strings"
	"testing"

	"github.com/stronk-dev/akkoord/internal/store"
)

// Hoe werkt dit? per place (F17, help.go): a new account has the
// explanation open by itself (auto on) and no place seen; marking a place
// is kept once and shows on every device; the setting is the person's own
// choice; a key the app never writes is refused; an account in no band
// keeps all of it; the export carries the setting and the places.
type helpState struct {
	Auto bool     `json:"auto"`
	Seen []string `json:"seen"`
}

func TestHelpSeenPerAccount(t *testing.T) {
	ts, st := setup(t)
	ws, _ := st.CreateWorkspace(context.Background(), "De Wolven")
	noor := joined(t, ts, st, ws, "Noor")
	var h helpState
	want(t, noor.do("GET", "/api/me/help", nil, &h), 200)
	if !h.Auto || h.Seen == nil || len(h.Seen) != 0 {
		t.Fatalf("a new account: %+v, want auto on and nothing seen", h)
	}
	want(t, noor.do("POST", "/api/me/help/seen", map[string]any{"place": "liedjes"}, nil), 204)
	want(t, noor.do("POST", "/api/me/help/seen", map[string]any{"place": "bandPot"}, nil), 204)
	want(t, noor.do("POST", "/api/me/help/seen", map[string]any{"place": "liedjes"}, nil), 204)
	for _, bad := range []string{"", "Liedjes", "band/pot", "band.pot", "Liedjes2", "liedjes<script>", "x" + strings.Repeat("a", 40)} {
		want(t, noor.do("POST", "/api/me/help/seen", map[string]any{"place": bad}, nil), 400)
	}
	want(t, noor.do("GET", "/api/me/help", nil, &h), 200)
	if strings.Join(h.Seen, " ") != "bandPot liedjes" && strings.Join(h.Seen, " ") != "liedjes bandPot" {
		t.Fatalf("seen = %v, want liedjes and bandPot once each", h.Seen)
	}
	// Another account has its own.
	other := joined(t, ts, st, ws, "Kees")
	var k helpState
	want(t, other.do("GET", "/api/me/help", nil, &k), 200)
	if len(k.Seen) != 0 {
		t.Fatalf("another account sees Noor's places: %v", k.Seen)
	}
	// The setting: off, then on again.
	want(t, noor.do("PUT", "/api/me/help", map[string]any{}, nil), 400)
	want(t, noor.do("PUT", "/api/me/help", map[string]any{"auto": false}, nil), 200)
	want(t, noor.do("GET", "/api/me/help", nil, &h), 200)
	if h.Auto {
		t.Fatal("auto still on after switching it off")
	}
	// The export says both, in words.
	code, body, _ := noor.raw("GET", "/api/account/export", nil, nil)
	if code != 200 {
		t.Fatalf("export = %d", code)
	}
	all := ""
	for _, b := range unzip(t, body) {
		all += string(b)
	}
	if !strings.Contains(all, "uitleg_bij_het_eerste_bezoek") || !strings.Contains(all, `"bandPot"`) {
		t.Fatal("the export lacks the help setting or the places seen")
	}
	// In no band: the same routes work for the person.
	setTierDB(t, st, noor, store.TierAanhang)
	want(t, noor.do("POST", "/api/band/leave", nil, nil), 200)
	var none struct{ Error string }
	if noor.do("GET", "/api/songs", nil, &none) != 403 {
		t.Fatal("setup: Noor is still in a band")
	}
	want(t, noor.do("PUT", "/api/me/help", map[string]any{"auto": true}, nil), 200)
	want(t, noor.do("POST", "/api/me/help/seen", map[string]any{"place": "ikOverzicht"}, nil), 204)
	want(t, noor.do("GET", "/api/me/help", nil, &h), 200)
	if !h.Auto || len(h.Seen) != 3 {
		t.Fatalf("in no band: %+v", h)
	}
}
