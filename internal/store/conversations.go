package store

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"slices"
	"strconv"
	"strings"
)

// Conversations (DESIGN §10): the one model behind every discussion. A
// conversation is a channel or a thread (a subject, or a proposal to add or
// drop a song), with an optional anchor (song + section, setlist, rehearsal
// agenda item, recording, or an item shared into a space) and an audience
// (scope band, private or space). Messages carry replies, reactions, cards
// (live references) and an optional position inside the anchor.
//
// Who may read a conversation is decided in exactly one place: CanSeeConversation.
// Every read and write in this file goes through Conv / convs, which apply it.

// Scopes: who a conversation is for (CanSeeConversation decides).
const (
	ScopeBand     = "band"     // lid + invaller
	ScopeInternal = "internal" // lid only
	ScopeAanhang  = "aanhang"  // lid + invaller + aanhang
	ScopePrivate  = "private"  // the people listed
	ScopeSpace    = "space"    // lid + invaller of every band in the space
	// ScopePlein: a plein's conversation (pleinen.go). Stored as scope space
	// in the plein's own space (no band is in it); read as "plein".
	ScopePlein = "plein"
	// ScopeKanaal: a post on a band's channel and its replies (posts.go),
	// for whoever the post's audience admits, in any band.
	ScopeKanaal = "kanaal"
)

// Member tiers (members.tier, migration 0025; tiers.go). MemberTier is the
// one place that looks a member's tier up.
const (
	TierLid      = "lid"      // full member
	TierInvaller = "invaller" // fill-in: everything but "Alleen leden" talk and band management
	TierAanhang  = "aanhang"  // groupies, partners, crew: never lyrics (AGENTS rule 1)
	TierWacht    = "wacht"    // joined, waiting for a second lid's OK: sees nothing of the band
)

// Full: lid or invaller, the tiers that see band material (songs, setlists,
// rehearsals, practice, every recording the band sees).
func Full(tier string) bool { return tier == TierLid || tier == TierInvaller }

// DefaultChannels: every band starts with these (title, scope).
var DefaultChannels = [][2]string{{"Algemeen", ScopeBand}, {"Kroeg", ScopeBand}, {"Aanhang", ScopeAanhang}}

// MemberTier returns m's tier in their band ("" for a member that is gone).
func (s *Store) MemberTier(ctx context.Context, m Member) (string, error) {
	if m.Tier != "" {
		return m.Tier, nil
	}
	return s.TierOf(ctx, m.ID)
}

// TierOf is MemberTier by member id.
func (s *Store) TierOf(ctx context.Context, member int64) (string, error) {
	var t string
	err := s.DB.QueryRowContext(ctx, `SELECT tier FROM members WHERE id = ? AND removed_at IS NULL`, member).Scan(&t)
	if errors.Is(err, sql.ErrNoRows) {
		return "", nil
	}
	return t, err
}

// TierSees: which tiers a scope admits (private and space add their own checks).
func TierSees(scope, tier string) bool {
	switch scope {
	case ScopeInternal:
		return tier == TierLid
	case ScopeAanhang:
		return tier == TierLid || tier == TierInvaller || tier == TierAanhang
	case ScopeBand, ScopeSpace:
		return tier == TierLid || tier == TierInvaller
	case ScopePrivate:
		return Full(tier) || tier == TierAanhang // explicitly added people (never someone still waiting)
	case ScopePlein:
		return Full(tier) || tier == TierAanhang || tier == TierHome // and then only with the Muzikantkaart on (CanSeeConversation, PleinReader); thuis: the person, like aanhang
	case ScopeKanaal:
		return Full(tier) || tier == TierAanhang || tier == TierOudLid || tier == TierHome // and then the post's audience (posts.go)
	case ScopeDirect:
		return Full(tier) || tier == TierAanhang || tier == TierOudLid // the person's own, in any band they are in (not while waiting; a former member keeps it: store/home.go)
	}
	return false
}

// bandScope: the scopes that live inside one band.
func bandScope(scope string) bool {
	return scope == ScopeBand || scope == ScopeInternal || scope == ScopeAanhang || scope == ScopePrivate
}

// Kinds: a channel, a conversation on a subject, or a proposal to add or drop a song.
const (
	KindChannel = "channel"
	KindTopic   = "topic"
	KindAdd     = "add"
	KindDrop    = "drop"
	KindPost    = "post" // a post on a band's channel (scope kanaal)
)

// Vote choices on a proposal.
var Choices = []string{"ja", "nee", "neutraal"}

// Proposal results (computed from the votes, never applied by themselves).
const (
	ResultOpen     = "open"
	ResultAccepted = "aangenomen"
	ResultRejected = "verworpen"
)

// Reactions are native Unicode emoji (members pick any from the app's
// picker). The first version stored a fixed set of words drawn as line icons;
// those rows are read as their emoji (LegacyReactions), so no data moves.
var LegacyReactions = map[string]string{"duim": "👍", "hart": "❤️", "lach": "😂", "noot": "🎵", "vraag": "❓", "check": "✅"}

// ValidReaction: one emoji (a sequence with ZWJ, variation selectors, skin
// tones, keycaps or flags), nothing else. No letters, so it can never carry text.
func ValidReaction(k string) bool {
	if k == "" || len(k) > 40 {
		return false
	}
	pict, keycap := false, strings.ContainsRune(k, 0x20E3)
	for _, r := range k {
		switch {
		case r == 0x200D || r == 0xFE0F || r == 0xFE0E || r == 0x20E3 || (r >= 0xE0020 && r <= 0xE007F):
		case r >= 0x1F000 && r <= 0x1FAFF, r >= 0x2190 && r <= 0x2BFF, r >= 0x3030 && r <= 0x303D, r == 0x3297 || r == 0x3299,
			r == 0xA9 || r == 0xAE || r == 0x203C || r == 0x2049 || r == 0x2122 || r == 0x2139:
			pict = true
		case keycap && (r == '#' || r == '*' || (r >= '0' && r <= '9')):
			pict = true
		default:
			return false
		}
	}
	return pict
}

type ThreadVote struct {
	Member int64  `json:"member"`
	Name   string `json:"name"`
	Choice string `json:"choice"`
	// By: who gave this vote for the member through the group link (G22):
	// a lid (ByName their first name), -1 someone who did not say, 0 their own.
	By     int64  `json:"by,omitempty"`
	ByName string `json:"by_name,omitempty"`
}

// Voter is a lid who may still vote on an open proposal.
type Voter struct {
	Member int64  `json:"member"`
	Name   string `json:"name"`
}

