package server

// Browser notifications (DESIGN §10.8, band leader's decision of 16 Dec 2026):
// the one documented exception to "no external runtime requests" (AGENTS.md
// rule 5). Opt-in per device, off by default; the admin can switch Web Push
// off for the whole server (akkoord admin set push off, or Beheer → server).
//
// While a tab is open the app shows local notifications from the live channel
// (web/src/app/notify.ts); no external service is involved. When Akkoord is
// closed, this dispatcher sends an encrypted Web Push message (RFC 8291,
// VAPID RFC 8292; internal/webpush) through the browser maker's push service.
//
// What is sent comes from the person's own notice list (store.AccountNotices),
// so the same audience rules apply: a notice they may not see is never pushed.
// The alert includes a short title, a line and an in-app path. Use the
// recipient's chosen language, defaulting to Dutch. Never include lyrics
// or chat text, only a description such as "Anna noemde je in Algemeen".

import (
	"bytes"
	"context"
	"crypto/ecdh"
	"crypto/ecdsa"
	"encoding/json"
	"errors"
	"log/slog"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/stronk-dev/akkoord/internal/store"
	"github.com/stronk-dev/akkoord/internal/webpush"
)

const (
	pushTTL     = 6 * 3600         // seconds a push service may hold a message for an offline device
	pushFresh   = 15 * time.Minute // older notices are never pushed (after a restart, an outage)
	pushTries   = 3                // attempts per message (backoff 2 s, 10 s), then it is dropped
	pushWorkers = 8                // deliveries in flight
)

// pushHosts: the push services browsers use. Anything else is refused, so a
// subscription cannot make the server call an arbitrary (internal) URL.
func pushHost(u *url.URL) bool {
	if u.Scheme != "https" || u.Port() != "" && u.Port() != "443" {
		return false
	}
	h := u.Hostname()
	return h == "fcm.googleapis.com" || h == "push.services.mozilla.com" || strings.HasSuffix(h, ".push.services.mozilla.com") ||
		h == "web.push.apple.com" || strings.HasSuffix(h, ".push.apple.com") || strings.HasSuffix(h, ".notify.windows.com")
}

// Alert is what a notification says: also in GET /api/notices, so the open
// tab's local notification and the push message read the same.
type Alert struct {
	Kind  string `json:"kind"`  // the device setting it falls under: talk | mededeling | requests | events | wbw | reminders | volgen | beheer
	Title string `json:"title"` // the band, or Akkoord
	Body  string `json:"body"`
	Lang  string `json:"lang"` // language of the alert for screen readers
	Path  string `json:"path"` // in-app path, with /b/{band} for a band notice
	Tag   string `json:"tag"`  // one notification per notice (a tab and a push replace each other)
	// Answer: a date ask carries Kan and Kan niet (askanswer.go); the
	// service worker answers with this device's own session.
	Answer *AlertAnswer `json:"answer,omitempty"`
	asks   *askRun      // a bundle of date asks (askbundle.go): each date, with its own answer
	newest int64        // a bundle: when its newest ask was made (ms)
	notice int64        // the band notice, for the mail's answer links
}

type alertNotice struct {
	store.BandNotice
	Alert   *Alert `json:"alert,omitempty"`
	QuietMS int64  `json:"quiet_ms,omitempty"`
}

func nlDay(d string) string { return noticeNL.day(d) }

func clip(s string, n int) string {
	if r := []rune(s); len(r) > n {
		return string(r[:n-1]) + "…"
	}
	return s
}

// alertOf: the notification for a notice, or nil when its kind is never
// notified (shares, takes, the weekly digest, anything like a moment card).
func alertOf(n store.BandNotice) *Alert { return noticeNL.alertOf(n) }

