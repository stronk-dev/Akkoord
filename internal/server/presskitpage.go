package server

import "strings"

// kitPlotCSS: the stage plot's own rules (gig.go plotCSS) without its page
// rules (body, the heading, the footer).
var kitPlotCSS = func() string {
	var keep []string
	for _, l := range strings.Split(plotCSS, "\n") {
		if strings.HasPrefix(l, "body{") || strings.HasPrefix(l, "h1{") || strings.HasPrefix(l, "@media print") {
			continue
		}
		keep = append(keep, strings.ReplaceAll(l, ".foot{color:#6b645c;font-size:12px;margin-top:18px}", ""))
	}
	return strings.Join(keep, "\n")
}()

// The press kit's page: one column on a phone, photo beside the name on a
// wide screen; a print stylesheet that drops players and navigation, writes
// links out and keeps blocks whole. No script, no external resource.
var pressKitTmpl = newPubTemplate("perskit", `<!DOCTYPE html>
<html lang="{{lang}}"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>{{t "pub.kit.title" "name" .Name}}</title>
{{if not .Indexable}}<meta name="robots" content="noindex, nofollow">{{end}}
<meta name="description" content="{{.Desc}}">
<meta property="og:type" content="website">
<meta property="og:site_name" content="Akkoord">
<meta property="og:locale" content="{{locale}}">
<meta property="og:title" content="{{t "pub.kit.title" "name" .Name}}">
<meta property="og:description" content="{{.Desc}}">
<meta property="og:url" content="{{.URL}}">
<meta property="og:image" content="{{.Image}}">
<meta property="og:image:type" content="image/jpeg"><meta property="og:image:width" content="1200"><meta property="og:image:height" content="630">
<meta property="og:image:alt" content="{{.Name}}">
<meta name="twitter:card" content="summary_large_image">
<meta name="referrer" content="no-referrer">
<link rel="icon" href="/brand/favicon.svg" type="image/svg+xml">
<style>
:root{--ink:#172523;--cream:#fff8e9;--orange:#ff744e;--mint:#b6dfc8;--line:#d6d3c4;--muted:#4d5e59;--gutter:clamp(20px,5vw,68px);color-scheme:light}
*{box-sizing:border-box}
body{margin:0;background:var(--cream);color:var(--ink);font:16px/1.5 system-ui,-apple-system,"Segoe UI",sans-serif;overflow-wrap:anywhere}
h1,h2,h3,p,ul,figure{margin:0}ul{list-style:none;padding:0}
a{color:inherit;text-underline-offset:.25em;text-decoration-thickness:1px}
:focus-visible{outline:3px solid currentColor;outline-offset:4px}
.wrap{max-width:1100px;padding-inline:var(--gutter);margin:auto}
.top{background:#152c29;color:var(--cream)}
.head{display:grid;grid-template-columns:minmax(0,1.3fr) minmax(0,1fr);gap:clamp(24px,5vw,56px);align-items:center;padding-block:clamp(32px,5vw,64px)}
.head.solo{grid-template-columns:minmax(0,1fr)}
.kicker{font-size:12px;font-weight:760;letter-spacing:.13em;text-transform:uppercase;color:var(--mint);display:flex;align-items:center;gap:10px}
.kicker:before{content:"";width:32px;height:3px;background:var(--orange);flex:none}
h1{font-size:clamp(38px,6vw,72px);font-weight:900;line-height:1.03;letter-spacing:-.05em;margin-block:14px 10px;text-wrap:balance}
.facts{color:#e1e9e0;font-size:clamp(16px,1.6vw,19px)}
.bio{white-space:pre-line;font-size:clamp(16px,1.5vw,19px);color:#e1e9e0;margin-top:16px;max-width:56ch}
.hero{position:relative;margin:0}
.hero img{display:block;width:100%;aspect-ratio:4/3;object-fit:cover;border-radius:16px;border:5px solid var(--cream);box-shadow:0 14px 30px #0006}
.hero .lg{position:absolute;left:-14px;bottom:-14px;width:30%;max-width:110px;aspect-ratio:1;object-fit:contain;background:var(--cream);border-radius:14px;border:3px solid var(--cream);box-shadow:0 6px 14px #0005}
.logoonly{width:min(220px,50vw);aspect-ratio:1;object-fit:contain;background:var(--cream);border-radius:18px;justify-self:center}
main{padding-block:clamp(24px,4vw,44px) 20px}
.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,420px),1fr));gap:clamp(24px,4vw,48px);align-items:start}
section{min-width:0;break-inside:avoid}
section+section,.grid+section,section+.grid{margin-top:clamp(28px,4vw,44px)}
.grid>section{margin-top:0}
h2{font-size:clamp(22px,2.2vw,28px);letter-spacing:-.04em;line-height:1.2;margin-bottom:14px}
.muted{color:var(--muted)}
.btn{display:inline-flex;align-items:center;gap:9px;min-height:44px;padding:10px 18px;border-radius:30px;border:1px solid var(--ink);text-decoration:none;font-weight:680}
.btn.pri{background:var(--orange);border-color:transparent;color:#151c19}
.row{display:flex;flex-wrap:wrap;gap:10px;align-items:center}
.rels{display:grid;gap:10px}.rel{display:flex;gap:14px;align-items:center;border-top:1px solid var(--line);padding-top:10px}
.rel img,.rel .ini{width:64px;height:64px;border-radius:10px;object-fit:cover;flex:none;display:grid;place-items:center;background:var(--ink);color:var(--cream);font-weight:900}
.rel>div{flex:1;min-width:0}.rel a{font-weight:700;font-size:18px;display:inline-flex;align-items:center;min-height:44px}.rel span{display:block;color:var(--muted);font-size:14px}
audio{display:block;width:100%;height:44px;margin-top:4px}
.lives{display:grid;gap:8px}.lives a{display:flex;align-items:center;gap:10px;min-height:44px;font-weight:680}
.dl{display:flex;flex-wrap:wrap;gap:10px;margin-top:12px}
.nightlist{display:grid;gap:12px;grid-template-columns:repeat(auto-fill,minmax(160px,1fr));margin-top:14px}
.nightlist img{width:100%;aspect-ratio:4/3;object-fit:cover;border-radius:10px;display:block}
.nightlist a{display:grid;gap:4px;text-decoration:none;font-size:14px}
.contact p{white-space:pre-line;font-size:18px}
.dl{margin-bottom:clamp(28px,4vw,44px)}
.plotsec h2:not(#kitPlotH){font-size:18px;letter-spacing:-.02em;margin:22px 0 8px}
.plotsec .stage,.plotsec .front{max-width:760px}
.plotsec .stage{margin-top:6px}
.plotsec .note{margin-top:4px}
.clip{margin-bottom:clamp(28px,4vw,44px);max-width:640px}.clip p{display:flex;flex-wrap:wrap;gap:4px 12px;align-items:baseline}
.clip .watch{margin:6px 0 10px}.clip .watch a.btn{font-size:16px}.clip .btn svg{width:18px;height:18px;fill:none;stroke:currentColor;stroke-width:2;stroke-linecap:round;stroke-linejoin:round;flex:none}.clip p a,.clip p b{font-weight:700;font-size:18px}.clip p a{display:inline-flex;align-items:center;min-height:44px}
.empty{padding:20px;border:1px dashed var(--line);border-radius:14px}
.printurl{display:none}
.foot{display:flex;flex-wrap:wrap;align-items:center;gap:8px 20px;padding-block:12px 34px;font-size:14px;border-top:1px solid var(--line);margin-top:28px}
.foot a{display:inline-flex;align-items:center;min-height:44px}
.brand{font-weight:750;display:flex;align-items:center;gap:8px;margin-right:auto}.brand img{width:30px;height:30px}
svg.i{width:19px;height:19px;fill:none;stroke:currentColor;stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round;flex:none}
@media(max-width:700px){.head{grid-template-columns:minmax(0,1fr)}.hero{order:-1}.hero .lg{left:8px;bottom:-12px}}
`+kitPlotCSS+langCSS+`
@media print{
 :root{--gutter:0}
 body{background:#fff;font-size:11pt}
 .top{background:#fff;color:#000;border-bottom:2px solid #000}
 .kicker,.facts,.bio{color:#000}.kicker:before{background:#000}
 .head{padding-block:0 12pt;gap:16pt}
 h1{font-size:28pt;margin-block:6pt}
 .hero img{border:0;box-shadow:none;border-radius:4pt;max-height:7cm}
 .hero .lg{box-shadow:none}
 audio,.dl,.foot,.noprint,.langs{display:none!important}
 .printurl{display:block;margin-top:8pt;font-size:10pt}
 .rel a,.lives a,.contact a,.clip a{display:block;min-height:0;text-decoration:none}
 .clip{margin-bottom:16pt}
 .rel a:after,.lives a:after,.contact a:after,.clip a:after{content:attr(href);display:block;font-weight:400;font-size:9pt;color:#333;overflow-wrap:anywhere}
 .btn.pri{background:none;color:#000;font-weight:700}
 .grid{display:block}.grid>section+section{margin-top:16pt}
 section{page-break-inside:avoid}
 .kicker:before{display:none}
 .plotsec{page-break-inside:auto}
 .plotsec .stage,.plotsec .front{max-width:12cm}
 .plotsec table,.contact{page-break-inside:avoid}
 h2{page-break-after:avoid;break-after:avoid}
 .btn{border:0;padding:0;min-height:0}
}
</style></head>
<body>
<header class="top"><div class="wrap head{{if not (or .Photo .Logo)}} solo{{end}}">
<div>
<p class="kicker">{{t "pub.kit.link"}} · {{t "pub.kit.forVenues"}}</p>
<h1>{{.Name}}</h1>
{{if or .Region .Genres}}<p class="facts">{{.Region}}{{if and .Region .Genres}} · {{end}}{{range $i, $g := .Genres}}{{if $i}}, {{end}}{{$g}}{{end}}</p>{{end}}
{{if .Bio}}<p class="bio" id="kitBio">{{.Bio}}</p>{{end}}
<p class="printurl">{{t "pub.kit.printedFrom" "url" .URL}}</p>
</div>
{{if .Photo}}<figure class="hero" id="kitPhotos"><img src="{{.Photo}}" alt="{{t "pub.p.photoOf" "name" .Name}}">{{if .Logo}}<img class="lg" src="{{.Logo}}" alt="{{t "pub.p.logoOf" "name" .Name}}">{{end}}</figure>
{{else if .Logo}}<img class="logoonly" id="kitPhotos" src="{{.Logo}}" alt="{{t "pub.p.logoOf" "name" .Name}}">{{end}}
</div></header>
<main class="wrap">
{{if .Empty}}<p class="empty muted" id="kitEmpty">{{t "pub.kit.empty"}}</p>{{end}}
{{with .Clip}}<section class="clip" id="kitClip" aria-labelledby="kitClipH"><h2 id="kitClipH">{{t "pub.kit.clip"}}</h2>
<p>{{if .Href}}<a href="{{.Href}}">{{.Title}}</a>{{else}}<b>{{.Title}}</b>{{end}}<span class="muted">{{.Span}}{{if .Date}} · {{.Date}}{{end}}</span></p>
{{if .Watch}}<p class="watch"><a class="btn" href="{{.Watch}}"><svg aria-hidden="true" viewBox="0 0 24 24"><path d="M6 4v16l13-8z"/></svg>{{t "pub.kit.clipWatch"}}</a></p>{{end}}
{{if .Src}}<audio controls preload="none" src="{{.Src}}" aria-label="{{t "pub.listenTo" "name" .Title}}"></audio>{{end}}</section>{{end}}
{{if or .Photo .Logo}}<p class="dl noprint" id="kitDownloads">{{if .Photo}}<a class="btn" href="{{.Photo}}" download>{{t "pub.kit.photoDownload"}}</a>{{end}}{{if .Logo}}<a class="btn" href="{{.Logo}}" download>{{t "pub.kit.logoDownload"}}</a>{{end}}</p>{{end}}
{{if or .Releases .Replays}}<div class="grid">
{{if .Releases}}<section id="kitTracks" aria-labelledby="kitTracksH"><h2 id="kitTracksH">{{t "pub.kit.tracks"}}</h2><ul class="rels">{{range .Releases}}<li class="rel">
{{if .Cover}}<img src="{{.Cover}}" alt="" width="64" height="64">{{else}}<span class="ini" aria-hidden="true">{{$.Initials}}</span>{{end}}
<div><a href="{{.Href}}">{{.Title}}</a><span>{{.Date}}</span>{{if .Audio}}<audio controls preload="none" src="{{.Audio}}" aria-label="{{t "pub.listenTo" "name" .Title}}"></audio>{{end}}</div></li>{{end}}</ul></section>{{end}}
{{if .Replays}}<section id="kitLive" aria-labelledby="kitLiveH"><h2 id="kitLiveH">{{t "pub.kit.live"}}</h2><ul class="lives">{{range .Replays}}<li><a href="{{$.Base}}{{.Href}}"><svg class="i" aria-hidden="true" viewBox="0 0 24 24"><path d="M6 4v16l13-8z"/></svg>{{t "pub.p.replay"}}{{if .Date}} · {{.Date}}{{else if .Title}} · {{.Title}}{{end}}</a></li>{{end}}</ul></section>{{end}}
</div>{{end}}
{{if .Nights}}<section id="kitNights" aria-labelledby="kitNightsH"><h2 id="kitNightsH">{{t "pub.p.nightPhotos"}}</h2>
<ul class="nightlist">{{range .Nights}}<li><a href="{{.Href}}"><img src="{{.Cover}}" alt="" loading="lazy"><span>{{.Date}}</span></a></li>{{end}}</ul></section>{{end}}
{{if .Plot}}<section class="plotsec" id="kitPlot" aria-labelledby="kitPlotH"><h2 id="kitPlotH">{{t "pub.g.plot"}}</h2><p class="muted">{{t "pub.kit.rolesOnly"}}</p>{{.Plot}}</section>{{end}}
{{if or .Contact .Ask}}<section class="contact" id="kitContact" aria-labelledby="kitContactH"><h2 id="kitContactH">{{t "pub.kit.contact"}}</h2>
{{if .Contact}}<p id="kitContactText">{{.Contact}}</p>{{if .ContactDate}}<p class="muted">{{t "pub.kit.contactUpdated" "date" .ContactDate}}</p>{{end}}{{end}}
{{if .Ask}}<p class="row" style="margin-top:12px"><a class="btn pri" id="kitAsk" href="{{.PageURL}}#vraag">{{t "pub.p.ask"}}</a></p>{{end}}</section>{{end}}
<p class="muted noprint" style="margin-top:28px">{{t "pub.kit.print"}}</p>
</main>
<footer class="wrap foot"><span class="brand"><img src="/brand/akkoord-logo.svg" alt="">Akkoord</span>
<a href="/p/{{.Slug}}" id="kitPage">{{t "pub.kit.fullPage"}}</a><a href="/melden?u=/p/{{.Slug}}/perskit" rel="nofollow">{{t "pub.report"}}</a><a href="/privacy">{{t "pub.privacy"}}</a>{{template "langs" .Langs}}</footer>
</body></html>`)
