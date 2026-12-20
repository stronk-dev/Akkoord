package server

import (
	"context"
	"testing"

	"github.com/stronk-dev/akkoord/internal/store"
)

func TestAdminInviteChain(t *testing.T) {
	ts, st := setup(t)
	ctx := context.Background()
	ws, _ := st.CreateWorkspace(ctx, "Akker")
	admin := joined(t, ts, st, ws, "Mira")
	makeAdmin(t, st, admin)
	first := joined(t, ts, st, ws, "Pim")
	trusted(t, st, first)
	second := signUpMusician(t, ts.URL, makeMusicianInvite(t, first, "").Token, "Eef")
	trusted(t, st, second)
	root, adult := accountOf(t, first), accountOf(t, second)
	young := accountOf(t, signUpMusician(t, ts.URL, makeMusicianInvite(t, second, "").Token, "Jan"))
	child := accountOf(t, signUpMusician(t, ts.URL, makeMusicianInvite(t, second, "").Token, "Kim"))
	path := "/api/admin/invite-chain"
	change := path + "/" + itoa(root)
	want(t, first.do("GET", path, nil, nil), 404)
	want(t, first.do("PUT", change, map[string]string{"action": "pause"}, nil), 404)
	get := func() map[int64]store.ChainEntry {
		var chain []store.ChainEntry
		want(t, admin.do("GET", path, nil, &chain), 200)
		rows := map[int64]store.ChainEntry{}
		for _, x := range chain {
			rows[x.ID] = x
		}
		return rows
	}
	rows := get()
	if rows[root].Name != "Pim" || rows[young].Parent != adult || rows[child].Depth != 2 || rows[young].Via != "musician" || rows[root].Band != "Akker" || rows[child].Probation == 0 || rows[adult].Probation != 0 {
		t.Fatalf("chain %+v", rows)
	}
	put := func(action string, code int) {
		want(t, admin.do("PUT", change, map[string]string{"action": action}, nil), code)
	}
	put("pause", 204)
	put("pause", 409)
	want(t, first.do("POST", "/api/me/uitnodigingen", map[string]string{}, nil), 403)
	put("resume", 204)
	quota := func(previous, number, code int) {
		want(t, admin.do("PUT", change, map[string]any{"action": "quota", "previous": previous, "quota": number}, nil), code)
	}
	quota(3, -1, 400)
	quota(3, 1, 204)
	quota(3, 4, 409)
	makeMusicianInvite(t, first, "")
	want(t, first.do("POST", "/api/me/uitnodigingen", map[string]string{}, nil), 409)
	freeze := func(accounts []int64, code int) {
		want(t, admin.do("PUT", change, map[string]any{"action": "freeze", "accounts": accounts}, nil), code)
	}
	freeze([]int64{root, adult, young, child}, 409)
	if st.FrozenUntil(ctx, root) != 0 {
		t.Fatal("stale confirmation froze the root")
	}
	freeze([]int64{root, young, child}, 204)
	rows = get()
	if !rows[root].Frozen || rows[adult].Frozen || !rows[young].Frozen || !rows[child].Frozen || rows[root].Total != 3 || rows[adult].Total != 2 || !rows[adult].Paused || rows[child].Paused || rows[root].Quota != 1 {
		t.Fatalf("wrong scope %+v", rows)
	}
	var alerts []store.Alert
	want(t, first.do("GET", "/api/account/alerts", nil, &alerts), 200)
	if len(alerts) == 0 {
		t.Fatal("no notice")
	}
	alerts = nil
	want(t, second.do("GET", "/api/account/alerts", nil, &alerts), 200)
	if len(alerts) == 0 || alerts[0].Kind != "invites_paused" || alerts[0].Detail != "" {
		t.Fatalf("expected a neutral notice, got %+v", alerts)
	}
	staleAll(t, st)
	want(t, admin.do("GET", path, nil, nil), 403)
	put("pause", 403)
}