func (l noticeLanguage) alertOf(n store.BandNotice) *Alert {
	a := &Alert{Title: "Akkoord", Lang: noticeCodes[l]}
	if n.Home != "" {
		a.Title = n.Home
	}
	in := func() string {
		if n.ConvTitle != "" {
			return l.line("in", clip(n.ConvTitle, 60))
		}
		return ""
	}
	conv := "/overleg/" + strconv.FormatInt(n.Conv, 10)
	if n.Message > 0 {
		conv += "#m" + strconv.FormatInt(n.Message, 10)
	}
	if (strings.HasPrefix(n.Page, "/scene/bands/") || strings.HasPrefix(n.Page, "/scene/muzikanten/")) && strings.Contains(n.Page, "/bericht/") {
		conv = n.Page // a reply on the band's channel (posts.go)
	}
	if strings.HasPrefix(n.Page, "/scene/plein/") || strings.HasPrefix(n.Page, "/scene/onderwerp/") {
		conv = n.Page // a mention or reply in a plein (the Scene's Pleinen)
		if n.Message > 0 {
			conv += "#m" + strconv.FormatInt(n.Message, 10)
		}
	}
	scene := func() (string, string) {
		label := n.Band
		if n.Day != "" {
			label += ", " + l.day(n.Day)
		}
		if n.Event != 0 {
			return label, "/scene/" + strconv.FormatInt(n.Event, 10)
		}
		return label, "/scene"
	}
	switch n.Kind {
	case "reminder":
		a.Kind = "reminders"
		if n.Conv > 0 {
			a.Body = l.line("vote")
			a.Path = "/overleg/onderwerpen?onderwerp=" + strconv.FormatInt(n.Conv, 10)
		} else {
			// A date ask (Kun je?, E13): its own kind, on by default.
			a.Kind = "datum"
			a.Body = l.line("available", l.day(n.Day), l.part(n.What))
			a.Path = "/planner/" + n.Day[:min(7, len(n.Day))] + "?event=" + strconv.FormatInt(n.Event, 10) + "&antwoord=" + n.What
		}
	case "mention":
		a.Kind, a.Body, a.Path = "talk", l.line("mention", n.By, in()), conv
	case "reply":
		a.Kind, a.Body, a.Path = "talk", l.line("reply", n.By, in()), conv
		switch n.What {
		case "first-post":
			a.Body = l.line("first", n.By, n.PleinTitle)
		case "unanswered":
			a.Body = l.line("unanswered", n.By)
		}
	case "mededeling":
		// A Mededeling for the band (announce.go): who and where, never the
		// text; it comes through muted channels, so it has its own kind.
		who := n.By
		if who == "" {
			who = l.line("someone")
		}
		a.Kind, a.Body, a.Path = "mededeling", l.line("announcement", who, in()), conv
	case "dm":
		// A Gesprek (band leader, 20 Dec 2026: always told): who and from
		// which band, how many, the path; never the text.
		who, band, _ := strings.Cut(n.ConvTitle, " · ")
		if n.By != "" {
			who = n.By
		}
		if who == "" {
			who = l.line("someone")
		}
		if band != "" {
			a.Title = clip(band, 60)
		}
		a.Kind, a.Path = "talk", conv
		if n.Count > 1 {
			a.Body = l.line("dms", who, n.Count)
		} else {
			a.Body = l.line("dm", who)
		}
	case "approval":
		tier := l.line("member")
		switch n.Tier {
		case store.TierInvaller:
			tier = l.line("sub")
		case store.TierCoach: // an invaller as coach (DESIGN §10.2 "Coach")
			tier = l.line("coach")
		}
		if n.OneLid {
			a.Body = l.line("oneApproval", n.Subject)
			a.Kind, a.Path = "requests", "/band/instellingen#toegang"
			break
		}
		if n.Joining && n.Tier == store.TierAanhang { // asked on the public band page (fanrequests.go)
			a.Body = l.line("joinFans", n.Subject)
		} else if n.Joining {
			a.Body = l.line("join", n.Subject, tier)
		} else {
			a.Body = l.line("tier", n.Subject, tier)
		}
		a.Kind, a.Path = "requests", "/band/leden"
	case "aanvraag":
		if n.What == "geweigerd" {
			return nil // refused already: the notice list says by whom
		}
		if n.What == "binnen" { // a personal invite let someone in (store/personal.go)
			tier := l.line("member")
			switch n.Tier {
			case store.TierInvaller:
				tier = l.line("sub")
			case store.TierCoach:
				tier = l.line("coach")
			case store.TierAanhang:
				tier = l.line("entourage")
			}
			a.Body = l.line("personal", n.Subject, tier, n.For)
			a.Kind, a.Path = "requests", "/band/leden#wacht"
			break
		}
		// A join request that waited a day (store/invites.go): who, since when.
		a.Body = l.line("waits", n.Subject)
		if n.Day != "" {
			a.Body = l.line("since", n.Subject, l.day(n.Day))
		}
		a.Kind, a.Path = "requests", "/band/leden"
	case "scene-request":
		label, p := scene()
		a.Kind, a.Body, a.Path = "requests", l.line("request", label), p
	case "scene-event":
		if n.What == "series" {
			return nil
		} // Weekly prompts, like the scene digest, stay in the app.
		label, p := scene()
		a.Kind, a.Path = "events", p
		switch n.What {
		case "announced", "cancelled":
			a.Body = l.line(n.What, label)
		default:
			a.Body = l.line("moved", label)
		}
	case "event":
		key := map[string]string{"optreden": "gig", "repetitie": "rehearsal", "studio": "session"}[n.EventKind]
		if key == "" {
			key = "event"
		}
		// The day itself (UX §4ad): ?event= below opens the event's day
		// sheet; a deleted event (no id left) opens the day it was on.
		day := n.Day
		if n.What == "moved" && n.NewDay != "" {
			day = n.NewDay // the month the event is in now
		}
		a.Kind, a.Path = "events", "/planner/"+day[:min(7, len(day))]
		if n.Event == 0 && n.Day != "" {
			a.Path += "?dag=" + n.Day
		}
		a.Body = l.line(key, l.day(n.Day))
		switch n.What {
		case "moved":
			// Say where it is now (outside the app the reader has no planner
			// at hand): the new day, the time or day part, and the place.
			if n.NewDay != "" {
				a.Body = l.line("movedTo", a.Body, l.when(n.NewDay, n.NewStart, n.NewPart, n.NewPlace))
			} else {
				a.Body = l.line(n.What, a.Body)
			}
		case "cancelled":
			a.Body = l.line(n.What, a.Body)
		case "changed":
			a.Body = l.line("change", a.Body)
		case "set": // the gig's set changed, told to its invallers (S87); never a title
			a.Body = l.line("setChanged", a.Body)
		case "playing", "notplaying": // a personal brief's answer (E14)
			a.Body = l.line(n.What, n.Subject, a.Body)
		default:
			if strings.HasPrefix(n.What, "samen") && n.Event != 0 { // one evening, two bands (doublebill.go)
				a.Body = l.line(n.What, a.Body)
				a.Path = "/afspraak/" + strconv.FormatInt(n.Event, 10) + "?afspraken=1"
			}
		}
		if n.By != "" {
			a.Body += l.line("who", n.By)
		}
	case "plan":
		// Plan en gebruik (bandplan.ts): never the plan's text or the
		// operator's note, only what happened.
		switch n.What {
		case "approved":
			a.Body = l.line("approved")
		case "rejected":
			a.Body = l.line("rejected")
		case "ending":
			a.Body = l.line("ending", l.day(n.Day))
		default:
			return nil
		}
		a.Kind, a.Path = "requests", "/band/instellingen#plan"
	case "release":
		// The operator's covers switch made a cover release aanhang-only (releases.go).
		a.Body = l.line("release", n.Subject)
		a.Kind, a.Path = "requests", n.Page
	case "invaller":
		// An invaller's end date (invallerend.go): never a note, only the date.
		next := l.line("entourage")
		if n.Tier == store.TierOudLid {
			next = l.line("former")
		}
		if n.What == "ended" {
			a.Body = l.line("ended", n.Subject, next)
		} else if n.What == "self" {
			a.Body = l.line("self", l.day(n.Day), next)
		} else {
			a.Body = l.line("until", n.Subject, l.day(n.Day), next)
		}
		a.Kind, a.Path = "requests", "/band/leden"
	case "leerlijst":
		// Songs on your Leerlijst (store/transitions.go): who, how many and
		// the gig's day; never a title or anything of a song's text.
		switch {
		case n.By != "" && n.Count == 1:
			a.Body = l.line("addedOne", n.By)
		case n.By != "":
			a.Body = l.line("added", n.By, n.Count)
		case n.Count == 1:
			a.Body = l.line("listOne")
		default:
			a.Body = l.line("list", n.Count)
		}
		if n.Day != "" {
			a.Body += l.line("forGig", l.day(n.Day))
		}
		a.Kind, a.Path = "requests", "/oefenen"
	case "vraag":
		// A visitor's question from the public band page (bandquestions.go):
		// only that one came in, never the visitor's name or text.
		a.Kind, a.Body, a.Path = "requests", l.line("question"), conv
	case "bemiddeling":
		// A mediator asked the band (store/mediation.go): the day only; the
		// card on Vandaag says the rest. Gone once a lid answered.
		a.Kind, a.Body, a.Path = "requests", l.line("medAsk", l.day(n.Day)), "/vandaag"
	case "scene-bemiddeling":
		// The mediator's own requests (store/mediation.go): new, a band that
		// cancelled, the organiser calling off. The band and the day, never
		// the organiser, the place or a reason.
		a.Kind, a.Title, a.Path = "requests", l.line("mediation"), n.Page
		switch n.What {
		case "nieuw":
			a.Body = l.line("medNew", l.day(n.Day))
		case "afgezegd":
			a.Body = l.line("medBandOff", clip(n.Band, 60), l.day(n.Day))
		case "ingetrokken":
			a.Body = l.line("medOff", l.day(n.Day))
		default:
			return nil
		}
	case "lid":
		// Lid aanwijzen in Beheer (store/admincalls.go): a fixed line, the band
		// as title; it opens Band.
		a.Kind, a.Body, a.Path = "requests", l.line("madeLid", n.Home), "/band"
	case "opheffen":
		// Band opheffen (bandclose.go): only that it was proposed; the title
		// is the band. Gone once this lid answered or the proposal ended.
		a.Kind, a.Body, a.Path = "requests", l.line("dissolve"), "/band/instellingen#opheffen"
	case "plein":
		// A plein without a moderator, or offered to you (store/pleinhandover.go):
		// only a name, the plein's name and the path. "assigned" and "report"
		// (a report for its moderators, store/pleinreports.go) stay in the bell.
		title, plein := clip(n.PleinTitle, 60), store.PleinPage(n.Plein)
		switch n.What {
		case "orphan":
			a.Body, a.Path = l.line("orphan", title), plein
		case "admin":
			a.Body, a.Path = l.line("assign", title), "/beheer?tab=moderatie&view=pleinen"
		case "offer":
			a.Body, a.Path = l.line("offer", clip(n.Subject, 60), title), plein
		default:
			return nil
		}
		a.Kind = "requests"
	case "scene-wbw":
		what := l.line("wbw")
		switch n.What {
		case "expense", "payment", "klopt", "klopt_niet":
			what = l.line(n.What)
		}
		a.Kind, a.Title, a.Path = "wbw", l.line("wbw"), "/ik/wiebetaaldwat"
		if n.Expense > 0 {
			a.Path += "?uitgave=" + strconv.FormatInt(n.Expense, 10)
		}
		// Never the expense's description: no user-written text goes through
		// a push service (band leader, 16 Dec 2026). The app shows it.
		a.Body = n.Band + " " + what
		if n.What == "verrekenen" || n.What == "betaald" {
			// Verrekenen (DESIGN §10.6): the band and a fixed line, never the
			// amount, a name or a note; it opens that band's Pot.
			a.Title, a.Body, a.Path = l.line("settle"), n.Band+" "+l.line("settle."+n.What), "/band/geld"
			if n.HomeSlug != "" {
				a.Path = "/b/" + n.HomeSlug + a.Path
			}
		}
	case "scene-prikbord":
		// Saved-search matches are quiet: a bell notice, never a push
		// (SOCIAL §8, Decision 4). The rest falls under "requests". Never the
		// text of a post or a reaction; the title comes from typed fields.
		switch n.What {
		case "reaction", "interest", "mutual", "accepted":
			a.Kind, a.Title, a.Body, a.Path = "requests", l.line("board"), l.line(n.What)+" ("+n.Day+")", "/scene/prikbord/"+strconv.FormatInt(n.Post, 10)
		default:
			return nil
		}
	case "scene-live", "scene-release", "scene-post", "scene-rec":
		// Nieuw van wie je volgt (following.go): the band or musician and a
		// fixed line, never the title, the note or a post's text.
		a.Kind, a.Title = "volgen", clip(n.Band, 60)
		switch {
		case n.Kind == "scene-live" && n.What == "broadcast":
			a.Body = l.line("broadcast", a.Title)
		case n.Kind == "scene-live" && n.What == "replay":
			a.Body = l.line("replay", a.Title)
		case n.Kind == "scene-live":
			a.Body = l.line("premiere", n.Band)
		case n.Kind == "scene-rec":
			a.Body = l.line("rec", n.Band)
		case n.Kind == "scene-post":
			a.Body = l.line("post", n.Band)
		case n.Count > 1:
			a.Body = l.line("recordings", n.Band, n.Count)
		default:
			a.Body = l.line("new", n.Band)
		}
		// The person's own band going live (LIVE.md, The band's own
		// members) and its stream ready to watch back (Terugkijken klaar):
		// "events", on by default, not a follow.
		if n.Kind == "scene-live" && (n.What == "broadcast" && n.OwnBand || n.What == "replay") {
			a.Kind = "events"
		}
		switch {
		case n.Page != "":
			a.Path = n.Page
		case n.FollowBand != 0:
			a.Path = "/scene/bands/" + strconv.FormatInt(n.FollowBand, 10)
		default:
			a.Path = "/scene/muzikanten"
		}
	case "lesinbox":
		// A pupil's take through a lesbrief (lessoninbox.go), to its maker
		// alone: a fixed line, never the pupil's name.
		a.Kind, a.Body, a.Path = "requests", l.line("lesinbox"), "/opnames/"+strconv.FormatInt(n.Recording, 10)
		if n.What == "full" {
			a.Body, a.Path = l.line("lesinboxFull"), n.Page
		}
	case "scene-vraag":
		// Vraag deze muzikant (musicianquestion.go): only that a question came
		// in, never the visitor's name, contact or words.
		a.Kind, a.Body, a.Path = "requests", l.line("cardQuestion"), "/ik/muzikantkaart#mkVragen"
	case "scene-problem":
		// An admin answered a problem report (datarights.go): only that an
		// answer came, never its words; it opens the report in Hulp.
		a.Kind, a.Title, a.Body, a.Path = "talk", l.line("admin"), l.line("problemReply"), n.Page
	case "scene-server":
		// The operator's notices (opsnotices.go): a fixed line and the place
		// in Beheer where it is answered. Never an address or a secret; the
		// label is a disk ("db") or a machine's name.
		a.Kind, a.Title = "beheer", l.line("admin")
		a.Body, a.Path = l.opsAlert(n.What, n.Band, n.Count)
		if a.Body == "" {
			return nil
		}
	case "scene-inval":
		// Invaller zoeken (invaller.go): the questions and a pick fall under
		// "requests"; found and closed are quiet (bell only). Never the note.
		day := l.day(n.Day)
		switch n.What {
		case "ask":
			a.Body = l.line("ask", n.Band, n.Instrument, day)
		case "lastminute":
			a.Body = l.line("lastminute", n.Band, n.Instrument, day)
		case "jam":
			a.Body = l.line("jamAsk", n.Band, n.Instrument, day)
		case "picked":
			a.Body = l.line("picked", n.Band, day)
		case "kan":
			a.Body = l.line("can", n.Band, n.Instrument, day)
		default:
			return nil
		}
		a.Kind, a.Title, a.Path = "requests", l.line("subs"), "/scene"
		if n.What == "kan" {
			a.Title, a.Path = "Akkoord", "/planner/"+n.Day[:min(7, len(n.Day))]
			if n.Home != "" {
				a.Title = n.Home
			}
			if n.HomeSlug != "" {
				a.Path = "/b/" + n.HomeSlug + a.Path
			}
		}
	default:
		return nil
	}
	if (n.Kind == "event" || n.Kind == "scene-inval" && n.What == "kan") && n.Event > 0 {
		a.Path += "?event=" + strconv.FormatInt(n.Event, 10)
		if n.Kind == "scene-inval" && n.Request > 0 {
			a.Path += "&vraag=" + strconv.FormatInt(n.Request, 10)
		}
	} else if n.Kind == "scene-inval" && n.Request > 0 && n.What != "kan" {
		a.Path += "?vraag=" + strconv.FormatInt(n.Request, 10)
	}
	if n.Kind == "approval" && n.Request > 0 { // the query goes before an anchor (#toegang), or the page never sees it
		path, frag, _ := strings.Cut(a.Path, "#")
		a.Path = path + "?vraag=" + strconv.FormatInt(n.Request, 10)
		if frag != "" {
			a.Path += "#" + frag
		}
	}
	if n.HomeSlug != "" && n.ID > 0 {
		a.Path = "/b/" + n.HomeSlug + a.Path
	}
	if n.ID < 0 {
		a.Tag = "akkoord-s" + strconv.FormatInt(-n.ID, 10)
	} else {
		a.Tag = "akkoord-n" + strconv.FormatInt(n.ID, 10)
	}
	a.Body = clip(a.Body, 180)
	if n.Kind == "reminder" && n.Conv == 0 && n.Event > 0 && n.HomeSlug != "" && n.ID > 0 {
		a.Answer, a.notice = l.askAnswer(n), n.ID
	}
	return a
}

