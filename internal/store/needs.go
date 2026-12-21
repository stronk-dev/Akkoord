package store

import (
	"fmt"
	"maps"
	"slices"
	"strconv"
	"strings"
	"unicode"
	"unicode/utf8"

	"github.com/stronk-dev/akkoord/internal/instruments"
)

// What the band needs from a rehearsal room (DESIGN §10.6b). The list for an
// evening is derived here from who comes, what they play, the band profile
// and what members bring. Only the profile, the brings and the evening's
// changes are stored. Names stay inside the band; the copy text for the room
// (built by the client from these lines) has counts and kinds only.

// NeedKind is one kind of equipment, with its Dutch nouns.
type NeedKind struct {
	K     string   `json:"k"`
	One   string   `json:"one"`
	Many  string   `json:"many"`
	Once  bool     `json:"once,omitempty"`  // one per evening, however many need it
	Parts []string `json:"parts,omitempty"` // what a player may bring of it themselves
	Own   string   `json:"own,omitempty"`   // "Wat neem je zelf mee?" label
}

// NeedKinds is the fixed vocabulary, in display order. "overig" carries a label.
var NeedKinds = []NeedKind{
	{K: "versterker:gitaar", One: "gitaarversterker", Many: "gitaarversterkers", Own: "Mijn eigen versterker"},
	{K: "versterker:bas", One: "basversterker", Many: "basversterkers", Own: "Mijn eigen versterker"},
	{K: "versterker:toetsen", One: "keyboardversterker", Many: "keyboardversterkers", Own: "Mijn eigen versterker"},
	{K: "mic:zang", One: "zangmicrofoon op de PA", Many: "zangmicrofoons op de PA", Own: "Mijn eigen microfoon"},
	{K: "mic:instrument", One: "instrumentmicrofoon", Many: "instrumentmicrofoons", Own: "Mijn eigen microfoon"},
	{K: "di", One: "kanaal op de PA (DI)", Many: "kanalen op de PA (DI)", Own: "Mijn eigen DI-kastje"},
	{K: "drumstel", One: "drumstel", Many: "drumstellen", Once: true, Parts: []string{"bekkens", "snare", "pedaal"}},
	{K: "standaard:toetsen", One: "keyboardstandaard", Many: "keyboardstandaards", Own: "Mijn eigen standaard"},
	{K: "monitor", One: "monitor", Many: "monitors", Own: "Mijn eigen monitor"},
	{K: "stroom", One: "stekkerdoos", Many: "stekkerdozen", Own: "Mijn eigen stekkerdoos"},
	{K: "overig"},
}

// DrumParts names what a drummer may bring for a drum kit.
var DrumParts = map[string]string{"bekkens": "bekkens", "snare": "snare", "pedaal": "voetpedaal"}

func needKind(k string) (NeedKind, int) {
	for i, x := range NeedKinds {
		if x.K == k {
			return x, i
		}
	}
	return NeedKind{}, -1
}

// NeedItem is one piece of equipment in the profile, an extra or a room list.
type NeedItem struct {
	K string `json:"k"`
	N int    `json:"n,omitempty"`
	L string `json:"l,omitempty"` // label, only for "overig"
}

func (it NeedItem) count() int {
	if it.N < 1 {
		return 1
	}
	return it.N
}

// Key identifies the line an item adds to: its kind, or for "overig" its label.
func (it NeedItem) Key() string {
	if it.K == "overig" {
		return "overig:" + strings.ToLower(strings.TrimSpace(it.L))
	}
	return it.K
}

func validLabel(s string, n int) bool {
	return utf8.RuneCountInString(s) <= n && strings.IndexFunc(s, unicode.IsControl) < 0
}

// clean validates an item for storage.
func (it *NeedItem) clean() bool {
	if _, i := needKind(it.K); i < 0 {
		return false
	}
	it.L = strings.TrimSpace(it.L)
	if it.K == "overig" {
		if it.L == "" || !validLabel(it.L, 40) {
			return false
		}
	} else {
		it.L = ""
	}
	if it.N < 0 || it.N > 50 {
		return false
	}
	if it.N == 0 {
		it.N = 1
	}
	return true
}

