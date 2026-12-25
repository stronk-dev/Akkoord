package server

import (
	"context"
	"errors"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/stronk-dev/akkoord/internal/store"
)

// Membership tiers on the server (store/tiers.go has the model and the
// approval rule). Enforcement is default-deny and sits in front of every
// member handler (auth → tierAllows):
//
//   - lid: everything.
//   - invaller: the one list in tierrules.go (band leader, 20 Dec 2026):
//     full musical access and booking the shared rehearsal room; not the
//     band name, not the band's calendar feed, no band management. The
//     routes of the lid-only rules there form lidGate. The "Alleen leden"
//     talk is hidden by the audience rule (store.TierSees).
//   - aanhang: only the routes in aanhangRoutes. Nothing that carries song
//     text is on it (songs, sheets, setlists, practice, ink, played, agenda,
//     spaces, share links, song copies): AGENTS rule 1 holds by construction
//     for every endpoint added later too. The allowed routes filter what they
//     return: the planner (gigs only, setlist titles, no notes or answers;
//     their own Kom je? and the night's watch link), one gig's .ics,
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
//     The pleinen are part of the home once the Muzikantkaart is on
//     (store.PleinReader); for aanhang so are the Prikbord and Muzikanten
//     (musicianRoutes).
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
	"DELETE /api/me/live-blocks/{id}",
	"GET /api/me", "PATCH /api/me", "GET /api/me/settings", "PUT /api/me/settings", "GET /api/me/agenda",
	// The own account number (iban.go): the person's own, shown only to whoever owes them.
	"GET /api/me/rekening", "PUT /api/me/rekening",
	// Als de band verhuist (carry.go, V14): the member's own consent and what waits for their seat.
	"GET /api/me/carry", "PUT /api/me/carry",
	// The start page (start.go): every row comes from a sub-request through these same gates.
	"GET /api/me/start",
	// The tour's progress (tour.go): the account's own keys, for every tier (I20 F15).
	"GET /api/me/tour", "PUT /api/me/tour",
	// Ik → Overzicht (overzicht.go): the account's own figures; lists come from sub-requests through these gates.
	"GET /api/me/overzicht", "GET /api/me/notifications", "PUT /api/me/notifications", "GET /api/me/week",
	// Ik → Uitnodigen (accountinvites.go): the account's own musician invites; the handler checks who may invite.
	"GET /api/me/uitnodigingen", "POST /api/me/uitnodigingen", "DELETE /api/me/uitnodigingen/{ref}",
	// The personal agenda feed (agendafeed.go): the account's own link; each band filters by its tier.
	"GET /api/me/agenda/feed", "POST /api/me/agenda/feed", "DELETE /api/me/agenda/feed",
	// Afwezig (away.go, M27): the person's own periods away and per-band switch.
	"GET /api/me/afwezig", "POST /api/me/afwezig", "DELETE /api/me/afwezig/{id}", "PUT /api/me/afwezig/band",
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
	// Hoe werkt dit? (help.go): the person's own setting and the places seen.
	"GET /api/me/help", "PUT /api/me/help", "POST /api/me/help/seen",
	// Leaving as aanhang, or withdrawing a wait (leaveBand); the handler refuses other tiers.
	"POST /api/band/leave",
	// Ik → Instellingen → Diensten (spotify.go): the person's own Spotify link.
	"GET /api/spotify", "POST /api/spotify/link", "DELETE /api/spotify/link", "POST /api/spotify/slot", "DELETE /api/spotify/slot/{id}",
	// E-mail (mail_http.go): the account's own address, its confirmation link
	// and mail choices, in every tier: the way back in and the security
	// notices need a confirmed address (DESIGN §10.15).
	"GET /api/mail", "PUT /api/mail/address", "DELETE /api/mail/address", "POST /api/mail/resend", "PUT /api/mail/prefs",
	// Ik → Invalwerk (invalwerk.go): the person's own dep ledger, kept after a membership ends.
	"GET /api/me/invalwerk", "POST /api/me/invalwerk", "PUT /api/me/invalwerk/{id}", "DELETE /api/me/invalwerk/{id}",
	// Begin hier (startbegin.go): the person's own list in this band, and
	// their lists without a band; nothing of the band but the person's row.
	"PUT /api/begin/hidden", "GET /api/me/begin/hidden", "PUT /api/me/begin/hidden", "POST /api/me/begin/mark",
}