// withAlerts adds each notice's notification (the bell list, notify.ts).
func (l noticeLanguage) withAlerts(ns []store.BandNotice) []alertNotice {
	out := make([]alertNotice, len(ns))
	as := l.alertsOf(ns)
	for i, n := range ns {
		out[i] = alertNotice{BandNotice: n, Alert: as[i]}
	}
	return out
}

// ---------- the dispatcher ----------

type pusher struct {
	s       *server
	key     *ecdsa.PrivateKey
	sub     string // the VAPID contact: the server's public URL
	allow   func(*url.URL) bool
	client  *http.Client
	delay   time.Duration // gather notices made together (a message with three mentions)
	retry   []time.Duration
	mu      sync.Mutex
	accts   map[int64]bool
	members map[int64]bool
	bands   map[int64]bool
	kick    chan struct{}
	sem     chan struct{}
	wg      sync.WaitGroup
	// Defer only opaque tags. Recheck access, unread state, content and
	// device preferences when quiet hours end. The bell survives a restart.
	now  func() time.Time
	zone *time.Location
	held map[int64]map[string]bool
}

func (p *pusher) quiet(ctx context.Context, acct int64) bool {
	return !store.QuietUntil(p.s.st.PleinPrefsOf(ctx, acct), p.now()).IsZero()
}

