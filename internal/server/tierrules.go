package server

import (
	"slices"

	"github.com/stronk-dev/akkoord/internal/store"
)

// What an invaller may do, as one list (band leader's decision, 20 Dec 2026;
// DESIGN §10.2, the table "Lid and invaller"). Every rule names what it
// covers and whether an invaller has it; a lid has every rule. The server
// gate (lidGate in tiers.go: the routes of every rule an invaller lacks) and
// the client (/api/me "may", read by may() in web/src/app/core.ts and
// tiers.ts) both come from this table, and handler checks that depend on
// the request body ask tierMay. Aanhang, wacht and oud-lid have their own
// allow-lists in tiers.go and none of these rules.
//
//   - muziek: full musical access. Everything not listed under a lid-only
//     rule is open to an invaller (songs with lyrics, setlists, planning and
//     proposing, practice, recordings, Overleg but "Alleen leden"); the
//     routes below are a sample the tests pin.
//   - oefenruimte: booking a slot in the shared rehearsal room (and
//     removing the band's own slot); renting, sharing, codes and the room's
//     list stay band management.
//   - bandnaam: the band's name and logo.
//   - bandagenda: the band's calendar feed (band ics). The invaller's own
//     feed is Ik → Agenda (/api/me/agenda/feed), an account route.
//   - beheer: everything else that manages the band.
//
// A coach (band leader's decision C25, 22 Dec 2026; DESIGN §10.2 "Coach")
// is an invaller with a label: a coach across bands, adults only, who reads
// the band's songs, sets and shared recordings and comments, but never
// votes, sees no money and changes no line-up. Three rules are split out of
// the invaller's musical access for that, each an invaller's and not a
// coach's:
//   - stemmen: voting on proposals, Kiezen and decisions;
//   - geld: the band's pot (the invaller's own lines and Betaald) and the
//     gage proposals; Wie betaalde wat stays the person's at an evening
//     they went to, and a coach is never a candidate on the band's side;
//   - bezetting: usual roles, a song's Bezetting and a date's line-up.
//
// oefenruimte is not a coach's either. One rule goes the other way: lesbrief
// is not an invaller's but is a coach's (a coach teaches; band leader's
// decision, 23 Dec 2026). coachGate holds the routes of every rule a coach
// lacks, coachPlusGate those of a lid-only rule a coach has; memberMay and
// memberAllows answer for a member with the label.
type tierRule struct {
	Key      string   // stable key, sent in /api/me "may"
	Dutch    string   // what it is, as the app says it
	Invaller bool     // an invaller has this rule (a lid has every rule)
	Coach    bool     // a coach (an invaller with the label) has this rule too
	Routes   []string // ServeMux patterns; for a lid-only rule, lidGate
}

const (
	ruleMuziek      = "muziek"
	ruleOefenruimte = "oefenruimte"
	ruleBandnaam    = "bandnaam"
	ruleBandagenda  = "bandagenda"
	ruleBeheer      = "beheer"
	ruleStemmen     = "stemmen"
	ruleGeld        = "geld"
	ruleBezetting   = "bezetting"
	ruleLesbrief    = "lesbrief"
)

