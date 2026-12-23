package store

import (
	"context"
	"crypto/hmac"
	"database/sql"
	"encoding/base64"
	"errors"
	"regexp"
	"strconv"
	"strings"
)

// The same group link for a date and a vote (G22, UX §4bb). A date's Delen
// (E11) and Delen on an open song proposal carry a link that works without
// sign-in, so the passive member answers from the band's group chat in one
// tap and anyone may fill in for anyone (band leader, 23 Dec 2026: no trust
// machinery for this kind of coordination). Nothing is stored for either
// link: the token is the date's or proposal's id with a MAC from the
// server's link secret, and the page is built from the live date or
// proposal, so a moved date shows its new day and a cancelled or past date
// and a closed proposal end the link by themselves (rule 7).
//
// A date's answers are its availability (the planner's statuses, marked
// like the round's: own, answered_by a lid, or -1 via the group link). A
// vote's are conversation_votes with the app's own choices (ja, nee,
// neutraal), voted_by marking someone else's hand.

// ErrDateCancelled and ErrDatePast: a date link whose date was geschrapt or
// has passed (the page says which).
var (
	ErrDateCancelled = errors.New("date cancelled")
	ErrDatePast      = errors.New("date past")
)

var groupTokenRe = regexp.MustCompile(`^(\d{1,18})-([A-Za-z0-9_-]{24})$`)

// groupMAC: the MAC part of a date ("a") or vote ("s") link.
func (s *Store) groupMAC(ctx context.Context, kind string, id int64) string {
	mac := s.MailMAC(ctx, "groep:"+kind+":"+strconv.FormatInt(id, 10))
	return base64.RawURLEncoding.EncodeToString(mac[:18])
}

// groupToken: "<id>-<mac>".
func (s *Store) groupToken(ctx context.Context, kind string, id int64) string {
	return strconv.FormatInt(id, 10) + "-" + s.groupMAC(ctx, kind, id)
}

// groupID: the id a token names when its MAC is right, else 0.
func (s *Store) groupID(ctx context.Context, kind, token string) int64 {
	m := groupTokenRe.FindStringSubmatch(token)
	if m == nil {
		return 0
	}
	id, err := strconv.ParseInt(m[1], 10, 64)
	if err != nil || id <= 0 || !hmac.Equal([]byte(m[2]), []byte(s.groupMAC(ctx, kind, id))) {
		return 0
	}
	return id
}

// ---------- a date ----------

// EventLink: the group link token of a date of m's band that is still to
// come and not geschrapt ("a<id>-<mac>", opened at /prik/). Every member
// who may share the date gets the same link.
func (s *Store) EventLink(ctx context.Context, m Member, id int64) (string, error) {
	if !Full(m.Tier) {
		return "", ErrNotFound
	}
	e, err := s.Event(ctx, m.Workspace.ID, id)
	if err != nil {
		return "", ErrNotFound
	}
	if e.State == "geschrapt" || e.Day < roundToday() {
		return "", ErrNotFound
	}
	s.MailSecret(ctx)
	return "a" + s.groupToken(ctx, "a", id), nil
}

// eventRoundByToken: the one-date round a date link opens, or ErrNotFound;
// ErrDateCancelled or ErrDatePast once the date is gone. Reads only.
func (s *Store) eventRoundByToken(ctx context.Context, token string) (RoundGrid, int64, error) {
	id := s.groupID(ctx, "a", strings.TrimPrefix(token, "a"))
	if !strings.HasPrefix(token, "a") || id == 0 {
		return RoundGrid{}, 0, ErrNotFound
	}
	var ws int64
	if err := s.DB.QueryRowContext(ctx, `SELECT workspace_id FROM events WHERE id = ?`, id).Scan(&ws); err != nil {
		return RoundGrid{}, 0, ErrNotFound
	}
	e, err := s.Event(ctx, ws, id)
	if err != nil {
		return RoundGrid{}, 0, ErrNotFound
	}
	switch {
	case e.State == "geschrapt":
		return RoundGrid{}, 0, ErrDateCancelled
	case e.Day < roundToday():
		return RoundGrid{}, 0, ErrDatePast
	}
	r := Round{Kind: e.Kind, Start: e.Start, Place: e.Place, State: "open", workspace: ws,
		Options: []RoundOption{{ID: 1, Day: e.Day, Part: e.Part}}}
	g, err := s.roundGrid(ctx, r)
	if err != nil {
		return g, 0, err
	}
	g.Event = &e
	return g, ws, nil
}

