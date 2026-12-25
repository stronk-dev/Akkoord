package store

import (
	"context"
	"net/url"
	"regexp"
	"strconv"
	"strings"
)

// One notice path table (A1 2C): where a notice lands. The bell, push, mail
// and search all read the path this table gives; nothing else decides it.
// The path is band-relative (no /b/{band}): the bell switches to the
// notice's band first, push and mail put /b/{band} in front.
//
// The path is stored on the notice the first time it is listed (for a band
// member that is the push dispatcher's read right after the notice is made,
// otherwise the bell), so a notice keeps the landing it was made with.
// Triggers clear it when a notice is refreshed in place (migration 0269_notice_path);
// notices made before then get theirs on their first read.

var (
	reLivePage    = regexp.MustCompile(`^/live/[1-9]\d*$`)
	reReleasePage = regexp.MustCompile(`^/scene/(?:bands/\d+/r/\d+|muzikanten/\d+(?:/r/\d+)?)$`)
	reBandRelease = regexp.MustCompile(`^/scene/bands/\d+/r/\d+$`)
	reRecPage     = regexp.MustCompile(`^/scene/(?:bands|muzikanten)/\d+/r/\d+(?:#releaseComments)?$`)
	reProblemPage = regexp.MustCompile(`^/hulp\?melding=\d+$`)
	reChannelPage = regexp.MustCompile(`^/scene/(?:bands|muzikanten)/\d+/bericht/\d+$`)
	rePleinPage   = regexp.MustCompile(`^/scene/(?:plein|onderwerp)/\d+$`)
	reAgendaPage  = regexp.MustCompile(`^/repetitie/\d+$`)
	reLessonPanel = regexp.MustCompile(`^/setlijsten/\d+\?lesbrief=1$`)
	reNight       = regexp.MustCompile(`^n\d{4}-\d{2}-\d{2}_(?:middag|avond|)_\d+$`)
	reDigits      = regexp.MustCompile(`^\d+$`)
	reDay         = regexp.MustCompile(`^\d{4}-\d{2}-\d{2}`)
)

func itoa(n int64) string { return strconv.FormatInt(n, 10) }

// EventPath: the planner on an event's day sheet, where its Kom je? is the
// first thing (planner.ts opens the event's month even when the day moved);
// without an event, the month. request: an invaller request on that event.
func EventPath(day string, id, request int64) string {
	base := "/planner"
	if m := reDay.FindString(day); m != "" {
		base += "/" + m[:7]
	}
	if id <= 0 {
		return base
	}
	p := base + "?event=" + itoa(id)
	if request > 0 {
		p += "&vraag=" + itoa(request)
	}
	return p
}

// AfspraakPath: the page of one rehearsal or gig (K47).
func AfspraakPath(id int64) string { return "/afspraak/" + itoa(id) }

