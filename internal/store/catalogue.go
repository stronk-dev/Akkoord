package store

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"github.com/stronk-dev/akkoord/internal/catalogue"
)

const catalogueKey = "catalogue_config"

func loadCatalogue(ctx context.Context, q queryer) (catalogue.Config, error) {
	var value string
	var c catalogue.Config
	err := q.QueryRowContext(ctx, "SELECT value FROM server_settings WHERE key=?", catalogueKey).Scan(&value)
	if errors.Is(err, sql.ErrNoRows) {
		return catalogue.Config{Scope: "links", Cadence: "monthly"}, nil
	}
	if err != nil {
		return c, err
	}
	if err = json.Unmarshal([]byte(value), &c); err != nil || !c.Valid() {
		return catalogue.Config{}, ErrConflict
	}
	return c, nil
}
func (s *Store) Catalogue(ctx context.Context) (catalogue.Config, error) {
	return loadCatalogue(ctx, s.DB)
}
func (s *Store) CatalogueNonCommercial(ctx context.Context) bool {
	c, err := s.Catalogue(ctx)
	return err == nil && c.NonCommercial
}
func (s *Store) SetCatalogue(ctx context.Context, a Actor, c catalogue.Config) error {
	if !c.Valid() {
		return ErrConflict
	}
	return s.tx(ctx, func(tx *sql.Tx) error {
		prior, err := loadCatalogue(ctx, tx)
		if err != nil {
			return err
		}
		if prior.Rev != c.Rev {
			return ErrStale
		}
		c.Rev++
		b, err := json.Marshal(c)
		if err != nil {
			return err
		}
		if err = s.setSetting(ctx, tx, catalogueKey, string(b)); err != nil {
			return err
		}
		return s.logTx(ctx, tx, a, "catalogue", "config", string(b))
	})
}
func (s *Store) LogCatalogueRefresh(ctx context.Context, a Actor) error {
	return s.logTx(ctx, nil, a, "catalogue", "refresh", "")
}
