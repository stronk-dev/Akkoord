package server

// All artwork is CSS or a logo explicitly published by the band. Even the
// share preview uses only the public view. Native audio needs no script.
var publicTmpl = newPubTemplate("p", `<!DOCTYPE html>
<html lang="{{lang}}"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>{{.Name}} · Akkoord</title>
{{if not .Indexable}}<meta name="robots" content="noindex, nofollow">{{end}}
<meta name="description" content="{{.Desc}}">
<meta property="og:type" content="website">
<meta property="og:site_name" content="Akkoord">
<meta property="og:locale" content="{{locale}}">
<meta property="og:title" content="{{.Name}}">
<meta property="og:description" content="{{.Desc}}">
<meta property="og:url" content="{{.URL}}">
<meta property="og:image" content="{{.Image}}">
<meta property="og:image:type" content="image/jpeg"><meta property="og:image:width" content="1200"><meta property="og:image:height" content="630">
<meta property="og:image:alt" content="{{if .Photo}}{{t "pub.p.photoOf" "name" .Name}}{{else if .Logo}}{{t "pub.p.logoOf" "name" .Name}}{{else}}Akkoord{{end}}">
<meta name="twitter:card" content="summary_large_image">
<meta name="referrer" content="no-referrer">
<link rel="icon" href="/brand/favicon.svg" type="image/svg+xml">
{{if .Gigs}}<link rel="alternate" type="text/calendar" title="{{t "pub.p.gigs"}}" href="/p/{{.Slug}}/agenda.ics">{{end}}
{{if or .Releases .Posts}}<link rel="alternate" type="application/rss+xml" title="{{.Name}}" href="/p/{{.Slug}}/feed.rss">{{end}}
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
.clip{margin-top:22px;max-width:52ch}.clip p{display:flex;flex-wrap:wrap;gap:4px 10px;align-items:baseline;font-size:15px;color:#e1e9e0;margin:0 0 6px}.clip p b{color:var(--cream)}
.cliplabel{font-size:12px;font-weight:760;letter-spacing:.13em;text-transform:uppercase;color:var(--mint)}
.clip audio{display:block;width:100%;height:44px}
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
.art.withphoto{transform:none;aspect-ratio:4/3}
.groupphoto{position:absolute;inset:0;margin:0;border-radius:18px;overflow:hidden;box-shadow:0 14px 30px #0006;transform:rotate(-2deg);border:6px solid var(--cream);background:var(--cream)}
.groupphoto img{display:block;width:100%;height:100%;object-fit:cover}
.art.withphoto .sleeve{height:38%;left:-6%;bottom:-8%;transform:rotate(6deg);z-index:1}
.art.withphoto .label{font-size:clamp(18px,2.4vw,30px)}
.ask{margin-top:42px;max-width:720px}
.ask h2{margin-bottom:8px}.ask>p{margin-bottom:16px}
.askf{display:grid;gap:14px}
.askf label{display:grid;gap:4px;font-weight:680}
.askf small{font-weight:400;color:#4d5e59;font-size:14px}
.askf input,.askf textarea{font:inherit;font-weight:400;min-height:44px;padding:10px 12px;border:1px solid #b9b6a6;border-radius:12px;background:#fffdf6;color:var(--ink);width:100%}
.askf textarea{min-height:112px;resize:vertical}
.askf input:focus-visible,.askf textarea:focus-visible{outline:3px solid var(--orange);outline-offset:1px}
.askpair{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,240px),1fr));gap:14px}
.hp{position:absolute;left:-10000px;width:1px;height:1px;overflow:hidden}
.askbtn{justify-self:start;background:var(--orange);border-color:transparent;color:#151c19;cursor:pointer;font:inherit;font-weight:680}
.askmsg{padding:12px 16px;border-radius:12px;margin-bottom:14px;font-weight:650}
.askmsg.err{background:#fde2d8}.askmsg.ok{background:#d9ebd9}
.chips{display:flex;flex-wrap:wrap;gap:8px;margin:-2px 0 18px}
.chips li{border:1px solid #79928a;border-radius:20px;padding:3px 12px;font-size:14px;font-weight:650;color:#e1e9e0}
.faces{display:inline-flex;margin-top:22px;text-decoration:none;padding-left:8px}
.faces img,.faces span{width:40px;height:40px;border-radius:50%;margin-left:-8px;border:2px solid #152c29;object-fit:cover;display:grid;place-items:center;font-size:14px;font-weight:800;color:#fff;background:hsl(var(--h) 52% 40%)}
.links{gap:10px;padding-block:14px;border-bottom:1px solid var(--line)}
.links a{text-decoration:none;min-height:44px;padding:0 16px 0 12px;border:1px solid var(--line);border-radius:24px;background:#fffdf6}
.links a:hover,.links a:focus-visible{border-color:var(--ink)}
.links svg{width:20px;height:20px}
.program{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,395px),1fr));gap:clamp(32px,5vw,68px);align-items:start}
section{min-width:0;scroll-margin-top:16px}
.program>section{margin-top:clamp(28px,4vw,48px)}
h2{font-size:clamp(24px,2.4vw,32px);letter-spacing:-.045em;line-height:1.18}
.live h2,.players h2,.names h2{margin-bottom:20px}
.timeline{list-style:none;padding:0;margin:0;position:relative}
.timeline:before{content:"";position:absolute;left:31px;top:12px;bottom:12px;border-left:2px dashed var(--line)}
.show{position:relative;display:grid;grid-template-columns:64px 1fr;gap:16px;align-items:start;padding-block:10px}
.show>div{display:grid;gap:2px;min-width:0}
.when{display:grid;justify-items:center;width:64px;padding:6px 0;border-radius:12px;background:var(--ink);color:var(--cream);line-height:1.1;position:relative}
.show:first-child .when{background:var(--orange);color:#151c19}
.when b{font-size:24px;letter-spacing:-.04em}.when small{font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:.08em}
.show>div b{font-size:20px;letter-spacing:-.03em}
.show span,.muted{color:#4d5e59}
.calendar{display:inline-flex;gap:9px;align-items:center;font-weight:650;min-height:44px}
.gigacts{display:flex;flex-wrap:wrap;gap:4px 8px;margin:4px 0 0}
.gigacts a{display:inline-flex;gap:6px;align-items:center;min-height:44px;padding:0 14px 0 10px;border:1px solid var(--line);border-radius:22px;background:#fffdf6;font-weight:650;font-size:15px;text-decoration:none}
.gigacts a:hover,.gigacts a:focus-visible{border-color:var(--ink)}
.gigacts svg{width:18px;height:18px;fill:none;stroke:currentColor;stroke-width:2;stroke-linecap:round;stroke-linejoin:round}
.show>div b a{text-decoration:underline;text-decoration-thickness:1px}
.recording{padding:16px 0;border-top:1px solid var(--line)}
.recording:first-child{padding:20px;background:#1a3834;color:var(--cream);border-radius:16px;color-scheme:dark;margin-bottom:12px;border:0}
.recording:first-child .stamp{color:var(--mint)}
.track{display:flex;align-items:baseline;gap:6px 16px;flex-wrap:wrap;justify-content:space-between;margin-bottom:12px}
.track b{font-size:20px;letter-spacing:-.03em}
audio{display:block;width:100%;min-width:0;height:44px}
.wave{display:block;width:100%;height:44px;margin-bottom:10px;fill:#4d5e59}
.recording:first-child .wave{fill:var(--mint)}
.names{margin-top:42px}
.names ul{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(100%,224px),1fr));gap:20px}
.names li{display:flex;gap:14px;align-items:center;border-top:1px solid var(--line);padding-top:12px}
.names li div{display:grid;gap:2px;min-width:0}
.face{width:64px;height:64px;border-radius:50%;object-fit:cover;flex:none;display:grid;place-items:center;font-size:22px;font-weight:850;color:#fff;background:hsl(var(--h) 52% 40%)}
.rels{display:grid;gap:10px}.rel{display:flex;gap:14px;align-items:center;border-top:1px solid var(--line);padding-top:10px}
.rel img,.rel .ini{width:64px;height:64px;border-radius:10px;object-fit:cover;flex:none;display:grid;place-items:center;background:var(--ink);color:var(--cream);font-weight:900}
.rel>div{flex:1;min-width:0}.rel a{font-weight:700;font-size:18px}.rel span{display:block;color:#4d5e59;font-size:14px}
.psts{display:grid;gap:12px}.pst{border-top:1px solid var(--line);padding-top:10px;display:grid;gap:4px;max-width:70ch}
.pst p{white-space:pre-line}.pst .pmeta{color:#4d5e59;font-size:14px;font-weight:600}.pst a{font-weight:700;justify-self:start}
.fans{display:flex;align-items:center;gap:22px;background:#d9ebd9;padding:clamp(22px,3vw,34px);border-radius:16px;margin-block:44px 20px}
.fans svg{height:42px;width:42px}.fans h2{font-size:22px;margin-bottom:5px}
.fanact{margin:14px 0 0}.fanbtn{background:var(--ink);color:var(--cream);border-color:var(--ink)}
.foot{justify-content:space-between;padding-block:12px 34px;font-size:14px;gap:10px 20px}
.foot a{display:inline-flex;align-items:center;min-height:44px}@media(max-width:700px){.foot a{justify-content:center;min-width:44px}}
@media (pointer:coarse){.foot a{min-width:44px}} /* COH-12: the same targets for a finger at any width */
.brand{font-weight:750;display:flex;align-items:center;gap:8px;margin-right:auto}
.brand img{width:34px;height:34px}
.nightlist{display:grid;gap:18px;grid-template-columns:repeat(auto-fill,minmax(280px,1fr));margin-top:16px}
.night{display:grid;grid-template-columns:2fr 1fr;gap:6px}.night>div{grid-column:1/-1;display:flex;flex-direction:column}
.nightcover img{width:100%;aspect-ratio:4/3;object-fit:cover;border-radius:12px;display:block}
.nightthumbs{display:grid;gap:6px;grid-auto-rows:1fr}.nightthumbs img{width:100%;height:100%;object-fit:cover;border-radius:8px;display:block}
@media(max-width:900px){.hero{grid-template-columns:1.7fr 1fr}.program{gap:0;grid-template-columns:minmax(0,1fr)}}
@media(max-width:670px){
 .art.withphoto{width:100%;margin-inline:0}
 .art.withphoto .sleeve{height:34%;left:-2%}
 .hero{display:flex;flex-direction:column-reverse;align-items:stretch;gap:29px;padding-block:32px}
 .art{width:min(54vw,215px);margin-inline:auto}
 .label{font-size:36px}
 h1{font-size:clamp(36px,10.5vw,60px);margin-block:10px 14px}
 .actions{margin-top:20px}.btn{padding-inline:15px;font-size:15px}
 .links{column-gap:18px;row-gap:2px}
 .fans{display:block;margin-block:32px 16px}.fans svg{width:28px;height:28px;margin-bottom:8px}
 .foot{font-size:13px;column-gap:12px}
 .rel a{display:inline-flex;align-items:center;min-height:44px}
}
@media (pointer:coarse){.rel a{display:inline-flex;align-items:center;min-height:44px}} /* COH-12: the same targets for a finger at any width */
`+langCSS+`</style></head>
<body>
<header class="poster"><div class="wrap hero">
<div class="copy">
{{if .Region}}<p class="kicker">{{.Region}}</p>{{end}}
<h1>{{.Name}}</h1>
{{if .Genres}}<ul class="chips" aria-label="{{t "pub.p.genres"}}">{{range .Genres}}<li>{{.}}</li>{{end}}</ul>{{end}}
{{if .Bio}}<p class="bio" id="bio">{{.Bio}}</p>{{end}}
{{with .Clip}}<div class="clip" id="pubClip"><p><span class="cliplabel">{{t "pub.kit.clip"}}</span><b>{{.Title}}</b><span>{{.Span}}</span></p>{{if .Watch}}<a class="btn clipwatch" href="{{.Watch}}"><svg aria-hidden="true" viewBox="0 0 24 24"><path d="M6 4v16l13-8z"/></svg>{{t "pub.kit.clipWatch"}}</a>{{end}}{{if .Src}}<audio controls preload="none" src="{{.Src}}" aria-label="{{t "pub.listenTo" "name" .Title}}"></audio>{{end}}</div>{{end}}
{{if or .Streams .Takes .Gigs .Boekbaar .Ask .Follow}}<nav class="actions" aria-label="{{t "pub.onThisPage"}}">
{{range .Streams}}<a class="btn" href="{{.Href}}">{{if .Upcoming}}{{t "pub.p.streamUpcoming"}}{{else}}{{t "pub.p.watchLive"}}{{end}}</a>{{end}}
{{if .Takes}}<a class="btn" href="#takes"><svg aria-hidden="true" viewBox="0 0 24 24"><path d="M6 4v16l13-8z"/></svg>{{t "pub.listen"}}</a>{{end}}
{{if .Gigs}}<a class="btn" href="#gigs"><svg aria-hidden="true" viewBox="0 0 24 24"><rect x="3" y="5" width="18" height="16" rx="3"/><path d="M7 3v4m10-4v4M3 10h18"/></svg>{{t "pub.p.gigs"}}</a>{{end}}
{{if .Boekbaar}}<a class="btn" id="avond" href="/avond?via={{.Name}}&amp;band={{.Name}}" title="{{t "pub.p.askEveningTip"}}"><svg aria-hidden="true" viewBox="0 0 24 24"><path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/></svg>{{t "pub.p.askEvening"}}</a>{{end}}
{{with .Follow}}<a class="btn" id="volgJump" href="#volgen"><svg aria-hidden="true" viewBox="0 0 24 24"><path d="M20 21a8 8 0 0 0-16 0"/><circle cx="12" cy="8" r="4"/><path d="M19 8v6m-3-3h6"/></svg>{{.L.jump}}</a>{{end}}
{{if .Ask}}<a class="btn" id="askJump" href="#vraag"><svg aria-hidden="true" viewBox="0 0 24 24"><path d="M4 5h16v11H9l-5 4Z"/></svg>{{t "pub.p.ask"}}</a>{{end}}
</nav>{{end}}
{{if .Names}}<a class="faces" href="#names" aria-label="{{t "pub.p.who"}}">{{range .Names}}{{if .Photo}}<img src="{{.Photo}}" alt="" width="40" height="40">{{else}}<span style="--h:{{.Hue}}">{{.Initials}}</span>{{end}}{{end}}</a>{{end}}</div>
{{if .Photo}}<div class="art withphoto"><figure class="groupphoto"><img id="bandPhoto" src="{{.Photo}}" alt="{{t "pub.p.photoOf" "name" .Name}}"></figure><div class="sleeve" aria-hidden="true">{{if .Logo}}<img src="/p/{{.Slug}}/logo" alt="">{{else}}<span class="label">{{.Initials}}</span>{{end}}</div></div>
{{else}}<div class="art" aria-hidden="true"><div class="vinyl"></div><div class="sleeve">{{if .Logo}}<img src="/p/{{.Slug}}/logo" alt="">{{else}}<span class="label">{{.Initials}}</span>{{end}}</div></div>{{end}}
</div></header>
<main class="wrap">
{{if or .Links .Kit}}<nav class="links" aria-label="{{t "pub.p.links"}}">{{range .Links}}<a href="{{.Href}}" rel="noopener noreferrer nofollow" target="_blank" data-kind="{{.Kind}}">{{template "linkicon" .Kind}}<span>{{.Label}}</span></a>{{end}}{{if .Kit}}<a href="/p/{{.Slug}}/perskit" id="kitLink" data-kind="kit">{{template "linkicon" "kit"}}<span>{{t "pub.kit.link"}}</span></a>{{end}}</nav>{{end}}
{{if .Replays}}<section class="program-full" style="margin-top:clamp(28px,4vw,48px)"><h2>{{t "pub.p.earlierLive"}}</h2>
<div class="actions">{{range .Replays}}<a class="btn" href="{{.Href}}">{{t "pub.p.replay"}}{{if .Date}} · {{.Date}}{{else if .Title}} · {{.Title}}{{end}}</a>{{end}}</div></section>{{end}}
{{if .Upcoming}}<section id="binnenkort" class="releases program-full" style="margin-top:clamp(28px,4vw,48px)"><h2 style="margin-bottom:16px">{{t "pub.p.soon"}}</h2><ul class="rels">{{range .Upcoming}}<li class="rel">
{{if .Cover}}<img src="{{.Cover}}" alt="" width="64" height="64">{{else}}<span class="ini" aria-hidden="true">{{$.Initials}}</span>{{end}}
<div><strong>{{.Title}}</strong><span>{{.Date}}</span><a href="{{.Href}}">{{t "pub.p.remind"}}</a></div></li>{{end}}</ul></section>{{end}}
{{if .Releases}}<section id="uitgaven" class="releases program-full" style="margin-top:clamp(28px,4vw,48px)"><h2 style="margin-bottom:16px">{{t "pub.listen"}}</h2><ul class="rels">{{range .Releases}}<li class="rel">
{{if .Cover}}<img src="{{.Cover}}" alt="" width="64" height="64">{{else}}<span class="ini" aria-hidden="true">{{$.Initials}}</span>{{end}}
<div><a href="{{.Href}}">{{.Title}}</a><span>{{.Date}}</span>{{if .Audio}}<audio controls preload="none" style="width:100%;height:44px" src="{{.Audio}}" aria-label="{{t "pub.listenTo" "name" .Title}}"></audio>{{end}}</div></li>{{end}}</ul>
<a class="calendar" id="feedLink" href="/p/{{.Slug}}/feed.rss"><svg aria-hidden="true" viewBox="0 0 24 24"><path d="M5 19h.01M5 12a7 7 0 0 1 7 7M5 5a14 14 0 0 1 14 14"/></svg>{{t "pub.p.followPodcast"}}</a></section>{{end}}
{{if .Posts}}<section id="berichten" class="posts program-full" style="margin-top:clamp(28px,4vw,48px)"><h2 style="margin-bottom:16px">{{t "pub.p.posts"}}</h2><ul class="psts">{{range .Posts}}<li class="pst">
<span class="pmeta">{{.Author}} · {{.Date}}</span><p>{{.Text}}</p><a href="{{.Href}}">{{t "pub.p.readPost"}}</a></li>{{end}}</ul>
{{if not $.Releases}}<a class="calendar" id="feedLink" href="/p/{{$.Slug}}/feed.rss"><svg aria-hidden="true" viewBox="0 0 24 24"><path d="M5 19h.01M5 12a7 7 0 0 1 7 7M5 5a14 14 0 0 1 14 14"/></svg>{{t "pub.p.followRSS"}}</a>{{end}}</section>{{end}}
{{if or .Gigs .Takes}}<div class="program">
{{if .Takes}}<section id="takes" class="players"><h2>{{t "pub.p.takes"}}</h2><ul>{{range .Takes}}<li class="recording">
<div class="track"><b>{{.Name}}</b><span class="stamp">{{.Date}}{{if .Length}} · {{.Length}}{{end}}</span></div>
{{if .Bars}}<svg class="wave" aria-hidden="true" viewBox="0 0 64 24" preserveAspectRatio="none">{{range .Bars}}<rect x="{{.X}}" y="{{.Y}}" width=".7" height="{{.H}}" rx=".35"/>{{end}}</svg>{{end}}
<audio controls preload="none" aria-label="{{t "pub.listenTo" "name" .Name}}" src="{{.Src}}"></audio></li>{{end}}</ul></section>{{end}}
{{if .Gigs}}<section id="gigs" class="live"><h2>{{t "pub.p.gigs"}}</h2><ol class="timeline">{{range .Gigs}}<li class="show">
<time class="when" aria-hidden="true"><small>{{.Weekday}}</small><b>{{.Day}}</b><small>{{.Month}}</small></time>
<div><b>{{if .Night}}<a href="{{.Night}}">{{if .Place}}{{.Place}}{{else}}{{t "pub.p.gig"}}{{end}}</a>{{else if .Place}}{{.Place}}{{else}}{{t "pub.p.gig"}}{{end}}</b>
<span>{{.Date}} · {{.Time}}{{if .With}} · {{t "pub.p.with" "with" .With}}{{end}}</span>
<p class="gigacts"><a href="{{.ICS}}"><svg aria-hidden="true" viewBox="0 0 24 24"><path d="M4 6h16v14H4zM4 10h16M8 3v5m8-5v5"/></svg>{{t "pub.g.ics"}}</a>{{if .Watch}}<a href="{{.Watch}}"><svg aria-hidden="true" viewBox="0 0 24 24"><path d="m8 5 11 7-11 7z"/></svg>{{.WatchLabel}}</a>{{end}}</p></div></li>{{end}}</ol>
<a class="calendar" href="/p/{{.Slug}}/agenda.ics"><svg aria-hidden="true" viewBox="0 0 24 24"><path d="M12 3v12m-5-5 5 5 5-5M4 16v5h16v-5"/></svg>{{t "pub.p.ics"}}</a></section>{{end}}
</div>{{end}}
{{if .Nights}}<section class="nights program-full" id="fotos" aria-labelledby="fotosH" style="margin-top:clamp(28px,4vw,48px)"><h2 id="fotosH">{{t "pub.p.nightPhotos"}}</h2>
<ul class="nightlist">{{range .Nights}}<li class="night"><a class="nightcover" href="{{.Href}}"><img src="{{.Cover}}" alt="" loading="lazy"></a>
{{if .Thumbs}}<span class="nightthumbs" aria-hidden="true">{{range .Thumbs}}<img src="{{.}}" alt="" loading="lazy">{{end}}</span>{{end}}
<div><b>{{.Date}}</b>{{if .Label}}<span class="muted">{{.Label}}</span>{{end}}<a href="{{.Href}}">{{t "pub.p.allCount" "n" .Count}}</a></div></li>{{end}}</ul>
{{if .Earlier}}<p class="muted" id="fotosEarlier">{{t "pub.p.earlierNights"}} {{range $i, $e := .Earlier}}{{if $i}} · {{end}}<a href="{{.Href}}">{{.Date}}</a> ({{.Count}}){{end}}</p>{{end}}</section>{{end}}
{{if .Names}}<section class="names" id="names"><h2>{{t "pub.p.who"}}</h2><ul>{{range .Names}}<li>{{if .Photo}}<img class="face" src="{{.Photo}}" alt="" width="64" height="64">{{else}}<span class="face" style="--h:{{.Hue}}" aria-hidden="true">{{.Initials}}</span>{{end}}<div><b>{{if .Page}}<a href="{{.Page}}">{{.Name}}</a>{{else}}{{.Name}}{{end}}</b>{{if .Roles}}<span class="muted">{{.Roles}}</span>{{end}}</div></li>{{end}}</ul></section>{{end}}
{{with .Ask}}<section class="ask" id="vraag" aria-labelledby="vraagH"><h2 id="vraagH">{{t "pub.p.ask"}}</h2>
<p class="muted">{{t "pub.p.askIntro"}}</p>
{{if .Sent}}<p class="askmsg ok" id="askSent" role="status">{{t "pub.p.askSent"}}</p>{{else}}
{{if .Error}}<p class="askmsg err" id="askErr" role="alert">{{t .Error}}</p>{{end}}
<form class="askf" id="askForm" method="post" action="/p/{{$.Slug}}/vraag#vraag">
<input type="hidden" name="t" value="{{.Token}}">
<div class="askpair"><label>{{t "pub.p.askName"}}<input name="name" required maxlength="60" autocomplete="name" value="{{.Name}}"></label>
<label>{{t "pub.p.askContact"}} <small>{{t "pub.p.askContactHint"}}</small><input name="contact" required maxlength="120" autocomplete="email" value="{{.Contact}}"></label></div>
<label>{{t "pub.p.askWhen"}} <small>{{t "pub.p.askWhenHint"}}</small><input name="period" maxlength="80" placeholder="{{t "pub.p.askWhenPh"}}" value="{{.Period}}"></label>
<label>{{t "pub.p.askBody"}}<textarea name="body" required maxlength="1000" rows="4">{{.Body}}</textarea></label>
<div class="hp" aria-hidden="true"><label>Website <input name="website" tabindex="-1" autocomplete="off"></label></div>
<button class="btn askbtn" type="submit">{{t "pub.p.askSend"}}</button>
</form>{{end}}</section>{{end}}
{{if .NoBooking}}<section class="ask" id="boeken" aria-labelledby="boekenH"><h2 id="boekenH">{{t "pub.p.bookH"}}</h2>
{{if .Links}}<p class="muted" id="bookLinks">{{t "pub.p.bookLinks" "name" .Name}}</p><p class="gigacts">{{range .Links}}<a href="{{.Href}}" rel="noopener noreferrer nofollow" target="_blank">{{template "linkicon" .Kind}}{{.Label}}</a>{{end}}</p>
{{else}}<p class="muted" id="bookNone">{{t "pub.p.bookNone" "name" .Name}}</p>{{end}}
<p class="gigacts"><a href="/avond?via={{.Name}}" id="bookDoor"><svg aria-hidden="true" viewBox="0 0 24 24"><path d="M4 5h16v11H9l-5 4Z"/></svg>{{t "pub.p.bookDoor"}}</a></p></section>{{end}}
{{with .Follow}}{{template "follow" .}}{{end}}
{{if .FanOpen}}<section class="fans" id="aanhang"><svg aria-hidden="true" viewBox="0 0 40 40"><path d="M20 33 5 18C-3 7 12-1 20 10 28-1 43 7 35 18Z"/><path d="M8 19h7l3-6 4 12 3-6h7"/></svg>
<div><h2>{{t "pub.p.fansH"}}</h2><p>{{t "pub.p.fansText"}}</p>
<p class="fanact"><a class="btn fanbtn" id="fanJoin" href="/aanhang/{{.Slug}}">{{t "pub.p.fansJoin"}}</a></p></div></section>{{end}}
</main>
<footer class="wrap foot"><span class="brand"><img src="/brand/akkoord-logo.svg" alt="">Akkoord</span>
{{template "door" .Door}}<a href="/melden?u=/p/{{.Slug}}" id="melden" rel="nofollow">{{t "pub.report"}}</a><a href="/privacy">{{t "pub.privacy"}}</a><a href="/" id="login">{{t "pub.musicianLogin"}}</a></footer>
</body></html>
{{define "linkicon"}}<svg aria-hidden="true" viewBox="0 0 24 24">{{if eq . "spotify"}}<circle cx="12" cy="12" r="9"/><path d="M7.5 9.6c3-1 6.6-.7 9.1.8M8 12.7c2.5-.7 5.3-.4 7.4.8M8.6 15.6c2-.5 4.1-.3 5.7.6"/>{{else if eq . "bandcamp"}}<path d="M3 17.5 8.5 6.5h12.5l-5.5 11Z"/>{{else if eq . "youtube"}}<rect x="2.5" y="5.5" width="19" height="13" rx="4"/><path d="m10 9 5 3-5 3Z"/>{{else if eq . "kit"}}<path d="M7 3h7l5 5v13H7Z"/><path d="M14 3v5h5M10 13h6M10 17h6"/>{{else if eq . "instagram"}}<rect x="3.5" y="3.5" width="17" height="17" rx="5"/><circle cx="12" cy="12" r="4"/><path d="M17 7h.01"/>{{else}}<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c2.5 2.7 3.7 5.7 3.7 9s-1.2 6.3-3.7 9c-2.5-2.7-3.7-5.7-3.7-9S9.5 5.7 12 3Z"/>{{end}}</svg>{{end}}
`+doorTmpl+followTemplate)
