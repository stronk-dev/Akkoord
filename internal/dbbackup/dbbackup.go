// Package dbbackup makes and opens sealed database backups (DESIGN §9,
// "Backups on a machine").
//
// A backup is one file: a consistent snapshot of the SQLite database (taken
// with VACUUM INTO) plus the key files that live outside the database
// (provider.key, the recordings storage settings and keys, the media link
// key), packed as a
// gzip-compressed tar with a manifest, and sealed with AES-256-GCM in 1 MiB
// chunks under a key derived from backup.key and a random salt. The chunk
// counter and a final-chunk flag are in each nonce, so a reordered, cut or
// changed file never opens. backup.key never leaves the app host: a machine
// that keeps the sealed files cannot read them.
package dbbackup

import (
	"archive/tar"
	"bufio"
	"bytes"
	"compress/gzip"
	"context"
	"crypto/aes"
	"crypto/cipher"
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"database/sql"
	"encoding/base64"
	"encoding/binary"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"path"
	"path/filepath"
	"regexp"
	"strings"
	"time"

	_ "modernc.org/sqlite"
)

const (
	magic     = "AKBAK001"
	saltSize  = 32
	idSize    = 8
	chunkSize = 1 << 20
	// HeaderSize: magic, key id and salt.
	HeaderSize = len(magic) + idSize + saltSize
	// DBName is the database's name inside a backup.
	DBName = "akkoord.db"
	// KeyFile is the backup key's file name next to the database.
	KeyFile = "backup.key"
	// vaultMagic starts an object file in a machine's store (vaultdisk):
	// magic, size and SHA-256 before the payload.
	vaultMagic  = "AKVAULT1"
	vaultHeader = len(vaultMagic) + 8 + sha256.Size
)

var (
	// ErrKey: the backup was sealed under another key.
	ErrKey = errors.New("backup was made with another backup.key")
	// ErrCorrupt: the file does not open or its contents do not match.
	ErrCorrupt = errors.New("backup is damaged or incomplete")
	// ErrNewer: the database inside is newer than this program.
	ErrNewer = errors.New("backup is from a newer version of Akkoord")
)

// File is one key file to include, by its name inside the backup
// (provider.key, storage/config.json, storage/keys/<id>.key, the same two
// under storage/s3/ for the S3 originals, media/.urlkey).
type File struct {
	Name string
	Path string
}

// Manifest describes a backup's contents.
type Manifest struct {
	Format   int            `json:"format"`
	Created  int64          `json:"created"`
	Version  string         `json:"version"`
	Schema   int            `json:"schema"`
	DBBytes  int64          `json:"db_bytes"`
	DBSHA256 string         `json:"db_sha256"`
	Files    []ManifestFile `json:"files"`
	// Objects: the recordings and media files of a folder backup, each
	// sealed on its own next to the snapshot (SealObject). Empty for a
	// backup on a machine.
	Objects []Object `json:"objects,omitempty"`
}

// Object is one recordings or media file a backup refers to: where it goes
// back (Class and the slash-separated Name inside that folder), its size
// and SHA-256, and the sealed object that holds it (ObjectID).
type Object struct {
	Class  string `json:"class"`
	Name   string `json:"name"`
	Bytes  int64  `json:"bytes"`
	SHA256 string `json:"sha256"`
	ID     string `json:"id"`
}

// ManifestFile is one packed file with its checksum.
type ManifestFile struct {
	Name   string `json:"name"`
	Bytes  int64  `json:"bytes"`
	SHA256 string `json:"sha256"`
}

// media/.urlkey is the secret of the signed media links (E20): without it a
// restored server would refuse every media link it handed out.
var validName = regexp.MustCompile(`^(provider\.key|storage/(s3/)?config\.json|storage/(s3/)?keys/[a-zA-Z0-9_-]{1,48}\.key|media/\.urlkey)$`)

// ---------- key ----------

// Key is backup.key: 32 random bytes, base64, mode 0600, next to the
// database. It is made on first use and never sent anywhere.
type Key []byte

