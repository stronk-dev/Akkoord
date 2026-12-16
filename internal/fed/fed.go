// Package fed provides the local node's identity and HTTP message signatures.
// It has no transport. Consumers supply their own trusted public keys.
package fed

import (
	"context"
	"fmt"
	"net/url"
	"strings"
)

// Protocol versioning: the protocol this binary speaks and the oldest one
// it still talks to. A breaking change bumps ProtocolVersion; both versions
// are served for 6 months (docs/federation/02 §5) before MinPeerProtocol moves.
const (
	ProtocolVersion = 0
	MinPeerProtocol = 0
)

// Protocol is the protocol name with its version, as listed in well-known.
var Protocol = fmt.Sprintf("akkoord-fed/%d", ProtocolVersion)

// Node serves only public identity metadata. Origin is the configured public
// origin, never taken from an incoming request.
type Node struct {
	Keys     *Keys
	Origin   string
	Operator func(context.Context) Operator
}

func (n *Node) Host() string { return HostOf(n.Origin) }

// HostOf is the lowercase host[:port] of a URL or a bare host entry.
func HostOf(s string) string {
	s = strings.TrimSpace(s)
	if s == "" {
		return ""
	}
	if !strings.Contains(s, "://") {
		s = "https://" + s
	}
	u, err := url.Parse(s)
	if err != nil {
		return ""
	}
	return strings.ToLower(u.Host)
}

// Signer is the current key with our host, for signing documents.
func (n *Node) Signer(ctx context.Context) (*ServerKey, error) {
	key, err := n.Keys.Current(ctx)
	if err != nil {
		return nil, err
	}
	key.Host = n.Host()
	return key, nil
}
