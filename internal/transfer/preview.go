package transfer

import (
	"bytes"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"strings"
	"time"
	"unicode"

	"github.com/stronk-dev/akkoord/internal/db"
	"github.com/stronk-dev/akkoord/internal/server"
	"github.com/stronk-dev/akkoord/internal/store"
)

type counts struct {
	People      int   `json:"claims_required"`
	Songs       int   `json:"songs"`
	Versions    int   `json:"versions"`
	Revisions   int   `json:"revisions"`
	Setlists    int   `json:"setlists"`
	Slots       int   `json:"slots"`
	Pins        int   `json:"pins"`
	Grips       int   `json:"grips"`
	Snapshots   int   `json:"grip_snapshots"`
	Ink         int   `json:"ink_layers"`
	Attachments int   `json:"attachments"`
	Recordings  int   `json:"recordings"`
	Photos      int   `json:"photos"`
	Videos      int   `json:"videos"`
	Events      int   `json:"events"`
	Answers     int   `json:"availability"`
	Agreements  int   `json:"agreements"`
	Refs        int   `json:"song_refs"`
	Roles       int   `json:"song_roles"`
	Played      int   `json:"played"`
	Gear        int   `json:"gear"`
	Comments    int   `json:"comment_messages"`
	Ratings     int   `json:"ratings"`
	Nights      int   `json:"nights"`
	Shares      int   `json:"shares_to_make_again"`
	Own         int   `json:"own"` // personal items taken by their owner's consent (V14)
	Files       int   `json:"files_checked"`
	Bytes       int64 `json:"bytes_checked"`
}

type report struct {
	Status       string     `json:"status"`
	Verification string     `json:"manifest_verification"`
	Digest       string     `json:"manifest_sha256,omitempty"`
	Schema       int        `json:"schema,omitempty"`
	Counts       *counts    `json:"counts,omitempty"`
	Omitted      *omissions `json:"source_omissions,omitempty"`
	Blocked      *conflicts `json:"source_conflicts,omitempty"`
	Policy       []string   `json:"policy"`
	Error        string     `json:"error,omitempty"`

	m     manifest // the checked manifest, for import-band only
	files entries  // every verified blob, for import-band only
}

// PreviewBand runs before service startup. Its only inputs are a regular
// archive and an optional independently obtained digest of manifest.json.
// Do not accept a target, run migrations, extract files or log input data.
func PreviewBand(args []string, out io.Writer) error {
	const usage = "usage: akkoord preview-band [-sha256 HEX] bundle.zip"
	var expected string
	if len(args) == 3 && args[0] == "-sha256" {
		expected = strings.ToLower(args[1])
		if !hexDigest(expected) {
			return errors.New("provide a 64-digit SHA-256 digest of manifest.json")
		}
		args = args[2:]
	}
	if len(args) != 1 || args[0] == "" || strings.HasPrefix(args[0], "-") {
		return errors.New(usage)
	}
	f, size, err := openBundle(args[0])
	if err != nil {
		return err
	}
	defer f.Close()
	r := report{Status: "rejected", Verification: "unverified", Policy: append([]string{
		"Read-only preview. No target access, import, grant or redirection."}, transferPolicy...)}
	err = r.inspect(f, size, expected)
	if err != nil {
		r.Error = err.Error()
	} else {
		r.Status = "checked"
	}
	if e := json.NewEncoder(out).Encode(r); e != nil {
		return errors.New("could not write preview report")
	}
	return err
}

var transferPolicy = []string{
	"Require an explicit target claim for each person. Never match by name or email.",
	"Private recordings stay behind without separate owner consent. No private bytes are accepted.",
	"Cross-band history stays on the source.",
	"Source revocation takes precedence. Never revive access links. Old public URLs may redirect only temporarily, then return 404.",
	"Source counts and consent cannot be independently established from this file.",
}

