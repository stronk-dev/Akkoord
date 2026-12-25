// Package demo seeds a throwaway server with a populated band for local
// development (make demo, DEVELOPING.md): De Demoband, with the songs, set,
// planning, recordings and chat of the README gallery band
// (test/e2e/demo-band.mjs), seeded server-side without a browser.
//
// It drives the app's own HTTP handler in process, with no listener, so the
// demo goes through the same rules, revisions and notices as the app does.
// It is reachable only from the CLI (akkoord demo) and refuses a database
// that holds anything but an earlier demo, so it can never seed a real server.
//
// Songs come from testdata/ and are originals written for this repo or
// public domain (testdata's rule): never copyrighted lyrics.
package demo

import (
	"bytes"
	"context"
	"database/sql"
	"encoding/binary"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"math"
	"net/http"
	"net/http/cookiejar"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"time"

	"github.com/stronk-dev/akkoord/internal/server"
	"github.com/stronk-dev/akkoord/internal/store"
)

// Band is the demo band's name.
const Band = "De Demoband"

// marker is the server setting that says this database holds the demo.
const marker = "demo_seed"

// LinkTTL is how long a printed sign-in link works (single use).
const LinkTTL = 12 * time.Hour

// ErrForeign: the database holds data that is not the demo.
var ErrForeign = errors.New("this database holds data that is not the demo: refusing to seed it (use a fresh -data path)")

// Options for Seed.
type Options struct {
	Songs      string // the testdata directory with the song files
	Recordings string // the server's recordings directory
	Media      string // the server's media directory
	Now        time.Time
}

// Person is one demo member and their single-use sign-in link path (/d/…).
type Person struct {
	Name  string
	Role  string
	Admin bool
	Path  string
}

// Result is what Seed did.
type Result struct {
	Workspace int64
	Seeded    bool // false: an earlier demo was found and kept
	People    []Person
}

// song: a testdata file, its stage length and its artist (empty: the band).
type song struct{ file, duration, artist string }

var songs = []song{
	{"songs/zomerregen", "3:40", ""}, {"align/lantaarn", "3:20", ""}, {"scat/nachtbus", "4:15", ""},
	{"align/paper-boats", "3:12", ""}, {"align/fietsen", "2:56", ""}, {"align/northbound", "3:55", ""},
	{"align/scarborough", "3:40", "Traditioneel"}, {"songs/amazing-grace", "3:30", "Traditioneel"},
	{"align/clementine", "2:40", "Traditioneel"},
}

var people = []struct {
	name  string
	roles []string
}{
	{"Sanne", []string{"gitaar", "zang"}}, {"Jules", []string{"bas"}}, {"Noor", []string{"toetsen", "zang"}}, {"Finn", []string{"drums"}},
}

// Seed fills an empty database with the demo band, or, when it already holds
// the demo, keeps it. Either way it returns fresh sign-in links. A database
// with anything else in it gets ErrForeign and is left untouched.
func Seed(ctx context.Context, conn *sql.DB, o Options) (Result, error) {
	st := &store.Store{DB: conn}
	if o.Now.IsZero() {
		o.Now = time.Now()
	}
	var bands, accounts int
	if err := conn.QueryRowContext(ctx, `SELECT (SELECT count(*) FROM workspaces), (SELECT count(*) FROM accounts)`).Scan(&bands, &accounts); err != nil {
		return Result{}, err
	}
	if bands+accounts > 0 {
		if st.Setting(ctx, marker) == "" {
			return Result{}, ErrForeign
		}
		var ws int64
		if err := conn.QueryRowContext(ctx, `SELECT id FROM workspaces WHERE name = ? ORDER BY id LIMIT 1`, Band).Scan(&ws); err != nil {
			return Result{}, ErrForeign
		}
		ps, err := links(ctx, st, ws)
		return Result{Workspace: ws, People: ps}, err
	}
	// Read every song before touching the database.
	bodies := make([]string, len(songs))
	for i, s := range songs {
		b, err := os.ReadFile(filepath.Join(o.Songs, s.file+".txt"))
		if err != nil {
			return Result{}, fmt.Errorf("demo songs (run from the repository root, or pass -testdata): %w", err)
		}
		bodies[i] = string(b)
	}
	// Mark first: a seed that fails halfway is still recognised as the demo.
	if _, err := conn.ExecContext(ctx, `INSERT INTO server_settings(key, value) VALUES (?, ?)`, marker, o.Now.UTC().Format(time.RFC3339)); err != nil {
		return Result{}, err
	}
	ws, err := st.CreateWorkspace(ctx, Band)
	if err != nil {
		return Result{}, err
	}
	h := server.New(conn, server.WithRecordings(o.Recordings, 512<<20), server.WithMedia(o.Media, 64<<20, 1<<30, ""), server.WithFFmpeg("", ""))
	if c, ok := h.(interface{ Close() }); ok {
		defer c.Close()
	}
	if err := seed(ctx, conn, st, h, ws, bodies, o.Now); err != nil {
		return Result{}, err
	}
	ps, err := links(ctx, st, ws)
	return Result{Workspace: ws, Seeded: true, People: ps}, err
}

