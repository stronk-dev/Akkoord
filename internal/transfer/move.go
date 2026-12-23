package transfer

import (
	"bytes"
	"context"
	"crypto/rand"
	"crypto/sha256"
	"database/sql"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"time"

	"github.com/stronk-dev/akkoord/internal/db"
	"github.com/stronk-dev/akkoord/internal/fed"
	"github.com/stronk-dev/akkoord/internal/store"
)

// akkoord move-band (V10, DESIGN §9f "Moving a band", product/V09/design.md):
// a band moves from this server to another as a handover of one baton.
//
//	offer    (old)  preflight → fence → export → sign the verhuisbrief
//	receive  (new)  check the verhuiscode, signature, origin, expiry, move id and bundle → hidden, read-only band
//	accept   (new)  sign the ontvangstbewijs (or decline: weigering, the copy is deleted)
//	release  (old)  check the ontvangstcode → tombstone, sign the vrijgave
//	settle   (new)  check the vrijgave against the pinned key → writable here (or -abort: the copy is dropped)
//	abort    (old)  before the release: back to the earlier status, sign the afbreking (or load a weigering)
//	status   (both)
//
// Every file travels by hand; no server ever calls the other. Each server
// signs with its own federation key. Output is JSON with ids, states and
// the one code the operator passes on: never names, song text, paths,
// tokens or keys.

const moveUsage = `usage:
  akkoord move-band offer   -data db -workspace-id N -target https://new.example [-public-redirect] -out DIR [-public-url URL] [-recordings DIR] [-media DIR]
  akkoord move-band receive -data db -offer FILE -code CODE [-public-url URL] [-recordings DIR] [-media DIR] bundle.zip
  akkoord move-band accept  -data db -move ID -out DIR [-public-url URL]
  akkoord move-band decline -data db (-move ID | -offer FILE -code CODE) [-reason wrong|incomplete|band_said_no|expired] -out DIR [-public-url URL] [-media DIR]
  akkoord move-band release -data db -receipt FILE -code CODE -out DIR
  akkoord move-band settle  -data db (-release FILE | -abort FILE) [-media DIR]
  akkoord move-band abort   -data db -move ID [-decline FILE -code CODE] -out DIR
  akkoord move-band status  -data db [-move ID]`

// moveReport is all move-band prints.
type moveReport struct {
	Status    string       `json:"status"` // done | refused
	Command   string       `json:"command,omitempty"`
	Move      string       `json:"move,omitempty"`
	Role      string       `json:"role,omitempty"`
	State     string       `json:"state,omitempty"`
	Workspace int64        `json:"workspace,omitempty"`
	Code      string       `json:"code,omitempty"`
	CodeKind  string       `json:"code_kind,omitempty"`
	Digest    string       `json:"manifest_sha256,omitempty"`
	Wrote     []string     `json:"wrote,omitempty"`
	Seats     int          `json:"seats_to_claim,omitempty"`
	Waiting   string       `json:"waiting,omitempty"`
	Moves     []moveStatus `json:"moves,omitempty"`
	Error     string       `json:"error,omitempty"`
	Policy    []string     `json:"policy,omitempty"`
}

type moveStatus struct {
	Move        string `json:"move"`
	Role        string `json:"role"`
	State       string `json:"state"`
	Workspace   int64  `json:"workspace,omitempty"`
	Peer        string `json:"peer"`
	FencedAt    int64  `json:"fenced_at,omitempty"`
	AcceptUntil int64  `json:"accept_until,omitempty"`
	SettleUntil int64  `json:"settle_until,omitempty"`
	ReleasedAt  int64  `json:"released_at,omitempty"`
	Waiting     string `json:"waiting"`
}

// mover runs one move-band command against this server's database.
type mover struct {
	ctx              context.Context
	conn             *sql.DB
	st               *store.Store
	keys             *fed.Keys
	origin           string // this server's public origin
	now              func() time.Time
	recDir, mediaDir string
	// kill, when set (tests), stops the command after a named step, the
	// way a killed process would: no clean-up beyond what is committed.
	kill func(step string) error
}

func (m *mover) step(name string) error {
	if m.kill != nil {
		return m.kill(name)
	}
	return nil
}

func (m *mover) unix() int64 { return m.now().Unix() }

// MoveBand runs `akkoord move-band COMMAND …`.
func MoveBand(args []string, out io.Writer) error {
	return moveBand(args, out, nil, nil)
}