// LoadKey reads the key file, or makes it when create is set and it does
// not exist.
func LoadKey(p string, create bool) (Key, error) {
	raw, err := os.ReadFile(p)
	if err == nil {
		k, err := base64.StdEncoding.DecodeString(strings.TrimSpace(string(raw)))
		if err != nil || len(k) != 32 {
			return nil, errors.New("backup.key is not a 32-byte base64 key")
		}
		return k, nil
	}
	if !errors.Is(err, os.ErrNotExist) || !create {
		return nil, err
	}
	k := make([]byte, 32)
	rand.Read(k)
	f, err := os.OpenFile(p, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0o600)
	if errors.Is(err, os.ErrExist) {
		return LoadKey(p, false)
	}
	if err != nil {
		return nil, err
	}
	_, err = f.WriteString(base64.StdEncoding.EncodeToString(k) + "\n")
	if e := f.Close(); err == nil {
		err = e
	}
	if err != nil {
		os.Remove(p)
		return nil, err
	}
	return k, nil
}

// ID is the key's fingerprint (16 hex digits): Beheer shows it so the
// operator can check that the copy they keep is the right one.
func (k Key) ID() string {
	s := sha256.Sum256(append([]byte("akkoord-backup-key-id\x00"), k...))
	return hex.EncodeToString(s[:idSize])
}

// PoolID is the id the machine's backup folder carries for this key (32
// hex digits). It reveals nothing of the key.
func (k Key) PoolID() string {
	s := sha256.Sum256(append([]byte("akkoord-backup-pool\x00"), k...))
	return hex.EncodeToString(s[:16])
}

func (k Key) aead(salt []byte) (cipher.AEAD, error) {
	if len(k) != 32 {
		return nil, ErrKey
	}
	m := hmac.New(sha256.New, k)
	m.Write([]byte("akkoord-backup-v1\x00"))
	m.Write(salt)
	block, err := aes.NewCipher(m.Sum(nil))
	if err != nil {
		return nil, err
	}
	return cipher.NewGCM(block)
}

// ---------- snapshot ----------

// Snapshot writes a consistent copy of the live database to dst with VACUUM
// INTO: one read transaction, compacted, without a WAL.
func Snapshot(ctx context.Context, db *sql.DB, dst string) error {
	os.Remove(dst)
	if _, err := db.ExecContext(ctx, `VACUUM INTO ?`, dst); err != nil {
		os.Remove(dst)
		return fmt.Errorf("snapshot: %w", err)
	}
	return os.Chmod(dst, 0o600)
}

// FileSum is a file's size and SHA-256.
func FileSum(p string) (int64, string, error) {
	f, err := os.Open(p)
	if err != nil {
		return 0, "", err
	}
	defer f.Close()
	h := sha256.New()
	n, err := io.Copy(h, f)
	return n, hex.EncodeToString(h.Sum(nil)), err
}

// ---------- seal ----------

type sealer struct {
	w     io.Writer
	aead  cipher.AEAD
	ad    []byte
	buf   []byte
	n     uint64
	plain int64
}

func nonce(n uint64, final bool) []byte {
	b := make([]byte, 12)
	binary.BigEndian.PutUint64(b, n)
	if final {
		b[11] = 1
	}
	return b
}

func (s *sealer) Write(p []byte) (int, error) {
	total := len(p)
	for len(p) > 0 {
		take := min(chunkSize-len(s.buf), len(p))
		s.buf = append(s.buf, p[:take]...)
		p = p[take:]
		if len(s.buf) == chunkSize {
			if err := s.flush(false); err != nil {
				return 0, err
			}
		}
	}
	s.plain += int64(total)
	return total, nil
}

func (s *sealer) flush(final bool) error {
	ct := s.aead.Seal(nil, nonce(s.n, final), s.buf, s.ad)
	s.n++
	s.buf = s.buf[:0]
	var l [4]byte
	binary.BigEndian.PutUint32(l[:], uint32(len(ct)))
	if _, err := s.w.Write(l[:]); err != nil {
		return err
	}
	_, err := s.w.Write(ct)
	return err
}

// Seal writes a backup of the snapshot at dbPath (schema is its user
// version) and the given key files to w.
func Seal(w io.Writer, k Key, dbPath string, schema int, version string, created int64, files []File) (Manifest, error) {
	return SealWith(w, k, dbPath, schema, version, created, files, nil)
}

