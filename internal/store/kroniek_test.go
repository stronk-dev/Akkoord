package store

import (
	"context"
	"fmt"
	"path/filepath"
	"slices"
	"testing"
	"time"

	"github.com/stronk-dev/akkoord/internal/db/dbtest"
)

// The Kroniek's milestones: the first rehearsal, the first gig, the 10th
// gig, a release and years in Akkoord; and the band's months, counted for
// the band as a whole.
func TestKroniekMilestones(t *testing.T) {
	ctx := context.Background()
	conn, err := dbtest.Open(ctx, filepath.Join(t.TempDir(), "k.db"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { conn.Close() })
	s := &Store{DB: conn}
	ws, err := s.CreateWorkspace(ctx, "De Kade")
	if err != nil {
		t.Fatal(err)
	}
	now := time.Now()
	day := func(d int) string { return now.AddDate(0, 0, d).Format(time.DateOnly) }
	created := now.AddDate(-2, 0, -3).Unix()
	stmts := []string{
		fmt.Sprintf("UPDATE workspaces SET created_at = %d WHERE id = %d", created, ws),
		fmt.Sprintf("INSERT INTO events(workspace_id,day,part,kind,state) VALUES(%d,'%s','avond','repetitie','bevestigd')", ws, day(-40)),
		fmt.Sprintf("INSERT INTO events(workspace_id,day,part,kind,state) VALUES(%d,'%s','avond','repetitie','bevestigd')", ws, day(-2)),
		fmt.Sprintf("INSERT INTO events(workspace_id,day,part,kind,state) VALUES(%d,'%s','avond','repetitie','geschrapt')", ws, day(-1)),
		fmt.Sprintf("INSERT INTO events(workspace_id,day,part,kind,state) VALUES(%d,'%s','avond','repetitie','bevestigd')", ws, day(5)),
		fmt.Sprintf("INSERT INTO recordings(workspace_id,day,size) VALUES(%d,'%s',1)", ws, day(-3)),
		fmt.Sprintf("INSERT INTO releases(workspace_id,recording_id,title,day,created_at,updated_at) SELECT workspace_id,id,'Lantaarn','%s',1,1 FROM recordings WHERE workspace_id=%d", day(-3), ws),
	}
	for i := 0; i < 10; i++ {
		stmts = append(stmts, fmt.Sprintf("INSERT INTO played(workspace_id,day,kind,place) VALUES(%d,'%s','optreden','Zaal %d')", ws, day(-30+i), i+1))
	}
	for _, q := range stmts {
		if _, err := s.DB.Exec(q); err != nil {
			t.Fatal(q, err)
		}
	}
	es, err := s.Kroniek(ctx, ws)
	if err != nil {
		t.Fatal(err)
	}
	for _, e := range es {
		if e.Kind == "gig" && e.Text == "Eerste optreden in Zaal 1" && !slices.Equal(e.Args, []string{"Zaal 1", "", "1"}) {
			t.Errorf("gig display values: %q", e.Args)
		}
		if e.Kind == "release" && !slices.Equal(e.Args, []string{"Lantaarn"}) {
			t.Errorf("release display values: %q", e.Args)
		}
	}
	text := func(kind string) []string {
		var out []string
		for _, e := range es {
			if e.Kind == kind {
				out = append(out, e.Text)
			}
		}
		return out
	}
	if f := text("first"); len(f) != 1 || f[0] != "Eerste repetitie" {
		t.Errorf("first rehearsal: %v", f)
	}
	if g := text("gig"); len(g) != 10 || g[0] != "Eerste optreden in Zaal 1" || g[1] != "Optreden in Zaal 2" {
		t.Errorf("gigs: %v", g)
	}
	if r := text("release"); !slices.Equal(r, []string{"Uitgebracht: Lantaarn"}) {
		t.Errorf("release: %v", r)
	}
	if j := text("jubilee"); !slices.Equal(j, []string{"1 jaar samen in Akkoord", "10e optreden", "2 jaar samen in Akkoord"}) {
		t.Errorf("jubilea: %v", j)
	}
	ms, err := s.KroniekMonths(ctx, ws, 12)
	if err != nil {
		t.Fatal(err)
	}
	gigs, sessions := 0, 0
	for _, m := range ms {
		gigs += m.Gigs
		sessions += m.Sessions
	}
	if len(ms) != 12 || ms[11].Month != now.Format("2006-01") || gigs != 10 || sessions != 2 {
		t.Errorf("months: %+v", ms)
	}
}