// withPush is for tests: which endpoints are allowed, and no waiting.
func withPush(allow func(*url.URL) bool, retry ...time.Duration) Option {
	return func(s *server) {
		s.pushAllow = allow
		s.pushRetry = retry
	}
}

func newPusher(s *server) *pusher {
	p := &pusher{s: s, allow: pushHost, client: &http.Client{Timeout: 15 * time.Second}, delay: 800 * time.Millisecond,
		retry: []time.Duration{2 * time.Second, 10 * time.Second},
		accts: map[int64]bool{}, members: map[int64]bool{}, bands: map[int64]bool{}, kick: make(chan struct{}, 1), sem: make(chan struct{}, pushWorkers)}
	if s.pushAllow != nil {
		p.allow, p.delay, p.retry = s.pushAllow, 10*time.Millisecond, s.pushRetry
	}
	p.now, p.held = time.Now, map[int64]map[string]bool{}
	if s.pushNow != nil {
		p.now = s.pushNow
	}
	if p.zone, _ = time.LoadLocation("Europe/Amsterdam"); p.zone == nil {
		p.zone = time.Local
	}
	raw, err := s.st.VAPIDKey(context.Background(), func() []byte {
		k, err := webpush.NewKey()
		if err != nil {
			panic(err)
		}
		return webpush.KeyBytes(k)
	})
	if err == nil {
		p.key, err = webpush.ParseKey(raw)
	}
	if err != nil {
		slog.Error("push: no VAPID key; browser notifications only while a tab is open", "err", err)
	}
	p.sub = "https://github.com/stronk-dev/akkoord"
	if s.rp != nil {
		p.sub = s.rp.Origin
	}
	s.st.Noticed = p.enqueue
	go p.run()
	return p
}

