package mail_test

import (
	"bytes"
	"encoding/base64"
	"io"
	"mime"
	"mime/multipart"
	"mime/quotedprintable"
	netmail "net/mail"
	"os"
	"regexp"
	"strings"
	"testing"
	"time"

	"github.com/stronk-dev/akkoord/internal/mail"
)

var testLogo = func() []byte {
	b, err := os.ReadFile("../../web/brand/akkoord-logo-mail.png")
	if err != nil {
		panic(err)
	}
	return b
}()

func branded(band string) mail.Message {
	return mail.Message{To: "sam@example.org", Subject: band + ": de repetitie is verplaatst",
		Body:        band + ": De repetitie van vrijdag is verplaatst\nhttps://akkoord.example/b/de-wolven/planner/7\n\n-- \nGeen mail meer: https://akkoord.example/m/u/x.y?soort=alles\n",
		Unsubscribe: "https://akkoord.example/m/u/x.y?soort=alles",
		Page: &mail.Page{Preheader: band + ": De repetitie van vrijdag is verplaatst", Server: "akkoord.example", Heading: "Nieuw in Akkoord",
			Items:  []mail.Item{{Title: band, Line: "De repetitie van vrijdag is verplaatst"}},
			Action: &mail.Link{Label: "Bekijken in Akkoord", URL: "https://akkoord.example/b/de-wolven/planner/7"},
			Reason: "Je krijgt deze mail omdat je in Akkoord koos voor mail hierover.",
			Links:  []mail.Link{{Label: "Kiezen wat je krijgt", URL: "https://akkoord.example/ik/instellingen"}, {Label: "Helemaal geen mail", URL: "https://akkoord.example/m/u/x.y?soort=alles"}},
			Logo:   testLogo}}
}

type part struct {
	ctype  string
	header map[string][]string
	body   []byte
	parts  []part
}

// parse reads a MIME entity, decoding quoted-printable and base64 parts.
func parse(t *testing.T, ctype, enc string, hdr map[string][]string, body io.Reader) part {
	t.Helper()
	mt, params, err := mime.ParseMediaType(ctype)
	if err != nil {
		t.Fatalf("content type %q: %v", ctype, err)
	}
	p := part{ctype: mt, header: hdr}
	if strings.HasPrefix(mt, "multipart/") {
		r := multipart.NewReader(body, params["boundary"])
		for {
			np, err := r.NextRawPart()
			if err == io.EOF {
				break
			}
			if err != nil {
				t.Fatalf("%s: %v", mt, err)
			}
			p.parts = append(p.parts, parse(t, np.Header.Get("Content-Type"), np.Header.Get("Content-Transfer-Encoding"), np.Header, np))
		}
		return p
	}
	raw, _ := io.ReadAll(body)
	switch enc {
	case "quoted-printable":
		p.body, err = io.ReadAll(quotedprintable.NewReader(bytes.NewReader(raw)))
	case "base64":
		p.body, err = base64.StdEncoding.DecodeString(strings.NewReplacer("\r", "", "\n", "").Replace(string(raw)))
	default:
		t.Fatalf("%s: encoding %q", mt, enc)
	}
	if err != nil {
		t.Fatalf("%s: %v", mt, err)
	}
	return p
}

func TestMailHTMLStructure(t *testing.T) {
	m := branded("De Wolven")
	raw, err := mail.Build(mail.Config{From: "akkoord@example.org", FromName: "Akkoord"}, m, time.Now())
	if err != nil {
		t.Fatal(err)
	}
	// Every line ends in CRLF and stays within 78 characters (76 in the parts).
	if !bytes.HasSuffix(raw, []byte("\r\n")) || bytes.Contains(bytes.ReplaceAll(raw, []byte("\r\n"), nil), []byte("\n")) {
		t.Fatal("bare LF or no final CRLF")
	}
	head, body, _ := bytes.Cut(raw, []byte("\r\n\r\n"))
	for _, l := range strings.Split(string(body), "\r\n") {
		if len(l) > 76 {
			t.Fatalf("body line of %d: %q", len(l), l)
		}
	}
	for _, l := range strings.Split(string(head), "\r\n") {
		if len(l) > 998 || strings.HasPrefix(l, "Content-Type") && len(l) > 78 {
			t.Fatalf("header line of %d: %q", len(l), l)
		}
	}
	msg, err := netmail.ReadMessage(bytes.NewReader(raw))
	if err != nil {
		t.Fatal(err)
	}
	if msg.Header.Get("List-Unsubscribe") != "<https://akkoord.example/m/u/x.y?soort=alles>" || msg.Header.Get("Content-Transfer-Encoding") != "" {
		t.Fatalf("headers: %v", msg.Header)
	}
	top := parse(t, msg.Header.Get("Content-Type"), "", msg.Header, msg.Body)
	if top.ctype != "multipart/alternative" || len(top.parts) != 2 {
		t.Fatalf("top: %s with %d parts", top.ctype, len(top.parts))
	}
	// The text part first, unchanged.
	text := top.parts[0]
	if text.ctype != "text/plain" || string(text.body) != strings.ReplaceAll(m.Body, "\n", "\r\n") {
		t.Fatalf("text part %s:\n%q", text.ctype, text.body)
	}
	// Then multipart/related: the HTML and the logo it refers to.
	rel := top.parts[1]
	if rel.ctype != "multipart/related" || len(rel.parts) != 2 || rel.parts[0].ctype != "text/html" || rel.parts[1].ctype != "image/png" {
		t.Fatalf("related: %+v", rel)
	}
	html, logo := string(rel.parts[0].body), rel.parts[1]
	if !bytes.Equal(logo.body, testLogo) {
		t.Fatal("the logo is not the brand logo")
	}
	cid := strings.Trim(logo.header["Content-Id"][0], "<>")
	if !strings.Contains(html, `src="cid:`+cid+`"`) || !strings.HasPrefix(logo.header["Content-Disposition"][0], "inline") {
		t.Fatalf("cid %q does not resolve in the HTML", cid)
	}
	for _, want := range []string{"De Wolven", "Nieuw in Akkoord", "De repetitie van vrijdag is verplaatst", `alt="Akkoord"`, "Werkt de knop niet?",
		`href="https://akkoord.example/b/de-wolven/planner/7"`, "Kiezen wat je krijgt", `href="https://akkoord.example/m/u/x.y?soort=alles"`, "max-width:600px", "prefers-color-scheme:dark"} {
		if !strings.Contains(html, want) {
			t.Fatalf("HTML lacks %q", want)
		}
	}
	noRemote(t, html)
}

