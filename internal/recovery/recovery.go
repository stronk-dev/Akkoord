// Package recovery is the recovery sheet and secrets bundle (DESIGN §9,
// "The recovery sheet"): the key files that live outside the database
// (backup.key, provider.key, the recordings storage settings and keys, the
// media link key) merged into one bundle, offered once to an admin as a
// printable sheet and a file, and confirmed by typing back a check code.
//
// The sheet carries backup.key as a recovery code: 52 Crockford base32
// characters plus 4 check characters, in groups of four. With it and a
// backup (a folder or a machine's sealed snapshots, which carry the other
// key files) a server comes back. The file carries every key file itself,
// between armour lines, so the keys also come back without a snapshot.
package recovery

import (
	"bytes"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path"
	"path/filepath"
	"regexp"
	"sort"
	"strings"

	"github.com/stronk-dev/akkoord/internal/dbbackup"
)

// KeyName is backup.key's name inside a bundle.
const KeyName = dbbackup.KeyFile

const (
	begin  = "-----BEGIN AKKOORD RECOVERY-----"
	end    = "-----END AKKOORD RECOVERY-----"
	format = 1
)

// Names a bundle may hold, relative to the data folder.
var validName = regexp.MustCompile(`^(backup\.key|provider\.key|storage/(s3/)?config\.json|storage/(s3/)?keys/[a-zA-Z0-9_-]{1,48}\.key|media/\.urlkey)$`)

// ValidName reports whether name may be in a bundle.
func ValidName(name string) bool { return validName.MatchString(name) }

var (
	// ErrNoBundle: the text holds no recovery block.
	ErrNoBundle = errors.New("no Akkoord recovery block in this file")
	// ErrBundle: the block is damaged or incomplete.
	ErrBundle = errors.New("the recovery block is damaged or incomplete")
	// ErrCode: the recovery code is mistyped.
	ErrCode = errors.New("the recovery code is mistyped")
)

// File is one key file: its name relative to the data folder and its bytes.
type File struct {
	Name string `json:"name"`
	Data []byte `json:"data"`
	SHA  string `json:"sha256"`
}

// Bundle is every key file outside the database.
type Bundle struct {
	Format  int    `json:"format"`
	Created int64  `json:"created"`
	KeyID   string `json:"key_id"`
	Files   []File `json:"files"`
}

// Source is one key file to collect: the name in the bundle and where it
// is on this host.
type Source struct{ Name, Path string }

// Collect reads the key files (missing optional files are left out;
// backup.key must be there) into a bundle.
func Collect(src []Source, created int64) (Bundle, error) {
	b := Bundle{Format: format, Created: created}
	seen := map[string]bool{}
	for _, s := range src {
		if !ValidName(s.Name) || seen[s.Name] {
			return b, fmt.Errorf("recovery: bad name %q", s.Name)
		}
		raw, err := os.ReadFile(s.Path)
		if errors.Is(err, os.ErrNotExist) && s.Name != KeyName {
			continue
		}
		if err != nil {
			return b, fmt.Errorf("recovery: %s: %w", s.Name, err)
		}
		seen[s.Name] = true
		b.Files = append(b.Files, File{Name: s.Name, Data: raw, SHA: sum(raw)})
	}
	sort.Slice(b.Files, func(i, j int) bool { return order(b.Files[i].Name) < order(b.Files[j].Name) })
	k, err := b.Key()
	if err != nil {
		return b, err
	}
	b.KeyID = k.ID()
	return b, nil
}

// order puts backup.key first, then the rest by name.
func order(n string) string {
	if n == KeyName {
		return ""
	}
	return n
}

func sum(b []byte) string { h := sha256.Sum256(b); return hex.EncodeToString(h[:]) }

// Key is the bundle's backup.key.
func (b Bundle) Key() (dbbackup.Key, error) {
	for _, f := range b.Files {
		if f.Name == KeyName {
			return parseKeyFile(f.Data)
		}
	}
	return nil, errors.New("recovery: the bundle holds no backup.key")
}

func parseKeyFile(raw []byte) (dbbackup.Key, error) {
	k, err := base64.StdEncoding.DecodeString(strings.TrimSpace(string(raw)))
	if err != nil || len(k) != 32 {
		return nil, errors.New("recovery: backup.key is not a 32-byte base64 key")
	}
	return k, nil
}

// Names lists the files in the bundle.
func (b Bundle) Names() []string {
	out := make([]string, len(b.Files))
	for i, f := range b.Files {
		out[i] = f.Name
	}
	return out
}

// Armor is the bundle between armour lines, base64 in lines of 64.
func (b Bundle) Armor() string {
	raw, _ := json.Marshal(b)
	enc := base64.StdEncoding.EncodeToString(raw)
	var w strings.Builder
	w.WriteString(begin + "\n")
	for len(enc) > 64 {
		w.WriteString(enc[:64] + "\n")
		enc = enc[64:]
	}
	w.WriteString(enc + "\n" + end + "\n")
	return w.String()
}

