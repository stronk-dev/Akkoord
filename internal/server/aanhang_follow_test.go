package server

import "testing"

func TestAanhangFollowsBand(t *testing.T) {
	f := newReleaseFixture(t)
	acct := account(f.fan)
	path := "/api/scene/follow/" + itoa(f.ws)
	check := func(via string, off bool) {
		t.Helper()
		var got string
		var disabled bool
		if err := f.st.DB.QueryRow(`SELECT coalesce((SELECT via FROM band_follows WHERE account_id=?1 AND workspace_id=?2),''), EXISTS(SELECT 1 FROM band_follow_off WHERE account_id=?1 AND workspace_id=?2)`, acct, f.ws).Scan(&got, &disabled); err != nil || got != via || disabled != off {
			t.Fatalf("expected %q %v, got %q %v %v", via, off, got, disabled, err)
		}
	}
	check("aanhang", false)
	want(t, f.fan.do("PUT", path, map[string]bool{"on": false}, nil), 200)
	check("", true)
	code, r := f.release(map[string]any{"recording": f.take, "title": "Nieuwe dag", "audience": "aanhang"})
	want(t, code, 201)
	if len(followNotices(t, f.fan)) != 0 {
		t.Fatal("release notice after opt-out")
	}
	want(t, f.fan.do("GET", "/api/releases/"+relID(r), nil, nil), 200)
	if _, err := f.st.DB.Exec("UPDATE members SET removed_at=1 WHERE workspace_id=? AND account_id=?", f.ws, acct); err != nil {
		t.Fatal(err)
	}
	if _, err := f.st.DB.Exec("UPDATE members SET removed_at=NULL WHERE workspace_id=? AND account_id=?", f.ws, acct); err != nil {
		t.Fatal(err)
	}
	check("", true)
	want(t, f.fan.do("PUT", path, map[string]bool{"on": true}, nil), 200)
	check("self", false)
	want(t, f.fan.do("POST", "/api/band/leave", nil, nil), 200)
	check("self", false)
}
