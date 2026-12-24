package transfer

import (
	"errors"
	"fmt"
	"regexp"
)

// validateRest checks the rest of the band (V13): every reference names an
// object of this bundle of the right kind, every value is one the app itself
// would store.
func (m manifest) validateRest(add func(int64) error, people map[int64]bool, songs map[int64]song) error {
	if m.Series == nil || m.Events == nil || m.Available == nil || m.Agreements == nil || m.Refs == nil || m.Roles == nil ||
		m.Played == nil || m.Gear == nil || m.Comments == nil || m.Ratings == nil || m.Nights == nil || m.Shares == nil {
		return errors.New("supply all object arrays")
	}
	who := func(id int64) bool { return id == 0 || people[id] }
	root := func(id int64) bool { s, ok := songs[id]; return ok && s.VersionOf == 0 }
	version := func(sg, v int64) bool { return v == 0 || (sg != 0 && songs[v].VersionOf == sg) }
	part := func(p string) bool { return p == "middag" || p == "avond" }
	sets := map[int64]int{}
	for _, l := range m.Setlists {
		sets[l.ID] = len(l.Items)
	}
	grips := map[int64]bool{}
	for _, g := range m.Grips {
		grips[g.ID] = true
	}
	recs, photos, media := map[int64]asset{}, map[int64]bool{}, map[int64]bool{}
	for _, a := range m.Assets {
		switch a.Kind {
		case "recording":
			recs[a.ID] = a
		case "photo":
			photos[a.ID], media[a.ID] = true, true
		case "video":
			media[a.ID] = true
		}
	}
	for _, s := range m.Songs {
		seen := map[string]bool{}
		for _, t := range s.Tags {
			if !validLabel(t.Name) || !validOptional(t.Name, 40) || seen[t.Name] || t.At <= 0 {
				return fmt.Errorf("song %d: invalid or repeated tag", s.ID)
			}
			seen[t.Name] = true
		}
		if r := s.Reserve; r != nil && (r.At <= 0 || s.VersionOf != 0 || !who(r.By)) {
			return fmt.Errorf("song %d: invalid reserve mark", s.ID)
		}
	}
	ser := map[int64]bool{}
	for _, s := range m.Series {
		if err := add(s.ID); err != nil {
			return err
		}
		max := 12
		if s.Cadence == "weekly" {
			max = 53
		} else if s.Cadence != "monthly_weekday" {
			return fmt.Errorf("series %d: unsupported cadence", s.ID)
		}
		if !validDay(s.Anchor) || s.Count < 2 || s.Count > max {
			return fmt.Errorf("series %d: anchor day or count", s.ID)
		}
		ser[s.ID] = true
	}
	events := map[int64]bool{}
	for _, v := range m.Events {
		if err := add(v.ID); err != nil {
			return err
		}
		if !validDay(v.Day) || !part(v.Part) || !eventKinds[v.Kind] || !eventStates[v.State] || (v.Start != "" && !clock.MatchString(v.Start)) || v.At <= 0 {
			return fmt.Errorf("event %d: day, part, kind, state, start or time", v.ID)
		}
		for _, s := range []string{v.Place, v.Venue, v.City, v.Host} {
			if !validOptional(s, 200) {
				return fmt.Errorf("event %d: invalid place", v.ID)
			}
		}
		if len([]rune(v.Note)) > 4000 {
			return fmt.Errorf("event %d: note too long", v.ID)
		}
		if _, ok := sets[v.Setlist]; v.Setlist != 0 && !ok || v.Series != 0 && !ser[v.Series] || !who(v.By) {
			return fmt.Errorf("event %d: missing set, series or person", v.ID)
		}
		for _, l := range v.Lineup {
			if !who(l.Person) || !validOptional(l.Role, 40) {
				return fmt.Errorf("event %d: invalid line-up", v.ID)
			}
		}
		events[v.ID] = true
	}
	event := func(id int64) bool { return id == 0 || events[id] }
	for _, a := range m.Assets {
		if a.Event != 0 && (a.Kind == "attachment" || !events[a.Event]) {
			return fmt.Errorf("asset %d: missing event", a.ID)
		}
	}
	answers := map[string]bool{}
	for _, x := range m.Available {
		k := fmt.Sprint(x.Person, x.Day, x.Part)
		if !people[x.Person] || !validDay(x.Day) || !part(x.Part) || !who(x.By) || answers[k] || x.At <= 0 || x.Seen < 0 {
			return errors.New("availability: missing person, invalid night or repeated answer")
		}
		switch x.Answer {
		case "kan", "misschien", "niet":
		default:
			return errors.New("availability: unsupported answer")
		}
		answers[k] = true
	}
	versions := map[int64]bool{}
	for _, a := range m.Agreements {
		if err := add(a.ID); err != nil {
			return err
		}
		if a.Version <= 0 || versions[a.Version] || !who(a.By) || a.At <= 0 || a.Accepted < 0 {
			return fmt.Errorf("agreement %d: version, person or time", a.ID)
		}
		versions[a.Version] = true
		voted := map[int64]bool{}
		for _, v := range a.Votes {
			if !people[v.Person] || voted[v.Person] || (v.Choice != "ja" && v.Choice != "nee") {
				return fmt.Errorf("agreement %d: invalid vote", a.ID)
			}
			voted[v.Person] = true
		}
	}
	chapterOf := func(rec int64, ch string) bool {
		for _, c := range recs[rec].Rec.Chapters {
			if c.ID == ch {
				return true
			}
		}
		return false
	}
	refd := map[int64]bool{}
	for _, r := range m.Refs {
		_, ok := recs[r.Recording]
		if !root(r.Song) || refd[r.Song] || !ok || !version(r.Song, r.Version) || !who(r.By) || r.At <= 0 || (r.Chapter != "" && !chapterOf(r.Recording, r.Chapter)) {
			return fmt.Errorf("song %d: invalid reference recording", r.Song)
		}
		refd[r.Song] = true
	}
	for _, r := range m.Roles {
		_, ok := sets[r.Setlist]
		if !root(r.Song) || !version(r.Song, r.Version) || (r.Setlist != 0 && !ok) || !event(r.Event) || !who(r.Author) || r.Parts == nil || r.At <= 0 || !validOptional(r.Part, 200) {
			return fmt.Errorf("song %d: invalid roles", r.Song)
		}
		for _, p := range r.Parts {
			if p.Players == nil || !validOptional(p.Name, 200) || !validOptional(p.Label, 200) || !validOptional(p.Instrument, 80) {
				return fmt.Errorf("song %d: invalid part", r.Song)
			}
			for _, pl := range p.Players {
				if !people[pl.Person] {
					return fmt.Errorf("song %d: a part names no person of this bundle", r.Song)
				}
			}
		}
	}
	revs := map[int64]int64{}
	for _, v := range m.Revisions {
		revs[v.ID] = v.Song
	}
	for _, p := range m.Played {
		if err := add(p.ID); err != nil {
			return err
		}
		_, ok := sets[p.Setlist]
		if !validDay(p.Day) || !eventKinds[p.Kind] || (p.Setlist != 0 && !ok) || !event(p.Event) || !who(p.By) || p.Songs == nil || p.At <= 0 ||
			!validOptional(p.Place, 200) || !validOptional(p.SetName, 200) {
			return fmt.Errorf("played %d: day, kind, set, event or person", p.ID)
		}
		for _, s := range p.Songs {
			if (s.Song != 0 && !root(s.Song)) || !version(s.Song, s.Version) || (s.Revision != 0 && revs[s.Revision] == 0) || (s.Song == 0 && s.Revision != 0) ||
				!validLabel(s.Title) || !energies[s.Energy] || (s.Segue != "" && s.Segue != "door" && s.Segue != "stop") {
				return fmt.Errorf("played %d: invalid song line", p.ID)
			}
		}
	}
	for _, g := range m.Gear {
		if err := add(g.ID); err != nil {
			return err
		}
		if !validLabel(g.Name) || !validOptional(g.Name, 200) || !who(g.Keeper) || (!g.Band && g.Keeper == 0) {
			return fmt.Errorf("gear %d: name or keeper", g.ID)
		}
		out := 0
		for _, l := range g.Loans {
			if !who(l.Borrower) || !validDay(l.First) || !validDay(l.Last) || l.Last < l.First || !loanStates[l.State] || l.At <= 0 {
				return fmt.Errorf("gear %d: invalid loan", g.ID)
			}
			if l.State == "out" {
				out++
			}
		}
		if out > 1 {
			return fmt.Errorf("gear %d: out with two people at once", g.ID)
		}
	}
	threads := map[int64]bool{}
	for _, c := range m.Comments {
		if err := add(c.ID); err != nil {
			return err
		}
		_, ok := recs[c.Recording]
		if !ok || threads[c.Recording] || (c.Scope != "band" && c.Scope != "internal") || !validOptional(c.Title, 200) || (c.Song != 0 && !root(c.Song)) ||
			!version(c.Song, c.Version) || !who(c.By) || c.At <= 0 || c.Last < c.At || c.Messages == nil {
			return fmt.Errorf("comments %d: recording, scope, song or times", c.ID)
		}
		threads[c.Recording] = true
		msgs := map[int64]bool{}
		for _, x := range c.Messages {
			if err := add(x.ID); err != nil {
				return err
			}
			if (x.Parent != 0 && !msgs[x.Parent]) || !who(x.Author) || len([]rune(x.Body)) > 4000 || x.At <= 0 || x.Edited < 0 {
				return fmt.Errorf("message %d: parent, author, body or time", x.ID)
			}
			msgs[x.ID] = true
		}
	}
	rated := map[string]bool{}
	for _, r := range m.Ratings {
		a, ok := recs[r.Recording]
		k := fmt.Sprint(r.Recording, r.Chapter, r.Person, r.Rev)
		if !ok || a.Rec.Take || !chapterOf(r.Recording, r.Chapter) || !people[r.Person] || r.Rev <= 0 || r.Rating < 0 || r.Rating > 3 || rated[k] ||
			len([]rune(r.Note)) > 2000 || r.At <= 0 {
			return fmt.Errorf("recording %d: invalid rating", r.Recording)
		}
		rated[k] = true
	}
	nights := map[string]bool{}
	for _, n := range m.Nights {
		k := fmt.Sprint(n.Day, n.Part, n.Event)
		if !validDay(n.Day) || (n.Part != "" && !part(n.Part)) || !event(n.Event) || nights[k] || (n.Cover != 0 && !photos[n.Cover]) ||
			!who(n.AanhangBy) || !who(n.CoverBy) || !who(n.ArchivedBy) || (!n.Aanhang && n.Cover == 0 && !n.Archived && !n.Loose) ||
			(n.Loose && n.Event != 0) || (n.Merged != 0 && (!n.Loose || !event(n.Merged))) {
			return fmt.Errorf("night %s: invalid settings", n.Day)
		}
		nights[k] = true
	}
	for _, s := range m.Shares {
		_, set := sets[s.Setlist]
		ok := who(s.By) && who(s.Detail.Person) && s.At > 0 && s.Until >= 0
		switch s.Kind {
		case "song":
			ok = ok && root(s.Song) && version(s.Song, s.Version) && shareRights[s.Audience]
		case "grips":
			ok = ok && grips[s.Grips] && shareRights[s.Audience]
		case "setlist":
			ok = ok && set && shareRights[s.Audience]
		case "lesbrief":
			ok = ok && set && s.Until > 0
		case "gigbrief":
			ok = ok && events[s.Event]
		case "podiumplan":
		case "kijklink":
			ok = ok && events[s.Event] && (s.Detail.Term == "night" || s.Detail.Term == "7d" || s.Detail.Term == "30d")
		default:
			ok = false
		}
		if !ok {
			return fmt.Errorf("share of kind %q: missing object or setting", s.Kind)
		}
	}
	for _, r := range m.Settings.Required {
		if !validLabel(r) || !validOptional(r, 40) {
			return errors.New("settings: invalid required role")
		}
	}
	if len([]rune(m.Settings.Bio)) > 4000 || m.Settings.Page != nil && m.Settings.Page.Genres == nil {
		return errors.New("settings: invalid band page")
	}
	return m.validateHistory(recs, who, root, version)
}