func cleanItems(in []NeedItem, max int) ([]NeedItem, bool) {
	if len(in) > max {
		return nil, false
	}
	out := []NeedItem{}
	seen := map[string]bool{}
	for _, it := range in {
		if !it.clean() || seen[it.Key()] {
			return nil, false
		}
		seen[it.Key()] = true
		out = append(out, it)
	}
	return out, true
}

// NeedsProfile is the band profile: equipment per role, plus fixed extras.
// A role with an empty list needs nothing; a role missing from the map is
// not set up yet and counts nothing.
type NeedsProfile struct {
	Roles  map[string][]NeedItem `json:"roles"`
	Extras []NeedItem            `json:"extras"`
}

// SuggestNeeds proposes equipment for a role name, by the family of the
// instrument it names in the one list (internal/instruments: "backings" is
// zang, "Tweede stem hoog" too). It only pre-fills the profile editor; the
// band confirms it. Derivation never guesses from letters.
func SuggestNeeds(role string) []NeedItem {
	in, isInst := instruments.Of(role)
	switch fam := instruments.FamilyOf(role); {
	case fam == "vocals":
		return []NeedItem{{K: "mic:zang", N: 1}}
	case isInst && (in.ID == "bass" || in.Covers == "bass" && in.Family == "fretted"):
		return []NeedItem{{K: "versterker:bas", N: 1}}
	case isInst && (in.ID == "guitar" || in.Covers == "guitar"):
		return []NeedItem{{K: "versterker:gitaar", N: 1}}
	case isInst && in.ID == "drums":
		return []NeedItem{{K: "drumstel", N: 1}}
	case fam == "keys" && in.ID != "accordion":
		return []NeedItem{{K: "di", N: 2}, {K: "standaard:toetsen", N: 1}}
	case fam == "wind", fam == "bowed", isInst && fam == "fretted":
		return []NeedItem{{K: "mic:instrument", N: 1}}
	}
	return nil
}

// GigSupply replaces automatic brings for one line of a gig. Any
// remainder stays open. It is never carried to another appointment.
type GigSupply struct {
	Room    int   `json:"room"`
	Brought int   `json:"brought"`
	Member  int64 `json:"member,omitempty"`
}

// EventNeedsBody holds only the changes one appointment makes to the derived list.
type EventNeedsBody struct {
	Split   map[string]GigSupply `json:"split,omitempty"`
	Count   map[string]int       `json:"count,omitempty"`
	Removed []string             `json:"removed,omitempty"`
	Extras  []NeedExtra          `json:"extras,omitempty"`
	Who     map[string]int64     `json:"who,omitempty"`    // line key → member who brings all of it
	Room    map[string]string    `json:"room,omitempty"`   // line key → heeft | niet | navragen
	Attend  map[string]bool      `json:"attend,omitempty"` // member id → counts or not
}

// NeedExtra is something added for one evening (and carried to the next).
type NeedExtra struct {
	ID string `json:"id"`
	NeedItem
	Who int64 `json:"who,omitempty"`
}

// carried keeps what a next rehearsal starts from: extras, removed lines and
// counts. Room answers, who-brings and attendance stay with their evening.
func (b EventNeedsBody) carried() EventNeedsBody {
	out := EventNeedsBody{Removed: slices.Clone(b.Removed), Count: maps.Clone(b.Count)}
	for _, x := range b.Extras {
		x.Who = 0
		out.Extras = append(out.Extras, x)
	}
	return out
}

// NeedsOp is one change to an evening's list. On a stale revision the
// client re-applies it on the newer list unless the same line changed.
type NeedsOp struct {
	Op       string    `json:"op"` // count | remove | restore | extra | unextra | who | room | split | attend
	Key      string    `json:"key,omitempty"`
	N        *int      `json:"n,omitempty"`
	Item     *NeedItem `json:"item,omitempty"`
	ID       string    `json:"id,omitempty"`
	Member   int64     `json:"member,omitempty"`
	State    string    `json:"state,omitempty"`
	RoomN    int       `json:"room_n,omitempty"`
	BroughtN int       `json:"brought_n,omitempty"`
	On       *bool     `json:"on,omitempty"`
}

func validKey(k string) bool { return k != "" && validLabel(k, 60) }

