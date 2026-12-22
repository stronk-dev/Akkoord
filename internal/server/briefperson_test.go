package server

import (
	"context"
	"fmt"
	"io"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/stronk-dev/akkoord/internal/store"
)

// One link per outsider: a personal gig brief for one invaller or quiet
// member, made from the gig's line-up. It carries that person's part, the
// set with keys and tempos as scat (never lyrics), the band's reference
// takes and their own fee only, never someone else's; one per person (a new
// one replaces it); it dies on revoke, when the member leaves, when the gig
// is no longer confirmed and after the day after the gig, and the sweep then
// forgets the name and fee.
func TestPersonalBriefLink(t *testing.T) {
	ts, st, _ := setupRec(t, 1<<20)
	ctx := context.Background()
	ws, _ := st.CreateWorkspace(ctx, "De Band")
	a := joined(t, ts, st, ws, "Anneloes")
	quiet := joined(t, ts, st, ws, "Stillo")
	inv := newClient(t, ts.URL)
	inviteAs(t, a, a, inv, "invaller", "Invalster")
	g := newClient(t, ts.URL)
	inviteAs(t, a, a, g, "aanhang", "Groupie")
	other, _ := st.CreateWorkspace(ctx, "Andere Band")
	stranger := joined(t, ts, st, other, "Vreemde")
	qid, vid, sid := meID(quiet), meID(inv), meID(stranger)

	song, _ := mkSong(t, a, "Title: Nachtbus\nKey: G\nTempo: 128\n\n[Couplet]\nG D\nvlinderkoorts in de stille straat\n\n[Refrein]\nC G\nmaanzaadbrood en kaneel\n")
	extra, _ := mkSong(t, a, "Title: Niet op de set\nKey: A\n\n[Intro]\nA\n")
	var sl struct{ ID int64 }
	want(t, a.do("POST", "/api/setlists", map[string]any{"name": "Winterset", "items": []any{map[string]any{"song": song, "note": "geheime intro", "transpose": 2}}}, &sl), 201)
	day := time.Now().AddDate(0, 0, 10).Format("2006-01-02")
	details := map[string]any{"load_in": "17:30", "set_start": "20:30", "contact": "Joost (zaal)", "phone": "06-12345678",
		"address": "Grote Markt 1, Utrecht", "parking": "Achter de zaal", "catering": "Soep om zes", "notes": "intern briefje"}
	var ev store.Event
	want(t, a.do("POST", "/api/planner/events", map[string]any{"day": day, "part": "avond", "kind": "optreden", "start": "20:30", "place": "De Zaal",
		"note": "geheimpje van de band", "setlist": sl.ID, "details": details}, &ev), 201)
	want(t, a.do("PUT", "/api/planner/events/"+itoa(ev.ID)+"/lineup", map[string]any{"slots": []store.LineupSlot{{Role: "bas", Member: vid}, {Role: "drums", Member: qid}, {Role: "gitaar"}}}, nil), 200)
	// The open guitar part reads as a part without players, never null (the gig page draws it).
	if code, body, _ := a.raw("GET", "/api/songroles?event="+itoa(ev.ID), nil, nil); code != 200 || strings.Contains(string(body), `"players":null`) {
		t.Fatalf("song roles with an open part = %d %s", code, body)
	}
	// Two fees on this gig: each person sees only their own.
	for _, f := range [][2]int64{{vid, 7500}, {qid, 9900}} {
		if _, err := st.DB.Exec(`INSERT INTO event_invaller_fees(event_id,member_id,fee) VALUES(?,?,?)`, ev.ID, f[0], f[1]); err != nil {
			t.Fatal(err)
		}
	}
	base := "/api/planner/events/" + itoa(ev.ID) + "/briefs"
	type link struct{ Ref, Path, URL, Until string }
	person := func(member int64, name, role string, fee int64) map[string]any {
		return map[string]any{"person": map[string]any{"member": member, "name": name, "role": role, "fee": fee}}
	}

	// Only a lid makes one; a member of another band or no name is refused.
	want(t, inv.do("POST", base, person(vid, "", "bas", 0), nil), 403)
	want(t, g.do("POST", base, person(0, "Ruben", "gitaar", 0), nil), 403)
	want(t, a.do("POST", base, person(sid, "", "", 0), nil), 400)
	want(t, a.do("POST", base, person(0, "  ", "gitaar", 0), nil), 400)
	want(t, a.do("POST", base, person(0, "Ruben", "gitaar", store.BriefFeeMax+1), nil), 400)

	var ruben, vera, still link
	want(t, a.do("POST", base, person(0, "Ruben", "gitaar", 5000), &ruben), 201)
	want(t, a.do("POST", base, person(vid, "", "bas", 1), &vera), 201)
	want(t, a.do("POST", base, person(qid, "", "drums", 0), &still), 201)

	var list struct {
		Links []store.BriefLink
		Fees  map[string]int64
		Songs int
	}
	want(t, a.do("GET", base, nil, &list), 200)
	if len(list.Links) != 3 || list.Fees[itoa(vid)] != 7500 || list.Songs != 1 {
		t.Fatalf("links = %+v", list)
	}
	for _, l := range list.Links {
		if l.Ref == vera.Ref && (l.Member != vid || l.Name != "Invalster" || l.Role != "bas") || l.Ref == ruben.Ref && (l.Member != 0 || l.Name != "Ruben" || l.Fee != 5000) {
			t.Fatalf("link = %+v", l)
		}
	}

	get := func(p string) (int, string, http.Header) {
		t.Helper()
		res, err := http.Get(ts.URL + p) // signed out
		if err != nil {
			t.Fatal(err)
		}
		defer res.Body.Close()
		b, _ := io.ReadAll(res.Body)
		return res.StatusCode, string(b), res.Header
	}
	never := []string{"vlinderkoorts", "stille straat", "maanzaadbrood", "kaneel", "geheime intro", "geheimpje", "intern briefje", "Winterset", "Anneloes", "Groupie", "<script", "Niet op de set"}
	code, page, h := get(ruben.Path)
	if code != 200 || h.Get("X-Robots-Tag") != "noindex" || !strings.Contains(h.Get("Content-Security-Policy"), "default-src 'none'") || h.Get("Cache-Control") != "no-store" {
		t.Fatalf("Ruben's page = %d %v", code, h)
	}
	// The set in the gig's key (G up two: A), the tempo, the scat chart's
	// sections and chords; the WhatsApp preview; the agenda entry.
	for _, w := range []string{"Voor <b class=\"person\">Ruben</b>", "jouw partij: <b class=\"role\">gitaar</b>", "€ 50,00", "Nachtbus", "Toonsoort A", "128 bpm",
		"Couplet", "Refrein", "Joost (zaal)", `href="tel:0612345678"`, "Soep om zes", "Grote Markt 1, Utrecht", "17:30", "De Zaal",
		`property="og:title" content="Optreden · De Band`, `href="` + ruben.Path + `/agenda.ics"`} {
		if !strings.Contains(page, w) {
			t.Fatalf("Ruben's page lacks %q:\n%s", w, page)
		}
	}
	for _, no := range append(never, "Invalster", "Stillo", "75,00", "99,00") {
		if strings.Contains(page, no) {
			t.Fatalf("Ruben's page leaks %q:\n%s", no, page)
		}
	}
	// A member's link: the part follows the line-up; the member's invaller fee wins.
	_, page, _ = get(vera.Path)
	if !strings.Contains(page, "Invalster") || !strings.Contains(page, `<b class="role">bas</b>`) || !strings.Contains(page, "€ 75,00") || strings.Contains(page, "99,00") || strings.Contains(page, "50,00") || strings.Contains(page, "Ruben") || strings.Contains(page, "Stillo") {
		t.Fatalf("Invalster's page:\n%s", page)
	}
	_, page, _ = get(still.Path)
	if !strings.Contains(page, "<b class=\"role\">drums</b>") || !strings.Contains(page, "€ 99,00") || strings.Contains(page, "75,00") {
		t.Fatalf("Stillo's page:\n%s", page)
	}
	// Off the line-up: the page says so instead of a part.
	want(t, a.do("PUT", "/api/planner/events/"+itoa(ev.ID)+"/lineup", map[string]any{"slots": []store.LineupSlot{{Role: "drums", Member: qid}, {Role: "gitaar"}}}, nil), 200)
	if _, page, _ = get(vera.Path); !strings.Contains(page, "niet in de bezetting") || strings.Contains(page, `class="role"`) {
		t.Fatalf("off the line-up:\n%s", page)
	}

	// The agenda entry: the gig, never the note, contact or setlist name.
	code, cal, h := get(ruben.Path + "/agenda.ics")
	if code != 200 || !strings.HasPrefix(h.Get("Content-Type"), "text/calendar") || !strings.Contains(cal, "BEGIN:VEVENT") || !strings.Contains(cal, "De Zaal") || !strings.Contains(cal, "STATUS:CONFIRMED") {
		t.Fatalf("ics = %d %v\n%s", code, h, cal)
	}
	for _, no := range []string{"geheimpje", "Joost", "06-", "Winterset", "intern", "Soep"} {
		if strings.Contains(cal, no) {
			t.Fatalf("ics leaks %q:\n%s", no, cal)
		}
	}

	// The band's reference take: a band-wide recording whose one chapter is
	// the whole take plays from the link; a song not on the set does not.
	rec := uploadRec(t, a, "Repetitie", true)
	if _, err := st.DB.Exec(`UPDATE recordings SET duration=30, chapters_json=? WHERE id=?`, fmt.Sprintf(`[{"id":"c1","start":0,"end":30,"song":%d},{"id":"c2","start":0,"end":30,"song":%d}]`, song, extra), rec); err != nil {
		t.Fatal(err)
	}
	if _, err := st.DB.Exec(`INSERT INTO song_refs(workspace_id,song_id,recording_id,chapter,set_at) VALUES(?,?,?,'c1',1),(?,?,?,'c2',1)`, ws, song, rec, ws, extra, rec); err != nil {
		t.Fatal(err)
	}
	_, page, _ = get(ruben.Path)
	if !strings.Contains(page, `src="`+ruben.Path+"/referentie/"+itoa(song)+`"`) || strings.Contains(page, "Repetitie") {
		t.Fatalf("no reference take:\n%s", page)
	}
	if code, body, h := get(ruben.Path + "/referentie/" + itoa(song)); code != 200 || h.Get("Content-Type") != "audio/mpeg" || len(body) == 0 {
		t.Fatalf("reference audio = %d %v", code, h)
	}
	if code, _, _ := get(ruben.Path + "/referentie/" + itoa(extra)); code != 404 {
		t.Fatalf("a song outside the set = %d", code)
	}
	// A take the band no longer shares is not on the link.
	st.DB.Exec(`UPDATE recordings SET visibility='private' WHERE id=?`, rec)
	if _, page, _ = get(ruben.Path); strings.Contains(page, "/referentie/") {
		t.Fatalf("a private recording on the link:\n%s", page)
	}
	if code, _, _ := get(ruben.Path + "/referentie/" + itoa(song)); code != 404 {
		t.Fatalf("private reference = %d", code)
	}

	// One link per person: a new one for Ruben replaces the old one.
	var ruben2 link
	want(t, a.do("POST", base, person(0, "ruben", "gitaar", 0), &ruben2), 201)
	if code, _, _ := get(ruben.Path); code != 404 {
		t.Fatalf("replaced link = %d", code)
	}
	if code, page, _ := get(ruben2.Path); code != 200 || strings.Contains(page, "Gage") {
		t.Fatalf("new link without a fee = %d\n%s", code, page)
	}
	// Revoke.
	want(t, a.do("DELETE", base+"/"+ruben2.Ref, nil, nil), 204)
	if code, _, _ := get(ruben2.Path); code != 404 {
		t.Fatalf("revoked = %d", code)
	}
	// The member leaves the band: their link dies.
	st.DB.Exec(`UPDATE members SET removed_at=unixepoch() WHERE id=?`, vid)
	if code, _, _ := get(vera.Path); code != 404 {
		t.Fatalf("a former member's link = %d", code)
	}
	// After the day after the gig: 404, and the sweep forgets name and fee;
	// the crew's link (no person) stays listed.
	var crew link
	want(t, a.do("POST", base, map[string]bool{"setlist": true}, &crew), 201)
	past := time.Now().AddDate(0, 0, -2).Format("2006-01-02")
	st.DB.Exec(`UPDATE events SET day=? WHERE id=?`, past, ev.ID)
	if code, _, _ := get(still.Path); code != 404 {
		t.Fatalf("after the day = %d", code)
	}
	if err := st.SweepBriefLinks(ctx, time.Now().Format("2006-01-02")); err != nil {
		t.Fatal(err)
	}
	var n, people int
	st.DB.QueryRow(`SELECT count(*), count(*) FILTER (WHERE person != '') FROM event_brief_links WHERE event_id=?`, ev.ID).Scan(&n, &people)
	if n != 1 || people != 0 {
		t.Fatalf("after the sweep: %d links, %d personal", n, people)
	}
}