func (m manifest) validateHistory(recs map[int64]asset, who, root func(int64) bool, version func(int64, int64) bool) error {
	for id, a := range recs {
		last := int64(0)
		for _, h := range a.Rec.History {
			if h.Rev <= last || h.At <= 0 || !who(h.Author) || h.Chapters == nil || h.Skips == nil || h.Cuts == nil || h.Duration < 0 {
				return fmt.Errorf("recording %d: history out of order", id)
			}
			last = h.Rev
			for _, c := range h.Chapters {
				if (c.Song != 0 && !root(c.Song)) || !version(c.Song, c.Version) || c.Item != nil {
					return fmt.Errorf("recording %d: a historical chapter names a missing song", id)
				}
			}
		}
	}
	return nil
}

var (
	clock       = regexp.MustCompile(`^([01][0-9]|2[0-3]):[0-5][0-9]$`)
	eventKinds  = map[string]bool{"repetitie": true, "optreden": true, "studio": true}
	eventStates = map[string]bool{"voorstel": true, "optie": true, "bevestigd": true, "geschrapt": true}
	energies    = map[string]bool{"": true, "rustig": true, "stevig": true, "voluit": true}
	loanStates  = map[string]bool{"asked": true, "reserved": true, "out": true, "returned": true, "declined": true, "cancelled": true}
	shareRights = map[string]bool{"view": true, "edit": true, "public-scat": true}
)
