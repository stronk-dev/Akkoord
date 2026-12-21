package server

import (
	"archive/zip"
	"encoding/json"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"os"
	"strings"
	"time"
	"unicode"

	"github.com/stronk-dev/akkoord/internal/store"
)

// Exports as zip files, streamed straight to the client: no temp file, and
// at most one page of revision texts in memory (SCALE §4.4, §11).
//
//	GET /api/band/export     Band → Bandinstellingen → Exporteren (lid only; GET /api/export is the same)
//	GET /api/account/export  Ik → Instellingen → Je gegevens en hulp (datarights.go)
//
// Both are reads, so they keep working in a read-only band.

// zipOut writes one zip entry after another; the first error sticks (the
// headers are out by then, so it can only be logged).
type zipOut struct {
	z     *zip.Writer
	err   error
	names map[string]bool
	at    time.Time
}

func newZip(w io.Writer) *zipOut {
	return &zipOut{z: zip.NewWriter(w), names: map[string]bool{}, at: time.Now()}
}

// unique keeps names apart ("a.txt", "a-2.txt").
func (o *zipOut) unique(name string) string {
	if !o.names[name] {
		o.names[name] = true
		return name
	}
	dot := strings.LastIndex(name, ".")
	if dot <= strings.LastIndex(name, "/") {
		dot = len(name)
	}
	for i := 2; ; i++ {
		n := fmt.Sprintf("%s-%d%s", name[:dot], i, name[dot:])
		if !o.names[n] {
			o.names[n] = true
			return n
		}
	}
}

func (o *zipOut) create(name string, method uint16) io.Writer {
	if o.err != nil {
		return nil
	}
	w, err := o.z.CreateHeader(&zip.FileHeader{Name: o.unique(name), Method: method, Modified: o.at})
	o.err = err
	return w
}

func (o *zipOut) bytes(name string, b []byte) {
	if w := o.create(name, zip.Deflate); w != nil {
		_, o.err = w.Write(b)
	}
}

func (o *zipOut) json(name string, v any) {
	b, err := json.MarshalIndent(v, "", "  ")
	if err != nil {
		o.err = err
		return
	}
	o.bytes(name, append(b, '\n'))
}

// file copies a file from disk, stored (audio, photos and video are
// compressed already). A missing file is skipped: the index says so.
func (o *zipOut) file(name, path string) bool {
	if o.err != nil {
		return false
	}
	f, err := os.Open(path)
	if err != nil {
		return false
	}
	return o.original(name, f)
}
func (o *zipOut) original(name string, f io.ReadCloser) bool {
	defer f.Close()
	if w := o.create(name, zip.Store); w != nil {
		_, o.err = io.Copy(w, f)
	}
	return o.err == nil
}

func (o *zipOut) close() error {
	if o.err != nil {
		return o.err
	}
	return o.z.Close()
}

// zipName makes a safe, readable file name part.
func zipName(s string, max int) string {
	var b strings.Builder
	dash := false
	for _, r := range strings.TrimSpace(s) {
		ok := unicode.IsLetter(r) || unicode.IsDigit(r) || r == '.' || r == '_' || r == '-' || r == ' '
		if !ok || r == ' ' {
			if !dash && b.Len() > 0 {
				b.WriteByte('-')
				dash = true
			}
			continue
		}
		b.WriteRune(r)
		dash = false
	}
	out := strings.Trim(b.String(), "-.")
	if rs := []rune(out); len(rs) > max {
		out = strings.Trim(string(rs[:max]), "-.")
	}
	if out == "" {
		out = "zonder-naam"
	}
	return out
}

func startZip(w http.ResponseWriter, file string) *zipOut {
	w.Header().Set("Content-Type", "application/zip")
	w.Header().Set("Content-Disposition", `attachment; filename="`+file+`"`)
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.WriteHeader(http.StatusOK)
	return newZip(w)
}

