package server

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"net/http"
	"regexp"
	"slices"
	"time"
)

// Private server settings. Never return credentials, even to administrators,
// and never include a credential, upstream error or query in the audit log.
// The Spotify client secret is stored sealed under the provider key file
// (internal/sealed); SpotifySecret holds it in memory only. A setting saved
// before the key file existed carries it in plain text: sealLookupSecret
// moves it under the key at start.
type songLookupKeys struct {
	Rev           int64
	SpotifyID     string
	SpotifySecret string `json:",omitempty"`
	SpotifySealed []byte `json:",omitempty"`
	YouTubeKey    string
	Deezer        bool
}

const lookupSecretAAD = "song_lookup:spotify_secret"

// storedKeys is the JSON to save: the secret sealed, never in plain text.
func (s *server) storedKeys(k songLookupKeys) ([]byte, error) {
	k.SpotifySealed = nil
	if k.SpotifySecret != "" {
		if s.box == nil {
			return nil, errors.New("no provider key")
		}
		ct, err := s.box.Seal([]byte(k.SpotifySecret), lookupSecretAAD)
		if err != nil {
			return nil, err
		}
		k.SpotifySealed = ct
	}
	k.SpotifySecret = ""
	return json.Marshal(k)
}

// sealLookupSecret: read old, write new. A plain-text secret from before
// the key file is sealed in place; a concurrent save wins (compare and swap).
func (s *server) sealLookupSecret(ctx context.Context) {
	var raw string
	if s.st.DB.QueryRowContext(ctx, "SELECT value FROM server_settings WHERE key='song_lookup'").Scan(&raw) != nil {
		return
	}
	var k songLookupKeys
	if json.Unmarshal([]byte(raw), &k) != nil || k.SpotifySecret == "" || len(k.SpotifySealed) > 0 {
		return
	}
	next, err := s.storedKeys(k)
	if err != nil {
		slog.Warn("spotify client secret stays unsealed: no provider key")
		return
	}
	if _, err := s.st.DB.ExecContext(ctx, `UPDATE server_settings SET value=? WHERE key='song_lookup' AND value=?`, string(next), raw); err == nil {
		slog.Info("spotify client secret sealed under the provider key")
	}
}

type songLookupStatus struct {
	Rev              int64 `json:"rev"`
	Spotify          bool  `json:"spotify"`
	YouTube          bool  `json:"youtube"`
	YouTubeRemaining int   `json:"youtube_remaining"`
	YouTubeLimit     int   `json:"youtube_limit"`
	Deezer           bool  `json:"deezer"`
	// KeyLost (admins only): the Spotify pair was saved, but provider.key
	// no longer opens its secret (providerkey.go), so it reads as not set up.
	KeyLost bool `json:"key_lost,omitempty"`
}

// adminLookupStatus is lookupStatus with what only an admin sees.
func (s *server) adminLookupStatus(ctx context.Context, k songLookupKeys) songLookupStatus {
	v := s.lookupStatus(ctx, k)
	v.KeyLost = slices.Contains(s.providerKeyLoss(ctx), "spotify")
	return v
}

const youtubeSearchLimit = 100

var pacific, _ = time.LoadLocation("America/Los_Angeles")

func youtubeDay(now time.Time) string {
	// Minimal hosts without the time zone database fail closed for searches.
	if pacific == nil {
		return ""
	}
	return now.In(pacific).Format("2006-01-02")
}

// Count attempts, not successes. A single atomic upsert persists the local
// daily budget across restarts, including concurrent requests at midnight.
func (s *server) spendYouTube(ctx context.Context) bool {
	day := youtubeDay(time.Now())
	if day == "" {
		return false
	}
	res, err := s.st.DB.ExecContext(ctx, `INSERT INTO server_settings(key,value) VALUES('song_lookup_youtube',json_object('day',?,'used',1))
 ON CONFLICT(key) DO UPDATE SET value=json_object('day',?,
 'used',CASE WHEN json_extract(value,'$.day')=? THEN json_extract(value,'$.used')+1 ELSE 1 END)
 WHERE json_extract(value,'$.day')<>? OR json_extract(value,'$.used')<?`, day, day, day, day, youtubeSearchLimit)
	if err != nil {
		return false
	}
	n, err := res.RowsAffected()
	return err == nil && n == 1
}

func (s *server) lookupKeys(ctx context.Context) (songLookupKeys, string, error) {
	var raw string
	var keys songLookupKeys
	err := s.st.DB.QueryRowContext(ctx, "SELECT value FROM server_settings WHERE key='song_lookup'").Scan(&raw)
	if errors.Is(err, sql.ErrNoRows) {
		// Deezer needs no key or download: on until an administrator
		// saves a choice. Saved settings keep their explicit value.
		keys.Deezer = true
		return keys, "", nil
	}
	if err == nil {
		err = json.Unmarshal([]byte(raw), &keys)
	}
	if err == nil && len(keys.SpotifySealed) > 0 {
		keys.SpotifySecret = ""
		var plain []byte
		if s.box != nil {
			plain, err = s.box.Open(keys.SpotifySealed, lookupSecretAAD)
		}
		if s.box == nil || err != nil {
			// The key file is gone or another: Spotify counts as not set up
			// until an administrator enters the pair again.
			keys.SpotifyID, err = "", nil
		} else {
			keys.SpotifySecret = string(plain)
		}
		keys.SpotifySealed = nil
	}
	return keys, raw, err
}

