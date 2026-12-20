package server

import (
	"errors"
	"net/http"
	"strconv"
	"strings"

	"github.com/stronk-dev/akkoord/internal/store"
)

// Membership tiers on the server (store/tiers.go has the model and the
// approval rule). Enforcement is default-deny and sits in front of every
// member handler (auth → tierAllows):
//
//   - lid: everything.
//   - invaller: everything but band management (lidOnly below). The
//     "Alleen leden" talk is hidden by the audience rule (store.TierSees).
//   - aanhang: only the routes in aanhangRoutes. Nothing that carries song
//     text is on it (songs, sheets, setlists, practice, ink, played, agenda,
//     spaces, share links, song copies): AGENTS rule 1 holds by construction
//     for every endpoint added later too. The allowed routes filter what they
//     return: the planner (gigs only, setlist titles, no notes or answers),
//     recordings (store.CanSee / visibleSQL: takes marked for aanhang),
//     conversations (the audience rule: the Aanhang channel and private ones
//     without anchors), photos and videos (mayViewMedia: nights marked for
//     aanhang), cards (no band material), search (gigs and their
//     conversations), notices, the live channel (liveFor).
//   - wacht: only the person's own things (personalRoutes) until a second
//     lid approves.
//   - oud-lid: a former member (lineup.go): their own things, and only
//     oudLidRoutes: the afscheidsmap (their own recordings and photos, when
//     the band left it open: store.CanSee and sees check that), the
//     Bandafspraken, and of a resting band the Kroniek and Wekken.
////   - the home (store/home.go): homeRoutes are the account's, not the
//     band's: the Muzikantkaart, the Prikbord, the person's side of the
//     invallerlijst and Gesprekken. Lid and invaller reach them as before;
//     anyone else whose account has a home (ever let in: a membership in
//     any tier but wacht, now or before) reaches them as the person (store.TierHome, no
//     band: homeMember), so aanhang and a former member keep them. A route
//     of a conversation or message passes only for the account's own
//     Gesprek or a plein. Someone who only ever waited gets none of it.
//     The pleinen open to everyone are part of the home (as for aanhang).
//   - in no band at all (store.TierNone): Ik (bandlessRoutes), and the
//     person's own Gesprekken (bandlessGesprekRoutes), which need no band;
//     an account ever let in (store.HasHome: accounts.let_in_at) also keeps
//     the whole home, as the person with no member id (homeMember).
//
//	POST /api/band/leave                 aanhang: Niet meer volgen; wacht: Verzoek intrekken → {signed_out}

//	GET  /api/approvals                 open tier requests (a lid: the band's; else: my own)
//	POST /api/approvals/{id}  {approve}  lid other than the asker; the asker may withdraw
//	PUT  /api/members/{id}/tier {tier}   lid; a raise may answer 202 {pending: true}
//	PUT  /api/recordings/{id}/aanhang {on}  a published take; its uploader or a lid

// gateRule marks a route in a gate mux; only its pattern matters.
type gateRule struct{}

func (gateRule) ServeHTTP(http.ResponseWriter, *http.Request) {}

func gateMux(patterns ...[]string) *http.ServeMux {
	mux := http.NewServeMux()
	for _, ps := range patterns {
		for _, p := range ps {
			mux.Handle(p, gateRule{})
		}
	}
	return mux
}