// openBundle opens one regular local file and refuses a swap while opening.
func openBundle(path string) (*os.File, int64, error) {
	info, err := os.Lstat(path)
	if err != nil || !info.Mode().IsRegular() {
		return nil, 0, errors.New("choose a regular local bundle file")
	}
	f, err := os.Open(path)
	if err != nil {
		return nil, 0, errors.New("cannot open the local bundle for reading")
	}
	opened, err := f.Stat()
	if err != nil || !os.SameFile(info, opened) || !opened.Mode().IsRegular() {
		f.Close()
		return nil, 0, errors.New("bundle file changed while opening it")
	}
	return f, opened.Size(), nil
}

func (r *report) inspect(input io.ReaderAt, size int64, expected string) error {
	files, err := inventory(input, size)
	if err != nil {
		return err
	}
	var raw bytes.Buffer
	entry := files["manifest.json"]
	if entry.UncompressedSize64 > maxManifest {
		return errors.New("manifest.json exceeds the 16 MiB limit")
	}
	if err := readEntry(entry, &raw); err != nil {
		return errors.New("cannot verify manifest.json length and CRC")
	}
	delete(files, "manifest.json")
	r.Digest = fmt.Sprintf("%x", sha256.Sum256(raw.Bytes()))
	if expected != "" {
		if expected != r.Digest {
			return errors.New("manifest SHA-256 mismatch: check the source and obtain a fresh bundle")
		}
		r.Verification = "matched supplied digest"
	}
	var m manifest
	if err := json.Unmarshal(raw.Bytes(), &m); err != nil {
		return errors.New("invalid manifest.json: check JSON types and required fields")
	}
	if m.Format == format && m.Version == 2 {
		return errors.New("unsupported format: version 2 has no grips, ink or roles; ask the source for a version 5 bundle")
	}
	if m.Format == format && m.Version == 3 {
		return errors.New("unsupported format: version 3 has no recording, photo or video details; ask the source for a version 5 bundle")
	}
	if m.Format == format && m.Version == 4 {
		return errors.New("unsupported format: version 4 has no events, availability, agreements, gear, history or comments; ask the source for a version 5 bundle")
	}
	if m.Format != format || m.Version != version {
		return fmt.Errorf("unsupported format: supply %s version %d", format, version)
	}
	r.Schema = m.Schema
	if m.Schema != db.Latest() {
		return fmt.Errorf("incompatible source schema %d: this preview accepts only %d", m.Schema, db.Latest())
	}
	// Require the single compact encoding of the typed structure. This also
	// rejects duplicate keys, aliases, unrecognized fields, omitted counters,
	// explicit null for an optional ID and trailing data.
	canonical, err := json.Marshal(m)
	if err != nil || !bytes.Equal(raw.Bytes(), canonical) {
		return errors.New("invalid manifest shape: use the compact v2 encoding with exact keys and complete counts")
	}
	if !validLabel(m.Band) || len(m.People) == 0 || m.Songs == nil || m.Revisions == nil || m.Setlists == nil ||
		m.Grips == nil || m.Snapshots == nil || m.Ink == nil || m.Assets == nil {
		return errors.New("supply one band, its people and all object arrays")
	}
	o, b := m.Omitted, m.Blocked
	for _, n := range []int64{o.PrivateRecordings, o.UnsharedMedia, o.Personal, o.CrossBand, o.ActiveLinks, o.KnownRevoked, o.Derived, o.ReadState, o.Unlinked, o.PublicSurfaces,
		b.Missing, b.Unsupported, b.Departures, b.Reclaims, b.Closures, b.TierChanges, b.Uploads, b.Jobs} {
		if n < 0 {
			return errors.New("omission and conflict counts cannot be negative")
		}
	}
	r.Omitted, r.Blocked = &o, &b
	if b != (conflicts{}) {
		return errors.New("source conflicts: restore missing files, resolve unsupported objects and finish pending activity before creating a new snapshot")
	}
	var c counts
	if err := m.validate(&c); err != nil {
		return err
	}
	r.Counts = &c
	all := entries{}
	for n, f := range files {
		all[n] = f
	}
	for _, v := range m.Revisions {
		if err := files.verify(v.ID, v.File, &c); err != nil {
			return err
		}
	}
	for _, g := range m.Grips {
		if err := files.verify(g.ID, g.File, &c); err != nil {
			return err
		}
	}
	for _, s := range m.Snapshots {
		if err := files.verify(s.ID, s.File, &c); err != nil {
			return err
		}
	}
	for _, l := range m.Ink {
		if err := files.verify(l.ID, l.File, &c); err != nil {
			return err
		}
	}
	for _, a := range m.Assets {
		if err := files.verify(a.ID, a.File, &c); err != nil {
			return err
		}
	}
	for _, o := range m.Own {
		if err := files.verify(o.ID, o.File, &c); err != nil {
			return err
		}
	}
	if len(files) != 0 {
		return errors.New("unexpected payload: remove all unreferenced files")
	}
	r.m, r.files = m, all
	return nil
}