// Seat invitations and assignments belong to the account, even without a home.
var personalCrewRoutes = []string{
	"GET /api/me/crew", "POST /api/me/crew", "GET /api/me/crew/{id}/plot",
	"GET /api/me/crew/{id}/media/{asset}", "GET /api/me/crew/seats/{id}/events/{event}/plot",
	"GET /api/me/crew/seats/{id}/events/{event}/gear",
}

// homeRoutes: the account's own scene tools (see the top of this file).
// Each handler acts for the person: nothing of the open band is reachable
// through them for TierHome (no band posts, no Interesse, no spaces).
var homeRoutes = []string{
	"GET /api/live/streams/{id}/chat", "POST /api/live/streams/{id}/chat",
	"GET /api/releases/{id}/chat", "POST /api/releases/{id}/chat",
	"GET /api/live/options", "PUT /api/live/events/{id}", "POST /api/live/streams",
	"GET /api/live/streams", "GET /api/live/streams/{id}", "POST /api/live/streams/{id}/start",
	"POST /api/live/streams/{id}/ingest", "POST /api/live/streams/{id}/moments", "POST /api/live/streams/{id}/key", "POST /api/live/streams/{id}/stop", "POST /api/live/streams/{id}/play",
	"GET /api/me/videos/{id}/public", "DELETE /api/live/streams/{id}/replay",
	// Terugkijken (livereplay.go): each handler checks the stream's audience as the person.
	"GET /api/live/events/{id}/replays", "GET /api/live/streams/{id}/archive", "GET /api/live/streams/{id}/archive/file", "PUT /api/live/streams/{id}/archive",
	// Camera links (camera.go): the organiser of a scene evening hands the camera to a helper.
	"GET /api/live/events/{id}/cameras", "POST /api/live/events/{id}/cameras", "DELETE /api/live/events/{id}/cameras/{cam}",
	"POST /api/live/events/{id}/cameras/{cam}/device", "POST /api/live/streams/{id}/hint",
	// Kijklinks of a personal night or a home stream (E79).
	"GET /api/live/events/{id}/kijklinks", "POST /api/live/events/{id}/kijklinks", "DELETE /api/live/events/{id}/kijklinks/{ref}",
	"GET /api/live/streams/{id}/kijklinks", "POST /api/live/streams/{id}/kijklinks", "DELETE /api/live/streams/{id}/kijklinks/{ref}",
	"GET /api/me/videos/{id}/clips", "POST /api/me/videos/{id}/clips",
	"GET /api/me/videos", "GET /api/me/videos/{id}/play", "POST /api/me/videos", "PUT /api/me/videos/{id}/chunk", "POST /api/me/videos/{id}/complete",
	"PUT /api/me/videos/{id}/poster", "PUT /api/me/videos/{id}/show",
	"GET /api/me/agenda", "GET /api/me/agenda/feed", "POST /api/me/agenda/feed", "DELETE /api/me/agenda/feed",
	"GET /api/me/afwezig", "POST /api/me/afwezig", "DELETE /api/me/afwezig/{id}", "PUT /api/me/afwezig/band",
	// An evening can be hosted without a band. The organizer acts only as the account.
	"GET /api/scene/live", "GET /api/scene/agenda", "GET /api/scene/events/{id}", "PUT /api/scene/events/{id}/rsvp", "DELETE /api/scene/events/{id}/rsvp",
	"PUT /api/scene/events/{id}/series-follow", "POST /api/scene/events/{id}/rsvps/{rid}", "POST /api/reports",
	"POST /api/scene/avonden", "PUT /api/scene/avonden/{id}", "POST /api/scene/avonden/{id}/oproep",
	"GET /api/wbw/events/{id}", "POST /api/wbw/events/{id}/expenses", "GET /api/wbw",
	"PUT /api/wbw/expenses/{id}", "DELETE /api/wbw/expenses/{id}", "POST /api/wbw/payments", "POST /api/wbw/payments/{id}", "DELETE /api/wbw/payments/{id}",
	"GET /api/scene/voorjou",
	// Begin hier without a band (startbegin.go): the organiser's and the bandless list.
	"GET /api/me/begin/hidden", "PUT /api/me/begin/hidden", "POST /api/me/begin/mark",
	// Personal publishing always uses the account, even with an active band.
	"GET /api/me/releases/audience", "GET /api/me/releases/drafts", "POST /api/me/releases/drafts",
	"PUT /api/me/releases/drafts/{id}/edit", "DELETE /api/me/releases/drafts/{id}",
	"GET /api/releases/{id}/upcoming", "GET /api/releases/{id}/upcoming/cover", "PUT /api/releases/{id}/reminder",
	"GET /api/muzikanten/{id}/channel", "GET /api/me/posts/log", "GET /api/me/releases/public-page", "GET /api/me/releases/prefill", "GET /api/me/releases",
	"GET /api/me/posts",
	"GET /api/me/numbers",
	"PUT /api/me/muzikantkaart/public",
	"GET /api/me/muzikantkaart/vragen", "DELETE /api/me/muzikantkaart/vragen/{id}", // Vraag deze muzikant (E59)
	"POST /api/me/releases",
	"PUT /api/me/releases/{id}",
	"PUT /api/me/releases/{id}/cover",
	"GET /api/me/releases/secret-links/{id}", "POST /api/me/releases/secret-links/{id}", "DELETE /api/me/releases/secret-links/{id}/{ref}",
	"POST /api/me/posts",
	"PUT /api/me/posts/{id}",
	"DELETE /api/me/posts/{id}",
	"POST /api/me/posts/{id}/replies/{msg}/hide",
	// The Muzikantkaart (bandpage.go).
	"GET /api/me/muzikantkaart", "PUT /api/me/muzikantkaart", "GET /api/muzikanten", "GET /api/muzikanten/{id}/photo",
	// Nummers die ik ken under the card (per account; its overlap rides on the
	// invaller and prikbord answers the home gives).
	"GET /api/me/repertoire", "POST /api/me/repertoire", "DELETE /api/me/repertoire/{id}", "DELETE /api/me/repertoire",
	"GET /api/muzikanten/{id}", // the page per musician (U65): the card, its sample and the bands' posts, as the person
	// Own recordings on the card (cardrec.go, U71): the person's own, and Zo klinkt het by the card's rule.
	"GET /api/me/opnames", "POST /api/me/opnames", "PUT /api/me/opnames/{id}", "DELETE /api/me/opnames/{id}",
	"PUT /api/me/opnames/{id}/chunk", "POST /api/me/opnames/{id}/complete", "GET /api/me/opnames/{id}/audio",
	"DELETE /api/me/muzikantkaart", "GET /api/muzikanten/{id}/opname", "GET /api/muzikanten/{id}/videos/{video}",
	// Volgen (following.go): a musician or a band, as the person; private.
	"PUT /api/muzikanten/{id}/follow", "PUT /api/scene/follow/{id}",
	// The Prikbord (prikbord.go): the person's side (prikMay refuses band actions).
	"GET /api/prikbord", "GET /api/prikbord/mine", "GET /api/prikbord/{id}", "POST /api/prikbord", "PUT /api/prikbord/{id}",
	"POST /api/prikbord/{id}/renew", "POST /api/prikbord/{id}/close", "POST /api/prikbord/{id}/react", "DELETE /api/prikbord/{id}/react",
	"POST /api/prikbord/{id}/interest/{iid}",
	"GET /api/prikbord-searches", "POST /api/prikbord-searches", "PUT /api/prikbord-searches/{id}", "DELETE /api/prikbord-searches/{id}",
	// The invallerlijst (invaller.go): the opt-in and the questions I was asked.
	"GET /api/me/invaller", "PUT /api/me/invaller", "GET /api/invaller/vragen", "POST /api/invaller/vragen/{id}",
	"POST /api/me/invaller/vrij", "DELETE /api/me/invaller/vrij/{id}", "DELETE /api/me/invaller/vrij", // Vrij voor invalwerk (E94)
	// Gesprekken (gesprekken.go): the list, and a conversation or message
	// only of the account's own Gesprek (homeConv). The counts behind their
	// dots, as the person: no band, so no band channel, topic or song counts.
	"GET /api/gesprekken", "GET /api/convs/counts",
	"GET /api/convs/{id}", "GET /api/convs/{id}/messages", "GET /api/convs/{id}/people", "POST /api/convs/{id}/seen", "POST /api/convs/{id}/messages",
	"GET /api/messages/{id}", "PUT /api/messages/{id}", "DELETE /api/messages/{id}", "POST /api/messages/{id}/reactions",
	// Releases (releases.go): a band's releases and a release page, as the
	// person (store.ReleaseVisible decides per account: aanhang of the band
	// see its aanhang releases, everyone else signed in its scene releases).
	"GET /api/scene/luisteren/offline", "PUT /api/releases/{id}/offline", "GET /api/releases/{id}/offline",
	"GET /api/scene/luisteren", "PUT /api/releases/{id}/credit", "PUT /api/releases/{id}/save", "PUT /api/releases/{id}/recommend", "DELETE /api/releases/{id}/recommend/{rec}",
	"GET /api/releases/{id}/comments", "POST /api/releases/{id}/comments", "PUT /api/releases/{id}/comments/{msg}", "DELETE /api/releases/{id}/comments/{msg}",
	"GET /api/directory/{id}/channel", "GET /api/releases/{id}", "GET /api/releases/{id}/audio", "POST /api/releases/{id}/listen", "GET /api/releases/{id}/video", "GET /api/releases/{id}/play", "GET /api/releases/{id}/cover",
	"GET /api/releases/{id}/download",
	// A band's channel (posts.go): reading a post as the person. Replying
	// goes through POST /api/convs/{id}/messages from a band the person is in.
	"GET /api/posts/{id}",
	// Only the account's own requests and privacy controls. A card holder
	// can answer or withdraw a request in no band, but sending a regular
	// contact request still needs a player (trust.go).
	"GET /api/contact", "POST /api/contact/{id}", "DELETE /api/contact/{id}", "POST /api/contact/koffie",
	"GET /api/me/privacy", "PUT /api/me/privacy", "DELETE /api/person-blocks/{member}",
	// Pleinen (pleinen.go): those open to everyone, as the person (store.pleinVisible
	// and TierSees treat thuis as aanhang); reading and writing go through the
	// conversation routes above. The handlers check the musician and moderator roles.
	"POST /api/pleinen/propose", "PUT /api/pleinen/{id}", "PUT /api/pleinen/{id}/moderators",
	"PUT /api/pleinen/{id}/slow", "GET /api/pleinen/{id}/log", "POST /api/pleinen/{id}/messages/{msg}/hide",
	"GET /api/pleinen/{id}/handover", "POST /api/pleinen/{id}/handover", "POST /api/pleinen/{id}/handover/answer",
	"GET /api/pleinen/{id}/topics", "POST /api/pleinen/{id}/topics", "GET /api/topics/{id}", "PUT /api/topics/{id}/follow",
	"PUT /api/topics/{id}/moderation", "GET /api/pleinen/{id}/moderation",
	"GET /api/pleinen", "POST /api/pleinen/{id}/join", "GET /api/pleinen/digest",
	"GET /api/pleinen/{id}/messages/{msg}/scat", "GET /api/pleinen/{id}/messages/{msg}/audio",
	"GET /api/pleinen/{id}/messages/{msg}/avatar",
}