// apply changes b in place. member reports whether an id is a full member
// of the band.
func (b *EventNeedsBody) apply(op NeedsOp, member func(int64) bool, newID func() string) error {
	switch op.Op {
	case "split":
		// Commit total, venue supply and carrier together on one base rev.
		if !validKey(op.Key) || op.N == nil || *op.N < 1 || *op.N > 50 ||
			op.RoomN < 0 || op.RoomN > *op.N || op.BroughtN < 0 || op.BroughtN > *op.N-op.RoomN ||
			(op.Member == 0) != (op.BroughtN == 0) || op.Member != 0 && !member(op.Member) {
			return ErrBadChoice
		}
		if id, extra := strings.CutPrefix(op.Key, "x:"); extra {
			i := slices.IndexFunc(b.Extras, func(e NeedExtra) bool { return e.ID == id })
			if i < 0 {
				return ErrBadChoice
			}
			b.Extras[i].N = *op.N
			b.Extras[i].Who = 0
		} else {
			if _, i := needKind(op.Key); i < 0 || op.Key == "overig" {
				label, custom := strings.CutPrefix(op.Key, "overig:")
				if !custom || label == "" || !validLabel(label, 40) || op.Key != (NeedItem{K: "overig", L: label}).Key() {
					return ErrBadChoice
				}
			}
			if b.Count == nil {
				b.Count = map[string]int{}
			}
			b.Count[op.Key] = *op.N
		}
		delete(b.Room, op.Key)
		delete(b.Who, op.Key)
		if b.Split == nil {
			b.Split = map[string]GigSupply{}
		}
		b.Split[op.Key] = GigSupply{Room: op.RoomN, Brought: op.BroughtN, Member: op.Member}
	case "count":
		if !validKey(op.Key) {
			return ErrBadChoice
		}
		delete(b.Split, op.Key)
		if op.N == nil {
			delete(b.Count, op.Key)
			break
		}
		if *op.N < 0 || *op.N > 50 {
			return ErrBadChoice
		}
		if b.Count == nil {
			b.Count = map[string]int{}
		}
		b.Count[op.Key] = *op.N
	case "remove", "restore":
		if !validKey(op.Key) {
			return ErrBadChoice
		}
		b.Removed = slices.DeleteFunc(b.Removed, func(k string) bool { return k == op.Key })
		if op.Op == "remove" {
			if len(b.Removed) >= 40 {
				return ErrBadChoice
			}
			b.Removed = append(b.Removed, op.Key)
		}
	case "extra":
		if op.Item == nil {
			return ErrBadChoice
		}
		it := *op.Item
		if !it.clean() || op.Member != 0 && !member(op.Member) {
			return ErrBadChoice
		}
		x := NeedExtra{ID: op.ID, NeedItem: it, Who: op.Member}
		if i := slices.IndexFunc(b.Extras, func(e NeedExtra) bool { return e.ID == op.ID }); op.ID != "" && i >= 0 {
			delete(b.Split, "x:"+op.ID)
			b.Extras[i] = x
			break
		} else if op.ID != "" {
			return ErrBadChoice
		}
		if len(b.Extras) >= 30 {
			return ErrBadChoice
		}
		x.ID = newID()
		b.Extras = append(b.Extras, x)
	case "unextra":
		n := len(b.Extras)
		b.Extras = slices.DeleteFunc(b.Extras, func(e NeedExtra) bool { return e.ID == op.ID })
		if len(b.Extras) == n {
			return ErrBadChoice
		}
		delete(b.Split, "x:"+op.ID)
	case "who":
		if !validKey(op.Key) || op.Member != 0 && !member(op.Member) {
			return ErrBadChoice
		}
		delete(b.Split, op.Key)
		if op.Member == 0 {
			delete(b.Who, op.Key)
			break
		}
		if b.Who == nil {
			b.Who = map[string]int64{}
		}
		b.Who[op.Key] = op.Member
	case "room":
		if !validKey(op.Key) {
			return ErrBadChoice
		}
		delete(b.Split, op.Key)
		switch op.State {
		case "":
			delete(b.Room, op.Key)
		case "heeft", "niet", "navragen":
			if b.Room == nil {
				b.Room = map[string]string{}
			}
			if len(b.Room) >= 60 {
				return ErrBadChoice
			}
			b.Room[op.Key] = op.State
		default:
			return ErrBadChoice
		}
	case "attend":
		if !member(op.Member) {
			return ErrBadChoice
		}
		id := strconv.FormatInt(op.Member, 10)
		if op.On == nil {
			delete(b.Attend, id)
			break
		}
		if b.Attend == nil {
			b.Attend = map[string]bool{}
		}
		b.Attend[id] = *op.On
	default:
		return ErrBadChoice
	}
	return nil
}