// Parse finds the armoured block in text (a recovery file, with whatever
// lines the admin's language put around it) and checks every file.
func Parse(text []byte) (Bundle, error) {
	var b Bundle
	i := bytes.Index(text, []byte(begin))
	if i < 0 {
		return b, ErrNoBundle
	}
	rest := text[i+len(begin):]
	j := bytes.Index(rest, []byte(end))
	if j < 0 {
		return b, ErrBundle
	}
	body := strings.Join(strings.Fields(string(rest[:j])), "")
	raw, err := base64.StdEncoding.DecodeString(body)
	if err != nil || json.Unmarshal(raw, &b) != nil || b.Format != format {
		return b, ErrBundle
	}
	seen := map[string]bool{}
	for _, f := range b.Files {
		if !ValidName(f.Name) || seen[f.Name] || sum(f.Data) != f.SHA {
			return b, ErrBundle
		}
		seen[f.Name] = true
	}
	k, err := b.Key()
	if err != nil || k.ID() != b.KeyID {
		return b, ErrBundle
	}
	return b, nil
}

// Install writes the bundle's files under dir (the new data folder),
// 0600, folders 0700. A file that is already there with the same bytes is
// left; one with other bytes stops the install before anything is written.
func Install(b Bundle, dir string) ([]string, error) {
	var todo []File
	for _, f := range b.Files {
		if !ValidName(f.Name) || path.Clean(f.Name) != f.Name {
			return nil, ErrBundle
		}
		have, err := os.ReadFile(filepath.Join(dir, filepath.FromSlash(f.Name)))
		switch {
		case err == nil && bytes.Equal(have, f.Data):
			continue
		case err == nil:
			return nil, fmt.Errorf("recovery: %s is already there with other contents", f.Name)
		case !errors.Is(err, os.ErrNotExist):
			return nil, err
		}
		todo = append(todo, f)
	}
	var wrote []string
	for _, f := range todo {
		dst := filepath.Join(dir, filepath.FromSlash(f.Name))
		if err := os.MkdirAll(filepath.Dir(dst), 0o700); err != nil {
			return wrote, err
		}
		fh, err := os.OpenFile(dst, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0o600)
		if err != nil {
			return wrote, err
		}
		_, err = fh.Write(f.Data)
		if e := fh.Close(); err == nil {
			err = e
		}
		if err != nil {
			return wrote, err
		}
		wrote = append(wrote, f.Name)
	}
	return wrote, nil
}

// ---------- the codes on the sheet ----------

const crockford = "0123456789ABCDEFGHJKMNPQRSTVWXYZ"

func b32(raw []byte, n int) string {
	var out strings.Builder
	var acc uint64
	bits := 0
	for _, c := range raw {
		acc, bits = acc<<8|uint64(c), bits+8
		for bits >= 5 && out.Len() < n {
			bits -= 5
			out.WriteByte(crockford[acc>>uint(bits)&31])
		}
	}
	if bits > 0 && out.Len() < n {
		out.WriteByte(crockford[acc<<uint(5-bits)&31])
	}
	return out.String()
}

func groups(s string, n int) string {
	var parts []string
	for len(s) > n {
		parts = append(parts, s[:n])
		s = s[n:]
	}
	return strings.Join(append(parts, s), "-")
}

func codeCheck(k []byte) string {
	h := sha256.Sum256(append([]byte("akkoord-recovery-code\x00"), k...))
	return b32(h[:3], 4)
}

// Code is backup.key as the sheet prints it: 56 characters in 14 groups
// of four, the last group a check against typos.
func Code(k dbbackup.Key) string { return groups(b32(k, 52)+codeCheck(k), 4) }

// normalize: upper case, no spaces or dashes, O→0, I and L→1.
func normalize(s string) string {
	return strings.Map(func(r rune) rune {
		switch r {
		case ' ', '-', '\t', '\n', '\r':
			return -1
		case 'O', 'o':
			return '0'
		case 'I', 'i', 'L', 'l':
			return '1'
		}
		if r >= 'a' && r <= 'z' {
			return r - 'a' + 'A'
		}
		return r
	}, s)
}

// ParseCode reads a typed recovery code back into backup.key.
func ParseCode(s string) (dbbackup.Key, error) {
	s = normalize(s)
	if len(s) != 56 {
		return nil, ErrCode
	}
	var acc uint64
	bits := 0
	k := make([]byte, 0, 32)
	for i := 0; i < 52; i++ {
		v := strings.IndexByte(crockford, s[i])
		if v < 0 {
			return nil, ErrCode
		}
		acc, bits = acc<<5|uint64(v), bits+5
		if bits >= 8 {
			bits -= 8
			k = append(k, byte(acc>>uint(bits)))
		}
	}
	if acc&(1<<uint(bits)-1) != 0 || len(k) != 32 || codeCheck(k) != s[52:] {
		return nil, ErrCode
	}
	return k, nil
}

// Check is the short code the admin types back to confirm they kept the
// sheet or the file (6 characters as XXX-XXX). It reveals nothing of the
// key.
func Check(k dbbackup.Key) string {
	h := sha256.Sum256(append([]byte("akkoord-recovery-check\x00"), k...))
	return groups(b32(h[:4], 6), 3)
}

// CheckMatches compares a typed check code, forgiving case, spaces and
// dashes.
func CheckMatches(k dbbackup.Key, typed string) bool {
	return subtle.ConstantTimeCompare([]byte(normalize(Check(k))), []byte(normalize(typed))) == 1
}

// KeyFrom reads backup.key from a file that is either backup.key itself
// or a recovery file.
func KeyFrom(p string) (dbbackup.Key, *Bundle, error) {
	raw, err := os.ReadFile(p)
	if err != nil {
		return nil, nil, err
	}
	if bytes.Contains(raw, []byte(begin)) {
		b, err := Parse(raw)
		if err != nil {
			return nil, nil, err
		}
		k, err := b.Key()
		return k, &b, err
	}
	k, err := parseKeyFile(raw)
	return k, nil, err
}