// aanhangRoutes: what aanhang may call besides personalRoutes. Every one of
// them filters its answer by tier; none returns song text.
var aanhangRoutes = []string{
	"GET /api/releases/{id}/upcoming", "GET /api/releases/{id}/upcoming/cover", "PUT /api/releases/{id}/reminder",
	"GET /api/live/streams/{id}/chat", "POST /api/live/streams/{id}/chat",
	"GET /api/releases/{id}/chat", "POST /api/releases/{id}/chat",
	"GET /api/crew", "POST /api/crew", "POST /api/crew/preview",
	"GET /api/crew/{id}/plot", "GET /api/crew/{id}/media/{asset}",
	"GET /api/members", "GET /api/members/{id}/avatar", "GET /api/bands/resolve",
	"GET /api/planner", "POST /api/planner/seen",
	// One gig as a calendar entry (W32): a confirmed gig, stripped as in the feed.
	"GET /api/planner/events/{id}/ics",
	"GET /api/search", "GET /api/notices", "POST /api/notices/seen",
	// Overleg: conversations go through CanSeeConversation (tier-aware).
	"GET /api/convs", "GET /api/convs/counts", "GET /api/convs/{id}", "GET /api/convs/{id}/messages", "GET /api/convs/{id}/people",
	"POST /api/convs/{id}/seen", "POST /api/convs/{id}/messages", "GET /api/messages/{id}", "PUT /api/messages/{id}",
	"DELETE /api/messages/{id}", "POST /api/messages/{id}/reactions",
	// Muting the Aanhang channel or the band's talk, for oneself (announce.go).
	"PUT /api/convs/{id}/muted", "GET /api/talk/muted", "PUT /api/talk/muted",
	// Opnames: store.CanSee and visibleSQL admit only takes marked for aanhang.
	"GET /api/recordings", "GET /api/recordings/library", "GET /api/recordings/unread", "GET /api/recordings/caps",
	"GET /api/recordings/{id}", "GET /api/recordings/{id}/audio", "GET /api/recordings/{id}/peaks", "POST /api/recordings/{id}/seen",
	"GET /api/sessions/resolve", "GET /api/nights/resolve", "GET /api/sessies", "GET /api/sessies/{id}", "POST /api/sessies/{id}/seen",
	// Foto's en video's: mayViewMedia admits only shared items of nights a lid
	// marked "Ook voor aanhang"; no uploads, sharing, deleting or settings.
	"GET /api/media", "GET /api/media/nights", "GET /api/media/marks", "GET /api/media/{id}", "GET /api/media/{id}/file", "GET /api/video/{id}/play",
	// Melden (trust.go): what aanhang can read, they can report.
	"POST /api/reports",
	// Releases and publisher channels: what the
	// release rule admits; a reply goes through POST /api/convs/{id}/messages.
	"GET /api/scene/luisteren/offline", "PUT /api/releases/{id}/offline", "GET /api/releases/{id}/offline",
	"GET /api/scene/luisteren", "PUT /api/releases/{id}/credit", "PUT /api/releases/{id}/save", "PUT /api/releases/{id}/recommend", "DELETE /api/releases/{id}/recommend/{rec}",
	"GET /api/releases/{id}/comments", "POST /api/releases/{id}/comments", "PUT /api/releases/{id}/comments/{msg}", "DELETE /api/releases/{id}/comments/{msg}",
	"GET /api/directory/{id}/channel", "GET /api/releases/{id}", "GET /api/releases/{id}/audio", "POST /api/releases/{id}/listen", "GET /api/releases/{id}/video", "GET /api/releases/{id}/play", "GET /api/releases/{id}/cover",
	"GET /api/releases/{id}/download", "GET /api/posts/{id}",
	// The scene (social.go): the hub agenda, Volgen, an event page trimmed to
	// the viewer and an RSVP as publiek (store.CheckCategory refuses meespelen
	// for an aanhang profile). No pool, songs or takes: those are for players.
	"GET /api/muzikanten/{id}/channel", "GET /api/scene/live", "GET /api/scene/agenda", "PUT /api/scene/follow/{id}", "PUT /api/muzikanten/{id}/follow", "GET /api/scene/events/{id}",
	"PUT /api/scene/events/{id}/series-follow", "PUT /api/scene/events/{id}/rsvp", "DELETE /api/scene/events/{id}/rsvp",
	// Pleinen (pleinen.go): only those open to aanhang (store.Pleinen and
	// CanSeeConversation); no proposing, moderating or cards.
	"POST /api/pleinen/propose", "PUT /api/pleinen/{id}", "PUT /api/pleinen/{id}/moderators",
	"PUT /api/pleinen/{id}/slow", "GET /api/pleinen/{id}/log", "POST /api/pleinen/{id}/messages/{msg}/hide",
	"GET /api/pleinen/{id}/handover", "POST /api/pleinen/{id}/handover", "POST /api/pleinen/{id}/handover/answer",
	"GET /api/pleinen/{id}/topics", "POST /api/pleinen/{id}/topics", "GET /api/topics/{id}", "PUT /api/topics/{id}/follow",
	"PUT /api/topics/{id}/moderation", "GET /api/pleinen/{id}/moderation",
	"GET /api/pleinen", "POST /api/pleinen/{id}/join", "GET /api/pleinen/digest",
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
	"GET /api/media/{id}", "GET /api/media/{id}/file", "GET /api/video/{id}/play",
	"GET /api/afspraken", "GET /api/rust", "POST /api/rust/wake", "GET /api/kroniek",
}

