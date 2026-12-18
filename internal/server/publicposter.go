package server

import "html/template"

// All artwork is CSS or a logo explicitly published by the band. Even the
// share preview uses only the public view. Native audio needs no script.
var publicTmpl = template.Must(template.New("p").Parse(`<!DOCTYPE html>
<html lang="nl"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>{{.Name}} · Akkoord</title>
{{if not .Indexable}}<meta name="robots" content="noindex, nofollow">{{end}}
<meta name="description" content="{{.Desc}}">
<meta property="og:type" content="website">
<meta property="og:site_name" content="Akkoord">
<meta property="og:locale" content="nl_NL">
<meta property="og:title" content="{{.Name}}">
<meta property="og:description" content="{{.Desc}}">
<meta property="og:url" content="{{.URL}}">
<meta property="og:image" content="{{.Image}}">
<meta property="og:image:alt" content="{{if .Logo}}Logo van {{.Name}}{{else}}Akkoord{{end}}">
<meta name="twitter:card" content="summary">
<meta name="referrer" content="no-referrer">
<link rel="icon" href="/brand/favicon.svg" type="image/svg+xml">
{{if .Gigs}}<link rel="alternate" type="text/calendar" title="Optredens" href="/p/{{.Slug}}/agenda.ics">{{end}}
{{if .Releases}}<link rel="alternate" type="application/rss+xml" title="{{.Name}}" href="/p/{{.Slug}}/feed.rss">{{end}}
<style>
:root{--ink:#172523;--cream:#fff8e9;--orange:#ff744e;--mint:#b6dfc8;--line:#d6d3c4;--gutter:clamp(20px,5vw,68px)}
*{box-sizing:border-box}
body{margin:0;background:var(--cream);color:var(--ink);font:16px/1.5 system-ui,-apple-system,"Segoe UI",sans-serif;overflow-wrap:anywhere}
h1,h2,p,ul{margin:0}ul{list-style:none;padding:0}
a{color:inherit;text-underline-offset:.25em;text-decoration-thickness:1px}
a:hover{text-decoration-thickness:2px}
:focus-visible{outline:3px solid currentColor;outline-offset:4px}
.wrap{max-width:1230px;padding-inline:var(--gutter);margin:auto}
.poster{background:#152c29;color:var(--cream);overflow:hidden}
.hero{display:grid;grid-template-columns:1.55fr 1fr;gap:6%;align-items:center;padding-block:clamp(44px,6.6vw,92px)}
.copy{min-width:0;position:relative;z-index:1}
.kicker,.stamp{font-size:12px;line-height:1.45;font-weight:760;text-transform:uppercase;letter-spacing:.13em}
.kicker{text-transform:none;display:flex;align-items:center;gap:10px;color:var(--mint)}
.kicker:before{content:"";width:32px;height:3px;background:var(--orange);flex:none}
h1{font-size:clamp(42px,6.5vw,84px);font-weight:900;line-height:1.03;letter-spacing:-.06em;margin-block:16px;text-wrap:balance}
.bio{max-width:50ch;white-space:pre-line;font-size:clamp(16px,1.5vw,20px);color:#e1e9e0}
.actions,.links,.foot{display:flex;align-items:center;gap:10px;flex-wrap:wrap}
.actions{margin-top:27px}
.btn,.links a{display:inline-flex;justify-content:center;align-items:center;gap:9px;min-height:44px;font-weight:680}
.btn{padding:10px 19px;border-radius:30px;text-decoration:none;border:1px solid #79928a}
.btn:first-child{background:var(--orange);border-color:transparent;color:#151c19}
.btn:hover,.btn:focus-visible{background:var(--cream);color:var(--ink)}
.btn:focus-visible{outline-color:var(--mint)}
svg{width:19px;height:19px;fill:none;stroke:currentColor;stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round;flex:none}
.art{position:relative;isolation:isolate;width:100%;aspect-ratio:1.25;transform:rotate(6deg);align-self:center}
.sleeve,.vinyl{position:absolute;height:100%;aspect-ratio:1;display:grid;place-items:center;box-shadow:0 12px 25px #0005}
.vinyl{right:0;border-radius:50%;background:repeating-radial-gradient(circle,#fff1 0 1px,transparent 1px 4px),conic-gradient(#101411,#373c38 14%,#101411 24%,#101411 50%,#373c38 64%,#101411 74%,#101411);border:4px solid #111}
.sleeve{background:linear-gradient(125deg,#ffc071 25%,var(--orange) 25% 63%,#ec5539 63% 74%,#1d5149 74% 84%,var(--mint) 84%);border:1px solid #fffa;overflow:hidden}
.sleeve:before{content:"";position:absolute;width:135%;aspect-ratio:1;left:-51%;top:6%;border-radius:50%;background:repeating-radial-gradient(circle,transparent 0 3%,#fff8e99e 3.2% 3.6%);mask:radial-gradient(black 66%,transparent 66.3%)}
.label{width:59%;aspect-ratio:1;position:relative;display:grid;place-items:center;border-radius:50%;color:var(--cream);background:var(--ink);font-size:clamp(32px,5.5vw,74px);font-weight:900;letter-spacing:-.055em;line-height:1}
.sleeve img{position:relative;width:76%;height:auto;max-height:90%;object-fit:contain;filter:drop-shadow(0 3px 9px #0003)}
.links{column-gap:24px;padding-block:11px;border-bottom:1px solid var(--line)}
.links a{text-decoration:none;min-height:40px}
.links svg{width:15px;height:15px}
.links a:hover{text-decoration:underline}
.program{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,395px),1fr));gap:clamp(32px,5vw,68px);align-items:start}
section{min-width:0;scroll-margin-top:16px}
.program>section{margin-top:clamp(28px,4vw,48px)}
h2{font-size:clamp(24px,2.4vw,32px);letter-spacing:-.045em;line-height:1.18}
.live h2,.players h2,.names h2{margin-bottom:20px}
.show{border-top:1px solid var(--line);padding-block:18px;display:grid;gap:4px}
.show:first-child{border-top:3px solid var(--ink)}
.show b{font-size:20px;letter-spacing:-.03em}
.show span,.muted{color:#4d5e59}
.calendar{display:inline-flex;gap:9px;align-items:center;font-weight:650;min-height:44px}
.recording{padding:16px 0;border-top:1px solid var(--line)}
.recording:first-child{padding:20px;background:#1a3834;color:var(--cream);border-radius:16px;color-scheme:dark;margin-bottom:12px;border:0}
.recording:first-child .stamp{color:var(--mint)}
.track{display:flex;align-items:baseline;gap:6px 16px;flex-wrap:wrap;justify-content:space-between;margin-bottom:12px}
.track b{font-size:20px;letter-spacing:-.03em}
audio{display:block;width:100%;min-width:0;height:44px}
.names{margin-top:42px}
.names ul{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(100%,224px),1fr));gap:20px}
.names li{display:grid;gap:3px;border-top:1px solid var(--line);padding-top:12px}
.rels{display:grid;gap:10px}.rel{display:flex;gap:14px;align-items:center;border-top:1px solid var(--line);padding-top:10px}
.rel img,.rel .ini{width:64px;height:64px;border-radius:10px;object-fit:cover;flex:none;display:grid;place-items:center;background:var(--ink);color:var(--cream);font-weight:900}
.rel a{font-weight:700;font-size:18px}.rel span{display:block;color:#4d5e59;font-size:14px}
.fans{display:flex;align-items:center;gap:22px;background:#d9ebd9;padding:clamp(22px,3vw,34px);border-radius:16px;margin-block:44px 20px}
.fans svg{height:42px;width:42px}.fans h2{font-size:22px;margin-bottom:5px}
.fanact{margin:14px 0 0}.fanbtn{background:var(--ink);color:var(--cream);border-color:var(--ink)}
.foot{justify-content:space-between;padding-block:12px 34px;font-size:14px;gap:10px 20px}
.foot a{display:inline-flex;align-items:center;min-height:44px}
.brand{font-weight:750;display:flex;align-items:center;gap:8px;margin-right:auto}
.brand img{width:34px;height:34px}
@media(max-width:900px){.hero{grid-template-columns:1.7fr 1fr}.program{gap:0;grid-template-columns:minmax(0,1fr)}}
@media(max-width:670px){
 .hero{display:flex;flex-direction:column-reverse;align-items:stretch;gap:29px;padding-block:32px}
 .art{width:min(54vw,215px);margin-inline:auto}
 .label{font-size:36px}
 h1{font-size:clamp(36px,10.5vw,60px);margin-block:10px 14px}
 .actions{margin-top:20px}.btn{padding-inline:15px;font-size:15px}
 .links{column-gap:18px;row-gap:2px}
 .fans{display:block;margin-block:32px 16px}.fans svg{width:28px;height:28px;margin-bottom:8px}
 .foot{font-size:13px;column-gap:12px}
}
</style></head>
<body>
<header class="poster"><div class="wrap hero">
<div class="copy">
{{if or .Region .Genres}}<p class="kicker">{{.Region}}{{if and .Region .Genres}} · {{end}}{{range $i, $g := .Genres}}{{if $i}}, {{end}}{{$g}}{{end}}</p>{{end}}
<h1>{{.Name}}</h1>
{{if .Bio}}<p class="bio" id="bio">{{.Bio}}</p>{{end}}
{{if or .Takes .Gigs .Boekbaar}}<nav class="actions" aria-label="Op deze pagina">
{{if .Takes}}<a class="btn" href="#takes"><svg aria-hidden="true" viewBox="0 0 24 24"><path d="M6 4v16l13-8z"/></svg>Luisteren</a>{{end}}
{{if .Gigs}}<a class="btn" href="#gigs"><svg aria-hidden="true" viewBox="0 0 24 24"><rect x="3" y="5" width="18" height="16" rx="3"/><path d="M7 3v4m10-4v4M3 10h18"/></svg>Optredens</a>{{end}}
{{if .Boekbaar}}<a class="btn" id="avond" href="/avond?via={{.Name}}" title="Een bemiddelaar belt je en vraagt deze band en andere bands die passen"><svg aria-hidden="true" viewBox="0 0 24 24"><path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/></svg>Avond aanvragen</a>{{end}}
</nav>{{end}}</div>
<div class="art" aria-hidden="true"><div class="vinyl"></div><div class="sleeve">{{if .Logo}}<img src="/p/{{.Slug}}/logo" alt="">{{else}}<span class="label">{{.Initials}}</span>{{end}}</div></div>
</div></header>
<main class="wrap">
{{if .Links}}<nav class="links" aria-label="Links">{{range .Links}}<a href="{{index . 1}}" rel="noopener noreferrer nofollow" target="_blank">{{index . 0}}<svg aria-hidden="true" viewBox="0 0 24 24"><path d="M5 19 19 5M6 5h13v13"/></svg></a>{{end}}</nav>{{end}}
{{if .Releases}}<section id="uitgaven" class="releases program-full" style="margin-top:clamp(28px,4vw,48px)"><h2 style="margin-bottom:16px">Uitgaven</h2><ul class="rels">{{range .Releases}}<li class="rel">
{{if .Cover}}<img src="{{.Cover}}" alt="" width="64" height="64">{{else}}<span class="ini" aria-hidden="true">{{$.Initials}}</span>{{end}}
<div><a href="{{.Href}}">{{.Title}}</a><span>{{.Date}}</span></div></li>{{end}}</ul>
<a class="calendar" id="feedLink" href="/p/{{.Slug}}/feed.rss"><svg aria-hidden="true" viewBox="0 0 24 24"><path d="M5 19h.01M5 12a7 7 0 0 1 7 7M5 5a14 14 0 0 1 14 14"/></svg>Volgen in je podcast-app of RSS-lezer</a></section>{{end}}
{{if or .Gigs .Takes}}<div class="program">
{{if .Takes}}<section id="takes" class="players"><h2>Opnames</h2><ul>{{range .Takes}}<li class="recording">
<div class="track"><b>{{.Name}}</b><span class="stamp">{{.Date}}</span></div>
<audio controls preload="none" aria-label="Luister naar {{.Name}}" src="{{.Src}}"></audio></li>{{end}}</ul></section>{{end}}
{{if .Gigs}}<section id="gigs" class="live"><h2>Optredens</h2><ul>{{range .Gigs}}<li class="show">
<b>{{if .Place}}{{.Place}}{{else}}{{.Date}}{{end}}</b>
<span>{{if .Place}}{{.Date}} · {{end}}{{.Time}}</span></li>{{end}}</ul>
<a class="calendar" href="/p/{{.Slug}}/agenda.ics"><svg aria-hidden="true" viewBox="0 0 24 24"><path d="M12 3v12m-5-5 5 5 5-5M4 16v5h16v-5"/></svg>In je agenda zetten (.ics)</a></section>{{end}}
</div>{{end}}
{{if .Names}}<section class="names" id="names"><h2>Wie spelen er</h2><ul>{{range .Names}}<li><b>{{.Name}}</b>{{if .Roles}}<span class="muted">{{range $i, $r := .Roles}}{{if $i}}, {{end}}{{$r}}{{end}}</span>{{end}}</li>{{end}}</ul></section>{{end}}
<section class="fans" id="aanhang"><svg aria-hidden="true" viewBox="0 0 40 40"><path d="M20 33 5 18C-3 7 12-1 20 10 28-1 43 7 35 18Z"/><path d="M8 19h7l3-6 4 12 3-6h7"/></svg>
<div><h2>Dichter bij de band</h2><p>Als Aanhang praat je mee, volg je optredens en hoor je opnames die de band met je deelt. Vraag het hier: een lid van de band keurt je aanvraag goed.</p>
<p class="fanact"><a class="btn fanbtn" id="fanJoin" href="/aanhang/{{.Slug}}">Aanhang worden</a></p></div></section>
</main>
<footer class="wrap foot"><span class="brand"><img src="/brand/akkoord-logo.svg" alt="">Akkoord</span>
{{if .Agenda}}<a href="/uitagenda">Uitagenda</a>{{end}}<a href="/melden?u=/p/{{.Slug}}" id="melden" rel="nofollow">Melden</a><a href="/privacy">Privacy</a><a href="/" id="login">Muzikant? Log in</a></footer>
</body></html>
`))
