package store

import (
	"slices"
	"strings"
	"testing"
)

// The fictional band of the design: four can, one maybe.
func needsBand() NeedsInput {
	profile := NeedsProfile{Roles: map[string][]NeedItem{
		"zang":     {{K: "mic:zang", N: 1}},
		"backings": {{K: "mic:zang", N: 1}},
		"gitaar":   {{K: "versterker:gitaar", N: 1}},
		"bas":      {{K: "versterker:bas", N: 1}},
		"drums":    {{K: "drumstel", N: 1}},
		"toetsen":  {{K: "di", N: 2}, {K: "standaard:toetsen", N: 1}},
	}}
	return NeedsInput{Profile: profile, People: []NeedPerson{
		{ID: 1, Name: "Anna", Answer: "kan", Roles: []string{"zang", "gitaar"}},
		{ID: 2, Name: "Bram", Answer: "kan", Roles: []string{"drums"}, Brings: map[string]bool{"drums|bekkens": true, "drums|snare": true}},
		{ID: 3, Name: "Cas", Answer: "kan", Roles: []string{"bas"}, Brings: map[string]bool{"bas|versterker:bas": true}},
		{ID: 4, Name: "Dewi", Answer: "kan", Roles: []string{"zang", "toetsen"}},
		{ID: 5, Name: "Eva", Answer: "misschien", Roles: []string{"gitaar", "backings"}},
		{ID: 6, Name: "Femke", Answer: "niet", Roles: []string{"gitaar"}},
		{ID: 7, Name: "Gijs", Answer: "", Roles: []string{"percussie"}},
	}}
}

func lineOf(t *testing.T, r NeedsResult, key string) NeedLine {
	t.Helper()
	i := slices.IndexFunc(r.Lines, func(l NeedLine) bool { return l.Key == key })
	if i < 0 {
		t.Fatalf("no line %s in %+v", key, r.Lines)
	}
	return r.Lines[i]
}

func TestDeriveNeeds(t *testing.T) {
	r := DeriveNeeds(needsBand())
	if r.Kan != 4 || r.Maybe != 1 {
		t.Fatalf("kan %d maybe %d", r.Kan, r.Maybe)
	}
	// Kan counts; the maybe is shown apart; niet and no answer are left out.
	if l := lineOf(t, r, "versterker:gitaar"); l.N != 1 || l.Maybe != 1 || len(l.For) != 2 || !l.For[1].Maybe {
		t.Fatalf("guitar amps %+v", l)
	}
	if l := lineOf(t, r, "mic:zang"); l.N != 2 || l.Maybe != 1 || l.Ask != 2 {
		t.Fatalf("mics %+v", l)
	}
	// Cas brings his amp: needed, but not asked of the room.
	if l := lineOf(t, r, "versterker:bas"); l.N != 1 || l.BrN != 1 || l.Ask != 0 || l.Brought[0].Name != "Cas" {
		t.Fatalf("bass amp %+v", l)
	}
	// The kit stays, without what the drummer brings.
	if l := lineOf(t, r, "drumstel"); l.N != 1 || !slices.Equal(l.Without, []string{"bekkens", "snare"}) {
		t.Fatalf("kit %+v", l)
	}
	if l := lineOf(t, r, "di"); l.N != 2 {
		t.Fatalf("keys %+v", l)
	}
	// Gijs gave no answer, so percussie is not counted (and not asked about).
	if len(r.Unmapped) != 0 {
		t.Fatalf("unmapped %v", r.Unmapped)
	}
	if r.Open != 1+2+1+2+1 {
		t.Fatalf("open %d", r.Open)
	}
}

func TestDeriveNeedsRules(t *testing.T) {
	in := needsBand()
	// One mic per person: lead and backings need one; two drummers one kit.
	in.People[0].Roles = []string{"zang", "backings", "gitaar"}
	in.People = append(in.People, NeedPerson{ID: 8, Name: "Hidde", Answer: "kan", Roles: []string{"drums", "percussie"}})
	r := DeriveNeeds(in)
	if l := lineOf(t, r, "mic:zang"); l.N != 2 {
		t.Fatalf("one mic per singer %+v", l)
	}
	if l := lineOf(t, r, "drumstel"); l.N != 1 || len(l.For) != 2 {
		t.Fatalf("one kit %+v", l)
	}
	// A role the profile does not cover counts nothing and is reported.
	if !slices.Equal(r.Unmapped, []string{"percussie"}) {
		t.Fatalf("unmapped %v", r.Unmapped)
	}
	// Fixed extras add; an empty role list means nothing is needed.
	in.Profile.Extras = []NeedItem{{K: "monitor", N: 2}, {K: "mic:zang", N: 1}}
	in.Profile.Roles["percussie"] = []NeedItem{}
	r = DeriveNeeds(in)
	if l := lineOf(t, r, "mic:zang"); l.N != 3 || !l.Fixed {
		t.Fatalf("spare mic %+v", l)
	}
	if lineOf(t, r, "monitor").N != 2 || len(r.Unmapped) != 0 {
		t.Fatal(r.Unmapped)
	}
}

