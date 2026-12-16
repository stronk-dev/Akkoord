package store

import (
	"sort"
	"strings"
)

// Suggested line-ups for an open jam (docs/DESIGN.md §7.0.2). Pure: no
// database, unit-tested in lineup_test.go.

// LineupSong is a pool song with its votes, in pool order.
type LineupSong struct {
	ID    int64  `json:"id"`
	Title string `json:"title"`
	Votes int    `json:"votes"`
}

// LineupPlayer is an accepted participant: one instrument each, in signup
// order. Voted: the pool songs they voted for.
type LineupPlayer struct {
	ID         int64
	Name       string
	Instrument string
	Voted      []int64
}

// Slot: who plays an instrument in one song.
type Slot struct {
	Instrument string `json:"instrument"`
	Player     int64  `json:"player"`
	Name       string `json:"name"`
}

// LineupRow is one song of the suggested line-up.
type LineupRow struct {
	Song  int64  `json:"song"`
	Title string `json:"title"`
	Votes int    `json:"votes"`
	Slots []Slot `json:"slots"`
}

// instrumentOrder: the usual band order on a jam sheet; others follow by name.
var instrumentOrder = []string{"drums", "bas", "gitaar", "toetsen", "zang", "blazers"}

func instrumentRank(s string) int {
	for i, x := range instrumentOrder {
		if x == s {
			return i
		}
	}
	return len(instrumentOrder)
}

// SuggestLineup spreads the players fairly over the songs. Songs go by votes
// (most first, ties in pool order). For each song and each instrument that
// has players, the player of that instrument who played least so far gets
// the slot, so nobody plays twice before everyone on that instrument played
// once. Ties: someone who voted for the song, then signup order.
func SuggestLineup(songs []LineupSong, players []LineupPlayer) []LineupRow {
	order := make([]LineupSong, len(songs))
	copy(order, songs)
	sort.SliceStable(order, func(i, j int) bool { return order[i].Votes > order[j].Votes })

	byInst := map[string][]int{} // instrument → player indexes, signup order
	var insts []string
	for i, p := range players {
		in := strings.ToLower(strings.TrimSpace(p.Instrument))
		if in == "" {
			continue
		}
		if _, ok := byInst[in]; !ok {
			insts = append(insts, in)
		}
		byInst[in] = append(byInst[in], i)
	}
	sort.SliceStable(insts, func(i, j int) bool {
		ri, rj := instrumentRank(insts[i]), instrumentRank(insts[j])
		if ri != rj {
			return ri < rj
		}
		if ri == len(instrumentOrder) {
			return insts[i] < insts[j]
		}
		return false
	})

	plays := make([]int, len(players))
	voted := func(i int, song int64) bool {
		for _, v := range players[i].Voted {
			if v == song {
				return true
			}
		}
		return false
	}
	out := make([]LineupRow, 0, len(order))
	for _, s := range order {
		row := LineupRow{Song: s.ID, Title: s.Title, Votes: s.Votes, Slots: []Slot{}}
		for _, in := range insts {
			best := -1
			for _, i := range byInst[in] {
				if best < 0 || plays[i] < plays[best] || plays[i] == plays[best] && voted(i, s.ID) && !voted(best, s.ID) {
					best = i
				}
			}
			plays[best]++
			row.Slots = append(row.Slots, Slot{Instrument: in, Player: players[best].ID, Name: players[best].Name})
		}
		out = append(out, row)
	}
	return out
}