// maxText bounds one chart text or JSON document (revision, grips,
// snapshot, ink); import-band holds it in memory.
const maxText = 4 << 20

var revisionKinds = map[string]bool{"text": true, "transpose": true, "grips": true, "status": true, "restore": true,
	"import": true, "fork": true, "version": true, "merge": true}

var songStatuses = map[string]bool{"uitzoeken": true, "suggestie": true, "oefenen": true, "klaar": true, "nietmeer": true}

// A label may be empty; when present it is one line of readable text.
func validOptional(s string, max int) bool {
	return len([]rune(s)) <= max && strings.IndexFunc(s, unicode.IsControl) < 0
}

func validDay(s string) bool {
	_, err := time.Parse("2006-01-02", s)
	return err == nil
}

func validLabel(s string) bool {
	return strings.TrimSpace(s) != "" && strings.IndexFunc(s, unicode.IsControl) < 0
}

func (m manifest) validate(c *counts) error {
	ids := map[int64]bool{}
	add := func(id int64) error {
		if id <= 0 {
			return errors.New("missing or nonpositive bundle ID")
		}
		if ids[id] {
			return fmt.Errorf("duplicate bundle ID %d: assign a distinct ID to every object", id)
		}
		ids[id] = true
		return nil
	}
	people := map[int64]bool{}
	for _, p := range m.People {
		if err := add(p.ID); err != nil {
			return err
		}
		if !validLabel(p.Name) {
			return fmt.Errorf("person %d: missing display name", p.ID)
		}
		switch p.Tier {
		case "lid", "invaller", "aanhang", "oud-lid":
		default:
			return fmt.Errorf("person %d: unsupported membership tier", p.ID)
		}
		if !validOptional(p.Instrument, 80) {
			return fmt.Errorf("person %d: invalid instrument", p.ID)
		}
		seen := map[string]bool{}
		for _, r := range p.Roles {
			if !validLabel(r.Role) || !validOptional(r.Role, 40) || seen[r.Role] {
				return fmt.Errorf("person %d: invalid or repeated role", p.ID)
			}
			seen[r.Role] = true
		}
		people[p.ID] = true
	}
	c.People = len(people)
	songs := map[int64]song{}
	for _, s := range m.Songs {
		if err := add(s.ID); err != nil {
			return err
		}
		if !validLabel(s.Title) {
			return fmt.Errorf("song %d: missing title", s.ID)
		}
		if !songStatuses[s.Status] {
			return fmt.Errorf("song %d: unsupported status", s.ID)
		}
		songs[s.ID] = s
	}
	revs := map[int64]revision{}
	parents := map[int64]int64{}
	for _, v := range m.Revisions {
		if err := add(v.ID); err != nil {
			return err
		}
		// Author 0: someone who is no longer in the band (V08); the target
		// keeps the revision without a seat, as the source does.
		if v.Author != 0 && !people[v.Author] {
			return fmt.Errorf("revision %d: missing author", v.ID)
		}
		if !revisionKinds[v.Kind] || !validOptional(v.Label, 80) || v.At <= 0 || v.File.Size > maxText {
			return fmt.Errorf("revision %d: unsupported kind, label, time or size", v.ID)
		}
		if s, ok := songs[v.Song]; !ok || s.BandRow != 0 {
			return fmt.Errorf("revision %d: supply the owning arrangement", v.ID)
		}
		revs[v.ID] = v
		parents[v.ID] = v.Parent
	}
	c.Revisions = len(revs)
	for _, v := range m.Revisions {
		if v.Parent != 0 && revs[v.Parent].Song != v.Song {
			return fmt.Errorf("revision %d: missing parent in this arrangement", v.ID)
		}
	}
	if cyclic(parents) {
		return errors.New("revision history contains a cycle")
	}
	snaps := map[int64]bool{}
	for _, sn := range m.Snapshots {
		if err := add(sn.ID); err != nil {
			return err
		}
		if sn.File.Size > maxText {
			return fmt.Errorf("snapshot %d: over 4 MiB", sn.ID)
		}
		snaps[sn.ID] = true
	}
	c.Snapshots = len(snaps)
	for _, v := range m.Revisions {
		if v.Sheet != 0 && !snaps[v.Sheet] {
			return fmt.Errorf("revision %d: missing grips snapshot", v.ID)
		}
	}
	grips := map[int64]grip{}
	for _, g := range m.Grips {
		if err := add(g.ID); err != nil {
			return err
		}
		if !validOptional(g.Name, 200) || g.File.Size > maxText {
			return fmt.Errorf("grips %d: invalid name or size", g.ID)
		}
		if s, ok := songs[g.Song]; g.Song != 0 && (!ok || s.BandRow != 0) {
			return fmt.Errorf("grips %d: supply the owning arrangement", g.ID)
		}
		grips[g.ID] = g
	}
	c.Grips = len(grips)
	forks := map[int64]int64{}
	for _, s := range m.Songs {
		if s.VersionOf == 0 {
			c.Songs++
			if s.ForkRow != 0 || s.ForkRev != 0 || s.VersionName != "" || s.Old {
				return fmt.Errorf("song %d: only an arrangement can have fork fields, a version name or be an old version", s.ID)
			}
			if s.BandRow != 0 {
				v := songs[s.BandRow]
				if v.VersionOf != s.ID || v.Head != s.Head || (s.Grips != 0 && s.Grips != v.Grips) {
					return fmt.Errorf("song %d: missing or mismatched band version", s.ID)
				}
				continue
			}
		} else {
			c.Versions++
			root := songs[s.VersionOf]
			if root.VersionOf != 0 || root.BandRow == 0 || s.BandRow != 0 || !validLabel(s.VersionName) {
				return fmt.Errorf("version %d: missing root or invalid version metadata", s.ID)
			}
			if s.ForkRow != 0 || s.ForkRev != 0 {
				if s.ForkRow == 0 || songs[s.ForkRow].VersionOf != s.VersionOf || revs[s.ForkRev].Song != s.ForkRow {
					return fmt.Errorf("version %d: missing sibling or fork revision", s.ID)
				}
				forks[s.ID] = s.ForkRow
			}
		}
		if revs[s.Head].Song != s.ID {
			return fmt.Errorf("song %d: missing head revision in this arrangement", s.ID)
		}
		if s.Grips != 0 && grips[s.Grips].Song != s.ID {
			return fmt.Errorf("song %d: its grips belong to another arrangement", s.ID)
		}
	}
	if cyclic(forks) {
		return errors.New("arrangement history contains a cycle")
	}
	c.Setlists = len(m.Setlists)
	for _, l := range m.Setlists {
		if err := add(l.ID); err != nil {
			return err
		}
		if !validLabel(l.Name) || l.Items == nil || !validOptional(l.Date, 10) || !validOptional(l.Place, 200) {
			return fmt.Errorf("setlist %d: supply a name and ordered items", l.ID)
		}
		if l.Date != "" && !validDay(l.Date) {
			return fmt.Errorf("setlist %d: date must be YYYY-MM-DD", l.ID)
		}
		for i, item := range l.Items {
			c.Slots++
			if !validOptional(item.Note, 500) || !validOptional(item.Medley, 200) {
				return fmt.Errorf("setlist %d item %d: invalid note or medley", l.ID, i+1)
			}
			if item.Break {
				if item.Song != 0 || item.Version != 0 {
					return fmt.Errorf("setlist %d item %d: a break names no song", l.ID, i+1)
				}
				continue
			}
			if root, ok := songs[item.Song]; !ok || root.VersionOf != 0 {
				return fmt.Errorf("setlist %d item %d: missing song root", l.ID, i+1)
			}
			if item.Version != 0 {
				if songs[item.Version].VersionOf != item.Song {
					return fmt.Errorf("setlist %d item %d: pinned version missing or belongs to another song", l.ID, i+1)
				}
				c.Pins++
			}
		}
	}
	for _, l := range m.Ink {
		if err := add(l.ID); err != nil {
			return err
		}
		if _, ok := songs[l.Song]; !ok || (l.Layer != 0 && !people[l.Layer]) || (l.UpdatedBy != 0 && !people[l.UpdatedBy]) || l.At <= 0 || l.File.Size > maxText {
			return fmt.Errorf("ink %d: missing song, layer or author, or over 4 MiB", l.ID)
		}
		c.Ink++
	}
	layers := map[[2]int64]bool{}
	for _, l := range m.Ink {
		k := [2]int64{l.Song, l.Layer}
		if layers[k] {
			return fmt.Errorf("ink %d: one layer per person and song", l.ID)
		}
		layers[k] = true
	}
	if err := m.validateAssets(c, add, people, songs); err != nil {
		return err
	}
	if err := m.validateRest(add, people, songs); err != nil {
		return err
	}
	c.Events, c.Answers, c.Agreements, c.Refs, c.Roles = len(m.Events), len(m.Available), len(m.Agreements), len(m.Refs), len(m.Roles)
	c.Played, c.Gear, c.Ratings, c.Nights, c.Shares = len(m.Played), len(m.Gear), len(m.Ratings), len(m.Nights), len(m.Shares)
	for _, t := range m.Comments {
		c.Comments += len(t.Messages)
	}
	return m.validateOwn(c, add, people, songs)
}