// NeedPerson is a possible attendee: a band member or a found substitute.
type NeedPerson struct {
	ID     int64
	Name   string
	Answer string          // kan | misschien | niet | ""
	Roles  []string        // what they play this evening
	Brings map[string]bool // "role|kind" they always bring
	Guest  bool            // a substitute found for this evening
}

// NeedWho names a member on a line (band view only).
type NeedWho struct {
	ID    int64  `json:"id,omitempty"`
	Name  string `json:"name"`
	Maybe bool   `json:"maybe,omitempty"`
}

// NeedLine is one line of the evening's list.
type NeedLine struct {
	Key  string `json:"key"`
	K    string `json:"k"`
	One  string `json:"one"`
	Many string `json:"many"`
	// N: needed for those who come; Maybe: more if the maybes come too.
	N       int       `json:"n"`
	Maybe   int       `json:"maybe,omitempty"`
	For     []NeedWho `json:"for"`
	Brought []NeedWho `json:"brought"`
	BrN     int       `json:"brought_n"`
	// Without: parts of the kit players bring themselves (bekkens, snare).
	Without []string `json:"without,omitempty"`
	// Ask: what the room should provide (N minus what we bring).
	Ask     int    `json:"ask"`
	Room    string `json:"room,omitempty"` // heeft | deels | niet | navragen
	RoomHas int    `json:"room_has,omitempty"`
	Open    int    `json:"open"`
	Extra   string `json:"extra,omitempty"`  // id of an evening extra
	Fixed   bool   `json:"fixed,omitempty"`  // from the profile's fixed extras
	Edited  bool   `json:"edited,omitempty"` // the count was changed for this evening
	Unused  bool   `json:"unused,omitempty"` // edited, but nobody who uses it comes
	Who     int64  `json:"who,omitempty"`    // member chosen to bring all of it
}

// NeedAttendee is a person as counted for the list.
type NeedAttendee struct {
	ID       int64  `json:"id,omitempty"`
	Name     string `json:"name"`
	Answer   string `json:"answer"`
	Counts   bool   `json:"counts"`
	Maybe    bool   `json:"maybe,omitempty"`
	Override *bool  `json:"override,omitempty"`
	Guest    bool   `json:"guest,omitempty"`
}

// NeedsInput is everything the derivation reads.
type NeedsInput struct {
	Profile  NeedsProfile
	People   []NeedPerson
	Changes  EventNeedsBody
	Gig      bool
	HasRoom  bool       // a shared room is linked: its list decides
	RoomGear []NeedItem // what stands in it
}

// NeedsResult is the derived list.
type NeedsResult struct {
	Lines     []NeedLine     `json:"lines"`
	Removed   []NeedLine     `json:"removed"`
	Unmapped  []string       `json:"unmapped"`
	Attendees []NeedAttendee `json:"attendees"`
	Kan       int            `json:"kan"`
	Maybe     int            `json:"maybe"`
	Open      int            `json:"open"`
}

