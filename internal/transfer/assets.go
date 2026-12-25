package transfer

import (
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"slices"
	"strconv"
	"strings"

	"github.com/stronk-dev/akkoord/internal/server"
	"github.com/stronk-dev/akkoord/internal/store"
)

// Restoring the media graph (V07, DESIGN §9f). Every asset is streamed from
// the bundle into a hidden staging file in the folder it will live in,
// hashed while read; photos and videos are cleaned and derived there by the
// upload code. Inside the import transaction each staged file is renamed to
// its final name next to the row that owns it, so rows and files appear
// together. Any error removes what was renamed and staged. A killed run
// leaves at most this bundle's staging and files no row owns: a retry
// removes the staging, stages again and renames over such leftovers.

// stager holds one run's staging and what it installed.
type stager struct {
	prefix          string // ".import-<first 16 digits of the manifest digest>-"
	recDir, media   string
	installed       []string           // final paths renamed in this run
	rows            map[string][]int64 // new row ids by kind, for placement
	staged          map[int64]stagedAsset
	recordings      int
	photos, videos  int
	derive, waiting int
}

type stagedAsset struct {
	dir, ext string
	suffixes []string // media: what PrepareMedia wrote next to the stem
}

func newStager(digest, recDir, media string) *stager {
	return &stager{prefix: ".import-" + digest[:16] + "-", recDir: recDir, media: media, staged: map[int64]stagedAsset{}, rows: map[string][]int64{}}
}

// sweep removes this bundle's staging from an earlier, killed run.
func (s *stager) sweep() {
	for _, dir := range []string{s.recDir, s.media} {
		leftovers, _ := filepath.Glob(filepath.Join(dir, s.prefix+"*"))
		for _, p := range leftovers {
			os.Remove(p)
		}
	}
}

func (s *stager) stem(dir string, id int64) string {
	return filepath.Join(dir, s.prefix+strconv.FormatInt(id, 10))
}

// copy streams blob b into a new file at path, checking its length, CRC and
// SHA-256 as read, and flushes it.
func (p *report) copy(id int64, b blob, path string) error {
	f := p.files[b.Path]
	if f == nil {
		return fmt.Errorf("object %d: missing file", id)
	}
	out, err := os.OpenFile(path, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0o600)
	if err != nil {
		return errors.New("cannot write to this server's recordings or media folder")
	}
	h := sha256.New()
	err = readEntry(f, io.MultiWriter(out, h))
	if err == nil {
		err = out.Sync()
	}
	if cerr := out.Close(); err == nil {
		err = cerr
	}
	if err != nil {
		return fmt.Errorf("object %d: could not be copied (disk full or corrupt stream)", id)
	}
	if hex.EncodeToString(h.Sum(nil)) != b.SHA256 {
		return fmt.Errorf("object %d: changed while importing, obtain a fresh bundle", id)
	}
	return nil
}

