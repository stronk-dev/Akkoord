package server

import (
	"context"
	"errors"
	"net/http"
	"strconv"
	"strings"

	"github.com/stronk-dev/akkoord/internal/store"
)

// Server admin (DESIGN §6.4): /beheer and /api/admin/…, for accounts with
// the admin flag only. Everyone else gets a plain 404, before any sign-in
// check, so the routes look like they do not exist. Every admin call also
// needs a recent sign-in (a credential proved in the last 10 minutes, or
// Bevestig dat jij het bent); every change is in the audit log (store).
//
//	GET    /api/admin                          config, plans, badge choices, counts
//	PUT    /api/admin/pauses/{what}  {on, message}
//	PUT    /api/admin/access         {mode}            open | allowlist
//	PUT    /api/admin/numbers        {bands_per_week?, pow_bits?, inactive_months?}
//	GET    /api/admin/requests                 the Band aanvragen queue
//	POST   /api/admin/requests/{id}  {approve, note}
//	GET    /api/admin/bands
//	PUT    /api/admin/bands/{id}     {plan?, allowed?, paused?, note?, badges?}
//	PUT    /api/admin/plans/{key}    {label, max_members, storage_mb, media_mb, may_invite, may_public}
//	DELETE /api/admin/plans/{key}
//	GET    /api/admin/accounts?q=
//	PUT    /api/admin/accounts/{id}/admin {on}
//	PUT    /api/admin/accounts/{id}/mediator {on}  the Bemiddelaar role (mediation.go)
//	POST   /api/admin/accounts/{id}/delete {confirm, note}  at the request of next of kin (memoriam.go)
//	POST   /api/admin/accounts/{id}/delete-inactive {confirm}  a long-unused account (store/inactive.go)
//	GET    /api/admin/log
//	GET    /api/admin/reports, POST /api/admin/reports/{id}, GET /api/admin/modlog,
//	GET    /api/admin/invites, POST /api/admin/invites/{ref}, PUT /api/admin/accounts/{id}/trust  (trust.go)
//	GET    /api/admin/pleinen, POST /api/admin/pleinen {title, kind, region?, about?, audience, owner?}
//	POST   /api/admin/pleinen/{id} {approve, note}   a band's proposal
//	PUT    /api/admin/pleinen/{id} {title?, about?, audience?, state?}
//	PUT    /api/admin/pleinen/{id}/owner {band}      another band runs it (a plein without a moderator)
//	POST   /api/admin/pleinen/starter {moderator, pleinen} the first day's set of instrument and topic pleinen
//	PUT    /api/admin/pleinen/{id}/moderators {members}  the roster; the Café's only here, zero to five (pleinreports.go)
//	GET    /api/admin/pleinen/log                    every plein's moderation log
//	GET    /api/admin/problems, PUT /api/admin/problems/{id} {done}   Probleem melden (datarights.go)
//	GET    /api/admin/policies, PUT /api/admin/policies/{key} {text}  /privacy, /huisregels, /cookies
//	GET/POST/PUT /api/admin/parts-policy      Partijen policy, preview and revision-checked save
//	GET    /api/admin/health                   disk, database, version, uptime, backup age, last unclean stop
//	GET    /api/admin/serverlog                Logboek van de server: recent warnings and errors (serverlog.go)
//	PUT    /api/admin/push           {on}      Web Push for the whole server (push.go)
//	GET/PUT/POST /api/admin/version-check {on}  the optional version check, off by default (versioncheck.go)
//	GET    /api/admin/mail, PUT /api/admin/mail, POST /api/admin/mail/test   the e-mail relay and its uses (mail.go); POST /api/admin/mail/domain (mail_domain.go); GET /api/admin/mail/preview
//	PUT    /api/admin/public-agenda  {on}      the public agenda /uitagenda and its feeds (publicagenda.go)
//	PUT    /api/admin/public-house   {name, intro}  the place's name and intro on the public pages (publichouse.go)
//	GET    /api/admin/lifecycle, PUT/DELETE /api/admin/shutdown, GET /api/admin/settings-export,
//	POST   /api/admin/handover {to}            stopping the server and handing it over (shutdown.go)
//	GET/PUT /api/admin/card, POST /api/admin/card/check   the second admin's card (admincard.go)
//
// Becoming admin (signed in, any band):
//
//	POST   /api/account/admin-claim  {code}    a code from `akkoord admin claim` (fresh)
//	POST   /api/account/admin-offer  {accept}  the first lid of a fresh server, once

