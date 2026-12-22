package store

import (
	"context"
	"encoding/json"
	"time"
)

// BasicsCheck is the last test of the reverse proxy from an admin's browser
// (Beheer → Overzicht → Server inrichten → Basis, server/basics.go): whether a
// chunk-sized upload passed and whether the live stream arrived unbuffered.
// It is a measurement with its time, never a setting; a new test replaces it.
type BasicsCheck struct {
	At     int64 `json:"at"`
	Upload bool  `json:"upload"`
	Stream bool  `json:"stream"`
	Status int   `json:"status,omitempty"` // the HTTP status the upload got from the proxy, when it failed
}

const keyBasicsCheck = "basics_check"

// LastBasicsCheck returns the last proxy test, or nil when none ran.
func (s *Store) LastBasicsCheck(ctx context.Context) *BasicsCheck {
	v := s.Setting(ctx, keyBasicsCheck)
	if v == "" {
		return nil
	}
	var c BasicsCheck
	if json.Unmarshal([]byte(v), &c) != nil {
		return nil
	}
	return &c
}

// SaveBasicsCheck keeps the result of a proxy test, stamped now.
func (s *Store) SaveBasicsCheck(ctx context.Context, c BasicsCheck) (BasicsCheck, error) {
	c.At = time.Now().Unix()
	b, _ := json.Marshal(c)
	return c, s.setSetting(ctx, nil, keyBasicsCheck, string(b))
}