// links makes one single-use device link per member of band ws.
func links(ctx context.Context, st *store.Store, ws int64) ([]Person, error) {
	rows, err := st.DB.QueryContext(ctx, `SELECT id, display_name, account_id, tier FROM members
		WHERE workspace_id = ? AND removed_at IS NULL AND account_id IS NOT NULL ORDER BY id`, ws)
	if err != nil {
		return nil, err
	}
	type row struct {
		id, acct   int64
		name, tier string
	}
	var ms []row
	for rows.Next() {
		var m row
		if err := rows.Scan(&m.id, &m.name, &m.acct, &m.tier); err != nil {
			rows.Close()
			return nil, err
		}
		ms = append(ms, m)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return nil, err
	}
	var out []Person
	for _, m := range ms {
		link, err := st.CreateDeviceLink(ctx, ws, m.id, LinkTTL)
		if err != nil {
			return nil, err
		}
		out = append(out, Person{Name: m.name, Role: m.tier, Admin: st.IsAdmin(ctx, m.acct), Path: "/d/" + link.Token})
	}
	return out, nil
}

// client is one member's browser: a cookie jar over the in-process handler.
type client struct {
	h   http.Handler
	jar http.CookieJar
}

var origin = &url.URL{Scheme: "http", Host: "127.0.0.1:8080"}

func newClient(h http.Handler) *client {
	jar, _ := cookiejar.New(nil)
	return &client{h: h, jar: jar}
}

// do sends one request and decodes a JSON answer into out (when not nil).
func (c *client) do(method, path, ctype string, body []byte, out any) error {
	r := httptest.NewRequest(method, origin.String()+path, bytes.NewReader(body))
	r.RemoteAddr = "127.0.0.1:40000"
	r.Header.Set("X-Akkoord", "1")
	r.Header.Set("Origin", origin.String())
	r.Header.Set("User-Agent", "akkoord-demo")
	if ctype != "" {
		r.Header.Set("Content-Type", ctype)
	}
	for _, k := range c.jar.Cookies(origin) {
		r.AddCookie(k)
	}
	w := httptest.NewRecorder()
	c.h.ServeHTTP(w, r)
	res := w.Result()
	c.jar.SetCookies(origin, res.Cookies())
	b, _ := io.ReadAll(res.Body)
	if res.StatusCode >= 300 {
		return fmt.Errorf("%s %s: %d %s", method, path, res.StatusCode, strings.TrimSpace(string(b)))
	}
	if out != nil && len(b) > 0 {
		return json.Unmarshal(b, out)
	}
	return nil
}

func (c *client) api(method, path string, in, out any) error {
	var b []byte
	if in != nil {
		var err error
		if b, err = json.Marshal(in); err != nil {
			return err
		}
	}
	return c.do(method, path, "application/json", b, out)
}

type obj = map[string]any

type idOut struct {
	ID  int64 `json:"id"`
	Rev int64 `json:"rev"`
}

var metaLine = regexp.MustCompile(`(?m)^(Artist|Artiest|Status|Credits|Link): .*\n`)

