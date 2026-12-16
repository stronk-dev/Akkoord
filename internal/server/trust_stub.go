package server

import (
	"context"
	"errors"
)

// Permissive stand-in for the trust hook (docs/social/BUILD.md); trust.go by
// agent T replaces this file when it lands.
var (
	errBlocked   = errors.New("blocked")
	errProbation = errors.New("probation")
	errMinor     = errors.New("minor")
)

func (s *server) mayReach(ctx context.Context, from, to int64, action string) error { return nil }
