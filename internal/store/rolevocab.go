package store

import (
	"cmp"
	"context"
	"slices"
	"strings"
	"unicode/utf8"
)

// The band's role vocabulary (UX §4as, *Partijen kiezen*): what a part of the
// line-up may be called. A role is not free text: a part is chosen from what
// the members play (their member_roles, usual ones first), the instruments
// the songs' Bezetting names, roles added to the line-up before and a few
// common ones. "Andere rol…" adds a normalised role (NormRole) to the same
// vocabulary. A role saved before the vocabulary existed is matched to it
// (MatchRole: case and synonyms, RoleMeets); one that matches nothing is kept
// and shown as it was typed. The same rules are in web/src/app/lineuppure.ts
// (normRole); keep the synonym lists in step.

// DefaultRoles: the common parts a band without roles yet is offered.
var DefaultRoles = []string{"zang", "gitaar", "bas", "drums", "toetsen"}

// roleSynonyms: other words for one role, to the band's usual word.
var roleSynonyms = map[string]string{
	"zanger": "zang", "zangeres": "zang", "leadzang": "zang", "lead zang": "zang", "vocals": "zang", "vocal": "zang", "lead vocals": "zang", "singer": "zang",
	"achtergrondzang": "tweede stem", "backing vocals": "tweede stem", "backings": "tweede stem",
	"gitarist": "gitaar", "gitariste": "gitaar", "guitar": "gitaar",
	"bassist": "bas", "bass": "bas", "basgitaar": "bas", "bas gitaar": "bas", "basgitarist": "bas",
	"drum": "drums", "drummer": "drums", "drumstel": "drums", "slagwerk": "drums",
	"keys": "toetsen", "keyboard": "toetsen", "keyboards": "toetsen", "toetsenist": "toetsen",
	"pianist": "piano", "organist": "orgel", "violist": "viool", "cellist": "cello",
	"sax": "saxofoon", "saxofonist": "saxofoon", "trompettist": "trompet", "trombonist": "trombone",
	"klarinettist": "klarinet", "fluit": "dwarsfluit", "fluitist": "dwarsfluit", "percussionist": "percussie",
}

// NormRole: a role as the vocabulary keeps it: trimmed, lower case, one
// space between words, a synonym as the band's usual word ("Zanger" → zang,
// "Bassist" → bas); at most 40 characters.
func NormRole(s string) string {
	s = strings.Join(strings.Fields(strings.ToLower(s)), " ")
	if w, ok := roleSynonyms[s]; ok {
		s = w
	}
	for utf8.RuneCountInString(s) > 40 {
		_, n := utf8.DecodeLastRuneInString(s)
		s = strings.TrimSpace(s[:len(s)-n])
	}
	return s
}

// knownRole: an instrument of the platform's list (the Muzikantkaart's and
// the invallerlijst's) or a common part: vocabulary in its own right.
func knownRole(r string) bool {
	return slices.Contains(PrikInstruments, r) || slices.Contains(DefaultRoles, r)
}

// MatchRole maps a role (typed before the vocabulary existed, or by an older
// client) to the vocabulary: the same word in other case or as a synonym, a
// known instrument as itself, else the one word of vocab it plays
// (RoleMeets: "blazers" → saxofoon when only that is known). ok=false: it
// matches nothing; the role comes back trimmed, as typed.
func MatchRole(role string, vocab []string) (string, bool) {
	n := NormRole(role)
	if n == "" {
		return "", false
	}
	for _, v := range vocab {
		if NormRole(v) == n {
			return v, true
		}
	}
	if knownRole(n) {
		return n, true
	}
	hit := ""
	for _, v := range vocab {
		if RoleMeets(n, v) {
			if hit != "" {
				return strings.Join(strings.Fields(role), " "), false // more than one: not ours to choose
			}
			hit = v
		}
	}
	if hit != "" {
		return hit, true
	}
	return strings.Join(strings.Fields(role), " "), false
}

// RoleWord is one role of the band's vocabulary.
type RoleWord struct {
	Role string `json:"role"`
	// Usual: the members with it as a usual role (Vast); Plays: everyone of
	// the band who plays it (Vast or Soms). Leden and invallers only.
	Usual []int64 `json:"usual"`
	Plays []int64 `json:"plays"`
	// Songs: how many songs' Bezetting name it.
	Songs int `json:"songs,omitempty"`
	// Source: leden (a member plays it), liedjes (only songs name it),
	// bezetting (added to a line-up before) or gangbaar (a common part).
	Source string `json:"source"`
}

// RoleVocab: the band's roles, what members play first (most usual players
// first, then the usual band order), then song parts, earlier line-up
// roles and the common parts.
func (s *Store) RoleVocab(ctx context.Context, ws int64) ([]RoleWord, error) {
	return roleVocab(ctx, s.DB, ws)
}