// Conv is a conversation as one member sees it.
type Conv struct {
	Decision      *Decision `json:"decision,omitempty"`
	ID            int64     `json:"id"`
	Scope         string    `json:"scope"`
	Space         int64     `json:"space,omitempty"`
	SpaceName     string    `json:"space_name,omitempty"`
	Kind          string    `json:"kind"`
	Title         string    `json:"title"`
	Song          int64     `json:"song,omitempty"`
	SongTitle     string    `json:"song_title,omitempty"`
	SongStatus    string    `json:"song_status,omitempty"`
	SongArchived  bool      `json:"song_archived,omitempty"`
	Version       int64     `json:"version,omitempty"`      // the song version it is about (migration 0049)
	VersionName   string    `json:"version_name,omitempty"` // its name
	VersionGone   bool      `json:"version_gone,omitempty"` // that version was deleted: Version is 0, the name stays (W69)
	Section       string    `json:"section,omitempty"`
	Setlist       int64     `json:"setlist,omitempty"`
	SetlistName   string    `json:"setlist_name,omitempty"`
	Event         int64     `json:"event,omitempty"`
	EventDay      string    `json:"event_day,omitempty"`
	EventKind     string    `json:"event_kind,omitempty"`
	Item          string    `json:"item,omitempty"`
	Recording     int64     `json:"recording,omitempty"`
	RecordingName string    `json:"recording_name,omitempty"`
	SpaceItem     int64     `json:"space_item,omitempty"`
	Artist        string    `json:"artist,omitempty"`
	Link          string    `json:"link,omitempty"`
	CreatedBy     int64     `json:"created_by"`
	Creator       string    `json:"creator"`
	CreatedAt     int64     `json:"created_at"` // unix ms
	LastAt        int64     `json:"last_at"`    // unix ms
	LastBy        string    `json:"last_by,omitempty"`
	LastBody      string    `json:"last_body,omitempty"`
	LastAttach    string    `json:"last_attach,omitempty"` // the last message carries a photo, video, voice message or file (its first)
	LastMember    int64     `json:"last_member,omitempty"` // who wrote the last message (for a face); 0 for a label or a blocked person
	Messages      int       `json:"messages"`
	Unread        int       `json:"unread"` // messages by others I have not read (1 for a new thread without any)
	Archived      int64     `json:"archived_at,omitempty"`
	People        []int64   `json:"people,omitempty"` // scope private: who is in it
	// Muted: the viewer muted it (announce.go): no ordinary notices, not in
	// the rail dot or Vandaag. Announce: set by the server for who may post
	// a Mededeling here: when the next may go (unix ms; 0 = now).
	Muted    bool   `json:"muted,omitempty"`
	Quiet    bool   `json:"quiet,omitempty"` // muted with "Ook vermeldingen stil": mentions and replies stopped too
	Announce *int64 `json:"announce,omitempty"`
	// Proposals only.
	ClosedAt int64        `json:"closed_at,omitempty"`
	Closer   string       `json:"closer,omitempty"`
	Outcome  string       `json:"outcome,omitempty"` // applied | closed
	Votes    []ThreadVote `json:"votes,omitempty"`
	Members  int          `json:"members,omitempty"` // who can vote
	Waiting  []Voter      `json:"waiting,omitempty"` // an open proposal: the lids who have not voted yet
	Result   string       `json:"result,omitempty"`  // open | aangenomen | verworpen
	// Pleinen only (pleinen.go): the plein; Space, Messages and Unread stay 0.
	Plein int64 `json:"plein,omitempty"`
	// 1-on-1s only (scope direct, gesprekken.go), as the viewer sees them:
	// their own hat (the member they speak as), the other's "Naam · Band"
	// (also the Title), the other's hat (to block or report), the space
	// opened later with "Met onze bands verder", and whether the other
	// deleted their account (then it is read-only).
	Self        int64  `json:"self,omitempty"`
	Other       string `json:"other,omitempty"`
	OtherMember int64  `json:"other_member,omitempty"`
	BandSpace   int64  `json:"band_space,omitempty"`
	Gone        bool   `json:"gone,omitempty"`
	// Posts only (scope kanaal, posts.go): who it is for, who may reply and
	// the release it announces.
	PostAudience string `json:"post_audience,omitempty"`
	Replies      string `json:"replies,omitempty"`
	Release      int64  `json:"release,omitempty"`

	dA, dB, dSpace int64 // a 1-on-1: its two accounts and its own space

	ws         int64  // the band of a band or private conversation
	plSpace    int64  // a plein's own space
	plAudience string // muzikanten | iedereen
	plState    string
}

// PleinSpace is the plein's own space (0 for any other conversation).
func (c Conv) PleinSpace() int64 { return c.plSpace }

// Thread is the old name of a conversation, kept for the Overleg code.
type Thread = Conv

// Band is the band of a band or private conversation (0 in a space).
func (c Conv) Band() int64 { return c.ws }

// ProposalResult is the standing of a song proposal (add or drop). Silence
// counts nothing (band leader's decision, 23 Dec 2026, as for dates): only the
// votes given decide it, so a member who never votes does not block it.
// aangenomen when more said ja than nee, verworpen when more said nee; a tie
// (or only maakt niet uit) stays open while someone may still vote and is
// verworpen once everyone did. The standing is not final: voting stays open
// until someone carries the proposal out or closes it.
func ProposalResult(ja, nee, neutraal, members int) string {
	switch {
	case ja > nee:
		return ResultAccepted
	case nee > ja:
		return ResultRejected
	case ja+nee+neutraal >= members:
		return ResultRejected
	}
	return ResultOpen
}

// agreementResult keeps the stricter rule for the band's agreements
// (Bandafspraken), which are adopted for good the moment they carry:
// aangenomen once ja beats nee even if everyone who has not voted yet says
// nee; verworpen once ja can no longer beat nee.
func agreementResult(ja, nee, members int) string {
	left := max(0, members-ja-nee)
	switch {
	case ja > nee+left:
		return ResultAccepted
	case ja+left <= nee:
		return ResultRejected
	}
	return ResultOpen
}

func proposalVoters(ctx context.Context, ws int64, db interface {
	QueryRowContext(context.Context, string, ...any) *sql.Row
}) (int, error) {
	var n int
	err := db.QueryRowContext(ctx, `SELECT count(*) FROM members WHERE workspace_id = ? AND removed_at IS NULL AND tier = 'lid'`, ws).Scan(&n)
	return n, err
}

// ---------- the one visibility check ----------

// RecordingVisible reports whether member m may see recording rec: a recording
// of m's band, not a condensed child, and visible under the recordings rule
// (CanSee: private rounds and helpers). Everything that reveals a recording
// outside its own endpoints (cards, conversations anchored to it, sharing it
// into a space) asks this.
func (s *Store) RecordingVisible(ctx context.Context, rec int64, m Member) (bool, error) {
	r, err := s.Recording(ctx, m.Workspace.ID, rec)
	if errors.Is(err, ErrNotFound) {
		return false, nil
	}
	if err != nil || r.Parent != 0 { // a condensed child is never shown on its own
		return false, err
	}
	return s.CanSee(ctx, m.Workspace.ID, r, m.ID) // private rounds, helpers (recordings.go)
}