func moveBand(args []string, out io.Writer, now func() time.Time, kill func(string) error) error {
	r := moveReport{Status: "refused", Policy: []string{
		"Files travel by hand between the admins; this server makes no request to the other.",
		"Each server signs with its own federation key; backup.key and other keys are never used or carried.",
		"The band is writable on one server at a time: read-only here from the fence, writable on the new server only with this server's release.",
	}}
	err := r.run(args, now, kill)
	if err == nil {
		r.Status = "done"
	} else {
		r.Error = err.Error()
	}
	enc := json.NewEncoder(out)
	enc.SetIndent("", "  ")
	if e := enc.Encode(r); e != nil {
		return errors.New("could not write the report")
	}
	return err
}

func (r *moveReport) run(args []string, now func() time.Time, kill func(string) error) error {
	if len(args) == 0 {
		return errors.New(moveUsage)
	}
	r.Command = args[0]
	flags := map[string]string{}
	bools := map[string]bool{}
	var rest []string
	for a := args[1:]; len(a) > 0; {
		switch {
		case a[0] == "-public-redirect":
			bools["public-redirect"] = true
			a = a[1:]
		case strings.HasPrefix(a[0], "-") && len(a) > 1:
			flags[strings.TrimPrefix(a[0], "-")] = a[1]
			a = a[2:]
		case strings.HasPrefix(a[0], "-"):
			return errors.New(moveUsage)
		default:
			rest = append(rest, a[0])
			a = a[1:]
		}
	}
	allowed := map[string]string{
		"offer":   "data workspace-id target out public-url recordings media",
		"receive": "data offer code public-url recordings media",
		"accept":  "data move out public-url",
		"decline": "data move offer code reason out public-url media",
		"release": "data receipt code out",
		"settle":  "data release abort media",
		"abort":   "data move decline code out",
		"status":  "data move",
	}[r.Command]
	if allowed == "" {
		return errors.New(moveUsage)
	}
	for k := range flags {
		if !strings.Contains(" "+allowed+" ", " "+k+" ") {
			return errors.New(moveUsage)
		}
	}
	if (len(rest) > 0) != (r.Command == "receive") || len(rest) > 1 || (bools["public-redirect"] && r.Command != "offer") {
		return errors.New(moveUsage)
	}
	data := flags["data"]
	if info, err := os.Stat(data); data == "" || err != nil || !info.Mode().IsRegular() {
		return errors.New("choose this server's existing database with -data")
	}
	if out := flags["out"]; out != "" {
		if info, err := os.Stat(out); err != nil || !info.IsDir() {
			return errors.New("-out must be an existing folder")
		}
	} else if strings.Contains(" "+allowed+" ", " out ") {
		return errors.New("choose a folder for the files with -out")
	}
	ctx := context.Background()
	conn, err := db.Open(ctx, data)
	if err != nil {
		return errors.New("cannot open this server's database")
	}
	defer conn.Close()
	if now == nil {
		now = time.Now
	}
	m := &mover{ctx: ctx, conn: conn, st: &store.Store{DB: conn, Now: now}, keys: &fed.Keys{DB: conn, Now: now}, now: now, kill: kill,
		recDir: flags["recordings"], mediaDir: flags["media"]}
	if m.recDir == "" {
		m.recDir = filepath.Join(filepath.Dir(data), "recordings")
	}
	if m.mediaDir == "" {
		m.mediaDir = filepath.Join(filepath.Dir(data), "media")
	}
	own := flags["public-url"]
	if own == "" {
		own = os.Getenv("AKKOORD_PUBLIC_URL")
	}
	if own != "" {
		if m.origin, err = originOf(own); err != nil {
			return fmt.Errorf("-public-url: %v", err)
		}
	}
	needOrigin := r.Command == "offer" || r.Command == "receive" || r.Command == "accept" || (r.Command == "decline" && flags["offer"] != "")
	if needOrigin && m.origin == "" {
		return errors.New("this server's public address is needed: pass -public-url (or set AKKOORD_PUBLIC_URL)")
	}
	switch r.Command {
	case "offer":
		return m.offer(r, flags, bools["public-redirect"])
	case "receive":
		return m.receive(r, flags, rest[0])
	case "accept":
		return m.accept(r, flags)
	case "decline":
		return m.decline(r, flags)
	case "release":
		return m.release(r, flags)
	case "settle":
		return m.settle(r, flags)
	case "abort":
		return m.abort(r, flags)
	default:
		return m.status(r, flags)
	}
}

func newMoveID() string {
	b := make([]byte, 16)
	if _, err := rand.Read(b); err != nil {
		panic(err)
	}
	return hex.EncodeToString(b)
}

// readStatement reads a statement file given on the command line.
func readStatement(path, kind string) (parsed, []byte, error) {
	f, err := os.Open(path)
	if err != nil {
		return parsed{}, nil, fmt.Errorf("cannot read the %s file", kind)
	}
	defer f.Close()
	raw, err := io.ReadAll(io.LimitReader(f, maxStatement+1))
	if err != nil {
		return parsed{}, nil, fmt.Errorf("cannot read the %s file", kind)
	}
	p, err := parseStatement(raw, kind)
	return p, raw, err
}

