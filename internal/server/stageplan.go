package server

import (
	"context"
	"encoding/json"
	"slices"
	"strings"

	"github.com/stronk-dev/akkoord/internal/instruments"
	"github.com/stronk-dev/akkoord/internal/store"
)

// The anchor identifies a place on the band's stage. A stand-in moves
// into the place, inheriting its coordinates, monitor and channel edits.
type sourceRef struct {
	M    int64  `json:"m"`
	Role string `json:"role"`
	N    int    `json:"n"`
}

type stageSuggestion struct {
	Items  []plotItem  `json:"items"`
	Inputs []plotInput `json:"inputs"`
}

func stagePeople(slots []store.LineupSlot, names map[int64]string) []plotItem {
	var out []plotItem
	for _, person := range store.GroupByMember(slots) {
		name := names[person.Member]
		if person.Member == 0 {
			name = "Open"
		}
		if name == "" {
			continue
		}
		spot := plotItem{K: "persoon", M: person.Member, Anchor: person.Member, L: name}
		for _, slot := range person.Slots {
			if slot.Role != "" && !slices.Contains(spot.Roles, slot.Role) {
				spot.Roles = append(spot.Roles, slot.Role)
			}
		}
		if len(spot.Roles) > 0 {
			out = append(out, spot)
		}
	}
	return out
}

func gigPeople(base, actual []plotItem) []plotItem {
	// Reserve the places of continuing players first, even when two people
	// play the same part. A replacement gets priority for the main role.
	regular := map[int64]bool{}
	for _, it := range base {
		if it.M != 0 {
			regular[it.M] = true
		}
	}
	for _, old := range base {
		idx := slices.IndexFunc(actual, func(it plotItem) bool { return old.M != 0 && it.M == old.M })
		if idx < 0 {
			for _, role := range old.Roles {
				idx = slices.IndexFunc(actual, func(it plotItem) bool {
					return !it.Out && it.For == "" && it.L != "Open" && !regular[it.M] && slices.Contains(it.Roles, role)
				})
				if idx >= 0 {
					break
				}
			}
		}
		if idx < 0 {
			old.Out = true
			actual = append(actual, old)
			continue
		}
		it := &actual[idx]
		if old.M != 0 && it.M != old.M {
			it.Anchor, it.For = old.M, old.L
		}
		for _, role := range old.Roles {
			if !slices.Contains(it.Roles, role) {
				it.Omitted = append(it.Omitted, role)
			}
		}
	}
	return actual
}

func stageSection(role string) string {
	if instruments.Rank(role) == 1 {
		return "bass"
	}
	if f := instruments.FamilyOf(role); f != "fretted" {
		return f
	}
	return "guitar"
}

func stageChannels(people []plotItem) []plotInput {
	var result []plotInput
	ranks := map[string]int{"drums": 0, "bass": 1, "guitar": 2, "keys": 3, "wind": 4, "vocals": 6}
	rank := func(x plotInput) int {
		if n, ok := ranks[stageSection(x.Ref.Role)]; ok {
			return n
		}
		return 5
	}
	for _, it := range people {
		if it.K != "persoon" {
			continue
		}
		boom := slices.ContainsFunc(it.Roles, func(r string) bool { f := instruments.FamilyOf(r); return f == "drums" || f == "keys" })
		for i, role := range slices.Concat(it.Roles, it.Omitted) {
			n := 0
			add := func(src, mic, stand string) {
				n++
				result = append(result, plotInput{Who: it.L, Src: src, Mic: mic, Stand: stand, Ref: &sourceRef{it.Anchor, role, n}, Out: it.Out || i >= len(it.Roles)})
			}
			switch stageSection(role) {
			case "drums":
				if inst, _ := instruments.Of(role); inst.ID == "percussion" {
					add(role, "Mic", "")
					break
				}
				add("Kick", "Mic", "kort")
				add("Snare", "Mic", "clip")
				add("Overhead L", "Mic", "hoog")
				add("Overhead R", "Mic", "hoog")
			case "bass":
				add(role, "DI", "")
			case "guitar":
				if strings.Contains(strings.ToLower(role), "akoest") || strings.Contains(strings.ToLower(role), "acoustic") {
					add(role, "DI", "")
				} else {
					add("Gitaarversterker", "Mic", "kort")
				}
			case "keys":
				add(role+" L", "DI", "")
				add(role+" R", "DI", "")
			case "wind":
				add(role, "Mic", "clip")
			case "vocals":
				stand := "hoog"
				if boom {
					stand = "galg"
				}
				add(role, "SM58", stand)
			default:
				add(role, "", "")
			}
		}
	}
	slices.SortStableFunc(result, func(a, b plotInput) int { return rank(a) - rank(b) })
	for i := range result {
		result[i].Ch = i + 1
	}
	return result
}