// validateOwn checks personal material taken by its owner's consent (V14):
// each item names its person, and a recording is a plain private one (no
// set, take, source or aanhang mark), checked like a band recording.
func (m manifest) validateOwn(c *counts, add func(int64) error, people map[int64]bool, songs map[int64]song) error {
	songKeys := map[int64]bool{}
	for id, s := range songs {
		if s.VersionOf == 0 {
			songKeys[id] = true
		}
	}
	root := func(id int64) bool { s, ok := songs[id]; return ok && s.VersionOf == 0 }
	pen := map[[2]int64]bool{}
	for _, o := range m.Own {
		if err := add(o.ID); err != nil {
			return err
		}
		if !people[o.Person] || o.At <= 0 || !validOptional(o.Name, 200) {
			return fmt.Errorf("own %d: supply its person, time and a plain name", o.ID)
		}
		if o.Kind != "recording" && (o.Rec != nil || o.Day != "" || o.Part != "") {
			return fmt.Errorf("own %d: recording details on another kind", o.ID)
		}
		switch o.Kind {
		case "recording":
			if o.Day != "" && !validDay(o.Day) || o.Part != "" && o.Part != "middag" && o.Part != "avond" {
				return fmt.Errorf("own %d: day must be YYYY-MM-DD, part middag or avond", o.ID)
			}
			r := o.Rec
			if r == nil || r.Take || r.Source != 0 || r.SourceChapter != "" || r.Setlist != 0 || r.Aanhang {
				return fmt.Errorf("own %d: a private recording has no set, take or aanhang mark", o.ID)
			}
			a := asset{ID: o.ID, Kind: "recording", Song: o.Song, Name: o.Name, At: o.At, Day: o.Day, Part: o.Part, Rec: r}
			if err := validRecording(a, root, songs, map[int64]int{}, songKeys); err != nil {
				return err
			}
		case "grips":
			if o.Song != 0 || !validLabel(o.Name) || o.File.Size > maxText {
				return fmt.Errorf("own %d: a grip collectie has a name and no song", o.ID)
			}
		case "ink":
			if _, ok := songs[o.Song]; !ok || o.Name != "" || o.File.Size > maxText || pen[[2]int64{o.Person, o.Song}] {
				return fmt.Errorf("own %d: private pen names a song of this bundle, once per person", o.ID)
			}
			pen[[2]int64{o.Person, o.Song}] = true
		default:
			return fmt.Errorf("own %d: unsupported kind", o.ID)
		}
		c.Own++
	}
	return nil
}