// writeOut writes a statement or bundle file into dir under name, mode
// 0600, atomically; an existing file with other bytes is replaced only for
// statements this server signed for this move.
func writeOut(dir, name string, data []byte) error {
	tmp, err := os.CreateTemp(dir, ".move-*")
	if err != nil {
		return errors.New("cannot write into the -out folder")
	}
	defer os.Remove(tmp.Name())
	if _, err := tmp.Write(data); err == nil {
		err = tmp.Sync()
	}
	if cerr := tmp.Close(); err == nil {
		err = cerr
	}
	if err != nil {
		return errors.New("could not write the file (disk full?)")
	}
	if err := os.Rename(tmp.Name(), filepath.Join(dir, name)); err != nil {
		return errors.New("cannot name the file in the -out folder")
	}
	return nil
}

// signer is this server's current federation key, with its public half as
// a statement party.
func (m *mover) signer() (*fed.ServerKey, party, error) {
	key, err := m.keys.Current(m.ctx)
	if err != nil {
		return nil, party{}, errors.New("this server's identity key is unavailable")
	}
	return key, party{Origin: m.origin, Key: key.ID, Pub: base64.StdEncoding.EncodeToString(key.Public)}, nil
}

// ownKey: a key id this server holds or held (a cloned identity, or a
// statement this server signed itself).
func (m *mover) ownKey(id string) bool {
	var n int
	m.conn.QueryRowContext(m.ctx, `SELECT count(*) FROM fed_keys WHERE id = ?`, id).Scan(&n)
	return n > 0
}

func sha(b []byte) string {
	s := sha256.Sum256(b)
	return hex.EncodeToString(s[:])
}

// ---------- old server ----------

func (m *mover) offer(r *moveReport, f map[string]string, publicRedirect bool) error {
	ws, _ := strconv.ParseInt(f["workspace-id"], 10, 64)
	if ws <= 0 || f["target"] == "" {
		return errors.New(moveUsage)
	}
	target, err := originOf(f["target"])
	if err != nil {
		return fmt.Errorf("-target: %v", err)
	}
	if target == m.origin {
		return errors.New("the target is this server: a band moves to another server")
	}
	dir := f["out"]
	r.Workspace, r.Role = ws, "source"
	existing, openErr := m.st.OpenBandMove(m.ctx, ws)
	if openErr == nil && !(existing.Role == "source" && existing.State == store.MoveFenced && existing.PeerOrigin == target) {
		return errors.New("the band is already in a move: finish or stop that one first")
	}
	if openErr != nil {
		// Preflight on a read snapshot: what blocks refuses before anything changes.
		if err := m.preflight(ws); err != nil {
			return err
		}
	}
	mv, err := m.st.FenceForMove(m.ctx, ws, newMoveID(), target, publicRedirect)
	if err != nil {
		if errors.Is(err, store.ErrMoving) {
			return errors.New("the band is already in a move: finish or stop that one first")
		}
		if errors.Is(err, store.ErrNotFound) {
			return errors.New("no band with that id on this server")
		}
		return err
	}
	r.Move, r.State = mv.Move, mv.State
	if err := m.step("fence"); err != nil {
		return err
	}
	// A killed export leaves only hidden temporary files: remove them.
	if old, _ := filepath.Glob(filepath.Join(dir, ".export-*")); len(old) > 0 {
		for _, p := range old {
			os.Remove(p)
		}
	}
	dest := filepath.Join(dir, "bundle.zip")
	tmp := filepath.Join(dir, ".export-"+mv.Move+".zip")
	os.Remove(tmp)
	var rep exportReport
	e, err := rep.export(m.ctx, m.conn, ws, m.recDir, m.mediaDir, tmp)
	if err != nil {
		return fmt.Errorf("the band is fenced but its bundle could not be written: %v (rerun offer, or abort to make it writable again)", err)
	}
	defer os.Remove(tmp)
	if err := m.step("export"); err != nil {
		return err
	}
	if prev, err := os.ReadFile(dest); err == nil {
		now, _ := os.ReadFile(tmp)
		if !bytes.Equal(prev, now) {
			return errors.New("bundle.zip in the -out folder is another bundle: choose an empty folder")
		}
	} else if err := os.Rename(tmp, dest); err != nil {
		return errors.New("cannot name the bundle in the -out folder")
	}
	key, me, err := m.signer()
	if err != nil {
		return err
	}
	var lids int
	m.conn.QueryRowContext(m.ctx, `SELECT count(*) FROM members WHERE workspace_id = ? AND tier = 'lid' AND removed_at IS NULL AND account_id IS NOT NULL`, ws).Scan(&lids)
	st := offerStatement{head: head{moveFormat, moveV, kindOffer, mv.Move}, Source: me, Target: party{Origin: target}, Band: e.m.Band,
		Bundle:   bundleRef{Manifest: rep.Digest, Content: contentDigest(e.m), Schema: e.m.Schema, Format: e.m.Format, Version: e.m.Version},
		FencedAt: mv.FencedAt, AcceptUntil: mv.AcceptUntil, PublicRedirect: mv.PublicRedirect}
	// lids_agreed: an operator's offer from the command line counts none;
	// the app's two-lid request (V15) fills it.
	_ = lids
	file, err := sign(key, st)
	if err != nil {
		return err
	}
	if mv.Offer != "" {
		// A rerun: the stored offer stands, and the frozen band must give the same bundle.
		p, perr := parseStatement([]byte(mv.Offer), kindOffer)
		var prev offerStatement
		if perr != nil || p.decode(&prev) != nil || prev.Bundle.Manifest != rep.Digest {
			return errors.New("the band changed while it was fenced: abort this move and start again")
		}
		file = []byte(mv.Offer)
	}
	if err := m.st.PackMove(m.ctx, mv.Move, string(file), e.mapped); err != nil {
		return err
	}
	if err := m.step("pack"); err != nil {
		return err
	}
	if err := writeOut(dir, "verhuisbrief.json", file); err != nil {
		return err
	}
	p, _ := parseStatement(file, kindOffer)
	r.Code, r.CodeKind, r.Digest = p.code(), "verhuiscode", rep.Digest
	r.Wrote = []string{"bundle.zip", "verhuisbrief.json"}
	r.Waiting = "send both files to the new server's admin; a lid reads the verhuiscode to them separately"
	return nil
}

