package transfer

import (
	"context"
	"database/sql"
	"errors"
	"path/filepath"
	"time"

	"github.com/stronk-dev/akkoord/internal/fed"
	"github.com/stronk-dev/akkoord/internal/server"
	"github.com/stronk-dev/akkoord/internal/store"
)

// The app's side of a band move (V15, product/V09/design.md §10): the
// screens in Band → Instellingen and Beheer run the same steps as
// `akkoord move-band`, through this adapter. Files still travel by hand
// between the admins: the app offers them for download and takes them as
// uploads; it makes no request to the other server (the key check of §9 is
// the server's own, fed.FetchDocument).

// AppMoves runs the move steps for the server of one database.
type AppMoves struct {
	DB               *sql.DB
	Origin           string // this server's public origin
	RecDir, MediaDir string
	Now              func() time.Time
	// Elsewhere reads originals kept on a machine, in S3 or at Frameworks
	// (the server's, set through UseOriginals).
	Elsewhere server.OriginalSource
}

// UseOriginals: the export reads originals kept elsewhere through src.
func (a *AppMoves) UseOriginals(src server.OriginalSource) { a.Elsewhere = src }

// NewAppMoves is the runner the server gets (cmd/akkoord: server.WithMoves).
func NewAppMoves(dataPath, recDir, mediaDir string) func(*sql.DB, string) server.MoveRunner {
	if recDir == "" {
		recDir = filepath.Join(filepath.Dir(dataPath), "recordings")
	}
	if mediaDir == "" {
		mediaDir = filepath.Join(filepath.Dir(dataPath), "media")
	}
	return func(conn *sql.DB, origin string) server.MoveRunner {
		return &AppMoves{DB: conn, Origin: origin, RecDir: recDir, MediaDir: mediaDir}
	}
}

func (a *AppMoves) mover(ctx context.Context) (*mover, error) {
	now := a.Now
	if now == nil {
		now = time.Now
	}
	m := &mover{ctx: ctx, conn: a.DB, st: &store.Store{DB: a.DB, Now: now}, keys: &fed.Keys{DB: a.DB, Now: now}, now: now,
		recDir: a.RecDir, mediaDir: a.MediaDir, elsewhere: a.Elsewhere}
	if a.Origin != "" {
		o, err := originOf(a.Origin)
		if err != nil {
			return nil, errors.New("this server's public address is not a valid origin")
		}
		m.origin = o
	}
	return m, nil
}

func (a *AppMoves) step(ctx context.Context, command string, run func(*mover, *moveReport) error) (server.MoveStep, error) {
	m, err := a.mover(ctx)
	if err != nil {
		return server.MoveStep{}, err
	}
	if m.origin == "" && command != "release" && command != "settle" && command != "abort" {
		return server.MoveStep{}, errors.New("this server has no public address (-public-url): a move needs it")
	}
	r := &moveReport{Command: command}
	if err := run(m, r); err != nil {
		return server.MoveStep{}, err
	}
	return server.MoveStep{Move: r.Move, Role: r.Role, State: r.State, Workspace: r.Workspace, Code: r.Code, CodeKind: r.CodeKind,
		Seats: r.Seats, Files: r.out}, nil
}

