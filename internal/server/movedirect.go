package server

import (
	"context"
	"crypto/ed25519"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/stronk-dev/akkoord/internal/fed"
	"github.com/stronk-dev/akkoord/internal/store"
)

// Direct hand-off between two servers (V16, product/V09/design.md §9.2,
// AGENTS.md rule 5 "Band moves"). When both admins entered each other's
// address for a move, a tap on Versturen sends that move's statements and,
// from the old server, the bundle to that one origin as signed requests
// (fed.PostSigned, RFC 9421 with this server's identity key). Nothing else:
// no background requests, no retries without a new tap, no redirects
// followed. The receiver takes a request only when it is signed by the key
// its own admin pinned for that address, for a move it expects, within the
// size caps, and keeps the statement for its admin, who still confirms the
// step and types the code where the file route asks for one. The files stay
// the fallback: every step can still be carried by hand.
//
// The other server (signed, no session):
//
//	POST /api/fed/move/{move}/verhuisbrief   new server: only from the address and key its admin is waiting for
//	POST /api/fed/move/{move}/bundle?at=N&size=S&sha256=H   new server: one chunk, in order, after the verhuisbrief
//	POST /api/fed/move/{move}/ontvangstbewijs|weigering     old server: for its fenced move
//	POST /api/fed/move/{move}/vrijgave|afbreking            new server: for its received move
//
// Admin (Beheer → Bands → Verhuizen en ontvangen):
//
//	POST   /api/admin/moves/{move}/link       {origin}: the other server's address for this move (pins its key)
//	DELETE /api/admin/moves/{move}/link       Loskoppelen
//	POST   /api/admin/moves/{move}/send       Versturen: one attempt, in the background of this tap
//	POST   /api/admin/moves/{move}/inbox/{kind}  {code}: apply a statement that arrived
//	POST   /api/admin/move-expected           {origin}: wait for a band from that address (pins its key)
//	DELETE /api/admin/move-expected/{id}      Niet meer verwachten
//	POST   /api/admin/move-expected/{id}/receive {code}: receive what arrived, with the verhuiscode

// MoveDirectChunk is the size of one signed chunk of the bundle (at most
// fed.MaxSignedBody; tests make it small).
var MoveDirectChunk = fed.MaxSignedBody

// MoveDirectBundleMax caps the bundle a server takes directly (it holds
// a band's recordings; larger ones go as a file).
const MoveDirectBundleMax int64 = 64 << 30

// moveStatementMax caps one statement that arrives.
const moveStatementMax = 64 << 10

// movePost: the signed request (tests may swap it).
var movePost = func(ctx context.Context, origin, path string, body []byte, key *fed.ServerKey) (int, []byte, error) {
	return fed.PostSigned(ctx, origin, path, body, key, nil)
}

type moveDirect struct {
	once     sync.Once
	verifier *fed.Verifier
	mu       sync.Mutex // the sends, and the bundle chunks being written
	sends    map[string]*moveSend
}

// moveSend is one tap's attempt, kept in memory: a restart forgets it and
// the admin taps again.
type moveSend struct {
	State string   `json:"state"` // sending | sent | failed
	Have  int64    `json:"have,omitempty"`
	Size  int64    `json:"size,omitempty"`
	Error string   `json:"error,omitempty"` // not_expected | refused | unreachable | conflict | too_large | no_bundle
	Sent  []string `json:"sent"`
	At    int64    `json:"at"`
}

func (s *server) verifier() *fed.Verifier {
	s.direct.once.Do(func() {
		s.direct.verifier = &fed.Verifier{Origin: s.origin(), Nonces: fed.NewNonceCache(), Keys: func(ctx context.Context, host, keyID string) (ed25519.PublicKey, error) {
			pub, ok := s.st.PinnedKey(ctx, host, keyID)
			if !ok {
				return nil, errors.New("not a pinned key")
			}
			return pub, nil
		}}
		s.direct.sends = map[string]*moveSend{}
	})
	return s.direct.verifier
}

func (s *server) moveDirectRoutes(mux *http.ServeMux) {
	mux.HandleFunc("POST /api/fed/move/{move}/{kind}", s.fedMove)
}