// publicKey: the applicationServerKey browsers subscribe with ("" when none).
func (p *pusher) publicKey() string {
	if p == nil || p.key == nil {
		return ""
	}
	return webpush.B64.EncodeToString(webpush.PublicKey(p.key))
}

// enqueue is the store's Noticed hook: never blocks the request.
func (p *pusher) enqueue(acct, member, ws int64) {
	p.mu.Lock()
	switch {
	case acct != 0:
		p.accts[acct] = true
	case member != 0:
		p.members[member] = true
	case ws != 0:
		p.bands[ws] = true
	}
	p.mu.Unlock()
	select {
	case p.kick <- struct{}{}:
	default:
	}
}

func (p *pusher) run() {
	morning := time.NewTicker(time.Minute)
	defer morning.Stop()
	for {
		select {
		case <-p.s.streams.closing:
			return
		case <-morning.C:
			p.releaseHeld()
			continue
		case <-p.kick:
		}
		select {
		case <-p.s.streams.closing:
			return
		case <-time.After(p.delay):
		}
		p.mu.Lock()
		accts, members, bands := p.accts, p.members, p.bands
		p.accts, p.members, p.bands = map[int64]bool{}, map[int64]bool{}, map[int64]bool{}
		p.mu.Unlock()
		ctx := context.Background()
		for m := range members {
			if a := p.s.st.MemberAccount(ctx, m); a != 0 {
				accts[a] = true
			}
		}
		for ws := range bands {
			for _, a := range p.s.st.BandAccounts(ctx, ws) {
				accts[a] = true
			}
		}
		for a := range accts {
			p.deliver(ctx, a)
		}
	}
}

