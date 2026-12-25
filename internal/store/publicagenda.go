package store

import (
	"context"
	"database/sql"
	"strconv"
	"strings"
)

// The public agenda (DESIGN §7.0.3, migration 0054): this server's events
// that anyone may see without an account, on /uitagenda and its iCal and
// RSS feeds. Two ways onto it, one concept ("Openbaar": also for people
// without an account):
//
//   - a scene event the host band ticked Openbaar in Organiseren, while it is
//     shared with the scene (hub); its kind, region and text are shown;
//   - a gig marked Openbaar on the band's public page (band_page_gigs), while
//     that page is on and shows gigs; kind Optreden, the band page's region,
//     no text (the band page shows none either).
//
// Either way only bevestigd events, plus cancelled (geschrapt) ones so the
// page and feeds can say so; never a voorstel or optie. A band whose plan
// does not allow public pages has none. Never the address, the planner
// place or note, participants, songs or counts: PublicEvent has no field
// for them.

const keyPublicAgenda = "public_agenda"

// PublicAgendaOff: the admin switched the public agenda off for the server.
func (s *Store) PublicAgendaOff(ctx context.Context) bool {
	return s.Setting(ctx, keyPublicAgenda) == "off"
}

// SetPublicAgenda switches the public agenda on or off (audit log "public_agenda").
func (s *Store) SetPublicAgenda(ctx context.Context, a Actor, on bool) error {
	v := map[bool]string{true: "on", false: "off"}[on]
	return s.tx(ctx, func(tx *sql.Tx) error {
		if err := s.setSetting(ctx, tx, keyPublicAgenda, v); err != nil {
			return err
		}
		return s.logTx(ctx, tx, a, "public_agenda", v, "")
	})
}

// PublicEvent is an event on the public agenda: everything it may show.
type PublicEvent struct {
	ID        int64
	BandName  string
	Slug      string // the band's public page, when it is on ("" = no link)
	Day       string // YYYY-MM-DD
	Part      string // middag | avond
	Start     string // HH:MM or ""
	Kind      string // gig | jam | open
	Region    string // a region id from the one list, or an older free text
	Blurb     string // the scene text (only for a scene event marked Openbaar)
	Cancelled bool
	Scene     bool  // marked Openbaar on the scene: it has an event page to sign up on
	Rev       int64 // the planner event's revision: SEQUENCE in iCal
	Updated   int64 // unix seconds: the planner event's or the scene side's last change
	// Bands: a shared evening of two bands (doublebill.go) in playing order,
	// each with its page when on; BandName then reads "A + B". A guest band
	// that did not allow its name is "gast" without a page.
	Bands []PublicBand
}

// publicEventSelect is the one projection of a planner event onto what may be
// shown outside the band: on the public agenda, and on a gig card in a plein
// (pleinen.go). A night hosted by a person (no band, migration 0155) shows the
// host's name where a band's would be; it has no band page, so no link. Only bevestigd events, plus geschrapt ones so a page, feed or
// card can say "gaat niet door"; never a voorstel or optie. The columns hold
// no address, planner place or note, participants, songs or counts.
const publicEventSelect = `SELECT e.id, coalesce(w.name, e.host_name), CASE WHEN bp.public_on = 1 THEN coalesce(bp.public_slug, '') ELSE '' END,
		e.day, e.part, coalesce(e.start, ''), e.state, e.rev, e.updated_at, coalesce(se.updated_at, 0),
		coalesce(se.public, 0) = 1 AND se.visibility = 'hub', coalesce(se.hub_kind, ''), coalesce(se.region, ''), coalesce(se.blurb, ''),
		coalesce(bp.region, '')
		FROM events e LEFT JOIN workspaces w ON w.id = e.workspace_id
		LEFT JOIN plans p ON p.key = CASE WHEN e.workspace_id IS NULL THEN 'basis' ELSE w.plan END
		LEFT JOIN social_events se ON se.event_id = e.id
		LEFT JOIN band_pages bp ON bp.workspace_id = e.workspace_id
		LEFT JOIN band_page_gigs bg ON bg.event_id = e.id AND bg.workspace_id = e.workspace_id
		WHERE e.state IN ('bevestigd', 'geschrapt') AND (e.workspace_id IS NOT NULL OR e.owner_account IS NOT NULL) AND `

