package store

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
)

// The Muzikantkaart (DESIGN §6.6): one per account,
// off by default. Shown only to signed-in musicians. It shows initials of the
// chosen name, or, when the person ticks "Foto tonen", the member picture of
// the first band shown on the card (never an account-level picture), and
// names only the bands the person ticked; nothing else links it to their
// band profiles.

// MusicianCard is the person's own card (the editor).
type MusicianCard struct {
	ID           int64    `json:"id,omitempty"`
	On           bool     `json:"on"`
	Name         string   `json:"name"`
	Instruments  []string `json:"instruments"`
	Region       string   `json:"region"`
	Genres       []string `json:"genres"`
	Availability string   `json:"availability"`
	About        string   `json:"about"`
	Bands        []int64  `json:"bands"` // ticked bands (workspace ids)
	Photo        bool     `json:"photo"` // "Foto tonen": the picture of the first band shown
	// Levels: an optional level per instrument on the card, in words
	// (LevelSteps), never a number (U65).
	Levels map[string]Level `json:"levels"`
	// Sample: "Zo klinkt het", one live release of a band shown on the card
	// (0: none). The server checks it against SampleReleases.
	Sample int64 `json:"sample"`
	// SampleRec: "Zo klinkt het" from the person's own recordings instead
	// (direct upload or detached private recording). Only one sample is set.
	SampleRec int64 `json:"sample_rec"`
	SampleOwn int64 `json:"sample_own"`
}

// Level is how far someone is on one instrument: a step in words and a
// short line of their own ("tweede stem").
type Level struct {
	Step string `json:"step"`
	Line string `json:"line,omitempty"`
}

// LevelSteps are the four steps, lowest first. The words live in the app.
var LevelSteps = []string{"leert", "speelt", "podium", "ervaren"}

// LevelLineMax is the most characters of a level's own line.
const LevelLineMax = 60

// CardBand is a band shown on a card.
type CardBand struct {
	ID   int64  `json:"id"`
	Name string `json:"name"`
}

// PublicCard is a card as others see it.
type PublicCard struct {
	ID           int64      `json:"id"`
	Name         string     `json:"name"`
	Instruments  []string   `json:"instruments"`
	Region       string     `json:"region,omitempty"`
	RegionName   string     `json:"region_name,omitempty"` // filled by the server (regions.go)
	Genres       []string   `json:"genres"`
	Availability string     `json:"availability,omitempty"`
	About        string     `json:"about,omitempty"`
	Bands        []CardBand `json:"bands"`
	Mine         bool       `json:"mine,omitempty"`
	PlayedWith   bool       `json:"played_with,omitempty"` // "Speelde al met je" (server, samen.go)
	Followed     bool       `json:"followed,omitempty"`    // the viewer follows this card (server, following.go)
	// Photo: the card-scoped picture URL (server, bandpage.go), when the
	// person ticked "Foto tonen" and has a picture there. Empty: initials.
	Photo     string           `json:"photo,omitempty"`
	PhotoV    int64            `json:"-"` // its version (0: none)
	Acct      int64            `json:"-"` // for the server's block check; never sent
	Levels    map[string]Level `json:"levels,omitempty"`
	Sample    int64            `json:"-"` // the chosen release; the server checks it per viewer
	SampleRec int64            `json:"-"` // or a direct upload
	SampleOwn int64            `json:"-"` // or a detached private recording
	// Free: the days the holder marked free for dep work and that are still
	// free (Vrij voor invalwerk, invallerfree.go); filled by the server only
	// for a viewer who may ask, or the holder.
	Free []string `json:"free,omitempty"`
}

func emptyCard() MusicianCard {
	return MusicianCard{Instruments: []string{}, Genres: []string{}, Bands: []int64{}, Levels: map[string]Level{}}
}