// deliver pushes acct's new notices to their subscribed devices.
func (p *pusher) deliver(ctx context.Context, acct int64) {
	if p.key == nil || p.s.st.PushOff(ctx) {
		return
	}
	subs, err := p.s.st.PushSubs(ctx, acct, "")
	if err != nil || len(subs) == 0 {
		return
	}
	bandMark, sceneMark := p.s.st.PushMarks(ctx, acct)
	ns, err := p.s.st.AccountNotices(ctx, acct) // the audience rules, as for the bell
	if err != nil {
		return
	}
	nb, nsc := bandMark, sceneMark
	var alerts []*Alert
	l := p.s.noticeLanguage(ctx, acct)
	fresh := time.Now().Add(-pushFresh).UnixMilli()
	all := l.alertsOf(ns)
	for i, n := range ns {
		isNew := n.ID > 0 && n.ID > bandMark || n.ID < 0 && -n.ID > sceneMark
		if n.ID > nb {
			nb = n.ID
		}
		if -n.ID > nsc {
			nsc = -n.ID
		}
		if !isNew || n.Read || n.At < fresh {
			continue
		}
		if a := all[i]; a != nil {
			alerts = append(alerts, a)
		}
	}
	alerts = uniqueAlerts(alerts)
	p.s.st.SetPushMarks(ctx, acct, nb, nsc)
	if len(alerts) > 0 && p.quiet(ctx, acct) {
		p.mu.Lock()
		if p.held[acct] == nil {
			p.held[acct] = map[string]bool{}
		}
		for _, a := range alerts {
			p.held[acct][a.Tag] = true
		}
		p.mu.Unlock()
		return
	}
	p.sendTo(subs, alerts)
}

// sendTo sends alerts to the subscriptions that chose their kind.
func (p *pusher) sendTo(subs []store.PushSub, alerts []*Alert) {
	for _, sub := range subs {
		// A device with Akkoord open shows it itself (notify.ts), from the live channel.
		if p.s.streams.sessionOpen(string(sub.Session)) {
			continue
		}
		for _, a := range alerts {
			if !has(sub.Kinds, a.Kind) {
				continue
			}
			p.wg.Add(1)
			go p.send(sub, a)
		}
	}
}

// releaseHeld uses the current hours of each account independently.
func (p *pusher) releaseHeld() {
	p.mu.Lock()
	var accounts []int64
	for acct := range p.held {
		accounts = append(accounts, acct)
	}
	p.mu.Unlock()
	ctx := context.Background()
	for _, acct := range accounts {
		if p.quiet(ctx, acct) {
			continue
		}
		p.mu.Lock()
		held := p.held[acct]
		delete(p.held, acct)
		p.mu.Unlock()
		if p.key == nil || p.s.st.PushOff(ctx) {
			continue
		}
		ns, err := p.s.st.AccountNotices(ctx, acct)
		if err != nil {
			continue
		}
		var send []*Alert
		l := p.s.noticeLanguage(ctx, acct)
		for i, a := range l.alertsOf(ns) {
			if n := ns[i]; a != nil && !n.Read && held[a.Tag] {
				send = append(send, a)
				delete(held, a.Tag)
			}
		}
		if subs, err := p.s.st.PushSubs(ctx, acct, ""); err == nil && len(send) > 0 {
			p.sendTo(subs, send)
		}
	}
}