func (s *server) moveDirectAdminRoutes(h map[string]http.HandlerFunc) {
	h["POST /api/admin/moves/{move}/link"] = s.adminLinkMove
	h["DELETE /api/admin/moves/{move}/link"] = s.adminUnlinkMove
	h["POST /api/admin/moves/{move}/send"] = s.adminSendMove
	h["POST /api/admin/moves/{move}/inbox/{kind}"] = s.adminApplyInbox
	h["POST /api/admin/move-expected"] = s.adminExpectMove
	h["DELETE /api/admin/move-expected/{id}"] = s.adminDropExpected
	h["POST /api/admin/move-expected/{id}/receive"] = s.adminReceiveExpected
}

func validMoveID(m string) bool {
	return len(m) == 32 && strings.Trim(m, "0123456789abcdef") == ""
}

func (s *server) directBundle(move string) string {
	return filepath.Join(s.moveDir, "direct", move+".zip")
}

// pinKey: one GET of origin's /.well-known/akkoord (rule 5, on this tap);
// want, when set, is the key the move already pinned.
func pinKey(ctx context.Context, origin, want string) (fed.DocKey, []byte, int, string) {
	d, err := moveFetch(ctx, origin)
	if err != nil {
		return fed.DocKey{}, nil, http.StatusBadGateway, err.Error()
	}
	var k fed.DocKey
	if want != "" {
		pub, err := d.Key(want, time.Now())
		if err != nil {
			return k, nil, http.StatusConflict, "key_mismatch"
		}
		return fed.DocKey{ID: want}, pub, 0, ""
	}
	k, ok := d.CurrentKey()
	if !ok {
		return k, nil, http.StatusBadGateway, "the server lists no key"
	}
	pub, err := base64.StdEncoding.DecodeString(k.Ed25519)
	if err != nil || len(pub) != ed25519.PublicKeySize || fed.KeyID(pub) != k.ID {
		return k, nil, http.StatusBadGateway, "the server lists no valid key"
	}
	return k, pub, 0, ""
}

// ---------- the admin's taps ----------

func (s *server) adminLinkMove(w http.ResponseWriter, r *http.Request) {
	var in struct {
		Origin string `json:"origin"`
	}
	if !readJSON(w, r, &in) {
		return
	}
	ctx := r.Context()
	mv, err := s.st.BandMoveByID(ctx, r.PathValue("move"))
	if err != nil || s.moveRun == nil {
		writeErr(w, http.StatusNotFound, "not found")
		return
	}
	origin, ok := s.bandMoveOrigin(in.Origin)
	if !ok || origin != mv.PeerOrigin {
		writeJSON(w, http.StatusBadRequest, map[string]any{"error": "this is not the other server of this move", "wrong_origin": true, "host": hostOf(mv.PeerOrigin)})
		return
	}
	want := mv.PeerKey
	if mv.Role == "source" && want == "" {
		if q, err := s.st.MoveRequestForMove(ctx, mv.Move); err == nil {
			want = q.TargetKey
		}
	}
	k, pub, code, why := pinKey(ctx, origin, want)
	if code != 0 {
		writeJSON(w, code, map[string]any{"error": why, "key_mismatch": why == "key_mismatch", "host": hostOf(origin)})
		return
	}
	if _, err := s.st.LinkMove(ctx, mv.Move, mv.Role, origin, k.ID, pub, s.actor(r).Account); err != nil {
		writeJSON(w, http.StatusConflict, map[string]any{"error": "this move already has another address"})
		return
	}
	s.st.LogMove(ctx, s.actor(r), "band_move_direct_link", mv.Move, hostOf(origin))
	s.adminChanged()
	writeJSON(w, http.StatusOK, map[string]any{"host": hostOf(origin), "key": k.ID})
}

func (s *server) adminUnlinkMove(w http.ResponseWriter, r *http.Request) {
	move := r.PathValue("move")
	if _, err := s.st.MoveLinkFor(r.Context(), move); err != nil {
		writeErr(w, http.StatusNotFound, "not found")
		return
	}
	if err := s.st.UnlinkMove(r.Context(), move); err != nil {
		serverErr(w, err)
		return
	}
	s.st.LogMove(r.Context(), s.actor(r), "band_move_direct_unlink", move, "")
	s.adminChanged()
	writeJSON(w, http.StatusOK, map[string]any{"ok": true})
}