// Preview: what would travel, what stays behind, and what blocks, on a
// read snapshot (the counts of V08/V13; no names).
func (a *AppMoves) Preview(ctx context.Context, ws int64) (server.MovePreview, error) {
	tx, err := a.DB.BeginTx(ctx, &sql.TxOptions{ReadOnly: true})
	if err != nil {
		return server.MovePreview{}, err
	}
	defer tx.Rollback()
	e := &exporter{ctx: ctx, tx: tx, ws: ws, recDir: a.RecDir, mediaDir: a.MediaDir, elsewhere: a.Elsewhere}
	if err := e.collect(); err != nil {
		return server.MovePreview{}, err
	}
	m := e.m
	var recs, photos, videos int64
	for _, x := range m.Assets {
		switch x.Kind {
		case "recording":
			recs++
		case "photo":
			photos++
		case "video":
			videos++
		}
	}
	var songs, versions int64
	for _, s := range m.Songs {
		if s.VersionOf != 0 {
			versions++
		} else {
			songs++
		}
	}
	o, b := m.Omitted, m.Blocked
	return server.MovePreview{
		Go: map[string]int64{"songs": songs, "versions": versions, "revisions": int64(len(m.Revisions)), "setlists": int64(len(m.Setlists)),
			"recordings": recs, "photos": photos, "videos": videos, "events": int64(len(m.Events)), "people": int64(len(m.People)),
			"shares": int64(len(m.Shares))},
		Stay: map[string]int64{"private_recordings": o.PrivateRecordings, "unshared_media": o.UnsharedMedia, "personal": o.Personal,
			"cross_band": o.CrossBand, "active_links": o.ActiveLinks, "public_surfaces": o.PublicSurfaces, "left_out": o.Unlinked},
		Blocked: map[string]int64{"missing": b.Missing, "unsupported": b.Unsupported, "departures": b.Departures, "reclaims": b.Reclaims,
			"closures": b.Closures, "tier_changes": b.TierChanges, "uploads": b.Uploads, "jobs": b.Jobs},
	}, nil
}

// Offer fences the band and writes bundle.zip into dir; the verhuisbrief
// comes back in Files.
func (a *AppMoves) Offer(ctx context.Context, ws int64, target, targetKey string, publicRedirect bool, lids int, dir string) (server.MoveStep, error) {
	return a.step(ctx, "offer", func(m *mover, r *moveReport) error {
		return m.offer(r, ws, target, publicRedirect, dir, offerOpts{TargetKey: targetKey, LidsAgreed: lids})
	})
}

func (a *AppMoves) Receive(ctx context.Context, offer []byte, code, bundle string) (server.MoveStep, error) {
	return a.step(ctx, "receive", func(m *mover, r *moveReport) error { return m.receive(r, offer, code, bundle) })
}

func (a *AppMoves) Accept(ctx context.Context, move string) (server.MoveStep, error) {
	return a.step(ctx, "accept", func(m *mover, r *moveReport) error { return m.accept(r, move) })
}

func (a *AppMoves) Decline(ctx context.Context, move, reason string) (server.MoveStep, error) {
	return a.step(ctx, "decline", func(m *mover, r *moveReport) error { return m.decline(r, move, nil, "", reason) })
}

func (a *AppMoves) Release(ctx context.Context, receipt []byte, code string) (server.MoveStep, error) {
	return a.step(ctx, "release", func(m *mover, r *moveReport) error { return m.release(r, receipt, code) })
}

func (a *AppMoves) Settle(ctx context.Context, release, abort []byte) (server.MoveStep, error) {
	return a.step(ctx, "settle", func(m *mover, r *moveReport) error { return m.settle(r, release, abort) })
}

func (a *AppMoves) Abort(ctx context.Context, move string, decline []byte, code string) (server.MoveStep, error) {
	return a.step(ctx, "abort", func(m *mover, r *moveReport) error { return m.abort(r, move, decline, code) })
}

// Code is the code people compare for a statement file (empty: not one).
func (a *AppMoves) Code(file []byte, kind string) string {
	p, err := parseStatement(file, kind)
	if err != nil {
		return ""
	}
	return p.code()
}

// OfferInfo reads what an offer says, before anything is checked: for the
// Ontvangen screen (which server, which band, until when) and the key check.
func (a *AppMoves) OfferInfo(file []byte) (server.OfferInfo, error) {
	p, err := parseStatement(file, kindOffer)
	if err != nil {
		return server.OfferInfo{}, err
	}
	var o offerStatement
	if err := p.decode(&o); err != nil {
		return server.OfferInfo{}, err
	}
	return server.OfferInfo{Move: o.Move, Band: o.Band, Source: o.Source.Origin, SourceKey: o.Source.Key, Target: o.Target.Origin,
		AcceptUntil: o.AcceptUntil, LidsAgreed: o.LidsAgreed}, nil
}