func roleVocab(ctx context.Context, q queryer, ws int64) ([]RoleWord, error) {
	out := []RoleWord{}
	find := func(r string) int {
		return slices.IndexFunc(out, func(w RoleWord) bool { return w.Role == r })
	}
	rows, err := q.QueryContext(ctx, `SELECT r.member_id, r.role, coalesce(r.usual, 0) FROM member_roles r JOIN members m ON m.id = r.member_id
		WHERE m.workspace_id = ? AND m.removed_at IS NULL AND m.tier IN ('lid', 'invaller')
		AND NOT EXISTS (SELECT 1 FROM memoriam x WHERE x.member_id = m.id AND x.set_at IS NOT NULL) ORDER BY m.id, r.role`, ws)
	if err != nil {
		return nil, err
	}
	for rows.Next() {
		var id int64
		var role string
		var usual bool
		if err := rows.Scan(&id, &role, &usual); err != nil {
			rows.Close()
			return nil, err
		}
		r := NormRole(role)
		if r == "" {
			continue
		}
		i := find(r)
		if i < 0 {
			out = append(out, RoleWord{Role: r, Usual: []int64{}, Plays: []int64{}, Source: "leden"})
			i = len(out) - 1
		}
		if !slices.Contains(out[i].Plays, id) {
			out[i].Plays = append(out[i].Plays, id)
		}
		if usual && !slices.Contains(out[i].Usual, id) {
			out[i].Usual = append(out[i].Usual, id)
		}
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return nil, err
	}
	slices.SortStableFunc(out, func(a, b RoleWord) int {
		return cmp.Or(cmp.Compare(len(b.Usual), len(a.Usual)), cmp.Compare(len(b.Plays), len(a.Plays)),
			cmp.Compare(instrumentRank(a.Role), instrumentRank(b.Role)), strings.Compare(a.Role, b.Role))
	})
	// The songs' Bezetting: the instrument of each part in each song's latest decision.
	rows, err = q.QueryContext(ctx, `SELECT coalesce(json_extract(j.value, '$.instrument'), ''), r.song_id FROM song_role_revisions r, json_each(r.body) j
		WHERE r.id IN (SELECT max(id) FROM song_role_revisions WHERE workspace_id = ? AND retired = 0 GROUP BY song_id, version_id, setlist_id, event_id)
		AND coalesce(json_extract(j.value, '$.state'), '') != 'skip'`, ws)
	if err != nil {
		return nil, err
	}
	songs := map[string]map[int64]bool{}
	var order []string
	for rows.Next() {
		var inst string
		var song int64
		if err := rows.Scan(&inst, &song); err != nil {
			rows.Close()
			return nil, err
		}
		r := NormRole(inst)
		if r == "" {
			continue
		}
		if songs[r] == nil {
			songs[r] = map[int64]bool{}
			order = append(order, r)
		}
		songs[r][song] = true
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return nil, err
	}
	for _, r := range order {
		if i := find(r); i >= 0 {
			out[i].Songs = len(songs[r])
			continue
		}
		out = append(out, RoleWord{Role: r, Usual: []int64{}, Plays: []int64{}, Songs: len(songs[r]), Source: "liedjes"})
	}
	// Roles added to a line-up before ("Andere rol…" saves them normalised).
	// A role typed before the vocabulary existed is not vocabulary: its own
	// part shows it as it was typed.
	earlier, err := columnQ(ctx, q, `SELECT DISTINCT role FROM band_lineup WHERE workspace_id = ?1 UNION SELECT DISTINCT role FROM event_lineup WHERE workspace_id = ?1`, ws)
	if err != nil {
		return nil, err
	}
	slices.Sort(earlier)
	for _, r := range earlier {
		if r != "" && NormRole(r) == r && find(r) < 0 {
			out = append(out, RoleWord{Role: r, Usual: []int64{}, Plays: []int64{}, Source: "bezetting"})
		}
	}
	for _, r := range DefaultRoles {
		if find(r) < 0 {
			out = append(out, RoleWord{Role: r, Usual: []int64{}, Plays: []int64{}, Source: "gangbaar"})
		}
	}
	return out, nil
}

func columnQ(ctx context.Context, q queryer, query string, args ...any) ([]string, error) {
	rows, err := q.QueryContext(ctx, query, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []string{}
	for rows.Next() {
		var s string
		if err := rows.Scan(&s); err != nil {
			return nil, err
		}
		out = append(out, s)
	}
	return out, rows.Err()
}

func vocabRoles(words []RoleWord) []string {
	out := make([]string, len(words))
	for i, w := range words {
		out[i] = w.Role
	}
	return out
}

// matchSlots maps each part's role to the vocabulary (MatchRole); a role
// that matches nothing stays as it was typed.
func matchSlots(vocab []string, slots []LineupSlot) {
	for i := range slots {
		if r, ok := MatchRole(slots[i].Role, vocab); ok {
			slots[i].Role = r
		}
	}
}