var adminRoutes = []string{
	"GET /api/admin/update", "POST /api/admin/update",
	"GET /api/admin/spotify", "PUT /api/admin/spotify", "POST /api/admin/spotify/unlink-all",
	"GET /api/admin/spotify/slots", "POST /api/admin/spotify/slots/{id}/ready",
	"PUT /api/admin/secret-links",
	"GET /api/admin/catalogue", "PUT /api/admin/catalogue", "POST /api/admin/catalogue/refresh",
	"POST /api/admin/catalogue/location", "POST /api/admin/catalogue/check", "POST /api/admin/catalogue/remove-local", "POST /api/admin/catalogue/retry", // cataloguework.go
	"GET /api/admin/song-lookup", "PUT /api/admin/song-lookup", "POST /api/admin/network-check", // netcheck.go
	"GET /api/admin/bands/{id}", "GET /api/admin/moderation",
	"GET /api/admin", "GET /api/admin/badge", "PUT /api/admin/pauses/{what}", "PUT /api/admin/access", "PUT /api/admin/numbers",
	"GET /api/admin/requests", "POST /api/admin/requests/{id}", "GET /api/admin/bands", "PUT /api/admin/bands/{id}",
	"POST /api/admin/bands/{id}/lid", // Lid aanwijzen for a band whose only lid is gone (S86)
	"PUT /api/admin/plans/{key}", "DELETE /api/admin/plans/{key}", "GET /api/admin/accounts",
	"GET /api/admin/plan-requests", "POST /api/admin/plan-requests/{id}", "PUT /api/admin/plan-defaults", // plans.go "PUT /api/admin/accounts/{id}/admin",
	"GET /api/admin/storage", "PUT /api/admin/storage", "PUT /api/admin/storage/remote-only", "PUT /api/admin/storage/store", // stores.go
	"PUT /api/admin/storage/encryption", "POST /api/admin/storage/encryption/count", // objectseal.go
	"GET /api/admin/storage/derived", "POST /api/admin/storage/derived", // recfiles.go
	"GET /api/admin/parts-policy", "POST /api/admin/parts-policy", "PUT /api/admin/parts-policy",
	"GET /api/admin/jobs", "GET /api/admin/jobs/counts", "POST /api/admin/jobs/{id}/retry", "POST /api/admin/jobs/{id}/cancel", "GET /api/admin/job-placement", "PUT /api/admin/job-placement/{kind}",
	"GET /api/admin/log", "POST /api/account/admin-claim", "POST /api/account/admin-offer",
	"GET /api/admin/about", "PUT /api/admin/about", "PUT /api/admin/notice", // about.go
	"GET /api/admin/reports", "POST /api/admin/reports/{id}", "GET /api/admin/modlog", "GET /api/admin/invites", "POST /api/admin/invites/{ref}",
	"PUT /api/admin/accounts/{id}/trust",
	"GET /api/admin/pleinen", "POST /api/admin/pleinen", "POST /api/admin/pleinen/{id}", "PUT /api/admin/pleinen/{id}", "GET /api/admin/pleinen/log",
	"POST /api/admin/pleinen/{id}/archive", "PUT /api/admin/pleinen/{id}/owner", "PUT /api/admin/pleinen/{id}/moderators",
	"POST /api/admin/pleinen/starter", // pleinstarter.go
	"GET /api/admin/problems", "PUT /api/admin/problems/{id}", "GET /api/admin/policies", "PUT /api/admin/policies/{key}", "GET /api/admin/health",
	"GET /api/admin/serverlog",              // serverlog.go
	"PUT /api/admin/accounts/{id}/mediator", // mediation.go
	"POST /api/admin/accounts/{id}/delete",  // next of kin (memoriam.go)
	"POST /api/admin/accounts/{id}/delete-inactive",
	"PUT /api/admin/push",            // push.go
	"PUT /api/admin/public-discover", // publicdiscover.go
	"PUT /api/admin/public-agenda",   // publicagenda.go
	"PUT /api/admin/public-house",    // publichouse.go
	// shutdown.go
	"GET /api/admin/lifecycle", "PUT /api/admin/shutdown", "DELETE /api/admin/shutdown", "GET /api/admin/settings-export", "POST /api/admin/handover",
	"GET /api/admin/card", "PUT /api/admin/card", "POST /api/admin/card/check", // admincard.go
	// machines.go
	"GET /api/admin/machines", "GET /api/admin/machines/overview", "POST /api/admin/machines/codes", "POST /api/admin/machines/{id}/revoke",
	"GET /api/admin/machines/reach", "GET /api/admin/machine-checks/{check}", // machinereach.go
	"PUT /api/admin/machines/advertise", // machineadvertise.go
	"GET /api/admin/video-placement", "PUT /api/admin/video-placement", "PUT /api/admin/machines/{id}/status-account", "PUT /api/admin/machines/{id}/folders", "PUT /api/admin/machines/{id}/duties", "PUT /api/admin/machines/{id}/recordings", "GET /api/admin/machines/{id}/retire", "POST /api/admin/machines/{id}/retire", "POST /api/admin/machines/{id}/pause",
	// machinereplace.go
	"PUT /api/admin/machines/{id}/replace", "DELETE /api/admin/machines/{id}/replace", "POST /api/admin/machines/{id}/replace/retry", "POST /api/admin/machines/{id}/replace/cleanup",
	// versioncheck.go
	"GET /api/admin/version-check", "PUT /api/admin/version-check", "POST /api/admin/version-check",
	// backup.go
	"GET /api/admin/backups", "POST /api/admin/backups/run", "POST /api/admin/backups/drill", "PUT /api/admin/backups/policy",
	"PUT /api/admin/backups/folder", "DELETE /api/admin/backups/folder", "POST /api/admin/backups/folder/run", "POST /api/admin/backups/folder/check",
	"PUT /api/admin/backups/s3", "DELETE /api/admin/backups/s3",
	"GET /api/admin/backups/recovery", "POST /api/admin/backups/recovery", // recovery.go

	"GET /api/admin/frameworks", "POST /api/admin/frameworks",
	"GET /api/admin/basics", "GET /api/admin/basics/stream", "POST /api/admin/basics/check", // basics.go
	// mail.go
	"GET /api/admin/mail", "PUT /api/admin/mail", "POST /api/admin/mail/test",
	"POST /api/admin/mail/domain", // mail_domain.go
	"GET /api/admin/mail/preview",
	// moveapp.go: Verhuizen and Ontvangen (V15)
	"GET /api/admin/moves", "POST /api/admin/move-requests/{id}/approve", "POST /api/admin/move-requests/{id}/key", "POST /api/admin/moves/key",
	"GET /api/admin/moves/{move}/files/{name}", "POST /api/admin/moves/{move}/abort", "POST /api/admin/moves/{move}/decline",
	"GET /api/admin/moves/{move}/seats", "POST /api/admin/moves/{move}/seats/{member}", "POST /api/admin/moves/statement",
	"PUT /api/admin/moves/upload", "POST /api/admin/moves/receive",
	// movedirect.go: the direct hand-off (V16)
	"POST /api/admin/moves/{move}/link", "DELETE /api/admin/moves/{move}/link", "POST /api/admin/moves/{move}/send",
	"POST /api/admin/moves/{move}/inbox/{kind}", "POST /api/admin/move-expected", "DELETE /api/admin/move-expected/{id}",
	"POST /api/admin/move-expected/{id}/receive",
}