func (s *server) adminExpectMove(w http.ResponseWriter, r *http.Request) {
	var in struct {
		Origin string `json:"origin"`
	}
	if !readJSON(w, r, &in) {
		return
	}
	if s.moveRun == nil || s.origin() == "" {
		writeErr(w, http.StatusServiceUnavailable, "moving a band needs this server's public address")
		return
	}
	origin, ok := s.bandMoveOrigin(in.Origin)
	if !ok {
		writeJSON(w, http.StatusBadRequest, map[string]any{"error": "not the address of another server", "wrong_origin": true})
		return
	}
	k, pub, code, why := pinKey(r.Context(), origin, "")
	if code != 0 {
		writeJSON(w, code, map[string]any{"error": why, "host": hostOf(origin)})
		return
	}
	l, err := s.st.ExpectMove(r.Context(), origin, k.ID, pub, s.actor(r).Account)
	if err != nil {
		serverErr(w, err)
		return
	}
	s.st.LogMove(r.Context(), s.actor(r), "band_move_direct_expect", hostOf(origin), k.ID)
	s.adminChanged()
	writeJSON(w, http.StatusOK, map[string]any{"id": l.ID, "host": hostOf(origin), "key": k.ID, "expires": l.ExpiresAt})
}

func (s *server) adminDropExpected(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	l, err := s.st.DropExpected(r.Context(), id)
	if err != nil {
		writeErr(w, http.StatusNotFound, "not found")
		return
	}
	if l.Move != "" && s.moveDir != "" {
		os.Remove(s.directBundle(l.Move))
	}
	s.st.LogMove(r.Context(), s.actor(r), "band_move_direct_unlink", hostOf(l.PeerOrigin), "")
	s.adminChanged()
	writeJSON(w, http.StatusOK, map[string]any{"ok": true})
}

// adminReceiveExpected: Ontvangen of what arrived directly, with the
// verhuiscode the band lead read out (as adminMoveReceive for files).
func (s *server) adminReceiveExpected(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	var in struct {
		Code string `json:"code"`
	}
	if !readJSON(w, r, &in) {
		return
	}
	ctx := r.Context()
	l, err := s.st.MoveLinkByID(ctx, id)
	if err != nil || l.Role != "target" || l.Move == "" || s.moveRun == nil || s.moveDir == "" {
		writeErr(w, http.StatusNotFound, "not found")
		return
	}
	offer, err := s.st.InboxFile(ctx, l.Move, "verhuisbrief")
	if err != nil || l.BundleSHA == "" {
		writeJSON(w, http.StatusConflict, map[string]any{"error": "the bundle has not arrived whole yet", "waiting": true})
		return
	}
	step, err := s.moveRun.Receive(ctx, []byte(offer.File), in.Code, s.directBundle(l.Move))
	if err != nil {
		writeJSON(w, http.StatusConflict, map[string]any{"error": err.Error()})
		return
	}
	s.st.InboxApplied(ctx, l.Move, "verhuisbrief")
	os.Remove(s.directBundle(l.Move))
	s.st.LogMove(ctx, s.actor(r), "band_move_received", step.Move, fmt.Sprintf("band %d, direct", step.Workspace))
	s.adminChanged()
	seats, _ := s.st.Seats(ctx, step.Workspace)
	writeJSON(w, http.StatusOK, map[string]any{"move": step.Move, "workspace": step.Workspace, "state": step.State, "seats": seats})
}

// adminApplyInbox: the admin confirms a statement that arrived directly.
func (s *server) adminApplyInbox(w http.ResponseWriter, r *http.Request) {
	var in struct {
		Code string `json:"code"`
	}
	if r.ContentLength != 0 && !readJSON(w, r, &in) {
		return
	}
	ctx := r.Context()
	move, kind := r.PathValue("move"), r.PathValue("kind")
	it, err := s.st.InboxFile(ctx, move, kind)
	if err != nil || it.AppliedAt != 0 || kind == "verhuisbrief" || s.moveRun == nil {
		writeErr(w, http.StatusNotFound, "not found")
		return
	}
	code, out := s.applyStatement(ctx, s.actor(r), []byte(it.File), in.Code)
	if code == http.StatusOK {
		s.st.InboxApplied(ctx, move, kind)
	}
	writeJSON(w, code, out)
}

