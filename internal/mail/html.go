package mail

// The HTML alternative (DESIGN §10.15): one fixed, table-based template with
// inline CSS, filled from the same fixed data as the text part. No remote
// fonts or images and no tracking: the only image is the logo, sent inline
// (cid:), and the only links are the ones the caller put in the Page, which
// are the server's own. html/template escapes every value.

import (
	"bytes"
	"html/template"
)

// Page is a mail's HTML alternative. Every field is plain text from the
// caller's fixed templates; the renderer escapes it.
type Page struct {
	Lang      string    // Account language. An absent or unknown language uses Dutch.
	Preheader string    // the inbox preview line
	Server    string    // the server's name in the header (its host)
	Heading   string    // the mail's heading
	Paras     []string  // paragraphs
	Items     []Item    // notices: a title, a line, a link
	Sections  []Section // groups of short lines (the weekly overview)
	Action    *Link     // the one call to action, with a plain-link fallback
	Notes     []string  // after the button: "was this not you?"
	Reason    string    // footer: why the person got this mail
	Links     []Link    // footer: preferences and unsubscribe links
	Security  bool      // a security mail: its own tone, never an unsubscribe link
	Logo      []byte    // a small PNG, sent inline (multipart/related)
}

// Item is one notice in a mail. Answers: a date ask's own answer links
// (Kan, Kan niet), shown as buttons under the line.
type Item struct {
	Title, Line, URL string
	Answers          []Link
	Asks             []Ask // a run of date asks: each date with its own answers
}

// Ask is one date in a run of date asks.
type Ask struct {
	Line    string
	Answers []Link
}

// Section is a titled group of lines.
type Section struct {
	Title string
	Lines []string
}

// Link is a labelled link.
type Link struct{ Label, URL string }

type captions struct{ Lang, SecurityLabel, View, Fallback string }

var byLanguage = map[string]captions{
	"nl": {"nl", "Beveiliging", "Bekijken", "Werkt de knop niet? Open deze link:"},
	"en": {"en", "Security", "View", "Button not working? Open this link:"},
	"de": {"de", "Sicherheit", "Ansehen", "Funktioniert die Schaltfläche nicht? Öffne diesen Link:"},
	"fr": {"fr", "Sécurité", "Voir", "Le bouton ne fonctionne pas ? Ouvre ce lien :"},
}

type pageData struct {
	Copy captions
	*Page
	LogoSrc template.URL // cid:… or, for a preview, a data: URL
}