func (s *server) adminRoutes(mux *http.ServeMux, limits *attempts) {
	mux.HandleFunc("GET /beheer", s.adminPage)
	mux.HandleFunc("GET /b/{slug}/beheer", s.adminPage)
	h := map[string]http.HandlerFunc{
		"GET /api/admin/update": s.adminUpdate, "POST /api/admin/update": s.adminUpdate,
		"GET /api/admin/catalogue": s.adminCatalogue, "PUT /api/admin/catalogue": s.adminCatalogue, "POST /api/admin/catalogue/refresh": s.adminCatalogue,
		"POST /api/admin/catalogue/location": s.adminCatalogueLocation, "POST /api/admin/catalogue/check": s.adminCatalogueCheck, "POST /api/admin/catalogue/remove-local": s.adminCatalogueRemoveLocal, "POST /api/admin/catalogue/retry": s.adminCatalogueRetry, "POST /api/admin/network-check": s.adminNetworkCheck,
		"GET /api/admin/parts-policy": s.adminPartsPolicy, "POST /api/admin/parts-policy": s.adminPartsPolicy, "PUT /api/admin/parts-policy": s.adminPartsPolicy,
		"GET /api/admin/storage": s.adminStorage, "PUT /api/admin/storage": s.adminStorage, "PUT /api/admin/storage/remote-only": s.adminRemoteOnly, "PUT /api/admin/storage/store": s.adminStorageStore,
		"PUT /api/admin/storage/encryption": s.adminSeal, "POST /api/admin/storage/encryption/count": s.adminSealCount,
		"GET /api/admin/storage/derived": s.adminDerived, "POST /api/admin/storage/derived": s.adminDerived,
		"GET /api/admin/jobs": s.adminJobs, "GET /api/admin/jobs/counts": s.adminJobCounts, "POST /api/admin/jobs/{id}/retry": s.adminRetryJob, "POST /api/admin/jobs/{id}/cancel": s.adminCancelJob,
		"GET /api/admin/job-placement": s.adminJobPlacement, "PUT /api/admin/job-placement/{kind}": s.adminJobPlacement,
		"GET /api/admin/bands/{id}": s.adminBandDetail, "GET /api/admin/moderation": s.adminModeration,
		"GET /api/admin": s.adminOverview, "PUT /api/admin/pauses/{what}": s.adminPause, "PUT /api/admin/access": s.adminAccess,
		"PUT /api/admin/numbers": s.adminNumbers, "GET /api/admin/requests": s.adminRequests, "POST /api/admin/requests/{id}": s.adminDecide,
		"GET /api/admin/bands": s.adminBands, "PUT /api/admin/bands/{id}": s.adminBand, "PUT /api/admin/plans/{key}": s.adminPlan,
		"POST /api/admin/bands/{id}/lid": s.adminAppointLid,
		"DELETE /api/admin/plans/{key}":  s.adminPlanDelete, "GET /api/admin/accounts": s.adminAccounts,
		"GET /api/admin/plan-requests": s.adminPlanRequests, "POST /api/admin/plan-requests/{id}": s.adminDecidePlanRequest,
		"PUT /api/admin/plan-defaults":       s.adminPlanDefaults,
		"PUT /api/admin/accounts/{id}/admin": s.adminSetAdmin, "GET /api/admin/log": s.adminLog,
		"PUT /api/admin/accounts/{id}/mediator":         s.adminSetMediator, // the Bemiddelaar role (mediation.go)
		"POST /api/admin/accounts/{id}/delete":          s.adminDeleteKin,   // at the request of next of kin (memoriam.go)
		"POST /api/admin/accounts/{id}/delete-inactive": s.adminDeleteInactive,
		// The moderation queue and the trust tools (trust.go).
		"GET /api/admin/reports": s.adminReports, "POST /api/admin/reports/{id}": s.adminReport, "GET /api/admin/modlog": s.adminModLog,
		"GET /api/admin/invite-chain": s.adminInviteChain, "PUT /api/admin/invite-chain/{id}": s.adminChangeInviteChain,
		"GET /api/admin/invites": s.adminHeldInvites, "POST /api/admin/invites/{ref}": s.adminDecideInvite, "PUT /api/admin/accounts/{id}/trust": s.adminTrust,
		"GET /api/admin/pleinen": s.adminPleinen, "POST /api/admin/pleinen": s.adminCreatePlein, "POST /api/admin/pleinen/{id}": s.adminDecidePlein,
		"PUT /api/admin/pleinen/{id}": s.adminUpdatePlein, "GET /api/admin/pleinen/log": s.adminPleinLog,
		"POST /api/admin/pleinen/{id}/archive": s.archiveRegion, "PUT /api/admin/pleinen/{id}/owner": s.adminAssignPlein,
		"POST /api/admin/pleinen/starter":        s.adminStarterPleinen, // the first day's set (pleinstarter.go)
		"PUT /api/admin/pleinen/{id}/moderators": s.adminPleinModerators,
		// Data rights and operator pages (datarights.go).
		"GET /api/admin/problems": s.adminProblems, "PUT /api/admin/problems/{id}": s.adminProblem,
		"GET /api/admin/policies": s.adminPolicies, "PUT /api/admin/policies/{key}": s.adminPolicy, "GET /api/admin/health": s.adminHealth, "GET /api/admin/serverlog": s.adminServerLog,
		"PUT /api/admin/push":            s.adminPush, // browser notifications (push.go)
		"PUT /api/admin/public-discover": s.adminPublicDiscover,
		"PUT /api/admin/public-agenda":   s.adminPublicAgenda,  // the public agenda (publicagenda.go)
		"PUT /api/admin/public-house":    s.adminPublicHouse,   // the place's name and intro (publichouse.go)
		"PUT /api/admin/release-covers":  s.adminReleaseCovers, // Covers uitbrengen binnen de server (releases.go)
		"PUT /api/admin/secret-links":    s.adminSecretCaps,
		// Enrolled machines (machines.go).
		"GET /api/admin/machines": s.adminMachines, "GET /api/admin/machines/overview": s.adminMachinesOverview, "POST /api/admin/machines/codes": s.adminMachineCode, "POST /api/admin/machines/{id}/revoke": s.adminRevokeMachine,
		"GET /api/admin/machines/reach": s.adminMachinesReach, "GET /api/admin/machine-checks/{check}": s.adminMachineCodeCheck, "PUT /api/admin/machines/advertise": s.adminMachineAdvertise,
		"GET /api/admin/video-placement": s.adminVideoPlacement, "PUT /api/admin/video-placement": s.adminVideoPlacement,
		"PUT /api/admin/machines/{id}/status-account": s.adminMachineReader, "PUT /api/admin/machines/{id}/folders": s.adminMachineFolder, "PUT /api/admin/machines/{id}/duties": s.adminMachineDuty, "PUT /api/admin/machines/{id}/recordings": s.adminMachineRecordings, "GET /api/admin/machines/{id}/retire": s.adminRetireMachine, "POST /api/admin/machines/{id}/retire": s.adminRetireMachine, "POST /api/admin/machines/{id}/pause": s.adminPauseMachine,
		// Vervangen door (machinereplace.go).
		"PUT /api/admin/machines/{id}/replace": s.adminReplaceMachine, "DELETE /api/admin/machines/{id}/replace": s.adminReplaceMachine, "POST /api/admin/machines/{id}/replace/retry": s.adminReplaceMachine, "POST /api/admin/machines/{id}/replace/cleanup": s.adminReplaceMachine,
	}
	// Afgeweerd: the abuse defences (abuse.go).
	h["GET /api/admin/abuse"], h["PUT /api/admin/abuse"], h["POST /api/admin/abuse/lift"] = s.adminAbuse, s.adminAbuse, s.adminAbuseLift
	// The optional version check, off by default (versioncheck.go).
	for _, m := range []string{"GET", "PUT", "POST"} {
		h[m+" /api/admin/version-check"] = s.adminVersionCheck
	}
	// Database backups on a machine (backup.go).
	h["GET /api/admin/backups"], h["POST /api/admin/backups/run"] = s.adminBackups, s.adminBackupRun
	h["POST /api/admin/backups/drill"], h["PUT /api/admin/backups/policy"] = s.adminBackupDrill, s.adminBackupPolicy
	h["POST /api/admin/backups/restored"] = s.adminBackupRestored // resume after a restore into place (E21)
	h["PUT /api/admin/backups/folder"], h["DELETE /api/admin/backups/folder"] = s.adminBackupFolder, s.adminBackupFolderOff
	h["POST /api/admin/backups/folder/run"], h["POST /api/admin/backups/folder/check"] = s.adminBackupFolderRun, s.adminBackupFolderCheck
	h["PUT /api/admin/backups/s3"], h["DELETE /api/admin/backups/s3"] = s.adminBackupS3, s.adminBackupS3 // the S3 bucket as a target (E86)
	s.recoveryRoutes(h)                                                                                  // the recovery sheet (recovery.go)
	h["GET /api/admin/frameworks"], h["POST /api/admin/frameworks"] = s.adminFrameworks, s.adminFrameworks
	// Basis in Server inrichten: address, HTTPS and the proxy (basics.go).
	h["GET /api/admin/basics"], h["GET /api/admin/basics/stream"], h["POST /api/admin/basics/check"] = s.adminBasics, s.adminBasicsStream, s.adminBasicsCheck
	// E-mail: the relay and its uses (mail.go).
	h["GET /api/admin/mail"], h["PUT /api/admin/mail"], h["POST /api/admin/mail/test"] = s.adminMail, s.adminMail, s.adminMailTest
	h["POST /api/admin/mail/domain"], h["GET /api/admin/mail/preview"] = s.adminMailDomain, s.adminMailPreview
	s.lifecycleRoutes(h) // stopping and handing over (shutdown.go)
	s.adminCardRoutes(h) // the second admin's card (admincard.go)
	s.hostingRoutes(h)   // hosting for other bands: usage and templates (hosting.go)
	s.moveAdminRoutes(h) // Verhuizen and Ontvangen (moveapp.go)
	for p, f := range h {
		mux.Handle(p, s.adminOnly(f))
	}
	mux.Handle("GET /api/admin/badge", s.adminGate(s.adminBadge, false)) // on every page: no fresh sign-in
	mux.Handle("POST /api/account/admin-claim", s.auth(limits.limit(s.adminClaim)))
	mux.Handle("POST /api/account/admin-offer", s.auth(s.adminOffer))
}

