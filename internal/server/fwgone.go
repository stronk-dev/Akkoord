package server

import (
	"context"
	"errors"

	"github.com/stronk-dev/akkoord/internal/store"
)

// Frameworks gone for good (M52 R2-9, store/fwgone.go). Loskoppelen brings
// video home first and needs a tenant that answers. When it no longer does
// (deleted, its token dead), the admin may give up the video that lived only
// there: Beheer shows it per band, the items go, each band's lids get a
// notice, and the connector is forgotten without a request to the tenant.

var errFWReachable = errors.New("frameworks answers")

// fwGiveUp runs under s.fw.mu. One last probe: a tenant that still answers
// as itself brings its video home through Loskoppelen instead.
func (s *server) fwGiveUp(ctx context.Context, c store.FWConfig, a store.Actor) error {
	if c.Failures < 3 && !(c.Disconnecting && c.Issue != "") {
		return errFWReachable
	}
	// Nothing goes while the admin looked at another state.
	if cur, err := s.st.Frameworks(ctx); err != nil {
		return err
	} else if cur.Rev != c.Rev {
		return store.ErrStale
	}
	if api, k, err := s.fwClient(c, ""); err == nil {
		if facts, err := api.Facts(ctx); err == nil && facts.Tenant == k.Tenant {
			return errFWReachable
		}
	}
	lost, err := s.st.FWLostVideo(ctx)
	if err != nil {
		return err
	}
	items, err := s.st.FWLostItems(ctx)
	if err != nil {
		return err
	}
	for _, it := range items {
		s.dropMedia(ctx, it)
	}
	told, err := s.st.FWGiveUp(ctx, c.Rev, lost, a)
	if err != nil {
		return err
	}
	s.told(told)
	return nil
}