// publicEvents runs publicEventSelect narrowed by `where`, by date (at most 500).
func (s *Store) publicEvents(ctx context.Context, where string, args ...any) ([]PublicEvent, error) {
	rows, err := s.DB.QueryContext(ctx, publicEventSelect+where+`
		ORDER BY e.day, e.part = 'avond', coalesce(e.start, ''), e.id LIMIT 500`, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []PublicEvent{}
	for rows.Next() {
		var p PublicEvent
		var state, kind, region, blurb, pageRegion string
		var sceneAt int64
		var scene bool
		if err := rows.Scan(&p.ID, &p.BandName, &p.Slug, &p.Day, &p.Part, &p.Start, &state, &p.Rev, &p.Updated, &sceneAt,
			&scene, &kind, &region, &blurb, &pageRegion); err != nil {
			return nil, err
		}
		p.Cancelled = state == "geschrapt"
		if sceneAt/1000 > p.Updated {
			p.Updated = sceneAt / 1000
		}
		p.Scene = scene
		if scene {
			p.Kind, p.Region, p.Blurb = kind, region, blurb
		} else {
			p.Kind, p.Region = "gig", pageRegion // from the band page: no scene text
		}
		if p.Region == "" {
			p.Region = pageRegion
		}
		out = append(out, p)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	rows.Close()
	for i := range out {
		if bands := s.billPublic(ctx, s.DB, out[i].ID); len(bands) > 0 {
			out[i].Bands = bands
			names := make([]string, len(bands))
			for j, b := range bands {
				names[j] = b.Name
			}
			out[i].BandName = strings.Join(names, " + ")
		}
	}
	return out, nil
}

// notGuestGig: a guest band's gig of an open shared evening is listed once,
// under the host's item (one UID), never as an item of its own.
const notGuestGig = ` AND NOT EXISTS (SELECT 1 FROM double_bills s WHERE s.guest_event = e.id AND s.cancelled_at IS NULL AND s.guest_cancelled_at IS NULL)`

// openbaar: the one "Openbaar" rule over publicEventSelect's joins. A scene
// event its host ticked Openbaar, or a gig marked Openbaar on the band's
// public page while that page is on and shows gigs; never for a band whose
// plan has no public pages. A night hosted by a person (no band) follows the
// basis plan, as its stream does (docs/LIVE.md), and is listed only while
// that host is out of probation and not frozen: the same probation as a
// band's public stream (leader 22 Dec 2026, P0-37).
func (s *Store) openbaar() string {
	now := strconv.FormatInt(s.clock(), 10)
	return `coalesce(p.may_public, 1) = 1
		  AND ((se.public = 1 AND se.visibility = 'hub')
		    OR (e.kind = 'optreden' AND bg.public = 1 AND bp.public_on = 1 AND bp.show_gigs = 1))
		  AND (e.workspace_id IS NOT NULL OR EXISTS (SELECT 1 FROM accounts ha WHERE ha.id = e.owner_account
		    AND coalesce(ha.frozen_until, 0) <= ` + now + ` AND (ha.probation_off IS NOT NULL OR ha.admin_at IS NOT NULL
		    OR ha.created_at <= ` + now + ` - ` + strconv.Itoa(ProbationDays*86400) + `)))`
}

// PublicEvents lists the public events from day `from` on, by date (at most 500).
func (s *Store) PublicEvents(ctx context.Context, from string) ([]PublicEvent, error) {
	return s.publicEvents(ctx, `e.day >= ? AND `+s.openbaar()+notGuestGig, from)
}

// CardPublicEvents: "Waar speelt {naam}" on a musician's public card (M49)
// and what their mail followers hear of (M64): the public events from day
// from on of the bands the card links (bands, each with a public page) and
// the nights the musician hosts, by the same Openbaar rule as the agenda
// (at most 500).
func (s *Store) CardPublicEvents(ctx context.Context, acct int64, bands []int64, from string) ([]PublicEvent, error) {
	where := `e.day >= ? AND e.state = 'bevestigd' AND ` + s.openbaar() + notGuestGig + ` AND (e.owner_account = ?`
	args := []any{from, acct}
	for _, b := range bands {
		where += ` OR e.workspace_id = ?`
		args = append(args, b)
	}
	return s.publicEvents(ctx, where+`)`, args...)
}

// PromoGig: band ws's gig ev as a plein may show it (a promo card), by the
// same rule and with the same fields as the public agenda: Openbaar (band
// leader's decision of 20 Dec 2026), bevestigd or geschrapt (Cancelled), the
// band's region, never the planner place. ErrNotFound for anything else: a
// gig that is not Openbaar (or no longer), a voorstel, an optie, a
// rehearsal, a gig of another band or a deleted one. Posting additionally
// wants it not Cancelled.
func (s *Store) PromoGig(ctx context.Context, ws, ev int64) (PublicEvent, error) {
	evs, err := s.publicEvents(ctx, `e.id = ? AND e.workspace_id = ? AND e.kind = 'optreden' AND `+s.openbaar(), ev, ws)
	if err != nil {
		return PublicEvent{}, err
	}
	if len(evs) == 0 {
		return PublicEvent{}, ErrNotFound
	}
	return evs[0], nil
}

// PublicPageGig: is event ev a gig marked Openbaar on band ws's public page
// (and is that page on, showing gigs)? Then it is on the public agenda too.
func (s *Store) PublicPageGig(ctx context.Context, ws, ev int64) bool {
	var ok bool
	s.DB.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM band_page_gigs bg JOIN band_pages bp ON bp.workspace_id = bg.workspace_id
		JOIN events e ON e.id = bg.event_id WHERE bg.event_id = ? AND bg.workspace_id = ? AND bg.public = 1 AND bp.public_on = 1 AND bp.show_gigs = 1 AND e.kind = 'optreden')`, ev, ws).Scan(&ok)
	return ok
}

// PromoGigOption is one of the band's bevestigde gigs to come, for the card
// picker in a plein: only an Openbaar one can be posted (PromoGig).
type PromoGigOption struct {
	ID       int64  `json:"id"`
	Day      string `json:"day"`
	Part     string `json:"part"`
	Start    string `json:"start,omitempty"`
	Openbaar bool   `json:"openbaar"`
}

// PromoGigOptions lists band ws's bevestigde gigs from day `from` on, each
// saying whether it is Openbaar (at most 200).
func (s *Store) PromoGigOptions(ctx context.Context, ws int64, from string) ([]PromoGigOption, error) {
	rows, err := s.DB.QueryContext(ctx, `SELECT e.id, e.day, e.part, coalesce(e.start, ''), `+s.openbaar()+`
		FROM events e JOIN workspaces w ON w.id = e.workspace_id
		LEFT JOIN plans p ON p.key = w.plan
		LEFT JOIN social_events se ON se.event_id = e.id
		LEFT JOIN band_pages bp ON bp.workspace_id = e.workspace_id
		LEFT JOIN band_page_gigs bg ON bg.event_id = e.id AND bg.workspace_id = e.workspace_id
		WHERE e.workspace_id = ? AND e.kind = 'optreden' AND e.state = 'bevestigd' AND e.day >= ?
		ORDER BY e.day, e.part = 'avond', coalesce(e.start, ''), e.id LIMIT 200`, ws, from)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []PromoGigOption{}
	for rows.Next() {
		var g PromoGigOption
		var pub sql.NullBool
		if err := rows.Scan(&g.ID, &g.Day, &g.Part, &g.Start, &pub); err != nil {
			return nil, err
		}
		g.Openbaar = pub.Bool
		out = append(out, g)
	}
	return out, rows.Err()
}