// sessionAdmin: the account of this request's session when it is an admin,
// and whether that account is in no band at all. Admin rights come only from
// the account's admin flag, never from a band or a role in one: an operator
// who plays in no band on the server runs it all the same.
func (s *server) sessionAdmin(r *http.Request) (store.Member, bool) {
	c, err := r.Cookie(sessionCookie)
	if err != nil || c.Value == "" {
		return store.Member{}, false
	}
	m, err := s.st.SessionMember(r.Context(), c.Value)
	bandless := errors.Is(err, store.ErrNoMembership)
	if err != nil && !bandless || !s.st.IsAdmin(r.Context(), m.Account) {
		return store.Member{}, false
	}
	return m, bandless
}

// adminPage serves the app at /beheer for admins; a plain 404 for anyone else.
func (s *server) adminPage(w http.ResponseWriter, r *http.Request) {
	if m, _ := s.sessionAdmin(r); m.Account == 0 {
		http.NotFound(w, r)
		return
	}
	s.page(s.app)(w, r)
}

// adminOnly: 404 unless an admin; then the usual auth, then a fresh sign-in.
// An admin in no band skips the band gate (auth refuses an account in no
// band everything but Ik): the request runs as the account, with no member
// and no band, and still needs the fresh sign-in. Band routes keep refusing it.
func (s *server) adminOnly(h http.HandlerFunc) http.Handler { return s.adminGate(h, true) }

