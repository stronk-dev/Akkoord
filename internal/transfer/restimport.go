package transfer

import (
	"encoding/json"

	"github.com/stronk-dev/akkoord/internal/store"
)

// restGraph maps the checked rest of the band (V13) onto the store's import
// graph. Bundle ids stay keys; the store replaces them with row ids.
func restGraph(m manifest) (store.ImportRest, error) {
	g := store.ImportRest{Bio: m.Settings.Bio, Required: m.Settings.Required}
	for _, s := range m.Series {
		g.Series = append(g.Series, store.ImportSeries{Key: s.ID, Anchor: s.Anchor, Cadence: s.Cadence, Count: s.Count})
	}
	for _, v := range m.Events {
		details, err := json.Marshal(v.Details)
		if err != nil {
			return g, err
		}
		x := store.ImportEvent{Key: v.ID, Setlist: v.Setlist, Series: v.Series, By: v.By, At: v.At, Day: v.Day, Part: v.Part, Kind: v.Kind, State: v.State,
			Start: v.Start, Place: v.Place, Venue: v.Venue, City: v.City, Host: v.Host, Note: v.Note, Details: string(details)}
		for _, l := range v.Lineup {
			x.Lineup = append(x.Lineup, store.ImportLineup{Role: l.Role, Person: l.Person, Lead: l.Lead, Own: l.Own})
		}
		g.Events = append(g.Events, x)
	}
	for _, a := range m.Available {
		g.Available = append(g.Available, store.ImportAnswer{Person: a.Person, By: a.By, At: a.At, Seen: a.Seen, Day: a.Day, Part: a.Part, Answer: a.Answer, Weekly: a.Weekly})
	}
	for _, a := range m.Agreements {
		x := store.ImportAgreement{Version: a.Version, By: a.By, At: a.At, Accepted: a.Accepted, Body: a.Body}
		for _, v := range a.Votes {
			x.Votes = append(x.Votes, store.ImportVote{Person: v.Person, At: v.At, Choice: v.Choice})
		}
		g.Agreements = append(g.Agreements, x)
	}
	for _, s := range m.Songs {
		for _, t := range s.Tags {
			g.Tags = append(g.Tags, store.ImportTag{Song: s.ID, At: t.At, Name: t.Name})
		}
		if r := s.Reserve; r != nil {
			g.Reserve = append(g.Reserve, store.ImportReserve{Song: s.ID, At: r.At, By: r.By})
		}
	}
	for _, r := range m.Refs {
		g.Refs = append(g.Refs, store.ImportRef{Song: r.Song, Recording: r.Recording, Version: r.Version, By: r.By, At: r.At, Chapter: r.Chapter})
	}
	for _, r := range m.Roles {
		x := store.ImportRoles{Song: r.Song, Version: r.Version, Setlist: r.Setlist, Event: r.Event, Author: r.Author, At: r.At, Part: r.Part, Retired: r.Retired,
			Parts: []store.SongPart{}}
		for _, p := range r.Parts {
			sp := store.SongPart{OwnPart: p.OwnPart, Key: p.Name, Label: p.Label, Instrument: p.Instrument, Cue: p.Cue, State: p.State, Source: p.Source, Review: p.Review,
				Players: []store.SongPlayer{}}
			for _, pl := range p.Players {
				sp.Players = append(sp.Players, store.SongPlayer{ID: pl.Person, Offer: pl.Offer})
			}
			x.Parts = append(x.Parts, sp)
		}
		g.Roles = append(g.Roles, x)
	}
	for _, p := range m.Played {
		x := store.ImportPlayed{Setlist: p.Setlist, Event: p.Event, By: p.By, At: p.At, Day: p.Day, Kind: p.Kind, Place: p.Place, Note: p.Note, SetName: p.SetName, Auto: p.Auto}
		for _, s := range p.Songs {
			x.Songs = append(x.Songs, store.ImportPlayedSong{Song: s.Song, Version: s.Version, Revision: s.Revision, Title: s.Title, Artist: s.Artist, Key: s.Tonic,
				Note: s.Note, Energy: s.Energy, Segue: s.Segue, Transpose: s.Transpose, Capo: s.Capo})
		}
		g.Played = append(g.Played, x)
	}
	for _, x := range m.Gear {
		gi := store.ImportGear{Name: x.Name, Band: x.Band, Archived: x.Archived, Keeper: x.Keeper}
		for _, l := range x.Loans {
			gi.Loans = append(gi.Loans, store.ImportLoan{Borrower: l.Borrower, At: l.At, First: l.First, Last: l.Last, State: l.State})
		}
		g.Gear = append(g.Gear, gi)
	}
	for _, a := range m.Assets {
		if a.Rec == nil {
			continue
		}
		for _, h := range a.Rec.History {
			chs, err := importChapters(h.Chapters)
			if err != nil {
				return g, err
			}
			skips, err := json.Marshal(h.Skips)
			if err != nil {
				return g, err
			}
			cuts, err := json.Marshal(h.Cuts)
			if err != nil {
				return g, err
			}
			g.History = append(g.History, store.ImportRecEdit{Recording: a.ID, Rev: h.Rev, Author: h.Author, At: h.At, Chapters: chs, Skips: skips, Cuts: cuts,
				Gain: h.Gain, Duration: h.Duration, Norm: h.Norm})
		}
	}
	for _, c := range m.Comments {
		x := store.ImportThread{Recording: c.Recording, Song: c.Song, Version: c.Version, By: c.By, At: c.At, Last: c.Last, Archived: c.Archived,
			Scope: c.Scope, Title: c.Title, Section: c.Section}
		for _, msg := range c.Messages {
			x.Messages = append(x.Messages, store.ImportMessage{Key: msg.ID, Parent: msg.Parent, Author: msg.Author, At: msg.At, Edited: msg.Edited,
				Body: msg.Body, Section: msg.Section, Pos: msg.Pos, End: msg.End, AsBand: msg.AsBand})
		}
		g.Comments = append(g.Comments, x)
	}
	for _, r := range m.Ratings {
		g.Ratings = append(g.Ratings, store.ImportRating{Recording: r.Recording, Person: r.Person, Rev: r.Rev, At: r.At, Chapter: r.Chapter, Note: r.Note,
			Rating: r.Rating, Propose: r.Propose})
	}
	for _, n := range m.Nights {
		g.Nights = append(g.Nights, store.ImportNight{Day: n.Day, Part: n.Part, Event: n.Event, AanhangBy: n.AanhangBy, AanhangAt: n.AanhangAt, Cover: n.Cover,
			CoverBy: n.CoverBy, CoverAt: n.CoverAt, ArchivedBy: n.ArchivedBy, ArchivedAt: n.ArchivedAt, Aanhang: n.Aanhang, Archived: n.Archived,
			Loose: n.Loose, Merged: n.Merged})
	}
	for _, s := range m.Shares {
		d := s.Detail
		person := d.Person
		d.Person = 0
		detail, err := json.Marshal(d)
		if err != nil {
			return g, err
		}
		g.Shares = append(g.Shares, store.ImportShare{Kind: s.Kind, Audience: s.Audience, Detail: string(detail), Song: s.Song, Version: s.Version, Setlist: s.Setlist,
			Grips: s.Grips, Event: s.Event, By: s.By, At: s.At, Until: s.Until, Person: person})
	}
	if p := m.Settings.Page; p != nil {
		genres, err := json.Marshal(p.Genres)
		if err != nil {
			return g, err
		}
		web, err := json.Marshal(p.Web)
		if err != nil {
			return g, err
		}
		g.Page = &store.ImportPage{Region: p.Region, Genres: string(genres), Web: string(web), Bio: p.Bio, ShowWeb: p.ShowWeb, Logo: p.Logo, Gigs: p.Gigs,
			Takes: p.Takes, Indexable: p.Indexable, Ask: p.Ask, Follow: p.Follow, Photos: p.Photos}
	}
	return g, nil
}

// importChapters is a list of chapters in the app's shape, song keys still
// bundle ids.
func importChapters(in []chapter) ([]store.ImportChapter, error) {
	out := make([]store.ImportChapter, len(in))
	for i, c := range in {
		var marks json.RawMessage
		if len(c.Marks) > 0 {
			b, err := json.Marshal(c.Marks)
			if err != nil {
				return nil, err
			}
			marks = b
		}
		out[i] = store.ImportChapter{ID: c.ID, Start: c.Start, End: c.End, Title: c.Title, Song: c.Song, Version: c.Version, Item: c.Item, Marks: marks,
			Gain: c.Gain, Omit: c.Omit, Keep: c.Keep}
	}
	return out, nil
}
