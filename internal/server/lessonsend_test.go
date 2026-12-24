package server

import (
	"bytes"
	"encoding/json"
	"html"
	"io"
	"mime/multipart"
	"net/http"
	"regexp"
	"strings"
	"testing"
)

// The pupil's recorder (S98 P4): once a device has consented, the send page
// loads one self-hosted bundle that records in the page (MediaRecorder, a
// level meter, upload with progress). The steps before it and the receipt
// stay without script; the file form stays as the fallback. The page may
// reach only this server: its own script, its own upload, blob: audio of the
// take just made, and the microphone of this page alone.
func TestLessonSendBundle(t *testing.T) {
	f := lessonInboxFixture(t)
	want(t, f.a.do("PUT", f.inbox, map[string]any{"on": true}, nil), 200)
	p := newPupil(t, f.ts)

	// The first step has no script (nothing to record before consent).
	if _, page, h := p.get(f.link + "/stuur"); strings.Contains(page, "<script") || strings.Contains(h.Get("Content-Security-Policy"), "script-src") {
		t.Fatalf("the first step carries script: %v", h)
	}
	send := p.consent(f.link, "Mila", "under16")

	code, page, h := p.get(f.link + "/stuur?taak=1")
	if code != 200 {
		t.Fatalf("send form = %d", code)
	}
	src := regexp.MustCompile(`<script src="(/assets/lessonsend\.[0-9a-f]{12}\.js)" defer></script>`).FindStringSubmatch(page)
	if src == nil {
		t.Fatalf("the send form loads no lessonsend bundle:\n%s", page)
	}
	csp := h.Get("Content-Security-Policy")
	for _, w := range []string{"default-src 'none'", "script-src 'self'", "connect-src 'self'", "media-src 'self' blob:", "form-action 'self'", "frame-ancestors 'none'"} {
		if !strings.Contains(csp, w) {
			t.Fatalf("CSP lacks %q: %s", w, csp)
		}
	}
	if strings.Contains(csp, "https:") || strings.Contains(csp, "unsafe-eval") || strings.Contains(csp, "*") {
		t.Fatalf("CSP reaches beyond this server: %s", csp)
	}
	if pp := h.Get("Permissions-Policy"); !strings.Contains(pp, "microphone=(self)") || !strings.Contains(pp, "camera=()") {
		t.Fatalf("Permissions-Policy = %q", pp)
	}
	// The fallback form stays whole: the file picker and Versturen.
	for _, w := range []string{`id="lbSend"`, `id="lbFile"`, `enctype="multipart/form-data"`, `name="taak" value="1"`} {
		if !strings.Contains(page, w) {
			t.Fatalf("send form lacks %q", w)
		}
	}
	// The recorder's words come with the page, in the page's language.
	m := regexp.MustCompile(`<main id="lessonSend" data-text="([^"]*)"`).FindStringSubmatch(page)
	if m == nil {
		t.Fatalf("no data-text on main:\n%s", page)
	}
	var words map[string]string
	if err := json.Unmarshal([]byte(html.UnescapeString(m[1])), &words); err != nil {
		t.Fatal(err)
	}
	for _, k := range []string{"rec", "stop", "again", "listen", "send", "sending", "level", "micDenied", "failed", "noRecorder", "or"} {
		if words[k] == "" {
			t.Fatalf("recorder word %q missing: %v", k, words)
		}
	}
	if words["rec"] != "Opnemen" {
		t.Fatalf("rec = %q", words["rec"])
	}

	// The bundle itself: served content-hashed, and it names no other host.
	res, err := http.Get(f.ts + src[1])
	if err != nil {
		t.Fatal(err)
	}
	js, _ := io.ReadAll(res.Body)
	res.Body.Close()
	if res.StatusCode != 200 || !strings.Contains(res.Header.Get("Content-Type"), "javascript") || !strings.Contains(res.Header.Get("Cache-Control"), "immutable") {
		t.Fatalf("bundle = %d %v", res.StatusCode, res.Header)
	}
	if regexp.MustCompile(`https?://`).Match(js) {
		t.Fatalf("the bundle names a host: %s", regexp.MustCompile(`https?://[^"'\s]*`).Find(js))
	}

	// The browser's measured length counts when ffprobe cannot tell: over
	// 15 minutes is refused before anything is kept.
	before := f.recordings()
	var b bytes.Buffer
	mw := multipart.NewWriter(&b)
	mw.WriteField("f", send)
	mw.WriteField("taak", "1")
	mw.WriteField("len", "901.5")
	fw, _ := mw.CreateFormFile("opname", "opname.webm")
	fw.Write(fakeMP3(3000))
	mw.Close()
	req, _ := http.NewRequest("POST", f.ts+f.link+"/stuur", &b)
	req.Header.Set("Content-Type", mw.FormDataContentType())
	if code, page, _ := p.do(req); code != 400 || !strings.Contains(page, "Te lang: hooguit 15 minuten.") {
		t.Fatalf("a take the browser measured at 15:01 = %d", code)
	}
	if f.recordings() != before {
		t.Fatalf("a refused take left a recording")
	}
	// Within the cap it goes through, and the receipt stays without script.
	code, _, h = p.send(f.link+"/stuur", send, "1", fakeMP3(3000))
	if code != 303 {
		t.Fatalf("send = %d", code)
	}
	if _, page, rh := p.get(h.Get("Location")); strings.Contains(page, "<script") || strings.Contains(rh.Get("Content-Security-Policy"), "script-src") {
		t.Fatalf("the receipt carries script")
	}
}

// The words around pupil takes (S98 P6): the privacy page names what is
// kept, who hears it, how long, and that recording stays in the browser
// until Versturen; the cookie page names the lesbrief's cookies; every
// server shows them, because the feature exists everywhere.
func TestLessonInboxPolicyWords(t *testing.T) {
	ts, st := setupWith(t)
	ws, _ := st.CreateWorkspace(t.Context(), "Bandklas")
	joined(t, ts, st, ws, "Docentnaam")
	out := newClient(t, ts.URL)
	get := func(path string) string { _, b, _ := out.raw("GET", path, nil, nil); return string(b) }
	privacy := get("/privacy")
	for _, w := range []string{"Opnames van leerlingen via een lesbrief", "zonder account", "of die 16 of ouder is", "Alleen de docent die de lesbrief maakte",
		"Weg na 4 maanden", "Toestemming intrekken", "de microfoon staat alleen aan tijdens het opnemen", "pas iets naar de server bij <em>Versturen</em>",
		"Leerlingen onder 16 krijgen nooit een account"} {
		if !strings.Contains(privacy, w) {
			t.Fatalf("/privacy lacks %q", w)
		}
	}
	cookies := get("/cookies")
	for _, w := range []string{"(ak_lb)", "(ak_lbn)", "alleen voor die ene lesbrief", "Toestemming intrekken"} {
		if !strings.Contains(cookies, w) {
			t.Fatalf("/cookies lacks %q", w)
		}
	}
}
