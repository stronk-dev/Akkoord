// Package vaultlink provides the private, worker-initiated object transport.
// Neither endpoint accepts application cookies or routes browser traffic.
package vaultlink

import (
	"bytes"
	"crypto/sha256"
	"crypto/tls"
	"crypto/x509"
	"encoding/hex"
	"encoding/json"
	"encoding/pem"
	"errors"
	"net/netip"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"time"
)

var validID = regexp.MustCompile("^[0-9a-f]{32}$")
var validKey = regexp.MustCompile("^[a-zA-Z0-9_-]{16,96}$")
var validSum = regexp.MustCompile("^[a-f0-9]{64}$")
var errConfig = errors.New("invalid private storage configuration")
var errPeer = errors.New("storage worker not enrolled")

type Config struct {
	ID              string `json:"id"`
	Listen          string `json:"listen"`
	PeerIP          string `json:"peer_ip"`
	CacheMiB        int64  `json:"cache_mib"`
	ActiveKey       string `json:"active_key"`
	AllowRemoteOnly bool   `json:"allow_remote_only"`
	Enabled         bool   `json:"enabled"`
}

type WorkerConfig struct {
	ID        string   `json:"id"`
	Server    string   `json:"server"`
	Root      string   `json:"root"`
	Mount     string   `json:"mount"`
	Backing   []string `json:"backing"`
	BudgetMiB int64    `json:"budget_mib"`
	// The host's own opt-in to the catalogue. Empty refuses every
	// catalogue operation, whatever the app asks.
	CatalogueDir       string `json:"catalogue_dir,omitempty"`
	CatalogueBudgetMiB int64  `json:"catalogue_budget_mib,omitempty"`
}

// DefaultCatalogueBudgetMiB is the catalogue's own budget when the host
// opted in without one. It is never shared with the object pool.
const DefaultCatalogueBudgetMiB = 50 << 10

func load(dir string, c any) error {
	b, err := os.ReadFile(filepath.Join(dir, "config.json"))
	if err != nil {
		return err
	}
	d := json.NewDecoder(bytes.NewReader(b))
	d.DisallowUnknownFields()
	if !json.Valid(b) || d.Decode(c) != nil {
		return errConfig
	}
	return nil
}
func private(a netip.Addr) bool {
	return a.IsValid() && a.Zone() == "" && (a.IsLoopback() || a.IsPrivate())
}
func address(s string) bool {
	a, err := netip.ParseAddrPort(s)
	return err == nil && a.Port() != 0 && private(a.Addr())
}

func ReadConfig(dir string) (Config, error) {
	// Old managed installations explicitly persisted an exclusion. Never
	// silently widen their scope when upgrading the app outside make deploy.
	var wire struct {
		Config
		LegacyScope json.RawMessage `json:"allow_private"`
	}
	if err := load(dir, &wire); err != nil {
		return Config{}, err
	}
	if wire.LegacyScope != nil && string(wire.LegacyScope) != "true" {
		return Config{}, errors.New("review legacy storage scope before upgrading")
	}
	c := wire.Config
	peer, err := netip.ParseAddr(c.PeerIP)
	if err != nil || !private(peer) || !address(c.Listen) || !validID.MatchString(c.ID) || c.CacheMiB < 0 || c.CacheMiB > 1<<40 {
		return c, errConfig
	}
	return c, nil
}
func ReadWorker(dir string) (WorkerConfig, error) {
	var w WorkerConfig
	if err := load(dir, &w); err != nil {
		return w, err
	}
	if !address(w.Server) || !validID.MatchString(w.ID) || !filepath.IsAbs(w.Root) || w.BudgetMiB <= 0 || w.BudgetMiB > 1<<40 {
		return w, errConfig
	}
	if w.CatalogueDir != "" {
		if w.CatalogueBudgetMiB == 0 {
			w.CatalogueBudgetMiB = DefaultCatalogueBudgetMiB
		}
		if !filepath.IsAbs(w.CatalogueDir) || w.CatalogueBudgetMiB < 1<<10 || w.CatalogueBudgetMiB > 1<<40 ||
			within(w.CatalogueDir, w.Root) || within(w.Root, w.CatalogueDir) {
			return w, errConfig
		}
	} else if w.CatalogueBudgetMiB != 0 {
		return w, errConfig
	}
	// The no-mount mode is for an isolated pair on the loopback interface.
	addr, _ := netip.ParseAddrPort(w.Server)
	if !addr.Addr().IsLoopback() && (w.Mount == "" || len(w.Backing) == 0) {
		return w, errConfig
	}
	return w, nil
}

// The catalogue lives outside the object root and its inventory.
func within(path, root string) bool {
	rel, err := filepath.Rel(filepath.Clean(root), filepath.Clean(path))
	return err == nil && (rel == "." || rel != ".." && !strings.HasPrefix(rel, ".."+string(filepath.Separator)))
}
func credentials(dir string, server bool) (*tls.Config, time.Time, error) {
	return loadCredentials(dir, server, nil)
}
func loadCredentials(dir string, server bool, trust *Trust) (*tls.Config, time.Time, error) {
	cert, err := tls.LoadX509KeyPair(filepath.Join(dir, "cert.pem"), filepath.Join(dir, "key.pem"))
	if err != nil {
		return nil, time.Time{}, errConfig
	}
	roots := x509.NewCertPool()
	ca, err := os.ReadFile(filepath.Join(dir, "ca.pem"))
	if err != nil || !roots.AppendCertsFromPEM(ca) {
		return nil, time.Time{}, errConfig
	}
	cfg := &tls.Config{MinVersion: tls.VersionTLS13, Certificates: []tls.Certificate{cert}, SessionTicketsDisabled: true}
	if !server {
		cfg.RootCAs = roots
		return cfg, cert.Leaf.NotAfter, nil
	}
	b, err := os.ReadFile(filepath.Join(dir, "peer.pem"))
	block, _ := pem.Decode(b)
	if err != nil || block == nil {
		return nil, time.Time{}, errPeer
	}
	peer, err := x509.ParseCertificate(block.Bytes)
	if err != nil {
		return nil, time.Time{}, errPeer
	}
	cfg.ClientCAs = roots
	cfg.ClientAuth = tls.RequireAndVerifyClientCert
	cfg.VerifyConnection = func(cs tls.ConnectionState) error {
		if len(cs.PeerCertificates) == 0 || !peer.Equal(cs.PeerCertificates[0]) {
			return errPeer
		}
		return nil
	}
	if trust != nil {
		sum := sha256.Sum256(peer.Raw)
		*trust = Trust{AppExpires: cert.Leaf.NotAfter.Unix(), WorkerExpires: peer.NotAfter.Unix(), Fingerprint: hex.EncodeToString(sum[:])}
	}
	deadline := peer.NotAfter
	if cert.Leaf.NotAfter.Before(deadline) {
		deadline = cert.Leaf.NotAfter
	}
	return cfg, deadline, nil
}
