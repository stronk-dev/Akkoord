package server

import (
	"context"
	"testing"

	"github.com/stronk-dev/akkoord/internal/store"
)

// S96 B3: the night API. Noor's journey the day after (M1): Bas's phone
// recording missed the recorder and sits as a losse opname on the day of
// Thursday's rehearsal; a lid or invaller puts it on that rehearsal (Bij een
// afspraak zetten), takes it loose again (Loshalen), archives and brings it
// back (Gearchiveerd), or makes an afspraak of it. Readers group by the
// home night, so Geweest shows the evening once.

type nightRowJSON struct {
	Key        string `json:"key"`
	Night      int64  `json:"night"`
	Rev        int64  `json:"rev"`
	Event      int64  `json:"event"`
	Recordings int    `json:"recordings"`
	ArchivedBy string `json:"archived_by"`
}

type nightIndexJSON struct {
	Past     []nightRowJSON `json:"past"`
	Archived int            `json:"archived"`
}

type nightPageJSON struct {
	ID         int64  `json:"id"`
	Rev        int64  `json:"rev"`
	Event      int64  `json:"event"`
	MergedInto int64  `json:"merged_into"`
	Key        string `json:"key"`
	Home       int64  `json:"home"`
	HomeEvent  int64  `json:"home_event"`
	Afspraken  []struct {
		ID   int64  `json:"id"`
		Part string `json:"part"`
	} `json:"afspraken"`
	Merged []struct {
		ID         int64    `json:"id"`
		Rev        int64    `json:"rev"`
		Recordings int      `json:"recordings"`
		By         []string `json:"by"`
	} `json:"merged"`
}

const nightsPast = "/api/nights?today=2030-01-01&limit=50"

func nightsIndex(t *testing.T, c *client, q string) nightIndexJSON {
	t.Helper()
	var out nightIndexJSON
	want(t, c.do("GET", nightsPast+q, nil, &out), 200)
	return out
}

func nightRowOf(rows []nightRowJSON, f func(nightRowJSON) bool) (nightRowJSON, bool) {
	for _, r := range rows {
		if f(r) {
			return r, true
		}
	}
	return nightRowJSON{}, false
}