// preflight refuses a move while something blocks the band's bundle (V08's
// conflicts) or the move itself, on a read snapshot.
func (m *mover) preflight(ws int64) error {
	tx, err := m.conn.BeginTx(m.ctx, &sql.TxOptions{ReadOnly: true})
	if err != nil {
		return errors.New("cannot read this server's database")
	}
	defer tx.Rollback()
	var status, reason string
	if err := tx.QueryRowContext(m.ctx, `SELECT status, status_reason FROM workspaces WHERE id = ?`, ws).Scan(&status, &reason); err != nil {
		return errors.New("no band with that id on this server")
	}
	if status == store.BandReadonly {
		return fmt.Errorf("the band is read-only (%s): make it active first", reason)
	}
	e := &exporter{ctx: m.ctx, tx: tx, ws: ws, recDir: m.recDir, mediaDir: m.mediaDir}
	if err := e.collect(); err != nil {
		return err
	}
	if e.m.Blocked != (conflicts{}) {
		b, _ := json.Marshal(e.m.Blocked)
		return fmt.Errorf("source conflicts %s: finish open uploads, joins, departures, reclaims, closures and storage moves, bring missing files home, and offer again", b)
	}
	return nil
}

func (m *mover) release(r *moveReport, f map[string]string) error {
	if f["receipt"] == "" || f["code"] == "" {
		return errors.New(moveUsage)
	}
	p, raw, err := readStatement(f["receipt"], kindReceipt)
	if err != nil {
		return err
	}
	if !sameCode(f["code"], p.code()) {
		return errors.New("the ontvangstcode does not match this receipt: nothing changed")
	}
	var rc receiptStatement
	if err := p.decode(&rc); err != nil {
		return err
	}
	mv, err := m.st.BandMoveByID(m.ctx, rc.Move)
	if err != nil || mv.Role != "source" {
		return errors.New("this server offered no such move: nothing changed")
	}
	r.Move, r.Role, r.Workspace = mv.Move, mv.Role, mv.Workspace
	if mv.State == store.MoveReleased && mv.Receipt == string(raw) {
		// A rerun: write the same release again.
		r.State, r.Wrote = mv.State, []string{"vrijgave.json"}
		return writeOut(f["out"], "vrijgave.json", []byte(mv.Release))
	}
	if mv.State != store.MoveFenced || mv.Offer == "" {
		return errors.New("a receipt came for a move that was stopped or is not waiting for one: the band stays here, nothing changed")
	}
	offer, err := parseStatement([]byte(mv.Offer), kindOffer)
	if err != nil {
		return err
	}
	var os offerStatement
	if err := offer.decode(&os); err != nil {
		return err
	}
	if rc.Offer != offer.digest() || rc.Target.Origin != mv.PeerOrigin || rc.Resolver != "/verhuisd/"+mv.Move {
		return errors.New("the receipt is for another offer or another server: nothing changed")
	}
	pub, err := p.verifySelf(rc.Target)
	if err != nil {
		return err
	}
	if (os.TargetKey != "" && os.TargetKey != rc.Target.Key) || m.ownKey(rc.Target.Key) {
		return errors.New("the receipt is not signed by the new server's key: nothing changed")
	}
	if err := m.step("release-check"); err != nil {
		return err
	}
	key, _, err := m.signer()
	if err != nil {
		return err
	}
	at := m.unix()
	rel := releaseStatement{head: head{moveFormat, moveV, kindRelease, mv.Move}, Receipt: p.digest(), ReleasedAt: at,
		SettleUntil: at + int64(store.MoveSettleFor/time.Second), PublicUntil: at + int64(store.MovePublicFor/time.Second),
		MembersUntil: at + int64(store.MoveMembersFor/time.Second)}
	file, err := sign(key, rel)
	if err != nil {
		return err
	}
	done, err := m.st.ReleaseMove(m.ctx, store.MoveRelease{Move: mv.Move, Receipt: string(raw), Release: string(file), PeerKey: rc.Target.Key,
		PeerPub: pub, PublicPage: rc.PublicPage, ReleasedAt: at})
	if err != nil {
		return err
	}
	if err := m.step("release"); err != nil {
		return err
	}
	r.State, r.Wrote = done.State, []string{"vrijgave.json"}
	r.Waiting = "send vrijgave.json to the new server's admin; the band's rows here are deleted after 30 days"
	return writeOut(f["out"], "vrijgave.json", []byte(done.Release))
}