// The reference take is a chapter of a longer rehearsal: the personal brief
// says it is being prepared while the cut is pending (also for a reference
// set after the link was made), then plays the cut, and the served audio is
// that chapter's span, not the rehearsal. Runs the real ffmpeg.
func TestPersonalBriefReferenceCut(t *testing.T) {
	ff, fp := FindFFmpeg("", "")
	if ff == "" || fp == "" {
		t.Skip("no ffmpeg/ffprobe on PATH: the chapter cut of a reference take is tested on the remote runner")
	}
	ts, st, _, jobs := setupFF(t)
	ctx := context.Background()
	ws, _ := st.CreateWorkspace(ctx, "De Band")
	a := joined(t, ts, st, ws, "Anneloes")
	song, _ := mkSong(t, a, "Title: Nachtbus\nKey: G\n\n[Couplet]\nG D\nvlinderkoorts in de stille straat\n")
	var sl struct{ ID int64 }
	want(t, a.do("POST", "/api/setlists", map[string]any{"name": "Winterset", "items": []any{map[string]any{"song": song}}}, &sl), 201)
	var ev store.Event
	want(t, a.do("POST", "/api/planner/events", map[string]any{"day": time.Now().AddDate(0, 0, 5).Format("2006-01-02"), "part": "avond", "kind": "optreden", "setlist": sl.ID}, &ev), 201)

	// A 20 s rehearsal: the song is the chapter from 6 to 10 s.
	wav := filepath.Join(t.TempDir(), "repetitie.wav")
	if out, err := exec.Command(ff, "-v", "error", "-f", "lavfi", "-i", "sine=frequency=440:duration=20", "-ac", "1", "-ar", "22050", wav).CombinedOutput(); err != nil {
		t.Fatalf("make audio: %v %s", err, out)
	}
	data, _ := os.ReadFile(wav)
	var rec recDoc
	want(t, a.do("POST", "/api/recordings", map[string]any{"name": "Repetitie", "day": "2026-12-01", "part": "avond", "size": len(data), "type": "audio/wav"}, &rec), 201)
	if code, got := chunk(a, rec.ID, 0, data); code != 200 || got != int64(len(data)) {
		t.Fatalf("upload = %d %d", code, got)
	}
	want(t, a.do("POST", "/api/recordings/"+itoa(rec.ID)+"/complete", nil, nil), 200)
	share(t, a, rec.ID)
	jobs.waitIdle()
	if _, err := st.DB.Exec(`UPDATE recordings SET duration=20, chapters_json=? WHERE id=?`, fmt.Sprintf(`[{"id":"c1","start":6,"end":10,"song":%d}]`, song), rec.ID); err != nil {
		t.Fatal(err)
	}

	// The link exists before the band picks the reference take.
	var link struct{ Path string }
	want(t, a.do("POST", "/api/planner/events/"+itoa(ev.ID)+"/briefs", map[string]any{"person": map[string]any{"name": "Ruben", "role": "gitaar"}}, &link), 201)
	if _, err := st.DB.Exec(`INSERT INTO song_refs(workspace_id,song_id,recording_id,chapter,set_at) VALUES(?,?,?,'c1',1)`, ws, song, rec.ID); err != nil {
		t.Fatal(err)
	}
	get := func(p string) (int, []byte, http.Header) {
		t.Helper()
		res, err := http.Get(ts.URL + p)
		if err != nil {
			t.Fatal(err)
		}
		defer res.Body.Close()
		b, _ := io.ReadAll(res.Body)
		return res.StatusCode, b, res.Header
	}
	// Pending: no audio yet, and the page says so (this view asks for the cut).
	if code, _, _ := get(link.Path + "/referentie/" + itoa(song)); code != 404 {
		t.Fatalf("reference before the cut = %d", code)
	}
	if code, page, _ := get(link.Path); code != 200 || !strings.Contains(string(page), "wordt klaargezet") || strings.Contains(string(page), "/referentie/") {
		t.Fatalf("pending page = %d\n%s", code, page)
	}
	jobs.waitIdle()
	code, page, _ := get(link.Path)
	if code != 200 || !strings.Contains(string(page), `src="`+link.Path+"/referentie/"+itoa(song)+`"`) || strings.Contains(string(page), "wordt klaargezet") {
		t.Fatalf("after the cut = %d\n%s", code, page)
	}
	code, audio, h := get(link.Path + "/referentie/" + itoa(song))
	if code != 200 || h.Get("Content-Type") != "audio/webm" || len(audio) == 0 {
		t.Fatalf("cut = %d %v", code, h)
	}
	cut := filepath.Join(t.TempDir(), "cut.webm")
	os.WriteFile(cut, audio, 0o600)
	out, err := exec.Command(fp, "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", cut).Output()
	d, perr := strconv.ParseFloat(strings.TrimSpace(string(out)), 64)
	if err != nil || perr != nil || d < 3.7 || d > 4.3 {
		t.Fatalf("the served take lasts %q (%v %v), want the 4 s chapter, not the 20 s rehearsal", out, err, perr)
	}
}