func (s *server) lookupStatus(ctx context.Context, k songLookupKeys) songLookupStatus {
	v := songLookupStatus{Rev: k.Rev, Spotify: k.SpotifyID != "" && k.SpotifySecret != "", YouTube: k.YouTubeKey != "",
		YouTubeLimit: youtubeSearchLimit, Deezer: k.Deezer}
	var d struct {
		Day  string
		Used int
	}
	if raw := s.st.Setting(ctx, "song_lookup_youtube"); raw != "" && json.Unmarshal([]byte(raw), &d) != nil {
		return v
	}
	if today := youtubeDay(time.Now()); today != "" {
		if d.Day != today {
			d.Used = 0
		}
		v.YouTubeRemaining = max(0, youtubeSearchLimit-d.Used)
	}
	return v
}

// Strict, single, small JSON object. Generic decoder errors can echo secrets.
func decodeLookup(w http.ResponseWriter, r *http.Request, target any) bool {
	d := json.NewDecoder(http.MaxBytesReader(w, r.Body, 4096))
	d.DisallowUnknownFields()
	if d.Decode(target) != nil || d.Decode(new(any)) != io.EOF {
		writeErr(w, 400, "invalid request")
		return false
	}
	return true
}

var providerKey = regexp.MustCompile(`^[a-zA-Z0-9._~-]{8,256}$`)

func (s *server) adminSongLookup(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	keys, raw, err := s.lookupKeys(ctx)
	if err != nil {
		writeErr(w, 500, "lookup configuration unavailable")
		return
	}
	if r.Method == http.MethodGet {
		writeJSON(w, 200, s.adminLookupStatus(ctx, keys))
		return
	}
	var p struct {
		Rev           *int64  `json:"rev"`
		SpotifyID     *string `json:"spotify_id"`
		SpotifySecret *string `json:"spotify_secret"`
		YouTubeKey    *string `json:"youtube_key"`
		Deezer        *bool   `json:"deezer"`
	}
	if !decodeLookup(w, r, &p) {
		return
	}
	if p.Rev == nil || p.Deezer == nil && p.SpotifyID == nil && p.YouTubeKey == nil || (p.SpotifyID == nil) != (p.SpotifySecret == nil) {
		writeErr(w, 400, "missing settings or incomplete pair")
		return
	}
	if *p.Rev != keys.Rev {
		writeErr(w, 409, "configuration changed")
		return
	}
	if p.Deezer != nil {
		keys.Deezer = *p.Deezer
	}
	if p.SpotifyID != nil {
		keys.SpotifyID, keys.SpotifySecret = *p.SpotifyID, *p.SpotifySecret
	}
	if p.YouTubeKey != nil {
		keys.YouTubeKey = *p.YouTubeKey
	}
	if (keys.SpotifyID == "") != (keys.SpotifySecret == "") {
		writeErr(w, 400, "incomplete pair")
		return
	}
	for _, v := range []string{keys.SpotifyID, keys.SpotifySecret, keys.YouTubeKey} {
		if v != "" && !providerKey.MatchString(v) {
			writeErr(w, 400, "invalid key")
			return
		}
	}
	keys.Rev++
	next, err := s.storedKeys(keys)
	if err != nil {
		writeErr(w, 500, "configuration not saved")
		return
	}
	tx, err := s.st.DB.BeginTx(ctx, nil)
	if err != nil {
		serverErr(w, err)
		return
	}
	defer tx.Rollback()
	res, err := tx.ExecContext(ctx, `INSERT INTO server_settings(key,value) VALUES('song_lookup',?)
 ON CONFLICT(key) DO UPDATE SET value=excluded.value WHERE value=?`, string(next), raw)
	if err != nil {
		writeErr(w, 500, "configuration not saved")
		return
	}
	if n, err := res.RowsAffected(); err != nil || n != 1 {
		writeErr(w, 409, "configuration changed")
		return
	}
	a := s.actor(r)
	if _, err = tx.ExecContext(ctx, `INSERT INTO admin_log(at,actor,actor_name,action) VALUES(?,?,?,'song_lookup')`, time.Now().Unix(), a.Account, a.Name); err != nil {
		serverErr(w, err)
		return
	}
	if err = tx.Commit(); err != nil {
		serverErr(w, err)
		return
	}
	s.adminChanged()
	writeJSON(w, 200, s.adminLookupStatus(ctx, keys))
}