// resolveRoutes: which of my bands has this object (bands.go), for the gone
// page's "Openen in …" and an old link without /b/: account-wide, it names
// only a band of theirs where they may see it, else 404; never a refusal of
// the tier (oud-lid, wacht; bandlessRoutes for no band at all).
var resolveRoutes = []string{"GET /api/bands/resolve"}

// restGate: changes a resting or read-only band still takes: waking it,
// whether it shows in the directory meanwhile, and asking the operator for
// another plan (plans.go).
// Band opheffen (bandclose.go) too: a resting band can be closed, and a
// closing band is read-only until a lid undoes it. A resting band may still
// hand its pleinen to another band (pleinen.go).
// talkGate: what a read-only band still takes so it keeps talking (leader's
// decision, 23 Dec 2026, S47): messages (also replies to a band post and a
// recording's comments, with the thread they open), reactions, editing and
// deleting your own message, marking as read, and Melden; opmerkingen on a
// song and their Klaar (G25 B4). Never during a move
// (server.go): the band is writable on one server at a time.
var talkGate = gateMux([]string{"POST /api/convs/{id}/messages", "PUT /api/messages/{id}", "DELETE /api/messages/{id}",
	"POST /api/messages/{id}/reactions", "POST /api/convs/{id}/seen", "POST /api/convs/seen", "POST /api/recordings/{id}/conv", "POST /api/reports",
	"POST /api/songs/{id}/comments", "POST /api/comments/{id}/done"})