// InSpace reports whether band ws is in space id.
func (s *Store) InSpace(ctx context.Context, ws, space int64) (bool, error) {
	var ok bool
	err := s.DB.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM space_bands WHERE space_id = ? AND workspace_id = ?)`, space, ws).Scan(&ok)
	return ok, err
}

// CanSeeConversation is the audience rule, the only one. The member's tier
// must be admitted by the scope; then: band, internal, aanhang — m is in the
// band (and, with a recording anchor, may see the recording); private — m is
// one of its people; space — m's band is in the space.
func (s *Store) CanSeeConversation(ctx context.Context, c *Conv, m Member) (bool, error) {
	if c.Scope == ScopeDirect {
		// Only the two people, from any band or none; never a bandmate.
		// One who blocked the other no longer sees it (gesprekken.go).
		// Not someone only waiting to get into a band (the server lets a
		// person without a band in only for their own Gesprek).
		acct, tier := s.accountOf(ctx, m), m.Tier
		if tier == "" && m.ID != 0 {
			tier, _ = s.TierOf(ctx, m.ID)
		}
		if acct == 0 || acct != c.dA && acct != c.dB || tier == TierWacht {
			return false, nil
		}
		return !s.BlockedBy(ctx, acct, c.DirectOther(acct)), nil
	}
	tier, err := s.MemberTier(ctx, m)
	if err != nil {
		return false, err
	}
	// The author of a guest proposal (an invaller or coach, S66) follows
	// their own in the members' internal scope; no other invaller sees it.
	own := c.Scope == ScopeInternal && tier == TierInvaller && c.Decision != nil && c.Decision.Guest && c.CreatedBy == m.ID && m.ID != 0
	if !own && !TierSees(c.Scope, tier) {
		return false, nil
	}
	// Aanhang never sees a conversation about band material, not even a
	// private one they were added to: an anchor can carry a song's sections.
	if !Full(tier) && (c.Song != 0 || c.Setlist != 0 || c.Event != 0 || c.Recording != 0 || c.Item != "" || c.SpaceItem != 0) {
		return false, nil
	}
	switch c.Scope {
	case ScopeBand, ScopeInternal, ScopeAanhang:
		if c.ws != m.Workspace.ID {
			return false, nil
		}
		if c.Recording != 0 {
			return s.RecordingVisible(ctx, c.Recording, m)
		}
		return true, nil
	case ScopePrivate:
		if c.ws != m.Workspace.ID {
			return false, nil
		}
		return slices.Contains(c.People, m.ID), nil
	case ScopeSpace:
		return s.InSpace(ctx, m.Workspace.ID, c.Space)
	case ScopeKanaal:
		return s.postVisible(ctx, c, m), nil
	case ScopePlein:
		// Open pleinen only, for musicians only (PleinReader).
		return (c.plState == PleinOpen || c.plState == PleinClosed) && s.PleinReader(ctx, m, tier), nil
	}
	return false, nil
}

// ---------- listing ----------

// ConvFilter selects conversations. Space > 0: that space's; otherwise the
// band's own (band and private scope), optionally by anchor.
type ConvFilter struct {
	Song, Setlist, Event, Recording, Space, Plein int64
	ID                                            int64
	Kind                                          string
}

// convs lists the conversations m may read, newest activity first.
func (s *Store) convs(ctx context.Context, m Member, f ConvFilter) ([]Conv, error) {
	ws := m.Workspace.ID
	if m.Account == 0 {
		s.DB.QueryRowContext(ctx, `SELECT coalesce(account_id, 0) FROM members WHERE id = ?`, m.ID).Scan(&m.Account)
	}
	where, args := []string{}, []any{m.ID, ws, m.Account}
	if f.Space > 0 {
		where = append(where, `c.space_id = ?`)
		args = append(args, f.Space)
	} else if f.Plein > 0 {
		where = append(where, `pl.id = ?`)
		args = append(args, f.Plein)
	} else if f.ID > 0 {
		where = append(where, `c.id = ?`)
		args = append(args, f.ID)
	} else {
		where = append(where, `c.workspace_id = ?2`)
		if f.Kind != KindPost {
			where = append(where, `c.scope != 'kanaal'`) // a band's posts live on its channel, not in Overleg
		}
	}
	for _, a := range []struct {
		col string
		v   int64
	}{{"song_id", f.Song}, {"setlist_id", f.Setlist}, {"event_id", f.Event}, {"recording_id", f.Recording}} {
		if a.v > 0 {
			where = append(where, `c.`+a.col+` = ?`)
			args = append(args, a.v)
		}
	}
	if f.Kind != "" {
		where = append(where, `c.kind = ?`)
		args = append(args, f.Kind)
	}
	// Prefilter (a superset; CanSeeConversation decides): my band's, or a space my band is in.
	// A Gesprek or a plein is the person's: read by account, mine by account.
	person := `(dp.space_id IS NOT NULL OR pl.id IS NOT NULL OR (c.scope='kanaal' AND c.workspace_id IS NULL))`
	seen := `CASE WHEN ` + person + ` THEN coalesce(ar.seen_at, 0) ELSE coalesce(r.seen_at, (SELECT created_at * 1000 FROM members WHERE id = ?1)) END`
	others := `CASE WHEN ` + person + ` THEN coalesce(x.author_account, 0) != ?3 ELSE coalesce(x.author_id, 0) != ?1 END`
	rows, err := s.DB.QueryContext(ctx, `SELECT c.id, c.scope, coalesce(c.workspace_id, 0), coalesce(c.space_id, 0), coalesce(sp.name, ''), c.kind, c.title,
		coalesce(c.song_id, 0), coalesce(sg.title, ''), coalesce(sg.status, ''), sg.archived_at IS NOT NULL,
		coalesce((SELECT v.id FROM songs v WHERE v.id = c.version_id AND v.deleted_at IS NULL), 0), coalesce((SELECT v.version_name FROM songs v WHERE v.id = c.version_id), ''),
		coalesce((SELECT v.deleted_at IS NOT NULL FROM songs v WHERE v.id = c.version_id), 0),
		c.section, coalesce(c.setlist_id, 0), coalesce(sl.name, ''), coalesce(c.event_id, 0), coalesce(e.day, ''), coalesce(e.kind, ''), c.item,
		coalesce(c.recording_id, 0), coalesce(`+takeNameSQL("rc")+`, ''), coalesce(c.space_item_id, 0), c.artist, c.link,
		coalesce(c.created_by, 0), coalesce(cm.display_name, ''), c.created_at, c.last_at, coalesce(c.closed_at, 0), coalesce(xm.display_name, ''), coalesce(c.outcome, ''),
		coalesce(c.decision_json,''),coalesce(c.decision_due,0),coalesce(c.decision_state,''),coalesce(CASE WHEN `+person+` THEN ar.muted ELSE r.muted END,0),coalesce(CASE WHEN `+person+` THEN 0 ELSE r.quiet END,0),coalesce(c.decision_at,0)>`+seen+`,
        coalesce(c.archived_at, 0), coalesce(pl.id, 0), coalesce(pl.audience, ''), coalesce(pl.state, ''), dp.space_id IS NOT NULL,
		coalesce(c.post_audience, ''), coalesce(c.replies, ''), coalesce(c.release_id, 0),
		(SELECT count(*) FROM messages x WHERE x.conversation_id = c.id AND x.deleted = 0),
		(SELECT count(*) FROM messages x WHERE x.conversation_id = c.id AND x.deleted = 0 AND `+others+` AND x.created_at > `+seen+`)
			+ (c.kind != 'channel' AND coalesce(c.created_by, 0) != ?1 AND c.created_at > `+seen+`
				AND NOT EXISTS (SELECT 1 FROM messages x WHERE x.conversation_id = c.id AND x.deleted = 0)),
		coalesce((SELECT coalesce(x.author_id, 0) || char(10) || coalesce(lm.display_name, x.author_label, '') || char(10) || x.body FROM messages x LEFT JOIN members lm ON lm.id = x.author_id
			WHERE x.conversation_id = c.id AND x.deleted = 0 ORDER BY x.id DESC LIMIT 1), ''),
		coalesce((SELECT a.kind FROM media a WHERE a.message_id = (SELECT x.id FROM messages x WHERE x.conversation_id = c.id AND x.deleted = 0 ORDER BY x.id DESC LIMIT 1)
			AND a.state IN ('ready', 'processing') ORDER BY a.id LIMIT 1), '')
		FROM conversations c LEFT JOIN songs sg ON sg.id = c.song_id LEFT JOIN setlists sl ON sl.id = c.setlist_id LEFT JOIN events e ON e.id = c.event_id
		LEFT JOIN recordings rc ON rc.id = c.recording_id LEFT JOIN spaces sp ON sp.id = c.space_id
		LEFT JOIN members cm ON cm.id = c.created_by LEFT JOIN members xm ON xm.id = c.closed_by
		LEFT JOIN conversation_reads r ON r.conversation_id = c.id AND r.member_id = ?1 LEFT JOIN pleinen pl ON pl.space_id = c.space_id
		LEFT JOIN direct_pairs dp ON dp.conversation_id = c.id AND ?3 IN (dp.a_account, dp.b_account)
		LEFT JOIN account_reads ar ON ar.conversation_id = c.id AND ar.account_id = ?3
		WHERE (c.workspace_id = ?2 OR c.space_id IN (SELECT space_id FROM space_bands WHERE workspace_id = ?2) OR pl.id IS NOT NULL OR dp.space_id IS NOT NULL OR c.scope = 'kanaal')
			AND (c.song_id IS NULL OR sg.deleted_at IS NULL) AND `+strings.Join(where, " AND ")+`
		ORDER BY c.last_at DESC, c.id DESC`, args...)
	if err != nil {
		return nil, err
	}
	all := []Conv{}
	var directs []int
	var blocked map[int64]bool // the viewer's person blocks: no preview of their last message
	for rows.Next() {
		var c Conv
		var last string
		var direct, changed bool
		var payload string
		var d Decision
		if err := rows.Scan(&c.ID, &c.Scope, &c.ws, &c.Space, &c.SpaceName, &c.Kind, &c.Title, &c.Song, &c.SongTitle, &c.SongStatus, &c.SongArchived, &c.Version, &c.VersionName, &c.VersionGone,
			&c.Section, &c.Setlist, &c.SetlistName, &c.Event, &c.EventDay, &c.EventKind, &c.Item, &c.Recording, &c.RecordingName, &c.SpaceItem, &c.Artist, &c.Link,
			&c.CreatedBy, &c.Creator, &c.CreatedAt, &c.LastAt, &c.ClosedAt, &c.Closer, &c.Outcome, &payload, &d.Deadline, &d.State, &d.Muted, &c.Quiet, &changed, &c.Archived, &c.Plein, &c.plAudience, &c.plState, &direct,
			&c.PostAudience, &c.Replies, &c.Release, &c.Messages, &c.Unread, &last, &c.LastAttach); err != nil {
			rows.Close()
			return nil, err
		}
		c.Muted = d.Muted
		if payload != "" {
			var record decisionRecord
			if err := json.Unmarshal([]byte(payload), &record); err != nil {
				rows.Close()
				return nil, err
			}
			d.Target, d.Before, d.After = record.Target, record.Before, record.After
			d.Review = record.Revision + 1
			d.Method, d.DecidedBy, d.DecidedAt = record.Method, record.DecidedBy, record.DecidedAt
			d.Volunteers = record.Volunteers
			d.Guest = record.Guest
			if record.Change != nil {
				d.Change = &record.Change.Summary
				d.pick = record.Change.Pick
			}
			c.Decision = &d
			if changed && c.Unread == 0 {
				c.Unread = 1
			}
			if d.Muted {
				c.Unread = 0
			}
		}
		if c.Song == 0 {
			c.SongStatus, c.SongArchived = "", false
		}
		if c.Plein != 0 {
			// A plein: no counts and no preview leave the store (SOCIAL §2.3);
			// its unread dot comes from Pleinen, for joined pleinen only.
			c.Scope, c.plSpace, c.Space, c.SpaceName, c.Messages, c.Unread, last = ScopePlein, c.Space, 0, "", 0, 0, ""
			c.LastAttach = ""
			if c.plState == PleinClosed && c.Archived == 0 {
				c.Archived = c.LastAt
			}
		}
		if c.Scope == ScopeKanaal {
			// A post: no counts, no preview and no author leave the store
			// (SOCIAL §2.3; a post as the band names no member).
			c.Messages, c.Unread, last, c.CreatedBy, c.Creator = 0, 0, "", 0, ""
			c.LastAttach = ""
		}
		if author, rest, ok := strings.Cut(last, "\n"); ok {
			by, body, _ := strings.Cut(rest, "\n")
			c.LastMember, _ = strconv.ParseInt(author, 10, 64)
			c.LastBy, c.LastBody = by, body
			if r := []rune(body); len(r) > 140 {
				c.LastBody = string(r[:140]) + "…"
			}
			if c.LastMember != 0 {
				if blocked == nil {
					blocked = s.BlockedMembers(ctx, m.Account)
				}
				if blocked[c.LastMember] {
					c.LastMember, c.LastBy, c.LastBody, c.LastAttach = 0, "", "", ""
				}
			}
		}
		if direct {
			directs = append(directs, len(all))
		}
		all = append(all, c)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return nil, err
	}
	for _, i := range directs {
		if d, ok := s.directByConv(ctx, all[i].ID); ok {
			s.fillDirect(ctx, &all[i], m, d)
		}
	}
	out := all[:0]
	for i := range all {
		c := &all[i]
		if c.Scope == ScopePrivate {
			if c.People, err = s.convPeople(ctx, c.ID); err != nil {
				return nil, err
			}
		}
		ok, err := s.CanSeeConversation(ctx, c, m)
		if err != nil {
			return nil, err
		}
		if ok {
			out = append(out, *c)
		}
	}
	return out, s.addVotes(ctx, m, out)
}

func (s *Store) convPeople(ctx context.Context, id int64) ([]int64, error) {
	rows, err := s.DB.QueryContext(ctx, `SELECT member_id FROM conversation_members WHERE conversation_id = ? ORDER BY member_id`, id)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []int64
	for rows.Next() {
		var v int64
		if err := rows.Scan(&v); err != nil {
			return nil, err
		}
		out = append(out, v)
	}
	return out, rows.Err()
}

func (s *Store) addVotes(ctx context.Context, m Member, cs []Conv) error {
	n := -1
	var names map[int64]string
	var lids []Voter
	for i := range cs {
		c := &cs[i]
		if c.Kind != KindAdd && c.Kind != KindDrop && c.Decision == nil {
			continue
		}
		if n < 0 {
			var err error
			if n, err = proposalVoters(ctx, m.Workspace.ID, s.DB); err != nil {
				return err
			}
		}
		c.Members, c.Votes = n, []ThreadVote{}
		vr, err := s.DB.QueryContext(ctx, `SELECT v.member_id, mm.display_name, v.choice, coalesce(v.voted_by, 0), coalesce(bm.display_name, '') FROM conversation_votes v JOIN members mm ON mm.id = v.member_id
			LEFT JOIN members bm ON bm.id = v.voted_by AND bm.workspace_id = mm.workspace_id AND bm.removed_at IS NULL
			WHERE v.conversation_id = ? AND mm.removed_at IS NULL AND mm.tier = 'lid' AND mm.workspace_id = ? ORDER BY v.at, mm.id`, c.ID, m.Workspace.ID)
		if err != nil {
			return err
		}
		cnt := map[string]int{}
		for vr.Next() {
			var v ThreadVote
			var byName string
			if err := vr.Scan(&v.Member, &v.Name, &v.Choice, &v.By, &byName); err != nil {
				vr.Close()
				return err
			}
			// Given for them through the group link (G22): by a lid, or -1.
			if v.By > 0 {
				if f, _, _ := strings.Cut(strings.TrimSpace(byName), " "); f != "" {
					v.ByName = f
				} else {
					v.By = viaLink
				}
			}
			cnt[v.Choice]++
			c.Votes = append(c.Votes, v)
		}
		vr.Close()
		if d := c.Decision; d != nil {
			if d.Change != nil && d.Change.Kind == "reference" {
				if name, err := d.pick.check(ctx, s.DB, m.Workspace.ID, c.Song); err == nil {
					d.Change.After, d.Change.Recording, d.Change.Chapter, d.Change.Start = name, d.pick.Recording, d.pick.Chapter, d.pick.Start
				}
			}
			if names == nil {
				members, err := s.Members(ctx, m.Workspace.ID)
				if err != nil {
					return err
				}
				names = map[int64]string{}
				for _, member := range members {
					if Full(member.Tier) {
						names[member.ID] = member.DisplayName
					}
				}
			}
			d.Names = map[int64]string{}
			if d.DecidedBy != 0 {
				d.Names[d.DecidedBy] = names[d.DecidedBy]
			}
			for _, id := range d.Volunteers {
				d.Names[id] = names[id]
			}
			for _, part := range []*SongPart{d.Before, &d.After} {
				if part != nil {
					for _, player := range part.Players {
						d.Names[player.ID] = names[player.ID]
					}
				}
			}
		} else {
			c.Result = ProposalResult(cnt["ja"], cnt["nee"], cnt["neutraal"], n)
		}
		if c.ClosedAt == 0 {
			// Who has not voted yet: the band's lids, as everyone who reads the
			// proposal already sees their names on the votes.
			if lids == nil {
				if lids, err = s.proposalLids(ctx, m.Workspace.ID); err != nil {
					return err
				}
			}
			voted := map[int64]bool{}
			for _, v := range c.Votes {
				voted[v.Member] = true
			}
			c.Waiting = []Voter{}
			for _, l := range lids {
				if !voted[l.Member] {
					c.Waiting = append(c.Waiting, l)
				}
			}
		}
	}
	return nil
}

// proposalLids: the band's lids, who vote on proposals, by name.
func (s *Store) proposalLids(ctx context.Context, ws int64) ([]Voter, error) {
	rows, err := s.DB.QueryContext(ctx, `SELECT id, display_name FROM members WHERE workspace_id = ? AND removed_at IS NULL AND tier = 'lid' ORDER BY display_name COLLATE NOCASE, id`, ws)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []Voter{}
	for rows.Next() {
		var v Voter
		if err := rows.Scan(&v.Member, &v.Name); err != nil {
			return nil, err
		}
		out = append(out, v)
	}
	return out, rows.Err()
}

// Convs lists what m may read with filter f.
func (s *Store) Convs(ctx context.Context, m Member, f ConvFilter) ([]Conv, error) {
	return s.convs(ctx, m, f)
}

// Threads lists the band's subject threads and proposals (not channels);
// song > 0: those anchored to that song. A recording's discussion (a take's
// comments) is listed band-wide once it has messages (TAKES Q5), through the
// same visibility rule (a private round's discussion only for those who see it).
func (s *Store) Threads(ctx context.Context, m Member, song int64) ([]Thread, error) {
	cs, err := s.convs(ctx, m, ConvFilter{Song: song})
	if err != nil {
		return nil, err
	}
	out := cs[:0]
	for _, c := range cs {
		if c.Kind != KindChannel && (c.Recording == 0 || (song == 0 && c.Messages > 0 && s.bandRecording(ctx, m.Workspace.ID, c.Recording))) {
			out = append(out, c)
		}
	}
	return out, nil
}

// Conv loads one conversation m may read (ErrNotFound otherwise).
func (s *Store) Conv(ctx context.Context, m Member, id int64) (Conv, error) {
	cs, err := s.convs(ctx, m, ConvFilter{ID: id})
	if err != nil {
		return Conv{}, err
	}
	if len(cs) == 0 {
		return Conv{}, ErrNotFound
	}
	return cs[0], nil
}

// Thread is Conv under its old name.
func (s *Store) Thread(ctx context.Context, m Member, id int64) (Thread, error) {
	return s.Conv(ctx, m, id)
}

// Talk is, per song, what its "Overleg (n)" button and the dot in the songs
// list show: threads, messages, unread messages and open proposals.
type Talk struct {
	Threads   int `json:"threads"`
	Comments  int `json:"comments"`
	Unread    int `json:"unread"`
	Proposals int `json:"proposals"`
}

// Counts is everything the unread dots need.
type Counts struct {
	Songs    map[int64]Talk `json:"songs"`
	Unread   int            `json:"unread"`   // band conversations with something unread
	Topics   int            `json:"topics"`   // of those, what Onderwerpen lists (Threads): the dot there must clear by reading the list
	Channels map[int64]int  `json:"channels"` // unread per band channel (and private conversation)
	Spaces   map[int64]int  `json:"spaces"`   // unread conversations per space
	Directs  map[int64]int  `json:"directs"`  // unread messages per 1-on-1 (Gesprekken; the account's, in every band)
	Notices  int            `json:"notices"`  // unread notices
	Recs     map[int64]Talk `json:"recordings,omitempty"`
	Sets     map[int64]Talk `json:"setlists,omitempty"`
}

// TalkCounts gives the unread dots for m: per song, per channel, per space,
// band-wide, and the notices.
func (s *Store) TalkCounts(ctx context.Context, m Member) (Counts, error) {
	out := Counts{Songs: map[int64]Talk{}, Channels: map[int64]int{}, Spaces: map[int64]int{}, Directs: map[int64]int{}, Recs: map[int64]Talk{}, Sets: map[int64]Talk{}}
	cs, err := s.convs(ctx, m, ConvFilter{})
	if err != nil {
		return out, err
	}
	for _, c := range cs {
		if c.Unread > 0 && c.Archived == 0 && !c.Muted { // a muted conversation keeps its own count, not the rail dot
			out.Unread++
			if c.Kind != KindChannel && c.Scope != ScopePrivate && (c.Recording == 0 || s.bandRecording(ctx, m.Workspace.ID, c.Recording)) {
				out.Topics++
			}
		}
		if c.Kind == KindChannel || c.Scope == ScopePrivate {
			out.Channels[c.ID] = c.Unread
		}
		add := func(mp map[int64]Talk, id int64) {
			t := mp[id]
			t.Threads++
			t.Comments += c.Messages
			t.Unread += c.Unread
			if (isProposal(c) || c.Decision != nil && !c.Decision.Muted) && c.ClosedAt == 0 {
				t.Proposals++
			}
			mp[id] = t
		}
		if c.Song != 0 {
			add(out.Songs, c.Song)
		}
		if c.Recording != 0 {
			add(out.Recs, c.Recording)
		}
		if c.Setlist != 0 {
			add(out.Sets, c.Setlist)
		}
	}
	spaces, err := s.mySpaceIDs(ctx, m.Workspace.ID)
	if err != nil {
		return out, err
	}
	for _, sp := range spaces {
		cs, err := s.convs(ctx, m, ConvFilter{Space: sp})
		if err != nil {
			return out, err
		}
		n := 0
		for _, c := range cs {
			if c.Unread > 0 && c.Archived == 0 {
				n++
			}
			if c.Kind == KindChannel {
				out.Channels[c.ID] = c.Unread // a space's channel: its own dot in the side list
			}
		}
		out.Spaces[sp] = n
	}
	ds, err := s.Directs(ctx, m)
	if err != nil {
		return out, err
	}
	for _, c := range ds {
		if c.Archived == 0 {
			out.Directs[c.ID] = c.Unread
		}
	}
	bands, err := s.Bands(ctx, m.Account)
	for _, band := range bands {
		out.Notices += band.Unread
	}
	out.Notices += s.SceneUnread(ctx, m.Account) // social events (social.go)
	return out, err
}

// UnreadConvs lists the conversations with something unread for m: the
// band's and those of its spaces (what TalkCounts counts).
func (s *Store) UnreadConvs(ctx context.Context, m Member) ([]int64, error) {
	filters := []ConvFilter{{}}
	spaces, err := s.mySpaceIDs(ctx, m.Workspace.ID)
	if err != nil {
		return nil, err
	}
	for _, sp := range spaces {
		filters = append(filters, ConvFilter{Space: sp})
	}
	var out []int64
	for _, f := range filters {
		cs, err := s.convs(ctx, m, f)
		if err != nil {
			return nil, err
		}
		for _, c := range cs {
			if c.Unread > 0 {
				out = append(out, c.ID)
			}
		}
	}
	return out, nil
}

func (s *Store) mySpaceIDs(ctx context.Context, ws int64) ([]int64, error) {
	rows, err := s.DB.QueryContext(ctx, `SELECT space_id FROM space_bands WHERE workspace_id = ? ORDER BY space_id`, ws)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []int64
	for rows.Next() {
		var v int64
		if err := rows.Scan(&v); err != nil {
			return nil, err
		}
		out = append(out, v)
	}
	return out, rows.Err()
}

// ---------- creating and changing conversations ----------

// checkIn: id (0: none) is a row of table in band ws. table is a constant.
func (s *Store) checkIn(ctx context.Context, table string, ws, id int64) error {
	if id == 0 {
		return nil
	}
	var ok bool
	if err := s.DB.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM `+table+` WHERE id = ? AND workspace_id = ?)`, id, ws).Scan(&ok); err != nil {
		return err
	}
	if !ok {
		return ErrNotFound
	}
	return nil
}

