package server

import (
	"context"
	"errors"
	"net/http"

	"github.com/stronk-dev/akkoord/internal/store"
)

// Vrij voor invalwerk (E94, DESIGN §10.11, UX §4x; the rules are
// store/invallerfree.go). The person on the invallerlijst marks dates free
// for dep work in Ik → Muzikantkaart → Invallerlijst; a lid of any band sees
// the marked days that are still free on the card (Scene → Muzikanten and
// the musician's page) and can filter by one; Invaller zoeken asks them first.
//
//	GET    /api/me/invaller              also {free: [{id, from, to, busy}], free_max}
//	POST   /api/me/invaller/vrij         {from, to?}  mark a day or a range (merged)
//	DELETE /api/me/invaller/vrij/{id}    remove one range
//	DELETE /api/me/invaller/vrij         remove all
//	(each answers {free})

func (s *server) invalFreeRoutes(mux *http.ServeMux) {
	mux.Handle("POST /api/me/invaller/vrij", s.auth(s.addInvalFree))
	mux.Handle("DELETE /api/me/invaller/vrij/{id}", s.auth(s.deleteInvalFree))
	mux.Handle("DELETE /api/me/invaller/vrij", s.auth(s.deleteInvalFree))
}

func (s *server) addInvalFree(w http.ResponseWriter, r *http.Request) {
	var req struct{ From, To string }
	if !readJSON(w, r, &req) {
		return
	}
	ctx, m := r.Context(), member(r)
	if c := s.invalMay(ctx, m, "list"); !c.OK {
		prikRefused(w, c)
		return
	}
	switch err := s.st.AddFreeRange(ctx, m.Account, req.From, req.To); {
	case errors.Is(err, store.ErrFreeRange):
		writeJSON(w, http.StatusBadRequest, map[string]any{"error": err.Error(), "code": "range", "message": "Kies een dag vanaf vandaag, of een reeks van hoogstens 62 dagen binnen een jaar."})
	case errors.Is(err, store.ErrFreeList):
		writeJSON(w, http.StatusConflict, map[string]any{"error": err.Error(), "code": "list", "message": "Zet eerst een instrument aan op de invallerlijst."})
	case errors.Is(err, store.ErrFreeMax):
		writeJSON(w, http.StatusConflict, map[string]any{"error": err.Error(), "code": "max", "message": "Je hebt al 24 reeksen. Haal er eerst een weg."})
	case err != nil:
		serverErr(w, err)
	default:
		writeJSON(w, http.StatusOK, map[string]any{"free": s.st.FreeRanges(ctx, m.Account)})
	}
}

func (s *server) deleteInvalFree(w http.ResponseWriter, r *http.Request) {
	ctx, m := r.Context(), member(r)
	var id int64
	if r.PathValue("id") != "" {
		var ok bool
		if id, ok = pathID(w, r); !ok {
			return
		}
	}
	if err := s.st.DeleteFreeRange(ctx, m.Account, id); err != nil {
		storeErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"free": s.st.FreeRanges(ctx, m.Account)})
}

// fillFree adds the free days to cards viewer m may see them on: the
// holder's own card, and every card for a lid (the tier that may ask, invalMay).
func (s *server) fillFree(ctx context.Context, m store.Member, cs []store.PublicCard) {
	lid := tierMay(m.Tier, ruleBeheer)
	var who map[int64]bool
	for i := range cs {
		if !cs[i].Mine && !lid {
			continue
		}
		if who == nil {
			who = s.st.FreeAccounts(ctx)
		}
		if who[cs[i].Acct] {
			cs[i].Free = s.st.FreeShownTo(ctx, m, cs[i].Acct)
		}
	}
}
