// Package vaultlink is the objects and catalogue lanes of the machine link
// (DESIGN §9): the machine polls the app for commands over its mutual-TLS
// connection and answers with opaque objects or catalogue rows. Neither end
// accepts application cookies or routes browser traffic.
package vaultlink

import (
	"bytes"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"regexp"
	"strings"
)

var validID = regexp.MustCompile("^[0-9a-f]{32}$")
var validKey = regexp.MustCompile("^[a-zA-Z0-9_-]{16,96}$")
var validSum = regexp.MustCompile("^[a-f0-9]{64}$")
var errConfig = errors.New("invalid private storage configuration")

// Config is the app's own storage settings (config.json in the storage
// folder): the vault id every machine store for this app carries, the local
// cache, the active encryption key and whether recordings may live only on
// the machine. Listen and PeerIP belonged to the retired storage listener;
// they are read and ignored.
type Config struct {
	ID              string `json:"id"`
	Listen          string `json:"listen,omitempty"`
	PeerIP          string `json:"peer_ip,omitempty"`
	CacheMiB        int64  `json:"cache_mib"`
	ActiveKey       string `json:"active_key"`
	AllowRemoteOnly bool   `json:"allow_remote_only"`
	Enabled         bool   `json:"enabled"`
}

// DefaultCatalogueBudgetMiB is the catalogue's own budget when the host
// offered a catalogue folder without one. It is never shared with the
// object pool.
const DefaultCatalogueBudgetMiB = 50 << 10

// ValidID: a vault id (32 lower-case hex digits).
func ValidID(id string) bool { return validID.MatchString(id) }

func ReadConfig(dir string) (Config, error) {
	// Old managed installations explicitly persisted an exclusion. Never
	// silently widen their scope when upgrading the app outside make deploy.
	var wire struct {
		Config
		LegacyScope json.RawMessage `json:"allow_private"`
	}
	b, err := os.ReadFile(filepath.Join(dir, "config.json"))
	if err != nil {
		return Config{}, err
	}
	d := json.NewDecoder(bytes.NewReader(b))
	d.DisallowUnknownFields()
	if !json.Valid(b) || d.Decode(&wire) != nil {
		return Config{}, errConfig
	}
	if wire.LegacyScope != nil && string(wire.LegacyScope) != "true" {
		return Config{}, errors.New("review legacy storage scope before upgrading")
	}
	c := wire.Config
	if !validID.MatchString(c.ID) || c.CacheMiB < 0 || c.CacheMiB > 1<<40 {
		return c, errConfig
	}
	return c, nil
}

// InitConfig makes the storage settings of an app that never had any: a
// fresh vault id, a 2 GiB local cache, encryption on with fresh keys, and
// recordings never only on a machine. It refuses a folder that already
// holds keys, so lost settings are never papered over.
func InitConfig(dir string) (Config, error) {
	keys := filepath.Join(dir, "keys")
	if names, _ := filepath.Glob(filepath.Join(keys, "*.key")); len(names) > 0 {
		return Config{}, errors.New("storage keys exist without their settings: restore config.json")
	}
	if err := os.MkdirAll(keys, 0o700); err != nil {
		return Config{}, err
	}
	var id [16]byte
	rand.Read(id[:])
	var active [12]byte
	rand.Read(active[:])
	c := Config{ID: hex.EncodeToString(id[:]), CacheMiB: 2048, ActiveKey: hex.EncodeToString(active[:]), Enabled: true}
	for _, name := range []string{"integrity", c.ActiveKey} {
		var k [32]byte
		rand.Read(k[:])
		f, err := os.OpenFile(filepath.Join(keys, name+".key"), os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0o600)
		if err != nil {
			return Config{}, err
		}
		_, err = f.Write(k[:])
		if e := f.Close(); err == nil {
			err = e
		}
		if err != nil {
			return Config{}, err
		}
	}
	b, _ := json.MarshalIndent(c, "", "  ")
	tmp := filepath.Join(dir, ".config.json.tmp")
	if err := os.WriteFile(tmp, append(b, '\n'), 0o600); err != nil {
		return Config{}, err
	}
	return c, os.Rename(tmp, filepath.Join(dir, "config.json"))
}

// EncryptionKey returns the key id to seal new objects with when an admin
// switches encryption on: the most recent encryption key already in the
// folder (switching off never deletes one, older objects need it), or a
// fresh one. The key itself never leaves the folder.
func EncryptionKey(dir string) (string, error) {
	keys := filepath.Join(dir, "keys")
	names, _ := filepath.Glob(filepath.Join(keys, "*.key"))
	best, bestAt := "", int64(0)
	for _, n := range names {
		id := strings.TrimSuffix(filepath.Base(n), ".key")
		st, err := os.Lstat(n)
		if id == "integrity" || err != nil || !st.Mode().IsRegular() || st.Size() != 32 || st.Mode().Perm()&0o077 != 0 || !validKeyID.MatchString(id) {
			continue
		}
		if at := st.ModTime().UnixNano(); best == "" || at > bestAt {
			best, bestAt = id, at
		}
	}
	if best != "" {
		return best, nil
	}
	if err := os.MkdirAll(keys, 0o700); err != nil {
		return "", err
	}
	var id [12]byte
	rand.Read(id[:])
	name := hex.EncodeToString(id[:])
	var k [32]byte
	rand.Read(k[:])
	f, err := os.OpenFile(filepath.Join(keys, name+".key"), os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0o600)
	if err != nil {
		return "", err
	}
	_, err = f.Write(k[:])
	if e := f.Close(); err == nil {
		err = e
	}
	if err == nil {
		err = syncDir(keys)
	}
	return name, err
}

func syncDir(dir string) error {
	d, err := os.Open(dir)
	if err != nil {
		return err
	}
	defer d.Close()
	return d.Sync()
}

var validKeyID = regexp.MustCompile("^[a-zA-Z0-9_-]{1,48}$")

// WriteConfig replaces config.json atomically (an admin switched "only on
// the machine" in Beheer). The id and keys never change here.
func WriteConfig(dir string, c Config) error {
	if !validID.MatchString(c.ID) {
		return errConfig
	}
	b, _ := json.MarshalIndent(c, "", "  ")
	tmp := filepath.Join(dir, ".config.json.tmp")
	if err := os.WriteFile(tmp, append(b, '\n'), 0o600); err != nil {
		return err
	}
	return os.Rename(tmp, filepath.Join(dir, "config.json"))
}