// validateAssets checks what each asset is and where it belongs (V07). Only
// shared band material exists; every link names an object of this bundle.
func (m manifest) validateAssets(c *counts, add func(int64) error, people map[int64]bool, songs map[int64]song) error {
	items := map[int64]int{}
	for _, l := range m.Setlists {
		items[l.ID] = len(l.Items)
	}
	songKeys := map[int64]bool{}
	for id, s := range songs {
		if s.VersionOf == 0 {
			songKeys[id] = true
		}
	}
	recs := map[int64]asset{}
	perSong := map[int64]int{}
	for _, a := range m.Assets {
		if err := add(a.ID); err != nil {
			return err
		}
		// Owner 0: the uploader is no longer in the band (V08).
		if (a.Owner != 0 && !people[a.Owner]) || a.Scope != "band" {
			return fmt.Errorf("asset %d: remove private material or supply the band owner reference", a.ID)
		}
		if a.At <= 0 || a.Taken < 0 || !validOptional(a.Name, 200) {
			return fmt.Errorf("asset %d: supply its upload time and a plain name", a.ID)
		}
		if !assetKinds[a.Kind] {
			return fmt.Errorf("asset %d: unsupported kind", a.ID)
		}
		if a.Kind != "recording" && a.Rec != nil {
			return fmt.Errorf("asset %d: recording details on another kind", a.ID)
		}
		night := func(required bool) error {
			if a.Day == "" && !required && a.Part == "" {
				return nil
			}
			if !validDay(a.Day) || (a.Part != "" && a.Part != "middag" && a.Part != "avond") {
				return fmt.Errorf("asset %d: day must be YYYY-MM-DD, part middag or avond", a.ID)
			}
			return nil
		}
		root := func(id int64) bool { s, ok := songs[id]; return ok && s.VersionOf == 0 }
		switch a.Kind {
		case "attachment":
			if _, ok := songs[a.Song]; !ok {
				return fmt.Errorf("attachment %d: missing owning song", a.ID)
			}
			if a.Day != "" || a.Part != "" || a.Taken != 0 || a.File.Size > server.MaxSongFile {
				return fmt.Errorf("attachment %d: a PDF of at most 25 MB without a night", a.ID)
			}
			if perSong[a.Song]++; perSong[a.Song] > store.MaxSongFiles {
				return fmt.Errorf("attachment %d: at most %d files per song", a.ID, store.MaxSongFiles)
			}
			c.Attachments++
		case "recording":
			if err := night(true); err != nil {
				return err
			}
			if err := validRecording(a, root, songs, items, songKeys); err != nil {
				return err
			}
			recs[a.ID] = a
			c.Recordings++
		case "photo":
			if err := night(true); err != nil {
				return err
			}
			if a.Song != 0 {
				return fmt.Errorf("asset %d: unexpected song reference", a.ID)
			}
			c.Photos++
		case "video":
			if err := night(false); err != nil {
				return err
			}
			if a.Song != 0 && !root(a.Song) {
				return fmt.Errorf("asset %d: a video names a song root", a.ID)
			}
			c.Videos++
		default:
			return fmt.Errorf("asset %d: unsupported kind", a.ID)
		}
	}
	// A take names the original it was cut from, or nothing when that stayed
	// behind. An original is never itself a take, so take chains end at once.
	for _, a := range recs {
		r := a.Rec
		if r.Source == 0 {
			continue
		}
		src, ok := recs[r.Source]
		if !ok || src.Rec.Take {
			return fmt.Errorf("recording %d: its source must be an original recording of this bundle", a.ID)
		}
		found := false
		for _, ch := range src.Rec.Chapters {
			found = found || ch.ID == r.SourceChapter
		}
		if !found {
			return fmt.Errorf("recording %d: its source chapter is missing", a.ID)
		}
	}
	return nil
}