// personalRoutes: the person's own account, settings and devices, and the
// band's name and logo (the waiting screen).
var personalRoutes = []string{
	"GET /api/me", "PATCH /api/me", "GET /api/me/settings", "PUT /api/me/settings", "GET /api/me/agenda",
	// The start page (start.go): every row comes from a sub-request through these same gates.
	"GET /api/me/start",
	// Ik → Overzicht (overzicht.go): the account's own figures; lists come from sub-requests through these gates.
	"GET /api/me/overzicht",
	// The personal agenda feed (agendafeed.go): the account's own link; each band filters by its tier.
	"GET /api/me/agenda/feed", "POST /api/me/agenda/feed", "DELETE /api/me/agenda/feed",
	"GET /api/account", "DELETE /api/devices/{ref}", "POST /api/devices", "POST /api/account/preview", "POST /api/account/activate",
	"POST /api/account/link-code", "POST /api/account/link", "POST /api/pair/approve", "POST /api/logout",
	"GET /api/bands", "POST /api/bands", "GET /api/live", "POST /api/live", "GET /api/band", "GET /api/band/logo",
	"GET /api/approvals", "GET /api/requests", "PUT /api/members/{id}/avatar", "DELETE /api/members/{id}/avatar",
	// Signing in and security (credentials.go, reclaim.go): the person's own.
	"POST /api/account/reauth", "POST /api/account/reauth/options", "POST /api/account/reauth/passkey",
	"POST /api/passkeys/options", "POST /api/passkeys", "DELETE /api/passkeys/{id}", "PUT /api/account/password", "DELETE /api/account/password",
	"GET /api/account/alerts", "POST /api/account/alerts/seen", "POST /api/reclaims/{id}/cancel",
	// Getting the account back (recover.go): stopping a return code, "Ik had al een account", "Vraag je plek terug".
	"POST /api/account/recoveries/{id}/stop", "POST /api/account/return", "POST /api/account/return/options", "POST /api/account/return/passkey",
	"GET /api/reclaim/others", "POST /api/reclaim/others/{band}/ask",
	// Ik → Privacy (trust.go): the person's own blocks, contact settings and requests.
	"GET /api/me/privacy", "PUT /api/me/privacy", "GET /api/person-blocks", "POST /api/person-blocks", "DELETE /api/person-blocks/{member}",
	"GET /api/contact", "DELETE /api/contact/{id}",
	// Browser notifications (push.go): the person's own devices.
	"GET /api/push", "PUT /api/push", "DELETE /api/push", "GET /api/push/devices", "DELETE /api/push/devices/{id}",
	// Data rights (datarights.go): the person's own export, deleting the account, Probleem melden.
	"GET /api/account/export", "GET /api/account/delete", "POST /api/account/delete", "POST /api/problems",
	// In memoriam (memoriam.go): the person themselves undoes a mark, whatever their tier there.
	"POST /api/account/memoriam/{id}/undo",
	// Moment cards (moments.go): the person's own switch and their own cards' state.
	"GET /api/me/momenten", "PUT /api/me/momenten", "POST /api/momenten/done",
	// Leaving as aanhang, or withdrawing a wait (leaveBand); the handler refuses other tiers.
	"POST /api/band/leave",
	// Ik → Instellingen → Diensten (spotify.go): the person's own Spotify link.
	"GET /api/spotify", "POST /api/spotify/link", "DELETE /api/spotify/link",
}

// homeRoutes: the account's own scene tools (see the top of this file).
// Each handler acts for the person: nothing of the open band is reachable
// through them for TierHome (no band posts, no Interesse, no spaces).
var homeRoutes = []string{
	// The Muzikantkaart (bandpage.go).
	"GET /api/me/muzikantkaart", "PUT /api/me/muzikantkaart", "GET /api/muzikanten", "GET /api/muzikanten/{id}/photo",
	// Nummers die ik ken under the card (per account; its overlap rides on the
	// invaller and prikbord answers the home gives).
	"GET /api/me/repertoire", "POST /api/me/repertoire", "DELETE /api/me/repertoire/{id}", "DELETE /api/me/repertoire",
	"GET /api/muzikanten/{id}", // the page per musician (U65): the card, its sample and the bands' posts, as the person
	// Own recordings on the card (cardrec.go, U71): the person's own, and Zo klinkt het by the card's rule.
	"GET /api/me/opnames", "POST /api/me/opnames", "PUT /api/me/opnames/{id}", "DELETE /api/me/opnames/{id}",
	"PUT /api/me/opnames/{id}/chunk", "POST /api/me/opnames/{id}/complete", "GET /api/me/opnames/{id}/audio",
	"DELETE /api/me/muzikantkaart", "GET /api/muzikanten/{id}/opname",
	// Volgen (following.go): a musician or a band, as the person; private.
	"PUT /api/muzikanten/{id}/follow", "PUT /api/scene/follow/{id}",
	// The Prikbord (prikbord.go): the person's side (prikMay refuses band actions).
	"GET /api/prikbord", "GET /api/prikbord/mine", "GET /api/prikbord/{id}", "POST /api/prikbord", "PUT /api/prikbord/{id}",
	"POST /api/prikbord/{id}/renew", "POST /api/prikbord/{id}/close", "POST /api/prikbord/{id}/react", "DELETE /api/prikbord/{id}/react",
	"POST /api/prikbord/{id}/interest/{iid}",
	"GET /api/prikbord-searches", "POST /api/prikbord-searches", "PUT /api/prikbord-searches/{id}", "DELETE /api/prikbord-searches/{id}",
	// The invallerlijst (invaller.go): the opt-in and the questions I was asked.
	"GET /api/me/invaller", "PUT /api/me/invaller", "GET /api/invaller/vragen", "POST /api/invaller/vragen/{id}",
	// Gesprekken (gesprekken.go): the list, and a conversation or message
	// only of the account's own Gesprek (homeConv).
	"GET /api/gesprekken",
	"GET /api/convs/{id}", "GET /api/convs/{id}/messages", "GET /api/convs/{id}/people", "POST /api/convs/{id}/seen", "POST /api/convs/{id}/messages",
	"GET /api/messages/{id}", "PUT /api/messages/{id}", "DELETE /api/messages/{id}", "POST /api/messages/{id}/reactions",
	// Releases (releases.go): a band's releases and a release page, as the
	// person (store.ReleaseVisible decides per account: aanhang of the band
	// see its aanhang releases, everyone else signed in its scene releases).
	"GET /api/directory/{id}/channel", "GET /api/releases/{id}", "GET /api/releases/{id}/audio", "GET /api/releases/{id}/cover",
	"GET /api/releases/{id}/download",
	// A band's channel (posts.go): reading a post as the person. Replying
	// goes through POST /api/convs/{id}/messages from a band the person is in.
	"GET /api/posts/{id}",
	// Contact requests to the person (trust.go): the list and the answer
	// (a request from a musician's page reaches a card holder in no band).
	"GET /api/contact", "POST /api/contact/{id}",
	// Pleinen (pleinen.go): those open to everyone, as the person (store.pleinVisible
	// and TierSees treat thuis as aanhang); reading and writing go through the
	// conversation routes above. No proposing, moderating or cards.
	"GET /api/pleinen", "POST /api/pleinen/{id}/join", "GET /api/pleinen/prefs", "PUT /api/pleinen/prefs", "GET /api/pleinen/digest",
	"GET /api/pleinen/{id}/messages/{msg}/scat", "GET /api/pleinen/{id}/messages/{msg}/audio",
	"GET /api/pleinen/{id}/messages/{msg}/avatar",
}