// adminGate is adminOnly; fresh=false skips the fresh sign-in, only for the
// header badge's count (adminBadge), which says no more than the admin's
// own notices.
func (s *server) adminGate(h http.HandlerFunc, fresh bool) http.Handler {
	gate := func(w http.ResponseWriter, r *http.Request) {
		if !s.st.IsAdmin(r.Context(), member(r).Account) { // revoked meanwhile
			http.NotFound(w, r)
			return
		}
		if fresh && !s.st.FreshStrict(r.Context(), member(r).Account, sessionToken(r)) {
			writeJSON(w, http.StatusForbidden, map[string]any{"error": "confirm it is you first", "reauth": true})
			return
		}
		h(w, r)
	}
	inner := s.auth(gate)
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		m, bandless := s.sessionAdmin(r)
		if m.Account == 0 {
			http.NotFound(w, r)
			return
		}
		s.abuse.guard.Admin(s.limits.client(r), s.now()) // the address an admin uses is never banned
		if bandless {
			gate(w, r.WithContext(context.WithValue(r.Context(), ctxKey{}, m)))
			return
		}
		inner.ServeHTTP(w, r)
	})
}

func (s *server) actor(r *http.Request) store.Actor {
	m := member(r)
	return store.Actor{Account: m.Account, Name: m.DisplayName}
}

// adminChanged: the other admins' open /beheer pages refresh.
func (s *server) adminChanged() {
	s.adminViewChanged()
	s.opsKick() // a request or a report came in, or one was handled
}

// A connector change only refreshes the admin views. It has no effect on
// the request/report notices and should not start a whole operator sweep.
func (s *server) adminViewChanged() {
	for _, id := range s.st.Admins(contextBG()) {
		s.hub.publishAccount(id, liveEvent{Type: "changed", Topic: "admin"})
	}
}

func adminErr(w http.ResponseWriter, err error) {
	switch {
	case errors.Is(err, store.ErrNotFound):
		writeErr(w, http.StatusNotFound, "not found")
	case errors.Is(err, store.ErrStale):
		writeErr(w, 409, "stale")
	case errors.Is(err, store.ErrBuiltin):
		writeJSON(w, http.StatusConflict, map[string]any{"error": err.Error(), "reason": "builtin"})
	case errors.Is(err, store.ErrLastAdmin):
		writeJSON(w, http.StatusConflict, map[string]any{"error": err.Error(), "last_admin": true})
	case errors.Is(err, store.ErrPlanInUse):
		writeJSON(w, http.StatusConflict, map[string]any{"error": err.Error(), "in_use": true})
	case errors.Is(err, store.ErrHasLid):
		writeJSON(w, http.StatusConflict, map[string]any{"error": err.Error(), "has_lid": true})
	case errors.Is(err, store.ErrMoving):
		writeJSON(w, http.StatusConflict, map[string]any{"error": err.Error(), "reason": "move"})
	case errors.Is(err, store.ErrPlan), errors.Is(err, store.ErrBadge), errors.Is(err, store.ErrBandStatus), errors.Is(err, store.ErrPolicy):
		writeErr(w, http.StatusBadRequest, err.Error())
	default:
		if strings.Contains(err.Error(), "must be") || strings.Contains(err.Error(), "unknown pause") || strings.Contains(err.Error(), "–") {
			writeErr(w, http.StatusBadRequest, err.Error())
			return
		}
		serverErr(w, err)
	}
}

func (s *server) done(w http.ResponseWriter, err error) {
	if err != nil {
		adminErr(w, err)
		return
	}
	s.adminChanged()
	w.WriteHeader(http.StatusNoContent)
}