func TestDeriveNeedsChanges(t *testing.T) {
	in := needsBand()
	one := 1
	no := false
	yes := true
	b := &in.Changes
	member := func(id int64) bool { return id > 0 && id < 8 }
	n := 0
	id := func() string { n++; return "x" + string(rune('0'+n)) }
	for _, op := range []NeedsOp{
		{Op: "extra", Item: &NeedItem{K: "overig", L: "Congas"}, Member: 4},
		{Op: "remove", Key: "standaard:toetsen"},
		{Op: "count", Key: "di", N: &one},
		{Op: "attend", Member: 5, On: &yes},
		{Op: "attend", Member: 1, On: &no},
		{Op: "room", Key: "drumstel", State: "heeft"},
		{Op: "who", Key: "mic:zang", Member: 3},
	} {
		if err := b.apply(op, member, id); err != nil {
			t.Fatal(op, err)
		}
	}
	for _, bad := range []NeedsOp{
		{Op: "who", Key: "mic:zang", Member: 99},
		{Op: "room", Key: "di", State: "misschien"},
		{Op: "extra", Item: &NeedItem{K: "raket"}},
		{Op: "extra", Item: &NeedItem{K: "overig"}},
		{Op: "unextra", ID: "zz"},
		{Op: "nope"},
	} {
		if err := b.apply(bad, member, id); err == nil {
			t.Fatal("accepted", bad)
		}
	}
	r := DeriveNeeds(in)
	if r.Kan != 4 || r.Maybe != 0 {
		t.Fatalf("overrides: kan %d maybe %d", r.Kan, r.Maybe)
	}
	if l := lineOf(t, r, "x:x1"); l.One != "Congas" || l.Ask != 0 || l.Brought[0].Name != "Dewi" {
		t.Fatalf("extra %+v", l)
	}
	if len(r.Removed) != 1 || r.Removed[0].Key != "standaard:toetsen" {
		t.Fatal(r.Removed)
	}
	if l := lineOf(t, r, "di"); l.N != 1 || !l.Edited {
		t.Fatal(l)
	}
	if l := lineOf(t, r, "drumstel"); l.Room != "heeft" || l.Open != 0 {
		t.Fatal(l)
	}
	if l := lineOf(t, r, "mic:zang"); l.Ask != 0 || l.Brought[0].Name != "Cas" {
		t.Fatal(l)
	}
	// Answer 6: the next rehearsal starts from extras, removals and counts.
	c := in.Changes.carried()
	if len(c.Extras) != 1 || c.Extras[0].Who != 0 || len(c.Removed) != 1 || c.Count["di"] != 1 || c.Room != nil || c.Attend != nil || c.Who != nil {
		t.Fatalf("carried %+v", c)
	}
}

// A count changed for this evening stays when nobody who uses it comes, and
// is marked so a member removes it; unchanged lines simply disappear.
func TestDeriveNeedsUnusedEdit(t *testing.T) {
	in := needsBand()
	two, one := 2, 1
	in.Changes.Count = map[string]int{"di": two, "monitor": one, "overig:congas": one, "x:gone": one, "raket": one}
	r := DeriveNeeds(in)
	if l := lineOf(t, r, "di"); l.Unused || !l.Edited || l.N != 2 {
		t.Fatalf("di with Dewi coming %+v", l)
	}
	in.People[3].Answer = "niet" // Dewi, the only one with keys
	r = DeriveNeeds(in)
	if l := lineOf(t, r, "di"); !l.Unused || l.N != 2 || l.Ask != 2 || len(l.For) != 0 {
		t.Fatalf("di without Dewi %+v", l)
	}
	if l := lineOf(t, r, "monitor"); !l.Unused || l.N != 1 {
		t.Fatalf("monitor %+v", l)
	}
	if l := lineOf(t, r, "overig:congas"); !l.Unused || l.One != "congas" {
		t.Fatalf("congas %+v", l)
	}
	for _, l := range r.Lines {
		if l.Key == "standaard:toetsen" || l.Key == "x:gone" || l.Key == "raket" {
			t.Fatalf("unexpected line %+v", l)
		}
	}
	// A maybe who uses it still counts as someone who might use it.
	in.People[3].Answer = "misschien"
	if l := lineOf(t, DeriveNeeds(in), "di"); l.Unused {
		t.Fatalf("di with Dewi maybe %+v", l)
	}
}