// assets stages every asset and fills the import graph. Nothing touches the
// database here.
func (p *report) assets(g *store.BandImport, s *stager) error {
	songKeys := map[int64]bool{}
	for _, sg := range p.m.Songs {
		if sg.VersionOf == 0 {
			songKeys[sg.ID] = true
		}
	}
	// Originals first: a take's source must have its new id before the take.
	list := slices.Clone(p.m.Assets)
	// Own private recordings (V14) are staged like the band's and arrive
	// held for their person's seat (store.ImportRecording.Own).
	own := map[int64]bool{}
	for _, o := range p.m.Own {
		if o.Kind == "recording" {
			own[o.ID] = true
			list = append(list, asset{ID: o.ID, Kind: o.Kind, Owner: o.Person, Song: o.Song, Name: o.Name, At: o.At, Day: o.Day, Part: o.Part, Rec: o.Rec, File: o.File})
		}
	}
	slices.SortStableFunc(list, func(a, b asset) int {
		return boolInt(a.Rec != nil && a.Rec.Take) - boolInt(b.Rec != nil && b.Rec.Take)
	})
	needDir := func(dir string) error {
		if err := os.MkdirAll(dir, 0o700); err != nil {
			return errors.New("cannot create this server's recordings or media folder")
		}
		return nil
	}
	for _, a := range list {
		switch a.Kind {
		case "attachment":
			var buf bytes.Buffer
			h := sha256.New()
			if err := readEntry(p.files[a.File.Path], io.MultiWriter(&buf, h)); err != nil || hex.EncodeToString(h.Sum(nil)) != a.File.SHA256 {
				return fmt.Errorf("object %d: changed while importing, obtain a fresh bundle", a.ID)
			}
			name := a.Name
			if name == "" {
				name = "blad.pdf"
			}
			mime := store.SongFileMime(name, buf.Bytes())
			if mime == "" {
				return fmt.Errorf("attachment %d: only PDF, .docx or .odt files", a.ID)
			}
			g.Files = append(g.Files, store.ImportFile{Song: a.Song, Owner: a.Owner, At: a.At, Name: name, Mime: mime, Data: buf.Bytes()})
		case "recording":
			if err := needDir(s.recDir); err != nil {
				return err
			}
			path := s.stem(s.recDir, a.ID)
			if err := p.copy(a.ID, a.File, path); err != nil {
				return err
			}
			head := make([]byte, 16)
			f, err := os.Open(path)
			if err != nil {
				return err
			}
			n, _ := io.ReadFull(f, head)
			f.Close()
			ext, mime := server.SniffRecording(head[:n])
			if ext == "" {
				return fmt.Errorf("recording %d: not an audio file this server accepts", a.ID)
			}
			r := a.Rec
			chs, _ := json.Marshal(r.Chapters)
			sks, _ := json.Marshal(r.Skips)
			chapters, skips, err := server.RestoredEdit(a.Name, a.Day, a.Part, r.State, r.Duration, r.Gain, chs, sks, songKeys)
			if err != nil {
				return fmt.Errorf("recording %d: %v", a.ID, err)
			}
			ir := store.ImportRecording{Key: a.ID, Event: a.Event, Owner: a.Owner, Song: a.Song, Version: r.Version, Setlist: r.Setlist, Source: r.Source, At: a.At, Size: a.File.Size,
				Name: a.Name, Day: a.Day, Part: a.Part, Kind: r.Kind, State: r.State, Origin: r.Origin, Ext: ext, Mime: mime,
				SourceChapter: r.SourceChapter, StemGroup: r.StemGroup, StemLabel: r.StemLabel, Duration: r.Duration, Gain: r.Gain,
				Norm: r.Norm, Take: r.Take, OwnWork: r.OwnWork, Aanhang: r.Aanhang, Kept: r.Kept, Skips: skips, Own: own[a.ID]}
			if err := json.Unmarshal(chapters, &ir.Chapters); err != nil {
				return err
			}
			g.Recordings = append(g.Recordings, ir)
			s.staged[a.ID] = stagedAsset{dir: s.recDir, ext: ext}
			s.recordings++
			s.derive++ // probe, peaks and listening copy: the server's start-up scan
		case "photo", "video":
			if err := needDir(s.media); err != nil {
				return err
			}
			stem := s.stem(s.media, a.ID)
			if err := p.copy(a.ID, a.File, stem); err != nil {
				return err
			}
			out, err := server.PrepareMedia(stem, stem)
			if err != nil || out.Kind != a.Kind {
				return fmt.Errorf("%s %d: unreadable, or not a %s (obtain a fresh bundle)", a.Kind, a.ID, a.Kind)
			}
			var size, total int64
			for _, suffix := range out.Staged {
				st, err := os.Stat(stem + suffix)
				if err != nil {
					return err
				}
				if suffix == ".o" {
					size = st.Size()
				}
				total += st.Size()
			}
			taken, src := a.At*1000, "upload"
			switch {
			case a.Taken > 0:
				taken, src = a.Taken, "meta" // the source's own capture time
			case out.TakenAt > 0 && a.Kind == "photo":
				taken, src = out.TakenAt, "exif"
			case out.TakenAt > 0:
				taken, src = out.TakenAt, "meta"
			}
			g.Media = append(g.Media, store.ImportMedia{Key: a.ID, Event: a.Event, Owner: a.Owner, Song: a.Song, At: a.At, TakenAt: taken, Size: size, Bytes: total,
				Day: a.Day, Part: a.Part, Kind: out.Kind, State: out.State, Warn: out.Warn, Name: a.Name, Ext: out.Ext, Mime: out.Mime,
				SHA: a.File.SHA256, TakenSrc: src, Width: out.Width, Height: out.Height, Duration: out.Duration, Thumb: out.Thumb, Display: out.Display})
			s.staged[a.ID] = stagedAsset{dir: s.media, ext: out.Ext, suffixes: out.Staged}
			if a.Kind == "photo" {
				s.photos++
			} else {
				s.videos++
			}
			switch {
			case out.State != "ready":
				s.waiting++ // hidden until this server removes the location
			case a.Kind == "video":
				s.derive++ // poster and playback copies where the server makes them
			}
		}
	}
	return nil
}

func boolInt(b bool) int {
	if b {
		return 1
	}
	return 0
}

// install renames asset key's staged files to the final names of row id.
func (s *stager) install(kind string, key, id int64) error {
	a, ok := s.staged[key]
	if !ok {
		return fmt.Errorf("object %d: not staged", key)
	}
	moves := map[string]string{}
	if kind == "recording" {
		moves[s.stem(a.dir, key)] = filepath.Join(a.dir, strconv.FormatInt(id, 10)+"."+a.ext)
	} else {
		for _, suffix := range a.suffixes {
			moves[s.stem(a.dir, key)+suffix] = filepath.Join(a.dir, server.MediaFile(id, a.ext, suffix))
		}
	}
	for from, to := range moves {
		// A final name without a row is a leftover of a killed run: replace it.
		if err := os.Rename(from, to); err != nil {
			return errors.New("cannot install a restored file")
		}
		s.installed = append(s.installed, to)
	}
	s.rows[kind] = append(s.rows[kind], id)
	// The directory entries must be durable before the rows commit.
	d, err := os.Open(a.dir)
	if err != nil {
		return err
	}
	defer d.Close()
	return d.Sync()
}

// undo removes what this run installed and staged.
func (s *stager) undo() {
	for _, p := range s.installed {
		if strings.HasPrefix(filepath.Base(p), ".") {
			continue
		}
		os.Remove(p)
	}
	s.installed, s.rows = nil, map[string][]int64{}
	s.sweep()
}