func seed(ctx context.Context, conn *sql.DB, st *store.Store, h http.Handler, ws int64, bodies []string, now time.Time) error {
	day := func(offset int) string { return now.AddDate(0, 0, offset).Format("2006-01-02") }
	join := func(name string) (*client, error) {
		tok, err := st.CreateSetup(ctx, ws, time.Hour)
		if err != nil {
			return nil, err
		}
		c := newClient(h)
		return c, c.api("POST", "/api/join", obj{"token": tok, "name": name, "age16": true}, nil)
	}
	A, err := join(people[0].name)
	if err != nil {
		return err
	}
	var acct int64
	if err := conn.QueryRowContext(ctx, `SELECT account_id FROM members WHERE workspace_id = ? LIMIT 1`, ws).Scan(&acct); err != nil {
		return err
	}
	// The first lid runs this server: the demo shows Beheer too. The band is
	// three weeks old and its lid out of probation, so it may post on the
	// Prikbord and list its gigs in the scene.
	if err := st.SetAdmin(ctx, store.CLI, acct, true); err != nil {
		return err
	}
	// The account notice about that grant is Sanne's own doing here: seen,
	// as if she tapped Gezien, so it does not cover every demo page.
	var alerts []int64
	if rows, err := conn.QueryContext(ctx, `SELECT id FROM account_alerts WHERE account_id = ? AND kind = 'admin_granted'`, acct); err == nil {
		for rows.Next() {
			var id int64
			rows.Scan(&id)
			alerts = append(alerts, id)
		}
		rows.Close()
	}
	if len(alerts) > 0 {
		if err := A.api("POST", "/api/account/alerts/seen", obj{"ids": alerts}, nil); err != nil {
			return err
		}
	}
	if _, err := conn.ExecContext(ctx, `UPDATE workspaces SET created_at = created_at - 21*86400 WHERE id = ?`, ws); err != nil {
		return err
	}
	if err := st.LiftProbation(ctx, store.CLI, acct); err != nil {
		return err
	}

	ids := map[string]int64{}
	for i, s := range songs {
		artist := s.artist
		if artist == "" {
			artist = Band
		}
		status := "klaar"
		if strings.HasPrefix(s.file, "scat/") || strings.HasSuffix(s.file, "northbound") {
			status = "oefenen"
		}
		body := strings.ReplaceAll(bodies[i], "\r", "")
		body = strings.Replace(body, "De Testband - ", "Title: ", 1)
		body = metaLine.ReplaceAllString(body, "")
		body = strings.Replace(body, "\n", fmt.Sprintf("\nArtist: %s\nDuration: %s\nStatus: %s\n", artist, s.duration, status), 1)
		var out idOut
		if err := A.api("POST", "/api/songs", obj{"body": body}, &out); err != nil {
			return err
		}
		if err := A.api("PATCH", fmt.Sprintf("/api/songs/%d", out.ID), obj{"status": status}, nil); err != nil {
			return err
		}
		ids[s.file[strings.Index(s.file, "/")+1:]] = out.ID
	}
	zomer := ids["zomerregen"]
	var items []obj
	for _, k := range []string{"zomerregen", "lantaarn", "nachtbus", "paper-boats", "scarborough", "fietsen", "northbound"} {
		items = append(items, obj{"song": ids[k]})
	}
	items = append(items[:4], append([]obj{{"break": true, "note": "Pauze · 10 min"}}, items[4:]...)...)
	var set idOut
	if err := A.api("POST", "/api/setlists", obj{"name": "Live aan de kade", "date": day(11), "place": "De Werf", "items": items}, &set); err != nil {
		return err
	}
	type ev struct{ day, part string }
	var events []ev
	event := func(offset int, kind, place string) (int64, error) {
		start := "20:30"
		if kind == "repetitie" {
			start = "19:30"
		}
		var out idOut
		err := A.api("POST", "/api/planner/events", obj{"day": day(offset), "part": "avond", "kind": kind, "start": start, "place": place, "state": "bevestigd", "setlist": set.ID}, &out)
		events = append(events, ev{day(offset), "avond"})
		return out.ID, err
	}
	studio := "Studio aan de gracht"
	var evIDs [9]int64
	for i, e := range []struct {
		off         int
		kind, place string
	}{{-16, "repetitie", studio}, {-9, "optreden", "De Binnentuin"}, {-2, "repetitie", studio}, {2, "repetitie", studio},
		{6, "optreden", "De Muziekkamer"}, {9, "repetitie", studio}, {11, "optreden", "De Werf"}, {16, "repetitie", studio}, {23, "optreden", "De Korenmolen"}} {
		if evIDs[i], err = event(e.off, e.kind, e.place); err != nil {
			return err
		}
	}
	run, live, last, jam, gig := evIDs[0], evIDs[1], evIDs[2], evIDs[4], evIDs[6]
	steps := []struct {
		method, path string
		body         any
	}{
		{"PUT", fmt.Sprintf("/api/scene/events/%d", jam), obj{"visibility": "hub", "kind": "jam", "region": "utrecht", "blurb": "Akoestische jam. Neem je instrument mee en speel een paar nummers mee.", "instruments": obj{"gitaar": 3, "bas": 1, "zang": 2}}},
		{"PUT", fmt.Sprintf("/api/scene/events/%d", gig), obj{"visibility": "hub", "kind": "gig", "region": "utrecht", "blurb": "Live aan de kade. Twee sets met eigen werk en een paar traditionele liedjes."}},
		{"POST", "/api/prikbord", obj{"kind": "gezocht", "commitments": []string{"invaller"}, "instruments": []string{"drums"}, "region": "utrecht", "genres": []string{"folk"}, "text": "Gezocht voor een akoestische set op het terras. Speel je ook met brushes?"}},
		{"POST", "/api/practice/work", obj{"song": zomer, "section": "Refrein", "note": "Rustig opbouwen"}},
		{"POST", "/api/practice/work", obj{"song": ids["lantaarn"], "section": "", "note": ""}},
		{"POST", "/api/played", obj{"day": day(-16), "kind": "repetitie", "items": items[:4]}},
	}
	for _, s := range steps {
		if err := A.api(s.method, s.path, s.body, nil); err != nil {
			return err
		}
	}

	chapters := []chapter{
		{Start: 0, End: 19, Song: zomer, Title: "Zomerregen", Marks: []mark{{8, "Tweede stem"}}},
		{Start: 21, End: 38, Song: ids["lantaarn"], Title: "Lantaarn", Marks: []mark{{32, "Bas valt in"}}},
		{Start: 40, End: 56, Song: ids["nachtbus"], Title: "Nachtbus"},
		{Start: 58, End: 80, Song: zomer, Title: "Akoestisch"},
	}
	for _, r := range []struct {
		off  int
		ev   int64
		name string
	}{{-16, run, "Doorloop in de studio"}, {-9, live, "Live in De Binnentuin"}} {
		if _, err := record(A, obj{"name": r.name, "event": r.ev, "day": day(r.off), "part": "avond", "setlist": set.ID}, chapters[:2], true); err != nil {
			return err
		}
	}
	rec, err := record(A, obj{"day": day(-2), "event": last, "part": "avond", "name": "Repetitie aan de gracht", "setlist": set.ID}, chapters, false)
	if err != nil {
		return err
	}
	night := fmt.Sprintf("n%s_avond_%d", day(-2), last)
	var judge struct {
		Takes []struct {
			Night   string `json:"night"`
			Chapter string `json:"chapter"`
			Key     string `json:"key"`
		} `json:"takes"`
	}
	if err := A.api("GET", "/api/recordings/judge", nil, &judge); err != nil {
		return err
	}
	takes := judge.Takes[:0]
	for _, t := range judge.Takes {
		if t.Night == night {
			takes = append(takes, t)
		}
	}
	if len(takes) != len(chapters) {
		return fmt.Errorf("demo: %d band-visible performances of the last rehearsal, want %d", len(takes), len(chapters))
	}
	if err := A.api("PUT", "/api/recordings/refs", obj{"song": zomer, "recording": rec, "chapter": takes[0].Chapter}, nil); err != nil {
		return err
	}
	var conv idOut
	if err := A.api("POST", fmt.Sprintf("/api/recordings/%d/conv", rec), obj{}, &conv); err != nil {
		return err
	}
	var convs []struct {
		ID    int64  `json:"id"`
		Title string `json:"title"`
	}
	if err := A.api("GET", "/api/convs", nil, &convs); err != nil {
		return err
	}
	var channel int64
	for _, c := range convs {
		if c.Title == "Algemeen" {
			channel = c.ID
		}
	}
	if channel == 0 {
		return errors.New("demo: the band has no Algemeen channel")
	}
	say := func(c *client, text string) error {
		return c.api("POST", fmt.Sprintf("/api/convs/%d/messages", channel), obj{"text": text}, nil)
	}
	if err := say(A, "Ik heb de opnames van de repetitie gedeeld. Zullen we met Zomerregen openen?"); err != nil {
		return err
	}
	for i, p := range people {
		c := A
		if i > 0 {
			if c, err = join(p.name); err != nil {
				return err
			}
		}
		var todo []func() error
		todo = append(todo, func() error { return c.api("PUT", "/api/planner/roles", obj{"roles": p.roles}, nil) })
		for _, e := range events {
			answer := "kan"
			if i == 3 && (e.day == day(-9) || e.day == day(6) || e.day == day(9)) {
				answer = "misschien"
			} else if i == 2 && e.day == day(16) {
				answer = "niet"
			}
			todo = append(todo, func() error {
				return c.api("PUT", "/api/planner/availability", obj{"day": e.day, "part": e.part, "answer": answer}, nil)
			})
		}
		note := ""
		if i == 1 {
			note = "Mooie opbouw in het refrein."
		}
		todo = append(todo, func() error {
			return c.api("PUT", "/api/recordings/judge", obj{"key": takes[0].Key, "rating": 1, "rev": 0, "note": note}, nil)
		})
		msgs := fmt.Sprintf("/api/convs/%d/messages", conv.ID)
		switch i {
		case 1:
			todo = append(todo,
				func() error { return say(c, "Ja! Die tweede stem in het refrein klinkt heel mooi met de bas erbij.") },
				func() error { return c.api("POST", msgs, obj{"text": "Dit tempo houden.", "at": 11}, nil) },
				func() error {
					return c.api("POST", "/api/convs", obj{"kind": "add", "title": "Onder de brug", "artist": Band, "text": "Nieuw idee voor onze tweede set."}, nil)
				})
		case 2:
			todo = append(todo,
				func() error {
					return say(c, "Dan laat ik de eerste vier maten voor de gitaar. Bij Lantaarn pak ik de piano.")
				},
				func() error { return c.api("POST", msgs, obj{"text": "Hier kan de piano zachter.", "at": 26}, nil) })
		case 3:
			todo = append(todo, func() error {
				return say(c, "Ik neem de brushes mee. Zullen we Nachtbus ook nog een keer zonder drums proberen?")
			})
		}
		for _, f := range todo {
			if err := f(); err != nil {
				return err
			}
		}
	}
	if err := say(A, "Goed plan! Dan doen we die direct na Lantaarn."); err != nil {
		return err
	}
	return A.api("POST", fmt.Sprintf("/api/songs/%d/share", zomer), obj{}, nil)
}

