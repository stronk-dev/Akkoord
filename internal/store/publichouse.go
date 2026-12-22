package store

import (
	"context"
	"database/sql"
)

// The place's name and a short intro on the public pages (DESIGN §7.0.3):
// /uitagenda, /luisteren, a night's page, band pages (/p), musician pages
// (/muzikant) and release pages carry them, and the signed-out Scene and
// the landing page show them. Set in Beheer → Publiek → Server en steun.
// Nobody sets them: the pages say "Akkoord" and their own lead, as before.

const (
	keyPublicName  = "public_name"
	keyPublicIntro = "public_intro"
)

// PublicHouse is the place's name and intro ("" each when not set).
type PublicHouse struct {
	Name  string `json:"name"`
	Intro string `json:"intro"`
}

func (s *Store) PublicHouse(ctx context.Context) PublicHouse {
	return PublicHouse{Name: s.Setting(ctx, keyPublicName), Intro: s.Setting(ctx, keyPublicIntro)}
}

// SetPublicHouse saves the name and intro (cleaned by the caller; audit log "public_house").
func (s *Store) SetPublicHouse(ctx context.Context, a Actor, h PublicHouse) error {
	return s.tx(ctx, func(tx *sql.Tx) error {
		if err := s.setSetting(ctx, tx, keyPublicName, h.Name); err != nil {
			return err
		}
		if err := s.setSetting(ctx, tx, keyPublicIntro, h.Intro); err != nil {
			return err
		}
		return s.logTx(ctx, tx, a, "public_house", h.Name, "")
	})
}