// SealWith is Seal with the list of sealed recordings and media objects the
// backup refers to (a folder backup).
func SealWith(w io.Writer, k Key, dbPath string, schema int, version string, created int64, files []File, objects []Object) (Manifest, error) {
	m := Manifest{Format: 1, Created: created, Version: version, Schema: schema, Files: []ManifestFile{}, Objects: objects}
	var err error
	if m.DBBytes, m.DBSHA256, err = FileSum(dbPath); err != nil {
		return m, err
	}
	type entry struct{ name, path string }
	entries := []entry{{DBName, dbPath}}
	for _, f := range files {
		if !validName.MatchString(f.Name) {
			return m, fmt.Errorf("backup: %q is not a known key file", f.Name)
		}
		n, sum, err := FileSum(f.Path)
		if errors.Is(err, os.ErrNotExist) {
			continue
		}
		if err != nil {
			return m, err
		}
		m.Files = append(m.Files, ManifestFile{Name: f.Name, Bytes: n, SHA256: sum})
		entries = append(entries, entry{f.Name, f.Path})
	}
	salt := make([]byte, saltSize)
	rand.Read(salt)
	aead, err := k.aead(salt)
	if err != nil {
		return m, err
	}
	head := append(append([]byte(magic), make([]byte, idSize)...), salt...)
	id, _ := hex.DecodeString(k.ID())
	copy(head[len(magic):], id)
	if _, err := w.Write(head); err != nil {
		return m, err
	}
	s := &sealer{w: w, aead: aead, ad: head, buf: make([]byte, 0, chunkSize)}
	gz, _ := gzip.NewWriterLevel(s, gzip.DefaultCompression)
	tw := tar.NewWriter(gz)
	mj, _ := json.Marshal(m)
	put := func(name string, size int64, r io.Reader) error {
		if err := tw.WriteHeader(&tar.Header{Name: name, Mode: 0o600, Size: size, Typeflag: tar.TypeReg, ModTime: unix(created), Format: tar.FormatPAX}); err != nil {
			return err
		}
		n, err := io.Copy(tw, r)
		if err == nil && n != size {
			err = errors.New("backup: a file changed while it was packed")
		}
		return err
	}
	if err := put("manifest.json", int64(len(mj)), bytes.NewReader(mj)); err != nil {
		return m, err
	}
	for i, e := range entries {
		f, err := os.Open(e.path)
		if err != nil {
			return m, err
		}
		size := m.DBBytes
		if i > 0 {
			size = m.Files[i-1].Bytes
		}
		err = put(e.name, size, f)
		f.Close()
		if err != nil {
			return m, err
		}
	}
	if err := tw.Close(); err != nil {
		return m, err
	}
	if err := gz.Close(); err != nil {
		return m, err
	}
	return m, s.flush(true)
}

// ---------- open ----------

type opener struct {
	r     *bufio.Reader
	aead  cipher.AEAD
	ad    []byte
	n     uint64
	buf   []byte
	done  bool
	limit int
}

func (o *opener) Read(p []byte) (int, error) {
	for len(o.buf) == 0 {
		if o.done {
			return 0, io.EOF
		}
		var l [4]byte
		if _, err := io.ReadFull(o.r, l[:]); err != nil {
			return 0, ErrCorrupt
		}
		n := int(binary.BigEndian.Uint32(l[:]))
		if n < o.aead.Overhead() || n > o.limit {
			return 0, ErrCorrupt
		}
		ct := make([]byte, n)
		if _, err := io.ReadFull(o.r, ct); err != nil {
			return 0, ErrCorrupt
		}
		final := false
		pt, err := o.aead.Open(nil, nonce(o.n, false), ct, o.ad)
		if err != nil {
			pt, err = o.aead.Open(nil, nonce(o.n, true), ct, o.ad)
			final = true
		}
		if err != nil {
			return 0, ErrCorrupt
		}
		o.n++
		o.buf = pt
		if final {
			o.done = true
			if _, err := o.r.ReadByte(); err != io.EOF {
				return 0, ErrCorrupt
			}
		}
	}
	n := copy(p, o.buf)
	o.buf = o.buf[n:]
	return n, nil
}

// unwrap skips a machine store's object header, so a sealed file copied
// straight from the machine's disk opens too.
func unwrap(r *bufio.Reader) error {
	b, err := r.Peek(len(vaultMagic))
	if err != nil {
		return ErrCorrupt
	}
	if string(b) == vaultMagic {
		_, err = r.Discard(vaultHeader)
	}
	return err
}