// OpsPath: the place in Beheer that answers an operator notice
// (opsnotices.go). With one item of a queue waiting and its id in label, the
// item itself (Beheer marks it and scrolls to it); otherwise the open list.
func OpsPath(what, label string, count int) string {
	item := func(p string) string {
		if id, err := strconv.ParseInt(label, 10, 64); err == nil && id > 0 && count <= 1 {
			return p + "&item=" + label
		}
		return p
	}
	switch what {
	case "spotify":
		return "/beheer?tab=inrichten&view=spotify&focus=admSpotify"
	case "musicians", "requests":
		return "/beheer?tab=toelaten&view=aanvragen&category=open&focus=admReqs"
	case "reports":
		return item("/beheer?tab=moderatie&view=meldingen&category=open&focus=admReports")
	case "problems":
		return item("/beheer?tab=bewaken&view=problemen&category=open&focus=admProbs")
	case "plans":
		return item("/beheer?tab=plannen&focus=admPlanReqs")
	case "held":
		return "/beheer?tab=toelaten&view=uitnodigingen&focus=admHeld"
	case "jobs":
		return "/beheer?tab=bewaken&view=taken&jobs=failed&focus=admRuns"
	case "moves":
		return "/beheer?tab=bands&focus=admMoves"
	case "backup_none", "backup_stale":
		return "/beheer?tab=bewaken&focus=admBackup"
	case "backup_sheet":
		return "/beheer?tab=bewaken&focus=admBackup&row=recovery"
	case "disk":
		d := "db"
		if label != "" && strings.Trim(label, "abcdefghijklmnopqrstuvwxyz") == "" {
			d = label
		}
		return "/beheer?tab=bewaken&focus=admDisk-" + d
	case "machine":
		return "/beheer?tab=machines&focus=admMachSummary"
	case "version":
		return "/beheer?tab=bewaken&focus=admVersionCheck"
	case "backup_check", "backup_away", "backup_one_disk":
		return "/beheer?tab=bewaken&focus=admBackup"
	case "mail":
		return "/beheer?tab=inrichten&focus=admMailBox"
	case "frameworks":
		return "/beheer?tab=inrichten&focus=admFWBox"
	case "catalogue":
		return "/beheer?tab=inrichten&focus=admIndex"
	case "spotify_app":
		return "/beheer?tab=inrichten&view=spotify&focus=admSpotify"
	case "s3_down":
		return "/beheer?tab=machines&focus=admStorage"
	case "storage_full":
		if label == "S3" {
			return "/beheer?tab=machines&focus=admStorage"
		}
		return "/beheer?tab=machines&focus=admMachSummary"
	case "provider_key":
		return "/beheer?tab=inrichten&view=spotify&focus=admSpotify"
	case "update_ask":
		return "/beheer?tab=bewaken&focus=admUpdates"
	}
	return "/beheer"
}

// convPath: a conversation at its message; a band's or musician's channel
// post, or a plein, where those live.
func convPath(n Notice) string {
	if reChannelPage.MatchString(n.Page) || reAgendaPage.MatchString(n.Page) {
		return n.Page
	}
	p := "/overleg/" + itoa(n.Conv)
	if rePleinPage.MatchString(n.Page) {
		p = n.Page
	}
	if n.Message > 0 {
		p += "#m" + itoa(n.Message)
	}
	return p
}

// followPath: a band's or musician's release, live stream or post page.
func followPath(n Notice) string {
	switch {
	case reReleasePage.MatchString(n.Page):
		return n.Page
	case n.FollowBand != 0:
		return "/scene/bands/" + itoa(n.FollowBand)
	}
	return "/scene/muzikanten"
}