// DeriveNeeds applies the rules of G15 §3 with the band leader's answers:
// "kan" counts and "misschien" is shown apart; one of a kind per person (a
// singer with lead and backings needs one mic); a drum kit once per evening;
// what members bring is subtracted; profile extras are added; the evening's
// changes apply last.
func DeriveNeeds(in NeedsInput) NeedsResult {
	res := NeedsResult{Lines: []NeedLine{}, Removed: []NeedLine{}, Unmapped: []string{}, Attendees: []NeedAttendee{}}
	lines := map[string]*NeedLine{}
	var order []string
	line := func(it NeedItem) *NeedLine {
		key := it.Key()
		if l := lines[key]; l != nil {
			return l
		}
		k, _ := needKind(it.K)
		l := &NeedLine{Key: key, K: it.K, One: k.One, Many: k.Many, For: []NeedWho{}, Brought: []NeedWho{}}
		if it.K == "overig" {
			l.One, l.Many = it.L, it.L
		}
		lines[key] = l
		order = append(order, key)
		return l
	}
	unmapped := map[string]bool{}
	type once struct{ kan, maybe bool }
	onceNeed := map[string]*once{}
	for _, p := range in.People {
		a := NeedAttendee{ID: p.ID, Name: p.Name, Answer: p.Answer, Guest: p.Guest}
		a.Counts = p.Answer == "kan" || p.Guest
		a.Maybe = p.Answer == "misschien"
		if v, ok := in.Changes.Attend[strconv.FormatInt(p.ID, 10)]; ok && !p.Guest {
			a.Override = &v
			a.Counts, a.Maybe = v, false
		}
		res.Attendees = append(res.Attendees, a)
		if a.Counts {
			res.Kan++
		} else if a.Maybe {
			res.Maybe++
		} else {
			continue
		}
		type need struct {
			item    NeedItem
			n       int
			brought bool
			parts   []string
		}
		mine := map[string]*need{}
		var keys []string
		for _, role := range p.Roles {
			items, ok := in.Profile.Roles[role]
			if !ok {
				unmapped[role] = true
				continue
			}
			for _, it := range items {
				key := it.Key()
				x := mine[key]
				if x == nil {
					x = &need{item: it}
					mine[key] = x
					keys = append(keys, key)
				}
				x.n = max(x.n, it.count())
				if p.Brings[role+"|"+it.K] {
					x.brought = true
				}
				k, _ := needKind(it.K)
				for _, part := range k.Parts {
					if p.Brings[role+"|"+part] && !slices.Contains(x.parts, part) {
						x.parts = append(x.parts, part)
					}
				}
			}
		}
		who := NeedWho{ID: p.ID, Name: p.Name, Maybe: !a.Counts}
		for _, key := range keys {
			x := mine[key]
			l := line(x.item)
			l.For = append(l.For, who)
			if k, _ := needKind(x.item.K); k.Once {
				o := onceNeed[key]
				if o == nil {
					o = &once{}
					onceNeed[key] = o
				}
				if a.Counts {
					o.kan = true
					for _, part := range x.parts {
						if !slices.Contains(l.Without, part) {
							l.Without = append(l.Without, part)
						}
					}
				} else {
					o.maybe = true
				}
				continue
			}
			switch {
			case a.Counts:
				l.N += x.n
				if x.brought {
					l.BrN += x.n
					l.Brought = append(l.Brought, who)
				}
			case !x.brought:
				l.Maybe += x.n
			}
		}
	}
	for key, o := range onceNeed {
		l := lines[key]
		if o.kan {
			l.N = 1
		} else if o.maybe {
			l.Maybe = 1
		}
	}
	for _, it := range in.Profile.Extras {
		l := line(it)
		l.N += it.count()
		l.Fixed = true
	}
	ch := in.Changes
	// A count changed for this evening keeps its line even when nobody who
	// uses it comes; it is marked Unused so a member removes it.
	for _, key := range slices.Sorted(maps.Keys(ch.Count)) {
		n := ch.Count[key]
		l := lines[key]
		if l == nil {
			k, label, _ := strings.Cut(key, ":")
			if _, i := needKind(key); i >= 0 {
				l = line(NeedItem{K: key})
			} else if k == "overig" && label != "" {
				l = line(NeedItem{K: k, L: label})
			} else {
				continue
			}
		}
		l.N, l.Edited = n, true
		l.BrN = min(l.BrN, n)
		l.Unused = len(l.For) == 0 && !l.Fixed
	}
	for _, x := range ch.Extras {
		l := &NeedLine{Key: "x:" + x.ID, K: x.K, For: []NeedWho{}, Brought: []NeedWho{}, N: x.count(), Extra: x.ID}
		k, _ := needKind(x.K)
		l.One, l.Many = k.One, k.Many
		if x.K == "overig" {
			l.One, l.Many = x.L, x.L
		}
		lines[l.Key] = l
		order = append(order, l.Key)
		if x.Who != 0 {
			l.Who = x.Who
		}
	}
	for key, who := range ch.Who {
		if l := lines[key]; l != nil && l.Extra == "" {
			l.Who = who
		}
	}
	names := map[int64]string{}
	for _, p := range in.People {
		names[p.ID] = p.Name
	}
	room := map[string]int{}
	for _, it := range in.RoomGear {
		room[it.Key()] += it.count()
	}
	for _, key := range order {
		l := lines[key]
		if l.N == 0 && l.Maybe == 0 && l.Extra == "" && !l.Fixed && !l.Edited {
			continue
		}
		if l.Who != 0 {
			l.BrN = l.N
			l.Brought = []NeedWho{{ID: l.Who, Name: names[l.Who]}}
		}
		supply, split := ch.Split[key]
		if in.Gig && split {
			l.BrN, l.Brought = 0, []NeedWho{}
			// A departed member can no longer cover this commitment.
			if name, ok := names[supply.Member]; ok && supply.Brought > 0 {
				l.BrN = min(l.N, supply.Brought)
				l.Brought = []NeedWho{{ID: supply.Member, Name: name}}
			}
			l.RoomHas = min(l.N-l.BrN, supply.Room)
		}
		l.Ask = max(0, l.N-l.BrN)
		itemKey := key
		if l.Extra != "" {
			itemKey = NeedItem{K: l.K, L: l.One}.Key()
		}
		if in.HasRoom {
			l.RoomHas = room[itemKey]
		}
		switch manual := ch.Room[key]; {
		case in.Gig && split:
			if l.RoomHas > 0 {
				l.Room = "deels"
				if l.RoomHas == l.Ask {
					l.Room = "heeft"
				}
			}
		case manual != "":
			l.Room = manual
		case in.HasRoom && l.Ask > 0 && l.RoomHas >= l.Ask:
			l.Room = "heeft"
		case in.HasRoom && l.RoomHas > 0:
			l.Room = "deels"
		case in.HasRoom:
			l.Room = "niet"
		}
		switch {
		case l.Ask == 0 || l.Room == "heeft":
			l.Open = 0
		case l.Room == "deels":
			l.Open = l.Ask - l.RoomHas
		default:
			l.Open = l.Ask
		}
		if slices.Contains(ch.Removed, key) {
			l.Open = 0
			res.Removed = append(res.Removed, *l)
			continue
		}
		res.Open += l.Open
		res.Lines = append(res.Lines, *l)
	}
	rank := func(l NeedLine) int {
		if l.Extra != "" {
			return 100
		}
		_, i := needKind(l.K)
		return i
	}
	slices.SortStableFunc(res.Lines, func(a, b NeedLine) int { return rank(a) - rank(b) })
	res.Unmapped = append([]string{}, slices.Sorted(maps.Keys(unmapped))...) // never null in JSON
	return res
}