// Restore opens a backup from r with k and unpacks it into dir, which must
// be empty or missing. Every file is checked against the manifest; nothing
// outside the known names is written. It does not check the database
// itself: call Verify.
func Restore(r io.Reader, k Key, dir string) (Manifest, error) {
	var m Manifest
	br := bufio.NewReaderSize(r, 64<<10)
	if err := unwrap(br); err != nil {
		return m, ErrCorrupt
	}
	head := make([]byte, HeaderSize)
	if _, err := io.ReadFull(br, head); err != nil || string(head[:len(magic)]) != magic {
		return m, ErrCorrupt
	}
	if hex.EncodeToString(head[len(magic):len(magic)+idSize]) != k.ID() {
		return m, ErrKey
	}
	aead, err := k.aead(head[len(magic)+idSize:])
	if err != nil {
		return m, err
	}
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return m, err
	}
	if names, _ := os.ReadDir(dir); len(names) > 0 {
		return m, errors.New("restore folder is not empty")
	}
	o := &opener{r: br, aead: aead, ad: head, limit: chunkSize + aead.Overhead()}
	gz, err := gzip.NewReader(o)
	if err != nil {
		return m, ErrCorrupt
	}
	tr := tar.NewReader(gz)
	seen := map[string]string{}
	for i := 0; ; i++ {
		h, err := tr.Next()
		if err == io.EOF {
			break
		}
		if err != nil || h.Typeflag != tar.TypeReg || h.Size < 0 {
			return m, ErrCorrupt
		}
		if i == 0 {
			if h.Name != "manifest.json" || h.Size > 1<<20 {
				return m, ErrCorrupt
			}
			b, err := io.ReadAll(tr)
			if err != nil || json.Unmarshal(b, &m) != nil || m.Format != 1 {
				return m, ErrCorrupt
			}
			continue
		}
		if h.Name != DBName && !validName.MatchString(h.Name) || seen[h.Name] != "" || path.Clean(h.Name) != h.Name {
			return m, ErrCorrupt
		}
		dst := filepath.Join(dir, filepath.FromSlash(h.Name))
		if err := os.MkdirAll(filepath.Dir(dst), 0o700); err != nil {
			return m, err
		}
		f, err := os.OpenFile(dst, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0o600)
		if err != nil {
			return m, err
		}
		hs := sha256.New()
		n, err := io.Copy(io.MultiWriter(f, hs), tr)
		if e := f.Close(); err == nil {
			err = e
		}
		if err != nil {
			return m, ErrCorrupt
		}
		seen[h.Name] = fmt.Sprintf("%d %x", n, hs.Sum(nil))
	}
	if _, err := io.Copy(io.Discard, gz); err != nil {
		return m, ErrCorrupt
	}
	if _, err := o.Read(make([]byte, 1)); err != io.EOF {
		return m, ErrCorrupt
	}
	want := map[string]string{DBName: fmt.Sprintf("%d %s", m.DBBytes, m.DBSHA256)}
	for _, f := range m.Files {
		want[f.Name] = fmt.Sprintf("%d %s", f.Bytes, f.SHA256)
	}
	if len(want) != len(seen) {
		return m, ErrCorrupt
	}
	for name, v := range want {
		if seen[name] != v {
			return m, ErrCorrupt
		}
	}
	return m, nil
}

// Verify checks a restored database: SQLite's integrity_check must say ok
// and its schema version must match the manifest and be one this program
// knows (latest). It opens the copy read-only.
func Verify(ctx context.Context, dir string, m Manifest, latest int) error {
	p := filepath.Join(dir, DBName)
	conn, err := sql.Open("sqlite", "file:"+p+"?mode=ro&_pragma=query_only(1)")
	if err != nil {
		return err
	}
	defer conn.Close()
	var v int
	if err := conn.QueryRowContext(ctx, `PRAGMA user_version`).Scan(&v); err != nil {
		return fmt.Errorf("%w: %v", ErrCorrupt, err)
	}
	if v != m.Schema {
		return fmt.Errorf("%w: schema %d, manifest says %d", ErrCorrupt, v, m.Schema)
	}
	if v > latest {
		return fmt.Errorf("%w: schema %d, this program knows up to %d", ErrNewer, v, latest)
	}
	rows, err := conn.QueryContext(ctx, `PRAGMA integrity_check`)
	if err != nil {
		return fmt.Errorf("%w: %v", ErrCorrupt, err)
	}
	defer rows.Close()
	var lines []string
	for rows.Next() {
		var s string
		if rows.Scan(&s) == nil {
			lines = append(lines, s)
		}
	}
	if err := rows.Err(); err != nil {
		return fmt.Errorf("%w: %v", ErrCorrupt, err)
	}
	if len(lines) != 1 || lines[0] != "ok" {
		return fmt.Errorf("%w: integrity_check: %s", ErrCorrupt, strings.Join(lines[:min(len(lines), 3)], "; "))
	}
	return nil
}