// NoticePath: where notice n lands (band-relative). A notice that asks
// something lands on the answer: a date ask on its Kom je? with the day
// part, a moved or changed date on its day sheet where Kom je? is asked
// again, an approval on the request, an operator call on the item.
func NoticePath(n Notice) string {
	vraag := ""
	if n.Request > 0 {
		vraag = "?vraag=" + itoa(n.Request)
	}
	// A remark about a song (G25 B10, J6): the song at that remark, its
	// popover open and a take's stretch ready in the dock.
	if n.Song > 0 && n.Remark > 0 && (n.Kind == "mention" || n.Kind == "reply" || n.Kind == "comment") {
		return "/liedjes/" + itoa(n.Song) + "?opmerking=" + itoa(n.Remark)
	}
	switch n.Kind {
	case "reminder":
		if n.Conv > 0 { // a vote on an open proposal
			return "/overleg/onderwerpen?onderwerp=" + itoa(n.Conv)
		}
		if n.Event > 0 && (n.What == "ochtend" || n.What == "middag" || n.What == "avond") {
			return EventPath(n.Day, n.Event, 0) + "&antwoord=" + n.What
		}
		return EventPath(n.Day, n.Event, 0)
	case "crew":
		state, id, _ := strings.Cut(n.What, ":")
		switch {
		case state == "seat":
			return "/band/leden#vastecrew"
		case state == "accepted":
			return "/ik?crew=0"
		case !reDigits.MatchString(id):
			return "/ik"
		case state == "host" && n.Event > 0:
			return EventPath(n.Day, n.Event, 0) + "&crew=" + id
		}
		return "/ik?crew=" + id
	case "event":
		if n.Event <= 0 { // deleted: the day it was on
			if reDay.MatchString(n.Day) {
				return EventPath(n.Day, 0, 0) + "?dag=" + n.Day[:10]
			}
			return "/planner"
		}
		switch {
		case strings.HasPrefix(n.What, "samen"): // one evening, two bands: its agreement card (E80)
			return AfspraakPath(n.Event) + "?afspraken=1"
		case n.What == "set", n.What == "playing", n.What == "notplaying":
			// The set, or who plays: on the gig's own page (S87, E14).
			return AfspraakPath(n.Event)
		}
		day := n.Day
		if n.What == "moved" && n.NewDay != "" {
			day = n.NewDay
		}
		return EventPath(day, n.Event, 0)
	case "invullen": // a bandmate filled in your answer (E12): your Kom je? on that day sheet
		return EventPath(n.Day, n.Event, 0)
	case "comment": // a take at that comment (S81): seek to it, mark it
		if n.Recording <= 0 {
			break
		}
		p := "/opnames/" + itoa(n.Recording)
		if n.At2 != nil {
			p += "?t=" + strconv.FormatFloat(*n.At2, 'f', -1, 64)
		}
		if n.Message > 0 {
			p += "#m" + itoa(n.Message)
		}
		return p
	case "lesinbox": // a pupil's take: its take page; a full link: its lesbrief panel (S98 P5)
		if n.What == "full" {
			if reLessonPanel.MatchString(n.Page) {
				return n.Page
			}
			return "/setlijsten"
		}
		if n.Recording > 0 {
			return "/opnames/" + itoa(n.Recording)
		}
		return "/opnames"
	case "judge":
		if n.Night != "" {
			return "/opnames/sessie/" + url.PathEscape(n.Night) + "?beoordelen=1"
		}
	case "take": // new takes of a night (W31): the newest on the evening strip, as Sinds je laatste keer opens it
		switch {
		case n.Recording > 0 && n.Event > 0:
			return AfspraakPath(n.Event) + "?fase=erna&take=" + itoa(n.Recording)
		case n.Recording > 0:
			return "/opnames/" + itoa(n.Recording)
		}
		return "/opnames"
	case "fotos":
		if reNight.MatchString(n.Night) {
			return "/opnames/album/" + n.Night
		}
	case "approval":
		if n.OneLid { // the query before the anchor, or the page never sees it
			return "/band/instellingen" + vraag + "#toegang"
		}
		return "/band/leden" + vraag
	case "aanvraag":
		if n.What == "binnen" {
			return "/band/leden#wacht"
		}
		return "/band/leden"
	case "plan":
		return "/band/instellingen#plan"
	case "roles":
		return "/band/leden#bezetting"
	case "lid":
		return "/band"
	case "videoweg": // video the admin gave up when Frameworks was gone (fwgone.go)
		return "/opnames"
	case "invaller":
		return "/band/leden"
	case "stil": // that member's card in Leden (drift.go)
		if n.SubjectID > 0 {
			return "/band/leden?lid=" + itoa(n.SubjectID) + "&stil=" + url.QueryEscape(n.Day)
		}
		return "/band/leden"
	case "release":
		if reBandRelease.MatchString(n.Page) {
			return n.Page
		}
		return "/band/bandpagina#uitgaven"
	case "opheffen":
		return "/band/instellingen#opheffen"
	case "bemiddeling": // the ask card on Vandaag (mediation.go)
		return "/vandaag"
	case "leerlijst":
		return "/oefenen"
	case "plein":
		switch {
		case n.What == "admin" || strings.HasPrefix(n.What, "admin:"):
			return "/beheer?tab=moderatie&view=pleinen"
		case n.Plein > 0 && (n.What == "report" || strings.HasPrefix(n.What, "report:")):
			return PleinPage(n.Plein) + "#meldingen"
		case n.Plein > 0:
			return PleinPage(n.Plein)
		}
		return "/scene/pleinen"
	case "connect":
		return "/scene/bands"
	case "space":
		if n.Space > 0 {
			return "/overleg/ruimte/" + itoa(n.Space)
		}
	case "scene-event":
		if n.What == "series" && n.Event > 0 {
			return "/scene/" + itoa(n.Event) + "#meespelen"
		}
	case "scene-inval":
		if n.What == "kan" { // the asking band's planner, at the request
			return EventPath(n.Day, n.Event, n.Request)
		}
		return "/scene" + vraag
	case "scene-wbw":
		if n.What == "verrekenen" || n.What == "betaald" { // that band's Geld
			return "/band/geld"
		}
		if n.Expense > 0 {
			return "/ik/geld?uitgave=" + itoa(n.Expense)
		}
		return "/ik/geld"
	case "scene-prikbord":
		if n.Post > 0 {
			return "/scene/prikbord/" + itoa(n.Post)
		}
		return "/scene/prikbord"
	case "scene-aanhang":
		return "/scene/luisteren"
	case "scene-live":
		if reLivePage.MatchString(n.Page) {
			return n.Page
		}
		return followPath(n)
	case "scene-credit", "scene-release", "scene-post":
		return followPath(n)
	case "scene-rec", "scene-release_comment":
		if reRecPage.MatchString(n.Page) {
			return n.Page
		}
		return followPath(n)
	case "scene-spotify":
		return "/ik/instellingen#diensten"
	case "scene-server":
		return OpsPath(n.What, n.Band, n.Count)
	case "scene-problem": // an admin answered your problem report (S86)
		if reProblemPage.MatchString(n.Page) {
			return n.Page
		}
		return "/hulp"
	case "scene-videoweg": // a musician's own video the admin gave up when Frameworks was gone (fwgone.go)
		return "/ik/opnames"
	case "scene-vraag":
		return "/ik/muzikantkaart#mkVragen"
	case "scene-bemiddeling":
		if n.Request > 0 {
			return "/bemiddeling?aanvraag=" + itoa(n.Request)
		}
		return "/bemiddeling"
	case "scene-digest":
		return "/ik#week"
	}
	if strings.HasPrefix(n.Kind, "scene-") && n.Conv == 0 {
		if n.Event > 0 {
			return "/scene/" + itoa(n.Event)
		}
		return "/scene"
	}
	if n.Conv > 0 {
		return convPath(n)
	}
	if rePleinPage.MatchString(n.Page) {
		return n.Page
	}
	return "/overleg"
}

// storedPath: a notice whose landing is worked out again at every read,
// because what it points at moves while it lives (the latest live release
// of a band you follow, a premiere that becomes a release), keeps no path.
func storedPath(kind string) bool {
	return kind != "scene-release" && kind != "scene-live"
}

// settlePaths gives every listed notice its path: the stored one, or the
// table's, which is then stored (table notices or scene_notices; ids as the
// rows have them).
func (s *Store) settlePaths(ctx context.Context, table string, ns []*Notice, stored map[int64]string) {
	for _, n := range ns {
		id := n.ID
		if id < 0 {
			id = -id
		}
		if p := stored[id]; p != "" && storedPath(n.Kind) {
			n.Path = p
			continue
		}
		n.Path = NoticePath(*n)
		if storedPath(n.Kind) {
			s.DB.ExecContext(ctx, `UPDATE `+table+` SET path = ? WHERE id = ? AND path IS NULL`, n.Path, id)
		}
	}
}