// aanhangRoutes: what aanhang may call besides personalRoutes. Every one of
// them filters its answer by tier; none returns song text.
var aanhangRoutes = []string{
	"GET /api/crew", "POST /api/crew", "POST /api/crew/preview",
	"GET /api/crew/{id}/plot", "GET /api/crew/{id}/media/{asset}",
	"GET /api/members", "GET /api/members/{id}/avatar", "GET /api/bands/resolve",
	"GET /api/planner", "GET /api/planner/unseen", "POST /api/planner/seen",
	"GET /api/search", "GET /api/notices", "POST /api/notices/seen",
	// Overleg: conversations go through CanSeeConversation (tier-aware).
	"GET /api/convs", "GET /api/convs/counts", "GET /api/convs/{id}", "GET /api/convs/{id}/messages", "GET /api/convs/{id}/people",
	"POST /api/convs/{id}/seen", "POST /api/convs/{id}/messages", "GET /api/messages/{id}", "PUT /api/messages/{id}",
	"DELETE /api/messages/{id}", "POST /api/messages/{id}/reactions",
	// Opnames: store.CanSee and visibleSQL admit only takes marked for aanhang.
	"GET /api/recordings", "GET /api/recordings/library", "GET /api/recordings/unread", "GET /api/recordings/caps",
	"GET /api/recordings/{id}", "GET /api/recordings/{id}/audio", "GET /api/recordings/{id}/peaks", "POST /api/recordings/{id}/seen",
	"GET /api/sessions/resolve", "GET /api/sessies", "GET /api/sessies/{id}", "POST /api/sessies/{id}/seen",
	// Foto's en video's: mayViewMedia admits only shared items of nights a lid
	// marked "Ook voor aanhang"; no uploads, sharing, deleting or settings.
	"GET /api/media", "GET /api/media/nights", "GET /api/media/marks", "GET /api/media/{id}", "GET /api/media/{id}/file",
	// Melden (trust.go): what aanhang can read, they can report.
	"POST /api/reports",
	// Releases and a band's channel (releases.go, posts.go): what the
	// release rule admits; a reply goes through POST /api/convs/{id}/messages.
	"GET /api/directory/{id}/channel", "GET /api/releases/{id}", "GET /api/releases/{id}/audio", "GET /api/releases/{id}/cover",
	"GET /api/releases/{id}/download", "GET /api/posts/{id}",
	// The scene (social.go): the hub agenda, Volgen, an event page trimmed to
	// the viewer and an RSVP as publiek (store.CheckCategory refuses meespelen
	// for an aanhang profile). No pool, songs or takes: those are for players.
	"GET /api/scene/agenda", "PUT /api/scene/follow/{id}", "GET /api/scene/events/{id}",
	"PUT /api/scene/events/{id}/rsvp", "DELETE /api/scene/events/{id}/rsvp",
	// Pleinen (pleinen.go): only those open to aanhang (store.Pleinen and
	// CanSeeConversation); no proposing, moderating or cards.
	"GET /api/pleinen", "POST /api/pleinen/{id}/join", "GET /api/pleinen/prefs", "PUT /api/pleinen/prefs", "GET /api/pleinen/digest",
	"GET /api/pleinen/{id}/messages/{msg}/scat", "GET /api/pleinen/{id}/messages/{msg}/audio",
	"GET /api/pleinen/{id}/messages/{msg}/avatar",
	// Wie betaalde wat (wbw.go): aanhang only at an event they went to (an
	// accepted answer: store.WbwAttendee), and their own balances.
	"GET /api/wbw", "GET /api/wbw/events/{id}", "POST /api/wbw/events/{id}/expenses", "PUT /api/wbw/expenses/{id}",
	"DELETE /api/wbw/expenses/{id}", "POST /api/wbw/payments", "POST /api/wbw/payments/{id}", "DELETE /api/wbw/payments/{id}",
}