type mark struct {
	T     float64 `json:"t"`
	Label string  `json:"label"`
}

type chapter struct {
	ID    string  `json:"id,omitempty"`
	Start float64 `json:"start"`
	End   float64 `json:"end"`
	Song  int64   `json:"song,omitempty"`
	Title string  `json:"title,omitempty"`
	Marks []mark  `json:"marks,omitempty"`
}

const rate = 12000

// take renders short arpeggiated chords, a different rhythm and key per
// chapter, silence between them, as 16-bit mono PCM WAV; and the overview
// peaks the browser would draw (min/max pairs per 240 samples, /160).
func take(chapters []chapter) (wav []byte, peaks []int) {
	duration := int(chapters[len(chapters)-1].End)
	n := duration * rate
	pcm := make([]int16, n)
	var low, high int
	for i := range n {
		t := float64(i) / rate
		k := -1
		for j, c := range chapters {
			if t >= c.Start && t < c.End {
				k = j
				break
			}
		}
		var s int
		if k >= 0 {
			c := chapters[k]
			dt := t - c.Start
			beat := dt * (3 + float64(k)/4)
			stroke := math.Mod(beat, 1)
			root := []float64{110, 98, 82.4, 110}[k%4] * []float64{1, 1.333, 1.5, 1.125}[int(beat/8)%4]
			f := 2 * math.Pi * root * dt
			ratio := []float64{2, 2.4, 3, 4, 3, 2.4, 3, 2}[int(beat)%8]
			env := math.Min(1, math.Min(stroke*16, math.Min((1-stroke)*12, (c.End-t)*4))) * math.Exp(-1.6*stroke)
			s = int(math.Round(5800 * env * (math.Sin(f) + math.Sin(f*ratio) + .55*math.Sin(f*ratio*2) + .32*math.Sin(f*ratio*3))))
		}
		pcm[i] = int16(s)
		low, high = min(low, s), max(high, s)
		if (i+1)%240 == 0 {
			peaks = append(peaks, int(math.Round(float64(low)/160)), int(math.Round(float64(high)/160)))
			low, high = 0, 0
		}
	}
	return wavFile(pcm), peaks
}