// noRemote: no remote fonts, styles, images or scripts; every http(s) URL
// is the server's own.
func noRemote(t *testing.T, html string) {
	t.Helper()
	for _, bad := range []string{"<script", "<link", "@import", "@font-face", "url(", "<iframe", "<form", "http://"} {
		if strings.Contains(strings.ToLower(html), bad) {
			t.Fatalf("HTML has %q", bad)
		}
	}
	for _, u := range regexp.MustCompile(`https?://[^\s"'<>]+`).FindAllString(html, -1) {
		if !strings.HasPrefix(u, "https://akkoord.example/") {
			t.Fatalf("a link to another host: %s", u)
		}
	}
	for _, src := range regexp.MustCompile(`src="([^"]*)"`).FindAllStringSubmatch(html, -1) {
		if !strings.HasPrefix(src[1], "cid:") {
			t.Fatalf("an image that is not inline: %s", src[1])
		}
	}
}

func TestMailHTMLEscapes(t *testing.T) {
	band := `<script>alert("x")</script> & 'De "Wolven"'`
	m := branded(band)
	m.Page.Heading, m.Page.Paras = band, []string{band}
	m.Page.Sections = []mail.Section{{Title: band, Lines: []string{band}}}
	html, err := mail.RenderHTML(m.Page, "cid:logo")
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(html, "<script") || strings.Contains(html, `"x"`) || strings.Contains(html, `'De`) || strings.Contains(html, "& '") {
		t.Fatalf("not escaped:\n%s", html)
	}
	if n := strings.Count(html, "&lt;script&gt;alert(&#34;x&#34;)&lt;/script&gt; &amp; &#39;De &#34;Wolven&#34;&#39;"); n < 6 {
		t.Fatalf("escaped band name %d times", n)
	}
	// A link that is not http(s) never becomes one.
	m.Page.Action.URL = "javascript:alert(1)"
	html, _ = mail.RenderHTML(m.Page, "cid:logo")
	if strings.Contains(html, `href="javascript:`) || !strings.Contains(html, "#ZgotmplZ") {
		t.Fatal("javascript: link")
	}
	noRemote(t, html)
}

func TestMailHTMLWithoutLogo(t *testing.T) {
	m := branded("De Wolven")
	m.Page.Logo, m.Page.Security, m.Page.Links, m.Unsubscribe = nil, true, nil, ""
	raw, err := mail.Build(mail.Config{From: "akkoord@example.org"}, m, time.Now())
	if err != nil {
		t.Fatal(err)
	}
	msg, _ := netmail.ReadMessage(bytes.NewReader(raw))
	top := parse(t, msg.Header.Get("Content-Type"), "", msg.Header, msg.Body)
	if top.ctype != "multipart/alternative" || len(top.parts) != 2 || top.parts[0].ctype != "text/plain" || top.parts[1].ctype != "text/html" {
		t.Fatalf("structure: %+v", top)
	}
	html := string(top.parts[1].body)
	if strings.Contains(html, "<img") || !strings.Contains(html, "Beveiliging") || strings.Contains(html, "/m/u/") || msg.Header.Get("List-Unsubscribe") != "" {
		t.Fatal("security mail: an image or an unsubscribe link")
	}
	// Without a page: text/plain only, as before.
	m.Page = nil
	raw, _ = mail.Build(mail.Config{From: "akkoord@example.org"}, m, time.Now())
	msg, _ = netmail.ReadMessage(bytes.NewReader(raw))
	if msg.Header.Get("Content-Type") != "text/plain; charset=utf-8" {
		t.Fatalf("plain: %v", msg.Header)
	}
}