var tierRules = []tierRule{
	{Key: ruleMuziek, Invaller: true, Coach: true, Dutch: "Volledige muzikale toegang: liedjes met tekst, setlijsten, plannen en voorstellen, oefenen, opnames en overleg",
		Routes: []string{"GET /api/songs/{id}", "PUT /api/songs/{id}", "POST /api/songs/cuename", "POST /api/songs", "POST /api/setlists", "PUT /api/setlists/{id}", "POST /api/setlists/{id}/copy", "POST /api/planner/events",
			"PUT /api/planner/availability", "GET /api/practice", "POST /api/recordings", "GET /api/stageplot", "POST /api/threads",
			// A change proposal (decision.go): an invaller or coach offers only a
			// key change from the Proberen bar (J11, S66), sees only their own and
			// may withdraw or mute it; every other kind and action stays a lid's.
			"POST /api/threads/change", "POST /api/threads/{id}/decision"}},
	{Key: ruleStemmen, Invaller: true, Dutch: "Stemmen over voorstellen en besluiten",
		Routes: []string{"POST /api/threads/{id}/vote", "POST /api/convs/{id}/vote", "DELETE /api/threads/{id}/vote/{member}"}},
	// Wie betaalde wat (wbw.go) is the person's at an evening they went to,
	// like aanhang's; a coach is never a candidate for the band's own side
	// (store: coach = 0).
	{Key: ruleGeld, Invaller: true, Dutch: "De pot van de band: je eigen regels, Betaald en gages",
		Routes: []string{"GET /api/pot", "POST /api/pot/settlements/{id}/paid", "GET /api/pot/gage"}},
	{Key: ruleBezetting, Invaller: true, Dutch: "Wie wat speelt: je vaste rollen, de bezetting van een liedje en van een datum",
		Routes: []string{"PUT /api/planner/roles", "PUT /api/songroles/{id}", "PUT /api/planner/events/{id}/lineup", "POST /api/planner/events/{id}/lineup/take", "POST /api/planner/events/{id}/lineup/ask"}},
	{Key: ruleOefenruimte, Invaller: true, Dutch: "Een slot in de gedeelde oefenruimte boeken",
		Routes: []string{"GET /api/rooms", "GET /api/rooms/{id}", "POST /api/rooms/{id}/bookings", "DELETE /api/rooms/{id}/bookings/{booking}"}},
	// Lesbrief links (lesbrief.go): a teacher shares a setlist with pupils and
	// parents. A lid's, and a coach's (band leader's decision, 23 Dec 2026):
	// the coach puts only their own recordings on it and withdraws or
	// changes only the links they made; a plain invaller makes none.
	{Key: ruleLesbrief, Invaller: false, Coach: true, Dutch: "Een lesbrief maken: de set als link voor leerlingen, zonder account",
		Routes: []string{"GET /api/setlists/{id}/lesbrief", "POST /api/setlists/{id}/lesbrief", "PUT /api/setlists/{id}/lesbrief/{ref}", "DELETE /api/setlists/{id}/lesbrief/{ref}",
			"PUT /api/setlists/{id}/lesbrief/{ref}/oefenen", "POST /api/setlists/{id}/lesbrief/voorbeeld",
			"PUT /api/setlists/{id}/lesbrief/{ref}/inbox", "GET /api/setlists/{id}/lesbrief/{ref}/inbox", // Opnames van leerlingen (lessoninbox.go): the maker only
			"DELETE /api/setlists/{id}/lesbrief/{ref}/inbox/pupils/{pupil}", "POST /api/setlists/{id}/lesbrief/{ref}/inbox/pupils/{pupil}/block"}},
	{Key: ruleBandnaam, Dutch: "De bandnaam en het logo wijzigen",
		Routes: []string{"PATCH /api/band", "PUT /api/band/logo", "DELETE /api/band/logo"}},
	{Key: ruleBandagenda, Dutch: "De agenda-link van de band (band-ics) maken, delen of intrekken",
		Routes: []string{"POST /api/planner/feed", "DELETE /api/planner/feed"}},
	{Key: ruleBeheer, Dutch: "Bandbeheer: uitnodigen, goedkeuren, rollen en instellingen van de band, geld, links naar buiten, ruimtes en verbindingen met andere bands",
		Routes: []string{
			"GET /api/gear", "POST /api/gear",
			// Klaar na repetities (M24): how many rehearsal evenings make a song Klaar, a band setting.
			"PUT /api/band/klaar-na",
			// The band's setup (PERSONAS R5: full musical access, no band
			// management): the roles a day needs to be complete, the Podiumplan and
			// its public links. An invaller reads them (GET) and fills in their own
			// roles (PUT /api/planner/roles).
			"PUT /api/planner/required", "PUT /api/stageplot", "POST /api/stageplot/links", "DELETE /api/stageplot/links/{ref}",
			// Zichtbaarheid of a band event (social.go putScene: who sees it, the
			// scene settings) is a lid's call. Editing, moving and deleting the
			// planner event is a lid's, or the invaller's who planned it
			// (store.MayManageEvent in planner.go).
			"PUT /api/scene/events/{id}",
			// Event brief links (brief.go): what leaves the band about a gig is a lid's call.
			"GET /api/planner/events/{id}/briefs", "POST /api/planner/events/{id}/briefs", "DELETE /api/planner/events/{id}/briefs/{ref}",
			// What the band needs from a room (needs.go): a substitute reads the list
			// and sets only what they bring.
			"PUT /api/planner/events/{id}/needs", "POST /api/planner/events/{id}/needs/asked", "PUT /api/needs/profile",
			"GET /api/planner/events/{id}/venue", "PUT /api/planner/events/{id}/venue", "GET /api/needs/tasks", "PUT /api/rooms/{id}/gear",
			"POST /api/threads/part",
			"GET /api/crew/seats", "POST /api/crew/seats",
			"POST /api/invites", "GET /api/links", "DELETE /api/links/{ref}",
			"POST /api/requests/{id}", "DELETE /api/members/{id}", "PUT /api/members/{id}/tier",
			"POST /api/approvals/{id}",
			// Personal invites (DESIGN §6.1): who came in, and Toch weigeren within 24 hours.
			"GET /api/personal-joins", "POST /api/personal-joins/{id}/refuse",
			// Claiming a seat (seatclaim.go): a lid hands one person the code for one seat.
			"POST /api/members/{id}/seat-claim",
			"PUT /api/planner/lineup",  // the standing line-up (eventlineup.go); a date's own line-up follows MayManageEvent
			"PUT /api/band/repertoire", // Repertoire-overlap tonen (repertoire.go)
			"PUT /api/directory/profile", "POST /api/connections", "POST /api/connections/{id}", "POST /api/blocks", "DELETE /api/blocks/{id}",
			"POST /api/spaces", "PUT /api/spaces/{id}", "POST /api/spaces/{id}/leave", "POST /api/spaces/{id}/invites", "POST /api/space-invites/{token}",
			"PUT /api/spaces/{id}/items/{item}/copyable",
			"DELETE /api/songs/{id}/versions/{vid}", // Oude versies are deleted by a lid (versions.go)
			// The band page and its public version (bandpage.go). My own name on it
			// (PUT /api/band/page/name), reading it and the Muzikantkaart are lid and invaller.
			"PUT /api/band/page", "PUT /api/band/page/gigs/{id}", "PUT /api/band/page/takes/{id}", "GET /api/band/page/takes",
			"GET /api/band/presskit", "PUT /api/band/presskit", // the press kit (presskit.go): what leaves the band for venues is a lid's call
			// The group photo next to the logo, and a visitor's question from the public page (Weghalen).
			"PUT /api/band/photo", "DELETE /api/band/photo", "DELETE /api/band/vragen/{id}",
			// Its answer on the visitor's status page and Maak er een optreden van (questionstatus.go).
			"POST /api/band/vragen/{id}/antwoord", "POST /api/band/vragen/{id}/optreden",
			// Releases (releases.go): only lids release, edit and withdraw for the band.
			"GET /api/band/releases/audience", "GET /api/band/releases/drafts", "POST /api/band/releases/drafts",
			"PUT /api/band/releases/drafts/{id}/edit", "DELETE /api/band/releases/drafts/{id}",
			"GET /api/band/releases/public-page", "GET /api/band/releases/prefill/{id}", "GET /api/band/releases", "POST /api/band/releases", "PUT /api/band/releases/{id}", "PUT /api/band/releases/{id}/cover",
			"GET /api/band/releases/secret-links/{id}", "POST /api/band/releases/secret-links/{id}", "DELETE /api/band/releases/secret-links/{id}/{ref}",
			"GET /api/band/numbers", // plays per week and the follower total, never who (numbers.go)
			// The band's channel (posts.go): only lids post, edit, switch replies and hide.
			"POST /api/band/posts", "PUT /api/band/posts/{id}", "DELETE /api/band/posts/{id}", "GET /api/band/posts/log",
			"POST /api/posts/{id}/replies/{msg}/hide",
			"PUT /api/recordings/archive", "PUT /api/nights/{id}/archive", // archiving an evening is a lid's call (16 Dec)
			// The pot (pot.go): an invaller only reads their own lines (store.PotView)
			// and books room slots; money is a lid's call.
			"POST /api/pot/entries", "PUT /api/pot/entries/{id}", "DELETE /api/pot/entries/{id}", "GET /api/pot/export",
			// Verrekenen: a lid sends the transfers and withdraws them; the receiver
			// (an invaller too) marks their own Betaald (POST …/paid, open to both).
			"POST /api/pot/verrekenen", "DELETE /api/pot/settlements/{id}",
			"GET /api/shared-costs", "GET /api/shared-costs/candidates", "POST /api/shared-costs", "POST /api/shared-costs/{id}/accept",
			"POST /api/shared-costs/{id}/decline", "DELETE /api/shared-costs/{id}",
			"POST /api/rooms", "POST /api/rooms/join", "PUT /api/rooms/{id}", "POST /api/rooms/{id}/code", "POST /api/rooms/{id}/leave", "POST /api/rooms/{id}/rent",
			"PUT /api/wbw/threshold", // the band's red flag in Wie betaalde wat
			"GET /api/reclaims", "POST /api/members/{id}/reclaim", "POST /api/reclaims/{id}/approve", "POST /api/reclaims/{id}/code",
			"PUT /api/members/{id}/invaller", // an invaller's end date (invallerend.go)
			// Band transitions (lineup.go): Leerlijsten, resting, the agreement.
			"POST /api/leerlijsten", "DELETE /api/leerlijsten/{id}", "GET /api/leerlijsten/liedjes", "GET /api/setlists/{id}/reserve-subs", "POST /api/rust/vote", "DELETE /api/rust/vote", "PUT /api/rust/directory",
			"PUT /api/afspraken", "POST /api/afspraken/{id}/vote",
			// In memoriam (memoriam.go): asking, confirming and withdrawing is a lid's call.
			"GET /api/memoriam", "POST /api/memoriam", "DELETE /api/memoriam/{id}",
			// Band opheffen (bandclose.go): every lid agrees; any lid says no or undoes it.
			"GET /api/band/opheffen", "POST /api/band/opheffen", "DELETE /api/band/opheffen",
			// Verhuizen (moveapp.go): a lid asks, a second lid confirms, any lid stops; on the
			// new server a lid says Klopt and makes the old links again.
			"POST /api/band/verhuizen", "POST /api/band/verhuizen/akkoord", "DELETE /api/band/verhuizen",
			"POST /api/band/verhuizen/klopt", "POST /api/band/verhuizen/klopt-niet",
			"GET /api/band/opnieuw-delen", "POST /api/band/opnieuw-delen/{id}", "DELETE /api/band/opnieuw-delen/{id}",
			"GET /api/band/export", "GET /api/export", // the whole band in one zip (export.go; /api/export is the old path)
			// Plan en gebruik (plans.go): the band's plan, use and a request for more.
			"GET /api/band/plan", "POST /api/band/plan/request", "DELETE /api/band/plan/request",
			// Sample songs (samples.go): what goes into the band's library is a lid's call.
			"POST /api/songs/samples", "DELETE /api/songs/samples",
			// The mediated evening (mediation.go): Boekbaar, answers, the band's card line, the gage.
			"PUT /api/band/boekbaar", "POST /api/band/bemiddeling/{id}", "POST /api/band/bemiddeling/{id}/confirm",
			"POST /api/band/bemiddeling/{id}/afzeggen", "POST /api/band/bemiddeling/{id}/organisator", "POST /api/pot/gage/{id}",
			// Invaller zoeken (invaller.go): asking the pool, picking who said
			// Kan, closing the search and the jam-oproep are for the band.
			"POST /api/planner/events/{id}/invaller", "POST /api/invaller/verzoeken/{id}/pick", "POST /api/invaller/verzoeken/{id}/prikbord", "POST /api/invaller/verzoeken/{id}/close",
			"POST /api/scene/events/{id}/oproep",
		}},
}