func (m *mover) abort(r *moveReport, f map[string]string) error {
	if f["move"] == "" {
		return errors.New(moveUsage)
	}
	mv, err := m.st.BandMoveByID(m.ctx, f["move"])
	if err != nil || mv.Role != "source" {
		return errors.New("this server offered no such move")
	}
	r.Move, r.Role, r.Workspace = mv.Move, mv.Role, mv.Workspace
	if mv.State == store.MoveActive {
		r.State = mv.State
		if mv.Abort != "" {
			r.Wrote = []string{"afbreking.json"}
			return writeOut(f["out"], "afbreking.json", []byte(mv.Abort))
		}
		return nil
	}
	if mv.State != store.MoveFenced {
		return errors.New("the band was released to the new server: a move back is a new move")
	}
	offerDigest := ""
	if mv.Offer != "" {
		if p, err := parseStatement([]byte(mv.Offer), kindOffer); err == nil {
			offerDigest = p.digest()
		}
	}
	if f["decline"] != "" {
		// The new server said no: its weigering, checked by its own code.
		p, raw, err := readStatement(f["decline"], kindDecline)
		if err != nil {
			return err
		}
		if f["code"] == "" || !sameCode(f["code"], p.code()) {
			return errors.New("the weigering's code does not match: nothing changed")
		}
		var d declineStatement
		if err := p.decode(&d); err != nil {
			return err
		}
		if d.Move != mv.Move || d.Offer != offerDigest || d.Target.Origin != mv.PeerOrigin {
			return errors.New("the weigering is for another move or server: nothing changed")
		}
		if _, err := p.verifySelf(d.Target); err != nil || m.ownKey(d.Target.Key) {
			return errSignature
		}
		done, err := m.st.AbortMove(m.ctx, mv.Move, "", string(raw))
		if err != nil {
			return err
		}
		r.State = done.State
		return nil
	}
	key, _, err := m.signer()
	if err != nil {
		return err
	}
	file, err := sign(key, abortStatement{head: head{moveFormat, moveV, kindAbort, mv.Move}, Offer: offerDigest, AbortedAt: m.unix()})
	if err != nil {
		return err
	}
	done, err := m.st.AbortMove(m.ctx, mv.Move, string(file), "")
	if err != nil {
		return err
	}
	r.State, r.Wrote = done.State, []string{"afbreking.json"}
	r.Waiting = "send afbreking.json to the new server's admin if they received the band"
	return writeOut(f["out"], "afbreking.json", []byte(done.Abort))
}

// ---------- new server ----------

