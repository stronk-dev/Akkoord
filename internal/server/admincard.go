package server

import (
	"context"
	"errors"
	"net/http"

	"github.com/stronk-dev/akkoord/internal/store"
)

// The second admin's card (DESIGN §6.4, "Beheerderskaart"; store/admincard.go).
//
//	GET  /api/admin/card                   the card: the server's own facts, the typed values, the state
//	PUT  /api/admin/card {fields: {key: {value, was}}}   save; 409 {error: stale} when a value moved on,
//	                                       400 {error: secret|too long|unknown field, field}
//	POST /api/admin/card/check             "Klopt, gecontroleerd"
//
// The facts are derived on every read, so they can never go stale: where
// the backups are and the last good one, the last Hersteltest, the recovery
// sheet, the data folder, the public address, the machine listener, managed
// updates and the admins. Never a secret: no key, code, token or password is
// read for it (only paths, names, dates and states), and typed values that
// look like one are refused.

func (s *server) adminCardRoutes(h map[string]http.HandlerFunc) {
	h["GET /api/admin/card"] = s.adminCardGet
	h["PUT /api/admin/card"] = s.adminCardPut
	h["POST /api/admin/card/check"] = s.adminCardCheck
}

type cardBackup struct {
	Folder  string `json:"folder,omitempty"`
	Machine string `json:"machine,omitempty"`
	Stamp   bool   `json:"stamp,omitempty"` // the operator's own job (-backup-stamp)
	Last    int64  `json:"last,omitempty"`
	Stale   bool   `json:"stale,omitempty"`
}

type cardRestoreTest struct {
	At    int64  `json:"at"`
	OK    bool   `json:"ok"`
	Where string `json:"where"` // folder or machine
	Name  string `json:"name,omitempty"`
}

type cardSheet struct {
	At int64  `json:"at"`
	By string `json:"by"`
}

type cardUpdates struct {
	Managed  bool     `json:"managed"`
	Operator string   `json:"operator,omitempty"`
	Targets  []string `json:"targets"`
}

type cardFacts struct {
	PublicURL   string           `json:"public_url"`
	DataDir     string           `json:"data_dir"`
	Backup      cardBackup       `json:"backup"`
	RestoreTest *cardRestoreTest `json:"restore_test"`
	Sheet       *cardSheet       `json:"sheet"`
	SheetNeeded bool             `json:"sheet_needed"` // a backup is set up, so the sheet counts
	Listen      []string         `json:"listen"`
	Updates     cardUpdates      `json:"updates"`
	Admins      []string         `json:"admins"`
}

type adminCardOut struct {
	store.AdminCard
	Facts cardFacts `json:"facts"`
	// Viewer: who reads it (the export says who downloaded it).
	Viewer string `json:"viewer"`
}

func (s *server) cardFacts(ctx context.Context) cardFacts {
	f := cardFacts{Listen: []string{}, Admins: []string{}, Updates: cardUpdates{Targets: []string{}}}
	if s.rp != nil {
		f.PublicURL = s.rp.Origin
	}
	f.DataDir, _ = s.backupPaths()
	t := s.backupTruth(ctx)
	f.Backup = cardBackup{Folder: t.Folder, Machine: t.Machine, Stamp: t.Configured && !t.OnMachine && t.Folder == "", Last: t.At, Stale: t.Configured && t.Stale}
	f.SheetNeeded = t.Configured
	if s.backups != nil {
		b := s.backupState(ctx)
		// The newest Hersteltest on any target (E86: any number of machines).
		for _, m := range b.Machines {
			if c := m.Check; c != nil && c.At > 0 && m.Name != "" && (f.RestoreTest == nil || c.At > f.RestoreTest.At) {
				f.RestoreTest = &cardRestoreTest{At: c.At, OK: c.OK, Where: "machine", Name: m.Name}
			}
		}
		if b.Folder != nil {
			if c := b.Folder.Check; c != nil && c.At > 0 && (f.RestoreTest == nil || c.At > f.RestoreTest.At) {
				f.RestoreTest = &cardRestoreTest{At: c.At, OK: c.OK, Where: "folder"}
			}
		}
	}
	if k, err := s.backupKey(false); err == nil {
		if r := s.st.RecoveryState(ctx, k.ID()); r.ConfirmedAt > 0 {
			f.Sheet = &cardSheet{At: r.ConfirmedAt, By: r.By}
		}
	}
	for _, a := range s.st.MachinesListen(ctx) {
		f.Listen = append(f.Listen, a.String())
	}
	managed, operator, targets := s.st.UpdateFacts(ctx)
	f.Updates.Managed, f.Updates.Targets = managed, append(f.Updates.Targets, targets...)
	if operator != 0 {
		f.Updates.Operator = s.st.AccountName(ctx, operator)
	}
	for _, id := range s.st.Admins(ctx) {
		f.Admins = append(f.Admins, s.st.AccountName(ctx, id))
	}
	return f
}

func (s *server) adminCard(ctx context.Context) (adminCardOut, error) {
	c, err := s.st.AdminCard(ctx)
	return adminCardOut{AdminCard: c, Facts: s.cardFacts(ctx)}, err
}

func (s *server) adminCardGet(w http.ResponseWriter, r *http.Request) {
	c, err := s.adminCard(r.Context())
	if err != nil {
		serverErr(w, err)
		return
	}
	c.Viewer = member(r).DisplayName
	writeJSON(w, http.StatusOK, c)
}

func (s *server) adminCardPut(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Fields map[string]store.CardEdit `json:"fields"`
	}
	if !readJSON(w, r, &req) {
		return
	}
	err := s.st.SetAdminCard(r.Context(), s.actor(r), req.Fields)
	var fe *store.CardFieldError
	if errors.As(err, &fe) {
		status := http.StatusBadRequest
		if errors.Is(err, store.ErrCardStale) {
			status = http.StatusConflict
		}
		writeJSON(w, status, map[string]any{"error": fe.Err.Error(), "field": fe.Field})
		return
	}
	if err != nil {
		serverErr(w, err)
		return
	}
	s.adminViewChanged()
	s.adminCardGet(w, r)
}

func (s *server) adminCardCheck(w http.ResponseWriter, r *http.Request) {
	if err := s.st.CheckAdminCard(r.Context(), s.actor(r)); err != nil {
		serverErr(w, err)
		return
	}
	s.adminViewChanged()
	s.adminCardGet(w, r)
}