// lidOnly: the routes of every rule an invaller lacks (lidGate).
var lidOnly = func() []string {
	var out []string
	for _, r := range tierRules {
		if !r.Invaller {
			out = append(out, r.Routes...)
		}
	}
	return out
}()

// coachOnly: the routes of every rule a coach lacks (coachGate, tiers.go).
var coachOnly = func() []string {
	var out []string
	for _, r := range tierRules {
		if !r.Coach {
			out = append(out, r.Routes...)
		}
	}
	return out
}()

// coachPlus: the routes of every rule a coach has and a plain invaller
// lacks (coachPlusGate, tiers.go): lidGate refuses them to an invaller, and
// memberAllows lets a coach through.
var coachPlus = func() []string {
	var out []string
	for _, r := range tierRules {
		if r.Coach && !r.Invaller {
			out = append(out, r.Routes...)
		}
	}
	return out
}()

// isCoach: m is an invaller with the coach label.
func isCoach(m store.Member) bool { return m.Coach && m.Tier == store.TierInvaller }

// memberMay: tierMay for member m, with the coach label.
func memberMay(m store.Member, key string) bool {
	if !isCoach(m) {
		return tierMay(m.Tier, key)
	}
	i := slices.IndexFunc(tierRules, func(r tierRule) bool { return r.Key == key })
	return i >= 0 && tierRules[i].Coach
}

// memberMayList: the rule keys member m has, for /api/me "may".
func memberMayList(m store.Member) []string {
	out := []string{}
	for _, r := range tierRules {
		if memberMay(m, r.Key) {
			out = append(out, r.Key)
		}
	}
	return out
}

// tierMay: does this tier have rule key? A lid has every rule, an invaller
// those marked Invaller, any other tier none. For a member who may carry
// the coach label, ask memberMay.
func tierMay(tier, key string) bool {
	switch tier {
	case store.TierLid:
		return true
	case store.TierInvaller:
		i := slices.IndexFunc(tierRules, func(r tierRule) bool { return r.Key == key })
		return i >= 0 && tierRules[i].Invaller
	}
	return false
}

// tierMayList: the rule keys this tier has, for /api/me "may".
func tierMayList(tier string) []string {
	out := []string{}
	for _, r := range tierRules {
		if tierMay(tier, r.Key) {
			out = append(out, r.Key)
		}
	}
	return out
}