func (m *mover) receive(r *moveReport, f map[string]string, bundle string) error {
	if f["offer"] == "" || f["code"] == "" {
		return errors.New(moveUsage)
	}
	p, raw, err := readStatement(f["offer"], kindOffer)
	if err != nil {
		return err
	}
	if !sameCode(f["code"], p.code()) {
		return errors.New("the verhuiscode does not match this offer: nothing changed")
	}
	var o offerStatement
	if err := p.decode(&o); err != nil {
		return err
	}
	r.Move, r.Role = o.Move, "target"
	pub, err := m.checkOffer(p, o)
	if err != nil {
		return err
	}
	if prev, err := m.st.BandMoveByID(m.ctx, o.Move); err == nil {
		if prev.Role == "target" && (prev.State == store.MoveReceived || prev.State == store.MoveAccepted) && prev.Offer == string(raw) {
			r.State, r.Workspace = prev.State, prev.Workspace
			r.Waiting = "already received: check the band, then accept or decline"
			return nil
		}
		return errors.New("this move was already handled on this server: nothing changed")
	}
	if m.unix() > o.AcceptUntil {
		return errors.New("the offer expired: write a weigering (decline -reason expired) or ask the old server to stop the move; nothing changed")
	}
	var ir importReport
	ws, err := ir.load(m.ctx, m.st, bundle, o.Bundle.Manifest, o.Bundle.Content, m.recDir, m.mediaDir,
		func(tx *sql.Tx, ws int64, ids map[string]map[int64]int64) error {
			var maps []store.MoveMap
			for kind, x := range ids {
				for b, row := range x {
					maps = append(maps, store.MoveMap{Kind: kind, Bundle: b, RowID: row})
				}
			}
			if err := m.st.ReceiveMoveTx(m.ctx, tx, ws, store.ReceivedMove{Move: o.Move, PeerOrigin: o.Source.Origin, PeerKey: o.Source.Key,
				PeerPub: pub, Offer: string(raw), AcceptUntil: o.AcceptUntil, Maps: maps}); err != nil {
				return err
			}
			return m.step("import")
		})
	if err != nil {
		return err
	}
	r.Workspace, r.State, r.Seats, r.Digest = ws, store.MoveReceived, ir.Seats, ir.Digest
	r.Waiting = "let the band lead claim their seat and check the band, then accept (or decline)"
	return nil
}

// checkOffer verifies an offer's signature and binding: signed by the key
// it names, never by this server's own key (a cloned identity), for this
// server's origin.
func (m *mover) checkOffer(p parsed, o offerStatement) ([]byte, error) {
	pub, err := p.verifySelf(o.Source)
	if err != nil {
		return nil, fmt.Errorf("%v: nothing changed", err)
	}
	if m.ownKey(o.Source.Key) {
		return nil, errors.New("the offer is signed by this server's own key (a restored copy of this server?): nothing changed")
	}
	if o.Target.Origin != m.origin {
		return nil, errors.New("the offer is for another server: nothing changed")
	}
	if src, err := originOf(o.Source.Origin); err != nil || src != o.Source.Origin || src == m.origin {
		return nil, errors.New("the offer names no valid old server: nothing changed")
	}
	if o.Bundle.Format != format || o.Bundle.Version != version || !hexDigest(o.Bundle.Manifest) || !hexDigest(o.Bundle.Content) {
		return nil, errors.New("the offer names a bundle this binary cannot read: nothing changed")
	}
	return pub, nil
}

func (m *mover) accept(r *moveReport, f map[string]string) error {
	if f["move"] == "" {
		return errors.New(moveUsage)
	}
	mv, err := m.st.BandMoveByID(m.ctx, f["move"])
	if err != nil || mv.Role != "target" {
		return errors.New("this server received no such move")
	}
	r.Move, r.Role, r.Workspace = mv.Move, mv.Role, mv.Workspace
	if mv.State == store.MoveAccepted {
		return m.writeReceipt(r, f["out"], mv.Receipt, mv.State)
	}
	if mv.State != store.MoveReceived {
		return fmt.Errorf("the move is %s, not waiting for a check", mv.State)
	}
	offer, err := parseStatement([]byte(mv.Offer), kindOffer)
	if err != nil {
		return err
	}
	var o offerStatement
	if err := offer.decode(&o); err != nil || o.Target.Origin != m.origin {
		return errors.New("this server's -public-url is not the one the offer was for")
	}
	key, me, err := m.signer()
	if err != nil {
		return err
	}
	at := m.unix()
	st := receiptStatement{head: head{moveFormat, moveV, kindReceipt, mv.Move}, Offer: offer.digest(), Target: me, AcceptedAt: at,
		PublicPage: m.publicPage(mv.Workspace), Resolver: "/verhuisd/" + mv.Move}
	file, err := sign(key, st)
	if err != nil {
		return err
	}
	if err := m.step("accept"); err != nil {
		return err
	}
	done, err := m.st.AcceptMove(m.ctx, mv.Move, string(file), at)
	if err != nil {
		return err
	}
	return m.writeReceipt(r, f["out"], done.Receipt, done.State)
}