// oudLidRoutes: what an oud-lid may call besides personalRoutes. Nothing
// current of the band: each handler filters further.
var oudLidRoutes = []string{
	"GET /api/afscheid", "GET /api/afscheid/takeaway",
	"GET /api/recordings/{id}", "GET /api/recordings/{id}/audio", "GET /api/recordings/{id}/peaks",
	"GET /api/media/{id}", "GET /api/media/{id}/file",
	"GET /api/afspraken", "GET /api/rust", "POST /api/rust/wake", "GET /api/kroniek",
}

// restGate: changes a resting or read-only band still takes: waking it,
// whether it shows in the directory meanwhile, and asking the operator for
// another plan (plans.go).
// Band opheffen (bandclose.go) too: a resting band can be closed, and a
// closing band is read-only until a lid undoes it. A resting band may still
// hand its pleinen to another band (pleinen.go).
var restGate = gateMux([]string{"POST /api/rust/wake", "PUT /api/rust/directory", "POST /api/band/plan/request", "DELETE /api/band/plan/request",
	"POST /api/band/opheffen", "DELETE /api/band/opheffen", "POST /api/pleinen/{id}/handover"})

// lidOnly: band management (invites, approvals, tiers, removal, the band's
// profile, links, the calendar feed, spaces and connections between bands).
var lidOnly = []string{
	"GET /api/gear", "POST /api/gear",
	// The band's setup (PERSONAS §2.3: full musical access, no band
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
	// Lesbrief links (lesbrief.go): a teacher shares a setlist with pupils and parents.
	"GET /api/setlists/{id}/lesbrief", "POST /api/setlists/{id}/lesbrief", "PUT /api/setlists/{id}/lesbrief/{ref}", "DELETE /api/setlists/{id}/lesbrief/{ref}",
	// What the band needs from a room (needs.go): a substitute reads the list
	// and sets only what they bring.
	"PUT /api/planner/events/{id}/needs", "POST /api/planner/events/{id}/needs/asked", "PUT /api/needs/profile",
	"GET /api/needs/tasks", "PUT /api/rooms/{id}/gear",
	"POST /api/threads/part", "POST /api/threads/{id}/decision",
	"PATCH /api/band", "PUT /api/band/logo", "DELETE /api/band/logo", "POST /api/invites", "GET /api/links", "DELETE /api/links/{ref}",
	"POST /api/requests/{id}", "DELETE /api/members/{id}", "POST /api/members/{id}/merge", "PUT /api/members/{id}/tier",
	"POST /api/approvals/{id}", "POST /api/planner/feed", "DELETE /api/planner/feed",
	"PUT /api/band/repertoire", // Repertoire-overlap tonen (repertoire.go)
	"PUT /api/directory/profile", "POST /api/connections", "POST /api/connections/{id}", "POST /api/blocks", "DELETE /api/blocks/{id}",
	"POST /api/spaces", "PUT /api/spaces/{id}", "POST /api/spaces/{id}/leave", "POST /api/spaces/{id}/invites", "POST /api/space-invites/{token}",
	"PUT /api/spaces/{id}/items/{item}/copyable",
	"DELETE /api/songs/{id}/versions/{vid}", // Oude versies are deleted by a lid (versions.go)
	// The band page and its public version (bandpage.go). My own name on it
	// (PUT /api/band/page/name), reading it and the Muzikantkaart are lid and invaller.
	"PUT /api/band/page", "PUT /api/band/page/gigs/{id}", "PUT /api/band/page/takes/{id}", "GET /api/band/page/takes",
	// The group photo next to the logo, and a visitor's question from the public page (Weghalen).
	"PUT /api/band/photo", "DELETE /api/band/photo", "DELETE /api/band/vragen/{id}",
	// Releases (releases.go): only lids release, edit and withdraw for the band.
	"GET /api/band/releases", "POST /api/band/releases", "PUT /api/band/releases/{id}", "PUT /api/band/releases/{id}/cover",
	"GET /api/band/numbers", // plays per week and the follower total, never who (numbers.go)
	// The band's channel (posts.go): only lids post, edit, switch replies and hide.
	"POST /api/band/posts", "PUT /api/band/posts/{id}", "DELETE /api/band/posts/{id}", "GET /api/band/posts/log",
	"POST /api/posts/{id}/replies/{msg}/hide",
	"PUT /api/recordings/archive", // archiving a session is a lid's call (16 Dec)
	"POST /api/pleinen/propose",   // a plein is proposed on behalf of the band
	// The pot (pot.go): an invaller only reads their own lines (store.PotView)
	// and books room slots; money is a lid's call.
	"POST /api/pot/entries", "PUT /api/pot/entries/{id}", "DELETE /api/pot/entries/{id}", "GET /api/pot/export",
	"GET /api/shared-costs", "GET /api/shared-costs/candidates", "POST /api/shared-costs", "POST /api/shared-costs/{id}/accept",
	"POST /api/shared-costs/{id}/decline", "DELETE /api/shared-costs/{id}",
	"POST /api/rooms", "POST /api/rooms/join", "PUT /api/rooms/{id}", "POST /api/rooms/{id}/code", "POST /api/rooms/{id}/leave", "POST /api/rooms/{id}/rent",
	"PUT /api/wbw/threshold", // the band's red flag in Wie betaalde wat
	"GET /api/reclaims", "POST /api/members/{id}/reclaim", "POST /api/reclaims/{id}/approve", "POST /api/reclaims/{id}/code",
	"PUT /api/members/{id}/invaller", // an invaller's end date (invallerend.go)
	// Band transitions (lineup.go): Leerlijsten, resting, the agreement.
	"POST /api/leerlijsten", "DELETE /api/leerlijsten/{id}", "GET /api/leerlijsten/liedjes", "POST /api/rust/vote", "DELETE /api/rust/vote", "PUT /api/rust/directory",
	"PUT /api/afspraken", "POST /api/afspraken/{id}/vote",
	// In memoriam (memoriam.go): asking, confirming and withdrawing is a lid's call.
	"GET /api/memoriam", "POST /api/memoriam", "DELETE /api/memoriam/{id}",
	// Band opheffen (bandclose.go): every lid agrees; any lid says no or undoes it.
	"GET /api/band/opheffen", "POST /api/band/opheffen", "DELETE /api/band/opheffen",
	"GET /api/band/export", "GET /api/export", // the whole band in one zip (export.go; /api/export is the old path)
	// Plan en gebruik (plans.go): the band's plan, use and a request for more.
	"GET /api/band/plan", "POST /api/band/plan/request", "DELETE /api/band/plan/request",
	// Sample songs (samples.go): what goes into the band's library is a lid's call.
	"POST /api/songs/samples", "DELETE /api/songs/samples",
	// The mediated evening (mediation.go): Boekbaar, answers, the band's card line, the gage.
	"PUT /api/band/boekbaar", "POST /api/band/bemiddeling/{id}", "POST /api/band/bemiddeling/{id}/confirm",
	"POST /api/band/bemiddeling/{id}/afzeggen", "POST /api/pot/gage/{id}",
}