// AskedLine is what was asked of the room for one line.
type AskedLine struct {
	Key  string `json:"key"`
	One  string `json:"one"`
	Many string `json:"many"`
	Ask  int    `json:"ask"`
}

func askedLines(lines []NeedLine) []AskedLine {
	out := []AskedLine{}
	for _, l := range lines {
		out = append(out, AskedLine{Key: l.Key, One: l.One, Many: l.Many, Ask: l.Ask})
	}
	return out
}

func noun(one, many string, n int) string {
	if n == 1 {
		return one
	}
	return many
}

// AskedDiff describes in Dutch, without names, what changed since asking.
func AskedDiff(before []AskedLine, now []NeedLine) []string {
	out := []string{}
	cur := map[string]NeedLine{}
	for _, l := range now {
		cur[l.Key] = l
	}
	seen := map[string]bool{}
	for _, b := range before {
		seen[b.Key] = true
		a, ok := cur[b.Key]
		switch {
		case !ok:
			if b.Ask > 0 {
				out = append(out, "geen "+b.Many+" meer nodig")
			}
		case a.Ask > b.Ask:
			d := a.Ask - b.Ask
			out = append(out, fmt.Sprintf("%d %s meer", d, noun(b.One, b.Many, d)))
		case a.Ask < b.Ask:
			d := b.Ask - a.Ask
			out = append(out, fmt.Sprintf("%d %s minder", d, noun(b.One, b.Many, d)))
		}
	}
	for _, l := range now {
		if !seen[l.Key] && l.Ask > 0 {
			out = append(out, fmt.Sprintf("nieuw: %d %s", l.Ask, noun(l.One, l.Many, l.Ask)))
		}
	}
	return out
}