// checkSong: a song must be a live song of the same band.
func (s *Store) checkSong(ctx context.Context, ws, id int64) error {
	if id == 0 {
		return nil
	}
	var ok bool
	if err := s.DB.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM songs WHERE id = ? AND workspace_id = ? AND deleted_at IS NULL AND version_of IS NULL)`, id, ws).Scan(&ok); err != nil {
		return err
	}
	if !ok {
		return ErrNotFound
	}
	return nil
}

// CreateConv starts conversation c by m with an optional first message.
// c.Space > 0: a channel in that space (m's band must be in it). people
// (non-empty): a private conversation of m and those band members. Otherwise
// a band conversation, anchors checked against m's band; a proposal to drop
// needs a song that is not archived yet.
func (s *Store) CreateConv(ctx context.Context, m Member, c Conv, first string, people []int64) (Conv, error) {
	ws := m.Workspace.ID
	scope, wsArg, spaceArg := ScopeBand, any(ws), any(nil)
	anchored := c.Song != 0 || c.Setlist != 0 || c.Event != 0 || c.Recording != 0
	switch {
	case c.Kind == KindAdd || c.Kind == KindDrop:
		scope = ScopeInternal // proposals are for the full members
	case c.Scope == ScopeInternal || (c.Scope == ScopeAanhang && !anchored && c.Kind == KindChannel):
		// Anything about band material (songs carry lyrics) is never aanhang.
		scope = c.Scope
	}
	switch {
	case c.Space > 0:
		ok, err := s.InSpace(ctx, ws, c.Space)
		if err != nil {
			return Conv{}, err
		}
		if !ok {
			return Conv{}, ErrNotFound
		}
		if c.Kind != KindChannel {
			return Conv{}, ErrBadChoice
		}
		scope, wsArg, spaceArg = ScopeSpace, nil, c.Space
		c.Song, c.Section, c.Setlist, c.Event, c.Recording = 0, "", 0, 0, 0
	case len(people) > 0:
		scope = ScopePrivate
		if isProposal(c) {
			return Conv{}, ErrBadChoice
		}
		for _, p := range people {
			if err := s.checkMember(ctx, ws, p); err != nil {
				return Conv{}, err
			}
		}
	}
	if scope != ScopeSpace {
		if err := s.checkSong(ctx, ws, c.Song); err != nil {
			return Conv{}, err
		}
		if err := s.checkIn(ctx, "setlists", ws, c.Setlist); err != nil {
			return Conv{}, err
		}
		if err := s.checkIn(ctx, "events", ws, c.Event); err != nil {
			return Conv{}, err
		}
		if c.Recording != 0 {
			if ok, err := s.RecordingVisible(ctx, c.Recording, m); err != nil || !ok {
				return Conv{}, errors.Join(err, ErrNotFound)
			}
		}
	}
	if c.Kind == KindDrop {
		var archived bool
		if err := s.DB.QueryRowContext(ctx, `SELECT archived_at IS NOT NULL FROM songs WHERE id = ?`, c.Song).Scan(&archived); err != nil {
			return Conv{}, err
		}
		if archived {
			return Conv{}, ErrConflict
		}
	}
	at := nowMS()
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return Conv{}, err
	}
	defer tx.Rollback()
	// A topic about a particular chart must not silently become a topic
	// about the whole song if the version disappeared while composing.
	if c.Version != 0 && (c.Song == 0 || !isVersionOf(ctx, tx, c.Version, c.Song)) {
		if c.Kind == KindTopic {
			return Conv{}, ErrNotFound
		}
		c.Version = 0
	}
	if c.Kind == KindAdd {
		// One Kiezen route (kiezen.go): the proposal is a song on suggestie.
		if err := proposeSongTx(ctx, tx, m, &c); err != nil {
			return Conv{}, err
		}
	}
	res, err := tx.ExecContext(ctx, `INSERT INTO conversations(scope, workspace_id, space_id, kind, title, song_id, section, setlist_id, event_id, recording_id, artist, link, created_by, created_at, last_at, version_id)
		VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`, scope, wsArg, spaceArg, c.Kind, c.Title, nullable(c.Song), c.Section, nullable(c.Setlist), nullable(c.Event), nullable(c.Recording),
		c.Artist, c.Link, m.ID, at, at, nullable(c.Version))
	if err != nil {
		if strings.Contains(err.Error(), "UNIQUE") {
			return Conv{}, ErrConflict
		}
		return Conv{}, err
	}
	id, _ := res.LastInsertId()
	// A new song topic enters the band's existing catch-up clock exactly
	// once. Replies, reads and topic edits must never make it new again.
	if c.Kind == KindTopic && c.Song != 0 && c.Recording == 0 && (scope == ScopeBand || scope == ScopeInternal) {
		if _, err := tx.ExecContext(ctx, "UPDATE workspaces SET catchup_seq=catchup_seq+1 WHERE id=?", ws); err != nil {
			return Conv{}, err
		}
		if _, err := tx.ExecContext(ctx, "UPDATE conversations SET catchup_seq=(SELECT catchup_seq FROM workspaces WHERE id=?) WHERE id=?", ws, id); err != nil {
			return Conv{}, err
		}
	}
	if scope == ScopePrivate {
		for _, p := range append([]int64{m.ID}, people...) {
			if _, err := tx.ExecContext(ctx, `INSERT OR IGNORE INTO conversation_members(conversation_id, member_id) VALUES (?, ?)`, id, p); err != nil {
				return Conv{}, err
			}
		}
	}
	if err := tx.Commit(); err != nil {
		return Conv{}, err
	}
	if first != "" {
		if _, err := s.AddMessage(ctx, m, Message{Conv: id, Body: first}); err != nil {
			return Conv{}, err
		}
	}
	s.MarkRead(ctx, m, id)
	return s.Conv(ctx, m, id)
}

// CreateThread is CreateConv for a band thread.
func (s *Store) CreateThread(ctx context.Context, m Member, t Thread, first string) (Thread, error) {
	return s.CreateConv(ctx, m, t, first, nil)
}

func (s *Store) checkMember(ctx context.Context, ws, id int64) error {
	var ok bool
	if err := s.DB.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM members WHERE id = ? AND workspace_id = ? AND removed_at IS NULL)`, id, ws).Scan(&ok); err != nil {
		return err
	}
	if !ok {
		return ErrNotFound
	}
	return nil
}