var restGate = gateMux([]string{"POST /api/rust/wake", "PUT /api/rust/directory", "POST /api/band/plan/request", "DELETE /api/band/plan/request",
	"POST /api/band/opheffen", "DELETE /api/band/opheffen", "POST /api/pleinen/{id}/handover"})

// musicianRoutes: the Scene's tools for musicians (UX §4n; band leader's
// decision, 20 Dec 2026): the Prikbord and the Muzikanten directory. Aanhang
// reach them through the home only once their Muzikantkaart is on, the same
// rule as the pleinen (store.PleinReader); a former member or someone in no
// band keeps them as before. The card editor itself stays open, so aanhang
// can put their card on.
var musicianRoutes = []string{
	"GET /api/scene/voorjou",
	"GET /api/muzikanten", "GET /api/muzikanten/{id}", "GET /api/muzikanten/{id}/videos/{video}", "GET /api/muzikanten/{id}/photo", "GET /api/muzikanten/{id}/opname",
	"GET /api/prikbord", "GET /api/prikbord/mine", "GET /api/prikbord/{id}", "POST /api/prikbord", "PUT /api/prikbord/{id}",
	"POST /api/prikbord/{id}/renew", "POST /api/prikbord/{id}/close", "POST /api/prikbord/{id}/react", "DELETE /api/prikbord/{id}/react",
	"POST /api/prikbord/{id}/interest/{iid}",
	"GET /api/prikbord-searches", "POST /api/prikbord-searches", "PUT /api/prikbord-searches/{id}", "DELETE /api/prikbord-searches/{id}",
}