// Edited and handwritten channels keep their numbers. Fill gaps with new
// channels. Explicit removals stay removed across refreshes.
func reconcileChannels(b *plotBody) {
	previous := map[sourceRef]plotInput{}
	taken := map[int]bool{}
	var manual []plotInput
	for _, line := range b.Inputs {
		if line.Ref == nil {
			manual = append(manual, line)
			taken[line.Ch] = true
		} else if line.Edited {
			previous[*line.Ref] = line
		}
	}
	lines := stageChannels(b.Items)
	lines = slices.DeleteFunc(lines, func(l plotInput) bool { return slices.Contains(b.Removed, *l.Ref) })
	for i, l := range lines {
		if old, ok := previous[*l.Ref]; ok {
			old.Out, old.Who = l.Out, l.Who
			lines[i] = old
			taken[old.Ch] = true
			delete(previous, *l.Ref)
		}
	}
	// A removed role may return. Keep custom settings until explicitly deleted.
	for _, old := range b.Inputs {
		if old.Ref != nil && previous[*old.Ref].Edited {
			old.Out = true
			lines = append(lines, old)
			taken[old.Ch] = true
		}
	}
	ch := 1
	for i := range lines {
		if lines[i].Edited {
			continue
		}
		for taken[ch] {
			ch++
		}
		lines[i].Ch = ch
		ch++
	}
	b.Inputs = append(lines, manual...)
	slices.SortStableFunc(b.Inputs, func(a, b plotInput) int { return a.Ch - b.Ch })
}

func (s *server) stageBody(ctx context.Context, ws, event int64, p store.StagePlot) (plotBody, stageSuggestion, error) {
	var b plotBody
	var fill stageSuggestion
	if err := json.Unmarshal(p.Body, &b); err != nil {
		return b, fill, err
	}
	members, err := s.st.Members(ctx, ws)
	if err != nil {
		return b, fill, err
	}
	names := map[int64]string{}
	for _, m := range members {
		if words := strings.Fields(m.DisplayName); len(words) > 0 && !m.Memoriam && m.Tier == "lid" {
			names[m.ID] = cleanName(words[0], 40)
		}
	}
	band, _, err := s.st.BandLineup(ctx, ws)
	if err != nil {
		return b, fill, err
	}
	people := stagePeople(band, names)
	if event != 0 {
		states, err := s.st.StageLineup(ctx, ws, event, members)
		if err != nil {
			return b, fill, err
		}
		for _, m := range members {
			if words := strings.Fields(m.DisplayName); len(words) > 0 && !m.Memoriam && m.Tier == store.TierInvaller {
				names[m.ID] = cleanName(words[0], 40)
			}
		}
		var slots []store.LineupSlot
		var subs []plotItem
		for _, state := range states {
			slot := state.LineupSlot
			switch {
			case state.State == store.SlotSub:
				subs = append(subs, plotItem{K: "persoon", L: "Invaller", Roles: []string{slot.Role}})
				continue
			case state.By != 0:
				slot.Member = state.By
			case slot.Member != 0:
				continue
			}
			slots = append(slots, slot)
		}
		people = gigPeople(people, append(stagePeople(slots, names), subs...))
	}
	fill.Items, fill.Inputs = people, stageChannels(people)
	if !b.Auto {
		return b, fill, nil
	}
	items := []plotItem{}
	for _, it := range b.Items {
		if it.K != "persoon" {
			items = append(items, it)
		}
	}
	for i, it := range people {
		// A new player joining a saved plan starts in an unused grid cell.
		it.X, it.Y = float64(15+(i%3)*35), float64(15+(i/3)*14)
		for _, old := range b.Items {
			if old.K == "persoon" && old.Anchor == it.Anchor && (it.Anchor != 0 || slices.Equal(old.Roles, it.Roles)) {
				it.X, it.Y, it.Monitor = old.X, old.Y, old.Monitor
				break
			}
		}
		items = append(items, it)
	}
	b.Items = items
	reconcileChannels(&b)
	return b, fill, nil
}