// Card returns the account's card (empty and off when none saved).
func (s *Store) Card(ctx context.Context, acct int64) (MusicianCard, error) {
	c := emptyCard()
	var inst, genres, bands, levels string
	var sample, sampleRec, sampleOwn sql.NullInt64
	err := s.DB.QueryRowContext(ctx, `SELECT id, shown, name, instruments_json, region, genres_json, availability, about, bands_json, show_photo, levels_json, sample_release, sample_recording, sample_own FROM musician_cards WHERE account_id = ?`, acct).
		Scan(&c.ID, &c.On, &c.Name, &inst, &c.Region, &genres, &c.Availability, &c.About, &bands, &c.Photo, &levels, &sample, &sampleRec, &sampleOwn)
	if errors.Is(err, sql.ErrNoRows) {
		return c, nil
	}
	if err != nil {
		return c, err
	}
	json.Unmarshal([]byte(inst), &c.Instruments)
	json.Unmarshal([]byte(genres), &c.Genres)
	json.Unmarshal([]byte(bands), &c.Bands)
	json.Unmarshal([]byte(levels), &c.Levels)
	if c.Levels == nil {
		c.Levels = map[string]Level{}
	}
	c.Sample, c.SampleRec, c.SampleOwn = sample.Int64, sampleRec.Int64, sampleOwn.Int64
	return c, nil
}

// SaveCard stores the account's card (validated by the caller). Ticked bands
// that the account is not an active member of are dropped.
func (s *Store) SaveCard(ctx context.Context, acct int64, c MusicianCard) (MusicianCard, error) {
	mine := map[int64]bool{}
	if bs, err := s.Bands(ctx, acct); err == nil {
		for _, b := range bs {
			mine[b.ID] = true
		}
	}
	keep := []int64{}
	for _, b := range c.Bands {
		if mine[b] {
			keep = append(keep, b)
		}
	}
	inst, _ := json.Marshal(c.Instruments)
	genres, _ := json.Marshal(c.Genres)
	bands, _ := json.Marshal(keep)
	if c.Levels == nil {
		c.Levels = map[string]Level{}
	}
	levels, _ := json.Marshal(c.Levels)
	_, err := s.DB.ExecContext(ctx, `INSERT INTO musician_cards(account_id, shown, name, instruments_json, region, genres_json, availability, about, bands_json, show_photo, levels_json, sample_release, sample_recording, sample_own, updated_at)
		VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
		ON CONFLICT(account_id) DO UPDATE SET shown = excluded.shown, name = excluded.name, instruments_json = excluded.instruments_json, region = excluded.region,
			genres_json = excluded.genres_json, availability = excluded.availability, about = excluded.about, bands_json = excluded.bands_json, show_photo = excluded.show_photo,
			levels_json = excluded.levels_json, sample_release = excluded.sample_release, sample_recording = excluded.sample_recording, sample_own = excluded.sample_own, updated_at = excluded.updated_at`,
		acct, c.On, c.Name, string(inst), c.Region, string(genres), c.Availability, c.About, string(bands), c.Photo, string(levels), nullable(c.Sample), nullable(c.SampleRec), nullable(c.SampleOwn), nowMS())
	if err != nil {
		return c, err
	}
	return s.Card(ctx, acct)
}

// Cards lists the cards that are on, for viewer account acct (theirs marked
// mine). A ticked band is named only while the person plays in it (lid or
// invaller; not as aanhang or oud-lid).
func (s *Store) Cards(ctx context.Context, acct int64) ([]PublicCard, error) {
	rows, err := s.DB.QueryContext(ctx, `SELECT account_id FROM musician_cards WHERE shown = 1 ORDER BY name COLLATE NOCASE, id LIMIT 500`)
	if err != nil {
		return nil, err
	}
	var accts []int64
	for rows.Next() {
		var a int64
		rows.Scan(&a)
		accts = append(accts, a)
	}
	rows.Close()
	out := []PublicCard{}
	for _, a := range accts {
		c, err := s.Card(ctx, a)
		if err != nil || !c.On || a != acct && s.InMemoriam(ctx, a) { // nobody asks someone in memoriam
			continue
		}
		out = append(out, s.publicCard(ctx, a, c, a == acct))
	}
	return out, nil
}