// broadcast pushes one server-wide message (the server stops, shutdown.go)
// to every device of accts with push on, whatever kinds it chose. A device
// with Akkoord open sees it in the app instead.
func (p *pusher) broadcast(ctx context.Context, accts []int64, makeAlert func(noticeLanguage) *Alert) {
	if p == nil || p.key == nil || p.s.st.PushOff(ctx) {
		return
	}
	for _, acct := range accts {
		subs, err := p.s.st.PushSubs(ctx, acct, "")
		if err != nil {
			continue
		}
		l := p.s.noticeLanguage(ctx, acct)
		a := makeAlert(l)
		a.Lang = noticeCodes[l]
		for _, sub := range subs {
			if p.s.streams.sessionOpen(string(sub.Session)) {
				continue
			}
			p.wg.Add(1)
			go p.send(sub, a)
		}
	}
}

func has(xs []string, x string) bool {
	for _, v := range xs {
		if v == x {
			return true
		}
	}
	return false
}

var errPushGone = errors.New("push subscription gone")

// Recheck after the delivery queue or backoff. An answer, a muted thread
// or a revoked device makes a pending reminder obsolete.
func (p *pusher) reminderCurrent(sub store.PushSub, a *Alert) bool {
	ctx := context.Background()
	if p.s.st.PushOff(ctx) {
		return false
	}
	subs, err := p.s.st.PushSubs(ctx, sub.Account, "")
	if err != nil {
		return false
	}
	for _, cur := range subs {
		if cur.ID != sub.ID || cur.Endpoint != sub.Endpoint || string(cur.Session) != string(sub.Session) || !has(cur.Kinds, a.Kind) {
			continue
		}
		ns, err := p.s.st.AccountNotices(ctx, sub.Account)
		if err != nil {
			return false
		}
		l := p.s.noticeLanguage(ctx, sub.Account)
		for i, b := range l.alertsOf(ns) {
			if n := ns[i]; n.Kind == "reminder" && !n.Read && b.Tag == a.Tag && b.Body == a.Body && b.Path == a.Path && b.Title == a.Title {
				return true
			}
		}
		break
	}
	return false
}

// send delivers one message to one subscription, with a short backoff.
func (p *pusher) send(sub store.PushSub, a *Alert) {
	defer p.wg.Done()
	p.sem <- struct{}{}
	defer func() { <-p.sem }()
	body, _ := json.Marshal(a)
	for try := 0; ; try++ {
		if (a.Kind == "reminders" || a.Kind == "datum") && !p.reminderCurrent(sub, a) {
			return
		}
		err := p.post(sub, body)
		if err == nil {
			p.s.st.PushDelivered(context.Background(), sub.ID, true)
			return
		}
		if errors.Is(err, errPushGone) {
			p.s.st.DropPushEndpoint(context.Background(), sub.Endpoint)
			return
		}
		var perm permanent
		if errors.As(err, &perm) || try+1 >= pushTries || try >= len(p.retry) {
			slog.Info("push: not delivered", "service", store.PushService(sub.Endpoint), "err", err)
			p.s.st.PushDelivered(context.Background(), sub.ID, false)
			return
		}
		select {
		case <-p.s.streams.closing:
			return
		case <-time.After(p.retry[try]):
		}
	}
}

type permanent struct{ code int }

func (e permanent) Error() string { return "push service answered " + strconv.Itoa(e.code) }

func (p *pusher) post(sub store.PushSub, body []byte) error {
	u, err := url.Parse(sub.Endpoint)
	if err != nil || !p.allow(u) {
		return errPushGone
	}
	msg, err := webpush.Encrypt(body, sub.P256dh, sub.Auth)
	if err != nil {
		return errPushGone // keys that do not work: the browser subscribes again
	}
	auth, err := webpush.Authorization(p.key, sub.Endpoint, p.sub, time.Now().Add(12*time.Hour))
	if err != nil {
		return permanent{0}
	}
	req, _ := http.NewRequest(http.MethodPost, sub.Endpoint, bytes.NewReader(msg))
	req.Header.Set("Content-Type", "application/octet-stream")
	req.Header.Set("Content-Encoding", "aes128gcm")
	req.Header.Set("TTL", strconv.Itoa(pushTTL))
	req.Header.Set("Urgency", "normal")
	req.Header.Set("Authorization", auth)
	res, err := p.client.Do(req)
	if err != nil {
		return err // network: retry
	}
	res.Body.Close()
	switch {
	case res.StatusCode >= 200 && res.StatusCode < 300:
		return nil
	case res.StatusCode == http.StatusNotFound || res.StatusCode == http.StatusGone:
		return errPushGone
	case res.StatusCode == http.StatusTooManyRequests || res.StatusCode >= 500:
		return errors.New("push service answered " + res.Status) // retry
	}
	return permanent{res.StatusCode}
}

// ---------- the API: this device's subscription, the devices, the admin switch ----------