var (
	musicianGate = gateMux(musicianRoutes)
	// Server admin routes (admin.go) are the account's, in any band and any
	// tier; the handlers themselves answer 404 to non-admins.
	// ownRecRoutesList (ownrec.go): recordings and media without a band are
	// the account's own, whatever its tier anywhere, and in no band at all.
	wachtGate   = gateMux(personalRoutes, ownRecRoutesList, ownNotesLeftRoutesList, personalCrewRoutes, adminRoutes, mediatorRoutes, resolveRoutes)
	aanhangGate = gateMux(personalRoutes, ownRecRoutesList, ownNotesLeftRoutesList, personalCrewRoutes, adminRoutes, mediatorRoutes, aanhangRoutes)
	lidGate     = gateMux(lidOnly)
	coachGate   = gateMux(coachOnly) // what a coach may not (tierrules.go)
	// what a coach may and a plain invaller not (tierrules.go)
	coachPlusGate = gateMux(coachPlus)
	oudLidGate    = gateMux(personalRoutes, ownRecRoutesList, ownNotesLeftRoutesList, personalCrewRoutes, adminRoutes, mediatorRoutes, oudLidRoutes, resolveRoutes)
	homeGate      = gateMux(homeRoutes)
	// An account in no band at all (store.TierNone): only Ik, and its Gesprekken;
	// a mediator also Bemiddeling (the role is the account's, mediatorOnly checks it).
	bandlessGate = gateMux(bandlessRoutes, ownRecRoutesList, ownNotesLeftRoutesList, personalCrewRoutes, mediatorRoutes)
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
	if ok && conv > 0 && (pat == "POST /api/convs/{id}/messages" || pat == "DELETE /api/messages/{id}" || pat == "PUT /api/messages/{id}") && s.st.CardPostOwner(r.Context(), conv) != 0 {
		return s.st.PostShownTo(r.Context(), acct, conv)
	}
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
	"GET /api/me", "GET /api/bands", "GET /api/me/settings", "PUT /api/me/settings", "POST /api/logout", "GET /api/me/start", "GET /api/me/overzicht", "GET /api/me/notifications", "PUT /api/me/notifications", "GET /api/me/week",
	// The tour (tour.go): Zonder band and Een server beheren are chapters for an account in no band.
	"GET /api/me/tour", "PUT /api/me/tour",
	"GET /api/me/begin/hidden", "PUT /api/me/begin/hidden", "POST /api/me/begin/mark",
	"GET /api/account", "DELETE /api/devices/{ref}",
	"POST /api/account/reauth", "POST /api/account/reauth/options", "POST /api/account/reauth/passkey",
	"POST /api/passkeys/options", "POST /api/passkeys", "DELETE /api/passkeys/{id}", "PUT /api/account/password", "DELETE /api/account/password",
	"GET /api/account/alerts", "POST /api/account/alerts/seen",
	"POST /api/account/recoveries/{id}/stop", "POST /api/account/return", "POST /api/account/return/options", "POST /api/account/return/passkey",
	"GET /api/account/export", "GET /api/account/delete", "POST /api/account/delete",
	"GET /api/me/rekening", "PUT /api/me/rekening",
	// The recovery code (Herstelcode maken), linking accounts and approving a
	// device: all on the account.
	"POST /api/account/preview", "POST /api/account/activate",
	"POST /api/account/link-code", "POST /api/account/link", "POST /api/pair/approve",
	// Ik → Instellingen: e-mail, notifications on this device, Spotify, the
	// moment cards switch, and Probleem melden / Vertaling verbeteren.
	"GET /api/mail", "PUT /api/mail/address", "DELETE /api/mail/address", "POST /api/mail/resend", "PUT /api/mail/prefs",
	"GET /api/push", "PUT /api/push", "DELETE /api/push", "GET /api/push/devices", "DELETE /api/push/devices/{id}",
	"GET /api/spotify", "POST /api/spotify/link", "DELETE /api/spotify/link", "POST /api/spotify/slot", "DELETE /api/spotify/slot/{id}",
	"GET /api/me/momenten", "PUT /api/me/momenten", "POST /api/problems",
	"GET /api/me/help", "PUT /api/me/help", "POST /api/me/help/seen",
	// Ik → Uitnodigen (accountinvites.go): a musician who came in with no band invites the next one.
	"GET /api/me/uitnodigingen", "POST /api/me/uitnodigingen", "DELETE /api/me/uitnodigingen/{ref}",
	// Ik → Invalwerk (invalwerk.go): a former invaller keeps their jobs in no band too.
	"GET /api/me/invalwerk", "POST /api/me/invalwerk", "PUT /api/me/invalwerk/{id}", "DELETE /api/me/invalwerk/{id}",
	// Beheerder worden with a code from `akkoord admin claim` (admin.go): an
	// operator may run the server without playing in a band on it.
	"POST /api/account/admin-claim",
	// Which of my bands has this object (bands.go): account-wide; in no band
	// the honest answer is 404, never another band's.
	"GET /api/bands/resolve",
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

// memberAllows: tierAllows for member m, and a coach (an invaller with the
// label, DESIGN §10.2 "Coach") never calls a route of a rule a coach lacks
// and may call the routes of the lid-only rules a coach has (lesbrief).
func memberAllows(m store.Member, r *http.Request) bool {
	if isCoach(m) {
		if gateHas(coachGate, r) {
			return false
		}
		if gateHas(coachPlusGate, r) {
			return true
		}
	}
	return tierAllows(m.Tier, r)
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
// Someone waiting gets no presence and nothing of the band: only their own
// membership changing (let in or refused: the account's bands, which retier
// sends) and server-wide news (the notice bar, push switched off).
func liveFor(tier string, ev liveEvent) bool {
	if store.Full(tier) {
		return true
	}
	if strings.HasSuffix(ev.Path, "/timing") || strings.HasSuffix(ev.Path, "/parts") || strings.HasSuffix(ev.Path, "/tuning") || ev.Path == "/api/recordings/parts-policy" || ev.Path == "/api/recordings/judge" || ev.Type == "relay" ||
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
	case "bands", "status", "push":
		return true
	case "band", "members", "settings":
		return tier != store.TierWacht
	case "recordings": // only about a take marked for aanhang (liveToAanhang, forAanhang)
		return tier == store.TierAanhang && ev.aanhang
	case "crew", "planner", "notices", "talk", "media", "scene": // media: its own audience (mediaAudience) decides further; scene: a ping only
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
	liveAudience(w, nil) // a take of the band: everyone, aanhang included, who gain or drop it now
	liveToAanhang(w)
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
	p.Weekly = nil
	p.Members, p.Availability, p.Required, p.Feed = []store.PlanMember{}, []store.Availability{}, []string{}, false
	p.Lineup, p.LineupSet, p.RoleVocab = []store.LineupSlot{}, false, []store.RoleWord{}
	p.StaleDays, p.MyStale, p.MyConfirmed = 0, 0, 0
	evs := []store.Event{}
	gig := map[string]bool{} // day+part of a confirmed gig: the only changes aanhang see
	ctx, m := r.Context(), member(r)
	fw, err := s.st.Frameworks(ctx)
	watchable := err == nil && fw.Ready() && !s.publicOff // /kijken is a public page
	today := s.now().Format(time.DateOnly)
	for _, e := range p.Events {
		if e.Kind != "optreden" || e.State != "bevestigd" {
			continue // aanhang see confirmed gigs only, never an optie or voorstel
		}
		gig[e.Day+" "+e.Part] = true
		e.Note, e.CreatedBy, e.Creator, e.Asked, e.Subs, e.SubNames = "", "", 0, nil, nil, nil
		e.Mediated, e.Agreement, e.AgreementRev, e.Programme = 0, "", 0, ""
		e.Lineup, e.LineupOwn = nil, false // the line-up names members
		if e.Details != nil {              // times and place, not the contact person (gig.go)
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
		e.RSVP = s.gigRSVP(ctx, e.ID, m.Account)
		if watchable {
			e.Watch = s.gigWatch(ctx, m, e, today)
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

// gigRSVP: *Kom je?* on aanhang's Agenda (W32). Only for a gig the band
// shared with the aanhang or the hub as a scene event (the rule of
// Vandaag's Kom je? todo, start.go), with the viewer's own answer; nil when
// there is none to give, or the host removed them.
func (s *server) gigRSVP(ctx context.Context, event, acct int64) *store.GigRSVP {
	var vis string
	s.st.DB.QueryRowContext(ctx, `SELECT visibility FROM social_events WHERE event_id = ?`, event).Scan(&vis)
	if vis != store.VisAanhang && vis != store.VisHub {
		return nil
	}
	out := &store.GigRSVP{}
	if mine, ok := s.st.MyRSVP(ctx, event, acct); ok {
		if mine.Status == "removed" {
			return nil
		}
		out.Mine = mine.Status
	}
	return out
}

// gigWatch: the night's one watch link (watchlink.go) for aanhang's Agenda
// (W32), while Live is on for an audience the viewer belongs to; a past gig
// only once a stream of it started (the page then offers what may be
// watched back). The page repeats every check.
func (s *server) gigWatch(ctx context.Context, m store.Member, e store.Event, today string) string {
	key := s.st.NightWatchKey(ctx, e.ID)
	if key == "" {
		return ""
	}
	set, err := s.st.LiveSettings(ctx, e.ID)
	if err != nil || !set.Enabled || !s.broadcastAudience(ctx, store.LiveStream{LiveSettings: set, Workspace: m.Workspace.ID, Event: e.ID}, m.Account) {
		return ""
	}
	if e.Day < today {
		if ids, err := s.st.WatchStreams(ctx, store.WatchLink{Event: e.ID}); err != nil || len(ids) == 0 {
			return ""
		}
	}
	return "/kijken/" + key
}