// ---------- a vote ----------

// VoteGrid: an open song proposal as its group link shows it: what it is
// about, the band's lids and their votes with their marks, and the result
// by the app's own rule (ProposalResult).
type VoteGrid struct {
	ID      int64         `json:"id"`
	Kind    string        `json:"kind"` // add | drop
	Title   string        `json:"title"`
	Artist  string        `json:"artist,omitempty"`
	Result  string        `json:"result"`
	Members []RoundMember `json:"members"`
	Votes   []ThreadVote  `json:"votes"`
	ws      int64
}

// IsLid: member is a lid of the proposal's band (a row of its page).
func (g VoteGrid) IsLid(member int64) bool {
	for _, m := range g.Members {
		if m.ID == member {
			return true
		}
	}
	return false
}

// openProposal: the band of an open song proposal (add or drop, not a
// decision), or ErrNotFound.
func openProposal(ctx context.Context, q queryer, id int64) (ws int64, kind, title, artist string, err error) {
	var closed sql.NullInt64
	var decision bool
	err = q.QueryRowContext(ctx, `SELECT coalesce(workspace_id, 0), kind, title, coalesce(artist, ''), closed_at, decision_json IS NOT NULL FROM conversations WHERE id = ?`, id).
		Scan(&ws, &kind, &title, &artist, &closed, &decision)
	if err != nil || ws == 0 || closed.Valid || decision || (kind != KindAdd && kind != KindDrop) {
		return 0, "", "", "", ErrNotFound
	}
	return ws, kind, title, artist, nil
}

// VoteLink: the group link token of an open song proposal of m's band
// (opened at /stemmen/). Lids only, as voting.
func (s *Store) VoteLink(ctx context.Context, m Member, id int64) (string, error) {
	if m.Tier != TierLid {
		return "", ErrNotFound
	}
	ws, _, _, _, err := openProposal(ctx, s.DB, id)
	if err != nil || ws != m.Workspace.ID {
		return "", ErrNotFound
	}
	s.MailSecret(ctx)
	return s.groupToken(ctx, "s", id), nil
}

// VoteByToken: the proposal a vote link opens, with its rows and votes, and
// its band. ErrNotFound for a wrong token or a closed proposal. Reads only.
func (s *Store) VoteByToken(ctx context.Context, token string) (VoteGrid, int64, error) {
	id := s.groupID(ctx, "s", token)
	if id == 0 {
		return VoteGrid{}, 0, ErrNotFound
	}
	ws, kind, title, artist, err := openProposal(ctx, s.DB, id)
	if err != nil {
		return VoteGrid{}, 0, err
	}
	g := VoteGrid{ID: id, Kind: kind, Title: title, Artist: artist, ws: ws, Votes: []ThreadVote{}}
	first := map[int64]string{}
	if g.Members, first, err = s.roundLids(ctx, ws); err != nil {
		return g, 0, err
	}
	rows, err := s.DB.QueryContext(ctx, `SELECT member_id, choice, coalesce(voted_by, 0) FROM conversation_votes WHERE conversation_id = ? ORDER BY at, member_id`, id)
	if err != nil {
		return g, 0, err
	}
	defer rows.Close()
	cnt := map[string]int{}
	for rows.Next() {
		var v ThreadVote
		if err := rows.Scan(&v.Member, &v.Choice, &v.By); err != nil {
			return g, 0, err
		}
		if !g.IsLid(v.Member) {
			continue
		}
		v.Name = first[v.Member]
		v.By, v.ByName = voteMark(v.By, first)
		cnt[v.Choice]++
		g.Votes = append(g.Votes, v)
	}
	g.Result = ProposalResult(cnt["ja"], cnt["nee"], cnt["neutraal"], len(g.Members))
	return g, ws, rows.Err()
}