// Brand colours from web/brand (README "Palette"): ink, cream, and a logo
// facet for the button (white on it reads at 4.6:1).
var pageTmpl = template.Must(template.New("mail").Funcs(template.FuncMap{
	// Outlook (Word) ignores max-width: a fixed 600 px table only it sees.
	// html/template drops comments, so these come in as fixed HTML.
	"msoOpen": func() template.HTML {
		return `<!--[if mso]><table role="presentation" width="600" cellpadding="0" cellspacing="0" border="0"><tr><td><![endif]-->`
	},
	"msoClose": func() template.HTML { return `<!--[if mso]></td></tr></table><![endif]-->` },
}).Parse(`<!DOCTYPE html>
<html lang="{{.Copy.Lang}}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="x-apple-disable-message-reformatting">
<meta name="color-scheme" content="light dark">
<meta name="supported-color-schemes" content="light dark">
<title>{{.Heading}}</title>
<style>
body{margin:0;padding:0;width:100%!important;-webkit-text-size-adjust:100%;-ms-text-size-adjust:100%}
table{border-collapse:collapse}
img{border:0;outline:none;text-decoration:none}
a{color:#9e2d21}
@media (max-width:620px){.ak-card{width:100%!important}.ak-pad{padding-left:20px!important;padding-right:20px!important}}
@media (prefers-color-scheme:dark){
.ak-bg{background:#121110!important}
.ak-card{background:#1c1a18!important}
.ak-text,.ak-text td,.ak-text p,.ak-h{color:#f1ede8!important}
.ak-muted,.ak-muted p,.ak-muted td{color:#b8b0a6!important}
.ak-link{color:#f0943d!important}
.ak-rule{border-color:#3a3632!important}
}
[data-ogsc] .ak-bg{background:#121110!important}
[data-ogsc] .ak-card{background:#1c1a18!important}
[data-ogsc] .ak-text,[data-ogsc] .ak-h{color:#f1ede8!important}
[data-ogsc] .ak-muted{color:#b8b0a6!important}
[data-ogsc] .ak-link{color:#f0943d!important}
</style>
</head>
<body class="ak-bg" style="margin:0;padding:0;background:#fff7ec">
<div style="display:none;font-size:1px;line-height:1px;max-height:0;max-width:0;opacity:0;overflow:hidden;mso-hide:all">{{.Preheader}}&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" class="ak-bg" bgcolor="#fff7ec" style="background:#fff7ec">
<tr><td align="center" style="padding:24px 12px">
{{msoOpen}}
<table role="presentation" width="600" cellpadding="0" cellspacing="0" border="0" class="ak-card" style="width:100%;max-width:600px;background:#ffffff;border-radius:12px;overflow:hidden">
<tr><td bgcolor="#0b1117" class="ak-pad" style="background:#0b1117;padding:18px 32px">
<table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>
{{if .LogoSrc}}<td width="48" style="width:48px;padding-right:14px;vertical-align:middle"><img src="{{.LogoSrc}}" width="48" height="48" alt="Akkoord" style="display:block;width:48px;height:48px;color:#fad68c;font-family:Archivo,Inter,-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;font-size:11px;line-height:48px;font-weight:700"></td>{{end}}
<td style="vertical-align:middle;font-family:Archivo,Inter,-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif">
<div style="color:#fff7ec;font-size:20px;line-height:24px;font-weight:800;letter-spacing:.2px">Akkoord</div>
{{if .Server}}<div style="color:#fad68c;font-size:13px;line-height:18px">{{.Server}}</div>{{end}}
</td></tr></table>
</td></tr>
<tr><td class="ak-pad ak-text" style="padding:28px 32px 8px;font-family:Inter,-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;font-size:16px;line-height:24px;color:#141210">
{{if .Security}}<p class="ak-muted" style="margin:0 0 6px;font-size:13px;line-height:18px;color:#5b5650;text-transform:uppercase;letter-spacing:.6px;font-weight:600">{{.Copy.SecurityLabel}}</p>{{end}}
<h1 class="ak-h" style="margin:0 0 16px;font-family:Archivo,Inter,-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;font-size:22px;line-height:28px;font-weight:800;color:#141210">{{.Heading}}</h1>
{{range .Paras}}<p style="margin:0 0 14px">{{.}}</p>
{{end}}{{range .Items}}<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 12px"><tr><td style="border-left:4px solid #e2662c;padding:4px 0 4px 14px">
<div style="font-weight:700">{{.Title}}</div><div>{{.Line}}</div>{{if .Answers}}<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:10px 0 4px"><tr>{{range .Answers}}<td bgcolor="#c84d28" style="background:#c84d28;border-radius:8px"><a href="{{.URL}}" style="display:inline-block;padding:11px 20px;font-family:Archivo,Inter,-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;font-size:16px;line-height:20px;font-weight:700;color:#ffffff;text-decoration:none;border-radius:8px">{{.Label}}</a></td><td width="10" style="width:10px">&nbsp;</td>{{end}}</tr></table>{{end}}{{range .Asks}}<div style="margin:10px 0 0;font-weight:600">{{.Line}}</div><table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:6px 0 4px"><tr>{{range .Answers}}<td bgcolor="#c84d28" style="background:#c84d28;border-radius:8px"><a href="{{.URL}}" style="display:inline-block;padding:11px 20px;font-family:Archivo,Inter,-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;font-size:16px;line-height:20px;font-weight:700;color:#ffffff;text-decoration:none;border-radius:8px">{{.Label}}</a></td><td width="10" style="width:10px">&nbsp;</td>{{end}}</tr></table>{{end}}{{if .URL}}<div style="font-size:14px;line-height:20px"><a class="ak-link" href="{{.URL}}" style="color:#9e2d21;text-decoration:underline">{{$.Copy.View}}</a></div>{{end}}
</td></tr></table>
{{end}}{{range .Sections}}<p style="margin:14px 0 4px;font-weight:700">{{.Title}}</p>
{{range .Lines}}<p style="margin:0 0 2px">{{.}}</p>
{{end}}{{end}}</td></tr>
{{with .Action}}<tr><td class="ak-pad" style="padding:12px 32px 8px">
<table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr><td bgcolor="#c84d28" style="background:#c84d28;border-radius:8px">
<a href="{{.URL}}" style="display:inline-block;padding:13px 24px;font-family:Archivo,Inter,-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;font-size:16px;line-height:20px;font-weight:700;color:#ffffff;text-decoration:none;border-radius:8px">{{.Label}}</a>
</td></tr></table>
</td></tr>
<tr><td class="ak-pad ak-muted" style="padding:8px 32px 0;font-family:Inter,-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;font-size:13px;line-height:19px;color:#5b5650">
{{$.Copy.Fallback}}<br><a class="ak-link" href="{{.URL}}" style="color:#9e2d21;word-break:break-all">{{.URL}}</a>
</td></tr>{{end}}
{{if .Notes}}<tr><td class="ak-pad ak-text" style="padding:18px 32px 0;font-family:Inter,-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;font-size:15px;line-height:22px;color:#141210">
{{range .Notes}}<p style="margin:0 0 10px">{{.}}</p>
{{end}}</td></tr>{{end}}
<tr><td class="ak-pad" style="padding:24px 32px 0"><div class="ak-rule" style="border-top:1px solid #eadfce;height:1px;line-height:1px;font-size:1px">&nbsp;</div></td></tr>
<tr><td class="ak-pad ak-muted" style="padding:14px 32px 26px;font-family:Inter,-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;font-size:12px;line-height:18px;color:#6b645c">
{{if .Reason}}<p style="margin:0 0 8px">{{.Reason}}</p>
{{end}}{{range .Links}}<p style="margin:0 0 4px"><a class="ak-link" href="{{.URL}}" style="color:#9e2d21;text-decoration:underline">{{.Label}}</a></p>
{{end}}</td></tr>
</table>
{{msoClose}}
</td></tr>
</table>
</body>
</html>
`))

// RenderHTML renders p. logoSrc is what the logo's src becomes ("" for no
// logo): "cid:…" in a mail, a data: URL in Beheer's preview.
func RenderHTML(p *Page, logoSrc string) (string, error) {
	var b bytes.Buffer
	labels, ok := byLanguage[p.Lang]
	if !ok {
		labels = byLanguage["nl"]
	}
	if err := pageTmpl.Execute(&b, pageData{Page: p, Copy: labels, LogoSrc: template.URL(logoSrc)}); err != nil {
		return "", err
	}
	return b.String(), nil
}