func unix(t int64) time.Time { return time.Unix(t, 0) }

// ---------- objects ----------

// objMagic starts one sealed recordings or media file of a folder backup.
const objMagic = "AKOBJ001"

// ObjectID names the sealed object for a file with this SHA-256: an HMAC
// under the key, so the name says nothing about the contents to someone
// without backup.key, and the same contents are stored once.
func (k Key) ObjectID(sum string) string {
	m := hmac.New(sha256.New, k)
	m.Write([]byte("akkoord-backup-object\x00"))
	m.Write([]byte(sum))
	return hex.EncodeToString(m.Sum(nil)[:16])
}

// SealObject seals the contents of r to w on its own (no compression:
// audio, photos and video do not shrink) and returns the plain size and
// SHA-256 it read.
func SealObject(w io.Writer, k Key, r io.Reader) (int64, string, error) {
	salt := make([]byte, saltSize)
	rand.Read(salt)
	aead, err := k.aead(salt)
	if err != nil {
		return 0, "", err
	}
	head := append(append([]byte(objMagic), make([]byte, idSize)...), salt...)
	id, _ := hex.DecodeString(k.ID())
	copy(head[len(objMagic):], id)
	if _, err := w.Write(head); err != nil {
		return 0, "", err
	}
	s := &sealer{w: w, aead: aead, ad: head, buf: make([]byte, 0, chunkSize)}
	h := sha256.New()
	n, err := io.Copy(io.MultiWriter(s, h), r)
	if err != nil {
		return n, "", err
	}
	return n, hex.EncodeToString(h.Sum(nil)), s.flush(true)
}

// OpenObject opens a sealed object from r with k and writes its contents to
// w; a file copied straight from a machine's store opens too. It returns the size and SHA-256 of what it wrote; a changed, cut or
// reordered object fails with ErrCorrupt before its end is reached.
func OpenObject(r io.Reader, k Key, w io.Writer) (int64, string, error) {
	br := bufio.NewReaderSize(r, 64<<10)
	if err := unwrap(br); err != nil {
		return 0, "", ErrCorrupt
	}
	head := make([]byte, HeaderSize)
	if _, err := io.ReadFull(br, head); err != nil || string(head[:len(objMagic)]) != objMagic {
		return 0, "", ErrCorrupt
	}
	if hex.EncodeToString(head[len(objMagic):len(objMagic)+idSize]) != k.ID() {
		return 0, "", ErrKey
	}
	aead, err := k.aead(head[len(objMagic)+idSize:])
	if err != nil {
		return 0, "", err
	}
	o := &opener{r: br, aead: aead, ad: head, limit: chunkSize + aead.Overhead()}
	h := sha256.New()
	n, err := io.Copy(io.MultiWriter(w, h), o)
	if err != nil {
		return n, "", err
	}
	return n, hex.EncodeToString(h.Sum(nil)), nil
}

// ReplaceKey writes a new random key to p in one rename (a hand-over,
// server/keyrotate.go). The old key is not kept.
func ReplaceKey(p string) (Key, error) {
	k := make([]byte, 32)
	rand.Read(k)
	tmp := p + ".new"
	f, err := os.OpenFile(tmp, os.O_WRONLY|os.O_CREATE|os.O_TRUNC, 0o600)
	if err != nil {
		return nil, err
	}
	_, err = f.WriteString(base64.StdEncoding.EncodeToString(k) + "\n")
	if e := f.Sync(); err == nil {
		err = e
	}
	if e := f.Close(); err == nil {
		err = e
	}
	if err == nil {
		err = os.Rename(tmp, p)
	}
	if err != nil {
		os.Remove(tmp)
		return nil, err
	}
	if d, err := os.Open(filepath.Dir(p)); err == nil {
		d.Sync()
		d.Close()
	}
	return k, nil
}

// RotateKey replaces the key at p after record has noted the old one
// (its id and pool id). No key file: nothing to rotate (false).
func RotateKey(p string, record func(old Key) error) (bool, error) {
	old, err := LoadKey(p, false)
	if errors.Is(err, os.ErrNotExist) {
		return false, nil
	}
	if err != nil {
		return false, err
	}
	if err := record(old); err != nil {
		return false, err
	}
	_, err = ReplaceKey(p)
	return err == nil, err
}
