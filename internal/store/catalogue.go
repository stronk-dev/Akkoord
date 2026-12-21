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

const catalogueWhereKey = "catalogue_location"

// CatalogueLocation says which side serves catalogue searches. During a
// move Pending names the target while Where keeps serving. "off" follows a
// revoked worker: nothing serves or builds until an admin chooses again. Probes are the
// canary queries taken from the serving index when the move started.
type CatalogueLocation struct {
	Where   string            `json:"where"`
	Release string            `json:"release,omitempty"`
	Pending string            `json:"pending,omitempty"`
	Probes  []catalogue.Probe `json:"probes,omitempty"`
	Since   int64             `json:"since,omitempty"`
}

func (l CatalogueLocation) valid() bool {
	ok := func(s string) bool { return s == "local" || s == "worker" }
	return (ok(l.Where) || l.Where == "off") && (l.Pending == "" || ok(l.Pending) && l.Pending != l.Where) && len(l.Probes) <= 8
}

func (s *Store) CatalogueLocation(ctx context.Context) (CatalogueLocation, error) {
	l := CatalogueLocation{Where: "local"}
	var value string
	err := s.DB.QueryRowContext(ctx, "SELECT value FROM server_settings WHERE key=?", catalogueWhereKey).Scan(&value)
	if errors.Is(err, sql.ErrNoRows) {
		return l, nil
	}
	if err != nil {
		return l, err
	}
	if err = json.Unmarshal([]byte(value), &l); err != nil || !l.valid() {
		return CatalogueLocation{Where: "local"}, ErrConflict
	}
	return l, nil
}

// MoveCatalogue replaces the location only if it still equals prior, so two
// admins or the switch loop cannot step over each other. Each step is
// written to the admin log.
func (s *Store) MoveCatalogue(ctx context.Context, a Actor, prior, next CatalogueLocation, event string) error {
	return s.tx(ctx, func(tx *sql.Tx) error {
		return s.moveCatalogueTx(ctx, tx, a, prior, next, event)
	})
}

// MoveMachineCatalogue commits the location and holder together. While
// returning, the worker stays assigned until the local canaries pass.
func (s *Store) MoveMachineCatalogue(ctx context.Context, a Actor, id string, rev int64, config catalogue.Config, prior, next CatalogueLocation) (int64, error) {
	var updated int64
	err := s.tx(ctx, func(tx *sql.Tx) error {
		cur, err := loadCatalogue(ctx, tx)
		if err != nil {
			return err
		}
		if cur != config {
			return ErrStale
		}
		keep := next.Where == "worker" || next.Pending == "worker"
		if !keep || next.Where == "worker" {
			var holder string
			if err := tx.QueryRowContext(ctx, "SELECT machine_id FROM placement_machines WHERE subject='class:catalogue'").Scan(&holder); err != nil || holder != id {
				return ErrStale
			}
		}
		if err := s.setDutyTx(ctx, tx, a, id, "class:catalogue", keep, rev, nil, &updated); err != nil {
			return err
		}
		return s.moveCatalogueTx(ctx, tx, a, prior, next, "machine move")
	})
	return updated, err
}

func (s *Store) moveCatalogueTx(ctx context.Context, tx *sql.Tx, a Actor, prior, next CatalogueLocation, event string) error {
	if !next.valid() {
		return ErrConflict
	}
	b, err := json.Marshal(next)
	if err != nil {
		return err
	}
	old, err := json.Marshal(prior)
	if err != nil {
		return err
	}

	var value string
	err = tx.QueryRowContext(ctx, "SELECT value FROM server_settings WHERE key=?", catalogueWhereKey).Scan(&value)
	if errors.Is(err, sql.ErrNoRows) {
		value, err = `{"where":"local"}`, nil
	}
	if err != nil {
		return err
	}
	var cur CatalogueLocation
	if json.Unmarshal([]byte(value), &cur) != nil {
		return ErrConflict
	}
	if c, _ := json.Marshal(cur); string(c) != string(old) {
		return ErrStale
	}
	if err = s.setSetting(ctx, tx, catalogueWhereKey, string(b)); err != nil {
		return err
	}
	return s.logTx(ctx, tx, a, "catalogue", event, next.Where+" "+next.Pending)
}

// LogCatalogue records a catalogue step that changes no setting.
func (s *Store) LogCatalogue(ctx context.Context, a Actor, event, detail string) error {
	return s.logTx(ctx, nil, a, "catalogue", event, detail)
}