func TestDeriveNeedsRoom(t *testing.T) {
	in := needsBand()
	in.HasRoom = true
	in.RoomGear = []NeedItem{{K: "versterker:gitaar", N: 2}, {K: "mic:zang", N: 1}, {K: "drumstel", N: 1}}
	r := DeriveNeeds(in)
	if l := lineOf(t, r, "versterker:gitaar"); l.Room != "heeft" || l.Open != 0 {
		t.Fatal(l)
	}
	if l := lineOf(t, r, "mic:zang"); l.Room != "deels" || l.Open != 1 {
		t.Fatal(l)
	}
	if l := lineOf(t, r, "di"); l.Room != "niet" || l.Open != 2 {
		t.Fatal(l)
	}
	if l := lineOf(t, r, "versterker:bas"); l.Open != 0 {
		t.Fatal(l)
	}
}

func TestAskedDiff(t *testing.T) {
	in := needsBand()
	in.People[4].Answer = "kan"
	before := askedLines(DeriveNeeds(in).Lines)
	in.People[4].Answer = "niet"
	got := strings.Join(AskedDiff(before, DeriveNeeds(in).Lines), "; ")
	if got != "1 gitaarversterker minder; 1 zangmicrofoon op de PA minder" {
		t.Fatal(got)
	}
	for _, n := range []string{"Anna", "Eva", "Cas"} {
		if strings.Contains(got, n) {
			t.Fatal(got)
		}
	}
}

func TestSuggestNeeds(t *testing.T) {
	for role, want := range map[string]string{"zang": "mic:zang", "backings": "mic:zang", "basgitaar": "versterker:bas", "slaggitaar": "versterker:gitaar", "drums": "drumstel", "toetsen": "di"} {
		if s := SuggestNeeds(role); len(s) == 0 || s[0].K != want {
			t.Errorf("%s: %v", role, s)
		}
	}
	if SuggestNeeds("percussie") != nil {
		t.Error("percussie guessed")
	}
}

func TestDeriveNeedsGigSupply(t *testing.T) {
	in := needsBand()
	in.Gig = true
	member := func(id int64) bool { return id == 2 }
	three := 3
	for _, op := range []NeedsOp{
		{Op: "split", Key: "mic:zang", N: &three, RoomN: -1},
		{Op: "split", Key: "mic:zang", N: &three, RoomN: 2, BroughtN: 2, Member: 2},
		{Op: "split", Key: "mic:zang", N: &three, RoomN: 1, BroughtN: 1},
		{Op: "split", Key: "mic:zang", N: &three, Member: 2},
		{Op: "split", Key: "x:gone", N: &three},
		{Op: "split", Key: "unknown", N: &three},
	} {
		if err := in.Changes.apply(op, member, nil); err != ErrBadChoice {
			t.Fatal("bad split", op, err)
		}
	}
	save := func(op NeedsOp) NeedLine {
		t.Helper()
		if err := in.Changes.apply(op, member, nil); err != nil {
			t.Fatal(err)
		}
		return lineOf(t, DeriveNeeds(in), "mic:zang")
	}
	save(NeedsOp{Op: "who", Key: "mic:zang", Member: 2})
	l := save(NeedsOp{Op: "split", Key: "mic:zang", N: &three, RoomN: 1, BroughtN: 1, Member: 2})
	if l.N != 3 || l.BrN != 1 || l.RoomHas != 1 || l.Open != 1 || l.Who != 0 || len(in.Changes.carried().Split) != 0 {
		t.Fatalf("partial supply %+v", l)
	}
	in.People = slices.DeleteFunc(in.People, func(p NeedPerson) bool { return p.ID == 2 })
	if l := lineOf(t, DeriveNeeds(in), "mic:zang"); l.Open != 2 || l.BrN != 0 || l.RoomHas != 1 {
		t.Fatalf("departed carrier %+v", l)
	}
	if l := save(NeedsOp{Op: "room", Key: "mic:zang", State: "heeft"}); l.Open != 0 || len(in.Changes.Split) != 0 {
		t.Fatalf("replace with full venue %+v", l)
	}
	save(NeedsOp{Op: "split", Key: "mic:zang", N: &three, RoomN: 2})
	if l := save(NeedsOp{Op: "count", Key: "mic:zang"}); l.N != 2 || l.Open != 2 || len(in.Changes.Split) != 0 {
		t.Fatalf("back to automatic %+v", l)
	}
}