func wavFile(pcm []int16) []byte {
	var b bytes.Buffer
	size := uint32(len(pcm) * 2)
	b.WriteString("RIFF")
	binary.Write(&b, binary.LittleEndian, 36+size)
	b.WriteString("WAVEfmt ")
	for _, v := range []any{uint32(16), uint16(1), uint16(1), uint32(rate), uint32(rate * 2), uint16(2), uint16(16)} {
		binary.Write(&b, binary.LittleEndian, v)
	}
	b.WriteString("data")
	binary.Write(&b, binary.LittleEndian, size)
	binary.Write(&b, binary.LittleEndian, pcm)
	return b.Bytes()
}

// record uploads one generated night with its chapters. publish: share each
// chapter as its own take (rendered here, as the browser would without
// ffmpeg); else share the whole recording with the band.
func record(c *client, meta obj, chapters []chapter, publish bool) (int64, error) {
	wav, peaks := take(chapters)
	upload := func(info obj, b []byte) (idOut, error) {
		in := obj{"size": len(b), "type": "audio/wav"}
		for k, v := range info {
			in[k] = v
		}
		var out idOut
		if err := c.api("POST", "/api/recordings", in, &out); err != nil {
			return out, err
		}
		if err := c.do("PUT", fmt.Sprintf("/api/recordings/%d/chunk?offset=0", out.ID), "audio/wav", b, nil); err != nil {
			return out, err
		}
		var done idOut
		err := c.api("POST", fmt.Sprintf("/api/recordings/%d/complete", out.ID), obj{}, &done)
		if done.ID == 0 {
			done.ID = out.ID
		}
		return done, err
	}
	up, err := upload(meta, wav)
	if err != nil {
		return 0, err
	}
	duration := chapters[len(chapters)-1].End
	var skips []obj
	for i := 1; i < len(chapters); i++ {
		skips = append(skips, obj{"start": chapters[i-1].End, "end": chapters[i].Start})
	}
	put := obj{"rev": up.Rev, "state": "published", "duration": duration, "peaks": peaks, "skips": skips, "chapters": chapters, "norm": false}
	for k, v := range meta {
		put[k] = v
	}
	var saved struct {
		Rev      int64     `json:"rev"`
		Chapters []chapter `json:"chapters"`
	}
	if err := c.api("PUT", fmt.Sprintf("/api/recordings/%d", up.ID), put, &saved); err != nil {
		return 0, err
	}
	if !publish {
		return up.ID, c.api("POST", fmt.Sprintf("/api/recordings/%d/share", up.ID), obj{"band": true, "rev": saved.Rev}, nil)
	}
	var plan struct {
		Render []string `json:"render"`
	}
	if err := c.api("POST", fmt.Sprintf("/api/recordings/%d/publish", up.ID), obj{"rev": saved.Rev}, &plan); err != nil {
		return 0, err
	}
	if len(plan.Render) != len(chapters) {
		return 0, fmt.Errorf("demo: publishing wants %d takes rendered, got %d", len(chapters), len(plan.Render))
	}
	pcm := wav[44:]
	for _, id := range plan.Render {
		for _, ch := range saved.Chapters {
			if ch.ID != id {
				continue
			}
			s, e := int(ch.Start)*rate*2, int(ch.End)*rate*2
			part := make([]int16, (e-s)/2)
			binary.Read(bytes.NewReader(pcm[s:e]), binary.LittleEndian, part)
			if _, err := upload(obj{"take_of": up.ID, "chapter": id, "rev": saved.Rev}, wavFile(part)); err != nil {
				return 0, err
			}
		}
	}
	return up.ID, nil
}