// copyFiles adds recording and media originals under dir/, and notes in
// each index row where its file went (or that it is missing on disk).
func (s *server) copyFiles(r *http.Request, o *zipOut, rows []map[string]any, files []store.ExportFile, dir string, media bool) {
	for i, f := range files {
		name := fmt.Sprintf("%s/%d-%s", dir, f.ID, zipName(f.Name, 60))
		if f.Band != "" {
			name = fmt.Sprintf("%s/%s/%d-%s", dir, zipName(f.Band, 40), f.ID, zipName(f.Name, 60))
		}
		if f.Ext != "" {
			name = strings.TrimSuffix(name, "."+f.Ext) + "." + zipName(f.Ext, 8)
		}
		ok := false
		switch {
		case media && s.media != nil:
			if file, err := s.mediaOriginal(r.Context(), store.Media{ID: f.ID, Ext: f.Ext}); err == nil {
				ok = o.original(name, file)
			}
		case !media && s.recDir != "":
			if file, err := s.original(r.Context(), f.ID, f.Ext); err == nil {
				ok = o.original(name, file)
			}
		}
		if i < len(rows) {
			if ok {
				rows[i]["file"] = name
			} else {
				rows[i]["file"] = nil
				rows[i]["missing"] = true
			}
		}
	}
}

// revisionFiles streams revision texts a page at a time and returns the
// zip path of each revision id.
func (s *server) revisionFiles(r *http.Request, o *zipOut, ws, acct int64, path func(store.RevBody) string) map[int64]string {
	paths := map[int64]string{}
	var after int64
	for o.err == nil {
		page, err := s.st.RevisionPage(r.Context(), ws, acct, after, 200)
		if err != nil {
			o.err = err
			break
		}
		if len(page) == 0 {
			break
		}
		for _, b := range page {
			p := path(b)
			o.bytes(p, []byte(b.Body))
			paths[b.ID] = p
			after = b.ID
		}
	}
	return paths
}

