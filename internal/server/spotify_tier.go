package server

import (
	"context"
	"encoding/json"
	"sort"
	"strconv"
	"time"
)

// What Spotify refused, for Beheer (DESIGN §7.0c): per account the last
// reason and when, and when Spotify said the app's owner has no Premium.
// Each is Akkoord's own reading of a refusal (never a Spotify body, profile
// or id) and goes when the account links again, is deleted, or the
// administrator switches the feature off or breaks every link.
const (
	spotifyRefusedKey = "spotify_refused:" // + account id: {"reason","at"}
	spotifyOwnerKey   = "spotify_owner_lapsed"
)

// memberWhy is the reason the member reads. With Business there is no
// user list to ask a place on, so a user-list refusal (Spotify has not, or
// no longer, approved the app) is one to ask the administrator about.
func (c spotifyConfig) memberWhy(why errSpotify) errSpotify {
	if why == spPlek && c.business() {
		return spRefused
	}
	return why
}

type spotifyRefusalNote struct {
	Reason string `json:"reason"` // plek, refused, premium, consent
	At     int64  `json:"at"`
}

func (s *server) loadSpotifyOwnerFlag(ctx context.Context) {
	if s.st.Setting(ctx, spotifyOwnerKey) != "" {
		s.spotify.ownerLapsed.Store(1)
	}
}

// spotifyRefusedNote records Spotify's refusal of acct (or of the app, for
// the owner). The time is the first refusal for this reason.
func (s *server) spotifyRefusedNote(ctx context.Context, acct int64, why errSpotify) {
	now := time.Now().Unix()
	if why == spOwner {
		s.st.DB.ExecContext(ctx, `INSERT INTO server_settings(key,value) VALUES(?,?) ON CONFLICT(key) DO NOTHING`, spotifyOwnerKey, strconv.FormatInt(now, 10))
		s.spotify.ownerLapsed.Store(1)
		return
	}
	switch why {
	case spPlek, spRefused, spPremium, spConsent:
	default:
		return
	}
	key := spotifyRefusedKey + strconv.FormatInt(acct, 10)
	var old spotifyRefusalNote
	if json.Unmarshal([]byte(s.st.Setting(ctx, key)), &old) == nil && old.Reason == string(why) {
		return
	}
	v, _ := json.Marshal(spotifyRefusalNote{string(why), now})
	s.st.DB.ExecContext(ctx, `INSERT INTO server_settings(key,value) SELECT ?,? WHERE EXISTS(SELECT 1 FROM accounts WHERE id=? AND deleted_at IS NULL)
 ON CONFLICT(key) DO UPDATE SET value=excluded.value`, key, string(v), acct)
}

// spotifyAccepted: Spotify let acct link, so its refusal is history and the
// app works (its owner has Premium again).
func (s *server) spotifyAccepted(ctx context.Context, acct int64) {
	s.st.DB.ExecContext(ctx, `DELETE FROM server_settings WHERE key=?`, spotifyRefusedKey+strconv.FormatInt(acct, 10))
	s.spotifyWorks(ctx)
}

// spotifyWorks: a call as a member succeeded, so the app is not stopped.
func (s *server) spotifyWorks(ctx context.Context) {
	if s.spotify.ownerLapsed.CompareAndSwap(1, 0) {
		s.st.DB.ExecContext(ctx, `DELETE FROM server_settings WHERE key=?`, spotifyOwnerKey)
	}
}

func (s *server) spotifyForgetRefusals(ctx context.Context) {
	s.st.DB.ExecContext(ctx, `DELETE FROM server_settings WHERE key GLOB 'spotify_refused:*' OR key=?`, spotifyOwnerKey)
	s.spotify.ownerLapsed.Store(0)
}

type spotifyRefusedRow struct {
	Name   string `json:"name"`
	Reason string `json:"reason"`
	At     int64  `json:"at"`
}

// spotifyRefusedList: who Spotify refused, newest first, by the name the
// band knows them by; and when the owner's Premium lapsed (0: not known).
func (s *server) spotifyRefusedList(ctx context.Context) ([]spotifyRefusedRow, int64) {
	out := []spotifyRefusedRow{}
	rows, err := s.st.DB.QueryContext(ctx, `SELECT coalesce((SELECT m.display_name FROM members m WHERE m.account_id=a.id AND m.removed_at IS NULL ORDER BY m.id LIMIT 1),''), s.value
 FROM server_settings s JOIN accounts a ON a.id=CAST(substr(s.key,17) AS INTEGER) AND a.deleted_at IS NULL
 WHERE s.key GLOB 'spotify_refused:*'`)
	if err == nil {
		defer rows.Close()
		for rows.Next() {
			var r spotifyRefusedRow
			var raw string
			var n spotifyRefusalNote
			if rows.Scan(&r.Name, &raw) == nil && json.Unmarshal([]byte(raw), &n) == nil {
				r.Reason, r.At = n.Reason, n.At
				out = append(out, r)
			}
		}
	}
	sort.SliceStable(out, func(i, j int) bool { return out[i].At > out[j].At })
	owner, _ := strconv.ParseInt(s.st.Setting(ctx, spotifyOwnerKey), 10, 64)
	return out, owner
}
