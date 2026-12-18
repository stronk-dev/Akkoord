package server

import (
	"context"
	"errors"
	"log/slog"
	"net/http"
	"time"

	"github.com/stronk-dev/akkoord/internal/store"
)

// Band opheffen (store/bandclose.go, docs/DESIGN.md §10.2e):
//
//	GET    /api/band/opheffen   lid: the state (phase, who agreed, the export, the date)
//	POST   /api/band/opheffen   lid: propose (after a fresh band export) or agree
//	DELETE /api/band/opheffen   lid: say no to the proposal, or undo within the 30 days
//
// POST and DELETE pass the read-only gate (restGate): a resting band can be
// closed, and a closing band is read-only. The admin undoes it in Beheer by
// setting the band active (store.SetBandStatus). A sweep every minute deletes
// the bands whose 30 days are over.

func (s *server) bandCloseRoutes(mux *http.ServeMux) {
	mux.Handle("GET /api/band/opheffen", s.auth(s.getBandClose))
	mux.Handle("POST /api/band/opheffen", s.auth(s.agreeBandClose))
	mux.Handle("DELETE /api/band/opheffen", s.auth(s.cancelBandClose))
	go s.sweepClosures()
}

func (s *server) getBandClose(w http.ResponseWriter, r *http.Request) {
	c, err := s.st.ClosureOf(r.Context(), member(r))
	if err != nil {
		serverErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, c)
}

func (s *server) agreeBandClose(w http.ResponseWriter, r *http.Request) {
	m := member(r)
	before, _ := s.st.ClosureOf(r.Context(), m)
	started, err := s.st.AgreeClose(r.Context(), m)
	switch {
	case errors.Is(err, store.ErrExportFirst):
		writeJSON(w, http.StatusConflict, map[string]any{"error": err.Error(), "export": true})
		return
	case errors.Is(err, store.ErrClosing):
		writeJSON(w, http.StatusConflict, map[string]any{"error": err.Error(), "closing": true})
		return
	case errors.Is(err, store.ErrResting):
		writeJSON(w, http.StatusConflict, map[string]any{"error": "the band is read-only for another reason", "readonly": true})
		return
	case errors.Is(err, store.ErrForbidden):
		writeErr(w, http.StatusForbidden, "the lids decide")
		return
	case err != nil:
		serverErr(w, err)
		return
	}
	c, err := s.st.ClosureOf(r.Context(), m)
	if err != nil {
		serverErr(w, err)
		return
	}
	switch {
	case started:
		day := time.UnixMilli(c.WipeAt).Format("2-1-2006")
		s.tellBand(r, "Alle leden zijn akkoord: de band wordt op "+day+" opgeheven. Tot dan is alles alleen-lezen en kan elk lid het terugdraaien (Band → Bandinstellingen). Daarna wordt alles van de band gewist: liedjes, setlijsten, de planner, opnames, foto's en video's, en alle kanalen. Wil je iets bewaren? Download dan je eigen gegevens onder Ik → Instellingen → Je gegevens en hulp.",
			"De band wordt op "+day+" opgeheven. Tot dan kun je alles nog lezen en beluisteren; daarna verdwijnt de band, ook uit je lijst met bands.",
			m.Workspace.Name+" wordt op "+day+" opgeheven. Wat ze hier deelden verdwijnt dan; hun berichten blijven, onder de naam van wie ze schreef. Deze ruimte blijft voor de andere bands.")
		ms, _ := s.st.Members(r.Context(), m.Workspace.ID)
		ids := make([]int64, 0, len(ms))
		for _, x := range ms {
			ids = append(ids, x.ID)
		}
		s.lineupChanged(r, ids...)
		s.adminChanged()
	case before.Phase == "":
		s.tellLids(r, m.DisplayName+" stelt voor de band op te heffen. Dat gaat alleen door als elk lid akkoord is (Band → Bandinstellingen → Band opheffen). Daarna is er 30 dagen bedenktijd.")
		s.lineupChanged(r)
	default:
		s.lineupChanged(r)
	}
	writeJSON(w, http.StatusOK, map[string]any{"state": c, "started": started})
}

func (s *server) cancelBandClose(w http.ResponseWriter, r *http.Request) {
	m := member(r)
	undone, err := s.st.CancelClose(r.Context(), m)
	switch {
	case errors.Is(err, store.ErrNotFound):
		writeErr(w, http.StatusNotFound, "nothing to undo")
		return
	case errors.Is(err, store.ErrForbidden):
		writeErr(w, http.StatusForbidden, "the lids decide")
		return
	case err != nil:
		serverErr(w, err)
		return
	}
	if undone {
		s.tellBand(r, m.DisplayName+" heeft het opheffen teruggedraaid. De band blijft bestaan, alles is weer zoals het was.",
			"De band wordt toch niet opgeheven.",
			m.Workspace.Name+" wordt toch niet opgeheven.")
		ms, _ := s.st.Members(r.Context(), m.Workspace.ID)
		ids := make([]int64, 0, len(ms))
		for _, x := range ms {
			ids = append(ids, x.ID)
		}
		s.lineupChanged(r, ids...)
		s.adminChanged()
	} else {
		s.tellLids(r, m.DisplayName+" wil de band niet opheffen. Het voorstel is van tafel.")
		s.lineupChanged(r)
	}
	c, err := s.st.ClosureOf(r.Context(), m)
	if err != nil {
		serverErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"state": c, "undone": undone})
}