func (s *server) adminOverview(w http.ResponseWriter, r *http.Request) {
	plans, err := s.st.Plans(r.Context())
	if err != nil {
		serverErr(w, err)
		return
	}
	counts, err := s.st.AdminCounts(r.Context())
	if err != nil {
		serverErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"config": s.st.Config(r.Context()), "plans": plans, "open_requests": counts.Requests, "open_musicians": counts.Musicians,
		"open_reports": counts.Reports, "held_invites": counts.Held, "open_problems": counts.Problems, "open_plan_requests": s.st.OpenPlanRequests(r.Context()), "first": s.st.AdminFirst(r.Context()), "attention": s.attention(r.Context(), counts.Failed),
		"ceilings": map[string]any{"parts": s.parts != nil, "parts_online": s.partsAvailable(), "video": s.videoRuns(), "media": s.media != nil, "alignment": s.alignRuns(), "live": s.liveReady(), "max_recording_mb": s.recMax >> 20, "max_media_mb": s.mediaMax >> 20, "media_quota_mb": s.mediaQuota >> 20},
		"badges":   store.BuiltinBadges, "badge_icons": store.BadgeIcons, "me": member(r).Account, "admins": len(s.st.Admins(r.Context())),
		"shutdown": s.st.ShutdownPlan(r.Context()), // the nudge and a planned stop on Overzicht (shutdown.go)
		"advanced": s.advanced(r), "public": s.publicFacts(r)})
}

// publicFacts: what anyone can see on this server and who moderates, for
// the one line under Basis (admindashboard.ts). Each surface as the server
// serves it now (the same switches as the privacy page's modules); the
// Café's moderators by name (none: beheer).
func (s *server) publicFacts(r *http.Request) map[string]any {
	ctx := r.Context()
	cafe := []string{}
	if p, err := s.st.Cafe(ctx); err == nil {
		for _, m := range p.Moderators {
			cafe = append(cafe, m.Name)
		}
	}
	return map[string]any{
		"pages":    !s.publicOff,
		"agenda":   !s.publicOff && !s.st.PublicAgendaOff(ctx),
		"discover": !s.publicOff && s.st.PublicDiscoverOn(ctx),
		"musician": !s.publicOff && s.st.MusicianPagesOn(ctx),
		"cafe":     cafe,
	}
}

// advanced says which infrastructure beyond one box the operator set up:
// machines (the listener, a linked machine, S3 or a catalogue worker) and
// video (a Frameworks endpoint on the server or a saved connection). Beheer
// keeps the Machines tab and the Video setup card out of sight until then.
func (s *server) advanced(r *http.Request) map[string]bool {
	ms, _ := s.st.Machines(r.Context())
	linked := false
	for _, m := range ms {
		linked = linked || m.ID != "app" // "Deze server" is always in the registry
	}
	fc, _ := s.st.Frameworks(r.Context())
	return map[string]bool{
		"machines": len(s.machineAddrs) > 0 || linked || s.remote != nil || s.catRemote != nil,
		"video":    s.fw.endpoint != "" || fc.Endpoint != "",
	}
}

// adminBadge: the number on the header's Beheer button, the sum of what
// Overzicht's "Vraagt de server iets van mij?" lists (admindashboard.ts
// tasks): queues by their count, each condition as one. Only the count; the
// overview behind it needs a fresh sign-in.
func (s *server) adminBadge(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	c, err := s.st.AdminCounts(ctx)
	if err != nil {
		serverErr(w, err)
		return
	}
	n := c.Requests + c.Reports + c.Held + c.Problems + c.Failed + s.st.OpenPlanRequests(ctx)
	bt := s.backupTruth(ctx)
	if b := bt.need(); b == "stale" || b == "none" {
		n++
	}
	n += len(s.offlineMachines(ctx)) + len(s.fullDisks(ctx)) + len(backupChecks(bt)) + len(s.moduleConditions(ctx))
	writeJSON(w, http.StatusOK, map[string]int{"count": n})
}

// adminAppointLid: Beheer → Bands → band → Lid aanwijzen (S86). A band
// whose only lid is gone gets one of its remaining members as lid; a band
// made read-only by that opens again. Fresh sign-in (adminOnly); the store
// writes the audit line.
func (s *server) adminAppointLid(w http.ResponseWriter, r *http.Request) {
	ws, ok := pathID(w, r)
	if !ok {
		return
	}
	var req struct {
		Member int64 `json:"member"`
	}
	if !readJSON(w, r, &req) {
		return
	}
	if req.Member <= 0 {
		writeErr(w, http.StatusBadRequest, "missing member")
		return
	}
	reopened, err := s.st.AppointLid(r.Context(), s.actor(r), ws, req.Member)
	if err != nil {
		adminErr(w, err)
		return
	}
	if t, err := s.st.TierOf(r.Context(), req.Member); err == nil {
		s.hub.retier(req.Member, t)
	}
	var acct int64
	s.st.DB.QueryRowContext(r.Context(), `SELECT coalesce(account_id, 0) FROM members WHERE id = ?`, req.Member).Scan(&acct)
	if acct != 0 {
		s.hub.publishAccount(acct, liveEvent{Type: "changed", Topic: "bands"})
	}
	s.hub.publish(ws, liveEvent{Type: "changed", Topic: "band"})
	s.sweepPleinen("")
	s.adminChanged()
	writeJSON(w, http.StatusOK, map[string]any{"reopened": reopened})
}

func (s *server) adminPause(w http.ResponseWriter, r *http.Request) {
	var req struct {
		On      bool   `json:"on"`
		Message string `json:"message"`
	}
	if !readJSON(w, r, &req) {
		return
	}
	msg, _ := cleanText(req.Message, 300)
	s.done(w, s.st.SetPause(r.Context(), s.actor(r), r.PathValue("what"), req.On, msg))
}