func (s *Store) publicCard(ctx context.Context, acct int64, c MusicianCard, mine bool) PublicCard {
	p := PublicCard{ID: c.ID, Name: c.Name, Instruments: c.Instruments, Region: c.Region, Genres: c.Genres, Availability: c.Availability, About: c.About, Bands: []CardBand{}, Mine: mine, Acct: acct,
		Levels: c.Levels, Sample: c.Sample, SampleRec: c.SampleRec, SampleOwn: c.SampleOwn}
	p.PhotoV = s.CardPhotoVersion(ctx, acct)
	if len(c.Bands) > 0 {
		bs, _ := s.Bands(ctx, acct)
		ticked := map[int64]bool{}
		for _, b := range c.Bands {
			ticked[b] = true
		}
		for _, b := range bs {
			if ticked[b.ID] && Full(b.Tier) {
				p.Bands = append(p.Bands, CardBand{ID: b.ID, Name: b.Name})
			}
		}
	}
	return p
}

// CardPhoto: the picture of card id (it must be on, with "Foto tonen"):
// the member avatar of the first band shown on it. The account behind it is
// returned for the caller's block check. ErrNotFound when there is none.
func (s *Store) CardPhoto(ctx context.Context, id int64) (acct int64, mime string, b []byte, version int64, err error) {
	if acct, err = s.CardAccount(ctx, id); err != nil {
		return
	}
	ws, member := s.cardPhotoMember(ctx, acct)
	if member == 0 {
		return acct, "", nil, 0, ErrNotFound
	}
	mime, b, version, err = s.Avatar(ctx, ws, member)
	return
}

// CardPhotoVersion: the version of the picture of account acct's card (0: none, or off).
func (s *Store) CardPhotoVersion(ctx context.Context, acct int64) int64 {
	ws, member := s.cardPhotoMember(ctx, acct)
	if member == 0 {
		return 0
	}
	return s.AvatarVersion(ctx, ws, member)
}

// cardPhotoMember: the band and member whose picture the card shows (the
// first band shown on it), or 0 when the photo is off or no band is shown.
func (s *Store) cardPhotoMember(ctx context.Context, acct int64) (ws, member int64) {
	c, err := s.Card(ctx, acct)
	if err != nil || !c.On || !c.Photo || len(c.Bands) == 0 {
		return 0, 0
	}
	ticked := map[int64]bool{}
	for _, b := range c.Bands {
		ticked[b] = true
	}
	bs, _ := s.Bands(ctx, acct)
	for _, b := range bs {
		if ticked[b.ID] && Full(b.Tier) {
			return b.ID, b.Member // the same order as the bands on the card
		}
	}
	return 0, 0
}

// CardAccount: the account behind a Muzikantkaart that is on (for Melden);
// ErrNotFound when it is off or gone.
func (s *Store) CardAccount(ctx context.Context, id int64) (int64, error) {
	var a int64
	err := s.DB.QueryRowContext(ctx, `SELECT account_id FROM musician_cards WHERE id = ? AND shown = 1`, id).Scan(&a)
	if errors.Is(err, sql.ErrNoRows) {
		return 0, ErrNotFound
	}
	return a, err
}

// CardOf: card id as viewer acct sees it on the musician's page (U65): the
// same card as in the list (it must be on; nobody asks someone in
// memoriam). ErrNotFound otherwise.
func (s *Store) CardOf(ctx context.Context, viewer, id int64) (PublicCard, error) {
	a, err := s.CardAccount(ctx, id)
	if err != nil {
		return PublicCard{}, err
	}
	c, err := s.Card(ctx, a)
	if err != nil {
		return PublicCard{}, err
	}
	if !c.On || a != viewer && s.InMemoriam(ctx, a) {
		return PublicCard{}, ErrNotFound
	}
	return s.publicCard(ctx, a, c, a == viewer), nil
}

// CardHat: the member a request to card holder acct goes to (a contact
// request from their page): the profile they chose for the invallerlijst,
// else their first lid or invaller profile, else their home membership.
// What the sender sees is the card's name (contact_requests.to_label).
func (s *Store) CardHat(ctx context.Context, acct int64) (Member, bool) {
	return s.invalHat(ctx, acct, s.optinMember(ctx, acct))
}

// CardBandIDs: the bands shown on card holder acct's card now.
func (s *Store) CardBandIDs(ctx context.Context, acct int64) []int64 {
	c, err := s.Card(ctx, acct)
	if err != nil || !c.On {
		return nil
	}
	p := s.publicCard(ctx, acct, c, false)
	out := []int64{}
	for _, b := range p.Bands {
		out = append(out, b.ID)
	}
	return out
}
