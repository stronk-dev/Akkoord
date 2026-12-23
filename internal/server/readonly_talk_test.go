package server

import (
	"context"
	"testing"

	"github.com/stronk-dev/akkoord/internal/store"
)

// S47, leader's decision (23 Dec): on a read-only band the band keeps talking.
// Messages, replies to a band post, recording comments, reactions, editing and
// deleting your own message, marking as read and Melden still pass for every
// reason but a move: a band that moves is writable on one server at a time, so
// a message on the old one would be lost.
func TestReadonlyBandKeepsTalking(t *testing.T) {
	ts, st := setupWith(t, WithRecordings(t.TempDir(), 64<<20))
	ctx := context.Background()
	ws, _ := st.CreateWorkspace(ctx, "Wolven")
	a := joined(t, ts, st, ws, "Anna")
	b := joined(t, ts, st, ws, "Bram")
	var convs []struct {
		ID    int64
		Title string
	}
	want(t, a.do("GET", "/api/convs", nil, &convs), 200)
	var alg int64
	for _, c := range convs {
		if c.Title == "Algemeen" {
			alg = c.ID
		}
	}
	if alg == 0 {
		t.Fatalf("no Algemeen: %v", convs)
	}
	var rec struct{ ID int64 }
	want(t, a.do("POST", "/api/recordings", map[string]any{"name": "Repetitie", "day": "2026-12-12", "part": "avond", "size": 1000, "type": "audio/mpeg"}, &rec), 201)
	var theirs struct{ ID int64 }
	want(t, b.do("POST", "/api/convs/"+itoa(alg)+"/messages", map[string]any{"text": "van Bram"}, &theirs), 201)

	for _, reason := range []string{store.ReasonAdmin, store.ReasonPlan, store.ReasonRest, store.ReasonClose, store.ReasonMove} {
		// Each reason as its own flow leaves it (admin, plan, rest, closing, move).
		if _, err := st.DB.ExecContext(ctx, `UPDATE workspaces SET status = ?, status_reason = ? WHERE id = ?`, store.BandReadonly, reason, ws); err != nil {
			t.Fatal(err)
		}
		if bs := st.BandStatusOf(ctx, ws); bs.State != store.BandReadonly || bs.Reason != reason {
			t.Fatalf("%s: status %+v", reason, bs)
		}
		move := reason == store.ReasonMove
		var mine struct{ ID int64 }
		code := a.do("POST", "/api/convs/"+itoa(alg)+"/messages", map[string]any{"text": "even pauze, " + reason}, &mine)
		calls := []struct {
			what, method, path string
			body               any
		}{
			{"a reaction", "POST", "/api/messages/" + itoa(theirs.ID) + "/reactions", map[string]any{"key": "👍", "on": true}},
			{"marking a channel read", "POST", "/api/convs/" + itoa(alg) + "/seen", nil},
			{"marking all read", "POST", "/api/convs/seen", nil},
			{"a recording's comment thread", "POST", "/api/recordings/" + itoa(rec.ID) + "/conv", nil},
			{"Melden", "POST", "/api/reports", map[string]any{"kind": "message", "id": theirs.ID, "category": "spam"}},
		}
		if !move {
			if code != 201 || mine.ID == 0 {
				t.Fatalf("%s: a message = %d", reason, code)
			}
			calls = append(calls,
				struct {
					what, method, path string
					body               any
				}{"editing my message", "PUT", "/api/messages/" + itoa(mine.ID), map[string]any{"text": "even pauze (bewerkt)"}},
				struct {
					what, method, path string
					body               any
				}{"deleting my message", "DELETE", "/api/messages/" + itoa(mine.ID), nil})
		} else if code != 403 {
			t.Fatalf("move: a message = %d, want 403", code)
		}
		for _, c := range calls {
			var out map[string]any
			got := a.do(c.method, c.path, c.body, &out)
			if move && (got != 403 || out["readonly"] != true) {
				t.Errorf("move: %s = %d %v, want 403 readonly", c.what, got, out)
			}
			if !move && (got == 403 || got >= 500) {
				t.Errorf("%s: %s = %d %v, want it to pass", reason, c.what, got, out)
			}
		}
		// Other changes stay refused: a new channel, muting, attachments.
		for _, c := range [][2]string{{"POST", "/api/convs"}, {"PUT", "/api/convs/" + itoa(alg) + "/muted"}} {
			var out map[string]any
			if got := a.do(c[0], c[1], map[string]any{"title": "Nieuw", "level": "all"}, &out); got != 403 || out["readonly"] != true {
				t.Errorf("%s: %s %s = %d, want 403", reason, c[0], c[1], got)
			}
		}
	}
}