var (
	// Server admin routes (admin.go) are the account's, in any band and any
	// tier; the handlers themselves answer 404 to non-admins.
	// ownRecRoutesList (ownrec.go): recordings and media without a band are
	// the account's own, whatever its tier anywhere, and in no band at all.
	wachtGate   = gateMux(personalRoutes, ownRecRoutesList, adminRoutes, mediatorRoutes)
	aanhangGate = gateMux(personalRoutes, ownRecRoutesList, adminRoutes, mediatorRoutes, aanhangRoutes)
	lidGate     = gateMux(lidOnly)
	oudLidGate  = gateMux(personalRoutes, ownRecRoutesList, adminRoutes, mediatorRoutes, oudLidRoutes)
	homeGate    = gateMux(homeRoutes)
	// An account in no band at all (store.TierNone): only Ik, and its Gesprekken.
	bandlessGate = gateMux(bandlessRoutes, ownRecRoutesList)
	gesprekGate  = gateMux(bandlessGesprekRoutes)
)

// bandlessGesprekRoutes: what an account in no band keeps besides Ik (route C,
// ownership step 3): its Gesprekken, read and written as the person, with
// the counts behind their dots and the bell (store.TalkCounts and
// AccountNotices need no band). A conversation or message route passes
// only for the account's own Gesprek (ownGesprek); reacting is a band
// member's (the store refuses it).
var bandlessGesprekRoutes = []string{
	"GET /api/gesprekken", "GET /api/convs/counts", "GET /api/notices", "POST /api/notices/seen",
	"GET /api/convs/{id}", "GET /api/convs/{id}/messages", "GET /api/convs/{id}/people", "POST /api/convs/{id}/seen", "POST /api/convs/{id}/messages",
	"GET /api/messages/{id}", "PUT /api/messages/{id}", "DELETE /api/messages/{id}",
}

// bandlessGesprek: r is one of bandlessGesprekRoutes, for account acct's own Gesprek.
func (s *server) bandlessGesprek(r *http.Request, acct int64) bool {
	_, pat := gesprekGate.Handler(r)
	return pat != "" && s.ownGesprek(r, pat, acct)
}