// RecordingConv finds or starts the discussion of a recording m may see.
func (s *Store) RecordingConv(ctx context.Context, m Member, rec int64) (Conv, error) {
	cs, err := s.convs(ctx, m, ConvFilter{Recording: rec})
	if err != nil || len(cs) > 0 {
		if len(cs) > 0 {
			return cs[0], nil
		}
		return Conv{}, err
	}
	var name string
	if err := s.DB.QueryRowContext(ctx, `SELECT `+takeNameSQL("r")+` FROM recordings r WHERE r.id = ?`, rec).Scan(&name); err != nil {
		return Conv{}, ErrNotFound
	}
	c, err := s.CreateConv(ctx, m, Conv{Kind: KindTopic, Title: name, Recording: rec}, "", nil)
	if errors.Is(err, ErrConflict) { // someone else just started it
		cs, err := s.convs(ctx, m, ConvFilter{Recording: rec})
		if err == nil && len(cs) > 0 {
			return cs[0], nil
		}
		return Conv{}, errors.Join(err, ErrNotFound)
	}
	return c, err
}

// RenameConv: anyone who can read a conversation may sharpen its title.
func (s *Store) RenameConv(ctx context.Context, m Member, id int64, title string) (Conv, error) {
	if c, err := s.Conv(ctx, m, id); err != nil || c.Scope == ScopePlein || c.Scope == ScopeDirect || c.Scope == ScopeKanaal || c.Decision != nil {
		return Conv{}, errors.Join(err, ErrForbidden) // a plein is renamed in /beheer; a 1-on-1 is named after the other; a post has no title
	}
	if _, err := s.DB.ExecContext(ctx, `UPDATE conversations SET title = ? WHERE id = ?`, title, id); err != nil {
		return Conv{}, err
	}
	return s.Conv(ctx, m, id)
}