// bandExport: Band → Exporteren. Every song as plain text (the head, and
// each revision under revisions/), setlists, planner events and the played
// log in index.json, the recordings and published takes the whole band can
// see, the shared photos and videos, and the accepted Bandafspraken. The one
// band export: GET /api/export (once a second, thinner format for lids and
// invallers) answers with it too. Lid only (tiers.go lidOnly): it holds
// everything, the planner and the played log included. Works while the band
// rests (a read).
func (s *server) bandExport(w http.ResponseWriter, r *http.Request) {
	m := member(r)
	x, err := s.st.BandData(r.Context(), m.Workspace.ID)
	if err != nil {
		serverErr(w, err)
		return
	}
	judge, err := s.st.Judge(r.Context(), m)
	if err != nil {
		serverErr(w, err)
		return
	}
	var agreement any // the accepted Bandafspraken
	agreed := ""
	if ag, err := s.st.AgreementsOf(r.Context(), m); err == nil && ag.Current != nil {
		agreement, agreed = map[string]any{"version": ag.Current.Version, "file": "bandafspraken.txt"}, ag.Current.Body
	}
	slug := m.Workspace.Slug
	if slug == "" {
		slug = zipName(m.Workspace.Name, 40)
	}
	day := time.Now().Format("2006-01-02")
	o := startZip(w, fmt.Sprintf("akkoord-%s-%s.zip", slug, day))
	o.bytes("README.txt", []byte(fmt.Sprintf(bandReadme, m.Workspace.Name, day, m.DisplayName)))
	songs := x.Docs["songs"].([]map[string]any)
	dirOf := map[int64]string{}
	heads := map[int64]int64{}
	for _, sg := range songs {
		id, _ := sg["id"].(int64)
		title, _ := sg["title"].(string)
		dirOf[id] = fmt.Sprintf("liedjes/%s-%d", zipName(title, 60), id)
		if h, ok := sg["head"].(int64); ok {
			heads[h] = id
		}
	}
	revPaths := s.revisionFiles(r, o, m.Workspace.ID, 0, func(b store.RevBody) string {
		if heads[b.ID] == b.Song { // the current text next to its folder, for reading without digging
			o.bytes(dirOf[b.Song]+".txt", []byte(b.Body))
		}
		return fmt.Sprintf("%s/versies/%d.txt", dirOf[b.Song], b.ID)
	})
	for _, sg := range songs {
		id, _ := sg["id"].(int64)
		if h, ok := sg["head"].(int64); ok && revPaths[h] != "" {
			sg["file"] = dirOf[id] + ".txt"
		}
	}
	for _, rv := range x.Docs["revisions"].([]map[string]any) {
		id, _ := rv["id"].(int64)
		rv["file"] = revPaths[id]
	}
	if agreement != nil {
		o.bytes("bandafspraken.txt", []byte(agreed))
	}
	// Releases (releases.go): the list and each cover image.
	if rels, err := s.st.ReleaseExport(r.Context(), m.Workspace.ID); err == nil && len(rels) > 0 {
		for _, rel := range rels {
			if f, ok := rel["cover_file"].(string); ok {
				if _, b, _, err := s.st.ReleaseCover(r.Context(), rel["id"].(int64)); err == nil {
					o.bytes(f, b)
				}
			}
		}
		o.json("uitgaven.json", rels)
	}
	s.copyFiles(r, o, x.Docs["recordings"].([]map[string]any), x.Recordings, "opnames", false)
	s.copyFiles(r, o, x.Docs["media"].([]map[string]any), x.Media, "fotos-en-videos", true)
	o.json("index.json", map[string]any{
		"format": "akkoord-band-export", "version": 1, "exported_at": time.Now().Unix(), "exported_by": m.DisplayName,
		"band": first(x.Docs["band"]), "members": x.Docs["members"], "songs": songs, "revisions": x.Docs["revisions"],
		"setlists": x.Docs["setlists"], "events": x.Docs["events"], "played": x.Docs["played"],
		"recordings": x.Docs["recordings"], "recording_revisions": x.Docs["recording_revisions"], "media": x.Docs["media"],
		"gear": x.Docs["gear"], "gear_loans": x.Docs["gear_loans"],
		"room_needs_profile": x.Docs["room_needs_profile"], "room_needs": x.Docs["room_needs"],
		"take_ratings": judge.Takes,
		"agreement":    agreement, "resting": s.st.Resting(r.Context(), m.Workspace.ID),
	})
	if err := o.close(); err != nil {
		slog.Error("band export", "band", m.Workspace.ID, "err", err)
	} else if err := s.st.NoteBandExport(r.Context(), m.Workspace.ID, m.ID); err != nil { // Band opheffen asks for it (bandclose.go)
		slog.Error("band export note", "band", m.Workspace.ID, "err", err)
	}
}

func first(v any) any {
	if rows, ok := v.([]map[string]any); ok && len(rows) > 0 {
		return rows[0]
	}
	return nil
}

const bandReadme = `Akkoord: export van %s (%s, door %s)

Alles van de band dat de hele band kan zien, om te bewaren of mee te
verhuizen naar een andere server.

  index.json           alles op een rij: de band, de leden (namen, soort,
                       rollen), liedjes, versies, setlijsten, de planner
                       (events), wat er gespeeld is (played), opnames,
                       beoordelingen per take en foto's/video's, met de
                       bijbehorende bestanden. Ook de spullen van de band
                       en de leenaanvragen (gear en gear_loans), de vaste
                       zaalbenodigdheden per rol (room_needs_profile) en
                       de wijzigingen per afspraak (room_needs).
  liedjes/<titel>.txt  de huidige tekst van elk liedje, met akkoorden in het
                       Akkoord-formaat ([Sectie], akkoorden boven de tekst).
  liedjes/<titel>/versies/<nummer>.txt
                       elke opgeslagen versie; in index.json staat wie hem
                       maakte, wanneer, en op welke versie hij voortbouwde.
  opnames/             de originelen van de opnames en de gepubliceerde takes
                       die de hele band hoort. Privé-opnames van leden zitten
                       er niet in: die kan elk lid zelf downloaden.
  fotos-en-videos/     de gedeelde foto's en video's, als origineel.
  bandafspraken.txt    de afgesproken versie van de bandafspraken (als die er is).

Songteksten zijn alleen voor de band. Deel dit bestand niet openbaar.
`