// ownGesprek: a route of pattern pat that names a conversation or message
// passes only for a Gesprek (1-on-1) of account acct; any other pattern passes.
func (s *server) ownGesprek(r *http.Request, pat string, acct int64) bool {
	conv, ok := patConv(r, pat, s)
	return !ok || conv > 0 && s.st.IsDirectOf(r.Context(), conv, acct)
}

// homeTalk: like ownGesprek, or a plein's conversation (the home's pleinen:
// the handlers check the plein's audience for tier thuis).
func (s *server) homeTalk(r *http.Request, pat string, acct int64) bool {
	conv, ok := patConv(r, pat, s)
	return !ok || conv > 0 && (s.st.IsDirectOf(r.Context(), conv, acct) || s.st.PleinOfConv(r.Context(), conv) != 0)
}

// patConv: the conversation a route of pattern pat names (a conversation or
// a message route), and whether it names one.
func patConv(r *http.Request, pat string, s *server) (int64, bool) {
	msg := strings.Contains(pat, "/api/messages/{id}")
	if !msg && !strings.Contains(pat, "/api/convs/{id}") {
		return 0, false
	}
	conv, _ := strconv.ParseInt(r.PathValue("id"), 10, 64)
	if msg {
		conv = s.st.MessageConv(r.Context(), conv)
	}
	return conv, true
}

// bandlessRoutes: what an account in no band may call (it stopped
// following its last band, or withdrew its only request, and stays signed
// in). Every handler here works on the account alone, never on a member or
// a band: who am I, sign-in and devices, settings, export and deleting.
var bandlessRoutes = []string{
	"GET /api/me", "GET /api/bands", "GET /api/me/settings", "PUT /api/me/settings", "POST /api/logout", "GET /api/me/start", "GET /api/me/overzicht",
	"GET /api/account", "DELETE /api/devices/{ref}",
	"POST /api/account/reauth", "POST /api/account/reauth/options", "POST /api/account/reauth/passkey",
	"POST /api/passkeys/options", "POST /api/passkeys", "DELETE /api/passkeys/{id}", "PUT /api/account/password", "DELETE /api/account/password",
	"GET /api/account/alerts", "POST /api/account/alerts/seen",
	"POST /api/account/recoveries/{id}/stop", "POST /api/account/return", "POST /api/account/return/options", "POST /api/account/return/passkey",
	"GET /api/account/export", "GET /api/account/delete", "POST /api/account/delete",
	// The recovery code (Herstelcode maken), linking accounts and approving a
	// device: all on the account.
	"POST /api/account/preview", "POST /api/account/activate",
	"POST /api/account/link-code", "POST /api/account/link", "POST /api/pair/approve",
	// Ik → Instellingen: e-mail, notifications on this device, Spotify, the
	// moment cards switch, and Probleem melden / Vertaling verbeteren.
	"GET /api/mail", "PUT /api/mail/address", "DELETE /api/mail/address", "POST /api/mail/resend", "PUT /api/mail/prefs",
	"GET /api/push", "PUT /api/push", "DELETE /api/push", "GET /api/push/devices", "DELETE /api/push/devices/{id}",
	"GET /api/spotify", "POST /api/spotify/link", "DELETE /api/spotify/link",
	"GET /api/me/momenten", "PUT /api/me/momenten", "POST /api/problems",
	// The live channel (live.go): only what is sent to the account itself
	// (its Gesprekken, notices, bands list); no band, no presence.
	"GET /api/live",
}

// homeMember: m's tier refused r (or m is in no band); when r is a home
// route and m's account has a home, the request goes on as the person
// (TierHome, no band; in no band also no member id). A conversation or
// message route passes only for the account's own Gesprek or a plein.
func (s *server) homeMember(r *http.Request, m store.Member) (store.Member, bool) {
	_, pat := homeGate.Handler(r)
	if pat == "" || !s.st.HasHome(r.Context(), m.Account) || !s.homeTalk(r, pat, m.Account) {
		return m, false
	}
	m.Tier, m.Workspace = store.TierHome, store.Workspace{}
	return m, true
}

func gateHas(mux *http.ServeMux, r *http.Request) bool {
	_, pat := mux.Handler(r)
	return pat != ""
}

// tierAllows: may a member of this tier call this route at all?
func tierAllows(tier string, r *http.Request) bool {
	if tier != store.TierLid && gateHas(lidGate, r) {
		return false
	}
	switch tier {
	case store.TierLid, store.TierInvaller:
		return true
	case store.TierAanhang:
		return gateHas(aanhangGate, r)
	case store.TierWacht:
		return gateHas(wachtGate, r)
	case store.TierOudLid:
		return gateHas(oudLidGate, r)
	}
	return false
}