// toSend: what this server has for the other one in the move's state.
func (s *server) toSend(mv store.BandMoveRec) []string {
	switch {
	case mv.Role == "source" && mv.State == store.MoveFenced && mv.Offer != "":
		return []string{"verhuisbrief", "bundle"}
	case mv.Role == "source" && mv.State == store.MoveReleased && mv.Release != "":
		return []string{"vrijgave"}
	case mv.Role == "source" && mv.State == store.MoveActive && mv.Abort != "":
		return []string{"afbreking"}
	case mv.Role == "target" && mv.Receipt != "" && mv.State == store.MoveAccepted:
		return []string{"ontvangstbewijs"}
	case mv.Role == "target" && mv.Decline != "":
		return []string{"weigering"}
	case mv.Role == "target" && mv.State == store.MoveHome && s.pageToTell(context.Background(), mv):
		return []string{"openbaar"}
	}
	return nil
}

func statementOf(mv store.BandMoveRec, kind string) string {
	if kind == "openbaar" {
		return openbaarBody(mv.Move)
	}
	return map[string]string{"verhuisbrief": mv.Offer, "vrijgave": mv.Release, "afbreking": mv.Abort, "ontvangstbewijs": mv.Receipt, "weigering": mv.Decline}[kind]
}

// ---------- the band page is public on the new server ----------

// The followers' last mail on the old server waits until the band page is
// public here, at most 30 days (the band leader's decision of 25 Dec 2026,
// "Mail wacht"). When a lid switches the page on, this server says so to
// the old one with one signed request of that move, to the address its
// admin entered for it (the move link), and only when there is one; the
// admin's Versturen sends it again when that attempt failed. Its body is
// the move id and nothing else. Without a link, or when nobody switches
// the page on, the old server sends the mails after 30 days anyway.

func openbaarBody(move string) string {
	return `{"kind":"openbaar","move":"` + move + `"}`
}