// firstChannel: the band's first open channel of scope (band, internal or
// aanhang), 0 when there is none.
func (s *server) firstChannel(ctx context.Context, ws int64, scope string) int64 {
	var conv int64
	s.st.DB.QueryRowContext(ctx, `SELECT id FROM conversations WHERE workspace_id = ? AND scope = ? AND kind = 'channel' AND archived_at IS NULL ORDER BY id LIMIT 1`, ws, scope).Scan(&conv)
	return conv
}

// say posts text as m in conv and pings whoever reads it.
func (s *server) say(r *http.Request, m store.Member, conv int64, text string) {
	s.sayAs(r, m, conv, text, false)
}

// sayAs: say, and with asBand the line is the band's (named as the band, and
// it goes with the band when it is wiped; a person's own words stay).
func (s *server) sayAs(r *http.Request, m store.Member, conv int64, text string, asBand bool) {
	if conv == 0 {
		return
	}
	msg, err := s.st.AddMessage(r.Context(), m, store.Message{Conv: conv, Body: text})
	if err != nil {
		return
	}
	if asBand {
		s.st.DB.ExecContext(r.Context(), `UPDATE messages SET as_band = 1 WHERE id = ?`, msg.ID)
	}
	if c, err := s.st.Conv(r.Context(), m, conv); err == nil {
		s.pingConv(r, c)
	}
}

// speaker: the requesting member with their current tier.
func (s *server) speaker(r *http.Request) store.Member {
	m := member(r)
	if t, err := s.st.TierOf(r.Context(), m.ID); err == nil {
		m.Tier = t
	}
	return m
}

// tellLids: a line in the lids' own channel (Alleen leden), else the band's.
func (s *server) tellLids(r *http.Request, text string) {
	m := s.speaker(r)
	conv := s.firstChannel(r.Context(), m.Workspace.ID, "internal")
	if conv == 0 {
		conv = s.firstChannel(r.Context(), m.Workspace.ID, "band")
	}
	s.say(r, m, conv, text)
}

// tellBand: the band channel (lids and invallers), the aanhang channel and
// every space the band shares with other bands each get their own line.
func (s *server) tellBand(r *http.Request, band, aanhang, space string) {
	ctx := r.Context()
	m := s.speaker(r)
	s.say(r, m, s.firstChannel(ctx, m.Workspace.ID, "band"), band)
	s.say(r, m, s.firstChannel(ctx, m.Workspace.ID, "aanhang"), aanhang)
	rows, err := s.st.DB.QueryContext(ctx, `SELECT (SELECT c.id FROM conversations c WHERE c.space_id = b.space_id AND c.kind = 'channel' AND c.archived_at IS NULL ORDER BY c.id LIMIT 1)
		FROM space_bands b WHERE b.workspace_id = ? AND NOT EXISTS (SELECT 1 FROM direct_pairs d WHERE d.space_id = b.space_id)
		AND EXISTS (SELECT 1 FROM space_bands o WHERE o.space_id = b.space_id AND o.workspace_id != b.workspace_id)`, m.Workspace.ID)
	if err != nil {
		return
	}
	var convs []int64
	for rows.Next() {
		var c *int64
		if rows.Scan(&c) == nil && c != nil {
			convs = append(convs, *c)
		}
	}
	rows.Close()
	for _, c := range convs {
		s.sayAs(r, m, c, space, true)
	}
}

// ---------- the sweep ----------

func (s *server) sweepClosures() {
	s.runCloseSweep(contextBG())
	t := time.NewTicker(time.Minute)
	defer t.Stop()
	for {
		select {
		case <-s.streams.closing:
			return
		case <-t.C:
			s.runCloseSweep(contextBG())
		}
	}
}

// runCloseSweep deletes every band whose 30 days are over.
func (s *server) runCloseSweep(ctx context.Context) {
	due, err := s.st.DueClosures(ctx)
	if err != nil {
		if ctx.Err() == nil {
			slog.Error("band closures", "err", err)
		}
		return
	}
	for _, ws := range due {
		if err := s.wipeBand(ctx, ws); err != nil && ctx.Err() == nil {
			slog.Error("band closure", "band", ws, "err", err)
		}
	}
}

// wipeBand: the band's photos and videos (rows, files and jobs), then the
// band itself (store.WipeBand: the workspace cascade), then the files the
// cascade left as receipts: recordings and their derivatives, Partijen and
// takes. Copies on operator storage follow through the placement sweep.
// Open streams of the band's members close; their pages reload their bands.
func (s *server) wipeBand(ctx context.Context, ws int64) error {
	if !s.st.Closing(ctx, ws) {
		return nil
	}
	if s.media != nil { // without a media folder the rows simply cascade
		media, err := s.st.AllBandMedia(ctx, ws)
		if err != nil {
			return err
		}
		for _, it := range media {
			s.dropMedia(ctx, it)
		}
	}
	w, err := s.st.WipeBand(ctx, ws)
	if err != nil {
		return err
	}
	s.sweepDeletedRecordings(ctx)
	s.sweepTakeFiles(ctx)
	s.cleanRetiredParts(ctx, false)
	accts := map[int64]bool{}
	for id, acct := range w.Members {
		s.hub.disconnect(id)
		if acct != 0 {
			accts[acct] = true
		}
	}
	for acct := range accts {
		s.hub.publishAccount(acct, liveEvent{Type: "changed", Topic: "bands"})
	}
	s.adminChanged()
	slog.Info("band closed", "band", ws)
	return nil
}
