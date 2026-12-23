package transfer

import (
	"bytes"
	"crypto/ed25519"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"net/url"
	"strings"

	"github.com/stronk-dev/akkoord/internal/fed"
)

// The signed statements of a band move (V09 design §3.2, DESIGN §9f). Each
// is compact JSON in one file: {"statement": base64 bytes, "sig": base64,
// "key": key id}, the signature a detached Ed25519 signature of the exact
// statement bytes by the server's own federation key (internal/fed). No
// other key signs anything in a move; backup.key is never involved.
//
// The code of a statement is the SHA-256 of its exact bytes, shown as 24
// Crockford base32 symbols in six groups of four (120 bits). People compare
// one code in each direction (the verhuiscode of the offer, the
// ontvangstcode of the receipt); that pins each server's key, and every
// later statement is checked against the pinned key.

const (
	moveFormat = "akkoord-move"
	moveV      = 1

	kindOffer   = "verhuisbrief"
	kindReceipt = "ontvangstbewijs"
	kindRelease = "vrijgave"
	kindDecline = "weigering"
	kindAbort   = "afbreking"

	maxStatement = 64 << 10
)

// statementFile is the file a statement travels in.
type statementFile struct {
	Statement string `json:"statement"`
	Sig       string `json:"sig"`
	Key       string `json:"key"`
	// Chain: key successions from the pinned key to the signing key, when
	// the server rotated its key during the move (fed.VerifySuccession).
	Chain []succession `json:"chain,omitempty"`
}

type succession struct {
	Statement string `json:"statement"`
	Sig       string `json:"sig"`
}

// party is one server in a statement.
type party struct {
	Origin string `json:"origin"`
	Key    string `json:"key,omitempty"`
	Pub    string `json:"pub,omitempty"` // base64 Ed25519 public key
}

type head struct {
	Format string `json:"format"`
	V      int    `json:"v"`
	Kind   string `json:"kind"`
	Move   string `json:"move"`
}

type bundleRef struct {
	Manifest string `json:"manifest_sha256"`
	Content  string `json:"content_sha256"`
	Schema   int    `json:"schema"`
	Format   string `json:"format"`
	Version  int    `json:"version"`
}

// offerStatement is the verhuisbrief (old → new).
type offerStatement struct {
	head
	Source         party     `json:"source"`
	Target         party     `json:"target"`
	TargetKey      string    `json:"target_key,omitempty"`
	Band           string    `json:"band"`
	Bundle         bundleRef `json:"bundle"`
	LidsAgreed     int       `json:"lids_agreed"`
	FencedAt       int64     `json:"fenced_at"`
	AcceptUntil    int64     `json:"accept_until"`
	PublicRedirect bool      `json:"public_redirect"`
}

// receiptStatement is the ontvangstbewijs (new → old).
type receiptStatement struct {
	head
	Offer      string `json:"offer_sha256"`
	Target     party  `json:"target"`
	AcceptedAt int64  `json:"accepted_at"`
	PublicPage bool   `json:"public_page"`
	Resolver   string `json:"resolver"`
}

// releaseStatement is the vrijgave (old → new).
type releaseStatement struct {
	head
	Receipt      string `json:"receipt_sha256"`
	ReleasedAt   int64  `json:"released_at"`
	SettleUntil  int64  `json:"settle_until"`
	PublicUntil  int64  `json:"public_until"`
	MembersUntil int64  `json:"members_until"`
}

// declineStatement is the weigering (new → old).
type declineStatement struct {
	head
	Offer      string `json:"offer_sha256"`
	Target     party  `json:"target"`
	DeclinedAt int64  `json:"declined_at"`
	Reason     string `json:"reason"`
}

// abortStatement is the afbreking (old → new).
type abortStatement struct {
	head
	Offer     string `json:"offer_sha256"`
	AbortedAt int64  `json:"aborted_at"`
}

var declineReasons = map[string]bool{"wrong": true, "incomplete": true, "band_said_no": true, "expired": true}

var errSignature = errors.New("the statement's signature does not check out against the key it must come from")

// sign signs statement v with key and returns the file's bytes.
func sign(key *fed.ServerKey, v any) ([]byte, error) {
	b, err := json.Marshal(v)
	if err != nil {
		return nil, err
	}
	f := statementFile{Statement: base64.StdEncoding.EncodeToString(b), Sig: base64.StdEncoding.EncodeToString(ed25519.Sign(key.Private, b)), Key: key.ID}
	out, err := json.Marshal(f)
	if err != nil {
		return nil, err
	}
	return append(out, '\n'), nil
}

// parsed is a statement file read back: the exact statement bytes, the
// signature and the head.
type parsed struct {
	file  statementFile
	bytes []byte
	sig   []byte
	head  head
}