func (s *server) adminAccess(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Mode string `json:"mode"`
	}
	if !readJSON(w, r, &req) {
		return
	}
	s.done(w, s.st.SetAccess(r.Context(), s.actor(r), req.Mode))
}

func (s *server) adminNumbers(w http.ResponseWriter, r *http.Request) {
	var req struct {
		BandsPerWeek *int `json:"bands_per_week"`
		PowBits      *int `json:"pow_bits"`
		Inactive     *int `json:"inactive_months"`
	}
	if !readJSON(w, r, &req) {
		return
	}
	var err error
	if req.BandsPerWeek != nil {
		err = s.st.SetNumber(r.Context(), s.actor(r), "bands_per_week", *req.BandsPerWeek)
	}
	if err == nil && req.PowBits != nil {
		err = s.st.SetNumber(r.Context(), s.actor(r), "pow_bits", *req.PowBits)
	}
	if err == nil && req.Inactive != nil {
		err = s.st.SetInactiveMonths(r.Context(), s.actor(r), *req.Inactive)
	}
	s.done(w, err)
}

func (s *server) adminRequests(w http.ResponseWriter, r *http.Request) {
	q, err := s.st.RequestQueue(r.Context())
	if err != nil {
		serverErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, q)
}

func (s *server) adminDecide(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	var req struct {
		Approve *bool  `json:"approve"`
		Note    string `json:"note"`
	}
	if !readJSON(w, r, &req) {
		return
	}
	if req.Approve == nil {
		writeErr(w, http.StatusBadRequest, "missing decision")
		return
	}
	note, _ := cleanText(req.Note, 400)
	s.done(w, s.st.DecideRequest(r.Context(), s.actor(r), id, *req.Approve, note))
}

func (s *server) adminBands(w http.ResponseWriter, r *http.Request) {
	if r.URL.Query().Has("page") {
		adminPageList(s, w, r, s.st.AdminBandsPage)
		return
	}
	bs, err := s.st.AdminBands(r.Context())
	if err != nil {
		serverErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, bs)
}

func (s *server) adminBand(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	var req struct {
		Plan      *string           `json:"plan"`
		Rev       *int64            `json:"rev"`
		Overrides *store.Overrides  `json:"overrides"`
		Allowed   *bool             `json:"allowed"`
		Status    *store.BandStatus `json:"status"`
		Badges    *[]store.Badge    `json:"badges"`
		Review    *bool             `json:"invite_review"`
		Until     untilField        `json:"plan_until"`
	}
	if !readJSON(w, r, &req) {
		return
	}
	ctx, a := r.Context(), s.actor(r)
	var err error
	if req.Plan != nil || req.Overrides != nil {
		if req.Overrides != nil && req.Rev == nil {
			writeErr(w, 400, "base required")
			return
		}
		err = s.st.SetBandFeatures(ctx, a, id, req.Plan, req.Overrides, req.Rev)
		if err == nil {
			s.featuresChanged()
			s.hub.publish(id, liveEvent{Type: "changed", Topic: "band"})
		}
	}
	if err == nil && req.Until.set {
		if err = s.st.SetPlanUntil(ctx, a, id, req.Until.value); err == nil {
			s.runExpiry(ctx)
			s.planChanged(id)
		}
	}
	if err == nil && req.Allowed != nil {
		err = s.st.SetBandAllowed(ctx, a, id, *req.Allowed)
	}
	if err == nil && req.Status != nil {
		st := *req.Status
		st.Note, _ = cleanText(st.Note, 300)
		err = s.st.SetBandStatus(ctx, a, id, st)
		if err == nil {
			s.hub.publish(id, liveEvent{Type: "changed", Topic: "band"}) // its pages show (or drop) the notice
			s.sweepPleinen("")                                           // its pleinen may be without a moderator now (or again with one)
		}
	}
	if err == nil && req.Badges != nil {
		err = s.st.SetBadges(ctx, a, id, *req.Badges)
	}
	if err == nil && req.Review != nil {
		err = s.st.SetInviteReview(ctx, a, id, *req.Review)
	}
	s.done(w, err)
}

func (s *server) adminPlan(w http.ResponseWriter, r *http.Request) {
	// An older client can still send the original fields. It must not
	// reset capabilities or re-enable a public page it didn't edit.
	var p struct {
		store.Plan
		Base        *int64  `json:"rev"`
		Hours       *int64  `json:"live_hours"`
		Storage     *int64  `json:"frameworks_gb"`
		Public      *bool   `json:"may_public"`
		Description *string `json:"description"`
		Offered     *bool   `json:"offered"`
	}
	p.Video, p.Alignment = true, true
	if !readJSON(w, r, &p) {
		return
	}
	p.Key = r.PathValue("key")
	p.Label = cleanName(p.Label, 40)
	plans, err := s.st.Plans(r.Context())
	if err != nil {
		serverErr(w, err)
		return
	}
	p.MayPublic, p.Plan.Offered = true, true
	for _, prior := range plans {
		if prior.Key == p.Key {
			p.LiveHours, p.FrameworksGB = prior.LiveHours, prior.FrameworksGB
			p.MayPublic, p.Plan.Description, p.Plan.Offered = prior.MayPublic, prior.Description, prior.Offered
			break
		}
	}
	if p.Hours != nil {
		p.LiveHours = *p.Hours
	}
	if p.Storage != nil {
		p.FrameworksGB = *p.Storage
	}
	if p.Public != nil {
		p.MayPublic = *p.Public
	}
	if p.Offered != nil {
		p.Plan.Offered = *p.Offered
	}
	if p.Description != nil {
		if len([]rune(*p.Description)) > 600 {
			writeErr(w, 400, "description too long")
			return
		}
		p.Plan.Description, _ = cleanText(*p.Description, 600)
	}
	if p.Parts != "" && p.Base == nil {
		writeErr(w, 400, "base required")
		return
	}
	err = s.st.SavePlanAt(r.Context(), s.actor(r), p.Plan, p.Base)
	if err == nil {
		s.featuresChanged()
	}
	s.done(w, err)
}