var assetKinds = map[string]bool{"attachment": true, "recording": true, "photo": true, "video": true}

// validRecording checks one recording's own fields and its edit document by
// the app's own edit rule (server.RestoredEdit).
func validRecording(a asset, root func(int64) bool, songs map[int64]song, items map[int64]int, songKeys map[int64]bool) error {
	r := a.Rec
	if r == nil || !store.ValidKind(r.Kind) || r.Chapters == nil || r.Skips == nil {
		return fmt.Errorf("recording %d: supply its kind, chapters and skips", a.ID)
	}
	if r.Origin == store.OriginLes || (r.Origin != "" && !store.OriginFits(r.Kind, r.Origin)) {
		return fmt.Errorf("recording %d: origin does not fit its kind", a.ID)
	}
	if a.Taken != 0 || (a.Song != 0 && (r.Kind == store.KindSession || !root(a.Song))) || (r.Version != 0 && songs[r.Version].VersionOf != a.Song) {
		return fmt.Errorf("recording %d: a loose recording names a song root and one of its versions", a.ID)
	}
	if r.Setlist != 0 {
		if _, ok := items[r.Setlist]; !ok {
			return fmt.Errorf("recording %d: missing setlist", a.ID)
		}
	}
	if !validOptional(r.StemGroup, 80) || !validOptional(r.StemLabel, 80) || (r.Kind != store.KindStem && (r.StemGroup != "" || r.StemLabel != "")) {
		return fmt.Errorf("recording %d: stem fields belong to a stem", a.ID)
	}
	if !r.Take && (r.Source != 0 || r.SourceChapter != "" || r.Aanhang) || r.Take && r.Kind != store.KindSession ||
		r.Source == 0 && r.SourceChapter != "" || r.Aanhang && r.State != "published" {
		return fmt.Errorf("recording %d: take fields belong to a published take", a.ID)
	}
	for _, ch := range r.Chapters {
		if (ch.Song != 0 && !root(ch.Song)) || (ch.Version != 0 && (ch.Song == 0 || songs[ch.Version].VersionOf != ch.Song)) {
			return fmt.Errorf("recording %d: a chapter names a song root and one of its versions", a.ID)
		}
		if ch.Item != nil && (r.Setlist == 0 || *ch.Item < 0 || *ch.Item >= items[r.Setlist]) {
			return fmt.Errorf("recording %d: a chapter's set item is missing", a.ID)
		}
	}
	chs, err := json.Marshal(r.Chapters)
	if err != nil {
		return err
	}
	sks, err := json.Marshal(r.Skips)
	if err != nil {
		return err
	}
	if _, _, err := server.RestoredEdit(a.Name, a.Day, a.Part, r.State, r.Duration, r.Gain, chs, sks, songKeys); err != nil {
		return fmt.Errorf("recording %d: %v", a.ID, err)
	}
	return nil
}

// Walk each parent edge once, without recursion on untrusted histories.
func cyclic(parent map[int64]int64) bool {
	state := map[int64]byte{}
	for id := range parent {
		cur := id
		for cur != 0 && state[cur] == 0 {
			state[cur] = 1
			cur = parent[cur]
		}
		if state[cur] == 1 {
			return true
		}
		for cur = id; state[cur] == 1; cur = parent[cur] {
			state[cur] = 2
		}
	}
	return false
}