func TestNightsAPI(t *testing.T) {
	ctx := context.Background()
	ts, st, _ := setupMedia(t, 64<<20, 0, "none", "none")
	ws, _ := st.CreateWorkspace(ctx, "First")
	other, _ := st.CreateWorkspace(ctx, "Second")
	a, b, x := joined(t, ts, st, ws, "Anna"), joined(t, ts, st, ws, "Bas"), joined(t, ts, st, other, "Else")
	v, g := newClient(t, ts.URL), newClient(t, ts.URL)
	if tier := inviteAs(t, a, b, v, "invaller", "Vera"); tier != "invaller" {
		t.Fatalf("tier %q", tier)
	}
	inviteAs(t, a, b, g, "aanhang", "Kim")
	const day = "2026-12-10"
	var ev struct{ ID int64 }
	want(t, a.do("POST", "/api/planner/events", map[string]any{"day": day, "part": "avond", "kind": "repetitie", "state": "bevestigd", "place": "Oefenruimte Noord"}, &ev), 201)
	// Bas's file upload of that day carries the afternoon: no afspraak of
	// its own part, so it stays a losse opname (no automatic match).
	rec := nightExec(t, st, `INSERT INTO recordings(workspace_id,day,part,uploaded_by,size,state,visibility,chapters_json)
 VALUES(?,?,'middag',?,64,'published','band','[]')`, ws, day, meID(b))
	// Anna's private round of another day: nobody else sees that night.
	nightExec(t, st, `INSERT INTO recordings(workspace_id,day,part,uploaded_by,size,state,visibility,chapters_json)
 VALUES(?,'2026-12-03','avond',?,64,'published','private','[]')`, ws, meID(a))

	idx := nightsIndex(t, b, "")
	loose, ok := nightRowOf(idx.Past, func(r nightRowJSON) bool { return r.Event == 0 && r.Key == "n2026-12-10_middag_0" })
	if !ok || loose.Night == 0 || loose.Rev != 1 || loose.Recordings != 1 {
		t.Fatalf("Geweest lists the losse opname with its night: %+v", idx.Past)
	}
	if _, ok := nightRowOf(idx.Past, func(r nightRowJSON) bool { return r.Key == "n2026-12-03_avond_0" }); ok {
		t.Fatal("Bas sees Anna's private round in Geweest")
	}
	// The alias answers the same.
	var alias nightIndexJSON
	want(t, b.do("GET", "/api/sessions?today=2030-01-01&limit=50", nil, &alias), 200)
	if j1, j2 := mustJSON(idx), mustJSON(alias); j1 != j2 {
		t.Fatalf("/api/sessions differs from /api/nights:\n%s\n%s", j1, j2)
	}
	var private nightRowJSON
	for _, r := range nightsIndex(t, a, "").Past {
		if r.Key == "n2026-12-03_avond_0" {
			private = r
		}
	}
	if private.Night == 0 {
		t.Fatal("Anna's own round is a night of hers")
	}

	id := itoa(loose.Night)
	var p nightPageJSON
	want(t, b.do("GET", "/api/nights/"+id, nil, &p), 200)
	if p.ID != loose.Night || p.Home != p.ID || p.Event != 0 || p.Key != "n2026-12-10_middag_0" || len(p.Afspraken) != 1 || p.Afspraken[0].ID != ev.ID {
		t.Fatalf("the night for its page: %+v", p)
	}
	if code := g.do("GET", "/api/nights/"+id, nil, nil); code == 200 {
		t.Fatal("aanhang has no afspraak page")
	}
	want(t, x.do("GET", "/api/nights/"+id, nil, nil), 404)
	want(t, b.do("GET", "/api/nights/"+itoa(private.Night), nil, nil), 404)
	want(t, b.do("POST", "/api/nights/"+itoa(private.Night)+"/merge", map[string]int64{"event": ev.ID, "base": 1}, nil), 404)
	want(t, b.do("GET", "/api/nights/987654", nil, nil), 404)

	// Bij een afspraak zetten: aanhang may not, an invaller may (S96 Q3).
	if code := g.do("POST", "/api/nights/"+id+"/merge", map[string]int64{"event": ev.ID, "base": 1}, nil); code == 200 {
		t.Fatal("aanhang merged a night")
	}
	var merged store.NightRow
	want(t, v.do("POST", "/api/nights/"+id+"/merge", map[string]int64{"event": ev.ID, "base": 1}, &merged), 200)
	if merged.MergedInto == 0 || merged.Rev != 2 {
		t.Fatalf("merged %+v", merged)
	}
	var stale struct {
		Night store.NightRow `json:"night"`
	}
	want(t, b.do("POST", "/api/nights/"+id+"/unmerge", map[string]int64{"base": 1}, &stale), 409)
	if stale.Night.Rev != 2 {
		t.Fatalf("a stale tap gets the current night: %+v", stale)
	}

	// Readers group by the home night: Geweest shows the evening once.
	idx = nightsIndex(t, b, "")
	if _, ok := nightRowOf(idx.Past, func(r nightRowJSON) bool { return r.Key == "n2026-12-10_middag_0" }); ok {
		t.Fatalf("the merged losse opname still has its own row: %+v", idx.Past)
	}
	planned, ok := nightRowOf(idx.Past, func(r nightRowJSON) bool { return r.Event == ev.ID })
	if !ok || planned.Recordings != 1 || planned.Night != merged.MergedInto {
		t.Fatalf("the rehearsal's row holds the recording: %+v", planned)
	}
	var recJSON struct {
		Night int64 `json:"night"`
	}
	want(t, b.do("GET", "/api/recordings/"+itoa(rec), nil, &recJSON), 200)
	if recJSON.Night != merged.MergedInto {
		t.Fatalf("the recording names its home night: %+v", recJSON)
	}
	var af nightPageJSON
	want(t, b.do("GET", "/api/nights/afspraak/"+itoa(ev.ID), nil, &af), 200)
	if af.ID != merged.MergedInto || len(af.Merged) != 1 || af.Merged[0].ID != loose.Night || af.Merged[0].Recordings != 1 || len(af.Merged[0].By) != 1 || af.Merged[0].By[0] != "Bas" {
		t.Fatalf("Erna's Ook van deze avond: %+v", af)
	}
	want(t, b.do("GET", "/api/nights/"+id, nil, &p), 200)
	if p.MergedInto != merged.MergedInto || p.HomeEvent != ev.ID {
		t.Fatalf("the merged night names its home: %+v", p)
	}
	var loc struct {
		Key   string `json:"key"`
		Event int64  `json:"event"`
		Night int64  `json:"night"`
		Home  int64  `json:"home"`
	}
	want(t, b.do("GET", "/api/nights/resolve?key=n2026-12-10_middag_0", nil, &loc), 200)
	if loc.Event != ev.ID || loc.Night != loose.Night || loc.Home != merged.MergedInto {
		t.Fatalf("an old link of the losse opname opens the rehearsal: %+v", loc)
	}
	var outside struct {
		Event int64 `json:"event"`
		Night int64 `json:"night"`
	}
	want(t, x.do("GET", "/api/nights/resolve?key=n2026-12-10_middag_0", nil, &outside), 200)
	if outside.Night != 0 || outside.Event != 0 {
		t.Fatalf("another band learns nothing: %+v", outside)
	}

	// Loshalen.
	var unmerged store.NightRow
	want(t, b.do("POST", "/api/nights/"+id+"/unmerge", map[string]int64{"base": 2}, &unmerged), 200)
	if unmerged.MergedInto != 0 || unmerged.Rev != 3 {
		t.Fatalf("unmerged %+v", unmerged)
	}
	if _, ok := nightRowOf(nightsIndex(t, b, "").Past, func(r nightRowJSON) bool { return r.Night == loose.Night }); !ok {
		t.Fatal("after Loshalen the losse opname has its row again")
	}
	af = nightPageJSON{}
	want(t, b.do("GET", "/api/nights/afspraak/"+itoa(ev.ID), nil, &af), 200)
	if len(af.Merged) != 0 {
		t.Fatalf("nothing added any more: %+v", af.Merged)
	}

	// Archiving is a lid's call; Terughalen in Geweest → Gearchiveerd (M4).
	if code := v.do("PUT", "/api/nights/"+id+"/archive", map[string]bool{"archived": true}, nil); code == 200 {
		t.Fatal("an invaller archived an evening")
	}
	want(t, a.do("PUT", "/api/nights/"+id+"/archive", map[string]bool{"archived": true}, nil), 200)
	idx = nightsIndex(t, b, "")
	if _, ok := nightRowOf(idx.Past, func(r nightRowJSON) bool { return r.Night == loose.Night }); ok || idx.Archived != 1 {
		t.Fatalf("an archived evening leaves the timeline and is counted: %+v", idx)
	}
	arch := nightsIndex(t, b, "&archived=1")
	if len(arch.Past) != 1 || arch.Past[0].Night != loose.Night || arch.Past[0].ArchivedBy != "Anna" {
		t.Fatalf("Gearchiveerd lists it: %+v", arch)
	}
	want(t, a.do("PUT", "/api/nights/"+id+"/archive", map[string]bool{"archived": false}, nil), 200)
	if idx = nightsIndex(t, b, ""); idx.Archived != 0 {
		t.Fatalf("Terughalen: %+v", idx)
	}

	// One evening by id (its Afronden).
	one := nightsIndex(t, b, "&night="+id)
	if len(one.Past) != 1 || one.Past[0].Night != loose.Night {
		t.Fatalf("one night by id: %+v", one)
	}

	// Afspraak van maken by id: one night row, a revision on its base.
	p = nightPageJSON{}
	want(t, b.do("GET", "/api/nights/"+id, nil, &p), 200)
	var made struct {
		Event int64          `json:"event"`
		Night store.NightRow `json:"night"`
	}
	want(t, b.do("POST", "/api/nights/"+id+"/afspraak", map[string]any{"base": p.Rev - 1, "kind": "repetitie"}, nil), 409)
	want(t, b.do("POST", "/api/nights/"+id+"/afspraak", map[string]any{"base": p.Rev, "kind": "repetitie"}, &made), 201)
	if made.Event == 0 || made.Night.Event != made.Event || made.Night.Rev != p.Rev+1 {
		t.Fatalf("afspraak made %+v", made)
	}
}
