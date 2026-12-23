package server

import (
	"context"
	"encoding/json"
	"strings"
	"testing"
)

// Aanhang see only who plays (leader 23 Dec, G26 Q2): the band's lids and
// invallers with name, picture and instruments. Other aanhang, coaches,
// tiers, seats and end dates stay hidden, in the member list, a
// conversation's people and the avatars.
func TestAanhangSeeOnlyWhoPlays(t *testing.T) {
	ts, st := setup(t)
	ctx := context.Background()
	ws, _ := st.CreateWorkspace(ctx, "De Wolven")
	anna := joined(t, ts, st, ws, "Anna")
	ivo := joined(t, ts, st, ws, "Ivo")
	cora := joined(t, ts, st, ws, "Cora")
	pim := joined(t, ts, st, ws, "Pim")
	fleur := joined(t, ts, st, ws, "Fleur")
	want(t, anna.do("PUT", "/api/planner/roles", map[string]any{"roles": []string{"bas"}, "usual": []string{"bas"}}, nil), 200)
	setTierDB(t, st, ivo, "invaller")
	if _, err := st.DB.Exec(`UPDATE members SET invaller_until = '2099-01-01', invaller_after = 'aanhang' WHERE id = ?`, memberID(t, ivo)); err != nil {
		t.Fatal(err)
	}
	setTierDB(t, st, cora, "invaller")
	if _, err := st.DB.Exec(`UPDATE members SET coach = 1 WHERE id = ?`, memberID(t, cora)); err != nil {
		t.Fatal(err)
	}
	// A seat: a person of an imported band nobody signs in as yet (V06).
	if _, err := st.DB.Exec(`INSERT INTO members(workspace_id, display_name, tier, created_at) VALUES (?, 'Sem', 'lid', 1)`, ws); err != nil {
		t.Fatal(err)
	}
	fleurID := memberID(t, fleur)
	setTierDB(t, st, pim, "aanhang")
	setTierDB(t, st, fleur, "aanhang")

	var list []map[string]any
	code, body := raw(t, pim, "/api/members")
	want(t, code, 200)
	if err := json.Unmarshal([]byte(body), &list); err != nil {
		t.Fatal(err)
	}
	names := []string{}
	for _, m := range list {
		names = append(names, m["name"].(string))
	}
	if strings.Join(names, ",") != "Anna,Ivo,Sem" {
		t.Fatalf("aanhang member list: want the players Anna, Ivo and Sem, got %v", names)
	}
	for _, leak := range []string{"Fleur", "Pim", "Cora", `"tier"`, `"seat"`, `"coach"`, "invaller_until", "invaller_after", `"joined"`, `"workspace"`} {
		if strings.Contains(body, leak) {
			t.Fatalf("aanhang member list carries %s: %s", leak, body)
		}
	}
	if !strings.Contains(body, `"roles":["bas"]`) {
		t.Fatalf("aanhang member list: instruments missing: %s", body)
	}

	// A lid still sees everyone, with tiers.
	var full []map[string]any
	anna.do("GET", "/api/members", nil, &full)
	if len(full) != 6 {
		t.Fatalf("lid member list: %d", len(full))
	}

	// A conversation open to aanhang: its people for an aanhang reader are the players.
	var conv struct{ ID int64 }
	want(t, anna.do("POST", "/api/convs", map[string]any{"title": "Na het optreden", "audience": "aanhang"}, &conv), 201)
	_, people := raw(t, pim, "/api/convs/"+itoa(conv.ID)+"/people")
	if strings.Contains(people, "Fleur") || strings.Contains(people, "Cora") || !strings.Contains(people, "Anna") {
		t.Fatalf("aanhang conversation people: %s", people)
	}

	// Another aanhang's picture is not theirs to fetch.
	if _, err := st.DB.Exec(`INSERT INTO member_avatars(member_id, mime, bytes, updated_at) VALUES (?, 'image/png', x'89504e47', 1)`, fleurID); err != nil {
		t.Fatal(err)
	}
	want(t, anna.do("GET", "/api/members/"+itoa(fleurID)+"/avatar", nil, nil), 200)
	want(t, pim.do("GET", "/api/members/"+itoa(fleurID)+"/avatar", nil, nil), 404)
}
