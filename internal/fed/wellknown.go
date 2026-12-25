package fed

import (
	"context"
	"crypto/ed25519"
	"encoding/base64"
	"encoding/json"
	"errors"
	"net/http"
	"time"

	"github.com/stronk-dev/akkoord/internal/db"
	"github.com/stronk-dev/akkoord/internal/version"
)

// WellKnownPath serves Document.
const WellKnownPath = "/.well-known/akkoord"

// Document is GET /.well-known/akkoord (docs/TOPOLOGY.md §12.2).
type Document struct {
	Software string `json:"software"`
	Version  string `json:"version"`
	// Schema: the database schema a band bundle of this server carries; a
	// band moves only between servers on the same schema (0: a server from
	// before this field, so an older one).
	Schema          int      `json:"schema,omitempty"`
	Protocols       []string `json:"protocols"`
	ProtocolVersion int      `json:"protocol_version"`
	MinPeerProtocol int      `json:"min_peer_protocol"`
	Keys            []DocKey `json:"keys"`
	Operator        Operator `json:"operator"`
	Federation      string   `json:"federation"` // "off" | "on"
	Register        bool     `json:"register"`
}

type DocKey struct {
	ID            string `json:"id"`
	Ed25519       string `json:"ed25519"` // base64 public key
	Created       string `json:"created"` // RFC 3339
	Retired       string `json:"retired,omitempty"`
	Succession    string `json:"succession,omitempty"` // JSON statement signed by the previous key
	SuccessionSig string `json:"succession_sig,omitempty"`
}

type Operator struct {
	Name    string `json:"name"`
	Contact string `json:"contact"`
}

// WellKnown builds our document.
func (n *Node) WellKnown(ctx context.Context) (Document, error) {
	keys, err := n.Keys.Published(ctx)
	if err != nil {
		return Document{}, err
	}
	d := Document{Software: "akkoord", Version: version.Version, Schema: db.Latest(), Protocols: []string{Protocol}, ProtocolVersion: ProtocolVersion,
		MinPeerProtocol: MinPeerProtocol, Keys: []DocKey{}, Federation: "off"}
	if n.Operator != nil {
		d.Operator = n.Operator(ctx)
	}
	for _, k := range keys {
		dk := DocKey{ID: k.ID, Ed25519: base64.StdEncoding.EncodeToString(k.Public), Created: k.Created.UTC().Format(time.RFC3339),
			Succession: k.Succession, SuccessionSig: k.SuccessionSig}
		if !k.Retired.IsZero() {
			dk.Retired = k.Retired.UTC().Format(time.RFC3339)
		}
		d.Keys = append(d.Keys, dk)
	}
	return d, nil
}

// ServeWellKnown answers GET /.well-known/akkoord. Public and cacheable for
// a few minutes; it is the only federation route while federation is off.
func (n *Node) ServeWellKnown(w http.ResponseWriter, r *http.Request) {
	d, err := n.WellKnown(r.Context())
	if err != nil {
		http.Error(w, "unavailable", http.StatusServiceUnavailable)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "public, max-age=300")
	w.Header().Set("Access-Control-Allow-Origin", "*")
	json.NewEncoder(w).Encode(d)
}

// Key finds a key id in a document: the public key, if it is current or
// retired less than KeyGrace ago.
func (d Document) Key(id string, now time.Time) (ed25519.PublicKey, error) {
	for _, k := range d.Keys {
		if k.ID != id {
			continue
		}
		if k.Retired != "" {
			t, err := time.Parse(time.RFC3339, k.Retired)
			if err != nil || now.Sub(t) >= KeyGrace {
				return nil, errors.New("fed: key retired")
			}
		}
		pub, err := base64.StdEncoding.DecodeString(k.Ed25519)
		if err != nil || len(pub) != ed25519.PublicKeySize || KeyID(pub) != id {
			return nil, errors.New("fed: bad key")
		}
		return pub, nil
	}
	return nil, errors.New("fed: unknown key")
}