// liveFor: may a stream of this tier receive ev? Aanhang gets presence and
// the pings of what they can open (each re-fetched through its filtered
// endpoint); never relays (stage follow, ink) or song/setlist/sheet pings.
// Someone waiting gets only their band's name and member list changing.
func liveFor(tier string, ev liveEvent) bool {
	if store.Full(tier) {
		return true
	}
	if strings.HasSuffix(ev.Path, "/parts") || strings.HasSuffix(ev.Path, "/tuning") || ev.Path == "/api/recordings/parts-policy" || ev.Path == "/api/recordings/judge" || ev.Type == "relay" ||
		strings.Contains(ev.Path, "/needs") { // the room list is the players' (needs.go)
		return false
	}
	if tier == store.TierAanhang && ev.Type == "presence" {
		return true
	}
	if ev.Type != "changed" && ev.Type != "job" {
		return false
	}
	switch ev.Topic {
	case "band", "members", "settings", "bands", "status", "push":
		return true
	case "crew", "planner", "recordings", "notices", "talk", "media", "scene": // media: its own audience (mediaAudience) decides further; scene: a ping only
		return tier == store.TierAanhang
	}
	return false
}

// ---------- approvals and tier changes ----------

// leaveBand: Niet meer volgen (aanhang) or Verzoek intrekken (waiting). The
// person is taken out of this band only; their other bands stay. 409 for
// lid, invaller and oud-lid (lid and invaller leave through Overdracht).
func (s *server) leaveBand(w http.ResponseWriter, r *http.Request) {
	m := member(r)
	out, err := s.st.LeaveBand(r.Context(), m)
	switch {
	case errors.Is(err, store.ErrNotSelfLeave):
		writeJSON(w, http.StatusConflict, map[string]any{"error": err.Error(), "tier": m.Tier})
		return
	case errors.Is(err, store.ErrNotFound):
		writeErr(w, http.StatusNotFound, "not found")
		return
	case err != nil:
		serverErr(w, err)
		return
	}
	s.retier(r, m.ID, true) // their streams close, their other pages refresh their bands, the lids' bells drop the request
	s.hub.publish(m.Workspace.ID, liveEvent{Type: "changed", Topic: "members"})
	writeJSON(w, http.StatusOK, map[string]any{"bandless": out})
}

func (s *server) listApprovals(w http.ResponseWriter, r *http.Request) {
	v, err := s.st.TierRequests(r.Context(), member(r))
	if err != nil {
		serverErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, v)
}

func (s *server) decideApproval(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	var req struct{ Approve *bool }
	if !readJSON(w, r, &req) {
		return
	}
	if req.Approve == nil {
		writeErr(w, http.StatusBadRequest, "missing decision")
		return
	}
	m := member(r)
	q, removed, settled, err := s.st.DecideTier(r.Context(), m, id, *req.Approve)
	switch {
	case errors.Is(err, store.ErrNotFound):
		writeErr(w, http.StatusNotFound, "not found")
		return
	case errors.Is(err, store.ErrForbidden):
		writeErr(w, http.StatusForbidden, "another lid decides (you asked for it)")
		return
	case err != nil:
		serverErr(w, err)
		return
	}
	for _, x := range settled {
		s.retier(r, x, false)
	}
	if q.Kind == "one_lid" {
		s.hub.publish(member(r).Workspace.ID, liveEvent{Type: "changed", Topic: "band"})
	}
	s.retier(r, q.Member, removed)
	w.WriteHeader(http.StatusNoContent)
}

func (s *server) setMemberTier(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	var req struct {
		Tier string `json:"tier"`
	}
	if !readJSON(w, r, &req) {
		return
	}
	pending, err := s.st.SetTier(r.Context(), member(r), id, req.Tier)
	switch {
	case errors.Is(err, store.ErrTier):
		writeErr(w, http.StatusBadRequest, "tier must be lid, invaller or aanhang")
		return
	case errors.Is(err, store.ErrNotFound):
		writeErr(w, http.StatusNotFound, "not found")
		return
	case errors.Is(err, store.ErrLastLid):
		writeJSON(w, http.StatusConflict, map[string]any{"error": err.Error(), "last_lid": true})
		return
	case errors.Is(err, store.ErrPending):
		writeJSON(w, http.StatusConflict, map[string]any{"error": "waits for approval", "pending": true})
		return
	case err != nil:
		serverErr(w, err)
		return
	}
	if pending {
		s.pingLids(r)
		writeJSON(w, http.StatusAccepted, map[string]any{"pending": true})
		return
	}
	s.retier(r, id, false)
	s.sweepPleinen(clientID(r)) // an aanhang no longer moderates a plein
	writeJSON(w, http.StatusOK, map[string]any{"tier": req.Tier})
}