func (m *mover) writeReceipt(r *moveReport, dir, receipt, state string) error {
	p, err := parseStatement([]byte(receipt), kindReceipt)
	if err != nil {
		return err
	}
	r.State, r.Code, r.CodeKind, r.Wrote = state, p.code(), "ontvangstcode", []string{"ontvangstbewijs.json"}
	r.Waiting = "send ontvangstbewijs.json to the old server's admin; a lid reads the ontvangstcode to them separately"
	return writeOut(dir, "ontvangstbewijs.json", []byte(receipt))
}

// publicPage: does the band's page answer publicly here now (an imported
// band starts with every public surface off).
func (m *mover) publicPage(ws int64) bool {
	var on bool
	m.conn.QueryRowContext(m.ctx, `SELECT EXISTS(SELECT 1 FROM band_pages WHERE workspace_id = ? AND public_on = 1)`, ws).Scan(&on)
	return on
}

func (m *mover) decline(r *moveReport, f map[string]string) error {
	reason := f["reason"]
	if reason == "" {
		reason = "band_said_no"
	}
	if !declineReasons[reason] {
		return errors.New("-reason: wrong, incomplete, band_said_no or expired")
	}
	key, me, err := m.signer()
	if err != nil {
		return err
	}
	if f["move"] == "" {
		// An offer that expired before it was received: a weigering without a band.
		if f["offer"] == "" || f["code"] == "" {
			return errors.New(moveUsage)
		}
		p, raw, err := readStatement(f["offer"], kindOffer)
		if err != nil {
			return err
		}
		if !sameCode(f["code"], p.code()) {
			return errors.New("the verhuiscode does not match this offer: nothing changed")
		}
		var o offerStatement
		if err := p.decode(&o); err != nil {
			return err
		}
		pub, err := m.checkOffer(p, o)
		if err != nil {
			return err
		}
		r.Move, r.Role = o.Move, "target"
		if prev, err := m.st.BandMoveByID(m.ctx, o.Move); err == nil {
			if prev.State == store.MoveDeclined && prev.Decline != "" {
				return m.writeDecline(r, f["out"], prev.Decline)
			}
			return errors.New("this move was already handled on this server: decline it with -move")
		}
		file, err := sign(key, declineStatement{head: head{moveFormat, moveV, kindDecline, o.Move}, Offer: p.digest(), Target: me, DeclinedAt: m.unix(), Reason: reason})
		if err != nil {
			return err
		}
		if err := m.st.DeclinedWithoutBand(m.ctx, o.Move, o.Source.Origin, o.Source.Key, pub, string(raw), string(file)); err != nil {
			return err
		}
		return m.writeDecline(r, f["out"], string(file))
	}
	mv, err := m.st.BandMoveByID(m.ctx, f["move"])
	if err != nil || mv.Role != "target" {
		return errors.New("this server received no such move")
	}
	r.Move, r.Role, r.Workspace = mv.Move, mv.Role, mv.Workspace
	if mv.State == store.MoveDeclined && mv.Decline != "" {
		return m.writeDecline(r, f["out"], mv.Decline)
	}
	if mv.State != store.MoveReceived {
		return fmt.Errorf("the move is %s: only a received band can be declined (after the receipt only the old server stops it)", mv.State)
	}
	offer, err := parseStatement([]byte(mv.Offer), kindOffer)
	if err != nil {
		return err
	}
	if me.Origin == "" {
		var o offerStatement
		offer.decode(&o)
		me.Origin = o.Target.Origin
	}
	file, err := sign(key, declineStatement{head: head{moveFormat, moveV, kindDecline, mv.Move}, Offer: offer.digest(), Target: me, DeclinedAt: m.unix(), Reason: reason})
	if err != nil {
		return err
	}
	_, w, err := m.st.EndReceivedMove(m.ctx, mv.Move, store.MoveDeclined, string(file), "")
	if err != nil {
		return err
	}
	m.removeMedia(w.Media)
	return m.writeDecline(r, f["out"], string(file))
}

func (m *mover) writeDecline(r *moveReport, dir, file string) error {
	p, err := parseStatement([]byte(file), kindDecline)
	if err != nil {
		return err
	}
	r.State, r.Code, r.CodeKind, r.Wrote = store.MoveDeclined, p.code(), "weigeringscode", []string{"weigering.json"}
	r.Waiting = "send weigering.json to the old server's admin with its code; the band stays there and becomes writable again"
	return writeOut(dir, "weigering.json", []byte(file))
}

// removeMedia removes the files of deleted media rows (the server's own
// sweep removes deleted recordings' files).
func (m *mover) removeMedia(ids []int64) {
	for _, id := range ids {
		files, _ := filepath.Glob(filepath.Join(m.mediaDir, strconv.FormatInt(id, 10)+".*"))
		for _, p := range files {
			os.Remove(p)
		}
	}
}

