package server

import (
	"context"
	"errors"
)

// A permissive stand-in for the trust layer (docs/social/BUILD.md: T owns
// internal/server/trust.go). The merger deletes this file when T lands.

var (
	errBlocked   = errors.New("blocked")
	errProbation = errors.New("probation")
	errMinor     = errors.New("minor")
)

// mayReach: may account `from` do `action` toward account `to` (0 = no specific target)?
// Actions: "contact", "post", "jam-signup", "rsvp", "channel-create", "link".
// nil = allowed; errBlocked / errProbation / errMinor otherwise (each maps to a Dutch message).
func (s *server) mayReach(ctx context.Context, from, to int64, action string) error { return nil }