// retier: member id's tier changed (or they were taken out): their open
// streams filter by the new tier from now on, every page of the person
// refreshes its bands, and the lids' bells drop a decided request.
func (s *server) retier(r *http.Request, id int64, removed bool) {
	ctx := r.Context()
	if removed {
		s.hub.disconnect(id)
	} else if t, err := s.st.TierOf(ctx, id); err == nil {
		s.hub.retier(id, t)
	}
	var acct int64
	s.st.DB.QueryRowContext(ctx, `SELECT coalesce(account_id, 0) FROM members WHERE id = ?`, id).Scan(&acct)
	if acct != 0 {
		s.hub.publishAccount(acct, liveEvent{Type: "changed", Topic: "bands"})
	}
	s.pingLids(r)
}

// pingLids: the lids' notice lists changed (an approval asked or decided).
func (s *server) pingLids(r *http.Request) { s.pingBandLids(r, member(r).Workspace.ID) }

func (s *server) pingBandLids(r *http.Request, ws int64) {
	ms, err := s.st.Members(r.Context(), ws)
	if err != nil {
		return
	}
	var ids []int64
	for _, x := range ms {
		if x.Tier == store.TierLid {
			ids = append(ids, x.ID)
		}
	}
	s.pingNotices(r, ids)
}

// setRecAanhang: "Voor aanhang" on a published take.
func (s *server) setRecAanhang(w http.ResponseWriter, r *http.Request) {
	rec, ok := s.recording(w, r)
	if !ok {
		return
	}
	var req struct {
		On *bool `json:"on"`
	}
	if !readJSON(w, r, &req) {
		return
	}
	m := member(r)
	if req.On == nil || !rec.Take || rec.Visibility != "band" {
		writeErr(w, http.StatusBadRequest, "only a published take of the band")
		return
	}
	if rec.Uploader != m.ID && m.Tier != store.TierLid {
		writeErr(w, http.StatusForbidden, "the uploader or a lid")
		return
	}
	if err := s.st.SetForAanhang(r.Context(), m.Workspace.ID, rec.ID, *req.On); err != nil {
		writeErr(w, http.StatusNotFound, "not found")
		return
	}
	liveAudience(w, nil) // a take of the band: everyone (aanhang streams filter themselves)
	writeJSON(w, http.StatusOK, map[string]any{"aanhang": *req.On})
}

// ---------- the planner for aanhang ----------

// plannerFor trims the planner to what tier sees. Everyone: the grid holds
// only lid and invaller (aanhang and people waiting do not answer). Aanhang:
// gigs only, without notes, with the linked setlist's song titles; no
// members, answers, roles or the feed; changes only of gigs.
func (s *server) plannerFor(r *http.Request, tier string, p *store.Planner) {
	ms, _ := s.st.Members(r.Context(), member(r).Workspace.ID)
	full := map[int64]bool{}
	for _, x := range ms {
		full[x.ID] = store.Full(x.Tier)
	}
	pm := p.Members[:0]
	for _, x := range p.Members {
		if full[x.ID] {
			pm = append(pm, x)
		}
	}
	p.Members = pm
	av := p.Availability[:0]
	for _, a := range p.Availability {
		if full[a.Member] {
			av = append(av, a)
		}
	}
	p.Availability = av
	if store.Full(tier) {
		return
	}
	p.Members, p.Availability, p.Required, p.Feed = []store.PlanMember{}, []store.Availability{}, []string{}, false
	p.StaleDays, p.MyStale, p.MyConfirmed = 0, 0, 0
	evs := []store.Event{}
	gig := map[string]bool{} // day+part of a confirmed gig: the only changes aanhang see
	for _, e := range p.Events {
		if e.Kind != "optreden" || e.State != "bevestigd" {
			continue // aanhang see confirmed gigs only, never an optie or voorstel
		}
		gig[e.Day+" "+e.Part] = true
		e.Note, e.CreatedBy, e.Creator, e.Asked, e.Subs = "", "", 0, nil, nil
		if e.Details != nil { // times and place, not the contact person (gig.go)
			if d := e.Details.Public(); !d.Empty() {
				e.Details = &d
			} else {
				e.Details = nil
			}
		}
		if e.Setlist != 0 {
			if sl, err := s.st.Setlist(r.Context(), member(r).Workspace.ID, e.Setlist); err == nil {
				for _, x := range s.setlistSongs(r.Context(), member(r).Workspace.ID, sl) {
					e.SetlistTitles = append(e.SetlistTitles, x.Title)
				}
			}
		}
		evs = append(evs, e)
	}
	p.Events = evs
	ch := []store.Change{}
	for _, c := range p.Changes {
		if c.EventKind == "optreden" && gig[c.Day+" "+c.Part] {
			ch = append(ch, c)
		}
	}
	p.Changes = ch
}