// voteMark: who gave a vote for the member: a lid by first name, -1 for
// someone who did not say (or a lid who has left since), 0 their own.
func voteMark(by int64, first map[int64]string) (int64, string) {
	if by > 0 {
		if n := first[by]; n != "" {
			return by, n
		}
		return viaLink, ""
	}
	return by, ""
}

// SetVoteFor records choice ("" takes the vote back) for target on the
// proposal, given by filler (a lid, or -1 through the link without saying
// who). filler == target is the member's own vote. Someone else may vote
// over an empty or a marked vote; a member's own vote only with force (the
// page asked "Toch wijzigen?"), else ErrOwnAnswer. ErrRoundClosed once the
// proposal is closed; ErrConflict for a choice that is not the app's.
func (s *Store) SetVoteFor(ctx context.Context, g VoteGrid, filler, target int64, choice string, force bool) error {
	if choice != "" && choice != "ja" && choice != "nee" && choice != "neutraal" {
		return ErrConflict
	}
	if !g.IsLid(target) || (filler != viaLink && !g.IsLid(filler)) {
		return ErrNotFound
	}
	return s.tx(ctx, func(tx *sql.Tx) error {
		if _, _, _, _, err := openProposal(ctx, tx, g.ID); err != nil {
			return ErrRoundClosed
		}
		var by sql.NullInt64
		err := tx.QueryRowContext(ctx, `SELECT voted_by FROM conversation_votes WHERE conversation_id = ? AND member_id = ?`, g.ID, target).Scan(&by)
		exists := err == nil
		if err != nil && !errors.Is(err, sql.ErrNoRows) {
			return err
		}
		if filler != target && exists && !by.Valid && !force {
			return ErrOwnAnswer
		}
		if choice == "" {
			_, err := tx.ExecContext(ctx, `DELETE FROM conversation_votes WHERE conversation_id = ? AND member_id = ?`, g.ID, target)
			return err
		}
		var vb any
		if filler != target {
			vb = filler
		}
		_, err = tx.ExecContext(ctx, `INSERT INTO conversation_votes(conversation_id, member_id, choice, at, voted_by) VALUES (?,?,?,?,?)
			ON CONFLICT(conversation_id, member_id) DO UPDATE SET choice = excluded.choice, at = excluded.at, voted_by = excluded.voted_by`, g.ID, target, choice, nowMS(), vb)
		return err
	})
}

// UndoLinkVote takes back a vote given for member target through the group
// link by someone who did not say who they are (S89, band leader's decision,
// 23 Dec 2026): the member themselves or any other voter of the band may, with
// one tap, while the proposal is open. ErrNotFound when there is no such
// vote (an own vote, or one a lid gave by name, is not undone this way);
// ErrConflict once the proposal is closed.
func (s *Store) UndoLinkVote(ctx context.Context, m Member, id, target int64) (Thread, error) {
	t, err := s.Conv(ctx, m, id)
	if err != nil {
		return t, err
	}
	if t.Decision != nil || !isProposal(t) {
		return t, ErrNotFound
	}
	if t.ClosedAt != 0 {
		return t, ErrConflict
	}
	res, err := s.DB.ExecContext(ctx, `DELETE FROM conversation_votes WHERE conversation_id = ? AND member_id = ? AND voted_by = ?`, id, target, viaLink)
	if err != nil {
		return t, err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return t, ErrNotFound
	}
	return s.Conv(ctx, m, id)
}

// VoteBand: the band of a vote grid (for the live update and the gate).
func (g VoteGrid) Band() int64 { return g.ws }