func (s *server) adminPlanDelete(w http.ResponseWriter, r *http.Request) {
	var base *int64
	if r.URL.Query().Has("rev") {
		n, err := strconv.ParseInt(r.URL.Query().Get("rev"), 10, 64)
		if err != nil || n < 1 {
			writeErr(w, 400, "bad base")
			return
		}
		base = &n
	}
	s.done(w, s.st.DeletePlanAt(r.Context(), s.actor(r), r.PathValue("key"), base))
}

func (s *server) adminAccounts(w http.ResponseWriter, r *http.Request) {
	if r.URL.Query().Has("page") {
		adminPageList(s, w, r, s.st.AdminAccountsPage)
		return
	}
	v, err := s.st.Accounts(r.Context(), cleanName(r.URL.Query().Get("q"), 60))
	if err != nil {
		serverErr(w, err)
		return
	}
	for i := range v { // the invite chain, probation, freeze: admins only
		t := s.st.TrustOf(r.Context(), v[i].ID)
		v[i].Trust = &t
		v[i].Mediator = s.st.IsMediator(r.Context(), v[i].ID)
	}
	writeJSON(w, http.StatusOK, v)
}

func (s *server) adminSetAdmin(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	var req struct {
		On *bool `json:"on"`
	}
	if !readJSON(w, r, &req) || req.On == nil {
		if req.On == nil {
			writeErr(w, http.StatusBadRequest, "missing on")
		}
		return
	}
	err := s.st.SetAdmin(r.Context(), s.actor(r), id, *req.On)
	if err == nil {
		s.hub.publishAccount(id, liveEvent{Type: "changed", Topic: "security"}) // its notice, and /api/me changes
		for _, a := range s.st.Admins(r.Context()) {
			s.hub.publishAccount(a, liveEvent{Type: "changed", Topic: "security"})
		}
	}
	s.done(w, err)
}

// adminSetMediator grants or takes the Bemiddelaar role (separate from admin).
func (s *server) adminSetMediator(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	var req struct {
		On *bool `json:"on"`
	}
	if !readJSON(w, r, &req) || req.On == nil {
		if req.On == nil {
			writeErr(w, http.StatusBadRequest, "missing on")
		}
		return
	}
	err := s.st.SetMediator(r.Context(), s.actor(r), id, *req.On)
	if err == nil {
		s.hub.publishAccount(id, liveEvent{Type: "changed", Topic: "security"}) // /api/me changes
	}
	s.done(w, err)
}

func (s *server) adminLog(w http.ResponseWriter, r *http.Request) {
	if r.URL.Query().Has("page") {
		adminPageList(s, w, r, s.st.AdminLogPage)
		return
	}
	n, _ := strconv.Atoi(r.URL.Query().Get("n"))
	if n <= 0 || n > 500 {
		n = 200
	}
	v, err := s.st.AdminLog(r.Context(), n)
	if err != nil {
		serverErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, v)
}

// ---------- becoming admin ----------

// adminClaim {code}: a one-time code printed by `akkoord admin claim` on the
// server makes this account admin. Needs a fresh sign-in; failures count
// against the public limiter like every other code.
func (s *server) adminClaim(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Code string `json:"code"`
	}
	if !readJSON(w, r, &req) {
		return
	}
	m := member(r)
	if !s.st.FreshStrict(r.Context(), m.Account, sessionToken(r)) {
		writeJSON(w, http.StatusForbidden, map[string]any{"error": "confirm it is you first", "reauth": true})
		return
	}
	if err := s.st.RedeemAdminClaim(r.Context(), m.Account, m.DisplayName, req.Code); err != nil {
		if errors.Is(err, store.ErrNotFound) {
			writeErr(w, http.StatusNotFound, "code unknown, used or expired")
			return
		}
		serverErr(w, err)
		return
	}
	s.securityNoticeOthers(r)
	s.adminChanged()
	writeJSON(w, http.StatusOK, map[string]bool{"admin": true})
}

// adminOffer {accept}: "Maak mij beheerder" for the first lid of a fresh
// server (the setup link the CLI made while there was no admin), once.
func (s *server) adminOffer(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Accept bool `json:"accept"`
	}
	if !readJSON(w, r, &req) {
		return
	}
	m := member(r)
	if req.Accept && !s.fresh(w, r) {
		return
	}
	if err := s.st.TakeAdminOffer(r.Context(), m.Account, m.DisplayName, req.Accept); err != nil {
		writeErr(w, http.StatusNotFound, "no offer")
		return
	}
	if req.Accept {
		s.securityNoticeOthers(r)
	}
	writeJSON(w, http.StatusOK, map[string]bool{"admin": req.Accept})
}

// securityNoticeOthers pings the person's devices (the alert itself was
// written by the store).
func (s *server) securityNoticeOthers(r *http.Request) {
	s.hub.publishAccount(member(r).Account, liveEvent{Type: "changed", Topic: "security"})
}
