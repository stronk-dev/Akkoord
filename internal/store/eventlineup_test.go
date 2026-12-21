package store

import (
	"slices"
	"testing"
)

func TestResolveLineup(t *testing.T) {
	players := []SlotPlayer{{ID: 1, Roles: []string{"zang"}}, {ID: 2, Roles: []string{"bas"}}, {ID: 3, Roles: []string{"drums"}},
		{ID: 4, Roles: []string{"gitaar"}}, {ID: 5, Roles: []string{"basgitaar"}, Invaller: true}}
	slots := []LineupSlot{{Role: "zang", Member: 1, OwnPart: true}, {Role: "bas", Member: 2}, {Role: "drums", Member: 3}}
	states := func(ans map[int64]string, subs []string) ([]string, bool) {
		out, ok := ResolveLineup(slots, players, func(id int64) string { return ans[id] }, subs)
		var s []string
		for _, x := range out {
			s = append(s, x.State)
		}
		return s, ok
	}
	check := func(name string, ans map[int64]string, subs []string, want []string, complete bool) {
		t.Helper()
		got, ok := states(ans, subs)
		if !slices.Equal(got, want) || ok != complete {
			t.Errorf("%s: got %v %v, want %v %v", name, got, ok, want, complete)
		}
	}
	check("all kan", map[int64]string{1: "kan", 2: "kan", 3: "kan"}, nil, []string{"speelt", "speelt", "speelt"}, true)
	check("kan niet opens the part", map[int64]string{1: "kan", 2: "niet", 3: "kan"}, nil, []string{"speelt", "open", "speelt"}, false)
	check("waiting and maybe", map[int64]string{1: "misschien", 3: "kan"}, nil, []string{"misschien", "wacht", "speelt"}, false)
	check("an invaller of the band who can takes it over", map[int64]string{1: "kan", 2: "niet", 3: "kan", 5: "kan"}, nil, []string{"speelt", "over", "speelt"}, true)
	check("a found substitute fills it", map[int64]string{1: "kan", 2: "niet", 3: "kan"}, []string{"basgitaar"}, []string{"speelt", "invaller", "speelt"}, true)
	check("a guitarist does not cover bass", map[int64]string{1: "kan", 2: "niet", 3: "kan", 4: "kan"}, nil, []string{"speelt", "open", "speelt"}, false)
	if _, ok := ResolveLineup(nil, players, func(int64) string { return "kan" }, nil); ok {
		t.Error("an empty line-up is never complete")
	}
	// One substitute fills one part.
	two := []LineupSlot{{Role: "gitaar"}, {Role: "gitaar"}}
	out, ok := ResolveLineup(two, nil, func(int64) string { return "" }, []string{"gitaar"})
	if ok || out[0].State != SlotSub || out[1].State != SlotOpen {
		t.Errorf("two parts, one substitute: %+v %v", out, ok)
	}
}

func TestPersonRolesGroupAndResolve(t *testing.T) {
	slots := []LineupSlot{{Role: "zang", Member: 1, OwnPart: true}, {Role: "tweede stem", Member: 2}, {Role: "drums"}, {Role: "bas", Member: 2, Lead: true}}
	groups := GroupByMember(slots)
	if len(groups) != 3 || groups[1].Slots[0].Role != "bas" || groups[2].Member != 0 {
		t.Fatal(groups)
	}
	players := []SlotPlayer{{ID: 1}, {ID: 2}}
	answer := func(id int64) string {
		if id == 1 {
			return "kan"
		}
		return "niet"
	}
	resolved, ok := ResolveLineup(slots, players, answer, []string{"drums", "bas"})
	if !ok || resolved[1].State != SlotOptional {
		t.Fatal(resolved)
	}
	slots[1].OwnPart = true
	if _, ok = ResolveLineup(slots, players, answer, []string{"drums", "bas"}); ok {
		t.Fatal("an own vocal part must be played")
	}
}