func (s *server) pushRoutes(mux *http.ServeMux) {
	mux.Handle("GET /api/push", s.auth(s.getPush))
	mux.Handle("PUT /api/push", s.auth(s.putPush))
	mux.Handle("DELETE /api/push", s.auth(s.deletePush))
	mux.Handle("GET /api/push/devices", s.auth(s.pushDevices))
	mux.Handle("DELETE /api/push/devices/{id}", s.auth(s.deletePushDevice))
}

// getPush: whether the server sends push, its VAPID key, and this device's subscription.
func (s *server) getPush(w http.ResponseWriter, r *http.Request) {
	m := member(r)
	out := map[string]any{"paused": s.st.PushPaused(r.Context(), m.Account, sessionToken(r)), "push": !s.st.PushOff(r.Context()) && s.push.publicKey() != "", "key": s.push.publicKey(), "subscribed": false, "kinds": []string{}}
	subs, err := s.st.PushSubs(r.Context(), m.Account, sessionToken(r))
	if err != nil {
		serverErr(w, err)
		return
	}
	for _, p := range subs {
		if p.This {
			out["subscribed"], out["kinds"] = true, p.Kinds
		}
	}
	writeJSON(w, http.StatusOK, out)
}

// putPush {endpoint, keys: {p256dh, auth}, kinds}: this device's subscription.
func (s *server) putPush(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Endpoint string `json:"endpoint"`
		Resume   bool   `json:"resume"`
		Keys     struct {
			P256dh string `json:"p256dh"`
			Auth   string `json:"auth"`
		} `json:"keys"`
		Kinds []string `json:"kinds"`
	}
	if !readJSON(w, r, &req) {
		return
	}
	if s.st.PushOff(r.Context()) || s.push.publicKey() == "" {
		writeJSON(w, http.StatusConflict, map[string]any{"error": "push is off on this server", "off": true})
		return
	}
	u, err := url.Parse(req.Endpoint)
	if len(req.Endpoint) > 1024 || err != nil || !s.push.allow(u) {
		writeErr(w, http.StatusBadRequest, "not a known push service")
		return
	}
	p256, err1 := webpush.DecodeKey(req.Keys.P256dh)
	auth, err2 := webpush.DecodeKey(req.Keys.Auth)
	if err1 != nil || err2 != nil || len(auth) != 16 {
		writeErr(w, http.StatusBadRequest, "bad keys")
		return
	}
	if _, err := ecdh.P256().NewPublicKey(p256); err != nil {
		writeErr(w, http.StatusBadRequest, "bad keys")
		return
	}
	kinds := store.CleanKinds(req.Kinds)
	if len(kinds) == 0 {
		writeErr(w, http.StatusBadRequest, "choose at least one kind")
		return
	}
	m := member(r)
	id, err := s.st.SavePushSub(r.Context(), m.Account, sessionToken(r), deviceLabel(r.UserAgent()), store.PushSub{Endpoint: req.Endpoint, P256dh: p256, Auth: auth, Kinds: kinds, Resume: req.Resume})
	if err == store.ErrConflict {
		writeErr(w, 409, "device paused")
		return
	}
	if err != nil {
		serverErr(w, err)
		return
	}
	s.hub.publishAccount(m.Account, liveEvent{Type: "changed", Topic: "push", Client: clientID(r)})
	writeJSON(w, http.StatusOK, map[string]any{"id": id, "kinds": kinds})
}

// deletePush: this device stops (switched off, or the browser's permission went).
func (s *server) deletePush(w http.ResponseWriter, r *http.Request) {
	m := member(r)
	if err := s.st.DeletePushSub(r.Context(), m.Account, 0, sessionToken(r)); err != nil {
		serverErr(w, err)
		return
	}
	s.hub.publishAccount(m.Account, liveEvent{Type: "changed", Topic: "push", Client: clientID(r)})
	w.WriteHeader(http.StatusNoContent)
}

// pushDevices: every device of mine that gets push (Ik → Privacy).
func (s *server) pushDevices(w http.ResponseWriter, r *http.Request) {
	subs, err := s.st.PushSubs(r.Context(), member(r).Account, sessionToken(r))
	if err != nil {
		serverErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"devices": subs, "push": !s.st.PushOff(r.Context())})
}

func (s *server) deletePushDevice(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	m := member(r)
	if err := s.st.DeletePushSub(r.Context(), m.Account, id, ""); err != nil {
		storeErr(w, err)
		return
	}
	s.hub.publishAccount(m.Account, liveEvent{Type: "changed", Topic: "push", Client: clientID(r)})
	w.WriteHeader(http.StatusNoContent)
}

// adminPush {on}: server-wide push (Beheer → Mededeling en server).
func (s *server) adminPush(w http.ResponseWriter, r *http.Request) {
	var req struct {
		On bool `json:"on"`
	}
	if !readJSON(w, r, &req) {
		return
	}
	err := s.st.SetPush(r.Context(), s.actor(r), req.On)
	if err == nil {
		s.hub.publishAll(liveEvent{Type: "changed", Topic: "push"})
	}
	s.done(w, err)
}