// parseStatement reads a statement file strictly: no unknown field, the
// format and version of this binary, the expected kind and a move id.
func parseStatement(raw []byte, kind string) (parsed, error) {
	var p parsed
	if len(raw) > maxStatement {
		return p, errors.New("not a move statement (too large)")
	}
	dec := json.NewDecoder(bytes.NewReader(raw))
	dec.DisallowUnknownFields()
	if err := dec.Decode(&p.file); err != nil {
		return p, errors.New("not a move statement file")
	}
	var err error
	if p.bytes, err = base64.StdEncoding.DecodeString(p.file.Statement); err != nil || len(p.bytes) == 0 {
		return p, errors.New("not a move statement file")
	}
	if p.sig, err = base64.StdEncoding.DecodeString(p.file.Sig); err != nil || len(p.sig) != ed25519.SignatureSize {
		return p, errSignature
	}
	if err := json.Unmarshal(p.bytes, &p.head); err != nil || p.head.Format != moveFormat || p.head.V != moveV {
		return p, errors.New("not a statement of this move format (akkoord-move v1)")
	}
	if p.head.Kind != kind {
		return p, fmt.Errorf("this is a %s, not a %s", p.head.Kind, kind)
	}
	if !validMoveID(p.head.Move) {
		return p, errors.New("the statement names no valid move")
	}
	return p, nil
}

// decode unmarshals the statement bytes into v, refusing unknown fields.
func (p parsed) decode(v any) error {
	dec := json.NewDecoder(bytes.NewReader(p.bytes))
	dec.DisallowUnknownFields()
	if err := dec.Decode(v); err != nil {
		return errors.New("the statement has fields this binary does not know")
	}
	return nil
}

// digest is the hex SHA-256 of the exact statement bytes (what a later
// statement names).
func (p parsed) digest() string {
	sum := sha256.Sum256(p.bytes)
	return hex.EncodeToString(sum[:])
}

// code is the statement's code people compare.
func (p parsed) code() string { return statementCode(p.bytes) }

// verifySelf checks a statement signed by the key it carries itself (an
// offer or receipt, pinned by its code): pub must be that party's key.
func (p parsed) verifySelf(pt party) (ed25519.PublicKey, error) {
	pub, err := base64.StdEncoding.DecodeString(pt.Pub)
	if err != nil || len(pub) != ed25519.PublicKeySize || fed.KeyID(pub) != pt.Key || p.file.Key != pt.Key || len(p.file.Chain) != 0 {
		return nil, errSignature
	}
	if !ed25519.Verify(pub, p.bytes, p.sig) {
		return nil, errSignature
	}
	return pub, nil
}

// verifyPinned checks a statement against the key pinned earlier in the
// move, following a succession chain when the server rotated its key.
func (p parsed) verifyPinned(pinned []byte) error {
	if len(pinned) != ed25519.PublicKeySize {
		return errSignature
	}
	cur := ed25519.PublicKey(pinned)
	for _, s := range p.file.Chain {
		next, err := fed.VerifySuccession(cur, s.Statement, s.Sig)
		if err != nil {
			return errSignature
		}
		pub, err := base64.StdEncoding.DecodeString(next.NewKey)
		if err != nil {
			return errSignature
		}
		cur = pub
	}
	if fed.KeyID(cur) != p.file.Key || !ed25519.Verify(cur, p.bytes, p.sig) {
		return errSignature
	}
	return nil
}

const crockford = "0123456789ABCDEFGHJKMNPQRSTVWXYZ"

// statementCode: the first 120 bits of SHA-256(b) as 24 Crockford base32
// symbols, in six groups of four.
func statementCode(b []byte) string {
	sum := sha256.Sum256(b)
	var out strings.Builder
	var acc uint64
	bits, n := 0, 0
	for _, c := range sum[:15] {
		acc = acc<<8 | uint64(c)
		bits += 8
		for bits >= 5 {
			bits -= 5
			if n > 0 && n%4 == 0 {
				out.WriteByte('-')
			}
			out.WriteByte(crockford[acc>>uint(bits)&31])
			n++
		}
	}
	return out.String()
}

// sameCode compares a typed code with the expected one: case, spaces and
// dashes do not matter, and O, I and L read as 0, 1 and 1.
func sameCode(typed, want string) bool {
	norm := func(s string) string {
		var b strings.Builder
		for _, r := range strings.ToUpper(s) {
			switch {
			case r == '-' || r == ' ':
			case r == 'O':
				b.WriteByte('0')
			case r == 'I' || r == 'L':
				b.WriteByte('1')
			default:
				b.WriteRune(r)
			}
		}
		return b.String()
	}
	t, w := norm(typed), norm(want)
	return len(w) == 24 && subtle.ConstantTimeCompare([]byte(t), []byte(w)) == 1
}

func validMoveID(s string) bool {
	if len(s) != 32 {
		return false
	}
	_, err := hex.DecodeString(s)
	return err == nil && strings.ToLower(s) == s
}

// originOf normalises a public URL to scheme://host[:port]; http only for
// a loopback host (rehearsals on one machine).
func originOf(s string) (string, error) {
	u, err := url.Parse(strings.TrimSpace(s))
	if err != nil || u.Host == "" || u.User != nil || (u.Path != "" && u.Path != "/") || u.RawQuery != "" || u.Fragment != "" {
		return "", errors.New("give an origin like https://akkoord.example")
	}
	host := strings.ToLower(u.Host)
	switch u.Scheme {
	case "https":
	case "http":
		h := u.Hostname()
		if h != "localhost" && h != "127.0.0.1" && h != "::1" {
			return "", errors.New("an origin must use https (http only for a loopback rehearsal)")
		}
	default:
		return "", errors.New("give an origin like https://akkoord.example")
	}
	return u.Scheme + "://" + host, nil
}