func (m *mover) settle(r *moveReport, f map[string]string) error {
	if (f["release"] == "") == (f["abort"] == "") {
		return errors.New(moveUsage)
	}
	if f["abort"] != "" {
		p, raw, err := readStatement(f["abort"], kindAbort)
		if err != nil {
			return err
		}
		var a abortStatement
		if err := p.decode(&a); err != nil {
			return err
		}
		mv, err := m.st.BandMoveByID(m.ctx, a.Move)
		if err != nil || mv.Role != "target" {
			return errors.New("this server received no such move: nothing changed")
		}
		r.Move, r.Role, r.Workspace = mv.Move, mv.Role, mv.Workspace
		if err := p.verifyPinned(mv.PeerPub); err != nil {
			return fmt.Errorf("%v: nothing changed", err)
		}
		offer, _ := parseStatement([]byte(mv.Offer), kindOffer)
		if a.Offer != offer.digest() {
			return errors.New("the afbreking is for another offer: nothing changed")
		}
		if mv.State == store.MoveHome {
			return errors.New("the band already lives here: an afbreking cannot undo a release")
		}
		done, w, err := m.st.EndReceivedMove(m.ctx, mv.Move, store.MoveDropped, "", string(raw))
		if err != nil {
			return err
		}
		m.removeMedia(w.Media)
		r.State = done.State
		return nil
	}
	p, raw, err := readStatement(f["release"], kindRelease)
	if err != nil {
		return err
	}
	var rel releaseStatement
	if err := p.decode(&rel); err != nil {
		return err
	}
	mv, err := m.st.BandMoveByID(m.ctx, rel.Move)
	if err != nil || mv.Role != "target" {
		return errors.New("this server received no such move: nothing changed")
	}
	r.Move, r.Role, r.Workspace = mv.Move, mv.Role, mv.Workspace
	if err := p.verifyPinned(mv.PeerPub); err != nil {
		return fmt.Errorf("%v: nothing changed", err)
	}
	if mv.State == store.MoveHome {
		r.State = mv.State
		return nil
	}
	if mv.State != store.MoveAccepted || mv.Receipt == "" {
		return fmt.Errorf("the move is %s, not waiting for a release: nothing changed", mv.State)
	}
	receipt, err := parseStatement([]byte(mv.Receipt), kindReceipt)
	if err != nil || rel.Receipt != receipt.digest() {
		return errors.New("the release names another receipt: nothing changed")
	}
	if now := m.unix(); now > rel.SettleUntil || now > mv.SettleUntil {
		return errors.New("the release came after the settle deadline: refused, nothing changed (this copy is dropped by the daily sweep; the old server takes the band back)")
	}
	if err := m.step("settle"); err != nil {
		return err
	}
	done, err := m.st.SettleMove(m.ctx, mv.Move, string(raw))
	if err != nil {
		return err
	}
	r.State = done.State
	r.Waiting = "the band lives here now; members hand out their seats' claim links"
	return nil
}

func (m *mover) status(r *moveReport, f map[string]string) error {
	all, err := m.st.BandMoves(m.ctx)
	if err != nil {
		return err
	}
	for _, mv := range all {
		if f["move"] != "" && mv.Move != f["move"] {
			continue
		}
		r.Moves = append(r.Moves, moveStatus{Move: mv.Move, Role: mv.Role, State: mv.State, Workspace: mv.Workspace, Peer: mv.PeerOrigin,
			FencedAt: mv.FencedAt, AcceptUntil: mv.AcceptUntil, SettleUntil: mv.SettleUntil, ReleasedAt: mv.ReleasedAt, Waiting: waiting(mv)})
	}
	if f["move"] != "" && len(r.Moves) == 0 {
		return errors.New("no such move on this server")
	}
	return nil
}

// waiting says who must act next (builder rule 7: never pretend it is done).
func waiting(mv store.BandMoveRec) string {
	switch mv.State {
	case store.MoveFenced:
		if mv.Offer == "" {
			return "rerun offer: the bundle and the verhuisbrief are not written yet"
		}
		return "waiting for " + mv.PeerOrigin + ": its ontvangstbewijs (release) or weigering (abort)"
	case store.MoveReleased:
		return "done here; the band's rows are deleted 30 days after the release"
	case store.MoveReceived:
		return "the band lead checks the band: accept or decline"
	case store.MoveAccepted:
		return "waiting for " + mv.PeerOrigin + ": its vrijgave (settle)"
	case store.MoveHome:
		return "done: the band lives here"
	case store.MoveActive:
		return "stopped: the band stayed here"
	case store.MoveWiped:
		return "done: the band's rows are deleted; old links answer where it went"
	default:
		return "stopped: the copy here was deleted"
	}
}
