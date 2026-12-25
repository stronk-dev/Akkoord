package transfer

import (
	"fmt"
	"strings"
	"testing"
	"time"

	"github.com/stronk-dev/akkoord/internal/store"
)

// A2 OPR-7: a move that cannot start at its moment tells the two lids (a
// line in the lids' channel, once per reason) and the admins (a notice in
// the bell while it is blocked), in words, not as a raw error. The key
// check compares the servers' versions: with another schema the band is not
// fenced (the bundle would be refused after the fence) and both sides say
// which server to update first.
func TestMoveBlockedTellsLidsAndAdmin(t *testing.T) {
	old, nieuw := newAppSide(t), newAppSide(t)
	sanne := old.admin(t, "Sanne")
	b := newLantaarns(t, old)
	old.must(t, 200, "POST", band(b.slug, "/band/verhuizen"), b.ruben, map[string]any{"target": nieuw.origin, "at": time.Now().Unix()})
	q := old.must(t, 200, "POST", band(b.slug, "/band/verhuizen/akkoord"), b.fenna, nil)["request"].(map[string]any)
	reqID := int64(q["id"].(float64))
	key := old.must(t, 200, "POST", fmt.Sprintf("/api/admin/move-requests/%d/key", reqID), sanne, nil)
	if key["update"] != "" {
		t.Fatalf("two servers on the same schema: %v", key)
	}

	lines := func() []string {
		t.Helper()
		rows, err := old.st.DB.Query(`SELECT m.body FROM messages m JOIN conversations c ON c.id = m.conversation_id WHERE c.workspace_id = ? ORDER BY m.id`, b.ws)
		check(t, err)
		defer rows.Close()
		var out []string
		for rows.Next() {
			var s string
			rows.Scan(&s)
			if strings.Contains(s, "kon nog niet beginnen") {
				out = append(out, s)
			}
		}
		return out
	}
	notice := func() (n int) {
		for i := 0; i < 100; i++ {
			old.st.DB.QueryRow(`SELECT count(*) FROM ops_conditions WHERE key = 'moves' AND noticed_at IS NOT NULL`).Scan(&n)
			if n > 0 {
				return n
			}
			time.Sleep(50 * time.Millisecond)
		}
		return n
	}

	// The other server runs another schema (as its key check would find).
	check(t, old.st.SetMoveSkew(t.Context(), reqID, "there", "v0.9.0"))
	r := old.must(t, 200, "POST", fmt.Sprintf("/api/admin/move-requests/%d/approve", reqID), sanne, map[string]any{"now": true})["request"].(map[string]any)
	if state, _ := old.status(t, b.ws); state == store.BandReadonly {
		t.Fatal("the band was fenced although the new server cannot read its bundle")
	}
	got := old.must(t, 200, "GET", band(b.slug, "/band/verhuizen"), b.ruben, nil)["request"].(map[string]any)
	if got["error"] != "update: there" || got["update"] != "there" {
		t.Fatalf("the request says which server to update: %v (approve %v)", got, r)
	}
	ls := lines()
	if len(ls) != 1 || !strings.Contains(ls[0], "oudere versie") || !strings.Contains(ls[0], "Ruben en Fenna") {
		t.Fatalf("the lids are told once, in words: %q", ls)
	}
	// The next minute tries again: no second line for the same reason.
	old.must(t, 200, "POST", fmt.Sprintf("/api/admin/move-requests/%d/approve", reqID), sanne, map[string]any{"now": true})
	if n := len(lines()); n != 1 {
		t.Fatalf("one line per reason, not per try: %d", n)
	}
	if notice() != 1 {
		t.Fatal("the admins get a notice while the move is blocked")
	}

	// After the update the key check finds the same schema: the move starts.
	old.must(t, 200, "POST", fmt.Sprintf("/api/admin/move-requests/%d/key", reqID), sanne, nil)
	r = old.must(t, 200, "POST", fmt.Sprintf("/api/admin/move-requests/%d/approve", reqID), sanne, map[string]any{"now": true})["request"].(map[string]any)
	if r["move"] == nil || r["move"] == "" {
		t.Fatalf("after the update the band is packed: %v", r)
	}
}