// RenameThread is RenameConv under its old name.
func (s *Store) RenameThread(ctx context.Context, m Member, id int64, title string) (Thread, error) {
	return s.RenameConv(ctx, m, id, title)
}

// ArchiveConv archives (or brings back) a channel. Anyone who can read it may.
func (s *Store) ArchiveConv(ctx context.Context, m Member, id int64, archived bool) (Conv, error) {
	c, err := s.Conv(ctx, m, id)
	if err != nil {
		return c, err
	}
	if c.Scope == ScopePlein || c.Scope == ScopeDirect {
		return c, ErrForbidden // closed in /beheer; a 1-on-1 stays (a block hides it)
	}
	if c.Kind != KindChannel && c.Scope != ScopePrivate {
		return c, ErrBadChoice
	}
	var at any
	if archived {
		at = nowMS()
	}
	if _, err := s.DB.ExecContext(ctx, `UPDATE conversations SET archived_at = ? WHERE id = ?`, at, id); err != nil {
		return c, err
	}
	return s.Conv(ctx, m, id)
}

// DeleteConv: only who started it, and only while nobody else wrote in it.
func (s *Store) DeleteConv(ctx context.Context, m Member, id int64) error {
	c, err := s.Conv(ctx, m, id)
	if err != nil {
		return err
	}
	if c.CreatedBy != m.ID || c.Scope == ScopePlein || c.Scope == ScopeDirect || c.Decision != nil {
		return ErrForbidden
	}
	var others bool
	if err := s.DB.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM messages WHERE conversation_id = ? AND coalesce(author_id, 0) != ?)`, id, m.ID).Scan(&others); err != nil {
		return err
	}
	if others {
		return ErrConflict
	}
	_, err = s.DB.ExecContext(ctx, `DELETE FROM conversations WHERE id = ?`, id)
	return err
}

// DeleteThread is DeleteConv under its old name.
func (s *Store) DeleteThread(ctx context.Context, m Member, id int64) error {
	return s.DeleteConv(ctx, m, id)
}

// MarkRead records that m has read the conversation up to now: a Gesprek
// or a plein for the person (in every band, and without one), anything
// else for the member.
func (s *Store) MarkRead(ctx context.Context, m Member, id int64) error {
	c, err := s.Conv(ctx, m, id)
	if err != nil {
		return err
	}
	if personScope(c.Scope) || c.Scope == ScopeKanaal && c.ws == 0 {
		return s.markAccountRead(ctx, s.accountOf(ctx, m), id)
	}
	_, err = s.DB.ExecContext(ctx, `INSERT INTO conversation_reads(member_id, conversation_id, seen_at) VALUES (?, ?, ?)
		ON CONFLICT(member_id, conversation_id) DO UPDATE SET seen_at = max(seen_at, excluded.seen_at)`, m.ID, id, nowMS())
	return err
}

func (s *Store) markAccountRead(ctx context.Context, acct, conv int64) error {
	_, err := s.DB.ExecContext(ctx, `INSERT INTO account_reads(account_id, conversation_id, seen_at) VALUES (?, ?, ?)
		ON CONFLICT(account_id, conversation_id) DO UPDATE SET seen_at = max(seen_at, excluded.seen_at)`, acct, conv, nowMS())
	return err
}

// ReadAt is when m last marked the conversation read (unix ms, 0 = never).
func (s *Store) ReadAt(ctx context.Context, m Member, id int64) int64 {
	var at int64
	if s.isPersonConv(ctx, id) {
		s.DB.QueryRowContext(ctx, `SELECT seen_at FROM account_reads WHERE account_id = ? AND conversation_id = ?`, s.accountOf(ctx, m), id).Scan(&at)
		return at
	}
	s.DB.QueryRowContext(ctx, `SELECT seen_at FROM conversation_reads WHERE member_id = ? AND conversation_id = ?`, m.ID, id).Scan(&at)
	return at
}

// MarkThreadRead is MarkRead under its old name.
func (s *Store) MarkThreadRead(ctx context.Context, m Member, id int64) error {
	return s.MarkRead(ctx, m, id)
}

// Person is someone who can read a conversation (for @mentions).
type Person struct {
	ID     int64  `json:"id"`
	Name   string `json:"name"`
	Band   string `json:"band,omitempty"` // set in a space
	Avatar int64  `json:"avatar,omitempty"`
}

// People lists who can read conversation c: the candidates (the band, the
// private list, or the bands of the space), each checked with
// CanSeeConversation — never "all members of the band" by itself.
func (s *Store) People(ctx context.Context, m Member, c Conv) ([]Person, error) {
	q := `SELECT mm.id, mm.display_name, mm.workspace_id, w.name, coalesce(a.updated_at, 0) FROM members mm JOIN workspaces w ON w.id = mm.workspace_id
		LEFT JOIN member_avatars a ON a.member_id = mm.id WHERE mm.removed_at IS NULL AND `
	var args []any
	switch c.Scope {
	case ScopeDirect:
		return s.directPeople(ctx, c), nil // the two people, never their bands
	case ScopeKanaal:
		return []Person{}, nil // no mentions on a channel: nobody's list of readers
	case ScopePlein:
		// Not the scene's member list: only who wrote here as themselves.
		q += `mm.id IN (SELECT author_id FROM messages WHERE conversation_id = ? AND deleted = 0 AND as_band = 0 AND hidden_at IS NULL)`
		args = []any{c.ID}
	case ScopeSpace:
		q += `mm.workspace_id IN (SELECT workspace_id FROM space_bands WHERE space_id = ?)`
		args = []any{c.Space}
	case ScopePrivate:
		q += `mm.id IN (SELECT member_id FROM conversation_members WHERE conversation_id = ?)`
		args = []any{c.ID}
	default:
		q += `mm.workspace_id = ?`
		args = []any{c.ws}
	}
	rows, err := s.DB.QueryContext(ctx, q+` ORDER BY w.id, mm.id`, args...)
	if err != nil {
		return nil, err
	}
	type cand struct {
		p  Person
		ws int64
	}
	var cs []cand
	for rows.Next() {
		var x cand
		if err := rows.Scan(&x.p.ID, &x.p.Name, &x.ws, &x.p.Band, &x.p.Avatar); err != nil {
			rows.Close()
			return nil, err
		}
		cs = append(cs, x)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return nil, err
	}
	out := []Person{}
	for _, x := range cs {
		ok, err := s.CanSeeConversation(ctx, &c, Member{ID: x.p.ID, DisplayName: x.p.Name, Workspace: Workspace{ID: x.ws}})
		if err != nil {
			return nil, err
		}
		if !ok {
			continue
		}
		if c.Scope == ScopePlein {
			x.p.Avatar = 0 // never a picture in a plein: initials
		} else if c.Scope != ScopeSpace {
			x.p.Band = ""
		} else if x.ws != m.Workspace.ID {
			x.p.Avatar = 0 // avatars are band-only
		}
		out = append(out, x.p)
	}
	return out, nil
}

// ---------- votes and applying a proposal ----------

// ErrBadChoice: a vote that is not ja, nee or neutraal, or not on a proposal.
var ErrBadChoice = errors.New("no such option")

// ErrNotAccepted: applying a proposal the vote does not carry.
var ErrNotAccepted = errors.New("not accepted")

func isProposal(c Conv) bool { return c.Kind == KindAdd || c.Kind == KindDrop }

// Vote records (or changes) m's vote on an open proposal. ErrConflict: closed.
func (s *Store) Vote(ctx context.Context, m Member, id int64, choice string) (Thread, error) {
	t, err := s.Conv(ctx, m, id)
	if err != nil {
		return t, err
	}
	if t.Decision != nil {
		return s.respondDecision(ctx, m, t, choice)
	}
	if !isProposal(t) {
		return t, ErrBadChoice
	}
	if t.ClosedAt != 0 {
		return t, ErrConflict
	}
	// The member's own vote: it replaces one given for them through the group link (G22).
	if _, err := s.DB.ExecContext(ctx, `INSERT INTO conversation_votes(conversation_id, member_id, choice, at) VALUES (?,?,?,?)
		ON CONFLICT(conversation_id, member_id) DO UPDATE SET choice = excluded.choice, at = excluded.at, voted_by = NULL`, id, m.ID, choice, nowMS()); err != nil {
		return t, err
	}
	return s.Conv(ctx, m, id)
}

// NewSongBody is the text of a song made from an accepted proposal: just its
// metadata, to be filled in by the band.
func NewSongBody(title, artist, link string) string {
	b := "Title: " + title + "\n"
	if artist != "" {
		b += "Artist: " + artist + "\n"
	}
	if link != "" {
		b += "Link: " + link + "\n"
	}
	return b
}

// ApplyProposal closes an accepted proposal and does what it says, at once:
// add → the linked song (else a new one with the proposal's title, artist and
// link) is in the repertoire with status uitzoeken; drop → the song is
// archived. ErrConflict: someone already closed it.
func (s *Store) ApplyProposal(ctx context.Context, m Member, id int64) (Thread, error) {
	ws := m.Workspace.ID
	t, err := s.Conv(ctx, m, id)
	if err != nil {
		return t, err
	}

	if !isProposal(t) {
		return t, ErrBadChoice
	}
	if t.ClosedAt != 0 {
		return t, ErrConflict
	}
	if t.Result != ResultAccepted {
		return t, ErrNotAccepted
	}
	if t.Kind == KindDrop && t.Song == 0 {
		return t, ErrNotFound
	}
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return t, err
	}
	defer tx.Rollback()
	res, err := tx.ExecContext(ctx, `UPDATE conversations SET closed_at = ?, closed_by = ?, outcome = 'applied' WHERE id = ? AND closed_at IS NULL`, nowMS(), m.ID, id)
	if err != nil {
		return t, err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return t, ErrConflict
	}
	switch {
	case t.Kind == KindDrop:
		_, err = setStatus(ctx, tx, ws, t.Song, StatusNietMeer)
	case t.Song != 0:
		_, err = setStatus(ctx, tx, ws, t.Song, "uitzoeken")
	default:
		var song int64
		song, err = createSong(ctx, tx, ws, m.ID, NewSongBody(t.Title, t.Artist, t.Link))
		if err == nil {
			_, err = tx.ExecContext(ctx, `UPDATE conversations SET song_id = ? WHERE id = ?`, song, id)
		}
	}
	if err != nil {
		return t, err
	}
	if err := tx.Commit(); err != nil {
		return t, err
	}
	return s.Conv(ctx, m, id)
}

// CloseProposal closes an open proposal without carrying it out (rejected,
// withdrawn or no longer relevant). retire: a proposal to add puts its song
// on Niet meer at once (the band decided against it; it stays in Liedjes).
// ErrConflict: it was closed already.
func (s *Store) CloseProposal(ctx context.Context, m Member, id int64, retire bool) (Thread, error) {
	t, err := s.Conv(ctx, m, id)
	if err != nil {
		return t, err
	}
	if !isProposal(t) {
		return t, ErrBadChoice
	}
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return t, err
	}
	defer tx.Rollback()
	res, err := tx.ExecContext(ctx, `UPDATE conversations SET closed_at = ?, closed_by = ?, outcome = 'closed' WHERE id = ? AND closed_at IS NULL`, nowMS(), m.ID, id)
	if err != nil {
		return t, err
	}
	if n, _ := res.RowsAffected(); n > 0 && retire && t.Kind == KindAdd && t.Song != 0 {
		if _, err := setStatus(ctx, tx, m.Workspace.ID, t.Song, StatusNietMeer); err != nil {
			return t, err
		}
	}
	if err := tx.Commit(); err != nil {
		return t, err
	}
	t2, err := s.Conv(ctx, m, id)
	if err != nil {
		return t2, err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return t2, ErrConflict
	}
	return t2, nil
}

// SetArchived puts a song on Niet meer (or brings it back to the status it
// had); the API of the old archive, kept for its callers.
func (s *Store) SetArchived(ctx context.Context, m Member, id int64, archived bool) error {
	if archived {
		_, err := s.ChangeSongStatus(ctx, m, id, StatusNietMeer)
		return err
	}
	var ok bool
	if err := s.DB.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM songs WHERE workspace_id = ? AND id = ? AND deleted_at IS NULL)`, m.Workspace.ID, id).Scan(&ok); err != nil {
		return err
	}
	if !ok {
		return ErrNotFound
	}
	return s.RestoreSong(ctx, m, id)
}

// bandRecording: the recording is the whole band's (a take or a shared
// session), not a private round: only those are listed with the band's topics.
func (s *Store) bandRecording(ctx context.Context, ws, rec int64) bool {
	var ok bool
	s.DB.QueryRowContext(ctx, `SELECT EXISTS (SELECT 1 FROM recordings WHERE workspace_id = ? AND id = ? AND visibility = 'band')`, ws, rec).Scan(&ok)
	return ok
}