// pageToTell: band page of mv's band is public here and the old server
// has not taken the word yet (within the wait).
func (s *server) pageToTell(ctx context.Context, mv store.BandMoveRec) bool {
	if s.publicOff || !slices.Contains(s.st.MovesToTell(ctx, mv.Workspace), mv.Move) {
		return false
	}
	var on bool
	s.st.DB.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM band_pages WHERE workspace_id = ? AND public_on = 1 AND public_slug IS NOT NULL)`, mv.Workspace).Scan(&on)
	return on
}

// tellPagePublic: after a lid switched band ws's page on, one attempt per
// move that brought the band here, in the background of that tap.
func (s *server) tellPagePublic(ctx context.Context, ws int64) {
	for _, move := range s.st.MovesToTell(ctx, ws) {
		mv, err := s.st.BandMoveByID(ctx, move)
		if err != nil || !s.pageToTell(ctx, mv) {
			continue
		}
		l, err := s.st.MoveLinkFor(ctx, move)
		if err != nil || l.Role != "target" {
			continue // no address for this move: the old server waits its 30 days
		}
		go func() {
			ctx := context.Background()
			key, err := (&fed.Keys{DB: s.st.DB}).Current(ctx)
			if err != nil || s.origin() == "" {
				return
			}
			key.Host = fed.HostOf(s.origin())
			code, _, err := movePost(ctx, l.PeerOrigin, "/api/fed/move/"+move+"/openbaar", []byte(openbaarBody(move)), key)
			if err == nil && code == http.StatusOK {
				s.st.PublicTold(ctx, move)
				s.st.LogMove(ctx, store.Actor{Name: "Akkoord"}, "band_move_page_told", move, hostOf(l.PeerOrigin))
				s.adminChanged()
			}
		}()
	}
}

// fedPublic: the new server says the band page of move is public there.
func (s *server) fedPublic(w http.ResponseWriter, r *http.Request, host, keyID, move string, body []byte) {
	ctx := r.Context()
	l, err := s.st.MoveLinkFor(ctx, move)
	mv, merr := s.st.BandMoveByID(ctx, move)
	if err != nil || merr != nil || hostOf(l.PeerOrigin) != host || l.PeerKey != keyID || l.Role != "source" || mv.Role != "source" {
		writeErr(w, http.StatusNotFound, "not expected")
		return
	}
	var in struct{ Kind, Move string }
	if json.Unmarshal(body, &in) != nil || in.Kind != "openbaar" || in.Move != move {
		writeErr(w, http.StatusBadRequest, "not this statement")
		return
	}
	ok, err := s.st.PeerPublic(ctx, move)
	if err != nil || !ok {
		writeErr(w, http.StatusNotFound, "not expected")
		return
	}
	s.st.LogMove(ctx, store.Actor{Name: host}, "band_move_page_public", move, "")
	s.adminChanged() // the next mail round sends the last mails
	writeJSON(w, http.StatusOK, map[string]any{"ok": true})
}

// adminSendMove: Versturen. One attempt per tap; the page shows how far it got.
func (s *server) adminSendMove(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	s.verifier()
	mv, err := s.st.BandMoveByID(ctx, r.PathValue("move"))
	if err != nil || s.moveRun == nil {
		writeErr(w, http.StatusNotFound, "not found")
		return
	}
	l, err := s.st.MoveLinkFor(ctx, mv.Move)
	if err != nil {
		writeJSON(w, http.StatusConflict, map[string]any{"error": "enter the other server's address for this move first", "no_link": true})
		return
	}
	items := s.toSend(mv)
	if len(items) == 0 {
		writeJSON(w, http.StatusConflict, map[string]any{"error": "nothing to send in this state", "nothing": true})
		return
	}
	s.direct.mu.Lock()
	if cur := s.direct.sends[mv.Move]; cur != nil && cur.State == "sending" {
		s.direct.mu.Unlock()
		writeJSON(w, http.StatusAccepted, map[string]any{"send": cur})
		return
	}
	snd := &moveSend{State: "sending", Sent: []string{}, At: time.Now().Unix()}
	s.direct.sends[mv.Move] = snd
	s.direct.mu.Unlock()
	s.st.LogMove(ctx, s.actor(r), "band_move_direct_send", mv.Move, strings.Join(items, ","))
	go s.runSend(mv, l, items, snd)
	writeJSON(w, http.StatusAccepted, map[string]any{"send": *snd})
}

func (s *server) setSend(snd *moveSend, f func(*moveSend)) {
	s.direct.mu.Lock()
	f(snd)
	s.direct.mu.Unlock()
}

func sendError(code int, err error) string {
	switch {
	case err != nil:
		return "unreachable"
	case code == http.StatusNotFound || code == http.StatusUnauthorized:
		// 401: the other server has not pinned this server's key, so its
		// admin has not entered this address (or the move ended there).
		return "not_expected"
	case code == http.StatusConflict:
		return "conflict"
	case code == http.StatusRequestEntityTooLarge:
		return "too_large"
	}
	return "refused"
}

// runSend makes the requests of one tap, in order, and stops at the first
// that fails. Never again by itself.
func (s *server) runSend(mv store.BandMoveRec, l store.MoveLink, items []string, snd *moveSend) {
	ctx := context.Background()
	fail := func(why string) {
		s.setSend(snd, func(x *moveSend) { x.State, x.Error = "failed", why })
		s.adminChanged()
	}
	key, err := (&fed.Keys{DB: s.st.DB}).Current(ctx)
	if err != nil || s.origin() == "" {
		fail("refused")
		return
	}
	key.Host = fed.HostOf(s.origin())
	base := "/api/fed/move/" + mv.Move + "/"
	for _, kind := range items {
		if kind == "bundle" {
			if why := s.sendBundle(ctx, mv, l, key, snd); why != "" {
				fail(why)
				return
			}
		} else {
			code, _, err := movePost(ctx, l.PeerOrigin, base+kind, []byte(statementOf(mv, kind)), key)
			if err != nil || code != http.StatusOK {
				fail(sendError(code, err))
				return
			}
		}
		if kind == "openbaar" {
			s.st.PublicTold(ctx, mv.Move)
		}
		s.setSend(snd, func(x *moveSend) { x.Sent = append(x.Sent, kind) })
	}
	s.setSend(snd, func(x *moveSend) { x.State = "sent" })
	s.adminChanged()
}

// sendBundle sends the packed bundle in signed chunks from where the other
// server says it is; it never restarts a stalled transfer by itself.
func (s *server) sendBundle(ctx context.Context, mv store.BandMoveRec, l store.MoveLink, key *fed.ServerKey, snd *moveSend) string {
	p := s.bundlePath(ctx, mv)
	f, err := os.Open(p)
	if p == "" || err != nil {
		return "no_bundle"
	}
	defer f.Close()
	fi, err := f.Stat()
	if err != nil || fi.Size() == 0 {
		return "no_bundle"
	}
	size := fi.Size()
	h := sha256.New()
	if _, err := io.Copy(h, f); err != nil {
		return "no_bundle"
	}
	sum := hex.EncodeToString(h.Sum(nil))
	s.setSend(snd, func(x *moveSend) { x.Size = size })
	chunk := MoveDirectChunk
	if chunk <= 0 || chunk > fed.MaxSignedBody {
		chunk = fed.MaxSignedBody
	}
	buf := make([]byte, chunk)
	var at int64
	for {
		n, err := f.ReadAt(buf, at)
		if err != nil && !errors.Is(err, io.EOF) {
			return "no_bundle"
		}
		path := fmt.Sprintf("/api/fed/move/%s/bundle?at=%d&size=%d&sha256=%s", mv.Move, at, size, sum)
		code, raw, perr := movePost(ctx, l.PeerOrigin, path, buf[:n], key)
		var ans struct {
			Have     *int64 `json:"have"`
			Complete bool   `json:"complete"`
		}
		json.Unmarshal(raw, &ans)
		switch {
		case perr == nil && code == http.StatusOK && ans.Complete:
			s.setSend(snd, func(x *moveSend) { x.Have = size })
			return ""
		case perr == nil && (code == http.StatusOK || code == http.StatusConflict) && ans.Have != nil && *ans.Have != at && *ans.Have >= 0 && *ans.Have <= size:
			at = *ans.Have // the next chunk, or where the other server is
		default:
			return sendError(code, perr)
		}
		s.setSend(snd, func(x *moveSend) { x.Have = at })
	}
}

// ---------- what arrives ----------

func (s *server) fedMove(w http.ResponseWriter, r *http.Request) {
	move, kind := r.PathValue("move"), r.PathValue("kind")
	limit := int64(moveStatementMax)
	if kind == "bundle" {
		limit = int64(fed.MaxSignedBody)
	}
	if s.moveRun == nil || s.origin() == "" || !validMoveID(move) {
		writeErr(w, http.StatusNotFound, "not expected")
		return
	}
	if r.ContentLength > limit {
		writeErr(w, http.StatusRequestEntityTooLarge, "too large")
		return
	}
	host, keyID, err := s.verifier().Verify(r)
	if err != nil {
		if strings.Contains(err.Error(), "larger than") {
			writeErr(w, http.StatusRequestEntityTooLarge, "too large")
			return
		}
		writeErr(w, http.StatusUnauthorized, "not signed by a key this server expects")
		return
	}
	body, _ := io.ReadAll(r.Body)
	if int64(len(body)) > limit {
		writeErr(w, http.StatusRequestEntityTooLarge, "too large")
		return
	}
	ctx := r.Context()
	from := store.Actor{Name: host}
	switch kind {
	case "verhuisbrief":
		s.fedOffer(w, r, host, keyID, move, body)
	case "bundle":
		s.fedBundle(w, r, host, keyID, move, body)
	case "openbaar":
		s.fedPublic(w, r, host, keyID, move, body)
	case "ontvangstbewijs", "weigering", "vrijgave", "afbreking":
		l, err := s.st.MoveLinkFor(ctx, move)
		mv, merr := s.st.BandMoveByID(ctx, move)
		if err != nil || merr != nil || hostOf(l.PeerOrigin) != host || l.PeerKey != keyID || l.Role != mv.Role {
			writeErr(w, http.StatusNotFound, "not expected")
			return
		}
		ok := false
		switch kind {
		case "ontvangstbewijs", "weigering":
			ok = mv.Role == "source" && mv.State == store.MoveFenced
		case "vrijgave":
			ok = mv.Role == "target" && mv.State == store.MoveAccepted
		case "afbreking":
			ok = mv.Role == "target" && (mv.State == store.MoveReceived || mv.State == store.MoveAccepted)
		}
		if !ok {
			writeErr(w, http.StatusNotFound, "not expected")
			return
		}
		if k, m := statementHead(body); k != kind || m != move {
			writeErr(w, http.StatusBadRequest, "not this statement")
			return
		}
		again, err := s.st.PutInbox(ctx, move, kind, string(body))
		if err != nil {
			writeErr(w, http.StatusConflict, "another statement of this kind arrived before")
			return
		}
		if !again {
			s.st.LogMove(ctx, from, "band_move_direct_in", move, kind)
			s.adminChanged()
		}
		writeJSON(w, http.StatusOK, map[string]any{"ok": true})
	default:
		writeErr(w, http.StatusNotFound, "not expected")
	}
}

// fedOffer: a verhuisbrief from the address the admin is waiting for, for
// this server, from the pinned key, before it expires.
func (s *server) fedOffer(w http.ResponseWriter, r *http.Request, host, keyID, move string, body []byte) {
	ctx := r.Context()
	l, err := s.st.MoveLinkFor(ctx, move)
	if err != nil {
		l, err = s.st.WaitingLink(ctx, host)
	}
	if err != nil || l.Role != "target" || hostOf(l.PeerOrigin) != host || l.PeerKey != keyID || l.Move != "" && l.Move != move {
		writeErr(w, http.StatusNotFound, "not expected")
		return
	}
	if _, err := s.st.BandMoveByID(ctx, move); err == nil {
		writeJSON(w, http.StatusOK, map[string]any{"ok": true, "received": true})
		return
	}
	o, err := s.moveRun.OfferInfo(body)
	self, _ := fed.CheckOrigin(s.origin())
	if err != nil || o.Move != move || o.Target != self || o.Source != l.PeerOrigin || o.SourceKey != l.PeerKey || o.AcceptUntil <= time.Now().Unix() {
		writeErr(w, http.StatusNotFound, "not expected")
		return
	}
	if l.Move == "" {
		if err := s.st.BindExpected(ctx, l.ID, move); err != nil {
			writeErr(w, http.StatusConflict, "already bound")
			return
		}
	}
	again, err := s.st.PutInbox(ctx, move, "verhuisbrief", string(body))
	if err != nil {
		writeErr(w, http.StatusConflict, "another verhuisbrief arrived before")
		return
	}
	if !again {
		s.st.LogMove(ctx, store.Actor{Name: host}, "band_move_direct_in", move, "verhuisbrief")
		s.adminChanged()
	}
	writeJSON(w, http.StatusOK, map[string]any{"ok": true})
}

// fedBundle: one chunk of the bundle, in order, after the verhuisbrief.
func (s *server) fedBundle(w http.ResponseWriter, r *http.Request, host, keyID, move string, body []byte) {
	ctx := r.Context()
	l, err := s.st.MoveLinkFor(ctx, move)
	if err != nil || l.Role != "target" || hostOf(l.PeerOrigin) != host || l.PeerKey != keyID || s.moveDir == "" {
		writeErr(w, http.StatusNotFound, "not expected")
		return
	}
	if _, err := s.st.InboxFile(ctx, move, "verhuisbrief"); err != nil {
		writeErr(w, http.StatusNotFound, "not expected")
		return
	}
	if _, err := s.st.BandMoveByID(ctx, move); err == nil {
		writeJSON(w, http.StatusOK, map[string]any{"complete": true})
		return
	}
	q := r.URL.Query()
	at, err1 := strconv.ParseInt(q.Get("at"), 10, 64)
	size, err2 := strconv.ParseInt(q.Get("size"), 10, 64)
	if err1 != nil || err2 != nil || at < 0 || size <= 0 {
		writeErr(w, http.StatusBadRequest, "at and size")
		return
	}
	if size > MoveDirectBundleMax {
		writeErr(w, http.StatusRequestEntityTooLarge, "the bundle is larger than this server takes directly: send it as a file")
		return
	}
	s.direct.mu.Lock()
	defer s.direct.mu.Unlock()
	if l, err = s.st.MoveLinkFor(ctx, move); err != nil {
		writeErr(w, http.StatusNotFound, "not expected")
		return
	}
	if l.BundleSize != 0 && size != l.BundleSize {
		writeJSON(w, http.StatusConflict, map[string]any{"error": "another size than before", "have": l.BundleHave})
		return
	}
	if l.BundleSHA != "" {
		writeJSON(w, http.StatusOK, map[string]any{"have": l.BundleHave, "complete": true})
		return
	}
	switch {
	case at < l.BundleHave:
		writeJSON(w, http.StatusOK, map[string]any{"have": l.BundleHave})
		return
	case at > l.BundleHave:
		writeJSON(w, http.StatusConflict, map[string]any{"error": "not where the bundle is", "have": l.BundleHave})
		return
	case len(body) == 0 || at+int64(len(body)) > size:
		writeErr(w, http.StatusBadRequest, "a chunk past the size")
		return
	}
	dir := filepath.Dir(s.directBundle(move))
	if err := os.MkdirAll(dir, 0o700); err != nil {
		serverErr(w, err)
		return
	}
	f, err := os.OpenFile(s.directBundle(move), os.O_CREATE|os.O_WRONLY, 0o600)
	if err != nil {
		serverErr(w, err)
		return
	}
	// What a killed write left past the recorded end goes first.
	err = f.Truncate(at)
	if err == nil {
		_, err = f.WriteAt(body, at)
	}
	if cerr := f.Close(); err == nil {
		err = cerr
	}
	if err != nil {
		serverErr(w, err)
		return
	}
	have, sum := at+int64(len(body)), ""
	if have == size {
		got, err := fileSHA(s.directBundle(move))
		if err != nil || got != strings.ToLower(q.Get("sha256")) {
			os.Remove(s.directBundle(move))
			s.st.BundleProgress(ctx, l.ID, 0, 0, "")
			writeJSON(w, http.StatusConflict, map[string]any{"error": "the bundle did not arrive whole: send it again", "have": 0})
			return
		}
		sum = got
	}
	if err := s.st.BundleProgress(ctx, l.ID, size, have, sum); err != nil {
		serverErr(w, err)
		return
	}
	if sum != "" {
		s.st.LogMove(ctx, store.Actor{Name: host}, "band_move_direct_in", move, "bundle")
		s.adminChanged()
	}
	writeJSON(w, http.StatusOK, map[string]any{"have": have, "complete": sum != ""})
}

// ---------- in Beheer ----------

type directView struct {
	Host string    `json:"host"`
	Key  string    `json:"key"`
	Send *moveSend `json:"send,omitempty"`
	Can  bool      `json:"can_send"`
}

type inboxView struct {
	Kind      string `json:"kind"`
	At        int64  `json:"received_at"`
	NeedsCode bool   `json:"needs_code"`
}

type expectedView struct {
	ID      int64          `json:"id"`
	Host    string         `json:"host"`
	Key     string         `json:"key"`
	Expires int64          `json:"expires,omitempty"`
	Offer   map[string]any `json:"offer"`
	Bundle  map[string]any `json:"bundle"`
}

// directFor: the move's link and what arrived, for adminMoves.
func (s *server) directFor(ctx context.Context, mv store.BandMoveRec) (*directView, []inboxView) {
	s.verifier()
	inbox := []inboxView{}
	l, err := s.st.MoveLinkFor(ctx, mv.Move)
	if err != nil {
		return nil, inbox
	}
	d := &directView{Host: hostOf(l.PeerOrigin), Key: l.PeerKey, Can: len(s.toSend(mv)) > 0}
	s.direct.mu.Lock()
	if snd := s.direct.sends[mv.Move]; snd != nil {
		c := *snd
		c.Sent = append([]string{}, snd.Sent...)
		d.Send = &c
	}
	s.direct.mu.Unlock()
	items, _ := s.st.Inbox(ctx, mv.Move)
	for _, it := range items {
		if it.Kind == "verhuisbrief" {
			continue
		}
		// What no longer fits the move's state is not offered.
		fits := mv.Role == "source" && mv.State == store.MoveFenced && (it.Kind == "ontvangstbewijs" || it.Kind == "weigering") ||
			mv.Role == "target" && (it.Kind == "vrijgave" && mv.State == store.MoveAccepted || it.Kind == "afbreking" && (mv.State == store.MoveReceived || mv.State == store.MoveAccepted))
		if fits {
			inbox = append(inbox, inboxView{Kind: it.Kind, At: it.ReceivedAt, NeedsCode: it.Kind == "ontvangstbewijs" || it.Kind == "weigering"})
		}
	}
	return d, inbox
}

func (s *server) expectedViews(ctx context.Context) []expectedView {
	out := []expectedView{}
	links, _ := s.st.ExpectedMoves(ctx)
	for _, l := range links {
		e := expectedView{ID: l.ID, Host: hostOf(l.PeerOrigin), Key: l.PeerKey, Bundle: map[string]any{"have": l.BundleHave, "size": l.BundleSize, "complete": l.BundleSHA != ""}}
		if l.Move == "" {
			e.Expires = l.ExpiresAt
		} else if it, err := s.st.InboxFile(ctx, l.Move, "verhuisbrief"); err == nil && s.moveRun != nil {
			if o, err := s.moveRun.OfferInfo([]byte(it.File)); err == nil {
				e.Offer = map[string]any{"move": o.Move, "band": o.Band, "accept_until": o.AcceptUntil, "lids_agreed": o.LidsAgreed}
			}
		}
		out = append(out, e)
	}
	return out
}
