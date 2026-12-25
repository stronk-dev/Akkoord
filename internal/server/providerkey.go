package server

// A lost provider.key (OPR-6). provider.key next to the database seals the
// Spotify app secret, the Frameworks token and signing key, the SMTP relay
// password set in Beheer and members' Spotify links (internal/sealed). After
// a restore of the database alone (Litestream, a copy) or a wrong volume,
// the key file is missing or another, and internal/sealed makes a new one:
// the stored secrets no longer open. That is never silent: the start logs
// it, the admins get one notice (provider_key, opsnotices.go) and Beheer
// says on Overzicht, on the Spotify card and on the Frameworks card why
// they need setting up again, or how to put the old key back from the
// recovery file (akkoord admin backup restore-keys). The condition ends by
// itself once every stored secret opens again (the old key is back, or the
// admin entered Spotify, Frameworks and the relay password again).

import (
	"context"
	"encoding/json"
	"log/slog"
)

// providerKeyLoss names what provider.key no longer opens: "spotify" (the
// app secret), "frameworks", "mail" (the relay password) and "links"
// (members' own Spotify links sealed under another key).
func (s *server) providerKeyLoss(ctx context.Context) []string {
	if s.box == nil {
		return nil
	}
	var lost []string
	var raw string
	if s.st.DB.QueryRowContext(ctx, "SELECT value FROM server_settings WHERE key='song_lookup'").Scan(&raw) == nil {
		var k songLookupKeys
		if json.Unmarshal([]byte(raw), &k) == nil && len(k.SpotifySealed) > 0 {
			if _, err := s.box.Open(k.SpotifySealed, lookupSecretAAD); err != nil {
				lost = append(lost, "spotify")
			}
		}
	}
	if c, err := s.st.Frameworks(ctx); err == nil && len(c.Secret) > 0 {
		if _, err := s.box.Open(c.Secret, "frameworks:"+c.Endpoint+":"+c.Prefix); err != nil {
			lost = append(lost, "frameworks")
		}
	}
	if raw := s.st.Setting(ctx, keyMailRelay); raw != "" {
		var st mailSettings
		if json.Unmarshal([]byte(raw), &st) == nil && len(st.PasswordSealed) > 0 {
			if _, err := s.box.Open(st.PasswordSealed, mailPasswordAAD); err != nil {
				lost = append(lost, "mail")
			}
		}
	}
	if id, err := s.box.KeyID(); err == nil {
		var n int
		s.st.DB.QueryRowContext(ctx, `SELECT count(*) FROM provider_links WHERE refresh_ct IS NOT NULL AND key_id != '' AND key_id != ?`, id).Scan(&n)
		if n > 0 {
			lost = append(lost, "links")
		}
	}
	return lost
}

// providerKeyLost: the admins' condition. Members' links alone are no
// operator task: each member links again, as after an unlink.
func (s *server) providerKeyLost(ctx context.Context) bool {
	for _, l := range s.providerKeyLoss(ctx) {
		if l != "links" {
			return true
		}
	}
	return false
}

// checkProviderKey logs at start when provider.key no longer opens what
// the database holds sealed.
func (s *server) checkProviderKey(ctx context.Context) {
	if lost := s.providerKeyLoss(ctx); len(lost) > 0 {
		id, _ := s.box.KeyID()
		slog.Error("provider.key does not open the stored secrets: put the old key back from the recovery file (akkoord admin backup restore-keys) or set them up again in Beheer",
			"key", id, "lost", lost)
	}
}
